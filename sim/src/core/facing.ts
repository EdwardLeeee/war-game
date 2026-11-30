// Which way an outpost faces (D-165, OUTPOST_FACING): picked from the ground when the player (or the AI) gives none.
// A facing is a DIR8 way, 0-7, the way out along the road through its doorway: 0 east (1, 0), 1 (1, 1), 2 south (0, 1),
// 3 (-1, 1), 4 west, 5 (-1, -1), 6 north, 7 (1, -1); clockwise on the screen (x east, y south), 45 degrees a step. k and
// k + 4 are the same road. Integer maths only (no atan2), and pure: `facingOn` takes the ground, the builder's frame and
// its main city, so the client's preview (main thread) runs the very same function as the simulation.
//
// The user's rule (2026-11-27): the wall across the narrows, the doorway along the road; on open ground, its back to its
// own main city. design/r27/spec.md section 5 (ui; D-166: its four examples are test/outpost-facing.test.ts's), as
// worked out here:
// 0. A bridge or a ford within CROSS cells (Chebyshev) of the centre is the gap the outpost keeps (a bridge head): it
//    faces the nearest crossing cell, or turns its back on it when that cell lies toward its own main city (the dot
//    product of centre -> crossing with main city -> centre below 0). Ties between cells: the lower in the owner's
//    frame. Before 1-2: with a castle or a cliff behind it, a bridge head's road along the crossing meets them in the
//    band and would be no road (core's check on random maps, facing-check.ts: 75% of bridge heads right without this,
//    97% with it).
// 1. Each of the 4 roads (east-west, north-south, the two diagonals) gets a width: along the road, the footprint's own
//    rows and BAND - 1 more each way (9 for a 3 x 3); in each row, from the road's centre line, the cells one can walk
//    (bridges and fords too) out to each side, SIDE at most; the narrowest row is the road's width (10 a straight cell,
//    14 a diagonal one). Where the road's centre line meets ground nobody walks past the footprint, the rows stop there;
//    if it does within the footprint, it is no road. The rows past the footprint matter: a valley's mouth beside it
//    (the spec's example) is narrower than the footprint's own rows.
// 2. The narrowest road, if no wider than NARROW (9 straight cells: the footprint and 3 each side), is the narrows: the
//    doorway along it. Equally narrow: the one nearer the main city -> outpost way, then straight before diagonal.
//    A bridge or a ford on the road within BRIDGE cells of the footprint makes it a bridge head (the reason only).
// 3. No narrows: open ground, the main city -> outpost way to the nearest of the 8 (integer sectors, 70 / 169 ~
//    tan 22.5 degrees).
// 4. Of a road's two ways, out is the one whose dot product with main city -> outpost is >= 0 (0: the lower canonical).
// Worked out in the owner's frame (frame.ts) and turned back, so on a mirrored map mirror-image outposts face
// mirror-image ways (the client, which knows no frame, may pass IDENTITY: only exact ties differ, and it sends its `dir`).

import { footprintCentre, type Frame, spawnCentre, stepOrder, toCanon } from "../frame.ts";
import { crossingTerrain, walkableTerrain } from "../protocol.ts";
import { DIR8_COST, DIR8_DX, DIR8_DY } from "./fixed.ts";
import { OUTPOST_FACING } from "./rules.ts";
import type { World } from "./world.ts";

/** Rows along the road each way from the centre (the footprint's own among them): 4, 9 rows for a 3 x 3. */
export const BAND = 4;
/** Cells walked out to each side of the road's centre line in a row. */
export const SIDE = 8;
/** The widest narrows (10 a straight cell, 14 a diagonal one): 9 straight cells, the footprint and 3 each side. */
export const NARROW = 90;
/** A bridge or ford on the road within this many cells of the footprint: a bridge head. */
export const BRIDGE = 2;
/** A bridge or ford within this many cells (Chebyshev) of the centre: the outpost faces it (rule 0). */
export const CROSS = 5;

export type FacingReason = "bridge" | "narrow" | "open";

/** What `facingOn` saw (the client's label, the tools, the tests). */
export interface FacingWhy {
  facing: number;
  reason: FacingReason;
  /** By canonical road 0-3 (the DIR8 index of one of its ways): its width, or -1 when it is no road. */
  widths: number[];
  /** The canonical road taken (0-3), or -1 on open ground. */
  road: number;
}

/** Is facing `dir` one the rules allow (0-7, OUTPOST_FACING.dirs of them: 8 all, 4 the even ones)? */
export function validFacing(dir: unknown): boolean {
  if (!Number.isInteger(dir) || (dir as number) < 0 || (dir as number) > 7) return false;
  return (dir as number) % (8 / OUTPOST_FACING.dirs) === 0;
}

/**
 * The way an outpost with its `size` x `size` footprint at (x, y) faces (0-7), from the ground `terrain` (n x n Terrain
 * values, row by row), the builder's frame and its main city's centre `home`; `why` gets what it saw. Pure.
 */
