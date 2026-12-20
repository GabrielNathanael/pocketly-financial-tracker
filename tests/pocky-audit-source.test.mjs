import test from "node:test";
import assert from "node:assert/strict";
import {
  getPockyAuditSource,
  runWithPockyAuditSource,
} from "../src/lib/pocky/audit-source.ts";

test("no attribution context outside a Pocky action", () => {
  assert.equal(getPockyAuditSource(), undefined);
});

test("context is visible inside the callback and cleared after", () => {
  const seen = runWithPockyAuditSource({ actionId: "a-1" }, () => getPockyAuditSource());
  assert.deepEqual(seen, { actionId: "a-1" });
  assert.equal(getPockyAuditSource(), undefined);
});

test("context follows the async call chain", async () => {
  const seen = await runWithPockyAuditSource({ actionId: "a-2" }, async () => {
    await Promise.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    return getPockyAuditSource();
  });
  assert.deepEqual(seen, { actionId: "a-2" });
  assert.equal(getPockyAuditSource(), undefined);
});

test("nested runs override and restore the outer context", () => {
  const outer = runWithPockyAuditSource({ actionId: "outer" }, () => {
    const inner = runWithPockyAuditSource({}, () => getPockyAuditSource());
    return { inner, after: getPockyAuditSource() };
  });
  assert.deepEqual(outer.inner, {});
  assert.deepEqual(outer.after, { actionId: "outer" });
});

test("concurrent runs do not leak into each other", async () => {
  const [first, second] = await Promise.all([
    runWithPockyAuditSource({ actionId: "first" }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return getPockyAuditSource();
    }),
    runWithPockyAuditSource({ actionId: "second" }, async () => {
      await Promise.resolve();
      return getPockyAuditSource();
    }),
  ]);
  assert.deepEqual(first, { actionId: "first" });
  assert.deepEqual(second, { actionId: "second" });
});
