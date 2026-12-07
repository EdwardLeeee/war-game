// 點存放建築派村民 (D-066): whom a depot counts, whom + sends and where, whom − takes.

import assert from "node:assert/strict";
import { test } from "node:test";
import { DEPOT_REACH, type Depot, depotFor, NO_FARM_TEXT, panelResources, pickToSend, pickToTake, ratioCounts, sendTarget, shiftRatio, shortest, takeTarget, toFootprint, type Worker, workersAt } from "../src/game/depot.ts";
import { BuildingType, NodeKind, Resource } from "../src/sim.ts";

const W = (id: number, x: number, y: number, gathers: Resource | null, at: { x: number; y: number } | null, idle = false, busy = false): Worker => ({ id, x, y, gathers, at, idle, busy });
// A main city (everything), a lumber camp and a granary, in cells.
const city: Depot = { id: 1, cx: 10, cy: 10, size: 4, accepts: [Resource.Food, Resource.Wood, Resource.Gold, Resource.Crystal] };
const camp: Depot = { id: 2, cx: 30, cy: 10, size: 2, accepts: [Resource.Wood] };
const granary: Depot = { id: 3, cx: 10, cy: 30, size: 2, accepts: [Resource.Food] };
const depots = [city, camp, granary];

test("距離：到建築占地的距離，在占地裡是 0", () => {
  assert.equal(toFootprint({ x: 12, y: 12 }, city), 0);
  assert.equal(toFootprint({ x: 17, y: 12 }, city), 3);
  assert.equal(toFootprint({ x: 17, y: 18 }, city), 5);
});

test("在哪裡採：每名村民只算在他送回的那一棟，離採的地方最近、收這種資源的", () => {
  assert.equal(depotFor({ x: 25, y: 11 }, Resource.Wood, depots), camp.id, "the camp is nearer than the city");
  assert.equal(depotFor({ x: 18, y: 11 }, Resource.Wood, depots), city.id);
  assert.equal(depotFor({ x: 25, y: 11 }, Resource.Gold, depots), city.id, "the camp takes no gold");
  assert.equal(depotFor({ x: 11, y: 27 }, Resource.Food, depots), granary.id);
  assert.equal(depotFor({ x: 1, y: 1 }, Resource.Food, [camp]), null, "nowhere takes it");
  const workers = [
    W(1, 24, 11, Resource.Wood, { x: 25, y: 11 }),
    W(2, 17, 11, Resource.Wood, { x: 18, y: 11 }),
    W(3, 11, 26, Resource.Food, { x: 11, y: 27 }),
    W(4, 12, 9, null, null, true),
  ];
  assert.deepEqual(workersAt(workers, depots, camp.id, Resource.Wood).map((w) => w.id), [1]);
  assert.deepEqual(workersAt(workers, depots, city.id, Resource.Wood).map((w) => w.id), [2]);
  assert.deepEqual(workersAt(workers, depots, city.id, Resource.Food).map((w) => w.id), [], "the farmer by the granary counts there");
  assert.deepEqual(workersAt(workers, depots, granary.id, Resource.Food).map((w) => w.id), [3]);
});

test("＋派誰：閒置的先，近的先；沒有閒置的才從採別種資源的挑；蓋房子、修理的不挑", () => {
  const idleFar = W(1, 40, 40, null, null, true);
  const idleNear = W(2, 16, 12, null, null, true);
  const woodNear = W(3, 15, 11, Resource.Wood, { x: 16, y: 11 });
  const goldFar = W(4, 20, 20, Resource.Gold, { x: 21, y: 20 });
  const builder = W(6, 14, 12, null, null, false, true);
  assert.equal(pickToSend([idleFar, idleNear, woodNear, goldFar, builder], city, Resource.Wood), 2, "idle and near");
  assert.equal(pickToSend([idleFar, woodNear, goldFar], city, Resource.Wood), 1, "an idle one, however far, before anyone working");
  assert.equal(pickToSend([woodNear, builder, goldFar], city, Resource.Wood), 4, "not those on wood already, nor building");
  assert.equal(pickToSend([woodNear, goldFar], city, Resource.Gold), 3);
  assert.equal(pickToSend([builder, woodNear], city, Resource.Wood), null);
  // A builder that is idle-flagged does not go either (busy wins).
  assert.equal(pickToSend([W(7, 12, 12, null, null, true, true)], city, Resource.Wood), null);
});

