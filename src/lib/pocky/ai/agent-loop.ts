/**
 * Pure policy and loop core of the bounded Pocky agent loop (agent plan phase 3).
 *
 * No IO, no Next.js/Supabase imports: the budget, the protocol choice, the
 * function-response shaping, the native reply parsing, the tool-offering
 * decision and the loop core (with injected model/tool calls) are unit-tested
 * with `node --experimental-strip-types` (tests/pocky-agent-loop.test.mjs).
 *
 * Two protocols exist side by side:
 * - native: Gemini function calling (tools declared by the API, zero or many
 *   calls per response, results fed back as functionResponse parts);
 * - json: the legacy text protocol (one `{"type":"tool"}` object per reply),
 *   kept for models without native tool support (a non-Gemini override) and
 *   as the fallback.
 *
 * Proposal tools (pending action drafts) exist only on the native protocol:
 * a successful proposal ends the loop immediately with its card - the card is
 * the answer, so no further model request is spent and nothing is written.
 */
import { isActionIntent } from "./planner.ts";
import { normalizePockyText, routePockyMessage } from "./router.ts";
import {
  formatToolSearchHits,
  mergeDiscoveredTools,
  searchTools,
  searchToolsSchema,
  TOOL_SEARCH_MAX_RESULTS,
  TOOL_SEARCH_MAX_TOTAL,
  TOOL_SEARCH_TOOL_NAME,
} from "./tool-search.ts";
import type {
  PockyActionCard,
  PockyDomain,
  PockyToolDefinition,
  PockyToolResult,
} from "./types.ts";

/** Access mode of one turn: server-owned, never sent by the client. */
export type PockyAccessMode = "ask" | "full";

/**
 * Hard cap of model requests per user turn (agent plan phase 3): 4 in `ask`
 * mode, 5 in `full`. One request is one HTTP call to the model API; a round may
 * carry several parallel tool calls inside that single request, and the loop
 * stops as soon as the model answers without tool calls.
 */
export const POCKY_AGENT_BUDGET = { ask: 4, full: 5 } as const;

/** Budget of a turn; a missing mode is the safe `ask` default. */
export function agentBudgetFor(mode: PockyAccessMode | null | undefined): number {
  return mode === "full" ? POCKY_AGENT_BUDGET.full : POCKY_AGENT_BUDGET.ask;
}

/**
 * The /api/pocky/chat route budget (Next.js `maxDuration`, in ms). The agent
 * deadline is derived from it instead of being an unrelated magic number.
 */
export const POCKY_CHAT_ROUTE_MAX_DURATION_MS = 60_000;

/** Headroom kept below the route budget for persisting the reply and turn log. */
export const POCKY_AGENT_TURN_MARGIN_MS = 10_000;

/**
 * Soft wall-clock deadline of one agent turn: no new round starts after it,
 * and the time left is handed to the in-flight round as its own request
 * timeout, so the loop returns its partial answer instead of being killed
 * mid-write by the platform.
 */
export const POCKY_AGENT_TURN_DEADLINE_MS =
  POCKY_CHAT_ROUTE_MAX_DURATION_MS - POCKY_AGENT_TURN_MARGIN_MS;

export type PockyToolProtocol = "native" | "json";

/**
 * Which tool protocol a model id speaks: Gemini models use native function
 * calling, everything else (a non-Gemini override) keeps the JSON protocol. This is the one
 * shared decision used by the provider and the orchestrator, so they can never
 * disagree about a model.
 */
export function pockyToolProtocolFor(model: string): PockyToolProtocol {
  return /^gemini-/i.test(String(model ?? "").trim()) ? "native" : "json";
}

/**
 * Currency mentions that make a message data-shaped even without a digit:
 * "harga dollar", "saldo rupiah", "$" alone. The router already maps most
 * currency words to a domain, so this is only the second net.
 */
const CURRENCY_MENTION_RE =
  /\b(?:rp|idr|usd|sgd|eur|gbp|jpy|myr|aud|cad|chf|cny|hkd|inr|krw|nzd|php|sar|thb|vnd|rupiah|dollar|dolar)\b|[$€£¥₹]/i;

/**
 * Extra money/data/action words, kept deliberately short: the deterministic
 * router already maps most finance vocabulary to a domain (and any non
 * general/help route keeps tools), so this list only covers what it misses.
 * A hit always keeps the full tool set - skipping tools is the exception.
 */
const MONEY_DATA_KEYWORDS = [
  "ribu",
  "juta",
  "uang",
  "money",
  "duit",
  "harga",
  "price",
  "biaya",
  "fee",
  "total",
  "gaji",
  "salary",
  "untung",
  "rugi",
  "profit",
  "loss",
  "hemat",
  "saving",
  "savings",
  "tabung",
  "nabung",
  "cicilan",
  "installment",
  "pinjam",
  "loan",
  "refund",
  "pajak",
  "tax",
  "catat",
  "record",
  "transfer",
  "topup",
  "top up",
  "bayar",
  "pay",
  "beli",
  "buy",
  "jual",
  "sell",
  "setor",
  "deposit",
  "pin",
  "sematkan",
  "simpan",
  "save",
  "hapus",
  "delete",
  "ubah",
  "edit",
  "update",
  "buat",
  "bikin",
  "tambah",
  "add",
  "create",
  "berapa",
  // Financial-condition words: "bagaimana kondisi keuangan aku" must keep
  // the data tools (a health check needs them), not route to a tool-less
  // general turn that can only ask the user for access.
  "keuangan",
  "finansial",
  "financial",
  "financially",
  "cashflow",
  "cash flow",
  // English data words a routed general/help turn still needs tools for:
  // "how much did i spend" has no digit and no currency mention.
  "spend",
  "spent",
  "spending",
  "expense",
  "expenses",
  "earn",
  "earned",
  "income",
  "balance",
  "cost",
  "paid",
  "worth",
  "owe",
  "owed",
  "how much",
  // Web-search requests must keep the tools (webSearch lives in general):
  // "cari berita terbaru di internet" is not chit-chat.
  "internet",
  "web",
  "search",
  "cari",
  "google",
  "browse",
  "berita",
  "news",
] as const;

