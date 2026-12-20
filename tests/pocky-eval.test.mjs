import test from "node:test";
import assert from "node:assert/strict";
import { evaluateCases, loadCases, summarize } from "./pocky-eval.mjs";

/** The JSON file as written on disk (same loader as the CLI harness). */
const cases = loadCases();

/** Enums the case file may use, mirroring the Pocky domain/intent contract. */
const DOMAINS = new Set([
  "general",
  "ledger",
  "planning",
  "wealth",
  "social",
  "insight",
  "help",
]);
const EXPECT_KEYS = new Set([
  "domain",
  "intent",
  "continuation",
  "clarify",
  "undoIntent",
  "planTool",
  "templateLanguage",
]);

test("eval cases: file is a JSON array of at least 30 cases", () => {
  assert.ok(Array.isArray(cases), "cases must be an array");
  assert.ok(cases.length >= 30, `expected >= 30 cases, got ${cases.length}`);
});

test("eval cases: ids are unique non-empty strings", () => {
  const ids = cases.map((entry) => entry.id);
  for (const id of ids) {
    assert.equal(typeof id, "string");
    assert.ok(id.trim().length > 0, "empty case id");
  }
  assert.equal(new Set(ids).size, ids.length, "duplicate case id");
});

test("eval cases: language and turns are valid", () => {
  for (const entry of cases) {
    assert.ok(entry.language === "id" || entry.language === "en", `${entry.id}: language`);
    assert.ok(Array.isArray(entry.turns) && entry.turns.length > 0, `${entry.id}: turns`);
    for (const [index, turn] of entry.turns.entries()) {
      const where = `${entry.id} turn ${index + 1}`;
      assert.equal(typeof turn.message, "string", `${where}: message`);
      assert.ok(turn.message.trim().length > 0, `${where}: empty message`);
      if ("replyTo" in turn) {
        assert.ok(
          turn.replyTo === null || turn.replyTo === "previous",
          `${where}: replyTo`,
        );
      }
      assert.ok(turn.expect && typeof turn.expect === "object", `${where}: expect`);
      assert.ok(!Array.isArray(turn.expect), `${where}: expect must be an object`);
      const keys = Object.keys(turn.expect);
      assert.ok(keys.length > 0, `${where}: expect is empty`);
      for (const key of keys) {
        assert.ok(EXPECT_KEYS.has(key), `${where}: unknown expect key ${key}`);
      }
      if ("domain" in turn.expect) {
        assert.ok(DOMAINS.has(turn.expect.domain), `${where}: domain`);
      }
      if ("intent" in turn.expect) {
        assert.equal(typeof turn.expect.intent, "string", `${where}: intent`);
        assert.ok(turn.expect.intent.length > 0, `${where}: empty intent`);
      }
      for (const key of ["continuation", "clarify", "undoIntent"]) {
        if (key in turn.expect) {
          assert.equal(typeof turn.expect[key], "boolean", `${where}: ${key}`);
        }
      }
      if ("clarify" in turn.expect) {
        assert.equal(turn.expect.clarify, true, `${where}: clarify is only asserted as true`);
      }
      if ("undoIntent" in turn.expect) {
        assert.equal(turn.expect.undoIntent, true, `${where}: undoIntent is only asserted as true`);
      }
      if ("planTool" in turn.expect) {
        assert.ok(
          turn.expect.planTool === null || typeof turn.expect.planTool === "string",
          `${where}: planTool`,
        );
      }
      if ("templateLanguage" in turn.expect) {
        assert.ok(
          turn.expect.templateLanguage === "id" || turn.expect.templateLanguage === "en",
          `${where}: templateLanguage`,
        );
      }
    }
  }
});

test("eval cases: every case passes the pure evaluation", () => {
  const results = evaluateCases(cases);
  assert.equal(results.length, cases.length);
  const failures = results
    .filter((result) => result.failures.length > 0)
    .map((result) => `${result.id}: ${result.failures.join("; ")}`);
  assert.deepEqual(failures, []);
  const summary = summarize(results);
  assert.equal(summary.failedCases, 0);
  assert.equal(summary.passedCases, cases.length);
});