test("－拿誰：在這裡採的人裡，離這棟最遠的那一名；沒有人就是 null", () => {
  const workers = [W(1, 17, 11, Resource.Wood, { x: 18, y: 11 }), W(2, 19, 11, Resource.Wood, { x: 20, y: 11 }), W(3, 25, 11, Resource.Wood, { x: 26, y: 11 })];
  assert.equal(pickToTake(workers, depots, city, Resource.Wood), 2, "3 brings its wood to the camp");
  assert.equal(pickToTake(workers, depots, camp, Resource.Wood), 3);
  assert.equal(pickToTake(workers, depots, city, Resource.Gold), null);
});

test("＋派去哪：木、金去 10 格內最近的樹、金礦；糧先去沒人種的田，再去野果，都沒有就提示先蓋田", () => {
  const nodes = [
    { id: 10, kind: NodeKind.Tree, cx: 20, cy: 11, amount: 100 },
    { id: 11, kind: NodeKind.Tree, cx: 16, cy: 11, amount: 100 },
    { id: 12, kind: NodeKind.Tree, cx: 15, cy: 12, amount: 0 },
    { id: 13, kind: NodeKind.GoldMine, cx: 10, cy: 10 + 4 + DEPOT_REACH + 2, amount: 800 },
    { id: 14, kind: NodeKind.Berries, cx: 9, cy: 15, amount: 50 },
  ];
  assert.deepEqual(sendTarget(city, Resource.Wood, nodes, [], [city]), { node: 11 }, "the nearest tree left");
  assert.deepEqual(sendTarget(city, Resource.Gold, nodes, [], [city]), { error: "這座礦場附近沒有金礦" }, "beyond reach");
  const farms = [
    { id: 20, cx: 15, cy: 10, size: 3, taken: true },
    { id: 21, cx: 16, cy: 14, size: 3, taken: false },
  ];
  assert.deepEqual(sendTarget(city, Resource.Food, nodes, farms, [city]), { farm: 21 }, "a free farm before berries");
  assert.deepEqual(sendTarget(city, Resource.Food, nodes, [farms[0]], [city]), { node: 14 }, "berries when every farm is worked");
  assert.deepEqual(sendTarget(city, Resource.Food, [], [], [city]), { error: NO_FARM_TEXT });
  assert.equal(NO_FARM_TEXT, "這座糧倉附近沒有空田");
});

test("＋只派去最近的倉庫是這一棟的地方（ceo 2026-12-01：主城旁的糧倉派人去主城旁的田，算給主城，糧倉的人數不變）；沒有就說，不派", () => {
  // A granary south of the city; field A between them (nearer the city), field B beyond the granary (its own).
  const granary2: Depot = { id: 5, cx: 12, cy: 22, size: 2, accepts: [Resource.Food] };
  const all = [city, granary2];
  const fieldA = { id: 40, cx: 11, cy: 15, size: 3, taken: false };
  const fieldB = { id: 41, cx: 12, cy: 29, size: 3, taken: false };
  assert.equal(depotFor({ x: 12.5, y: 16.5 }, Resource.Food, all), city.id, "field A's food goes to the city");
  assert.deepEqual(sendTarget(granary2, Resource.Food, [], [fieldA], all), { error: "這座糧倉附近沒有空田" }, "not the city's field");
  assert.deepEqual(sendTarget(granary2, Resource.Food, [], [fieldA, fieldB], all), { farm: 41 }, "its own, though A is nearer");
  // Berries alike.
  const berriesByCity = { id: 42, kind: NodeKind.Berries, cx: 12, cy: 15, amount: 50 };
  assert.deepEqual(sendTarget(granary2, Resource.Food, [berriesByCity], [], all), { error: "這座糧倉附近沒有空田" });
  // A lumber camp south of the city: a tree by the city is the city's.
  const camp2: Depot = { id: 6, cx: 10, cy: 19, size: 2, accepts: [Resource.Wood] };
  const byCity = { id: 43, kind: NodeKind.Tree, cx: 12, cy: 15, amount: 100 };
  const own = { id: 44, kind: NodeKind.Tree, cx: 11, cy: 24, amount: 100 };
  assert.deepEqual(sendTarget(camp2, Resource.Wood, [byCity], [], [city, camp2]), { error: "這座伐木場附近沒有樹" });
  assert.deepEqual(sendTarget(camp2, Resource.Wood, [byCity, own], [], [city, camp2]), { node: 44 });
  // A mine (the rules' takes crystal too, always 0): its gold near the main city goes there.
  const mine2: Depot = { id: 7, cx: 10, cy: 19, size: 2, accepts: [Resource.Gold, Resource.Crystal] };
  const gold = { id: 46, kind: NodeKind.GoldMine, cx: 12, cy: 15, amount: 400 };
  assert.deepEqual(sendTarget(mine2, Resource.Gold, [gold], [], [city, mine2]), { error: "這座礦場附近沒有金礦" });
});

