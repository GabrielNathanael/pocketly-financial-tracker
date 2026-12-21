import test from "node:test";
import assert from "node:assert/strict";
import {
  UNDO_PRE_WRITE_COPY_KEYS,
  undoFailureKeepsClaim,
  undoRetryIsSafe,
} from "../src/lib/pocky/undo-claim.ts";

const PRE_WRITE = ["pre-write-a", "pre-write-b"];

test("a provably pre-write error clears the claim", () => {
  for (const action of ["create", "update", "delete"]) {
    assert.equal(
      undoFailureKeepsClaim({
        action,
        snapshotModule: "transactionDelete",
        error: "pre-write-a",
        preWriteErrors: PRE_WRITE,
      }),
      false,
    );
  }
});

test("an uncertain plain create restore keeps the claim", () => {
  for (const snapshotModule of [
    "pinnedTemplate",
    "tagRule",
    "budget",
    "transactionDelete",
    "recurring",
    "transfer",
    "investmentCashTransfer",
  ]) {
    // No progress is stored for these: a retry could insert the row twice or
    // move a transfer balance twice.
    assert.equal(
      undoRetryIsSafe({ action: "delete", snapshotModule }),
      false,
      snapshotModule,
    );
    assert.equal(
      undoFailureKeepsClaim({
        action: "delete",
        snapshotModule,
        error: "may have written",
        preWriteErrors: PRE_WRITE,
      }),
      true,
      snapshotModule,
    );
  }
});

test("snapshot restores that persist progress stay retryable", () => {
  for (const snapshotModule of [
    "goalDelete",
    "goalDepositDelete",
    "accountDelete",
    "categoryDelete",
    "debtDelete",
    "debtPaymentDelete",
    "stockTradeDelete",
    "cryptoTradeDelete",
    "etfTradeDelete",
  ]) {
    assert.equal(
      undoRetryIsSafe({ action: "delete", snapshotModule }),
      true,
      snapshotModule,
    );
    assert.equal(
      undoFailureKeepsClaim({
        action: "delete",
        snapshotModule,
        error: "uncertain",
        preWriteErrors: PRE_WRITE,
      }),
      false,
      snapshotModule,
    );
  }
});

test("updates and create-receipt deletes stay retryable", () => {
  assert.equal(
    undoFailureKeepsClaim({
      action: "update",
      snapshotModule: "budget",
      error: "uncertain",
      preWriteErrors: PRE_WRITE,
    }),
    false,
  );
  assert.equal(
    undoFailureKeepsClaim({
      action: "create",
      snapshotModule: null,
      error: "uncertain",
      preWriteErrors: PRE_WRITE,
    }),
    false,
  );
  // An unreadable snapshot on a delete is treated conservatively.
  assert.equal(
    undoFailureKeepsClaim({
      action: "delete",
      snapshotModule: null,
      error: "uncertain",
      preWriteErrors: PRE_WRITE,
    }),
    true,
  );
});

test("no error (a no-op) never keeps the claim", () => {
  assert.equal(
    undoFailureKeepsClaim({
      action: "delete",
      snapshotModule: "transfer",
      error: undefined,
      preWriteErrors: PRE_WRITE,
    }),
    false,
  );
});

test("ambiguous restore errors are not treated as pre-write", () => {
  // These can be returned after a write in some restore helper, so they must
  // stay on the conservative side of the list.
  for (const key of [
    "storage",
    "restoreChanged",
    "goalRestoreChanged",
    "restoreIncomplete",
    "goalRestoreIncomplete",
    "restoreRetry",
  ]) {
    assert.equal(UNDO_PRE_WRITE_COPY_KEYS.includes(key), false, key);
  }
  assert.ok(UNDO_PRE_WRITE_COPY_KEYS.includes("notUndoable"));
});
