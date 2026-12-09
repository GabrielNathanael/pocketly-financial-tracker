import test from "node:test";
import assert from "node:assert/strict";
import {
  detectExplicitCurrency,
  parseAmountFallback,
  parseMoneyAmount,
  resolveTextDraft,
} from "../src/lib/text-transaction/resolver.ts";

const ACCOUNTS = [
  { id: "bca", name: "BCA", currency: "IDR", is_default: true },
  { id: "cimbb", name: "CIMB Niaga", currency: "IDR", is_default: false },
  { id: "wise", name: "Wise", currency: "USD", is_default: false },
  { id: "sgd-acc", name: "DBS", currency: "SGD", is_default: false },
];

const CATEGORIES = [
  { id: "food", name: "Food & Drink", type: "expense" },
  { id: "transport", name: "Transport", type: "expense" },
  { id: "family", name: "Family", type: "expense" },
  { id: "salary", name: "Salary", type: "income" },
];

function model(overrides = {}) {
  return {
    type: "expense",
    amount: null,
    currency: null,
    accountName: null,
    categoryName: null,
    description: null,
    date: null,
    tags: [],
    memo: null,
    items: [],
    unsupported: null,
    ...overrides,
  };
}

function resolve(overrides = {}, context = {}) {
  return resolveTextDraft({
    rawText: context.rawText ?? "kopi 35rb",
    model: model(overrides),
    accounts: ACCOUNTS,
    categories: CATEGORIES,
    today: "2026-12-09",
  });
}

test("detectExplicitCurrency uses textual evidence only", () => {
  assert.equal(detectExplicitCurrency("kopi 35rb di Starbucks"), "IDR");
  assert.equal(detectExplicitCurrency("gaji 5jt masuk bank"), "IDR");
  assert.equal(detectExplicitCurrency("bayar Rp50 ribu"), "IDR");
  assert.equal(detectExplicitCurrency("bayar $15 langganan"), "USD");
  assert.equal(detectExplicitCurrency("total USD 20"), "USD");
  assert.equal(detectExplicitCurrency("bayar S$20"), "SGD");
  assert.equal(detectExplicitCurrency("kopi 100"), null);
  assert.equal(detectExplicitCurrency("beli 2 kopi"), null);
});

test("parseMoneyAmount handles Indonesian formats and units", () => {
  assert.equal(parseMoneyAmount("35", "rb"), 35000);
  assert.equal(parseMoneyAmount("1,5", "jt"), 1500000);
  assert.equal(parseMoneyAmount("35.000"), 35000);
  assert.equal(parseMoneyAmount("15.50"), 15.5);
  assert.equal(parseMoneyAmount("15,500"), 15500);
  assert.equal(parseMoneyAmount("abc"), null);
  assert.equal(parseMoneyAmount("0", "rb"), null);
});

test("parseAmountFallback prefers unit/symbol candidates and skips years", () => {
  assert.equal(parseAmountFallback("kopi 35rb di Starbucks"), 35000);
  assert.equal(parseAmountFallback("2 kopi @ 35rb"), 35000);
  assert.equal(parseAmountFallback("gaji 1,5jt"), 1500000);
  assert.equal(parseAmountFallback("bayar $15.50"), 15.5);
  assert.equal(parseAmountFallback("Januari 2026 gaji 5jt"), 5000000);
  assert.equal(parseAmountFallback("tidak ada angka"), null);
});

test("named account wins over detected currency mismatch", () => {
  // Model "salah" menebak IDR, tapi akun bernama Wise (USD) yang menang.
  const draft = resolve(
    { amount: 100, accountName: "Wise", currency: "IDR" },
    { rawText: "pakai Wise bayar 100" },
  );
  assert.equal(draft.accountId, "wise");
  assert.equal(draft.accountSource, "named");
  assert.equal(draft.currency, "USD");
  assert.equal(draft.attention.account, undefined);
});

test("explicit currency picks default compatible account", () => {
  const draft = resolve(
    { amount: 15, currency: "USD" },
    { rawText: "bayar $15 langganan" },
  );
  assert.equal(draft.accountId, "wise");
  assert.equal(draft.accountSource, "currency");
  assert.equal(draft.currency, "USD");
});

test("explicit IDR evidence picks the default IDR account", () => {
  const draft = resolve(
    { amount: 35000 },
    { rawText: "kopi 35rb di Starbucks" },
  );
  assert.equal(draft.accountId, "bca");
  assert.equal(draft.accountSource, "currency");
});

test("multi-currency without evidence marks amount as currency-ambiguous", () => {
  const draft = resolve({ amount: 100 }, { rawText: "kopi 100" });
  assert.equal(draft.accountId, undefined);
  assert.equal(draft.attention.amount, "currency");
});

test("single-currency accounts never mark currency ambiguity", () => {
  const draft = resolveTextDraft({
    rawText: "kopi 100",
    model: model({ amount: 100 }),
    accounts: [{ id: "bca", name: "BCA", currency: "IDR", is_default: true }],
    categories: CATEGORIES,
    today: "2026-12-09",
  });
  assert.equal(draft.accountId, undefined);
  assert.equal(draft.attention.amount, undefined);
});

test("unmatched account name is flagged, never guessed", () => {
  const draft = resolve(
    { amount: 50000, accountName: "Mandiri" },
    { rawText: "pakai Mandiri 50rb" },
  );
  assert.equal(draft.accountId, undefined);
  assert.equal(draft.attention.account, "unmatched");
});

test("category match is constrained by resolved type", () => {
  const draft = resolve(
    { amount: 5000, categoryName: "Salary" },
    { rawText: "makan 5rb" },
  );
  // Salary adalah kategori income; untuk expense tidak boleh dipilih.
  assert.equal(draft.categoryId, undefined);
  assert.equal(draft.attention.category, "unmatched");
});

