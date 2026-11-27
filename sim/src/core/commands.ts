// Validating and applying commands at the start of their tick. A rejected command changes
// nothing and returns a Reject code; it is still written to the log, so a replay rejects
// it the same way. Kinds whose systems come in later PRs are rejected with NotAvailable.
// Checks run in the order written below; the first failure is the reason reported.

import {
  Action,
  BuildingFlag,
  BuildingType,
  type Command,
  CELL,
  CELL_SHIFT,
  crossingTerrain,
  GameOverReason,
  NodeKind,
  Order,
  PlaceBit,
  Reject,
  Resource,
  type SimEvent,
  Stance,
  TownChoice,
  TownState,
  UnitFlag,
  UnitType,
} from "../protocol.ts";
import { IDENTITY, footprintCentre, isReflection, toCanon } from "../frame.ts";
import { checkPlacement } from "../placement.ts";
import { type Economy, nodeOpen, shiftQueue } from "./economy.ts";
import { clamp, DIR16_X, DIR16_Y, dir16, idiv, isqrt } from "./fixed.ts";
import { autoFacing, validFacing } from "./facing.ts";
import type { Fog } from "./fog.ts";
import { nearestWalkable } from "./paths.ts";
import {
  AUTO_TRAIN,
  autoBuilders,
  BUILDINGS,
  CANNON,
  FARMLAND_REACH,
  FORMATION_LOOSE_SPACING,
  FORMATION_SPACING,
  MAGE_CAP,
  MARCH_ORDER,
  OUTPOST,
  OUTPOST_FACING,
  OUTPOST_HIDE,
  QUEUE_MAX,
  rank,
  RETREAT_OWN_SPEED,
  CAVALRY,
  MARKET,
  SIEGE,
  GARRISON,
  GARRISON_TYPES,
  TOWER_REACH,
  TOWERS,
  TOWN_ONCE,
  TOWNS,
  UNITS,
  GATE,
  TOWN_GUARD,
  WALLS,
} from "./rules.ts";
import { openLine } from "./steer.ts";
import { mages, queuedUnits } from "./training.ts";
import { rectDist2, startCast } from "./units.ts";
import type { World } from "./world.ts";
import { repairTicks, tutorialEvent } from "./tutorial.ts";

export interface CommandContext {
  w: World;
  fog: Fog;
  econ: Economy;
  /** Next formation group id. */
  nextGroup: { value: number };
  /** An event for player `to` (D-101: `traded`). */
  emit?: (to: number, ev: SimEvent) => void;
}

/** Own, living units named in the command, in id order (duplicates dropped). */
function ownUnits(w: World, p: number, ids: number[]): number[] {
  if (!Array.isArray(ids)) return [];
  const slots: number[] = [];
  for (const id of ids) {
    if (!Number.isInteger(id)) continue;
    const s = w.unit(id);
    if (s >= 0 && w.units.col.owner[s] === p && !slots.includes(s)) slots.push(s);
  }
  return slots.sort((a, b) => a - b);
}

/**
 * Farmers the player sends somewhere (move, retreat, stop, attack) wait there once idle;
 * giving them work (gather, build, repair) ends that (GDD section 4, `stay`).
 */
function placed(w: World, slots: number[], stay: boolean): void {
  const u = w.units.col;
  for (const s of slots) {
    if (u.type[s] !== UnitType.Farmer) continue;
    u.stay[s] = stay ? 1 : 0;
    u.stayWait[s] = 0;
    // Any command takes a farmer off the job it was sent to by hand (`gather` sets it again).
    u.flags[s] &= ~UnitFlag.HandPicked;
  }
}

/** Once a command is accepted, farmers hidden by recall come out to follow it. */
function releaseAll(ctx: CommandContext, slots: number[]): void {
  for (const s of slots) ctx.econ.release(ctx.w, s);
}

/** The farmers among own units; NotOwner / NotAvailable when there are none. */
function ownFarmers(ctx: CommandContext, p: number, ids: number[]): number[] | Reject {
  const { w } = ctx;
  const all = ownUnits(w, p, ids);
  if (all.length === 0) return Reject.NotOwner;
  const farmers = all.filter((s) => w.units.col.type[s] === UnitType.Farmer);
  if (farmers.length === 0) return Reject.NotAvailable;
  return farmers;
}

/**
 * The farmers a build without farmers sends: player p's nearest to the footprint (ties: lower
 * id), autoBuilders(size) of them, leaving out farmers the player placed (stay), those building
 * or repairing, those hiding or on their way to hide (recall), and those on the crystal vein
 * (by hand only: taking them would quietly empty it). PROTOCOL.md 3.1.
 */
function pickBuilders(w: World, p: number, type: BuildingType, x: number, y: number): number[] {
  const u = w.units.col;
  const size = BUILDINGS[type].size;
  const free: { s: number; d: number }[] = [];
  for (let s = 0; s < w.units.count; s++) {
    if (u.owner[s] !== p || u.type[s] !== UnitType.Farmer || u.stay[s] === 1 || u.action[s] === Action.Garrisoned) continue;
    const o = u.order[s];
    if (o === Order.Build || o === Order.Repair || o === Order.Recall) continue;
    if (o === Order.Gather && u.onFarm[s] === 0 && u.orderTarget[s] >= 0 && w.nodeKind[u.orderTarget[s]] === NodeKind.CrystalVein) continue;
    free.push({ s, d: rectDist2(u.x[s], u.y[s], x, y, size) });
  }
  free.sort((a, b) => a.d - b.d || u.id[a.s] - u.id[b.s]);
  return free.slice(0, autoBuilders(size)).map((f) => f.s);
}

/** An own building by id: its slot, or -1. */
function ownBuilding(w: World, p: number, id: number): number {
  if (!Number.isInteger(id)) return -1;
  const s = w.building(id);
  return s >= 0 && w.buildings.col.owner[s] === p ? s : -1;
}

function afford(w: World, p: number, cost: { food: number; wood: number; gold: number; crystal: number }, n: number): boolean {
  const r = w.res;
  const o = p * 4;
  return (
    r[o + Resource.Food] >= cost.food * n &&
    r[o + Resource.Wood] >= cost.wood * n &&
    r[o + Resource.Gold] >= cost.gold * n &&
    r[o + Resource.Crystal] >= cost.crystal * n
  );
}

function pay(w: World, p: number, cost: { food: number; wood: number; gold: number; crystal: number }, n: number): void {
  const o = p * 4;
  w.res[o + Resource.Food] -= cost.food * n;
  w.res[o + Resource.Wood] -= cost.wood * n;
  w.res[o + Resource.Gold] -= cost.gold * n;
  w.res[o + Resource.Crystal] -= cost.crystal * n;
}

function cellOk(w: World, x: number, y: number): boolean {
  return Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < w.size && y < w.size;
}

