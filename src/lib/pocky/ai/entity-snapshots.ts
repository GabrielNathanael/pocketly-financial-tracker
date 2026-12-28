/**
 * Pure whitelist builders/readers for the undo snapshots of Pocky DELETE,
 * UPDATE and toggle drafts (migrations 073/074).
 *
 * A delete receipt remembers exactly the fields the module's domain create
 * action needs to re-create the row, so Undo restores it through that same
 * action instead of raw SQL. An update receipt remembers the pre-update values
 * the module's domain update action consumes, so Undo replays them through
 * that same action. A toggle receipt remembers the pre-toggle isActive.
 * Nothing here talks to Supabase and nothing guesses: a row missing an
 * essential field returns null and the caller refuses the action instead of
 * leaving an un-undoable change.
 *
 * Snapshots are JSON-safe whitelists - never the whole row, which would carry
 * user_id and other auth-bearing columns. Readers re-run the same whitelist, so
 * a hand-edited or tampered receipt can never smuggle extra fields into a
 * domain action.
 */

import {
  MAX_TAGS_PER_TRANSACTION,
  normalizeTag,
  normalizeTagList,
} from "../../tags/tag-utils.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURRENCY_RE = /^[A-Za-z]{3}$/;
/** Calendar dates (DATE columns). */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A calendar date or a full ISO instant (TIMESTAMPTZ columns). */
const DATE_OR_INSTANT_RE = /^\d{4}-\d{2}-\d{2}(?:[T ][0-9:.+Z-]+)?$/;

export const ENTITY_SNAPSHOT_VERSION = 1;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function readUuid(value: unknown): string | null {
  return typeof value === "string" && UUID_RE.test(value) ? value : null;
}

function readPositiveAmount(value: unknown): number | null {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : null;
}

function readNonNegativeAmount(value: unknown): number | null {
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

function readCurrency(value: unknown): string | null {
  return typeof value === "string" && CURRENCY_RE.test(value) ? value.toUpperCase() : null;
}

/** Trimmed 1..max characters, or null when empty/too long/not a string. */
function readBoundedText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length > 0 && text.length <= max ? text : null;
}

/** null for a missing value, a string up to max, or undefined when invalid. */
function readOptionalText(value: unknown, max: number): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;
  return value.length <= max ? value : undefined;
}

function readBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function readDate(value: unknown): string | null {
  return typeof value === "string" && DATE_RE.test(value) ? value : null;
}

function readInstant(value: unknown): string | null {
  return typeof value === "string" && DATE_OR_INSTANT_RE.test(value) ? value.trim() : null;
}

/** Normalizes a stored TIMESTAMPTZ to the ISO form the domain schemas accept. */
function readIsoInstant(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !value.trim()) return undefined;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

/** A signed money amount that survives the domain's 2-decimal rounding. */
function readSignedMoneyAmount(value: unknown): number | null {
  let amount: number;
  if (typeof value === "number") amount = value;
  else if (typeof value === "string" && value.trim() !== "") amount = Number(value);
  else return null;
  if (!Number.isFinite(amount)) return null;
  return Math.abs(Math.round(amount * 100) - amount * 100) < 1e-6 ? amount : null;
}

/**
 * Restore progress id: null when absent, the id when valid, undefined for
 * anything tampered (extra keys, wrong key, non-uuid value).
 */
function readRestoreId(
  value: unknown,
  key: "goalId" | "accountId" | "categoryId",
): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (!isPlainObject(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== key) return undefined;
  const id = readUuid(value[key]);
  return id ?? undefined;
}

// ---------------------------------------------------------------------------
// Pinned template (restored through createDbPinnedTemplate)
// ---------------------------------------------------------------------------

export interface PinnedTemplateSnapshot {
  version: 1;
  module: "pinnedTemplate";
  id: string;
  name: string;
  accountId: string;
  categoryId: string;
  type: "income" | "expense";
  amount: number;
  currency: string;
  description: string | null;
}

export interface PinnedTemplateRowInput {
  id: string;
  name: string | null;
  account_id: string | null;
  category_id: string | null;
  type: string | null;
  amount: number | string | null;
  currency: string | null;
  description?: string | null;
}

/** Whitelist one pinned template row; null when it could not be re-created. */
export function buildPinnedTemplateSnapshot(
  row: PinnedTemplateRowInput,
): PinnedTemplateSnapshot | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const name = readBoundedText(row.name, 255);
  const accountId = readUuid(row.account_id);
  const categoryId = readUuid(row.category_id);
  const type = row.type === "income" || row.type === "expense" ? row.type : null;
  const amount = readPositiveAmount(row.amount);
  const currency = readCurrency(row.currency);
  const description = readOptionalText(row.description, 500);
  if (
    !id ||
    !name ||
    !accountId ||
    !categoryId ||
    !type ||
    amount === null ||
    !currency ||
    description === undefined
  ) {
    return null;
  }
  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "pinnedTemplate",
    id,
    name,
    accountId,
    categoryId,
    type,
    amount,
    currency,
    description,
  };
}

export function readPinnedTemplateSnapshot(value: unknown): PinnedTemplateSnapshot | null {
  if (!isPlainObject(value)) return null;
  return buildPinnedTemplateSnapshot({
    id: typeof value.id === "string" ? value.id : "",
    name: typeof value.name === "string" ? value.name : null,
    account_id: typeof value.accountId === "string" ? value.accountId : null,
    category_id: typeof value.categoryId === "string" ? value.categoryId : null,
    type: value.type === "income" || value.type === "expense" ? value.type : null,
    amount: typeof value.amount === "number" ? value.amount : null,
    currency: typeof value.currency === "string" ? value.currency : null,
    description:
      value.description === null
        ? null
        : typeof value.description === "string"
          ? value.description
          : undefined,
  });
}

// ---------------------------------------------------------------------------
// Tag rule (restored through createTagRule)
// ---------------------------------------------------------------------------

export type TagRuleSnapshotField = "description" | "category" | "account" | "type";
export type TagRuleSnapshotOperator = "contains" | "equals";

export interface TagRuleSnapshot {
  version: 1;
  module: "tagRule";
  id: string;
  field: TagRuleSnapshotField;
  operator: TagRuleSnapshotOperator;
  value: string;
  tags: string[];
  isActive: boolean;
  priority: number;
}

export interface TagRuleRowInput {
  id: string;
  field: string | null;
  operator: string | null;
  value: string | null;
  tags: unknown;
  is_active: boolean | null;
  priority?: number | string | null;
}

const TAG_RULE_FIELDS: readonly TagRuleSnapshotField[] = [
  "description",
  "category",
  "account",
  "type",
];

/** Whitelist one tag rule row; null when createTagRule would reject it. */
export function buildTagRuleSnapshot(row: TagRuleRowInput): TagRuleSnapshot | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const field = TAG_RULE_FIELDS.find((entry) => entry === row.field) ?? null;
  const operator =
    row.operator === "contains" || row.operator === "equals" ? row.operator : null;
  // createTagRule trims on restore: a stored value with outside spaces would
  // come back different, so it is refused instead.
  const rawValue = typeof row.value === "string" ? row.value : "";
  if (rawValue !== rawValue.trim()) return null;
  const value = readBoundedText(rawValue, 200);
  const isActive = readBoolean(row.is_active);
  // createTagRule forces equals for every non-description rule; a stored
  // "contains" there would silently change meaning on restore.
  if (!id || !field || !operator || !value || isActive === null) return null;
  if (field !== "description" && operator !== "equals") return null;

  const rawTags = Array.isArray(row.tags) ? row.tags : [];
  // Never drop a stored tag silently: an invalid element means the row cannot
  // be restored exactly, so the whole snapshot is refused. createTagRule
  // re-normalizes on restore, so only already-normalized tags are exact.
  if (!rawTags.every((tag): tag is string => typeof tag === "string")) return null;
  if (rawTags.some((tag) => !/^[a-z0-9_-]{1,40}$/.test(tag))) return null;
  const tags = [...rawTags];
  if (tags.length === 0 || tags.length > 10) return null;

  const rawPriority = Number(row.priority ?? 0);
  const priority = Number.isFinite(rawPriority)
    ? Math.min(Math.max(Math.trunc(rawPriority), 0), 1000)
    : 0;

  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "tagRule",
    id,
    field,
    operator,
    value,
    tags,
    isActive,
    priority,
  };
}

export function readTagRuleSnapshot(value: unknown): TagRuleSnapshot | null {
  if (!isPlainObject(value)) return null;
  return buildTagRuleSnapshot({
    id: typeof value.id === "string" ? value.id : "",
    field: typeof value.field === "string" ? value.field : null,
    operator: typeof value.operator === "string" ? value.operator : null,
    value: typeof value.value === "string" ? value.value : null,
    tags: value.tags,
    is_active: typeof value.isActive === "boolean" ? value.isActive : null,
    priority: typeof value.priority === "number" ? value.priority : null,
  });
}

// ---------------------------------------------------------------------------
// Budget (restored through setBudget)
// ---------------------------------------------------------------------------

export interface BudgetSnapshot {
  version: 1;
  module: "budget";
  id: string;
  categoryId: string;
  amount: number;
  currency: string;
  periodStartDate: string;
}

export interface BudgetRowInput {
  id: string;
  category_id: string | null;
  amount: number | string | null;
  currency: string | null;
  period_start_date: string | null;
}

/** Whitelist one budget row; null when setBudget would reject it. */
export function buildBudgetSnapshot(row: BudgetRowInput): BudgetSnapshot | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const categoryId = readUuid(row.category_id);
  // budgets.amount only has a >= 0 check; setBudget accepts the same.
  const amount = readNonNegativeAmount(row.amount);
  const currency = readCurrency(row.currency);
  const periodStartDate = readDate(row.period_start_date);
  if (!id || !categoryId || amount === null || !currency || !periodStartDate) return null;
  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "budget",
    id,
    categoryId,
    amount,
    currency,
    periodStartDate,
  };
}

export function readBudgetSnapshot(value: unknown): BudgetSnapshot | null {
  if (!isPlainObject(value)) return null;
  return buildBudgetSnapshot({
    id: typeof value.id === "string" ? value.id : "",
    category_id: typeof value.categoryId === "string" ? value.categoryId : null,
    amount: typeof value.amount === "number" ? value.amount : null,
    currency: typeof value.currency === "string" ? value.currency : null,
    period_start_date: typeof value.periodStartDate === "string" ? value.periodStartDate : null,
  });
}

// ---------------------------------------------------------------------------
// Recurring schedule (restored through createRecurringTransaction)
// ---------------------------------------------------------------------------

export type RecurringSnapshotFrequency = "daily" | "weekly" | "monthly" | "yearly";

export interface RecurringSnapshot {
  version: 1;
  module: "recurring";
  id: string;
  name: string;
  type: "income" | "expense";
  amount: number;
  currency: string;
  accountId: string;
  categoryId: string | null;
  frequency: RecurringSnapshotFrequency;
  intervalCount: number;
  startDate: string;
  nextDueDate: string;
  endDate: string | null;
  isActive: boolean;
  autoProcess: boolean;
  notes: string | null;
  /** Not part of the create input: restored by a metadata update after it. */
  anchorDay: number | null;
  lastProcessedDate: string | null;
}

export interface RecurringRowInput {
  id: string;
  name: string | null;
  type: string | null;
  amount: number | string | null;
  currency: string | null;
  account_id: string | null;
  category_id: string | null;
  frequency: string | null;
  interval_count: number | string | null;
  start_date: string | null;
  next_due_date: string | null;
  end_date: string | null;
  is_active: boolean | null;
  auto_process: boolean | null;
  notes: string | null;
  anchor_day?: number | string | null;
  last_processed_date?: string | null;
}

const RECURRING_FREQUENCIES: readonly RecurringSnapshotFrequency[] = [
  "daily",
  "weekly",
  "monthly",
  "yearly",
];

/** Whitelist one recurring schedule; null when createRecurringTransaction would reject it. */
export function buildRecurringSnapshot(row: RecurringRowInput): RecurringSnapshot | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const name = readBoundedText(row.name, 255);
  const type = row.type === "income" || row.type === "expense" ? row.type : null;
  const amount = readPositiveAmount(row.amount);
  const currency = readCurrency(row.currency);
  const accountId = readUuid(row.account_id);
  const categoryId = row.category_id === null || row.category_id === undefined
    ? null
    : readUuid(row.category_id);
  const frequency = RECURRING_FREQUENCIES.find((entry) => entry === row.frequency) ?? null;
  const intervalCount = Number(row.interval_count ?? 1);
  const startDate = readDate(row.start_date);
  const nextDueDate = readDate(row.next_due_date);
  const endDate = row.end_date === null || row.end_date === undefined
    ? null
    : readDate(row.end_date);
  const isActive = readBoolean(row.is_active);
  const autoProcess = readBoolean(row.auto_process ?? false);
  const notes = readOptionalText(row.notes, 500);
  const lastProcessedDate = row.last_processed_date === null || row.last_processed_date === undefined
    ? null
    : readDate(row.last_processed_date);
  const rawAnchorDay = Number(row.anchor_day);
  const anchorDay =
    Number.isInteger(rawAnchorDay) && rawAnchorDay >= 1 && rawAnchorDay <= 31
      ? rawAnchorDay
      : null;
  // A stored value that does not survive its whitelist means the row cannot be
  // restored exactly: reject instead of silently dropping the field.
  const categoryInvalid =
    categoryId === null && row.category_id !== null && row.category_id !== undefined;
  const endDateInvalid =
    endDate === null && row.end_date !== null && row.end_date !== undefined;
  const lastProcessedInvalid =
    lastProcessedDate === null &&
    row.last_processed_date !== null &&
    row.last_processed_date !== undefined;

  if (
    !id ||
    !name ||
    !type ||
    amount === null ||
    !currency ||
    !accountId ||
    categoryInvalid ||
    !frequency ||
    !Number.isInteger(intervalCount) ||
    intervalCount < 1 ||
    !startDate ||
    !nextDueDate ||
    endDateInvalid ||
    isActive === null ||
    autoProcess === null ||
    notes === undefined ||
    lastProcessedInvalid
  ) {
    return null;
  }
  // The domain schema refuses an end date before the next occurrence.
  if (endDate && endDate.slice(0, 10) < nextDueDate.slice(0, 10)) return null;

  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "recurring",
    id,
    name,
    type,
    amount,
    currency,
    accountId,
    categoryId,
    frequency,
    intervalCount,
    startDate,
    nextDueDate,
    endDate,
    isActive,
    autoProcess,
    notes,
    anchorDay,
    lastProcessedDate,
  };
}

export function readRecurringSnapshot(value: unknown): RecurringSnapshot | null {
  if (!isPlainObject(value)) return null;
  return buildRecurringSnapshot({
    id: typeof value.id === "string" ? value.id : "",
    name: typeof value.name === "string" ? value.name : null,
    type: value.type === "income" || value.type === "expense" ? value.type : null,
    amount: typeof value.amount === "number" ? value.amount : null,
    currency: typeof value.currency === "string" ? value.currency : null,
    account_id: typeof value.accountId === "string" ? value.accountId : null,
    category_id: typeof value.categoryId === "string" ? value.categoryId : null,
    frequency: typeof value.frequency === "string" ? value.frequency : null,
    interval_count: typeof value.intervalCount === "number" ? value.intervalCount : null,
    start_date: typeof value.startDate === "string" ? value.startDate : null,
    next_due_date: typeof value.nextDueDate === "string" ? value.nextDueDate : null,
    end_date: typeof value.endDate === "string" ? value.endDate : null,
    is_active: typeof value.isActive === "boolean" ? value.isActive : null,
    auto_process: typeof value.autoProcess === "boolean" ? value.autoProcess : null,
    notes: typeof value.notes === "string" ? value.notes : null,
    anchor_day: typeof value.anchorDay === "number" ? value.anchorDay : null,
    last_processed_date:
      typeof value.lastProcessedDate === "string" ? value.lastProcessedDate : null,
  });
}

// ---------------------------------------------------------------------------
// Transfer / investment cash transfer (restored through createTransfer or
// createInvestmentCashTransfer)
// ---------------------------------------------------------------------------

export type TransferSnapshotModule = "transfer" | "investmentCashTransfer";

export interface TransferSnapshot {
  version: 1;
  module: TransferSnapshotModule;
  id: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  /** Stored net_amount: the amount that arrived at the destination. */
  receivedAmount: number | null;
  feeAmount: number;
  feeCurrency: string | null;
  exchangeRateUsed: number | null;
  exchangeRateAsOf: string | null;
  exchangeRateSource: string | null;
  description: string | null;
  transferDate: string;
}

export interface TransferRowInput {
  id: string;
  from_account_id: string | null;
  to_account_id: string | null;
  amount: number | string | null;
  net_amount?: number | string | null;
  fee_amount?: number | string | null;
  fee_currency?: string | null;
  exchange_rate_used?: number | string | null;
  exchange_rate_as_of?: string | null;
  exchange_rate_source?: string | null;
  description?: string | null;
  transfer_date: string | null;
}

/** Whitelist one transfer row for its module's restore action. */
export function buildTransferSnapshot(
  row: TransferRowInput,
  module: TransferSnapshotModule,
): TransferSnapshot | null {
  if (!row || (module !== "transfer" && module !== "investmentCashTransfer")) return null;
  const id = readUuid(row.id);
  const fromAccountId = readUuid(row.from_account_id);
  const toAccountId = readUuid(row.to_account_id);
  if (!id || !fromAccountId || !toAccountId || fromAccountId === toAccountId) return null;
  const amount = readPositiveAmount(row.amount);
  if (amount === null) return null;
  const receivedAmount =
    row.net_amount === null || row.net_amount === undefined
      ? null
      : readPositiveAmount(row.net_amount);
  if (receivedAmount === null && row.net_amount !== null && row.net_amount !== undefined) {
    return null;
  }
  const feeAmount = readNonNegativeAmount(row.fee_amount ?? 0);
  if (feeAmount === null) return null;
  const feeCurrency =
    row.fee_currency === null || row.fee_currency === undefined
      ? null
      : readCurrency(row.fee_currency);
  if (feeCurrency === null && row.fee_currency !== null && row.fee_currency !== undefined) {
    return null;
  }
  const exchangeRateUsed =
    row.exchange_rate_used === null || row.exchange_rate_used === undefined
      ? null
      : readPositiveAmount(row.exchange_rate_used);
  if (
    exchangeRateUsed === null &&
    row.exchange_rate_used !== null &&
    row.exchange_rate_used !== undefined
  ) {
    return null;
  }
  const exchangeRateAsOf = readIsoInstant(row.exchange_rate_as_of);
  const exchangeRateSource = readOptionalText(row.exchange_rate_source, 120);
  const description = readOptionalText(row.description, 255);
  const transferDate = readInstant(row.transfer_date);
  if (
    exchangeRateAsOf === undefined ||
    exchangeRateSource === undefined ||
    description === undefined ||
    !transferDate
  ) {
    return null;
  }
  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module,
    id,
    fromAccountId,
    toAccountId,
    amount,
    receivedAmount,
    feeAmount,
    feeCurrency,
    exchangeRateUsed,
    exchangeRateAsOf,
    exchangeRateSource,
    description,
    transferDate,
  };
}

export function readTransferSnapshot(value: unknown): TransferSnapshot | null {
  if (!isPlainObject(value)) return null;
  const transferModule =
    value.module === "investmentCashTransfer" ? "investmentCashTransfer" : "transfer";
  return buildTransferSnapshot(
    {
      id: typeof value.id === "string" ? value.id : "",
      from_account_id: typeof value.fromAccountId === "string" ? value.fromAccountId : null,
      to_account_id: typeof value.toAccountId === "string" ? value.toAccountId : null,
      amount: typeof value.amount === "number" ? value.amount : null,
      net_amount: typeof value.receivedAmount === "number" ? value.receivedAmount : null,
      fee_amount: typeof value.feeAmount === "number" ? value.feeAmount : null,
      fee_currency: typeof value.feeCurrency === "string" ? value.feeCurrency : null,
      exchange_rate_used:
        typeof value.exchangeRateUsed === "number" ? value.exchangeRateUsed : null,
      exchange_rate_as_of:
        typeof value.exchangeRateAsOf === "string" ? value.exchangeRateAsOf : null,
      exchange_rate_source:
        typeof value.exchangeRateSource === "string" ? value.exchangeRateSource : null,
      description: typeof value.description === "string" ? value.description : null,
      transfer_date: typeof value.transferDate === "string" ? value.transferDate : null,
    },
    transferModule,
  );
}

// ---------------------------------------------------------------------------
// Transaction (restored through createTransaction, which re-creates the row
// with a new id - the deleted id is kept for reference only)
// ---------------------------------------------------------------------------

/**
 * One stored `transactions.items` entry. Exactly the keys transactionItemSchema
 * accepts: an unknown key would be stripped by the domain schema on restore, so
 * it is refused here instead of being lost silently.
 */
export interface TransactionDeleteItem {
  name: string;
  quantity?: string;
  price?: string;
  subtotal?: string;
  discountMode?: "%" | "amount";
  portion?: boolean;
  shareCount?: string;
  mySubtotal?: string;
}

/**
 * Everything createTransaction needs to replay a deleted transaction:
 * the parent fields plus the split legs (when the row paid from more than one
 * account). `transactions` has no notes column, so there is no note to keep.
 * The raw TIMESTAMPTZ instant is stored unchanged, so Undo restores the same
 * moment instead of a re-anchored calendar date.
 */
export interface TransactionDeleteSnapshot {
  version: 1;
  module: "transactionDelete";
  /** The deleted row's id (the restore gets a new one). */
  id: string;
  type: "income" | "expense";
  amount: number;
  currency: string;
  accountId: string;
  categoryId: string;
  transactionDate: string;
  description: string | null;
  tags: string[];
  items: TransactionDeleteItem[] | null;
  /** Split legs in sort order; null for a single-leg row. */
  payments: Array<{ accountId: string; amount: number }> | null;
}

