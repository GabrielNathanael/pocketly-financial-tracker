"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowDown,
  ArrowLeft,
  Brain,
  Check,
  ChevronRight,
  Copy,
  CornerUpLeft,
  Download,
  History as HistoryIcon,
  Loader2,
  Mic,
  Pencil,
  Plus,
  Reply,
  RotateCcw,
  Search,
  Send,
  Shield,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Mascot } from "@/components/ui/mascot";
import { Skeleton } from "@/components/ui/skeleton";

import { DatePicker } from "@/components/ui/date-picker";
import { SearchableSelect } from "@/components/ui/searchable-select";
import { SegmentedSwitch } from "@/components/ui/segmented-switch";
import { useLanguage } from "@/lib/i18n/language-context";
import { useTimeZone } from "@/lib/timezone/timezone-context";
import {
  diffDateStrings,
  formatInstantInTimeZone,
  getTodayDateStringInTimeZone,
  instantToDateStringInTimeZone,
} from "@/lib/utils/date";
import { formatCurrency, roundMoney } from "@/lib/utils/currency";
import { DEFAULT_CURRENCY, getCurrencyOptions } from "@/lib/constants/currencies";
import { cn } from "@/lib/utils/cn";
import { isMobileDevice } from "@/lib/utils/device";
import { formatPockyReply } from "@/lib/pocky/format";
import { decidePockyConsent } from "@/lib/pocky/consent";
import { normalizeTag } from "@/lib/tags/tag-utils";
import {
  challengePresetConfig,
  challengeTotal,
  classifyChallengePattern,
  type GoalChallengeConfig,
} from "@/lib/goals/challenge";
import {
  POCKY_LIMITS,
  POCKY_SLASH_COMMANDS,
  sanitizeStoredActionCard,
  type PockyActionCard,
  type PockyActionReceipt,
  type PockyChatInput,
  type PockyConversationSummary,
  type PockyFeedback,
  type PockyMemoryItem,
  type PockyPageContext,
  type PockySlashCommand,
  type PockyStoredMessage,
  type PockyUsageInfo,
} from "@/lib/pocky/ai/types";
import {
  cancelPockyAction,
  confirmPockyAction,
  deletePockyConversation,
  deletePockyMemory,
  deletePockySteering,
  getPockyAccessMode,
  getPockyConsent,
  getPockyConversationMessages,
  getPockyDraftOptions,
  getPockyMemories,
  grantPockyConsent,
  listPockyConversations,
  listPendingPockySteering,
  renamePockyConversation,
  searchPockyConversations,
  steerPockyMessage,
  submitPockyFeedback,
  undoPockyAction,
  updatePockyAccessMode,
  updatePockyActionCard,
  updatePockyMemory,
  updatePockySteering,
} from "@/actions/pocky-chat";
import {
  addTrayItem,
  beginTrayFlush,
  consumeTrayEvent,
  decideTraySend,
  editTrayItem,
  finishTrayFlush,
  markTraySteered,
  mergeRestoredTrayItems,
  removeTrayItem,
  trayItem,
  type PockyTrayItem,
  type TraySteeringDeletion,
} from "@/lib/pocky/ai/steering";

/**
 * localStorage mirror of the AI consent: a fast cache so the chat does not
 * flash the consent card while the account value (the source of truth,
 * user_settings.pocky_consent_at) is being checked.
 */
const CONSENT_KEY = "pocky:ai-consent:v1";

/**
 * The mirror is read through a tiny external store so it never touches render
 * during SSR or causes a hydration mismatch
 * (same pattern as the language cookie in language-context.tsx).
 */
let cachedConsent: boolean | null = null;
const consentListeners = new Set<() => void>();

function consentSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  if (cachedConsent === null) {
    try {
      cachedConsent = window.localStorage.getItem(CONSENT_KEY) === "1";
    } catch {
      cachedConsent = false;
    }
  }
  return cachedConsent;
}

function subscribeConsent(listener: () => void): () => void {
  consentListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== CONSENT_KEY) return;
    cachedConsent = event.newValue === "1";
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    consentListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Mirrors a consent the account already holds (or just stored) locally. */
function rememberConsentLocally(): void {
  cachedConsent = true;
  try {
    window.localStorage.setItem(CONSENT_KEY, "1");
  } catch {
    // Storage unavailable: the account value still holds for this session.
  }
  consentListeners.forEach((listener) => listener());
}

function serverConsentSnapshot(): boolean {
  return false;
}

const HEADER_BTN =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-foreground-secondary transition-colors hover:glass-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40";

/** Distance from the bottom (px) still counted as "reading the latest". */
const BOTTOM_THRESHOLD = 48;

/** Composer grows from one to eight 24px lines before it scrolls (8 x 24 + padding). */
const COMPOSER_MAX_HEIGHT = 208;

/**
 * The action contract has no structured error code, so a rate-limit is
 * recognised from the error text. Anything unmatched falls back to the
 * generic i18n error copy.
 */
const RATE_LIMIT_RE =
  /rate.?limit|429|too many|cooldown|quota|istirahat|terlalu banyak/i;

function looksRateLimited(error?: string): boolean {
  return !!error && RATE_LIMIT_RE.test(error);
}

/**
 * Height (px) of the on-screen keyboard overlapping the sheet, tracked through
 * the visual viewport. With `interactiveWidget: "resizes-content"` (viewport
 * export in app/layout.tsx) Android already shrinks the layout viewport, so the
 * inset stays 0; iOS Safari does not resize it, so the composer and the newest
 * bubble need this manual lift. Clamped to >= 0: the visual viewport can also
 * be offset (panned) while the keyboard is open.
 */
function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    if (!active || typeof window === "undefined") return;
    const viewport = window.visualViewport;
    if (!viewport) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const next = Math.max(
        0,
        Math.round(window.innerHeight - viewport.height - viewport.offsetTop)
      );
      setInset((prev) => (prev === next ? prev : next));
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    viewport.addEventListener("resize", schedule);
    viewport.addEventListener("scroll", schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
      setInset(0);
    };
  }, [active]);
  return inset;
}

/** One extra card of a sequential multi-action done event. */
interface PockyStreamExtraAction {
  messageId: string;
  actionCard: PockyActionCard;
  reply: string;
  actionStatus?: ActionStatus;
  actionError?: string;
  /** Undo receipt of a server-side auto-confirm (migration 070/073). */
  actionReceiptId?: string;
}

/**
 * One event line of the Pocky chat SSE stream (POST /api/pocky/chat): every
 * `data:` line is one JSON event, the stream ends with `data: [DONE]`.
 */
type PockyStreamEvent =
  | { type: "delta"; text: string }
  | {
      type: "tool";
      name: string;
      status: PockyLiveToolStatus;
      args?: Record<string, unknown>;
    }
  | {
      /** A steering message was injected into the running turn. */
      type: "steer";
      id: string;
      messageId?: string;
      /** Delivered text, so the bubble can render without a stored id. */
      content: string;
      consumed: true;
    }
  | {
      type: "done";
      conversationId?: string;
      messageId?: string;
      source?: string;
      toolCalls: Record<string, unknown> | null;
      actionCard: PockyActionCard | null;
      /** Server-side card lifecycle (auto access mode can confirm it). */
      actionStatus?: ActionStatus;
      /** Why a server-side auto-confirm failed; the card stays pending. */
      actionError?: string;
      /** Undo receipt of a server-side auto-confirm. */
      actionReceiptId?: string;
      /**
       * Extra cards of a sequential multi-action turn, each stored as its own
       * assistant message with its own lifecycle.
       */
      extraActions?: PockyStreamExtraAction[];
      stopped: boolean;
      /** Authoritative final text (also for replies that never streamed). */
      reply?: string;
      /** Remaining free-tier quota for the composer hint. */
      usage?: PockyUsageInfo;
    }
  | { type: "error"; reply?: string; error?: string };

/** Parse one `data:` payload defensively; malformed/unknown events are ignored. */
function parsePockyStreamEvent(payload: string): PockyStreamEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  switch (record.type) {
    case "delta":
      return typeof record.text === "string" && record.text.length > 0
        ? { type: "delta", text: record.text }
        : null;
    case "tool":
      return typeof record.name === "string" && record.name
        ? {
            type: "tool",
            name: record.name.slice(0, 64),
            status:
              record.status === "ok"
                ? "ok"
                : record.status === "error"
                  ? "error"
                  : "started",
            args:
              record.args &&
              typeof record.args === "object" &&
              !Array.isArray(record.args)
                ? (record.args as Record<string, unknown>)
                : undefined,
          }
        : null;
    case "steer":
      return typeof record.id === "string" && record.id
        ? {
            type: "steer",
            id: record.id.slice(0, 64),
            messageId:
              typeof record.messageId === "string" ? record.messageId : undefined,
            content: typeof record.content === "string" ? record.content : "",
            consumed: true,
          }
        : null;
    case "done":
      return {
        type: "done",
        conversationId:
          typeof record.conversationId === "string"
            ? record.conversationId
            : undefined,
        messageId:
          typeof record.messageId === "string" ? record.messageId : undefined,
        source: typeof record.source === "string" ? record.source : undefined,
        toolCalls:
          record.toolCalls &&
          typeof record.toolCalls === "object" &&
          !Array.isArray(record.toolCalls)
            ? (record.toolCalls as Record<string, unknown>)
            : null,
        actionCard:
          record.actionCard &&
          typeof record.actionCard === "object" &&
          !Array.isArray(record.actionCard)
            ? (record.actionCard as PockyActionCard)
            : null,
        actionStatus:
          record.actionStatus === "confirmed" ||
          record.actionStatus === "cancelled" ||
          record.actionStatus === "pending"
            ? record.actionStatus
            : undefined,
        actionError:
          typeof record.actionError === "string"
            ? record.actionError
            : undefined,
        actionReceiptId:
          typeof record.actionReceiptId === "string"
            ? record.actionReceiptId
            : undefined,
        extraActions: parseExtraActions(record.extraActions),
        stopped: record.stopped === true,
        reply: typeof record.reply === "string" ? record.reply : undefined,
        usage:
          record.usage &&
          typeof record.usage === "object" &&
          !Array.isArray(record.usage) &&
          typeof (record.usage as Record<string, unknown>).remaining === "number" &&
          typeof (record.usage as Record<string, unknown>).limit === "number"
            ? {
                remaining: (record.usage as Record<string, number>).remaining,
                limit: (record.usage as Record<string, number>).limit,
                cooldownMs:
                  typeof (record.usage as Record<string, unknown>).cooldownMs === "number"
                    ? ((record.usage as Record<string, number>).cooldownMs ?? 0)
                    : 0,
              }
            : undefined,
      };
    case "error":
      return {
        type: "error",
        reply: typeof record.reply === "string" ? record.reply : undefined,
        error: typeof record.error === "string" ? record.error : undefined,
      };
    default:
      return null;
  }
}

/** Defensive parse of the done event's extra sequential action cards. */
function parseExtraActions(value: unknown): PockyStreamExtraAction[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const extras: PockyStreamExtraAction[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    if (
      typeof record.messageId !== "string" ||
      !record.messageId ||
      !record.actionCard ||
      typeof record.actionCard !== "object" ||
      Array.isArray(record.actionCard)
    ) {
      continue;
    }
    extras.push({
      messageId: record.messageId,
      actionCard: record.actionCard as PockyActionCard,
      reply: typeof record.reply === "string" ? record.reply : "",
      actionStatus:
        record.actionStatus === "confirmed" ||
        record.actionStatus === "cancelled" ||
        record.actionStatus === "pending"
          ? record.actionStatus
          : undefined,
      actionError:
        typeof record.actionError === "string" ? record.actionError : undefined,
      actionReceiptId:
        typeof record.actionReceiptId === "string"
          ? record.actionReceiptId
          : undefined,
    });
  }
  return extras.length > 0 ? extras : undefined;
}

let localIdSeq = 0;

function nextLocalId(): string {
  localIdSeq += 1;
  return `pocky-local-${Date.now()}-${localIdSeq}`;
}

/**
 * Slash commands are composer shortcuts, expanded client-side into the plain
 * phrasing the existing deterministic pipeline already understands - no extra
 * AI call and no new server path. Unknown commands are sent as typed.
 */
const SLASH_COMMANDS: ReadonlyArray<{
  command: string;
  labelKey: PockyTextKey;
  expansion: { id: string; en: string };
  needsText?: boolean;
}> = [
  {
    command: "/saldo",
    labelKey: "slashSaldo",
    expansion: { id: "saldo gue berapa", en: "what's my balance" },
  },
  {
    command: "/budget",
    labelKey: "slashBudget",
    expansion: { id: "sisa budget", en: "budget status" },
  },
  {
    command: "/tagihan",
    labelKey: "slashTagihan",
    expansion: { id: "tagihan jatuh tempo", en: "bills due" },
  },
  {
    command: "/kartu",
    labelKey: "slashKartu",
    expansion: { id: "kartu kredit gue", en: "credit cards" },
  },
  {
    command: "/catat",
    labelKey: "slashCatat",
    expansion: { id: "catat", en: "record" },
    needsText: true,
  },
  {
    command: "/help",
    labelKey: "slashHelp",
    expansion: { id: "help", en: "help" },
  },
];

function expandSlashCommand(
  text: string,
  language: "id" | "en"
): { text: string; slashCommand?: PockySlashCommand } | null {
  if (!text.startsWith("/")) return { text };
  const [rawCommand, ...rest] = text.split(/\s+/);
  const found = SLASH_COMMANDS.find(
    (entry) => entry.command === rawCommand.toLowerCase()
  );
  if (!found) return { text };
  const arg = rest.join(" ").trim();
  if (found.needsText && !arg) return null;
  const base = found.expansion[language];
  const expanded = found.needsText ? `${base} ${arg}` : base;
  const slashCommand =
    !found.needsText &&
    (POCKY_SLASH_COMMANDS as readonly string[]).includes(found.command)
      ? (found.command as PockySlashCommand)
      : undefined;
  return { text: expanded, ...(slashCommand ? { slashCommand } : {}) };
}

/** The message being quoted in the composer; text is already flattened/capped. */
interface ChatQuote {
  messageId: string;
  role: "user" | "assistant";
  text: string;
}

/**
 * Quoted excerpt cap: the server clamps a message to 1000 chars, so 400 keeps
 * most of that budget for the user's own text after the blockquote prefix.
 */
const QUOTE_MAX_CHARS = 400;

/** One-line quote text: newlines flattened to spaces, capped with an ellipsis. */
function buildQuoteText(content: string): string {
  const flattened = content.replace(/\r\n|\r|\n/g, " ").trim();
  return flattened.length > QUOTE_MAX_CHARS
    ? `${flattened.slice(0, QUOTE_MAX_CHARS)}…`
    : flattened;
}

// ---------------------------------------------------------------------------
// Voice input (Web Speech API): minimal local types, the DOM lib has none.
// ---------------------------------------------------------------------------

interface SpeechAlternativeLike {
  transcript: string;
}
interface SpeechResultLike {
  readonly length: number;
  readonly isFinal: boolean;
  [index: number]: SpeechAlternativeLike;
}
interface SpeechResultListLike {
  readonly length: number;
  [index: number]: SpeechResultLike;
}
interface SpeechResultEventLike {
  resultIndex: number;
  results: SpeechResultListLike;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechResultEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

/** Chrome/Edge expose it prefixed; Safari/Firefox (often) do not at all. */
function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const speechWindow = window as Window & {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
}

const subscribeNoop = () => () => {};

function subscribeReducedMotion(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const media = window.matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}

function getReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function getServerReducedMotion(): boolean {
  return false;
}

function getSpeechSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

function getServerSpeechSupported(): boolean {
  return false;
}

/** Web Speech synthesis (TTS) support: browser-only, false on the server. */
function getSpeechOutputSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

function getServerSpeechOutputSupported(): boolean {
  return false;
}

/**
 * Message ids whose reveal already started. A bubble can unmount and remount
 * (history/memory panel toggles, sheet reopen), but the typewriter must only
 * ever play once per message - never on a re-mounted old reply.
 */
const revealStartedIds = new Set<string>();

/**
 * Renders a Pocky reply with the supported markdown-lite (bullets, quotes and
 * bold) as React elements - never HTML. Anything the parser does not recognise
 * stays literal text.
 */
function RichText({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-1">
      {formatPockyReply(text).map((line, index) => {
        if (line.segments.length === 0) {
          return <span key={index} className="h-1" aria-hidden="true" />;
        }
        const content = line.segments.map((segment, segmentIndex) =>
          segment.bold ? (
            <strong key={segmentIndex} className="font-bold">
              {segment.text}
            </strong>
          ) : (
            <span key={segmentIndex}>{segment.text}</span>
          ),
        );
        if (line.kind === "bullet") {
          return (
            <div key={index} className="flex gap-1.5">
              <span className="shrink-0 text-foreground-secondary">•</span>
              <span className="min-w-0 break-words">{content}</span>
            </div>
          );
        }
        if (line.kind === "quote") {
          return (
            <p
              key={index}
              className="break-words border-l-2 border-border pl-2 text-foreground-secondary"
            >
              {content}
            </p>
          );
        }
        return (
          <p key={index} className="break-words">
            {content}
          </p>
        );
      })}
    </div>
  );
}

/**
 * Progressive reveal for a fresh assistant reply (~15ms per chunk). The
 * stored message is never changed - only what is painted is sliced. Flipping
 * `animate` off (next send) or reduced motion shows the full text at once,
 * derived on render instead of synced through an effect.
 */
function RevealedText({
  text,
  animate,
  messageId,
  onGrow,
}: {
  text: string;
  animate: boolean;
  messageId: string;
  /** Called as the reveal paints, so the thread can follow if at the bottom. */
  onGrow?: () => void;
}) {
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotion,
    getServerReducedMotion
  );
  // Captured at mount: a re-render while the reveal is running must not
  // cancel it, but a re-mount after it already played must never replay it.
  const [alreadyRevealed] = useState(() => revealStartedIds.has(messageId));
  const shouldAnimate = animate && !reducedMotion && !alreadyRevealed;
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (!animate) return;
    // Mark it played even when reduced motion skips the paint, so turning
    // the preference off later can never replay an old reply.
    revealStartedIds.add(messageId);
    // The memo only remembers what already played; keep it bounded so a long
    // session cannot grow it forever (Sets iterate in insertion order).
    if (revealStartedIds.size > 200) {
      const oldest = revealStartedIds.values().next().value;
      if (oldest !== undefined) revealStartedIds.delete(oldest);
    }
    if (!shouldAnimate) return;
    const chunk = Math.max(1, Math.ceil(text.length / 120));
    const timer = setInterval(() => {
      setProgress((prev) => {
        const next = Math.min(prev + chunk, text.length);
        if (next >= text.length) clearInterval(timer);
        return next;
      });
    }, 15);
    return () => clearInterval(timer);
  }, [text, animate, shouldAnimate, messageId]);

  // After each revealed chunk is painted, let the thread follow if it may.
  useEffect(() => {
    if (!shouldAnimate) return;
    onGrow?.();
  }, [progress, shouldAnimate, onGrow]);

  return <RichText text={text.slice(0, shouldAnimate ? progress : text.length)} />;
}

/**
 * The real Pocky vector exported from the FigCraft design file
 * (scratch/figcraft-agent/pocky-ghost-v2.figcraft). next/image refuses SVG
 * without dangerouslyAllowSVG, so this is a plain img.
 */
function PockyAvatar({
  src,
  className,
}: {
  src: string;
  className?: string;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      aria-hidden="true"
      className={cn("object-contain", className)}
    />
  );
}

type ActionStatus = "pending" | "confirmed" | "cancelled";

/** Live tool row forwarded by the route while a reply streams (no model call). */
type PockyLiveToolStatus = "started" | "ok" | "error";

interface PockyLiveTool {
  name: string;
  status: PockyLiveToolStatus;
}

/** History is bucketed by the user's calendar day, newest bucket first. */
type HistoryGroup = "today" | "yesterday" | "earlier";
const HISTORY_GROUP_ORDER: HistoryGroup[] = ["today", "yesterday", "earlier"];

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  actionCard?: PockyActionCard | null;
  actionStatus?: ActionStatus;
  /** Undo receipt of a confirmed card (pocky_action_receipts, migration 070). */
  actionReceipt?: PockyActionReceipt | null;
  /** Inline reason a server-side auto-confirm failed (card stays pending). */
  actionError?: string;
  /** A "note" is a quiet system line (e.g. stopped), never a reply bubble. */
  variant?: "normal" | "error" | "rate-limit" | "note";
  /** Tools executed for this reply (name -> { args, ok }); drives the activity row. */
  toolCalls?: Record<string, unknown> | null;
  /** Stored thumbs feedback for this reply (persisted in pocky_feedback). */
  feedback?: PockyFeedback | null;
  /** ISO instant, rendered as the small localized timestamp under the bubble. */
  createdAt?: string;
  /** Local-only: the bubble is still receiving stream deltas. */
  streaming?: boolean;
  /** Local-only: live tool activity of the streaming bubble (bounded to 8). */
  liveTools?: PockyLiveTool[];
  /** Local-only: the generation was stopped, so the reply is incomplete. */
  stopped?: boolean;
}

/** Account/category choices returned by getPockyDraftOptions, inferred once. */
type DraftOptions = Awaited<ReturnType<typeof getPockyDraftOptions>>;

/** Stored action access mode, inferred from its server action. */
type PockyAccessMode = Awaited<ReturnType<typeof getPockyAccessMode>>;

/** The editable fields of a transaction card payload, read defensively. */
interface TransactionDraftValues {
  accountId: string;
  categoryId: string;
  type: "income" | "expense";
  amount: number;
  currency?: string;
  description: string | null;
  transactionDate: string;
}

/** Local editor state: one string per configured field, parsed on Save. */
type DraftFieldValues = Record<string, string>;

/** Which shared control renders a field - never a per-draft-kind JSX branch. */
type DraftFieldControl =
  | "account"
  | "category"
  | "currency"
  | "amount"
  | "decimal"
  | "date"
  | "text"
  | "notes"
  | "select"
  | "number"
  | "readonly";

/** Every i18n key the editor can show (only string entries, not nested objects). */
type PockyTextKey = {
  [K in keyof ReturnType<typeof useLanguage>["t"]["pocky"]]: ReturnType<
    typeof useLanguage
  >["t"]["pocky"][K] extends string
    ? K
    : never;
}[keyof ReturnType<typeof useLanguage>["t"]["pocky"]];
type PockyStrings = ReturnType<typeof useLanguage>["t"]["pocky"];

/** One row of the generic draft editor. */
interface DraftFieldConfig {
  /** Key into the card payload and DraftFieldValues. */
  id: string;
  labelKey: PockyTextKey;
  control: DraftFieldControl;
  maxLength?: number;
  /** Fixed choices for a "select" control. */
  choices?: ReadonlyArray<{ value: string; labelKey: PockyTextKey }>;
  /** Where a "readonly" control looks its display text up. */
  displayFrom?: "debt" | "goal" | "scope" | "account";
}

const RECURRING_FREQUENCY_CHOICES = [
  { value: "daily", labelKey: "editFrequencyDaily" },
  { value: "weekly", labelKey: "editFrequencyWeekly" },
  { value: "monthly", labelKey: "editFrequencyMonthly" },
  { value: "yearly", labelKey: "editFrequencyYearly" },
] as const satisfies ReadonlyArray<{ value: string; labelKey: PockyTextKey }>;

const ACCOUNT_TYPE_CHOICES = [
  { value: "bank", labelKey: "editAccountTypeBank" },
  { value: "cash", labelKey: "editAccountTypeCash" },
  { value: "ewallet", labelKey: "editAccountTypeEwallet" },
  { value: "credit_card", labelKey: "editAccountTypeCreditCard" },
  { value: "investment", labelKey: "editAccountTypeInvestment" },
] as const satisfies ReadonlyArray<{ value: string; labelKey: PockyTextKey }>;

const DEBT_TYPE_CHOICES = [
  { value: "debt", labelKey: "editDebtTypeDebt" },
  { value: "receivable", labelKey: "editDebtTypeReceivable" },
] as const satisfies ReadonlyArray<{ value: string; labelKey: PockyTextKey }>;

const CATEGORY_TYPE_CHOICES = [
  { value: "expense", labelKey: "editTypeExpense" },
  { value: "income", labelKey: "editTypeIncome" },
] as const satisfies ReadonlyArray<{ value: string; labelKey: PockyTextKey }>;

const STOCK_BUY_FIELDS: readonly DraftFieldConfig[] = [
  { id: "ticker", labelKey: "editTicker", control: "text", maxLength: 20 },
  { id: "accountId", labelKey: "editAccount", control: "account" },
  { id: "lots", labelKey: "editLots", control: "number" },
  { id: "netAmount", labelKey: "editAmount", control: "amount" },
  { id: "tradeDate", labelKey: "editTradeDate", control: "date" },
];

/** A sell targets an existing holding: its ticker is fixed, only the trade inputs change. */
const STOCK_SELL_FIELDS: readonly DraftFieldConfig[] = [
  { id: "ticker", labelKey: "editTicker", control: "readonly" },
  { id: "lots", labelKey: "editLots", control: "number" },
  { id: "netAmount", labelKey: "editAmount", control: "amount" },
  { id: "tradeDate", labelKey: "editTradeDate", control: "date" },
];

const CRYPTO_BUY_FIELDS: readonly DraftFieldConfig[] = [
  { id: "symbol", labelKey: "editCryptoSymbol", control: "text", maxLength: 20 },
  { id: "accountId", labelKey: "editAccount", control: "account" },
  { id: "quantity", labelKey: "editQuantity", control: "decimal" },
  { id: "grossAmount", labelKey: "editAmount", control: "amount" },
  { id: "tradeDate", labelKey: "editTradeDate", control: "date" },
];

const CRYPTO_SELL_FIELDS: readonly DraftFieldConfig[] = [
  { id: "symbol", labelKey: "editCryptoSymbol", control: "readonly" },
  { id: "quantity", labelKey: "editQuantity", control: "decimal" },
  { id: "grossAmount", labelKey: "editAmount", control: "amount" },
  { id: "tradeDate", labelKey: "editTradeDate", control: "date" },
];

const ETF_BUY_FIELDS: readonly DraftFieldConfig[] = [
  { id: "ticker", labelKey: "editEtfTicker", control: "text", maxLength: 20 },
  { id: "accountId", labelKey: "editAccount", control: "account" },
  { id: "quantity", labelKey: "editQuantity", control: "decimal" },
  { id: "grossAmount", labelKey: "editAmount", control: "amount" },
  { id: "tradeDate", labelKey: "editTradeDate", control: "date" },
];

const ETF_SELL_FIELDS: readonly DraftFieldConfig[] = [
  { id: "ticker", labelKey: "editEtfTicker", control: "readonly" },
  { id: "quantity", labelKey: "editQuantity", control: "decimal" },
  { id: "grossAmount", labelKey: "editAmount", control: "amount" },
  { id: "tradeDate", labelKey: "editTradeDate", control: "date" },
];

const INVESTMENT_ASSET_FIELDS: readonly DraftFieldConfig[] = [
  { id: "name", labelKey: "editName", control: "text", maxLength: 160 },
  { id: "accountId", labelKey: "editAccount", control: "account" },
  { id: "grossAmount", labelKey: "editAmount", control: "amount" },
  { id: "feeAmount", labelKey: "editInvestmentAssetFee", control: "amount" },
  { id: "eventDate", labelKey: "editTradeDate", control: "date" },
];

const INVESTMENT_ASSET_EVENT_FIELDS: readonly DraftFieldConfig[] = [
  { id: "eventType", labelKey: "editInvestmentAssetEventType", control: "readonly" },
  { id: "accountId", labelKey: "editAccount", control: "account" },
  { id: "grossAmount", labelKey: "editAmount", control: "amount" },
  { id: "quantityDelta", labelKey: "editInvestmentAssetQuantity", control: "decimal" },
  { id: "unitPrice", labelKey: "editInvestmentAssetUnitPrice", control: "amount" },
  { id: "feeAmount", labelKey: "editInvestmentAssetFee", control: "amount" },
  { id: "taxAmount", labelKey: "editInvestmentAssetTax", control: "amount" },
  { id: "eventDate", labelKey: "editTradeDate", control: "date" },
];

const TAG_RULE_FIELD_CHOICES = [
  { value: "description", labelKey: "editTagRuleFieldDescription" },
  { value: "category", labelKey: "editTagRuleFieldCategory" },
  { value: "account", labelKey: "editTagRuleFieldAccount" },
] as const satisfies ReadonlyArray<{ value: string; labelKey: PockyTextKey }>;

const TAG_RULE_FIELD_SELECT: DraftFieldConfig = {
  id: "field",
  labelKey: "editTagRuleField",
  control: "select",
  choices: TAG_RULE_FIELD_CHOICES,
};

const TAG_RULE_TAG_FIELD: DraftFieldConfig = {
  id: "tag",
  labelKey: "editTag",
  control: "text",
  maxLength: 40,
};

/** Category/account rules store the id, so the editor picks from the loaded options. */
const TAG_RULE_DESCRIPTION_FIELDS: readonly DraftFieldConfig[] = [
  TAG_RULE_FIELD_SELECT,
  { id: "value", labelKey: "editTagRuleValue", control: "text", maxLength: 200 },
  TAG_RULE_TAG_FIELD,
];

const TAG_RULE_CATEGORY_FIELDS: readonly DraftFieldConfig[] = [
  TAG_RULE_FIELD_SELECT,
  { id: "value", labelKey: "editTagRuleValue", control: "category" },
  TAG_RULE_TAG_FIELD,
];

const TAG_RULE_ACCOUNT_FIELDS: readonly DraftFieldConfig[] = [
  TAG_RULE_FIELD_SELECT,
  { id: "value", labelKey: "editTagRuleValue", control: "account" },
  TAG_RULE_TAG_FIELD,
];