/** 0 if applied, otherwise the reason it was rejected. */
export function applyCommand(ctx: CommandContext, cmd: Command): number {
  const { w } = ctx;
  if (w.over) return Reject.GameOver;
  const p = cmd.p;
  if (p !== 0 && p !== 1) return Reject.NotOwner;
  switch (cmd.c) {
    case "move":
    case "retreat": {
      const slots = ownUnits(w, p, cmd.u);
      if (slots.length === 0) return Reject.NotOwner;
      if (!cellOk(w, cmd.x, cmd.y)) return Reject.InvalidTarget;
      releaseAll(ctx, slots);
      formation(ctx, slots, cmd.x, cmd.y, cmd.c === "move" ? Order.Move : Order.Retreat);
      placed(w, slots, true);
      // The squad: one number for the units of one move (the formation's group); none on a retreat.
      for (const s of slots) w.units.col.squad[s] = cmd.c === "move" ? w.units.col.group[s] + 1 : 0;
      return 0;
    }
    case "attack": {
      const slots = ownUnits(w, p, cmd.u);
      if (slots.length === 0) return Reject.NotOwner;
      if (!targetable(ctx, p, cmd.target)) return Reject.InvalidTarget;
      releaseAll(ctx, slots);
      placed(w, slots, true);
      const u = w.units.col;
      // The squad of an attack: a number of its own (from the groups' sequence).
      const squad = ctx.nextGroup.value++ + 1;
      for (const s of slots) {
        u.order[s] = Order.Attack;
        u.orderTarget[s] = cmd.target;
        u.target[s] = cmd.target;
        u.group[s] = -1;
        u.speedCap[s] = 0;
        u.squad[s] = squad;
      }
      return 0;
    }
    case "stop": {
      // Spearmen posted at an outpost (D-080) keep guarding it.
      const all = ownUnits(w, p, cmd.u).filter((s) => w.units.col.order[s] !== Order.Post);
      if (ownUnits(w, p, cmd.u).length === 0) return Reject.NotOwner;
      const u = w.units.col;
      // Soldiers hiding in a building stay inside and only drop their target (round 7).
      const slots = all.filter((s) => !hiding(w, s));
      for (const s of all) if (hiding(w, s)) u.target[s] = -1;
      releaseAll(ctx, slots);
      placed(w, slots, true);
      for (const s of slots) {
        u.order[s] = Order.None;
        u.orderTarget[s] = -1;
        u.target[s] = -1;
        u.group[s] = -1;
        u.speedCap[s] = 0;
        u.anchorX[s] = u.x[s];
        u.anchorY[s] = u.y[s];
      }
      return 0;
    }
    case "stance": {
      const slots = ownUnits(w, p, cmd.u);
      if (slots.length === 0) return Reject.NotOwner;
      if (cmd.stance !== Stance.Aggressive && cmd.stance !== Stance.Hold) return Reject.InvalidTarget;
      const u = w.units.col;
      for (const s of slots) {
        u.stance[s] = cmd.stance;
        if (cmd.stance === Stance.Hold && u.order[s] === Order.None) {
          u.anchorX[s] = u.x[s];
          u.anchorY[s] = u.y[s];
        }
      }
      return 0;
    }
    case "gather": {
      const farmers = ownFarmers(ctx, p, cmd.u);
      if (typeof farmers === "number") return farmers;
      const node = cmd.node;
      if (!Number.isInteger(node) || node < 0 || node >= w.nodeAmount.length) return Reject.InvalidTarget;
      if (ctx.fog.nodeSeen[p][node] < 0 || !nodeOpen(w, node)) return Reject.InvalidTarget;
      placed(w, farmers, false);
      for (const s of farmers) {
        ctx.econ.release(w, s);
        ctx.econ.gather(w, s, node, false);
        w.units.col.flags[s] |= UnitFlag.HandPicked;
      }
      return 0;
    }
    case "build": {
      // No farmers named: the simulation picks them (after the other checks).
      const auto = Array.isArray(cmd.u) && cmd.u.length === 0;
      let farmers: number[] = [];
      if (!auto) {
        const named = ownFarmers(ctx, p, cmd.u);
        if (typeof named === "number") return named;
        farmers = named;
      }
      const type = cmd.type;
      if (!Number.isInteger(type) || type < 0 || type >= BUILDINGS.length) return Reject.InvalidTarget;
      if (type === BuildingType.MainCity || type === BuildingType.TownTower) return Reject.NotAvailable;
      // Round 7 (D-061): arrow towers and stables only while their rules are on.
      if ((type === BuildingType.ArrowTower && !TOWERS.on) || (type === BuildingType.Stable && !CAVALRY.on)) return Reject.NotAvailable;
      // D-080: outposts only while their rules are on (post, unpost and outpost_mode fall to the default below).
      if (type === BuildingType.Outpost && !OUTPOST.on) return Reject.NotAvailable;
      // D-099: the siege works only while SIEGE is on.
      if (type === BuildingType.SiegeWorks && !SIEGE.on) return Reject.NotAvailable;
      // D-101: the market only while MARKET is on.
      if (type === BuildingType.Market && !MARKET.on) return Reject.NotAvailable;
      const info = BUILDINGS[type];
      if (!info.requires.every((r) => hasFinished(w, p, r))) return Reject.NotAvailable;
      const placement = placeCheck(ctx, p, type, cmd.x, cmd.y);
      if (placement !== 0) return placement;
      // D-165: the way an outpost faces, if given (other buildings' `dir` is left out, as before D-165).
      const facing = type === BuildingType.Outpost && OUTPOST_FACING.on;
      if (facing && cmd.dir !== undefined && !validFacing(cmd.dir)) return Reject.InvalidTarget;
      if (!afford(w, p, info.cost, 1)) return Reject.CannotAfford;
      if (auto) {
        farmers = pickBuilders(w, p, type, cmd.x, cmd.y);
        if (farmers.length === 0) return Reject.NoFarmer;
      }
      pay(w, p, info.cost, 1);
      const id = w.addBuilding(p, type, cmd.x, cmd.y, 1, 0);
      // D-119 (OUTPOST_HIDE): a new outpost holds (its spearmen stay in).
      if (type === BuildingType.Outpost && OUTPOST_HIDE.on) w.buildings.col.flags[w.building(id)] |= BuildingFlag.Hold;
      // D-165: given, or picked from the ground (core/facing.ts).
      if (facing) w.buildings.col.facing[w.building(id)] = cmd.dir ?? autoFacing(w, p, cmd.x, cmd.y, info.size);
      if (!info.walkable) pushOut(w, cmd.x, cmd.y, info.size);
      placed(w, farmers, false);
      const u = w.units.col;
      for (const s of farmers) {
        // Sent by the simulation: remember what it was gathering, to go back to it afterwards.
        const gathering = auto && u.order[s] === Order.Gather && u.orderTarget[s] >= 0;
        const resume = gathering ? u.orderTarget[s] : -1;
        const resumeFarm = gathering ? u.onFarm[s] : 0;
        ctx.econ.release(w, s);
        ctx.econ.work(w, s, Order.Build, id);
        u.autoBuild[s] = auto ? id : -1;
        u.resumeTarget[s] = resume;
        u.resumeFarm[s] = resumeFarm;
      }
      return 0;
    }
    case "repair": {
      const farmers = ownFarmers(ctx, p, cmd.u);
      if (typeof farmers === "number") return farmers;
      const bs = ownBuilding(w, p, cmd.building);
      if (bs < 0) return w.building(cmd.building) >= 0 ? Reject.NotOwner : Reject.InvalidTarget;
      const b = w.buildings.col;
      let order: number = Order.None;
      if (b.progress[bs] < 1000) order = Order.Build;
      else if (b.hp[bs] < w.maxHp(bs)) order = Order.Repair;
      else if (b.type[bs] === BuildingType.Farm) order = Order.Gather;
      if (order === Order.None) return Reject.NotAvailable;
      placed(w, farmers, false);
      if (order === Order.Gather) {
        // One farmer per farm, and the player's pick wins (the user, 2026-10-07: a farmer sent
        // to a farm someone worked could not go): the first named farmer works this farm; the
        // others named, then whoever worked it, go to the nearest farm of the player's nobody
        // works, or idle (the economy ratio then gives them work).
        const u = w.units.col;
        const was: number[] = [];
        for (let s = 0; s < w.units.count; s++) {
          if (!farmers.includes(s) && u.order[s] === Order.Gather && u.onFarm[s] === 1 && u.orderTarget[s] === cmd.building) was.push(s);
        }
        farmers.forEach((s, k) => {
          ctx.econ.release(w, s);
          if (k === 0) ctx.econ.gather(w, s, cmd.building, true);
        });
        for (const s of [...farmers.slice(1), ...was]) {
          const farm = freeFarmFor(ctx, s);
          if (farm >= 0) ctx.econ.gather(w, s, farm, true);
          else ctx.econ.idle(w, s);
        }
        // Sent to farm by the player: the economy ratio does not move them (HandPicked, as
        // `gather`). Whoever worked the farm keeps its mark as it was.
        for (const s of farmers) if (u.order[s] === Order.Gather) u.flags[s] |= UnitFlag.HandPicked;
        return 0;
      }
      for (const s of farmers) {
        ctx.econ.release(w, s);
        ctx.econ.work(w, s, order, cmd.building);
      }
      return 0;
    }
    case "train": {
      const bs = ownBuilding(w, p, cmd.building);
      if (bs < 0) return w.building(cmd.building) >= 0 ? Reject.NotOwner : Reject.InvalidTarget;
      const b = w.buildings.col;
      const type = cmd.type;
      const n = cmd.n;
      if (!Number.isInteger(n) || n < 1 || n > QUEUE_MAX) return Reject.InvalidTarget;
      if (b.progress[bs] < 1000 || !BUILDINGS[b.type[bs]].trains.includes(type)) return Reject.NotAvailable;
      if (b.queueLength[bs] + n > QUEUE_MAX) return Reject.QueueFull;
      const queued = queuedUnits(w, p);
      if (w.population(p) + queued.all + n > w.populationCap(p)) return Reject.PopulationCap;
      if (type === UnitType.Mage && mages(w, p) + queued.mages + n > MAGE_CAP) return Reject.MageCap;
      const info = UNITS[type];
      if (!afford(w, p, info.cost, n)) return Reject.CannotAfford;
      pay(w, p, info.cost, n);
      const q = [b.q0, b.q1, b.q2, b.q3, b.q4, b.q5, b.q6];
      for (let k = 0; k < n; k++) q[b.queueLength[bs]++][bs] = type;
      return 0;
    }
    case "auto_train": {
      const bs = ownBuilding(w, p, cmd.building);
      if (bs < 0) return w.building(cmd.building) >= 0 ? Reject.NotOwner : Reject.InvalidTarget;
      if (typeof cmd.on !== "boolean") return Reject.InvalidTarget;
      const b = w.buildings.col;
      if (!AUTO_TRAIN.buildings.includes(b.type[bs])) return Reject.NotAvailable;
      if (cmd.on) b.flags[bs] |= BuildingFlag.AutoTrain;
      else b.flags[bs] &= ~(BuildingFlag.AutoTrain | BuildingFlag.AutoPopulationFull);
      return 0;
    }
    case "reserve": {
      const v = [cmd.food, cmd.wood, cmd.gold, cmd.crystal];
      if (!v.every((x) => Number.isInteger(x) && x >= 0 && x <= AUTO_TRAIN.reserveMax)) return Reject.InvalidTarget;
      w.reserve.set(v, p * 4);
      return 0;
    }
    case "cancel_train": {
      const bs = ownBuilding(w, p, cmd.building);
      if (bs < 0) return w.building(cmd.building) >= 0 ? Reject.NotOwner : Reject.InvalidTarget;
      const b = w.buildings.col;
      const k = cmd.index;
      if (!Number.isInteger(k) || k < 0 || k >= b.queueLength[bs]) return Reject.InvalidTarget;
      const q = [b.q0, b.q1, b.q2, b.q3, b.q4, b.q5, b.q6];
      const info = UNITS[q[k][bs]];
      const o = p * 4;
      w.res[o + Resource.Food] += info.cost.food;
      w.res[o + Resource.Wood] += info.cost.wood;
      w.res[o + Resource.Gold] += info.cost.gold;
      w.res[o + Resource.Crystal] += info.cost.crystal;
      shiftQueue(w, bs, k);
      if (k === 0) b.queueTicks[bs] = 0;
      return 0;
    }
    case "rally": {
      const bs = ownBuilding(w, p, cmd.building);
      if (bs < 0) return w.building(cmd.building) >= 0 ? Reject.NotOwner : Reject.InvalidTarget;
      if (BUILDINGS[w.buildings.col.type[bs]].trains.length === 0) return Reject.NotAvailable;
      if (!cellOk(w, cmd.x, cmd.y)) return Reject.InvalidTarget;
      w.buildings.col.rallyX[bs] = (cmd.x << CELL_SHIFT) + 512;
      w.buildings.col.rallyY[bs] = (cmd.y << CELL_SHIFT) + 512;
      return 0;
    }
    case "trade": {
      // D-101: food or wood for gold at the market, lot by lot at one's own prices, all or nothing.
      if (!MARKET.on) return Reject.NotAvailable;
      const r = cmd.resource;
      if (r !== Resource.Food && r !== Resource.Wood) return Reject.InvalidTarget;
      if (typeof cmd.buy !== "boolean" || !Number.isInteger(cmd.lots) || cmd.lots < 1 || cmd.lots > MARKET.maxLots) return Reject.InvalidTarget;
      if (!hasFinished(w, p, BuildingType.Market)) return Reject.NoMarket;
      const k = p * 2 + (r === Resource.Food ? 0 : 1);
      let price = w.marketPrice[k];
      let gold = 0;
      for (let i = 0; i < cmd.lots; i++) {
        if (cmd.buy) {
          gold += price;
          price = Math.min(MARKET.max, price + MARKET.step);
        } else {
          gold += idiv(price * MARKET.sellPermille, 1000);
          price = Math.max(MARKET.min, price - MARKET.step);
        }
      }
      const amount = cmd.lots * MARKET.lot;
      if (cmd.buy ? w.res[p * 4 + Resource.Gold] < gold : w.res[p * 4 + r] < amount) return Reject.CannotAfford;
      w.res[p * 4 + Resource.Gold] += cmd.buy ? -gold : gold;
      w.res[p * 4 + r] += cmd.buy ? amount : -amount;
      w.marketPrice[k] = price;
      w.marketLots[p] += cmd.lots;
      ctx.emit?.(p, { k: "traded", resource: r, buy: cmd.buy, lots: cmd.lots, amount, gold });
      return 0;
    }
    case "eco_ratio": {
      const r = [cmd.food, cmd.wood, cmd.gold];
      if (!r.every((v) => Number.isInteger(v) && v >= 0 && v <= 100) || r[0] + r[1] + r[2] !== 100) return Reject.InvalidTarget;
      if (typeof cmd.on !== "boolean") return Reject.InvalidTarget;
      w.ecoRatio.set(r, p * 3);
      w.ecoOn[p] = cmd.on ? 1 : 0;
      return 0;
    }
    case "release": {
      // Farmers put down their work and idle, for the economy ratio to give them work (client
      // 7c, D-066): not placed to stay, not hand-picked. Hidden ones come out.
      const farmers = ownFarmers(ctx, p, cmd.u);
      if (typeof farmers === "number") return farmers;
      placed(w, farmers, false);
      for (const s of farmers) {
        ctx.econ.release(w, s);
        ctx.econ.idle(w, s);
      }
      return 0;
    }
    case "recall": {
      if (typeof cmd.on !== "boolean") return Reject.InvalidTarget;
      ctx.econ.setRecall(w, p, cmd.on);
      return 0;
    }
    case "cast": {
      const s = Number.isInteger(cmd.u) ? w.unit(cmd.u) : -1;
      const u = w.units.col;
      if (s < 0 || u.owner[s] !== p) return Reject.NotOwner;
      if (u.type[s] !== UnitType.Mage) return Reject.NotAvailable;
      const max = w.size << CELL_SHIFT;
      if (!Number.isInteger(cmd.fx) || !Number.isInteger(cmd.fy) || cmd.fx < 0 || cmd.fy < 0 || cmd.fx >= max || cmd.fy >= max) {
        return Reject.InvalidTarget;
      }
      if (castDist2(w, s, cmd.fx, cmd.fy) > CANNON.range * CANNON.range) return Reject.OutOfRange;
      if (u.castCooldown[s] > 0) return Reject.Cooldown;
      if (w.res[p * 4 + Resource.Crystal] < CANNON.crystal) return Reject.NoCrystal;
      startCast(w, s, cmd.fx, cmd.fy, false);
      return 0;
    }
    case "formation": {
      if (ownUnits(w, p, cmd.u).length === 0) return Reject.NotOwner;
      // Spearmen posted at an outpost (D-080) keep their places.
      const slots = ownUnits(w, p, cmd.u).filter((s) => w.units.col.order[s] !== Order.Post);
      if (typeof cmd.loose !== "boolean") return Reject.InvalidTarget;
      if (cmd.face !== undefined && (!Number.isInteger(cmd.face) || cmd.face < 0 || cmd.face > 15)) return Reject.InvalidTarget;
      if (cmd.ranks !== undefined && typeof cmd.ranks !== "boolean") return Reject.InvalidTarget;
      const u = w.units.col;
      for (const s of slots) {
        if (cmd.loose) u.flags[s] |= UnitFlag.Loose;
        else u.flags[s] &= ~UnitFlag.Loose;
      }
      reform(ctx, slots, cmd.face, cmd.ranks === true);
      return 0;
    }
    case "autocast": {
      const slots = ownUnits(w, p, cmd.u);
      if (slots.length === 0) return Reject.NotOwner;
      if (typeof cmd.on !== "boolean") return Reject.InvalidTarget;
      const u = w.units.col;
      const mageSlots = slots.filter((s) => u.type[s] === UnitType.Mage);
      if (mageSlots.length === 0) return Reject.NotAvailable;
      for (const s of mageSlots) {
        if (cmd.on) u.flags[s] |= UnitFlag.Autocast;
        else u.flags[s] &= ~UnitFlag.Autocast;
      }
      return 0;
    }
    case "town_choice": {
      const t = cmd.town;
      if (!Number.isInteger(t) || t < 0 || t >= w.townSize.length) return Reject.InvalidTarget;
      if (cmd.choice !== TownChoice.Plunder && cmd.choice !== TownChoice.Govern) return Reject.InvalidTarget;
      if (w.townOwner[t] !== p) return Reject.TownNotYours;
      if (w.townState[t] !== TownState.AwaitingChoice) return Reject.TownChoiceMade;
      const rule = TOWNS[w.townSize[t]];
      if (cmd.choice === TownChoice.Plunder) {
        // Round 7 (D-061): a town can be plundered once a game; after that only governed.
        if (TOWN_ONCE.on && w.townPlundered[t] !== 0) return Reject.AlreadyPlundered;
        w.townState[t] = TownState.Plundering;
        w.townTimer[t] = rule.plunderTicks;
        w.townTimerTotal[t] = rule.plunderTicks;
        return 0;
      }
      if (!afford(w, p, rule.governCost, 1)) return Reject.CannotAfford;
      pay(w, p, rule.governCost, 1);
      const c = rule.governCost;
      w.governChosen[p]++;
      w.governCost[p] += c.food + c.wood + c.gold + c.crystal;
      w.townSpellCost[t] = c.food + c.wood + c.gold + c.crystal;
      w.townSpellIncome[t] = 0;
      w.townState[t] = TownState.Repairing;
      w.townTimer[t] = repairTicks(w, rule.repairTicks);
      w.townTimerTotal[t] = repairTicks(w, rule.repairTicks);
      return 0;
    }
    case "garrison": {
      // Round 7 (D-061): ranged units and mages hide in an own finished main city or arrow tower.
      if (!GARRISON.on) return Reject.NotAvailable;
      const slots = ownUnits(w, p, cmd.u);
      if (slots.length === 0) return Reject.NotOwner;
      const bs = Number.isInteger(cmd.building) ? w.building(cmd.building) : -1;
      const b = w.buildings.col;
      if (bs < 0 || b.owner[bs] !== p || b.progress[bs] < 1000 || BUILDINGS[b.type[bs]].holds === 0) return Reject.InvalidTarget;
      const u = w.units.col;
      const fit = slots.filter((s) => (GARRISON_TYPES as number[]).includes(u.type[s]) && !(u.order[s] === Order.Garrison && u.orderTarget[s] === cmd.building));
      if (fit.length === 0) return Reject.NotAvailable;
      let room = BUILDINGS[b.type[bs]].holds - b.soldiers[bs] - goingTo(w, cmd.building);
      if (room <= 0) return Reject.NoRoom;
      for (const s of fit) {
        if (room === 0) break;
        room--;
        ctx.econ.release(w, s);
        if (u.order[s] === Order.Cast) u.castProgress[s] = 0;
        u.order[s] = Order.Garrison;
        u.orderTarget[s] = cmd.building;
        u.target[s] = -1;
        u.group[s] = -1;
        u.squad[s] = 0;
        u.speedCap[s] = 0;
      }
      return 0;
    }
    case "wall": {
      // D-096: ranged units and mages go up onto the walls of a town the player holds.
      if (!WALLS.on || !GATE.on) return Reject.NotAvailable;
      const slots = ownUnits(w, p, cmd.u);
      if (slots.length === 0) return Reject.NotOwner;
      const t = cmd.town;
      if (!Number.isInteger(t) || t < 0 || t >= w.townSize.length) return Reject.InvalidTarget;
      if (!w.heldBy(t, p)) return Reject.TownNotYours;
      const u = w.units.col;
      const fit = slots.filter((s) => (u.type[s] === UnitType.Ranged || u.type[s] === UnitType.Mage) && !hiding(w, s) && !(u.order[s] === Order.Wall && u.orderTarget[s] === t));
      if (fit.length === 0) return Reject.NotAvailable;
      if (!Array.from(w.wallCells[t]).some((c) => w.wallAt[c] < 0)) return Reject.NoRoom;
      upWall(w, ctx, p, fit, t);
      return 0;
    }
    case "guard": {
      if (!TOWN_GUARD.on || !WALLS.on || !GATE.on) return Reject.NotAvailable;
      const slots = ownUnits(w, p, cmd.u);
      if (slots.length === 0) return Reject.NotOwner;
      const t = cmd.town;
      if (!Number.isInteger(t) || t < 0 || t >= w.townSize.length) return Reject.InvalidTarget;
      if (!w.heldBy(t, p)) return Reject.TownNotYours;
      const u = w.units.col;
      const fit = slots.filter((s) => u.type[s] !== UnitType.Farmer && !hiding(w, s) && !(u.order[s] === Order.Wall && u.orderTarget[s] === t));
      if (fit.length === 0) return Reject.NotAvailable;
      const up = upWall(w, ctx, p, fit.filter((s) => u.type[s] === UnitType.Ranged || u.type[s] === UnitType.Mage), t);
      const n = w.size;
      const places = townPlaces(w, t, p);
      let k = 0;
      for (let s = 0; s < w.units.count; s++) if (u.order[s] === Order.TownGuard && u.orderTarget[s] === t) k++;
      for (const s of fit) {
        if (up.includes(s)) continue;
        if (u.wall[s] >= 0) w.offWall(s);
        ctx.econ.release(w, s);
        if (u.order[s] === Order.Cast) u.castProgress[s] = 0;
        u.order[s] = Order.TownGuard;
        u.orderTarget[s] = t;
        u.target[s] = -1;
        u.group[s] = -1;
        u.squad[s] = 0;
        u.speedCap[s] = 0;
        // Its place: round the middle, off the walls and out of bows' reach from outside.
        const c = places[k++ % places.length];
        u.anchorX[s] = ((c % n) << CELL_SHIFT) + (CELL >> 1);
        u.anchorY[s] = (Math.trunc(c / n) << CELL_SHIFT) + (CELL >> 1);
      }
      return 0;
    }
    case "leave_wall": {
      if (!WALLS.on || !GATE.on) return Reject.NotAvailable;
      const slots = ownUnits(w, p, cmd.u);
      if (slots.length === 0) return Reject.NotOwner;
      const u = w.units.col;
      const down = slots.filter((s) => u.wall[s] >= 0 && w.wallTown[u.wall[s]] === cmd.town);
      if (down.length === 0) return Reject.NotAvailable;
      for (const s of down) w.offWall(s);
      return 0;
    }
    case "leave": {
      if (!GARRISON.on) return Reject.NotAvailable;
      const bs = Number.isInteger(cmd.building) ? w.building(cmd.building) : -1;
      if (bs < 0) return Reject.InvalidTarget;
      if (w.buildings.col.owner[bs] !== p) return Reject.NotOwner;
      const u = w.units.col;
      const named = cmd.u === undefined ? null : ownUnits(w, p, cmd.u);
      let out = 0;
      for (let s = 0; s < w.units.count; s++) {
        if (u.owner[s] !== p || !hiding(w, s) || inside(w, s) !== cmd.building) continue;
        if (named !== null && !named.includes(s)) continue;
        ctx.econ.release(w, s);
        out++;
      }
      return out > 0 ? 0 : Reject.NotAvailable;
    }
    case "post": {
      // D-080: spearmen go and stand guard at an own finished outpost.
      if (!OUTPOST.on) return Reject.NotAvailable;
      const slots = ownUnits(w, p, cmd.u);
      if (slots.length === 0) return Reject.NotOwner;
      const bs = Number.isInteger(cmd.building) ? w.building(cmd.building) : -1;
      const b = w.buildings.col;
      if (bs < 0 || b.owner[bs] !== p || b.type[bs] !== BuildingType.Outpost || b.progress[bs] < 1000) return Reject.InvalidTarget;
      const u = w.units.col;
      const fit = slots.filter((s) => u.type[s] === UnitType.Spearman && u.action[s] !== Action.Garrisoned && !(u.order[s] === Order.Post && u.orderTarget[s] === cmd.building));
      if (fit.length === 0) return Reject.NotAvailable;
      let room = OUTPOST.slots - postedAt(w, cmd.building);
      if (room <= 0) return Reject.NoRoom;
      for (const s of fit) {
        if (room === 0) break;
        room--;
        if (u.order[s] === Order.Cast) u.castProgress[s] = 0;
        u.order[s] = Order.Post;
        u.orderTarget[s] = cmd.building;
        u.target[s] = -1;
        u.group[s] = -1;
        u.squad[s] = 0;
        u.speedCap[s] = 0;
      }
      return 0;
    }
    case "unpost": {
      if (!OUTPOST.on) return Reject.NotAvailable;
      const bs = Number.isInteger(cmd.building) ? w.building(cmd.building) : -1;
      if (bs < 0) return Reject.InvalidTarget;
      if (w.buildings.col.owner[bs] !== p) return Reject.NotOwner;
      const u = w.units.col;
      let out = 0;
      for (let s = 0; s < w.units.count; s++) {
        if (u.owner[s] !== p || u.order[s] !== Order.Post || u.orderTarget[s] !== cmd.building) continue;
        // In it (OUTPOST_HIDE, D-119): out where it went in.
        if (u.action[s] === Action.Garrisoned) {
          ctx.econ.release(w, s);
          out++;
          continue;
        }
        u.order[s] = Order.None;
        u.orderTarget[s] = -1;
        u.target[s] = -1;
        u.anchorX[s] = u.x[s];
        u.anchorY[s] = u.y[s];
        out++;
      }
      return out > 0 ? 0 : Reject.NotAvailable;
    }
    case "face": {
      // D-165: an own outpost, going up or done, faces another way; nothing else changes.
      if (!OUTPOST.on || !OUTPOST_FACING.on) return Reject.NotAvailable;
      const bs = Number.isInteger(cmd.building) ? w.building(cmd.building) : -1;
      const b = w.buildings.col;
      if (bs < 0 || b.type[bs] !== BuildingType.Outpost) return Reject.InvalidTarget;
      if (b.owner[bs] !== p) return Reject.NotOwner;
      if (!validFacing(cmd.dir)) return Reject.InvalidTarget;
      b.facing[bs] = cmd.dir;
      return 0;
    }
    case "outpost_mode": {
      if (!OUTPOST.on) return Reject.NotAvailable;
      const bs = Number.isInteger(cmd.building) ? w.building(cmd.building) : -1;
      const b = w.buildings.col;
      if (bs < 0 || b.type[bs] !== BuildingType.Outpost) return Reject.InvalidTarget;
      if (b.owner[bs] !== p) return Reject.NotOwner;
      if (typeof cmd.hold !== "boolean") return Reject.InvalidTarget;
      if (cmd.hold) b.flags[bs] |= BuildingFlag.Hold;
      else b.flags[bs] &= ~BuildingFlag.Hold;
      return 0;
    }
    case "surrender": {
      w.winner = 1 - p;
      w.endReason = GameOverReason.Surrender;
      return 0;
    }
    case "tutorial":
      return tutorialEvent(ctx, p, cmd.event);
    default:
      return Reject.NotAvailable;
  }
}

