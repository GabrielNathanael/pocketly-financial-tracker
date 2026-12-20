/**
 * Pure parsing and guard helpers for the Pocky UPDATE drafts of accounts,
 * categories, goals and debts (migration 073 receipts).
 *
 * A finder in the orchestrator strips its verb, hands the rest here, and gets
 * back the target phrase plus only the new values the message stated
 * explicitly. Nothing is inferred: no marker ("jadi", "nama", "target"...), no
 * target, an unknown value or two conflicting values return null so the normal
 * chat path answers instead of drafting a guess.
 *
 * Dependency-free apart from the shared normalizer, so node:test covers it.
 */

import { normalizePockyText } from "./router.ts";

export const ACCOUNT_UPDATE_TYPES = [
  "bank",
  "cash",
  "ewallet",
  "credit_card",
  "investment",
] as const;

export type AccountUpdateType = (typeof ACCOUNT_UPDATE_TYPES)[number];

export function isAccountUpdateType(value: unknown): value is AccountUpdateType {
  return (
    typeof value === "string" &&
    (ACCOUNT_UPDATE_TYPES as readonly string[]).includes(value)
  );
}

export interface AccountUpdateValues {
  targetText: string;
  name?: string;
  type?: AccountUpdateType;
  icon?: string;
}

export interface CategoryUpdateValues {
  targetText: string;
  name?: string;
  icon?: string;
}

export interface GoalUpdateValues {
  targetText: string;
  name?: string;
  targetAmount?: number;
  targetDate?: string;
}

export interface DebtUpdateValues {
  targetText: string;
  counterpartyName?: string;
  dueDate?: string;
  notes?: string;
}

// ---------------------------------------------------------------------------
// Command splitting
// ---------------------------------------------------------------------------

/** Connectors that start the "new value" half ("jadi X", "to X"). */
const CONNECTOR_RE = /(?<![\p{L}\p{N}])(?:jadi|menjadi|to|into)(?![\p{L}\p{N}])/iu;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Trims and normalizes typography without lowercasing the user's values. */
function normalizeInput(text: string): string {
  return (text ?? "").normalize("NFKC").trim();
}

