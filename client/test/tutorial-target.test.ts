// 新手教學 第 2 步's frames (walk part 7 in the app, 2026-12-07): a villager behind the main city's picture was framed,
// and a tap there took the city. 2a frames only a villager a tap selects; none on the screen, one off it away from the
// main city (the camera goes there); 2b only a tree a tap sends him to. The battlefield here: 100 px a cell, the
// camera's middle at the screen's (466, 215) on 932 × 430, and what a tap does at each place given.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Intent } from "../src/input/intent.ts";
import { phaseById, type StepCtx } from "../src/tutorial/steps.ts";
import type { BuildingAt, Spot, TutorWorld, UnitAt } from "../src/tutorial/world.ts";
import { BuildingType, UnitType } from "../src/sim.ts";

const W = 932;
const H = 430;
const CITY: BuildingAt = { id: 0, owner: 0, type: BuildingType.MainCity, cellX: 14, cellY: 16, size: 4, progress: 1000, queue: 0 };
const farmer = (id: number, x: number, y: number): UnitAt => ({ id, owner: 0, type: UnitType.Farmer, x, y, action: 0 });
// As dumped in walk part 7 with the art on, as step 6 failed: 5 is 3.4 cells from the city's middle (16, 18), behind
// its picture; 3 is 7.1, 6 8.5, 2 8.7, 4 20.
const FARMERS = [farmer(2, 11.5, 10.5), farmer(3, 10.5, 22.5), farmer(4, 35.9, 15.1), farmer(5, 13.7, 15.5), farmer(6, 24.5, 17.5)];
const BEHIND_CITY = new Set([5]);

interface Field {
  /** The camera's middle, in cells. */
  cam: { x: number; y: number };
  farmers: UnitAt[];
  selected?: number[];
  trees?: { id: number; x: number; y: number }[];
  /** What a tap at a place does (its cell, to 0.1), else nothing. */
  taps: (x: number, y: number) => Intent[];
}

function ctx(f: Field): StepCtx {
  const toScreen = (x: number, y: number) => ({ x: (x - f.cam.x) * 100 + W / 2, y: (y - f.cam.y) * 100 + H / 2 });
  const w = {
    me: 0,
    mainCity: () => CITY,
    middle: (b: BuildingAt) => ({ x: b.cellX + b.size / 2, y: b.cellY + b.size / 2 }),
    ownUnits: () => f.farmers,
    selectedFarmers: () => f.farmers.filter((u) => f.selected?.includes(u.id) === true),
    trees: () => [...(f.trees ?? [])],
    isTree: (node: number) => f.trees?.some((t) => t.id === node) === true,
    spot: (x: number, y: number, r: number): Spot => {
      const s = toScreen(x, y);
      return { cx: s.x, cy: s.y, rx: Math.max(22, r * 100), ry: Math.max(18, r * 62) };
    },
  } as unknown as TutorWorld;
  return {
    w,
    game: null as never,
    flags: { panned: true, pinched: true, minimap: true },
    sentSince: () => [],
    el: () => null,
    clear: (sx, sy) => sx >= 70 && sy >= 50 && sx <= W - 70 && sy <= H - 60,
    onScreen: (sx, sy) => sx >= 0 && sx <= W && sy >= 0 && sy <= H,
    tapWould: (sx, sy) => f.taps(Math.round(((sx - W / 2) / 100 + f.cam.x) * 10) / 10, Math.round(((sy - H / 2) / 100 + f.cam.y) * 10) / 10),
    send: () => {},
    memo: {},
  };
}

/** A tap on a villager selects him, unless he is behind the main city's picture (the city then). */
function villagerTaps(farmers: UnitAt[], behind: Set<number>): (x: number, y: number) => Intent[] {
  return (x, y) => {
    const u = farmers.find((v) => Math.hypot(v.x - x, v.y - y) < 0.2);
    if (u === undefined) return [{ kind: "clear" }];
    return behind.has(u.id) ? [{ kind: "selectBuilding", id: CITY.id }] : [{ kind: "select", units: [u.id] }];
  };
}

function framed(phase: string, c: StepCtx): { x: number; y: number } {
  const spec = phaseById(phase)?.target(c) ?? null;
  assert.ok(spec !== null && "cell" in spec, `${phase} frames a place`);
  return { x: spec.cell.x, y: spec.cell.y };
}

test("2a：畫面上只有主城圖後面的村民（點下去選到主城）→ 框畫面外、離主城 5.5 格以上最近的那名（村民 3），不框他", () => {
  // The camera on 5 (as the step's camera put it): only he is on the screen.
  const c = ctx({ cam: { x: 13.7, y: 15.5 }, farmers: FARMERS, taps: villagerTaps(FARMERS, BEHIND_CITY) });
  assert.deepEqual(framed("2a", c), { x: 10.5, y: 22.5 });
  assert.equal(c.memo.farmer, 3);
});