/** A soldier hiding in a building (round 7): Garrisoned, not a farmer hiding by recall. */
function hiding(w: World, s: number): boolean {
  const u = w.units.col;
  return u.action[s] === Action.Garrisoned && u.type[s] !== UnitType.Farmer;
}

/**
 * Soldiers `fit` go up onto town t's walls, each to the free wall cell nearest it (D-096; equally near, the first in its
 * owner's canonical frame), as long as there are any. Those going up.
 */
function upWall(w: World, ctx: CommandContext, p: number, fit: number[], t: number): number[] {
  const u = w.units.col;
  const free = Array.from(w.wallCells[t]).filter((c) => w.wallAt[c] < 0);
  const n = w.size;
  const f = w.map.frames[p] ?? IDENTITY;
  const up: number[] = [];
  for (const s of fit) {
    let best = -1;
    let bestD = 0;
    for (const c of free) {
      if (w.wallAt[c] >= 0) continue;
      const dx = ((c % n) << CELL_SHIFT) + 512 - u.x[s];
      const dy = (Math.trunc(c / n) << CELL_SHIFT) + 512 - u.y[s];
      const d = dx * dx + dy * dy;
      if (best >= 0 && d > bestD) continue;
      if (best >= 0 && d === bestD) {
        const a = toCanon(f, c % n, Math.trunc(c / n));
        const b = toCanon(f, best % n, Math.trunc(best / n));
        if (a.v > b.v || (a.v === b.v && a.u > b.u)) continue;
      }
      best = c;
      bestD = d;
    }
    if (best < 0) break;
    ctx.econ.release(w, s);
    if (u.order[s] === Order.Cast) u.castProgress[s] = 0;
    u.order[s] = Order.Wall;
    u.orderTarget[s] = t;
    u.wall[s] = best;
    w.wallAt[best] = u.id[s];
    u.target[s] = -1;
    u.group[s] = -1;
    u.squad[s] = 0;
    u.speedCap[s] = 0;
    up.push(s);
  }
  return up;
}

