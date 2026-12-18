/**
 * Credit card statement processing for the daily cron (migration 065).
 *
 * Phase 3: snapshot a statement at every closing date and allocate payments
 * FIFO using the pure helpers in `plan.ts` / `recompute.ts`.
 * Phase 4: charge monthly interest and a one-time late fee on overdue
 * statements as real expense transactions, so the card balance and the audit
 * trail stay honest.
 *
 * Balance events mirror migrations 032 + 056 exactly:
 *  - transaction legs (transaction_splits): income +amount, expense -amount
 *  - transfer out of the card: -amount
 *  - transfer into the card: +COALESCE(net_amount, amount * exchange_rate_used)
 * A transfer fee is a linked expense transaction on the SOURCE account
 * (transfers.ts `syncTransferFeeTransaction`), already counted through the
 * transaction legs above, so it is never added to a transfer delta again.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  Account,
  CreditCardStatement,
  Database,
} from "@/types/database";
import { planStatements, type CardBalanceEvent } from "./plan.ts";
import {
  computeStatements,
  roundMoney2,
  type PaymentRowInput,
  type StatementRowInput,
} from "./recompute.ts";
import { interestCharge, lateFee } from "./statement.ts";

export interface CreditCardProcessingSummary {
  /** Credit cards visited by this run (active cards with a statement day). */
  cards: number;
  /** Statements inserted (backfill + the closing that just happened). */
  created: number;
  /** Statements whose paid amount was updated by payment allocation. */
  paid: number;
  /** Interest amount posted as expense transactions in this run. */
  interestCharged: number;
  /** Late fee amount posted as expense transactions in this run. */
  lateFees: number;
  errors: Array<{ accountId: string; error: string }>;
}

/** A signed ledger effect on the card balance (same shape as plan.ts). */
export interface CardBalanceLeg {
  /** Calendar date of the ledger effect (YYYY-MM-DD). */
  transactionDate: string;
  type: "income" | "expense";
  amount: number;
}

/** A transfer touching the card, normalized for the balance math. */
export interface CardTransferEffect {
  /** Transfer date (YYYY-MM-DD). */
  date: string;
  direction: "in" | "out";
  /** Transfer amount in the source currency. */
  amount: number;
  /** Destination amount in the destination currency (transfers.net_amount). */
  netAmount?: number | null;
  exchangeRateUsed?: number | null;
}

/**
 * Amount credited to the destination account by a transfer.
 * Mirrors the 032 trigger: COALESCE(net_amount, amount * exchange_rate_used).
 */
export function transferDestinationAmount(transfer: {
  amount: number;
  netAmount?: number | null;
  exchangeRateUsed?: number | null;
}): number {
  const rate =
    transfer.exchangeRateUsed && transfer.exchangeRateUsed > 0
      ? transfer.exchangeRateUsed
      : 1;
  const net = transfer.netAmount ?? transfer.amount * rate;
  return roundMoney2(Math.max(0, net));
}

/**
 * Signed balance events for one card, ordered by date (planner requirement).
 * Pure so the ledger mirroring above is unit tested.
 */
export function buildCardBalanceEvents(
  legs: CardBalanceLeg[],
  transfers: CardTransferEffect[],
): CardBalanceEvent[] {
  const events: CardBalanceEvent[] = [];
  for (const leg of legs) {
    events.push({
      date: leg.transactionDate,
      delta: leg.type === "income" ? leg.amount : -leg.amount,
    });
  }
  for (const transfer of transfers) {
    events.push({
      date: transfer.date,
      delta:
        transfer.direction === "in"
          ? transferDestinationAmount(transfer)
          : -transfer.amount,
    });
  }
  return events.sort((a, b) => a.date.localeCompare(b.date));
}

