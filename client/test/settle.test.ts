// 開局提示 after the battlefield has settled (game/settle.ts): SETTLE_FRAMES cheap frames in a row, each with the screen
// as it will stay; a slow frame or one not yet so starts the count again.

import assert from "node:assert/strict";
import { test } from "node:test";
import { SETTLE_FRAME_MS, SETTLE_FRAMES, SettleWatch } from "../src/game/settle.ts";

test("settled after SETTLE_FRAMES frames in a row under SETTLE_FRAME_MS apart, the screen still in each", () => {
  assert.equal(SETTLE_FRAMES, 3);
  assert.equal(SETTLE_FRAME_MS, 50);
  const w = new SettleWatch();
  // The first frame has no frame before it: not counted.
  assert.equal(w.frame(0, true), false);
  assert.equal(w.frame(30, true), false);
  assert.equal(w.frame(60, true), false);
  assert.equal(w.frame(90, true), true);
  assert.equal(w.frames, 4);
});

test("a slow frame (地面快取's first picture, 1.1 s) or one not yet still starts the count again", () => {
  const w = new SettleWatch();
  w.frame(0, true);
  assert.equal(w.frame(30, true), false);
  assert.equal(w.frame(1130, true), false);
  assert.equal(w.frame(1160, true), false);
  assert.equal(w.frame(1190, false), false);
  assert.equal(w.frame(1220, true), false);
  assert.equal(w.frame(1250, true), false);
  assert.equal(w.frame(1280, true), true);
});

test("50 ms apart is not under 50", () => {
  const w = new SettleWatch();
  w.frame(0, true);
  w.frame(50, true);
  w.frame(100, true);
  assert.equal(w.frame(150, true), false);
  assert.equal(w.frame(199, true), false);
});