/**
 * Cells for town t's guards to stand on: every other walkable cell inside the walls, nearest the middle first (ties: the
 * first in the owner's canonical frame, so mirror-image towns have mirror-image places).
 */
function townPlaces(w: World, t: number, p: number): number[] {
  const c = w.castles[t].inside;
  const n = w.size;
  const f = w.map.frames[p] ?? IDENTITY;
  const cells: { i: number; d: number; key: number }[] = [];
  for (let dy = c.y0; dy <= c.y1; dy++) {
    for (let dx = c.x0; dx <= c.x1; dx++) {
      const x = w.townX[t] + dx;
      const y = w.townY[t] + dy;
      if (((dx + dy) & 1) !== 0 || !w.walkable(x, y)) continue;
      const a = toCanon(f, x, y);
      cells.push({ i: y * n + x, d: dx * dx + dy * dy, key: a.v * n + a.u });
    }
  }
  return cells.sort((a, b) => a.d - b.d || a.key - b.key).map((e) => e.i);
}

/** The building a hiding soldier is in (a calibrating mage keeps it in prevTarget). */
export function inside(w: World, s: number): number {
  const u = w.units.col;
  return u.order[s] === Order.Cast ? u.prevTarget[s] : u.orderTarget[s];
}

/** Soldiers on their way to hide in building `id`, not yet inside. */
/** Spearmen posted at outpost id, on their way or standing guard (D-080). */
export function postedAt(w: World, id: number): number {
  const u = w.units.col;
  let n = 0;
  for (let s = 0; s < w.units.count; s++) if (u.order[s] === Order.Post && u.orderTarget[s] === id) n++;
  return n;
}

