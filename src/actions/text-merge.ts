"use server";

import { revalidatePath } from "next/cache";
import { getCachedAuthClient } from "@/lib/supabase/auth-cache";
import type { Json } from "@/types/database";
import {
  collectTextMergeHits,
  normalizeMergePhrase,
  rewriteDescriptionForMergeSelection,
  rewriteStoredItemsForMergeSelection,
  type FuzzyPhraseMatch,
  type TextMergeHit,
  type TextMergeMapping,
  type TextMergeScope,
} from "@/lib/utils/text-merge";

export interface TextMergeCandidate {
  id: string;
  /** Stored lowercase type ("expense" | "income" | …) — drives the +/- amount sign. */
  type: string;
  transactionDate: string;
  amount: number;
  currency: string;
  categoryName: string | null;
  accountName: string | null;
  hits: TextMergeHit[];
}

/**
 * One transaction's apply decision, mirroring the Spending Group / Buy Cycle
 * exclusion model: the description hit and individual item hits (by
 * effective-item index) can each be included or excluded independently.
 */
export interface TextMergeSelectionInput {
  id: string;
  description: boolean;
  itemIndexes: number[];
}

interface MergeRow {
  id: string;
  type: string | null;
  transaction_date: string;
  amount: number;
  currency: string | null;
  description: string | null;
  items: unknown;
  category: { name: string } | Array<{ name: string }> | null;
  account: { name: string } | Array<{ name: string }> | null;
}

const PREVIEW_PAGE_SIZE = 1000;
const PREVIEW_MAX_SCAN = 20000;
const PREVIEW_MAX_CANDIDATES = 500;
const APPLY_MAX_IDS = 1000;
const MERGE_SELECT =
  "id, type, transaction_date, amount, currency, description, items, category:categories(name), account:accounts(name)";

function parseMergeOptions(optsRaw: unknown): {
  mode: "exact" | "fuzzy";
  threshold: number;
} {
  const opts = (optsRaw ?? {}) as Record<string, unknown>;
  const mode = opts.mode === "fuzzy" ? ("fuzzy" as const) : ("exact" as const);
  const raw =
    typeof opts.threshold === "number" && Number.isFinite(opts.threshold)
      ? opts.threshold
      : 0.8;
  return { mode, threshold: Math.min(0.9, Math.max(0.6, raw)) };
}

function parseMapping(
  oldTextRaw: unknown,
  newTextRaw: unknown,
  scopeRaw: unknown,
  optsRaw?: unknown,
): { mapping: TextMergeMapping } | { error: string } {
  const parsedTexts = parseMappingTexts(oldTextRaw, newTextRaw);
  if ("error" in parsedTexts) return parsedTexts;
  const scope = (scopeRaw ?? {}) as Partial<TextMergeScope>;
  const parsedScope: TextMergeScope = {
    description: scope.description === true,
    items: scope.items === true,
  };
  if (!parsedScope.description && !parsedScope.items) {
    return { error: "Pilih minimal satu bagian: deskripsi atau item." };
  }
  const { mode, threshold } = parseMergeOptions(optsRaw);
  return { mapping: { ...parsedTexts, scope: parsedScope, mode, threshold } };
}

function parseMappingTexts(
  oldTextRaw: unknown,
  newTextRaw: unknown,
): { oldText: string; newText: string } | { error: string } {
  const oldText = typeof oldTextRaw === "string" ? oldTextRaw.trim() : "";
  const newText = typeof newTextRaw === "string" ? newTextRaw.trim() : "";
  if (oldText.length < 2 || oldText.length > 80) {
    return { error: "Teks lama harus 2–80 karakter." };
  }
  if (!newText || newText.length > 120) {
    return { error: "Teks baru harus diisi (maks. 120 karakter)." };
  }
  if (normalizeMergePhrase(oldText) === normalizeMergePhrase(newText)) {
    return { error: "Teks baru harus berbeda dari teks lama." };
  }
  return { oldText, newText };
}

function relationName(
  relation: { name: string } | Array<{ name: string }> | null | undefined,
): string | null {
  if (!relation) return null;
  if (Array.isArray(relation)) return relation[0]?.name ?? null;
  return relation.name ?? null;
}

function revalidateMergeViews() {
  revalidatePath("/utilities/text-merge");
  revalidatePath("/transactions");
  revalidatePath("/dashboard");
  revalidatePath("/");
  revalidatePath("/budget");
  revalidatePath("/accounts");
  revalidatePath("/reports");
  revalidatePath("/tags");
}

/**
 * Find every transaction whose clean description and/or effective item names
 * contain the old phrase. Scans the full history in pages (this is a cleanup
 * tool, so a date window would silently miss older variants).
 */
export async function previewTextMerge(
  oldText: unknown,
  newText: unknown,
  scope: unknown,
  opts?: unknown,
): Promise<
  | { error: string }
  | { candidates: TextMergeCandidate[]; scanned: number; truncated: boolean }