export interface TransactionDeleteRowInput {
  id: string;
  type: string | null;
  amount: number | string | null;
  currency: string | null;
  account_id: string | null;
  category_id: string | null;
  transaction_date: string | null;
  description?: string | null;
  tags?: unknown;
  items?: unknown;
}

export interface TransactionDeleteSplitInput {
  account_id: string | null;
  amount: number | string | null;
  sort_order?: number | null;
}

const TRANSACTION_DESCRIPTION_MAX = 2000; // transactionSchema
const TRANSACTION_ITEMS_MAX = 200; // transactionSchema
const TRANSACTION_LEGS_MAX = 20; // transactionSchema
const TRANSACTION_TAGS_MAX = 10;
/** Normalized tag storage: buildTransactionTags already lowercased and stripped #. */
const TRANSACTION_TAG_RE = /^[a-z0-9_-]{1,40}$/;

const TRANSACTION_ITEM_KEYS = new Set([
  "name",
  "quantity",
  "price",
  "subtotal",
  "discountMode",
  "portion",
  "shareCount",
  "mySubtotal",
]);

/**
 * Optional item text: undefined when absent, null when it would not survive the
 * domain schema unchanged (wrong type, too long, or not a positive number for
 * the quantity fields).
 */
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

/** Whitelist one stored item; null when createTransaction would change it. */
function readTransactionDeleteItem(value: unknown): TransactionDeleteItem | null {
  if (!isPlainObject(value)) return null;
  for (const key of Object.keys(value)) {
    if (!TRANSACTION_ITEM_KEYS.has(key)) return null;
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
  const item: TransactionDeleteItem = { name: value.name };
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
 * Whitelist one transaction row (plus its legs) into the delete snapshot.
 * Returns null when createTransaction could not replay it exactly: the delete
 * is then refused instead of leaving an un-undoable change.
 *
 * `splits` is required (pass [] when the row has none) so a caller can never
 * collapse a split payment by forgetting to load its legs.
 */
export function buildTransactionDeleteSnapshot(
  row: TransactionDeleteRowInput,
  splits: ReadonlyArray<TransactionDeleteSplitInput>,
): TransactionDeleteSnapshot | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const type = row.type === "income" || row.type === "expense" ? row.type : null;
  const amount = readPositiveAmount(row.amount);
  const currency = readCurrency(row.currency);
  const accountId = readUuid(row.account_id);
  const categoryId = readUuid(row.category_id);
  const transactionDate = readInstant(row.transaction_date);
  if (
    !id ||
    !type ||
    amount === null ||
    !currency ||
    !accountId ||
    !categoryId ||
    !transactionDate
  ) {
    return null;
  }
  // A full instant must actually parse; a bare date is anchored at noon by
  // createTransaction, exactly like any other calendar-date input.
  if (!DATE_RE.test(transactionDate) && Number.isNaN(new Date(transactionDate).getTime())) {
    return null;
  }

  const description = readOptionalText(row.description, TRANSACTION_DESCRIPTION_MAX);
  if (description === undefined) return null;
  // createTransaction trims (and empties to null) on restore: a stored value
  // that would come back different is refused instead of silently changed.
  if (description !== null && (description === "" || description !== description.trim())) {
    return null;
  }

  if (!Array.isArray(row.tags) || row.tags.length > TRANSACTION_TAGS_MAX) return null;
  const tags: string[] = [];
  for (const tag of row.tags) {
    // Already-normalized tags round-trip unchanged; anything else would be
    // re-normalized (lowercased, # stripped) by createTransaction.
    if (typeof tag !== "string" || !TRANSACTION_TAG_RE.test(tag)) return null;
    if (tags.includes(tag)) return null;
    tags.push(tag);
  }

  let items: TransactionDeleteItem[] | null = null;
  if (row.items !== null && row.items !== undefined) {
    if (!Array.isArray(row.items) || row.items.length > TRANSACTION_ITEMS_MAX) return null;
    items = [];
    for (const rawItem of row.items) {
      const item = readTransactionDeleteItem(rawItem);
      if (!item) return null;
      items.push(item);
    }
    // createTransaction stores null for an empty list: [] would come back different.
    if (items.length === 0) return null;
  }

  let payments: TransactionDeleteSnapshot["payments"] = null;
  if (splits.length > 0) {
    if (splits.length > TRANSACTION_LEGS_MAX) return null;
    const sorted = [...splits].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    const legs: Array<{ accountId: string; amount: number }> = [];
    for (const split of sorted) {
      const legAccount = readUuid(split.account_id);
      const legAmount = readPositiveAmount(split.amount);
      if (!legAccount || legAmount === null) return null;
      legs.push({ accountId: legAccount, amount: legAmount });
    }
    // A duplicate account means the stored legs are not trustworthy.
    if (new Set(legs.map((leg) => leg.accountId)).size !== legs.length) return null;
    if (legs.length === 1) {
      // A single leg restores through the legacy parent path: it must match
      // the parent account/amount or the restore would move the money elsewhere.
      if (legs[0].accountId !== accountId) return null;
      if (Math.abs(legs[0].amount - amount) > 0.005) return null;
    } else {
      // resolvePaymentLegs requires the primary account to be the first leg.
      if (legs[0].accountId !== accountId) return null;
      const sum = legs.reduce((total, leg) => total + leg.amount, 0);
      if (Math.abs(sum - amount) > 0.005) return null;
    }
    payments = legs.length > 1 ? legs : null;
  }

  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "transactionDelete",
    id,
    type,
    amount,
    currency,
    accountId,
    categoryId,
    transactionDate,
    description,
    tags,
    items,
    payments,
  };
}

/**
 * Parse a stored transaction delete snapshot. Every field createTransaction
 * consumes must be present; it is re-validated by the same whitelist builder,
 * so a hand-edited receipt can never smuggle extra fields or bad legs in.
 */
export function readTransactionDeleteSnapshot(
  value: unknown,
): TransactionDeleteSnapshot | null {
  if (!isPlainObject(value)) return null;
  const required = [
    "id",
    "type",
    "amount",
    "currency",
    "accountId",
    "categoryId",
    "transactionDate",
    "description",
    "tags",
    "items",
    "payments",
  ] as const;
  for (const key of required) {
    if (!(key in value)) return null;
  }
  if (value.description !== null && typeof value.description !== "string") return null;

  const splits: TransactionDeleteSplitInput[] = [];
  if (value.payments !== null) {
    if (!Array.isArray(value.payments)) return null;
    for (const leg of value.payments) {
      if (!isPlainObject(leg)) return null;
      splits.push({
        account_id: typeof leg.accountId === "string" ? leg.accountId : null,
        amount: typeof leg.amount === "number" ? leg.amount : null,
      });
    }
  }

  return buildTransactionDeleteSnapshot(
    {
      id: typeof value.id === "string" ? value.id : "",
      type: typeof value.type === "string" ? value.type : null,
      amount: typeof value.amount === "number" ? value.amount : null,
      currency: typeof value.currency === "string" ? value.currency : null,
      account_id: typeof value.accountId === "string" ? value.accountId : null,
      category_id: typeof value.categoryId === "string" ? value.categoryId : null,
      transaction_date:
        typeof value.transactionDate === "string" ? value.transactionDate : null,
      description: typeof value.description === "string" ? value.description : null,
      tags: value.tags,
      items: value.items,
    },
    splits,
  );
}

// ---------------------------------------------------------------------------
// Goal delete (restored through createSavingsGoal + recordGoalDeposit)
// ---------------------------------------------------------------------------

/** Same cap style as the tag snapshot: bounded receipt JSON, bounded replay. */
export const GOAL_DELETE_SNAPSHOT_MAX_DEPOSITS = 500;

/**
 * One savings_goal_deposits row replayed through recordGoalDeposit. `id` keeps
 * entries unique and `createdAt` is the ordering key for entries on the same
 * deposit date; neither is re-created (the replay gets new rows).
 */
export interface GoalDeleteDepositEntry {
  id: string;
  type: "deposit" | "withdraw";
  amount: number;
  currency: string;
  depositDate: string;
  accountId: string;
  notes: string | null;
  createdAt: string;
}

/**
 * Everything Undo needs to rebuild a deleted goal: the header createSavingsGoal
 * replays, every deposit in its original replay order, and the ledger
 * transaction snapshots that deleteSavingsGoal removes together with it (one
 * per deposit, validated but not replayed directly - recordGoalDeposit writes
 * the ledger rows again).
 *
 * Challenge goals and paused goals are refused by the builder: createSavingsGoal
 * would derive a challenge target from its schedule and cannot restore
 * paused_at, so the replay would not be exact.
 */
export interface GoalDeleteSnapshot {
  version: 1;
  module: "goalDelete";
  /** The deleted goal id (the restore gets a new one). */
  id: string;
  name: string;
  targetAmount: number;
  targetDate: string;
  currency: string;
  categoryId: string | null;
  icon: string;
  notes: string | null;
  /** Amount the goal holds after the last replayed deposit entry. */
  currentAmount: number;
  /** Entries in replay order: deposit date, then the original created_at. */
  deposits: GoalDeleteDepositEntry[];
  transactions: TransactionDeleteSnapshot[];
  /**
   * Restore progress written back by Undo: the re-created goal id, so a retry
   * after a partial replay continues in that goal instead of creating another.
   * Null until the first restore step succeeds.
   */
  restore: { goalId: string } | null;
}

export interface GoalDeleteGoalInput {
  id: string;
  name: string | null;
  target_amount: number | string | null;
  current_amount: number | string | null;
  currency: string | null;
  target_date: string | null;
  category_id?: string | null;
  icon?: string | null;
  status?: string | null;
  notes?: string | null;
  challenge_config?: unknown;
  challenge_preset?: unknown;
  challenge_start_date?: unknown;
  paused_at?: string | null;
}

export interface GoalDeleteDepositInput {
  id: string;
  type: string | null;
  amount: number | string | null;
  currency: string | null;
  deposit_date: string | null;
  account_id: string | null;
  notes?: string | null;
  created_at?: string | null;
}

/** A positive money amount that survives the domain's 2-decimal rounding. */
function readMoneyAmount(value: unknown): number | null {
  let amount: number;
  if (typeof value === "number") amount = value;
  else if (typeof value === "string" && value.trim() !== "") amount = Number(value);
  else return null;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return Math.abs(Math.round(amount * 100) - amount * 100) < 1e-6 ? amount : null;
}

/** Same rule for a stored balance that may be zero. */
function readNonNegativeMoneyAmount(value: unknown): number | null {
  let amount: number;
  if (typeof value === "number") amount = value;
  else if (typeof value === "string" && value.trim() !== "") amount = Number(value);
  else return null;
  if (!Number.isFinite(amount) || amount < 0) return null;
  return Math.abs(Math.round(amount * 100) - amount * 100) < 1e-6 ? amount : null;
}

/** Restore progress: absent, valid, or undefined for anything tampered. */
function readGoalRestoreProgress(value: unknown): { goalId: string } | null | undefined {
  if (value === null || value === undefined) return null;
  if (!isPlainObject(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== "goalId") return undefined;
  const goalId = readUuid(value.goalId);
  return goalId ? { goalId } : undefined;
}

/**
 * Whitelist one goal, its deposits and their ledger transactions into the
 * delete snapshot. Returns null whenever the replay through
 * createSavingsGoal + recordGoalDeposit would not reproduce the same goal
 * amount, status and ledger effects - the delete is then refused instead of
 * leaving an un-undoable change.
 */
export function buildGoalDeleteSnapshot(
  goal: GoalDeleteGoalInput,
  deposits: ReadonlyArray<GoalDeleteDepositInput>,
  transactions: ReadonlyArray<unknown>,
  restoreValue?: unknown,
): GoalDeleteSnapshot | null {
  if (!goal) return null;
  const id = readUuid(goal.id);
  // createSavingsGoal does not trim: an untrimmed stored name would come back different.
  const rawName = typeof goal.name === "string" ? goal.name : "";
  if (rawName !== rawName.trim()) return null;
  const name = readBoundedText(rawName, 255);
  const targetAmount = readMoneyAmount(goal.target_amount);
  const currentAmount = readNonNegativeMoneyAmount(goal.current_amount);
  const currency = readCurrency(goal.currency);
  const targetDate = readDate(goal.target_date);
  if (
    !id ||
    !name ||
    targetAmount === null ||
    currentAmount === null ||
    !currency ||
    !targetDate
  ) {
    return null;
  }

  // Challenge schedules re-derive their target and anchor, and paused goals
  // carry paused_at: neither survives a replay through the domain actions.
  if (
    goal.challenge_config != null ||
    goal.challenge_preset != null ||
    goal.challenge_start_date != null
  ) {
    return null;
  }
  if (goal.paused_at != null) return null;
  const status = goal.status ?? null;
  if (status !== null && status !== "in_progress" && status !== "completed") return null;

  const categoryId =
    goal.category_id === null || goal.category_id === undefined
      ? null
      : readUuid(goal.category_id);
  if (categoryId === null && goal.category_id !== null && goal.category_id !== undefined) {
    return null;
  }
  const icon = readBoundedText(goal.icon ?? "Target", 100);
  if (!icon) return null;
  // createSavingsGoal stores notes || null: an empty stored string would come back null.
  const notes = readOptionalText(goal.notes, 500);
  if (notes === undefined || notes === "") return null;

  const restore = readGoalRestoreProgress(restoreValue);
  if (restore === undefined) return null;

  if (!Array.isArray(deposits) || deposits.length > GOAL_DELETE_SNAPSHOT_MAX_DEPOSITS) {
    return null;
  }
  const entries: GoalDeleteDepositEntry[] = [];
  const seenIds = new Set<string>();
  for (const raw of deposits) {
    if (!raw) return null;
    const depositId = readUuid(raw.id);
    if (!depositId || seenIds.has(depositId)) return null;
    const type = raw.type === "deposit" || raw.type === "withdraw" ? raw.type : null;
    const amount = readMoneyAmount(raw.amount);
    const depositCurrency = readCurrency(raw.currency);
    const depositDate = readDate(raw.deposit_date);
    const accountId = readUuid(raw.account_id);
    // recordGoalDeposit caps notes at 255 and stores notes || null.
    const depositNotes = readOptionalText(raw.notes, 255);
    const createdAt = readIsoInstant(raw.created_at);
    if (
      !type ||
      amount === null ||
      !depositCurrency ||
      depositCurrency !== currency ||
      !depositDate ||
      !accountId ||
      depositNotes === undefined ||
      depositNotes === "" ||
      !createdAt
    ) {
      return null;
    }
    seenIds.add(depositId);
    entries.push({
      id: depositId,
      type,
      amount,
      currency: depositCurrency,
      depositDate,
      accountId,
      notes: depositNotes,
      createdAt,
    });
  }
  entries.sort(
    (a, b) =>
      a.depositDate.localeCompare(b.depositDate) ||
      a.createdAt.localeCompare(b.createdAt) ||
      a.id.localeCompare(b.id),
  );

  // Undo replays in exactly this order: it must never hit recordGoalDeposit's
  // remaining-target cap or its withdraw guard, and it must end on the stored
  // amount with the stored status.
  let running = 0;
  for (const entry of entries) {
    if (entry.type === "deposit") {
      if (entry.amount - (targetAmount - running) > 0.005) return null;
      running += entry.amount;
    } else {
      if (entry.amount - running > 0.005) return null;
      running -= entry.amount;
    }
  }
  if (Math.abs(running - currentAmount) > 0.005) return null;
  const derivedStatus = running >= targetAmount - 0.005 ? "completed" : "in_progress";
  if (status !== null && status !== derivedStatus) return null;

  // Exactly one ledger row per deposit, and nothing recordGoalDeposit cannot
  // reproduce (tags, items, split legs).
  if (!Array.isArray(transactions) || transactions.length !== entries.length) return null;
  const ledger: TransactionDeleteSnapshot[] = [];
  for (const raw of transactions) {
    const transaction = readTransactionDeleteSnapshot(raw);
    if (!transaction) return null;
    if (transaction.payments !== null || transaction.tags.length > 0 || transaction.items !== null) {
      return null;
    }
    ledger.push(transaction);
  }
  const ledgerKey = (
    type: "income" | "expense",
    accountId: string,
    txCurrency: string,
    amount: number,
  ) => `${type}|${accountId}|${txCurrency}|${amount.toFixed(2)}`;
  const depositKeys = entries
    .map((entry) =>
      ledgerKey(
        entry.type === "deposit" ? "expense" : "income",
        entry.accountId,
        entry.currency,
        entry.amount,
      ),
    )
    .sort();
  const ledgerKeys = ledger
    .map((tx) => ledgerKey(tx.type, tx.accountId, tx.currency, tx.amount))
    .sort();
  if (depositKeys.some((key, index) => key !== ledgerKeys[index])) return null;

  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "goalDelete",
    id,
    name,
    targetAmount,
    targetDate,
    currency,
    categoryId,
    icon,
    notes,
    currentAmount,
    deposits: entries,
    transactions: ledger,
    restore,
  };
}

const GOAL_DELETE_KEYS = new Set([
  "version",
  "module",
  "id",
  "name",
  "targetAmount",
  "targetDate",
  "currency",
  "categoryId",
  "icon",
  "notes",
  "currentAmount",
  "deposits",
  "transactions",
  "restore",
]);
const GOAL_DELETE_DEPOSIT_KEYS = new Set([
  "id",
  "type",
  "amount",
  "currency",
  "depositDate",
  "accountId",
  "notes",
  "createdAt",
]);

/** One stored deposit entry back into the whitelist input. */
function readStoredGoalDeposit(value: unknown): GoalDeleteDepositInput | null {
  if (!isPlainObject(value)) return null;
  for (const key of Object.keys(value)) {
    if (!GOAL_DELETE_DEPOSIT_KEYS.has(key)) return null;
  }
  return {
    id: typeof value.id === "string" ? value.id : "",
    type: typeof value.type === "string" ? value.type : null,
    amount: typeof value.amount === "number" ? value.amount : null,
    currency: typeof value.currency === "string" ? value.currency : null,
    deposit_date: typeof value.depositDate === "string" ? value.depositDate : null,
    account_id: typeof value.accountId === "string" ? value.accountId : null,
    notes: value.notes === null ? null : typeof value.notes === "string" ? value.notes : "",
    created_at: typeof value.createdAt === "string" ? value.createdAt : "",
  };
}

/**
 * Parse a stored goal delete snapshot. Strict on purpose: this receipt is
 * edited again by Undo (restore progress), so any unknown key can only come
 * from tampering. Every field is revalidated by the same whitelist builder.
 */
export function readGoalDeleteSnapshot(value: unknown): GoalDeleteSnapshot | null {
  if (!isPlainObject(value)) return null;
  for (const key of Object.keys(value)) {
    if (!GOAL_DELETE_KEYS.has(key)) return null;
  }
  if (value.version !== ENTITY_SNAPSHOT_VERSION) return null;
  if (value.module !== "goalDelete") return null;
  if (!Array.isArray(value.deposits) || !Array.isArray(value.transactions)) return null;
  const deposits: GoalDeleteDepositInput[] = [];
  for (const raw of value.deposits) {
    const entry = readStoredGoalDeposit(raw);
    if (!entry) return null;
    deposits.push(entry);
  }
  return buildGoalDeleteSnapshot(
    {
      id: typeof value.id === "string" ? value.id : "",
      name: typeof value.name === "string" ? value.name : null,
      target_amount: typeof value.targetAmount === "number" ? value.targetAmount : null,
      current_amount: typeof value.currentAmount === "number" ? value.currentAmount : null,
      currency: typeof value.currency === "string" ? value.currency : null,
      target_date: typeof value.targetDate === "string" ? value.targetDate : null,
      category_id: typeof value.categoryId === "string" ? value.categoryId : null,
      icon: typeof value.icon === "string" ? value.icon : null,
      // Status is not stored: the builder re-derives it from the replay.
      status: null,
      notes: value.notes === null ? null : typeof value.notes === "string" ? value.notes : "",
    },
    deposits,
    value.transactions,
    value.restore,
  );
}

// ---------------------------------------------------------------------------
// Goal deposit delete (restored through recordGoalDeposit)
// ---------------------------------------------------------------------------

/**
 * One ledger row that may belong to a deposit. The deposit row has no
 * transaction id, so the link can only be rebuilt from the fields
 * recordGoalDeposit wrote on both rows.
 */
export interface GoalDepositLedgerCandidate {
  id: string;
  type: string | null;
  amount: number | string | null;
  currency: string | null;
  account_id: string | null;
  description: string | null;
}

export interface GoalDepositLedgerDepositInput {
  type: string | null;
  amount: number | string | null;
  currency: string | null;
  account_id: string | null;
  notes?: string | null;
}

/**
 * Picks the one ledger row a deposit wrote out of the rows carrying the goal's
 * Ref tag or name prefix. recordGoalDeposit stores a fixed description shape
 * (title, optional notes, then the Ref tag), an expense for a deposit and an
 * income for a withdrawal, plus the same amount, currency and account as the
 * deposit row. Zero or several matches return null: the caller refuses instead
 * of guessing which ledger row belongs to which deposit.
 */
export function matchGoalDepositLedger(
  goal: { id: string; name: string },
  deposit: GoalDepositLedgerDepositInput,
  rows: ReadonlyArray<GoalDepositLedgerCandidate>,
): GoalDepositLedgerCandidate | null {
  const txType =
    deposit.type === "deposit" ? "expense" : deposit.type === "withdraw" ? "income" : null;
  const amount = Number(deposit.amount);
  const currency = readCurrency(deposit.currency);
  const accountId = readUuid(deposit.account_id);
  if (
    !txType ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    !currency ||
    !accountId
  ) {
    return null;
  }
  const title =
    deposit.type === "deposit"
      ? `Alokasi Tabungan: ${goal.name}`
      : `Penarikan Tabungan: ${goal.name}`;
  const notes = deposit.notes ?? null;
  const refSuffix = ` [Ref:goal-${goal.id}]`;
  // The Ref form is what recordGoalDeposit writes today; the bare form is the
  // legacy shape of rows created before the Ref tag existed.
  const expectedDescriptions = new Set<string>([
    notes ? `${title} • ${notes}${refSuffix}` : `${title}${refSuffix}`,
    notes ? `${title} • ${notes}` : title,
  ]);
  const matches = rows.filter(
    (row) =>
      expectedDescriptions.has(row.description ?? "") &&
      row.type === txType &&
      row.account_id === accountId &&
      readCurrency(row.currency) === currency &&
      Math.abs(Number(row.amount) - amount) < 0.005,
  );
  return matches.length === 1 ? matches[0] : null;
}

