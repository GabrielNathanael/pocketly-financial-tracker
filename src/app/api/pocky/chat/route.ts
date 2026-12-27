import { after, NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getServerLanguage } from "@/lib/i18n/server-language";
import { getUserTimeZone } from "@/lib/utils/timezone-server";
import { orchestratePockyTurn } from "@/lib/pocky/ai/orchestrate";
import { callPockyLiteJson } from "@/lib/pocky/ai/lite-model";
import { maybeExtractAutoMemories } from "@/lib/pocky/ai/memory";
import {
  POCKY_SLASH_COMMANDS,
  type PockyActionCard,
  type PockyActionStatus,
  type PockyChatInput,
  type PockyPageContext,
  type PockySlashCommand,
} from "@/lib/pocky/ai/types";
import {
  formatPockySseEvent,
  POCKY_STREAM_DONE,
  type PockyStreamEvent,
  type PockyStreamExtraAction,
} from "@/lib/pocky/stream";
import { confirmPockyActionWithClient } from "@/actions/pocky-chat";
import { liveActionReply } from "@/lib/pocky/ai/reply-consistency";
import { pocky as pockyStrings } from "@/lib/i18n/modules/pocky";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** User-safe failure copy; provider details never leave the server. */
const SAFE_ERROR_REPLY = {
  id: "Pocky AI sedang tidak tersedia. Coba lagi nanti.",
  en: "Pocky AI is unavailable right now. Please try again later.",
} as const;

/** Shown next to an auto-confirmed card that failed to execute. */
const AUTO_CONFIRM_FAILED = {
  id: "Aksi otomatis gagal dijalankan. Coba konfirmasi manual ya.",
  en: "The automatic action failed. Try confirming it manually.",
} as const;

type PockyAccessMode = "ask" | "full";

/**
 * Kinds that only create data, so full may run them without a tap.
 * Destructive or rewriting drafts only run in `full` when they have an
 * exact undo receipt (see FULL_CONFIRMABLE_KINDS).
 */
const AUTO_CONFIRMABLE_KINDS = new Set<PockyActionCard["kind"]>([
  "transaction",
  "budget",
  "goal",
  "recurring",
  "debtPayment",
  "account",
  "debt",
  "transfer",
  "investmentCashTransfer",
  "goalDeposit",
  "category",
  "stockTrade",
  "cryptoTrade",
  "etfTrade",
  "investmentAsset",
  "investmentAssetEvent",
  "pinnedTemplate",
  "tagRule",
]);

/**
 * Kinds full mode may also run without a tap because their undo receipt
 * restores the previous state exactly (migrations 073/074): updates replay the
 * pre-update snapshot, deletes re-create the row from its snapshot through the
 * module's own create action, and tag merge/remove restore the captured tags
 * of every tagged transaction. A goal delete also replays its deposits through
 * recordGoalDeposit: balances and the goal amount come back exactly, but the
 * re-created rows get new ids (nothing points at a goal/deposit id). A goal
 * deposit delete replays its one deposit the same way and its receipt verifies
 * the goal amount lands back exactly.
 *
 * Account/category deletes are the exception: they still run when Undo cannot
 * restore them (the card then carries the no-undo warning), so full mode only
 * runs them when the card's draft-time `undoable` flag is true - see
 * canAutoConfirm.
 *
 * Debt deletes (migration 075) qualify: the receipt keeps the exact rows and
 * Undo restores them through a database RPC that re-verifies the debt's
 * remaining/status and installment sums against the snapshot before it
 * commits, so the restored state is exact or the undo is refused.
 *
 * Sell trade deletes (migration 076) qualify the same way: the receipt keeps
 * the trade, the holding, the cash balance and the fee expense, and Undo
 * restores them through an RPC that re-verifies the rows and refuses when the
 * account moved in between.
 *
 * Rule: full may run a destructive kind ONLY when its receipt restores
 * exactly. Price refresh is not destructive - it only rewrites the cached
 * asset prices / exchange rates - so full may run it too, with no undo
 * receipt (there is nothing of the user's to revert).
 */