function dateOnly(value: string | null | undefined): string {
  return String(value ?? "").slice(0, 10);
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/** PostgREST caps a response at the project's max rows; the card ledger can
 *  exceed it, so split legs are read page by page. */
const FETCH_PAGE_SIZE = 1000;

type CardSupabase = SupabaseClient<Database>;

interface SplitLegRow {
  transaction_id: string;
  amount: number;
  transaction_type: "income" | "expense";
}

async function fetchSplitLegs(
  supabase: CardSupabase,
  account: Account,
): Promise<SplitLegRow[]> {
  const rows: SplitLegRow[] = [];
  for (let from = 0; ; from += FETCH_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("transaction_splits")
      .select("transaction_id, amount, transaction_type")
      .eq("account_id", account.id)
      .eq("user_id", account.user_id)
      .order("id", { ascending: true })
      .range(from, from + FETCH_PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as SplitLegRow[]));
    if (!data || data.length < FETCH_PAGE_SIZE) break;
  }
  return rows;
}

async function fetchStatements(
  supabase: CardSupabase,
  account: Account,
): Promise<CreditCardStatement[]> {
  const { data, error } = await supabase
    .from("credit_card_statements")
    .select("*")
    .eq("account_id", account.id)
    .eq("user_id", account.user_id)
    .order("period_end", { ascending: true });
  if (error) throw new Error(error.message);
  return (data ?? []) as CreditCardStatement[];
}

/** Transaction dates for split legs, fetched in chunks to stay under API limits. */
async function fetchTransactionDates(
  supabase: CardSupabase,
  transactionIds: string[],
): Promise<Map<string, string>> {
  const dates = new Map<string, string>();
  for (const part of chunkArray(transactionIds, 200)) {
    const { data, error } = await supabase
      .from("transactions")
      .select("id, transaction_date")
      .in("id", part);
    if (error) throw new Error(error.message);
    for (const row of data ?? []) {
      dates.set(row.id, dateOnly(row.transaction_date));
    }
  }
  return dates;
}

async function findLoanCategoryId(
  supabase: CardSupabase,
  userId: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from("categories")
    .select("id")
    .eq("user_id", userId)
    .eq("name", "Loan & Debt")
    .eq("type", "expense")
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data?.id ?? null;
}

function statementInput(row: CreditCardStatement): StatementRowInput {
  return {
    id: row.id,
    periodEnd: dateOnly(row.period_end),
    statementBalance: Number(row.statement_balance),
    interestCharged: Number(row.interest_charged),
    lateFee: Number(row.late_fee),
    dueDate: dateOnly(row.due_date),
  };
}