export function facingOn(terrain: ArrayLike<number>, n: number, f: Frame, x: number, y: number, size: number, home: { x: number; y: number }, why?: FacingWhy): number {
  const order = stepOrder(f);
  const c = footprintCentre(f, x, y, size);
  const open = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < n && cy < n && walkableTerrain(terrain[cy * n + cx]);
  const vx = c.x - home.x;
  const vy = c.y - home.y;
  const half = size >> 1;
  const band = half + BAND - 1;
  // 0. A crossing near by: the nearest cell (ties: lower canonical v, then u).
  let cross = -1;
  let crossD = 0;
  let crossU = 0;
  let crossV = 0;
  for (let cy = Math.max(0, c.y - CROSS); cy <= Math.min(n - 1, c.y + CROSS); cy++) {
    for (let cx = Math.max(0, c.x - CROSS); cx <= Math.min(n - 1, c.x + CROSS); cx++) {
      if (!crossingTerrain(terrain[cy * n + cx])) continue;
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
    const kx = cross % n;
    const ky = (cross - kx) / n;
    const behind = (kx - c.x) * vx + (ky - c.y) * vy < 0;
    const facing = behind ? awayFrom(f, c.x - kx, c.y - ky) : awayFrom(f, kx - c.x, ky - c.y);
    if (why !== undefined) Object.assign(why, { facing, reason: "bridge", widths: [-1, -1, -1, -1], road: -1 });
    return facing;
  }
  // Canonical roads: straight ones first (0 east-west, 2 north-south), then the diagonals (1, 3).
  const roads = OUTPOST_FACING.dirs === 4 ? [0, 2] : [0, 2, 1, 3];
  const widths = [-1, -1, -1, -1];
  // Road a nearer main city -> outpost than road b: |cos| compared without roots, dot^2 / |road|^2.
  const nearer = (a: number, b: number) => {
    const da = DIR8_DX[order[a]] * vx + DIR8_DY[order[a]] * vy;
    const db = DIR8_DX[order[b]] * vx + DIR8_DY[order[b]] * vy;
    return da * da * (b % 2 === 1 ? 2 : 1) > db * db * (a % 2 === 1 ? 2 : 1);
  };
  let best = -1;
  for (const a of roads) {
    const r = order[a];
    const p = order[(a + 2) % 8];
    const q = order[(a + 6) % 8];
    let width = Number.MAX_SAFE_INTEGER;
    let road = true;
    // From the centre out each way along the road, as far as the band or the first cell on its centre line nobody walks
    // (the footprint's own rows must all be open: else it is no road).
    for (const way of [1, -1]) {
      for (let k = 0; k <= band; k++) {
        if (way === -1 && k === 0) continue;
        const s = way * k;
        const rx = c.x + DIR8_DX[r] * s;
        const ry = c.y + DIR8_DY[r] * s;
        if (!open(rx, ry)) {
          if (k <= half) road = false;
          break;
        }
        let left = 0;
        while (left < SIDE && open(rx + DIR8_DX[p] * (left + 1), ry + DIR8_DY[p] * (left + 1))) left++;
        let right = 0;
        while (right < SIDE && open(rx + DIR8_DX[q] * (right + 1), ry + DIR8_DY[q] * (right + 1))) right++;
        width = Math.min(width, (left + right + 1) * DIR8_COST[p]);
      }
    }
    if (!road) continue;
    widths[a] = width;
    if (width > NARROW) continue;
    if (best < 0 || width < widths[best] || (width === widths[best] && nearer(a, best))) best = a;
  }
  let facing: number;
  let reason: FacingReason;
  if (best >= 0) {
    const r = order[best];
    const dot = DIR8_DX[r] * vx + DIR8_DY[r] * vy;
    facing = dot >= 0 ? r : order[best + 4];
    // A bridge head: a crossing on the road within BRIDGE cells of the footprint (the footprint's own width across).
    reason = "narrow";
    const p = order[(best + 2) % 8];
    for (let s = -(half + BRIDGE); s <= half + BRIDGE && reason === "narrow"; s++) {
      for (let o = -half; o <= half; o++) {
        const bx = c.x + DIR8_DX[r] * s + DIR8_DX[p] * o;
        const by = c.y + DIR8_DY[r] * s + DIR8_DY[p] * o;
        if (bx >= 0 && by >= 0 && bx < n && by < n && crossingTerrain(terrain[by * n + bx])) {
          reason = "bridge";
          break;
        }
      }
    }
  } else {
    facing = awayFrom(f, vx, vy);
    reason = "open";
  }
  if (why !== undefined) Object.assign(why, { facing, reason, widths, road: best });
  return facing;
}

/** facingOn for player `owner` of a game: the map's ground, its frame, its main city. */
export function autoFacing(w: World, owner: number, x: number, y: number, size: number, why?: FacingWhy): number {
  const f = w.map.frames[owner];
  return facingOn(w.map.terrain, w.size, f, x, y, size, spawnCentre(f, w.map.spawns[owner]), why);
}

/**
 * The way (0-7, OUTPOST_FACING.dirs of them) nearest the real vector (dx, dy), sectors split by integer tests in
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
  return stepOrder(f)[i];
}

/** Real vector of facing `dir` (0-7) as a DIR8 step: for tools and tests. */
export function facingStep(dir: number): { dx: number; dy: number } {
  return { dx: DIR8_DX[dir & 7], dy: DIR8_DY[dir & 7] };
}