const FULL_CONFIRMABLE_KINDS = new Set<PockyActionCard["kind"]>([
  "refreshPrices",
  "transactionUpdate",
  "transactionDelete",
  "accountUpdate",
  "categoryUpdate",
  "accountDelete",
  "categoryDelete",
  "goalUpdate",
  "goalDelete",
  "goalDepositDelete",
  "debtUpdate",
  "debtDelete",
  "debtPaymentDelete",
  "stockTradeDelete",
  "cryptoTradeDelete",
  "etfTradeDelete",
  "pinnedTemplateDelete",
  "tagRuleDelete",
  "tagRuleToggle",
  "budgetDelete",
  "recurringDelete",
  "recurringPause",
  "transferDelete",
  "investmentCashTransferDelete",
  "tagMerge",
  "tagRemove",
]);

/**
 * Whether this access mode may execute the draft without a user tap.
 *
 * Account/category deletes still run when Undo cannot restore them (the card
 * then carries the no-undo warning), so their kind alone is not enough: the
 * card's draft-time `undoable` flag decides, and the executor re-checks the
 * same conditions before deleting.
 */
function canAutoConfirm(
  accessMode: PockyAccessMode,
  card: PockyActionCard,
): boolean {
  if (accessMode === "ask") return false;
  // The draft itself may know the executor will refuse it (e.g. a paused or
  // challenge goal delete): never auto-attempt a guaranteed failure.
  if (card.payload?.autoConfirmable === false) return false;
  if (AUTO_CONFIRMABLE_KINDS.has(card.kind)) return true;
  if (!FULL_CONFIRMABLE_KINDS.has(card.kind)) return false;
  if (card.kind === "accountDelete" || card.kind === "categoryDelete") {
    return card.payload?.undoable === true;
  }
  return true;
}

/**
 * The access mode is server-owned: it always comes from the signed-in user's
 * settings row, never from the request body. Any read failure reads as "ask",
 * the mode that writes nothing without an explicit confirmation.
 *
 * "full" runs the auto-confirmable creates plus destructive kinds whose undo
 * receipt restores the previous state (see canAutoConfirm).
 */
async function readPockyAccessMode(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
): Promise<PockyAccessMode> {
  const { data, error } = await supabase
    .from("user_settings")
    .select("pocky_access_mode")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    console.error("[api/pocky/chat] failed to load the access mode", error);
    return "ask";
  }
  return data?.pocky_access_mode === "full" ? "full" : "ask";
}

/** Shape guard for PockyChatInput: message required, the rest optional. */
function parsePockyChatInput(value: unknown): PockyChatInput | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  if (typeof body.message !== "string" || body.message.trim().length === 0) return null;

  const input: PockyChatInput = { message: body.message };
  if (typeof body.conversationId === "string" && body.conversationId.trim()) {
    input.conversationId = body.conversationId.trim();
  }
  // Optional hint for undo commands: only a real UUID message id is kept.
  if (typeof body.replyToMessageId === "string") {
    const parsedReplyId = z.string().uuid().safeParse(body.replyToMessageId.trim());
    if (parsedReplyId.success) input.replyToMessageId = parsedReplyId.data;
  }
  if (
    typeof body.slashCommand === "string" &&
    (POCKY_SLASH_COMMANDS as readonly string[]).includes(body.slashCommand)
  ) {
    input.slashCommand = body.slashCommand as PockySlashCommand;
  }

  const page = body.pageContext;
  if (page && typeof page === "object" && !Array.isArray(page)) {
    const candidate = page as Record<string, unknown>;
    if (typeof candidate.path === "string" && candidate.path.trim()) {
      const pageContext: PockyPageContext = { path: candidate.path.slice(0, 200) };
      if (typeof candidate.label === "string") pageContext.label = candidate.label.slice(0, 120);
      if (typeof candidate.entityId === "string") {
        pageContext.entityId = candidate.entityId.slice(0, 100);
      }
      input.pageContext = pageContext;
    }
  }
  return input;
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof Error && error.name === "AbortError") ||
    (typeof DOMException !== "undefined" &&
      error instanceof DOMException &&
      error.name === "AbortError")
  );
}

