import test from "node:test";
import assert from "node:assert/strict";
import {
  POCKY_STEERING_PICKUP_MAX,
  POCKY_STEERING_RESTORE_MAX,
  POCKY_STEERING_TEXT_MAX,
  addTrayItem,
  attachTrayIds,
  beginTrayFlush,
  consumeTrayEvent,
  decideTraySend,
  editTrayItem,
  finishTrayFlush,
  markTraySteered,
  mergeRestoredTrayItems,
  normalizeSteeringContent,
  parseSteeringRow,
  partitionPendingSteering,
  planSteeringPickup,
  removeTrayItem,
  restoredTrayLocalId,
  steeringPromptBlock,
  steeringUserParts,
  trayItem,
} from "../src/lib/pocky/ai/steering.ts";
import { runPockyAgentLoop } from "../src/lib/pocky/ai/agent-loop.ts";
import {
  formatPockySseEvent,
  parsePockySseLine,
  POCKY_STREAM_DONE,
} from "../src/lib/pocky/stream.ts";

// ---------------------------------------------------------------------------
// Content validation and row parsing
// ---------------------------------------------------------------------------

test("steering content is trimmed, non-empty and capped at the message limit", () => {
  assert.equal(normalizeSteeringContent("  belanja dulu ya  "), "belanja dulu ya");
  assert.equal(normalizeSteeringContent(""), null);
  assert.equal(normalizeSteeringContent("   \n\t "), null);
  assert.equal(normalizeSteeringContent(42), null);
  assert.equal(normalizeSteeringContent(undefined), null);

  const exact = "x".repeat(POCKY_STEERING_TEXT_MAX);
  assert.equal(normalizeSteeringContent(exact), exact);
  assert.equal(normalizeSteeringContent(`${exact}y`), null);
});

test("steering rows are shape-gated before use", () => {
  const row = parseSteeringRow({
    id: "s-1",
    message_id: "m-1",
    content: "fokus ke budget",
    created_at: "2026-01-01T00:00:00.000Z",
    consumed_at: null,
  });
  assert.deepEqual(row, {
    id: "s-1",
    messageId: "m-1",
    content: "fokus ke budget",
    createdAt: "2026-01-01T00:00:00.000Z",
    consumedAt: null,
  });
  assert.equal(parseSteeringRow(null), null);
  assert.equal(parseSteeringRow({ id: "s-1", content: "  " }), null);
  assert.equal(parseSteeringRow({ id: "", content: "x", created_at: "now" }), null);
  assert.equal(parseSteeringRow({ id: "s-1", content: "x" }), null);
});

// ---------------------------------------------------------------------------
// Pickup planning: between rounds only, oldest first, cap 3
// ---------------------------------------------------------------------------

function steeringRow(id, createdAt, extra = {}) {
  return {
    id,
    messageId: null,
    content: `text ${id}`,
    createdAt,
    consumedAt: null,
    ...extra,
  };
}

test("no model round remains: nothing is planned, rows stay untouched", () => {
  const rows = [steeringRow("a", "2026-01-01T00:00:01.000Z")];
  assert.deepEqual(planSteeringPickup({ rows, roundsRemaining: 0 }), []);
  assert.deepEqual(planSteeringPickup({ rows, roundsRemaining: -1 }), []);
  // A single round IS a round: the text may still change it.
  assert.equal(planSteeringPickup({ rows, roundsRemaining: 1 }).length, 1);
});

test("pickup takes unconsumed rows oldest first and caps at 3", () => {
  const rows = [
    steeringRow("new", "2026-01-01T00:00:05.000Z"),
    steeringRow("old", "2026-01-01T00:00:01.000Z"),
    steeringRow("done", "2026-01-01T00:00:00.000Z", {
      consumedAt: "2026-01-01T00:00:02.000Z",
    }),
    steeringRow("mid", "2026-01-01T00:00:03.000Z"),
    steeringRow("late", "2026-01-01T00:00:09.000Z"),
  ];
  const picked = planSteeringPickup({ rows, roundsRemaining: 2 });
  assert.deepEqual(
    picked.map((row) => row.id),
    ["old", "mid", "new"],
  );
  assert.equal(picked.length, POCKY_STEERING_PICKUP_MAX);
  // The input is not reordered.
  assert.equal(rows[0].id, "new");
});