function mentionsKeyword(normalized: string, keyword: string): boolean {
  return normalized.length > 0 && ` ${normalized} `.includes(` ${keyword} `);
}

/**
 * Pure social chit-chat (greetings, thanks, acknowledgements, small-talk
 * banter) that genuinely needs no ledger/app tools. Everything else on the
 * general domain keeps tools offered so casual phrasing ("gue lagi boncos
 * nih, kenapa ya?") can investigate instead of guessing from balances alone.
 */
const CHITCHAT_PHRASES = new Set([
  "hai",
  "halo",
  "hello",
  "hi",
  "hey",
  "pocky",
  "pagi",
  "siang",
  "sore",
  "malam",
  "selamat pagi",
  "selamat siang",
  "selamat sore",
  "selamat malam",
  "good morning",
  "good afternoon",
  "good evening",
  "good night",
  "bro",
  "bang",
  "kak",
  "min",
  "ya",
  "yah",
  "dong",
  "apa kabar",
  "how are you",
  "how r u",
  "makasih",
  "terima kasih",
  "thanks",
  "thank you",
  "tq",
  "thx",
  "sama sama",
  "you re welcome",
  "youre welcome",
  "ok",
  "oke",
  "okay",
  "siap",
  "sip",
  "mantap",
  "keren",
  "bagus",
  "good",
  "great",
  "nice",
  "cool",
  "haha",
  "hehe",
  "wkwk",
  "lol",
  "bye",
  "dadah",
  "sampai jumpa",
  "you re funny",
  "youre funny",
  "kamu lucu",
  "siapa kamu",
  "who are you",
]);

function isPureChitChat(normalized: string): boolean {
  if (!normalized) return true;
  if (CHITCHAT_PHRASES.has(normalized)) return true;
  const tokens = normalized.split(" ").filter(Boolean);
  if (tokens.length === 0) return true;
  // Multi-word combinations of pure social tokens (e.g. "halo pocky",
  // "makasih ya", "apa kabar bro"). Strip known multi-word phrases first.
  let remaining = ` ${normalized} `;
  for (const phrase of CHITCHAT_PHRASES) {
    if (!phrase.includes(" ")) continue;
    remaining = remaining.split(` ${phrase} `).join(" ");
  }
  const leftover = remaining.trim().split(/\s+/).filter(Boolean);
  return leftover.every((word) => CHITCHAT_PHRASES.has(word));
}

/**
 * Whether a native turn should offer the domain tools at all.
 *
 * Permissive by design: tools are only withheld for pure social chit-chat
 * (greetings, thanks, banter) with no digits, currency mentions, or action
 * intent. Any real question—even casual phrasing like "gue lagi boncos nih"—
 * receives the tools so the agent can think and fetch data when needed.
 */
export function shouldOfferAgentTools(args: {
  domain: PockyDomain;
  message: string;
  /** The orchestrator already decided the message asks for an action. */
  actionIntent?: boolean;
}): boolean {
  if (args.domain === "help") return true;
  if (args.domain !== "general") return true;

  const message = String(args.message ?? "");
  if (/\d/.test(message)) return true;
  if (CURRENCY_MENTION_RE.test(message)) return true;
  if (args.actionIntent === true || isActionIntent(message)) return true;

  const normalized = normalizePockyText(message);
  if (MONEY_DATA_KEYWORDS.some((keyword) => mentionsKeyword(normalized, keyword))) {
    return true;
  }

  const route = routePockyMessage(message);
  if (route.domain !== "general" && route.domain !== "help") return true;

  return !isPureChitChat(normalized);
}

/** One function call requested by the model (args already a plain object). */
export interface PockyFunctionCall {
  name: string;
  args: Record<string, unknown>;
}

/** Gemini functionResponse part: the result handed back to the model. */
export interface GeminiFunctionResponsePart {
  functionResponse: {
    name: string;
    response: Record<string, unknown>;
  };
}

/** Serialized result cap per function response, mirroring the prompt wrapper. */
export const FUNCTION_RESPONSE_MAX_CHARS = 6_000;

/**
 * Shape one executed tool result as a Gemini functionResponse part. The
 * response is always a JSON object (the API requires it) and is bounded: an
 * oversized payload keeps its ok flag plus a preview instead of blowing the
 * next request.
 */
export function shapeFunctionResponse(
  call: PockyFunctionCall,
  result: PockyToolResult,
): GeminiFunctionResponsePart {
  let response: Record<string, unknown>;
  try {
    const json = JSON.stringify(result ?? { ok: false, error: "empty tool result" });
    const parsed: unknown = JSON.parse(json);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      response = parsed as Record<string, unknown>;
    } else {
      response = { ok: Boolean(result?.ok), data: parsed };
    }
    if (json.length > FUNCTION_RESPONSE_MAX_CHARS) {
      response = {
        ok: Boolean(result?.ok),
        truncated: true,
        preview: json.slice(0, FUNCTION_RESPONSE_MAX_CHARS - 80),
      };
    }
  } catch {
    response = { ok: false, error: "unreadable tool result" };
  }
  return { functionResponse: { name: call.name, response } };
}

/**
 * Error result fed back for a call that named a tool that does not exist or
 * was not offered this turn: the model can read it and repair, but nothing ran.
 */
export function shapeUnknownToolResponse(name: string): GeminiFunctionResponsePart {
  const safeName = String(name ?? "").trim().slice(0, 64) || "unknown_tool";
  return {
    functionResponse: {
      name: safeName,
      response: {
        ok: false,
        error: "Unknown or unavailable tool: it was not offered this turn, so nothing ran.",
      },
    },
  };
}

/** Whether a requested name is one of the tools actually offered this turn. */
export function isToolOffered(name: string, offered: ReadonlySet<string>): boolean {
  return offered.has(String(name ?? "").trim());
}

