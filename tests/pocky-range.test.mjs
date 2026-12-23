import test from "node:test";
import assert from "node:assert/strict";
import {
  hasExplicitRange,
  isComparisonOrAdvice,
  parseSpendingRange,
  previousCalendarRange,
} from "../src/lib/pocky/ai/range.ts";

const TODAY = "2026-12-18";

test("parses N months/weeks/days/years terakhir (ID), exactly N periods", () => {
  // Inclusive of today: "3 hari terakhir" is 3 days, not 4.
  assert.deepEqual(parseSpendingRange("pengeluaran 3 bulan terakhir", TODAY), {
    from: "2026-09-19",
    to: TODAY,
  });
  assert.deepEqual(parseSpendingRange("2 minggu terakhir", TODAY), {
    from: "2026-12-05",
    to: TODAY,
  });
  assert.deepEqual(parseSpendingRange("7 hari terakhir", TODAY), {
    from: "2026-12-12",
    to: TODAY,
  });
  assert.deepEqual(parseSpendingRange("1 tahun terakhir", TODAY), {
    from: "2025-12-19",
    to: TODAY,
  });
});

test("parses last/past N units and N units ago (EN), exactly N periods", () => {
  assert.deepEqual(parseSpendingRange("spending last 3 months", TODAY), {
    from: "2026-09-19",
    to: TODAY,
  });
  assert.deepEqual(parseSpendingRange("past 2 weeks", TODAY), {
    from: "2026-12-05",
    to: TODAY,
  });
  assert.deepEqual(parseSpendingRange("10 days ago", TODAY), {
    from: "2026-12-09",
    to: TODAY,
  });
});

test("parses fixed periods", () => {
  assert.deepEqual(parseSpendingRange("tahun lalu", TODAY), {
    from: "2025-01-01",
    to: "2025-12-31",
  });
  assert.deepEqual(parseSpendingRange("tahun ini", TODAY), {
    from: "2026-01-01",
    to: TODAY,
  });
  assert.deepEqual(parseSpendingRange("bulan lalu", TODAY), {
    from: "2026-11-01",
    to: "2026-11-30",
  });
  assert.deepEqual(parseSpendingRange("pengeluaran 2025", TODAY), {
    from: "2025-01-01",
    to: "2025-12-31",
  });
  assert.deepEqual(parseSpendingRange("spending 2026", TODAY), {
    from: "2026-01-01",
    to: TODAY,
  });
});

test("clamps ranges to the tool's 366-day cap", () => {
  const range = parseSpendingRange("24 bulan terakhir", TODAY);
  assert.ok(range);
  assert.equal(range.to, TODAY);
  assert.ok(range.from >= "2025-12-17", range.from);
});

test("month-end still yields exactly one month (31 Mar -> 1 Mar..31 Mar)", () => {
  assert.deepEqual(parseSpendingRange("1 bulan terakhir", "2026-03-31"), {
    from: "2026-03-01",
    to: "2026-03-31",
  });
});

test("hasExplicitRange recognizes periods parseSpendingRange may not parse", () => {
  for (const text of [
    "kemarin",
    "minggu lalu",
    "tahun lalu",
    "bulan lalu",
    "januari",
    "sejak 2025",
    "3 bulan terakhir",
    "last 2 weeks",
    "10 days ago",
    "pengeluaran 2025",
    "spending between january and march",
  ]) {
    assert.equal(hasExplicitRange(text), true, text);
  }
  for (const text of [
    "",
    "berapa pengeluaran gue",
    "bulan ini habis berapa",
    "saldo gue berapa",
    "halo pocky",
  ]) {
    assert.equal(hasExplicitRange(text), false, text);
  }
});

test("previousCalendarRange compares the same calendar span", () => {
  // Month-to-date: same days of the previous month, not a day-count window.
  assert.deepEqual(
    previousCalendarRange({ from: "2026-06-01", to: "2026-06-15" }),
    { from: "2026-05-01", to: "2026-05-15" },
  );
  // Full month: the whole previous month.
  assert.deepEqual(
    previousCalendarRange({ from: "2026-05-01", to: "2026-05-31" }),
    { from: "2026-04-01", to: "2026-04-30" },
  );
  // Year-to-date: the same span last year.
  assert.deepEqual(
    previousCalendarRange({ from: "2026-01-01", to: "2026-12-18" }),
    { from: "2025-01-01", to: "2025-12-18" },
  );
  // Anything else: the same span one month earlier.
  assert.deepEqual(
    previousCalendarRange({ from: "2026-06-10", to: "2026-06-20" }),
    { from: "2026-05-10", to: "2026-05-20" },
  );
  // Month-end clamping never produces an invalid date.
  assert.deepEqual(
    previousCalendarRange({ from: "2026-03-01", to: "2026-03-31" }),
    { from: "2026-02-01", to: "2026-02-28" },
  );
  // Leap year: March compares against the 29-day February.
  assert.deepEqual(
    previousCalendarRange({ from: "2028-03-01", to: "2028-03-31" }),
    { from: "2028-02-01", to: "2028-02-29" },
  );
  // January compares against December of the previous year.
  assert.deepEqual(
    previousCalendarRange({ from: "2026-01-01", to: "2026-01-31" }),
    { from: "2025-12-01", to: "2025-12-31" },
  );
  // Invalid or reversed ranges are rejected instead of collapsed.
  assert.equal(previousCalendarRange({ from: "2026-06-20", to: "2026-06-10" }), null);
  assert.equal(previousCalendarRange({ from: "kemarin", to: "hari ini" }), null);
});

test("returns null when no range is named", () => {
  assert.equal(parseSpendingRange("berapa pengeluaran gue", TODAY), null);
  assert.equal(parseSpendingRange("saldo gue berapa", TODAY), null);
  assert.equal(parseSpendingRange("", TODAY), null);
});

test("ignores future years and invalid counts", () => {
  assert.equal(parseSpendingRange("2027", TODAY), null);
  assert.equal(parseSpendingRange("0 bulan terakhir", TODAY), null);
});

test("invalid today falls back to null instead of crashing", () => {
  assert.equal(parseSpendingRange("3 bulan terakhir", "kemarin"), null);
});

test("comparison or advice requests are flagged for the judgment path", () => {
  assert.equal(
    isComparisonOrAdvice(
      "bandingkan pengeluaran gue bulan ini vs bulan lalu dan kasih 5 saran penghematan",
    ),
    true,
  );
  assert.equal(isComparisonOrAdvice("compare my spending this month to last month"), true);
  assert.equal(isComparisonOrAdvice("kasih tips hemat dong"), true);
  assert.equal(isComparisonOrAdvice("pengeluaran bulan ini naik kenapa"), true);
  // Plain single-period questions stay on the deterministic template.
  assert.equal(isComparisonOrAdvice("berapa pengeluaran gue bulan ini"), false);
  assert.equal(isComparisonOrAdvice("3 bulan terakhir"), false);
  assert.equal(isComparisonOrAdvice(""), false);
});