/**
 * Run one draft through the sheet's claim + execute path when the access mode
 * allows it. Returns the resulting lifecycle; an eligible card whose claim was
 * kept (it ran, or may have run) stays confirmed, and only a failure that
 * guarantees no write is released back to pending.
 */
async function autoConfirmAction(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
  language: "id" | "en",
  accessMode: PockyAccessMode,
  card: PockyActionCard,
  messageId: string | undefined,
): Promise<{
  status: PockyActionStatus;
  error?: string;
  receiptId?: string;
  /** Confirmed because the action may have run: later steps must not run. */
  mayHaveFailed?: boolean;
}> {
  if (!canAutoConfirm(accessMode, card)) {
    return { status: "pending" };
  }
  try {
    const confirmation = await confirmPockyActionWithClient({
      supabase,
      userId,
      language,
      card,
      messageId,
    });
    if (confirmation.success) {
      return {
        status: "confirmed",
        ...(confirmation.receiptId ? { receiptId: confirmation.receiptId } : {}),
        ...(confirmation.actionError ? { error: confirmation.actionError } : {}),
      };
    }
    if (confirmation.claimed) {
      // The claim is kept because the action may have written something:
      // the card must never be offered for a second run.
      return {
        status: "confirmed",
        mayHaveFailed: true,
        error:
          confirmation.actionError ?? confirmation.error?.trim() ?? AUTO_CONFIRM_FAILED[language],
      };
    }
    // Execution failed with no write: the stored card was released back to
    // pending, so the user can still retry it manually.
    return {
      status: "pending",
      error: confirmation.error?.trim() || AUTO_CONFIRM_FAILED[language],
    };
  } catch (error) {
    console.error("[api/pocky/chat] auto-confirm failed", error);
    return { status: "pending", error: AUTO_CONFIRM_FAILED[language] };
  }
}

/**
 * Streaming Pocky chat entry: POST { message, conversationId?, replyToMessageId?,
 * pageContext? } and receive SSE frames (see src/lib/pocky/stream.ts) from
 * orchestratePockyTurn, ending with `data: [DONE]`.
 *
 * The browser's Stop button aborts its fetch, which Next surfaces as
 * req.signal being aborted on Vercel/Node; that same signal is handed to the
 * orchestrator so the model call is truly cancelled. The orchestrator persists
 * whatever partial reply exists, and the route then just closes the stream.
 */