/**
 * What the model would read next to a proposal functionResponse. A proposal
 * only builds a pending card: the reply says so explicitly so a model can
 * never mistake it for an executed action.
 */
export const PROPOSAL_DRAFT_MESSAGE =
  "Draft card shown to the user; it runs only after they confirm.";

/**
 * functionResponse part of a successful proposal tool call. It announces a
 * pending draft (never an executed write) and carries no ids or amounts back.
 * A successful proposal ends the loop, so this part is normally discarded;
 * keeping the exact shape makes the contract explicit and testable.
 */
export function shapeProposalFunctionResponse(
  call: PockyFunctionCall,
  kind: string,
): GeminiFunctionResponsePart {
  return {
    functionResponse: {
      name: String(call.name ?? "").trim() || "propose_action",
      response: {
        ok: true,
        draft: true,
        kind,
        message: PROPOSAL_DRAFT_MESSAGE,
      },
    },
  };
}

/**
 * Accumulates function-call parts across streamed SSE chunks. Gemini normally
 * sends a whole call in one part, but a chunk may repeat the same call with
 * the arguments filled in later: an incomplete earlier entry (no args yet) is
 * completed instead of being duplicated. Complete calls simply append, so a
 * response may carry zero, one or many calls.
 */
export function appendFunctionCall(
  calls: PockyFunctionCall[],
  incoming: { name?: unknown; args?: unknown },
): PockyFunctionCall[] {
  const name = typeof incoming.name === "string" ? incoming.name.trim() : "";
  if (!name) return calls;
  const args =
    incoming.args && typeof incoming.args === "object" && !Array.isArray(incoming.args)
      ? (incoming.args as Record<string, unknown>)
      : {};
  const last = calls[calls.length - 1];
  if (
    last &&
    last.name === name &&
    Object.keys(last.args).length === 0 &&
    Object.keys(args).length > 0
  ) {
    return [...calls.slice(0, -1), { name, args }];
  }
  return [...calls, { name, args }];
}

/**
 * Final native reply -> display text. Native answers are plain text, but a
 * model that still follows the legacy JSON contract is tolerated: an
 * `answer`/`clarify` envelope is unwrapped (clarify keeps its flag), anything
 * else stays exactly as written.
 */
export function parseNativeReply(text: string): { text: string; clarify: boolean } {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return { text: "", clarify: false };
  const fenced = /^```(?:json)?\s*([\s\S]*?)```$/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;
  if (candidate.startsWith("{")) {
    try {
      const parsed = JSON.parse(candidate) as Record<string, unknown>;
      const type = parsed.type;
      if (
        (type === "answer" || type === "clarify") &&
        typeof parsed.text === "string" &&
        parsed.text.trim()
      ) {
        return { text: parsed.text.trim(), clarify: type === "clarify" };
      }
    } catch {
      // Not JSON after all: keep the original text.
    }
  }
  return { text: trimmed, clarify: false };
}

// ---------------------------------------------------------------------------
// Native agent loop core (injected model/tool calls, no IO of its own)
// ---------------------------------------------------------------------------

/** One part of a native content turn (structurally the provider's part). */
export interface PockyAgentPart {
  text?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response?: Record<string, unknown> };
  thoughtSignature?: string;
}

/** One turn of the native conversation (`model` = the assistant's own turn). */
export interface PockyAgentContent {
  role: "user" | "model";
  parts: PockyAgentPart[];
}

/** One model response the loop can consume. */
export interface PockyAgentModelResponse {
  text: string;
  functionCalls: PockyFunctionCall[];
  /** Parts echoed as the model turn (calls + thought signatures). */
  modelParts?: PockyAgentPart[];
}

/**
 * Progressive tool disclosure (stage 1) for the loop. When set, the
 * `search_tools` meta-tool is callable: one search per round loads at most
 * five new tools from the full catalog into the turn, up to the per-turn cap,
 * and the caller is told so the next round can declare them.
 */
export interface PockyToolSearchArgs {
  /** Full catalog searched on demand (the meta-tool is never a result). */
  catalog: readonly PockyToolDefinition[];
  /** Domain of the turn: its tools get a ranking boost. */
  initialDomain: PockyDomain;
  /**
   * Read-side tools already offered (core set + the meta-tool): they count
   * toward the per-turn cap and are never returned by a search again.
   */
  initialToolNames: readonly string[];
  /** Per-turn cap of the read-side set (default TOOL_SEARCH_MAX_TOTAL). */
  maxTools?: number;
  /**
   * Newly loaded names after one search. They are callable from the NEXT
   * round on (never inside the round that searched) and the caller adds them
   * to its declarations.
   */
  onToolsDiscovered?: (names: string[]) => void;
}

/**
 * Injected model call: `callPockyModelWithTools` in production, a plain fake
 * in unit tests. One call is one model request, whatever it returns.
 * `timeoutMs` is the time left before the turn deadline: the provider bounds
 * the whole round (every model attempt of this request) by it.
 */
export type PockyAgentModelCall = (args: {
  contents: PockyAgentContent[];
  onDelta?: (chunk: string) => void;
  timeoutMs?: number;
  /**
   * The last request of the turn is reserved for a final answer: no tool may
   * be declared (the caller passes no declarations) and the loop already
   * appended FINAL_ANSWER_INSTRUCTION to the contents. Tool calls returned
   * anyway are ignored.
   */
  finalAnswer?: boolean;
}) => Promise<PockyAgentModelResponse>;

/**
 * Appended to the last request of a turn when the budget's tool rounds are
 * spent: the model must answer instead of asking for one more tool. It is
 * short on purpose and never claims an action ran.
 */
export const FINAL_ANSWER_INSTRUCTION =
  "Tool use is over for this message. Answer the user now: state briefly what could not be done, never claim an action ran, and ask for the one missing detail if needed.";

