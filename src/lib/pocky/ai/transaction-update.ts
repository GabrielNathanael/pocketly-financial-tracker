/**
 * Pure helpers for the Pocky "update transaction" draft (migration 073).
 *
 * Two jobs, both dependency-free so node:test can cover them:
 * - parseTransactionUpdateValues splits "ubah transaksi kopi 30rb jadi 50rb"
 *   into the target phrase ("kopi 30rb", matched against recent rows by the
 *   orchestrator exactly like the delete finder) and the new values
 *   (amount 50000).
 * - buildTransactionSnapshot / readTransactionSnapshot own the JSON-safe
 *   whitelist stored in pocky_action_receipts.snapshot, so Undo can restore
 *   the pre-update row through the same domain update action.
 *
 * Nothing here talks to Supabase and nothing guesses: unparseable input or a
 * row that cannot be restored safely returns null.
 */

/** Scale suffixes shared with the orchestrator's draft amount parser. */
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

/** Field labels that start the "new value" half of an update command. */
function createValueLabelRegex(): RegExp {
  return /(?<![\p{L}\p{N}])(nominalnya|nominal|jumlahnya|jumlah|amount|keterangannya|keterangan|deskripsinya|deskripsi|description)(?![\p{L}\p{N}])/giu;
}

/** Connectors that start the "new value" half ("jadi 30rb", "to 30k"). */
function createValueConnectorRegex(): RegExp {
  return /(?<![\p{L}\p{N}])(jadi|menjadi|to|into)(?![\p{L}\p{N}])/iu;
}

const LEADING_CONNECTOR_RE = /^\s*(?:jadi|menjadi|to|into)(?![\p{L}\p{N}])/iu;
const LEADING_SEPARATOR_RE = /^[\s:=→>-]+/u;

function isAmountLabel(label: string): boolean {
  return (
    label === "nominalnya" ||
    label === "nominal" ||
    label === "jumlahnya" ||
    label === "jumlah" ||
    label === "amount"
  );
}