export async function POST(req: NextRequest) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 });
  }
  const input = parsePockyChatInput(body);
  if (!input) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }

  const [language, timeZone, accessMode] = await Promise.all([
    getServerLanguage(),
    getUserTimeZone(),
    readPockyAccessMode(supabase, user.id),
  ]);
  const encoder = new TextEncoder();
  let closed = false;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: PockyStreamEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(formatPockySseEvent(event)));
        } catch {
          closed = true;
        }
      };
      const finish = () => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(formatPockySseEvent(POCKY_STREAM_DONE)));
        } catch {
          // Consumer already gone: nothing left to send.
        }
        try {
          controller.close();
        } catch {
          // Already closed.
        }
        closed = true;
      };

      try {
        const result = await orchestratePockyTurn(
          { supabase, userId: user.id, language, timeZone, accessMode },
          input,
          {
            onDelta: (text) => send({ type: "delta", text }),
            // Live tool activity: forwarded as-is, spends no model request.
            onTool: (activity) => send({ type: "tool", ...activity }),
            // A steering message was injected between rounds: the client
            // drops its tray item and shows the delivered user bubble.
            // No model request is spent.
            onSteer: (event) =>
              send({
                type: "steer",
                id: event.id,
                ...(event.messageId ? { messageId: event.messageId } : {}),
                content: event.content,
                consumed: true,
              }),
            signal: req.signal,
          },
        );

        // Context upkeep after a completed turn (best-effort, never blocks
        // the reply): automatic memory extraction at its own cadence, with no
        // review step and no UI. after() runs it once the response is done;
        // outside a request scope it falls back to fire-and-forget.
        if (result.conversationId && !result.stopped) {
          const extraction = () =>
            maybeExtractAutoMemories({
              supabase,
              userId: user.id,
              conversationId: result.conversationId,
              callModel: (prompt) => callPockyLiteJson({ prompt }),
            }).catch((error) => {
              console.warn("[api/pocky/chat] auto memory extraction failed", error);
            });
          try {
            after(extraction);
          } catch {
            void extraction();
          }
        }

        // Access mode is enforced here, server-side. "full" runs the returned
        // draft through the same claim + execute path the sheet uses (see
        // canAutoConfirm for which kinds it allows); "ask" leaves everything
        // pending for the user.
        //
        // A Stop may land while the turn was finishing: a draft produced
        // before the abort must never be auto-confirmed after the user gave
        // up on it. Checked before every attempt - aborted cards stay pending.
        const aborted = () => req.signal.aborted;
        // Live text for a card the route just handled: a confirmed card must
        // not keep telling the user to confirm. The stored message stays
        // neutral - only this SSE reply (and each extra's) is swapped.
        const confirmedNote = pockyStrings[language].autoConfirmedNote;
        const actionCard = result.actionCard ?? null;
        const mainOutcome =
          actionCard && !aborted()
            ? await autoConfirmAction(
                supabase,
                user.id,
                language,
                accessMode,
                actionCard,
                result.messageId,
              )
            : null;

        // Sequential multi-action: the same eligibility applies to every
        // extra card. Steps are ordered, so an extra is only auto-confirmed
        // when every earlier step was confirmed - a failed transfer must not
        // still run the admin fee that depends on it. The rest stay pending
        // for manual confirmation.
        const extraActions: PockyStreamExtraAction[] = [];
        let previousConfirmed = mainOutcome?.status === "confirmed" && !mainOutcome.mayHaveFailed;
        for (const extra of result.extraActions ?? []) {
          let outcome: {
            status: PockyActionStatus;
            error?: string;
            receiptId?: string;
            mayHaveFailed?: boolean;
          } = {
            status: "pending",
          };
          if (previousConfirmed && !aborted()) {
            outcome = await autoConfirmAction(
              supabase,
              user.id,
              language,
              accessMode,
              extra.actionCard,
              extra.messageId,
            );
          }
          previousConfirmed = outcome.status === "confirmed" && !outcome.mayHaveFailed;
          extraActions.push({
            messageId: extra.messageId,
            actionCard: extra.actionCard,
            reply: liveActionReply(outcome.status, extra.reply, confirmedNote),
            actionStatus: outcome.status,
            ...(outcome.error ? { actionError: outcome.error } : {}),
            ...(outcome.receiptId ? { actionReceiptId: outcome.receiptId } : {}),
          });
        }

        send({
          type: "done",
          conversationId: result.conversationId,
          ...(result.messageId ? { messageId: result.messageId } : {}),
          source: result.source,
          toolCalls: result.toolCalls,
          actionCard,
          ...(actionCard ? { actionStatus: mainOutcome?.status ?? "pending" } : {}),
          ...(mainOutcome?.error ? { actionError: mainOutcome.error } : {}),
          ...(mainOutcome?.receiptId ? { actionReceiptId: mainOutcome.receiptId } : {}),
          ...(extraActions.length > 0 ? { extraActions } : {}),
          stopped: result.stopped,
          reply: actionCard
            ? liveActionReply(mainOutcome?.status ?? "pending", result.reply, confirmedNote)
            : result.reply,
          usage: result.usage,
        });
        finish();
      } catch (error) {
        if (req.signal.aborted || isAbortError(error)) {
          // User pressed Stop: the orchestrator persists the partial reply,
          // so the route only closes the stream.
          if (!closed) {
            try {
              controller.close();
            } catch {
              // Already closed.
            }
            closed = true;
          }
          return;
        }
        console.error("[api/pocky/chat] turn failed", error);
        send({ type: "error", reply: SAFE_ERROR_REPLY[language], error: "pocky_unavailable" });
        finish();
      }
    },
    cancel() {
      // Consumer went away; the runtime aborts req.signal, which the
      // orchestrator is already listening to.
      closed = true;
    },
  });

  return new NextResponse(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    },
  });
}