function goingTo(w: World, id: number): number {
  const u = w.units.col;
  let n = 0;
  for (let s = 0; s < w.units.count; s++) if (u.order[s] === Order.Garrison && u.orderTarget[s] === id && u.action[s] !== Action.Garrisoned) n++;
  return n;
}

/** Squared distance from a mage to a cannon point: from the building's edge while it hides (round 7). */
export function castDist2(w: World, s: number, fx: number, fy: number): number {
  const u = w.units.col;
  if (hiding(w, s)) {
    const bs = w.building(inside(w, s));
    if (bs >= 0) {
      const b = w.buildings.col;
      return rectDist2(fx, fy, b.cellX[bs], b.cellY[bs], w.buildingSize(b.type[bs]));
    }
  }
  const dx = fx - u.x[s];
  const dy = fy - u.y[s];
  return dx * dx + dy * dy;
}

/**
 * Is a cell tower land for player p (round 7, PlaceBit.TowerLand): within TOWER_REACH.mainCity
 * (Chebyshev) of an own finished main city's footprint, or within a town's radius +
 * TOWER_REACH.town of its centre while p repairs or governs it?
 */
export function towerLand(w: World, p: number, cx: number, cy: number): boolean {
  if (!TOWERS.on) return false;
  const b = w.buildings.col;
  for (let s = 0; s < w.buildings.count; s++) {
    if (b.owner[s] !== p || b.progress[s] < 1000) continue;
    // Near an own finished main city, or (D-080) an own finished outpost.
    const outpost = OUTPOST.on && b.type[s] === BuildingType.Outpost;
    if (b.type[s] !== BuildingType.MainCity && !outpost) continue;
    const size = w.buildingSize(b.type[s]);
    const dx = Math.max(b.cellX[s] - cx, 0, cx - (b.cellX[s] + size - 1));
    const dy = Math.max(b.cellY[s] - cy, 0, cy - (b.cellY[s] + size - 1));
    if (Math.max(dx, dy) <= (outpost ? TOWER_REACH.outpost : TOWER_REACH.mainCity)) return true;
  }
  for (let t = 0; t < w.townSize.length; t++) {
    if (w.townOwner[t] !== p || (w.townState[t] !== TownState.Repairing && w.townState[t] !== TownState.Governed)) continue;
    // Inside the walls, or within TOWER_REACH.town cells outside them (D-089; the wall is the first ring).
    if (w.nearTown(t, cx, cy, TOWER_REACH.town + 1)) return true;
  }
  return false;
}

