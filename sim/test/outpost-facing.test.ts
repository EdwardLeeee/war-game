// D-165 (the user 2026-11-27: 「你哨所的角度都一樣，其實應該要應對關口的位置轉向」, chose 「先自動轉，不滿意再自己轉」 and
// 「蓋好也能轉」): an outpost faces a way (Building.facing, 0-15 as a unit's facing). Given with `build`'s `dir`, else picked
// from the ground (core/facing.ts); `face` turns an own one; the view and the fog's memory carry it; mirror-image
// outposts face mirror-image ways; only outposts' facings are in the hash, only while OUTPOST_FACING is on; the computer
// and the scripted player never read it (ceo 2026-11-27: it gives away where the owner's main city lies).

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { createAi } from "../src/ai/ai.ts";
import { createScriptedPlayer, planFor } from "../src/ai/scripted-player.ts";
import { Game } from "../src/core/game.ts";
import { autoFacing, awayFrom, type FacingWhy, homeDistances, validFacing } from "../src/core/facing.ts";
import { BUILDINGS, OUTPOST_FACING, rules } from "../src/core/rules.ts";
import { IDENTITY, MIRROR_XY, spawnCentre } from "../src/frame.ts";
import { BUILDING_STRIDE, BuildingField, BuildingType, Reject, Terrain, UnitType } from "../src/protocol.ts";
import { aiKnowledge } from "../src/runner.ts";
import { buildView, mapInfo } from "../src/view/view.ts";
import { cmd, emptyGame, openArea, put, run, switchedOff } from "./helpers.ts";

const OUT = BUILDINGS[BuildingType.Outpost];
const rejected = (g: Game) => g.events.filter((e) => e.ev.k === "rejected").map((e) => (e.ev as { reason: number }).reason);
const outposts = (g: Game) => Array.from({ length: g.w.buildings.count }, (_, s) => s).filter((s) => g.w.buildings.col.type[s] === BuildingType.Outpost);
/** dir16 of a way (E 0, SE 2, S 4, SW 6, W 8, NW 10, N 12, NE 14). */
const E = 0, SE = 2, S = 4, SW = 6, W = 8, NW = 10, N = 12, NE = 14;
/** The x <-> y mirror image of a facing. */
const mirror = (d: number) => (4 - d + 16) % 16;

/** An open area (helpers.ts openArea) with its ground all open: openArea takes castle walls out of the grid, not the terrain. */
function openGround(g: Game, size: number): { x: number; y: number } {
  const a = openArea(g, size);
  for (let y = a.y; y < a.y + size; y++) for (let x = a.x; x < a.x + size; x++) g.w.map.terrain[y * g.w.size + x] = Terrain.Open;
  return a;
}

/** Rock on the cells given (terrain only: what core/facing.ts reads). */
function rock(g: Game, cells: [number, number][]): void {
  for (const [x, y] of cells) g.w.map.terrain[y * g.w.size + x] = Terrain.Blocked;
}

test("the rules: 8 ways (even facings) by default, 4 when set; Rules and features say so", () => {
  assert.deepEqual([OUTPOST_FACING.on, OUTPOST_FACING.dirs], [true, 8]);
  assert.equal(rules().features.outpostFacing, true);
  assert.equal(rules().outpost.facings, 8);
  assert.deepEqual([0, 2, 14].map(validFacing), [true, true, true]);
  assert.deepEqual([1, 16, -2, 2.5, "4", undefined].map(validFacing), [false, false, false, false, false, false]);
  const was = OUTPOST_FACING.dirs;
  OUTPOST_FACING.dirs = 4;
  try {
    assert.deepEqual([0, 4, 8, 12, 2, 6].map(validFacing), [true, true, true, true, false, false]);
    assert.equal(rules().outpost.facings, 4);
  } finally {
    OUTPOST_FACING.dirs = was;
  }
  switchedOff(OUTPOST_FACING, () => {
    assert.equal(rules().features.outpostFacing, undefined);
    assert.equal(rules().outpost.facings, undefined);
  })();
});

