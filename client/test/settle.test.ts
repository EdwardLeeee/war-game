// 開局提示 after the battlefield has settled (game/settle.ts, ceo 2026-12-10): SETTLE_FRAMES frames in a row, each with
// the screen as it will stay, their gaps all under SETTLE_GAP_MS and the longest at most SETTLE_SPREAD times the
// shortest; a frame not like that starts the count again.

import assert from "node:assert/strict";
import { test } from "node:test";
import { SETTLE_FRAMES, SETTLE_GAP_MS, SETTLE_SPREAD, SettleWatch } from "../src/game/settle.ts";

/** Frames at these times, all still: whether each said settled. */
function run(times: number[], still: (i: number) => boolean = () => true): boolean[] {
  const w = new SettleWatch();
  return times.map((t, i) => w.frame(t, still(i)));
}

test("ceo's rule: 3 frames in a row, all under 250 ms apart, the longest at most 1.25 times the shortest", () => {
  assert.deepEqual([SETTLE_FRAMES, SETTLE_GAP_MS, SETTLE_SPREAD], [3, 250, 1.25]);
  // The first frame has no frame before it: not counted. A phone at 60 Hz:
  assert.deepEqual(run([0, 17, 33, 50]), [false, false, false, true]);
  // A slow device, a frame every 200 ms, settles too: not the whole 3 s (50 ms never held there).
  assert.deepEqual(run([0, 200, 400, 600]), [false, false, false, true]);
  // Exactly 1.25 times is like the others.
  assert.deepEqual(run([0, 100, 225, 325]), [false, false, false, true]);
});

test("地面快取's first picture (1.1 s), then the frames drawn with new state (0.34 s): the count starts after them", () => {
  const t = [0, 30, 1130, 1470, 1810, 1843, 1876, 1909];
  assert.deepEqual(run(t), [false, false, false, false, false, false, false, true]);
});

test("not settled: a gap of 250 ms or more (Chromium in a container, 150 and 300 ms); gaps not like each other; a frame not still", () => {
  assert.deepEqual(run([0, 250, 500, 750, 1000]), [false, false, false, false, false]);
  assert.deepEqual(run([0, 150, 450, 600, 900, 1050]), [false, false, false, false, false, false]);
  // 150 and 200 ms, one after the other: 200 is 1.33 times 150.
  assert.deepEqual(run([0, 150, 350, 500, 700, 850]), [false, false, false, false, false, false]);
  assert.deepEqual(run([0, 20, 40, 60, 80, 100, 120], (i) => i !== 3), [false, false, false, false, false, false, true]);
});

test("one gap after a cheap run that is not like it starts the count again", () => {
  // 20, 20, then 40 (twice the shortest): not settled; 40, 40, 40 is.
  assert.deepEqual(run([0, 20, 40, 80, 120, 160]), [false, false, false, false, false, true]);
});
