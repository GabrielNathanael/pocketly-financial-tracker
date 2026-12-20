#!/usr/bin/env node
/**
 * Pocky eval harness (local, no AI calls, no DB).
 *
 * Runs every case in pocky-eval-cases.json turn by turn against the pure
 * decision layers (router, planner, FAQ matcher, language detector, range
 * parser via the planner, undo intent, reply target, reply language) and
 * simulates the cross-message turn state with the same pure helpers the
 * orchestrator uses (isContinuationMessage / mergeContinuationText).
 *
 * Each case is { id, language: "id"|"en", turns: [{ message, replyTo?,
 * expect }] }. The id prefix before the first "-" is its category (period,
 * ambiguous, action, continuation, switch, undo, reply, language, faq,
 * currency). Every turn must have an `expect` object with at least one field:
 *   - domain / intent: the router result for this message;
 *   - continuation: whether the turn continues the running task;
 *   - clarify: the turn asks for a missing slot - proxied as an action intent
 *     (or a continuation of one) with no deterministic tool/undo/FAQ outcome;
 *   - undoIntent: the turn is a chat undo phrase (never a delete command);
 *   - planTool: the read-only tool the planner would call (merged text for a
 *     continuation, exactly like the orchestrator), or null;
 *   - templateLanguage: language of the template reply for this message.
 * A turn with replyTo "previous" must also be a targeted follow-up of the
 * quoted bubble (isTargetedReplyMessage + a classified demand).
 *
 * Cases are meant to grow from real feedback: append one with the same shape
 * and the mistake can never regress silently.
 *
 * Run with: npm run test:pocky-eval
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { POCKY_AGENT_BUDGET } from "../src/lib/pocky/ai/agent-loop.ts";
import { matchFaqQuestion } from "../src/lib/pocky/ai/faq.ts";
import { isActionIntent, planToolCall } from "../src/lib/pocky/ai/planner.ts";
import {
  classifyReplyDemand,
  isTargetedReplyMessage,
  parseReplyTarget,
} from "../src/lib/pocky/ai/reply-target.ts";
import { templateLanguageFor } from "../src/lib/pocky/ai/reply-language.ts";
import { normalizePockyText, routePockyMessage } from "../src/lib/pocky/ai/router.ts";
import { detectUndoIntent } from "../src/lib/pocky/ai/undo-intent.ts";
import {
  isContinuationMessage,
  mergeContinuationText,
  POCKY_TURN_STATE_TTL_MS,
  readTurnStateText,
} from "../src/lib/pocky/ai/turn-state.ts";

/** Fixed fixture date: cases must not drift with the calendar. */
export const TODAY = "2026-12-19";
const NOW = Date.parse("2026-12-19T10:00:00.000Z");

/**
 * Tiny stand-in for the orchestrator's draft-family detector (DRAFT_FAMILIES):
 * leading action verbs only, most specific family first. Enough to prove that
 * a new action family replaces the running task instead of merging into it.
 */
const FAMILY_VERBS = [
  { family: "debtPayment", verbs: ["bayar utang", "bayar hutang", "pay debt"] },
  { family: "debt", verbs: ["catat utang", "catat piutang", "tambah utang"] },
  { family: "goalDeposit", verbs: ["setor goal", "nabung goal", "deposit goal"] },
  { family: "transfer", verbs: ["transfer"] },
  { family: "transaction", verbs: ["catat", "record"] },
  { family: "budget", verbs: ["buat budget", "atur budget", "set budget"] },
  { family: "goal", verbs: ["buat goal", "atur goal", "buat target"] },
  { family: "account", verbs: ["buat akun", "tambah akun"] },
];

/** Action family a message starts, or null when it names no draft action. */
export function familyOf(text) {
  const normalized = normalizePockyText(String(text ?? ""));
  if (!normalized) return null;
  for (const entry of FAMILY_VERBS) {
    if (
      entry.verbs.some(
        (verb) => normalized === verb || normalized.startsWith(`${verb} `),
      )
    ) {
      return entry.family;
    }
  }
  return null;
}

/**
 * One simulated turn of the running task: a continuation merges its text into
 * the state, anything else replaces it (and an undo consumes it).
 */
