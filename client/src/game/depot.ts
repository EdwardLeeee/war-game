// 點存放建築派村民 (D-066, user 2026-10-07: 「點擊糧倉、伐木場、礦場點擊後可以分配村民」): a tap
// on our granary, lumber camp or mine shows how many villagers gather there, with − and +. The
// main city shows none of it (D-070: 「主城的那個附近在彩的村民沒有用，拿掉」), though it still
// counts as a depot. A villager counts at the one depot it brings its load back to: the nearest
// of ours that takes that resource, measured from where it gathers (a node, or the farm it
// works). So every villager counts once, and a lumber camp's count leaves out those who bring
// their wood to the main city.
//
// +: one at a time; idle villagers first, then those gathering another resource, nearest to
// the depot first. Never those on the crystal vein (sent there by hand only, GDD §4) or building
// or repairing. Wood, gold and crystal go to the nearest tree, gold mine or crystal vein within
// DEPOT_REACH of the depot; food to the nearest farm nobody works, else berries. Food, wood and gold
// only where this depot is the nearest one taking it (ceo 2026-12-01: a granary by the main city sent
// its villager to a field nearer the main city, counted there, and its own count never moved — on the
// real simulation, client's probe on main 64e7d5be); none such: nobody goes, and it says so.
// −: the one gathering here farthest from the depot (ceo 2026-10-07), sent to gather what 經濟分配 is shortest of
// besides this resource (the user 2026-12-02, A: given back to the ratio, it was often sent straight back here, and the
// count never moved); takeTarget.
// The mine's 晶 row (the user 2026-10-20: 「礦場目前不能把村民叫過去採集晶礦，要修一下」): its +
// is a player's own order like a tap on the vein, so the economy ratio leaves the villager there.

import { BuildingType, NodeKind, Resource } from "../sim.ts";

/** Cells from a depot's footprint within which + looks for trees, gold, farms and berries. */
export const DEPOT_REACH = 10;

/** The resources a depot row is shown for. */
export const DEPOT_RESOURCES: readonly Resource[] = [Resource.Food, Resource.Wood, Resource.Gold, Resource.Crystal];

/** A depot row's word for its resource, as the resource bar writes it. */
export const DEPOT_WORD: Record<number, string> = { [Resource.Food]: "糧", [Resource.Wood]: "木", [Resource.Gold]: "金", [Resource.Crystal]: "晶" };

/** The resource rows the panel of this building of ours shows: none for the main city (D-070). */
export function panelResources(type: number, accepts: readonly number[], crystal = true): Resource[] {
  if (type === BuildingType.MainCity) return [];
  // D-135: without crystal the mine still takes it in the tables (always 0), but has no 晶 row.
  return DEPOT_RESOURCES.filter((r) => accepts.includes(r) && (crystal || r !== Resource.Crystal));
}

/** One own villager as the depot panel needs it (cells). */
export interface Worker {
  id: number;
  x: number;
  y: number;
  /** The resource it gathers, or null. */
  gathers: Resource | null;
  /** Where it gathers: the node's cell centre or the farm's centre; null when it gathers nothing. */
  at: { x: number; y: number } | null;
  idle: boolean;
  /** Building, repairing or on the crystal vein: a tap on a depot never sends it elsewhere. */
  busy: boolean;
}

/** One own finished depot (cells). */
export interface Depot {
  id: number;
  cx: number;
  cy: number;
  size: number;
  accepts: readonly number[];
}

/** Distance from a point to a building's footprint (0 inside it). */
export function toFootprint(p: { x: number; y: number }, d: Pick<Depot, "cx" | "cy" | "size">): number {
  const dx = Math.max(d.cx - p.x, 0, p.x - (d.cx + d.size));
  const dy = Math.max(d.cy - p.y, 0, p.y - (d.cy + d.size));
  return Math.hypot(dx, dy);
}

/** The depot a load of `resource` gathered at `at` goes back to: the nearest that takes it (ties: lower id). */
export function depotFor(at: { x: number; y: number }, resource: Resource, depots: readonly Depot[]): number | null {
  let best: Depot | null = null;
  let bestD = Infinity;
  for (const d of depots) {
    if (!d.accepts.includes(resource)) continue;
    const dist = toFootprint(at, d);
    if (dist < bestD || (dist === bestD && best !== null && d.id < best.id)) {
      best = d;
      bestD = dist;
    }
  }
  return best?.id ?? null;
}

