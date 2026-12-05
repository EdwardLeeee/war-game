// 按鈕不動's setup tap on a building (mobile run 47511387821): where no unit stands, not five points 0.2 cells apart.

import assert from "node:assert/strict";
import { test } from "node:test";
import { freeSpots } from "../src/lab/stable-buttons.ts";

test("freeSpots: five points on it, spread over it; with nobody near, its middle first", () => {
  const mid = { x: 10.5, y: 10.5 };
  const pts = freeSpots(mid, 2, []);
  assert.equal(pts.length, 5);
  assert.deepEqual(pts[0], mid);
  // Over the building: within 0.7 cells of its middle, and not all on one spot.
  for (const p of pts) assert.ok(Math.abs(p.x - mid.x) <= 0.7 + 1e-9 && Math.abs(p.y - mid.y) <= 0.7 + 1e-9);
  assert.ok(new Set(pts.map((p) => `${p.x},${p.y}`)).size === 5);
});

test("freeSpots: a unit standing on its middle: the corner farthest from it first, not the middle", () => {
  const mid = { x: 10.5, y: 10.5 };
  // A unit's cell centre is fx − 0.5: standing at the middle, a little up and left.
  const pts = freeSpots(mid, 2, [{ fx: 10.8, fy: 10.8 }]);
  assert.deepEqual(pts[0], { x: 11.2, y: 11.2 });
  assert.notDeepEqual(pts[0], mid);
  assert.ok(!pts.slice(0, 4).some((p) => p.x === mid.x && p.y === mid.y));
});