/**
 * Everything Undo needs to replay one deleted deposit through
 * recordGoalDeposit: the goal identity, the amount the goal held before the
 * delete (Undo must land back on it), the deposit fields, and the ledger row
 * the delete removed.
 */
export interface GoalDepositDeleteSnapshot {
  version: 1;
  module: "goalDepositDelete";
  /** The deleted savings_goal_deposits row (the restore gets a new one). */
  id: string;
  goalId: string;
  goalName: string;
  goalCurrency: string;
  /** Goal amount before the delete; Undo verifies it comes back exactly. */
  goalAmountBefore: number;
  type: "deposit" | "withdraw";
  amount: number;
  currency: string;
  depositDate: string;
  accountId: string;
  notes: string | null;
  /** The ledger row removed with the deposit, validated but replayed by recordGoalDeposit. */
  transaction: TransactionDeleteSnapshot;
  /**
   * Restore progress written back by Undo: the re-created deposit id, so a
   * retry after a partial replay never deposits twice. Null until the replay
   * succeeds.
   */
  restore: { depositId: string } | null;
}

export interface GoalDepositDeleteGoalInput {
  id: string;
  name: string | null;
  current_amount: number | string | null;
  currency: string | null;
  status?: string | null;
  paused_at?: string | null;
}

export interface GoalDepositDeleteDepositInput {
  id: string;
  type: string | null;
  amount: number | string | null;
  currency: string | null;
  deposit_date: string | null;
  account_id: string | null;
  notes?: string | null;
}

/** Restore progress: absent, valid, or undefined for anything tampered. */
function readGoalDepositRestoreProgress(
  value: unknown,
): { depositId: string } | null | undefined {
  if (value === null || value === undefined) return null;
  if (!isPlainObject(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== "depositId") return undefined;
  const depositId = readUuid(value.depositId);
  return depositId ? { depositId } : undefined;
}

/**
 * Whitelist one deposit, its goal and its ledger row into the delete snapshot.
 * Returns null whenever the replay through recordGoalDeposit would not restore
 * the same goal amount and ledger effect - the delete is then refused instead
 * of leaving an un-undoable change.
 */
export function buildGoalDepositDeleteSnapshot(
  goal: GoalDepositDeleteGoalInput,
  deposit: GoalDepositDeleteDepositInput,
  transaction: unknown,
  restoreValue?: unknown,
): GoalDepositDeleteSnapshot | null {
  if (!goal || !deposit) return null;
  const goalId = readUuid(goal.id);
  // Stored as-is (never trimmed): Undo compares the goal name again.
  const goalName =
    typeof goal.name === "string" &&
    goal.name.trim().length > 0 &&
    goal.name.length <= 255
      ? goal.name
      : null;
  const goalCurrency = readCurrency(goal.currency);
  const goalAmountBefore = readNonNegativeMoneyAmount(goal.current_amount);
  if (!goalId || !goalName || !goalCurrency || goalAmountBefore === null) return null;
  // recordGoalDeposit refuses deposits on paused goals, so their replay could
  // never restore the deposit.
  if (goal.status === "paused" || goal.paused_at != null) return null;

  const depositId = readUuid(deposit.id);
  const type = deposit.type === "deposit" || deposit.type === "withdraw" ? deposit.type : null;
  const amount = readMoneyAmount(deposit.amount);
  const currency = readCurrency(deposit.currency);
  const depositDate = readDate(deposit.deposit_date);
  const accountId = readUuid(deposit.account_id);
  // recordGoalDeposit caps notes at 255 and stores notes || null.
  const notes = readOptionalText(deposit.notes, 255);
  if (
    !depositId ||
    !type ||
    amount === null ||
    !currency ||
    currency !== goalCurrency ||
    !depositDate ||
    !accountId ||
    notes === undefined ||
    notes === ""
  ) {
    return null;
  }
  // A deposit larger than what the goal holds would be clamped to 0 by the
  // delete, and Undo could never bring the original amount back.
  if (type === "deposit" && amount - goalAmountBefore > 0.005) return null;

  const ledger = readTransactionDeleteSnapshot(transaction);
  if (!ledger) return null;
  // recordGoalDeposit writes a plain single-account ledger row: tags, items
  // and split legs would be lost by the replay.
  if (ledger.payments !== null || ledger.tags.length > 0 || ledger.items !== null) return null;
  const matched = matchGoalDepositLedger({ id: goalId, name: goalName }, deposit, [
    {
      id: ledger.id,
      type: ledger.type,
      amount: ledger.amount,
      currency: ledger.currency,
      account_id: ledger.accountId,
      description: ledger.description,
    },
  ]);
  if (!matched) return null;

  const restore = readGoalDepositRestoreProgress(restoreValue);
  if (restore === undefined) return null;

  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "goalDepositDelete",
    id: depositId,
    goalId,
    goalName,
    goalCurrency,
    goalAmountBefore,
    type,
    amount,
    currency,
    depositDate,
    accountId,
    notes,
    transaction: ledger,
    restore,
  };
}

const GOAL_DEPOSIT_DELETE_KEYS = new Set([
  "version",
  "module",
  "id",
  "goalId",
  "goalName",
  "goalCurrency",
  "goalAmountBefore",
  "type",
  "amount",
  "currency",
  "depositDate",
  "accountId",
  "notes",
  "transaction",
  "restore",
]);

/**
 * Parse a stored goal deposit delete snapshot. Strict on purpose: the receipt
 * is edited again by Undo (restore progress), so any unknown key can only come
 * from tampering. Every field is revalidated by the same whitelist builder.
 */
export function readGoalDepositDeleteSnapshot(
  value: unknown,
): GoalDepositDeleteSnapshot | null {
  if (!isPlainObject(value)) return null;
  for (const key of Object.keys(value)) {
    if (!GOAL_DEPOSIT_DELETE_KEYS.has(key)) return null;
  }
  if (value.version !== ENTITY_SNAPSHOT_VERSION) return null;
  if (value.module !== "goalDepositDelete") return null;
  return buildGoalDepositDeleteSnapshot(
    {
      id: typeof value.goalId === "string" ? value.goalId : "",
      name: typeof value.goalName === "string" ? value.goalName : null,
      current_amount:
        typeof value.goalAmountBefore === "number" ? value.goalAmountBefore : null,
      currency: typeof value.goalCurrency === "string" ? value.goalCurrency : null,
      status: null,
      paused_at: null,
    },
    {
      id: typeof value.id === "string" ? value.id : "",
      type: typeof value.type === "string" ? value.type : null,
      amount: typeof value.amount === "number" ? value.amount : null,
      currency: typeof value.currency === "string" ? value.currency : null,
      deposit_date: typeof value.depositDate === "string" ? value.depositDate : null,
      account_id: typeof value.accountId === "string" ? value.accountId : null,
      notes: value.notes === null ? null : typeof value.notes === "string" ? value.notes : "",
    },
    value.transaction,
    value.restore,
  );
}

export interface GoalDepositRestoreRow {
  id: string;
  type: string | null;
  amount: number | string | null;
  currency: string | null;
  deposit_date: string | null;
  account_id: string | null;
  notes: string | null;
}

export type GoalDepositRestorePlan =
  | { state: "replay" }
  | { state: "done"; depositId: string | null }
  | { state: "changed" };

/** Whether one stored deposit row is exactly the entry the snapshot replayed. */
function matchesGoalDepositEntry(
  entry: Pick<
    GoalDepositDeleteSnapshot,
    "type" | "amount" | "currency" | "depositDate" | "accountId" | "notes"
  >,
  row: GoalDepositRestoreRow,
): boolean {
  return (
    row.type === entry.type &&
    Math.abs(Number(row.amount) - entry.amount) <= 0.005 &&
    readCurrency(row.currency) === entry.currency &&
    (row.deposit_date ?? "").slice(0, 10) === entry.depositDate &&
    row.account_id === entry.accountId &&
    (row.notes ?? null) === entry.notes
  );
}

/**
 * Decides what Undo still has to do from the goal amount and the deposits that
 * exist right now. The replay through recordGoalDeposit moves the goal from
 * `goalAmountBefore -/+ amount` back to `goalAmountBefore`, so:
 *
 * - the goal is already back at `goalAmountBefore` and exactly one matching
 *   deposit entry exists: a previous replay succeeded and only its progress
 *   write was lost -> done (the caller stores that id and never deposits again);
 * - the goal is still at the post-delete amount -> replay;
 * - anything else means the goal or the deposits changed by hand -> changed,
 *   and Undo refuses instead of double-counting.
 */
export function planGoalDepositRestore(
  snapshot: GoalDepositDeleteSnapshot,
  goalAmountNow: number,
  deposits: ReadonlyArray<GoalDepositRestoreRow>,
): GoalDepositRestorePlan {
  const near = (a: number, b: number) => Math.abs(a - b) <= 0.005;
  const expectedAfterDelete =
    snapshot.type === "deposit"
      ? snapshot.goalAmountBefore - snapshot.amount
      : snapshot.goalAmountBefore + snapshot.amount;
  const progressId = snapshot.restore?.depositId ?? null;
  if (progressId) {
    const progressRow = deposits.find((row) => row.id === progressId) ?? null;
    if (!progressRow) {
      // The re-created deposit was deleted again: only a goal still at its
      // post-delete amount can be replayed without double-counting.
      return near(goalAmountNow, expectedAfterDelete)
        ? { state: "replay" }
        : { state: "changed" };
    }
    if (!matchesGoalDepositEntry(snapshot, progressRow)) return { state: "changed" };
    return near(goalAmountNow, snapshot.goalAmountBefore)
      ? { state: "done", depositId: progressId }
      : { state: "changed" };
  }
  if (near(goalAmountNow, snapshot.goalAmountBefore)) {
    const matches = deposits.filter((row) => matchesGoalDepositEntry(snapshot, row));
    return matches.length === 1
      ? { state: "done", depositId: matches[0].id }
      : { state: "changed" };
  }
  if (near(goalAmountNow, expectedAfterDelete)) return { state: "replay" };
  return { state: "changed" };
}

// ---------------------------------------------------------------------------
// Category delete (restored through createCategory + setBudget)
// ---------------------------------------------------------------------------

/** Cap on the budgets replayed from one category delete receipt. */
export const CATEGORY_DELETE_SNAPSHOT_MAX_BUDGETS = 200;

/** One budget row re-created with setBudget after the category exists again. */
export interface CategoryDeleteBudgetEntry {
  id: string;
  /** The deleted category's id: every entry must belong to it. */
  categoryId: string;
  amount: number;
  currency: string;
  periodStartDate: string;
}

/**
 * Everything Undo needs to rebuild a deleted category: the header
 * createCategory replays plus every budget the delete cascaded away.
 * Relations that would lose their link permanently (recurring schedules,
 * goals, child categories) are counted by the caller and refuse the snapshot.
 */
export interface CategoryDeleteSnapshot {
  version: 1;
  module: "categoryDelete";
  id: string;
  name: string;
  type: "income" | "expense";
  icon: string;
  budgets: CategoryDeleteBudgetEntry[];
  /**
   * Restore progress written back by Undo: the re-created category id, so a
   * retry after a partial replay continues there instead of creating another.
   */
  restore: { categoryId: string } | null;
}

export interface CategoryDeleteRowInput {
  id: string;
  name: string | null;
  type: string | null;
  icon: string | null;
  /** Validation-only fields: createCategory cannot restore them. */
  is_default: boolean | null;
  parent_id: string | null;
}

export interface CategoryDeleteBudgetInput {
  id: string;
  category_id: string | null;
  amount: number | string | null;
  currency: string | null;
  period_start_date: string | null;
}

/**
 * Rows the delete would leave pointing nowhere: recurring schedules and goals
 * get category_id SET NULL, child categories lose their parent_id. Counts
 * must be zero before Undo can promise the exact same category back.
 */
export interface CategoryDeleteRefs {
  recurringCount: number;
  goalCount: number;
  childCategoryCount: number;
}

/** A reference count is a plain non-negative integer. */
function isCount(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

/**
 * Whitelist one category, its budgets and its live references into the delete
 * snapshot. Returns null when createCategory + setBudget could not reproduce
 * the same row (untrimmable name, non-default flags, a reference that would be
 * severed) - the delete is then only offered with the no-undo warning.
 */
export function buildCategoryDeleteSnapshot(
  row: CategoryDeleteRowInput,
  budgets: ReadonlyArray<CategoryDeleteBudgetInput>,
  refs: CategoryDeleteRefs,
  restoreValue?: unknown,
): CategoryDeleteSnapshot | null {
  if (!row || !refs) return null;
  const id = readUuid(row.id);
  // createCategory trims the name: an untrimmed stored value comes back different.
  const rawName = typeof row.name === "string" ? row.name : "";
  if (rawName !== rawName.trim()) return null;
  const name = readBoundedText(rawName, 255);
  const type = row.type === "income" || row.type === "expense" ? row.type : null;
  // createCategory stores icon || "Tag": an empty icon would come back as "Tag".
  const icon = readBoundedText(row.icon, 100);
  if (!id || !name || !type || !icon) return null;
  // createCategory always writes is_default false and no parent: a row with
  // anything else cannot be re-created exactly.
  if (row.is_default !== false) return null;
  if (row.parent_id !== null) return null;

  if (
    !isCount(refs.recurringCount) ||
    !isCount(refs.goalCount) ||
    !isCount(refs.childCategoryCount)
  ) {
    return null;
  }
  if (refs.recurringCount > 0 || refs.goalCount > 0 || refs.childCategoryCount > 0) return null;

  const restore = readRestoreId(restoreValue, "categoryId");
  if (restore === undefined) return null;

  if (!Array.isArray(budgets) || budgets.length > CATEGORY_DELETE_SNAPSHOT_MAX_BUDGETS) {
    return null;
  }
  const entries: CategoryDeleteBudgetEntry[] = [];
  const seenIds = new Set<string>();
  const seenSlots = new Set<string>();
  for (const raw of budgets) {
    if (!raw) return null;
    const budgetId = readUuid(raw.id);
    const categoryId = readUuid(raw.category_id);
    // budgets.amount only has a >= 0 check; setBudget accepts the same.
    const amount = readNonNegativeMoneyAmount(raw.amount);
    const currency = readCurrency(raw.currency);
    const periodStartDate = readDate(raw.period_start_date);
    if (!budgetId || seenIds.has(budgetId)) return null;
    if (!categoryId || categoryId !== id) return null;
    if (amount === null || !currency || !periodStartDate) return null;
    // setBudget upserts by slot: two entries for one slot would overwrite each other.
    const slot = `${currency}|${periodStartDate}`;
    if (seenSlots.has(slot)) return null;
    seenIds.add(budgetId);
    seenSlots.add(slot);
    entries.push({ id: budgetId, categoryId, amount, currency, periodStartDate });
  }
  entries.sort(
    (a, b) =>
      a.periodStartDate.localeCompare(b.periodStartDate) ||
      a.currency.localeCompare(b.currency) ||
      a.id.localeCompare(b.id),
  );

  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "categoryDelete",
    id,
    name,
    type,
    icon,
    budgets: entries,
    restore: restore ? { categoryId: restore } : null,
  };
}

const CATEGORY_DELETE_KEYS = new Set([
  "version",
  "module",
  "id",
  "name",
  "type",
  "icon",
  "budgets",
  "restore",
]);
const CATEGORY_DELETE_BUDGET_KEYS = new Set([
  "id",
  "categoryId",
  "amount",
  "currency",
  "periodStartDate",
]);

/**
 * Parse a stored category delete snapshot. Strict on purpose: the receipt is
 * edited again by Undo (restore progress), so an unknown key can only come
 * from tampering. Every stored field re-runs the same whitelist builder.
 */
export function readCategoryDeleteSnapshot(value: unknown): CategoryDeleteSnapshot | null {
  if (!isPlainObject(value)) return null;
  for (const key of Object.keys(value)) {
    if (!CATEGORY_DELETE_KEYS.has(key)) return null;
  }
  if (value.version !== ENTITY_SNAPSHOT_VERSION) return null;
  if (value.module !== "categoryDelete") return null;
  if (!Array.isArray(value.budgets)) return null;
  const budgets: CategoryDeleteBudgetInput[] = [];
  for (const raw of value.budgets) {
    if (!isPlainObject(raw)) return null;
    for (const key of Object.keys(raw)) {
      if (!CATEGORY_DELETE_BUDGET_KEYS.has(key)) return null;
    }
    budgets.push({
      id: typeof raw.id === "string" ? raw.id : "",
      category_id: typeof raw.categoryId === "string" ? raw.categoryId : null,
      amount: typeof raw.amount === "number" ? raw.amount : null,
      currency: typeof raw.currency === "string" ? raw.currency : null,
      period_start_date: typeof raw.periodStartDate === "string" ? raw.periodStartDate : null,
    });
  }
  return buildCategoryDeleteSnapshot(
    {
      id: typeof value.id === "string" ? value.id : "",
      name: typeof value.name === "string" ? value.name : null,
      type: typeof value.type === "string" ? value.type : null,
      icon: typeof value.icon === "string" ? value.icon : null,
      // Validated at build time and never stored: createCategory always leaves
      // these at their defaults.
      is_default: false,
      parent_id: null,
    },
    budgets,
    { recurringCount: 0, goalCount: 0, childCategoryCount: 0 },
    value.restore,
  );
}

// ---------------------------------------------------------------------------
// Account delete (restored through createAccount + setDefaultAccount)
// ---------------------------------------------------------------------------

/** The account columns createAccount writes for a credit card, restorable. */
export interface AccountDeleteCreditCard {
  creditLimit: number | null;
  statementDay: number;
  dueDay: number;
  interestRateMonthly: number;
  minPaymentPct: number;
  lateFeePct: number;
  lateFeeCap: number;
}

/**
 * Everything Undo needs to rebuild a deleted account: the row createAccount
 * replays (including the credit-card settings and icon/color), the default
 * flag setDefaultAccount restores, and the active flag updateAccount restores.
 *
 * initialBalance is the stored initial_balance. createAccount writes that one
 * value to initial_balance AND current_balance, so the snapshot is only valid
 * when both columns were equal: a drifted balance cannot be restored exactly.
 */
export interface AccountDeleteSnapshot {
  version: 1;
  module: "accountDelete";
  id: string;
  name: string;
  type: "bank" | "cash" | "ewallet" | "credit_card" | "investment";
  currency: string;
  icon: string;
  color: string;
  initialBalance: number;
  isDefault: boolean;
  isActive: boolean;
  /** Card settings createAccount can restore; null for other account types. */
  creditCard: AccountDeleteCreditCard | null;
  /**
   * Restore progress written back by Undo: the re-created account id, so a
   * retry continues there (active/default steps) instead of creating another.
   */
  restore: { accountId: string } | null;
}

export interface AccountDeleteRowInput {
  id: string;
  name: string | null;
  type: string | null;
  currency: string | null;
  icon: string | null;
  color: string | null;
  initial_balance: number | string | null;
  current_balance: number | string | null;
  is_active: boolean | null;
  is_default: boolean | null;
  credit_limit: number | string | null;
  statement_day: number | string | null;
  due_day: number | string | null;
  interest_rate_monthly: number | string | null;
  min_payment_pct: number | string | null;
  late_fee_pct: number | string | null;
  late_fee_cap: number | string | null;
}

/**
 * Rows the delete would cascade or unlink: transfers (balance trigger moves
 * the other account), recurring schedules, goal deposits and the account's
 * balance-event history. All must be zero for an exact restore.
 */
export interface AccountDeleteRefs {
  transferCount: number;
  recurringCount: number;
  goalDepositCount: number;
  balanceEventCount: number;
}

function readMoneyField(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null;
  return readNonNegativeMoneyAmount(value);
}

function readIntField(value: unknown, min: number, max: number): number | null | undefined {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}