test("pickup honours a custom cap and the running-turn window", () => {
  const rows = [
    steeringRow("before", "2026-01-01T00:00:00.000Z"),
    steeringRow("during", "2026-01-01T00:00:10.000Z"),
  ];
  assert.deepEqual(
    planSteeringPickup({
      rows,
      roundsRemaining: 1,
      since: "2026-01-01T00:00:05.000Z",
    }).map((row) => row.id),
    ["during"],
  );
  assert.equal(planSteeringPickup({ rows, roundsRemaining: 1, cap: 1 }).length, 1);
  assert.equal(planSteeringPickup({ rows, roundsRemaining: 1, cap: 0 }).length, 1);
});

// ---------------------------------------------------------------------------
// Prompt / contents shaping
// ---------------------------------------------------------------------------

test("steering content parts keep order and the normal message cap", () => {
  assert.deepEqual(steeringUserParts(["satu", "dua"]), [
    { text: "satu" },
    { text: "dua" },
  ]);
  assert.deepEqual(steeringUserParts(["", "   ", "ok"]), [{ text: "ok" }]);
  const long = "y".repeat(POCKY_STEERING_TEXT_MAX + 50);
  const parts = steeringUserParts([long]);
  assert.equal(parts.length, 1);
  assert.equal(parts[0].text.length, POCKY_STEERING_TEXT_MAX);
});

test("legacy prompt block lists steering lines in order, empty when none", () => {
  assert.equal(steeringPromptBlock([]), "");
  assert.equal(steeringPromptBlock(["  ", ""]), "");
  const block = steeringPromptBlock(["pakai akun BCA", "jangan sebut nominal"]);
  const first = block.indexOf("pakai akun BCA");
  const second = block.indexOf("jangan sebut nominal");
  assert.ok(first >= 0);
  assert.ok(second > first);
  assert.match(block, /^\n\n/);
});

// ---------------------------------------------------------------------------
// Agent loop pickup: between rounds only, never a round of its own
// ---------------------------------------------------------------------------

function fakeCaller(responses) {
  const calls = [];
  const callModel = async (args) => {
    calls.push(args);
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    return typeof next === "function" ? next(calls.length, args) : next;
  };
  return { callModel, calls };
}

test("steering is injected into the next round of a running loop", async () => {
  const { callModel, calls } = fakeCaller([
    (round) =>
      round === 1
        ? { text: "", functionCalls: [{ name: "getAccountBalances", args: {} }] }
        : { text: "Oke, fokus ke BCA.", functionCalls: [] },
  ]);
  let pickups = 0;
  const outcome = await runPockyAgentLoop({
    prompt: "saldo gue",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: true, data: { IDR: 100000 } }),
    isToolOffered: () => true,
    pickupSteering: async () => {
      pickups += 1;
      return [{ text: "fokus ke BCA aja" }];
    },
  });
  assert.equal(calls.length, 2);
  assert.equal(pickups, 1); // only before the second round
  // The steering text rides in the same user turn as the function response.
  const second = calls[1].contents;
  assert.equal(second[second.length - 1].role, "user");
  const parts = second[second.length - 1].parts;
  assert.equal(parts[0].functionResponse.name, "getAccountBalances");
  assert.deepEqual(parts[parts.length - 1], { text: "fokus ke BCA aja" });
  assert.equal(outcome.text, "Oke, fokus ke BCA.");
});

