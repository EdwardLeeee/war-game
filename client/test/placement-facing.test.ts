// 哨所轉向 (R27, design/r27/spec.md 3.1–3.2): the preview's way follows the ground (自動) till 旋轉 turns it (轉過);
// on the spot's own way again, 自動 again; ✓ sends it as build's dir. Other buildings carry no dir.

import assert from "node:assert/strict";
import { test } from "node:test";
import { BuildingType } from "../src/sim.ts";
import { Placement } from "../src/ui/placement.ts";

const outpost = () => {
  const p = new Placement({ type: BuildingType.Outpost, size: 3 }, [7]);
  p.facing = { dir: 0, auto: true, ground: 0, reason: "open" };
  p.valid = true;
  return p;
};

test("自動：跟著每個位置自己的朝向；旋轉一次順時針 45°，變成轉過，拖動時不跟著地形", () => {
  const p = outpost();
  p.setGround(2, "bridge");
  assert.deepEqual(p.facing, { dir: 2, auto: true, ground: 2, reason: "bridge" });
  p.rotate();
  assert.deepEqual(p.facing, { dir: 3, auto: false, ground: 2, reason: "bridge" });
  // Dragged on: the ground's way changes, the turned one stays.
  p.setGround(6, "narrow");
  assert.deepEqual(p.facing, { dir: 3, auto: false, ground: 6, reason: "narrow" });
});

test("轉過以後：轉到這個位置自己的朝向，或拖到自己的朝向剛好是它的地方，就回到自動；7 的下一個是 0", () => {
  const p = outpost();
  p.setGround(6, "narrow");
  p.rotate();
  assert.equal(p.facing?.dir, 7);
  p.rotate();
  assert.equal(p.facing?.dir, 0);
  for (let k = 0; k < 5; k++) p.rotate();
  assert.deepEqual(p.facing, { dir: 5, auto: false, ground: 6, reason: "narrow" });
  p.rotate();
  assert.deepEqual(p.facing, { dir: 6, auto: true, ground: 6, reason: "narrow" }, "a full turn: 自動 again");
  p.rotate();
  p.setGround(7, "open");
  assert.deepEqual(p.facing, { dir: 7, auto: true, ground: 7, reason: "open" }, "dragged where its way is the spot's own");
});

test("✓：哨所帶目前的朝向（build 的 dir）；其他建築不帶", () => {
  const p = outpost();
  p.cellX = 10;
  p.cellY = 12;
  p.setGround(1, "open");
  p.rotate();
  assert.deepEqual(p.confirm(), { c: "build", u: [7], type: BuildingType.Outpost, x: 10, y: 12, dir: 2 });
  const house = new Placement({ type: BuildingType.House, size: 2 }, []);
  house.valid = true;
  house.rotate();
  house.setGround(3, "open");
  assert.deepEqual(house.confirm(), { c: "build", u: [], type: BuildingType.House, x: 0, y: 0 });
});
