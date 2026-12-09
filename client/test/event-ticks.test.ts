// Each tick's events handled once (event-ticks.ts): the simulation's 暫停 sends the last tick's again.

import assert from "node:assert/strict";
import { test } from "node:test";
import { EventTicks } from "../src/game/event-ticks.ts";

const captured = { k: "town_captured", town: 3, by: 0 };
const shot = { k: "shot", building: 7, target: 12 };

test("暫停 sends the last tick's events again: handled once, however often it pauses", () => {
  const e = new EventTicks();
  assert.deepEqual(e.take(0, []), []);
  assert.deepEqual(e.take(41, [captured, shot]), [captured, shot]);
  // 暫停; 繼續 and 暫停 again before a tick ran; and again.
  assert.deepEqual(e.take(41, [captured, shot]), []);
  assert.deepEqual(e.take(41, [captured, shot]), []);
  // The next tick's are new, even the same kinds.
  assert.deepEqual(e.take(42, [shot]), [shot]);
  assert.deepEqual(e.take(42, [shot]), []);
  assert.deepEqual(e.take(43, []), []);
});

test("new events at a tick handled (the fake simulation answers a command at once, then 暫停 carries the answer)", () => {
  const e = new EventTicks();
  const rejected = { k: "rejected", seq: 9, reason: 2 };
  assert.deepEqual(e.take(10, [shot]), [shot]);
  assert.deepEqual(e.take(10, [rejected]), [rejected]);
  // And that answer is not handled twice either.
  assert.deepEqual(e.take(10, [rejected]), []);
  assert.deepEqual(e.take(10, []), []);
});

test("a start (ready: a new game, or one restored) handles its first snapshot's events, whatever its tick", () => {
  const e = new EventTicks();
  assert.deepEqual(e.take(120, [captured]), [captured]);
  e.reset();
  // A save restored at the very tick: its events again, once.
  assert.deepEqual(e.take(120, [captured]), [captured]);
  assert.deepEqual(e.take(120, [captured]), []);
  e.reset();
  // A new game, back at 0.
  assert.deepEqual(e.take(0, []), []);
  assert.deepEqual(e.take(1, [shot]), [shot]);
});