/** The finished farm of farmer s's owner nearest it (centre to centre) that nobody works, by id, or -1. */
function freeFarmFor(ctx: CommandContext, s: number): number {
  const { w } = ctx;
  const u = w.units.col;
  const b = w.buildings.col;
  let best = -1;
  let bestD = 0;
  for (let k = 0; k < w.buildings.count; k++) {
    if (b.owner[k] !== u.owner[s] || b.type[k] !== BuildingType.Farm || b.progress[k] < 1000 || ctx.econ.farmTakenBy(w, b.id[k], -1)) continue;
    const half = (BUILDINGS[BuildingType.Farm].size << CELL_SHIFT) >> 1;
    const dx = (b.cellX[k] << CELL_SHIFT) + half - u.x[s];
    const dy = (b.cellY[k] << CELL_SHIFT) + half - u.y[s];
    const d = dx * dx + dy * dy;
    if (best < 0 || d < bestD) {
      best = k;
      bestD = d;
    }
  }
  return best < 0 ? -1 : b.id[best];
}

/** Does player p have a finished building of this type? */
function hasFinished(w: World, p: number, type: number): boolean {
  const b = w.buildings.col;
  for (let s = 0; s < w.buildings.count; s++) if (b.owner[s] === p && b.type[s] === type && b.progress[s] >= 1000) return true;
  return false;
}

/** Is a cell farm land for player p: within FARMLAND_REACH of an own finished main city or granary? */
export function farmLand(w: World, p: number, cx: number, cy: number): boolean {
  const b = w.buildings.col;
  for (let s = 0; s < w.buildings.count; s++) {
    const t = b.type[s];
    if (b.owner[s] !== p || b.progress[s] < 1000 || (t !== BuildingType.MainCity && t !== BuildingType.Granary)) continue;
    const size = BUILDINGS[t].size;
    const dx = Math.max(b.cellX[s] - cx, 0, cx - (b.cellX[s] + size - 1));
    const dy = Math.max(b.cellY[s] - cy, 0, cy - (b.cellY[s] + size - 1));
    if (Math.max(dx, dy) <= FARMLAND_REACH) return true;
  }
  return false;
}

const scratch: { cells: Uint8Array | null } = { cells: null };

/**
 * The simulation's ruling on a `build`: checkPlacement (the function the screen uses) on
 * the footprint cells of the full-knowledge grid — anything really there blocks, even if
 * the player has not seen it; the player must have explored every cell.
 */
function placeCheck(ctx: CommandContext, p: number, type: BuildingType, x: number, y: number): number {
  const { w, fog } = ctx;
  const n = w.size;
  const info = BUILDINGS[type];
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x + info.size > n || y + info.size > n) {
    return Reject.BadPlacement;
  }
  if (scratch.cells === null || scratch.cells.length !== n * n) scratch.cells = new Uint8Array(n * n);
  const cells = scratch.cells;
  for (let cy = y; cy < y + info.size; cy++) {
    for (let cx = x; cx < x + info.size; cx++) {
      const c = cy * n + cx;
      cells[c] =
        (w.grid[c] !== 0 || w.buildingAt[c] >= 0 || w.keepGround[c] === 1 ? PlaceBit.Blocked : 0) |
        (crossingTerrain(w.map.terrain[c]) ? PlaceBit.Crossing : 0) |
        (fog.explored[p][c] === 1 ? 0 : PlaceBit.Unexplored) |
        (w.gateLane[c] === 1 ? PlaceBit.GateLane : 0) |
        (farmLand(w, p, cx, cy) ? PlaceBit.FarmLand : 0) |
        (type === BuildingType.ArrowTower && towerLand(w, p, cx, cy) ? PlaceBit.TowerLand : 0);
    }
  }
  const result = checkPlacement({ size: n, cells }, info, x, y);
  for (let cy = y; cy < y + info.size; cy++) cells.fill(0, cy * n + x, cy * n + x + info.size);
  return result;
}