/** The villagers who bring `resource` back to this depot. */
export function workersAt(workers: readonly Worker[], depots: readonly Depot[], depot: number, resource: Resource): Worker[] {
  return workers.filter((w) => w.gathers === resource && w.at !== null && depotFor(w.at, resource, depots) === depot);
}

const nearestFirst = (d: Depot) => (a: Worker, b: Worker) => toFootprint(a, d) - toFootprint(b, d) || a.id - b.id;

/** Whom + sends to gather `resource` for this depot, or null when nobody may go. */
export function pickToSend(workers: readonly Worker[], depot: Depot, resource: Resource): number | null {
  const free = workers.filter((w) => !w.busy);
  const idle = free.filter((w) => w.idle).sort(nearestFirst(depot));
  if (idle.length > 0) return idle[0].id;
  const others = free.filter((w) => !w.idle && w.gathers !== null && w.gathers !== resource && w.gathers !== Resource.Crystal).sort(nearestFirst(depot));
  return others[0]?.id ?? null;
}

/** Whom − takes from this depot: of those gathering here, the farthest from it (ties: higher id). */
export function pickToTake(workers: readonly Worker[], depots: readonly Depot[], depot: Depot, resource: Resource): number | null {
  const here = workersAt(workers, depots, depot.id, resource).sort((a, b) => toFootprint(b, depot) - toFootprint(a, depot) || b.id - a.id);
  return here[0]?.id ?? null;
}

/** A node the depot may send to (cells; known, not used up). */
export interface DepotNode {
  id: number;
  kind: number;
  cx: number;
  cy: number;
  amount: number;
}

/** One own finished farm (cells), and whether someone works it or walks to it. */
export interface DepotFarm {
  id: number;
  cx: number;
  cy: number;
  size: number;
  taken: boolean;
}

export type SendTarget = { node: number } | { farm: number } | { error: string };

const NODE_FOR: Partial<Record<Resource, number>> = { [Resource.Wood]: NodeKind.Tree, [Resource.Gold]: NodeKind.GoldMine, [Resource.Crystal]: NodeKind.CrystalVein };
// One depot row each: food the granary's, wood the lumber camp's, gold and crystal the mine's (the main city has none, D-070).
const NOTHING_NEAR: Partial<Record<Resource, string>> = { [Resource.Wood]: "這座伐木場附近沒有樹", [Resource.Gold]: "這座礦場附近沒有金礦", [Resource.Crystal]: "附近沒有晶脈" };
export const NO_FARM_TEXT = "這座糧倉附近沒有空田";

/** The resources 經濟分配 shares out, in its order (sim economy.ts). */
const SHARED = [Resource.Food, Resource.Wood, Resource.Gold] as const;

/**
 * － (the user 2026-12-02 chose A, 「派去別種最缺的資源」): where the one let go from `from` gathers instead, by hand. Of
 * food, wood and gold but `from`, the furthest below its share of the economy ratio (`ratio`, percent), as the simulation
 * hands out idle villagers (economy.ts: ratio × all its villagers − 100 × those on it, the most first; ties: the lower),
 * the first with somewhere to go: food the nearest farm nobody works, else berries; wood the nearest tree; gold the nearest
 * gold mine (ties: lower id). Null: nowhere (then he is given back to the ratio, `release`, as before).
 */
export function takeTarget(
  who: { x: number; y: number },
  from: Resource,
  ratio: readonly number[],
  workers: readonly Worker[],
  nodes: readonly DepotNode[],
  farms: readonly DepotFarm[],
): { resource: Resource; to: { node: number } | { farm: number } } | null {
  const { count, total } = ratioCounts(workers);
  const order = SHARED.filter((r) => r !== from).sort((a, b) => (ratio[b] ?? 0) * total - 100 * count[b] - ((ratio[a] ?? 0) * total - 100 * count[a]) || a - b);
  const far = (p: { x: number; y: number }) => Math.hypot(p.x - who.x, p.y - who.y);
  const nearest = <T extends { id: number }>(list: T[], at: (t: T) => { x: number; y: number }): T | null => list.sort((a, b) => far(at(a)) - far(at(b)) || a.id - b.id)[0] ?? null;
  const nodeAt = (n: DepotNode) => ({ x: n.cx + 0.5, y: n.cy + 0.5 });
  for (const r of order) {
    if (r === Resource.Food) {
      const farm = nearest(
        farms.filter((f) => !f.taken),
        (f) => ({ x: f.cx + f.size / 2, y: f.cy + f.size / 2 }),
      );
      if (farm !== null) return { resource: r, to: { farm: farm.id } };
      const berries = nearest(
        nodes.filter((n) => n.kind === NodeKind.Berries && n.amount > 0),
        nodeAt,
      );
      if (berries !== null) return { resource: r, to: { node: berries.id } };
      continue;
    }
    const node = nearest(
      nodes.filter((n) => n.kind === NODE_FOR[r] && n.amount > 0),
      nodeAt,
    );
    if (node !== null) return { resource: r, to: { node: node.id } };
  }
  return null;
}