test("面板：糧倉、伐木場、礦場各一列；主城不顯示（D-070），但照樣算存放建築", () => {
  const all = [Resource.Food, Resource.Wood, Resource.Gold, Resource.Crystal];
  assert.deepEqual(panelResources(BuildingType.MainCity, all), [], "「主城的那個附近在彩的村民沒有用，拿掉」");
  assert.deepEqual(panelResources(BuildingType.Granary, [Resource.Food]), [Resource.Food]);
  assert.deepEqual(panelResources(BuildingType.LumberCamp, [Resource.Wood]), [Resource.Wood]);
  assert.deepEqual(panelResources(BuildingType.Mine, [Resource.Gold, Resource.Crystal]), [Resource.Gold]);
  assert.deepEqual(panelResources(BuildingType.House, []), []);
  // Wood brought to the city is the city's: the camp does not count it.
  const workers = [W(1, 17, 11, Resource.Wood, { x: 18, y: 11 }), W(2, 25, 11, Resource.Wood, { x: 26, y: 11 })];
  assert.deepEqual(workersAt(workers, depots, camp.id, Resource.Wood).map((w) => w.id), [2]);
});

test("沒有魔晶時（D-135）礦場只有「金」那行：規則裡礦場照舊收魔晶（那格永遠是 0），畫面不列", () => {
  const mine = [Resource.Gold, Resource.Crystal];
  assert.deepEqual(panelResources(BuildingType.Mine, mine), [Resource.Gold]);
  assert.deepEqual(panelResources(BuildingType.LumberCamp, [Resource.Wood]), [Resource.Wood]);
});

