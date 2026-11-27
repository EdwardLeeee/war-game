// Which way an outpost faces (D-165, OUTPOST_FACING): picked from the ground when the player (or the AI) gives none.
// Integer maths only (no atan2): grid steps, integer walking distances and dir16.
//
// 0. A bridge or a ford within CROSS cells (Chebyshev) of the centre is the gap it keeps: it faces the nearest crossing
//    cell, or turns its back on it when that cell is nearer its own main city on foot than the centre (the crossing
//    behind it, toward home). Ties between crossing cells: the lower in the owner's frame.
// 1. From the outpost's centre, each of the four lines through it (east-west, north-south and the two diagonals) is
//    walked both ways until ground nobody walks (rock, water, a cliff, a castle wall, the map's edge), at most REACH
//    cells, the three lines of the footprint parallel to it each. A line whose centre one and NEED of the three in all
//    are closed both ways within REACH spans a gap (a lone rock beside it does not); its width is the centre one's (10
//    a straight step, 14 a diagonal one). Wider than WIDE cells is open ground (an outpost does not shut it). Tried
//    against facing-check.ts (src/): the centre line's width with 2 of 3 closed fitted the narrow ways best (88%,
//    against 83% for 3 of 3 and the longest of the three); WIDE 12 left no open ground taken for a gap.
// 2. The narrowest gap gets the wall: the outpost faces across it, its doorway along the way through.
// 3. Which of the two ways is out: the one farther from the owner's own main city on foot (integer, 8 neighbours;
//    DOOR cells out each way). On open ground (no line closed) it turns its back on its own main city.
// Worked out in the owner's frame (frame.ts) and turned back, so on a mirrored map mirror-image outposts face
// mirror-image ways; ties go to the lower canonical way (straight lines before diagonal ones).

import { footprintCentre, type Frame, spawnCentre, stepOrder, toCanon } from "../frame.ts";
import { crossingTerrain, walkableTerrain } from "../protocol.ts";
import { DIR8_COST, DIR8_DX, DIR8_DY } from "./fixed.ts";
import { OUTPOST_FACING } from "./rules.ts";
import type { World } from "./world.ts";

/** Cells (Chebyshev) from the centre within which a bridge or a ford is the gap the outpost keeps. */
export const CROSS = 5;
/** Cells a line is walked each way before it counts as open. */
export const REACH = 10;
/** Cells out of the centre each way at which the walking distances from home are compared. */
export const DOOR = 3;
/** Of a line's three (the footprint's), how many must be closed both ways, the centre one among them. */
export const NEED = 2;
/** The widest gap that counts, in cells across the centre line (its own among them): wider is open ground. */
export const WIDE = 12;

/** Is facing `dir` one the rules allow (0-15, OUTPOST_FACING.dirs of them)? */
export function validFacing(dir: unknown): boolean {
  if (!Number.isInteger(dir) || (dir as number) < 0 || (dir as number) > 15) return false;
  return (dir as number) % (16 / OUTPOST_FACING.dirs) === 0;
}

/** What `autoFacing` saw, for the measuring tool (tools, tests): each canonical line's width, closed or not. */
export interface FacingWhy {
  facing: number;
  /** "crossing": facing a bridge or ford (or its back to it); "gap": across a closed line; "open": its back to home. */
  kind: "crossing" | "gap" | "open";
  /** By canonical line 0-3 (DIR8 index of one of its two ways): width (10 a straight cell), or -1 when open. */
  widths: number[];
  /** The canonical line the wall runs along (a gap), else -1. */
  line: number;
}

/**
 * The way an outpost of player `owner` with its `size` x `size` footprint at (x, y) faces (0-15, dir16), picked from
 * the ground; `why` gets what it saw.
 */
