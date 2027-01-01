import test from "node:test";
import assert from "node:assert/strict";
import { buildPockyExplanation } from "../src/lib/pocky/mood-reason.ts";

const clean = {
  overdueCount: 0,
  dueTomorrowCount: 0,
  overBudgets: [],
  nearBudgets: [],
  goalHalf: [],
  goalDone: [],
};
const overdue = { ...clean, overdueCount: 2 };
const overBudget = { ...clean, overBudgets: ["Groceries"] };

const explain = (signals, override) =>
  buildPockyExplanation({ signals, pathname: "/dashboard", isNight: false, override });

test("overdue bills keep the alarm reason over a react reaction", () => {
  const e = explain(overdue, { mood: "happy", source: "react" });
  assert.equal(e.mood, "alarm");
  assert.equal(e.tier, "alarm");
});

test("overdue bills keep the alarm reason over a wave", () => {
  const e = explain(overdue, { mood: "dance", source: "wave" });
  assert.equal(e.mood, "alarm");
  assert.equal(e.tier, "alarm");
});

test("overdue bills keep the alarm reason over idle-sleepy", () => {
  const e = explain(overdue, { mood: "sleepy", source: "idle-sleepy" });
  assert.equal(e.mood, "alarm");
  assert.equal(e.tier, "alarm");
});

test("an over-limit budget keeps the worried reason over a celebrate", () => {
  const e = explain(overBudget, { mood: "celebrate", source: "react" });
  assert.equal(e.mood, "worried");
  assert.equal(e.tier, "worried");
});

test("the signal bubble itself may still speak its own mood", () => {
  const e = explain(overdue, { mood: "celebrate", source: "signal" });
  assert.equal(e.mood, "celebrate");
  assert.equal(e.tier, "success");
});

test("without signal pressure a react reaction explains as success", () => {
  const e = explain(clean, { mood: "happy", source: "react" });
  assert.equal(e.mood, "happy");
  assert.equal(e.tier, "success");
});

test("a manual override still wins over signal pressure", () => {
  const e = explain(overdue, { mood: "dance", source: "manual" });
  assert.equal(e.mood, "dance");
  assert.equal(e.tier, "manual");
});

test("a halfway goal leaves the base mood idle", () => {
  const e = explain({ ...clean, goalHalf: ["Emergency fund"] });
  assert.equal(e.mood, "idle");
  assert.equal(e.tier, "proud-half");
});

test("a completed goal leaves the base mood idle", () => {
  const e = explain({ ...clean, goalDone: ["New laptop"] });
  assert.equal(e.mood, "idle");
  assert.equal(e.tier, "proud-done");
});

test("a goal signal can still briefly override idle with a celebration", () => {
  const e = explain({ ...clean, goalHalf: ["Emergency fund"] }, {
    mood: "proud",
    source: "signal",
  });
  assert.equal(e.mood, "proud");
  assert.equal(e.tier, "proud-half");
});
