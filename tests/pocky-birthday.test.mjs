import test from "node:test";
import assert from "node:assert/strict";
import { isLeapYear, isPockyBirthday } from "../src/lib/pocky/birthday.ts";

test("matches the same month and day in any year", () => {
  assert.equal(isPockyBirthday("1995-08-17", "2026-08-17"), true);
  assert.equal(isPockyBirthday("1995-08-17", "2027-08-17"), true);
});

test("does not match another day", () => {
  assert.equal(isPockyBirthday("1995-08-17", "2026-08-18"), false);
  assert.equal(isPockyBirthday("1995-08-17", "2026-07-17"), false);
});

test("Feb 29 is celebrated on Feb 28 in non-leap years", () => {
  assert.equal(isPockyBirthday("2000-02-29", "2024-02-29"), true);
  assert.equal(isPockyBirthday("2000-02-29", "2026-02-28"), true);
  assert.equal(isPockyBirthday("2000-02-29", "2026-03-01"), false);
});

test("unset or invalid dates never match", () => {
  assert.equal(isPockyBirthday(null, "2026-08-17"), false);
  assert.equal(isPockyBirthday(undefined, "2026-08-17"), false);
  assert.equal(isPockyBirthday("", "2026-08-17"), false);
  assert.equal(isPockyBirthday("17-08-1995", "2026-08-17"), false);
  assert.equal(isPockyBirthday("1995-02-30", "2026-02-28"), false);
  assert.equal(isPockyBirthday("1995-08-17", "not-a-date"), false);
});

test("leap year rule", () => {
  assert.equal(isLeapYear(2024), true);
  assert.equal(isLeapYear(2026), false);
  assert.equal(isLeapYear(2000), true);
  assert.equal(isLeapYear(1900), false);
});