function readRateField(value: unknown, max: number): number | undefined {
  if (value === null || value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= max ? parsed : undefined;
}

/**
 * Whitelist one account and its live references into the delete snapshot.
 * Returns null when the replay through createAccount/updateAccount/
 * setDefaultAccount would not reproduce the same row - the delete is then
 * only offered with the no-undo warning.
 */
export function buildAccountDeleteSnapshot(
  row: AccountDeleteRowInput,
  refs: AccountDeleteRefs,
  restoreValue?: unknown,
): AccountDeleteSnapshot | null {
  if (!row || !refs) return null;
  const id = readUuid(row.id);
  // accountSchema caps the name at 50 and createAccount keeps it verbatim.
  const name = readBoundedText(row.name, 50);
  const type = ACCOUNT_SNAPSHOT_TYPES.find((entry) => entry === row.type) ?? null;
  const currency = readCurrency(row.currency);
  // createAccount stores icon || "Wallet" and color || "#3B82F6": an empty
  // stored value would come back different.
  const icon = readBoundedText(row.icon, 100);
  const color = readBoundedText(row.color, 50);
  if (!id || !name || !type || !currency || !icon || !color) return null;

  const initialBalance = readSignedMoneyAmount(row.initial_balance);
  const currentBalance = readSignedMoneyAmount(row.current_balance);
  if (initialBalance === null || currentBalance === null) return null;
  if (Math.abs(initialBalance - currentBalance) > 0.005) return null;

  const isActive = readBoolean(row.is_active);
  const isDefault = readBoolean(row.is_default);
  if (isActive === null || isDefault === null) return null;

  const creditLimit = readMoneyField(row.credit_limit);
  const statementDay = readIntField(row.statement_day, 1, 31);
  const dueDay = readIntField(row.due_day, 1, 31);
  const interest = readRateField(row.interest_rate_monthly, 100);
  const minPayment = readRateField(row.min_payment_pct, 100);
  const lateFee = readRateField(row.late_fee_pct, 100);
  const lateFeeCap = readMoneyField(row.late_fee_cap);
  if (
    creditLimit === undefined ||
    statementDay === undefined ||
    dueDay === undefined ||
    interest === undefined ||
    minPayment === undefined ||
    lateFee === undefined ||
    lateFeeCap === undefined
  ) {
    return null;
  }

  let creditCard: AccountDeleteCreditCard | null = null;
  if (type === "credit_card") {
    // createAccount falls back to 1/15 for missing billing days: a stored
    // null could never come back as null. The late-fee cap is NOT NULL.
    if (statementDay === null || dueDay === null || lateFeeCap === null) return null;
    creditCard = {
      creditLimit,
      statementDay,
      dueDay,
      interestRateMonthly: interest,
      minPaymentPct: minPayment,
      lateFeePct: lateFee,
      lateFeeCap,
    };
  } else {
    // createAccount never writes the card columns for other types: only their
    // untouched defaults can be restored.
    if (creditLimit !== null || statementDay !== null || dueDay !== null) return null;
    if (interest !== 1.75 || minPayment !== 5 || lateFee !== 1 || lateFeeCap !== 100_000) {
      return null;
    }
  }

  if (
    !isCount(refs.transferCount) ||
    !isCount(refs.recurringCount) ||
    !isCount(refs.goalDepositCount) ||
    !isCount(refs.balanceEventCount)
  ) {
    return null;
  }
  if (
    refs.transferCount > 0 ||
    refs.recurringCount > 0 ||
    refs.goalDepositCount > 0 ||
    refs.balanceEventCount > 0
  ) {
    return null;
  }

  const restore = readRestoreId(restoreValue, "accountId");
  if (restore === undefined) return null;

  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "accountDelete",
    id,
    name,
    type,
    currency,
    icon,
    color,
    initialBalance,
    isDefault,
    isActive,
    creditCard,
    restore: restore ? { accountId: restore } : null,
  };
}

const ACCOUNT_DELETE_KEYS = new Set([
  "version",
  "module",
  "id",
  "name",
  "type",
  "currency",
  "icon",
  "color",
  "initialBalance",
  "isDefault",
  "isActive",
  "creditCard",
  "restore",
]);
const ACCOUNT_DELETE_CREDIT_KEYS = new Set([
  "creditLimit",
  "statementDay",
  "dueDay",
  "interestRateMonthly",
  "minPaymentPct",
  "lateFeePct",
  "lateFeeCap",
]);

/**
 * Parse a stored account delete snapshot. Strict on purpose: the receipt is
 * edited again by Undo (restore progress), so an unknown key can only come
 * from tampering. Every stored field re-runs the same whitelist builder.
 */
export function readAccountDeleteSnapshot(value: unknown): AccountDeleteSnapshot | null {
  if (!isPlainObject(value)) return null;
  for (const key of Object.keys(value)) {
    if (!ACCOUNT_DELETE_KEYS.has(key)) return null;
  }
  if (value.version !== ENTITY_SNAPSHOT_VERSION) return null;
  if (value.module !== "accountDelete") return null;

  let credit: AccountDeleteCreditCard | null = null;
  if (isPlainObject(value.creditCard)) {
    for (const key of Object.keys(value.creditCard)) {
      if (!ACCOUNT_DELETE_CREDIT_KEYS.has(key)) return null;
    }
    const card = value.creditCard;
    credit = {
      creditLimit: typeof card.creditLimit === "number" ? card.creditLimit : null,
      statementDay: typeof card.statementDay === "number" ? card.statementDay : 0,
      dueDay: typeof card.dueDay === "number" ? card.dueDay : 0,
      interestRateMonthly: typeof card.interestRateMonthly === "number" ? card.interestRateMonthly : -1,
      minPaymentPct: typeof card.minPaymentPct === "number" ? card.minPaymentPct : -1,
      lateFeePct: typeof card.lateFeePct === "number" ? card.lateFeePct : -1,
      lateFeeCap: typeof card.lateFeeCap === "number" ? card.lateFeeCap : -1,
    };
  } else if (value.creditCard !== null) {
    return null;
  }

  const initialBalance = typeof value.initialBalance === "number" ? value.initialBalance : null;
  return buildAccountDeleteSnapshot(
    {
      id: typeof value.id === "string" ? value.id : "",
      name: typeof value.name === "string" ? value.name : null,
      type: typeof value.type === "string" ? value.type : null,
      currency: typeof value.currency === "string" ? value.currency : null,
      icon: typeof value.icon === "string" ? value.icon : null,
      color: typeof value.color === "string" ? value.color : null,
      // initial and current were validated equal at build time.
      initial_balance: initialBalance,
      current_balance: initialBalance,
      is_active: typeof value.isActive === "boolean" ? value.isActive : null,
      is_default: typeof value.isDefault === "boolean" ? value.isDefault : null,
      credit_limit: credit?.creditLimit ?? null,
      statement_day: credit?.statementDay ?? null,
      due_day: credit?.dueDay ?? null,
      interest_rate_monthly: credit?.interestRateMonthly ?? 1.75,
      min_payment_pct: credit?.minPaymentPct ?? 5,
      late_fee_pct: credit?.lateFeePct ?? 1,
      late_fee_cap: credit?.lateFeeCap ?? 100_000,
    },
    { transferCount: 0, recurringCount: 0, goalDepositCount: 0, balanceEventCount: 0 },
    value.restore,
  );
}

// ---------------------------------------------------------------------------
// Transaction tags (restored by writing transactions.tags back directly)
// ---------------------------------------------------------------------------

/**
 * Hard cap on one tag snapshot. A tag merge/remove rewrites the tags column of
 * many transactions at once, so Undo needs the previous tags of every tagged
 * row: 2000 rows is far beyond a normal personal ledger, keeps the receipt
 * JSON comfortably small (a few hundred KB at most), and caps the restore to
 * a bounded number of user-scoped updates. Past it the snapshot is refused and
 * the action stays non-undoable instead of storing a partial restore.
 *
 * Kept in sync with TAG_SNAPSHOT_MAX_TRANSACTIONS in actions/tag-manager.ts
 * (the query that captures it); the two values must stay equal.
 */
export const TRANSACTION_TAGS_SNAPSHOT_MAX_ROWS = 2000;

/** One transaction whose tags and description Undo writes back. */
export interface TransactionTagsSnapshotEntry {
  id: string;
  tags: string[];
  /**
   * The description as stored before the action: tag merge/remove also rewrite
   * `#hashtags` inside it, so restoring tags alone would leave it rewritten.
   */
  description: string | null;
}

/**
 * The action the snapshot precedes, in its normalized form (the same values
 * the tag manager actions operate on). Undo replays it over each entry to know
 * the exact post-action state it may safely revert.
 */
export type TransactionTagsSnapshotAction =
  | { kind: "merge"; sourceTags: string[]; targetTag: string }
  | { kind: "remove"; tag: string };

/**
 * The tag state before a merge/remove. Entries are the pre-action tags of
 * every transaction that had at least one tag, ordered by id; restoring them
 * never touches amounts, accounts or balances.
 *
 * `action` is what makes a restore safe: Undo only writes an entry back when
 * the row still looks exactly like the action left it.
 */
export interface TransactionTagsSnapshot {
  version: 1;
  module: "transactionTags";
  action: TransactionTagsSnapshotAction;
  entries: TransactionTagsSnapshotEntry[];
}

export interface TransactionTagsRowInput {
  id: string;
  tags: unknown;
  description: unknown;
}

/** A row as stored before/after the action: tags may be null, description too. */
export interface TransactionTagsPlanRow {
  tags: string[] | null;
  description: string | null;
}

/** The state the action writes for one row. */
export interface TransactionTagsPlannedRow {
  tags: string[];
  description: string | null;
}

const TRANSACTION_TAGS_SNAPSHOT_MAX_TAGS = MAX_TAGS_PER_TRANSACTION;
/** Same rule as tag-utils TAG_PATTERN: tags are stored already normalized. */
const TRANSACTION_TAGS_TAG_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
/** Undo must restore the description exactly; anything longer is refused. */
const TRANSACTION_TAGS_DESCRIPTION_MAX = 2000;

const TRANSACTION_TAGS_SNAPSHOT_KEYS = new Set(["version", "module", "action", "entries"]);
const TRANSACTION_TAGS_ENTRY_KEYS = new Set(["id", "tags", "description"]);
const TRANSACTION_TAGS_MERGE_ACTION_KEYS = new Set(["kind", "sourceTags", "targetTag"]);
const TRANSACTION_TAGS_REMOVE_ACTION_KEYS = new Set(["kind", "tag"]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Ganti atau hapus hashtag tertentu di deskripsi tanpa menyentuh bracket tag.
 *
 * Exported because the tag manager actions (rename/merge/remove) run the same
 * rewrite: the forward action and the planners below must never drift, or Undo
 * would compute a different post-action state than the one actually stored.
 */
export function rewriteHashtag(
  description: string | null,
  oldTag: string,
  newTag: string | null,
): string | null {
  if (!description) return null;
  const pattern = new RegExp(
    `#${escapeRegExp(oldTag)}(?![a-zA-Z0-9_-])`,
    "gi",
  );
  const rewritten = description.replace(
    pattern,
    newTag ? `#${newTag}` : "",
  );
  return rewritten.replace(/[ \t]{2,}/g, " ").trim() || null;
}

/**
 * Exact per-row plan of mergeTags: rewrites every source hashtag to the target
 * (in the given order) and maps source tags in the tags column to the target.
 * Null when the row would not change at all (the action skips it).
 *
 * Pure and shared by the action and the Undo reader: restoring a snapshot is
 * only allowed while the row still equals this plan's output.
 */
export function planTagMergeRow(
  row: TransactionTagsPlanRow,
  sourceTags: readonly string[],
  targetTag: string,
): TransactionTagsPlannedRow | null {
  let description = row.description;
  let changed = false;
  for (const source of sourceTags) {
    const nextDescription = rewriteHashtag(description, source, targetTag);
    if (nextDescription !== description) {
      description = nextDescription;
      changed = true;
    }
  }
  const currentTags = normalizeTagList(row.tags);
  const nextTags = normalizeTagList(
    currentTags.map((tag) => (sourceTags.includes(tag) ? targetTag : tag)),
  );
  if (!changed && nextTags.join(",") === currentTags.join(",")) return null;
  return { tags: nextTags, description };
}

/**
 * Exact per-row plan of removeTagEverywhere: drops the tag from the tags
 * column and every matching hashtag from the description. Null when the row
 * would not change at all.
 */
export function planTagRemoveRow(
  row: TransactionTagsPlanRow,
  tag: string,
): TransactionTagsPlannedRow | null {
  const currentTags = normalizeTagList(row.tags);
  const nextTags = currentTags.filter((entry) => entry !== tag);
  const nextDescription = rewriteHashtag(row.description, tag, null);
  if (
    nextTags.join(",") === currentTags.join(",") &&
    nextDescription === row.description
  ) {
    return null;
  }
  return { tags: nextTags, description: nextDescription };
}

/** One plan dispatcher so the action and its Undo can never disagree. */
export function planTransactionTagsRow(
  row: TransactionTagsPlanRow,
  action: TransactionTagsSnapshotAction,
): TransactionTagsPlannedRow | null {
  return action.kind === "merge"
    ? planTagMergeRow(row, action.sourceTags, action.targetTag)
    : planTagRemoveRow(row, action.tag);
}

function readNormalizedTag(value: unknown): string | null {
  return typeof value === "string" && TRANSACTION_TAGS_TAG_RE.test(value) ? value : null;
}

/**
 * Strict reader for a stored action: an exact key set per kind and already
 * normalized, unique tags. Merge sources exclude the target (the action does
 * that before planning) and stay within the per-transaction tag cap.
 */
export function readTransactionTagsAction(
  value: unknown,
): TransactionTagsSnapshotAction | null {
  if (!isPlainObject(value)) return null;
  if (value.kind === "merge") {
    for (const key of Object.keys(value)) {
      if (!TRANSACTION_TAGS_MERGE_ACTION_KEYS.has(key)) return null;
    }
    const targetTag = readNormalizedTag(value.targetTag);
    if (!targetTag || !Array.isArray(value.sourceTags)) return null;
    const sourceTags: string[] = [];
    for (const raw of value.sourceTags) {
      const tag = readNormalizedTag(raw);
      if (!tag || tag === targetTag || sourceTags.includes(tag)) return null;
      sourceTags.push(tag);
    }
    if (sourceTags.length === 0 || sourceTags.length > TRANSACTION_TAGS_SNAPSHOT_MAX_TAGS) {
      return null;
    }
    return { kind: "merge", sourceTags, targetTag };
  }
  if (value.kind === "remove") {
    for (const key of Object.keys(value)) {
      if (!TRANSACTION_TAGS_REMOVE_ACTION_KEYS.has(key)) return null;
    }
    const tag = readNormalizedTag(value.tag);
    return tag ? { kind: "remove", tag } : null;
  }
  return null;
}

/** Card payload shape before normalization: tags are only trimmed there. */
export interface TransactionTagsActionInput {
  kind: "merge" | "remove";
  sourceTags?: unknown;
  targetTag?: unknown;
  tag?: unknown;
}

/**
 * Normalizes a card payload the same way mergeTags/removeTagEverywhere do
 * (lowercase, `#` stripped, sources deduped and without the target) and then
 * re-validates it strictly. Null when the action itself would be refused.
 */
function normalizeTransactionTagsAction(
  action: TransactionTagsActionInput,
): TransactionTagsSnapshotAction | null {
  if (!action || typeof action !== "object") return null;
  if (action.kind === "merge") {
    if (!Array.isArray(action.sourceTags)) return null;
    const targetTag = normalizeTag(action.targetTag);
    if (!targetTag) return null;
    const sourceTags = Array.from(
      new Set(
        action.sourceTags
          .map(normalizeTag)
          .filter((tag): tag is string => !!tag && tag !== targetTag),
      ),
    );
    if (sourceTags.length === 0) return null;
    return readTransactionTagsAction({ kind: "merge", sourceTags, targetTag });
  }
  if (action.kind === "remove") {
    const tag = normalizeTag(action.tag);
    return tag ? readTransactionTagsAction({ kind: "remove", tag }) : null;
  }
  return null;
}

/**
 * Whitelist stored `{ id, tags }` entries: unique UUID ids, already-normalized
 * unique tags, 1..10 per row, at most TRANSACTION_TAGS_SNAPSHOT_MAX_ROWS rows,
 * no extra keys. Anything a restore would change (unnormalized tag, duplicate,
 * empty list) is refused instead of being normalized away, because Undo must
 * write back exactly the captured tag set.
 */
export function readTransactionTagsEntries(
  value: unknown,
): TransactionTagsSnapshotEntry[] | null {
  if (!Array.isArray(value) || value.length > TRANSACTION_TAGS_SNAPSHOT_MAX_ROWS) {
    return null;
  }
  const seen = new Set<string>();
  const entries: TransactionTagsSnapshotEntry[] = [];
  for (const raw of value) {
    if (!isPlainObject(raw)) return null;
    for (const key of Object.keys(raw)) {
      if (!TRANSACTION_TAGS_ENTRY_KEYS.has(key)) return null;
    }
    const id = readUuid(raw.id);
    if (!id || seen.has(id)) return null;
    if (!Array.isArray(raw.tags)) return null;
    const rawTags = raw.tags;
    if (rawTags.length === 0 || rawTags.length > TRANSACTION_TAGS_SNAPSHOT_MAX_TAGS) return null;
    const tags: string[] = [];
    for (const tag of rawTags) {
      if (typeof tag !== "string" || !TRANSACTION_TAGS_TAG_RE.test(tag)) return null;
      if (tags.includes(tag)) return null;
      tags.push(tag);
    }
    const description = raw.description;
    if (
      description !== null &&
      (typeof description !== "string" ||
        description.length > TRANSACTION_TAGS_DESCRIPTION_MAX)
    ) {
      return null;
    }
    seen.add(id);
    entries.push({ id, tags, description });
  }
  return entries;
}

/**
 * Whitelist every tagged transaction row (and the action about to run) into
 * the tag snapshot. The action is normalized exactly like the tag manager
 * action normalizes it, then stored strictly; null when either part is invalid.
 */
export function buildTransactionTagsSnapshot(
  rows: ReadonlyArray<TransactionTagsRowInput>,
  action: TransactionTagsActionInput,
): TransactionTagsSnapshot | null {
  if (!Array.isArray(rows)) return null;
  const normalizedAction = normalizeTransactionTagsAction(action);
  if (!normalizedAction) return null;
  const entries = readTransactionTagsEntries(
    rows.map((row) => ({
      id: row?.id,
      tags: row?.tags,
      description: row?.description,
    })),
  );
  if (!entries) return null;
  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "transactionTags",
    action: normalizedAction,
    entries,
  };
}

export function readTransactionTagsSnapshot(value: unknown): TransactionTagsSnapshot | null {
  if (!isPlainObject(value)) return null;
  // Stricter than the other readers on purpose: this snapshot is only an
  // action plus entries, so any extra field can only come from tampering.
  for (const key of Object.keys(value)) {
    if (!TRANSACTION_TAGS_SNAPSHOT_KEYS.has(key)) return null;
  }
  if (value.version !== ENTITY_SNAPSHOT_VERSION) return null;
  if (value.module !== "transactionTags") return null;
  const action = readTransactionTagsAction(value.action);
  if (!action) return null;
  const entries = readTransactionTagsEntries(value.entries);
  if (!entries) return null;
  return { version: ENTITY_SNAPSHOT_VERSION, module: "transactionTags", action, entries };
}

// ---------------------------------------------------------------------------
// Toggles (restored by calling the same setter with the old value)
// ---------------------------------------------------------------------------

export interface TagRuleToggleSnapshot {
  version: 1;
  module: "tagRuleToggle";
  id: string;
  isActive: boolean;
}

export interface RecurringPauseSnapshot {
  version: 1;
  module: "recurringPause";
  id: string;
  isActive: boolean;
}

export function buildTagRuleToggleSnapshot(row: {
  id: string;
  is_active: boolean | null;
}): TagRuleToggleSnapshot | null {
  const id = readUuid(row?.id);
  const isActive = readBoolean(row?.is_active);
  if (!id || isActive === null) return null;
  return { version: ENTITY_SNAPSHOT_VERSION, module: "tagRuleToggle", id, isActive };
}

export function buildRecurringPauseSnapshot(row: {
  id: string;
  is_active: boolean | null;
}): RecurringPauseSnapshot | null {
  const id = readUuid(row?.id);
  const isActive = readBoolean(row?.is_active);
  if (!id || isActive === null) return null;
  return { version: ENTITY_SNAPSHOT_VERSION, module: "recurringPause", id, isActive };
}

export function readTagRuleToggleSnapshot(value: unknown): TagRuleToggleSnapshot | null {
  if (!isPlainObject(value)) return null;
  return buildTagRuleToggleSnapshot({
    id: typeof value.id === "string" ? value.id : "",
    is_active: typeof value.isActive === "boolean" ? value.isActive : null,
  });
}

export function readRecurringPauseSnapshot(value: unknown): RecurringPauseSnapshot | null {
  if (!isPlainObject(value)) return null;
  return buildRecurringPauseSnapshot({
    id: typeof value.id === "string" ? value.id : "",
    is_active: typeof value.isActive === "boolean" ? value.isActive : null,
  });
}

// ---------------------------------------------------------------------------
// Update snapshots (restored through the module's own update action)
// ---------------------------------------------------------------------------

/**
 * The pre-update account values updateAccount consumes. Currency and
 * `is_active` are not editable through Pocky, but the action requires the
 * currency and would re-activate an inactive account without `isActive` -
 * both are kept so Undo replays the exact same call.
 */
export interface AccountUpdateSnapshot {
  version: 1;
  module: "accountUpdate";
  id: string;
  name: string;
  type: "bank" | "cash" | "ewallet" | "credit_card" | "investment";
  icon: string | null;
  currency: string;
  isActive: boolean;
}

export interface AccountUpdateRowInput {
  id: string;
  name: string | null;
  type: string | null;
  icon?: string | null;
  currency: string | null;
  is_active?: boolean | null;
}

const ACCOUNT_SNAPSHOT_TYPES = [
  "bank",
  "cash",
  "ewallet",
  "credit_card",
  "investment",
] as const;

/** Whitelist one account row; null when updateAccount could not restore it. */
export function buildAccountUpdateSnapshot(
  row: AccountUpdateRowInput,
): AccountUpdateSnapshot | null {
  if (!row) return null;
  const id = readUuid(row.id);
  // accountSchema caps the name at 50.
  const name = readBoundedText(row.name, 50);
  const type = ACCOUNT_SNAPSHOT_TYPES.find((entry) => entry === row.type) ?? null;
  const icon = readOptionalText(row.icon, 100);
  const currency = readCurrency(row.currency);
  const isActive = readBoolean(row.is_active ?? true);
  if (!id || !name || !type || icon === undefined || !currency || isActive === null) {
    return null;
  }
  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "accountUpdate",
    id,
    name,
    type,
    icon,
    currency,
    isActive,
  };
}

export function readAccountUpdateSnapshot(value: unknown): AccountUpdateSnapshot | null {
  if (!isPlainObject(value)) return null;
  return buildAccountUpdateSnapshot({
    id: typeof value.id === "string" ? value.id : "",
    name: typeof value.name === "string" ? value.name : null,
    type: typeof value.type === "string" ? value.type : null,
    icon: value.icon === null ? null : typeof value.icon === "string" ? value.icon : undefined,
    currency: typeof value.currency === "string" ? value.currency : null,
    is_active: typeof value.isActive === "boolean" ? value.isActive : null,
  });
}

