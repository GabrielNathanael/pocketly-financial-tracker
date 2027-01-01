/**
 * Shared contracts for the Pocky AI companion (migration 066).
 *
 * Every module under src/lib/pocky/ai/ and src/actions/pocky-chat.ts imports
 * these types so the router, prompt registry, tools, context builder, and UI
 * stay decoupled and can be developed independently.
 */

export type PockyDomain =
  | "general"
  | "ledger"
  | "planning"
  | "wealth"
  | "social"
  | "insight"
  | "help";

/** Page the user is looking at when opening the chat (drives context). */
export interface PockyPageContext {
  path: string;
  label?: string;
  entityId?: string;
}

/** What the deterministic router decided for a message. */
export interface PockyRouterResult {
  domain: PockyDomain;
  intent: string;
}

/** One LLM tool the Pocky prompt may expose (implementation lives elsewhere). */
export interface PockyToolDefinition {
  name: string;
  domain: PockyDomain;
  description: string;
  /** Human-readable parameter names, kept short for the prompt. */
  params: string[];
}

/** Tool invocation requested by the model. */
export interface PockyToolCall {
  name: string;
  args: Record<string, unknown>;
}

/**
 * Live tool activity forwarded to the chat while a turn runs (SSE `tool`
 * event). It is display-only: the client never re-executes anything from it.
 */
export type PockyToolActivityStatus = "started" | "ok" | "error";

export interface PockyToolActivity {
  name: string;
  status: PockyToolActivityStatus;
  /** Arguments of the call, shown in the live row (same data as the final row). */
  args?: Record<string, unknown>;
}

/**
 * One steering message consumed into the running turn (SSE `steer` event,
 * migration 083). `id` is the pocky_steering row, `messageId` the user message
 * stored for it at delivery time and `content` its text. Display only: the
 * client drops the tray item and shows the delivered user bubble.
 */
export interface PockySteeringEvent {
  id: string;
  messageId?: string;
  content: string;
  consumed: true;
}

export interface PockyToolResult {
  ok: boolean;
  data?: unknown;
  error?: string;
  /**
   * A proposal tool built a pending action card. This is never a write: the
   * card only runs after the user confirms it (or the server-owned access
   * mode does), through the same claim + execute path as every other draft.
   * The native agent loop ends the turn as soon as one is returned.
   */
  actionCard?: PockyActionCard;
}

/**
 * Structured decision the model must return (JSON protocol): a final answer,
 * one tool call, or a clarification question whose missing slots are kept in
 * pocky_turn_state so the next message can continue the task.
 */
export interface PockyLlmDecision {
  type: "answer" | "tool" | "clarify";
  text?: string;
  tool?: PockyToolCall;
}

/**
 * Draft kinds Pocky can prepare. Every kind maps to one case in
 * confirmPockyAction and one field config in the chat sheet's DraftEditor.
 * A goal challenge is not a kind of its own: it is a goal payload carrying
 * challengeConfig/challengePreset/challengeStartDate.
 */
export type PockyActionKind =
  | "transaction"
  | "transactionDelete"
  | "transactionUpdate"
  | "budget"
  | "budgetDelete"
  | "goal"
  | "recurring"
  | "recurringDelete"
  | "recurringPause"
  | "debtPayment"
  | "account"
  | "accountUpdate"
  | "accountDelete"
  | "debt"
  | "debtUpdate"
  | "debtDelete"
  | "debtPaymentDelete"
  | "transfer"
  | "transferDelete"
  | "investmentCashTransfer"
  | "investmentCashTransferDelete"
  | "goalDeposit"
  | "goalUpdate"
  | "goalDelete"
  | "goalDepositDelete"
  | "category"
  | "categoryUpdate"
  | "categoryDelete"
  | "refreshPrices"
  | "stockTrade"
  | "cryptoTrade"
  | "cryptoSwap"
  | "etfTrade"
  | "stockTradeUpdate"
  | "cryptoTradeUpdate"
  | "cryptoSwapUpdate"
  | "etfTradeUpdate"
  | "stockTradeDelete"
  | "cryptoTradeDelete"
  | "cryptoSwapDelete"
  | "etfTradeDelete"
  | "tagRule"
  | "tagRuleDelete"
  | "tagRuleToggle"
  | "tagMerge"
  | "tagRemove"
  | "pinnedTemplate"
  | "pinnedTemplateDelete"
  | "investmentAsset"
  | "investmentAssetEvent"
  | "investmentAssetEventUpdate"
  | "investmentAssetEventDelete"
  | "depositRollover"
  | "legacyInvestmentIncome"
  | "legacyInvestmentIncomeDelete";