function advanceTurnState(state, message) {
  const continuation = isContinuationMessage({
    state,
    message,
    familyOf,
    now: NOW,
  });
  const route = routePockyMessage(message);
  if (continuation && state) {
    const text = mergeContinuationText(readTurnStateText(state) ?? "", message);
    return {
      continuation,
      effectiveText: text,
      state: { ...state, slots: { ...state.slots, text } },
    };
  }
  const undo = detectUndoIntent(message);
  return {
    continuation,
    effectiveText: message,
    state: undo
      ? null
      : {
          intent: familyOf(message) ?? route.intent,
          slots: { text: message, domain: route.domain },
          draftMessageId: null,
          expiresAt: new Date(NOW + POCKY_TURN_STATE_TTL_MS).toISOString(),
        },
  };
}

const show = (value) =>
  value === undefined ? "undefined" : JSON.stringify(value);
const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

/**
 * Requests a turn is expected to spend: 0 when a deterministic path answers
 * (planned tool, chat undo, FAQ), 1 when the model must ask for a missing
 * slot or continue a draft, 2 otherwise (one answer call or one tool round
 * plus phrasing), capped by the ask-mode budget from agent-loop.ts.
 */
function estimateRequests({ undo, faq, plan, clarify, continuation }) {
  if (undo || faq || plan) return 0;
  if (clarify || continuation) return 1;
  return Math.min(2, POCKY_AGENT_BUDGET.ask);
}

/**
 * Evaluates every case in order. Returns one result per case:
 * { id, category, language, failures: string[], turns: [{ requests }] }.
 */
export function evaluateCases(cases) {
  const results = [];
  for (const testCase of cases) {
    const failures = [];
    const turns = [];
    let state = null;
    let previous = null;
    const language = testCase.language === "en" ? "en" : "id";

    for (const [index, turn] of (testCase.turns ?? []).entries()) {
      const message = String(turn.message ?? "");
      const expect = turn.expect ?? {};
      const where = `turn ${index + 1} (${show(message)})`;
      const route = routePockyMessage(message);
      const advanced = advanceTurnState(state, message);
      state = advanced.state;
      const effectiveText = advanced.effectiveText;
      const continuation = advanced.continuation;
      const plan = planToolCall(effectiveText, { today: TODAY });
      const faq = matchFaqQuestion(message);
      const undo = detectUndoIntent(message);
      const actionIntent = isActionIntent(message);
      const clarify =
        !undo && !faq && !plan && (actionIntent || continuation);
      const templateLanguage = templateLanguageFor(message, language);

      if (has(expect, "domain") && route.domain !== expect.domain) {
        failures.push(
          `${where}: domain ${show(route.domain)} != ${show(expect.domain)}`,
        );
      }
      if (has(expect, "intent") && route.intent !== expect.intent) {
        failures.push(
          `${where}: intent ${show(route.intent)} != ${show(expect.intent)}`,
        );
      }
      if (has(expect, "continuation") && continuation !== expect.continuation) {
        failures.push(
          `${where}: continuation ${show(continuation)} != ${show(expect.continuation)}`,
        );
      }
      if (has(expect, "clarify") && clarify !== (expect.clarify === true)) {
        failures.push(`${where}: clarify ${show(clarify)} != ${show(expect.clarify)}`);
      }
      if (has(expect, "undoIntent") && undo !== (expect.undoIntent === true)) {
        failures.push(
          `${where}: undoIntent ${show(undo)} != ${show(expect.undoIntent)}`,
        );
      }
      if (has(expect, "planTool") && (plan?.tool ?? null) !== expect.planTool) {
        failures.push(
          `${where}: planTool ${show(plan?.tool ?? null)} != ${show(expect.planTool)}`,
        );
      }
      if (
        has(expect, "templateLanguage") &&
        templateLanguage !== expect.templateLanguage
      ) {
        failures.push(
          `${where}: templateLanguage ${show(templateLanguage)} != ${show(expect.templateLanguage)}`,
        );
      }

      // A quoted reply only matters when the message really targets the
      // bubble: prove that with the same pure classifier the server uses.
      if (turn.replyTo === "previous") {
        if (!previous) {
          failures.push(`${where}: replyTo "previous" without a previous turn`);
        } else {
          const target = parseReplyTarget({
            id: `turn-${index}`,
            role: "assistant",
            content: previous,
            tool_calls: null,
          });
          const demand = classifyReplyDemand(message);
          if (!target) failures.push(`${where}: previous bubble is not a reply target`);
          if (!isTargetedReplyMessage(message)) {
            failures.push(`${where}: message does not target the quoted bubble`);
          }
          if (!demand) {
            failures.push(`${where}: quoted demand was not classified`);
          }
          if (expect.undoIntent === true && demand !== "undo") {
            failures.push(
              `${where}: quoted demand ${show(demand)} is not the expected undo`,
            );
          }
        }
      }

      turns.push({
        requests: estimateRequests({
          undo,
          faq,
          plan,
          clarify,
          continuation,
        }),
        clarify,
      });
      previous = message;
    }

    results.push({
      id: testCase.id,
      category: String(testCase.id ?? "").split("-")[0],
      language,
      failures,
      turns,
    });
  }
  return results;
}

