// 被圍住的資源點 (ceo 2026-12-05, from 走一遍 in the app: a tree with trees on all eight sides, tapped, its 派 ½ sent a
// gather the simulation refused, and the page said 目標不在了). The simulation gathers at a node only when one of the
// eight cells round it is walkable (economy.ts nodeOpen: no rock, wall, other node or building that blocks). A gather
// at one that is not goes to the nearest of the same kind that is, from it outwards, as the simulation does when a
// tree is cut down; none: it is not sent at all.

import { NodeKind, walkableTerrain } from "../sim.ts";

/** What the player knows of the cells, as the simulation's walkable (world.ts) asks. */
export interface ReachCells {
  size: number;
  /** Terrain a cell (the ground learnt, GameView.ground). */
  ground: ArrayLike<number>;
  /** The node on a cell with something left, else -1 (GameView.nodeAt). */
  nodeAt: ArrayLike<number>;
  /** 1 where a known building blocks (not a farm, nor a gate, as the simulation's grid). */
  built: ArrayLike<number>;
}

export interface ReachNode {
  id: number;
  kind: number;
  cx: number;
  cy: number;
  amount: number;
}

/** Walkable as the simulation's grid has it: on the map, open terrain, no node left there, no building that blocks. */
function walkable(c: ReachCells, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= c.size || y >= c.size) return false;
  const i = y * c.size + x;
  return walkableTerrain(c.ground[i]) && c.nodeAt[i] < 0 && c.built[i] === 0;
}

/** The simulation's nodeOpen: something left, and one of the eight cells round it walkable. */
export function nodeOpen(c: ReachCells, n: ReachNode): boolean {
  if (n.amount <= 0) return false;
  for (let y = n.cy - 1; y <= n.cy + 1; y++) {
    for (let x = n.cx - 1; x <= n.cx + 1; x++) if ((x !== n.cx || y !== n.cy) && walkable(c, x, y)) return true;
  }
  return false;
}

/** Those a depot's ＋／－ may send to (多派、少派): only the open ones, so it never picks one the simulation refuses. */
export function reachable<T extends ReachNode>(c: ReachCells, nodes: readonly T[]): T[] {
  return nodes.filter((n) => nodeOpen(c, n));
}

/**
 * Where a gather at `node` goes: there when it is open; else the nearest open node of the same kind (from it outwards:
 * the shortest straight line, ties the lower id); null when none is.
 */
export function gatherAt(c: ReachCells, nodes: readonly ReachNode[], node: number): number | null {
  const at = nodes.find((n) => n.id === node);
  if (at === undefined || nodeOpen(c, at)) return node;
  let best: ReachNode | null = null;
  let bestD = Infinity;
  for (const n of nodes) {
    if (n.id === node || n.kind !== at.kind || !nodeOpen(c, n)) continue;
    const d = (n.cx - at.cx) ** 2 + (n.cy - at.cy) ** 2;
    if (d < bestD || (d === bestD && best !== null && n.id < best.id)) {
      best = n;
      bestD = d;
    }
  }
  return best?.id ?? null;
}

const WHAT: Record<number, string> = { [NodeKind.Tree]: "這棵樹", [NodeKind.GoldMine]: "這座金礦", [NodeKind.Berries]: "這叢野果", [NodeKind.CrystalVein]: "這條晶脈" };

/** What the page says: sent to one beside it, or nowhere. */
export function enclosedText(kind: number, elsewhere: boolean): string {
  return `${WHAT[kind] ?? "這裡"}被圍住了，${elsewhere ? "改去採旁邊的" : "採不到"}`;
}