/** Comma/whitespace separated tag names typed into a draft field, normalized. */
function parseDraftTagInput(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[,\s]+/)) {
    const tag = normalizeTag(part);
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

/** True when any typed token is not a valid tag (it must never be dropped silently). */
function hasInvalidTagToken(text: string): boolean {
  return text
    .split(/[,\s]+/)
    .filter(Boolean)
    .some((part) => !normalizeTag(part));
}

const TAG_MERGE_FIELDS: readonly DraftFieldConfig[] = [
  { id: "sourceTags", labelKey: "editTagSources", control: "text", maxLength: 400 },
  { id: "targetTag", labelKey: "editTagTarget", control: "text", maxLength: 40 },
];

const TAG_REMOVE_FIELDS: readonly DraftFieldConfig[] = [
  { id: "tag", labelKey: "editTag", control: "text", maxLength: 40 },
];

/**
 * Delete and toggle cards are read-only: the target is fixed (its id stays
 * hidden in the payload) and the editor only shows what will happen.
 */
const DELETE_ENTITY_FIELDS: readonly DraftFieldConfig[] = [
  { id: "name", labelKey: "editName", control: "readonly" },
];

const TOGGLE_ENTITY_FIELDS: readonly DraftFieldConfig[] = [
  { id: "name", labelKey: "editName", control: "readonly" },
  { id: "statusLabel", labelKey: "editStatus", control: "readonly" },
];

const DEPOSIT_ROLLOVER_CAPITALIZE_CHOICES = [
  { value: "false", labelKey: "editRolloverCapitalizeNo" },
  { value: "true", labelKey: "editRolloverCapitalizeYes" },
] as const satisfies ReadonlyArray<{ value: string; labelKey: PockyTextKey }>;

const STOCK_TRADE_UPDATE_FIELDS: readonly DraftFieldConfig[] = [
  { id: "ticker", labelKey: "editTicker", control: "text", maxLength: 20 },
  { id: "lots", labelKey: "editLots", control: "number" },
  { id: "netAmount", labelKey: "editAmount", control: "amount" },
  { id: "tradeDate", labelKey: "editTradeDate", control: "date" },
  { id: "notes", labelKey: "editNotes", control: "notes", maxLength: 500 },
];

const CRYPTO_TRADE_UPDATE_FIELDS: readonly DraftFieldConfig[] = [
  { id: "quantity", labelKey: "editQuantity", control: "decimal" },
  { id: "grossAmount", labelKey: "editAmount", control: "amount" },
  { id: "feeAmount", labelKey: "editInvestmentAssetFee", control: "amount" },
  { id: "tradeDate", labelKey: "editTradeDate", control: "date" },
  { id: "notes", labelKey: "editNotes", control: "notes", maxLength: 500 },
];

const ETF_TRADE_UPDATE_FIELDS: readonly DraftFieldConfig[] = [
  { id: "quantity", labelKey: "editQuantity", control: "decimal" },
  { id: "pricePerUnit", labelKey: "editAssetPrice", control: "amount" },
  { id: "feeAmount", labelKey: "editInvestmentAssetFee", control: "amount" },
  { id: "tradeDate", labelKey: "editTradeDate", control: "date" },
  { id: "notes", labelKey: "editNotes", control: "notes", maxLength: 500 },
];

const DEPOSIT_ROLLOVER_FIELDS: readonly DraftFieldConfig[] = [
  { id: "newStartDate", labelKey: "editRolloverStartDate", control: "date" },
  { id: "newMaturityDate", labelKey: "editRolloverMaturityDate", control: "date" },
  { id: "newInterestRate", labelKey: "editRolloverInterestRate", control: "decimal" },
  { id: "newTaxRate", labelKey: "editRolloverTaxRate", control: "decimal" },
  {
    id: "capitalizeInterest",
    labelKey: "editRolloverCapitalize",
    control: "select",
    choices: DEPOSIT_ROLLOVER_CAPITALIZE_CHOICES,
  },
  { id: "grossAmount", labelKey: "editAmount", control: "amount" },
  { id: "taxAmount", labelKey: "editInvestmentAssetTax", control: "amount" },
  { id: "notes", labelKey: "editNotes", control: "notes", maxLength: 500 },
];

/** The same editor for every draft kind - only this config differs. */
const DRAFT_FIELDS: Record<PockyActionCard["kind"], readonly DraftFieldConfig[]> = {
  transaction: [
    { id: "accountId", labelKey: "editAccount", control: "account" },
    { id: "categoryId", labelKey: "editCategory", control: "category" },
    { id: "amount", labelKey: "editAmount", control: "amount" },
    { id: "transactionDate", labelKey: "editDate", control: "date" },
    { id: "description", labelKey: "editDescription", control: "text", maxLength: 500 },
  ],
  budget: [
    { id: "categoryId", labelKey: "editCategory", control: "category" },
    { id: "amount", labelKey: "editAmount", control: "amount" },
    { id: "periodStartDate", labelKey: "editPeriod", control: "date" },
  ],
  goal: [
    { id: "name", labelKey: "editName", control: "text", maxLength: 255 },
    { id: "targetAmount", labelKey: "editTarget", control: "amount" },
    { id: "currency", labelKey: "editCurrency", control: "currency" },
    { id: "targetDate", labelKey: "editTargetDate", control: "date" },
    { id: "notes", labelKey: "editNotes", control: "notes", maxLength: 500 },
  ],
  recurring: [
    { id: "name", labelKey: "editName", control: "text", maxLength: 255 },
    { id: "accountId", labelKey: "editAccount", control: "account" },
    { id: "categoryId", labelKey: "editCategory", control: "category" },
    { id: "amount", labelKey: "editAmount", control: "amount" },
    {
      id: "frequency",
      labelKey: "editFrequency",
      control: "select",
      choices: RECURRING_FREQUENCY_CHOICES,
    },
    { id: "nextDueDate", labelKey: "editNextDue", control: "date" },
  ],
  debtPayment: [
    { id: "debtId", labelKey: "editDebt", control: "readonly", displayFrom: "debt" },
    { id: "amount", labelKey: "editAmount", control: "amount" },
    { id: "accountId", labelKey: "editAccount", control: "account" },
    { id: "paymentDate", labelKey: "editPaymentDate", control: "date" },
  ],
  account: [
    { id: "name", labelKey: "editName", control: "text", maxLength: 255 },
    { id: "type", labelKey: "editAccountType", control: "select", choices: ACCOUNT_TYPE_CHOICES },
    { id: "currency", labelKey: "editCurrency", control: "currency" },
    { id: "initialBalance", labelKey: "editInitialBalance", control: "amount" },
  ],
  debt: [
    { id: "counterpartyName", labelKey: "editCounterparty", control: "text", maxLength: 255 },
    { id: "type", labelKey: "editDebtType", control: "select", choices: DEBT_TYPE_CHOICES },
    { id: "amount", labelKey: "editAmount", control: "amount" },
    { id: "currency", labelKey: "editCurrency", control: "currency" },
    { id: "dueDate", labelKey: "editDate", control: "date" },
    { id: "notes", labelKey: "editNotes", control: "notes", maxLength: 500 },
  ],
  transfer: [
    { id: "fromAccountId", labelKey: "editFromAccount", control: "account" },
    { id: "toAccountId", labelKey: "editToAccount", control: "account" },
    { id: "amount", labelKey: "editAmount", control: "amount" },
    { id: "transferDate", labelKey: "editDate", control: "date" },
  ],
  investmentCashTransfer: [
    { id: "fromAccountId", labelKey: "editFromAccount", control: "account" },
    { id: "toAccountId", labelKey: "editToAccount", control: "account" },
    { id: "grossAmount", labelKey: "editAmount", control: "amount" },
    { id: "transferDate", labelKey: "editDate", control: "date" },
  ],
  goalDeposit: [
    { id: "goalId", labelKey: "editGoal", control: "readonly", displayFrom: "goal" },
    { id: "amount", labelKey: "editAmount", control: "amount" },
    { id: "accountId", labelKey: "editAccount", control: "account" },
    { id: "depositDate", labelKey: "editDepositDate", control: "date" },
  ],
  category: [
    { id: "name", labelKey: "editName", control: "text", maxLength: 120 },
    {
      id: "type",
      labelKey: "editCategoryType",
      control: "select",
      choices: CATEGORY_TYPE_CHOICES,
    },
    { id: "icon", labelKey: "editIcon", control: "text", maxLength: 100 },
  ],
  refreshPrices: [
    { id: "scope", labelKey: "editPriceScope", control: "readonly", displayFrom: "scope" },
  ],
  // A delete card has no editable values: the target is fixed and shown
  // read-only (its id stays hidden in the payload).
  transactionDelete: [
    { id: "description", labelKey: "editDescription", control: "readonly" },
    { id: "amount", labelKey: "editAmount", control: "readonly" },
    { id: "transactionDate", labelKey: "editDate", control: "readonly" },
    { id: "accountId", labelKey: "editAccount", control: "readonly", displayFrom: "account" },
  ],
  // The changed values stay editable; the target's account is context only
  // (the row id is fixed and lives in the payload).
  transactionUpdate: [
    { id: "amount", labelKey: "editAmount", control: "amount" },
    { id: "description", labelKey: "editDescription", control: "text", maxLength: 500 },
    { id: "accountId", labelKey: "editAccount", control: "readonly", displayFrom: "account" },
  ],
  // Same rule as transactionUpdate: only the fields the card can change are
  // editable; the target row id is fixed and lives in the payload.
  accountUpdate: [
    { id: "name", labelKey: "editName", control: "text", maxLength: 50 },
    { id: "type", labelKey: "editAccountType", control: "select", choices: ACCOUNT_TYPE_CHOICES },
    { id: "icon", labelKey: "editIcon", control: "text", maxLength: 100 },
  ],
  categoryUpdate: [
    { id: "name", labelKey: "editName", control: "text", maxLength: 255 },
    { id: "icon", labelKey: "editIcon", control: "text", maxLength: 100 },
  ],
  goalUpdate: [
    { id: "name", labelKey: "editName", control: "text", maxLength: 255 },
    { id: "targetAmount", labelKey: "editTarget", control: "amount" },
    { id: "targetDate", labelKey: "editTargetDate", control: "date" },
  ],
  debtUpdate: [
    { id: "counterpartyName", labelKey: "editCounterparty", control: "text", maxLength: 255 },
    { id: "dueDate", labelKey: "editDate", control: "date" },
    { id: "notes", labelKey: "editNotes", control: "notes", maxLength: 500 },
  ],
  stockTrade: STOCK_BUY_FIELDS,
  cryptoTrade: CRYPTO_BUY_FIELDS,
  cryptoSwap: [
    { id: "accountId", labelKey: "editAccount", control: "account" },
    { id: "sourceSymbol", labelKey: "editCryptoSymbol", control: "text", maxLength: 20 },
    { id: "destinationSymbol", labelKey: "editCryptoSymbol", control: "text", maxLength: 20 },
    { id: "sourceQuantity", labelKey: "editQuantity", control: "amount" },
    { id: "destinationQuantity", labelKey: "editQuantity", control: "amount" },
    { id: "quoteAmount", labelKey: "editAmount", control: "amount" },
    { id: "tradeDate", labelKey: "editTradeDate", control: "date" },
    { id: "notes", labelKey: "editNotes", control: "notes", maxLength: 500 },
  ],
  cryptoSwapUpdate: [
    { id: "accountId", labelKey: "editAccount", control: "account" },
    { id: "sourceSymbol", labelKey: "editCryptoSymbol", control: "text", maxLength: 20 },
    { id: "destinationSymbol", labelKey: "editCryptoSymbol", control: "text", maxLength: 20 },
    { id: "sourceQuantity", labelKey: "editQuantity", control: "amount" },
    { id: "destinationQuantity", labelKey: "editQuantity", control: "amount" },
    { id: "quoteAmount", labelKey: "editAmount", control: "amount" },
    { id: "tradeDate", labelKey: "editTradeDate", control: "date" },
    { id: "notes", labelKey: "editNotes", control: "notes", maxLength: 500 },
  ],
  etfTrade: ETF_BUY_FIELDS,
  stockTradeUpdate: STOCK_TRADE_UPDATE_FIELDS,
  cryptoTradeUpdate: CRYPTO_TRADE_UPDATE_FIELDS,
  etfTradeUpdate: ETF_TRADE_UPDATE_FIELDS,
  investmentAsset: INVESTMENT_ASSET_FIELDS,
  investmentAssetEvent: INVESTMENT_ASSET_EVENT_FIELDS,
  investmentAssetEventUpdate: INVESTMENT_ASSET_EVENT_FIELDS,
  investmentAssetEventDelete: DELETE_ENTITY_FIELDS,
  depositRollover: DEPOSIT_ROLLOVER_FIELDS,
  legacyInvestmentIncome: [
    { id: "symbol", labelKey: "editInvestmentAssetName", control: "readonly" },
    { id: "accountId", labelKey: "editAccount", control: "account" },
    { id: "amount", labelKey: "editAmount", control: "amount" },
    { id: "feeAmount", labelKey: "editInvestmentAssetFee", control: "amount" },
    { id: "incomeDate", labelKey: "editTradeDate", control: "date" },
  ],
  legacyInvestmentIncomeDelete: DELETE_ENTITY_FIELDS,
  tagRule: TAG_RULE_DESCRIPTION_FIELDS,
  tagMerge: TAG_MERGE_FIELDS,
  tagRemove: TAG_REMOVE_FIELDS,
  pinnedTemplate: [
    { id: "name", labelKey: "editTemplateName", control: "text", maxLength: 255 },
    { id: "summary", labelKey: "editTemplateSummary", control: "readonly" },
  ],
  pinnedTemplateDelete: DELETE_ENTITY_FIELDS,
  tagRuleDelete: DELETE_ENTITY_FIELDS,
  budgetDelete: DELETE_ENTITY_FIELDS,
  recurringDelete: DELETE_ENTITY_FIELDS,
  transferDelete: DELETE_ENTITY_FIELDS,
  investmentCashTransferDelete: DELETE_ENTITY_FIELDS,
  goalDelete: DELETE_ENTITY_FIELDS,
  goalDepositDelete: DELETE_ENTITY_FIELDS,
  accountDelete: DELETE_ENTITY_FIELDS,
  categoryDelete: DELETE_ENTITY_FIELDS,
  debtDelete: DELETE_ENTITY_FIELDS,
  debtPaymentDelete: DELETE_ENTITY_FIELDS,
  stockTradeDelete: DELETE_ENTITY_FIELDS,
  cryptoTradeDelete: DELETE_ENTITY_FIELDS,
  cryptoSwapDelete: DELETE_ENTITY_FIELDS,
  etfTradeDelete: DELETE_ENTITY_FIELDS,
  tagRuleToggle: TOGGLE_ENTITY_FIELDS,
  recurringPause: TOGGLE_ENTITY_FIELDS,
};

/**
 * Challenge goals share the goal kind but swap the target/deadline fields for
 * the schedule inputs: the form derives target and deadline from the schedule,
 * so the editor does the same instead of letting them drift.
 */
const GOAL_CHALLENGE_FIELDS: readonly DraftFieldConfig[] = [
  { id: "name", labelKey: "editName", control: "text", maxLength: 255 },
  { id: "currency", labelKey: "editCurrency", control: "currency" },
  {
    id: "challengeFrequency",
    labelKey: "challengeFrequency",
    control: "select",
    choices: [
      { value: "weekly", labelKey: "challengeFrequencyWeekly" },
      { value: "daily", labelKey: "challengeFrequencyDaily" },
    ],
  },
  { id: "challengeStartAmount", labelKey: "challengeStartAmount", control: "amount" },
  { id: "challengeStepAmount", labelKey: "challengeStepAmount", control: "amount" },
  { id: "challengePeriods", labelKey: "challengePeriods", control: "number" },
  { id: "challengeStartDate", labelKey: "challengeStartDate", control: "date" },
  { id: "notes", labelKey: "editNotes", control: "notes", maxLength: 500 },
];

/** The editor switches field sets with the card's mode; every other kind is fixed. */
function draftFieldsFor(
  kind: PockyActionCard["kind"],
  values: DraftFieldValues,
): readonly DraftFieldConfig[] {
  if (kind === "goal" && values.goalMode === "challenge") return GOAL_CHALLENGE_FIELDS;
  if (kind === "stockTrade") return values.side === "sell" ? STOCK_SELL_FIELDS : STOCK_BUY_FIELDS;
  if (kind === "cryptoTrade") return values.side === "sell" ? CRYPTO_SELL_FIELDS : CRYPTO_BUY_FIELDS;
  if (kind === "etfTrade") return values.side === "sell" ? ETF_SELL_FIELDS : ETF_BUY_FIELDS;
  if (kind === "tagRule") {
    if (values.field === "category") return TAG_RULE_CATEGORY_FIELDS;
    if (values.field === "account") return TAG_RULE_ACCOUNT_FIELDS;
    return TAG_RULE_DESCRIPTION_FIELDS;
  }
  return DRAFT_FIELDS[kind];
}

/** A 3-letter payload currency, normalized; anything else is ignored. */
function readDraftCurrency(value: unknown): string | undefined {
  return typeof value === "string" && /^[A-Za-z]{3}$/.test(value)
    ? value.toUpperCase()
    : undefined;
}

/** A finite payload amount as an editable input string. */
function readAmountString(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

function readTransactionDraft(
  payload: Record<string, unknown>
): TransactionDraftValues {
  const currency =
    typeof payload.currency === "string" &&
    /^[A-Za-z]{3}$/.test(payload.currency)
      ? payload.currency.toUpperCase()
      : undefined;
  return {
    accountId: typeof payload.accountId === "string" ? payload.accountId : "",
    categoryId: typeof payload.categoryId === "string" ? payload.categoryId : "",
    type: payload.type === "income" ? "income" : "expense",
    amount:
      typeof payload.amount === "number" && Number.isFinite(payload.amount)
        ? payload.amount
        : 0,
    ...(currency ? { currency } : {}),
    description:
      typeof payload.description === "string" ? payload.description : null,
    transactionDate:
      typeof payload.transactionDate === "string"
        ? payload.transactionDate
        : "",
  };
}

/** Real calendar date in YYYY-MM-DD (rejects 2026-02-31). */
function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** A challenge config from a card payload, or null when it is incomplete. */
function readGoalChallengeConfig(value: unknown): GoalChallengeConfig | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const frequency =
    record.frequency === "weekly" || record.frequency === "daily"
      ? record.frequency
      : null;
  const startAmount =
    typeof record.startAmount === "number" && Number.isFinite(record.startAmount)
      ? record.startAmount
      : null;
  const stepAmount =
    typeof record.stepAmount === "number" && Number.isFinite(record.stepAmount)
      ? record.stepAmount
      : null;
  const periods =
    typeof record.periods === "number" && Number.isInteger(record.periods)
      ? record.periods
      : null;
  if (!frequency || startAmount === null || stepAmount === null || periods === null) {
    return null;
  }
  return { frequency, startAmount, stepAmount, periods };
}

/** The challenge schedule currently typed into the editor, or null if invalid. */
function readChallengeConfigFromValues(
  values: DraftFieldValues
): GoalChallengeConfig | null {
  const frequency =
    values.challengeFrequency === "daily"
      ? "daily"
      : values.challengeFrequency === "weekly"
        ? "weekly"
        : null;
  const startAmount = Number(values.challengeStartAmount);
  const stepAmount = Number(values.challengeStepAmount);
  const periods = Number(values.challengePeriods);
  if (!frequency || !Number.isFinite(startAmount) || !Number.isFinite(stepAmount)) {
    return null;
  }
  if (!Number.isInteger(periods) || periods < 1) return null;
  const lastAmount = startAmount + (periods - 1) * stepAmount;
  if (!(startAmount > 0) || !(lastAmount > 0)) return null;
  if (frequency === "weekly" && periods > 260) return null;
  return { frequency, startAmount, stepAmount, periods };
}

/** `date` + N calendar days, in UTC so DST can never shift a date-only value. */
function addDaysToDateString(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-${String(
    next.getUTCDate()
  ).padStart(2, "0")}`;
}

/** Challenge deadline: start date + every period (mirrors the goal form). */
function deriveChallengeEndDate(
  startDate: string,
  config: GoalChallengeConfig
): string | null {
  if (!isValidDateString(startDate)) return null;
  const periodDays = config.frequency === "weekly" ? 7 : 1;
  return addDaysToDateString(startDate, config.periods * periodDays);
}

/** Localized frequency label for a recurring draft. */
function recurringFrequencyLabel(
  value: string,
  strings: PockyStrings
): string {
  switch (value) {
    case "daily":
      return strings.editFrequencyDaily;
    case "weekly":
      return strings.editFrequencyWeekly;
    case "yearly":
      return strings.editFrequencyYearly;
    default:
      return strings.editFrequencyMonthly;
  }
}

interface PockyChatSheetProps {
  isOpen: boolean;
  onClose: () => void;
  /** Prefilled composer text (e.g. the question behind a signal bubble). */
  initialPrompt?: string;
  /** Page/entity the chat was opened from, sent with the chat request. */
  pageContext?: PockyPageContext;
}

/** Initial editor values, read defensively from the card payload. */
function readDraftFieldValues(
  card: PockyActionCard,
  timeZone: string
): DraftFieldValues {
  const payload = card.payload;
  switch (card.kind) {
    case "transaction": {
      const draft = readTransactionDraft(payload);
      return {
        accountId: draft.accountId,
        categoryId: draft.categoryId,
        amount: draft.amount > 0 ? String(draft.amount) : "",
        transactionDate: isValidDateString(draft.transactionDate)
          ? draft.transactionDate
          : getTodayDateStringInTimeZone(timeZone),
        description: draft.description ?? "",
      };
    }
    case "budget":
      return {
        categoryId:
          typeof payload.categoryId === "string" ? payload.categoryId : "",
        amount: readAmountString(payload.amount),
        periodStartDate:
          typeof payload.periodStartDate === "string" &&
          isValidDateString(payload.periodStartDate)
            ? payload.periodStartDate
            : `${getTodayDateStringInTimeZone(timeZone).slice(0, 7)}-01`,
      };
    case "goal": {
      const challengeConfig = readGoalChallengeConfig(payload.challengeConfig);
      const currency = readDraftCurrency(payload.currency) ?? DEFAULT_CURRENCY;
      // Seed the challenge inputs from the stored schedule, or from the form's
      // default preset so switching modes always shows a valid starting point.
      const preset = challengeConfig ?? challengePresetConfig("weekly52Up", currency);
      return {
        name: typeof payload.name === "string" ? payload.name : "",
        targetAmount: readAmountString(payload.targetAmount),
        currency,
        targetDate:
          typeof payload.targetDate === "string" &&
          isValidDateString(payload.targetDate)
            ? payload.targetDate
            : "",
        notes: typeof payload.notes === "string" ? payload.notes : "",
        goalMode: challengeConfig ? "challenge" : "regular",
        challengeFrequency: preset.frequency,
        challengeStartAmount: String(preset.startAmount),
        challengeStepAmount: String(preset.stepAmount),
        challengePeriods: String(preset.periods),
        challengeStartDate:
          typeof payload.challengeStartDate === "string" &&
          isValidDateString(payload.challengeStartDate)
            ? payload.challengeStartDate
            : getTodayDateStringInTimeZone(timeZone),
      };
    }
    case "recurring":
      return {
        name: typeof payload.name === "string" ? payload.name : "",
        accountId: typeof payload.accountId === "string" ? payload.accountId : "",
        categoryId: typeof payload.categoryId === "string" ? payload.categoryId : "",
        amount: readAmountString(payload.amount),
        frequency:
          typeof payload.frequency === "string" ? payload.frequency : "monthly",
        nextDueDate:
          typeof payload.nextDueDate === "string" &&
          isValidDateString(payload.nextDueDate)
            ? payload.nextDueDate
            : getTodayDateStringInTimeZone(timeZone),
      };
    case "debtPayment":
      return {
        debtId: typeof payload.debtId === "string" ? payload.debtId : "",
        amount: readAmountString(payload.amount),
        accountId: typeof payload.accountId === "string" ? payload.accountId : "",
        paymentDate:
          typeof payload.paymentDate === "string" &&
          isValidDateString(payload.paymentDate)
            ? payload.paymentDate
            : getTodayDateStringInTimeZone(timeZone),
      };
    case "account":
      return {
        name: typeof payload.name === "string" ? payload.name : "",
        type: typeof payload.type === "string" ? payload.type : "bank",
        currency: readDraftCurrency(payload.currency) ?? DEFAULT_CURRENCY,
        initialBalance: readAmountString(payload.initialBalance),
      };
    case "debt":
      return {
        counterpartyName:
          typeof payload.counterpartyName === "string" ? payload.counterpartyName : "",
        type: payload.type === "receivable" ? "receivable" : "debt",
        amount: readAmountString(payload.initialAmount),
        currency: readDraftCurrency(payload.currency) ?? DEFAULT_CURRENCY,
        dueDate:
          typeof payload.dueDate === "string" && isValidDateString(payload.dueDate)
            ? payload.dueDate
            : "",
        notes: typeof payload.notes === "string" ? payload.notes : "",
      };
    case "transfer":
      return {
        fromAccountId:
          typeof payload.fromAccountId === "string" ? payload.fromAccountId : "",
        toAccountId: typeof payload.toAccountId === "string" ? payload.toAccountId : "",
        amount: readAmountString(payload.amount),
        transferDate:
          typeof payload.transferDate === "string" &&
          isValidDateString(payload.transferDate)
            ? payload.transferDate
            : getTodayDateStringInTimeZone(timeZone),
      };
    case "investmentCashTransfer":
      return {
        fromAccountId:
          typeof payload.fromAccountId === "string" ? payload.fromAccountId : "",
        toAccountId: typeof payload.toAccountId === "string" ? payload.toAccountId : "",
        grossAmount: readAmountString(payload.grossAmount),
        transferDate:
          typeof payload.transferDate === "string" &&
          isValidDateString(payload.transferDate)
            ? payload.transferDate
            : getTodayDateStringInTimeZone(timeZone),
      };
    case "goalDeposit":
      return {
        goalId: typeof payload.goalId === "string" ? payload.goalId : "",
        amount: readAmountString(payload.amount),
        accountId: typeof payload.accountId === "string" ? payload.accountId : "",
        depositDate:
          typeof payload.depositDate === "string" &&
          isValidDateString(payload.depositDate)
            ? payload.depositDate
            : getTodayDateStringInTimeZone(timeZone),
      };
    case "category":
      return {
        name: typeof payload.name === "string" ? payload.name : "",
        type: payload.type === "income" ? "income" : "expense",
        icon: typeof payload.icon === "string" && payload.icon ? payload.icon : "Tag",
      };
    case "refreshPrices":
      return {
        scope: typeof payload.scope === "string" ? payload.scope : "assets",
      };
    case "transactionDelete":
      return {
        // Kept in the values (never rendered) so Save can re-check the target.
        transactionId: typeof payload.transactionId === "string" ? payload.transactionId : "",
        description: typeof payload.description === "string" ? payload.description : "",
        amount: readAmountString(payload.amount),
        transactionDate:
          typeof payload.transactionDate === "string" ? payload.transactionDate : "",
        accountId: typeof payload.accountId === "string" ? payload.accountId : "",
      };
    case "transactionUpdate":
      return {
        // Kept in the values (never rendered) so Save can re-check the target.
        transactionId: typeof payload.transactionId === "string" ? payload.transactionId : "",
        amount: readAmountString(payload.amount),
        description: typeof payload.description === "string" ? payload.description : "",
        accountId: typeof payload.accountId === "string" ? payload.accountId : "",
      };
    case "accountUpdate":
      return {
        accountId: typeof payload.accountId === "string" ? payload.accountId : "",
        name: typeof payload.name === "string" ? payload.name : "",
        type: typeof payload.type === "string" ? payload.type : "bank",
        icon: typeof payload.icon === "string" ? payload.icon : "",
      };
    case "categoryUpdate":
      return {
        categoryId: typeof payload.categoryId === "string" ? payload.categoryId : "",
        name: typeof payload.name === "string" ? payload.name : "",
        icon: typeof payload.icon === "string" ? payload.icon : "Tag",
      };
    case "goalUpdate":
      return {
        goalId: typeof payload.goalId === "string" ? payload.goalId : "",
        name: typeof payload.name === "string" ? payload.name : "",
        targetAmount: readAmountString(payload.targetAmount),
        targetDate:
          typeof payload.targetDate === "string" && isValidDateString(payload.targetDate)
            ? payload.targetDate
            : "",
      };
    case "debtUpdate":
      return {
        debtId: typeof payload.debtId === "string" ? payload.debtId : "",
        counterpartyName:
          typeof payload.counterpartyName === "string" ? payload.counterpartyName : "",
        dueDate: typeof payload.dueDate === "string" ? payload.dueDate : "",
        notes: typeof payload.notes === "string" ? payload.notes : "",
      };
    case "stockTrade":
      return {
        side: payload.side === "sell" ? "sell" : "buy",
        ticker: typeof payload.ticker === "string" ? payload.ticker : "",
        accountId: typeof payload.accountId === "string" ? payload.accountId : "",
        lots: typeof payload.lots === "number" ? String(payload.lots) : "",
        netAmount: readAmountString(payload.netAmount),
        tradeDate:
          typeof payload.tradeDate === "string" && isValidDateString(payload.tradeDate)
            ? payload.tradeDate
            : getTodayDateStringInTimeZone(timeZone),
      };
    case "cryptoTrade":
      return {
        side: payload.side === "sell" ? "sell" : "buy",
        symbol: typeof payload.symbol === "string" ? payload.symbol : "",
        accountId: typeof payload.accountId === "string" ? payload.accountId : "",
        quantity:
          typeof payload.quantity === "number" ? String(payload.quantity) : "",
        grossAmount: readAmountString(payload.grossAmount),
        tradeDate:
          typeof payload.tradeDate === "string" && isValidDateString(payload.tradeDate)
            ? payload.tradeDate
            : getTodayDateStringInTimeZone(timeZone),
      };
    case "etfTrade":
      return {
        side: payload.side === "sell" ? "sell" : "buy",
        ticker: typeof payload.ticker === "string" ? payload.ticker : "",
        accountId: typeof payload.accountId === "string" ? payload.accountId : "",
        quantity:
          typeof payload.quantity === "number" ? String(payload.quantity) : "",
        grossAmount: readAmountString(payload.grossAmount),
        tradeDate:
          typeof payload.tradeDate === "string" && isValidDateString(payload.tradeDate)
            ? payload.tradeDate
            : getTodayDateStringInTimeZone(timeZone),
      };
    case "stockTradeUpdate":
      return {
        ticker: typeof payload.ticker === "string" ? payload.ticker : "",
        lots: typeof payload.lots === "number" ? String(payload.lots) : "",
        netAmount: readAmountString(payload.netAmount),
        tradeDate:
          typeof payload.tradeDate === "string" && isValidDateString(payload.tradeDate)
            ? payload.tradeDate
            : "",
        notes: typeof payload.notes === "string" ? payload.notes : "",
      };
    case "cryptoTradeUpdate":
      return {
        quantity: typeof payload.quantity === "number" ? String(payload.quantity) : "",
        grossAmount: readAmountString(payload.grossAmount),
        feeAmount: readAmountString(payload.feeAmount),
        tradeDate:
          typeof payload.tradeDate === "string" && isValidDateString(payload.tradeDate)
            ? payload.tradeDate
            : "",
        notes: typeof payload.notes === "string" ? payload.notes : "",
      };
    case "etfTradeUpdate":
      return {
        quantity: typeof payload.quantity === "number" ? String(payload.quantity) : "",
        pricePerUnit: readAmountString(payload.pricePerUnit),
        feeAmount: readAmountString(payload.feeAmount),
        tradeDate:
          typeof payload.tradeDate === "string" && isValidDateString(payload.tradeDate)
            ? payload.tradeDate
            : "",
        notes: typeof payload.notes === "string" ? payload.notes : "",
      };
    case "depositRollover":
      return {
        newStartDate:
          typeof payload.newStartDate === "string" && isValidDateString(payload.newStartDate)
            ? payload.newStartDate
            : getTodayDateStringInTimeZone(timeZone),
        newMaturityDate:
          typeof payload.newMaturityDate === "string" && isValidDateString(payload.newMaturityDate)
            ? payload.newMaturityDate
            : getTodayDateStringInTimeZone(timeZone),
        newInterestRate:
          typeof payload.newInterestRate === "number" ? String(payload.newInterestRate) : "",
        newTaxRate: typeof payload.newTaxRate === "number" ? String(payload.newTaxRate) : "",
        capitalizeInterest: payload.capitalizeInterest === true ? "true" : "false",
        grossAmount: readAmountString(payload.grossAmount),
        taxAmount: readAmountString(payload.taxAmount),
        notes: typeof payload.notes === "string" ? payload.notes : "",
      };
    case "investmentAsset":
      return {
        name: typeof payload.name === "string" ? payload.name : "",
        accountId: typeof payload.accountId === "string" ? payload.accountId : "",
        grossAmount: readAmountString(payload.grossAmount),
        feeAmount: readAmountString(payload.feeAmount),
        eventDate:
          typeof payload.eventDate === "string" && isValidDateString(payload.eventDate)
            ? payload.eventDate
            : getTodayDateStringInTimeZone(timeZone),
        skipCashImpact: payload.skipCashImpact === true ? "true" : "false",
      };
    case "investmentAssetEvent":
    case "investmentAssetEventUpdate":
      return {
        eventType:
          payload.eventType === "buy" ||
          payload.eventType === "sell" ||
          payload.eventType === "income" ||
          payload.eventType === "revalue"
            ? payload.eventType
            : "buy",
        accountId: typeof payload.accountId === "string" ? payload.accountId : "",
        grossAmount: readAmountString(payload.grossAmount),
        quantityDelta: readAmountString(payload.quantityDelta),
        unitPrice: readAmountString(payload.unitPrice),
        feeAmount: readAmountString(payload.feeAmount),
        taxAmount: readAmountString(payload.taxAmount),
        eventDate:
          typeof payload.eventDate === "string" && isValidDateString(payload.eventDate)
            ? payload.eventDate
            : getTodayDateStringInTimeZone(timeZone),
        skipCashImpact: payload.skipCashImpact === true ? "true" : "false",
      };
    case "legacyInvestmentIncome":
      return {
        symbol: typeof payload.symbol === "string" ? payload.symbol : "",
        accountId: typeof payload.accountId === "string" ? payload.accountId : "",
        amount: readAmountString(payload.amount),
        feeAmount: readAmountString(payload.feeAmount),
        incomeDate:
          typeof payload.incomeDate === "string" && isValidDateString(payload.incomeDate)
            ? payload.incomeDate
            : getTodayDateStringInTimeZone(timeZone),
      };
    case "tagRule": {
      const field =
        payload.field === "category" || payload.field === "account"
          ? payload.field
          : "description";
      return {
        field,
        value: typeof payload.value === "string" ? payload.value : "",
        tag:
          Array.isArray(payload.tags) && typeof payload.tags[0] === "string"
            ? payload.tags[0]
            : "",
      };
    }
    case "tagMerge": {
      const sourceTags = Array.isArray(payload.sourceTags)
        ? payload.sourceTags.filter((tag): tag is string => typeof tag === "string")
        : [];
      return {
        sourceTags: sourceTags.join(", "),
        targetTag: typeof payload.targetTag === "string" ? payload.targetTag : "",
      };
    }
    case "tagRemove":
      return { tag: typeof payload.tag === "string" ? payload.tag : "" };
    case "pinnedTemplate": {
      const draft = readTransactionDraft(payload);
      return {
        name: typeof payload.name === "string" ? payload.name : "",
        summary: card.description ?? "",
        // Carried (not rendered) so Save can re-check the underlying
        // transaction fields the pin payload was built from.
        accountId: draft.accountId,
        categoryId: draft.categoryId,
        amount: draft.amount > 0 ? String(draft.amount) : "",
      };
    }
    case "pinnedTemplateDelete":
    case "tagRuleDelete":
    case "budgetDelete":
    case "recurringDelete":
    case "transferDelete":
    case "investmentCashTransferDelete":
    case "goalDelete":
    case "goalDepositDelete":
    case "accountDelete":
    case "categoryDelete":
    case "debtDelete":
    case "debtPaymentDelete":
    case "stockTradeDelete":
    case "investmentAssetEventDelete":
    case "legacyInvestmentIncomeDelete":
    case "cryptoTradeDelete":
    case "cryptoSwapDelete":
    case "etfTradeDelete":
      return {
        // Kept in the values (never rendered) so Save can re-check the target.
        targetId: typeof payload.targetId === "string" ? payload.targetId : "",
        name: typeof payload.name === "string" ? payload.name : "",
      };
    case "tagRuleToggle":
    case "recurringPause":
      return {
        targetId: typeof payload.targetId === "string" ? payload.targetId : "",
        name: typeof payload.name === "string" ? payload.name : "",
        statusLabel: typeof payload.statusLabel === "string" ? payload.statusLabel : "",
        isActive: payload.isActive === true ? "true" : "false",
      };
    case "cryptoSwap":
    case "cryptoSwapUpdate":
      return {
        accountId: typeof payload.accountId === "string" ? payload.accountId : "",
        sourceSymbol: typeof payload.sourceSymbol === "string" ? payload.sourceSymbol : "",
        destinationSymbol: typeof payload.destinationSymbol === "string" ? payload.destinationSymbol : "",
        sourceQuantity: payload.sourceQuantity != null ? String(payload.sourceQuantity) : "",
        destinationQuantity: payload.destinationQuantity != null ? String(payload.destinationQuantity) : "",
        quoteAmount: payload.quoteAmount != null ? String(payload.quoteAmount) : "",
        tradeDate: isValidDateString(String(payload.tradeDate || "")) ? String(payload.tradeDate) : getTodayDateStringInTimeZone(timeZone),
        notes: typeof payload.notes === "string" ? payload.notes : "",
      };
  }
}

/** Currency shown on an amount input (the account owns it for transactions). */
function resolveAmountCurrency(
  card: PockyActionCard,
  values: DraftFieldValues,
  options: DraftOptions | null
): string | undefined {
  switch (card.kind) {
    case "transaction":
      return (
        options?.accounts.find((item) => item.id === values.accountId)
          ?.currency ?? readTransactionDraft(card.payload).currency
      );
    case "budget":
      return readDraftCurrency(card.payload.currency);
    case "goal":
      return values.currency || readDraftCurrency(card.payload.currency);
    case "recurring":
      return (
        options?.accounts.find((item) => item.id === values.accountId)?.currency ??
        readDraftCurrency(card.payload.currency)
      );
    case "debtPayment": {
      const account = options?.accounts.find(
        (item) => item.id === values.accountId
      );
      const debt = options?.debts.find((item) => item.id === values.debtId);
      return account?.currency ?? (debt?.currency || undefined);
    }
    case "account":
    case "debt":
      return values.currency || readDraftCurrency(card.payload.currency);
    case "transfer":
      return options?.accounts.find((item) => item.id === values.fromAccountId)
        ?.currency;
    case "investmentCashTransfer":
      return options?.accounts.find((item) => item.id === values.fromAccountId)
        ?.currency;
    case "goalDeposit":
      return (
        options?.accounts.find((item) => item.id === values.accountId)?.currency ??
        readDraftCurrency(card.payload.currency)
      );
    case "stockTrade":
      return (
        readDraftCurrency(card.payload.currency) ??
        options?.accounts.find((item) => item.id === values.accountId)?.currency
      );
    case "cryptoTrade":
    case "etfTrade":
      return (
        readDraftCurrency(card.payload.currency) ??
        options?.accounts.find((item) => item.id === values.accountId)?.currency
      );
    case "investmentAsset":
      return (
        readDraftCurrency(card.payload.currency) ??
        options?.accounts.find((item) => item.id === values.accountId)?.currency
      );
    case "investmentAssetEvent":
    case "investmentAssetEventUpdate":
      return options?.accounts.find((item) => item.id === values.accountId)?.currency;
    case "stockTradeUpdate":
    case "cryptoTradeUpdate":
    case "etfTradeUpdate":
    case "depositRollover":
      return readDraftCurrency(card.payload.currency);
    case "legacyInvestmentIncome":
      return (
        readDraftCurrency(card.payload.currency) ??
        options?.accounts.find((item) => item.id === values.accountId)?.currency
      );
    case "category":
    case "categoryUpdate":
    case "accountUpdate":
    case "debtUpdate":
    case "refreshPrices":
    case "tagRule":
    case "tagMerge":
    case "tagRemove":
      return undefined;
    case "goalUpdate":
      return readDraftCurrency(card.payload.currency);
    case "transactionDelete":
      return options?.accounts.find((item) => item.id === values.accountId)?.currency;
    case "transactionUpdate":
      return options?.accounts.find((item) => item.id === values.accountId)?.currency;
    case "pinnedTemplateDelete":
    case "tagRuleDelete":
    case "budgetDelete":
    case "recurringDelete":
    case "transferDelete":
    case "investmentCashTransferDelete":
    case "goalDelete":
    case "goalDepositDelete":
    case "accountDelete":
    case "categoryDelete":
    case "debtDelete":
    case "debtPaymentDelete":
    case "stockTradeDelete":
    case "investmentAssetEventDelete":
    case "legacyInvestmentIncomeDelete":
    case "cryptoTradeDelete":
    case "cryptoSwapDelete":
    case "etfTradeDelete":
    case "tagRuleToggle":
    case "recurringPause":
      return undefined;
    case "cryptoSwap":
    case "cryptoSwapUpdate":
      return (
        options?.accounts.find((item) => item.id === values.accountId)?.currency ??
        readDraftCurrency(card.payload.currency ?? card.payload.quoteCurrency)
      );
    case "pinnedTemplate":
      return (
        options?.accounts.find((item) => item.id === values.accountId)?.currency ??
        readDraftCurrency(card.payload.currency)
      );
  }
}

/** Save-time validation shared by every kind; returns the i18n key to show. */
function validateDraftFieldValues(
  kind: PockyActionCard["kind"],
  values: DraftFieldValues
): PockyTextKey | null {
  if (kind === "goal" && values.goalMode === "challenge") {
    if (!values.name.trim() || !values.currency) return "editMissingFields";
    if (!isValidDateString(values.challengeStartDate)) return "editInvalidDate";
    const startAmount = Number(values.challengeStartAmount);
    const stepAmount = Number(values.challengeStepAmount);
    const periods = Number(values.challengePeriods);
    if (!Number.isFinite(startAmount) || !(startAmount > 0) || !Number.isFinite(stepAmount)) {
      return "editInvalidAmount";
    }
    const frequency = values.challengeFrequency === "daily" ? "daily" : "weekly";
    if (!Number.isInteger(periods) || periods < 1 || (frequency === "weekly" && periods > 260)) {
      return "editInvalidPeriods";
    }
    if (!(startAmount + (periods - 1) * stepAmount > 0)) return "editInvalidStep";
    return null;
  }

  if (kind === "account") {
    if (!values.name.trim()) return "editMissingFields";
    const balance = Number(values.initialBalance);
    if (!Number.isFinite(balance) || balance < 0) return "editInvalidAmount";
    return null;
  }

  if (kind === "category") {
    if (!values.name.trim()) return "editMissingFields";
    if (values.type !== "income" && values.type !== "expense") return "editMissingFields";
    return null;
  }

  if (kind === "accountUpdate") {
    if (!values.name.trim()) return "editMissingFields";
    if (!ACCOUNT_TYPE_CHOICES.some((choice) => choice.value === values.type)) {
      return "editMissingFields";
    }
    return null;
  }

  if (kind === "categoryUpdate") {
    if (!values.name.trim()) return "editMissingFields";
    return null;
  }

  if (kind === "goalUpdate") {
    if (!values.name.trim()) return "editMissingFields";
    const target = Number(values.targetAmount);
    if (!Number.isFinite(target) || target <= 0) return "editInvalidAmount";
    if (!isValidDateString(values.targetDate)) return "editInvalidDate";
    return null;
  }

  if (kind === "debtUpdate") {
    if (!values.counterpartyName.trim()) return "editMissingFields";
    if (values.dueDate && !isValidDateString(values.dueDate)) return "editInvalidDate";
    return null;
  }

  // A price refresh has nothing to validate: the scope is read-only.
  if (kind === "refreshPrices") return null;

  // A delete card is read-only: only the hidden target id must be present.
  if (kind === "transactionDelete") {
    return values.transactionId ? null : "editMissingFields";
  }

  // Same rule for the snapshot-restored delete/toggle cards.
  if (
    kind === "pinnedTemplateDelete" ||
    kind === "tagRuleDelete" ||
    kind === "budgetDelete" ||
    kind === "recurringDelete" ||
    kind === "transferDelete" ||
    kind === "investmentCashTransferDelete" ||
    kind === "goalDelete" ||
    kind === "goalDepositDelete" ||
    kind === "accountDelete" ||
    kind === "categoryDelete" ||
    kind === "debtDelete" ||
    kind === "debtPaymentDelete" ||
    kind === "stockTradeDelete" ||
    kind === "cryptoTradeDelete" ||
    kind === "etfTradeDelete" ||
    kind === "investmentAssetEventDelete" ||
    kind === "legacyInvestmentIncomeDelete" ||
    kind === "tagRuleToggle" ||
    kind === "recurringPause"
  ) {
    return values.targetId ? null : "editMissingFields";
  }

  if (kind === "stockTrade") {
    if (!values.ticker.trim()) return "editMissingFields";
    if (values.side === "buy" && !values.accountId) return "editMissingFields";
    const lots = Number(values.lots);
    if (!Number.isFinite(lots) || lots <= 0) return "editInvalidAmount";
    const netAmount = Number(values.netAmount);
    if (!Number.isFinite(netAmount) || netAmount <= 0) return "editInvalidAmount";
    if (!isValidDateString(values.tradeDate)) return "editInvalidDate";
    return null;
  }

  if (kind === "cryptoTrade" || kind === "etfTrade") {
    const asset = kind === "cryptoTrade" ? values.symbol : values.ticker;
    if (!asset.trim()) return "editMissingFields";
    if (values.side === "buy" && !values.accountId) return "editMissingFields";
    const quantity = Number(values.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) return "editInvalidAmount";
    const grossAmount = Number(values.grossAmount);
    if (!Number.isFinite(grossAmount) || grossAmount <= 0) return "editInvalidAmount";
    if (!isValidDateString(values.tradeDate)) return "editInvalidDate";
    return null;
  }

  if (kind === "investmentAsset") {
    if (!values.name.trim()) return "editMissingFields";
    const grossAmount = Number(values.grossAmount);
    if (!Number.isFinite(grossAmount) || grossAmount <= 0) return "editInvalidAmount";
    const feeAmount = values.feeAmount === "" ? 0 : Number(values.feeAmount);
    if (!Number.isFinite(feeAmount) || feeAmount < 0) return "editInvalidAmount";
    if (!isValidDateString(values.eventDate)) return "editInvalidDate";
    const skip = values.skipCashImpact === "true";
    if (!skip && !values.accountId) return "editMissingFields";
    return null;
  }

  if (kind === "investmentAssetEvent" || kind === "investmentAssetEventUpdate") {
    if (!isValidDateString(values.eventDate)) return "editInvalidDate";
    const eventType = values.eventType;
    const grossAmount = values.grossAmount === "" ? NaN : Number(values.grossAmount);
    const quantityDelta = values.quantityDelta === "" ? NaN : Number(values.quantityDelta);
    const unitPrice = values.unitPrice === "" ? NaN : Number(values.unitPrice);
    const feeAmount = values.feeAmount === "" ? 0 : Number(values.feeAmount);
    const taxAmount = values.taxAmount === "" ? 0 : Number(values.taxAmount);
    if (!Number.isFinite(feeAmount) || feeAmount < 0) return "editInvalidAmount";
    if (!Number.isFinite(taxAmount) || taxAmount < 0) return "editInvalidAmount";
    if (eventType === "buy" || eventType === "sell" || eventType === "income") {
      if (!Number.isFinite(grossAmount) || grossAmount <= 0) return "editInvalidAmount";
    }
    if (eventType === "revalue") {
      const hasGross = Number.isFinite(grossAmount) && grossAmount > 0;
      const hasPrice = Number.isFinite(unitPrice) && unitPrice > 0;
      if (!hasGross && !hasPrice) return "editInvalidAmount";
    }
    if (eventType === "buy" && values.quantityDelta !== "") {
      if (!Number.isFinite(quantityDelta) || quantityDelta <= 0) return "editInvalidAmount";
    }
    if (eventType === "sell" && values.quantityDelta !== "") {
      if (!Number.isFinite(quantityDelta) || quantityDelta <= 0) return "editInvalidAmount";
    }
    const skip = eventType === "revalue" ? true : values.skipCashImpact === "true";
    if (!skip && eventType !== "revalue" && !values.accountId) return "editMissingFields";
    return null;
  }

  if (kind === "stockTradeUpdate") {
    const netAmount = Number(values.netAmount);
    if (!Number.isFinite(netAmount) || netAmount <= 0) return "editInvalidAmount";
    if (values.lots !== "") {
      const lots = Number(values.lots);
      if (!Number.isFinite(lots) || lots <= 0) return "editInvalidAmount";
    }
    if (values.tradeDate && !isValidDateString(values.tradeDate)) return "editInvalidDate";
    return null;
  }

  if (kind === "cryptoTradeUpdate") {
    const quantity = Number(values.quantity);
    const grossAmount = Number(values.grossAmount);
    const feeAmount = values.feeAmount === "" ? 0 : Number(values.feeAmount);
    if (!Number.isFinite(quantity) || quantity <= 0) return "editInvalidAmount";
    if (!Number.isFinite(grossAmount) || grossAmount <= 0) return "editInvalidAmount";
    if (!Number.isFinite(feeAmount) || feeAmount < 0) return "editInvalidAmount";
    if (values.tradeDate && !isValidDateString(values.tradeDate)) return "editInvalidDate";
    return null;
  }

  if (kind === "etfTradeUpdate") {
    const quantity = Number(values.quantity);
    const pricePerUnit = Number(values.pricePerUnit);
    const feeAmount = values.feeAmount === "" ? 0 : Number(values.feeAmount);
    if (!Number.isFinite(quantity) || quantity <= 0) return "editInvalidAmount";
    if (!Number.isFinite(pricePerUnit) || pricePerUnit <= 0) return "editInvalidAmount";
    if (!Number.isFinite(feeAmount) || feeAmount < 0) return "editInvalidAmount";
    if (values.tradeDate && !isValidDateString(values.tradeDate)) return "editInvalidDate";
    return null;
  }

  if (kind === "depositRollover") {
    if (!isValidDateString(values.newStartDate) || !isValidDateString(values.newMaturityDate)) {
      return "editInvalidDate";
    }
    if (values.newMaturityDate <= values.newStartDate) return "editInvalidDate";
    if (values.newInterestRate !== "") {
      const rate = Number(values.newInterestRate);
      if (!Number.isFinite(rate) || rate < 0 || rate > 1000) return "editInvalidAmount";
    }
    if (values.newTaxRate !== "") {
      const taxRate = Number(values.newTaxRate);
      if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) return "editInvalidAmount";
    }
    if (values.grossAmount !== "") {
      const gross = Number(values.grossAmount);
      if (!Number.isFinite(gross) || gross < 0) return "editInvalidAmount";
    }
    if (values.taxAmount !== "") {
      const tax = Number(values.taxAmount);
      if (!Number.isFinite(tax) || tax < 0) return "editInvalidAmount";
    }
    return null;
  }

  if (kind === "legacyInvestmentIncome") {
    if (!isValidDateString(values.incomeDate)) return "editInvalidDate";
    const amount = Number(values.amount);
    const feeAmount = values.feeAmount === "" ? 0 : Number(values.feeAmount);
    if (!Number.isFinite(amount) || amount <= 0) return "editInvalidAmount";
    if (!Number.isFinite(feeAmount) || feeAmount < 0) return "editInvalidAmount";
    return null;
  }

  if (kind === "tagRule") {
    if (!values.field) return "editMissingFields";
    if (!values.value.trim()) return "editMissingFields";
    if (!normalizeTag(values.tag)) return "editInvalidTag";
    return null;
  }

  if (kind === "tagMerge") {
    const sources = parseDraftTagInput(values.sourceTags);
    if (sources.length === 0) return "editMissingFields";
    if (hasInvalidTagToken(values.sourceTags)) return "editInvalidTag";
    const target = normalizeTag(values.targetTag);
    if (!target) return "editInvalidTag";
    if (sources.every((tag) => tag === target)) return "editTagSameTarget";
    return null;
  }

  if (kind === "tagRemove") {
    if (!values.tag.trim()) return "editMissingFields";
    if (!normalizeTag(values.tag)) return "editInvalidTag";
    return null;
  }

  if (kind === "pinnedTemplate") {
    if (!values.name.trim()) return "editMissingFields";
    // The transaction fields are read-only here, but a stale card must still
    // not be pinned: the same checks the transaction draft relies on.
    if (!values.accountId || !values.categoryId) return "editMissingFields";
    const amount = Number(values.amount);
    if (!Number.isFinite(amount) || amount <= 0) return "editInvalidAmount";
    return null;
  }

  if (kind === "investmentCashTransfer") {
    if (!values.fromAccountId || !values.toAccountId) return "editMissingFields";
    if (values.fromAccountId === values.toAccountId) return "editSameAccount";
    const grossAmount = Number(values.grossAmount);
    if (!Number.isFinite(grossAmount) || grossAmount <= 0) return "editInvalidAmount";
    if (!isValidDateString(values.transferDate)) return "editInvalidDate";
    return null;
  }

  const amount = Number(kind === "goal" ? values.targetAmount : values.amount);
  if (!Number.isFinite(amount) || amount <= 0) return "editInvalidAmount";
  switch (kind) {
    case "transaction":
      if (!values.accountId || !values.categoryId) return "editMissingFields";
      if (!isValidDateString(values.transactionDate)) return "editInvalidDate";
      return null;
    case "transactionUpdate":
      // The hidden target id must survive an edit; amount is checked above.
      return values.transactionId ? null : "editMissingFields";
    case "budget":
      if (!values.categoryId) return "editMissingFields";
      if (!isValidDateString(values.periodStartDate)) return "editInvalidDate";
      return null;
    case "goal":
      if (!values.name.trim() || !values.currency) return "editMissingFields";
      if (!isValidDateString(values.targetDate)) return "editInvalidDate";
      return null;
    case "recurring":
      if (!values.name.trim() || !values.accountId) return "editMissingFields";
      if (!isValidDateString(values.nextDueDate)) return "editInvalidDate";
      return null;
    case "debtPayment":
      if (!values.debtId || !values.accountId) return "editMissingFields";
      if (!isValidDateString(values.paymentDate)) return "editInvalidDate";
      return null;
    case "debt":
      if (!values.counterpartyName.trim()) return "editMissingFields";
      if (values.dueDate && !isValidDateString(values.dueDate)) return "editInvalidDate";
      return null;
    case "transfer":
      if (!values.fromAccountId || !values.toAccountId) return "editMissingFields";
      if (values.fromAccountId === values.toAccountId) return "editSameAccount";
      if (!isValidDateString(values.transferDate)) return "editInvalidDate";
      return null;
    case "goalDeposit":
      if (!values.goalId || !values.accountId) return "editMissingFields";
      if (!isValidDateString(values.depositDate)) return "editInvalidDate";
      return null;
    case "cryptoSwap":
    case "cryptoSwapUpdate":
      if (!values.accountId || !values.sourceSymbol.trim() || !values.destinationSymbol.trim()) return "editMissingFields";
      if ((Number(values.sourceQuantity) || 0) <= 0 || (Number(values.destinationQuantity) || 0) <= 0 || (Number(values.quoteAmount) || 0) <= 0) return "editInvalidAmount";
      if (!isValidDateString(values.tradeDate)) return "editInvalidDate";
      return null;
    case "cryptoSwapDelete":
      return null;
  }
}

/** The payload patch Confirm will send - only the edited fields change. */
function buildDraftPayload(
  card: PockyActionCard,
  values: DraftFieldValues,
  options: DraftOptions | null
): Record<string, unknown> {
  const payload = card.payload;
  switch (card.kind) {
    case "transaction": {
      const current = readTransactionDraft(payload);
      const currency =
        options?.accounts.find((item) => item.id === values.accountId)
          ?.currency ?? current.currency;
      return {
        ...payload,
        accountId: values.accountId,
        categoryId: values.categoryId,
        amount: Number(values.amount),
        ...(currency ? { currency } : {}),
        description: values.description.trim() || null,
        transactionDate: values.transactionDate,
      };
    }
    case "budget": {
      const currency = readDraftCurrency(payload.currency);
      return {
        ...payload,
        categoryId: values.categoryId,
        amount: Number(values.amount),
        ...(currency ? { currency } : {}),
        periodStartDate: values.periodStartDate,
      };
    }
    case "goal": {
      const base = {
        ...payload,
        name: values.name.trim(),
        currency: values.currency,
        notes: values.notes.trim() || null,
      };
      if (values.goalMode === "challenge") {
        const config = readChallengeConfigFromValues(values);
        const targetDate = config
          ? deriveChallengeEndDate(values.challengeStartDate, config)
          : null;
        if (!config || !targetDate) return payload;
        return {
          ...base,
          targetAmount: roundMoney(challengeTotal(config), values.currency),
          targetDate,
          challengeConfig: config,
          challengePreset: classifyChallengePattern(config),
          challengeStartDate: values.challengeStartDate,
        };
      }
      const next: Record<string, unknown> = {
        ...base,
        targetAmount: Number(values.targetAmount),
        targetDate: values.targetDate,
      };
      // Switching back to a regular goal must drop the challenge payload.
      delete next.challengeConfig;
      delete next.challengePreset;
      delete next.challengeStartDate;
      return next;
    }
    case "recurring": {
      const account = options?.accounts.find((item) => item.id === values.accountId);
      return {
        ...payload,
        name: values.name.trim(),
        accountId: values.accountId,
        categoryId: values.categoryId || null,
        amount: Number(values.amount),
        ...(account?.currency ? { currency: account.currency } : {}),
        frequency: values.frequency,
        nextDueDate: values.nextDueDate,
      };
    }
    case "debtPayment":
      return {
        ...payload,
        debtId: values.debtId,
        amount: Number(values.amount),
        accountId: values.accountId,
        paymentDate: values.paymentDate,
      };
    case "account":
      return {
        ...payload,
        name: values.name.trim(),
        type: values.type,
        currency: values.currency,
        initialBalance: Number(values.initialBalance),
      };
    case "debt":
      return {
        ...payload,
        type: values.type === "receivable" ? "receivable" : "debt",
        counterpartyName: values.counterpartyName.trim(),
        initialAmount: Number(values.amount),
        currency: values.currency,
        dueDate: values.dueDate || null,
        notes: values.notes.trim() || null,
      };
    case "transfer":
      return {
        ...payload,
        fromAccountId: values.fromAccountId,
        toAccountId: values.toAccountId,
        amount: Number(values.amount),
        transferDate: values.transferDate,
        transferDateLocal: values.transferDate,
      };
    case "investmentCashTransfer":
      return {
        ...payload,
        fromAccountId: values.fromAccountId,
        toAccountId: values.toAccountId,
        grossAmount: Number(values.grossAmount),
        transferDate: values.transferDate,
      };
    case "goalDeposit":
      return {
        ...payload,
        goalId: values.goalId,
        accountId: values.accountId,
        amount: Number(values.amount),
        depositDate: values.depositDate,
      };
    case "category":
      return {
        ...payload,
        name: values.name.trim(),
        type: values.type === "income" ? "income" : "expense",
        icon: values.icon.trim() || "Tag",
      };
    case "refreshPrices":
      return { ...payload, scope: values.scope || "assets" };
    case "transactionDelete":
      // Nothing editable: the target and its details stay exactly as drafted.
      return { ...payload };
    case "transactionUpdate":
      // Only the two supported changes are re-applied; the target id and the
      // display context stay exactly as drafted.
      return {
        ...payload,
        amount: Number(values.amount),
        description: values.description.trim() || null,
      };
    case "accountUpdate":
      return {
        ...payload,
        name: values.name.trim(),
        type: values.type,
        icon: values.icon.trim() || null,
      };
    case "categoryUpdate":
      return {
        ...payload,
        name: values.name.trim(),
        icon: values.icon.trim() || "Tag",
      };
    case "goalUpdate":
      return {
        ...payload,
        name: values.name.trim(),
        targetAmount: Number(values.targetAmount),
        targetDate: values.targetDate,
      };
    case "debtUpdate":
      return {
        ...payload,
        counterpartyName: values.counterpartyName.trim(),
        dueDate: values.dueDate || null,
        notes: values.notes.trim() || null,
      };
    case "stockTrade": {
      const lots = Number(values.lots);
      const shares = Math.round(lots * 100);
      const netAmount = Number(values.netAmount);
      return {
        ...payload,
        ticker: values.ticker.trim().toUpperCase(),
        ...(values.side === "buy" ? { accountId: values.accountId } : {}),
        lots,
        netAmount,
        shares,
        pricePerShare: shares > 0 ? netAmount / shares : 0,
        tradeDate: values.tradeDate,
      };
    }
    case "cryptoTrade": {
      const quantity = Number(values.quantity);
      const grossAmount = Number(values.grossAmount);
      return {
        ...payload,
        symbol: values.symbol.trim().toUpperCase(),
        ...(values.side === "buy" ? { accountId: values.accountId } : {}),
        quantity,
        grossAmount,
        pricePerUnit: quantity > 0 ? grossAmount / quantity : 0,
        tradeDate: values.tradeDate,
      };
    }
    case "etfTrade": {
      const quantity = Number(values.quantity);
      const grossAmount = Number(values.grossAmount);
      return {
        ...payload,
        ticker: values.ticker.trim().toUpperCase(),
        quantity,
        grossAmount,
        pricePerUnit: quantity > 0 ? grossAmount / quantity : 0,
        tradeDate: values.tradeDate,
      };
    }
    case "stockTradeUpdate": {
      const ticker = values.ticker.trim().toUpperCase();
      const lots = values.lots === "" ? undefined : Number(values.lots);
      const netAmount = Number(values.netAmount);
      return {
        ...payload,
        ...(ticker ? { ticker } : {}),
        ...(lots !== undefined && Number.isFinite(lots) ? { lots } : {}),
        netAmount,
        ...(values.tradeDate ? { tradeDate: values.tradeDate } : {}),
        notes: values.notes.trim() || null,
      };
    }
    case "cryptoTradeUpdate": {
      const quantity = Number(values.quantity);
      const grossAmount = Number(values.grossAmount);
      const feeAmount = values.feeAmount === "" ? undefined : Number(values.feeAmount);
      return {
        ...payload,
        quantity,
        grossAmount,
        pricePerUnit: quantity > 0 ? grossAmount / quantity : payload.pricePerUnit,
        ...(feeAmount !== undefined && Number.isFinite(feeAmount) ? { feeAmount } : {}),
        ...(values.tradeDate ? { tradeDate: values.tradeDate } : {}),
        notes: values.notes.trim() || null,
      };
    }
    case "etfTradeUpdate": {
      const quantity = Number(values.quantity);
      const pricePerUnit = Number(values.pricePerUnit);
      const feeAmount = values.feeAmount === "" ? undefined : Number(values.feeAmount);
      return {
        ...payload,
        quantity,
        pricePerUnit,
        ...(feeAmount !== undefined && Number.isFinite(feeAmount) ? { feeAmount } : {}),
        ...(values.tradeDate ? { tradeDate: values.tradeDate } : {}),
        notes: values.notes.trim() || null,
      };
    }
    case "depositRollover": {
      const capitalize = values.capitalizeInterest === "true";
      const newInterestRate =
        values.newInterestRate === "" ? undefined : Number(values.newInterestRate);
      const newTaxRate = values.newTaxRate === "" ? undefined : Number(values.newTaxRate);
      const grossAmount = values.grossAmount === "" ? undefined : Number(values.grossAmount);
      const taxAmount = values.taxAmount === "" ? undefined : Number(values.taxAmount);
      return {
        ...payload,
        newStartDate: values.newStartDate,
        newMaturityDate: values.newMaturityDate,
        eventDate: values.newStartDate,
        capitalizeInterest: capitalize,
        ...(newInterestRate !== undefined && Number.isFinite(newInterestRate)
          ? { newInterestRate }
          : {}),
        ...(newTaxRate !== undefined && Number.isFinite(newTaxRate) ? { newTaxRate } : {}),
        ...(grossAmount !== undefined && Number.isFinite(grossAmount) ? { grossAmount } : {}),
        ...(taxAmount !== undefined && Number.isFinite(taxAmount) ? { taxAmount } : {}),
        notes: values.notes.trim() || null,
      };
    }
    case "investmentAsset": {
      const grossAmount = Number(values.grossAmount);
      const feeAmount = values.feeAmount === "" ? 0 : Number(values.feeAmount);
      const skip = payload.skipCashImpact === true;
      return {
        ...payload,
        name: values.name.trim(),
        accountId: skip ? null : values.accountId || null,
        grossAmount,
        feeAmount,
        eventDate: values.eventDate,
      };
    }
    case "investmentAssetEvent":
    case "investmentAssetEventUpdate": {
      const grossAmount = values.grossAmount === "" ? undefined : Number(values.grossAmount);
      const quantityDelta = values.quantityDelta === "" ? undefined : Number(values.quantityDelta);
      const unitPrice = values.unitPrice === "" ? undefined : Number(values.unitPrice);
      const feeAmount = values.feeAmount === "" ? 0 : Number(values.feeAmount);
      const taxAmount = values.taxAmount === "" ? 0 : Number(values.taxAmount);
      const eventType = String(values.eventType || payload.eventType || "buy");
      const skip = eventType === "revalue" ? true : payload.skipCashImpact === true;
      return {
        ...payload,
        accountId: skip ? null : values.accountId || null,
        ...(grossAmount !== undefined ? { grossAmount } : {}),
        ...(quantityDelta !== undefined ? { quantityDelta } : {}),
        ...(unitPrice !== undefined ? { unitPrice } : {}),
        feeAmount,
        taxAmount,
        eventDate: values.eventDate,
      };
    }
    case "legacyInvestmentIncome": {
      const amount = Number(values.amount);
      const feeAmount = values.feeAmount === "" ? 0 : Number(values.feeAmount);
      return {
        ...payload,
        accountId: payload.skipCashImpact === true ? null : values.accountId || null,
        amount: Number.isFinite(amount) ? amount : payload.amount,
        feeAmount: Number.isFinite(feeAmount) ? feeAmount : 0,
        incomeDate: values.incomeDate,
      };
    }
    case "tagRule": {
      const tag = normalizeTag(values.tag);
      return {
        ...payload,
        field: values.field,
        operator: values.field === "description" ? "contains" : "equals",
        value: values.value.trim(),
        tags: tag ? [tag] : [],
      };
    }
    case "tagMerge": {
      const target = normalizeTag(values.targetTag);
      return {
        ...payload,
        sourceTags: parseDraftTagInput(values.sourceTags),
        targetTag: target ?? values.targetTag.trim(),
      };
    }
    case "tagRemove": {
      const tag = normalizeTag(values.tag);
      return { ...payload, tag: tag ?? values.tag.trim() };
    }
    case "pinnedTemplate":
      return { ...payload, name: values.name.trim() };
    case "pinnedTemplateDelete":
    case "tagRuleDelete":
    case "budgetDelete":
    case "recurringDelete":
    case "transferDelete":
    case "investmentCashTransferDelete":
    case "goalDelete":
    case "goalDepositDelete":
    case "accountDelete":
    case "categoryDelete":
    case "debtDelete":
    case "debtPaymentDelete":
    case "stockTradeDelete":
    case "investmentAssetEventDelete":
    case "cryptoSwap":
    case "cryptoSwapUpdate": {
      const sourceSymbol = values.sourceSymbol.trim().toUpperCase();
      const destinationSymbol = values.destinationSymbol.trim().toUpperCase();
      const sourceQuantity = Number(values.sourceQuantity) || 0;
      const destinationQuantity = Number(values.destinationQuantity) || 0;
      return {
        ...payload,
        accountId: values.accountId,
        sourceSymbol,
        destinationSymbol,
        sourceQuantity,
        destinationQuantity,
        executionRate: sourceQuantity > 0 ? destinationQuantity / sourceQuantity : Number(payload.executionRate) || 0,
        quoteAmount: Number(values.quoteAmount) || 0,
        tradeDate: values.tradeDate,
        notes: values.notes.trim() || null,
      };
    }
    case "legacyInvestmentIncomeDelete":
    case "cryptoTradeDelete":
    case "cryptoSwapDelete":
    case "etfTradeDelete":
    case "tagRuleToggle":
    case "recurringPause":
      // Read-only: the target and its labels stay exactly as drafted.
      return { ...payload };
  }
}

/** Rebuild the card description/details from the saved values. */
function buildDraftSummary(
  card: PockyActionCard,
  values: DraftFieldValues,
  options: DraftOptions | null,
  strings: PockyStrings
): {
  title?: string;
  description: string;
  details: Array<{ label: string; value: string }>;
} {
  switch (card.kind) {
    case "transaction": {
      const current = readTransactionDraft(card.payload);
      const account = options?.accounts.find(
        (item) => item.id === values.accountId
      );
      const category = options?.categories.find(
        (item) => item.id === values.categoryId
      );
      const currency = account?.currency ?? current.currency;
      const amount = Number(values.amount);
      const amountLabel = currency
        ? formatCurrency(amount, currency)
        : String(amount);
      const typeLabel =
        current.type === "income"
          ? strings.editTypeIncome
          : strings.editTypeExpense;
      const description =
        values.description.trim() || strings.editNoDescription;
      return {
        description: `${typeLabel} ${amountLabel} - ${description}`,
        details: [
          { label: strings.editAccount, value: account?.name ?? "-" },
          { label: strings.editCategory, value: category?.name ?? "-" },
          { label: strings.editDate, value: values.transactionDate },
        ],
      };
    }
    case "budget": {
      const category = options?.categories.find(
        (item) => item.id === values.categoryId
      );
      const currency = readDraftCurrency(card.payload.currency);
      const amount = Number(values.amount);
      const amountLabel = currency
        ? formatCurrency(amount, currency)
        : String(amount);
      return {
        title: strings.budgetActionTitle,
        description: `${category?.name ?? "-"} - ${amountLabel}`,
        details: [
          { label: strings.editCategory, value: category?.name ?? "-" },
          { label: strings.editPeriod, value: values.periodStartDate },
        ],
      };
    }
    case "goal": {
      const currency = values.currency || DEFAULT_CURRENCY;
      const notes = values.notes.trim();
      if (values.goalMode === "challenge") {
        const config = readChallengeConfigFromValues(values);
        const target = config
          ? roundMoney(challengeTotal(config), currency)
          : Number(values.targetAmount);
        const targetLabel = formatCurrency(target, currency);
        const endDate =
          config && isValidDateString(values.challengeStartDate)
            ? deriveChallengeEndDate(values.challengeStartDate, config)
            : values.targetDate;
        return {
          title: strings.goalActionTitle,
          description: `${values.name.trim() || "-"} - ${targetLabel}`,
          details: [
            {
              label: strings.challengeFrequency,
              value:
                values.challengeFrequency === "daily"
                  ? strings.challengeFrequencyDaily
                  : strings.challengeFrequencyWeekly,
            },
            { label: strings.editTarget, value: targetLabel },
            { label: strings.editTargetDate, value: endDate ?? "-" },
            ...(notes ? [{ label: strings.editNotes, value: notes }] : []),
          ],
        };
      }
      const amountLabel = formatCurrency(
        Number(values.targetAmount),
        currency
      );
      return {
        title: strings.goalActionTitle,
        description: `${values.name.trim() || "-"} - ${amountLabel}`,
        details: [
          { label: strings.editTarget, value: amountLabel },
          { label: strings.editCurrency, value: currency },
          { label: strings.editTargetDate, value: values.targetDate },
          ...(notes ? [{ label: strings.editNotes, value: notes }] : []),
        ],
      };
    }
    case "recurring": {
      const account = options?.accounts.find(
        (item) => item.id === values.accountId
      );
      const category = options?.categories.find(
        (item) => item.id === values.categoryId
      );
      const currency =
        account?.currency ?? readDraftCurrency(card.payload.currency);
      const amount = Number(values.amount);
      const amountLabel = currency
        ? formatCurrency(amount, currency)
        : String(amount);
      return {
        title: strings.recurringActionTitle,
        description: `${values.name.trim() || "-"} - ${amountLabel}`,
        details: [
          { label: strings.editAccount, value: account?.name ?? "-" },
          { label: strings.editCategory, value: category?.name ?? "-" },
          {
            label: strings.editFrequency,
            value: recurringFrequencyLabel(values.frequency, strings),
          },
          { label: strings.editNextDue, value: values.nextDueDate },
        ],
      };
    }
    case "debtPayment": {
      const debt = options?.debts.find((item) => item.id === values.debtId);
      const account = options?.accounts.find(
        (item) => item.id === values.accountId
      );
      const currency = account?.currency ?? (debt?.currency || undefined);
      const amount = Number(values.amount);
      const amountLabel = currency
        ? formatCurrency(amount, currency)
        : String(amount);
      return {
        title: strings.debtPaymentActionTitle,
        description: `${debt?.name || "-"} - ${amountLabel}`,
        details: [
          { label: strings.editDebt, value: debt?.name || "-" },
          { label: strings.editAmount, value: amountLabel },
          { label: strings.editAccount, value: account?.name ?? "-" },
          { label: strings.editPaymentDate, value: values.paymentDate },
        ],
      };
    }
    case "account": {
      const currency = values.currency || DEFAULT_CURRENCY;
      const balanceLabel = formatCurrency(Number(values.initialBalance), currency);
      const typeKey =
        ACCOUNT_TYPE_CHOICES.find((choice) => choice.value === values.type)
          ?.labelKey ?? "editAccountTypeBank";
      return {
        title: strings.accountActionTitle,
        description: `${values.name.trim() || "-"} - ${balanceLabel}`,
        details: [
          { label: strings.editAccountType, value: strings[typeKey] },
          { label: strings.editCurrency, value: currency },
          { label: strings.editInitialBalance, value: balanceLabel },
        ],
      };
    }
    case "debt": {
      const currency = values.currency || DEFAULT_CURRENCY;
      const amountLabel = formatCurrency(Number(values.amount), currency);
      const typeLabel =
        values.type === "receivable"
          ? strings.editDebtTypeReceivable
          : strings.editDebtTypeDebt;
      return {
        title: strings.debtActionTitle,
        description: `${values.counterpartyName.trim() || "-"} - ${amountLabel}`,
        details: [
          { label: strings.editDebtType, value: typeLabel },
          { label: strings.editAmount, value: amountLabel },
          { label: strings.editCurrency, value: currency },
          ...(values.dueDate
            ? [{ label: strings.editDate, value: values.dueDate }]
            : []),
        ],
      };
    }
    case "transfer": {
      const from = options?.accounts.find(
        (item) => item.id === values.fromAccountId
      );
      const to = options?.accounts.find((item) => item.id === values.toAccountId);
      const currency = from?.currency;
      const amount = Number(values.amount);
      const amountLabel = currency
        ? formatCurrency(amount, currency)
        : String(amount);
      return {
        title: strings.transferActionTitle,
        description: `${from?.name ?? "-"} → ${to?.name ?? "-"} ${amountLabel}`,
        details: [
          { label: strings.editFromAccount, value: from?.name ?? "-" },
          { label: strings.editToAccount, value: to?.name ?? "-" },
          { label: strings.editAmount, value: amountLabel },
          { label: strings.editDate, value: values.transferDate },
        ],
      };
    }
    case "investmentCashTransfer": {
      const from = options?.accounts.find(
        (item) => item.id === values.fromAccountId
      );
      const to = options?.accounts.find((item) => item.id === values.toAccountId);
      const currency = from?.currency;
      const amount = Number(values.grossAmount);
      const amountLabel = currency ? formatCurrency(amount, currency) : String(amount);
      return {
        title: strings.investmentCashTransferActionTitle,
        description: `${from?.name ?? "-"} → ${to?.name ?? "-"} ${amountLabel}`,
        details: [
          { label: strings.editFromAccount, value: from?.name ?? "-" },
          { label: strings.editToAccount, value: to?.name ?? "-" },
          { label: strings.editAmount, value: amountLabel },
          { label: strings.editDate, value: values.transferDate },
        ],
      };
    }
    case "goalDeposit": {
      const goal = options?.goals.find((item) => item.id === values.goalId);
      const account = options?.accounts.find(
        (item) => item.id === values.accountId
      );
      const currency =
        account?.currency ?? readDraftCurrency(card.payload.currency);
      const amount = Number(values.amount);
      const amountLabel = currency
        ? formatCurrency(amount, currency)
        : String(amount);
      return {
        title: strings.goalDepositActionTitle,
        description: `${goal?.name || "-"} ${amountLabel}`,
        details: [
          { label: strings.editGoal, value: goal?.name || "-" },
          { label: strings.editAmount, value: amountLabel },
          { label: strings.editAccount, value: account?.name ?? "-" },
          { label: strings.editDepositDate, value: values.depositDate },
        ],
      };
    }
    case "category": {
      const typeLabel =
        values.type === "income" ? strings.editTypeIncome : strings.editTypeExpense;
      const name = values.name.trim() || "-";
      return {
        title: strings.categoryActionTitle,
        description: `${name} - ${typeLabel}`,
        details: [
          { label: strings.editName, value: name },
          { label: strings.editCategoryType, value: typeLabel },
          { label: strings.editIcon, value: values.icon.trim() || "Tag" },
        ],
      };
    }
    case "refreshPrices": {
      const isForex = values.scope === "forex";
      return {
        title: isForex
          ? strings.refreshForexActionTitle
          : strings.refreshPricesActionTitle,
        description: isForex
          ? strings.refreshForexCardDescription
          : strings.refreshPricesCardDescription,
        details: [
          {
            label: strings.editPriceScope,
            value: isForex
              ? strings.editPriceScopeForex
              : strings.editPriceScopeAssets,
          },
        ],
      };
    }
    case "transactionDelete": {
      const account = options?.accounts.find(
        (item) => item.id === values.accountId
      );
      const currency = account?.currency;
      const amount = Number(values.amount);
      const amountLabel =
        values.amount && Number.isFinite(amount) && currency
          ? formatCurrency(amount, currency)
          : values.amount || "-";
      const description =
        values.description.trim() || strings.editNoDescription;
      // The category name is display-only and lives in the card details.
      const category =
        card.details?.find((detail) => detail.label === strings.editCategory)
          ?.value ?? "-";
      return {
        title: strings.transactionDeleteActionTitle,
        description: `${description} - ${amountLabel}\n${strings.transactionDeleteWarning}`,
        details: [
          { label: strings.editDate, value: values.transactionDate },
          { label: strings.editDescription, value: description },
          { label: strings.editAmount, value: amountLabel },
          { label: strings.editAccount, value: account?.name ?? "-" },
          { label: strings.editCategory, value: category },
        ],
      };
    }
    case "transactionUpdate": {
      const account = options?.accounts.find(
        (item) => item.id === values.accountId
      );
      const currency = account?.currency;
      const amount = Number(values.amount);
      const amountLabel =
        values.amount && Number.isFinite(amount) && currency
          ? formatCurrency(amount, currency)
          : values.amount || "-";
      const description =
        values.description.trim() || strings.editNoDescription;
      // Date and category are display-only context kept on the card details.
      const date =
        card.details?.find((detail) => detail.label === strings.editDate)
          ?.value ?? "-";
      const category =
        card.details?.find((detail) => detail.label === strings.editCategory)
          ?.value ?? "-";
      return {
        title: strings.transactionUpdateActionTitle,
        description: `${description} - ${amountLabel}`,
        details: [
          { label: strings.editDate, value: date },
          { label: strings.editDescription, value: description },
          { label: strings.editAmount, value: amountLabel },
          { label: strings.editAccount, value: account?.name ?? "-" },
          { label: strings.editCategory, value: category },
        ],
      };
    }
    case "accountUpdate": {
      const typeLabel = ACCOUNT_TYPE_CHOICES.find(
        (choice) => choice.value === values.type
      )?.labelKey;
      return {
        title: strings.accountUpdateActionTitle,
        description: values.name.trim() || "-",
        details: [
          { label: strings.editName, value: values.name.trim() || "-" },
          { label: strings.editAccountType, value: typeLabel ? strings[typeLabel] : "-" },
          { label: strings.editIcon, value: values.icon.trim() || "-" },
        ],
      };
    }
    case "categoryUpdate":
      return {
        title: strings.categoryUpdateActionTitle,
        description: values.name.trim() || "-",
        details: [
          { label: strings.editName, value: values.name.trim() || "-" },
          { label: strings.editIcon, value: values.icon.trim() || "-" },
        ],
      };
    case "goalUpdate": {
      const currency = readDraftCurrency(card.payload.currency) ?? DEFAULT_CURRENCY;
      const amountLabel = formatCurrency(Number(values.targetAmount), currency);
      return {
        title: strings.goalUpdateActionTitle,
        description: `${values.name.trim() || "-"} - ${amountLabel}`,
        details: [
          { label: strings.editName, value: values.name.trim() || "-" },
          { label: strings.editTarget, value: amountLabel },
          { label: strings.editTargetDate, value: values.targetDate || "-" },
        ],
      };
    }
    case "debtUpdate":
      return {
        title: strings.debtUpdateActionTitle,
        description: values.counterpartyName.trim() || "-",
        details: [
          { label: strings.editCounterparty, value: values.counterpartyName.trim() || "-" },
          { label: strings.editDate, value: values.dueDate || "-" },
          { label: strings.editNotes, value: values.notes.trim() || "-" },
        ],
      };
    case "stockTrade": {
      const currency = readDraftCurrency(card.payload.currency);
      const lots = Number(values.lots);
      const shares = Math.round(lots * 100);
      const amount = Number(values.netAmount);
      const amountLabel = currency ? formatCurrency(amount, currency) : String(amount);
      const priceLabel =
        currency && shares > 0 ? formatCurrency(amount / shares, currency) : "-";
      const account = options?.accounts.find((item) => item.id === values.accountId);
      const isBuy = values.side !== "sell";
      const ticker = values.ticker.trim().toUpperCase() || "-";
      return {
        title: isBuy ? strings.stockBuyActionTitle : strings.stockSellActionTitle,
        description: `${ticker} ${amountLabel}`,
        details: [
          {
            label: strings.editStockSide,
            value: isBuy ? strings.editStockSideBuy : strings.editStockSideSell,
          },
          { label: strings.editTicker, value: ticker },
          {
            label: strings.editShares,
            value: `${shares} (${lots} ${strings.editLots})`,
          },
          { label: strings.editPrice, value: priceLabel },
          { label: strings.editAmount, value: amountLabel },
          ...(account ? [{ label: strings.editAccount, value: account.name }] : []),
          { label: strings.editTradeDate, value: values.tradeDate },
        ],
      };
    }
    case "cryptoTrade": {
      const currency = readDraftCurrency(card.payload.currency);
      const quantity = Number(values.quantity);
      const amount = Number(values.grossAmount);
      const amountLabel = currency ? formatCurrency(amount, currency) : String(amount);
      const priceLabel =
        currency && quantity > 0 ? formatCurrency(amount / quantity, currency) : "-";
      const account = options?.accounts.find((item) => item.id === values.accountId);
      const isBuy = values.side !== "sell";
      const symbol = values.symbol.trim().toUpperCase() || "-";
      return {
        title: isBuy ? strings.cryptoBuyActionTitle : strings.cryptoSellActionTitle,
        description: `${symbol} ${amountLabel}`,
        details: [
          {
            label: strings.editStockSide,
            value: isBuy ? strings.editStockSideBuy : strings.editStockSideSell,
          },
          { label: strings.editCryptoSymbol, value: symbol },
          { label: strings.editQuantity, value: String(quantity) },
          { label: strings.editAssetPrice, value: priceLabel },
          { label: strings.editAmount, value: amountLabel },
          ...(account ? [{ label: strings.editAccount, value: account.name }] : []),
          { label: strings.editTradeDate, value: values.tradeDate },
        ],
      };
    }
    case "etfTrade": {
      const currency = readDraftCurrency(card.payload.currency);
      const quantity = Number(values.quantity);
      const amount = Number(values.grossAmount);
      const amountLabel = currency ? formatCurrency(amount, currency) : String(amount);
      const priceLabel =
        currency && quantity > 0 ? formatCurrency(amount / quantity, currency) : "-";
      const account = options?.accounts.find((item) => item.id === values.accountId);
      const isBuy = values.side !== "sell";
      const ticker = values.ticker.trim().toUpperCase() || "-";
      return {
        title: isBuy ? strings.etfBuyActionTitle : strings.etfSellActionTitle,
        description: `${ticker} ${amountLabel}`,
        details: [
          {
            label: strings.editStockSide,
            value: isBuy ? strings.editStockSideBuy : strings.editStockSideSell,
          },
          { label: strings.editEtfTicker, value: ticker },
          { label: strings.editQuantity, value: String(quantity) },
          { label: strings.editAssetPrice, value: priceLabel },
          { label: strings.editAmount, value: amountLabel },
          ...(account ? [{ label: strings.editAccount, value: account.name }] : []),
          { label: strings.editTradeDate, value: values.tradeDate },
        ],
      };
    }
    case "stockTradeUpdate": {
      const ticker = values.ticker.trim().toUpperCase();
      return {
        title: strings.stockTradeUpdateActionTitle,
        description: `${ticker || "-"} ${values.netAmount || "-"}`,
        details: [
          ...(ticker ? [{ label: strings.editTicker, value: ticker }] : []),
          ...(values.lots ? [{ label: strings.editLots, value: values.lots }] : []),
          { label: strings.editAmount, value: values.netAmount || "-" },
          ...(values.tradeDate ? [{ label: strings.editTradeDate, value: values.tradeDate }] : []),
        ],
      };
    }
    case "cryptoTradeUpdate": {
      const feeNum = Number(values.feeAmount) || 0;
      return {
        title: strings.cryptoTradeUpdateActionTitle,
        description: `${values.quantity || "-"} ${values.grossAmount || "-"}`,
        details: [
          { label: strings.editQuantity, value: values.quantity || "-" },
          { label: strings.editAmount, value: values.grossAmount || "-" },
          ...(feeNum > 0 ? [{ label: strings.editInvestmentAssetFee, value: String(feeNum) }] : []),
          ...(values.tradeDate ? [{ label: strings.editTradeDate, value: values.tradeDate }] : []),
        ],
      };
    }
    case "etfTradeUpdate": {
      const feeNum = Number(values.feeAmount) || 0;
      return {
        title: strings.etfTradeUpdateActionTitle,
        description: `${values.quantity || "-"} ${values.pricePerUnit || "-"}`,
        details: [
          { label: strings.editQuantity, value: values.quantity || "-" },
          { label: strings.editAssetPrice, value: values.pricePerUnit || "-" },
          ...(feeNum > 0 ? [{ label: strings.editInvestmentAssetFee, value: String(feeNum) }] : []),
          ...(values.tradeDate ? [{ label: strings.editTradeDate, value: values.tradeDate }] : []),
        ],
      };
    }
    case "depositRollover": {
      const capitalize = values.capitalizeInterest === "true";
      return {
        title: strings.depositRolloverActionTitle,
        description: `${values.newStartDate} -> ${values.newMaturityDate}`,
        details: [
          { label: strings.editRolloverStartDate, value: values.newStartDate || "-" },
          { label: strings.editRolloverMaturityDate, value: values.newMaturityDate || "-" },
          ...(values.newInterestRate
            ? [{ label: strings.editRolloverInterestRate, value: `${values.newInterestRate}%` }]
            : []),
          ...(values.newTaxRate
            ? [{ label: strings.editRolloverTaxRate, value: `${values.newTaxRate}%` }]
            : []),
          {
            label: strings.editRolloverCapitalize,
            value: capitalize
              ? strings.editRolloverCapitalizeYes
              : strings.editRolloverCapitalizeNo,
          },
        ],
      };
    }
    case "investmentAsset": {
      const currency = readDraftCurrency(card.payload.currency);
      const amount = Number(values.grossAmount);
      const amountLabel = currency ? formatCurrency(amount, currency) : String(values.grossAmount || "-");
      const account = options?.accounts.find((item) => item.id === values.accountId);
      const fee = values.feeAmount === "" ? 0 : Number(values.feeAmount);
      const feeLabel = currency && Number.isFinite(fee) ? formatCurrency(fee, currency) : String(values.feeAmount || "0");
      return {
        title: strings.investmentAssetActionTitle,
        description: `${values.name.trim() || "-"} ${amountLabel}`,
        details: [
          { label: strings.editName, value: values.name.trim() || "-" },
          ...(account ? [{ label: strings.editAccount, value: account.name }] : []),
          { label: strings.editAmount, value: amountLabel },
          ...(fee > 0 ? [{ label: strings.editInvestmentAssetFee, value: feeLabel }] : []),
          { label: strings.editTradeDate, value: values.eventDate || "-" },
        ],
      };
    }
    case "investmentAssetEvent":
    case "investmentAssetEventUpdate": {
      const account = options?.accounts.find((item) => item.id === values.accountId);
      const amountRaw = values.grossAmount === "" ? values.unitPrice : values.grossAmount;
      const amountNum = Number(amountRaw);
      const amountLabel = Number.isFinite(amountNum) ? String(amountNum) : String(amountRaw || "-");
      const isEdit = card.kind === "investmentAssetEventUpdate";
      return {
        title: isEdit ? strings.investmentAssetEventUpdateActionTitle : strings.investmentAssetEventActionTitle,
        description: `${String(values.eventType || "-")} ${amountLabel}`,
        details: [
          { label: strings.editInvestmentAssetEventType, value: String(values.eventType || "-") },
          ...(account ? [{ label: strings.editAccount, value: account.name }] : []),
          { label: strings.editAmount, value: amountLabel },
          { label: strings.editTradeDate, value: values.eventDate || "-" },
        ],
      };
    }
    case "legacyInvestmentIncome": {
      const account = options?.accounts.find((item) => item.id === values.accountId);
      const feeNum = Number(values.feeAmount) || 0;
      return {
        title: strings.legacyInvestmentIncomeActionTitle,
        description: `${String(values.symbol || "-")} ${String(values.amount || "-")}`,
        details: [
          { label: strings.editInvestmentAssetName, value: String(values.symbol || "-") },
          ...(account ? [{ label: strings.editAccount, value: account.name }] : []),
          { label: strings.editAmount, value: String(values.amount || "-") },
          ...(feeNum > 0 ? [{ label: strings.editInvestmentAssetFee, value: String(feeNum) }] : []),
          { label: strings.editTradeDate, value: values.incomeDate || "-" },
        ],
      };
    }
    case "tagRule": {
      const fieldLabel =
        values.field === "category"
          ? strings.editTagRuleFieldCategory
          : values.field === "account"
            ? strings.editTagRuleFieldAccount
            : strings.editTagRuleFieldDescription;
      const valueLabel =
        values.field === "category"
          ? options?.categories.find((item) => item.id === values.value)?.name ?? "-"
          : values.field === "account"
            ? options?.accounts.find((item) => item.id === values.value)?.name ?? "-"
            : values.value.trim() || "-";
      const tag = normalizeTag(values.tag);
      const tagLabel = tag ? `#${tag}` : "-";
      return {
        title: strings.tagRuleActionTitle,
        description: `${fieldLabel}: ${valueLabel} → ${tagLabel}`,
        details: [
          { label: strings.editTagRuleField, value: fieldLabel },
          { label: strings.editTagRuleValue, value: valueLabel },
          { label: strings.editTag, value: tagLabel },
        ],
      };
    }
    case "tagMerge": {
      const sources = parseDraftTagInput(values.sourceTags);
      const sourceLabel =
        sources.length > 0 ? sources.map((tag) => `#${tag}`).join(", ") : "-";
      const target = normalizeTag(values.targetTag);
      const targetLabel = target ? `#${target}` : "-";
      return {
        title: strings.tagMergeActionTitle,
        description: `${sourceLabel} → ${targetLabel}`,
        details: [
          { label: strings.editTagSources, value: sourceLabel },
          { label: strings.editTagTarget, value: targetLabel },
        ],
      };
    }
    case "tagRemove": {
      const tag = normalizeTag(values.tag);
      const label = tag ? `#${tag}` : "-";
      return {
        title: strings.tagRemoveActionTitle,
        description: label,
        details: [{ label: strings.editTag, value: label }],
      };
    }
    case "pinnedTemplate":
      return {
        title: strings.pinnedTemplateActionTitle,
        description: card.description ?? values.name.trim(),
        details: card.details ?? [],
      };
    case "cryptoSwap":
    case "cryptoSwapUpdate": {
      const sourceSymbol = values.sourceSymbol.trim().toUpperCase();
      const destinationSymbol = values.destinationSymbol.trim().toUpperCase();
      const account = options?.accounts.find((item) => item.id === values.accountId);
      const currency = account?.currency ?? readDraftCurrency(card.payload.currency ?? card.payload.quoteCurrency) ?? "IDR";
      const amountLabel = formatCurrency(Number(values.quoteAmount) || 0, currency);
      return {
        title: card.title || `${sourceSymbol} -> ${destinationSymbol}`,
        description: card.description ?? `${sourceSymbol} -> ${destinationSymbol}`,
        details: [
          { label: "Pair", value: `${sourceSymbol} -> ${destinationSymbol}` },
          { label: "Source", value: `${Number(values.sourceQuantity) || 0} ${sourceSymbol}` },
          { label: "Destination", value: `${Number(values.destinationQuantity) || 0} ${destinationSymbol}` },
          { label: "Quote", value: amountLabel },
          ...(account ? [{ label: strings.editAccount, value: account.name }] : []),
          { label: strings.editTradeDate, value: values.tradeDate },
        ],
      };
    }
    case "pinnedTemplateDelete":
    case "tagRuleDelete":
    case "budgetDelete":
    case "recurringDelete":
    case "transferDelete":
    case "investmentCashTransferDelete":
    case "goalDelete":
    case "goalDepositDelete":
    case "accountDelete":
    case "categoryDelete":
    case "debtDelete":
    case "debtPaymentDelete":
    case "stockTradeDelete":
    case "investmentAssetEventDelete":
    case "legacyInvestmentIncomeDelete":
    case "cryptoTradeDelete":
    case "cryptoSwapDelete":
    case "etfTradeDelete":
    case "tagRuleToggle":
    case "recurringPause":
      // Read-only cards keep exactly the drafted summary.
      return {
        ...(card.title ? { title: card.title } : {}),
        description: card.description ?? "",
        details: card.details ?? [],
      };
  }
}