test("in a gap the wall spans it and its doorway runs along the way, out away from home; open ground: its back to home", () => {
  const g = emptyGame();
  const a = openGround(g, 30);
  const home = spawnCentre(IDENTITY, g.w.map.spawns[0]);
  const cx = a.x + 15;
  const cy = a.y + 15;
  // A north-south corridor 5 wide (rock at cx - 3 and cx + 3, 17 long).
  const cells: [number, number][] = [];
  for (let y = cy - 8; y <= cy + 8; y++) cells.push([cx - 3, y], [cx + 3, y]);
  rock(g, cells);
  const why = {} as FacingWhy;
  const f = autoFacing(g.w, 0, cx - 1, cy - 1, OUT.size, why);
  assert.equal(why.kind, "gap");
  assert.equal(why.line, 0, "the wall runs east-west, across the corridor");
  assert.equal(f, home.y > cy ? N : S, `out of the corridor away from home (${f})`);
  // The same outpost on open ground (the rock gone): its back to home.
  rock(g, []);
  for (const [x, y] of cells) g.w.map.terrain[y * g.w.size + x] = Terrain.Open;
  const why2 = {} as FacingWhy;
  const f2 = autoFacing(g.w, 0, cx - 1, cy - 1, OUT.size, why2);
  assert.equal(why2.kind, "open");
  assert.equal(f2, awayFrom(IDENTITY, cx - home.x, cy - home.y));
  // An east-west corridor: the wall runs north-south.
  const cells2: [number, number][] = [];
  for (let x = cx - 8; x <= cx + 8; x++) cells2.push([x, cy - 3], [x, cy + 3]);
  rock(g, cells2);
  const why3 = {} as FacingWhy;
  const f3 = autoFacing(g.w, 0, cx - 1, cy - 1, OUT.size, why3);
  assert.equal(why3.line, 2);
  assert.equal(f3, home.x > cx ? W : E);
});

test("a diagonal corridor: a diagonal wall with 8 ways, a straight one with 4; a lone rock closes no line", () => {
  const g = emptyGame();
  const a = openGround(g, 30);
  const cx = a.x + 15;
  const cy = a.y + 15;
  // Rock along x - y = +-4 near the centre: a corridor running north-west to south-east.
  const cells: [number, number][] = [];
  for (let k = -8; k <= 8; k++) cells.push([cx + k + 4, cy + k], [cx + k - 4, cy + k], [cx + k + 5, cy + k], [cx + k - 5, cy + k]);
  rock(g, cells);
  const why = {} as FacingWhy;
  const f = autoFacing(g.w, 0, cx - 1, cy - 1, OUT.size, why);
  assert.equal(why.kind, "gap");
  assert.ok(f === SE || f === NW, `along the corridor (${f})`);
  const was = OUTPOST_FACING.dirs;
  OUTPOST_FACING.dirs = 4;
  try {
    const f4 = autoFacing(g.w, 0, cx - 1, cy - 1, OUT.size);
    assert.equal(f4 % 4, 0, `4 ways: a multiple of 4 (${f4})`);
  } finally {
    OUTPOST_FACING.dirs = was;
  }
  // One rock beside an outpost on open ground: still open.
  const h = emptyGame();
  const b = openGround(h, 30);
  rock(h, [[b.x + 18, b.y + 15]]);
  const why2 = {} as FacingWhy;
  autoFacing(h.w, 0, b.x + 14, b.y + 14, OUT.size, why2);
  assert.equal(why2.kind, "open");
});