export interface PockyAgentLoopArgs {
  /** First user turn (the composed system prompt). */
  prompt: string;
  /** Hard cap of model requests for this turn. */
  budget: number;
  callModel: PockyAgentModelCall;
  /** Runs one offered tool; the real executor is injected by the orchestrator. */
  executeTool: (call: PockyFunctionCall) => Promise<PockyToolResult>;
  /** Whether a name is one of the tools offered this turn (registry + domain). */
  isToolOffered: (name: string) => boolean;
  /**
   * Whether a name is a proposal tool: it only builds a pending action card.
   * A successful proposal ends the loop with that card (one deterministic
   * intro, no further model request); a failed one is a normal repair round.
   */
  isProposalTool?: (name: string) => boolean;
  /**
   * Appended when one response proposed more than one draft: only the first
   * card is returned, so the model's own text plus this note tells the user
   * the rest are not lost, just sequential. The caller passes the localized
   * copy (i18n module): the loop itself stays language-free. Absent: no note.
   */
  multiProposalNote?: string;
  onDelta?: (chunk: string) => void;
  signal?: AbortSignal;
  /**
   * Steering pickup between rounds (migration 083): called right before a
   * model request that follows at least one earlier round - never before the
   * first, and never once the budget is spent. It returns user text parts
   * (stored rows are claimed by the orchestrator); they extend the next round's
   * user turn and never add a round by themselves.
   */
  pickupSteering?: () => Promise<PockyAgentPart[]>;
  /** Injectable clock for the turn deadline (tests). */
  now?: () => number;
  deadlineMs?: number;
  /**
   * Progressive tool disclosure (stage 1): when set, `search_tools` is
   * callable and loads matching catalog tools into this same turn (from the
   * next round on). Absent: `search_tools` is just an unknown tool.
   */
  toolSearch?: PockyToolSearchArgs;
}

export interface PockyAgentLoopOutcome {
  /** Final answer text, or the best partial text when no answer was produced. */
  text: string;
  /** Every tool that ran or was rejected: name -> { args, ok }. */
  executed: Record<string, unknown>;
  /** True when the loop ended without a final text answer. */
  exhausted: boolean;
  /** True when the caller's signal aborted the turn. */
  stopped?: boolean;
  /**
   * Set when a proposal tool successfully built a pending action card. It is
   * the turn's answer: the card runs only after the user confirms it.
   */
  actionCard?: PockyActionCard;
}

// ---------------------------------------------------------------------------
// On-demand tool loading (progressive disclosure, stage 1)
// ---------------------------------------------------------------------------

/** functionResponse of a meta-tool call: the response object is the payload. */
function shapeMetaToolResponse(
  name: string,
  response: Record<string, unknown>,
): GeminiFunctionResponsePart {
  return {
    functionResponse: {
      name: String(name ?? "").trim() || TOOL_SEARCH_TOOL_NAME,
      response,
    },
  };
}

/** Notes kept short and actionable: the model reads them as the tool result. */
export const TOOL_SEARCH_CAP_MESSAGE =
  "The tool limit for this turn is reached; use the tools already available.";
export const TOOL_SEARCH_ALREADY_LOADED_MESSAGE =
  "Already loaded and callable this turn: use them directly instead of searching again.";
export const TOOL_SEARCH_ROUND_MESSAGE =
  "Only one tool search per round: use the loaded tools, or search again in the next round.";
export const TOOL_SEARCH_QUERY_ERROR = "query must be 1-120 characters";

interface ToolSearchOutcome {
  part: GeminiFunctionResponsePart;
  ok: boolean;
  /** Names loaded by this call (empty when nothing was new). */
  loaded: string[];
}

/**
 * Runs one `search_tools` call: validates the query, ranks the catalog and
 * loads at most five new tools - never past the per-turn cap, never a
 * duplicate of what is already offered. Loading is reported through
 * onToolsDiscovered so the caller can declare the tools from the next round
 * on. Pure: no IO, no model call, no ledger access.
 */
function runToolSearch(args: {
  call: PockyFunctionCall;
  search: PockyToolSearchArgs;
  /** Names loaded by earlier searches of this turn. */
  loaded: string[];
  /** Another search already ran in this round. */
  searchedThisRound: boolean;
}): ToolSearchOutcome {
  if (args.searchedThisRound) {
    return {
      part: shapeMetaToolResponse(TOOL_SEARCH_TOOL_NAME, {
        ok: false,
        error: TOOL_SEARCH_ROUND_MESSAGE,
      }),
      ok: false,
      loaded: [],
    };
  }
  const parsed = searchToolsSchema.safeParse(args.call.args ?? {});
  if (!parsed.success) {
    return {
      part: shapeMetaToolResponse(TOOL_SEARCH_TOOL_NAME, {
        ok: false,
        error: TOOL_SEARCH_QUERY_ERROR,
      }),
      ok: false,
      loaded: [],
    };
  }

  const current = [...args.search.initialToolNames, ...args.loaded];
  const hits = searchTools(parsed.data.query, args.search.catalog, {
    initialDomain: args.search.initialDomain,
    limit: TOOL_SEARCH_MAX_RESULTS,
    exclude: current,
  });
  const merged = mergeDiscoveredTools(
    current,
    hits.map((hit) => hit.name),
    args.search.maxTools ?? TOOL_SEARCH_MAX_TOTAL,
  );
  const currentNames = new Set(current);
  const newly = merged.filter((name) => !currentNames.has(name));
  if (newly.length > 0) {
    args.loaded.push(...newly);
    args.search.onToolsDiscovered?.(newly);
  }

  if (hits.length === 0) {
    // Nothing new matched. Two very different reasons: the query only matches
    // tools already offered this turn (tell the model to just call them), or
    // it matches nothing at all (plain empty result).
    const alreadyLoaded = searchTools(parsed.data.query, args.search.catalog, {
      initialDomain: args.search.initialDomain,
      limit: TOOL_SEARCH_MAX_RESULTS,
    }).filter((hit) => currentNames.has(hit.name));
    return {
      part: shapeMetaToolResponse(
        TOOL_SEARCH_TOOL_NAME,
        alreadyLoaded.length > 0
          ? {
              ok: true,
              tools: alreadyLoaded.map((hit) => hit.name),
              message: TOOL_SEARCH_ALREADY_LOADED_MESSAGE,
            }
          : formatToolSearchHits([]),
      ),
      ok: true,
      loaded: [],
    };
  }
  const newlyLoaded = new Set(newly);
  const loadedHits = hits.filter((hit) => newlyLoaded.has(hit.name));
  const response =
    loadedHits.length > 0
      ? formatToolSearchHits(loadedHits)
      : { ok: true, tools: [], message: TOOL_SEARCH_CAP_MESSAGE };
  return {
    part: shapeMetaToolResponse(TOOL_SEARCH_TOOL_NAME, response),
    ok: true,
    loaded: newly,
  };
}

