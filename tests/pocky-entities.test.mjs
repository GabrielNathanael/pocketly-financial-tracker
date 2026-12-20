import test from "node:test";
import assert from "node:assert/strict";
import {
  extractMentionedCandidates,
  matchNamedCandidate,
} from "../src/lib/pocky/ai/entities.ts";

const ACCOUNTS = [
  { id: "acc-bca", name: "BCA" },
  { id: "acc-bca-utama", name: "BCA Utama" },
  { id: "acc-mandiri", name: "Mandiri" },
];

const CATEGORIES = [
  { id: "cat-food", name: "Food & Drinks" },
  { id: "cat-transport", name: "Transport" },
];

test("matches an exact whole-word name", () => {
  assert.deepEqual(matchNamedCandidate("cek saldo BCA", ACCOUNTS), ACCOUNTS[0]);
  assert.deepEqual(
    matchNamedCandidate("pengeluaran Food & Drinks", CATEGORIES),
    CATEGORIES[0],
  );
});

test("longest exact name wins", () => {
  assert.deepEqual(matchNamedCandidate("transaksi di BCA Utama", ACCOUNTS), ACCOUNTS[1]);
});

test("fallback matches whole name tokens, never inside another word", () => {
  // Extra words may sit between the name's tokens...
  assert.deepEqual(
    matchNamedCandidate("bca saya utama", [{ id: "bca-utama", name: "BCA Utama" }]),
    { id: "bca-utama", name: "BCA Utama" },
  );
  // ...but a name token inside a longer word is not a match.
  assert.equal(matchNamedCandidate("makan di foodie", [{ id: "f", name: "Food" }]), null);
  assert.equal(matchNamedCandidate("dapat cashback", [{ id: "c", name: "Cash" }]), null);
  assert.deepEqual(matchNamedCandidate("bayar cash", [{ id: "c", name: "Cash" }]), {
    id: "c",
    name: "Cash",
  });
});

test("equal whole-token fallback candidates stay ambiguous", () => {
  assert.equal(
    matchNamedCandidate("a b x c", [
      { id: "1", name: "A C" },
      { id: "2", name: "B C" },
    ]),
    null,
  );
});

test("exact matches beat longer contained names", () => {
  const candidates = [
    { id: "contained", name: "ca utama" },
    { id: "exact", name: "BCA" },
  ];
  assert.deepEqual(matchNamedCandidate("bca utama", candidates), {
    id: "exact",
    name: "BCA",
  });
});

test("returns null when two different candidates tie", () => {
  assert.equal(
    matchNamedCandidate("bca bri", [
      { id: "1", name: "BCA" },
      { id: "2", name: "BRI" },
    ]),
    null,
  );
  // Same display name, different ids: still ambiguous.
  assert.equal(
    matchNamedCandidate("bca", [
      { id: "1", name: "BCA" },
      { id: "2", name: "BCA" },
    ]),
    null,
  );
  // Equal-length containment tie.
  assert.equal(
    matchNamedCandidate("abcd", [
      { id: "1", name: "abc" },
      { id: "2", name: "bcd" },
    ]),
    null,
  );
});

test("returns null when nothing matches", () => {
  assert.equal(matchNamedCandidate("halo pocky", ACCOUNTS), null);
  assert.equal(matchNamedCandidate("", ACCOUNTS), null);
  assert.equal(matchNamedCandidate("cek saldo", []), null);
  assert.equal(matchNamedCandidate("halo", [{ id: "x", name: "!!!" }]), null);
});

test("the same id is not a tie", () => {
  const duplicated = [
    { id: "a", name: "BCA" },
    { id: "a", name: "BCA" },
  ];
  assert.deepEqual(matchNamedCandidate("saldo bca", duplicated), { id: "a", name: "BCA" });
});

test("extracts every distinct mention, longest first", () => {
  assert.deepEqual(
    extractMentionedCandidates("transfer dari BCA Utama ke Mandiri", ACCOUNTS),
    [ACCOUNTS[1], ACCOUNTS[2], ACCOUNTS[0]],
  );
});

test("extract dedupes repeated candidates by id", () => {
  const duplicated = [
    { id: "a", name: "BCA" },
    { id: "a", name: "BCA" },
    { id: "b", name: "Mandiri" },
  ];
  assert.deepEqual(extractMentionedCandidates("bca dan mandiri", duplicated), [
    { id: "b", name: "Mandiri" },
    { id: "a", name: "BCA" },
  ]);
});

test("extract returns an empty list for empty text or no matches", () => {
  assert.deepEqual(extractMentionedCandidates("", ACCOUNTS), []);
  assert.deepEqual(extractMentionedCandidates("halo", ACCOUNTS), []);
  assert.deepEqual(extractMentionedCandidates("bca", []), []);
});

test("extract never matches a name inside another word", () => {
  assert.deepEqual(
    extractMentionedCandidates("dapat cashback", [{ id: "c", name: "Cash" }]),
    [],
  );
});

test("falls back to a unique name prefix (BCA -> BCA Utama)", () => {
  const accounts = [
    { id: "bca-utama", name: "BCA Utama" },
    { id: "mandiri", name: "Mandiri Bisnis" },
  ];
  assert.deepEqual(
    matchNamedCandidate("buat langganan netflix dari bca", accounts),
    { id: "bca-utama", name: "BCA Utama" },
  );
});

test("a prefix shared by two candidates stays ambiguous", () => {
  const accounts = [
    { id: "1", name: "BCA Utama" },
    { id: "2", name: "BCA Bisnis" },
  ];
  assert.equal(matchNamedCandidate("dari bca", accounts), null);
});

test("full names still beat prefix matches", () => {
  const accounts = [
    { id: "1", name: "BCA Utama" },
    { id: "2", name: "BCA" },
  ];
  assert.deepEqual(matchNamedCandidate("dari bca utama", accounts), {
    id: "1",
    name: "BCA Utama",
  });
});