/**
 * The one inline editor for every draft kind (transaction, budget, goal,
 * recurring, debt payment), driven by DRAFT_FIELDS. It only edits local state;
 * Save hands the values back to the sheet, which patches the message, and the
 * normal Confirm path (confirmPockyAction) stays the only write path.
 */
function DraftEditor({
  card,
  options,
  saveLabel,
  cancelLabel,
  saving,
  onSave,
  onCancel,
}: {
  card: PockyActionCard;
  options: DraftOptions | null;
  saveLabel: string;
  cancelLabel: string;
  saving: boolean;
  onSave: (values: DraftFieldValues) => void;
  onCancel: () => void;
}) {
  const { t } = useLanguage();
  const timeZone = useTimeZone();
  const [values, setValues] = useState<DraftFieldValues>(() =>
    readDraftFieldValues(card, timeZone)
  );
  const [error, setError] = useState<string | null>(null);

  const categoryType: "income" | "expense" =
    card.kind === "transaction"
      ? readTransactionDraft(card.payload).type
      : "expense";

  // A goal deposit must come from an account in the goal's currency (the
  // domain action rejects anything else), so the picker only offers those.
  const goalDepositCurrency = readDraftCurrency(card.payload.currency);
  const accountOptions = (options?.accounts ?? [])
    .filter((account) => {
      // Stock/crypto/ETF buys are debited from an RDN investment account.
      if (
        card.kind === "stockTrade" ||
        card.kind === "cryptoTrade" ||
        card.kind === "etfTrade"
      ) {
        return account.type === "investment";
      }
      return (
        card.kind !== "goalDeposit" ||
        !goalDepositCurrency ||
        account.currency.toUpperCase() === goalDepositCurrency
      );
    })
    .map((account) => ({
      value: account.id,
      label: `${account.name} (${account.currency})`,
    }));
  // A tag rule can target any category; the transaction form keeps its type filter.
  const categoryOptions = (options?.categories ?? [])
    .filter((category) => card.kind === "tagRule" || category.type === categoryType)
    .map((category) => ({ value: category.id, label: category.name }));
  const currencyOptions = getCurrencyOptions([
    values.currency,
    readDraftCurrency(card.payload.currency),
  ]).map((currency) => ({
    value: currency.code,
    label: currency.label,
  }));
  const amountCurrency = resolveAmountCurrency(card, values, options);
  const fields = draftFieldsFor(card.kind, values);
  const goalMode = values.goalMode === "challenge" ? "challenge" : "regular";
  // Challenge goal: show the same derived target/deadline the app's goal form
  // fills in, so the card never claims a different total than the schedule.
  const challengeConfig =
    card.kind === "goal" && goalMode === "challenge"
      ? readChallengeConfigFromValues(values)
      : null;
  const challengeCurrency = values.currency || DEFAULT_CURRENCY;
  const challengeTarget = challengeConfig
    ? roundMoney(challengeTotal(challengeConfig), challengeCurrency)
    : null;
  const challengeEndDate = challengeConfig
    ? deriveChallengeEndDate(values.challengeStartDate, challengeConfig)
    : null;

  const setValue = (key: string, value: string) => {
    setValues((prev) => {
      const next = { ...prev, [key]: value };
      // Like the goal form: a named challenge preset is denominated in the
      // currency, so changing currency re-derives it; custom amounts stay.
      if (card.kind === "goal" && key === "currency" && prev.goalMode === "challenge") {
        const current = readChallengeConfigFromValues(prev);
        const pattern = current ? classifyChallengePattern(current) : "custom";
        if (pattern !== "custom") {
          const config = challengePresetConfig(pattern, value || DEFAULT_CURRENCY);
          next.challengeFrequency = config.frequency;
          next.challengeStartAmount = String(config.startAmount);
          next.challengeStepAmount = String(config.stepAmount);
          next.challengePeriods = String(config.periods);
        }
      }
      // Switching the tag rule target swaps the value control: an old text
      // value is not a category/account id (and vice versa).
      if (card.kind === "tagRule" && key === "field") {
        next.value = "";
      }
      return next;
    });
  };

  /**
   * Switching a challenge goal back to regular carries the derived total and
   * deadline into the now-editable target fields, so the card keeps the same
   * numbers instead of jumping back to a stale payload value.
   */
  const handleGoalModeChange = (next: string) => {
    setValues((prev) => {
      if (next !== "regular") return { ...prev, goalMode: next };
      const config = readChallengeConfigFromValues(prev);
      if (!config) return { ...prev, goalMode: next };
      const currency = prev.currency || DEFAULT_CURRENCY;
      const endDate = deriveChallengeEndDate(prev.challengeStartDate, config);
      return {
        ...prev,
        goalMode: next,
        targetAmount: String(roundMoney(challengeTotal(config), currency)),
        ...(endDate ? { targetDate: endDate } : {}),
      };
    });
  };

  const handleSave = () => {
    const errorKey = validateDraftFieldValues(card.kind, values);
    if (errorKey) {
      setError(t.pocky[errorKey]);
      return;
    }
    setError(null);
    onSave(values);
  };

  const renderControl = (field: DraftFieldConfig) => {
    const label = t.pocky[field.labelKey];
    const value = values[field.id] ?? "";
    switch (field.control) {
      case "account":
        return (
          <SearchableSelect
            value={value}
            onValueChange={(next) => setValue(field.id, next)}
            options={accountOptions}
            placeholder={label}
            searchPlaceholder={label}
            triggerClassName="h-9 rounded-xl px-3 text-sm"
          />
        );
      case "category":
        return (
          <SearchableSelect
            value={value}
            onValueChange={(next) => setValue(field.id, next)}
            options={categoryOptions}
            placeholder={label}
            searchPlaceholder={label}
            triggerClassName="h-9 rounded-xl px-3 text-sm"
          />
        );
      case "currency":
        return (
          <SearchableSelect
            value={value}
            onValueChange={(next) => setValue(field.id, next)}
            options={currencyOptions}
            placeholder={label}
            searchPlaceholder={label}
            triggerClassName="h-9 rounded-xl px-3 text-sm"
          />
        );
      case "select":
        return (
          <SearchableSelect
            value={value}
            onValueChange={(next) => setValue(field.id, next)}
            options={(field.choices ?? []).map((choice) => ({
              value: choice.value,
              label: t.pocky[choice.labelKey],
            }))}
            placeholder={label}
            searchPlaceholder={label}
            triggerClassName="h-9 rounded-xl px-3 text-sm"
          />
        );
      case "amount":
        return (
          <Input
            type="number"
            aria-label={label}
            currency={amountCurrency}
            value={value}
            onChange={(event) => setValue(field.id, event.target.value)}
            className="h-9 min-h-9 rounded-xl px-3 text-sm"
          />
        );
      case "number":
        return (
          <Input
            type="number"
            aria-label={label}
            numberMode="decimal"
            numberDecimalScale={0}
            value={value}
            onChange={(event) => setValue(field.id, event.target.value)}
            className="h-9 min-h-9 rounded-xl px-3 text-sm"
          />
        );
      case "decimal":
        return (
          <Input
            type="number"
            aria-label={label}
            numberMode="decimal"
            numberDecimalScale={8}
            value={value}
            onChange={(event) => setValue(field.id, event.target.value)}
            className="h-9 min-h-9 rounded-xl px-3 text-sm"
          />
        );
      case "date":
        return (
          <DatePicker
            value={value}
            onChange={(next) => setValue(field.id, next)}
            placeholder={label}
            className="h-9 rounded-xl px-3 text-sm"
          />
        );
      case "text":
      case "notes":
        return (
          <Input
            type="text"
            aria-label={label}
            value={value}
            maxLength={field.maxLength}
            onChange={(event) => setValue(field.id, event.target.value)}
            className="h-9 rounded-xl px-3 py-1.5 text-sm"
          />
        );
      case "readonly": {
        const display =
          field.displayFrom === "debt"
            ? options?.debts.find((debt) => debt.id === value)?.name ?? "-"
            : field.displayFrom === "goal"
              ? options?.goals.find((goal) => goal.id === value)?.name ?? "-"
              : field.displayFrom === "account"
                ? options?.accounts.find((account) => account.id === value)?.name ?? "-"
                : field.displayFrom === "scope"
                  ? value === "assets"
                    ? t.pocky.editPriceScopeAssets
                    : value === "forex"
                      ? t.pocky.editPriceScopeForex
                      : value
                  : value;
        return (
          <div className="flex h-9 items-center rounded-xl border border-border bg-secondary px-3 text-xs font-semibold text-foreground">
            {display}
          </div>
        );
      }
    }
  };

  return (
    <div className="mt-2 flex flex-col gap-2">
      {card.kind === "goal" && (
        <SegmentedSwitch
          ariaLabel={t.pocky.goalModeRegular}
          layout="grid"
          paddingPx={2}
          gapPx={0}
          value={goalMode}
          onChange={handleGoalModeChange}
          containerClassName="glass rounded-lg w-full"
          buttonClassName="rounded-md text-xs py-1.5"
          indicatorClassName="glass-soft rounded-md shadow-2xs"
          options={[
            {
              value: "regular",
              label: t.pocky.goalModeRegular,
              ariaLabel: t.pocky.goalModeRegular,
            },
            {
              value: "challenge",
              label: t.pocky.goalModeChallenge,
              ariaLabel: t.pocky.goalModeChallenge,
            },
          ]}
        />
      )}

      {card.kind === "goal" && goalMode === "challenge" && (
        <div className="flex flex-col gap-1 rounded-xl border border-border bg-surface px-2.5 py-2 text-[11px]">
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-foreground-secondary">
              {t.pocky.editTarget}
            </span>
            <span className="min-w-0 break-words text-right font-semibold text-foreground">
              {challengeTarget !== null
                ? formatCurrency(challengeTarget, challengeCurrency)
                : "-"}
            </span>
          </div>
          <div className="flex items-start justify-between gap-3">
            <span className="shrink-0 text-foreground-secondary">
              {t.pocky.editTargetDate}
            </span>
            <span className="min-w-0 break-words text-right font-semibold text-foreground">
              {challengeEndDate ?? "-"}
            </span>
          </div>
        </div>
      )}

      {fields.map((field) => (
        <div key={field.id} className="flex flex-col gap-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-foreground-secondary">
            {t.pocky[field.labelKey]}
          </span>
          {renderControl(field)}
        </div>
      ))}

      {error && (
        <p role="alert" className="text-[11px] font-semibold text-destructive">
          {error}
        </p>
      )}

      <div className="flex gap-2">
        <Button
          size="sm"
          className="h-9 flex-1 rounded-xl"
          isLoading={saving}
          disabled={saving}
          onClick={handleSave}
        >
          {saveLabel}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-9 rounded-xl"
          disabled={saving}
          onClick={onCancel}
        >
          {cancelLabel}
        </Button>
      </div>
    </div>
  );
}