/** 經濟分配 as the simulation counts it: villagers on food, wood and gold, and all of them (those idle too). */
export function ratioCounts(workers: readonly Worker[]): { count: number[]; total: number } {
  const count = SHARED.map((r) => workers.filter((w) => w.gathers === r).length);
  return { count, total: count.reduce((a, b) => a + b, 0) + workers.filter((w) => w.idle && !w.busy && w.gathers === null).length };
}

/** Of food, wood and gold but `not`, the one furthest below its share (as takeTarget; ties: the lower). */
export function shortest(ratio: readonly number[], workers: readonly Worker[], not: Resource): Resource {
  const { count, total } = ratioCounts(workers);
  return SHARED.filter((r) => r !== not).sort((a, b) => (ratio[b] ?? 0) * total - 100 * count[b] - ((ratio[a] ?? 0) * total - 100 * count[a]) || a - b)[0];
}

/**
 * ＋／－ move one villager by hand (the user 2026-12-02, A2): 經濟分配 moves one villager's share with him, `from` to
 * `to` (round(100 / all its villagers) percent, as far as the shares allow), or the ratio, wanting `from` filled
 * again, sent another there (#619's run: the count never moved). Null: nothing to move (the same, or a share of 0).
 */
export function shiftRatio(ratio: readonly number[], from: Resource, to: Resource, total: number): [number, number, number] | null {
  if (from === to || from > Resource.Gold || to > Resource.Gold || total <= 0) return null;
  const d = Math.min(Math.round(100 / total), ratio[from] ?? 0, 100 - (ratio[to] ?? 0));
  if (d <= 0) return null;
  const out = [ratio[0] ?? 0, ratio[1] ?? 0, ratio[2] ?? 0];
  out[from as number] -= d;
  out[to as number] += d;
  return [out[0], out[1], out[2]];
}

/** Where + sends a villager to gather `resource` for this depot: the nearest within DEPOT_REACH (ties: lower id). */
export function sendTarget(depot: Depot, resource: Resource, nodes: readonly DepotNode[], farms: readonly DepotFarm[], depots: readonly Depot[]): SendTarget {
  // Crystal keeps going where it may, the message saying where it goes (crystalSentText; the user 2026-10-20).
  const ours = (p: { x: number; y: number }) => resource === Resource.Crystal || depotFor(p, resource, depots) === depot.id;
  const nearest = <T extends { id: number }>(list: T[], at: (t: T) => { x: number; y: number }): T | null =>
    list
      .filter((t) => ours(at(t)))
      .map((t) => ({ t, d: toFootprint(at(t), depot) }))
      .filter((e) => e.d <= DEPOT_REACH)
      .sort((a, b) => a.d - b.d || a.t.id - b.t.id)[0]?.t ?? null;
  const nodeAt = (n: DepotNode) => ({ x: n.cx + 0.5, y: n.cy + 0.5 });
  if (resource === Resource.Food) {
    const farm = nearest(
      farms.filter((f) => !f.taken),
      (f) => ({ x: f.cx + f.size / 2, y: f.cy + f.size / 2 }),
    );
    if (farm !== null) return { farm: farm.id };
    const berries = nearest(
      nodes.filter((n) => n.kind === NodeKind.Berries && n.amount > 0),
      nodeAt,
    );
    return berries !== null ? { node: berries.id } : { error: NO_FARM_TEXT };
  }
  const kind = NODE_FOR[resource];
  const node = kind === undefined ? null : nearest(
    nodes.filter((n) => n.kind === kind && n.amount > 0),
    nodeAt,
  );
  return node !== null ? { node: node.id } : { error: NOTHING_NEAR[resource] ?? "附近沒有可以採的資源" };
}

/**
 * What + on the mine's 晶 row says (ceo 2026-10-20): sent; and when the vein is nearer another
 * building that takes crystal (the main city), that the crystal goes there, for the mine's count
 * does not grow then.
 */
export function crystalSentText(here: number, goesTo: number | null, name: string): string {
  return goesTo === null || goesTo === here ? "已派 1 名去採晶" : `已派 1 名去採晶，晶會送回${name}`;
}
