"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createTransaction } from "@/actions/transactions";
import { createTransfer } from "@/actions/transfers";
import {
  buildMutationRowKey,
  normalizeMutationDescription,
  parseMutationDate,
} from "@/lib/import/mutation-csv";
import { roundMoney } from "@/lib/utils/currency";
import { instantToDateStringInTimeZone } from "@/lib/utils/date";
import { getUserTimeZone } from "@/lib/utils/timezone-server";

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Tanggal harus berformat yyyy-mm-dd")
  .refine((v) => parseMutationDate(v) === v, "Tanggal tidak valid");

const importRowSchema = z
  .object({
    date: dateString,
    description: z.string().trim().min(1).max(500),
    amount: z.number().positive().finite().max(1_000_000_000_000_000),
    kind: z.enum(["expense", "income", "transfer_out", "transfer_in"]),
    categoryId: z.string().uuid().optional(),
    counterpartyAccountId: z.string().uuid().optional(),
    reference: z.string().max(100).optional().nullable(),
  })
  .refine(
    (row) =>
      !(row.kind === "expense" || row.kind === "income") || !!row.categoryId,
    { message: "Kategori wajib dipilih untuk pemasukan/pengeluaran", path: ["categoryId"] },
  )
  .refine(
    (row) =>
      !(row.kind === "transfer_out" || row.kind === "transfer_in") ||
      !!row.counterpartyAccountId,
    { message: "Akun lawan transfer wajib dipilih", path: ["counterpartyAccountId"] },
  );

const importPayloadSchema = z.object({
  accountId: z.string().uuid(),
  rows: z.array(importRowSchema).min(1).max(1000),
});

const hintRowSchema = z.object({
  date: dateString,
  description: z.string().trim().min(1).max(500),
  amount: z.number().positive().finite(),
  kind: z.enum(["expense", "income", "transfer"]),
  counterpartyAccountId: z.string().uuid().optional().nullable(),
  reference: z.string().max(100).optional().nullable(),
});

const hintPayloadSchema = z.object({
  accountId: z.string().uuid(),
  rows: z.array(hintRowSchema).max(1000),
});

export type MutationImportRowInput = z.infer<typeof importRowSchema>;
export type MutationImportHintKind = z.infer<typeof hintRowSchema>["kind"];

export interface MutationImportRowResult {
  index: number;
  status: "created" | "skipped" | "error";
  kind?: MutationImportRowInput["kind"];
  id?: string;
  reason?: "already_imported" | "duplicate_transaction" | "duplicate_transfer";
  message?: string;
}

export interface MutationImportSummary {
  created: number;
  skipped: number;
  errored: number;
}

interface AccountRow {
  id: string;
  name: string;
  currency: string;
  type: string;
  is_active: boolean | null;
}

interface ExistingTransaction {
  localDate: string;
  amount: number;
  type: string;
  descriptionNorm: string;
}

interface ExistingTransfer {
  localDate: string;
  amount: number;
  netAmount: number | null;
  fromAccountId: string;
  toAccountId: string;
}

