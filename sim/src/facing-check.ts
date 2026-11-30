// D-165's check of the outposts' own facing (core/facing.ts), for ceo (2026-11-27: 「在隨機地圖的關口和空地各放 N 座，看轉得
// 對不對」，算錯的點一定要放進圖裡). Not in the worker.
//   node src/facing-check.ts [--maps 50] [--dirs 8] [--out FILE.json]
// Maps: random seeds 1-N (their own layouts), 雙河關 (both starts) and the fixed map. Where an outpost may stand (open
// ground, no building, gate lane or keep's ground), off the main cities' own ground, built by the player whose main city
// is nearer on foot:
// - crossings: just beyond each end of each bridge and ford, 3 cells out along it;
// - narrow ways: cells within SLACK of the shortest walk between the main cities where some straight or diagonal line
//   and its two neighbours are closed within NARROW cells (a corridor), the narrowest first, SPREAD apart, none within
//   CROSS cells of a crossing (those are the crossings' own: core/facing.ts faces the crossing there);
// - open ground: cells with nothing nobody walks within OPEN cells, drawn at random (fixed seed).
// What is right is worked out another way than core/facing.ts (floating point, rays, walking with diagonal steps):
// - the road: a crossing's own way; a narrow way's runs across its narrowest line (rays from the centre every 22.5
//   degrees, a quarter of a cell a step, find how far the ground is open along each of 8 lines);
// - out: at a crossing, toward it when its far end (the first cell past it) is farther from the builder's main city on
//   foot than the outpost, else away from it; on a narrow way, of its two ways the one whose cell ROAD out is farther
//   from that main city on foot (8 neighbours, 10 straight and 14 diagonal); on open ground, straight away from it;
// - right: the facing within TOL degrees of out (8 ways: 45; 4 ways: 67.5, their own steps being 90); on a narrow way,
//   also the wall's line within 22.5 degrees (45 with 4 ways) of the narrowest line, and what it leaves open beside it
//   along its line (cells, a diagonal one 1.4) no more than LEFT more than the narrowest line's width less its 3.
// Prints a Markdown summary and every wrong one; --out writes every placement (and the ground round it) for
// facing-sheet.py.

import { writeFileSync } from "node:fs";
import { autoFacing, type FacingWhy } from "./core/facing.ts";
import { DIR8_DX, DIR8_DY, Rng } from "./core/fixed.ts";
import { Game } from "./core/game.ts";
import { OUTPOST_FACING } from "./core/rules.ts";
import { spawnCentre } from "./frame.ts";
import { type MapMode, Terrain, walkableTerrain } from "./protocol.ts";

const SLACK = 6;
const SPREAD = 10;
const OPEN = 6;
const ROAD = 4;
const LEFT = 2;
const NARROW = 9;
/** Cells (Chebyshev) round a crossing left to the crossings' own check. */
const CROSS = 5;
const CROP = 15;

const arg = (k: string, d: string) => {
  const i = process.argv.indexOf(k);
  return i < 0 ? d : process.argv[i + 1];
};
const maps = Number(arg("--maps", "50"));
OUTPOST_FACING.dirs = Number(arg("--dirs", "8"));
const out = arg("--out", "");
const TOL = OUTPOST_FACING.dirs === 4 ? 67.5 : 45;
const LINE_TOL = OUTPOST_FACING.dirs === 4 ? 2 : 1;

type How = "crossing" | "narrow" | "open";
interface Placed {
  map: string;
  how: How;
  owner: number;
  /** Top-left of the footprint. */
  x: number;
  y: number;
  facing: number;
  /** Where out is, degrees (0 east, clockwise, y down). */
  outDeg: number;
  /** The facing's angle from out, degrees. */
  off: number;
  /** Open length (cells) through the centre along each of 8 lines (line o: o x 22.5 degrees), by the rays. */
  rays: number[];
  narrow: number;
  /** The wall's line (facing + 90 degrees) as a ray line, and its distance from the narrowest (22.5-degree steps). */
  wallLine: number;
  lineOff: number;
  left: number;
  ok: boolean;
  why: string;
  home: [number, number];
  /** The ground round the centre, (2 CROP + 1)^2 cells row by row: Terrain values, 9 off the map. */
  ground: number[];
}

const placed: Placed[] = [];
const games: { name: string; g: Game }[] = [];
for (let seed = 1; seed <= maps; seed++) games.push({ name: `random ${seed}`, g: new Game({ seed, scenario: "standard", map: "random" as MapMode }) });
games.push({ name: "twin-rivers 2", g: new Game({ seed: 2, scenario: "standard", map: "twin-rivers" as MapMode }) });
games.push({ name: "twin-rivers 3", g: new Game({ seed: 3, scenario: "standard", map: "twin-rivers" as MapMode }) });
games.push({ name: "fixed", g: new Game({ seed: 1, scenario: "standard", map: "fixed" }) });