/** Units standing on a new building's footprint step to the nearest open cell (toward their own side). */
export function pushOut(w: World, x: number, y: number, size: number): void {
  const u = w.units.col;
  const n = w.size;
  for (let s = 0; s < w.units.count; s++) {
    const cx = u.x[s] >> CELL_SHIFT;
    const cy = u.y[s] >> CELL_SHIFT;
    if (cx < x || cy < y || cx >= x + size || cy >= y + size) continue;
    const spawn = u.owner[s] < 2 ? w.homes[u.owner[s]] : undefined;
    const c = nearestWalkable(w, cx, cy, spawn);
    if (c < 0) continue;
    u.x[s] = ((c % n) << CELL_SHIFT) + 512;
    u.y[s] = (Math.trunc(c / n) << CELL_SHIFT) + 512;
    u.anchorX[s] = u.x[s];
    u.anchorY[s] = u.y[s];
  }
}

/** Enemy or neutral unit the player can see, or an enemy/neutral building it sees or remembers. */
function targetable(ctx: CommandContext, p: number, id: number): boolean {
  const { w, fog } = ctx;
  if (!Number.isInteger(id)) return false;
  const n = w.size;
  const s = w.unit(id);
  if (s >= 0) {
    const u = w.units.col;
    if (u.owner[s] === p || u.action[s] === Action.Garrisoned) return false;
    return fog.visible[p][(u.y[s] >> CELL_SHIFT) * n + (u.x[s] >> CELL_SHIFT)] === 1;
  }
  const bs = w.building(id);
  if (bs < 0) return false;
  if (w.buildings.col.owner[bs] === p) return false;
  // The memory list holds every enemy or neutral building seen, including the ones in view.
  return fog.memory[p].some((m) => m[0] === id);
}

/**
 * Formation (GDD section 9): the group moves at its slowest member's speed (a retreat at each
 * one's own, RETREAT_OWN_SPEED); at the goal the units stand in rows facing the way they came,
 * melee in front, then ranged, then mages, each rank in id order.
 */
function formation(ctx: CommandContext, slots: number[], cellX: number, cellY: number, order: number, face?: number): void {
  const { w } = ctx;
  const u = w.units.col;
  const n = w.size;
  let sx = 0;
  let sy = 0;
  for (const s of slots) {
    sx += u.x[s];
    sy += u.y[s];
  }
  const cx = idiv(sx, slots.length);
  const cy = idiv(sy, slots.length);
  const spawn = w.homes[u.owner[slots[0]]];
  const goal = nearestWalkable(w, cellX, cellY, spawn);
  const gx = ((goal % n) << CELL_SHIFT) + 512;
  const gy = (Math.trunc(goal / n) << CELL_SHIFT) + 512;
  layout(ctx, slots, gx, gy, face ?? dir16(gx - cx, gy - cy), order, goal);
}

/** Units standing this close (or closer, through one another) re-form as one formation. */
const REFORM_LINK = 3 * CELL;
/** With `face` (D-095), this close: those who spread out chasing after a fight (6 cells) re-form as one. */
const FACE_LINK = 8 * CELL;

/**
 * The `formation` command re-forms the units named in it with the new spacing (round 3, D-027),
 * each lot where it is, so troops in different places are never drawn together:
 * - a group still on its way (from one move or retreat) forms up again at its goal; members
 *   of it that are already there join in;
 * - units standing (no order) form up in place: those within REFORM_LINK of one another, or
 *   linked through others, are one formation, which keeps its middle and faces the way its
 *   melee stand from its ranged and mages (one kind only: toward the enemy's main city);
 *   a unit standing alone only keeps the new flag.
 * Farmers, units casting or attacking something, and new units walking to a rally point
 * only keep the new flag. With `face` (dir16, D-095) both kinds face that way instead, and
 * standing units within FACE_LINK of one another are one formation.
 */
function reform(ctx: CommandContext, slots: number[], face?: number, ranks = false): void {
  const { w } = ctx;
  const u = w.units.col;
  const n = w.size;
  const soldier = (s: number) => u.type[s] !== UnitType.Farmer && u.action[s] !== Action.Garrisoned;
  const moving = (s: number) => u.order[s] === Order.Move || u.order[s] === Order.Retreat;
  const done = new Set<number>();
  for (const s of slots) {
    if (!soldier(s) || !moving(s) || u.group[s] < 0 || done.has(s)) continue;
    const g = u.group[s];
    const members = slots.filter((m) => soldier(m) && u.group[m] === g && (moving(m) || u.order[m] === Order.None));
    for (const m of members) done.add(m);
    const goal = u.orderTarget[s];
    if (goal < 0) continue;
    formation(ctx, members, goal % n, Math.trunc(goal / n), u.order[s], face);
    // MARCH_ORDER (D-119): this group gets its ranks right on the way.
    if (ranks && MARCH_ORDER.on) for (const m of members) u.ranked[m] = u.group[m] + 1;
  }
  const idle = slots.filter((s) => soldier(s) && !done.has(s) && u.order[s] === Order.None);
  // Clusters: union-find over pairs within REFORM_LINK (FACE_LINK with `face`), roots kept at the lowest slot.
  const link = face === undefined ? REFORM_LINK : FACE_LINK;
  const root = idle.map((_, k) => k);
  const find = (k: number): number => (root[k] === k ? k : (root[k] = find(root[k])));
  for (let a = 0; a < idle.length; a++) {
    for (let b = a + 1; b < idle.length; b++) {
      const dx = u.x[idle[a]] - u.x[idle[b]];
      const dy = u.y[idle[a]] - u.y[idle[b]];
      if (dx * dx + dy * dy > link * link) continue;
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) root[Math.max(ra, rb)] = Math.min(ra, rb);
    }
  }
  for (let k = 0; k < idle.length; k++) {
    if (find(k) !== k) continue;
    const cluster = idle.filter((_, j) => find(j) === k);
    if (cluster.length < 2) continue;
    let sx = 0;
    let sy = 0;
    for (const s of cluster) {
      sx += u.x[s];
      sy += u.y[s];
    }
    const cx = idiv(sx, cluster.length);
    const cy = idiv(sy, cluster.length);
    layout(ctx, cluster, cx, cy, face ?? heading(w, cluster, cx, cy), Order.Move, -1);
  }
}

/**
 * The way a standing formation faces: from where its higher ranks stand toward its lower ones
 * (ranks weighted about their mean); with one kind of unit only, toward the enemy's main city.
 */
function heading(w: World, cluster: number[], cx: number, cy: number): number {
  const u = w.units.col;
  let total = 0;
  for (const s of cluster) total += rank(u.type[s]);
  let dx = 0;
  let dy = 0;
  for (const s of cluster) {
    const weight = total - cluster.length * rank(u.type[s]);
    dx += weight * (u.x[s] - cx);
    dy += weight * (u.y[s] - cy);
  }
  if (dx !== 0 || dy !== 0) return dir16(dx, dy);
  // The enemy's main city as this player takes it (the mirror image of what the enemy takes as this one).
  const own = u.owner[cluster[0]];
  const e = w.map.spawns[1 - own];
  const ec = footprintCentre(w.map.frames[own] ?? IDENTITY, e.cellX - 2, e.cellY - 2, 4);
  const enemy = { cellX: ec.x, cellY: ec.y };
  return dir16((enemy.cellX << CELL_SHIFT) + 512 - cx, (enemy.cellY << CELL_SHIFT) + 512 - cy);
}


/**
 * The walkable cell nearest (x, y), up to 8 cells off, that the straight way from (gx, gy) (fixed
 * point) reaches and no other slot has; ties go to the one nearer `prefer`, then the lower index,
 * as nearestWalkable. -1 if none.
 */