test("－讓他去採經濟分配最缺的另一種（使用者 2026-12-02 選 A）：照模擬的算法（比例 × 全部 − 100 × 在採的），不是這一種；糧去沒人種的田、再去野果；都沒地方去就是 null（照舊交給經濟分配）", () => {
  const who = { x: 20, y: 20 };
  // 4 on wood, 1 on food, 1 on gold, 1 idle: 7 in all. Ratio 40/40/20: food 280 − 100 = 180 short, gold 140 − 100 = 40.
  const workers = [
    W(1, 20, 20, Resource.Wood, { x: 21, y: 20 }),
    W(2, 22, 20, Resource.Wood, { x: 23, y: 20 }),
    W(3, 24, 20, Resource.Wood, { x: 25, y: 20 }),
    W(4, 26, 20, Resource.Wood, { x: 27, y: 20 }),
    W(5, 10, 10, Resource.Food, { x: 11.5, y: 11.5 }),
    W(6, 30, 30, Resource.Gold, { x: 31, y: 31 }),
    W(7, 15, 15, null, null, true),
  ];
  const nodes = [
    { id: 50, kind: NodeKind.Berries, cx: 25, cy: 25, amount: 40 },
    { id: 51, kind: NodeKind.GoldMine, cx: 21, cy: 22, amount: 500 },
    { id: 52, kind: NodeKind.Tree, cx: 20, cy: 21, amount: 100 },
  ];
  const farms = [
    { id: 60, cx: 10, cy: 10, size: 3, taken: true },
    { id: 61, cx: 30, cy: 10, size: 3, taken: false },
    { id: 62, cx: 14, cy: 18, size: 3, taken: false },
  ];
  assert.deepEqual(takeTarget(who, Resource.Wood, [40, 40, 20], workers, nodes, farms), { resource: Resource.Food, to: { farm: 62 } }, "food is shortest: the nearest farm nobody works");
  assert.deepEqual(takeTarget(who, Resource.Wood, [40, 40, 20], workers, nodes, [farms[0]]), { resource: Resource.Food, to: { node: 50 } }, "every farm worked: berries");
  assert.deepEqual(takeTarget(who, Resource.Wood, [40, 40, 20], workers, [nodes[1], nodes[2]], [farms[0]]), { resource: Resource.Gold, to: { node: 51 } }, "no food anywhere: the next shortest, gold");
  // Gold shorter than food now (10/30/60): gold first, though wood is the shortest of all — never this resource.
  assert.deepEqual(takeTarget(who, Resource.Food, [10, 30, 60], workers, nodes, farms), { resource: Resource.Gold, to: { node: 51 } });
  assert.deepEqual(takeTarget(who, Resource.Wood, [40, 40, 20], workers, [nodes[2]], [farms[0]]), null, "only trees: nowhere else");
  // Even shares: the lower resource (food) first, as the simulation's ties.
  assert.deepEqual(takeTarget(who, Resource.Gold, [50, 50, 0], [W(8, 1, 1, Resource.Food, { x: 1, y: 1 }), W(9, 2, 2, Resource.Wood, { x: 2, y: 2 })], nodes, [farms[2]]), { resource: Resource.Food, to: { farm: 62 } });
});

test("＋／－ 連經濟分配一起移一名的份量（使用者 2026-12-02 選 A2）：round(100 ÷ 全部村民) 個百分點，從那一種移到另一種；份量不夠就移到 0 為止；同一種或沒得移是 null", () => {
  assert.deepEqual(shiftRatio([40, 40, 20], Resource.Wood, Resource.Food, 20), [45, 35, 20], "20 villagers: 5 points");
  assert.deepEqual(shiftRatio([40, 40, 20], Resource.Wood, Resource.Gold, 7), [40, 26, 34], "7 villagers: 14 points");
  assert.deepEqual(shiftRatio([90, 5, 5], Resource.Wood, Resource.Food, 4), [95, 0, 5], "no more than wood has");
  assert.deepEqual(shiftRatio([98, 1, 1], Resource.Wood, Resource.Food, 4), [99, 0, 1], "no more than food has room for");
  assert.equal(shiftRatio([40, 40, 20], Resource.Wood, Resource.Wood, 10), null);
  assert.equal(shiftRatio([40, 0, 60], Resource.Wood, Resource.Food, 10), null, "wood at 0");
  assert.equal(shiftRatio([40, 40, 20], Resource.Wood, Resource.Food, 0), null);
  // As the simulation counts them: those idle in all.
  const workers = [W(1, 0, 0, Resource.Wood, { x: 1, y: 1 }), W(2, 0, 0, Resource.Food, { x: 1, y: 1 }), W(3, 0, 0, null, null, true), W(4, 0, 0, null, null, false, true)];
  assert.deepEqual(ratioCounts(workers), { count: [1, 1, 0], total: 3 });
  // One each on food and wood, three in all. 40/40/20: food 40 × 3 − 100 = 20, gold 60: gold. 70/20/10: food 110, gold 30: food.
  assert.equal(shortest([40, 40, 20], workers, Resource.Wood), Resource.Gold);
  assert.equal(shortest([70, 20, 10], workers, Resource.Wood), Resource.Food);
});
