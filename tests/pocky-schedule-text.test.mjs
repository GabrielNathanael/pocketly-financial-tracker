import test from "node:test";
import assert from "node:assert/strict";
import {
  extractRecurringInterval,
  extractStartDate,
} from "../src/lib/pocky/ai/schedule-text.ts";

test("the recurring interval is read from tiap/setiap/every", () => {
  assert.deepEqual(extractRecurringInterval("netflix 100rb tiap 2 minggu"), {
    frequency: "weekly",
    intervalCount: 2,
    word: "tiap 2 minggu",
  });
  assert.deepEqual(extractRecurringInterval("tiap bulan"), {
    frequency: "monthly",
    intervalCount: 1,
    word: "tiap bulan",
  });
  assert.deepEqual(extractRecurringInterval("every 3 months"), {
    frequency: "monthly",
    intervalCount: 3,
    word: "every 3 months",
  });
  // A unit without "tiap/every" is a name word, not an interval.
  assert.equal(extractRecurringInterval("netflix 100rb"), null);
  // Out-of-range counts are refused, never clamped silently.
  assert.equal(extractRecurringInterval("tiap 0 minggu"), null);
  assert.equal(extractRecurringInterval("tiap 99 bulan"), null);
});

test("the start date is read when named", () => {
  assert.deepEqual(extractStartDate("mulai besok", "2026-12-23"), {
    date: "2026-12-24",
    word: "besok",
  });
  // A day of month already passed rolls to the next month.
  assert.deepEqual(extractStartDate("mulai tanggal 5", "2026-12-23"), {
    date: "2027-01-05",
    word: "tanggal 5",
  });
  assert.deepEqual(extractStartDate("tanggal 25", "2026-12-23"), {
    date: "2026-12-25",
    word: "tanggal 25",
  });
  assert.deepEqual(extractStartDate("mulai 5 januari", "2026-12-23"), {
    date: "2027-01-05",
    word: "5 januari",
  });
  assert.deepEqual(extractStartDate("mulai 5 januari 2028", "2026-12-23"), {
    date: "2028-01-05",
    word: "5 januari 2028",
  });
  assert.deepEqual(extractStartDate("lusa", "2026-12-31"), {
    date: "2027-01-02",
    word: "lusa",
  });
  assert.equal(extractStartDate("netflix 100rb", "2026-12-23"), null);
  assert.equal(extractStartDate("besok", "not-a-date"), null);
});