/**
 * Tool records of loop errors. A WeakMap, not a property on the error: an
 * abort reason may be a frozen DOMException, and the record must survive
 * anyway so a stopped turn still reports every tool that ran.
 */
const executedByError = new WeakMap<object, Record<string, unknown>>();

/** The executed-tools record attached to a loop error, if any. */
export function readExecutedFromError(
  error: unknown,
): Record<string, unknown> | null {
  if (!error || typeof error !== "object") return null;
  return executedByError.get(error) ?? null;
}

/**
 * Best partial answer text attached to a loop error: the model may have said
 * something useful in an earlier round before a later request failed, and the
 * orchestrator keeps it as the partial reply instead of dropping it.
 */
const bestTextByError = new WeakMap<object, string>();

/** The best partial text attached to a loop error, if any. */
export function readBestTextFromError(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const text = bestTextByError.get(error);
  return typeof text === "string" && text.trim() ? text : null;
}

/**
 * The contents of the reserved final request: the same conversation with the
 * final-answer instruction appended to the last user turn (the one carrying
 * the function responses). A copy is returned - the loop's own history never
 * carries the instruction.
 */
function withFinalAnswerInstruction(contents: PockyAgentContent[]): PockyAgentContent[] {
  const instruction: PockyAgentPart = { text: FINAL_ANSWER_INSTRUCTION };
  const last = contents[contents.length - 1];
  if (last?.role === "user") {
    return [
      ...contents.slice(0, -1),
      { role: "user", parts: [...last.parts, instruction] },
    ];
  }
  return [...contents, { role: "user", parts: [instruction] }];
}

/**
 * The loop condition is the model's own output, not a fixed number of rounds:
 * a response with no function call IS the answer and ends the turn right away
 * (exactly one request for a direct answer), while a tool round feeds its
 * results back and asks again. `budget` is only the hard cap so an endless
 * tool loop can never exceed it; a second failing round stops earlier because
 * one repair attempt is enough.
 *
 * The LAST request of the budget is reserved for a final answer: tool rounds
 * may spend at most `budget - 1` requests, then the model is asked once more
 * with no tool declarations and FINAL_ANSWER_INSTRUCTION, so a turn always
 * ends with an honest answer instead of the bare tool-limit note.
 */
