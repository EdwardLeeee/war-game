// 準備地圖's limit (main.ts, ceo 2026-12-06) counts only the time the page is in front.

import assert from "node:assert/strict";
import { test } from "node:test";
import { FrontClock } from "../src/front-clock.ts";

test("只算頁面在前面的時間：藏到背景的那段不算；凍住後回來的一大步只算一步", () => {
  const c = new FrontClock(0, 1000);
  assert.equal(c.step(500, true), 500);
  assert.equal(c.step(1000, true), 1000);
  // Hidden 40 s (steps every second, throttled): nothing counted.
  for (let t = 2000; t <= 41_000; t += 1000) assert.equal(c.step(t, false), 1000);
  assert.equal(c.step(41_500, true), 1500);
  // Frozen 60 s (no steps at all), then in front again: one step of 1 s at most.
  assert.equal(c.step(101_500, true), 2500);
  assert.equal(c.step(102_000, true), 3000);
  // A clock that went back counts nothing.
  assert.equal(c.step(101_000, true), 3000);
});