/** Arguments JSON longer than this is clipped in the activity details. */
const ACTIVITY_ARGS_MAX = 320;

/** Live tool entries kept on one streaming bubble (the oldest are dropped). */
const LIVE_TOOLS_MAX = 8;

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value, null, 1) ?? "";
  } catch {
    return "";
  }
}

/**
 * Quiet "what the agent did" row above a reply: one collapsible line for every
 * tool a message ran (`2 tools  getSpendingSummary, getBudgetStatus`), with
 * name, capped args JSON and ok/failed status when expanded. Renders nothing
 * when no tool ran, so plain replies stay plain.
 */
function ActivityRow({ toolCalls }: { toolCalls: Record<string, unknown> }) {
  const { t } = useLanguage();
  const [expanded, setExpanded] = useState(false);
  const entries = Object.entries(toolCalls);
  if (entries.length === 0) return null;
  const countLabel =
    entries.length === 1
      ? t.pocky.activityToolOne
      : t.pocky.activityToolMany.replace("{count}", String(entries.length));

  return (
    <div className="mb-1">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex max-w-full items-center gap-1.5 rounded-md px-1 py-0.5 text-[11px] font-semibold text-foreground-muted transition-colors hover:text-foreground-secondary focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight
          aria-hidden="true"
          className={cn(
            "h-3 w-3 shrink-0 transition-transform",
            expanded && "rotate-90"
          )}
        />
        <span className="shrink-0">{countLabel}</span>
        <span className="min-w-0 truncate font-mono text-[10px] font-medium text-foreground-secondary">
          {entries.map(([name]) => name).join(", ")}
        </span>
      </button>
      {expanded && (
        <ul className="mt-1 flex flex-col gap-2 border-l border-border pl-3">
          {entries.map(([name, value]) => {
            const record =
              value && typeof value === "object" && !Array.isArray(value)
                ? (value as Record<string, unknown>)
                : {};
            const ok = record.ok === true;
            const argsText = safeJson(record.args ?? {});
            const cappedArgs =
              argsText.length > ACTIVITY_ARGS_MAX
                ? `${argsText.slice(0, ACTIVITY_ARGS_MAX)}…`
                : argsText;
            return (
              <li key={name} className="flex flex-col gap-0.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-mono text-[11px] font-semibold text-foreground">
                    {name}
                  </span>
                  <span
                    className={cn(
                      "shrink-0 font-mono text-[10px]",
                      ok ? "text-success" : "text-destructive"
                    )}
                  >
                    {ok ? t.pocky.activitySucceeded : t.pocky.activityFailed}
                  </span>
                </div>
                {cappedArgs && (
                  <>
                    <span className="sr-only">{t.pocky.activityArgs}</span>
                    <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap break-all font-mono text-[10px] leading-relaxed text-foreground-muted">
                      {cappedArgs}
                    </pre>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * Compact live tool row above a streaming reply: a spinner while a tool runs
 * ("menjalankan <name>..."), a check on success, a warning on failure. It is
 * replaced by the final ActivityRow when the done event arrives.
 */
function LiveToolRow({ tools }: { tools: PockyLiveTool[] }) {
  const { t } = useLanguage();
  if (tools.length === 0) return null;
  return (
    <div className="mb-1 flex flex-col gap-0.5 px-1">
      {tools.map((tool, index) => (
        <div
          key={`${tool.name}-${index}`}
          className="flex min-w-0 items-center gap-1.5 text-[11px] text-foreground-muted"
        >
          {tool.status === "started" ? (
            <Loader2 aria-hidden="true" className="h-3 w-3 shrink-0 animate-spin" />
          ) : tool.status === "ok" ? (
            <Check aria-hidden="true" className="h-3 w-3 shrink-0 text-success" />
          ) : (
            <X aria-hidden="true" className="h-3 w-3 shrink-0 text-destructive" />
          )}
          <span className="min-w-0 truncate font-mono text-[10px] font-medium text-foreground-secondary">
            {tool.status === "started"
              ? t.pocky.activityLiveRunning.replace("{name}", tool.name)
              : tool.name}
          </span>
          {tool.status !== "started" && (
            <span
              className={cn(
                "shrink-0 text-[10px]",
                tool.status === "ok" ? "text-success" : "text-destructive"
              )}
            >
              {tool.status === "ok"
                ? t.pocky.activitySucceeded
                : t.pocky.activityFailed}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function isPersistedMessageId(id: string): boolean {
  return !id.startsWith("pocky-local-");
}

/**
 * Thumbs up/down on a persisted reply. A 👎 asks for a quick reason chip
 * before it is stored, so negative feedback is groupable; the rating is
 * optimistically shown and rolled back by the parent if the save fails.
 */
function MessageFeedback({
  message,
  onSubmit,
}: {
  message: ChatMessage;
  onSubmit: (message: ChatMessage, rating: 1 | -1, reason?: string) => void;
}) {
  const { t } = useLanguage();
  const [choosingReason, setChoosingReason] = useState(false);
  const feedback = message.feedback ?? null;

  const reasons = [
    { id: "wrong_number", label: t.pocky.feedbackReasonWrongNumber },
    { id: "off_topic", label: t.pocky.feedbackReasonOffTopic },
    { id: "too_long", label: t.pocky.feedbackReasonTooLong },
    { id: "other", label: t.pocky.feedbackReasonOther },
  ];

  const iconButtonClass =
    "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:glass-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <button
        type="button"
        onClick={() => onSubmit(message, 1)}
        aria-label={t.pocky.feedbackHelpful}
        title={t.pocky.feedbackHelpful}
        aria-pressed={feedback?.rating === 1}
        className={cn(iconButtonClass, feedback?.rating === 1 && "text-success")}
      >
        <ThumbsUp className="h-3 w-3" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => setChoosingReason((prev) => !prev)}
        aria-label={t.pocky.feedbackNotHelpful}
        title={t.pocky.feedbackNotHelpful}
        aria-pressed={feedback?.rating === -1}
        aria-expanded={choosingReason}
        className={cn(
          iconButtonClass,
          feedback?.rating === -1 && "text-destructive"
        )}
      >
        <ThumbsDown className="h-3 w-3" aria-hidden="true" />
      </button>
      {feedback && !choosingReason && (
        <span className="text-foreground-muted">{t.pocky.feedbackThanks}</span>
      )}
      {choosingReason && (
        <>
          <span className="ml-1">{t.pocky.feedbackReasonPrompt}</span>
          {reasons.map((reason) => (
            <button
              key={reason.id}
              type="button"
              onClick={() => {
                onSubmit(message, -1, reason.id);
                setChoosingReason(false);
              }}
              className="rounded-full border border-border px-1.5 py-0.5 transition-colors hover:glass-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {reason.label}
            </button>
          ))}
        </>
      )}
    </span>
  );
}

/** Loading placeholders: history rows, memory rows and a stored thread. */
function HistoryListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-1" aria-hidden="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="flex items-center gap-2 rounded-xl px-3 py-2.5">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton className="h-3 w-3/4 max-w-52" />
            <Skeleton className="h-2.5 w-14" />
          </div>
          <Skeleton className="h-7 w-7 shrink-0 rounded-lg" />
          <Skeleton className="h-7 w-7 shrink-0 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

function MemoryListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-1.5" aria-hidden="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div
          key={index}
          className="flex items-start gap-2 rounded-xl border border-border bg-surface px-3 py-2.5"
        >
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Skeleton className="h-3 w-full max-w-72" />
            <Skeleton className="h-2.5 w-20" />
          </div>
          <Skeleton className="h-8 w-8 shrink-0 rounded-lg" />
          <Skeleton className="h-8 w-8 shrink-0 rounded-lg" />
        </div>
      ))}
    </div>
  );
}

function ThreadSkeleton() {
  return (
    <div className="flex flex-col gap-5" aria-hidden="true">
      <div className="flex flex-col items-end gap-1.5">
        <Skeleton className="h-9 w-2/3 max-w-60 rounded-2xl" />
        <Skeleton className="h-2.5 w-14" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-3 w-full max-w-80" />
        <Skeleton className="h-3 w-11/12 max-w-72" />
        <Skeleton className="h-3 w-3/4 max-w-56" />
      </div>
      <div className="flex flex-col items-end gap-1.5">
        <Skeleton className="h-9 w-1/2 max-w-44 rounded-2xl" />
        <Skeleton className="h-2.5 w-14" />
      </div>
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-3 w-16" />
        <Skeleton className="h-3 w-full max-w-80" />
        <Skeleton className="h-3 w-2/3 max-w-52" />
      </div>
    </div>
  );
}

/** One message bubble. Pocky's replies carry a small mascot on the left. */
function MessageBubble({
  message,
  animateText,
  isConfirming,
  isCancelling,
  confirmLabel,
  cancelLabel,
  editLabel,
  saveLabel,
  cancelEditLabel,
  confirmedLabel,
  cancelledLabel,
  undoLabel,
  undoDoneLabel,
  undoing,
  editing,
  editSaving,
  editOptions,
  editLoading,
  onConfirm,
  onCancel,
  onUndo,
  onEdit,
  onSaveEdit,
  onCancelEdit,
  timeLabel,
  canRegenerate,
  onRegenerate,
  replyLabel,
  onReply,
  onFeedback,
  canSpeak,
  speaking,
  speakLabel,
  stopSpeakingLabel,
  onSpeak,
  copyLabel,
  copiedLabel,
  regenerateLabel,
  onContentGrow,
  metaOpen,
  onToggleMeta,
  stoppedLabel,
  highlighted = false,
}: {
  message: ChatMessage;
  animateText: boolean;
  isConfirming: boolean;
  /** One cancel request at a time for this card. */
  isCancelling: boolean;
  confirmLabel: string;
  cancelLabel: string;
  editLabel: string;
  saveLabel: string;
  cancelEditLabel: string;
  confirmedLabel: string;
  cancelledLabel: string;
  undoLabel: string;
  undoDoneLabel: string;
  /** One undo request at a time for this card. */
  undoing: boolean;
  editing: boolean;
  /** The edited card is being persisted before the editor closes. */
  editSaving: boolean;
  editOptions: DraftOptions | null;
  editLoading: boolean;
  onConfirm: (message: ChatMessage) => void;
  onCancel: (message: ChatMessage) => void;
  onUndo: (message: ChatMessage) => void;
  onEdit: (message: ChatMessage) => void;
  onSaveEdit: (message: ChatMessage, values: DraftFieldValues) => void;
  onCancelEdit: () => void;
  timeLabel: string;
  canRegenerate: boolean;
  onRegenerate: () => void;
  replyLabel: string;
  onReply: (message: ChatMessage) => void;
  /** Store a thumbs rating (with an optional reason for a 👎). */
  onFeedback: (message: ChatMessage, rating: 1 | -1, reason?: string) => void;
  /** TTS output is available in this browser. */
  canSpeak: boolean;
  speaking: boolean;
  speakLabel: string;
  stopSpeakingLabel: string;
  onSpeak: (message: ChatMessage) => void;
  copyLabel: string;
  copiedLabel: string;
  regenerateLabel: string;
  /** Follows the typewriter growth when the reader is at the bottom. */
  onContentGrow?: () => void;
  /** Metadata pinned open by tapping this bubble. */
  metaOpen: boolean;
  onToggleMeta: () => void;
  /** Quiet line shown when the generation was stopped mid-reply. */
  stoppedLabel: string;
  /** Briefly ring the bubble after jumping here from a quote. */
  highlighted?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    },
    []
  );

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable: keep the button inert instead of lying.
    }
  }, [message.content]);

  // Quiet system lines (e.g. "stopped") are not replies: no mascot, no
  // metadata row, no action card - just one muted line in the thread.
  if (message.variant === "note") {
    return (
      <p
        id={`pocky-message-${message.id}`}
        role="status"
        className="px-1 text-[11px] italic leading-relaxed text-foreground-muted"
      >
        {message.content}
      </p>
    );
  }

  // Metadata (timestamp + actions) is revealed the same way everywhere: on
  // hover/focus for pointer devices, or pinned open by tapping the bubble
  // (metaOpen). Hidden means non-interactive, never just invisible.
  const actionsRow = (
    <div
      onClick={(event) => event.stopPropagation()}
      className={cn(
        "mt-1 flex flex-wrap items-center gap-2 px-1 text-[10px] text-foreground-muted transition-opacity",
        message.role === "user" ? "justify-end" : "justify-start",
        metaOpen
          ? "opacity-100"
          : "pointer-events-none opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 [@media(hover:hover)]:group-hover:pointer-events-auto [@media(hover:hover)]:group-hover:opacity-100"
      )}
    >
      {timeLabel && (
        <time dateTime={message.createdAt} className="tabular-nums">
          {timeLabel}
        </time>
      )}
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={() => onReply(message)}
          aria-label={replyLabel}
          title={replyLabel}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:glass-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Reply className="h-3 w-3" aria-hidden="true" />
          <span>{replyLabel}</span>
        </button>
        <button
          type="button"
          onClick={() => void handleCopy()}
          aria-label={copyLabel}
          title={copyLabel}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:glass-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {copied ? (
            <Check className="h-3 w-3" aria-hidden="true" />
          ) : (
            <Copy className="h-3 w-3" aria-hidden="true" />
          )}
          <span>{copied ? copiedLabel : copyLabel}</span>
        </button>
        {canSpeak && message.role === "assistant" && message.content.trim() && !message.streaming && (
          <button
            type="button"
            onClick={() => onSpeak(message)}
            aria-label={speaking ? stopSpeakingLabel : speakLabel}
            title={speaking ? stopSpeakingLabel : speakLabel}
            aria-pressed={speaking}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:glass-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {speaking ? (
              <VolumeX className="h-3 w-3" aria-hidden="true" />
            ) : (
              <Volume2 className="h-3 w-3" aria-hidden="true" />
            )}
            <span>{speaking ? stopSpeakingLabel : speakLabel}</span>
          </button>
        )}
        {canRegenerate && (
          <button
            type="button"
            onClick={onRegenerate}
            aria-label={regenerateLabel}
            title={regenerateLabel}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 transition-colors hover:glass-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" />
            <span>{regenerateLabel}</span>
          </button>
        )}
      </div>
      {message.role === "assistant" &&
        !message.streaming &&
        isPersistedMessageId(message.id) &&
        message.variant !== "error" &&
        message.variant !== "rate-limit" && (
          <MessageFeedback message={message} onSubmit={onFeedback} />
        )}
    </div>
  );

  if (message.role === "user") {
    return (
      <div
        id={`pocky-message-${message.id}`}
        className="group flex flex-col items-end"
      >
        <div
          onClick={onToggleMeta}
          className={cn(
            "max-w-[85%] break-words rounded-2xl rounded-br-md border border-border bg-surface px-3.5 py-2.5 text-sm text-foreground transition-shadow",
            highlighted && "ring-2 ring-primary/40"
          )}
        >
          <RichText text={message.content} />
        </div>
        {actionsRow}
      </div>
    );
  }

  const card = message.actionCard;
  const status = message.actionStatus;

  const isError = message.variant === "error";
  const isRateLimited = message.variant === "rate-limit";

  return (
    <div
      id={`pocky-message-${message.id}`}
      className="group flex min-w-0 flex-col"
    >
      <div className="flex items-center gap-1.5">
        <Mascot
          mood="idle"
          interactive={false}
          showTip={false}
          className="w-5 shrink-0"
        />
        <span className="text-[11px] font-semibold text-foreground-muted">
          Pocky
        </span>
      </div>
      {message.streaming && message.liveTools && message.liveTools.length > 0 && (
        <LiveToolRow tools={message.liveTools} />
      )}
      {message.toolCalls && Object.keys(message.toolCalls).length > 0 && (
        <ActivityRow toolCalls={message.toolCalls} />
      )}
      {/* Above the reply: the copy says the answer below is incomplete. */}
      {message.stopped && (
        <p className="mt-1 px-1 text-[11px] italic leading-relaxed text-foreground-muted">
          {stoppedLabel}
        </p>
      )}
      {isError || isRateLimited ? (
        <div
          className={cn(
            "mt-1 flex items-start gap-2 rounded-xl border bg-surface px-3 py-2 text-xs leading-relaxed text-foreground",
            isError ? "border-destructive/30" : "border-warning/40"
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              "mt-1 h-1.5 w-1.5 shrink-0 rounded-full",
              isError ? "bg-destructive" : "bg-warning"
            )}
          />
          <span className="min-w-0 break-words">{message.content}</span>
        </div>
      ) : (
        <div
          onClick={onToggleMeta}
          className={cn(
            "mt-1 whitespace-pre-wrap break-words rounded-lg text-sm leading-relaxed text-foreground transition-shadow",
            highlighted && "ring-2 ring-primary/40"
          )}
        >
          {animateText ? (
            <>
              {/* Screen readers get the whole reply once; the typewriter
                  repaint is visual only (aria-live would otherwise spam). */}
              <span className="sr-only">{message.content}</span>
              <span aria-hidden="true">
                <RevealedText
                  text={message.content}
                  animate
                  messageId={message.id}
                  onGrow={onContentGrow}
                />
              </span>
            </>
          ) : (
            <RevealedText
              text={message.content}
              animate={false}
              messageId={message.id}
            />
          )}
        </div>
      )}

      {card && status && (
        <div className="mt-2 rounded-xl border border-border bg-surface p-3">
          <p className="flex items-start gap-1.5 text-xs font-bold text-foreground">
            <span className="min-w-0">{card.title}</span>
          </p>
          {editing ? (
            <DraftEditor
              card={card}
              options={editOptions}
              saveLabel={saveLabel}
              cancelLabel={cancelEditLabel}
              saving={editSaving}
              onSave={(values) => onSaveEdit(message, values)}
              onCancel={onCancelEdit}
            />
          ) : (
            <>
              {card.description && (
                <p className="mt-1 whitespace-pre-wrap text-xs text-foreground-secondary">
                  {card.description}
                </p>
              )}
              {card.details && card.details.length > 0 && (
                <dl className="mt-2 flex flex-col gap-1 rounded-lg border border-border bg-surface px-2.5 py-2 text-[11px]">
                  {card.details.map((detail) => (
                    <div
                      key={detail.label}
                      className="flex items-start justify-between gap-3"
                    >
                      <dt className="shrink-0 text-foreground-secondary">
                        {detail.label}
                      </dt>
                      <dd className="min-w-0 break-words text-right font-semibold text-foreground">
                        {detail.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {message.actionError && (
                <p
                  role="alert"
                  className={cn(
                    "mt-2 text-[11px] font-semibold",
                    status === "pending" ? "text-destructive" : "text-warning"
                  )}
                >
                  {message.actionError}
                </p>
              )}
              {status === "pending" ? (
                <div className="mt-2.5 flex items-center gap-2">
                  <Button
                    size="sm"
                    className="h-9 flex-1 rounded-xl"
                    isLoading={isConfirming}
                    disabled={isCancelling}
                    onClick={() => onConfirm(message)}
                  >
                    {confirmLabel}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-9 rounded-xl"
                    disabled={isConfirming || isCancelling || editLoading}
                    onClick={() => onEdit(message)}
                  >
                    {editLoading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      editLabel
                    )}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-9 rounded-xl"
                    isLoading={isCancelling}
                    disabled={isConfirming || isCancelling}
                    onClick={() => onCancel(message)}
                  >
                    {cancelLabel}
                  </Button>
                </div>
              ) : (
                <>
                  <p
                    className={cn(
                      "mt-2 text-[11px] font-bold",
                      status === "confirmed"
                        ? "text-success"
                        : "text-foreground-muted"
                    )}
                  >
                    {status === "confirmed" ? confirmedLabel : cancelledLabel}
                  </p>
                  {status === "confirmed" &&
                    message.actionReceipt &&
                    (message.actionReceipt.undoneAt ? (
                      <p className="mt-1 text-[11px] font-semibold text-foreground-muted">
                        {undoDoneLabel}
                      </p>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        className="mt-2 rounded-lg"
                        isLoading={undoing}
                        onClick={() => onUndo(message)}
                      >
                        <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                        {undoLabel}
                      </Button>
                    ))}
                </>
              )}
            </>
          )}
        </div>
      )}
      {actionsRow}
    </div>
  );
}

/** Typing indicator while the reply is in flight, with elapsed feedback. */
function TypingRow({
  label,
  workingTemplate,
  stillWorkingLabel,
}: {
  label: string;
  workingTemplate: string;
  stillWorkingLabel: string;
}) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setSeconds((prev) => prev + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="flex flex-col" role="status">
      <span className="sr-only">{label}</span>
      {/* Visual only: the ticking counter must never re-announce itself. */}
      <div aria-hidden="true" className="flex items-center gap-1.5">
        <Mascot
          mood="idle"
          interactive={false}
          showTip={false}
          className="w-5 shrink-0"
        />
        <span className="text-[11px] font-semibold text-foreground-muted">
          Pocky
        </span>
      </div>
      <div
        aria-hidden="true"
        className="mt-1.5 flex items-center gap-2 text-[11px] text-foreground-muted"
      >
        <div className="flex items-center gap-1">
          {[0, 1, 2].map((i) => (
            <span
              key={i}
              className="h-1 w-1 rounded-full bg-foreground-muted motion-safe:animate-bounce"
              style={{ animationDelay: `${i * 120}ms` }}
            />
          ))}
        </div>
        <span className="font-semibold tabular-nums">
          {workingTemplate.replace("{seconds}", String(seconds))}
        </span>
        {seconds >= 10 && <span>{stillWorkingLabel}</span>}
      </div>
    </div>
  );
}

export function PockyChatSheet({
  isOpen,
  onClose,
  initialPrompt,
  pageContext,
}: PockyChatSheetProps) {
  const { t, language } = useLanguage();
  const timeZone = useTimeZone();
  const pathname = usePathname();
  const router = useRouter();

  const localConsented = useSyncExternalStore(
    subscribeConsent,
    consentSnapshot,
    serverConsentSnapshot
  );
  /**
   * The account consent once the server answered; null while checking (the
   * localStorage mirror decides until then). The DB is the source of truth.
   */
  const [serverConsented, setServerConsented] = useState<boolean | null>(null);
  const consented = serverConsented ?? localConsented;
  const [consentSaving, setConsentSaving] = useState(false);
  const [view, setView] = useState<"chat" | "history" | "memory">("chat");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [quote, setQuote] = useState<ChatQuote | null>(null);
  const [pending, setPending] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  /** Message whose pending card is being cancelled on the server. */
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  /** Message whose inline edit is being persisted before the editor closes. */
  const [savingEditId, setSavingEditId] = useState<string | null>(null);
  /** Message whose confirmed card is being undone (one at a time). */
  const [undoingMessageId, setUndoingMessageId] = useState<string | null>(null);
  // Action access mode (ask/full): stored in user_settings and enforced
  // by the chat route; the sheet only mirrors and edits it.
  const [accessMode, setAccessMode] = useState<PockyAccessMode>("ask");
  const [accessModeSaving, setAccessModeSaving] = useState(false);
  const [accessModeMenuOpen, setAccessModeMenuOpen] = useState(false);
  const [revealId, setRevealId] = useState<string | null>(null);
  /** Bubble whose metadata (timestamp + actions) is pinned open by a tap. */
  const [metaMessageId, setMetaMessageId] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const speechSupported = useSyncExternalStore(
    subscribeNoop,
    getSpeechSupported,
    getServerSpeechSupported
  );
  const speechOutputSupported = useSyncExternalStore(
    subscribeNoop,
    getSpeechOutputSupported,
    getServerSpeechOutputSupported
  );
  const [historyItems, setHistoryItems] = useState<PockyConversationSummary[]>(
    []
  );
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  // Thread skeleton: set while a stored conversation's messages load.
  const [threadLoading, setThreadLoading] = useState(false);
  const [deleteTarget, setDeleteTarget] =
    useState<PockyConversationSummary | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [memories, setMemories] = useState<PockyMemoryItem[]>([]);
  const [memoriesLoading, setMemoriesLoading] = useState(false);
  const [memoryError, setMemoryError] = useState(false);
  const [memoryDeletingId, setMemoryDeletingId] = useState<string | null>(null);
  // Inline memory editor: one row at a time, saved through updatePockyMemory.
  const [memoryEditingId, setMemoryEditingId] = useState<string | null>(null);
  const [memoryEditValue, setMemoryEditValue] = useState("");
  const [memorySaving, setMemorySaving] = useState(false);
  // Draft editor: options are fetched once per sheet open and the edited
  // message is a single id - only one card can be in edit mode at a time.
  const [draftOptions, setDraftOptions] = useState<DraftOptions | null>(null);
  const [draftOptionsLoadingId, setDraftOptionsLoadingId] = useState<
    string | null
  >(null);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  // Thread scroll: follow new content only while the reader is at the bottom.
  const [atBottom, setAtBottom] = useState(true);
  // Last completed assistant reply, announced politely (never the typewriter).
  const [announcement, setAnnouncement] = useState("");
  // A dismissed context chip stays hidden until the page context changes.
  const [dismissedContextKey, setDismissedContextKey] = useState<string | null>(
    null
  );
  // Free-tier quota hint from the last done event: remaining messages today
  // plus the post-message cooldown countdown shown above the composer.
  const [quota, setQuota] = useState<PockyUsageInfo | null>(null);
  // When the hint was received: a quota from a previous local day is stale
  // and must never block sending (the server would accept it again).
  const [quotaAt, setQuotaAt] = useState(0);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [clock, setClock] = useState(0);
  // History management: server search (pg_trgm), inline rename and export.
  const [historyQuery, setHistoryQuery] = useState("");
  const [historySearchResults, setHistorySearchResults] = useState<{
    query: string;
    items: PockyConversationSummary[];
  } | null>(null);
  const [historySearching, setHistorySearching] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [renameSaving, setRenameSaving] = useState(false);
  // TTS output: id of the assistant reply currently being read aloud.
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  // Message briefly ringed after jumping from a quote chip.
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(
    null
  );

  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Bubble just sent by the user: scrolled into view once it is painted.
  const sentBubbleRef = useRef<string | null>(null);
  // Keyboard overlap (iOS): pads the thread and lifts the composer.
  const keyboardInset = useKeyboardInset(isOpen);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  // The sheet mounts its body late (BottomSheet portal), so size the
  // textarea when the node appears - a prefilled long prompt then fits.
  const attachInput = useCallback((el: HTMLTextAreaElement | null) => {
    inputRef.current = el;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_HEIGHT)}px`;
  }, []);
  // After a send on a phone the keyboard closes (Codex-style): the reply gets
  // the full viewport instead of forcing a scroll back up to read its start.
  // Desktop keeps the composer focused for the next message.
  const settleComposerAfterSend = useCallback(() => {
    if (isMobileDevice()) {
      inputRef.current?.blur();
      return;
    }
    inputRef.current?.focus();
  }, []);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  // In-flight request generation: Stop bumps it so a late result is ignored.
  const requestSeqRef = useRef(0);
  // AbortController of the in-flight chat request: Stop aborts it for real
  // (the server aborts its upstream call too).
  const abortControllerRef = useRef<AbortController | null>(null);
  // Local id of the reply bubble currently receiving stream deltas.
  const streamingIdRef = useRef<string | null>(null);
  // Message tray above the composer (migration 083): text typed while a turn
  // runs, or left over after it. Steer items try to join the running turn at
  // its next safe boundary; queue items wait for it to end. Nothing here is a
  // chat bubble - the bubble appears only once the text is delivered.
  const [tray, setTray] = useState<PockyTrayItem[]>([]);
  // Ref mirror for the async stream handlers and the flush effect: they must
  // read the tray synchronously, never a stale render closure.
  const trayRef = useRef<PockyTrayItem[]>([]);
  // True while a flush / "send now" owns the tray: a concurrent flush must
  // never send the same text twice.
  const trayFlushingRef = useRef(false);
  // Inline edit of one tray item (only one at a time).
  const [trayEditingId, setTrayEditingId] = useState<string | null>(null);
  const [trayEditValue, setTrayEditValue] = useState("");

  // Every tray mutation goes through here so state and ref never drift.
  const applyTray = useCallback(
    (update: (items: PockyTrayItem[]) => PockyTrayItem[]) => {
      const next = update(trayRef.current);
      trayRef.current = next;
      setTray(next);
      return next;
    },
    []
  );

  const resetTray = useCallback(() => {
    trayRef.current = [];
    setTray([]);
    setTrayEditingId(null);
    setTrayEditValue("");
  }, []);

  /**
   * Restore the durable tray: unconsumed pocky_steering rows of the open
   * conversation come back after a reload (or a sheet reopen), merged by
   * steering id so a repeated load never duplicates an item. A read failure
   * keeps the chat usable - the rows simply stay queued for the next open.
   */
  useEffect(() => {
    if (!isOpen || !consented || !conversationId) return;
    let cancelled = false;
    void (async () => {
      try {
        const result = await listPendingPockySteering(conversationId);
        if (cancelled || !result.success || result.items.length === 0) return;
        applyTray((items) => mergeRestoredTrayItems(items, result.items));
      } catch {
        // Nothing to restore this time; the rows are not lost.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, consented, conversationId, applyTray]);

  // Unmounting must not leave a stream writing into dead state. Closing the
  // sheet is fine: the stream keeps running and lands in the thread.
  useEffect(
    () => () => {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    },
    []
  );

  // Cooldown countdown: tick once a second only while it is still running.
  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const timer = window.setInterval(() => {
      const now = Date.now();
      setClock(now);
      // Stop ticking the second the window closes (the effect cannot
      // re-run on its own because cooldownUntil does not change).
      if (now >= cooldownUntil) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownUntil]);
  const cooldownSeconds = Math.max(
    0,
    Math.ceil((cooldownUntil - clock) / 1000)
  );

  // Consent is account-level (migration 079): localStorage stays a fast mirror
  // so the card does not flash, but the server value decides. A legacy
  // local-only consent is migrated once; if that fails the consent card is
  // shown again instead of silently proceeding.
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    void (async () => {
      const local = consentSnapshot();
      let server = false;
      try {
        server = (await getPockyConsent()).consented;
      } catch {
        // An unreachable server counts as "not consented": the card is shown.
      }
      if (cancelled) return;
      let decision = decidePockyConsent({
        serverConsented: server,
        localConsented: local,
      });
      if (decision === "migrate") {
        // Legacy local consent: store it on the account once. On failure the
        // card is shown again - consent is never assumed from localStorage.
        let migration: "succeeded" | "failed" = "failed";
        try {
          const result = await grantPockyConsent();
          if (cancelled) return;
          if (result.success) migration = "succeeded";
        } catch {
          // Migration failed: fall through to the consent card.
        }
        if (cancelled) return;
        decision = decidePockyConsent({
          serverConsented: false,
          localConsented: local,
          migration,
        });
      }
      if (decision === "consented") {
        rememberConsentLocally();
        setServerConsented(true);
        return;
      }
      setServerConsented(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  // Accepting the consent card: save it on the account first, then update the
  // mirror and state. A failed save keeps the card visible.
  const grantConsent = useCallback(async () => {
    if (consentSaving) return;
    setConsentSaving(true);
    try {
      const result = await grantPockyConsent();
      if (!result.success) {
        toast.error(t.pocky.consentSaveFailed);
        return;
      }
      rememberConsentLocally();
      setServerConsented(true);
    } catch {
      toast.error(t.pocky.consentSaveFailed);
    } finally {
      setConsentSaving(false);
    }
  }, [consentSaving, t]);

  // Access mode is account-level: load it when the sheet opens, then keep the
  // local value in sync with the switcher. The chat route re-reads it from the
  // server for every turn, so this is display/editing only.
  useEffect(() => {
    if (!isOpen || !consented) return;
    let cancelled = false;
    void (async () => {
      try {
        const mode = await getPockyAccessMode();
        if (!cancelled) setAccessMode(mode);
      } catch {
        // Keep the safe default ("ask"): nothing runs without confirmation.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, consented]);

  // Slash command palette: shown while the composer holds "/...".
  const slashMatches = useMemo(() => {
    if (!input.startsWith("/")) return [];
    const query = input.split(/\s/)[0].toLowerCase();
    return SLASH_COMMANDS.filter((entry) => entry.command.startsWith(query));
  }, [input]);

  // History search: debounced server query (title + message content).
  useEffect(() => {
    if (view !== "history") return;
    const query = historyQuery.trim();
    if (!query) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setHistorySearching(true);
      void (async () => {
        try {
          const items = await searchPockyConversations(query);
          if (!cancelled) setHistorySearchResults({ query, items });
        } catch {
          if (!cancelled) setHistorySearchResults({ query, items: [] });
        } finally {
          if (!cancelled) setHistorySearching(false);
        }
      })();
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [historyQuery, view]);

  const scrollToLatest = useCallback((behavior: ScrollBehavior = "auto") => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
  }, []);

  const handleThreadScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setAtBottom(distance <= BOTTOM_THRESHOLD);
  }, []);

  // Ref mirror of atBottom: the typewriter callback reads it without being
  // re-created (and restarting the reveal) on every scroll.
  const atBottomRef = useRef(atBottom);
  useEffect(() => {
    atBottomRef.current = atBottom;
  }, [atBottom]);

  const handleContentGrow = useCallback(() => {
    if (atBottomRef.current) scrollToLatest("auto");
  }, [scrollToLatest]);

  // Follow new content only while the user is at the bottom; reading up must
  // never be yanked back to the end.
  useEffect(() => {
    if (!isOpen || !atBottom) return;
    scrollToLatest("auto");
  }, [isOpen, messages, pending, atBottom, scrollToLatest]);

  // The bubble the user just sent is revealed with the minimum scroll
  // (`block: "nearest"`): a reader scrolled up is never yanked past it.
  useEffect(() => {
    const id = sentBubbleRef.current;
    if (!id) return;
    sentBubbleRef.current = null;
    document
      .getElementById(`pocky-message-${id}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [messages]);

  // Entering the chat view always lands on the latest message.
  const previousViewRef = useRef(view);
  useEffect(() => {
    if (view === "chat" && previousViewRef.current !== "chat") {
      scrollToLatest("auto");
    }
    previousViewRef.current = view;
  }, [view, scrollToLatest]);

  // Auto-grow the composer up to eight lines.
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, COMPOSER_MAX_HEIGHT)}px`;
  }, [input, isOpen]);

  // Opening from a signal bubble prefills the composer - never auto-sends,
  // so no AI quota is spent until the user hits send.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncs an external launch request into the draft; the render-time alternative is also lint-banned
    if (isOpen && initialPrompt) setInput(initialPrompt);
  }, [isOpen, initialPrompt]);

  const abortVoice = useCallback(() => {
    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    try {
      recognition?.abort();
    } catch {
      // Already stopped.
    }
  }, []);

  const stopVoice = useCallback(() => {
    abortVoice();
    setListening(false);
  }, [abortVoice]);

  // Never keep the microphone alive after closing or unmounting the sheet.
  // The cleanup only aborts (no setState); the recognition's own onend
  // callback clears the listening flag.
  useEffect(() => {
    if (!isOpen) return;
    return () => abortVoice();
  }, [isOpen, abortVoice]);

  const toggleVoice = useCallback(() => {
    // The ref guard covers a double click before the listening state lands.
    if (listening || recognitionRef.current) {
      stopVoice();
      return;
    }
    const Recognition = getSpeechRecognitionCtor();
    if (!Recognition) return;
    try {
      const recognition = new Recognition();
      recognition.lang = language === "id" ? "id-ID" : "en-US";
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.onresult = (event) => {
        let transcript = "";
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          transcript += event.results[i][0]?.transcript ?? "";
        }
        const text = transcript.trim();
        if (!text) return;
        setInput((prev) => {
          const base = prev.trimEnd();
          const joined = base ? `${base} ${text}` : text;
          return joined.slice(0, POCKY_LIMITS.maxMessageLength);
        });
      };
      recognition.onerror = () => {
        recognitionRef.current = null;
        setListening(false);
      };
      recognition.onend = () => {
        recognitionRef.current = null;
        setListening(false);
      };
      recognitionRef.current = recognition;
      recognition.start();
      setListening(true);
    } catch {
      recognitionRef.current = null;
      setListening(false);
    }
  }, [language, listening, stopVoice]);

  const startNewChat = useCallback(() => {
    // A stopped request may still be in flight: never let it land here.
    requestSeqRef.current += 1;
    // Pending tray items belong to the old conversation.
    resetTray();
    setMessages([]);
    setConversationId(null);
    setInput("");
    setQuote(null);
    setView("chat");
    setRevealId(null);
    setEditingMessageId(null);
    setAtBottom(true);
    setAnnouncement("");
    setDismissedContextKey(null);
  }, [resetTray]);

  // Reopening the sheet always lands in the chat, not on a stale history view.
  const handleClose = useCallback(() => {
    stopVoice();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingId(null);
    setView("chat");
    setRevealId(null);
    setEditingMessageId(null);
    setAtBottom(true);
    // Per sheet open: the next open re-reads accounts/categories.
    setDraftOptions(null);
    // A bubble-generated question is not a user draft: don't carry it over.
    if (initialPrompt) setInput("");
    onClose();
  }, [initialPrompt, onClose, stopVoice]);

  const describeError = useCallback(
    (error?: string): string =>
      looksRateLimited(error)
        ? t.pocky.rateLimited
        : error?.trim() || t.pocky.error,
    [t]
  );

  const patchMessage = useCallback(
    (id: string, patch: Partial<ChatMessage>) => {
      setMessages((prev) =>
        prev.map((m) => (m.id === id ? { ...m, ...patch } : m))
      );
    },
    []
  );

  /** Adds text to the tray as a "wait for the turn to end" item. */
  const queueTrayText = useCallback(
    (content: string) => {
      applyTray((items) =>
        addTrayItem(
          items,
          trayItem({ localId: nextLocalId(), content, mode: "queue" })
        )
      );
    },
    [applyTray]
  );

  // The context chip is keyed by the page context it describes: navigating to
  // another page (new key) shows it again, dismissing hides it until then.
  const contextKey = pageContext
    ? `${pageContext.path}|${pageContext.entityId ?? ""}`
    : null;
  const contextDismissed =
    contextKey !== null && dismissedContextKey === contextKey;

  const handleSend = useCallback(
    async (raw?: string, options?: { force?: boolean }): Promise<boolean> => {
      if (!consented) return false;
      // Pre-check the limits already shown above the composer: refusing here
      // keeps the typed text intact instead of clearing it for a request the
      // server would only reject (it still enforces the same limits). Limits
      // only gate a NEW turn: steering into the running one is not a request.
      if (!pending && raw === undefined) {
        if (cooldownSeconds > 0) {
          toast.error(
            t.pocky.quotaCooldown.replace("{seconds}", String(cooldownSeconds))
          );
          return false;
        }
        // Only a same-day hint may block: the counter resets at the user's
        // local midnight and the hint is not refreshed on its own.
        const quotaFresh =
          quotaAt > 0 &&
          getTodayDateStringInTimeZone(timeZone) ===
            instantToDateStringInTimeZone(new Date(quotaAt), timeZone);
        if (quota && quota.remaining <= 0 && quotaFresh) {
          toast.error(t.pocky.rateLimited);
          return false;
        }
      }
      const expanded = expandSlashCommand(
        (raw ?? input).trim(),
        language === "en" ? "en" : "id"
      );
      if (!expanded) {
        // An incomplete /catat keeps the text so the user can finish it.
        inputRef.current?.focus();
        return false;
      }
      const message = expanded.text;
      const slashCommand = expanded.slashCommand;
      if (!message) return false;

      // The quote travels as a markdown blockquote inside the message itself,
      // so the server needs no extra text field (and history keeps it). Its
      // message id is sent alongside so an undo reply can target that action.
      // Regenerate passes `raw` and must never re-attach an unrelated quote.
      // The quote must never eat the user's own question: cap it to the room
      // left in the 1000-char server limit ("> " + two newlines = 4 chars).
      const quoteBudget = POCKY_LIMITS.maxMessageLength - message.length - 4;
      const quoteText =
        quote && raw === undefined && quoteBudget > 0
          ? quote.text.slice(0, quoteBudget)
          : "";
      const outgoing = quoteText ? `> ${quoteText}\n\n${message}` : message;

      if (pending && !options?.force) {
        // The composer stays usable while a turn runs: the text joins the TRAY
        // above it instead of opening a second stream, and is sent as the next
        // turn once this one ends. Steering the running turn is a per-item
        // tray action, not a composer mode. Neither adds a chat bubble - the
        // bubble appears on delivery.
        queueTrayText(outgoing);
        setInput("");
        setQuote(null);
        stopVoice();
        settleComposerAfterSend();
        return true;
      }

      // One generation per send: Stop bumps the sequence so anything the
      // aborted stream still delivers is ignored.
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;

      // Sending is an explicit "I'm done reading": finish any reveal now,
      // and stop the mic so the transcript can't fight the send.
      // Kept so a guard refusal (nothing persisted) can put it back.
      const previousInput = input;
      const previousQuote = quote;
      setRevealId(null);
      setQuote(null);
      stopVoice();
      setInput("");
      setPending(true);
      // Desktop keeps focus in the composer; on a phone the keyboard closes
      // so the reply is readable without scrolling back up.
      settleComposerAfterSend();
      // Kept so a guard refusal (nothing persisted) can take it back out.
      const outgoingId = nextLocalId();
      // The new bubble is scrolled into view (nearest) once painted - a
      // reader scrolled up is not yanked to the end.
      sentBubbleRef.current = outgoingId;
      setMessages((prev) => [
        ...prev,
        {
          id: outgoingId,
          role: "user",
          content: outgoing,
          createdAt: new Date().toISOString(),
        },
      ]);

      const controller = new AbortController();
      abortControllerRef.current = controller;
      streamingIdRef.current = null;

      // The reply bubble is created on the first delta and patched by id from
      // then on (the id becomes the server message id on done). There is no
      // typewriter here: the stream itself is the reveal.
      let assistantText = "";

      // One streaming bubble per reply: created by the first delta OR the
      // first live tool event (a tool round can run before any text arrives).
      const ensureStreamingId = (): string => {
        const existing = streamingIdRef.current;
        if (existing) return existing;
        const id = nextLocalId();
        streamingIdRef.current = id;
        setMessages((prev) => [
          ...prev,
          {
            id,
            role: "assistant",
            content: "",
            streaming: true,
            createdAt: new Date().toISOString(),
          },
        ]);
        return id;
      };

      const appendDelta = (text: string) => {
        const id = ensureStreamingId();
        setMessages((prev) =>
          prev.map((m) =>
            m.id === id ? { ...m, content: m.content + text } : m
          )
        );
      };

      // Live tool activity: "started" appends a row, ok/error closes the
      // newest matching running row. Bounded so a long tool loop cannot grow
      // the bubble without limit; done/stop/error clears it.
      const appendToolActivity = (name: string, status: PockyLiveToolStatus) => {
        const id = ensureStreamingId();
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== id) return m;
            // A tool call ends the round that streamed text before it: the
            // final reply is a NEW round, and keeping the preamble would make
            // the done event rewrite the bubble (it read as fake streaming).
            const content = status === "started" ? "" : m.content;
            const live = [...(m.liveTools ?? [])];
            if (status === "started") {
              live.push({ name, status });
            } else {
              let updated = false;
              for (let index = live.length - 1; index >= 0; index -= 1) {
                if (live[index].name === name && live[index].status === "started") {
                  live[index] = { name, status };
                  updated = true;
                  break;
                }
              }
              // The running row may already have been dropped by the cap:
              // still show the outcome instead of losing it.
              if (!updated) live.push({ name, status });
            }
            return { ...m, content, liveTools: live.slice(-LIVE_TOOLS_MAX) };
          })
        );
      };

      const appendFailure = (reply?: string, error?: string) => {
        const text = reply?.trim() || describeError(error);
        setMessages((prev) => [
          ...prev,
          {
            id: nextLocalId(),
            role: "assistant",
            content: text,
            variant: looksRateLimited(error) ? "rate-limit" : "error",
            createdAt: new Date().toISOString(),
          },
        ]);
        // Failures end the turn, so they are announced like a final reply.
        setAnnouncement(text);
      };

      // Whether the server answered at all: a flush that never got a response
      // can safely put its item back in the tray.
      let responded = false;
      // Whether this send became a real turn (persisted or answered): the
      // post-turn flush only drops its tray item on true.
      let accepted = false;

      try {
        const requestBody: PockyChatInput = {
          message: outgoing,
          conversationId: conversationId ?? undefined,
          ...(slashCommand ? { slashCommand } : {}),
          // The structured target is sent whenever a quote is attached - even
          // when its text was capped to zero - so the server can load that
          // bubble for "yang ini" / "ubah nominalnya" demands.
          ...(quote && raw === undefined ? { replyToMessageId: quote.messageId } : {}),
          pageContext: contextDismissed
            ? undefined
            : pageContext ?? (pathname ? { path: pathname } : undefined),
        };
        const response = await fetch("/api/pocky/chat", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "text/event-stream",
          },
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        });
        responded = true;

        const body = response.body;
        if (!response.ok || !body) {
          // HTTP-level failure: the route may still answer with JSON.
          let failureReply: string | undefined;
          let failureError: string | undefined;
          try {
            const rawBody = await response.text();
            if (rawBody) {
              try {
                const parsed = JSON.parse(rawBody) as {
                  reply?: unknown;
                  error?: unknown;
                };
                if (typeof parsed.reply === "string") failureReply = parsed.reply;
                if (typeof parsed.error === "string") failureError = parsed.error;
              } catch {
                // Not JSON (e.g. an HTML login page): fall back to the status.
              }
            }
          } catch {
            // Body unreadable: the status below still tells the story.
          }
          // Never surface raw route codes ("unauthorized"): only a
          // rate-limit hint or the generic copy, like the old action did.
          const limitError =
            response.status === 429
              ? "429"
              : looksRateLimited(failureError)
                ? failureError
                : undefined;
          if (seq === requestSeqRef.current) {
            // A flushed send that never persisted leaves no phantom bubble:
            // its text returns to the tray as a failed item.
            if (options?.force) {
              setMessages((prev) => prev.filter((m) => m.id !== outgoingId));
            }
            appendFailure(failureReply, limitError);
          }
          return false;
        }

        const reader = body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let finished = false;

        // One SSE line; returns true once the stream is complete (done/error
        // or [DONE]). A chunk can cut anywhere, so the tail stays buffered.
        const processLine = (rawLine: string): boolean => {
          const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
          if (!line.startsWith("data:")) return false;
          const payload = line.slice(5).trim();
          if (!payload) return false;
          if (payload === "[DONE]") return true;
          const event = parsePockyStreamEvent(payload);
          if (!event) return false;

          if (event.type === "delta") {
            assistantText += event.text;
            appendDelta(event.text);
            return false;
          }

          if (event.type === "tool") {
            // Live activity only: the final done event carries the persisted
            // tool row, so this never decides anything.
            appendToolActivity(event.name, event.status);
            return false;
          }

          if (event.type === "steer") {
            // A round of THIS turn delivered the text: it leaves the tray and
            // becomes a normal user bubble. The event content is the source of
            // truth for the bubble - the stored id may be missing if the
            // message insert failed after the claim.
            const applied = consumeTrayEvent(trayRef.current, {
              id: event.id,
              ...(event.messageId ? { messageId: event.messageId } : {}),
            });
            if (applied.delivered) {
              trayRef.current = applied.tray;
              setTray(applied.tray);
            }
            // A stale stream (another generation, another conversation) still
            // clears its tray item but never paints into the thread.
            if (seq !== requestSeqRef.current) return false;
            const delivered = event.content || applied.delivered?.content || "";
            if (delivered) {
              const bubbleId = event.messageId || nextLocalId();
              setMessages((prev) =>
                prev.some((m) => m.id === bubbleId)
                  ? prev
                  : [
                      ...prev,
                      {
                        id: bubbleId,
                        role: "user",
                        content: delivered,
                        createdAt: new Date().toISOString(),
                      },
                    ]
              );
            }
            return false;
          }

          if (event.type === "error") {
            const streamingId = streamingIdRef.current;
            streamingIdRef.current = null;
            if (streamingId)
              patchMessage(streamingId, { streaming: false, liveTools: undefined });
            appendFailure(event.reply, event.error);
            // The server answered: the text reached it, so a flushed item is
            // never sent a second time.
            accepted = true;
            return true;
          }

          // done: attach everything the server kept for this reply.
          if (event.conversationId) setConversationId(event.conversationId);
          if (event.usage) {
            const nowMs = Date.now();
            setQuota(event.usage);
            setQuotaAt(nowMs);
            setClock(nowMs);
            // The server reports the cooldown still remaining after this
            // turn (counted from the user message's created_at), not the
            // full window: anchoring it to the receipt time is honest.
            setCooldownUntil(nowMs + event.usage.cooldownMs);
          }
          // Guard refusal (rate limit, empty message, storage): the server
          // persisted nothing - no conversation, no message, no card. Keep
          // the typed text in the composer instead of leaving a phantom
          // bubble that disappears on reload.
          if (!event.conversationId && !event.messageId && !event.actionCard) {
            streamingIdRef.current = null;
            if (raw === undefined) {
              setInput(previousInput);
              if (previousQuote) setQuote(previousQuote);
              // The optimistic user bubble was never stored: drop it so the
              // thread matches the restored composer.
              setMessages((prev) => prev.filter((m) => m.id !== outgoingId));
            } else if (options?.force) {
              // Flushed text that the server refused before persisting:
              // the tray keeps it as a failed item, the bubble is a phantom.
              setMessages((prev) => prev.filter((m) => m.id !== outgoingId));
            }
            toast.error(event.reply ?? t.pocky.rateLimited);
            return true;
          }
          // Persisted turn: the flush may drop its tray item.
          accepted = true;
          const streamingId = streamingIdRef.current;
          streamingIdRef.current = null;
          if (streamingId) {
            patchMessage(streamingId, {
              ...(event.messageId ? { id: event.messageId } : {}),
              // The server's final text is authoritative (it also covers a
              // stream that ended early).
              ...(event.reply ? { content: event.reply } : {}),
              actionCard: event.actionCard,
              actionStatus: event.actionCard
                ? event.actionStatus ?? "pending"
                : undefined,
              actionError: event.actionError,
              ...(event.actionReceiptId && event.actionCard
                ? {
                    actionReceipt: {
                      id: event.actionReceiptId,
                      kind: event.actionCard.kind,
                      undoneAt: null,
                    },
                  }
                : {}),
              toolCalls: event.toolCalls,
              streaming: false,
              liveTools: undefined,
              ...(event.stopped ? { stopped: true } : {}),
            });
          } else if (event.stopped) {
            setMessages((prev) => [
              ...prev,
              {
                id: nextLocalId(),
                role: "assistant",
                content: t.pocky.stoppedNote,
                variant: "note",
                createdAt: new Date().toISOString(),
              },
            ]);
          } else if (event.actionCard || event.reply) {
            // No streamed text (deterministic/template reply or a draft):
            // render the authoritative final text / draft from the done event.
            const revealedId = event.messageId || nextLocalId();
            // Typewriter for this fresh, non-streamed reply (the stream
            // itself is the reveal for streamed ones).
            setRevealId(revealedId);
            setMessages((prev) => [
              ...prev,
              {
                id: revealedId,
                role: "assistant",
                content: event.reply ?? "",
                actionCard: event.actionCard ?? null,
                actionStatus: event.actionCard
                  ? event.actionStatus ?? "pending"
                  : undefined,
                actionError: event.actionError,
                ...(event.actionReceiptId && event.actionCard
                  ? {
                      actionReceipt: {
                        id: event.actionReceiptId,
                        kind: event.actionCard.kind,
                        undoneAt: null,
                      },
                    }
                  : {}),
                toolCalls: event.toolCalls,
                createdAt: new Date().toISOString(),
                ...(event.stopped ? { stopped: true } : {}),
              },
            ]);
          }
          // Sequential multi-action: each extra card is its own stored
          // message, so it confirms, cancels and reloads independently.
          if (event.extraActions) {
            const extras = event.extraActions;
            setMessages((prev) => [
              ...prev,
              ...extras.map((extra) => ({
                id: extra.messageId,
                role: "assistant" as const,
                content: extra.reply,
                actionCard: extra.actionCard,
                actionStatus: extra.actionStatus ?? "pending",
                actionError: extra.actionError,
                ...(extra.actionReceiptId
                  ? {
                      actionReceipt: {
                        id: extra.actionReceiptId,
                        kind: extra.actionCard.kind,
                        undoneAt: null,
                      },
                    }
                  : {}),
                createdAt: new Date().toISOString(),
              })),
            ]);
          }
          if (assistantText) setAnnouncement(assistantText);
          return true;
        };

        while (!finished) {
          const { value, done: readDone } = await reader.read();
          if (readDone) {
            // Flush the decoder and the last line: the stream may end
            // without a trailing newline.
            buffer += decoder.decode();
            for (const line of buffer.split("\n")) {
              if (processLine(line)) {
                finished = true;
                break;
              }
            }
            break;
          }
          if (controller.signal.aborted) return responded;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) {
            if (controller.signal.aborted) return responded;
            if (processLine(line)) {
              finished = true;
              break;
            }
          }
        }

        // The stream closed without a done/error event: the reply was cut off.
        if (
          !finished &&
          seq === requestSeqRef.current &&
          !controller.signal.aborted
        ) {
          // The request reached the server; never resend it from the tray.
          accepted = true;
          const streamingId = streamingIdRef.current;
          streamingIdRef.current = null;
          if (streamingId) patchMessage(streamingId, { streaming: false, liveTools: undefined });
          if (assistantText) {
            const text = t.pocky.streamingFailed;
            setMessages((prev) => [
              ...prev,
              {
                id: nextLocalId(),
                role: "assistant",
                content: text,
                variant: "error",
                createdAt: new Date().toISOString(),
              },
            ]);
            setAnnouncement(text);
          } else {
            appendFailure();
          }
        }
      } catch (error) {
        const aborted =
          controller.signal.aborted ||
          (error instanceof DOMException && error.name === "AbortError") ||
          (error instanceof Error && error.name === "AbortError");
        if (aborted) {
          // Stop already marked the partial reply: never surface an error.
          if (seq === requestSeqRef.current) {
            const streamingId = streamingIdRef.current;
            streamingIdRef.current = null;
            if (streamingId) {
              patchMessage(streamingId, { streaming: false, stopped: true, liveTools: undefined });
            }
            setPending(false);
          }
          return responded;
        }
        if (seq !== requestSeqRef.current) return responded;
        // Keep whatever already streamed; the failure gets its own bubble.
        const streamingId = streamingIdRef.current;
        streamingIdRef.current = null;
        if (streamingId) patchMessage(streamingId, { streaming: false, liveTools: undefined });
        appendFailure();
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        // A newer generation (or a stop) owns pending now - never clear it.
        if (seq === requestSeqRef.current) {
          streamingIdRef.current = null;
          setPending(false);
          // Never re-open the phone keyboard when a turn ends.
          if (!isMobileDevice()) inputRef.current?.focus();
        }
      }
      return accepted;
    },
    [
      consented,
      pending,
      input,
      quote,
      conversationId,
      pageContext,
      pathname,
      contextDismissed,
      cooldownSeconds,
      quota,
      quotaAt,
      timeZone,
      describeError,
      stopVoice,
      settleComposerAfterSend,
      patchMessage,
      queueTrayText,
      language,
      t,
    ]
  );

  /**
   * Post-turn flush of the tray: once a turn ends (done, error or Stop) the
   * waiting items are sent as normal next turns, oldest first. A persisted
   * steering row is deleted first so an overlapping turn can never inject it
   * too. Stop aborts the turn but never clears the tray.
   *
   * The head is marked `sending` through the ref before the network call, so a
   * double effect invocation (or a late steer event) can never send it twice;
   * a failed send returns it to the tray instead of losing its text.
   */
  useEffect(() => {
    if (!consented || pending || trayFlushingRef.current) return;
    if (abortControllerRef.current) return;
    const { next, tray: marked } = beginTrayFlush(trayRef.current);
    if (!next) return;
    trayFlushingRef.current = true;
    trayRef.current = marked;
    setTray(marked);
    void (async () => {
      try {
        // The steering row is the delivery latch: resolve it before sending.
        let deletion: TraySteeringDeletion = "deleted";
        let consumedMessageId: string | null = null;
        if (next.steeringId) {
          try {
            const result = await deletePockySteering(next.steeringId);
            if (!result.success) {
              deletion = "error";
            } else if (!result.deleted) {
              deletion = "missing";
              consumedMessageId = result.messageId ?? null;
            }
          } catch {
            deletion = "error";
          }
        }
        const decision = decideTraySend(next, deletion, consumedMessageId);
        if (decision.kind === "failed") {
          // Unresolved row: keep the text AND its ids (a retry must resolve the
          // row again), failed blocks the head so nothing is sent behind it.
          applyTray((items) =>
            finishTrayFlush(items, next.localId, "unresolved")
          );
          return;
        }
        if (decision.kind === "delivered") {
          // A round already injected it: never resend. Reconcile the bubble
          // when its stored id is known and the thread does not show it yet.
          if (decision.messageId) {
            const bubbleId = decision.messageId;
            setMessages((prev) =>
              prev.some((m) => m.id === bubbleId)
                ? prev
                : [
                    ...prev,
                    {
                      id: bubbleId,
                      role: "user",
                      content: next.content,
                      createdAt: new Date().toISOString(),
                    },
                  ]
            );
          }
          applyTray((items) => finishTrayFlush(items, next.localId, "sent"));
          return;
        }
        const sent = await handleSend(next.content, { force: true });
        applyTray((items) =>
          finishTrayFlush(items, next.localId, sent ? "sent" : "failed")
        );
      } finally {
        trayFlushingRef.current = false;
        // Nudge the effect so the next waiting item can start right away
        // (finishTrayFlush always returns a fresh array).
        setTray((items) => [...items]);
      }
    })();
  }, [consented, pending, tray, applyTray, handleSend]);

  /**
   * Regenerate = resend the last user message through the normal send path,
   * so quota, persistence and the reply pipeline all behave exactly like a
   * fresh turn. Offered only on the last assistant reply.
   */
  const lastAssistantId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const message = messages[i];
      // Quiet notes are not replies: they must not steal Regenerate.
      if (message.role === "assistant" && message.variant !== "note") {
        return message.id;
      }
    }
    return null;
  }, [messages]);

  const lastUserMessage = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "user") return messages[i].content;
    }
    return null;
  }, [messages]);

  const handleRegenerate = useCallback(() => {
    if (pending || !lastUserMessage) return;
    void handleSend(lastUserMessage);
  }, [pending, lastUserMessage, handleSend]);

  /**
   * Stop is real: it aborts the in-flight request (the server aborts its
   * upstream call too). The partial reply stays, marked stopped, and the
   * sequence bump makes anything the aborted stream still delivers a no-op.
   */
  const handleStop = useCallback(() => {
    const controller = abortControllerRef.current;
    if (!pending || !controller) return;
    requestSeqRef.current += 1;
    abortControllerRef.current = null;
    controller.abort();
    const streamingId = streamingIdRef.current;
    streamingIdRef.current = null;
    if (streamingId) {
      patchMessage(streamingId, { streaming: false, stopped: true, liveTools: undefined });
    } else {
      setMessages((prev) => [
        ...prev,
        {
          id: nextLocalId(),
          role: "assistant",
          content: t.pocky.stoppedNote,
          variant: "note",
          createdAt: new Date().toISOString(),
        },
      ]);
    }
    setPending(false);
    if (!isMobileDevice()) inputRef.current?.focus();
  }, [pending, patchMessage, t]);

  // ---------------------------------------------------------------------
  // Tray item actions (edit / delete / steer / send now)
  // ---------------------------------------------------------------------

  /** Inline edit of one tray item: the row is updated first when persisted. */
  const startTrayEdit = useCallback((item: PockyTrayItem) => {
    setTrayEditingId(item.localId);
    setTrayEditValue(item.content);
  }, []);

  const cancelTrayEdit = useCallback(() => {
    setTrayEditingId(null);
    setTrayEditValue("");
  }, []);

  const handleSaveTrayEdit = useCallback(async () => {
    const localId = trayEditingId;
    const item = trayRef.current.find((entry) => entry.localId === localId);
    if (!item) return;
    const text = trayEditValue.trim().slice(0, POCKY_LIMITS.maxMessageLength);
    if (!text) return;
    if (item.steeringId) {
      try {
        const result = await updatePockySteering({
          id: item.steeringId,
          content: text,
        });
        if (!result.success) {
          toast.error(result.error);
          return;
        }
      } catch {
        toast.error(t.pocky.error);
        return;
      }
    }
    applyTray((items) => editTrayItem(items, item.localId, text));
    cancelTrayEdit();
  }, [trayEditingId, trayEditValue, applyTray, cancelTrayEdit, t]);

  /** Explicit tray delete: the persisted row goes first, when there is one. */
  const handleTrayDelete = useCallback(
    async (item: PockyTrayItem) => {
      if (item.steeringId) {
        try {
          const result = await deletePockySteering(item.steeringId);
          if (!result.success) {
            toast.error(result.error);
            return;
          }
        } catch {
          toast.error(t.pocky.error);
          return;
        }
      }
      applyTray((items) => removeTrayItem(items, item.localId));
      if (trayEditingId === item.localId) cancelTrayEdit();
    },
    [applyTray, cancelTrayEdit, trayEditingId, t]
  );

  /**
   * Tray Steer: persist this item as a pocky_steering row so the running turn
   * picks it up at its next safe boundary, and switch its badge to "steering".
   * Only possible while a turn runs in an existing conversation; an item that
   * already has a row is only re-marked locally (a second row would risk a
   * double delivery). The post-turn flush resolves the row before sending, so
   * the text can never be delivered twice.
   */
  const handleTraySteer = useCallback(
    async (item: PockyTrayItem) => {
      if (!conversationId || !pending || trayFlushingRef.current) return;
      const existingId = item.steeringId;
      if (existingId) {
        applyTray((items) => markTraySteered(items, item.localId, existingId));
        return;
      }
      try {
        const result = await steerPockyMessage(conversationId, item.content);
        if (!result.success) {
          toast.error(result.error);
          return;
        }
        applyTray((items) =>
          markTraySteered(items, item.localId, result.steeringId)
        );
      } catch {
        toast.error(t.pocky.error);
      }
    },
    [applyTray, conversationId, pending, t]
  );

  /**
   * Send now = interrupt: abort the running stream, resolve the pending steer
   * row (so it can never be injected later) and send the text as a normal turn.
   * The abort is client-driven; the item leaves the tray before it, so the
   * flush can never pick it up in between. Like the flush, it only sends when
   * the row delete won: a row a round already consumed means the text was
   * delivered - it is reconciled, never resent.
   */
  const handleTraySendNow = useCallback(
    async (item: PockyTrayItem) => {
      if (trayFlushingRef.current) return;
      trayFlushingRef.current = true;
      try {
        applyTray((items) => removeTrayItem(items, item.localId));
        if (pending) handleStop();
        let deletion: TraySteeringDeletion = "deleted";
        let consumedMessageId: string | null = null;
        if (item.steeringId) {
          try {
            const result = await deletePockySteering(item.steeringId);
            if (!result.success) {
              deletion = "error";
            } else if (!result.deleted) {
              deletion = "missing";
              consumedMessageId = result.messageId ?? null;
            }
          } catch {
            deletion = "error";
          }
        }
        const decision = decideTraySend(item, deletion, consumedMessageId);
        if (decision.kind === "failed") {
          // Unresolved row: keep the item (and its text) for a retry.
          applyTray((items) => [{ ...item, status: "failed" }, ...items]);
          return;
        }
        if (decision.kind === "delivered") {
          if (decision.messageId) {
            const bubbleId = decision.messageId;
            setMessages((prev) =>
              prev.some((m) => m.id === bubbleId)
                ? prev
                : [
                    ...prev,
                    {
                      id: bubbleId,
                      role: "user",
                      content: item.content,
                      createdAt: new Date().toISOString(),
                    },
                  ]
            );
          }
          return;
        }
        const sent = await handleSend(item.content, { force: true });
        if (!sent) {
          // The tray survives a failed send: the text is never lost.
          applyTray((items) => [
            { ...item, status: "failed", steeringId: null, messageId: null },
            ...items,
          ]);
        }
      } finally {
        trayFlushingRef.current = false;
        // Nudge the flush effect for anything still waiting behind this item.
        setTray((items) => [...items]);
      }
    },
    [applyTray, pending, handleStop, handleSend]
  );

  // Escape anywhere in the open sheet stops the pending generation.
  useEffect(() => {
    if (!isOpen || !pending) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      handleStop();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [isOpen, pending, handleStop]);

  const handleReply = useCallback((message: ChatMessage) => {
    setQuote({
      messageId: message.id,
      role: message.role,
      text: buildQuoteText(message.content),
    });
    inputRef.current?.focus();
  }, []);

  /** Scrolls the thread to a quoted message and rings it briefly. */
  const handleJumpToMessage = useCallback((messageId: string) => {
    const element = document.getElementById(`pocky-message-${messageId}`);
    if (!element) return;
    element.scrollIntoView({
      behavior: getReducedMotion() ? "auto" : "smooth",
      block: "center",
    });
    setHighlightedMessageId(messageId);
    window.setTimeout(
      () =>
        setHighlightedMessageId((current) =>
          current === messageId ? null : current
        ),
      1600
    );
  }, []);

  /**
   * Thumbs feedback: optimistic in the bubble, rolled back when the server
   * rejects it. Only persisted replies (server ids) can be rated.
   */
  const handleFeedback = useCallback(
    async (message: ChatMessage, rating: 1 | -1, reason?: string) => {
      if (!isPersistedMessageId(message.id)) return;
      const previous = message.feedback ?? null;
      patchMessage(message.id, { feedback: { rating, reason: reason ?? null } });
      try {
        const result = await submitPockyFeedback({
          messageId: message.id,
          rating,
          reason: reason ?? null,
        });
        if (result.error) {
          patchMessage(message.id, { feedback: previous });
          toast.error(t.pocky.error);
        }
      } catch {
        patchMessage(message.id, { feedback: previous });
        toast.error(t.pocky.error);
      }
    },
    [patchMessage, t]
  );

  const handleConfirmAction = useCallback(
    async (message: ChatMessage) => {
      const card = message.actionCard;
      if (!card || confirmingId) return;
      // A retry replaces the inline error from a failed auto-confirm.
      patchMessage(message.id, { actionError: undefined });
      setConfirmingId(message.id);
      try {
        const result = await confirmPockyAction(card, message.id);
        if (result.success) {
          patchMessage(message.id, {
            actionStatus: "confirmed",
            // Any action that wrote an undo receipt (create, update or delete)
            // gets it attached so the Undo button shows immediately.
            ...(result.receiptId
              ? {
                  actionReceipt: {
                    id: result.receiptId,
                    kind: card.kind,
                    undoneAt: null,
                  },
                }
              : {}),
            // The card ran but Undo is unavailable: never hide that.
            ...(result.actionError ? { actionError: result.actionError } : {}),
          });
          toast.success(t.pocky.actionSuccess);
          if (result.redirectTo) {
            handleClose();
            router.push(result.redirectTo);
          }
        } else {
          if (result.claimed) {
            // The server kept the claim because the action may have run: the
            // card must show confirmed, never offer a second execution.
            patchMessage(message.id, {
              actionStatus: "confirmed",
              actionError: result.actionError ?? result.error,
            });
          }
          toast.error(result.error?.trim() || t.pocky.actionFailed);
        }
      } catch {
        // A transport failure says nothing about the server state; a retry is
        // still safe because the server claims the card atomically.
        toast.error(t.pocky.actionFailed);
      } finally {
        setConfirmingId(null);
      }
    },
    [confirmingId, patchMessage, handleClose, router, t]
  );

  /**
   * Cancel a pending draft on the server too: the card is patched optimistically
   * and rolled back when the write fails, so a reload can never bring a
   * cancelled draft back as pending.
   */
  const handleCancelAction = useCallback(
    async (message: ChatMessage) => {
      const previousStatus = message.actionStatus ?? "pending";
      if (cancellingId || previousStatus !== "pending") return;
      // Nothing was stored for a local card: cancelling it is purely local.
      if (!isPersistedMessageId(message.id)) {
        patchMessage(message.id, { actionStatus: "cancelled", actionError: undefined });
        return;
      }
      patchMessage(message.id, { actionStatus: "cancelled", actionError: undefined });
      setCancellingId(message.id);
      try {
        const result = await cancelPockyAction(message.id);
        if (!result.success) {
          patchMessage(message.id, {
            actionStatus: previousStatus,
            actionError: result.error,
          });
          toast.error(result.error?.trim() || t.pocky.actionFailed);
        }
      } catch {
        patchMessage(message.id, { actionStatus: previousStatus });
        toast.error(t.pocky.actionFailed);
      } finally {
        setCancellingId(null);
      }
    },
    [cancellingId, patchMessage, t]
  );

  /** Undo a confirmed action through its receipt; the card keeps its status. */
  const handleUndoAction = useCallback(
    async (message: ChatMessage) => {
      const receipt = message.actionReceipt;
      if (!receipt || receipt.undoneAt || undoingMessageId) return;
      setUndoingMessageId(message.id);
      try {
        const result = await undoPockyAction(receipt.id);
        if (!result.success) {
          toast.error(result.error?.trim() || t.pocky.undoFailed);
          return;
        }
        patchMessage(message.id, {
          actionReceipt: { ...receipt, undoneAt: new Date().toISOString() },
        });
        toast.success(t.pocky.undoSuccess);
      } catch {
        toast.error(t.pocky.undoFailed);
      } finally {
        setUndoingMessageId(null);
      }
    },
    [undoingMessageId, patchMessage, t]
  );

  /** Options are fetched once per sheet open and reused by every card. */
  const canEditWithOptions = useCallback(
    (kind: PockyActionCard["kind"], options: DraftOptions | null): boolean => {
      if (
        kind === "transaction" ||
        kind === "transactionDelete" ||
        kind === "transactionUpdate" ||
        kind === "recurring" ||
        kind === "debtPayment" ||
        kind === "transfer" ||
        kind === "investmentCashTransfer" ||
        kind === "goalDeposit" ||
        kind === "stockTrade" ||
        kind === "cryptoTrade" ||
        kind === "etfTrade"
      ) {
        return !!options && options.accounts.length > 0;
      }
      if (kind === "tagRule") {
        return !!options;
      }
      if (kind === "budget") {
        return (
          !!options &&
          options.categories.some((category) => category.type === "expense")
        );
      }
      // Goal only needs the local currency catalog.
      return true;
    },
    []
  );

  const handleStartEdit = useCallback(
    async (message: ChatMessage) => {
      const card = message.actionCard;
      if (!card) return;
      if (draftOptions && canEditWithOptions(card.kind, draftOptions)) {
        setEditingMessageId(message.id);
        return;
      }
      if (draftOptionsLoadingId) return;
      setDraftOptionsLoadingId(message.id);
      try {
        const options = await getPockyDraftOptions();
        if (!canEditWithOptions(card.kind, options)) {
          toast.error(t.pocky.editOptionsFailed);
          return;
        }
        setDraftOptions(options);
        setEditingMessageId(message.id);
      } catch {
        // A goal can still be edited without server options; the others cannot.
        if (card.kind === "goal") {
          setEditingMessageId(message.id);
        } else {
          toast.error(t.pocky.editOptionsFailed);
        }
      } finally {
        setDraftOptionsLoadingId(null);
      }
    },
    [draftOptions, draftOptionsLoadingId, canEditWithOptions, t]
  );

  /**
   * Save persists the edited card into the stored message FIRST (same
   * whitelist as a reload), then patches the local message. Confirm executes
   * the stored card, so a failed save keeps the editor open instead of
   * discarding the edit on the next reload.
   */
  const handleSaveEdit = useCallback(
    async (message: ChatMessage, values: DraftFieldValues) => {
      const card = message.actionCard;
      if (!card || savingEditId) return;
      if (!isPersistedMessageId(message.id)) {
        toast.error(t.pocky.editFailed);
        return;
      }
      const summary = buildDraftSummary(card, values, draftOptions, t.pocky);
      const nextCard = sanitizeStoredActionCard({
        ...card,
        ...(summary.title ? { title: summary.title } : {}),
        description: summary.description,
        details: summary.details,
        payload: buildDraftPayload(card, values, draftOptions),
      });
      if (!nextCard) {
        toast.error(t.pocky.editFailed);
        return;
      }
      setSavingEditId(message.id);
      try {
        const result = await updatePockyActionCard(message.id, nextCard);
        if (result.error) {
          toast.error(result.error || t.pocky.editFailed);
          return;
        }
        patchMessage(message.id, { actionCard: nextCard, actionError: undefined });
        setEditingMessageId(null);
      } catch {
        toast.error(t.pocky.editFailed);
      } finally {
        setSavingEditId(null);
      }
    },
    [draftOptions, savingEditId, patchMessage, t]
  );

  const handleCancelEdit = useCallback(() => {
    // The card was never mutated while editing, so closing the editor is
    // enough to restore the previous state.
    setEditingMessageId(null);
  }, []);

  /**
   * Persists the access mode through its server action, optimistically in the
   * switch and rolled back if the write fails. The chat route never trusts
   * this value: it re-reads the stored mode on every turn.
   */
  const handleAccessModeChange = useCallback(
    async (value: string) => {
      const next: PockyAccessMode = value === "full" ? "full" : "ask";
      if (next === accessMode || accessModeSaving) return;
      const previous = accessMode;
      setAccessMode(next);
      setAccessModeSaving(true);
      try {
        const result = await updatePockyAccessMode(next);
        if (!result.success) {
          setAccessMode(previous);
          toast.error(t.pocky.accessModeSaveFailed);
        }
      } catch {
        setAccessMode(previous);
        toast.error(t.pocky.accessModeSaveFailed);
      } finally {
        setAccessModeSaving(false);
      }
    },
    [accessMode, accessModeSaving, t]
  );

  const openHistory = useCallback(async () => {
    if (!consented) return;
    setView("history");
    setHistoryLoading(true);
    setHistoryError(false);
    try {
      const result = await listPockyConversations();
      if (result.error) {
        setHistoryError(true);
        return;
      }
      setHistoryItems(result.items);
    } catch {
      setHistoryError(true);
    } finally {
      setHistoryLoading(false);
    }
  }, [consented]);

  const openConversation = useCallback(
    async (id: string) => {
      if (openingId) return;
      // Switching threads invalidates any stopped-but-still-running request.
      // The same sequence guards this load: a send or "new chat" started while
      // it is in flight bumps the sequence and must win - the older rows may
      // never overwrite what the user did meanwhile (conversation A showing
      // under a null id was exactly that race).
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      const isCurrent = () => seq === requestSeqRef.current;
      setOpeningId(id);
      // Enter the thread right away: the message area shows its skeleton while
      // the server returns the rows (no spinner left behind in the history row).
      setConversationId(id);
      // The tray belongs to one thread.
      resetTray();
      setMessages([]);
      setInput("");
      setQuote(null);
      setRevealId(null);
      setEditingMessageId(null);
      setAtBottom(true);
      setThreadLoading(true);
      setView("chat");
      try {
        const result = await getPockyConversationMessages(id);
        if (!isCurrent()) return;
        if (result.error) toast.error(t.pocky.historyOpenFailed);
        setMessages(
          result.messages.map((m: PockyStoredMessage) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            actionCard: m.actionCard ?? null,
            // Old rows predate the status column: default to pending so
            // their card keeps the Confirm/Edit/Cancel buttons.
            actionStatus: m.actionCard
              ? m.actionStatus ?? "pending"
              : undefined,
            actionReceipt: m.actionReceipt ?? null,
            toolCalls: m.toolCalls ?? null,
            feedback: m.feedback ?? null,
            createdAt: m.createdAt,
          }))
        );
      } catch {
        if (isCurrent()) toast.error(t.pocky.historyOpenFailed);
      } finally {
        // Loading flags belong to this load only: clear them even when it
        // lost the race, or the thread skeleton would never go away.
        setOpeningId(null);
        setThreadLoading(false);
      }
    },
    [openingId, resetTray, t]
  );

  const handleDeleteConversation = useCallback(async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const result = await deletePockyConversation(deleteTarget.id);
      if (result?.error) {
        toast.error(result.error);
        return;
      }
      setHistoryItems((prev) => prev.filter((c) => c.id !== deleteTarget.id));
      setHistorySearchResults((prev) =>
        prev
          ? { ...prev, items: prev.items.filter((c) => c.id !== deleteTarget.id) }
          : null
      );
      if (conversationId === deleteTarget.id) {
        requestSeqRef.current += 1;
        resetTray();
        setMessages([]);
        setConversationId(null);
        setInput("");
        setQuote(null);
      }
      setDeleteTarget(null);
    } catch {
      toast.error(t.pocky.deleteFailed);
    } finally {
      setDeleting(false);
    }
  }, [deleteTarget, deleting, conversationId, resetTray, t]);

  const startRename = useCallback((conversation: PockyConversationSummary) => {
    setRenamingId(conversation.id);
    setRenameValue(conversation.title);
  }, []);

  const cancelRename = useCallback(() => {
    setRenamingId(null);
    setRenameValue("");
  }, []);

  const handleSaveRename = useCallback(async () => {
    const id = renamingId;
    const title = renameValue.trim();
    if (!id || !title || renameSaving) return;
    setRenameSaving(true);
    try {
      const result = await renamePockyConversation(id, title);
      if (result.error || !result.title) {
        toast.error(t.pocky.renameFailed);
        return;
      }
      const savedTitle = result.title;
      const apply = (list: PockyConversationSummary[]) =>
        list.map((c) => (c.id === id ? { ...c, title: savedTitle } : c));
      setHistoryItems(apply);
      setHistorySearchResults((prev) =>
        prev ? { ...prev, items: apply(prev.items) } : null
      );
      cancelRename();
    } catch {
      toast.error(t.pocky.renameFailed);
    } finally {
      setRenameSaving(false);
    }
  }, [renamingId, renameValue, renameSaving, cancelRename, t]);

  /** Export the current thread as Markdown or JSON (client-side download). */
  const handleExportConversation = useCallback(
    (format: "md" | "json") => {
      const exportable = messages.filter(
        (m) =>
          m.role === "user" ||
          (m.role === "assistant" && (!m.variant || m.variant === "normal"))
      );
      if (exportable.length === 0) {
        toast.error(t.pocky.exportEmpty);
        return;
      }
      const exportedAt = new Date().toISOString();
      let content: string;
      let extension: string;
      let mime: string;
      if (format === "json") {
        content = JSON.stringify(
          {
            exportedAt,
            conversationId,
            messages: exportable.map((m) => ({
              role: m.role,
              content: m.content,
              createdAt: m.createdAt ?? null,
              toolCalls: m.toolCalls ?? null,
              feedback: m.feedback ?? null,
            })),
          },
          null,
          2
        );
        extension = "json";
        mime = "application/json";
      } else {
        const lines = ["# Pocky chat", "", `_Exported ${exportedAt}_`, ""];
        for (const m of exportable) {
          lines.push(m.role === "user" ? "## User" : "## Pocky", "", m.content, "");
        }
        content = lines.join("\n");
        extension = "md";
        mime = "text/markdown";
      }
      const blob = new Blob([content], { type: `${mime};charset=utf-8` });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `pocky-chat-${conversationId ? conversationId.slice(0, 8) : "draft"}.${extension}`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [messages, conversationId, t]
  );

  /** TTS output: read one reply aloud, or stop it when tapped again. */
  const handleSpeak = useCallback(
    (message: ChatMessage) => {
      if (
        !speechOutputSupported ||
        typeof window === "undefined" ||
        !("speechSynthesis" in window)
      ) {
        return;
      }
      const synth = window.speechSynthesis;
      if (speakingId === message.id) {
        synth.cancel();
        setSpeakingId(null);
        return;
      }
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(message.content);
      utterance.lang = language === "en" ? "en-US" : "id-ID";
      utterance.onend = () =>
        setSpeakingId((current) => (current === message.id ? null : current));
      utterance.onerror = () =>
        setSpeakingId((current) => (current === message.id ? null : current));
      setSpeakingId(message.id);
      synth.speak(utterance);
    },
    [speechOutputSupported, speakingId, language]
  );

  const loadMemories = useCallback(async (silent = false) => {
    if (!silent) {
      setMemoriesLoading(true);
      setMemoryError(false);
    }
    try {
      setMemories(await getPockyMemories());
    } catch {
      // A silent refresh follows a successful delete; the local list is
      // already right, so only a user-visible load may surface the error.
      if (!silent) setMemoryError(true);
    } finally {
      if (!silent) setMemoriesLoading(false);
    }
  }, []);

  const toggleMemoryView = useCallback(() => {
    if (view === "memory") {
      setView("chat");
      return;
    }
    setView("memory");
    void loadMemories();
  }, [view, loadMemories]);

  const handleDeleteMemory = useCallback(
    async (id: string) => {
      if (memoryDeletingId) return;
      setMemoryDeletingId(id);
      try {
        const result = await deletePockyMemory(id);
        if (result?.error) {
          toast.error(t.pocky.memoryDeleteFailed);
          return;
        }
        setMemories((prev) => prev.filter((memory) => memory.id !== id));
        // Re-read so the panel always mirrors the server after a delete.
        void loadMemories(true);
      } catch {
        toast.error(t.pocky.memoryDeleteFailed);
      } finally {
        setMemoryDeletingId(null);
      }
    },
    [memoryDeletingId, loadMemories, t]
  );

  const startMemoryEdit = useCallback((memory: PockyMemoryItem) => {
    setMemoryEditingId(memory.id);
    setMemoryEditValue(memory.value);
  }, []);

  const cancelMemoryEdit = useCallback(() => {
    setMemoryEditingId(null);
    setMemoryEditValue("");
  }, []);

  const handleSaveMemory = useCallback(async () => {
    const id = memoryEditingId;
    const value = memoryEditValue.trim();
    if (!id || !value || memorySaving) return;
    setMemorySaving(true);
    try {
      const result = await updatePockyMemory(id, value);
      if (result?.error) {
        toast.error(t.pocky.memorySaveFailed);
        return;
      }
      // Local truth first, then mirror the server (updatedAt moves too).
      setMemories((prev) =>
        prev.map((memory) =>
          memory.id === id ? { ...memory, value } : memory
        )
      );
      setMemoryEditingId(null);
      setMemoryEditValue("");
      void loadMemories(true);
    } catch {
      toast.error(t.pocky.memorySaveFailed);
    } finally {
      setMemorySaving(false);
    }
  }, [memoryEditingId, memoryEditValue, memorySaving, loadMemories, t]);

  const locale = language === "id" ? "id-ID" : "en-US";

  /** Full timestamp (memories), always rendered in the user's timezone. */
  const formatTimestamp = useCallback(
    (iso: string): string => {
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return "";
      try {
        return formatInstantInTimeZone(
          date,
          timeZone,
          { dateStyle: "medium", timeStyle: "short" },
          locale
        );
      } catch {
        return "";
      }
    },
    [locale, timeZone]
  );

  /** Compact secondary line per history row: time for recent, date for old. */
  const formatRowDate = useCallback(
    (iso: string, group: HistoryGroup): string => {
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return "";
      const options: Intl.DateTimeFormatOptions =
        group === "earlier"
          ? { day: "numeric", month: "short", year: "numeric" }
          : { hour: "2-digit", minute: "2-digit" };
      try {
        return formatInstantInTimeZone(date, timeZone, options, locale);
      } catch {
        return "";
      }
    },
    [locale, timeZone]
  );

  /** Timestamp under a chat message: time today, short date + time before. */
  const formatMessageTime = useCallback(
    (iso?: string): string => {
      if (!iso) return "";
      const date = new Date(iso);
      if (Number.isNaN(date.getTime())) return "";
      const isToday =
        instantToDateStringInTimeZone(iso, timeZone) ===
        getTodayDateStringInTimeZone(timeZone);
      const options: Intl.DateTimeFormatOptions = isToday
        ? { hour: "2-digit", minute: "2-digit" }
        : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };
      try {
        return formatInstantInTimeZone(date, timeZone, options, locale);
      } catch {
        return "";
      }
    },
    [locale, timeZone]
  );

  // Buckets compare calendar dates as seen in the user's zone, so a chat at
  // 23:30 local lands on the right day even when the server is UTC.
  const historyGroups = useMemo(() => {
    const groups: Record<HistoryGroup, PockyConversationSummary[]> = {
      today: [],
      yesterday: [],
      earlier: [],
    };
    const today = getTodayDateStringInTimeZone(timeZone);
    for (const conversation of historyItems) {
      const day = instantToDateStringInTimeZone(conversation.updatedAt, timeZone);
      const delta = diffDateStrings(day, today);
      if (delta <= 0) groups.today.push(conversation);
      else if (delta === 1) groups.yesterday.push(conversation);
      else groups.earlier.push(conversation);
    }
    return groups;
  }, [historyItems, timeZone]);

  const historyGroupLabels: Record<HistoryGroup, string> = {
    today: t.pocky.historyGroupToday,
    yesterday: t.pocky.historyGroupYesterday,
    earlier: t.pocky.historyGroupEarlier,
  };

  /** Bucket for one timestamp (search results are not pre-grouped). */
  const historyGroupOf = useCallback(
    (iso: string): HistoryGroup => {
      const day = instantToDateStringInTimeZone(iso, timeZone);
      const delta = diffDateStrings(day, getTodayDateStringInTimeZone(timeZone));
      if (delta <= 0) return "today";
      if (delta === 1) return "yesterday";
      return "earlier";
    },
    [timeZone]
  );

  /** One history row: open the chat, or rename/delete it in place. */
  const renderHistoryRow = (conversation: PockyConversationSummary) => {
    const isCurrent = conversationId === conversation.id;
    const renaming = renamingId === conversation.id;
    return (
      <li
        key={conversation.id}
        className={cn(
          "flex items-center gap-1 rounded-xl transition-colors",
          isCurrent ? "celestial-primary-chip" : "hover:glass-soft"
        )}
      >
        {renaming ? (
          <div className="flex min-w-0 flex-1 items-center gap-1 px-2 py-1.5">
            <input
              autoFocus
              value={renameValue}
              onChange={(event) => setRenameValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleSaveRename();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  cancelRename();
                }
              }}
              aria-label={t.pocky.renameChat}
              maxLength={120}
              className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 py-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
            <button
              type="button"
              onClick={() => void handleSaveRename()}
              disabled={renameSaving || !renameValue.trim()}
              aria-label={t.pocky.renameSave}
              title={t.pocky.renameSave}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:text-success disabled:opacity-40"
            >
              {renameSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Check className="h-3.5 w-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={cancelRename}
              aria-label={t.pocky.renameCancel}
              title={t.pocky.renameCancel}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => void openConversation(conversation.id)}
              disabled={openingId !== null}
              aria-current={isCurrent ? "true" : undefined}
              className="min-w-0 flex-1 px-3 py-2.5 text-left disabled:opacity-60"
            >
              <p className="truncate text-sm font-semibold text-foreground">
                {conversation.title || t.pocky.historyUntitled}
              </p>
              <p className="text-[11px] text-foreground-muted">
                {formatRowDate(
                  conversation.updatedAt,
                  historyGroupOf(conversation.updatedAt)
                )}
              </p>
            </button>
            <button
              type="button"
              onClick={() => startRename(conversation)}
              aria-label={t.pocky.renameChat}
              title={t.pocky.renameChat}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:text-foreground"
            >
              <Pencil className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setDeleteTarget(conversation)}
              aria-label={t.pocky.delete}
              title={t.pocky.delete}
              className="mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:text-destructive"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </>
        )}
      </li>
    );
  };

  const chips = [
    t.pocky.chipSummary,
    t.pocky.chipBudget,
    t.pocky.chipTopSpending,
    t.pocky.chipDue,
  ];

  // No messages and nothing running: the hero is guidance, not content.
  const emptyThread = messages.length === 0 && !pending && !threadLoading;

  // Search results are only shown for the query they were fetched for.
  const searchQuery = historyQuery.trim();
  const historySearchItems =
    searchQuery && historySearchResults?.query === searchQuery
      ? historySearchResults.items
      : null;

  return (
    <>
      <BottomSheet
        isOpen={isOpen}
        onClose={handleClose}
        className="h-[82dvh] md:h-[74dvh]"
        surfaceClassName="glass-soft-solid-x"
        bodyClassName="p-0 overflow-hidden pb-0 md:pb-0"
        // The handle strip and header sit on the same glass panel, so there is
        // no solid/glass seam at the top of the sheet. The surface runs the
        // iridescence horizontally so the whole sheet keeps the reply chip's
        // colour ramp (see glass-soft-solid-x in globals.css).
        dragHandleClassName="bg-transparent"
        renderHeader={(closeSheet) => (
          <div className="flex h-14 items-center gap-2 border-b border-border bg-transparent px-4">
            <Mascot
              mood="idle"
              interactive={false}
              showTip={false}
              className="w-8 shrink-0"
            />
            <div className="min-w-0 flex-1">
              <h3 className="truncate text-sm font-bold text-foreground">
                {t.pocky.title}
              </h3>
              <p className="hidden truncate text-[11px] text-foreground-muted sm:block">
                {t.pocky.subtitle}
              </p>
            </div>
            <button
              type="button"
              onClick={startNewChat}
              disabled={pending}
              aria-label={t.pocky.newChat}
              title={t.pocky.newChat}
              className={HEADER_BTN}
            >
              <Plus className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (view === "history") setView("chat");
                else void openHistory();
              }}
              disabled={pending || !consented}
              aria-label={t.pocky.history}
              title={t.pocky.history}
              className={cn(
                HEADER_BTN,
                view === "history" && "bg-secondary text-foreground"
              )}
            >
              <HistoryIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={toggleMemoryView}
              disabled={pending || !consented}
              aria-label={t.pocky.memoryTitle}
              title={t.pocky.memoryTitle}
              className={cn(
                HEADER_BTN,
                view === "memory" && "bg-secondary text-foreground"
              )}
            >
              <Brain className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={closeSheet}
              aria-label={t.pocky.close}
              title={t.pocky.close}
              className={HEADER_BTN}
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      >
        <div className="flex min-h-0 flex-1 flex-col">
          {!consented ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
              <div className="flex flex-col items-center gap-3 rounded-xl border border-border bg-surface p-5 text-center">
                <h4 className="text-sm font-bold text-foreground">
                  {t.pocky.consentTitle}
                </h4>
                <p className="text-xs leading-relaxed text-foreground-secondary">
                  {t.pocky.consentBody}
                </p>
                <Link
                  href="/privacy"
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-bold text-primary underline underline-offset-2"
                >
                  {t.pocky.consentPrivacy}
                </Link>
                <Button
                  onClick={() => void grantConsent()}
                  disabled={consentSaving}
                  className="mt-1 h-9 w-full rounded-xl"
                >
                  {t.pocky.consentAccept}
                </Button>
              </div>
            </div>
          ) : view === "history" ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center gap-2 border-b border-border px-4 py-2">
                <button
                  type="button"
                  onClick={() => setView("chat")}
                  aria-label={t.common.back}
                  title={t.common.back}
                  className={HEADER_BTN}
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <h4 className="text-xs font-bold uppercase tracking-wide text-foreground-secondary">
                  {t.pocky.historyTitle}
                </h4>
                <div className="ml-auto flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => handleExportConversation("md")}
                    disabled={messages.length === 0}
                    aria-label={t.pocky.exportMd}
                    title={t.pocky.exportMd}
                    className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[10px] font-bold text-foreground-muted transition-colors hover:text-foreground disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5" />
                    MD
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportConversation("json")}
                    disabled={messages.length === 0}
                    aria-label={t.pocky.exportJson}
                    title={t.pocky.exportJson}
                    className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-[10px] font-bold text-foreground-muted transition-colors hover:text-foreground disabled:opacity-40"
                  >
                    <Download className="h-3.5 w-3.5" />
                    JSON
                  </button>
                </div>
              </div>
              <div className="px-3 pt-3">
                <div className="relative flex items-center">
                  <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-foreground-muted" />
                  <input
                    value={historyQuery}
                    onChange={(event) => setHistoryQuery(event.target.value)}
                    placeholder={t.pocky.searchHistory}
                    aria-label={t.pocky.searchHistory}
                    className="w-full rounded-xl border border-border bg-surface py-2 pl-8 pr-8 text-xs text-foreground placeholder:text-foreground-muted focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                  {historyQuery && (
                    <button
                      type="button"
                      onClick={() => setHistoryQuery("")}
                      aria-label={t.pocky.close}
                      title={t.pocky.close}
                      className="absolute right-2 flex h-5 w-5 items-center justify-center rounded-full text-foreground-muted transition-colors hover:text-foreground"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
                {historyLoading ? (
                  <div aria-busy="true">
                    <HistoryListSkeleton />
                  </div>
                ) : historyError ? (
                  <div className="flex flex-col items-center gap-2 py-10 text-center">
                    <p className="text-xs text-foreground-secondary">
                      {t.pocky.historyLoadFailed}
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-9 rounded-xl"
                      onClick={() => void openHistory()}
                    >
                      {t.pocky.retry}
                    </Button>
                  </div>
                ) : searchQuery ? (
                  historySearching || historySearchItems === null ? (
                    <div aria-busy="true">
                      <HistoryListSkeleton rows={3} />
                    </div>
                  ) : historySearchItems.length === 0 ? (
                    <p className="py-10 text-center text-xs text-foreground-secondary">
                      {t.pocky.searchHistoryEmpty}
                    </p>
                  ) : (
                    <ul className="space-y-1">
                      {historySearchItems.map(renderHistoryRow)}
                    </ul>
                  )
                ) : historyItems.length === 0 ? (
                  <p className="py-10 text-center text-xs text-foreground-secondary">
                    {t.pocky.historyEmpty}
                  </p>
                ) : (
                  <div className="space-y-4">
                    {HISTORY_GROUP_ORDER.map((group) => {
                      const items = historyGroups[group];
                      if (items.length === 0) return null;
                      return (
                        <section key={group} aria-label={historyGroupLabels[group]}>
                          <h5 className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wide text-foreground-muted">
                            {historyGroupLabels[group]}
                          </h5>
                          <ul className="space-y-1">{items.map(renderHistoryRow)}</ul>
                        </section>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : view === "memory" ? (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="flex items-center gap-2 border-b border-border px-4 py-2">
                <button
                  type="button"
                  onClick={() => setView("chat")}
                  aria-label={t.common.back}
                  title={t.common.back}
                  className={HEADER_BTN}
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <h4 className="text-xs font-bold uppercase tracking-wide text-foreground-secondary">
                  {t.pocky.memoryTitle}
                </h4>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
                {memoriesLoading ? (
                  <div aria-busy="true">
                    <MemoryListSkeleton />
                  </div>
                ) : memoryError ? (
                  <div className="flex flex-col items-center gap-2 py-10 text-center">
                    <p className="text-xs text-foreground-secondary">
                      {t.pocky.memoryLoadFailed}
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-9 rounded-xl"
                      onClick={() => void loadMemories()}
                    >
                      {t.pocky.retry}
                    </Button>
                  </div>
                ) : memories.length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-10 text-center">
                    <Brain className="h-6 w-6 text-foreground-muted" />
                    <p className="text-xs text-foreground-secondary">
                      {t.pocky.memoryEmpty}
                    </p>
                  </div>
                ) : (
                  <ul className="space-y-1.5">
                    {memories.map((memory) => {
                      const isEditingMemory = memoryEditingId === memory.id;
                      return (
                        <li
                          key={memory.id}
                          className="flex items-start gap-2 rounded-xl border border-border bg-surface px-3 py-2.5"
                        >
                          <div className="min-w-0 flex-1">
                            {isEditingMemory ? (
                              <div className="flex flex-col gap-1.5">
                                <Input
                                  value={memoryEditValue}
                                  onChange={(event) =>
                                    setMemoryEditValue(event.target.value)
                                  }
                                  onKeyDown={(event) => {
                                    if (event.key === "Enter") {
                                      event.preventDefault();
                                      void handleSaveMemory();
                                    } else if (event.key === "Escape") {
                                      cancelMemoryEdit();
                                    }
                                  }}
                                  aria-label={t.pocky.editMemory}
                                  autoFocus
                                  className="h-9 rounded-xl px-3 py-1.5 text-sm"
                                />
                                <div className="flex gap-1.5">
                                  <Button
                                    size="sm"
                                    className="h-9 flex-1 rounded-xl px-2 text-xs"
                                    isLoading={memorySaving}
                                    disabled={!memoryEditValue.trim()}
                                    onClick={() => void handleSaveMemory()}
                                  >
                                    {t.pocky.saveMemory}
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-9 flex-1 rounded-xl px-2 text-xs"
                                    disabled={memorySaving}
                                    onClick={cancelMemoryEdit}
                                  >
                                    {t.pocky.cancelMemory}
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => startMemoryEdit(memory)}
                                  className="block w-full text-left"
                                >
                                  <p className="break-words text-sm text-foreground">
                                    {memory.value}
                                  </p>
                                </button>
                                <p className="mt-0.5 text-[11px] text-foreground-muted">
                                  {formatTimestamp(memory.updatedAt)}
                                </p>
                              </>
                            )}
                          </div>
                          {!isEditingMemory && (
                            <>
                              <button
                                type="button"
                                onClick={() => startMemoryEdit(memory)}
                                aria-label={t.pocky.editMemory}
                                title={t.pocky.editMemory}
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:text-foreground disabled:opacity-40"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteMemory(memory.id)}
                                disabled={memoryDeletingId !== null}
                                aria-label={t.pocky.memoryDelete}
                                title={t.pocky.memoryDelete}
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-foreground-muted transition-colors hover:text-destructive disabled:opacity-40"
                              >
                                {memoryDeletingId === memory.id ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          ) : (
            <>
              <div className="relative min-h-0 flex-1">
                {/* Only the completed reply is announced politely - never the
                    ticking typing row or the typewriter repaint. */}
                <div className="sr-only" role="status" aria-live="polite">
                  {announcement}
                </div>
                <div
                  ref={scrollRef}
                  onScroll={handleThreadScroll}
                  aria-busy={threadLoading}
                  style={
                    keyboardInset > 0 && !emptyThread
                      ? { paddingBottom: keyboardInset }
                      : undefined
                  }
                  className={cn(
                    "h-full space-y-4 px-4 py-4",
                    // The empty hero must stay pinned: the keyboard inset
                    // would otherwise turn the short empty thread into a
                    // scrollable layer that can slide over the composer.
                    emptyThread
                      ? "overflow-hidden"
                      : "overflow-y-auto overscroll-contain",
                  )}
                >
                  {threadLoading && <ThreadSkeleton />}
                  {emptyThread && (
                    <div className="flex flex-col items-center pt-2 text-center">
                      <PockyAvatar
                        src="/mascot/pocky-chat-hero.svg"
                        className="h-28 w-28"
                      />
                      <p className="mt-1 max-w-[18rem] text-sm font-medium text-foreground">
                        {t.pocky.empty}
                      </p>
                      <p className="mt-1 max-w-[20rem] text-[11px] leading-relaxed text-foreground-muted">
                        {t.pocky.emptyLimits}
                      </p>
                    </div>
                  )}

                  {messages.map((message) => (
                    <MessageBubble
                      key={message.id}
                      message={message}
                      animateText={revealId === message.id}
                      isConfirming={confirmingId === message.id}
                      isCancelling={cancellingId === message.id}
                      confirmLabel={t.pocky.confirm}
                      cancelLabel={t.pocky.cancel}
                      editLabel={t.pocky.edit}
                      saveLabel={t.pocky.save}
                      cancelEditLabel={t.pocky.cancelEdit}
                      confirmedLabel={t.pocky.actionConfirmed}
                      cancelledLabel={t.pocky.actionCancelled}
                      undoLabel={t.pocky.undoAction}
                      undoDoneLabel={t.pocky.undoDone}
                      undoing={undoingMessageId === message.id}
                      editing={editingMessageId === message.id}
                      editSaving={savingEditId === message.id}
                      editOptions={draftOptions}
                      editLoading={draftOptionsLoadingId === message.id}
                      onConfirm={(m) => void handleConfirmAction(m)}
                      onCancel={(m) => void handleCancelAction(m)}
                      onUndo={(m) => void handleUndoAction(m)}
                      onEdit={(m) => void handleStartEdit(m)}
                      onSaveEdit={(m, values) => void handleSaveEdit(m, values)}
                      onCancelEdit={handleCancelEdit}
                      timeLabel={formatMessageTime(message.createdAt)}
                      canRegenerate={
                        !pending &&
                        !!lastUserMessage &&
                        message.role === "assistant" &&
                        message.id === lastAssistantId
                      }
                      onRegenerate={handleRegenerate}
                      replyLabel={t.pocky.reply}
                      onReply={handleReply}
                      onFeedback={handleFeedback}
                      canSpeak={speechOutputSupported}
                      speaking={speakingId === message.id}
                      speakLabel={t.pocky.listenMessage}
                      stopSpeakingLabel={t.pocky.stopListening}
                      onSpeak={handleSpeak}
                      copyLabel={t.pocky.copyMessage}
                      copiedLabel={t.pocky.copied}
                      regenerateLabel={t.pocky.regenerate}
                      onContentGrow={handleContentGrow}
                      metaOpen={metaMessageId === message.id}
                      onToggleMeta={() =>
                        setMetaMessageId((prev) =>
                          prev === message.id ? null : message.id
                        )
                      }
                      stoppedLabel={t.pocky.stoppedNote}
                      highlighted={highlightedMessageId === message.id}
                    />
                  ))}

                  {pending && !messages.some((message) => message.streaming) && (
                    <TypingRow
                      label={t.pocky.loading}
                      workingTemplate={t.pocky.working}
                      stillWorkingLabel={t.pocky.stillWorking}
                    />
                  )}
                </div>
                {!atBottom && (
                  <button
                    type="button"
                    onClick={() =>
                      scrollToLatest(getReducedMotion() ? "auto" : "smooth")
                    }
                    className="absolute bottom-2 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] font-semibold text-foreground shadow-md transition-colors hover:glass-soft focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ArrowDown className="h-3 w-3" aria-hidden="true" />
                    {t.pocky.jumpToLatest}
                  </button>
                )}
              </div>

              <div
                className="shrink-0 pt-2 pb-[env(safe-area-inset-bottom)]"
                style={
                  keyboardInset > 0
                    ? { paddingBottom: keyboardInset }
                    : undefined
                }
              >
                {messages.length === 0 && !pending && (
                  <div className="no-scrollbar mb-2 flex gap-1.5 overflow-x-auto px-4 pb-0.5">
                    {chips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => {
                          // Chips only prefill the composer - sending stays
                          // an explicit user action (and spends no quota).
                          setInput(chip);
                          inputRef.current?.focus();
                        }}
                        className="inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border border-border bg-surface px-3 text-xs font-medium text-foreground transition-colors hover:glass-soft focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                )}
                {slashMatches.length > 0 && !pending && (
                  <div className="mx-4 mb-1 flex flex-col gap-0.5 rounded-xl border border-border bg-surface p-1.5">
                    <span className="px-1 pb-0.5 text-[9px] font-bold uppercase tracking-wide text-foreground-muted">
                      {t.pocky.slashMenuLabel}
                    </span>
                    {slashMatches.map((entry) => (
                      <button
                        key={entry.command}
                        type="button"
                        onClick={() => {
                          setInput(`${entry.command} `);
                          inputRef.current?.focus();
                        }}
                        className="rounded-lg px-2 py-1 text-left text-xs text-foreground transition-colors hover:glass-soft focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {t.pocky[entry.labelKey]}
                      </button>
                    ))}
                  </div>
                )}
                {(quota || cooldownSeconds > 0) && (
                  <div className="mx-4 mb-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-foreground-muted">
                    {quota && (
                      <span aria-live="polite">
                        {t.pocky.quotaRemaining
                          .replace("{remaining}", String(quota.remaining))
                          .replace("{limit}", String(quota.limit))}
                      </span>
                    )}
                    {cooldownSeconds > 0 && (
                      // Ticks once a second: never inside a live region.
                      <span aria-hidden="true" className="font-semibold text-warning">
                        {t.pocky.quotaCooldown.replace(
                          "{seconds}",
                          String(cooldownSeconds)
                        )}
                      </span>
                    )}
                    {quota && quota.cooldownMs > 0 && cooldownSeconds > 0 && (
                      // Announced once: the static post-turn value, not the
                      // per-second countdown above.
                      <span className="sr-only" role="status" aria-live="polite">
                        {t.pocky.quotaCooldown.replace(
                          "{seconds}",
                          String(Math.ceil(quota.cooldownMs / 1000))
                        )}
                      </span>
                    )}
                  </div>
                )}
                {tray.length > 0 && (
                  <div
                    role="list"
                    aria-label={t.pocky.trayLabel}
                    className="mx-4 mb-2 flex max-h-40 flex-col gap-1.5 overflow-y-auto"
                  >
                    {tray.map((item) => (
                      <div
                        key={item.localId}
                        role="listitem"
                        className="rounded-xl border border-border bg-surface px-2.5 py-2 shadow-sm"
                      >
                        {trayEditingId === item.localId ? (
                          <div className="flex flex-col gap-1.5">
                            <textarea
                              value={trayEditValue}
                              onChange={(e) => setTrayEditValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (
                                  e.key === "Enter" &&
                                  !e.shiftKey &&
                                  !e.nativeEvent.isComposing
                                ) {
                                  e.preventDefault();
                                  void handleSaveTrayEdit();
                                }
                                if (e.key === "Escape") cancelTrayEdit();
                              }}
                              rows={1}
                              maxLength={POCKY_LIMITS.maxMessageLength}
                              aria-label={t.pocky.edit}
                              className="max-h-24 min-h-8 w-full resize-none rounded-lg bg-transparent px-1 py-1 text-xs leading-5 text-foreground focus:outline-none"
                            />
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={cancelTrayEdit}
                                className="rounded-md px-2 py-0.5 text-[10px] font-semibold text-foreground-muted transition-colors hover:glass-soft hover:text-foreground"
                              >
                                {t.pocky.cancel}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSaveTrayEdit()}
                                className="rounded-md celestial-primary-chip px-2 py-0.5 text-[10px] font-semibold transition-all hover:brightness-95 dark:hover:brightness-110"
                              >
                                {t.pocky.save}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <p className="break-words px-1 text-xs leading-relaxed text-foreground">
                              {item.content}
                            </p>
                            <div className="mt-1 flex items-center gap-1.5 px-1">
                              <span
                                className={cn(
                                  "inline-flex items-center rounded-full border px-1.5 py-0.5 text-[9px] font-semibold",
                                  item.mode === "steer"
                                    ? "celestial-primary-chip"
                                    : "border-border text-foreground-muted"
                                )}
                              >
                                {item.mode === "steer"
                                  ? t.pocky.traySteering
                                  : t.pocky.trayQueued}
                              </span>
                              {item.restored && (
                                <span className="text-[9px] font-semibold text-foreground-muted">
                                  {t.pocky.trayRestored}
                                </span>
                              )}
                              {item.status === "failed" && (
                                <span className="text-[9px] font-semibold text-destructive">
                                  {t.pocky.trayFailed}
                                </span>
                              )}
                              <div className="ml-auto flex items-center gap-0.5">
                                <button
                                  type="button"
                                  onClick={() => startTrayEdit(item)}
                                  aria-label={t.pocky.edit}
                                  title={t.pocky.edit}
                                  className="flex h-6 w-6 items-center justify-center rounded-md text-foreground-muted transition-colors hover:glass-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  <Pencil className="h-3 w-3" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleTrayDelete(item)}
                                  aria-label={t.pocky.delete}
                                  title={t.pocky.delete}
                                  className="flex h-6 w-6 items-center justify-center rounded-md text-foreground-muted transition-colors hover:glass-soft hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  <Trash2 className="h-3 w-3" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleTraySteer(item)}
                                  disabled={!pending || !conversationId}
                                  aria-label={t.pocky.traySteer}
                                  title={
                                    !pending || !conversationId
                                      ? t.pocky.traySteerUnavailable
                                      : t.pocky.traySteer
                                  }
                                  className="flex h-6 w-6 items-center justify-center rounded-md text-foreground-muted transition-colors hover:glass-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
                                >
                                  <CornerUpLeft className="h-3 w-3" aria-hidden="true" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleTraySendNow(item)}
                                  aria-label={t.pocky.traySendNow}
                                  title={t.pocky.traySendNow}
                                  className="flex h-6 w-6 items-center justify-center rounded-md text-foreground-muted transition-colors hover:glass-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                  <Send className="h-3 w-3" aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <div className="pocky-composer mx-4 mb-3 rounded-2xl border border-border bg-surface shadow-sm transition-colors focus-within:border-foreground/20">
                  {quote && (
                    <div
                      className={cn(
                        "mx-2 mt-2 flex items-start gap-2 rounded-lg border-l-2 glass-soft px-2.5 py-1.5",
                        quote.role === "assistant"
                          ? "border-primary"
                          : "border-foreground-muted"
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-[10px] font-bold uppercase tracking-wide text-foreground-muted">
                          {quote.role === "assistant"
                            ? t.pocky.quoteReplyingToPocky
                            : t.pocky.quoteReplyingToYou}
                        </p>
                        <p className="line-clamp-2 break-words text-xs leading-relaxed text-foreground-secondary">
                          {quote.text}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleJumpToMessage(quote.messageId)}
                        aria-label={t.pocky.jumpToOriginal}
                        title={t.pocky.jumpToOriginal}
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-foreground-muted transition-colors hover:bg-surface hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <CornerUpLeft className="h-3 w-3" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setQuote(null)}
                        aria-label={t.pocky.removeQuote}
                        title={t.pocky.removeQuote}
                        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-foreground-muted transition-colors hover:bg-surface hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  <textarea
                    ref={attachInput}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      // Backspace in an empty composer drops the quote first.
                      if (e.key === "Backspace" && !input && quote) {
                        e.preventDefault();
                        setQuote(null);
                        return;
                      }
                      if (
                        e.key === "Enter" &&
                        !e.shiftKey &&
                        !e.nativeEvent.isComposing
                      ) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    rows={1}
                    maxLength={
                      POCKY_LIMITS.maxMessageLength -
                      (quote ? quote.text.length + 4 : 0)
                    }
                    placeholder={t.pocky.inputPlaceholder}
                    aria-label={t.pocky.inputPlaceholder}
                    className="max-h-52 min-h-11 w-full resize-none overflow-y-auto bg-transparent px-3.5 pt-3 pb-1 text-base leading-6 text-foreground placeholder:text-foreground-muted focus:outline-none focus-visible:outline-none"
                  />
                  <div className="flex items-center gap-1.5 px-2 pb-2">
                    {pageContext && !contextDismissed && (
                      <span className="inline-flex h-7 min-w-0 max-w-full items-center gap-1 rounded-full border border-border bg-secondary pl-2.5 pr-1 text-[10px] font-semibold text-foreground-secondary">
                        <span className="min-w-0 truncate">
                          {t.pocky.contextChip.replace(
                            "{value}",
                            () => pageContext.label || pageContext.path
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => setDismissedContextKey(contextKey)}
                          aria-label={t.pocky.contextDismiss}
                          title={t.pocky.contextDismiss}
                          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-surface hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <X className="h-3 w-3" aria-hidden="true" />
                        </button>
                      </span>
                    )}
                    <div className="relative ml-auto flex items-center gap-1">
                      {accessModeMenuOpen && (
                        <div
                          role="menu"
                          aria-label={t.pocky.accessModeTitle}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") setAccessModeMenuOpen(false);
                          }}
                          className="absolute bottom-full right-0 z-20 mb-2 w-64 rounded-xl border border-border bg-surface p-1.5 shadow-lg"
                        >
                          {(
                            [
                              {
                                value: "ask",
                                label: t.pocky.accessModeAsk,
                                hint: t.pocky.accessModeAskHint,
                              },
                              {
                                value: "full",
                                label: t.pocky.accessModeFull,
                                hint: t.pocky.accessModeFullHint,
                              },
                            ] as const
                          ).map((option) => (
                            <button
                              key={option.value}
                              type="button"
                              role="menuitemradio"
                              aria-checked={accessMode === option.value}
                              disabled={accessModeSaving}
                              onClick={() => {
                                setAccessModeMenuOpen(false);
                                void handleAccessModeChange(option.value);
                              }}
                              className={cn(
                                "flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:glass-soft disabled:opacity-50",
                                accessMode === option.value && "celestial-primary-chip"
                              )}
                            >
                              <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center">
                                {accessMode === option.value && (
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                              </span>
                              <span className="min-w-0">
                                <span className="block text-xs font-semibold text-foreground">
                                  {option.label}
                                </span>
                                <span className="block text-[10px] leading-snug text-foreground-muted">
                                  {option.hint}
                                </span>
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => setAccessModeMenuOpen((open) => !open)}
                        disabled={accessModeSaving}
                        aria-haspopup="menu"
                        aria-expanded={accessModeMenuOpen}
                        aria-label={t.pocky.accessModeTitle}
                        title={t.pocky.accessModeTitle}
                        className={cn(
                          "flex h-7 shrink-0 items-center gap-1 rounded-full border border-border px-2 text-[10px] font-semibold text-foreground-secondary transition-colors hover:glass-soft hover:text-foreground disabled:opacity-50",
                          accessMode !== "ask" && "celestial-primary-chip"
                        )}
                      >
                        <Shield className="h-3 w-3" aria-hidden="true" />
                        {accessMode === "ask"
                          ? t.pocky.accessModeAsk
                          : t.pocky.accessModeFull}
                      </button>
                      {input.length >= POCKY_LIMITS.maxMessageLength * 0.8 && (
                        <span
                          className={cn(
                            "shrink-0 px-1 text-[10px] tabular-nums",
                            input.length >= POCKY_LIMITS.maxMessageLength
                              ? "text-destructive"
                              : "text-foreground-muted"
                          )}
                        >
                          {input.length}/{POCKY_LIMITS.maxMessageLength}
                        </span>
                      )}
                      {speechSupported && (
                        <button
                          type="button"
                          onClick={toggleVoice}
                          aria-label={
                            listening ? t.pocky.voiceStop : t.pocky.voiceStart
                          }
                          title={
                            listening ? t.pocky.voiceStop : t.pocky.voiceStart
                          }
                          aria-pressed={listening}
                          className={cn(
                            "flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors",
                            listening
                              ? "celestial-primary-chip motion-safe:animate-pulse"
                              : "text-foreground-secondary hover:glass-soft hover:text-foreground"
                          )}
                        >
                          <Mic className="h-4 w-4" />
                        </button>
                      )}
                      {pending && !input.trim() ? (
                        <button
                          type="button"
                          onClick={handleStop}
                          aria-label={t.pocky.stopGenerating}
                          title={t.pocky.stopGenerating}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full celestial-primary-chip transition-all hover:brightness-95 dark:hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <Square
                            className="h-3.5 w-3.5 fill-current"
                            aria-hidden="true"
                          />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleSend()}
                          disabled={!input.trim()}
                          aria-label={t.pocky.send}
                          title={t.pocky.send}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full celestial-primary-chip transition-all hover:brightness-95 dark:hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40"
                        >
                          <Send className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </BottomSheet>

      <ConfirmDialog
        isOpen={!!deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDeleteConversation()}
        title={t.pocky.deleteConfirmTitle}
        message={t.pocky.deleteConfirmMessage}
        confirmText={t.pocky.delete}
        cancelText={t.pocky.cancel}
        isLoading={deleting}
      />
    </>
  );
}