/** The pre-update category values updateCategory consumes. */
export interface CategoryUpdateSnapshot {
  version: 1;
  module: "categoryUpdate";
  id: string;
  name: string;
  type: "income" | "expense";
  icon: string;
}

export interface CategoryUpdateRowInput {
  id: string;
  name: string | null;
  type: string | null;
  icon?: string | null;
}

export function buildCategoryUpdateSnapshot(
  row: CategoryUpdateRowInput,
): CategoryUpdateSnapshot | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const name = readBoundedText(row.name, 255);
  const type = row.type === "income" || row.type === "expense" ? row.type : null;
  // categories.icon is NOT NULL with a default, but the stored text has no
  // length check: the same 100-char bound as the draft editor is enforced.
  const icon = typeof row.icon === "string" && row.icon.length <= 100 ? row.icon : null;
  if (!id || !name || !type || icon === null) return null;
  return { version: ENTITY_SNAPSHOT_VERSION, module: "categoryUpdate", id, name, type, icon };
}

export function readCategoryUpdateSnapshot(value: unknown): CategoryUpdateSnapshot | null {
  if (!isPlainObject(value)) return null;
  return buildCategoryUpdateSnapshot({
    id: typeof value.id === "string" ? value.id : "",
    name: typeof value.name === "string" ? value.name : null,
    type: typeof value.type === "string" ? value.type : null,
    icon: typeof value.icon === "string" ? value.icon : null,
  });
}

/**
 * The pre-update goal values updateSavingsGoal consumes. Status and challenge
 * fields are deliberately absent: Pocky never sends them (a resume shifts
 * dates), so Undo never needs to restore them.
 */
export interface GoalUpdateSnapshot {
  version: 1;
  module: "goalUpdate";
  id: string;
  name: string;
  targetAmount: number;
  targetDate: string;
}

export interface GoalUpdateRowInput {
  id: string;
  name: string | null;
  target_amount: number | string | null;
  target_date: string | null;
}

export function buildGoalUpdateSnapshot(row: GoalUpdateRowInput): GoalUpdateSnapshot | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const name = readBoundedText(row.name, 255);
  const targetAmount = readPositiveAmount(row.target_amount);
  const targetDate = readDate(row.target_date);
  if (!id || !name || targetAmount === null || !targetDate) return null;
  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "goalUpdate",
    id,
    name,
    targetAmount,
    targetDate,
  };
}

export function readGoalUpdateSnapshot(value: unknown): GoalUpdateSnapshot | null {
  if (!isPlainObject(value)) return null;
  return buildGoalUpdateSnapshot({
    id: typeof value.id === "string" ? value.id : "",
    name: typeof value.name === "string" ? value.name : null,
    target_amount: typeof value.targetAmount === "number" ? value.targetAmount : null,
    target_date: typeof value.targetDate === "string" ? value.targetDate : null,
  });
}

/**
 * The pre-update debt header values updateDebt consumes. Schedule rows and
 * payment allocations are not part of it: the action only rewrites the header
 * (plus the single-row schedule date it keeps in sync), never regenerates
 * installments or allocations.
 */
export interface DebtUpdateSnapshot {
  version: 1;
  module: "debtUpdate";
  id: string;
  counterpartyName: string;
  dueDate: string | null;
  notes: string | null;
}

export interface DebtUpdateRowInput {
  id: string;
  counterparty_name: string | null;
  due_date: string | null;
  notes: string | null;
}

export function buildDebtUpdateSnapshot(row: DebtUpdateRowInput): DebtUpdateSnapshot | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const rawName = typeof row.counterparty_name === "string" ? row.counterparty_name : "";
  // updateDebt trims the name: a stored value that would come back different is
  // refused instead of silently changed.
  if (rawName !== rawName.trim()) return null;
  const counterpartyName = readBoundedText(rawName, 255);
  const dueDate =
    row.due_date === null || row.due_date === undefined ? null : readDate(row.due_date);
  const notes = readOptionalText(row.notes, 500);
  const dueDateInvalid = dueDate === null && row.due_date !== null && row.due_date !== undefined;
  if (!id || !counterpartyName || dueDateInvalid) return null;
  if (notes === undefined) return null;
  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "debtUpdate",
    id,
    counterpartyName,
    dueDate,
    notes,
  };
}

export function readDebtUpdateSnapshot(value: unknown): DebtUpdateSnapshot | null {
  if (!isPlainObject(value)) return null;
  return buildDebtUpdateSnapshot({
    id: typeof value.id === "string" ? value.id : "",
    counterparty_name: typeof value.counterpartyName === "string" ? value.counterpartyName : null,
    due_date: typeof value.dueDate === "string" ? value.dueDate : null,
    notes: typeof value.notes === "string" ? value.notes : null,
  });
}

// ---------------------------------------------------------------------------
// Debt delete / debt payment delete (restored by the database RPC
// public.restore_pocky_debt_snapshot, migration 075)
// ---------------------------------------------------------------------------
//
// Unlike every snapshot above, these are not replayed through a domain create
// action: a debt's remaining/status and its installments' paid columns are
// derived from the payment allocations by recomputeDebt, so a replay would land
// on different numbers. The receipt keeps the exact rows - original ids
// included - and Undo first re-creates the linked ledger transactions through
// createTransaction (new ids), then calls the SECURITY DEFINER RPC which
// re-inserts the debt rows and rewrites each payment's linked_transaction_id to
// the new transaction id. The RPC re-verifies the derived debt columns against
// the restored rows before it commits.

/** createDebt caps a schedule at 600 installments. */
export const DEBT_SNAPSHOT_MAX_INSTALLMENTS = 600;
export const DEBT_SNAPSHOT_MAX_PAYMENTS = 500;
export const DEBT_SNAPSHOT_MAX_ALLOCATIONS = 2000;
export const DEBT_SNAPSHOT_MAX_TRANSACTIONS = 500;
/** Same 2-decimal tolerance the domain uses for money comparisons. */
const DEBT_SNAPSHOT_EPSILON = 0.005;

export type DebtSnapshotStatus = "active" | "paid" | "written_off" | "cancelled";
export type DebtSnapshotType = "debt" | "receivable";
export type DebtSnapshotScheduleFrequency = "monthly" | "weekly" | "biweekly" | "custom";
export type DebtSnapshotScheduleUnit = "day" | "week" | "month";

const DEBT_SNAPSHOT_STATUSES: readonly DebtSnapshotStatus[] = [
  "active",
  "paid",
  "written_off",
  "cancelled",
];
const DEBT_SNAPSHOT_TYPES: readonly DebtSnapshotType[] = ["debt", "receivable"];
const DEBT_SNAPSHOT_FREQUENCIES: readonly DebtSnapshotScheduleFrequency[] = [
  "monthly",
  "weekly",
  "biweekly",
  "custom",
];
const DEBT_SNAPSHOT_UNITS: readonly DebtSnapshotScheduleUnit[] = ["day", "week", "month"];

/** Stored `debts` row (business columns only; user_id is set by the RPC). */
export interface DebtSnapshotRow {
  id: string;
  type: DebtSnapshotType;
  counterpartyName: string;
  initialAmount: number;
  remainingAmount: number;
  currency: string;
  status: DebtSnapshotStatus;
  dueDate: string | null;
  notes: string | null;
  createdAt: string;
  startDate: string | null;
  interestRatePercent: number;
  upfrontFeeAmount: number;
  writtenOffAmount: number;
  scheduleFrequency: DebtSnapshotScheduleFrequency;
  scheduleIntervalCount: number;
  scheduleIntervalUnit: DebtSnapshotScheduleUnit;
  plannedPaymentAmount: number | null;
}

/** Stored `debt_installments` row, paid/written-off columns included. */
export interface DebtInstallmentSnapshot {
  id: string;
  sequence: number;
  dueDate: string | null;
  principalAmount: number;
  interestAmount: number;
  feeAmount: number;
  paidPrincipalAmount: number;
  paidInterestAmount: number;
  paidFeeAmount: number;
  writtenOffPrincipalAmount: number;
  writtenOffInterestAmount: number;
  writtenOffFeeAmount: number;
  currency: string;
  createdAt: string;
  updatedAt: string;
}

/** Stored `debt_payments` row; linkedTransactionId is the pre-delete id. */
export interface DebtPaymentSnapshot {
  id: string;
  amount: number;
  paymentDate: string;
  currency: string | null;
  amountBase: number | null;
  exchangeRateUsed: number | null;
  exchangeRateAsOf: string | null;
  linkedTransactionId: string | null;
  createdAt: string;
}

/** Stored `debt_payment_allocations` row. */
export interface DebtAllocationSnapshot {
  id: string;
  paymentId: string;
  installmentId: string;
  principalAmount: number;
  interestAmount: number;
  feeAmount: number;
  createdAt: string;
}

export interface DebtDeleteDebtInput {
  id: string;
  type: string | null;
  counterparty_name: string | null;
  initial_amount: number | string | null;
  remaining_amount: number | string | null;
  currency: string | null;
  status: string | null;
  due_date: string | null;
  notes: string | null;
  created_at: string | null;
  start_date: string | null;
  interest_rate_percent: number | string | null;
  upfront_fee_amount: number | string | null;
  written_off_amount: number | string | null;
  schedule_frequency: string | null;
  schedule_interval_count: number | string | null;
  schedule_interval_unit: string | null;
  planned_payment_amount: number | string | null;
}

export interface DebtDeleteInstallmentInput {
  id: string;
  debt_id: string;
  sequence: number | string | null;
  due_date: string | null;
  principal_amount: number | string | null;
  interest_amount: number | string | null;
  fee_amount: number | string | null;
  paid_principal_amount: number | string | null;
  paid_interest_amount: number | string | null;
  paid_fee_amount: number | string | null;
  written_off_principal_amount: number | string | null;
  written_off_interest_amount: number | string | null;
  written_off_fee_amount: number | string | null;
  currency: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface DebtDeletePaymentInput {
  id: string;
  debt_id: string;
  amount: number | string | null;
  payment_date: string | null;
  currency?: string | null;
  amount_base?: number | string | null;
  exchange_rate_used?: number | string | null;
  exchange_rate_as_of?: string | null;
  linked_transaction_id?: string | null;
  created_at?: string | null;
}

export interface DebtDeleteAllocationInput {
  id: string;
  payment_id: string;
  installment_id: string;
  debt_id: string;
  principal_amount: number | string | null;
  interest_amount: number | string | null;
  fee_amount: number | string | null;
  created_at?: string | null;
}

/**
 * Exact pre-delete state of one debt. `transactions` are the ledger rows the
 * delete removes (payment links plus the initial `[Ref:debt-...]` row), kept as
 * ordinary transaction delete snapshots so Undo re-creates them through
 * createTransaction. `restore` is progress written by Undo: old transaction id
 * -> re-created id, so a retry never creates a ledger row twice.
 */
export interface DebtDeleteSnapshot {
  version: 1;
  module: "debtDelete";
  id: string;
  debt: DebtSnapshotRow;
  installments: DebtInstallmentSnapshot[];
  payments: DebtPaymentSnapshot[];
  allocations: DebtAllocationSnapshot[];
  transactions: TransactionDeleteSnapshot[];
  restore: { transactionIds: Record<string, string> } | null;
}

/** Debt columns recomputeDebt derives after a payment change. */
export interface DebtPaymentDeleteDebtDerived {
  remainingAmount: number;
  writtenOffAmount: number;
  status: DebtSnapshotStatus;
  dueDate: string | null;
}

export interface DebtPaymentDeleteDebtInput {
  id: string;
  initial_amount: number | string | null;
  remaining_amount: number | string | null;
  written_off_amount: number | string | null;
  status: string | null;
  due_date: string | null;
}

/** One installment's paid columns as they were before the payment delete. */
export interface DebtInstallmentPaidSnapshot {
  id: string;
  paidPrincipalAmount: number;
  paidInterestAmount: number;
  paidFeeAmount: number;
}

/**
 * Exact pre-delete state of one debt payment: the payment, its allocations,
 * the paid columns of the installments it touched, the debt columns
 * recomputeDebt rewrites, and the ledger row the delete removes.
 */
export interface DebtPaymentDeleteSnapshot {
  version: 1;
  module: "debtPaymentDelete";
  id: string;
  debtId: string;
  payment: DebtPaymentSnapshot;
  allocations: DebtAllocationSnapshot[];
  installments: DebtInstallmentPaidSnapshot[];
  debt: DebtPaymentDeleteDebtDerived;
  transaction: TransactionDeleteSnapshot | null;
  restore: { transactionId: string } | null;
}

export interface DebtPaymentDeleteInput {
  debt: DebtPaymentDeleteDebtInput;
  payment: DebtDeletePaymentInput;
  /** The payment's allocations. */
  allocations: ReadonlyArray<DebtDeleteAllocationInput>;
  /** Every installment of the debt (consistency check; only touched ones are stored). */
  installments: ReadonlyArray<DebtDeleteInstallmentInput>;
  /** Every allocation of the debt (consistency check). */
  allAllocations: ReadonlyArray<DebtDeleteAllocationInput>;
  transaction: unknown;
  restoreValue?: unknown;
}

/** A stored text kept verbatim (never trimmed, unlike readBoundedText). */
function readStoredText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  return value.trim().length > 0 && value.length <= max ? value : null;
}

/** A stored currency code kept in its stored casing (restores must be exact). */
function readStoredCurrency(value: unknown): string | null {
  return typeof value === "string" && CURRENCY_RE.test(value) ? value : null;
}

function readIntInRange(value: unknown, min: number, max: number): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : null;
}

function readRateInRange(value: unknown, max: number): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= max ? parsed : null;
}

/**
 * A stored NUMERIC kept as-is: any finite JSON number, no scale imposed
 * (legacy rows can carry more than 2 decimals and the restore must be exact).
 */
function readStoredNumber(value: unknown): number | null {
  let amount: number;
  if (typeof value === "number") amount = value;
  else if (typeof value === "string" && value.trim() !== "") amount = Number(value);
  else return null;
  return Number.isFinite(amount) ? amount : null;
}

function readStoredPositiveNumber(value: unknown): number | null {
  const amount = readStoredNumber(value);
  return amount !== null && amount > 0 ? amount : null;
}

function readStoredNonNegativeNumber(value: unknown): number | null {
  const amount = readStoredNumber(value);
  return amount !== null && amount >= 0 ? amount : null;
}

/** A nullable column: null when absent, undefined when present but invalid. */
function readNullable<T>(
  value: unknown,
  reader: (entry: unknown) => T | null,
): T | null | undefined {
  if (value === null || value === undefined) return null;
  return reader(value) ?? undefined;
}

/** Exactly `keys` (no extra field can ride along a stored snapshot). */
function hasOnlyKeys(value: unknown, keys: ReadonlySet<string>): value is Record<string, unknown> {
  return isPlainObject(value) && Object.keys(value).every((key) => keys.has(key));
}

function readDebtSnapshotRow(row: DebtDeleteDebtInput): DebtSnapshotRow | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const type = DEBT_SNAPSHOT_TYPES.find((entry) => entry === row.type) ?? null;
  const counterpartyName = readStoredText(row.counterparty_name, 255);
  const initialAmount = readStoredPositiveNumber(row.initial_amount);
  const remainingAmount = readStoredNonNegativeNumber(row.remaining_amount);
  const currency = readStoredCurrency(row.currency);
  const status = DEBT_SNAPSHOT_STATUSES.find((entry) => entry === row.status) ?? null;
  const dueDate = readNullable(row.due_date, readDate);
  const notes = readOptionalText(row.notes, 2000);
  const createdAt = readInstant(row.created_at);
  const startDate = readNullable(row.start_date, readDate);
  const interestRatePercent = readRateInRange(row.interest_rate_percent, 1000);
  const upfrontFeeAmount = readStoredNonNegativeNumber(row.upfront_fee_amount);
  const writtenOffAmount = readStoredNonNegativeNumber(row.written_off_amount);
  const scheduleFrequency =
    DEBT_SNAPSHOT_FREQUENCIES.find((entry) => entry === row.schedule_frequency) ?? null;
  const scheduleIntervalCount = readIntInRange(row.schedule_interval_count, 1, 90);
  const scheduleIntervalUnit =
    DEBT_SNAPSHOT_UNITS.find((entry) => entry === row.schedule_interval_unit) ?? null;
  const plannedPaymentAmount = readNullable(row.planned_payment_amount, readStoredPositiveNumber);
  if (
    !id ||
    !type ||
    !counterpartyName ||
    initialAmount === null ||
    remainingAmount === null ||
    !currency ||
    !status ||
    dueDate === undefined ||
    notes === undefined ||
    !createdAt ||
    startDate === undefined ||
    interestRatePercent === null ||
    upfrontFeeAmount === null ||
    writtenOffAmount === null ||
    !scheduleFrequency ||
    scheduleIntervalCount === null ||
    !scheduleIntervalUnit ||
    plannedPaymentAmount === undefined
  ) {
    return null;
  }
  return {
    id,
    type,
    counterpartyName,
    initialAmount,
    remainingAmount,
    currency,
    status,
    dueDate,
    notes,
    createdAt,
    startDate,
    interestRatePercent,
    upfrontFeeAmount,
    writtenOffAmount,
    scheduleFrequency,
    scheduleIntervalCount,
    scheduleIntervalUnit,
    plannedPaymentAmount,
  };
}

function readDebtInstallmentRow(row: DebtDeleteInstallmentInput): DebtInstallmentSnapshot | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const sequence = readIntInRange(row.sequence, 1, 1_000_000);
  const dueDate = readNullable(row.due_date, readDate);
  const principalAmount = readStoredNonNegativeNumber(row.principal_amount);
  const interestAmount = readStoredNonNegativeNumber(row.interest_amount);
  const feeAmount = readStoredNonNegativeNumber(row.fee_amount);
  const paidPrincipalAmount = readStoredNonNegativeNumber(row.paid_principal_amount);
  const paidInterestAmount = readStoredNonNegativeNumber(row.paid_interest_amount);
  const paidFeeAmount = readStoredNonNegativeNumber(row.paid_fee_amount);
  const writtenOffPrincipalAmount = readStoredNonNegativeNumber(row.written_off_principal_amount);
  const writtenOffInterestAmount = readStoredNonNegativeNumber(row.written_off_interest_amount);
  const writtenOffFeeAmount = readStoredNonNegativeNumber(row.written_off_fee_amount);
  const currency = readStoredCurrency(row.currency);
  const createdAt = readInstant(row.created_at);
  const updatedAt = readInstant(row.updated_at);
  if (
    !id ||
    sequence === null ||
    dueDate === undefined ||
    principalAmount === null ||
    interestAmount === null ||
    feeAmount === null ||
    paidPrincipalAmount === null ||
    paidInterestAmount === null ||
    paidFeeAmount === null ||
    writtenOffPrincipalAmount === null ||
    writtenOffInterestAmount === null ||
    writtenOffFeeAmount === null ||
    !currency ||
    !createdAt ||
    !updatedAt
  ) {
    return null;
  }
  // The table's cap constraints: a restore could never store these either.
  if (paidPrincipalAmount + writtenOffPrincipalAmount - principalAmount > DEBT_SNAPSHOT_EPSILON) {
    return null;
  }
  if (paidInterestAmount + writtenOffInterestAmount - interestAmount > DEBT_SNAPSHOT_EPSILON) {
    return null;
  }
  if (paidFeeAmount + writtenOffFeeAmount - feeAmount > DEBT_SNAPSHOT_EPSILON) return null;
  return {
    id,
    sequence,
    dueDate,
    principalAmount,
    interestAmount,
    feeAmount,
    paidPrincipalAmount,
    paidInterestAmount,
    paidFeeAmount,
    writtenOffPrincipalAmount,
    writtenOffInterestAmount,
    writtenOffFeeAmount,
    currency,
    createdAt,
    updatedAt,
  };
}

function readDebtPaymentRow(row: DebtDeletePaymentInput): DebtPaymentSnapshot | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const amount = readStoredPositiveNumber(row.amount);
  const paymentDate = readDate(row.payment_date);
  const currency = readNullable(row.currency, readStoredCurrency);
  const amountBase = readNullable(row.amount_base, readStoredNonNegativeNumber);
  const exchangeRateUsed = readNullable(row.exchange_rate_used, readStoredPositiveNumber);
  const exchangeRateAsOf = readNullable(row.exchange_rate_as_of, readInstant);
  const linkedTransactionId = readNullable(row.linked_transaction_id, readUuid);
  const createdAt = readInstant(row.created_at);
  if (
    !id ||
    amount === null ||
    !paymentDate ||
    currency === undefined ||
    amountBase === undefined ||
    exchangeRateUsed === undefined ||
    exchangeRateAsOf === undefined ||
    linkedTransactionId === undefined ||
    !createdAt
  ) {
    return null;
  }
  return {
    id,
    amount,
    paymentDate,
    currency,
    amountBase,
    exchangeRateUsed,
    exchangeRateAsOf,
    linkedTransactionId,
    createdAt,
  };
}

function readDebtAllocationRow(row: DebtDeleteAllocationInput): DebtAllocationSnapshot | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const paymentId = readUuid(row.payment_id);
  const installmentId = readUuid(row.installment_id);
  const principalAmount = readStoredNonNegativeNumber(row.principal_amount);
  const interestAmount = readStoredNonNegativeNumber(row.interest_amount);
  const feeAmount = readStoredNonNegativeNumber(row.fee_amount);
  const createdAt = readInstant(row.created_at);
  if (
    !id ||
    !paymentId ||
    !installmentId ||
    principalAmount === null ||
    interestAmount === null ||
    feeAmount === null ||
    principalAmount + interestAmount + feeAmount <= DEBT_SNAPSHOT_EPSILON ||
    !createdAt
  ) {
    return null;
  }
  return { id, paymentId, installmentId, principalAmount, interestAmount, feeAmount, createdAt };
}