export async function runPockyAgentLoop(
  args: PockyAgentLoopArgs,
): Promise<PockyAgentLoopOutcome> {
  const contents: PockyAgentContent[] = [{ role: "user", parts: [{ text: args.prompt }] }];
  const executed: Record<string, unknown> = {};
  const now = args.now ?? Date.now;
  const deadline = now() + (args.deadlineMs ?? POCKY_AGENT_TURN_DEADLINE_MS);
  const toolSearch = args.toolSearch;
  /** Catalog tools loaded by searches this turn (never duplicated). */
  const loadedTools: string[] = [];
  let bestText = "";
  let repairs = 0;
  // One extra request is allowed when the LAST tool round fails: the next
  // request is reserved for the final answer, so without it the model could
  // only explain the failure, never repair it.
  let budget = args.budget;

  for (let request = 0; request < budget; request += 1) {
    if (args.signal?.aborted) {
      return { text: bestText, executed, exhausted: true, stopped: true };
    }
    // Wall-clock guard: a new round never starts at or past the deadline.
    if (now() >= deadline) {
      return { text: bestText, executed, exhausted: true };
    }

    // The last request of the budget is the final answer: every earlier
    // request returned its text and ended the loop, so reaching this one means
    // the budget's tool rounds are spent (request 0 has no earlier round).
    const finalAnswer = request === budget - 1 && request > 0;

    // Steering is injected between rounds only: request > 0 means a previous
    // round already ran, and this iteration is a round that still remains.
    // With no callback (or nothing queued) the round is unchanged.
    if (request > 0 && args.pickupSteering) {
      const steeringParts = await args.pickupSteering();
      if (steeringParts.length > 0) {
        const last = contents[contents.length - 1];
        // Between rounds the last content is always the user turn carrying the
        // function responses; steering extends it so the model reads one user
        // turn (responses + steering text) instead of two.
        contents[contents.length - 1] = {
          role: "user",
          parts: [...(last?.role === "user" ? last.parts : []), ...steeringParts],
        };
      }
      // Pickup can take time (and may run claim writes): an abort or an
      // expired deadline during it must not spend one more model request.
      // A claimed row is also stored as a normal user message by the pickup,
      // so if this round fails the text stays in the thread and in the next
      // turn's history: releasing the claim would duplicate that message.
      if (args.signal?.aborted) {
        return { text: bestText, executed, exhausted: true, stopped: true };
      }
      if (now() >= deadline) {
        return { text: bestText, executed, exhausted: true };
      }
    }

    const timeoutMs = Math.max(1, deadline - now());
    let response: PockyAgentModelResponse;
    try {
      response = await args.callModel({
        contents: finalAnswer ? withFinalAnswerInstruction(contents) : contents,
        timeoutMs,
        ...(finalAnswer ? { finalAnswer: true } : {}),
        ...(args.onDelta ? { onDelta: args.onDelta } : {}),
      });
    } catch (error) {
      // The tools of earlier rounds already ran and earlier rounds may have
      // said something useful: keep both on the error so an aborted/failed
      // turn still reports them instead of `null`/nothing.
      if (error && typeof error === "object") {
        executedByError.set(error, executed);
        if (bestText) bestTextByError.set(error, bestText);
      }
      throw error;
    }

    // No tool call: this round is the answer. Nothing else is requested.
    if (response.functionCalls.length === 0) {
      // An empty reserved answer falls back to the best partial text plus the
      // limit note instead of dropping what earlier rounds said.
      if (finalAnswer && !response.text.trim()) {
        return { text: bestText, executed, exhausted: true };
      }
      return { text: response.text, executed, exhausted: false };
    }
    if (finalAnswer) {
      // Tools were disabled on the reserved request, so a call can only be a
      // protocol slip: it is ignored (nothing runs) and the text is the
      // answer. With no text, the best earlier text plus the limit note is the
      // honest fallback.
      const text = response.text.trim() || bestText;
      return { text, executed, exhausted: response.text.trim().length === 0 };
    }
    if (response.text.trim()) bestText = response.text.trim();

    // Echo the model turn (calls + signatures), then run every call of this
    // round in parallel.
    contents.push({
      role: "model",
      parts:
        response.modelParts && response.modelParts.length > 0
          ? response.modelParts
          : response.functionCalls.map((call) => ({ functionCall: call })),
    });

    // Offered BEFORE this round runs: a tool loaded by a search in this round
    // is callable from the next one only, even when the model asked for both
    // in the same response.
    const offeredThisRound = response.functionCalls.map((call) => {
      const name = call.name.trim();
      return args.isToolOffered(name) || (toolSearch !== undefined && name === TOOL_SEARCH_TOOL_NAME);
    });
    let searchesThisRound = 0;

    // `executed` is keyed per call, not per tool name: two parallel calls of
    // the same tool are two entries (the first keeps the bare name, the next
    // ones get `name#1`, `name#2`) so neither overwrites the other.
    const seenNames = new Map<string, number>();
    const executedKeys = response.functionCalls.map((call) => {
      const name = call.name.trim() || "unknown_tool";
      const occurrence = seenNames.get(name) ?? 0;
      seenNames.set(name, occurrence + 1);
      return occurrence === 0 ? name : `${name}#${occurrence}`;
    });

    // allSettled, not all: one tool rejecting must not discard the responses
    // of the other calls of the same round. A rejection becomes a readable
    // ok:false functionResponse, exactly like a tool that returned an error.
    const settled = await Promise.allSettled(
      response.functionCalls.map(async (call, index) => {
        const name = call.name.trim();
        if (!offeredThisRound[index]) {
          executed[executedKeys[index]] = { args: call.args, ok: false, rejected: true };
          return { part: shapeUnknownToolResponse(name), ok: false, actionCard: undefined };
        }
        // The meta-tool never reaches the executor: it is answered from the
        // catalog here, and the round it costs is a normal round of the budget.
        if (toolSearch && name === TOOL_SEARCH_TOOL_NAME) {
          const duplicate = searchesThisRound > 0;
          searchesThisRound += 1;
          const searchOutcome = runToolSearch({
            call,
            search: toolSearch,
            loaded: loadedTools,
            searchedThisRound: duplicate,
          });
          executed[executedKeys[index]] = {
            args: call.args,
            ok: searchOutcome.ok,
            ...(searchOutcome.loaded.length > 0 ? { loaded: searchOutcome.loaded } : {}),
          };
          return { part: searchOutcome.part, ok: searchOutcome.ok, actionCard: undefined };
        }
        const result = await args.executeTool({ name, args: call.args });
        executed[executedKeys[index]] = { args: call.args, ok: result.ok };
        const isProposal = args.isProposalTool?.(name) === true;
        const part =
          isProposal && result.ok && result.actionCard
            ? shapeProposalFunctionResponse({ name, args: call.args }, result.actionCard.kind)
            : shapeFunctionResponse({ name, args: call.args }, result);
        return {
          part,
          ok: result.ok,
          actionCard: isProposal ? result.actionCard : undefined,
        };
      }),
    );
    const outcomes = settled.map((entry, index) => {
      if (entry.status === "fulfilled") return entry.value;
      const call = response.functionCalls[index];
      const name = call.name.trim();
      console.warn("[pocky-agent-loop] tool execution failed", name, entry.reason);
      executed[executedKeys[index]] = { args: call.args, ok: false };
      return {
        part: shapeFunctionResponse(
          { name, args: call.args },
          { ok: false, error: "The tool failed to run. Try a different tool or ask the user." },
        ),
        ok: false,
        actionCard: undefined,
      };
    });

    // A successful proposal IS the answer: the first card is returned with the
    // model's own text preserved, and no further model request is spent. A
    // second successful proposal is never dropped silently: a note asks the
    // user to confirm one at a time. Nothing was written - the card stays
    // pending until the user confirms it.
    const proposals = outcomes
      .map((outcome) => outcome.actionCard)
      .filter((card): card is PockyActionCard => card !== undefined);
    if (proposals.length > 0) {
      const text = [
        response.text.trim(),
        proposals.length > 1 ? (args.multiProposalNote ?? "") : "",
      ]
        .filter((part) => part.length > 0)
        .join("\n\n");
      return { text, executed, exhausted: false, actionCard: proposals[0] };
    }

    contents.push({ role: "user", parts: outcomes.map((outcome) => outcome.part) });

    if (outcomes.some((outcome) => !outcome.ok)) {
      repairs += 1;
      if (repairs > 1) return { text: bestText, executed, exhausted: true };
      // The failed round was the last one with tools: give the repair its own
      // request before the final answer (never more than one extra).
      if (request === budget - 2 && budget === args.budget) budget += 1;
    }
  }

  return { text: bestText, executed, exhausted: true };
}

// ---------------------------------------------------------------------------
// Conversation guards (pure policy shared with the orchestrator)
// ---------------------------------------------------------------------------