/** Numeric core -> positive number (same grouping rules as the orchestrator). */
function parseAmountCore(raw: string): number | null {
  let core = raw.replace(/[.,]+$/, "");
  if (!core) return null;
  if (/^\d{1,3}(\.\d{3})+$/.test(core)) core = core.replace(/\./g, "");
  else if (/^\d{1,3}(,\d{3})+$/.test(core)) core = core.replace(/,/g, "");
  else if (/^\d+,\d{1,2}$/.test(core)) core = core.replace(",", ".");
  // Mirrors parseFormattedNumber: strip everything but digits, dot and minus.
  const value = Number.parseFloat(core.replace(/[^0-9.-]+/g, ""));
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * First amount in `text`. A bare integer only counts with `allowBare` (after an
 * explicit marker like "jadi"/"nominalnya"); otherwise it needs a scale
 * suffix, separator or currency, exactly like the create draft parser.
 */
function parseAmount(text: string, options: { allowBare: boolean }): number | undefined {
  const cleaned = text
    .replace(LEADING_SEPARATOR_RE, "")
    .replace(LEADING_CONNECTOR_RE, "")
    .trim();
  if (!cleaned) return undefined;
  for (const match of cleaned.matchAll(createAmountTokenRegex())) {
    const numeric = match[6];
    const suffix = (match[7] ?? match[8] ?? "").toLowerCase();
    const hasCurrency = Boolean(match[1] || match[2] || match[3] || match[4] || match[5]);
    if (!suffix && !hasCurrency && !/[.,]/.test(numeric) && !options.allowBare) continue;
    const core = parseAmountCore(numeric);
    if (core === null) continue;
    return core * (AMOUNT_SCALE[suffix] ?? 1);
  }
  return undefined;
}

/** True when the text is nothing but one bare number ("30000", "Rp 30.000"). */
function isWholeAmount(text: string): boolean {
  const cleaned = text
    .replace(LEADING_SEPARATOR_RE, "")
    .replace(LEADING_CONNECTOR_RE, "")
    .trim();
  return /^(?:rp\.?\s*|idr\s*|\$|usd\s*|sgd\s*)?\d[\d.,]*$/iu.test(cleaned);
}

/** New description text: drop connectors/quotes, collapse spaces, bound it. */
function cleanValueText(text: string): string {
  return text
    .replace(LEADING_CONNECTOR_RE, "")
    .replace(LEADING_SEPARATOR_RE, "")
    .replace(/["'“”‘’]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

export interface TransactionUpdateValues {
  /** The text before the first value marker: what identifies the row. */
  targetText: string;
  amount?: number;
  description?: string;
}

/**
 * "kopi 30rb jadi 50rb" / "kopi nominalnya 30rb" / "kopi keterangannya jadi
 * Kopi Susu" -> { targetText, amount?, description? }.
 *
 * The split happens at the FIRST explicit marker (a field label or a
 * jadi/menjadi/to connector); everything after it is parsed as new values.
 * With no marker, or no recognizable new value, it returns null so the normal
 * chat path answers instead of drafting a guess.
 */
export function parseTransactionUpdateValues(text: string): TransactionUpdateValues | null {
  const input = (text ?? "").normalize("NFKC").trim();
  if (!input) return null;

  let markerIndex: number | null = null;
  for (const regex of [createValueLabelRegex(), createValueConnectorRegex()]) {
    const match = regex.exec(input);
    if (match && (markerIndex === null || (match.index ?? 0) < markerIndex)) {
      markerIndex = match.index ?? 0;
    }
  }
  if (markerIndex === null) return null;

  const targetText = input.slice(0, markerIndex).trim();
  const valueText = input.slice(markerIndex).trim();
  if (!targetText || !valueText) return null;

  let amount: number | undefined;
  let description: string | undefined;

  // Labeled segments: "nominalnya 30rb", "keterangannya jadi Kopi".
  const labels = [...valueText.matchAll(createValueLabelRegex())];
  for (let i = 0; i < labels.length; i += 1) {
    const start = (labels[i].index ?? 0) + labels[i][0].length;
    const end =
      i + 1 < labels.length ? (labels[i + 1].index ?? valueText.length) : valueText.length;
    const segment = valueText.slice(start, end);
    if (isAmountLabel(labels[i][1].toLowerCase())) {
      const parsed = parseAmount(segment, { allowBare: true });
      if (parsed !== undefined) amount = parsed;
    } else {
      const parsed = cleanValueText(segment);
      if (parsed) description = parsed;
    }
  }

  // Unlabeled text before the first label (or the whole value half): "jadi
  // 30rb" is an amount, "jadi Kopi Susu" is a description.
  const plainEnd = labels.length > 0 ? (labels[0].index ?? valueText.length) : valueText.length;
  const plain = valueText.slice(0, plainEnd).trim();
  if (plain) {
    const parsedAmount = parseAmount(plain, { allowBare: isWholeAmount(plain) });
    if (parsedAmount !== undefined) {
      amount ??= parsedAmount;
    } else {
      const parsedDescription = cleanValueText(plain);
      if (parsedDescription) description ??= parsedDescription;
    }
  }

  if (amount === undefined && description === undefined) return null;
  return {
    targetText,
    ...(amount !== undefined ? { amount } : {}),
    ...(description !== undefined ? { description } : {}),
  };
}

// ---------------------------------------------------------------------------
// Undo snapshot whitelist (pocky_action_receipts.snapshot, migration 073)
// ---------------------------------------------------------------------------

/**
 * The pre-update values Undo replays through updateTransaction. Only fields
 * that action consumes are kept - never the whole row, which also carries
 * user_id and other auth-bearing columns.
 */
export interface TransactionSnapshot {
  version: 1;
  id: string;
  type: "income" | "expense";
  amount: number;
  currency: string | null;
  categoryId: string;
  accountId: string;
  transactionDate: string;
  description: string | null;
  tags: string[];
  items: unknown[] | null;
  /** Payment legs in sort order; null for a legacy single-leg row. */
  payments: Array<{ accountId: string; amount: number }> | null;
}

export const TRANSACTION_SNAPSHOT_VERSION = 1;

interface SnapshotRowInput {
  id: string;
  type: string | null;
  amount: number | string | null;
  currency?: string | null;
  category_id: string | null;
  account_id: string | null;
  transaction_date: string | null;
  description?: string | null;
  tags?: unknown;
  items?: unknown;
}

interface SnapshotSplitInput {
  account_id: string | null;
  amount: number | string | null;
  sort_order?: number | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A calendar date or a full ISO instant (transaction_date is TIMESTAMPTZ). */
const DATE_OR_INSTANT_RE = /^\d{4}-\d{2}-\d{2}(?:[T ][0-9:.+Z-]+)?$/;

function toPositiveAmount(value: unknown): number | null {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

const TAG_RE = /^[a-z0-9_-]{1,40}$/;
const TAGS_MAX = 10;
const ITEMS_MAX = 200;

/**
 * Keys transactionItemSchema accepts. Anything else would be stripped by the
 * domain schema on restore, so the row is refused instead of captured lossily
 * (same rule as the transaction delete snapshot in entity-snapshots.ts).
 */
const ITEM_KEYS = new Set([
  "name",
  "quantity",
  "price",
  "subtotal",
  "discountMode",
  "portion",
  "shareCount",
  "mySubtotal",
]);

function readItemText(
  value: unknown,
  max: number,
  requirePositive: boolean,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.length > max) return null;
  if (requirePositive) {
    const numeric = Number.parseFloat(value);
    if (!Number.isFinite(numeric) || numeric <= 0) return null;
  }
  return value;
}

/** Whitelists one stored item; null when updateTransaction would change it. */
function readSnapshotItem(value: unknown): Record<string, unknown> | null {
  if (!isPlainObject(value)) return null;
  for (const key of Object.keys(value)) {
    if (!ITEM_KEYS.has(key)) return null;
  }
  if (typeof value.name !== "string" || value.name.length > 200) return null;
  const quantity = readItemText(value.quantity, 40, true);
  const price = readItemText(value.price, 40, false);
  const subtotal = readItemText(value.subtotal, 40, false);
  const shareCount = readItemText(value.shareCount, 40, true);
  const mySubtotal = readItemText(value.mySubtotal, 40, false);
  if (
    quantity === null ||
    price === null ||
    subtotal === null ||
    shareCount === null ||
    mySubtotal === null
  ) {
    return null;
  }
  const item: Record<string, unknown> = { name: value.name };
  if (quantity !== undefined) item.quantity = quantity;
  if (price !== undefined) item.price = price;
  if (subtotal !== undefined) item.subtotal = subtotal;
  if (shareCount !== undefined) item.shareCount = shareCount;
  if (mySubtotal !== undefined) item.mySubtotal = mySubtotal;
  if (value.discountMode !== undefined) {
    if (value.discountMode !== "%" && value.discountMode !== "amount") return null;
    item.discountMode = value.discountMode;
  }
  if (value.portion !== undefined) {
    if (typeof value.portion !== "boolean") return null;
    item.portion = value.portion;
  }
  return item;
}

/**
 * Whitelist one transaction row (plus its legs, when split) into the snapshot.
 * Returns null when an essential field is missing or a leg is malformed: an
 * unrestorable row must never produce an Undo receipt.
 */
export function buildTransactionSnapshot(
  row: SnapshotRowInput,
  splits?: ReadonlyArray<SnapshotSplitInput> | null,
): TransactionSnapshot | null {
  if (!row || typeof row.id !== "string" || !UUID_RE.test(row.id)) return null;
  if (row.type !== "income" && row.type !== "expense") return null;
  const amount = toPositiveAmount(row.amount);
  const categoryId = typeof row.category_id === "string" ? row.category_id : "";
  const accountId = typeof row.account_id === "string" ? row.account_id : "";
  // Kept exactly as stored: transaction_date is TIMESTAMPTZ, and
  // updateTransaction passes a full instant through unchanged - so Undo
  // restores the same moment, not a re-anchored calendar date.
  const transactionDate =
    typeof row.transaction_date === "string" ? row.transaction_date.trim() : "";
  if (
    amount === null ||
    !UUID_RE.test(categoryId) ||
    !UUID_RE.test(accountId) ||
    !DATE_OR_INSTANT_RE.test(transactionDate)
  ) {
    return null;
  }

  // Refused, never filtered: a tag that would be dropped, re-normalized or
  // truncated by the restore would come back different.
  if (!Array.isArray(row.tags) || row.tags.length > TAGS_MAX) return null;
  const tags: string[] = [];
  for (const tag of row.tags) {
    if (typeof tag !== "string" || !TAG_RE.test(tag) || tags.includes(tag)) return null;
    tags.push(tag);
  }

  let items: unknown[] | null = null;
  if (row.items !== null && row.items !== undefined) {
    if (!Array.isArray(row.items) || row.items.length > ITEMS_MAX) return null;
    items = [];
    for (const rawItem of row.items) {
      const item = readSnapshotItem(rawItem);
      if (!item) return null;
      items.push(item);
    }
    // updateTransaction normalizes an empty list away: [] would come back
    // different, so refuse it like the delete snapshot does.
    if (items.length === 0) return null;
  }

  let payments: TransactionSnapshot["payments"] = null;
  if (splits && splits.length > 0) {
    const sorted = [...splits].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    const legs: Array<{ accountId: string; amount: number }> = [];
    for (const split of sorted) {
      const legAccount = typeof split.account_id === "string" ? split.account_id : "";
      const legAmount = toPositiveAmount(split.amount);
      if (!UUID_RE.test(legAccount) || legAmount === null) return null;
      legs.push({ accountId: legAccount, amount: legAmount });
    }
    // A duplicate account means the stored legs are not trustworthy.
    if (new Set(legs.map((leg) => leg.accountId)).size !== legs.length) return null;
    payments = legs;
  }

  const currency =
    typeof row.currency === "string" && /^[A-Za-z]{3}$/.test(row.currency)
      ? row.currency.toUpperCase()
      : null;

  return {
    version: TRANSACTION_SNAPSHOT_VERSION,
    id: row.id,
    type: row.type,
    amount,
    currency,
    categoryId,
    accountId,
    transactionDate,
    description: typeof row.description === "string" ? row.description : null,
    tags,
    items,
    payments,
  };
}

/**
 * Parse a stored snapshot receipt back into the restore shape. It reuses the
 * whitelist builder, so a hand-edited or tampered receipt can never smuggle
 * extra fields into the domain update.
 */
export function readTransactionSnapshot(value: unknown): TransactionSnapshot | null {
  if (!isPlainObject(value)) return null;
  if (value.version !== TRANSACTION_SNAPSHOT_VERSION) return null;

  const rawPayments = value.payments;
  let payments: SnapshotSplitInput[] | null = null;
  if (Array.isArray(rawPayments)) {
    payments = [];
    for (const leg of rawPayments) {
      if (!isPlainObject(leg)) return null;
      payments.push({
        account_id: typeof leg.accountId === "string" ? leg.accountId : null,
        amount: typeof leg.amount === "number" ? leg.amount : null,
      });
    }
  }

  return buildTransactionSnapshot(
    {
      id: typeof value.id === "string" ? value.id : "",
      type: value.type === "income" || value.type === "expense" ? value.type : null,
      amount: typeof value.amount === "number" ? value.amount : null,
      currency: typeof value.currency === "string" ? value.currency : null,
      category_id: typeof value.categoryId === "string" ? value.categoryId : null,
      account_id: typeof value.accountId === "string" ? value.accountId : null,
      transaction_date:
        typeof value.transactionDate === "string" ? value.transactionDate : null,
      description: typeof value.description === "string" ? value.description : null,
      tags: value.tags,
      items: value.items,
    },
    payments,
  );
}
