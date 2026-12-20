/**
 * Reply/status invariants for Pocky action drafts (agent plan phase 1).
 *
 * The text stored with a card is neutral: it introduces the draft and still
 * says "check, then confirm". Once the route auto-confirms the card, the live
 * SSE reply must switch to the executed-status sentence instead of telling the
 * user to confirm something that already ran. A reply must also never repeat
 * the amount (or any other card detail) that the card itself renders.
 *
 * Pure module (no server imports) so every action kind and status can be
 * unit-tested without the app graph.
 */
import type { PockyActionKind, PockyActionStatus } from "./types";

export const POCKY_ACTION_STATUSES = [
  "pending",
  "confirmed",
  "cancelled",
] as const satisfies readonly PockyActionStatus[];

export type DraftReplyRule =
  /** Wording asks to confirm although the card already ran. */
  | "confirm-wording-after-confirmed"
  /** Wording claims the action ran although the card is still pending. */
  | "executed-wording-while-pending"
  /** The amount/title detail appears more than once (the card already shows it). */
  | "detail-repeated";

export interface DraftReplyViolation {
  kind: PockyActionKind;
  rule: DraftReplyRule;
  /** The matched wording or repeated detail, for test messages. */
  match?: string;
}

/** Words that ask the user to approve a draft ("cek dulu, konfirmasi..."). */
const CONFIRM_WORDING =
  /(?:\bkonfirmasi\w*|\bconfirm\w*|\bapprove\w*|\bsetuju\w*|\bcek dulu\b|\bcheck (?:it|the draft|them)\b)/i;

/** Words that claim a card already ran. */
const EXECUTED_WORDING =
  /(?:\bsudah dijalankan\b|\bsudah dieksekusi\b|\balready ran\b|\bwas executed\b|\bhas been executed\b|\bsuccessfully (?:ran|executed)\b)/i;

function normalize(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  const pattern = new RegExp(escapeRegExp(needle), "gi");
  return (haystack.match(pattern) ?? []).length;
}

/**
 * Check one draft reply against its card lifecycle. Returns every violation
 * (empty list = consistent):
 *  - confirmed cards must not ask to confirm,
 *  - pending cards must not claim the action already ran,
 *  - the amount/title label must appear at most once (the card shows it).
 *
 * `kind` is carried on each violation so a failing test names the action kind.
 */
export function draftReplyViolations(
  kind: PockyActionKind,
  status: PockyActionStatus,
  reply: string,
  amountLabel?: string,
): DraftReplyViolation[] {
  const violations: DraftReplyViolation[] = [];
  const text = normalize(typeof reply === "string" ? reply : "");

  if (status === "confirmed") {
    const match = CONFIRM_WORDING.exec(text);
    if (match) {
      violations.push({ kind, rule: "confirm-wording-after-confirmed", match: match[0] });
    }
  }

  if (status === "pending") {
    const match = EXECUTED_WORDING.exec(text);
    if (match) {
      violations.push({ kind, rule: "executed-wording-while-pending", match: match[0] });
    }
  }

  const detail = normalize(typeof amountLabel === "string" ? amountLabel : "");
  if (detail && countOccurrences(text, detail) > 1) {
    violations.push({ kind, rule: "detail-repeated", match: detail });
  }

  return violations;
}

/**
 * The live SSE reply for one card after the route handled its status: an
 * auto-confirmed card swaps the neutral draft text for the executed note,
 * while pending/cancelled cards keep the neutral text (their chip shows the
 * status). The stored message text is never rewritten by this.
 */
export function liveActionReply(
  status: PockyActionStatus,
  neutralReply: string,
  confirmedNote: string,
): string {
  return status === "confirmed" ? confirmedNote : neutralReply;
}
