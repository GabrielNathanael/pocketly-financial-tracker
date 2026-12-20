import test from "node:test";
import assert from "node:assert/strict";
import { summarizeDataHealth } from "../src/lib/utilities/data-health.ts";

const flag = (id, patch = {}) => ({
  id,
  noTags: false,
  emptyDescription: false,
  incompleteItems: false,
  ...patch,
});

test("counts each issue and unique problem transactions", () => {
  const summary = summarizeDataHealth([
    flag("a"),
    flag("b", { noTags: true }),
    flag("c", { noTags: true, emptyDescription: true, incompleteItems: true }),
  ]);
  assert.equal(summary.scanned, 3);
  assert.equal(summary.problemCount, 2);
  assert.equal(summary.tidyPct, 33);
  assert.deepEqual(summary.issues, {
    noTags: 2,
    emptyDescription: 1,
    incompleteItems: 1,
  });
});

test("one transaction with several problems counts once", () => {
  const summary = summarizeDataHealth([
    flag("a", { noTags: true, emptyDescription: true }),
  ]);
  assert.equal(summary.problemCount, 1);
  assert.equal(summary.tidyPct, 0);
  assert.equal(summary.issues.noTags, 1);
  assert.equal(summary.issues.emptyDescription, 1);
});

test("an empty scan is 100% tidy", () => {
  const summary = summarizeDataHealth([]);
  assert.equal(summary.scanned, 0);
  assert.equal(summary.problemCount, 0);
  assert.equal(summary.tidyPct, 100);
});