test("no steering poll when the first round is the answer", async () => {
  const { callModel, calls } = fakeCaller([
    { text: "Halo!", functionCalls: [] },
  ]);
  let pickups = 0;
  await runPockyAgentLoop({
    prompt: "halo",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => true,
    pickupSteering: async () => {
      pickups += 1;
      return [{ text: "never" }];
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(pickups, 0);
});

test("no steering poll when the budget has no round left", async () => {
  const { callModel, calls } = fakeCaller([
    () => ({ text: "", functionCalls: [{ name: "getDueItems", args: {} }] }),
  ]);
  let pickups = 0;
  await runPockyAgentLoop({
    prompt: "tagihan",
    budget: 1,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => true,
    pickupSteering: async () => {
      pickups += 1;
      return [{ text: "never" }];
    },
  });
  assert.equal(calls.length, 1);
  assert.equal(pickups, 0);
});

test("an empty steering pickup leaves the round unchanged", async () => {
  const { callModel, calls } = fakeCaller([
    (round) =>
      round === 1
        ? { text: "", functionCalls: [{ name: "getDueItems", args: {} }] }
        : { text: "Selesai.", functionCalls: [] },
  ]);
  await runPockyAgentLoop({
    prompt: "tagihan",
    budget: 3,
    callModel,
    executeTool: async () => ({ ok: true }),
    isToolOffered: () => true,
    pickupSteering: async () => [],
  });
  const second = calls[1].contents;
  const last = second[second.length - 1];
  assert.equal(last.role, "user");
  assert.equal(last.parts.length, 1); // only the function response
  assert.equal(last.parts[0].functionResponse.name, "getDueItems");
});

// ---------------------------------------------------------------------------
// Client tray: ordering, consumption by event, edit/delete, flush
// ---------------------------------------------------------------------------

function trayEntry(localId, extra = {}) {
  return {
    localId,
    content: `text ${localId}`,
    mode: "queue",
    steeringId: null,
    messageId: null,
    status: "pending",
    ...extra,
  };
}

test("tray keeps FIFO order for steer and queue items", () => {
  let tray = [];
  tray = addTrayItem(tray, trayItem({ localId: "a", content: "steer", mode: "steer" }));
  tray = addTrayItem(tray, trayItem({ localId: "b", content: "queue", mode: "queue" }));
  tray = addTrayItem(tray, trayEntry("c"));
  assert.deepEqual(tray.map((item) => item.localId), ["a", "b", "c"]);
  assert.deepEqual(tray.map((item) => item.mode), ["steer", "queue", "queue"]);
  assert.equal(tray[0].status, "pending");
  assert.equal(tray[0].steeringId, null);
});

test("server ids attach to the matching item only", () => {
  const tray = [trayEntry("a"), trayEntry("b")];
  const next = attachTrayIds(tray, "b", { steeringId: "s-b", messageId: "m-b" });
  assert.equal(next[0].steeringId, null);
  assert.equal(next[1].steeringId, "s-b");
  assert.equal(next[1].messageId, "m-b");
  // An item already consumed by its event is gone: attaching is a no-op.
  assert.deepEqual(attachTrayIds([], "b", { steeringId: "s-b" }), []);
});

test("a steer event removes its item by steering id, message id as fallback", () => {
  const tray = [
    trayEntry("a", { mode: "steer", steeringId: "s-a", messageId: "m-a" }),
    trayEntry("b", { mode: "steer", steeringId: "s-b" }),
  ];
  const bySteering = consumeTrayEvent(tray, { id: "s-b" });
  assert.equal(bySteering.delivered.localId, "b");
  assert.deepEqual(bySteering.tray.map((item) => item.localId), ["a"]);

  const byMessage = consumeTrayEvent(tray, { id: "unknown", messageId: "m-a" });
  assert.equal(byMessage.delivered.localId, "a");
  assert.equal(byMessage.delivered.messageId, "m-a");

  // Unknown or already delivered events never match twice.
  const again = consumeTrayEvent(bySteering.tray, { id: "s-b" });
  assert.equal(again.delivered, null);
  assert.deepEqual(again.tray.map((item) => item.localId), ["a"]);
});

test("tray items can be edited and deleted in place", () => {
  const tray = [trayEntry("a"), trayEntry("b")];
  const edited = editTrayItem(tray, "a", "teks baru");
  assert.equal(edited[0].content, "teks baru");
  assert.equal(edited[1].content, "text b");
  // The input is not mutated.
  assert.equal(tray[0].content, "text a");
  assert.deepEqual(removeTrayItem(edited, "a").map((item) => item.localId), ["b"]);
});

test("a queued composer item steers later: badge switches, ids attach, one delivery", () => {
  // The composer queues while a turn runs: a local item with no steering row.
  let tray = [];
  tray = addTrayItem(tray, trayItem({ localId: "a", content: "fokus BCA", mode: "queue" }));
  tray = addTrayItem(tray, trayItem({ localId: "b", content: "lanjut", mode: "queue" }));
  assert.deepEqual(tray.map((item) => item.steeringId), [null, null]);

  // The tray Steer action on the second item stores its row and flips it.
  tray = markTraySteered(tray, "b", "s-b");
  assert.equal(tray[0].mode, "queue");
  assert.equal(tray[0].steeringId, null);
  assert.equal(tray[1].mode, "steer");
  assert.equal(tray[1].steeringId, "s-b");
  assert.equal(tray[1].status, "pending");
  // FIFO order is never changed by the mode switch.
  assert.deepEqual(tray.map((item) => item.localId), ["a", "b"]);

  // The running round injects it: the item leaves the tray exactly once.
  const consumed = consumeTrayEvent(tray, { id: "s-b", messageId: "m-b" });
  assert.equal(consumed.delivered.localId, "b");
  assert.equal(consumed.delivered.messageId, "m-b");
  assert.deepEqual(consumed.tray.map((item) => item.localId), ["a"]);

  // No double send: the same event again is a no-op, and the flush takes the
  // older queue item only, once.
  assert.equal(consumeTrayEvent(consumed.tray, { id: "s-b" }).delivered, null);
  const flush = beginTrayFlush(consumed.tray);
  assert.equal(flush.next.localId, "a");
  assert.equal(beginTrayFlush(flush.tray).next, null);
});

test("markTraySteered only touches the matching item and never a sending one", () => {
  const tray = [trayEntry("a"), trayEntry("b", { status: "sending" })];
  const marked = markTraySteered(tray, "b", "s-b");
  assert.deepEqual(marked, tray);
  assert.deepEqual(markTraySteered(tray, "missing", "s-x"), tray);
  const first = markTraySteered(tray, "a", "s-a");
  assert.equal(first[0].mode, "steer");
  assert.equal(first[1].mode, "queue");
});

test("the flush takes the head only, in order, once", () => {
  let tray = [trayEntry("a"), trayEntry("b")];
  const first = beginTrayFlush(tray);
  assert.equal(first.next.localId, "a");
  assert.equal(first.tray[0].status, "sending");
  tray = first.tray;

  // A second flush while the first is in flight takes nothing.
  const blocked = beginTrayFlush(tray);
  assert.equal(blocked.next, null);
  assert.deepEqual(blocked.tray, tray);

  // Sent: the head leaves, the next one becomes eligible.
  tray = finishTrayFlush(tray, "a", "sent");
  const second = beginTrayFlush(tray);
  assert.equal(second.next.localId, "b");
});

test("no double send when an item is consumed and then flushed", () => {
  let tray = [trayEntry("a", { mode: "steer", steeringId: "s-a" })];
  const begun = beginTrayFlush(tray);
  assert.equal(begun.next.localId, "a");
  tray = begun.tray;

  // The steer event arrives while the flush is settling: the item is gone.
  const consumed = consumeTrayEvent(tray, { id: "s-a" });
  assert.equal(consumed.delivered.localId, "a");
  tray = consumed.tray;

  // The flush settling "sent" afterwards is a no-op, and nothing is left.
  tray = finishTrayFlush(tray, "a", "sent");
  assert.deepEqual(tray, []);
  assert.equal(beginTrayFlush(tray).next, null);
});

test("after an abort the leftover tray flushes oldest first; a failed send stays", () => {
  // Stop never clears the tray: both items are still there, untouched.
  let tray = [trayEntry("a"), trayEntry("b")];
  const first = beginTrayFlush(tray);
  tray = first.tray;
  assert.equal(first.next.localId, "a");

  // The send failed: it returns to its FIFO position, marked failed, and
  // blocks the head so it is never retried behind the user's back.
  tray = finishTrayFlush(tray, "a", "failed");
  assert.equal(tray[0].localId, "a");
  assert.equal(tray[0].status, "failed");
  assert.equal(tray[0].steeringId, null);
  assert.equal(beginTrayFlush(tray).next, null);

  // The user retries it (send now) and it succeeds: the next item follows.
  tray = finishTrayFlush(tray, "a", "sent");
  const next = beginTrayFlush(tray);
  assert.equal(next.next.localId, "b");
});

test("an unresolved steering row keeps its ids so a retry re-checks it", () => {
  const tray = finishTrayFlush(
    [trayEntry("a", { mode: "steer", steeringId: "s-a", messageId: null })],
    "a",
    "unresolved",
  );
  assert.equal(tray[0].status, "failed");
  assert.equal(tray[0].steeringId, "s-a");
  // A plain send failure clears them: its row was already deleted.
  const sent = finishTrayFlush(tray, "a", "failed");
  assert.equal(sent[0].steeringId, null);
});

// ---------------------------------------------------------------------------
// Durable tray: restore after reload, stale rows, send reconciliation
// ---------------------------------------------------------------------------

function pendingRow(id, createdAt, extra = {}) {
  return {
    id,
    messageId: null,
    content: `text ${id}`,
    createdAt,
    consumedAt: null,
    ...extra,
  };
}

test("restored rows merge after the tray, oldest first, deduped by steering id", () => {
  const tray = [trayEntry("a", { mode: "steer", steeringId: "s-2" })];
  const rows = [
    pendingRow("s-3", "2026-01-01T00:00:03.000Z"),
    pendingRow("s-1", "2026-01-01T00:00:01.000Z"),
    pendingRow("s-2", "2026-01-01T00:00:02.000Z"),
  ];
  const merged = mergeRestoredTrayItems(tray, rows);
  assert.deepEqual(merged.map((item) => item.localId), [
    "a",
    restoredTrayLocalId("s-1"),
    restoredTrayLocalId("s-3"),
  ]);
  assert.equal(merged[1].mode, "steer");
  assert.equal(merged[1].steeringId, "s-1");
  assert.equal(merged[1].status, "pending");
  assert.equal(merged[1].restored, true);
  // The existing item is untouched (no second copy of s-2).
  assert.equal(merged[0].steeringId, "s-2");

  // Loading again changes nothing.
  assert.deepEqual(mergeRestoredTrayItems(merged, rows), merged);
});

test("a restored row never duplicates a steer item whose row is still in flight", () => {
  // The tray item was added before its steering row id came back.
  const tray = [trayEntry("a", { mode: "steer", content: "fokus BCA" })];
  const rows = [pendingRow("s-1", "2026-01-01T00:00:01.000Z", { content: "fokus BCA" })];
  assert.deepEqual(mergeRestoredTrayItems(tray, rows), tray);
  // A different text still restores.
  assert.equal(
    mergeRestoredTrayItems(tray, [pendingRow("s-2", "2026-01-01T00:00:02.000Z")]).length,
    2,
  );
});

test("restore drops rows older than 24h and caps at 10", () => {
  const now = Date.parse("2026-01-02T00:00:00.000Z");
  const rows = [
    // Exactly 24h old is not "older than 24h".
    pendingRow("edge", "2026-01-01T00:00:00.000Z"),
    pendingRow("stale", "2025-12-31T23:59:59.000Z"),
    pendingRow("consumed", "2026-01-01T12:00:00.000Z", {
      consumedAt: "2026-01-01T12:00:01.000Z",
    }),
  ];
  for (let i = 0; i < 12; i += 1) {
    rows.push(pendingRow(`fresh-${i}`, `2026-01-01T12:00:${String(i).padStart(2, "0")}.000Z`));
  }
  const { fresh, staleIds } = partitionPendingSteering(rows, { now });
  assert.deepEqual(staleIds, ["stale"]);
  assert.equal(fresh.length, POCKY_STEERING_RESTORE_MAX);
  assert.equal(fresh.length, 10);
  // Oldest first: the edge row leads, then the 10 earliest fresh ones.
  assert.equal(fresh[0].id, "edge");
  assert.equal(fresh[1].id, "fresh-0");
  // The overflow stays queued in the table, it is not stale.
  assert.ok(!staleIds.includes("fresh-11"));
});

test("the flush only sends after its steering row is gone", () => {
  const steer = trayEntry("a", { mode: "steer", steeringId: "s-a" });

  // Delete won: no round can inject it anymore, sending is safe.
  assert.deepEqual(decideTraySend(steer, "deleted"), { kind: "send" });
  // Row already consumed: a round delivered it, never resend.
  assert.deepEqual(decideTraySend(steer, "missing"), {
    kind: "delivered",
    messageId: null,
  });
  // ... and the stored message id is carried for reconciliation.
  assert.deepEqual(decideTraySend(steer, "missing", "m-a"), {
    kind: "delivered",
    messageId: "m-a",
  });
  // A known message id alone already proves delivery.
  assert.deepEqual(decideTraySend({ ...steer, messageId: "m-a" }, "deleted"), {
    kind: "delivered",
    messageId: "m-a",
  });
  // Delete failed: keep the text, send nothing.
  assert.deepEqual(decideTraySend(steer, "error"), { kind: "failed" });
  // No steering row (queue item): send.
  assert.deepEqual(decideTraySend(trayEntry("b"), "error"), { kind: "send" });
});

// ---------------------------------------------------------------------------
// SSE shaping
// ---------------------------------------------------------------------------

test("the steer event roundtrips as one SSE data line", () => {
  const event = {
    type: "steer",
    id: "11111111-1111-4111-8111-111111111111",
    messageId: "22222222-2222-4222-8222-222222222222",
    content: "fokus ke BCA aja",
    consumed: true,
  };
  const frame = formatPockySseEvent(event);
  assert.equal(frame, `data: ${JSON.stringify(event)}\n\n`);
  assert.deepEqual(parsePockySseLine(frame.split("\n")[0]), event);

  const withoutMessage = { type: "steer", id: "s-1", content: "lanjut", consumed: true };
  assert.deepEqual(
    parsePockySseLine(formatPockySseEvent(withoutMessage).trim()),
    withoutMessage,
  );
  assert.equal(parsePockySseLine(`data: ${POCKY_STREAM_DONE}`), POCKY_STREAM_DONE);
});