export function autoFacing(w: World, owner: number, x: number, y: number, size: number, why?: FacingWhy): number {
  const f: Frame = w.map.frames[owner];
  const n = w.size;
  const order = stepOrder(f);
  const c = footprintCentre(f, x, y, size);
  const home = spawnCentre(f, w.map.spawns[owner]);
  // 0. A crossing near by: the nearest cell (ties: lower canonical v, then u).
  let cross = -1;
  let crossD = 0;
  let crossU = 0;
  let crossV = 0;
  for (let cy = Math.max(0, c.y - CROSS); cy <= Math.min(n - 1, c.y + CROSS); cy++) {
    for (let cx = Math.max(0, c.x - CROSS); cx <= Math.min(n - 1, c.x + CROSS); cx++) {
      if (!crossingTerrain(w.map.terrain[cy * n + cx])) continue;
      const d = (cx - c.x) * (cx - c.x) + (cy - c.y) * (cy - c.y);
      const q = toCanon(f, cx, cy);
      if (cross < 0 || d < crossD || (d === crossD && (q.v < crossV || (q.v === crossV && q.u < crossU)))) {
        cross = cy * n + cx;
        crossD = d;
        crossU = q.u;
        crossV = q.v;
      }
    }
  }
  if (cross >= 0) {
    const dist = homeDistances(w, home.x, home.y);
    const kx = cross % n;
    const ky = (cross - kx) / n;
    const behind = dist[cross] >= 0 && dist[c.y * n + c.x] >= 0 && dist[cross] < dist[c.y * n + c.x];
    const facing = behind ? awayFrom(f, c.x - kx, c.y - ky) : awayFrom(f, kx - c.x, ky - c.y);
    if (why !== undefined) Object.assign(why, { facing, kind: "crossing", widths: [-1, -1, -1, -1], line: -1 });
    return facing;
  }
  const blocked = (cx: number, cy: number) => cx < 0 || cy < 0 || cx >= n || cy >= n || !walkableTerrain(w.map.terrain[cy * n + cx]);
  // A line's walk from (sx, sy) along real DIR8 way d: cells walked, and whether it met ground nobody walks.
  const walk = (sx: number, sy: number, d: number) => {
    let k = 0;
    for (; k < REACH; k++) if (blocked(sx + DIR8_DX[d] * (k + 1), sy + DIR8_DY[d] * (k + 1))) return { cells: k, closed: true };
    return { cells: k, closed: false };
  };
  // Canonical lines: straight ones first (0 east-west, 2 north-south), then the diagonals (1, 3).
  const lines = OUTPOST_FACING.dirs === 4 ? [0, 2] : [0, 2, 1, 3];
  const widths = [-1, -1, -1, -1];
  let best = -1;
  for (const a of lines) {
    const d1 = order[a];
    const d2 = order[a + 4];
    const across = order[(a + 2) % 8];
    let width = 0;
    let shut = 0;
    let centre = false;
    for (let o = -1; o <= 1; o++) {
      const sx = c.x + DIR8_DX[across] * o;
      const sy = c.y + DIR8_DY[across] * o;
      const p = walk(sx, sy, d1);
      const q = walk(sx, sy, d2);
      if (p.closed && q.closed) {
        shut++;
        if (o === 0) centre = true;
      }
      if (o === 0) width = (p.cells + q.cells) * DIR8_COST[d1];
    }
    if (!centre || shut < NEED || width > WIDE * DIR8_COST[d1] - DIR8_COST[d1]) continue;
    widths[a] = width;
    if (best < 0 || width < widths[best]) best = a;
  }
  // The two ways across the wall (canonical), the doorway's way: the one farther from home is out.
  let facing: number;
  if (best >= 0) {
    const outA = order[(best + 2) % 8];
    const outB = order[(best + 6) % 8];
    const dist = homeDistances(w, home.x, home.y);
    const at = (d: number) => {
      let k = DOOR;
      while (k > 0 && blocked(c.x + DIR8_DX[d] * k, c.y + DIR8_DY[d] * k)) k--;
      return dist[(c.y + DIR8_DY[d] * k) * n + c.x + DIR8_DX[d] * k];
    };
    const a = at(outA);
    const b = at(outB);
    // Unreached (-1) counts as farthest; equal: its back to home, then the lower canonical way.
    const far = (v: number) => (v < 0 ? 0x7fffffff : v);
    let out = far(a) > far(b) ? outA : far(b) > far(a) ? outB : -1;
    if (out < 0) {
      const dot = (d: number) => DIR8_DX[d] * (c.x - home.x) + DIR8_DY[d] * (c.y - home.y);
      out = dot(outB) > dot(outA) ? outB : outA;
    }
    facing = out * 2;
  } else {
    facing = awayFrom(f, c.x - home.x, c.y - home.y);
  }
  if (why !== undefined) Object.assign(why, { facing, kind: best >= 0 ? "gap" : "open", widths, line: best });
  return facing;
}

