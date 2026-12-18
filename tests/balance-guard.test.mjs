import test from "node:test";
import assert from "node:assert/strict";
import { canGoNegative } from "../src/lib/utils/balance-guard.ts";

test("credit cards are liabilities and may go negative", () => {
  assert.equal(canGoNegative("credit_card"), true);
});

test("every other account type keeps the non-negative guard", () => {
  for (const type of ["bank", "cash", "ewallet", "investment"]) {
    assert.equal(canGoNegative(type), false, type);
  }
});