function nearestInSight(w: World, gx: number, gy: number, x: number, y: number, taken: Set<number>, prefer: { cellX: number; cellY: number }): number {
  const n = w.size;
  let best = -1;
  let bestD = 0;
  let bestP = 0;
  for (let dy = -8; dy <= 8; dy++) {
    for (let dx = -8; dx <= 8; dx++) {
      const cx = x + dx;
      const cy = y + dy;
      if (cx < 0 || cy < 0 || cx >= n || cy >= n || !w.walkable(cx, cy) || taken.has(cy * n + cx)) continue;
      const d = dx * dx + dy * dy;
      const pd = (cx - prefer.cellX) * (cx - prefer.cellX) + (cy - prefer.cellY) * (cy - prefer.cellY);
      const c = cy * n + cx;
      if (best >= 0 && (d > bestD || (d === bestD && (pd > bestP || (pd === bestP && c > best))))) continue;
      if (!openLine(w, gx, gy, (cx << CELL_SHIFT) + 512, (cy << CELL_SHIFT) + 512)) continue;
      best = c;
      bestD = d;
      bestP = pd;
    }
  }
  return best;
}

/**
 * Slots for a group facing heading k (dir16), with `order` (Move or Retreat) to them. With a
 * goal cell, (x, y) is its centre and the middle of the front row stands there; with goal -1
 * (re-forming in place), (x, y) is where the middle of the whole formation goes and the goal
 * cell is the one under the front row's middle.
 */
function layout(ctx: CommandContext, slots: number[], x: number, y: number, k: number, order: number, goalCell: number): void {
  const { w } = ctx;
  const u = w.units.col;
  const n = w.size;
  const group = ctx.nextGroup.value++;
  let speed = Infinity;
  for (const s of slots) speed = Math.min(speed, UNITS[u.type[s]].speed);
  const spawn = w.homes[u.owner[slots[0]]];
  const fx = DIR16_X[k];
  const fy = DIR16_Y[k];
  // "Left" of the heading, taken in the owner's canonical frame: a mirror frame swaps left
  // and right, so its left is the other side (units get the mirror image of the slots).
  const turn = isReflection(w.map.frames[u.owner[slots[0]]] ?? IDENTITY) ? 12 : 4;
  const lx = DIR16_X[(k + turn) % 16];
  const ly = DIR16_Y[(k + turn) % 16];
  let ordered = [...slots].sort((a, b) => rank(u.type[a]) - rank(u.type[b]) || u.id[a] - u.id[b]);
  const m = ordered.length;
  const width = isqrt(m - 1) + 1;
  const max = (n << CELL_SHIFT) - 1;
  // Loose when more than half of the group is (UnitFlag.Loose): the whole group forms up
  // further apart, so that a group told to go loose is not held together by a few who are not.
  let loose = 0;
  for (const s of slots) if ((u.flags[s] & UnitFlag.Loose) !== 0) loose++;
  const spacing = 2 * loose > m ? FORMATION_LOOSE_SPACING : FORMATION_SPACING;
  const back = (i: number) => Math.trunc(i / width) * spacing;
  const side = (i: number) => idiv((2 * (i % width) - (width - 1)) * spacing, 2);
  let gx = x;
  let gy = y;
  let goal = goalCell;
  if (goal < 0) {
    // The front row's middle sits ahead of the formation's middle by the mean offset.
    let sb = 0;
    let ss = 0;
    for (let i = 0; i < m; i++) {
      sb += back(i);
      ss += side(i);
    }
    const mb = idiv(sb, m);
    const ms = idiv(ss, m);
    gx = clamp(x + idiv(fx * mb, 1024) - idiv(lx * ms, 1024), 0, max);
    gy = clamp(y + idiv(fy * mb, 1024) - idiv(ly * ms, 1024), 0, max);
    goal = nearestWalkable(w, gx >> CELL_SHIFT, gy >> CELL_SHIFT, spawn);
  }
  // Slot i: rows back from the front, each row left to right. Units walk the group's field to the
  // goal cell, then straight to their slots: a slot the straight way from the goal cell does not
  // reach (R6-51: behind a ridge, across a river bank) moves to the nearest cell it does reach, one
  // slot a cell, so nobody presses against the obstacle from the goal cell.
  const sx: number[] = [];
  const sy: number[] = [];
  const gcx = ((goal % n) << CELL_SHIFT) + 512;
  const gcy = (Math.trunc(goal / n) << CELL_SHIFT) + 512;
  const taken = new Set<number>();
  for (let i = 0; i < m; i++) {
    let px = clamp(gx - idiv(fx * back(i), 1024) + idiv(lx * side(i), 1024), 0, max);
    let py = clamp(gy - idiv(fy * back(i), 1024) + idiv(ly * side(i), 1024), 0, max);
    if (!w.walkable(px >> CELL_SHIFT, py >> CELL_SHIFT)) {
      const c = nearestWalkable(w, px >> CELL_SHIFT, py >> CELL_SHIFT, spawn);
      px = ((c % n) << CELL_SHIFT) + 512;
      py = (Math.trunc(c / n) << CELL_SHIFT) + 512;
    }
    if (goal >= 0 && !openLine(w, gcx, gcy, px, py)) {
      const c = nearestInSight(w, gcx, gcy, px >> CELL_SHIFT, py >> CELL_SHIFT, taken, spawn);
      px = c < 0 ? gcx : ((c % n) << CELL_SHIFT) + 512;
      py = c < 0 ? gcy : (Math.trunc(c / n) << CELL_SHIFT) + 512;
    }
    taken.add((py >> CELL_SHIFT) * n + (px >> CELL_SHIFT));
    sx.push(px);
    sy.push(py);
  }
  if (goalCell < 0) {
    // Re-forming in place, units may take the slots in the order they stand: each rank front
    // to back and each row left to right. Whichever order has the shorter longest walk (then
    // the smaller sum of squared walks; a tie keeps id order) is used, so the formation is
    // done sooner and nobody crosses it for nothing.
    const ahead = (s: number) => fx * (u.x[s] - x) + fy * (u.y[s] - y);
    const across = (s: number) => lx * (u.x[s] - x) + ly * (u.y[s] - y);
    const standing = [...ordered].sort((a, b) => rank(u.type[a]) - rank(u.type[b]) || ahead(b) - ahead(a) || u.id[a] - u.id[b]);
    for (let r = 0; r < m; r += width) {
      const row = standing.slice(r, r + width).sort((a, b) => across(a) - across(b) || u.id[a] - u.id[b]);
      standing.splice(r, row.length, ...row);
    }
    const walk = (o: number[]) => {
      let most = 0;
      let sum = 0;
      o.forEach((s, i) => {
        const dx = (sx[i] - u.x[s]) >> 4;
        const dy = (sy[i] - u.y[s]) >> 4;
        most = Math.max(most, dx * dx + dy * dy);
        sum += dx * dx + dy * dy;
      });
      return { most, sum };
    };
    const a = walk(standing);
    const b = walk(ordered);
    if (a.most < b.most || (a.most === b.most && a.sum < b.sum)) ordered = standing;
  }
  ordered.forEach((s, i) => {
    const px = sx[i];
    const py = sy[i];
    u.order[s] = order;
    u.orderTarget[s] = goal;
    u.orderX[s] = px;
    u.orderY[s] = py;
    u.group[s] = group;
    u.speedCap[s] = order === Order.Retreat && RETREAT_OWN_SPEED.on ? 0 : speed;
    u.target[s] = -1;
    u.stuck[s] = 0;
    u.fireBack[s] = -1;
    u.waited[s] = 0;
    u.slotBest[s] = 0;
    u.slotIdle[s] = 0;
  });
}