/**
 * The way (dir16, OUTPOST_FACING.dirs of them) nearest the real vector (dx, dy), sectors split by integer tests in
 * canonical coordinates (8 ways: tan 22.5 ~ 70 / 169), ties to the lower canonical way. (0, 0): canonical east.
 */
export function awayFrom(f: Frame, dx: number, dy: number): number {
  const [m0, m1, m2, m3] = f.m;
  const u = m0 * dx + m1 * dy;
  const v = m2 * dx + m3 * dy;
  const au = u < 0 ? -u : u;
  const av = v < 0 ? -v : v;
  let i: number;
  if (OUTPOST_FACING.dirs === 4) {
    i = av <= au ? (u >= 0 ? 0 : 4) : v > 0 ? 2 : 6;
  } else if (169 * av <= 70 * au) {
    i = u >= 0 ? 0 : 4;
  } else if (169 * au <= 70 * av) {
    i = v > 0 ? 2 : 6;
  } else {
    i = u > 0 ? (v > 0 ? 1 : 7) : v > 0 ? 3 : 5;
  }
  return stepOrder(f)[i] * 2;
}

/**
 * Walking distance over the ground from (hx, hy) to every cell, -1 where none: 8 neighbours, 10 a straight step and 14 a
 * diagonal one, no diagonal step past ground nobody walks (Dial's buckets: integers only, the same on every engine).
 */
export function homeDistances(w: World, hx: number, hy: number): Int32Array {
  const n = w.size;
  const t = w.map.terrain;
  const dist = new Int32Array(n * n).fill(-1);
  const open = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && walkableTerrain(t[y * n + x]);
  const ring: number[][] = [];
  for (let k = 0; k < 15; k++) ring.push([]);
  const start = hy * n + hx;
  dist[start] = 0;
  ring[0].push(start);
  let pending = 1;
  for (let d = 0; pending > 0; d++) {
    const bucket = ring[d % 15];
    while (bucket.length > 0) {
      const i = bucket.pop()!;
      pending--;
      if (dist[i] !== d) continue;
      const x = i % n;
      const y = (i - x) / n;
      for (let k = 0; k < 8; k++) {
        const nx = x + DIR8_DX[k];
        const ny = y + DIR8_DY[k];
        if (!open(nx, ny) || ((k & 1) === 1 && (!open(nx, y) || !open(x, ny)))) continue;
        const nd = d + DIR8_COST[k];
        const j = ny * n + nx;
        if (dist[j] >= 0 && dist[j] <= nd) continue;
        dist[j] = nd;
        ring[nd % 15].push(j);
        pending++;
      }
    }
  }
  return dist;
}

/** Real vector of facing `dir` (dir16, even) as a DIR8 step: for tools and tests. */
export function facingStep(dir: number): { dx: number; dy: number } {
  return { dx: DIR8_DX[(dir >> 1) & 7], dy: DIR8_DY[(dir >> 1) & 7] };
}

/** canon(dir): the canonical image of a real facing in frame f (tests). */
export function canonFacing(f: Frame, dir: number): number {
  const s = facingStep(dir);
  const a = toCanon(f, s.dx, s.dy);
  const o = toCanon(f, 0, 0);
  const du = a.u - o.u;
  const dv = a.v - o.v;
  for (let k = 0; k < 8; k++) if (DIR8_DX[k] === du && DIR8_DY[k] === dv) return k * 2;
  return 0;
}