/** A draft the user must confirm before anything is written to the ledger. */
export interface PockyActionCard {
  kind: PockyActionKind;
  title: string;
  description?: string;
  /**
   * Human-readable details the user must see before approving
   * (account, category, date...). Nothing is written until confirmation.
   */
  details?: Array<{ label: string; value: string }>;
  /** Validated payload interpreted by confirmPockyAction. */
  payload: Record<string, unknown>;
}

/**
 * Every draft kind, in one place: the server action whitelist, the stored-card
 * reader and the migration 078 card function all agree on this set.
 */
export const POCKY_ACTION_KINDS = [
  "transaction",
  "transactionDelete",
  "transactionUpdate",
  "budget",
  "budgetDelete",
  "goal",
  "recurring",
  "recurringDelete",
  "recurringPause",
  "debtPayment",
  "account",
  "accountUpdate",
  "accountDelete",
  "debt",
  "debtUpdate",
  "debtDelete",
  "debtPaymentDelete",
  "transfer",
  "transferDelete",
  "investmentCashTransfer",
  "investmentCashTransferDelete",
  "goalDeposit",
  "goalUpdate",
  "goalDelete",
  "goalDepositDelete",
  "category",
  "categoryUpdate",
  "categoryDelete",
  "refreshPrices",
  "stockTrade",
  "cryptoTrade",
  "etfTrade",
  "stockTradeUpdate",
  "cryptoTradeUpdate",
  "etfTradeUpdate",
  "stockTradeDelete",
  "cryptoTradeDelete",
  "etfTradeDelete",
  "tagRule",
  "tagRuleDelete",
  "tagRuleToggle",
  "tagMerge",
  "tagRemove",
  "pinnedTemplate",
  "pinnedTemplateDelete",
  "investmentAsset",
  "investmentAssetEvent",
  "investmentAssetEventUpdate",
  "investmentAssetEventDelete",
  "depositRollover",
  "legacyInvestmentIncome",
  "legacyInvestmentIncomeDelete",
] as const satisfies readonly PockyActionKind[];

/** Bounds applied to any card read back from storage or the client. */
export const POCKY_ACTION_CARD_LIMITS = {
  title: 255,
  description: 2_000,
  details: 20,
  detailLabel: 120,
  detailValue: 500,
  /** Serialized payload size; keeps one stored message small. */
  payloadBytes: 20_000,
} as const;

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Whitelists one untrusted action card (stored tool_calls JSON or a client
 * submission) into the shape the chat renders and the executor accepts.
 *
 * Only the known kind, bounded display strings and a plain-object payload are
 * kept; details are validated entry by entry and bounded. The per-kind payload
 * itself is re-validated by confirmPockyAction's Zod schemas before any domain
 * action runs, so this is a shape gate, not the money check.
 */
export function sanitizeStoredActionCard(value: unknown): PockyActionCard | null {
  if (!isPlainRecord(value)) return null;

  const kind =
    typeof value.kind === "string" &&
    (POCKY_ACTION_KINDS as readonly string[]).includes(value.kind)
      ? (value.kind as PockyActionKind)
      : null;
  if (!kind) return null;

  if (typeof value.title !== "string") return null;
  const title = value.title;
  if (!title.trim() || title.length > POCKY_ACTION_CARD_LIMITS.title) return null;

  if (!isPlainRecord(value.payload)) return null;
  const payload = value.payload;
  let payloadBytes = 0;
  try {
    payloadBytes = JSON.stringify(payload).length;
  } catch {
    return null;
  }
  if (payloadBytes > POCKY_ACTION_CARD_LIMITS.payloadBytes) return null;

  const description =
    typeof value.description === "string"
      ? value.description.slice(0, POCKY_ACTION_CARD_LIMITS.description)
      : undefined;

  const details: Array<{ label: string; value: string }> = [];
  if (Array.isArray(value.details)) {
    for (const entry of value.details) {
      if (details.length >= POCKY_ACTION_CARD_LIMITS.details) break;
      if (!isPlainRecord(entry)) continue;
      const { label, value: detailValue } = entry;
      if (typeof label !== "string" || typeof detailValue !== "string") continue;
      if (!label.trim() || !detailValue.trim()) continue;
      if (
        label.length > POCKY_ACTION_CARD_LIMITS.detailLabel ||
        detailValue.length > POCKY_ACTION_CARD_LIMITS.detailValue
      ) {
        continue;
      }
      details.push({ label, value: detailValue });
    }
  }

  return {
    kind,
    title,
    ...(description !== undefined ? { description } : {}),
    ...(details.length > 0 ? { details } : {}),
    payload,
  };
}