async function processOneCard(
  supabase: CardSupabase,
  account: Account,
  today: string,
  summary: CreditCardProcessingSummary,
): Promise<void> {
  const statementDay = account.statement_day;
  if (!statementDay) return;
  const dueDay = account.due_day ?? 15;
  const minPaymentPct = Number(account.min_payment_pct ?? 5);

  // 1) Signed balance events, mirroring the balance triggers (032 + 056).
  const splitRows = await fetchSplitLegs(supabase, account);
  const transactionIds = Array.from(
    new Set(splitRows.map((row) => row.transaction_id)),
  );
  const transactionDates = await fetchTransactionDates(
    supabase,
    transactionIds,
  );
  const legs: CardBalanceLeg[] = [];
  for (const row of splitRows) {
    const transactionDate = transactionDates.get(row.transaction_id);
    if (!transactionDate) continue; // parent deleted mid-run; cascade will follow
    legs.push({
      transactionDate,
      type: row.transaction_type,
      amount: Number(row.amount),
    });
  }

  const transferColumns =
    "id, amount, net_amount, exchange_rate_used, transfer_date, from_account_id, to_account_id";
  const [outgoingRes, incomingRes] = await Promise.all([
    supabase
      .from("transfers")
      .select(transferColumns)
      .eq("user_id", account.user_id)
      .eq("from_account_id", account.id),
    supabase
      .from("transfers")
      .select(transferColumns)
      .eq("user_id", account.user_id)
      .eq("to_account_id", account.id),
  ]);
  if (outgoingRes.error) throw new Error(outgoingRes.error.message);
  if (incomingRes.error) throw new Error(incomingRes.error.message);

  const outgoing = outgoingRes.data ?? [];
  const incoming = incomingRes.data ?? [];
  const transferEffects: CardTransferEffect[] = [
    ...outgoing.map((transfer) => ({
      date: dateOnly(transfer.transfer_date),
      direction: "out" as const,
      amount: Number(transfer.amount),
      netAmount: transfer.net_amount,
      exchangeRateUsed: transfer.exchange_rate_used,
    })),
    ...incoming.map((transfer) => ({
      date: dateOnly(transfer.transfer_date),
      direction: "in" as const,
      amount: Number(transfer.amount),
      netAmount: transfer.net_amount,
      exchangeRateUsed: transfer.exchange_rate_used,
    })),
  ];
  const events = buildCardBalanceEvents(legs, transferEffects);

  // 2) Missing statements up to today (closing snapshot + minimum + due date).
  let statements = await fetchStatements(supabase, account);
  const existingPeriodEnds = statements.map((row) => dateOnly(row.period_end));
  const planned = planStatements({
    initialBalance: Number(account.initial_balance),
    events,
    statementDay,
    dueDay,
    minPaymentPct,
    existingPeriodEnds,
    today,
    fromDate: dateOnly(account.created_at),
  });

  if (planned.length > 0) {
    const before = statements.length;
    const { error: insertError } = await supabase
      .from("credit_card_statements")
      .upsert(
        planned.map((row) => ({
          user_id: account.user_id,
          account_id: account.id,
          period_start: row.periodStart,
          period_end: row.periodEnd,
          statement_balance: row.statementBalance,
          min_payment: row.minPayment,
          due_date: row.dueDate,
        })),
        { onConflict: "account_id,period_end", ignoreDuplicates: true },
      );
    if (insertError) throw new Error(insertError.message);
    statements = await fetchStatements(supabase, account);
    summary.created += Math.max(0, statements.length - before);
  }

  // 3) FIFO payment allocation from transfers into the card.
  const payments: PaymentRowInput[] = incoming.map((transfer) => ({
    id: transfer.id,
    date: dateOnly(transfer.transfer_date),
    amount: transferDestinationAmount({
      amount: Number(transfer.amount),
      netAmount: transfer.net_amount,
      exchangeRateUsed: transfer.exchange_rate_used,
    }),
  }));
  const computed = computeStatements(
    statements.map(statementInput),
    payments,
    today,
  );
  const statementById = new Map(statements.map((row) => [row.id, row]));

  for (const result of computed) {
    const row = statementById.get(result.id);
    if (!row) continue;
    const previousPaid = roundMoney2(Number(row.paid_amount));
    const paidChanged = previousPaid !== result.paidAmount;
    const statusChanged = row.status !== result.status;
    if (!paidChanged && !statusChanged) continue;
    const { error } = await supabase
      .from("credit_card_statements")
      .update({ paid_amount: result.paidAmount, status: result.status })
      .eq("id", row.id)
      .eq("user_id", account.user_id);
    if (error) throw new Error(error.message);
    if (result.paidAmount > previousPaid) summary.paid += 1;
  }

  // 4) Interest + late fee for overdue statements (once per statement).
  // Both charges use the remaining at the start of this run so the result does
  // not depend on which charge is processed first; next month's statement
  // includes the posted transactions and compounds naturally.
  const overdue = computed.filter(
    (result) => result.status === "overdue" && result.remaining > 0,
  );
  if (overdue.length === 0) return;

  const categoryId = await findLoanCategoryId(supabase, account.user_id);
  if (!categoryId) {
    summary.errors.push({
      accountId: account.id,
      error:
        "Kategori 'Loan & Debt' (expense) tidak ditemukan; bunga/denda tidak dicatat.",
    });
    return;
  }

  const postExpense = async (amount: number, description: string) => {
    const { error } = await supabase.from("transactions").insert({
      user_id: account.user_id,
      account_id: account.id,
      category_id: categoryId,
      type: "expense",
      amount,
      currency: account.currency,
      description,
      transaction_date: today,
    });
    if (error) throw new Error(error.message);
  };

  const monthlyRatePct = Number(account.interest_rate_monthly ?? 0);
  const lateFeePct = Number(account.late_fee_pct ?? 0);
  const lateFeeCap = Number(account.late_fee_cap ?? 0);

  for (const result of overdue) {
    const row = statementById.get(result.id);
    if (!row) continue;

    if (Number(row.interest_charged) <= 0 && monthlyRatePct > 0) {
      const amount = interestCharge(result.remaining, monthlyRatePct);
      if (amount > 0) {
        // Claim the statement first so overlapping runs cannot double-charge.
        const { data: claimed, error: claimError } = await supabase
          .from("credit_card_statements")
          .update({ interest_charged: amount })
          .eq("id", row.id)
          .eq("user_id", account.user_id)
          .eq("interest_charged", 0)
          .select("id");
        if (claimError) {
          summary.errors.push({ accountId: account.id, error: claimError.message });
        } else if (claimed && claimed.length > 0) {
          try {
            await postExpense(amount, `Bunga kartu kredit ${account.name}`);
            summary.interestCharged = roundMoney2(
              summary.interestCharged + amount,
            );
          } catch (err) {
            // Roll back the claim: no ledger entry => no statement charge.
            await supabase
              .from("credit_card_statements")
              .update({ interest_charged: 0 })
              .eq("id", row.id)
              .eq("interest_charged", amount);
            summary.errors.push({ accountId: account.id, error: errorText(err) });
          }
        }
      }
    }

    if (Number(row.late_fee) <= 0 && lateFeePct > 0) {
      const amount = lateFee(result.remaining, lateFeePct, lateFeeCap);
      if (amount > 0) {
        const { data: claimed, error: claimError } = await supabase
          .from("credit_card_statements")
          .update({ late_fee: amount })
          .eq("id", row.id)
          .eq("user_id", account.user_id)
          .eq("late_fee", 0)
          .select("id");
        if (claimError) {
          summary.errors.push({ accountId: account.id, error: claimError.message });
        } else if (claimed && claimed.length > 0) {
          try {
            await postExpense(
              amount,
              `Denda keterlambatan kartu kredit ${account.name}`,
            );
            summary.lateFees = roundMoney2(summary.lateFees + amount);
          } catch (err) {
            await supabase
              .from("credit_card_statements")
              .update({ late_fee: 0 })
              .eq("id", row.id)
              .eq("late_fee", amount);
            summary.errors.push({ accountId: account.id, error: errorText(err) });
          }
        }
      }
    }
  }
}

/**
 * Processes every active credit card for the daily cron.
 * One card failing is recorded in `errors` and never stops the others.
 */
export async function processCreditCardStatements(
  supabase: SupabaseClient<Database>,
  today: string,
): Promise<CreditCardProcessingSummary> {
  const summary: CreditCardProcessingSummary = {
    cards: 0,
    created: 0,
    paid: 0,
    interestCharged: 0,
    lateFees: 0,
    errors: [],
  };

  const { data: accounts, error } = await supabase
    .from("accounts")
    .select("*")
    .eq("type", "credit_card")
    .eq("is_active", true)
    .not("statement_day", "is", null);
  if (error) throw new Error(error.message);

  for (const account of (accounts ?? []) as Account[]) {
    summary.cards += 1;
    try {
      await processOneCard(supabase, account, today, summary);
    } catch (err) {
      summary.errors.push({ accountId: account.id, error: errorText(err) });
    }
  }

  return summary;
}
