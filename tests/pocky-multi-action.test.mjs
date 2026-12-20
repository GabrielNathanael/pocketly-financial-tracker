import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_SEQUENTIAL_ACTIONS,
  splitSequentialActionClauses,
} from "../src/lib/pocky/ai/multi-action.ts";

test("no connector keeps the message as one clause", () => {
  assert.deepEqual(
    splitSequentialActionClauses("transfer 500rb dari BCA ke Mandiri"),
    ["transfer 500rb dari BCA ke Mandiri"],
  );
  assert.deepEqual(splitSequentialActionClauses("catat kopi 25rb dan roti 15rb"), [
    "catat kopi 25rb dan roti 15rb",
  ]);
});

test("empty and non-string input yields no clauses", () => {
  assert.deepEqual(splitSequentialActionClauses(""), []);
  assert.deepEqual(splitSequentialActionClauses("   "), []);
  assert.deepEqual(splitSequentialActionClauses(/** @type {any} */ (null)), []);
});

test("Indonesian sequential connectors split in order", () => {
  assert.deepEqual(
    splitSequentialActionClauses(
      "transfer 500rb dari BCA ke Mandiri lalu catat biaya admin 6500 dari BCA",
    ),
    [
      "transfer 500rb dari BCA ke Mandiri",
      "catat biaya admin 6500 dari BCA",
    ],
  );
  for (const connector of ["kemudian", "setelah itu", "terus"]) {
    assert.deepEqual(
      splitSequentialActionClauses(`catat kopi 25rb ${connector} catat roti 15rb`),
      ["catat kopi 25rb", "catat roti 15rb"],
      connector,
    );
  }
});

test("English connectors split; plain and/then inside words do not", () => {
  assert.deepEqual(
    splitSequentialActionClauses("transfer 500 to Mandiri and then log the admin fee"),
    ["transfer 500 to Mandiri", "log the admin fee"],
  );
  assert.deepEqual(
    splitSequentialActionClauses("pay the bill then record the fee"),
    ["pay the bill", "record the fee"],
  );
  // No standalone connector: "and" never splits, "then" must be a whole word.
  assert.deepEqual(splitSequentialActionClauses("catat kopi and roti"), [
    "catat kopi and roti",
  ]);
  assert.deepEqual(splitSequentialActionClauses("catat kopi thennya"), [
    "catat kopi thennya",
  ]);
});

test("connectors are case-insensitive and punctuation is trimmed", () => {
  assert.deepEqual(
    splitSequentialActionClauses("catat kopi 25rb, LALU catat roti 15rb."),
    ["catat kopi 25rb", "catat roti 15rb"],
  );
});

test("connector at the start or end leaves no empty clause", () => {
  assert.deepEqual(splitSequentialActionClauses("lalu catat kopi 25rb"), [
    "catat kopi 25rb",
  ]);
  assert.deepEqual(splitSequentialActionClauses("catat kopi 25rb lalu"), [
    "catat kopi 25rb",
  ]);
  assert.deepEqual(splitSequentialActionClauses("lalu"), []);
  assert.deepEqual(splitSequentialActionClauses("lalu kemudian"), []);
});

test("at most three clauses: the remainder stays in the third", () => {
  assert.deepEqual(
    splitSequentialActionClauses("catat a 1rb lalu catat b 2rb lalu catat c 3rb"),
    ["catat a 1rb", "catat b 2rb", "catat c 3rb"],
  );

  const clauses = splitSequentialActionClauses(
    "catat a 1rb lalu catat b 2rb lalu catat c 3rb lalu catat d 4rb",
  );
  assert.equal(clauses.length, MAX_SEQUENTIAL_ACTIONS);
  assert.deepEqual(clauses.slice(0, 2), ["catat a 1rb", "catat b 2rb"]);
  // Nothing is dropped: the overflow text survives in the last clause.
  assert.match(clauses[2], /catat c 3rb lalu catat d 4rb/);
});

test("quoted text is not special: a connector inside quotes still splits", () => {
  assert.deepEqual(
    splitSequentialActionClauses(`catat "kopi lalu teh" 30rb`),
    [`catat "kopi`, `teh" 30rb`],
  );
});