export const POCKY_SLASH_COMMANDS = [
  "/saldo",
  "/budget",
  "/tagihan",
  "/kartu",
  "/help",
] as const;

export type PockySlashCommand = (typeof POCKY_SLASH_COMMANDS)[number];

export interface PockyChatInput {
  message: string;
  conversationId?: string;
  /**
   * Stored id of the message the user replied to (quote chip). Lets an undo
   * command target that specific action; it is a MESSAGE id, never a receipt
   * id, and is validated as a UUID before reaching the orchestrator.
   */
  replyToMessageId?: string;
  /** Explicit fast-path slash shortcut (/saldo, /budget, /tagihan, /kartu, /help). */
  slashCommand?: PockySlashCommand;
  pageContext?: PockyPageContext;
}

export type PockyReplySource = "deterministic" | "llm" | "fallback";

/** Remaining free-tier quota reported back after a turn (drives the composer hint). */
export interface PockyUsageInfo {
  /** Requests left today after this turn (never negative). */
  remaining: number;
  /** Daily cap (POCKY_LIMITS.maxPerDay). */
  limit: number;
  /** Cooldown still running after this turn, in milliseconds. */
  cooldownMs: number;
}

/** One thumbs rating stored in pocky_feedback. */
export interface PockyFeedback {
  rating: 1 | -1;
  reason: string | null;
}

/**
 * One additional action card of a sequential multi-action turn ("... lalu
 * ..."). Each extra is stored as its own assistant message, so it is
 * confirmed, cancelled and reloaded independently of the main card.
 */
export interface PockyExtraAction {
  /** Stored pocky_messages id of this card (its confirm claim target). */
  messageId: string;
  actionCard: PockyActionCard;
  /** Short content line persisted with the card ("Step 2/3 ..."). */
  reply: string;
}

export interface PockyChatResult {
  ok: boolean;
  reply: string;
  conversationId?: string;
  messageId?: string;
  actionCard?: PockyActionCard | null;
  /**
   * Extra cards of a sequential multi-action turn, in order. The first card
   * stays in `actionCard`/`messageId` for backwards compatibility.
   */
  extraActions?: PockyExtraAction[];
  source?: PockyReplySource;
  error?: string;
  /**
   * Read-only tools executed for this reply (tool name -> { args, ok }).
   * Display data only: the activity row in the chat sheet renders it.
   */
  toolCalls?: Record<string, unknown> | null;
}

/**
 * Lifecycle of a stored action card: a draft is pending until the user
 * confirms or cancels it. Persisted next to the card in `tool_calls` so a
 * reload can never offer the same draft for a second execution.
 */
export type PockyActionStatus = "pending" | "confirmed" | "cancelled";

/**
 * Undo receipt of one executed action card (migration 070). `undoneAt` is set
 * once the created domain row was deleted, so an action is never undone twice.
 */
export interface PockyActionReceipt {
  id: string;
  /** The action kind that produced the receipt (kept as the stored text). */
  kind: string;
  undoneAt: string | null;
}

export interface PockyStoredMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  actionCard?: PockyActionCard | null;
  /** Stored card lifecycle; rows written before this field read as "pending". */
  actionStatus?: PockyActionStatus;
  /** Undo receipt attached to a confirmed card, when one was written. */
  actionReceipt?: PockyActionReceipt | null;
  /** Tools executed for this reply, so the activity row survives a reload. */
  toolCalls?: Record<string, unknown> | null;
  /** Which path answered, when the row recorded telemetry. */
  source?: PockyReplySource | null;
  /** Thumbs feedback already stored for this message. */
  feedback?: PockyFeedback | null;
  createdAt?: string;
}

export interface PockyConversationSummary {
  id: string;
  title: string;
  updatedAt: string;
}

export interface PockyMemoryItem {
  id: string;
  key: string;
  value: string;
  updatedAt: string;
}

export interface PockyLimits {
  maxPerDay: number;
  cooldownMs: number;
  maxMessageLength: number;
}

export const POCKY_LIMITS: PockyLimits = {
  maxPerDay: 50,
  // No inter-message cooldown: the user asked for a roomier chat. The daily
  // cap still protects the free tier, and provider 429s are handled by the
  // Gemini model fallback chain.
  cooldownMs: 0,
  maxMessageLength: 1_000,
};

/** Bounded slice of the user's data injected into one prompt. */
export type PockyContextSlice = Record<string, unknown>;