const angleDiff = (a: number, b: number) => {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
};

games.forEach(({ name, g }, gi) => {
  const w = g.w;
  const n = w.size;
  const t = w.map.terrain;
  const homes = [0, 1].map((p) => spawnCentre(w.map.frames[p], w.map.spawns[p]));
  const walk = homes.map((h) => walk8(n, t, h.x, h.y));
  const total = walk[0][homes[1].y * n + homes[1].x];
  const open3 = (x: number, y: number) => {
    for (let yy = y; yy < y + 3; yy++) {
      for (let xx = x; xx < x + 3; xx++) {
        if (xx < 0 || yy < 0 || xx >= n || yy >= n) return false;
        const c = yy * n + xx;
        if (t[c] !== Terrain.Open || w.grid[c] !== 0 || w.buildingAt[c] >= 0 || w.gateLane[c] === 1 || w.keepGround[c] === 1) return false;
      }
    }
    return true;
  };
  const nearHome = (cx: number, cy: number) => homes.some((h) => Math.max(Math.abs(cx - h.x), Math.abs(cy - h.y)) < 8);
  const walkable = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && walkableTerrain(t[y * n + x]);
  const rays = (cx: number, cy: number) => {
    const r: number[] = [];
    for (let o = 0; o < 8; o++) {
      const a = (o * Math.PI) / 8;
      let len = 0;
      for (const sign of [1, -1]) {
        let q = 1;
        for (; q <= 60; q++) if (!walkable(Math.floor(cx + 0.5 + sign * Math.cos(a) * q * 0.25), Math.floor(cy + 0.5 + sign * Math.sin(a) * q * 0.25))) break;
        len += (q - 1) * 0.25;
      }
      r.push(Math.round(len * 10) / 10);
    }
    return r;
  };
  // The walk from home at the cell ROAD out along angle deg (stepped back off ground nobody walks; -1 none).
  const walkAt = (owner: number, cx: number, cy: number, deg: number) => {
    for (let s = ROAD; s > 0; s--) {
      const x = Math.round(cx + Math.cos((deg * Math.PI) / 180) * s);
      const y = Math.round(cy + Math.sin((deg * Math.PI) / 180) * s);
      if (walkable(x, y) && walk[owner][y * n + x] >= 0) return walk[owner][y * n + x];
    }
    return -1;
  };
  const check = (how: How, cx: number, cy: number, roadDeg: number, far = -1) => {
    const owner = walk[0][cy * n + cx] <= walk[1][cy * n + cx] ? 0 : 1;
    const why = {} as FacingWhy;
    const facing = autoFacing(w, owner, cx - 1, cy - 1, 3, why);
    const r = rays(cx, cy);
    const narrow = r.indexOf(Math.min(...r));
    let outDeg: number;
    if (how === "open") {
      outDeg = (Math.atan2(cy - homes[owner].y, cx - homes[owner].x) * 180) / Math.PI;
    } else if (how === "crossing") {
      // roadDeg: from the crossing's end out to the outpost.
      outDeg = far >= 0 && walk[owner][far] >= 0 && walk[owner][far] < walk[owner][cy * n + cx] ? roadDeg : roadDeg + 180;
    } else {
      const a = walkAt(owner, cx, cy, roadDeg);
      const b = walkAt(owner, cx, cy, roadDeg + 180);
      outDeg = a >= b ? roadDeg : roadDeg + 180;
    }
    outDeg = ((outDeg % 360) + 360) % 360;
    const off = angleDiff(facing * 45, outDeg);
    const wallLine = ((facing * 2 + 4) % 16) % 8;
    const lineOff = Math.min((wallLine - narrow + 8) % 8, (narrow - wallLine + 8) % 8);
    let left = 0;
    const along = facing;
    for (const d of [(along + 2) % 8, (along + 6) % 8]) {
      for (let s = 2; s < 14; s++) {
        if (!walkable(cx + DIR8_DX[d] * s, cy + DIR8_DY[d] * s)) break;
        left++;
      }
    }
    const reasons: string[] = [];
    if (off > TOL) reasons.push(`朝向和「往外」差 ${Math.round(off)} 度`);
    if (how === "narrow" && lineOff > LINE_TOL) reasons.push(`牆沒擋在最窄的方向（差 ${lineOff * 22.5} 度）`);
    const leftLen = left * (along % 2 === 1 ? 1.4 : 1);
    const best = Math.max(0, r[narrow] - 3);
    if (how === "narrow" && leftLen > best + LEFT) reasons.push(`牆旁還剩 ${Math.round(leftLen * 10) / 10} 格空隙（最窄的方向只要 ${best}）`);
    const ground: number[] = [];
    for (let y = cy - CROP; y <= cy + CROP; y++) for (let x = cx - CROP; x <= cx + CROP; x++) ground.push(x < 0 || y < 0 || x >= n || y >= n ? 9 : t[y * n + x]);
    placed.push({ map: name, how, owner, x: cx - 1, y: cy - 1, facing, outDeg: Math.round(outDeg), off: Math.round(off), rays: r, narrow, wallLine, lineOff, left, ok: reasons.length === 0, why: reasons.join("；"), home: [homes[owner].x, homes[owner].y], ground });
  };
  const taken: number[] = [];
  const apart = (cx: number, cy: number, d: number) => !taken.some((c) => Math.max(Math.abs((c % n) - cx), Math.abs(Math.trunc(c / n) - cy)) < d);
  // Crossings: 3 cells out of the middle of each end.
  const crossing = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && (t[y * n + x] === Terrain.Ford || t[y * n + x] === Terrain.BridgeNS || t[y * n + x] === Terrain.BridgeEW);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (!crossing(x, y)) continue;
      for (const k of [0, 2, 4, 6]) {
        if (!walkable(x + DIR8_DX[k], y + DIR8_DY[k]) || crossing(x + DIR8_DX[k], y + DIR8_DY[k])) continue;
        const side = (k + 2) % 8;
        if (!crossing(x + DIR8_DX[side], y + DIR8_DY[side]) || !crossing(x - DIR8_DX[side], y - DIR8_DY[side])) continue;
        const cx = x + DIR8_DX[k] * 3;
        const cy = y + DIR8_DY[k] * 3;
        if (cx < 2 || cy < 2 || cx >= n - 2 || cy >= n - 2 || nearHome(cx, cy) || !open3(cx - 1, cy - 1) || walk[0][cy * n + cx] < 0 || !apart(cx, cy, 4)) continue;
        taken.push(cy * n + cx);
        // The far end: back across the crossing to the first cell past it.
        let fx = x;
        let fy = y;
        while (crossing(fx, fy)) {
          fx -= DIR8_DX[k];
          fy -= DIR8_DY[k];
        }
        check("crossing", cx, cy, k * 45, walkable(fx, fy) ? fy * n + fx : -1);
      }
    }
  }
  // Narrow ways on the way between the main cities.
  const gaps: { c: number; width: number }[] = [];
  for (let cy = 2; cy < n - 2; cy++) {
    for (let cx = 2; cx < n - 2; cx++) {
      const c = cy * n + cx;
      if (walk[0][c] < 0 || walk[1][c] < 0 || walk[0][c] + walk[1][c] > total + SLACK * 10 || nearHome(cx, cy) || !open3(cx - 1, cy - 1)) continue;
      let nearCrossing = false;
      for (let y = cy - CROSS; y <= cy + CROSS && !nearCrossing; y++) for (let x = cx - CROSS; x <= cx + CROSS && !nearCrossing; x++) if (crossing(x, y)) nearCrossing = true;
      if (nearCrossing) continue;
      let width = Infinity;
      for (let k = 0; k < 4; k++) {
        const across = (k + 2) % 8;
        let wk = 0;
        for (const o of [0, -1, 1]) {
          const a = openRun(n, t, cx + DIR8_DX[across] * o, cy + DIR8_DY[across] * o, k);
          const b = openRun(n, t, cx + DIR8_DX[across] * o, cy + DIR8_DY[across] * o, k + 4);
          if (a < 0 || b < 0 || a + b + 1 > NARROW + 2) {
            wk = Infinity;
            break;
          }
          if (o === 0) wk = a + b + 1;
        }
        width = Math.min(width, wk);
      }
      if (width <= NARROW) gaps.push({ c, width });
    }
  }
  gaps.sort((a, b) => a.width - b.width || a.c - b.c);
  for (const gp of gaps) {
    const cx = gp.c % n;
    const cy = (gp.c - cx) / n;
    if (!apart(cx, cy, SPREAD)) continue;
    taken.push(gp.c);
    const r = rays(cx, cy);
    check("narrow", cx, cy, r.indexOf(Math.min(...r)) * 22.5 + 90);
  }
  // Open ground, 4 a map.
  const rng = new Rng(0x5eed + gi);
  let got = 0;
  for (let tries = 0; tries < 4000 && got < 4; tries++) {
    const cx = 4 + rng.below(n - 8);
    const cy = 4 + rng.below(n - 8);
    if (nearHome(cx, cy) || walk[0][cy * n + cx] < 0 || !open3(cx - 1, cy - 1)) continue;
    let clear = true;
    for (let y = cy - OPEN; y <= cy + OPEN && clear; y++) for (let x = cx - OPEN; x <= cx + OPEN && clear; x++) if (!walkable(x, y)) clear = false;
    if (!clear) continue;
    check("open", cx, cy, 0);
    got++;
  }
});