interface ExistingData {
  timeZone: string;
  accountsById: Map<string, AccountRow>;
  categoriesById: Map<string, { id: string; type: string }>;
  importedKeys: Set<string>;
  refsAvailable: boolean;
  transactions: ExistingTransaction[];
  transfers: ExistingTransfer[];
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dateDiffDays(a: string, b: string): number {
  return Math.round(
    (new Date(`${a}T12:00:00Z`).getTime() - new Date(`${b}T12:00:00Z`).getTime()) / 86_400_000,
  );
}

function computeRowKey(
  accountId: string,
  row: { date: string; description: string; amount: number; kind: string; counterpartyAccountId?: string | null; reference?: string | null },
  amount: number,
): string {
  const kindKey = row.counterpartyAccountId
    ? `${row.kind}:${row.counterpartyAccountId}`
    : row.kind;
  return buildMutationRowKey({
    accountId,
    date: row.date,
    amount,
    kind: kindKey,
    description: row.description,
    reference: row.reference ?? null,
  });
}

async function loadExisting(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
  accountId: string,
  rows: { date: string; description: string; amount: number; kind: string; counterpartyAccountId?: string | null; reference?: string | null }[],
): Promise<ExistingData> {
  const timeZone = await getUserTimeZone();
  const accountsById = new Map<string, AccountRow>();
  const categoriesById = new Map<string, { id: string; type: string }>();

  const [accountsRes, categoriesRes] = await Promise.all([
    supabase
      .from("accounts")
      .select("id, name, currency, type, is_active")
      .eq("user_id", userId),
    supabase.from("categories").select("id, type").eq("user_id", userId),
  ]);
  for (const acc of (accountsRes.data ?? []) as AccountRow[]) accountsById.set(acc.id, acc);
  for (const cat of (categoriesRes.data ?? []) as { id: string; type: string }[]) {
    categoriesById.set(cat.id, cat);
  }

  const account = accountsById.get(accountId);
  const currency = account?.currency ?? "IDR";

  const dates = rows.map((r) => r.date).sort();
  const minDate = dates.length ? addDays(dates[0], -4) : "2000-01-01";
  const maxDate = dates.length ? addDays(dates[dates.length - 1], 4) : "2100-01-01";
  const windowStart = `${minDate}T00:00:00Z`;
  const windowEnd = `${maxDate}T23:59:59Z`;

  const [txRes, transferRes] = await Promise.all([
    supabase
      .from("transactions")
      .select("type, amount, description, transaction_date")
      .eq("user_id", userId)
      .eq("account_id", accountId)
      .gte("transaction_date", windowStart)
      .lte("transaction_date", windowEnd)
      .limit(5000),
    supabase
      .from("transfers")
      .select("amount, net_amount, from_account_id, to_account_id, transfer_date")
      .eq("user_id", userId)
      .or(`from_account_id.eq.${accountId},to_account_id.eq.${accountId}`)
      .gte("transfer_date", windowStart)
      .lte("transfer_date", windowEnd)
      .limit(5000),
  ]);

  const transactions: ExistingTransaction[] = ((txRes.data ?? []) as {
    type: string;
    amount: number | string;
    description: string | null;
    transaction_date: string;
  }[]).map((tx) => ({
    localDate: instantToDateStringInTimeZone(tx.transaction_date, timeZone),
    amount: roundMoney(Number(tx.amount) || 0, currency),
    type: tx.type,
    descriptionNorm: normalizeMutationDescription(tx.description ?? ""),
  }));

  const transfers: ExistingTransfer[] = ((transferRes.data ?? []) as {
    amount: number | string;
    net_amount: number | string | null;
    from_account_id: string;
    to_account_id: string;
    transfer_date: string;
  }[]).map((tr) => ({
    localDate: instantToDateStringInTimeZone(tr.transfer_date, timeZone),
    amount: roundMoney(Number(tr.amount) || 0, currency),
    netAmount: tr.net_amount == null ? null : roundMoney(Number(tr.net_amount) || 0, currency),
    fromAccountId: tr.from_account_id,
    toAccountId: tr.to_account_id,
  }));

  // Dedupe registry (migration 087). Pre-migration the table is absent:
  // degrade to the transaction/transfer matching below instead of failing.
  const importedKeys = new Set<string>();
  let refsAvailable = true;
  const keys = rows.map((r) =>
    computeRowKey(accountId, r, roundMoney(r.amount, currency)),
  );
  for (let i = 0; i < keys.length && refsAvailable; i += 500) {
    const chunk = keys.slice(i, i + 500);
    const { data, error } = await supabase
      .from("mutation_import_refs")
      .select("row_key")
      .eq("user_id", userId)
      .in("row_key", chunk);
    if (error) {
      refsAvailable = false;
      importedKeys.clear();
      break;
    }
    for (const row of (data ?? []) as { row_key: string }[]) importedKeys.add(row.row_key);
  }

  return {
    timeZone,
    accountsById,
    categoriesById,
    importedKeys,
    refsAvailable,
    transactions,
    transfers,
  };
}

function descriptionsMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  return shorter.length >= 4 && longer.includes(shorter);
}

interface FlagRow {
  date: string;
  description: string;
  amount: number;
  kind: string;
  counterpartyAccountId?: string | null;
  reference?: string | null;
}

