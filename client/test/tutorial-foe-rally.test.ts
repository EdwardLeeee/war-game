// 新手教學 5b and 7b frame only what a tap there takes (walk part 7 with the art on, 2026-12-07): 7b's foe behind the
// barracks' picture was framed and a tap there took the barracks (the army let go); a barracks built on 5b's spot took
// the tap there and the soldiers were let go, back to 5a. The battlefield here: 100 px a cell, the camera's middle at
// the screen's (466, 215) on 932 × 430, and what a tap does at each cell given.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { Intent } from "../src/input/intent.ts";
import { BuildingType, type CommandBody, UnitType } from "../src/sim.ts";
import { phaseById, type StepCtx } from "../src/tutorial/steps.ts";
import type { BuildingAt, Spot, TutorWorld, UnitAt } from "../src/tutorial/world.ts";

const W = 932;
const H = 430;
const CITY: BuildingAt = { id: 0, owner: 0, type: BuildingType.MainCity, cellX: 14, cellY: 16, size: 4, progress: 1000, queue: 0 };
const RALLY = { x: 6.5, y: 18.5 };
const SOLDIERS: UnitAt[] = [26, 27, 28, 29, 30].map((id, k) => ({ id, owner: 0, type: UnitType.Spearman, x: 16 + k * 0.5, y: 22, action: 0 }));
const foe = (id: number, x: number, y: number): UnitAt => ({ id, owner: 1, type: UnitType.Spearman, x, y, action: 0 });

interface Field {
  cam: { x: number; y: number };
  foes?: UnitAt[];
  /** What a tap at a place does (its cell's middle, to 0.1). */
  taps: (x: number, y: number) => Intent[];
  soldiers?: UnitAt[];
  sent?: CommandBody[];
}

function ctx(f: Field): StepCtx {
  const toScreen = (x: number, y: number) => ({ x: (x - f.cam.x) * 100 + W / 2, y: (y - f.cam.y) * 100 + H / 2 });
  const w = {
    me: 0,
    mainCity: () => CITY,
    middle: (b: BuildingAt) => ({ x: b.cellX + b.size / 2, y: b.cellY + b.size / 2 }),
    foes: () => f.foes ?? [],
    selectedSoldiers: () => f.soldiers ?? SOLDIERS,
    ownSoldiers: () => f.soldiers ?? SOLDIERS,
    rally: () => RALLY,
    spot: (x: number, y: number, r: number): Spot => {
      const s = toScreen(x, y);
      return { cx: s.x, cy: s.y, rx: Math.max(22, r * 100), ry: Math.max(18, r * 62) };
    },
  } as unknown as TutorWorld;
  return {
    w,
    game: null as never,
    flags: { panned: true, pinched: true, minimap: true },
    sentSince: () => f.sent ?? [],
    el: () => null,
    clear: (sx, sy) => sx >= 70 && sy >= 50 && sx <= W - 70 && sy <= H - 60,
    onScreen: (sx, sy) => sx >= 0 && sx <= W && sy >= 0 && sy <= H,
    tapWould: (sx, sy) => f.taps(Math.round(((sx - W / 2) / 100 + f.cam.x) * 10) / 10, Math.round(((sy - H / 2) / 100 + f.cam.y) * 10) / 10),
    send: () => {},
    memo: {},
  };
}

function framed(phase: string, c: StepCtx): { x: number; y: number } {
  const spec = phaseById(phase)?.target(c) ?? null;
  assert.ok(spec !== null && "cell" in spec, `${phase} frames a place`);
  return { x: spec.cell.x, y: spec.cell.y };
}

const BARRACKS = 24;
/** A tap on a foe sends the army at him, unless he is behind the barracks' picture (the barracks then). */
function foeTaps(foes: UnitAt[], behind: Set<number>): (x: number, y: number) => Intent[] {
  return (x, y) => {
    const u = foes.find((v) => Math.hypot(v.x - x, v.y - y) < 0.2);
    if (u === undefined) return [{ kind: "command", cmd: { c: "retreat", u: SOLDIERS.map((s) => s.id), x: Math.floor(x), y: Math.floor(y) } }];
    return behind.has(u.id) ? [{ kind: "selectBuilding", id: BARRACKS }] : [{ kind: "command", cmd: { c: "attack", u: SOLDIERS.map((s) => s.id), target: u.id } }];
  };
}

