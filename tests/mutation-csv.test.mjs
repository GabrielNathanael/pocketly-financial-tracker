import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeMutationCsv,
  findBalanceChainBreaks,
  hasTransferHint,
  parseMutationAmount,
  parseMutationCsv,
  parseMutationDate,
} from "../src/lib/import/mutation-csv.ts";

test("parses a semicolon export with a signed mutasi column", () => {
  const text = [
    "Mutasi Rekening Tabungan",
    "Tanggal;Keterangan;Mutasi;Saldo",
    "01/12/2026;Gaji Bulanan;15.000.000,00;15.000.000,00",
    "02/12/2026;QRIS Indomaret;-250.000,00;14.750.000,00",
    "03/12/2026;TRSF BI-FAST ke 1234567890 Mandiri;-1.000.000,00;13.750.000,00",
  ].join("\n");
  const { rows, brokenBalanceRowIndexes } = parseMutationCsv(text, 0);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => [r.date, r.amount, r.rawDirection]), [
    ["2026-12-01", 15000000, "in"],
    ["2026-12-02", 250000, "out"],
    ["2026-12-03", 1000000, "out"],
  ]);
  assert.equal(rows[2].transferHint, true);
  assert.equal(rows[1].transferHint, false);
  assert.deepEqual(brokenBalanceRowIndexes, []);
});

test("parses a comma export with separate debit/credit columns and quoted commas", () => {
  const text = [
    "Date,Description,Debit,Credit,Balance,Reference",
    '2026-12-01,"Salary, PT Maju",,5000.00,15000.00,REF1',
    '2026-12-02,"Coffee, Kopi Kenangan",25.50,,14974.50,REF2',
  ].join("\n");
  const { rows } = parseMutationCsv(text, 2);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].description, "Salary, PT Maju");
  assert.equal(rows[0].rawDirection, "in");
  assert.equal(rows[0].reference, "REF1");
  assert.equal(rows[1].rawDirection, "out");
  assert.equal(rows[1].amount, 25.5);
});

test("analysis skips preamble rows and suggests the header row", () => {
  const text = "Bank Example\nAccount: 1234\nTanggal;Uraian;Kredit;Debit;Saldo Akhir\n31/12/2026;Setoran awal;100000;;100000\n";
  const analysis = analyzeMutationCsv(text);
  assert.equal(analysis.headerRowIndex, 2);
  assert.equal(analysis.complete, true);
  assert.equal(analysis.suggestedMapping.credit, 2);
  assert.equal(analysis.suggestedMapping.debit, 3);
  assert.equal(analysis.suggestedMapping.balance, 4);
});

test("amount parser handles ID and EN groupings", () => {
  assert.equal(parseMutationAmount("1.500.000,00", 0), 1500000);
  assert.equal(parseMutationAmount("1,500,000.00", 2), 1500000);
  assert.equal(parseMutationAmount("1.500", 0), 1500);
  assert.equal(parseMutationAmount("1,500", 0), 1500);
  assert.equal(parseMutationAmount("1.50", 2), 1.5);
  assert.equal(parseMutationAmount("(2.500,00)", 0), -2500);
  assert.equal(parseMutationAmount("Rp75.000,00", 0), 75000);
  assert.equal(parseMutationAmount("100.00DR", 2), -100);
  assert.equal(parseMutationAmount("100.00CR", 2), 100);
  assert.equal(parseMutationAmount("bukan angka", 2), null);
  assert.equal(parseMutationAmount("", 2), null);
});

test("date parser handles numeric and named months and rejects impossible dates", () => {
  assert.equal(parseMutationDate("31/12/2026"), "2026-12-31");
  assert.equal(parseMutationDate("2026-12-31"), "2026-12-31");
  assert.equal(parseMutationDate("31-12-2026 10:15"), "2026-12-31");
  assert.equal(parseMutationDate("31 Des 2026"), "2026-12-31");
  assert.equal(parseMutationDate("31 Dec 2026"), "2026-12-31");
  assert.equal(parseMutationDate("12/31/2026"), "2026-12-31");
  assert.equal(parseMutationDate("31/02/2026"), null);
});

test("transfer hint matches bank abbreviations without matching QRIS rows", () => {
  assert.equal(hasTransferHint("TRSF BI-FAST KE 123 Mandiri"), true);
  assert.equal(hasTransferHint("TRANSFER KE BUDI"), true);
  assert.equal(hasTransferHint("Pindah dana ke rekening lain"), true);
  assert.equal(hasTransferHint("QRIS INDOMARET JAKARTA"), false);
  assert.equal(hasTransferHint("Gaji bulanan"), false);
});

test("balance chain breaks are reported for the better ordering", () => {
  const rows = [
    { rowIndex: 1, date: "2026-12-01", description: "A", amount: 1000, rawDirection: "in", balanceAfter: 1000, transferHint: false, duplicateInFile: false },
    { rowIndex: 2, date: "2026-12-02", description: "B", amount: 100, rawDirection: "out", balanceAfter: 800, transferHint: false, duplicateInFile: false },
  ];
  assert.deepEqual(findBalanceChainBreaks(rows, 0), [2]);
});

test("rows with unreadable dates are skipped with a reason", () => {
  const text = "Tanggal;Keterangan;Mutasi\nbukan-tanggal;Apa;1000\n01/12/2026;Ok;1000\n";
  const { rows, skipped } = parseMutationCsv(text, 0);
  assert.equal(rows.length, 1);
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].reason, "unreadable-date");
});