test("2a：一開始村民全在畫面外 → 框離主城 5.5 格以上最近的（村民 3），不是離主城最近、在主城圖後面的村民 5", () => {
  const c = ctx({ cam: { x: 60, y: 60 }, farmers: FARMERS, taps: villagerTaps(FARMERS, BEHIND_CITY) });
  assert.deepEqual(framed("2a", c), { x: 10.5, y: 22.5 });
  // The camera there: he can be tapped, and stays framed.
  const there = ctx({ cam: { x: 10.5, y: 22.5 }, farmers: FARMERS, taps: villagerTaps(FARMERS, BEHIND_CITY) });
  there.memo.farmer = 3;
  assert.deepEqual(framed("2a", there), { x: 10.5, y: 22.5 });
});

test("2a：主城旁邊的村民點得到（沒被擋）→ 照舊框他；點得到的在按鈕底下 → 照舊框他（鏡頭會帶出來），不去畫面外找", () => {
  const c = ctx({ cam: { x: 13.7, y: 15.5 }, farmers: FARMERS, taps: villagerTaps(FARMERS, new Set()) });
  assert.deepEqual(framed("2a", c), { x: 13.7, y: 15.5 });
  // 5 at the screen's left edge (under the buttons there), a tap there selects him.
  const edge = ctx({ cam: { x: 13.7 + 4.3, y: 15.5 }, farmers: FARMERS, taps: villagerTaps(FARMERS, new Set()) });
  assert.deepEqual(framed("2a", edge), { x: 13.7, y: 15.5 });
});

test("2b：最近的樹上站著人（點下去選到他）→ 框下一棵點了會去砍的樹；畫面上的都不行 → 框畫面外最近的", () => {
  const picked = farmer(3, 10.5, 22.5);
  const trees = [
    { id: 101, x: 11.5, y: 22.5 },
    { id: 102, x: 12.5, y: 23.5 },
    { id: 103, x: 30.5, y: 30.5 },
  ];
  const taps =
    (blocked: number[]) =>
    (x: number, y: number): Intent[] => {
      const t = trees.find((v) => Math.hypot(v.x - x, v.y - y) < 0.2);
      if (t === undefined) return [{ kind: "clear" }];
      return blocked.includes(t.id) ? [{ kind: "select", units: [9] }] : [{ kind: "command", cmd: { c: "gather", u: [picked.id], node: t.id } }];
    };
  const c = ctx({ cam: { x: 10.5, y: 22.5 }, farmers: [picked], selected: [3], trees, taps: taps([101]) });
  assert.deepEqual(framed("2b", c), { x: 12.5, y: 23.5 });
  const none = ctx({ cam: { x: 10.5, y: 22.5 }, farmers: [picked], selected: [3], trees, taps: taps([101, 102]) });
  assert.deepEqual(framed("2b", none), { x: 30.5, y: 30.5 });
});

test("2b 每個畫面都會跑：框住的樹還點得到就留著它（只問它一次）；最近的 11 棵點下去都選到人 → 框第 12 棵（不只問最近幾棵），不是畫面外的", () => {
  const picked = farmer(3, 10.5, 22.5);
  // 60 trees on the screen round him, nearest first; and one off it.
  const trees = Array.from({ length: 60 }, (_, k) => ({ id: 200 + k, x: 10.5 + 0.1 * (k + 1), y: 22.5 + 0.05 * (k + 1) }));
  trees.push({ id: 300, x: 40.5, y: 40.5 });
  let asks = 0;
  const taps =
    (blocked: (id: number) => boolean) =>
    (x: number, y: number): Intent[] => {
      asks++;
      const t = trees.find((v) => Math.hypot(v.x - x, v.y - y) < 0.05);
      if (t === undefined) return [{ kind: "clear" }];
      return blocked(t.id) ? [{ kind: "select", units: [picked.id] }] : [{ kind: "command", cmd: { c: "gather", u: [picked.id], node: t.id } }];
    };
  const c = ctx({ cam: { x: 10.5, y: 22.5 }, farmers: [picked], selected: [3], trees, taps: taps((id) => id < 211) });
  assert.deepEqual(framed("2b", c), { x: trees[11].x, y: trees[11].y });
  assert.equal(c.memo.tree, 211);
  // Framed and still can be tapped: the next frame asks it alone, though a nearer one can be tapped now.
  const keep = ctx({ cam: { x: 10.5, y: 22.5 }, farmers: [picked], selected: [3], trees, taps: taps(() => false) });
  keep.memo.tree = 225;
  asks = 0;
  assert.deepEqual(framed("2b", keep), { x: trees[25].x, y: trees[25].y });
  assert.equal(asks, 1);
});