test("7b：離主城最近的敵人在兵營的圖後面（點下去選到兵營）→ 框下一個點了會去打的", () => {
  // As probed: the foes at about (20, 22), the nearest one hidden.
  const foes = [foe(32, 19.7, 21.7), foe(33, 20.3, 22.3), foe(31, 20.8, 22.8)];
  const c = ctx({ cam: { x: 20, y: 22 }, foes, taps: foeTaps(foes, new Set([32])) });
  assert.deepEqual(framed("7b", c), { x: 20.3, y: 22.3 });
});

test("7b：畫面上的敵人都在圖後面 → 框畫面外最近的（帶我去看）；都點得到 → 照舊框最近的", () => {
  const foes = [foe(32, 19.7, 21.7), foe(33, 20.3, 22.3), foe(40, 40.5, 40.5)];
  const hidden = ctx({ cam: { x: 20, y: 22 }, foes, taps: foeTaps(foes, new Set([32, 33])) });
  assert.deepEqual(framed("7b", hidden), { x: 40.5, y: 40.5 });
  const seen = ctx({ cam: { x: 20, y: 22 }, foes, taps: foeTaps(foes, new Set()) });
  assert.deepEqual(framed("7b", seen), { x: 19.7, y: 21.7 });
});

test("7b：敵人全在兵營的圖後面（在打兵營）、畫面外也沒有 → 不框（點哪裡都不擋，軍團自己打），不框點了會選到兵營的", () => {
  // As probed after the fix: all four by the barracks at (22, 22), all hidden.
  const foes = [foe(32, 20.2, 22.2), foe(33, 20.8, 22.8), foe(31, 21.3, 23.3), foe(34, 21.9, 23.9)];
  const c = ctx({ cam: { x: 21, y: 23 }, foes, taps: foeTaps(foes, new Set([31, 32, 33, 34])) });
  assert.equal(phaseById("7b")?.target(c), null);
});

/** Cells a building stands on (a tap there takes it); elsewhere a tap moves the soldiers to the cell. */
function groundTaps(taken: (cx: number, cy: number) => boolean): (x: number, y: number) => Intent[] {
  return (x, y) => {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    return taken(cx, cy) ? [{ kind: "selectBuilding", id: 31 }] : [{ kind: "command", cmd: { c: "retreat", u: SOLDIERS.map((s) => s.id), x: cx, y: cy } }];
  };
}

test("5b：發亮的地方蓋了兵營（點下去選到兵營、兵就不選了）→ 框旁邊最近、點了兵會走過去的格子", () => {
  // As probed: a barracks (3 × 3) at (4, 17), the spot (6, 18) on its ground.
  const c = ctx({ cam: RALLY, taps: groundTaps((x, y) => x >= 4 && x <= 6 && y >= 17 && y <= 19) });
  const at = framed("5b", c);
  assert.deepEqual(at, { x: 7.5, y: 18.5 });
  const s = c.w.spot(at.x, at.y, 0.5);
  assert.ok(s !== null && c.tapWould(s.cx, s.cy).some((i) => i.kind === "command" && i.cmd.c === "retreat"));
});

test("5b：發亮的地方點得到 → 照舊框它；不在畫面上 → 照舊框它（鏡頭會過去）", () => {
  assert.deepEqual(framed("5b", ctx({ cam: RALLY, taps: groundTaps(() => false) })), RALLY);
  assert.deepEqual(framed("5b", ctx({ cam: { x: 40, y: 40 }, taps: groundTaps(() => false) })), RALLY);
});

test("5b：兵營蓋在發亮的地方、兵被派到旁邊 → 都走到派去的地方 3.5 格內就過關（有的離發亮的地方超過 3.5 格）", () => {
  // As probed: sent to (7, 19); there, one of them 3.8 cells from the spot (6.5, 18.5).
  const there = [
    { id: 26, x: 7.6, y: 20.0 },
    { id: 27, x: 8.0, y: 19.0 },
    { id: 28, x: 9.6, y: 21.4 },
    { id: 29, x: 8.6, y: 20.4 },
    { id: 30, x: 9.0, y: 20.0 },
  ].map((u) => ({ ...u, owner: 0, type: UnitType.Spearman, action: 0 }));
  assert.ok(Math.hypot(9.6 - RALLY.x, 21.4 - RALLY.y) > 3.5);
  const sent: CommandBody[] = [{ c: "retreat", u: there.map((u) => u.id), x: 7, y: 19 }];
  const c = ctx({ cam: RALLY, taps: groundTaps(() => false), soldiers: there, sent });
  assert.equal(phaseById("5b")?.next(c), "done");
  // Not yet there: not done.
  const on = ctx({ cam: RALLY, taps: groundTaps(() => false), soldiers: there.map((u) => ({ ...u, x: u.x + 6 })), sent });
  assert.equal(phaseById("5b")?.next(on), null);
});