> {
  const parsed = parseMapping(oldText, newText, scope, opts);
  if ("error" in parsed) return parsed;

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };

  const candidates: TextMergeCandidate[] = [];
  // Fuzzy scoring is cached per unique text for the whole preview scan, so
  // repeated descriptions/item names are scored only once.
  const fuzzyCache =
    parsed.mapping.mode === "fuzzy"
      ? new Map<string, FuzzyPhraseMatch | null>()
      : undefined;
  let scanned = 0;
  let truncated = false;

  for (let from = 0; ; from += PREVIEW_PAGE_SIZE) {
    const { data, error } = await supabase
      .from("transactions")
      .select(MERGE_SELECT)
      .eq("user_id", user.id)
      .order("transaction_date", { ascending: false })
      .order("id", { ascending: true })
      .range(from, from + PREVIEW_PAGE_SIZE - 1);

    if (error) return { error: "Gagal membaca transaksi." };
    const rows = (data ?? []) as unknown as MergeRow[];
    scanned += rows.length;

    for (const row of rows) {
      const hits = collectTextMergeHits(row, parsed.mapping, fuzzyCache);
      if (hits.length === 0) continue;
      candidates.push({
        id: row.id,
        type: row.type || "expense",
        transactionDate: row.transaction_date,
        amount: Number(row.amount) || 0,
        currency: row.currency || "IDR",
        categoryName: relationName(row.category),
        accountName: relationName(row.account),
        hits,
      });
      if (candidates.length >= PREVIEW_MAX_CANDIDATES) {
        truncated = true;
        break;
      }
    }

    if (truncated || rows.length < PREVIEW_PAGE_SIZE) break;
    if (scanned >= PREVIEW_MAX_SCAN) {
      truncated = true;
      break;
    }
  }

  return { candidates, scanned, truncated };
}

function parseSelections(
  raw: unknown,
): { selections: Map<string, TextMergeSelectionInput> } | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { error: "Pilih minimal satu transaksi." };
  }
  if (raw.length > APPLY_MAX_IDS) {
    return { error: `Maksimal ${APPLY_MAX_IDS} transaksi per sekali jalan.` };
  }
  const selections = new Map<string, TextMergeSelectionInput>();
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === "string" && record.id.length > 0 ? record.id : null;
    if (!id) continue;
    const itemIndexes = Array.isArray(record.itemIndexes)
      ? record.itemIndexes.filter(
          (value): value is number =>
            typeof value === "number" &&
            Number.isInteger(value) &&
            value >= 0 &&
            value < 10000,
        )
      : [];
    selections.set(id, {
      id,
      description: record.description === true,
      itemIndexes: Array.from(new Set(itemIndexes)),
    });
  }
  if (selections.size === 0) return { error: "Pilih minimal satu transaksi." };
  return { selections };
}

/**
 * Apply a mapping to the selected hits only. The client sends transaction ids
 * plus which hits (description / item indexes) stayed included — never the
 * resulting text — and every replacement is recomputed from the stored row.
 * Excluded hits (whole-transaction or per-item) are left byte-identical.
 */
export async function applyTextMerge(
  oldText: unknown,
  newText: unknown,
  selectionsRaw: unknown,
  opts?: unknown,
): Promise<{ error: string } | { success: true; updated: number; skipped: number }> {
  const parsedTexts = parseMappingTexts(oldText, newText);
  if ("error" in parsedTexts) return parsedTexts;
  const mergeOptions = parseMergeOptions(opts);
  const parsedSelections = parseSelections(selectionsRaw);
  if ("error" in parsedSelections) return parsedSelections;
  const { oldText: oldPhrase, newText: newPhrase } = parsedTexts;
  const selections = parsedSelections.selections;

  const { supabase, user } = await getCachedAuthClient();
  if (!user) return { error: "Unauthorized" };

  const { data, error } = await supabase
    .from("transactions")
    .select("id, description, items")
    .eq("user_id", user.id)
    .in("id", Array.from(selections.keys()));
  if (error) return { error: "Gagal membaca transaksi." };

  const byId = new Map<string, MergeRow>();
  for (const row of (data ?? []) as unknown as MergeRow[]) byId.set(row.id, row);

  let updated = 0;
  let skipped = 0;
  for (const selection of selections.values()) {
    const row = byId.get(selection.id);
    if (!row) {
      skipped += 1;
      continue;
    }
    const itemIndexSet = new Set(selection.itemIndexes);
    const description = rewriteDescriptionForMergeSelection(
      row.description,
      oldPhrase,
      newPhrase,
      { description: selection.description, itemIndexes: itemIndexSet },
      mergeOptions,
    );
    const storedItems = rewriteStoredItemsForMergeSelection(
      row.items,
      oldPhrase,
      newPhrase,
      itemIndexSet,
      mergeOptions,
    );
    if (!description.changed && !storedItems.changed) {
      skipped += 1;
      continue;
    }
    const { error: updateError } = await supabase
      .from("transactions")
      .update({
        description: description.result || null,
        ...(storedItems.changed ? { items: storedItems.items as unknown as Json } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", row.id)
      .eq("user_id", user.id);
    if (updateError) {
      skipped += 1;
      continue;
    }
    updated += 1;
  }

  if (updated > 0) revalidateMergeViews();
  return { success: true, updated, skipped };
}
