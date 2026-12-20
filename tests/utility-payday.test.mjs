import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCompletePaydayCycles,
  summarizePaydayCycles,
} from "../src/lib/utilities/payday.ts";

const occurrences = ["2026-01-01", "2026-01-31", "2026-03-02"];

test("buildCompletePaydayCycles keeps only fully observed cycles", () => {
  const cycles = buildCompletePaydayCycles(
    occurrences,
    "2025-12-20",
    "2026-02-10",
  );
  assert.equal(cycles.length, 1);
  assert.equal(cycles[0].paydayKey, "2026-01-01");
  assert.equal(cycles[0].nextPaydayKey, "2026-01-31");
  assert.equal(cycles[0].postDays, 7);
  assert.equal(cycles[0].preDays, 7);
});

test("buildCompletePaydayCycles drops a cycle whose post window is still running", () => {
  const cycles = buildCompletePaydayCycles(
    occurrences,
    "2025-12-20",
    "2026-01-05",
  );
  assert.equal(cycles.length, 0);
});

test("buildCompletePaydayCycles drops a cycle whose pre window starts before the data", () => {
  const cycles = buildCompletePaydayCycles(
    occurrences,
    "2026-01-25",
    "2026-02-10",
  );
  assert.equal(cycles.length, 0);
});

test("overlapping windows count each expense exactly once", () => {
  const cycles = buildCompletePaydayCycles(
    ["2026-01-01", "2026-01-10", "2026-01-19"],
    "2025-12-01",
    "2026-01-20",
  );
  assert.equal(cycles.length, 2);
  // Cycle 1: post Jan 1-7, pre Jan 3-9. Cycle 2: post Jan 10-16, pre Jan 12-18.
  const expenses = [
    { dateKey: "2026-01-05", amount: 70 }, // cycle 1 post
    { dateKey: "2026-01-08", amount: 80 }, // cycle 1 pre
    { dateKey: "2026-01-14", amount: 90 }, // cycle 2 post
    { dateKey: "2026-01-17", amount: 60 }, // cycle 2 pre
  ];
  const summary = summarizePaydayCycles(cycles, expenses);
  assert.equal(summary.postTotal, 160);
  assert.equal(summary.preTotal, 140);
  assert.equal(summary.postTotal + summary.preTotal, 300);
});

test("per-day averages divide by the days actually observed", () => {
  const cycles = [
    {
      paydayKey: "2026-01-01",
      nextPaydayKey: "2026-01-15",
      postStartKey: "2026-01-01",
      postEndKey: "2026-01-05",
      preStartKey: "2026-01-12",
      preEndKey: "2026-01-14",
      postDays: 5,
      preDays: 3,
    },
  ];
  const summary = summarizePaydayCycles(cycles, [
    { dateKey: "2026-01-03", amount: 250 },
    { dateKey: "2026-01-13", amount: 300 },
  ]);
  assert.equal(summary.postPerDay, 50); // 250 / 5, not / 7
  assert.equal(summary.prePerDay, 100); // 300 / 3, not / 7
  assert.equal(summary.multiplier, 0.5);
});

test("fewer than 3 valid cycles is flagged as not enough data", () => {
  const oneCycle = buildCompletePaydayCycles(
    ["2026-01-01", "2026-01-31", "2026-03-02"],
    "2025-12-20",
    "2026-02-10",
  );
  const one = summarizePaydayCycles(oneCycle, []);
  assert.equal(one.cycles, 1);
  assert.equal(one.enoughData, false);

  const threeCycles = buildCompletePaydayCycles(
    ["2026-01-01", "2026-01-31", "2026-03-02", "2026-04-01"],
    "2025-12-20",
    "2026-04-02",
  );
  const three = summarizePaydayCycles(threeCycles, []);
  assert.equal(three.cycles, 3);
  assert.equal(three.enoughData, true);
});
