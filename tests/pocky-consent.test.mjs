import test from "node:test";
import assert from "node:assert/strict";
import { decidePockyConsent } from "../src/lib/pocky/consent.ts";

test("server consent wins over a stale local mirror", () => {
  assert.equal(
    decidePockyConsent({ serverConsented: true, localConsented: false }),
    "consented",
  );
  assert.equal(
    decidePockyConsent({ serverConsented: true, localConsented: true }),
    "consented",
  );
});

test("a legacy local consent is migrated when the server has none", () => {
  assert.equal(
    decidePockyConsent({ serverConsented: false, localConsented: true }),
    "migrate",
  );
});

test("no consent anywhere shows the consent card", () => {
  assert.equal(
    decidePockyConsent({ serverConsented: false, localConsented: false }),
    "prompt",
  );
});

test("a successful migration proceeds", () => {
  assert.equal(
    decidePockyConsent({
      serverConsented: false,
      localConsented: true,
      migration: "succeeded",
    }),
    "consented",
  );
});

test("a failed migration shows the consent card again (never silently proceeds)", () => {
  assert.equal(
    decidePockyConsent({
      serverConsented: false,
      localConsented: true,
      migration: "failed",
    }),
    "prompt",
  );
});

test("a migration outcome never overrides the server or invents local consent", () => {
  assert.equal(
    decidePockyConsent({
      serverConsented: true,
      localConsented: false,
      migration: "failed",
    }),
    "consented",
  );
  assert.equal(
    decidePockyConsent({
      serverConsented: false,
      localConsented: false,
      migration: "succeeded",
    }),
    "prompt",
  );
});
