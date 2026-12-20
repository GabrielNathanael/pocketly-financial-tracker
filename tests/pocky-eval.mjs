#!/usr/bin/env node
/**
 * Pocky eval harness (local, no AI calls, no DB).
 *
 * Runs every case in pocky-eval-cases.json against the pure decision layers
 * (router, planner, FAQ matcher, language detector, grounding check) and
 * reports pass/fail. Cases are meant to grow from real 👎 feedback: append a
 * case with the same shape and the mistake can never regress silently.
 *
 * Run with: npm run test:pocky-eval
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { routePockyMessage } from "../src/lib/pocky/ai/router.ts";
import { planToolCall } from "../src/lib/pocky/ai/planner.ts";
import { matchFaqQuestion } from "../src/lib/pocky/ai/faq.ts";
import { detectMessageLanguage } from "../src/lib/pocky/ai/language.ts";
import { checkNumbersGrounded } from "../src/lib/pocky/ai/grounding.ts";

const TODAY = "2026-12-19";
const here = dirname(fileURLToPath(import.meta.url));
const cases = JSON.parse(readFileSync(join(here, "pocky-eval-cases.json"), "utf8"));

const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const show = (value) => (value === undefined ? "undefined" : JSON.stringify(value));

let passed = 0;
const failed = [];

for (const testCase of cases) {
  const expect = testCase.expect ?? {};
  const problems = [];

  if (has(expect, "intent")) {
    const actual = routePockyMessage(testCase.input).intent;
    if (actual !== expect.intent) {
      problems.push(`intent ${show(actual)} != ${show(expect.intent)}`);
    }
  }

  if (has(expect, "tool") || has(expect, "args")) {
    const plan = planToolCall(testCase.input, { today: TODAY });
    if (has(expect, "tool") && (plan?.tool ?? null) !== expect.tool) {
      problems.push(`tool ${show(plan?.tool ?? null)} != ${show(expect.tool)}`);
    }
    if (has(expect, "args") && !same(plan?.args ?? null, expect.args)) {
      problems.push(`args ${show(plan?.args ?? null)} != ${show(expect.args)}`);
    }
  }

  if (has(expect, "faq")) {
    const actual = matchFaqQuestion(testCase.input);
    if (actual !== expect.faq) {
      problems.push(`faq ${show(actual)} != ${show(expect.faq)}`);
    }
  }

  if (has(expect, "language")) {
    const actual = detectMessageLanguage(testCase.input);
    if (actual !== expect.language) {
      problems.push(`language ${show(actual)} != ${show(expect.language)}`);
    }
  }

  if (has(expect, "grounding")) {
    const { toolData, ok, ungrounded } = expect.grounding;
    const result = checkNumbersGrounded(testCase.input, toolData);
    if (result.ok !== ok) problems.push(`grounding.ok ${show(result.ok)} != ${show(ok)}`);
    if (ungrounded && !same(result.ungrounded, ungrounded)) {
      problems.push(`ungrounded ${show(result.ungrounded)} != ${show(ungrounded)}`);
    }
  }

  if (problems.length === 0) {
    passed += 1;
    console.log(`ok   ${testCase.id}`);
  } else {
    failed.push(testCase.id);
    console.log(`FAIL ${testCase.id}: ${problems.join("; ")}`);
  }
}

console.log(`\n${passed}/${cases.length} cases passed`);
if (failed.length > 0) {
  console.log(`failed: ${failed.join(", ")}`);
  process.exitCode = 1;
}
