import test from "node:test";
import assert from "node:assert/strict";
import {
  matchUniqueNamedRow,
  toggleTargetState,
} from "../src/lib/pocky/ai/entity-targets.ts";

// ---------------------------------------------------------------------------
// matchUniqueNamedRow
// ---------------------------------------------------------------------------

const rows = [
  { id: "a", name: "Kopi" },
  { id: "b", name: "Kopi Susu" },
  { id: "c", name: "Netflix" },
  { id: "d", name: "" },
];

test("a unique name resolves to its row", () => {
  assert.equal(matchUniqueNamedRow("hapus netflix", rows, (row) => row.name)?.id, "c");
});

test("the longest matching name wins", () => {
  assert.equal(matchUniqueNamedRow("hapus kopi susu", rows, (row) => row.name)?.id, "b");
  assert.equal(matchUniqueNamedRow("hapus kopi", rows, (row) => row.name)?.id, "a");
});

test("nothing named resolves to null", () => {
  assert.equal(matchUniqueNamedRow("hapus langganan", rows, (row) => row.name), null);
  assert.equal(matchUniqueNamedRow("", rows, (row) => row.name), null);
});

test("two rows sharing the winning name never resolve to a guess", () => {
  const twins = [
    { id: "x", name: "Spotify" },
    { id: "y", name: "Spotify" },
  ];
  assert.equal(matchUniqueNamedRow("hapus spotify", twins, (row) => row.name), null);
});

test("rows without a name are never candidates", () => {
  assert.equal(matchUniqueNamedRow("hapus", rows, (row) => row.name), null);
});

// ---------------------------------------------------------------------------
// toggleTargetState
// ---------------------------------------------------------------------------

test("deactivating verbs read as false", () => {
  assert.equal(toggleTargetState("nonaktifkan rule tag grab"), false);
  assert.equal(toggleTargetState("matikan langganan netflix"), false);
  assert.equal(toggleTargetState("pause recurring netflix"), false);
  assert.equal(toggleTargetState("jeda langganan"), false);
  assert.equal(toggleTargetState("disable tag rule"), false);
});

test("activating verbs read as true", () => {
  assert.equal(toggleTargetState("aktifkan rule tag grab"), true);
  assert.equal(toggleTargetState("resume langganan netflix"), true);
  assert.equal(toggleTargetState("enable recurring"), true);
  assert.equal(toggleTargetState("lanjutkan langganan"), true);
});

test("'nonaktifkan' is never read as 'aktifkan'", () => {
  assert.equal(toggleTargetState("nonaktifkan"), false);
});

test("a message without a toggle verb reads as null", () => {
  assert.equal(toggleTargetState("hapus template kopi"), null);
  assert.equal(toggleTargetState(""), null);
});