/** Open cells from (x, y) along DIR8 way k before ground nobody walks (or the edge); -1 if none within 12. */
function openRun(n: number, t: Uint8Array, x: number, y: number, k: number): number {
  for (let s = 1; s <= 12; s++) {
    const xx = x + DIR8_DX[k] * s;
    const yy = y + DIR8_DY[k] * s;
    if (xx < 0 || yy < 0 || xx >= n || yy >= n || !walkableTerrain(t[yy * n + xx])) return s - 1;
  }
  return -1;
}

/** Walking distances with diagonal steps (10 straight, 14 diagonal; no cutting a corner of ground nobody walks), -1 none. */
function walk8(n: number, t: Uint8Array, hx: number, hy: number): Int32Array {
  const dist = new Int32Array(n * n).fill(-1);
  const open = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && walkableTerrain(t[y * n + x]);
  const buckets: number[][] = [[hy * n + hx]];
  dist[hy * n + hx] = 0;
  for (let d = 0; d < buckets.length; d++) {
    for (const i of buckets[d] ?? []) {
      if (dist[i] !== d) continue;
      const x = i % n;
      const y = (i - x) / n;
      for (let k = 0; k < 8; k++) {
        const nx = x + DIR8_DX[k];
        const ny = y + DIR8_DY[k];
        if (!open(nx, ny) || (k % 2 === 1 && (!open(nx, y) || !open(x, ny)))) continue;
        const nd = d + (k % 2 === 0 ? 10 : 14);
        const j = ny * n + nx;
        if (dist[j] >= 0 && dist[j] <= nd) continue;
        dist[j] = nd;
        (buckets[nd] ??= []).push(j);
      }
    }
  }
  return dist;
}

