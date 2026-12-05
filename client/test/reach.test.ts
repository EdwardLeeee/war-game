// 被圍住的資源點 (ceo 2026-12-05): a gather at a node with nothing walkable round it goes to the nearest of the same
// kind that has, or nowhere; as the simulation's nodeOpen (economy.ts).

import assert from "node:assert/strict";
import { test } from "node:test";
import { sendTarget, type Depot } from "../src/game/depot.ts";
import { enclosedText, gatherAt, nodeOpen, reachable, type ReachCells, type ReachNode } from "../src/game/reach.ts";
import { NodeKind, Resource, Terrain } from "../src/sim.ts";

const SIZE = 12;

/** Open ground, these nodes on it, these cells rock or built. */
function cells(nodes: readonly ReachNode[], rock: [number, number][] = [], built: [number, number][] = []): ReachCells {
  const ground = new Uint8Array(SIZE * SIZE).fill(Terrain.Open);
  for (const [x, y] of rock) ground[y * SIZE + x] = Terrain.Blocked;
  const nodeAt = new Int32Array(SIZE * SIZE).fill(-1);
  for (const n of nodes) if (n.amount > 0) nodeAt[n.cy * SIZE + n.cx] = n.id;
  const b = new Uint8Array(SIZE * SIZE);
  for (const [x, y] of built) b[y * SIZE + x] = 1;
  return { size: SIZE, ground, nodeAt, built: b };
}

/** A 3 × 3 wood (ids 1–9, row by row from (4, 4)): the middle one, 5 at (5, 5), has trees on all eight sides. */
function wood(): ReachNode[] {
  const out: ReachNode[] = [];
  for (let k = 0; k < 9; k++) out.push({ id: k + 1, kind: NodeKind.Tree, cx: 4 + (k % 3), cy: 4 + Math.floor(k / 3), amount: 100 });
  return out;
}

test("nodeOpen: one walkable cell of the eight is enough; trees, rock and buildings that block are not walkable", () => {
  const w = wood();
  const c = cells(w);
  assert.equal(nodeOpen(c, w[4]), false, "the middle tree: trees all round");
  assert.equal(nodeOpen(c, w[0]), true, "a corner tree: open ground beside it");
  // Its outer five cells shut: (3, 3), (4, 3), (5, 3) rock, (3, 4), (3, 5) a building.
  const shut = cells(w, [[3, 3], [4, 3], [5, 3]], [[3, 4], [3, 5]]);
  assert.equal(nodeOpen(shut, w[0]), false, "rock and a building round the corner tree");
  // The map's edge is not walkable.
  const edge: ReachNode = { id: 20, kind: NodeKind.Tree, cx: 0, cy: 0, amount: 100 };
  assert.equal(nodeOpen(cells([edge], [[1, 0], [0, 1], [1, 1]]), edge), false, "a corner of the map, shut on its three sides");
  // Nothing left: not open.
  assert.equal(nodeOpen(c, { ...w[0], amount: 0 }), false);
});

test("a tree cut down opens the one behind it (its cell walkable once it has nothing left)", () => {
  const w = wood();
  w[1] = { ...w[1], amount: 0 };
  assert.equal(nodeOpen(cells(w), w[4]), true);
});

test("gatherAt: an open node itself; an enclosed one the nearest open one of its kind (ties: the lower id); none: null", () => {
  const w = wood();
  const c = cells(w);
  assert.equal(gatherAt(c, w, 1), 1, "open: itself");
  // The middle: its four straight neighbours (2, 4, 6, 8) are 1 away, all open: the lowest id.
  assert.equal(gatherAt(c, w, 5), 2);
  // A gold mine nearer than any tree is not wood.
  const withGold = [...w, { id: 30, kind: NodeKind.GoldMine, cx: 5, cy: 3, amount: 500 }];
  assert.equal(gatherAt(cells(withGold), withGold, 5), 2);
  // Every other tree shut too (the wood walled in by rock): nowhere.
  const ring: [number, number][] = [];
  for (let x = 3; x <= 7; x++) ring.push([x, 3], [x, 7]);
  for (let y = 4; y <= 6; y++) ring.push([3, y], [7, y]);
  assert.equal(gatherAt(cells(w, ring), w, 5), null);
  // An id it does not know: sent as asked (the simulation answers).
  assert.equal(gatherAt(c, w, 99), 99);
});

test("enclosedText: what the page says, by kind", () => {
  assert.equal(enclosedText(NodeKind.Tree, true), "這棵樹被圍住了，改去採旁邊的");
  assert.equal(enclosedText(NodeKind.Tree, false), "這棵樹被圍住了，採不到");
  assert.equal(enclosedText(NodeKind.GoldMine, true), "這座金礦被圍住了，改去採旁邊的");
  assert.equal(enclosedText(NodeKind.Berries, false), "這叢野果被圍住了，採不到");
});

test("多派 (a depot's ＋) picks among the open ones: the nearest trees to the camp shut in, the nearest open one instead", () => {
  // The wood (4, 4)–(6, 6) walled in by rock but on its east side (x = 7): only the east column (ids 3, 6, 9) is open.
  // A lumber camp west of it, (1, 4)–(2, 5): the west column (ids 1, 4, 7) is nearest, 1.5 cells off, and shut in.
  const w = wood();
  const rock: [number, number][] = [];
  for (let x = 3; x <= 7; x++) rock.push([x, 3], [x, 7]);
  for (let y = 4; y <= 6; y++) rock.push([3, y]);
  const c = cells(w, rock);
  const camp: Depot = { id: 1, cx: 1, cy: 4, size: 2, accepts: [Resource.Wood] };
  assert.deepEqual(sendTarget(camp, Resource.Wood, w, [], [camp]), { node: 1 }, "every tree: (4, 4), shut in");
  assert.equal(nodeOpen(c, w[0]), false);
  const open = reachable(c, w);
  assert.deepEqual(
    open.map((n) => n.id),
    [3, 6, 9],
    "the east column only",
  );
  assert.deepEqual(sendTarget(camp, Resource.Wood, open, [], [camp]), { node: 3 }, "the nearest open one: (6, 4)");
});