function duplicateFlags(
  accountId: string,
  row: FlagRow,
  amount: number,
  existing: ExistingData,
  batchTransactions: ExistingTransaction[],
  batchTransfers: ExistingTransfer[],
): string[] {
  const flags: string[] = [];
  const rowKey = computeRowKey(accountId, row, amount);
  if (existing.importedKeys.has(rowKey)) flags.push("already_imported");

  const descNorm = normalizeMutationDescription(row.description);
  const allTx = [...existing.transactions, ...batchTransactions];
  if (row.kind === "expense" || row.kind === "income") {
    const dup = allTx.some(
      (tx) =>
        tx.localDate === row.date &&
        tx.type === row.kind &&
        tx.amount === amount &&
        descriptionsMatch(tx.descriptionNorm, descNorm),
    );
    if (dup) flags.push("duplicate_transaction");
  }

  if (row.kind.startsWith("transfer")) {
    const fromId = row.kind === "transfer_out" ? accountId : row.counterpartyAccountId;
    const toId = row.kind === "transfer_out" ? row.counterpartyAccountId : accountId;
    const allTransfers = [...existing.transfers, ...batchTransfers];
    const dup = allTransfers.some((tr) => {
      if (Math.abs(dateDiffDays(tr.localDate, row.date)) > 3) return false;
      if (tr.amount !== amount && tr.netAmount !== amount) return false;
      if (fromId && toId) {
        return (
          (tr.fromAccountId === fromId && tr.toAccountId === toId) ||
          (tr.fromAccountId === toId && tr.toAccountId === fromId)
        );
      }
      return tr.fromAccountId === accountId || tr.toAccountId === accountId;
    });
    if (dup) flags.push("duplicate_transfer");
  }

  return flags;
}

/**
 * Preview hints for parsed mutation rows: which lines look already recorded
 * (exact re-import, a matching manual transaction, or the other side of an
 * existing transfer). Purely advisory — the import itself re-checks.
 */
export async function getMutationImportHints(input: {
  accountId: string;
  rows: {
    date: string;
    description: string;
    amount: number;
    kind: MutationImportHintKind;
    counterpartyAccountId?: string | null;
    reference?: string | null;
  }[];
}): Promise<{ index: number; flags: string[] }[]> {
  const parsed = hintPayloadSchema.safeParse(input);
  if (!parsed.success) return [];

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const existing = await loadExisting(supabase, user.id, parsed.data.accountId, parsed.data.rows);
  const account = existing.accountsById.get(parsed.data.accountId);
  if (!account) return parsed.data.rows.map((_, index) => ({ index, flags: [] }));

  return parsed.data.rows.map((row, index) => ({
    index,
    // Hint rows use the generic "transfer" kind; expand it so the matcher
    // treats any transfer touching this account as a possible counterpart.
    flags: duplicateFlags(
      parsed.data.accountId,
      row.kind === "transfer" ? { ...row, kind: "transfer_out" } : row,
      roundMoney(row.amount, account.currency),
      existing,
      [],
      [],
    ),
  }));
}

export async function importMutationRows(input: {
  accountId: string;
  rows: MutationImportRowInput[];
}): Promise<
  | { error: string; results: MutationImportRowResult[]; summary: MutationImportSummary }
  | { success: true; results: MutationImportRowResult[]; summary: MutationImportSummary }