/**
 * The exact formula recomputeDebt (src/actions/debts.ts) applies: remaining
 * principal is initial minus allocated and written-off principal, status is
 * derived from the leftover principal/interest/fee. Both sides of the restore
 * (this builder and the RPC) use it, so a snapshot only exists when the stored
 * derived columns really can be restored.
 */
function debtSnapshotIsConsistent(
  debt: {
    initialAmount: number;
    remainingAmount: number;
    writtenOffAmount: number;
    status: DebtSnapshotStatus;
  },
  installments: ReadonlyArray<DebtInstallmentSnapshot>,
  allocations: ReadonlyArray<DebtAllocationSnapshot>,
): boolean {
  const paid = new Map<string, { p: number; i: number; f: number }>();
  let allocatedPrincipal = 0;
  for (const allocation of allocations) {
    const current = paid.get(allocation.installmentId) ?? { p: 0, i: 0, f: 0 };
    current.p += allocation.principalAmount;
    current.i += allocation.interestAmount;
    current.f += allocation.feeAmount;
    paid.set(allocation.installmentId, current);
    allocatedPrincipal += allocation.principalAmount;
  }
  const installmentIds = new Set(installments.map((installment) => installment.id));
  for (const installmentId of paid.keys()) {
    if (!installmentIds.has(installmentId)) return false;
  }
  let writtenPrincipal = 0;
  let writtenInterest = 0;
  let writtenFee = 0;
  let remainingInterest = 0;
  let remainingFee = 0;
  for (const installment of installments) {
    const sum = paid.get(installment.id) ?? { p: 0, i: 0, f: 0 };
    if (Math.abs(installment.paidPrincipalAmount - sum.p) > DEBT_SNAPSHOT_EPSILON) return false;
    if (Math.abs(installment.paidInterestAmount - sum.i) > DEBT_SNAPSHOT_EPSILON) return false;
    if (Math.abs(installment.paidFeeAmount - sum.f) > DEBT_SNAPSHOT_EPSILON) return false;
    writtenPrincipal += installment.writtenOffPrincipalAmount;
    writtenInterest += installment.writtenOffInterestAmount;
    writtenFee += installment.writtenOffFeeAmount;
    remainingInterest += Math.max(0, installment.interestAmount - sum.i - installment.writtenOffInterestAmount);
    remainingFee += Math.max(0, installment.feeAmount - sum.f - installment.writtenOffFeeAmount);
  }
  const expectedRemaining = Math.max(0, debt.initialAmount - allocatedPrincipal - writtenPrincipal);
  if (Math.abs(expectedRemaining - debt.remainingAmount) > DEBT_SNAPSHOT_EPSILON) return false;
  if (Math.abs(writtenPrincipal - debt.writtenOffAmount) > DEBT_SNAPSHOT_EPSILON) return false;
  if (debt.status === "cancelled") return true;
  const fullySettled =
    expectedRemaining <= DEBT_SNAPSHOT_EPSILON &&
    remainingInterest <= DEBT_SNAPSHOT_EPSILON &&
    remainingFee <= DEBT_SNAPSHOT_EPSILON;
  const writtenTotal = writtenPrincipal + writtenInterest + writtenFee;
  const expectedStatus: DebtSnapshotStatus = fullySettled
    ? writtenTotal > DEBT_SNAPSHOT_EPSILON
      ? "written_off"
      : "paid"
    : "active";
  return debt.status === expectedStatus;
}

/** Restore progress of a debt delete: old transaction id -> re-created id. */
function readDebtDeleteRestore(
  value: unknown,
  transactionIds: ReadonlySet<string>,
): DebtDeleteSnapshot["restore"] | undefined {
  if (value === null || value === undefined) return null;
  if (!isPlainObject(value) || Object.keys(value).length !== 1 || !("transactionIds" in value)) {
    return undefined;
  }
  const raw = value.transactionIds;
  if (!isPlainObject(raw)) return undefined;
  const transactionIdsMap: Record<string, string> = {};
  for (const [oldId, newId] of Object.entries(raw)) {
    if (!transactionIds.has(oldId)) return undefined;
    const restored = readUuid(newId);
    if (!restored) return undefined;
    transactionIdsMap[oldId] = restored;
  }
  return { transactionIds: transactionIdsMap };
}

/** Restore progress of a debt payment delete: the re-created ledger id. */
function readDebtPaymentRestore(
  value: unknown,
  hasTransaction: boolean,
): DebtPaymentDeleteSnapshot["restore"] | undefined {
  if (value === null || value === undefined) return null;
  if (!hasTransaction) return undefined;
  if (!isPlainObject(value) || Object.keys(value).length !== 1 || !("transactionId" in value)) {
    return undefined;
  }
  const transactionId = readUuid(value.transactionId);
  return transactionId ? { transactionId } : undefined;
}

/**
 * Whitelist one debt, its schedule, payments, allocations and the ledger rows
 * the delete removes into the delete snapshot. Returns null whenever the
 * restore could not land on exactly the same rows - the delete is then refused
 * instead of leaving an un-undoable change.
 */
export function buildDebtDeleteSnapshot(
  debt: DebtDeleteDebtInput,
  installments: ReadonlyArray<DebtDeleteInstallmentInput>,
  payments: ReadonlyArray<DebtDeletePaymentInput>,
  allocations: ReadonlyArray<DebtDeleteAllocationInput>,
  transactions: ReadonlyArray<unknown>,
  restoreValue?: unknown,
): DebtDeleteSnapshot | null {
  const debtRow = readDebtSnapshotRow(debt);
  if (!debtRow) return null;

  // The backfill of migration 037 gives every debt at least one schedule row;
  // a debt without one could not be verified after the restore.
  if (
    !Array.isArray(installments) ||
    installments.length === 0 ||
    installments.length > DEBT_SNAPSHOT_MAX_INSTALLMENTS
  ) {
    return null;
  }
  const installmentRows: DebtInstallmentSnapshot[] = [];
  const installmentIds = new Set<string>();
  const sequences = new Set<number>();
  for (const raw of installments) {
    if (!raw || raw.debt_id !== debtRow.id) return null;
    const row = readDebtInstallmentRow(raw);
    if (!row) return null;
    if (installmentIds.has(row.id) || sequences.has(row.sequence)) return null;
    installmentIds.add(row.id);
    sequences.add(row.sequence);
    installmentRows.push(row);
  }
  installmentRows.sort(
    (a, b) => a.sequence - b.sequence || a.id.localeCompare(b.id),
  );

  if (!Array.isArray(payments) || payments.length > DEBT_SNAPSHOT_MAX_PAYMENTS) return null;
  const paymentRows: DebtPaymentSnapshot[] = [];
  const paymentIds = new Set<string>();
  for (const raw of payments) {
    if (!raw || raw.debt_id !== debtRow.id) return null;
    const row = readDebtPaymentRow(raw);
    if (!row || paymentIds.has(row.id)) return null;
    paymentIds.add(row.id);
    paymentRows.push(row);
  }
  paymentRows.sort((a, b) => a.paymentDate.localeCompare(b.paymentDate) || a.id.localeCompare(b.id));

  if (!Array.isArray(allocations) || allocations.length > DEBT_SNAPSHOT_MAX_ALLOCATIONS) {
    return null;
  }
  const allocationRows: DebtAllocationSnapshot[] = [];
  const allocationIds = new Set<string>();
  const allocationSlots = new Set<string>();
  for (const raw of allocations) {
    if (!raw || raw.debt_id !== debtRow.id) return null;
    const row = readDebtAllocationRow(raw);
    if (!row || allocationIds.has(row.id)) return null;
    if (!paymentIds.has(row.paymentId) || !installmentIds.has(row.installmentId)) return null;
    const slot = `${row.paymentId}|${row.installmentId}`;
    if (allocationSlots.has(slot)) return null;
    allocationIds.add(row.id);
    allocationSlots.add(slot);
    allocationRows.push(row);
  }
  allocationRows.sort(
    (a, b) =>
      a.paymentId.localeCompare(b.paymentId) ||
      a.installmentId.localeCompare(b.installmentId) ||
      a.id.localeCompare(b.id),
  );

  if (!debtSnapshotIsConsistent(debtRow, installmentRows, allocationRows)) return null;

  if (!Array.isArray(transactions) || transactions.length > DEBT_SNAPSHOT_MAX_TRANSACTIONS) {
    return null;
  }
  const transactionRows: TransactionDeleteSnapshot[] = [];
  const transactionIds = new Set<string>();
  for (const raw of transactions) {
    const snapshot = readTransactionDeleteSnapshot(raw);
    if (!snapshot || transactionIds.has(snapshot.id)) return null;
    transactionIds.add(snapshot.id);
    transactionRows.push(snapshot);
  }
  transactionRows.sort((a, b) => a.id.localeCompare(b.id));
  // Every payment link must have its ledger row in the snapshot, otherwise
  // Undo could never point the restored payment at the re-created transaction.
  for (const payment of paymentRows) {
    if (payment.linkedTransactionId && !transactionIds.has(payment.linkedTransactionId)) {
      return null;
    }
  }

  const restore = readDebtDeleteRestore(restoreValue, transactionIds);
  if (restore === undefined) return null;

  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "debtDelete",
    id: debtRow.id,
    debt: debtRow,
    installments: installmentRows,
    payments: paymentRows,
    allocations: allocationRows,
    transactions: transactionRows,
    restore,
  };
}

const DEBT_DELETE_KEYS = new Set([
  "version",
  "module",
  "id",
  "debt",
  "installments",
  "payments",
  "allocations",
  "transactions",
  "restore",
]);
const DEBT_SNAPSHOT_ROW_KEYS = new Set([
  "id",
  "type",
  "counterpartyName",
  "initialAmount",
  "remainingAmount",
  "currency",
  "status",
  "dueDate",
  "notes",
  "createdAt",
  "startDate",
  "interestRatePercent",
  "upfrontFeeAmount",
  "writtenOffAmount",
  "scheduleFrequency",
  "scheduleIntervalCount",
  "scheduleIntervalUnit",
  "plannedPaymentAmount",
]);
const DEBT_INSTALLMENT_KEYS = new Set([
  "id",
  "sequence",
  "dueDate",
  "principalAmount",
  "interestAmount",
  "feeAmount",
  "paidPrincipalAmount",
  "paidInterestAmount",
  "paidFeeAmount",
  "writtenOffPrincipalAmount",
  "writtenOffInterestAmount",
  "writtenOffFeeAmount",
  "currency",
  "createdAt",
  "updatedAt",
]);
const DEBT_PAYMENT_KEYS = new Set([
  "id",
  "amount",
  "paymentDate",
  "currency",
  "amountBase",
  "exchangeRateUsed",
  "exchangeRateAsOf",
  "linkedTransactionId",
  "createdAt",
]);
const DEBT_ALLOCATION_KEYS = new Set([
  "id",
  "paymentId",
  "installmentId",
  "principalAmount",
  "interestAmount",
  "feeAmount",
  "createdAt",
]);

function storedText(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function storedNumber(value: unknown): number | string | null {
  return typeof value === "number" || typeof value === "string" ? value : null;
}

/**
 * Parse a stored debt delete snapshot. Strict on purpose: the receipt is
 * edited again by Undo (restore progress), so any unknown key can only come
 * from tampering. Every field re-runs the same whitelist builder.
 */
export function readDebtDeleteSnapshot(value: unknown): DebtDeleteSnapshot | null {
  if (!hasOnlyKeys(value, DEBT_DELETE_KEYS)) return null;
  if (value.version !== ENTITY_SNAPSHOT_VERSION || value.module !== "debtDelete") return null;
  if (!hasOnlyKeys(value.debt, DEBT_SNAPSHOT_ROW_KEYS)) return null;
  if (!Array.isArray(value.installments)) return null;
  if (!Array.isArray(value.payments)) return null;
  if (!Array.isArray(value.allocations)) return null;
  if (!Array.isArray(value.transactions)) return null;
  const debt = value.debt;

  const installments: DebtDeleteInstallmentInput[] = [];
  for (const raw of value.installments) {
    if (!hasOnlyKeys(raw, DEBT_INSTALLMENT_KEYS)) return null;
    installments.push({
      id: storedText(raw.id) ?? "",
      debt_id: storedText(debt.id) ?? "",
      sequence: storedNumber(raw.sequence),
      due_date: storedText(raw.dueDate),
      principal_amount: storedNumber(raw.principalAmount),
      interest_amount: storedNumber(raw.interestAmount),
      fee_amount: storedNumber(raw.feeAmount),
      paid_principal_amount: storedNumber(raw.paidPrincipalAmount),
      paid_interest_amount: storedNumber(raw.paidInterestAmount),
      paid_fee_amount: storedNumber(raw.paidFeeAmount),
      written_off_principal_amount: storedNumber(raw.writtenOffPrincipalAmount),
      written_off_interest_amount: storedNumber(raw.writtenOffInterestAmount),
      written_off_fee_amount: storedNumber(raw.writtenOffFeeAmount),
      currency: storedText(raw.currency),
      created_at: storedText(raw.createdAt),
      updated_at: storedText(raw.updatedAt),
    });
  }

  const payments: DebtDeletePaymentInput[] = [];
  for (const raw of value.payments) {
    if (!hasOnlyKeys(raw, DEBT_PAYMENT_KEYS)) return null;
    payments.push({
      id: storedText(raw.id) ?? "",
      debt_id: storedText(debt.id) ?? "",
      amount: storedNumber(raw.amount),
      payment_date: storedText(raw.paymentDate),
      currency: storedText(raw.currency),
      amount_base: storedNumber(raw.amountBase),
      exchange_rate_used: storedNumber(raw.exchangeRateUsed),
      exchange_rate_as_of: storedText(raw.exchangeRateAsOf),
      linked_transaction_id: storedText(raw.linkedTransactionId),
      created_at: storedText(raw.createdAt),
    });
  }

  const allocations: DebtDeleteAllocationInput[] = [];
  for (const raw of value.allocations) {
    if (!hasOnlyKeys(raw, DEBT_ALLOCATION_KEYS)) return null;
    allocations.push({
      id: storedText(raw.id) ?? "",
      payment_id: storedText(raw.paymentId) ?? "",
      installment_id: storedText(raw.installmentId) ?? "",
      debt_id: storedText(debt.id) ?? "",
      principal_amount: storedNumber(raw.principalAmount),
      interest_amount: storedNumber(raw.interestAmount),
      fee_amount: storedNumber(raw.feeAmount),
      created_at: storedText(raw.createdAt),
    });
  }

  const snapshot = buildDebtDeleteSnapshot(
    {
      id: storedText(debt.id) ?? "",
      type: storedText(debt.type),
      counterparty_name: storedText(debt.counterpartyName),
      initial_amount: storedNumber(debt.initialAmount),
      remaining_amount: storedNumber(debt.remainingAmount),
      currency: storedText(debt.currency),
      status: storedText(debt.status),
      due_date: storedText(debt.dueDate),
      notes: storedText(debt.notes),
      created_at: storedText(debt.createdAt),
      start_date: storedText(debt.startDate),
      interest_rate_percent: storedNumber(debt.interestRatePercent),
      upfront_fee_amount: storedNumber(debt.upfrontFeeAmount),
      written_off_amount: storedNumber(debt.writtenOffAmount),
      schedule_frequency: storedText(debt.scheduleFrequency),
      schedule_interval_count: storedNumber(debt.scheduleIntervalCount),
      schedule_interval_unit: storedText(debt.scheduleIntervalUnit),
      planned_payment_amount: storedNumber(debt.plannedPaymentAmount),
    },
    installments,
    payments,
    allocations,
    value.transactions,
    value.restore,
  );
  // The top-level id is derived from the debt row: a mismatch is tampering.
  if (!snapshot || snapshot.id !== storedText(value.id)) return null;
  return snapshot;
}

/**
 * Whitelist one payment, its allocations, the installments it touched and the
 * debt columns recomputeDebt rewrites. `installments` and `allAllocations`
 * are every row of the debt, used only to prove the pre-delete state is
 * consistent; the receipt stores just the touched installments.
 */
export function buildDebtPaymentDeleteSnapshot(
  input: DebtPaymentDeleteInput,
): DebtPaymentDeleteSnapshot | null {
  if (!input || !input.debt) return null;
  const debtId = readUuid(input.debt.id);
  const initialAmount = readStoredPositiveNumber(input.debt.initial_amount);
  const remainingAmount = readStoredNonNegativeNumber(input.debt.remaining_amount);
  const writtenOffAmount = readStoredNonNegativeNumber(input.debt.written_off_amount);
  const status = DEBT_SNAPSHOT_STATUSES.find((entry) => entry === input.debt.status) ?? null;
  const dueDate = readNullable(input.debt.due_date, readDate);
  if (
    !debtId ||
    initialAmount === null ||
    remainingAmount === null ||
    writtenOffAmount === null ||
    !status ||
    dueDate === undefined
  ) {
    return null;
  }

  if (!input.payment || input.payment.debt_id !== debtId) return null;
  const payment = readDebtPaymentRow(input.payment);
  if (!payment) return null;

  if (
    !Array.isArray(input.installments) ||
    input.installments.length === 0 ||
    input.installments.length > DEBT_SNAPSHOT_MAX_INSTALLMENTS
  ) {
    return null;
  }
  const allInstallments: DebtInstallmentSnapshot[] = [];
  const allInstallmentIds = new Set<string>();
  for (const raw of input.installments) {
    if (!raw || raw.debt_id !== debtId) return null;
    const row = readDebtInstallmentRow(raw);
    if (!row || allInstallmentIds.has(row.id)) return null;
    allInstallmentIds.add(row.id);
    allInstallments.push(row);
  }
  if (
    !Array.isArray(input.allAllocations) ||
    input.allAllocations.length > DEBT_SNAPSHOT_MAX_ALLOCATIONS
  ) {
    return null;
  }
  const allAllocations: DebtAllocationSnapshot[] = [];
  const allAllocationIds = new Set<string>();
  for (const raw of input.allAllocations) {
    if (!raw || raw.debt_id !== debtId) return null;
    const row = readDebtAllocationRow(raw);
    if (!row || allAllocationIds.has(row.id)) return null;
    allAllocationIds.add(row.id);
    allAllocations.push(row);
  }
  if (
    !debtSnapshotIsConsistent(
      { initialAmount, remainingAmount, writtenOffAmount, status },
      allInstallments,
      allAllocations,
    )
  ) {
    return null;
  }

  if (!Array.isArray(input.allocations)) return null;
  const allocations: DebtAllocationSnapshot[] = [];
  const allocationIds = new Set<string>();
  const slots = new Set<string>();
  for (const raw of input.allocations) {
    if (!raw || raw.debt_id !== debtId || raw.payment_id !== payment.id) return null;
    const row = readDebtAllocationRow(raw);
    if (!row || allocationIds.has(row.id)) return null;
    if (!allInstallmentIds.has(row.installmentId)) return null;
    // The receipt must capture exactly the allocations that exist for the
    // payment: a tampered or partially loaded list would restore a different sum.
    const stored = allAllocations.find((entry) => entry.id === row.id);
    if (
      !stored ||
      stored.installmentId !== row.installmentId ||
      Math.abs(stored.principalAmount - row.principalAmount) > DEBT_SNAPSHOT_EPSILON ||
      Math.abs(stored.interestAmount - row.interestAmount) > DEBT_SNAPSHOT_EPSILON ||
      Math.abs(stored.feeAmount - row.feeAmount) > DEBT_SNAPSHOT_EPSILON
    ) {
      return null;
    }
    const slot = `${row.paymentId}|${row.installmentId}`;
    if (slots.has(slot)) return null;
    slots.add(slot);
    allocationIds.add(row.id);
    allocations.push(row);
  }
  const expectedAllocations = allAllocations.filter((row) => row.paymentId === payment.id);
  if (expectedAllocations.length !== allocations.length) return null;
  allocations.sort((a, b) => a.installmentId.localeCompare(b.installmentId) || a.id.localeCompare(b.id));

  const touchedIds = new Set(allocations.map((allocation) => allocation.installmentId));
  const installments: DebtInstallmentPaidSnapshot[] = [];
  for (const id of touchedIds) {
    const row = allInstallments.find((installment) => installment.id === id);
    if (!row) return null;
    installments.push({
      id: row.id,
      paidPrincipalAmount: row.paidPrincipalAmount,
      paidInterestAmount: row.paidInterestAmount,
      paidFeeAmount: row.paidFeeAmount,
    });
  }
  installments.sort((a, b) => a.id.localeCompare(b.id));

  let transaction: TransactionDeleteSnapshot | null = null;
  if (payment.linkedTransactionId) {
    transaction = readTransactionDeleteSnapshot(input.transaction);
    if (!transaction || transaction.id !== payment.linkedTransactionId) return null;
  } else if (input.transaction !== null && input.transaction !== undefined) {
    return null;
  }

  const restore = readDebtPaymentRestore(input.restoreValue, transaction !== null);
  if (restore === undefined) return null;

  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "debtPaymentDelete",
    id: payment.id,
    debtId,
    payment,
    allocations,
    installments,
    debt: { remainingAmount, writtenOffAmount, status, dueDate },
    transaction,
    restore,
  };
}

const DEBT_PAYMENT_DELETE_KEYS = new Set([
  "version",
  "module",
  "id",
  "debtId",
  "payment",
  "allocations",
  "installments",
  "debt",
  "transaction",
  "restore",
]);
const DEBT_PAYMENT_DELETE_DEBT_KEYS = new Set([
  "remainingAmount",
  "writtenOffAmount",
  "status",
  "dueDate",
]);
const DEBT_INSTALLMENT_PAID_KEYS = new Set([
  "id",
  "paidPrincipalAmount",
  "paidInterestAmount",
  "paidFeeAmount",
]);

/**
 * Parse a stored debt payment delete snapshot. Strict like the other delete
 * readers; the full-consistency check needs the live debt rows, so it runs
 * again in the RPC before anything is committed.
 */
