import test from "node:test";
import assert from "node:assert/strict";
import {
  MIN_ENTITY_SIMILARITY,
  matchNamedCandidate,
  mergeEntityCandidates,
} from "../src/lib/pocky/ai/entities.ts";
import { extractEntityQueryTerms } from "../src/lib/pocky/ai/entity-search.ts";

test("extracts name-like query terms, dropping stopwords and amounts", () => {
  const terms = extractEntityQueryTerms("Transfer 500rb dari BCA ke Mandiri");
  assert.ok(terms.includes("bca"));
  assert.ok(terms.includes("mandiri"));
  assert.ok(!terms.includes("dari"));
  assert.ok(!terms.includes("500rb"));
  // Adjacent words are paired for multi-word names.
  assert.ok(terms.includes("bca mandiri"));
});

test("empty or punctuation-only text yields no query terms", () => {
  assert.deepEqual(extractEntityQueryTerms(""), []);
  assert.deepEqual(extractEntityQueryTerms("   ?!  "), []);
});

test("caps the number of query terms", () => {
  const terms = extractEntityQueryTerms(
    "alpha beta gamma delta epsilon zeta eta theta",
    3,
  );
  assert.equal(terms.length, 3);
  assert.deepEqual(terms, ["alpha", "beta", "gamma"]);
});

test("a typo candidate from the DB search is found by similarity", () => {
  const pool = mergeEntityCandidates(
    [{ id: "mandiri", name: "Mandiri" }],
    [{ id: "mandiri", name: "Mandiri", similarity: 0.62 }],
  );
  assert.deepEqual(matchNamedCandidate("bayar kopi dari mandri", pool), {
    id: "mandiri",
    name: "Mandiri",
    similarity: 0.62,
  });
});

test("an exact name still wins over a higher-similarity typo", () => {
  const pool = [
    { id: "bca", name: "BCA" },
    { id: "bca-utama", name: "BCA Utama", similarity: 0.95 },
  ];
  assert.deepEqual(matchNamedCandidate("cek saldo bca", pool), { id: "bca", name: "BCA" });
});

test("equally similar fuzzy candidates stay ambiguous", () => {
  const pool = [
    { id: "1", name: "Mandiri", similarity: 0.5 },
    { id: "2", name: "Mandiri Bisnis", similarity: 0.5 },
  ];
  assert.equal(matchNamedCandidate("dari mandri", pool), null);
});

test("an exact-name tie is not broken by similarity", () => {
  const pool = [
    { id: "1", name: "BCA", similarity: 0.9 },
    { id: "2", name: "BCA", similarity: 0.4 },
  ];
  assert.equal(matchNamedCandidate("bca", pool), null);
});

test("similarity below the resolver threshold is ignored", () => {
  assert.equal(
    matchNamedCandidate("halo", [
      { id: "x", name: "Selamat Pagi", similarity: MIN_ENTITY_SIMILARITY - 0.01 },
    ]),
    null,
  );
});

test("empty text matches nothing even with fuzzy candidates", () => {
  assert.equal(matchNamedCandidate("", [{ id: "m", name: "Mandiri", similarity: 0.9 }]), null);
});

test("merge keeps one entry per id with the best similarity", () => {
  const merged = mergeEntityCandidates(
    [
      { id: "m", name: "Mandiri", currency: "IDR" },
      { id: "b", name: "BCA", currency: "IDR" },
    ],
    [
      { id: "m", name: "Mandiri", similarity: 0.4 },
      { id: "m", name: "Mandiri", similarity: 0.7 },
    ],
  );
  assert.deepEqual(merged, [
    { id: "m", name: "Mandiri", currency: "IDR", similarity: 0.7 },
    { id: "b", name: "BCA", currency: "IDR" },
  ]);
});

test("merge never adds a candidate outside the loaded pool", () => {
  const merged = mergeEntityCandidates(
    [{ id: "a", name: "A" }],
    [{ id: "b", name: "B", similarity: 0.9 }],
  );
  assert.deepEqual(merged, [{ id: "a", name: "A" }]);
});