/** Quotes are formatting, never part of a stored name. */
function cleanValueText(text: string): string {
  return text
    .replace(/["'“”‘’]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

interface ValueLabel {
  field: string;
  /** Global, case-insensitive; created fresh per parse call. */
  pattern: RegExp;
}

function createLabel(field: string, words: string): ValueLabel {
  return {
    field,
    pattern: new RegExp(
      `(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`,
      "giu",
    ),
  };
}

function accountLabels(): ValueLabel[] {
  return [
    createLabel("name", "nama|name"),
    createLabel("type", "tipe|type|jenis"),
    createLabel("icon", "ikon|icon"),
  ];
}

function categoryLabels(): ValueLabel[] {
  return [createLabel("name", "nama|name"), createLabel("icon", "ikon|icon")];
}

function goalLabels(): ValueLabel[] {
  return [
    createLabel("name", "nama|name"),
    createLabel(
      "targetAmount",
      "target nominal|target amount|target|nominal|jumlah|amount",
    ),
    createLabel("targetDate", "target date|tanggal target|tanggal|tenggat|deadline"),
  ];
}

function debtLabels(): ValueLabel[] {
  return [
    createLabel("counterpartyName", "nama|name|pihak|counterparty"),
    createLabel("dueDate", "jatuh tempo|due date|tanggal|tenggat|deadline|due"),
    createLabel("notes", "catatan|notes|keterangan"),
  ];
}

/**
 * Splits the verb-less command into the target phrase and the value half at
 * the FIRST marker (a label or a jadi/to connector) that has something before
 * it. A label at index 0 ("target motor jadi 10jt") cannot be the split point:
 * it is far more likely part of the target name, so scanning continues.
 */
function splitUpdateText(
  input: string,
  labels: readonly ValueLabel[],
): { targetText: string; valueText: string } | null {
  const markers: Array<{ index: number; valueStart: number }> = [];
  const connectorPattern = new RegExp(CONNECTOR_RE.source, `${CONNECTOR_RE.flags}g`);
  for (const match of input.matchAll(connectorPattern)) {
    markers.push({ index: match.index ?? 0, valueStart: (match.index ?? 0) + match[0].length });
  }
  for (const label of labels) {
    const probe = new RegExp(label.pattern.source, label.pattern.flags);
    for (const match of input.matchAll(probe)) {
      markers.push({ index: match.index ?? 0, valueStart: match.index ?? 0 });
    }
  }
  markers.sort((a, b) => a.index - b.index);

  const marker = markers.find((entry) => entry.index > 0);
  if (!marker) return null;
  const targetText = input.slice(0, marker.index).trim();
  const valueText = input.slice(marker.valueStart).trim();
  if (!targetText || !valueText) return null;
  return { targetText, valueText };
}

interface ValueSegment {
  /** null = the unlabeled text before the first label. */
  field: string | null;
  text: string;
}

/** Splits the value half into an optional plain prefix plus labeled segments. */
function splitValueSegments(
  valueText: string,
  labels: readonly ValueLabel[],
): ValueSegment[] {
  const matches: Array<{ field: string; index: number; length: number }> = [];
  for (const label of labels) {
    for (const match of valueText.matchAll(label.pattern)) {
      matches.push({
        field: label.field,
        index: match.index ?? 0,
        length: match[0].length,
      });
    }
  }
  matches.sort((a, b) => a.index - b.index);
  const kept: typeof matches = [];
  let lastEnd = -1;
  for (const match of matches) {
    if (match.index < lastEnd) continue;
    kept.push(match);
    lastEnd = match.index + match.length;
  }
  if (kept.length === 0) return [{ field: null, text: valueText }];

  const segments: ValueSegment[] = [];
  if (kept[0].index > 0) {
    segments.push({ field: null, text: valueText.slice(0, kept[0].index) });
  }
  for (let i = 0; i < kept.length; i += 1) {
    const start = kept[i].index + kept[i].length;
    const end = i + 1 < kept.length ? kept[i + 1].index : valueText.length;
    segments.push({ field: kept[i].field, text: valueText.slice(start, end) });
  }
  return segments;
}

// ---------------------------------------------------------------------------
// Value readers
// ---------------------------------------------------------------------------

/** Real calendar date in YYYY-MM-DD (rejects 2026-02-31). */
function parseIsoDate(value: string): string | null {
  const text = value.trim();
  if (!ISO_DATE_RE.test(text)) return null;
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? text
    : null;
}

const AMOUNT_SCALE: Record<string, number> = {
  rb: 1_000,
  ribu: 1_000,
  k: 1_000,
  jt: 1_000_000,
  juta: 1_000_000,
  mio: 1_000_000,
};

/** Same token shape as the orchestrator's createAmountTokenRegex. */
function createAmountTokenRegex(): RegExp {
  return /(?<![\p{L}\p{N}])(?:(rp)\.?\s*|(idr)\s*|(\$)|(usd)\s*|(sgd)\s*)?(\d[\d.,]*)(?:(?:\s*(ribu|juta|mio|rb|jt))|(k))?(?![\p{L}\p{N}])/giu;
}

function parseAmountCore(raw: string): number | null {
  let core = raw.replace(/[.,]+$/, "");
  if (!core) return null;
  if (/^\d{1,3}(\.\d{3})+$/.test(core)) core = core.replace(/\./g, "");
  else if (/^\d{1,3}(,\d{3})+$/.test(core)) core = core.replace(/,/g, "");
  else if (/^\d+,\d{1,2}$/.test(core)) core = core.replace(",", ".");
  const value = Number.parseFloat(core.replace(/[^0-9.-]+/g, ""));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** True when the text is nothing but one bare number ("30000", "Rp 30.000"). */
function isWholeAmount(text: string): boolean {
  return /^(?:rp\.?\s*|idr\s*|\$|usd\s*|sgd\s*)?\d[\d.,]*$/iu.test(text.trim());
}

/**
 * First amount in the text. A bare integer only counts with `allowBare` (a
 * labeled value or a text that is entirely one number); otherwise it needs a
 * scale suffix, separator or currency, so "Liburan 2026" stays a name.
 */
function parseAmountValue(text: string, options: { allowBare: boolean }): number | null {
  const cleaned = text.replace(/^[\s:=→>-]+/u, "").trim();
  if (!cleaned) return null;
  for (const match of cleaned.matchAll(createAmountTokenRegex())) {
    const numeric = match[6];
    const suffix = (match[7] ?? match[8] ?? "").toLowerCase();
    const hasCurrency = Boolean(match[1] || match[2] || match[3] || match[4] || match[5]);
    if (!suffix && !hasCurrency && !/[.,]/.test(numeric) && !options.allowBare) continue;
    const core = parseAmountCore(numeric);
    if (core === null) continue;
    return core * (AMOUNT_SCALE[suffix] ?? 1);
  }
  return null;
}

function parseAccountTypeWord(value: string): AccountUpdateType | null {
  const normalized = normalizePockyText(value);
  if (!normalized) return null;
  const patterns: Array<[AccountUpdateType, RegExp]> = [
    ["credit_card", /^(?:kartu kredit|credit card)$/],
    ["ewallet", /^(?:e ?wallet|dompet digital|gopay|ovo|dana|shopeepay)$/],
    ["investment", /^(?:investasi|investment)$/],
    ["cash", /^(?:cash|tunai)$/],
    ["bank", /^(?:bank|rekening)$/],
  ];
  for (const [type, pattern] of patterns) {
    if (pattern.test(normalized)) return type;
  }
  return null;
}

/** Income/expense words: a category's type is not editable through Pocky. */
function isCategoryTypeWord(value: string): boolean {
  return /^(?:pemasukan|pendapatan|income|pengeluaran|expense)$/.test(
    normalizePockyText(value),
  );
}

/** Assigns once; a second, different value for the same field is a conflict. */
function assignOnce<T extends string | number>(
  current: T | undefined,
  next: T,
): T | undefined | null {
  if (current === undefined) return next;
  return current === next ? current : null;
}

// ---------------------------------------------------------------------------
// Account update
// ---------------------------------------------------------------------------

/**
 * "BCA jadi Bank Baru" / "BCA nama Bank Baru" / "BCA tipe cash" / "BCA ikon Wallet"
 * -> { targetText: "BCA", name/type/icon }.
 *
 * A bare connector value that is exactly a type word ("jadi cash") is
 * ambiguous between a rename and a type change, so it returns null; a type
 * change must be labeled ("tipe cash").
 */
export function parseAccountUpdateValues(text: string): AccountUpdateValues | null {
  const input = normalizeInput(text);
  if (!input) return null;
  const labels = accountLabels();
  const split = splitUpdateText(input, labels);
  if (!split) return null;

  let name: string | undefined;
  let type: AccountUpdateType | undefined;
  let icon: string | undefined;

  for (const segment of splitValueSegments(split.valueText, labels)) {
    const value = cleanValueText(segment.text);
    if (!value) continue;
    if (segment.field === null) {
      if (parseAccountTypeWord(value)) return null;
      const next = assignOnce(name, value);
      if (next === null) return null;
      name = next;
    } else if (segment.field === "name") {
      const next = assignOnce(name, value);
      if (next === null) return null;
      name = next;
    } else if (segment.field === "type") {
      const parsed = parseAccountTypeWord(value);
      if (!parsed) return null;
      const next = assignOnce(type, parsed);
      if (next === null) return null;
      type = next;
    } else if (segment.field === "icon") {
      const next = assignOnce(icon, value);
      if (next === null) return null;
      icon = next;
    }
  }

  if (name === undefined && type === undefined && icon === undefined) return null;
  // Bounds of the fields' own domain schemas: an over-long value would be
  // rejected after confirmation, so it is refused now instead.
  if (name !== undefined && name.length > 50) return null;
  if (icon !== undefined && icon.length > 100) return null;
  return {
    targetText: split.targetText,
    ...(name !== undefined ? { name } : {}),
    ...(type !== undefined ? { type } : {}),
    ...(icon !== undefined ? { icon } : {}),
  };
}

// ---------------------------------------------------------------------------
// Category update
// ---------------------------------------------------------------------------

/**
 * "Kopi jadi Kopi Pagi" / "Kopi nama Kopi Pagi" / "Kopi ikon Coffee" ->
 * { targetText, name?/icon? }. A category's type is not editable here: an
 * income/expense word as the new value refuses the draft.
 */
export function parseCategoryUpdateValues(text: string): CategoryUpdateValues | null {
  const input = normalizeInput(text);
  if (!input) return null;
  const labels = categoryLabels();
  const split = splitUpdateText(input, labels);
  if (!split) return null;

  let name: string | undefined;
  let icon: string | undefined;

  for (const segment of splitValueSegments(split.valueText, labels)) {
    const value = cleanValueText(segment.text);
    if (!value) continue;
    if (segment.field === null || segment.field === "name") {
      if (isCategoryTypeWord(value)) return null;
      const next = assignOnce(name, value);
      if (next === null) return null;
      name = next;
    } else if (segment.field === "icon") {
      const next = assignOnce(icon, value);
      if (next === null) return null;
      icon = next;
    }
  }

  if (name === undefined && icon === undefined) return null;
  if (name !== undefined && name.length > 255) return null;
  if (icon !== undefined && icon.length > 100) return null;
  return {
    targetText: split.targetText,
    ...(name !== undefined ? { name } : {}),
    ...(icon !== undefined ? { icon } : {}),
  };
}

// ---------------------------------------------------------------------------
// Goal update
// ---------------------------------------------------------------------------

/**
 * "Motor jadi 10jt" / "Motor target 10jt" / "Motor tanggal 2027-01-01" ->
 * { targetText, name?/targetAmount?/targetDate? }. A plain connector value is
 * read by shape (amount, then ISO date, then name).
 */
export function parseGoalUpdateValues(text: string): GoalUpdateValues | null {
  const input = normalizeInput(text);
  if (!input) return null;
  const labels = goalLabels();
  const split = splitUpdateText(input, labels);
  if (!split) return null;

  let name: string | undefined;
  let targetAmount: number | undefined;
  let targetDate: string | undefined;

  for (const segment of splitValueSegments(split.valueText, labels)) {
    const value = cleanValueText(segment.text);
    if (!value) continue;
    if (segment.field === null) {
      const amount = parseAmountValue(value, { allowBare: isWholeAmount(value) });
      if (amount !== null) {
        const next = assignOnce(targetAmount, amount);
        if (next === null) return null;
        targetAmount = next;
        continue;
      }
      const date = parseIsoDate(value);
      if (date) {
        const next = assignOnce(targetDate, date);
        if (next === null) return null;
        targetDate = next;
        continue;
      }
      const next = assignOnce(name, value);
      if (next === null) return null;
      name = next;
    } else if (segment.field === "name") {
      const next = assignOnce(name, value);
      if (next === null) return null;
      name = next;
    } else if (segment.field === "targetAmount") {
      const amount = parseAmountValue(value, { allowBare: true });
      if (amount === null) return null;
      const next = assignOnce(targetAmount, amount);
      if (next === null) return null;
      targetAmount = next;
    } else if (segment.field === "targetDate") {
      const date = parseIsoDate(value);
      if (!date) return null;
      const next = assignOnce(targetDate, date);
      if (next === null) return null;
      targetDate = next;
    }
  }

  if (name === undefined && targetAmount === undefined && targetDate === undefined) {
    return null;
  }
  if (name !== undefined && name.length > 255) return null;
  return {
    targetText: split.targetText,
    ...(name !== undefined ? { name } : {}),
    ...(targetAmount !== undefined ? { targetAmount } : {}),
    ...(targetDate !== undefined ? { targetDate } : {}),
  };
}

/**
 * Why a goal update must be refused, or null when it is safe. A challenge
 * goal's target/deadline are derived from its schedule and a paused goal is
 * mid-transition (resume shifts dates), so Pocky never rewrites those values.
 */
export type GoalUpdateBlockedReason = "paused" | "challenge";

export function goalUpdateBlockedReason(
  row: { status?: string | null; hasChallenge?: boolean },
  changes: { targetAmount?: boolean; targetDate?: boolean },
): GoalUpdateBlockedReason | null {
  if (!changes.targetAmount && !changes.targetDate) return null;
  if (row.hasChallenge) return "challenge";
  if (row.status === "paused") return "paused";
  return null;
}

// ---------------------------------------------------------------------------
// Debt update
// ---------------------------------------------------------------------------

/**
 * "Budi jatuh tempo 2027-01-01" / "Budi catatan perpanjangan" / "Budi jadi Andi"
 * -> { targetText, counterpartyName?/dueDate?/notes? }. A bare date after the
 * connector is ambiguous (rename vs due date), so dates need their label.
 */
export function parseDebtUpdateValues(text: string): DebtUpdateValues | null {
  const input = normalizeInput(text);
  if (!input) return null;
  const labels = debtLabels();
  const split = splitUpdateText(input, labels);
  if (!split) return null;

  let counterpartyName: string | undefined;
  let dueDate: string | undefined;
  let notes: string | undefined;

  for (const segment of splitValueSegments(split.valueText, labels)) {
    const value = cleanValueText(segment.text);
    if (!value) continue;
    if (segment.field === null) {
      // "Budi jadi 2027-01-01": a rename to a date-looking name or a due-date
      // change? Never guess.
      if (parseIsoDate(value)) return null;
      const next = assignOnce(counterpartyName, value);
      if (next === null) return null;
      counterpartyName = next;
    } else if (segment.field === "counterpartyName") {
      const next = assignOnce(counterpartyName, value);
      if (next === null) return null;
      counterpartyName = next;
    } else if (segment.field === "dueDate") {
      const date = parseIsoDate(value);
      if (!date) return null;
      const next = assignOnce(dueDate, date);
      if (next === null) return null;
      dueDate = next;
    } else if (segment.field === "notes") {
      const next = assignOnce(notes, value.slice(0, 500));
      if (next === null) return null;
      notes = next;
    }
  }

  if (counterpartyName === undefined && dueDate === undefined && notes === undefined) {
    return null;
  }
  if (counterpartyName !== undefined && counterpartyName.length > 255) return null;
  return {
    targetText: split.targetText,
    ...(counterpartyName !== undefined ? { counterpartyName } : {}),
    ...(dueDate !== undefined ? { dueDate } : {}),
    ...(notes !== undefined ? { notes } : {}),
  };
}