export function readDebtPaymentDeleteSnapshot(
  value: unknown,
): DebtPaymentDeleteSnapshot | null {
  if (!hasOnlyKeys(value, DEBT_PAYMENT_DELETE_KEYS)) return null;
  if (value.version !== ENTITY_SNAPSHOT_VERSION || value.module !== "debtPaymentDelete") {
    return null;
  }
  if (!hasOnlyKeys(value.payment, DEBT_PAYMENT_KEYS)) return null;
  if (!hasOnlyKeys(value.debt, DEBT_PAYMENT_DELETE_DEBT_KEYS)) return null;
  const storedDebt = value.debt;
  if (!Array.isArray(value.allocations) || !Array.isArray(value.installments)) return null;

  const paymentId = readUuid(value.id);
  const debtId = readUuid(value.debtId);
  if (!paymentId || !debtId) return null;
  const payment = {
    id: storedText(value.payment.id) ?? "",
    debt_id: debtId,
    amount: storedNumber(value.payment.amount),
    payment_date: storedText(value.payment.paymentDate),
    currency: storedText(value.payment.currency),
    amount_base: storedNumber(value.payment.amountBase),
    exchange_rate_used: storedNumber(value.payment.exchangeRateUsed),
    exchange_rate_as_of: storedText(value.payment.exchangeRateAsOf),
    linked_transaction_id: storedText(value.payment.linkedTransactionId),
    created_at: storedText(value.payment.createdAt),
  };
  if (payment.id !== paymentId) return null;
  const paymentRow = readDebtPaymentRow(payment);
  if (!paymentRow) return null;

  const allocations: DebtAllocationSnapshot[] = [];
  const allocationIds = new Set<string>();
  const slots = new Set<string>();
  for (const raw of value.allocations) {
    if (!hasOnlyKeys(raw, DEBT_ALLOCATION_KEYS)) return null;
    const row = readDebtAllocationRow({
      id: storedText(raw.id) ?? "",
      payment_id: storedText(raw.paymentId) ?? "",
      installment_id: storedText(raw.installmentId) ?? "",
      debt_id: debtId,
      principal_amount: storedNumber(raw.principalAmount),
      interest_amount: storedNumber(raw.interestAmount),
      fee_amount: storedNumber(raw.feeAmount),
      created_at: storedText(raw.createdAt),
    });
    if (!row || row.paymentId !== paymentRow.id || allocationIds.has(row.id)) return null;
    const slot = `${row.paymentId}|${row.installmentId}`;
    if (slots.has(slot)) return null;
    slots.add(slot);
    allocationIds.add(row.id);
    allocations.push(row);
  }

  const installments: DebtInstallmentPaidSnapshot[] = [];
  const installmentIds = new Set<string>();
  for (const raw of value.installments) {
    if (!hasOnlyKeys(raw, DEBT_INSTALLMENT_PAID_KEYS)) return null;
    const id = readUuid(raw.id);
    const paidPrincipalAmount = readNonNegativeMoneyAmount(raw.paidPrincipalAmount);
    const paidInterestAmount = readNonNegativeMoneyAmount(raw.paidInterestAmount);
    const paidFeeAmount = readNonNegativeMoneyAmount(raw.paidFeeAmount);
    if (
      !id ||
      installmentIds.has(id) ||
      paidPrincipalAmount === null ||
      paidInterestAmount === null ||
      paidFeeAmount === null
    ) {
      return null;
    }
    installmentIds.add(id);
    installments.push({ id, paidPrincipalAmount, paidInterestAmount, paidFeeAmount });
  }
  // Every allocation must point at one of the touched installments, and the
  // stored paid columns can never be below this payment's own contribution
  // (other payments may add to them).
  for (const allocation of allocations) {
    const installment = installments.find((entry) => entry.id === allocation.installmentId);
    if (!installment) return null;
  }
  for (const installment of installments) {
    const own = allocations.filter((entry) => entry.installmentId === installment.id);
    const sum = (key: "principalAmount" | "interestAmount" | "feeAmount") =>
      own.reduce((total, entry) => total + entry[key], 0);
    if (installment.paidPrincipalAmount + DEBT_SNAPSHOT_EPSILON < sum("principalAmount")) return null;
    if (installment.paidInterestAmount + DEBT_SNAPSHOT_EPSILON < sum("interestAmount")) return null;
    if (installment.paidFeeAmount + DEBT_SNAPSHOT_EPSILON < sum("feeAmount")) return null;
  }
  installments.sort((a, b) => a.id.localeCompare(b.id));

  const remainingAmount = readNonNegativeMoneyAmount(storedDebt.remainingAmount);
  const writtenOffAmount = readNonNegativeMoneyAmount(storedDebt.writtenOffAmount);
  const status = DEBT_SNAPSHOT_STATUSES.find((entry) => entry === storedDebt.status) ?? null;
  const dueDate = readNullable(storedDebt.dueDate, readDate);
  if (remainingAmount === null || writtenOffAmount === null || !status || dueDate === undefined) {
    return null;
  }

  let transaction: TransactionDeleteSnapshot | null = null;
  if (paymentRow.linkedTransactionId) {
    transaction = readTransactionDeleteSnapshot(value.transaction);
    if (!transaction || transaction.id !== paymentRow.linkedTransactionId) return null;
  } else if (value.transaction !== null) {
    return null;
  }

  const restore = readDebtPaymentRestore(value.restore, transaction !== null);
  if (restore === undefined) return null;

  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "debtPaymentDelete",
    id: paymentRow.id,
    debtId,
    payment: paymentRow,
    allocations,
    installments,
    debt: { remainingAmount, writtenOffAmount, status, dueDate },
    transaction,
    restore,
  };
}

// ---------------------------------------------------------------------------
// Trade sell delete (restored by the database RPC
// public.restore_pocky_trade_snapshot, migration 076)
// ---------------------------------------------------------------------------
//
// Deleting a sell resyncs the holding from the remaining trade history
// (syncStockHolding / syncCryptoHolding / syncEtfHolding) and manually reverses
// the cash movement, so replaying the delete through the normal buy/sell action
// can never land on the same cost basis, realized P&L or account balance. The
// receipt keeps the exact pre-delete rows - the trade, the holding, the cash
// account balance and the fee expense - and Undo first re-creates the fee
// through createTransaction (new id), then calls the SECURITY DEFINER RPC which
// restores the rows with their original ids, re-links the fee to the trade and
// verifies the holding state before it commits.
//
// Only SELL trades are captured: a deleted buy is already restored exactly by
// re-creating it through the buy action.

export type TradeDeleteKind = "stockTradeDelete" | "cryptoTradeDelete" | "etfTradeDelete";

/** The cash account and the balance the delete moved away from. */
export interface TradeDeleteAccountSnapshot {
  id: string;
  balanceBefore: number;
}

export interface StockTradeSnapshotRow {
  id: string;
  accountId: string;
  holdingId: string | null;
  ticker: string;
  currency: string;
  type: "sell";
  netAmount: number;
  buyCost: number;
  realizedPnl: number;
  lots: number;
  shares: number;
  pricePerShare: number;
  stampDuty: number;
  skipCashImpact?: boolean;
  notes: string | null;
  tradeDate: string;
  createdAt: string;
}

export interface StockHoldingSnapshotRow {
  id: string;
  accountId: string;
  ticker: string;
  currency: string;
  lots: number;
  totalShares: number;
  totalCost: number;
  avgBuyPrice: number;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CryptoTradeSnapshotRow {
  id: string;
  accountId: string;
  holdingId: string | null;
  symbol: string;
  type: "sell";
  currency: string;
  quantity: number;
  requestedAmount: number;
  grossAmount: number;
  feeAmount: number;
  feeCurrency: string;
  pricePerUnit: number;
  costBasis: number;
  realizedPnl: number;
  skipCashImpact?: boolean;
  notes: string | null;
  tradeDate: string;
  createdAt: string;
}

export interface CryptoHoldingSnapshotRow {
  id: string;
  accountId: string;
  symbol: string;
  name: string;
  quantity: number;
  costBasis: number;
  averageBuyPrice: number;
  priceCurrency: string;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EtfTradeSnapshotRow {
  id: string;
  accountId: string;
  ticker: string;
  currency: string;
  type: "sell";
  quantity: number;
  pricePerUnit: number;
  grossAmount: number;
  feeAmount: number;
  buyCost: number;
  realizedPnl: number;
  skipCashImpact?: boolean;
  notes: string | null;
  tradeDate: string;
  createdAt: string;
}

export interface EtfHoldingSnapshotRow {
  id: string;
  accountId: string;
  ticker: string;
  currency: string;
  quantity: number;
  totalCost: number;
  avgBuyPrice: number;
  brokerName: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StockTradeDeleteSnapshot {
  version: 1;
  module: "stockTradeDelete";
  id: string;
  trade: StockTradeSnapshotRow;
  /** The holding row for this account/ticker before the delete; null when none existed. */
  holding: StockHoldingSnapshotRow | null;
  account: TradeDeleteAccountSnapshot;
  /** The linked fee expense, kept as a normal transaction delete snapshot. */
  feeTransaction: TransactionDeleteSnapshot | null;
  restore: { feeTransactionId: string } | null;
}

export interface CryptoTradeDeleteSnapshot {
  version: 1;
  module: "cryptoTradeDelete";
  id: string;
  trade: CryptoTradeSnapshotRow;
  holding: CryptoHoldingSnapshotRow | null;
  account: TradeDeleteAccountSnapshot;
  feeTransaction: TransactionDeleteSnapshot | null;
  restore: { feeTransactionId: string } | null;
}

export interface EtfTradeDeleteSnapshot {
  version: 1;
  module: "etfTradeDelete";
  id: string;
  trade: EtfTradeSnapshotRow;
  holding: EtfHoldingSnapshotRow | null;
  account: TradeDeleteAccountSnapshot;
  feeTransaction: TransactionDeleteSnapshot | null;
  restore: { feeTransactionId: string } | null;
}

export type TradeDeleteSnapshot =
  | StockTradeDeleteSnapshot
  | CryptoTradeDeleteSnapshot
  | EtfTradeDeleteSnapshot;

/** Row the delete read from `stock_trades` (snake_case like the table). */
export interface StockTradeRowInput {
  id: string;
  account_id: string | null;
  holding_id?: string | null;
  ticker: string | null;
  currency: string | null;
  type: string | null;
  net_amount: number | string | null;
  buy_cost?: number | string | null;
  realized_pnl?: number | string | null;
  lots?: number | string | null;
  shares?: number | string | null;
  price_per_share?: number | string | null;
  stamp_duty?: number | string | null;
  skip_cash_impact?: boolean | null;
  notes?: string | null;
  trade_date: string | null;
  created_at?: string | null;
}

export interface StockHoldingRowInput {
  id: string;
  account_id: string | null;
  ticker: string | null;
  currency: string | null;
  lots?: number | string | null;
  total_shares?: number | string | null;
  total_cost: number | string | null;
  avg_buy_price?: number | string | null;
  notes?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface CryptoTradeRowInput {
  id: string;
  account_id: string | null;
  holding_id?: string | null;
  symbol: string | null;
  type: string | null;
  currency: string | null;
  quantity: number | string | null;
  requested_amount?: number | string | null;
  gross_amount: number | string | null;
  fee_amount?: number | string | null;
  fee_currency?: string | null;
  price_per_unit: number | string | null;
  cost_basis?: number | string | null;
  realized_pnl?: number | string | null;
  skip_cash_impact?: boolean | null;
  notes?: string | null;
  trade_date: string | null;
  created_at?: string | null;
}

export interface CryptoHoldingRowInput {
  id: string;
  account_id: string | null;
  symbol: string | null;
  name: string | null;
  quantity: number | string | null;
  cost_basis: number | string | null;
  average_buy_price: number | string | null;
  price_currency: string | null;
  notes?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface EtfTradeRowInput {
  id: string;
  account_id: string | null;
  ticker: string | null;
  currency: string | null;
  type: string | null;
  quantity: number | string | null;
  price_per_unit: number | string | null;
  gross_amount: number | string | null;
  fee_amount?: number | string | null;
  buy_cost?: number | string | null;
  realized_pnl?: number | string | null;
  skip_cash_impact?: boolean | null;
  notes?: string | null;
  trade_date: string | null;
  created_at?: string | null;
}

export interface EtfHoldingRowInput {
  id: string;
  account_id: string | null;
  ticker: string | null;
  currency: string | null;
  quantity: number | string | null;
  total_cost: number | string | null;
  avg_buy_price: number | string | null;
  broker_name?: string | null;
  notes?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

/** The cash account as stored before the delete. */
export interface TradeDeleteAccountInput {
  id: string | null;
  current_balance: number | string | null;
}

const TRADE_SNAPSHOT_TICKER_MAX = 40;
const TRADE_SNAPSHOT_NOTES_MAX = 2000;

/**
 * Trade identity text kept verbatim (restores must be exact) but bounded: an
 * empty or over-long stored value could never be restored exactly.
 */
function readTradeTicker(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 && value.length <= TRADE_SNAPSHOT_TICKER_MAX ? value : null;
}

/** Case-insensitive ticker/symbol equality (the syncs match the same way). */
function sameTradeAsset(a: string, b: string): boolean {
  return a.trim().toUpperCase() === b.trim().toUpperCase();
}

/**
 * The linked fee expense: null when the trade had none, undefined when it
 * cannot be re-created exactly (the delete is then refused).
 */
function readTradeFeeTransaction(
  value: TransactionDeleteSnapshot | null | undefined,
  accountId: string,
): TransactionDeleteSnapshot | null | undefined {
  if (value === null || value === undefined) return null;
  const fee = readTransactionDeleteSnapshot(value);
  if (!fee) return undefined;
  // The fee is an ordinary expense paid from the same investment account.
  if (fee.type !== "expense" || fee.accountId !== accountId) return undefined;
  return fee;
}

/** Restore progress: absent, valid, or undefined for anything tampered. */
function readTradeRestoreProgress(
  value: unknown,
  hasFee: boolean,
): { feeTransactionId: string } | null | undefined {
  if (value === null || value === undefined) return null;
  if (!hasFee) return undefined;
  if (!isPlainObject(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== "feeTransactionId") return undefined;
  const feeTransactionId = readUuid(value.feeTransactionId);
  return feeTransactionId ? { feeTransactionId } : undefined;
}

function readStockTradeSnapshotRow(row: StockTradeRowInput): StockTradeSnapshotRow | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const accountId = readUuid(row.account_id);
  const holdingId = readNullable(row.holding_id, readUuid);
  const ticker = readTradeTicker(row.ticker);
  const currency = readStoredCurrency(row.currency);
  const type = row.type === "sell" ? "sell" : null;
  const netAmount = readStoredPositiveNumber(row.net_amount);
  const buyCost = readStoredNonNegativeNumber(row.buy_cost ?? 0);
  const realizedPnl = readStoredNumber(row.realized_pnl ?? 0);
  const lots = readStoredNonNegativeNumber(row.lots ?? 0);
  const shares = readStoredNonNegativeNumber(row.shares ?? 0);
  const pricePerShare = readStoredNonNegativeNumber(row.price_per_share ?? 0);
  const stampDuty = readStoredNonNegativeNumber(row.stamp_duty ?? 0);
  const notes = readOptionalText(row.notes, TRADE_SNAPSHOT_NOTES_MAX);
  const tradeDate = readInstant(row.trade_date);
  const createdAt = readInstant(row.created_at);
  if (
    !id ||
    !accountId ||
    holdingId === undefined ||
    !ticker ||
    !currency ||
    !type ||
    netAmount === null ||
    buyCost === null ||
    realizedPnl === null ||
    lots === null ||
    shares === null ||
    pricePerShare === null ||
    stampDuty === null ||
    notes === undefined ||
    !tradeDate ||
    !createdAt
  ) {
    return null;
  }
  return {
    id,
    accountId,
    holdingId,
    ticker,
    currency,
    type,
    netAmount,
    buyCost,
    realizedPnl,
    lots,
    shares,
    pricePerShare,
    stampDuty,
    notes,
    tradeDate,
    createdAt,
  };
}

function readStockHoldingSnapshotRow(row: StockHoldingRowInput): StockHoldingSnapshotRow | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const accountId = readUuid(row.account_id);
  const ticker = readTradeTicker(row.ticker);
  const currency = readStoredCurrency(row.currency);
  const lots = readStoredNonNegativeNumber(row.lots ?? 0);
  const totalShares = readStoredNonNegativeNumber(row.total_shares ?? 0);
  const totalCost = readStoredNonNegativeNumber(row.total_cost);
  const avgBuyPrice = readStoredNonNegativeNumber(row.avg_buy_price ?? 0);
  const notes = readOptionalText(row.notes, TRADE_SNAPSHOT_NOTES_MAX);
  const createdAt = readInstant(row.created_at);
  const updatedAt = readInstant(row.updated_at);
  if (
    !id ||
    !accountId ||
    !ticker ||
    !currency ||
    lots === null ||
    totalShares === null ||
    totalCost === null ||
    avgBuyPrice === null ||
    notes === undefined ||
    !createdAt ||
    !updatedAt
  ) {
    return null;
  }
  return {
    id,
    accountId,
    ticker,
    currency,
    lots,
    totalShares,
    totalCost,
    avgBuyPrice,
    notes,
    createdAt,
    updatedAt,
  };
}

export interface StockTradeDeleteInput {
  trade: StockTradeRowInput;
  holding: StockHoldingRowInput | null;
  account: TradeDeleteAccountInput;
  feeTransaction: TransactionDeleteSnapshot | null;
  restoreValue?: unknown;
}

/**
 * Whitelist one stock sell, its holding, cash account and fee expense into the
 * delete snapshot. Returns null whenever the exact restore could not land on
 * the same rows - the delete is then refused instead of leaving an
 * un-undoable change.
 */
export function buildStockTradeDeleteSnapshot(
  input: StockTradeDeleteInput,
): StockTradeDeleteSnapshot | null {
  if (!input) return null;
  const accountId = readUuid(input.account?.id);
  const balanceBefore = readStoredNumber(input.account?.current_balance);
  if (!accountId || balanceBefore === null) return null;

  const trade = readStockTradeSnapshotRow(input.trade);
  if (!trade || trade.accountId !== accountId) return null;

  const holding = input.holding === null ? null : readStockHoldingSnapshotRow(input.holding);
  if (input.holding !== null && !holding) return null;
  if (holding) {
    if (holding.accountId !== accountId) return null;
    if (!sameTradeAsset(holding.ticker, trade.ticker)) return null;
  }
  // The trade's holding link must be part of the snapshot, never dangling.
  if (trade.holdingId !== null && holding?.id !== trade.holdingId) return null;

  const fee = readTradeFeeTransaction(input.feeTransaction, accountId);
  if (fee === undefined) return null;
  const restore = readTradeRestoreProgress(input.restoreValue, fee !== null);
  if (restore === undefined) return null;

  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "stockTradeDelete",
    id: trade.id,
    trade,
    holding,
    account: { id: accountId, balanceBefore },
    feeTransaction: fee,
    restore,
  };
}

function readCryptoTradeSnapshotRow(row: CryptoTradeRowInput): CryptoTradeSnapshotRow | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const accountId = readUuid(row.account_id);
  const holdingId = readNullable(row.holding_id, readUuid);
  const symbol = readTradeTicker(row.symbol);
  const type = row.type === "sell" ? "sell" : null;
  const currency = readStoredCurrency(row.currency);
  const quantity = readStoredPositiveNumber(row.quantity);
  const requestedAmount = readStoredPositiveNumber(row.requested_amount);
  const grossAmount = readStoredPositiveNumber(row.gross_amount);
  const feeAmount = readStoredNonNegativeNumber(row.fee_amount ?? 0);
  const feeCurrency = readStoredCurrency(row.fee_currency);
  const pricePerUnit = readStoredPositiveNumber(row.price_per_unit);
  const costBasis = readStoredNonNegativeNumber(row.cost_basis ?? 0);
  const realizedPnl = readStoredNumber(row.realized_pnl ?? 0);
  const notes = readOptionalText(row.notes, TRADE_SNAPSHOT_NOTES_MAX);
  const tradeDate = readInstant(row.trade_date);
  const createdAt = readInstant(row.created_at);
  if (
    !id ||
    !accountId ||
    holdingId === undefined ||
    !symbol ||
    !type ||
    !currency ||
    quantity === null ||
    requestedAmount === null ||
    grossAmount === null ||
    feeAmount === null ||
    !feeCurrency ||
    pricePerUnit === null ||
    costBasis === null ||
    realizedPnl === null ||
    notes === undefined ||
    !tradeDate ||
    !createdAt
  ) {
    return null;
  }
  return {
    id,
    accountId,
    holdingId,
    symbol,
    type,
    currency,
    quantity,
    requestedAmount,
    grossAmount,
    feeAmount,
    feeCurrency,
    pricePerUnit,
    costBasis,
    realizedPnl,
    notes,
    tradeDate,
    createdAt,
  };
}

function readCryptoHoldingSnapshotRow(
  row: CryptoHoldingRowInput,
): CryptoHoldingSnapshotRow | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const accountId = readUuid(row.account_id);
  const symbol = readTradeTicker(row.symbol);
  const name = readStoredText(row.name, 255);
  const quantity = readStoredNonNegativeNumber(row.quantity);
  const costBasis = readStoredNonNegativeNumber(row.cost_basis);
  const averageBuyPrice = readStoredNonNegativeNumber(row.average_buy_price);
  const priceCurrency = readStoredCurrency(row.price_currency);
  const notes = readOptionalText(row.notes, TRADE_SNAPSHOT_NOTES_MAX);
  const createdAt = readInstant(row.created_at);
  const updatedAt = readInstant(row.updated_at);
  if (
    !id ||
    !accountId ||
    !symbol ||
    !name ||
    quantity === null ||
    costBasis === null ||
    averageBuyPrice === null ||
    !priceCurrency ||
    notes === undefined ||
    !createdAt ||
    !updatedAt
  ) {
    return null;
  }
  return {
    id,
    accountId,
    symbol,
    name,
    quantity,
    costBasis,
    averageBuyPrice,
    priceCurrency,
    notes,
    createdAt,
    updatedAt,
  };
}

export interface CryptoTradeDeleteInput {
  trade: CryptoTradeRowInput;
  holding: CryptoHoldingRowInput | null;
  account: TradeDeleteAccountInput;
  feeTransaction: TransactionDeleteSnapshot | null;
  restoreValue?: unknown;
}

/** Whitelist one crypto sell (same rules as the stock builder). */
export function buildCryptoTradeDeleteSnapshot(
  input: CryptoTradeDeleteInput,
): CryptoTradeDeleteSnapshot | null {
  if (!input) return null;
  const accountId = readUuid(input.account?.id);
  const balanceBefore = readStoredNumber(input.account?.current_balance);
  if (!accountId || balanceBefore === null) return null;

  const trade = readCryptoTradeSnapshotRow(input.trade);
  if (!trade || trade.accountId !== accountId) return null;

  const holding = input.holding === null ? null : readCryptoHoldingSnapshotRow(input.holding);
  if (input.holding !== null && !holding) return null;
  if (holding) {
    if (holding.accountId !== accountId) return null;
    if (!sameTradeAsset(holding.symbol, trade.symbol)) return null;
  }
  if (trade.holdingId !== null && holding?.id !== trade.holdingId) return null;

  const fee = readTradeFeeTransaction(input.feeTransaction, accountId);
  if (fee === undefined) return null;
  const restore = readTradeRestoreProgress(input.restoreValue, fee !== null);
  if (restore === undefined) return null;

  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "cryptoTradeDelete",
    id: trade.id,
    trade,
    holding,
    account: { id: accountId, balanceBefore },
    feeTransaction: fee,
    restore,
  };
}

function readEtfTradeSnapshotRow(row: EtfTradeRowInput): EtfTradeSnapshotRow | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const accountId = readUuid(row.account_id);
  const ticker = readTradeTicker(row.ticker);
  const currency = readStoredCurrency(row.currency);
  const type = row.type === "sell" ? "sell" : null;
  const quantity = readStoredPositiveNumber(row.quantity);
  const pricePerUnit = readStoredPositiveNumber(row.price_per_unit);
  const grossAmount = readStoredPositiveNumber(row.gross_amount);
  const feeAmount = readStoredNonNegativeNumber(row.fee_amount ?? 0);
  const buyCost = readStoredNonNegativeNumber(row.buy_cost ?? 0);
  const realizedPnl = readStoredNumber(row.realized_pnl ?? 0);
  const notes = readOptionalText(row.notes, TRADE_SNAPSHOT_NOTES_MAX);
  const tradeDate = readInstant(row.trade_date);
  const createdAt = readInstant(row.created_at);
  if (
    !id ||
    !accountId ||
    !ticker ||
    !currency ||
    !type ||
    quantity === null ||
    pricePerUnit === null ||
    grossAmount === null ||
    feeAmount === null ||
    buyCost === null ||
    realizedPnl === null ||
    notes === undefined ||
    !tradeDate ||
    !createdAt
  ) {
    return null;
  }
  return {
    id,
    accountId,
    ticker,
    currency,
    type,
    quantity,
    pricePerUnit,
    grossAmount,
    feeAmount,
    buyCost,
    realizedPnl,
    notes,
    tradeDate,
    createdAt,
  };
}

