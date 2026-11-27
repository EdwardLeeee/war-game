// Which way an outpost faces (D-165, OUTPOST_FACING): picked from the ground when the player (or the AI) gives none.
// Integer maths only (no atan2): grid steps, an integer BFS and dir16.
//
// 1. From the outpost's centre, each of the four lines through it (east-west, north-south and the two diagonals) is
//    walked both ways until ground nobody walks (rock, water, a cliff, a castle wall, the map's edge), at most REACH
//    cells, the three lines of the footprint parallel to it each (a lone rock does not close a line). A line whose
//    three are closed both ways within REACH spans a gap; its width is the longest of the three (10 a straight step,
//    14 a diagonal one).
// 2. The narrowest gap gets the wall: the outpost faces across it, its doorway along the way through.
// 3. Which of the two ways is out: the one farther from the owner's own main city by an integer BFS over the ground
//    (DOOR cells out each way). On open ground (no line closed) it turns its back on its own main city.
// Worked out in the owner's frame (frame.ts) and turned back, so on a mirrored map mirror-image outposts face
// mirror-image ways; ties go to the lower canonical way (straight lines before diagonal ones).

import { footprintCentre, type Frame, spawnCentre, stepOrder, toCanon } from "../frame.ts";
import { walkableTerrain } from "../protocol.ts";
import { DIR8_COST, DIR8_DX, DIR8_DY } from "./fixed.ts";
import { OUTPOST_FACING } from "./rules.ts";
import type { World } from "./world.ts";

/** Cells a line is walked each way before it counts as open. */
export const REACH = 10;
/** Cells out of the centre each way at which the BFS distances from home are compared. */
export const DOOR = 3;

/** Is facing `dir` one the rules allow (0-15, OUTPOST_FACING.dirs of them)? */
export function validFacing(dir: unknown): boolean {
  if (!Number.isInteger(dir) || (dir as number) < 0 || (dir as number) > 15) return false;
  return (dir as number) % (16 / OUTPOST_FACING.dirs) === 0;
}

/** What `autoFacing` saw, for the measuring tool (tools, tests): each canonical line's width, closed or not. */
export interface FacingWhy {
  facing: number;
  /** "gap": across a closed line; "open": its back to home. */
  kind: "gap" | "open";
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
    let closed = true;
    for (let o = -1; o <= 1 && closed; o++) {
      const sx = c.x + DIR8_DX[across] * o;
      const sy = c.y + DIR8_DY[across] * o;
      const p = walk(sx, sy, d1);
      const q = walk(sx, sy, d2);
      if (!p.closed || !q.closed) closed = false;
      width = Math.max(width, (p.cells + q.cells) * DIR8_COST[d1]);
    }
    if (!closed) continue;
    widths[a] = width;
    if (best < 0 || width < widths[best]) best = a;
  }
  // The two ways across the wall (canonical), the doorway's way: the one farther from home is out.
  const home = spawnCentre(f, w.map.spawns[owner]);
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

/** Walking distance (4 neighbours, 1 a cell) over the ground from (hx, hy) to every cell; -1 where none. */
export function homeDistances(w: World, hx: number, hy: number): Int32Array {
  const n = w.size;
  const dist = new Int32Array(n * n).fill(-1);
  const queue = new Int32Array(n * n);
  let head = 0;
  let tail = 0;
  const start = hy * n + hx;
  dist[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const i = queue[head++];
    const x = i % n;
    const y = (i - x) / n;
    for (let k = 0; k < 8; k += 2) {
      const nx = x + DIR8_DX[k];
      const ny = y + DIR8_DY[k];
      if (nx < 0 || ny < 0 || nx >= n || ny >= n) continue;
      const j = ny * n + nx;
      if (dist[j] >= 0 || !walkableTerrain(w.map.terrain[j])) continue;
      dist[j] = dist[i] + 1;
      queue[tail++] = j;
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