test("open ground, the 8 ways and the 4: integer sectors, mirror-exact, ties to the lower canonical way", () => {
  const cases: [number, number, number][] = [[10, 0, E], [10, 4, E], [10, 5, SE], [10, 10, SE], [4, 10, S], [0, -10, N], [-10, -10, NW], [-10, 3, W], [-7, 10, SW], [7, -10, NE]];
  for (const [dx, dy, want] of cases) {
    assert.equal(awayFrom(IDENTITY, dx, dy), want, `(${dx}, ${dy})`);
    // Player 1's frame (x <-> y): the mirror image of the mirror-image vector.
    assert.equal(awayFrom(MIRROR_XY, dy, dx), mirror(want), `mirrored (${dy}, ${dx})`);
  }
  const was = OUTPOST_FACING.dirs;
  OUTPOST_FACING.dirs = 4;
  try {
    assert.deepEqual([[10, 9], [9, 10], [10, 10], [-10, -10]].map(([x, y]) => awayFrom(IDENTITY, x, y)), [E, S, E, W]);
    assert.equal(awayFrom(MIRROR_XY, 10, 10), S, "a tie to the lower canonical way: player 1's mirror image");
  } finally {
    OUTPOST_FACING.dirs = was;
  }
});

test("on the mirrored fixed map, player 1's outpost at the mirror image faces the mirror-image way (gaps and open ground)", () => {
  const g = new Game({ seed: 1, scenario: "standard" });
  const w = g.w;
  const n = w.size;
  const walkable = (x: number, y: number) => {
    for (let yy = y; yy < y + 3; yy++) for (let xx = x; xx < x + 3; xx++) if (xx >= n || yy >= n || w.map.terrain[yy * n + xx] !== Terrain.Open) return false;
    return true;
  };
  let gaps = 0;
  let checked = 0;
  for (let y = 1; y < n - 4; y += 3) {
    for (let x = 1; x < n - 4; x += 3) {
      if (!walkable(x, y) || !walkable(y, x)) continue;
      const why = {} as FacingWhy;
      const f0 = autoFacing(w, 0, x, y, 3, why);
      const f1 = autoFacing(w, 1, y, x, 3);
      assert.equal(f1, mirror(f0), `(${x}, ${y}): ${f0} and (${y}, ${x}): ${f1}`);
      checked++;
      if (why.kind === "gap") gaps++;
    }
  }
  assert.ok(checked > 400 && gaps > 20, `${checked} places, ${gaps} in gaps`);
});

test("build: `dir` kept, a wrong one refused before paying; without it, picked from the ground; other buildings leave it out", () => {
  const g = emptyGame();
  const a = openArea(g, 30);
  run(g, 1);
  const farmer = put(g, 0, UnitType.Farmer, a.x + 2, a.y + 2);
  g.fog.update(g.w);
  g.fog.explored[0].fill(1);
  g.w.res[1] = 5000;
  const wood = g.w.res[1];
  for (const dir of [3, 16, -2, 2.5]) {
    cmd(g, 0, { c: "build", u: [farmer], type: BuildingType.Outpost, x: a.x + 4, y: a.y + 4, dir });
    run(g, 1);
    assert.deepEqual(rejected(g), [Reject.InvalidTarget], `dir ${dir}`);
  }
  assert.equal(g.w.res[1], wood, "nothing paid");
  assert.equal(outposts(g).length, 0);
  cmd(g, 0, { c: "build", u: [farmer], type: BuildingType.Outpost, x: a.x + 4, y: a.y + 4, dir: NW });
  cmd(g, 0, { c: "build", u: [farmer], type: BuildingType.Outpost, x: a.x + 12, y: a.y + 4 });
  cmd(g, 0, { c: "build", u: [farmer], type: BuildingType.House, x: a.x + 20, y: a.y + 4, dir: 3 });
  run(g, 1);
  assert.deepEqual(rejected(g), []);
  const [s0, s1] = outposts(g);
  const b = g.w.buildings.col;
  assert.equal(b.facing[s0], NW);
  assert.equal(b.facing[s1], autoFacing(g.w, 0, a.x + 12, a.y + 4, OUT.size));
  const house = Array.from({ length: g.w.buildings.count }, (_, s) => s).find((s) => b.type[s] === BuildingType.House && b.cellX[s] === a.x + 20);
  assert.ok(house !== undefined && b.facing[house] === 0, "a house has none");
});