const pct = (a: number, b: number) => (b === 0 ? "—" : `${Math.round((a * 1000) / b) / 10}%`);
const WAYS = ["東", "東偏南", "東南", "南偏東", "南", "南偏西", "西南", "西偏南", "西", "西偏北", "西北", "北偏西", "北", "北偏東", "東北", "東偏北"];
const way = (deg: number) => WAYS[Math.round(deg / 22.5) % 16];
const LABEL: Record<How, string> = { crossing: "關口：橋和渡口的出口", narrow: "關口：窄道", open: "空地" };
console.log(`## 哨所自動朝向的驗收（${OUTPOST_FACING.dirs} 個方向；隨機地圖種子 1–${maps}、雙河關兩種出生、固定地圖）\n`);
console.log(`| 類 | 座數 | 朝向和「往外」差 ${TOL} 度以內 | 牆擋在最窄的方向、旁邊的空隙不比最窄的多 ${LEFT} 格以上 | 都對 |`);
console.log("|---|---|---|---|---|");
for (const how of ["crossing", "narrow", "open"] as How[]) {
  const r = placed.filter((p) => p.how === how);
  const a = r.filter((p) => p.off <= TOL).length;
  const b = r.filter((p) => p.lineOff <= LINE_TOL && !p.why.includes("空隙")).length;
  console.log(`| ${LABEL[how]} | ${r.length} | ${a}（${pct(a, r.length)}） | ${how === "narrow" ? `${b}（${pct(b, r.length)}）` : "—"} | ${r.filter((p) => p.ok).length}（${pct(r.filter((p) => p.ok).length, r.length)}） |`);
}
const wrong = placed.filter((p) => !p.ok);
console.log(`\n### 算錯的 ${wrong.length} 座\n`);
console.log("| # | 地圖 | 類 | 誰的 | 左上 | 朝向 | 往外 | 為什麼算錯 |");
console.log("|---|---|---|---|---|---|---|---|");
wrong.forEach((p, i) => console.log(`| ${i + 1} | ${p.map} | ${LABEL[p.how]} | ${p.owner === 0 ? "玩家 0" : "玩家 1"} | (${p.x}, ${p.y}) | ${way(p.facing * 45)} | ${way(p.outDeg)} | ${p.why} |`));
if (out !== "") writeFileSync(out, JSON.stringify({ dirs: OUTPOST_FACING.dirs, crop: CROP, tol: TOL, placed }));