/**
 * Whole messages that only confirm something ("iya", "ok", ...). "lanjut" is
 * listed too: it reads as a confirmation when nothing can be resumed, while a
 * checkpoint resume word is excluded by shouldGuardBareConfirmation.
 */
const BARE_CONFIRMATIONS = new Set([
  "iya",
  "ya",
  "yes",
  "yep",
  "yup",
  "ok",
  "oke",
  "okay",
  "siap",
  "sip",
  "betul",
  "benar",
  "correct",
  "lanjut",
]);

/** Whether a whole message is just a confirmation ("iya", "ok", ...). */
export function isBareConfirmation(message: string): boolean {
  const normalized = normalizePockyText(message ?? "");
  return normalized.length > 0 && BARE_CONFIRMATIONS.has(normalized);
}

/**
 * Whether a bare confirmation must be answered honestly instead of by the
 * model: nothing is waiting for it (no draft card, no resume checkpoint) and
 * this turn produced no card either. Without this guard a model may answer
 * "already recorded!" for an action that never existed.
 *
 * `resumeWord` says the message is a checkpoint resume word ("lanjut"): it is
 * then never treated as a confirmation, even when no pending action is seen.
 */
export function shouldGuardBareConfirmation(args: {
  message: string;
  /** A draft card or a resume checkpoint is waiting on the user. */
  hasPendingAction: boolean;
  /** This turn already produced an action card. */
  producedCard: boolean;
  resumeWord?: boolean;
}): boolean {
  if (args.producedCard || args.hasPendingAction) return false;
  if (args.resumeWord === true && normalizePockyText(args.message ?? "") === "lanjut") {
    return false;
  }
  return isBareConfirmation(args.message);
}

// ---------------------------------------------------------------------------
// Action-claim verification (pure policy shared with the orchestrator)
// ---------------------------------------------------------------------------

/**
 * What backs an action claim in one turn: a draft card the reply shows, or an
 * action that really ran (undo, server-owned auto-confirm). The two are
 * separate because a pending draft backs a "here is the card" reply without
 * ever being an executed action - only a confirmed/undone action may excuse
 * an "already recorded" claim.
 */
export interface ActionClaimContext {
  /** This turn produced a draft card, still pending (backs no execution). */
  hasCard: boolean;
  /** An action really executed this turn (undo, auto-confirm, confirmed card). */
  actionConfirmed: boolean;
}

/**
 * Write verbs Pocky can actually perform. Read/analysis verbs (cek, lihat,
 * baca, hitung, muat...) are deliberately absent: "sudah selesai dibaca" is a
 * finished read, not a claim that an action ran.
 */
const ID_CLAIM_VERBS = [
  "catat",
  "simpan",
  "hapus",
  "jalankan",
  "buat",
  "tambah",
  "ubah",
  "perbarui",
  "perbaharui",
  "transfer",
  "bayar",
  "setor",
  "kirim",
  "pesan",
  "beli",
  "jual",
  "potong",
  "gabung",
  "pasang",
  "sematkan",
  "aktifkan",
  "nonaktifkan",
] as const;

const EN_CLAIM_VERBS = [
  "saved",
  "recorded",
  "deleted",
  "updated",
  "created",
  "added",
  "transferred",
  "paid",
  "executed",
  "applied",
  "removed",
  "changed",
  "edited",
  "posted",
  "completed",
  "run",
] as const;

/**
 * One Indonesian write verb as a whole word or with an affix ("mencatat",
 * "tercatat", "kucatat"). The prefix must be explicit so a noun like
 * "catatan" (notes) is never read as a claim.
 */
const ID_CLAIM_VERB_PATTERN = `(?:\\b(?:${ID_CLAIM_VERBS.join(
  "|",
)})\\b|\\b(?:di|ku|ter|me\\w*)(?:${ID_CLAIM_VERBS.join("|")})\\w*\\b)`;

/**
 * Sentences claiming an action already ran: a completion marker AND a write
 * verb, never a marker alone. The marker is what keeps "done" or "sudah
 * selesai" without an action out.
 */
const ID_CLAIM_RE = new RegExp(
  [
    // "sudah aku catat", "sudah kucatat", "telah dijalankan", "sudah tercatat"
    `\\b(?:sudah|udah|telah)\\s+(?:(?:aku|saya|gue|gw|kamu)\\s+)?${ID_CLAIM_VERB_PATTERN}`,
    // "berhasil dihapus", "berhasil kusimpan"
    `\\bberhasil\\s+(?:di|ku|ter|me\\w*)?(?:${ID_CLAIM_VERBS.join("|")})\\w*\\b`,
  ].join("|"),
  "i",
);

const EN_CLAIM_VERB_PATTERN = `(?:${EN_CLAIM_VERBS.join("|")})`;

/** The same rule in English: a marker plus a write verb, never "done" alone. */
const EN_CLAIM_RE = new RegExp(
  [
    // "already saved", "already been saved", "successfully deleted"
    `\\b(?:already|successfully)\\s+(?:\\w+\\s+){0,3}(?:${EN_CLAIM_VERB_PATTERN})\\b`,
    // "I've recorded it", "I have already saved it"
    `\\bi(?:'ve| have)\\s+(?:already\\s+)?(?:${EN_CLAIM_VERB_PATTERN})\\b`,
    // "I recorded it", "I saved that"
    `\\bi\\s+(?:${EN_CLAIM_VERB_PATTERN})\\s+(?:it|that|this|your)\\b`,
    // "done, I recorded your expense"
    `\\bdone\\b[^.!?]{0,30}\\bi\\s+(?:already\\s+)?(?:${EN_CLAIM_VERB_PATTERN})\\b`,
    // "it has been deleted", "the budget was updated"
    `\\b(?:has|have|had|was|were)\\s+(?:already\\s+)?(?:been\\s+)?(?:${EN_CLAIM_VERB_PATTERN})\\b`,
  ].join("|"),
  "i",
);

