import test from "node:test";
import assert from "node:assert/strict";

// Minimal browser shims: presence.ts only touches window.localStorage and
// window.dispatchEvent, and guards both for SSR.
const store = new Map();
globalThis.window = {
  localStorage: {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  },
  dispatchEvent: () => true,
};

const presence = await import("../src/lib/pocky/presence.ts");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

test("companion preference defaults on and persists the off switch", () => {
  store.clear();
  assert.equal(presence.getCompanionEnabled(), true);
  presence.setCompanionEnabled(false);
  assert.equal(presence.getCompanionEnabled(), false);
  presence.setCompanionEnabled(true);
  assert.equal(presence.getCompanionEnabled(), true);
});

test("santai bubble cooldown doubles only after two recorded dismissals", () => {
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    store.clear();
    assert.equal(presence.getPockyLevel(), "santai");

    // One dismissal: the base 3-day cooldown.
    presence.recordDismiss();
    presence.markBubbleShown("greet");
    now += 3 * DAY;
    assert.equal(presence.canShowBubble("greet"), true);

    // Two dismissals: the cooldown is doubled to 6 days.
    presence.recordDismiss();
    presence.markBubbleShown("greet");
    now += 3 * DAY;
    assert.equal(presence.canShowBubble("greet"), false);
    now += 3 * DAY;
    assert.equal(presence.canShowBubble("greet"), true);
  } finally {
    Date.now = realNow;
  }
});