> {
  const parsed = importPayloadSchema.safeParse(input);
  if (!parsed.success) {
    return {
      error: parsed.error.issues[0]?.message || "Input impor tidak valid",
      results: [],
      summary: { created: 0, skipped: 0, errored: 0 },
    };
  }
  const { accountId, rows } = parsed.data;

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return {
      error: "Unauthorized",
      results: [],
      summary: { created: 0, skipped: 0, errored: 0 },
    };
  }

  const existing = await loadExisting(supabase, user.id, accountId, rows);
  const account = existing.accountsById.get(accountId);
  if (!account) {
    return {
      error: "Akun tujuan impor tidak ditemukan",
      results: [],
      summary: { created: 0, skipped: 0, errored: 0 },
    };
  }
  const currency = account.currency;

  const ordered = rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => (a.row.date === b.row.date ? a.index - b.index : a.row.date < b.row.date ? -1 : 1));

  const batchTransactions: ExistingTransaction[] = [];
  const batchTransfers: ExistingTransfer[] = [];
  const resultsByIndex = new Map<number, MutationImportRowResult>();

  for (const { row, index } of ordered) {
    const amount = roundMoney(row.amount, currency);
    const fail = (message: string) =>
      resultsByIndex.set(index, { index, status: "error", kind: row.kind, message });

    try {
      const flags = duplicateFlags(accountId, row, amount, existing, batchTransactions, batchTransfers);
      if (flags.includes("already_imported")) {
        resultsByIndex.set(index, { index, status: "skipped", kind: row.kind, reason: "already_imported" });
        continue;
      }
      if (flags.includes("duplicate_transaction")) {
        resultsByIndex.set(index, { index, status: "skipped", kind: row.kind, reason: "duplicate_transaction" });
        continue;
      }
      if (flags.includes("duplicate_transfer")) {
        resultsByIndex.set(index, { index, status: "skipped", kind: row.kind, reason: "duplicate_transfer" });
        continue;
      }

      let createdId: string | null = null;
      let recordKind: "expense" | "income" | "transfer" | null = null;

      if (row.kind === "expense" || row.kind === "income") {
        const category = row.categoryId ? existing.categoriesById.get(row.categoryId) : undefined;
        if (!category) {
          fail("Kategori tidak ditemukan untuk baris ini");
          continue;
        }
        if (category.type !== row.kind) {
          fail("Kategori tidak sesuai dengan jenis transaksi");
          continue;
        }
        const res = await createTransaction({
          accountId,
          categoryId: row.categoryId!,
          type: row.kind,
          amount,
          currency,
          description: row.description,
          transactionDate: row.date,
        });
        if ("error" in res && res.error) {
          fail(res.error);
          continue;
        }
        createdId = ("data" in res && res.data ? res.data.id : null) as string | null;
        recordKind = row.kind;
        batchTransactions.push({
          localDate: row.date,
          amount,
          type: row.kind,
          descriptionNorm: normalizeMutationDescription(row.description),
        });
      } else {
        const counterparty = row.counterpartyAccountId
          ? existing.accountsById.get(row.counterpartyAccountId)
          : undefined;
        if (!counterparty) {
          fail("Akun lawan transfer tidak ditemukan");
          continue;
        }
        if (counterparty.currency !== currency) {
          fail("Transfer lintas mata uang belum didukung oleh impor mutasi");
          continue;
        }
        const fromAccountId = row.kind === "transfer_out" ? accountId : row.counterpartyAccountId!;
        const toAccountId = row.kind === "transfer_out" ? row.counterpartyAccountId! : accountId;
        const res = await createTransfer({
          fromAccountId,
          toAccountId,
          amount,
          receivedAmount: amount,
          transferFee: 0,
          description: row.description,
          transferDate: row.date,
          transferDateLocal: row.date,
        });
        if ("error" in res && res.error) {
          fail(res.error);
          continue;
        }
        createdId = ("data" in res && res.data ? (res.data as { id: string }).id : null);
        recordKind = "transfer";
        batchTransfers.push({
          localDate: row.date,
          amount,
          netAmount: amount,
          fromAccountId,
          toAccountId,
        });
      }

      if (createdId && recordKind && existing.refsAvailable) {
        const { error: refError } = await supabase.from("mutation_import_refs").insert({
          user_id: user.id,
          row_key: computeRowKey(accountId, row, amount),
          account_id: accountId,
          record_kind: recordKind,
          record_id: createdId,
          tx_date: row.date,
          amount,
        });
        if (refError) {
          // Unique-violation means a concurrent import recorded the same
          // line first; the ledger row above still stands either way, and
          // transaction/transfer matching covers the missing ref on retry.
          console.error("mutation_import_refs insert failed:", refError.message);
        }
      }

      resultsByIndex.set(index, {
        index,
        status: "created",
        kind: row.kind,
        id: createdId ?? undefined,
      });
    } catch (err) {
      fail(err instanceof Error ? err.message : "Gagal mengimpor baris ini");
    }
  }

  const results = rows.map((_, index) => resultsByIndex.get(index) ?? {
    index,
    status: "error" as const,
    message: "Hasil baris tidak tercatat",
  });
  const summary: MutationImportSummary = {
    created: results.filter((r) => r.status === "created").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    errored: results.filter((r) => r.status === "error").length,
  };

  revalidatePath("/accounts");
  revalidatePath("/dashboard");
  revalidatePath("/transactions");
  revalidatePath("/reports");
  revalidatePath("/net-worth");

  return { success: true, results, summary };
}