/** Sentence boundary for the per-sentence scan (punctuation or a new line). */
const CLAIM_SENTENCE_SPLIT_RE = /(?<=[.!?…])\s+|\n+/;
/** A question is not a claim ("Mau aku catat sekarang?"). */
const CLAIM_QUESTION_RE = /\?\s*$/;
/** Negated or failed completions are honest ("belum tercatat", "not saved"). */
const CLAIM_NEGATION_RE =
  /\b(?:tidak|belum|gagal|bukan|no|none|nothing|not|never|failed|couldn'?t|cannot|can'?t|hasn'?t|haven'?t|wasn'?t|isn'?t)\b/i;
/** A conditional is a plan, not a claim ("kalau sudah dibayar, bilang ya"). */
const CLAIM_CONDITIONAL_RE =
  /\b(?:kalau|kalo|jika|apabila|if|when|once|setelah|after)\b/i;
/**
 * A sentence about an existing card/message ("quote a card that already ran")
 * references an artifact instead of claiming this turn ran an action.
 */
const CLAIM_ARTIFACT_RE =
  /\b(?:kartu|card|pesan|message|kutip(?:an)?|quote[d]?)\b/i;
/**
 * Second-person narration of the user's own history ("kamu sudah membayar 3
 * tagihan bulan ini") reads like a claim but reports past data, not an action
 * of this turn: only a first-person or impersonal claim is about the turn.
 */
const CLAIM_SECOND_PERSON_RE =
  /\b(?:kamu|kau|anda|you|your)\s+(?:sudah|udah|telah|already|have|has|had|pernah|punya)\b/i;
/**
 * Quoted names/descriptions ("Sudah dibayar" as a transaction title) are data
 * being referenced, never a first-person claim about this turn.
 */
const CLAIM_QUOTED_DATA_RE = /["“”][^"“”]{2,}["“”]|`[^`]{2,}`|'[^']{3,}'/;

/**
 * Whether a reply claims an action already ran while nothing backs it.
 *
 * Only sentences pairing a completion marker ("sudah", "berhasil", "already",
 * "successfully", "I've", "has been"...) with a write verb count; questions,
 * negated/failed sentences, conditionals, quoted data and second-person
 * narration of past data are ignored. Only an action that really ran (or a
 * confirmed/undone card) backs a claim: a pending draft card shows work to
 * come, it never means the write happened.
 *
 * Pure: the caller passes the composed reply and the turn facts, and swaps the
 * text for its own localized honest copy when this returns true.
 */
export function unbackedActionClaim(
  reply: string,
  context: ActionClaimContext,
): boolean {
  if (context.actionConfirmed) return false;
  const text = String(reply ?? "");
  if (!text.trim()) return false;
  for (const raw of text.split(CLAIM_SENTENCE_SPLIT_RE)) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (CLAIM_QUESTION_RE.test(sentence)) continue;
    if (CLAIM_NEGATION_RE.test(sentence)) continue;
    if (CLAIM_CONDITIONAL_RE.test(sentence)) continue;
    if (CLAIM_ARTIFACT_RE.test(sentence)) continue;
    if (CLAIM_SECOND_PERSON_RE.test(sentence)) continue;
    if (CLAIM_QUOTED_DATA_RE.test(sentence)) continue;
    if (ID_CLAIM_RE.test(sentence) || EN_CLAIM_RE.test(sentence)) return true;
  }
  return false;
}

/**
 * Whether an action request that produced nothing must keep its task for the
 * next message (no card, no persisted clarify, not a continuation whose own
 * keep rule applies, not aborted/already handled).
 */
export function shouldSaveUnfinishedTaskState(args: {
  /** The user message asks for an action. */
  actionIntent: boolean;
  /** A draft card (deterministic or proposed) was produced. */
  producedCard: boolean;
  /** The reply asked a clarifying question (a checkpoint was persisted). */
  clarify: boolean;
  /** The message continued a running task (kept by its own branch). */
  continuation: boolean;
  /** The turn was aborted: the stored row must stay exactly as it was. */
  stopped?: boolean;
  /** The turn already advanced/cleared the row (cancel branch). */
  handled?: boolean;
}): boolean {
  if (args.stopped === true || args.handled === true) return false;
  if (!args.actionIntent) return false;
  if (args.producedCard || args.clarify) return false;
  return !args.continuation;
}

/** First words of a data question: a short message starting with one is not a slot. */
const QUESTION_STARTERS = new Set([
  "berapa",
  "apa",
  "apakah",
  "gimana",
  "bagaimana",
  "kenapa",
  "kapan",
  "mana",
  "siapa",
  "bisa",
  "boleh",
  "what",
  "how",
  "why",
  "when",
  "which",
  "where",
  "who",
  "can",
  "could",
  "show",
]);

/**
 * Whether a short message is a slot fragment of an unfinished task ("housing"
 * as the category after "bayar iuran sampah 5000 pakai jago"): the task was
 * saved without a checkpoint/draft, the message starts no action family, is a
 * few words at most and is not a greeting/help turn or a fresh data question.
 */
export function isUnfinishedTaskFragment(args: {
  message: string;
  /** The running task carries accumulated text. */
  hasTask: boolean;
  /** The running task already has a checkpoint or a draft card. */
  hasPendingAction: boolean;
  /** Action family the message starts, or null. */
  family: string | null;
  /** Router domain of the message. */
  domain: PockyDomain;
  /** Router intent of the message (greeting/help are new topics). */
  intent?: string | null;
  /** The message explicitly cancels the running task (never a slot value). */
  cancelsTask?: boolean;
  maxWords?: number;
}): boolean {
  if (!args.hasTask || args.hasPendingAction) return false;
  if (args.family !== null || args.cancelsTask === true) return false;
  const text = String(args.message ?? "").trim();
  if (!text || text.length > 80) return false;
  const words = normalizePockyText(text).split(" ").filter(Boolean);
  if (words.length === 0 || words.length > (args.maxWords ?? 4)) return false;
  if (args.domain !== "general") return false;
  if (args.intent === "greeting" || args.intent === "guide" || args.intent === "help") {
    return false;
  }
  return !QUESTION_STARTERS.has(words[0]);
}