function readEtfHoldingSnapshotRow(row: EtfHoldingRowInput): EtfHoldingSnapshotRow | null {
  if (!row) return null;
  const id = readUuid(row.id);
  const accountId = readUuid(row.account_id);
  const ticker = readTradeTicker(row.ticker);
  const currency = readStoredCurrency(row.currency);
  const quantity = readStoredNonNegativeNumber(row.quantity);
  const totalCost = readStoredNonNegativeNumber(row.total_cost);
  const avgBuyPrice = readStoredNonNegativeNumber(row.avg_buy_price);
  const brokerName = readOptionalText(row.broker_name, 255);
  const notes = readOptionalText(row.notes, TRADE_SNAPSHOT_NOTES_MAX);
  const createdAt = readInstant(row.created_at);
  const updatedAt = readInstant(row.updated_at);
  if (
    !id ||
    !accountId ||
    !ticker ||
    !currency ||
    quantity === null ||
    totalCost === null ||
    avgBuyPrice === null ||
    brokerName === undefined ||
    notes === undefined ||
    !createdAt ||
    !updatedAt
  ) {
    return null;
  }
  return {
    id,
    accountId,
    ticker,
    currency,
    quantity,
    totalCost,
    avgBuyPrice,
    brokerName,
    notes,
    createdAt,
    updatedAt,
  };
}

export interface EtfTradeDeleteInput {
  trade: EtfTradeRowInput;
  holding: EtfHoldingRowInput | null;
  account: TradeDeleteAccountInput;
  feeTransaction: TransactionDeleteSnapshot | null;
  restoreValue?: unknown;
}

/** Whitelist one ETF sell (same rules as the stock builder). */
export function buildEtfTradeDeleteSnapshot(
  input: EtfTradeDeleteInput,
): EtfTradeDeleteSnapshot | null {
  if (!input) return null;
  const accountId = readUuid(input.account?.id);
  const balanceBefore = readStoredNumber(input.account?.current_balance);
  if (!accountId || balanceBefore === null) return null;

  const trade = readEtfTradeSnapshotRow(input.trade);
  if (!trade || trade.accountId !== accountId) return null;

  const holding = input.holding === null ? null : readEtfHoldingSnapshotRow(input.holding);
  if (input.holding !== null && !holding) return null;
  if (holding) {
    if (holding.accountId !== accountId) return null;
    if (!sameTradeAsset(holding.ticker, trade.ticker)) return null;
  }

  const fee = readTradeFeeTransaction(input.feeTransaction, accountId);
  if (fee === undefined) return null;
  const restore = readTradeRestoreProgress(input.restoreValue, fee !== null);
  if (restore === undefined) return null;

  return {
    version: ENTITY_SNAPSHOT_VERSION,
    module: "etfTradeDelete",
    id: trade.id,
    trade,
    holding,
    account: { id: accountId, balanceBefore },
    feeTransaction: fee,
    restore,
  };
}

// ---------------------------------------------------------------------------
// Generic reader (undo dispatches on the stored module)
// ---------------------------------------------------------------------------

const TRADE_DELETE_SNAPSHOT_KEYS = new Set([
  "version",
  "module",
  "id",
  "trade",
  "holding",
  "account",
  "feeTransaction",
  "restore",
]);
const TRADE_ACCOUNT_SNAPSHOT_KEYS = new Set(["id", "balanceBefore"]);
const STOCK_TRADE_SNAPSHOT_KEYS = new Set([
  "id",
  "accountId",
  "holdingId",
  "ticker",
  "currency",
  "type",
  "netAmount",
  "buyCost",
  "realizedPnl",
  "lots",
  "shares",
  "pricePerShare",
  "stampDuty",
  "notes",
  "tradeDate",
  "createdAt",
]);
const STOCK_HOLDING_SNAPSHOT_KEYS = new Set([
  "id",
  "accountId",
  "ticker",
  "currency",
  "lots",
  "totalShares",
  "totalCost",
  "avgBuyPrice",
  "notes",
  "createdAt",
  "updatedAt",
]);
const CRYPTO_TRADE_SNAPSHOT_KEYS = new Set([
  "id",
  "accountId",
  "holdingId",
  "symbol",
  "type",
  "currency",
  "quantity",
  "requestedAmount",
  "grossAmount",
  "feeAmount",
  "feeCurrency",
  "pricePerUnit",
  "costBasis",
  "realizedPnl",
  "notes",
  "tradeDate",
  "createdAt",
]);
const CRYPTO_HOLDING_SNAPSHOT_KEYS = new Set([
  "id",
  "accountId",
  "symbol",
  "name",
  "quantity",
  "costBasis",
  "averageBuyPrice",
  "priceCurrency",
  "notes",
  "createdAt",
  "updatedAt",
]);
const ETF_TRADE_SNAPSHOT_KEYS = new Set([
  "id",
  "accountId",
  "ticker",
  "currency",
  "type",
  "quantity",
  "pricePerUnit",
  "grossAmount",
  "feeAmount",
  "buyCost",
  "realizedPnl",
  "notes",
  "tradeDate",
  "createdAt",
]);
const ETF_HOLDING_SNAPSHOT_KEYS = new Set([
  "id",
  "accountId",
  "ticker",
  "currency",
  "quantity",
  "totalCost",
  "avgBuyPrice",
  "brokerName",
  "notes",
  "createdAt",
  "updatedAt",
]);

/** No key may be missing either: every stored field is always present. */
function hasEveryKey(value: Record<string, unknown>, keys: ReadonlySet<string>): boolean {
  for (const key of keys) {
    if (!(key in value)) return false;
  }
  return true;
}

/**
 * Parse a stored trade sell delete snapshot. Strict on purpose: the receipt is
 * edited again by Undo (restore progress), so any unknown or missing key can
 * only come from tampering. Every field re-runs the same whitelist builder the
 * capture used.
 */
export function readTradeDeleteSnapshot(value: unknown): TradeDeleteSnapshot | null {
  if (!hasOnlyKeys(value, TRADE_DELETE_SNAPSHOT_KEYS)) return null;
  if (!hasEveryKey(value, TRADE_DELETE_SNAPSHOT_KEYS)) return null;
  if (value.version !== ENTITY_SNAPSHOT_VERSION) return null;
  const rawAccount = value.account;
  if (
    !hasOnlyKeys(rawAccount, TRADE_ACCOUNT_SNAPSHOT_KEYS) ||
    !hasEveryKey(rawAccount, TRADE_ACCOUNT_SNAPSHOT_KEYS)
  ) {
    return null;
  }
  const account: TradeDeleteAccountInput = {
    id: storedText(rawAccount.id),
    current_balance: storedNumber(rawAccount.balanceBefore),
  };
  const rawTrade = value.trade;
  const rawHolding = value.holding;

  if (value.module === "stockTradeDelete") {
    if (!hasOnlyKeys(rawTrade, STOCK_TRADE_SNAPSHOT_KEYS)) return null;
    if (!hasEveryKey(rawTrade, STOCK_TRADE_SNAPSHOT_KEYS)) return null;
    let rawHoldingRow: Record<string, unknown> | null = null;
    if (rawHolding !== null) {
      if (!hasOnlyKeys(rawHolding, STOCK_HOLDING_SNAPSHOT_KEYS)) return null;
      if (!hasEveryKey(rawHolding, STOCK_HOLDING_SNAPSHOT_KEYS)) return null;
      rawHoldingRow = rawHolding;
    }
    const snapshot = buildStockTradeDeleteSnapshot({
      trade: {
        id: storedText(rawTrade.id) ?? "",
        account_id: storedText(rawTrade.accountId),
        holding_id: storedText(rawTrade.holdingId),
        ticker: storedText(rawTrade.ticker),
        currency: storedText(rawTrade.currency),
        type: storedText(rawTrade.type),
        net_amount: storedNumber(rawTrade.netAmount),
        buy_cost: storedNumber(rawTrade.buyCost),
        realized_pnl: storedNumber(rawTrade.realizedPnl),
        lots: storedNumber(rawTrade.lots),
        shares: storedNumber(rawTrade.shares),
        price_per_share: storedNumber(rawTrade.pricePerShare),
        stamp_duty: storedNumber(rawTrade.stampDuty),
        notes: storedText(rawTrade.notes),
        trade_date: storedText(rawTrade.tradeDate),
        created_at: storedText(rawTrade.createdAt),
      },
      holding:
        rawHoldingRow === null
          ? null
          : {
              id: storedText(rawHoldingRow.id) ?? "",
              account_id: storedText(rawHoldingRow.accountId),
              ticker: storedText(rawHoldingRow.ticker),
              currency: storedText(rawHoldingRow.currency),
              lots: storedNumber(rawHoldingRow.lots),
              total_shares: storedNumber(rawHoldingRow.totalShares),
              total_cost: storedNumber(rawHoldingRow.totalCost),
              avg_buy_price: storedNumber(rawHoldingRow.avgBuyPrice),
              notes: storedText(rawHoldingRow.notes),
              created_at: storedText(rawHoldingRow.createdAt),
              updated_at: storedText(rawHoldingRow.updatedAt),
            },
      account,
      feeTransaction: value.feeTransaction as TransactionDeleteSnapshot | null,
      restoreValue: value.restore,
    });
    if (!snapshot || snapshot.id !== storedText(value.id)) return null;
    return snapshot;
  }

  if (value.module === "cryptoTradeDelete") {
    if (!hasOnlyKeys(rawTrade, CRYPTO_TRADE_SNAPSHOT_KEYS)) return null;
    if (!hasEveryKey(rawTrade, CRYPTO_TRADE_SNAPSHOT_KEYS)) return null;
    let rawHoldingRow: Record<string, unknown> | null = null;
    if (rawHolding !== null) {
      if (!hasOnlyKeys(rawHolding, CRYPTO_HOLDING_SNAPSHOT_KEYS)) return null;
      if (!hasEveryKey(rawHolding, CRYPTO_HOLDING_SNAPSHOT_KEYS)) return null;
      rawHoldingRow = rawHolding;
    }
    const snapshot = buildCryptoTradeDeleteSnapshot({
      trade: {
        id: storedText(rawTrade.id) ?? "",
        account_id: storedText(rawTrade.accountId),
        holding_id: storedText(rawTrade.holdingId),
        symbol: storedText(rawTrade.symbol),
        type: storedText(rawTrade.type),
        currency: storedText(rawTrade.currency),
        quantity: storedNumber(rawTrade.quantity),
        requested_amount: storedNumber(rawTrade.requestedAmount),
        gross_amount: storedNumber(rawTrade.grossAmount),
        fee_amount: storedNumber(rawTrade.feeAmount),
        fee_currency: storedText(rawTrade.feeCurrency),
        price_per_unit: storedNumber(rawTrade.pricePerUnit),
        cost_basis: storedNumber(rawTrade.costBasis),
        realized_pnl: storedNumber(rawTrade.realizedPnl),
        notes: storedText(rawTrade.notes),
        trade_date: storedText(rawTrade.tradeDate),
        created_at: storedText(rawTrade.createdAt),
      },
      holding:
        rawHoldingRow === null
          ? null
          : {
              id: storedText(rawHoldingRow.id) ?? "",
              account_id: storedText(rawHoldingRow.accountId),
              symbol: storedText(rawHoldingRow.symbol),
              name: storedText(rawHoldingRow.name),
              quantity: storedNumber(rawHoldingRow.quantity),
              cost_basis: storedNumber(rawHoldingRow.costBasis),
              average_buy_price: storedNumber(rawHoldingRow.averageBuyPrice),
              price_currency: storedText(rawHoldingRow.priceCurrency),
              notes: storedText(rawHoldingRow.notes),
              created_at: storedText(rawHoldingRow.createdAt),
              updated_at: storedText(rawHoldingRow.updatedAt),
            },
      account,
      feeTransaction: value.feeTransaction as TransactionDeleteSnapshot | null,
      restoreValue: value.restore,
    });
    if (!snapshot || snapshot.id !== storedText(value.id)) return null;
    return snapshot;
  }

  if (value.module === "etfTradeDelete") {
    if (!hasOnlyKeys(rawTrade, ETF_TRADE_SNAPSHOT_KEYS)) return null;
    if (!hasEveryKey(rawTrade, ETF_TRADE_SNAPSHOT_KEYS)) return null;
    let rawHoldingRow: Record<string, unknown> | null = null;
    if (rawHolding !== null) {
      if (!hasOnlyKeys(rawHolding, ETF_HOLDING_SNAPSHOT_KEYS)) return null;
      if (!hasEveryKey(rawHolding, ETF_HOLDING_SNAPSHOT_KEYS)) return null;
      rawHoldingRow = rawHolding;
    }
    const snapshot = buildEtfTradeDeleteSnapshot({
      trade: {
        id: storedText(rawTrade.id) ?? "",
        account_id: storedText(rawTrade.accountId),
        ticker: storedText(rawTrade.ticker),
        currency: storedText(rawTrade.currency),
        type: storedText(rawTrade.type),
        quantity: storedNumber(rawTrade.quantity),
        price_per_unit: storedNumber(rawTrade.pricePerUnit),
        gross_amount: storedNumber(rawTrade.grossAmount),
        fee_amount: storedNumber(rawTrade.feeAmount),
        buy_cost: storedNumber(rawTrade.buyCost),
        realized_pnl: storedNumber(rawTrade.realizedPnl),
        notes: storedText(rawTrade.notes),
        trade_date: storedText(rawTrade.tradeDate),
        created_at: storedText(rawTrade.createdAt),
      },
      holding:
        rawHoldingRow === null
          ? null
          : {
              id: storedText(rawHoldingRow.id) ?? "",
              account_id: storedText(rawHoldingRow.accountId),
              ticker: storedText(rawHoldingRow.ticker),
              currency: storedText(rawHoldingRow.currency),
              quantity: storedNumber(rawHoldingRow.quantity),
              total_cost: storedNumber(rawHoldingRow.totalCost),
              avg_buy_price: storedNumber(rawHoldingRow.avgBuyPrice),
              broker_name: storedText(rawHoldingRow.brokerName),
              notes: storedText(rawHoldingRow.notes),
              created_at: storedText(rawHoldingRow.createdAt),
              updated_at: storedText(rawHoldingRow.updatedAt),
            },
      account,
      feeTransaction: value.feeTransaction as TransactionDeleteSnapshot | null,
      restoreValue: value.restore,
    });
    if (!snapshot || snapshot.id !== storedText(value.id)) return null;
    return snapshot;
  }

  return null;
}

export type EntitySnapshot =
  | PinnedTemplateSnapshot
  | TagRuleSnapshot
  | BudgetSnapshot
  | RecurringSnapshot
  | TransferSnapshot
  | TransactionDeleteSnapshot
  | TagRuleToggleSnapshot
  | RecurringPauseSnapshot
  | AccountUpdateSnapshot
  | CategoryUpdateSnapshot
  | GoalUpdateSnapshot
  | DebtUpdateSnapshot
  | TransactionTagsSnapshot
  | GoalDeleteSnapshot
  | GoalDepositDeleteSnapshot
  | CategoryDeleteSnapshot
  | AccountDeleteSnapshot
  | DebtDeleteSnapshot
  | DebtPaymentDeleteSnapshot
  | TradeDeleteSnapshot;

export type EntityDeleteSnapshot =
  | PinnedTemplateSnapshot
  | TagRuleSnapshot
  | BudgetSnapshot
  | RecurringSnapshot
  | TransferSnapshot
  | TransactionDeleteSnapshot
  | GoalDeleteSnapshot
  | GoalDepositDeleteSnapshot
  | CategoryDeleteSnapshot
  | AccountDeleteSnapshot
  | DebtDeleteSnapshot
  | DebtPaymentDeleteSnapshot
  | TradeDeleteSnapshot;

/**
 * Validates a stored snapshot against the module whitelist it claims. Returns
 * null for anything unknown - including the transaction update snapshot, which
 * has no `module` field and is handled by its own reader.
 */
export function readEntitySnapshot(value: unknown): EntitySnapshot | null {
  if (!isPlainObject(value)) return null;
  if (value.version !== ENTITY_SNAPSHOT_VERSION) return null;
  switch (value.module) {
    case "pinnedTemplate":
      return readPinnedTemplateSnapshot(value);
    case "tagRule":
      return readTagRuleSnapshot(value);
    case "budget":
      return readBudgetSnapshot(value);
    case "recurring":
      return readRecurringSnapshot(value);
    case "transfer":
    case "investmentCashTransfer":
      return readTransferSnapshot(value);
    case "transactionDelete":
      return readTransactionDeleteSnapshot(value);
    case "tagRuleToggle":
      return readTagRuleToggleSnapshot(value);
    case "recurringPause":
      return readRecurringPauseSnapshot(value);
    case "accountUpdate":
      return readAccountUpdateSnapshot(value);
    case "categoryUpdate":
      return readCategoryUpdateSnapshot(value);
    case "goalUpdate":
      return readGoalUpdateSnapshot(value);
    case "debtUpdate":
      return readDebtUpdateSnapshot(value);
    case "transactionTags":
      return readTransactionTagsSnapshot(value);
    case "goalDelete":
      return readGoalDeleteSnapshot(value);
    case "goalDepositDelete":
      return readGoalDepositDeleteSnapshot(value);
    case "categoryDelete":
      return readCategoryDeleteSnapshot(value);
    case "accountDelete":
      return readAccountDeleteSnapshot(value);
    case "debtDelete":
      return readDebtDeleteSnapshot(value);
    case "debtPaymentDelete":
      return readDebtPaymentDeleteSnapshot(value);
    case "stockTradeDelete":
    case "cryptoTradeDelete":
    case "etfTradeDelete":
      return readTradeDeleteSnapshot(value);
    default:
      return null;
  }
}

/** A delete snapshot is any snapshot whose undo re-creates the row. */
export function isEntityDeleteSnapshot(
  snapshot: EntitySnapshot,
): snapshot is EntityDeleteSnapshot {
  return (
    snapshot.module === "pinnedTemplate" ||
    snapshot.module === "tagRule" ||
    snapshot.module === "budget" ||
    snapshot.module === "recurring" ||
    snapshot.module === "transfer" ||
    snapshot.module === "investmentCashTransfer" ||
    snapshot.module === "transactionDelete" ||
    snapshot.module === "goalDelete" ||
    snapshot.module === "goalDepositDelete" ||
    snapshot.module === "categoryDelete" ||
    snapshot.module === "accountDelete" ||
    snapshot.module === "debtDelete" ||
    snapshot.module === "debtPaymentDelete" ||
    snapshot.module === "stockTradeDelete" ||
    snapshot.module === "cryptoTradeDelete" ||
    snapshot.module === "etfTradeDelete"
  );
}
