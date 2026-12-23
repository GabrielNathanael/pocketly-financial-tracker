import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizePockyText,
  routePockyMessage,
} from "../src/lib/pocky/ai/router.ts";

const fallback = { domain: "general", intent: "unknown" };

test("normalizePockyText lowercases, strips emoji/punctuation and collapses spaces", () => {
  assert.equal(
    normalizePockyText("  Hai Pocky!! 👋  Saldo   BCA gue?? "),
    "hai pocky saldo bca gue",
  );
  assert.equal(normalizePockyText("Rp 1.500.000 💸"), "rp 1 500 000");
  assert.equal(normalizePockyText(""), "");
  assert.equal(normalizePockyText("🎉🎉"), "");
});

test("greetings (ID/EN) route to general/greeting", () => {
  for (const text of [
    "hai pocky",
    "Halo Pocky!",
    "hello pocky",
    "hey pocky",
    "selamat pagi",
    "selamat malam",
  ]) {
    assert.deepEqual(routePockyMessage(text), {
      domain: "general",
      intent: "greeting",
    });
  }
});

test("ledger intents: balances, spending, transaction search (ID/EN)", () => {
  assert.deepEqual(routePockyMessage("saldo gue berapa"), {
    domain: "ledger",
    intent: "balances",
  });
  assert.deepEqual(routePockyMessage("what's my balance?"), {
    domain: "ledger",
    intent: "balances",
  });
  assert.deepEqual(routePockyMessage("isi dompet sekarang"), {
    domain: "ledger",
    intent: "balances",
  });

  assert.deepEqual(routePockyMessage("bulan ini habis berapa"), {
    domain: "ledger",
    intent: "spending",
  });
  assert.deepEqual(routePockyMessage("pengeluaran minggu ini naik"), {
    domain: "ledger",
    intent: "spending",
  });
  assert.deepEqual(routePockyMessage("am I spending too much"), {
    domain: "ledger",
    intent: "spending",
  });
  assert.deepEqual(routePockyMessage("boros gak sih"), {
    domain: "ledger",
    intent: "spending",
  });

  assert.deepEqual(routePockyMessage("cari transaksi kopi"), {
    domain: "ledger",
    intent: "search",
  });
  assert.deepEqual(routePockyMessage("belanja di indomaret"), {
    domain: "ledger",
    intent: "search",
  });
});

test("planning intents: budget, due, goals, debts, recurring, card (ID/EN)", () => {
  assert.deepEqual(routePockyMessage("sisa budget makan"), {
    domain: "planning",
    intent: "budget",
  });
  assert.deepEqual(routePockyMessage("tagihan jatuh tempo"), {
    domain: "planning",
    intent: "due",
  });
  assert.deepEqual(routePockyMessage("goal motor gue"), {
    domain: "planning",
    intent: "goals",
  });
  assert.deepEqual(routePockyMessage("utang gue berapa"), {
    domain: "planning",
    intent: "debts",
  });
  assert.deepEqual(routePockyMessage("langganan netflix"), {
    domain: "planning",
    intent: "recurring",
  });
  assert.deepEqual(routePockyMessage("kartu kredit gimana"), {
    domain: "planning",
    intent: "card",
  });
});

test("wealth intents: investments, net worth, exchange rates (ID/EN)", () => {
  assert.deepEqual(routePockyMessage("portfolio saham gue"), {
    domain: "wealth",
    intent: "investments",
  });
  assert.deepEqual(routePockyMessage("etf apa aja"), {
    domain: "wealth",
    intent: "investments",
  });
  assert.deepEqual(routePockyMessage("net worth sekarang"), {
    domain: "wealth",
    intent: "networth",
  });
  assert.deepEqual(routePockyMessage("kurs usd hari ini"), {
    domain: "wealth",
    intent: "rates",
  });
});

test("social and insight intents", () => {
  assert.deepEqual(routePockyMessage("split bill kemarin"), {
    domain: "social",
    intent: "splitbills",
  });
  assert.deepEqual(routePockyMessage("patungan makan"), {
    domain: "social",
    intent: "splitbills",
  });
  assert.deepEqual(routePockyMessage("laporan bulan ini"), {
    domain: "insight",
    intent: "reports",
  });
  assert.deepEqual(routePockyMessage("kelola tag"), {
    domain: "insight",
    intent: "tags",
  });
  assert.deepEqual(routePockyMessage("kalkulator simulasi"), {
    domain: "insight",
    intent: "utilities",
  });
});

test("help intents: guide and settings", () => {
  assert.deepEqual(routePockyMessage("bisa apa aja"), {
    domain: "help",
    intent: "guide",
  });
  assert.deepEqual(routePockyMessage("gimana cara pakai fitur"), {
    domain: "help",
    intent: "guide",
  });
  assert.deepEqual(routePockyMessage("ubah timezone"), {
    domain: "help",
    intent: "settings",
  });
  assert.deepEqual(routePockyMessage("ganti bahasa"), {
    domain: "help",
    intent: "settings",
  });
});

test("unmatched messages fall back to general/unknown", () => {
  assert.deepEqual(routePockyMessage("cuaca hari ini"), fallback);
  assert.deepEqual(routePockyMessage("asdf qwer"), fallback);
  assert.deepEqual(routePockyMessage(""), fallback);
  assert.deepEqual(routePockyMessage("🎉🎉"), fallback);
});

test("more specific patterns win over broader keywords", () => {
  // card beats due ("tagihan")
  assert.deepEqual(routePockyMessage("tagihan kartu kredit"), {
    domain: "planning",
    intent: "card",
  });
  // split bill beats debts ("utang")
  assert.deepEqual(routePockyMessage("utang teman gue"), {
    domain: "social",
    intent: "splitbills",
  });
  // balances beat exchange rates ("usd")
  assert.deepEqual(routePockyMessage("saldo usd gue"), {
    domain: "ledger",
    intent: "balances",
  });
  // tags beat transaction search ("transaksi")
  assert.deepEqual(routePockyMessage("tag transaksi"), {
    domain: "insight",
    intent: "tags",
  });
  // greeting never steals a financial question
  assert.deepEqual(routePockyMessage("halo pocky, saldo gue berapa"), {
    domain: "ledger",
    intent: "balances",
  });
});

test("a bare 'kartu' is not a credit-card intent", () => {
  // "kartu" alone hijacked debit/ATM questions; only credit-card phrasing
  // routes to planning/card.
  assert.deepEqual(routePockyMessage("kartu debit gimana"), fallback);
  assert.deepEqual(routePockyMessage("kartu atm"), fallback);
  assert.deepEqual(routePockyMessage("kartu kredit gimana"), {
    domain: "planning",
    intent: "card",
  });
  assert.deepEqual(routePockyMessage("tagihan kartu"), {
    domain: "planning",
    intent: "card",
  });
});
