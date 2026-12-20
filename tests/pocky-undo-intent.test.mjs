import test from "node:test";
import assert from "node:assert/strict";
import {
  detectUndoIntent,
  selectUndoReceipt,
} from "../src/lib/pocky/ai/undo-intent.ts";

test("undo phrases in Indonesian and English are recognized", () => {
  for (const text of [
    "undo",
    "undo that",
    "undo it",
    "batalkan aksi tadi",
    "batalkan aksi terakhir",
    "kembalikan aksi tadi",
    "kembalikan aksi terakhir",
    "cancel the last action",
    "revert that action",
    "tolong batalkan aksi tadi",
    "please undo that",
    "can you undo that",
    "batalkan yang tadi",
    "undo my last action",
    "undo what you just did",
    "UNDO!",
    "Batalkan aksi tadi ya",
  ]) {
    assert.equal(detectUndoIntent(text), true, text);
  }
});

test("a quoted reply decides from the user's text, not the quote", () => {
  assert.equal(detectUndoIntent("> catat kopi 25rb\n\nundo"), true);
  assert.equal(detectUndoIntent("> batalkan aksi tadi\n\ncatat kopi 25rb"), false);
  assert.equal(
    detectUndoIntent("> Ini draft transaksinya.\n\nkembalikan aksi terakhir"),
    true,
  );
});

test("ordinary delete commands naming a module are not undo", () => {
  for (const text of [
    "batalkan transfer",
    "undo transfer",
    "undo the transfer",
    "hapus budget",
    "batalkan transaksi",
    "batalkan setoran goal",
    "undo transaction",
    "batalin langganan netflix",
    "kembalikan transaksi tadi",
    "cancel my subscription",
  ]) {
    assert.equal(detectUndoIntent(text), false, text);
  }
});

test("vague verbs need a reference, and unrelated content is refused", () => {
  assert.equal(detectUndoIntent("kembalikan"), false);
  assert.equal(detectUndoIntent("cancel"), false);
  assert.equal(detectUndoIntent("undo kopi 25rb"), false);
  assert.equal(detectUndoIntent("buat budget makan 1jt"), false);
  assert.equal(detectUndoIntent("saldo gue berapa"), false);
  assert.equal(detectUndoIntent(""), false);
  assert.equal(detectUndoIntent(/** @type {any} */ (null)), false);
});

const receipt = (
  id,
  messageId,
  createdAt,
  undoneAt = null,
) => ({ id, messageId, kind: "transaction", createdAt, undoneAt });

test("selectUndoReceipt ignores undone receipts and picks the newest", () => {
  assert.equal(selectUndoReceipt([]), null);
  const rows = [
    receipt("r-old", "m1", "2026-01-01T00:00:00Z"),
    receipt("r-undone", "m2", "2026-01-03T00:00:00Z", "2026-01-04T00:00:00Z"),
    receipt("r-new", "m3", "2026-01-02T00:00:00Z"),
  ];
  assert.equal(selectUndoReceipt(rows)?.id, "r-new");
});

test("selectUndoReceipt with a replied message only accepts that message", () => {
  const rows = [
    receipt("r-new", "m3", "2026-01-02T00:00:00Z"),
    receipt("r-old", "m1", "2026-01-01T00:00:00Z"),
  ];
  assert.equal(selectUndoReceipt(rows, "m1")?.id, "r-old");
  assert.equal(selectUndoReceipt(rows, "m9"), null);
  assert.equal(
    selectUndoReceipt([receipt("r", "m1", "2026-01-01T00:00:00Z", "2026-01-02T00:00:00Z")], "m1"),
    null,
  );
});

test("selectUndoReceipt keeps input order on equal timestamps", () => {
  const rows = [
    receipt("first", "m1", "2026-01-01T00:00:00Z"),
    receipt("second", "m2", "2026-01-01T00:00:00Z"),
  ];
  assert.equal(selectUndoReceipt(rows)?.id, "first");
});