/** Aggregated metrics for the summary table. */
export function summarize(results) {
  const cases = results.length;
  const failedCases = results.filter((result) => result.failures.length > 0);
  const turns = results.flatMap((result) => result.turns);
  const clarifyTurns = turns.filter((turn) => turn.clarify).length;
  const requests = turns.reduce((sum, turn) => sum + turn.requests, 0);
  const zeroLlmCases = results.filter((result) =>
    result.turns.every((turn) => turn.requests === 0),
  ).length;
  const byCategory = new Map();
  for (const result of results) {
    const entry = byCategory.get(result.category) ?? { passed: 0, total: 0 };
    entry.total += 1;
    if (result.failures.length === 0) entry.passed += 1;
    byCategory.set(result.category, entry);
  }
  return {
    cases,
    passedCases: cases - failedCases.length,
    failedCases: failedCases.length,
    turns: turns.length,
    clarifyTurns,
    clarifyRate: turns.length > 0 ? clarifyTurns / turns.length : 0,
    avgRequests: turns.length > 0 ? requests / turns.length : 0,
    zeroLlmCases,
    zeroLlmRate: cases > 0 ? zeroLlmCases / cases : 0,
    byCategory: [...byCategory.entries()].map(([category, entry]) => ({
      category,
      ...entry,
    })),
    budget: POCKY_AGENT_BUDGET,
  };
}

function pct(value) {
  return `${(value * 100).toFixed(1)}%`;
}

/** Prints results and the summary; returns whether every case passed. */
export function report(results) {
  for (const result of results) {
    const label = `${result.id} (${result.turns.length} turn${result.turns.length === 1 ? "" : "s"})`;
    if (result.failures.length === 0) {
      console.log(`ok   ${label}`);
    } else {
      console.log(`FAIL ${label}: ${result.failures.join("; ")}`);
    }
  }
  const summary = summarize(results);
  console.log(`\n${summary.passedCases}/${summary.cases} cases passed (${pct(summary.passedCases / Math.max(1, summary.cases))})`);
  console.log("by category:");
  for (const entry of summary.byCategory) {
    console.log(`  ${entry.category.padEnd(12)} ${entry.passed}/${entry.total}`);
  }
  console.log(`clarify rate:        ${summary.clarifyTurns}/${summary.turns} turns (${pct(summary.clarifyRate)})`);
  console.log(`zero-LLM cases:      ${summary.zeroLlmCases}/${summary.cases} (${pct(summary.zeroLlmRate)})`);
  console.log(`est. requests/turn:  ${summary.avgRequests.toFixed(2)} (budget ask=${summary.budget.ask}, full=${summary.budget.full})`);
  if (summary.failedCases > 0) {
    const failed = results
      .filter((result) => result.failures.length > 0)
      .map((result) => result.id);
    console.log(`failed: ${failed.join(", ")}`);
  }
  return summary.failedCases === 0;
}

const here = dirname(fileURLToPath(import.meta.url));

/** Loads the case file next to this script (shared with the node:test gate). */
export function loadCases() {
  return JSON.parse(readFileSync(join(here, "pocky-eval-cases.json"), "utf8"));
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  if (!report(evaluateCases(loadCases()))) process.exitCode = 1;
}