test("face: an own outpost, going up or done, turns; another's, a house, a wrong way refused; off: NotAvailable", () => {
  const g = emptyGame();
  const a = openArea(g, 30);
  run(g, 1);
  const mine = g.w.addBuilding(0, BuildingType.Outpost, a.x + 4, a.y + 4, 1, 0);
  const theirs = g.w.addBuilding(1, BuildingType.Outpost, a.x + 14, a.y + 4, OUT.hp, 1000);
  const house = g.w.addBuilding(0, BuildingType.House, a.x + 4, a.y + 14, 100, 1000);
  g.fog.update(g.w);
  cmd(g, 0, { c: "face", building: mine, dir: SW });
  run(g, 1);
  assert.deepEqual(rejected(g), []);
  assert.equal(g.w.buildings.col.facing[g.w.building(mine)], SW, "going up, turned");
  cmd(g, 0, { c: "face", building: theirs, dir: E });
  cmd(g, 0, { c: "face", building: house, dir: E });
  cmd(g, 0, { c: "face", building: mine, dir: 5 });
  cmd(g, 0, { c: "face", building: 99999, dir: E });
  run(g, 1);
  assert.deepEqual(rejected(g), [Reject.NotOwner, Reject.InvalidTarget, Reject.InvalidTarget, Reject.InvalidTarget]);
  assert.equal(g.w.buildings.col.facing[g.w.building(mine)], SW);
  switchedOff(OUTPOST_FACING, () => {
    cmd(g, 0, { c: "face", building: mine, dir: E });
    run(g, 1);
    assert.deepEqual(rejected(g), [Reject.NotAvailable]);
  })();
});

test("the view: everyone who sees an outpost sees its facing; out of sight, the facing last seen", () => {
  const g = emptyGame();
  const a = openArea(g, 30);
  run(g, 1);
  const post = g.w.addBuilding(1, BuildingType.Outpost, a.x + 10, a.y + 10, OUT.hp, 1000);
  g.w.buildings.col.facing[g.w.building(post)] = SE;
  const scout = put(g, 0, UnitType.Spearman, a.x + 8, a.y + 8);
  g.fog.update(g.w);
  const row = (p: number) => {
    const v = buildView(g, p);
    for (let r = 0; r < v.buildings.length; r += BUILDING_STRIDE) if (v.buildings[r + BuildingField.id] === post) return v.buildings.subarray(r, r + BUILDING_STRIDE);
    return null;
  };
  assert.equal(row(0)![BuildingField.facing], SE, "the enemy sees it");
  assert.equal(row(1)![BuildingField.facing], SE, "its owner too");
  // Out of sight; turned there: player 0 remembers SE.
  g.w.units.col.x[g.w.unit(scout)] = (a.x << 10) + 512;
  g.w.units.col.y[g.w.unit(scout)] = ((a.y - 30) << 10) + 512;
  g.fog.update(g.w);
  cmd(g, 1, { c: "face", building: post, dir: W });
  run(g, 1);
  g.fog.update(g.w);
  assert.equal(row(1)![BuildingField.facing], W);
  const remembered = row(0);
  assert.ok(remembered !== null, "remembered");
  assert.equal(remembered![BuildingField.facing], SE, "as last seen");
});