test("matched category can imply the type when model omits it", () => {
  const draft = resolve(
    { amount: 5000000, type: null, categoryName: "Salary" },
    { rawText: "gaji 5jt" },
  );
  assert.equal(draft.type, "income");
  assert.equal(draft.categoryId, "salary");
});

test("amount falls back to deterministic text parsing", () => {
  const draft = resolve({}, { rawText: "kopi 35rb" });
  assert.equal(draft.amount, 35000);
  assert.equal(draft.attention.amount, undefined);
});

test("missing amount everywhere is flagged", () => {
  const draft = resolve({}, { rawText: "kopi di kafe" });
  assert.equal(draft.amount, undefined);
  assert.equal(draft.attention.amount, "missing");
});

test("tags: only explicit hashtags in the sentence survive", () => {
  const draft = resolve(
    { amount: 100000, tags: ["motor", "invented"] },
    { rawText: "bensin 100rb #motor" },
  );
  assert.deepEqual(draft.tags, ["motor"]);

  const invented = resolve(
    { amount: 100, tags: ["brand-new"] },
    { rawText: "kopi 100" },
  );
  assert.deepEqual(invented.tags, []);
});

test("regression: plain nouns never become tags (kopi di alfamart)", () => {
  // Laporan user: "beli kopi 50rb di alfamart" menghasilkan tag "kopi"
  // karena model mengusulkan tag yang kebetulan ada di kosakata lama user.
  // Sekarang usulan tag model diabaikan total tanpa hashtag eksplisit.
  const draft = resolve(
    { amount: 50000, type: "expense", tags: ["kopi"] },
    { rawText: "beli kopi 50rb di alfamart" },
  );
  assert.equal(draft.amount, 50000);
  assert.deepEqual(draft.tags, []);
});

test("with item breakdown, description collapses to the merchant", () => {
  // Laporan user: model menghasilkan deskripsi "Kopi dan roti di Alfamart"
  // padahal rincian sudah berisi kopi dan roti -- dobel. Kalau breakdown
  // terisi, deskripsi utama cukup merchant-nya saja.
  const draft = resolve(
    {
      amount: 40000,
      type: "expense",
      description: "Kopi dan roti di Alfamart",
      tags: ["kantor"],
      memo: "ada promo",
      items: [
        { name: "kopi", quantity: 1, price: 25000, subtotal: null },
        { name: "roti", quantity: 1, price: 15000, subtotal: null },
      ],
    },
    { rawText: "kopi 25rb, roti 15rb, total 40rb di Alfamart #kantor ada promo" },
  );
  assert.equal(draft.description, "Alfamart");
  assert.equal(draft.items.length, 2);
  assert.deepEqual(draft.tags, ["kantor"]);
  assert.equal(draft.memo, "ada promo");
});

test("without item breakdown, description keeps the main item", () => {
  const draft = resolve(
    { amount: 50000, type: "expense", description: "Kopi di Alfamart" },
    { rawText: "beli kopi 50rb di alfamart" },
  );
  assert.equal(draft.description, "Kopi di Alfamart");
  assert.equal(draft.items.length, 0);
});

test("invalid or far-future dates are dropped, sane dates kept", () => {
  const bad = resolve(
    { amount: 100, date: "2026-02-30" },
    { rawText: "kopi 100" },
  );
  assert.equal(bad.date, undefined);

  const good = resolve(
    { amount: 100, date: "2026-12-08" },
    { rawText: "kopi 100 kemarin" },
  );
  assert.equal(good.date, "2026-12-08");
});

test("transfer to a person is an expense, not an internal transfer", () => {
  // "Transfer ke Papa" = uang keluar ke orang lain: expense kategori
  // Family, bukan transfer antar akun sendiri. Flag unsupported dari model
  // lama yang terlalu luas tidak boleh menutup kasus ini.
  const draft = resolve(
    {
      amount: 500000,
      type: null,
      unsupported: "transfer",
      accountName: "Papa",
      categoryName: "Family",
      description: null,
    },
    { rawText: "transfer ke papa 500rb" },
  );
  assert.equal(draft.unsupported, undefined);
  assert.equal(draft.type, "expense");
  assert.equal(draft.amount, 500000);
  assert.equal(draft.categoryId, "family");
  assert.equal(draft.description, "Transfer ke Papa");
  assert.equal(draft.accountId, undefined);
  assert.equal(draft.attention.account, undefined);
});

test("transfer to a person without amount stays an expense draft", () => {
  const draft = resolve(
    { type: null, unsupported: "transfer", categoryName: "Family" },
    { rawText: "transfer ke papa" },
  );
  assert.equal(draft.unsupported, undefined);
  assert.equal(draft.type, "expense");
  assert.equal(draft.amount, undefined);
  assert.equal(draft.attention.amount, "missing");
  assert.equal(draft.description, "Transfer ke Papa");
});

test("internal transfers between own accounts remain unsupported", () => {
  const byTwoAccounts = resolve(
    { amount: 500000, type: null, unsupported: "transfer" },
    { rawText: "transfer dari BCA ke CIMB 500rb" },
  );
  assert.equal(byTwoAccounts.unsupported, "transfer");
  assert.equal(byTwoAccounts.amount, undefined);

  const byDestinationAccount = resolve(
    { amount: 500000, type: null, unsupported: "transfer" },
    { rawText: "transfer ke Wise 500rb" },
  );
  assert.equal(byDestinationAccount.unsupported, "transfer");
  assert.equal(byDestinationAccount.amount, undefined);
});