test("the hash: outposts' facings only, only while on; a game without outposts hashes the same either way", () => {
  // perf has outposts: their facings count while on, and turning one changes the hash.
  const g = new Game({ seed: 3, scenario: "perf" });
  const s = outposts(g)[0];
  const h0 = g.hash();
  g.w.buildings.col.facing[s] = (g.w.buildings.col.facing[s] + 2) % 16;
  assert.notEqual(g.hash(), h0, "on: a turned outpost changes the hash");
  switchedOff(OUTPOST_FACING, () => {
    const a = g.hash();
    g.w.buildings.col.facing[s] = (g.w.buildings.col.facing[s] + 2) % 16;
    assert.equal(g.hash(), a, "off: facings are out of the hash");
  })();
  // A house's facing column is never hashed (always 0 anyway).
  const h = new Game({ seed: 3, scenario: "standard" });
  const before = h.hash();
  const offHash = (() => {
    let x = 0;
    switchedOff(OUTPOST_FACING, () => {
      x = new Game({ seed: 3, scenario: "standard" }).hash();
    })();
    return x;
  })();
  assert.equal(before, offHash, "no outposts: the same hash on and off");
});

test("D-165 (ceo): the computer and the scripted player never read an outpost's facing", () => {
  // In the code: no BuildingField.facing anywhere under src/ai (learn/ included).
  const dir = new URL("../src/ai/", import.meta.url);
  const files: string[] = [];
  const walk = (u: URL) => {
    for (const e of readdirSync(u, { withFileTypes: true })) {
      if (e.isDirectory()) walk(new URL(`${e.name}/`, u));
      else if (e.name.endsWith(".ts")) files.push(new URL(e.name, u).pathname);
    }
  };
  walk(dir);
  assert.ok(files.length > 5);
  for (const f of files) assert.ok(!/BuildingField\s*\.\s*facing|BuildingField\s*\[\s*["']facing/.test(readFileSync(f, "utf8")), `${f} reads BuildingField.facing`);
  // In play: views whose outposts face other ways give the same orders (perf: both sides' outposts in sight).
  const turned = (v: ReturnType<typeof buildView>) => {
    const b = v.buildings.slice();
    for (let r = 0; r < b.length; r += BUILDING_STRIDE) if (b[r + BuildingField.type] === BuildingType.Outpost) b[r + BuildingField.facing] = (b[r + BuildingField.facing] + 6) % 16;
    return { ...v, buildings: b };
  };
  for (const kind of ["hard", "normal", "scripted"] as const) {
    const g = new Game({ seed: 5, scenario: "perf" });
    const make = () => {
      if (kind === "scripted") return createScriptedPlayer(1, { map: mapInfo(g.w.map, 1), rules: rules(g.w.map), frame: g.w.map.frames[1] }, planFor("push", "h1", "close"));
      return createAi(1, 5, aiKnowledge(g.w.map, 1, 0, kind), 1);
    };
    const a = make();
    const b = make();
    let sawOther = false;
    for (let t = 0; t < 400; t++) {
      if (t % 20 === 0) {
        const v = buildView(g, 1);
        for (let r = 0; r < v.buildings.length; r += BUILDING_STRIDE) if (v.buildings[r + BuildingField.type] === BuildingType.Outpost && v.buildings[r + BuildingField.owner] === 0) sawOther = true;
        const oa = JSON.stringify(a.think(v));
        const ob = JSON.stringify(b.think(turned(v)));
        assert.equal(ob, oa, `${kind} at tick ${t}`);
        for (const c of JSON.parse(oa)) g.push({ ...c, t: g.tick, p: 1, seq: t } as never);
      }
      g.step();
    }
    assert.ok(sawOther, `${kind}: player 0's outposts were in sight`);
  }
});

test("walking from home: 0 at home, 10 a straight step, unreached -1", () => {
  const g = emptyGame();
  const home = spawnCentre(IDENTITY, g.w.map.spawns[0]);
  const d = homeDistances(g.w, home.x, home.y);
  const n = g.w.size;
  assert.equal(d[home.y * n + home.x], 0);
  assert.equal(d[home.y * n + home.x + 1], 10);
  assert.ok(d.some((v) => v < 0), "rock is never reached");
});
