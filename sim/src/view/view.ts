// PlayerView: what one player can see, in the protocol's table layouts. The screen gets it
// as snapshots (SnapshotEncoder adds node deltas and fog updates) and the AI reads the same
// object, so both see exactly the same things:
// - own units and buildings: all;
// - other units: only on cells the player sees now;
// - other buildings: live when seen now, else the player's memory (flag Remembered);
// - resource nodes: the ones ever seen, with the amount last seen;
// - towns: the ones explored, as last seen;
// - placement: where the player may try to build, from what it knows (PROTOCOL.md section 7);
//   on a random map rock only where explored (D-074).
// Farmers hidden in buildings (recall) are listed only for their owner.
// A null player is a spectator (AI against AI on screen): everything, live.

import {
  Action,
  BuildingType,
  BUILDING_STRIDE,
  BuildingField,
  BuildingFlag,
  CELL_SHIFT,
  crossingTerrain,
  Fog as FogState,
  GameState,
  HEADER_LENGTH,
  HeaderField,
  type MapInfo,
  NODE_STRIDE,
  NodeField,
  Order,
  PLAYER_COUNT,
  PlaceBit,
  Scenario,
  Terrain,
  type Snapshot,
  TOWN_STRIDE,
  TownField,
  TownFlag,
  TownState,
  UNIT_STRIDE,
  UnitField,
  UnitFlag,
  UnitType,
  WALL_HOLD_STRIDE,
  WALL_SHIFT_STRIDE,
  WallHold,
  WallHoldField,
  WallShiftField,
  WARNING_STRIDE,
  WarningField,
} from "../protocol.ts";
import { townInSight, writeTownRow } from "../core/fog.ts";
import type { Game } from "../core/game.ts";
import type { GameMap } from "../core/map.ts";
import { onWall } from "../core/units.ts";
import { wallStretch, wayFrame, wayGates, wayGatesDown } from "../core/wall-walk.ts";
import { BUILDINGS, CANNON, FARMLAND_REACH, MAGE_CAP, MAIN_CITY_REPAIR_LOCK, MARKET, OUTPOST, OUTPOST_HIDE, TOWER_REACH, TOWERS, trainTicksOn } from "../core/rules.ts";

export interface PlayerView {
  /** The viewing player, or null for a spectator. */
  player: number | null;
  tick: number;
  header: Int32Array;
  units: Int32Array;
  buildings: Int32Array;
  towns: Int32Array;
  warnings: Int32Array;
  /** R14-07: the viewer's soldiers walking along town walls (WALL_SHIFT_STRIDE rows). */
  wallShifts: Int32Array;
  /** R14-07: the viewer's wall soldiers that stay instead of shifting, and why (WALL_HOLD_STRIDE rows). */
  wallHolds: Int32Array;
  /** Every node the player has seen (NODE_STRIDE rows). */
  nodes: Int32Array;
  /** size * size Fog values as of fogTick. */
  fog: Uint8Array;
  fogTick: number;
  /** size * size PlaceBit values (PROTOCOL.md section 7). */
  placement: Uint8Array;
  /** size * size Terrain values the player knows: explored cells on a random map, all on the fixed map. */
  terrain: Uint8Array;
  /** Own idle farmers, in id order. */
  idleFarmers: Int32Array;
  mapSize: number;
}

export interface RunnerInfo {
  paused: boolean;
  tps: number;
  stepMicros: number;
  stepBatchMicros: number;
}

/**
 * The map as `ready` gives it to `player` (null: a spectator, who knows everything). The fixed
 * map is known whole from the start. On a random map a player starts knowing only its own main
 * city (D-074): no rock, no towns, no enemy main city; the PlayerView brings them as it explores.
 */
export function mapInfo(map: GameMap, player: number | null): MapInfo {
  const mode = map.mode ?? "fixed";
  if (mode === "fixed" || player === null) {
    return { seed: map.seed, size: map.size, terrain: map.terrain.slice(), spawns: map.spawns, towns: map.towns, mode, ...(map.tutorial !== undefined ? { tutorial: { rally: { ...map.tutorial.rally } } } : {}) };
  }
  return {
    seed: map.seed,
    size: map.size,
    terrain: new Uint8Array(map.size * map.size),
    spawns: map.spawns.filter((s) => s.player === player),
    towns: [],
    mode,
  };
}

const SCENARIO_ID: Record<string, number> = {
  standard: Scenario.Standard,
  e2e: Scenario.E2e,
  perf: Scenario.Perf,
  perf200: Scenario.Perf200,
  perf360: Scenario.Perf360,
  wallshift: Scenario.WallShift,
  tutorial: Scenario.Tutorial,
};

/** R14-07: within this many cells (Chebyshev) of a wall stretch an enemy soldier counts as at it (WallShiftField.foes). */
const STRETCH_NEAR = 8;

/**
 * The viewer's soldiers walking along town walls (WALL_SHIFT; a spectator's: everyone's), one row per town, owner, from,
 * to, via and home (PROTOCOL.md 4.7). `sees`: what the viewer sees, for the enemies counted at the stretch walked to.
 */
function wallShiftRows(game: Game, player: number | null, sees: (cx: number, cy: number) => boolean): Int32Array {
  const w = game.w;
  const u = w.units.col;
  const n = w.size;
  const rows = new Map<string, number[]>();
  for (let s = 0; s < w.units.count; s++) {
    const to = u.wallTo[s];
    if (to < 0 || u.wall[s] === to || !onWall(w, s) || u.owner[s] >= PLAYER_COUNT) continue;
    if (player !== null && u.owner[s] !== player) continue;
    const t = w.wallTown[to];
    const from = u.wallFrom[s] >= 0 ? u.wallFrom[s] : u.wall[s];
    const row = [t, u.owner[s], 0, wallStretch(w, from), wallStretch(w, to), wayGates(w, t, from, to, wayFrame(w, u.owner[s], t)), 0, to === u.wallHome[s] ? 1 : 0];
    const key = row.join(",");
    const had = rows.get(key);
    if (had !== undefined) had[WallShiftField.n]++;
    else {
      row[WallShiftField.n] = 1;
      rows.set(key, row);
    }
  }
  const out = new Int32Array(rows.size * WALL_SHIFT_STRIDE);
  let r = 0;
  for (const row of rows.values()) {
    // The enemies the viewer sees at the stretch walked to.
    const t = row[WallShiftField.town];
    const stretch = row[WallShiftField.to];
    let x0 = n;
    let y0 = n;
    let x1 = -1;
    let y1 = -1;
    for (const c of w.walkCells[t]) {
      if (wallStretch(w, c) !== stretch) continue;
      x0 = Math.min(x0, c % n);
      y0 = Math.min(y0, Math.trunc(c / n));
      x1 = Math.max(x1, c % n);
      y1 = Math.max(y1, Math.trunc(c / n));
    }
    let foes = 0;
    for (let s = 0; s < w.units.count; s++) {
      const o = u.owner[s];
      if (o === row[WallShiftField.owner] || o >= PLAYER_COUNT || u.type[s] === UnitType.Farmer || u.action[s] === Action.Garrisoned) continue;
      const cx = u.x[s] >> CELL_SHIFT;
      const cy = u.y[s] >> CELL_SHIFT;
      if (cx < x0 - STRETCH_NEAR || cx > x1 + STRETCH_NEAR || cy < y0 - STRETCH_NEAR || cy > y1 + STRETCH_NEAR) continue;
      if (player !== null ? sees(cx, cy) : game.fog.visible[row[WallShiftField.owner]][cy * n + cx] === 1) foes++;
    }
    row[WallShiftField.foes] = foes;
    out.set(row, r * WALL_SHIFT_STRIDE);
    r++;
  }
  return out;
}

/**
 * The viewer's wall soldiers that stay instead of shifting along the walls (WALL_SHIFT; a spectator's: everyone's), as the
 * simulation keeps them (units.ts holdOn), one row per town, owner, kind, from, to and gates (PROTOCOL.md 4.7).
 */
function wallHoldRows(game: Game, player: number | null): Int32Array {
  const w = game.w;
  const u = w.units.col;
  const rows = new Map<string, number[]>();
  for (let s = 0; s < w.units.count; s++) {
    const kind = u.wallHold[s];
    if (kind === 0 || !onWall(w, s) || u.owner[s] >= PLAYER_COUNT) continue;
    if (player !== null && u.owner[s] !== player) continue;
    const c = u.wall[s];
    const to = u.wallHoldTo[s];
    const t = w.wallTown[c];
    const gates = kind === WallHold.GateDown ? wayGatesDown(w, t, c, to, wayFrame(w, u.owner[s], t)) : 0;
    const key = [t, u.owner[s], kind, wallStretch(w, c), wallStretch(w, to), gates].join(",");
    const had = rows.get(key);
    if (had !== undefined) {
      had[WallHoldField.n]++;
      had[WallHoldField.since] = Math.min(had[WallHoldField.since], u.wallHoldSince[s]);
    } else rows.set(key, [t, u.owner[s], kind, 1, wallStretch(w, c), wallStretch(w, to), gates, u.wallHoldFoes[s], u.wallHoldMine[s], u.wallHoldSince[s]]);
  }
  const out = new Int32Array(rows.size * WALL_HOLD_STRIDE);
  let r = 0;
  for (const row of rows.values()) out.set(row, r++ * WALL_HOLD_STRIDE);
  return out;
}

export function buildView(game: Game, player: number | null, info?: RunnerInfo): PlayerView {
  const w = game.w;
  const fog = game.fog;
  const n = w.size;
  const vis = player === null ? null : fog.visible[player];
  const exp = player === null ? null : fog.explored[player];
  const seesCell = (cx: number, cy: number) => vis === null || vis[cy * n + cx] === 1;

  // Units.
  const u = w.units.col;
  const unitRows: number[] = [];
  const idle: number[] = [];
  for (let s = 0; s < w.units.count; s++) {
    const own = u.owner[s] === player;
    if (!own && player !== null && (u.action[s] === Action.Garrisoned || !seesCell(u.x[s] >> CELL_SHIFT, u.y[s] >> CELL_SHIFT))) continue;
    unitRows.push(s);
    if (own && u.type[s] === UnitType.Farmer && u.order[s] === Order.None && u.action[s] !== Action.Garrisoned) idle.push(u.id[s]);
  }
  // Whom a fighting unit hits (UnitField.attackTarget): only a target this viewer sees.
  const bc = w.buildings.col;
  const attackTarget = (s: number): number => {
    const tid = u.target[s];
    if (u.action[s] !== Action.Attack || tid < 0) return -1;
    if (player === null) return tid;
    const ts = w.unit(tid);
    if (ts >= 0) return u.owner[ts] === player || (u.action[ts] !== Action.Garrisoned && seesCell(u.x[ts] >> CELL_SHIFT, u.y[ts] >> CELL_SHIFT)) ? tid : -1;
    const bs = w.building(tid);
    if (bs < 0) return -1;
    if (bc.owner[bs] === player) return tid;
    for (let y = bc.cellY[bs]; y < bc.cellY[bs] + w.tall(bs); y++) for (let x = bc.cellX[bs]; x < bc.cellX[bs] + w.wide(bs); x++) if (seesCell(x, y)) return tid;
    return -1;
  };
  const units = new Int32Array(unitRows.length * UNIT_STRIDE);
  unitRows.forEach((s, r) => {
    const o = r * UNIT_STRIDE;
    units[o + UnitField.id] = u.id[s];
    units[o + UnitField.owner] = u.owner[s];
    units[o + UnitField.type] = u.type[s];
    units[o + UnitField.x] = u.x[s];
    units[o + UnitField.y] = u.y[s];
    units[o + UnitField.hp] = u.hp[s];
    units[o + UnitField.shield] = u.shield[s];
    units[o + UnitField.action] = u.action[s];
    units[o + UnitField.facing] = u.facing[s];
    units[o + UnitField.carryKind] = u.carryKind[s];
    units[o + UnitField.carryAmount] = u.carryAmount[s];
    units[o + UnitField.order] = u.order[s];
    units[o + UnitField.orderTarget] = u.orderTarget[s];
    units[o + UnitField.stance] = u.stance[s];
    units[o + UnitField.castProgress] = u.castProgress[s];
    const idleFarmer = u.owner[s] === player && u.type[s] === UnitType.Farmer && u.order[s] === Order.None && u.action[s] !== Action.Garrisoned;
    units[o + UnitField.flags] = u.flags[s] | (idleFarmer ? UnitFlag.IdleFarmer : 0) | (onWall(w, s) ? UnitFlag.OnWall : 0);
    units[o + UnitField.castCooldown] = u.castCooldown[s];
    units[o + UnitField.attackTarget] = attackTarget(s);
  });

  // Buildings: own and currently seen ones live; others from memory.
  const b = w.buildings.col;
  const rows: number[][] = [];
  const seenNow = new Set<number>();
  for (let s = 0; s < w.buildings.count; s++) {
    const own = b.owner[s] === player;
    let visible = own || player === null;
    if (!visible) {
      for (let y = b.cellY[s]; y < b.cellY[s] + w.tall(s) && !visible; y++) {
        for (let x = b.cellX[s]; x < b.cellX[s] + w.wide(s); x++) {
          if (seesCell(x, y)) {
            visible = true;
            break;
          }
        }
      }
    }
    if (!visible) continue;
    seenNow.add(b.id[s]);
    const row = new Array(BUILDING_STRIDE).fill(0);
    row[BuildingField.id] = b.id[s];
    row[BuildingField.owner] = b.owner[s];
    row[BuildingField.type] = b.type[s];
    row[BuildingField.cellX] = b.cellX[s];
    row[BuildingField.cellY] = b.cellY[s];
    row[BuildingField.hp] = b.hp[s];
    row[BuildingField.progress] = b.progress[s];
    if (own || player === null) {
      let packed = 0;
      const q = [b.q0[s], b.q1[s], b.q2[s], b.q3[s], b.q4[s], b.q5[s], b.q6[s]];
      for (let k = 0; k < b.queueLength[s]; k++) packed |= (q[k] & 15) << (4 * k);
      row[BuildingField.queueLength] = b.queueLength[s];
      row[BuildingField.queuePacked] = packed;
      const head = b.queueLength[s] > 0 ? trainTicksOn(w.map, b.q0[s]) : 0;
      row[BuildingField.queueProgress] = head > 0 ? Math.trunc((b.queueTicks[s] * 1000) / head) : 0;
      row[BuildingField.rallyX] = b.rallyX[s];
      row[BuildingField.rallyY] = b.rallyY[s];
      row[BuildingField.garrisoned] = b.garrisoned[s];
      row[BuildingField.soldiers] = b.soldiers[s];
      // Spearmen posted at an own outpost (D-080), on their way or standing guard.
      if (b.type[s] === BuildingType.Outpost) {
        let posted = 0;
        for (let k = 0; k < w.units.count; k++) if (u.order[k] === Order.Post && u.orderTarget[k] === b.id[s]) posted++;
        row[BuildingField.posted] = posted;
      }
    } else {
      row[BuildingField.rallyX] = -1;
      row[BuildingField.rallyY] = -1;
    }
    row[BuildingField.flags] = w.tick - b.lastHurt[s] < 60 ? BuildingFlag.UnderAttack : 0;
    if (
      (own || player === null) &&
      b.type[s] === BuildingType.MainCity &&
      b.hp[s] < BUILDINGS[BuildingType.MainCity].hp &&
      w.tick - b.lastHurt[s] < MAIN_CITY_REPAIR_LOCK
    ) {
      row[BuildingField.flags] |= BuildingFlag.RepairLocked;
    }
    if (own || player === null) row[BuildingField.flags] |= b.flags[s] & (BuildingFlag.AutoTrain | BuildingFlag.AutoPopulationFull);
    // Someone hiding inside (round 7, D-061): everyone who sees the building learns that much, no more.
    if (b.garrisoned[s] > 0 || b.soldiers[s] > 0) row[BuildingField.flags] |= BuildingFlag.Occupied;
    // An outpost holding (D-080): everyone who sees it.
    if (b.type[s] === BuildingType.Outpost) row[BuildingField.flags] |= b.flags[s] & BuildingFlag.Hold;
    // D-119 (OUTPOST_HIDE): the spearmen in an outpost stand on top of it on the screen, so everyone who
    // sees it learns how many (ceo 2026-11-04); a tower's and a main city's stay its owner's.
    if (OUTPOST_HIDE.on && b.type[s] === BuildingType.Outpost) row[BuildingField.soldiers] = b.soldiers[s];
    // D-165: the way an outpost faces, for everyone who sees it.
    if (b.type[s] === BuildingType.Outpost) row[BuildingField.facing] = b.facing[s];
    rows.push(row);
  }
  if (player !== null) {
    for (const m of fog.memory[player]) {
      if (seenNow.has(m[0])) continue;
      const row = new Array(BUILDING_STRIDE).fill(0);
      row[BuildingField.id] = m[0];
      row[BuildingField.owner] = m[1];
      row[BuildingField.type] = m[2];
      row[BuildingField.cellX] = m[3];
      row[BuildingField.cellY] = m[4];
      row[BuildingField.hp] = m[5];
      row[BuildingField.progress] = 1000;
      row[BuildingField.rallyX] = -1;
      row[BuildingField.rallyY] = -1;
      row[BuildingField.flags] = BuildingFlag.Remembered;
      // D-165: a remembered outpost faces as last seen.
      row[BuildingField.facing] = m[6] ?? 0;
      rows.push(row);
    }
  }
  rows.sort((a, c) => a[0] - c[0]);
  const buildings = new Int32Array(rows.length * BUILDING_STRIDE);
  rows.forEach((row, r) => buildings.set(row, r * BUILDING_STRIDE));

  // Towns: the ones seen, live while in sight (any cell of the castle, D-089), else as last seen.
  const townRows: Int32Array[] = [];
  for (let t = 0; t < w.townSize.length; t++) {
    const row = new Int32Array(TOWN_STRIDE);
    if (player === null || townInSight(w, vis!, t)) {
      writeTownRow(w, t, row, 0);
      row[TownField.flags] |= TownFlag.Visible;
    } else if (fog.townKnown[player][t] === 1) {
      row.set(fog.townSeen[player].subarray(t * TOWN_STRIDE, (t + 1) * TOWN_STRIDE));
      row[TownField.flags] &= ~TownFlag.Visible;
    } else {
      continue;
    }
    townRows.push(row);
  }
  const towns = new Int32Array(townRows.length * TOWN_STRIDE);
  townRows.forEach((row, r) => towns.set(row, r * TOWN_STRIDE));

  // Nodes: ever seen, amount as last seen.
  const nodeCount = w.nodeAmount.length;
  const nodeRows: number[] = [];
  for (let i = 0; i < nodeCount; i++) {
    if (player === null || fog.nodeSeen[player][i] >= 0) nodeRows.push(i);
  }
  const nodes = new Int32Array(nodeRows.length * NODE_STRIDE);
  nodeRows.forEach((i, r) => {
    const o = r * NODE_STRIDE;
    nodes[o + NodeField.id] = i;
    nodes[o + NodeField.kind] = w.nodeKind[i];
    nodes[o + NodeField.cellX] = w.nodeX[i];
    nodes[o + NodeField.cellY] = w.nodeY[i];
    const visible = seesCell(w.nodeX[i], w.nodeY[i]);
    nodes[o + NodeField.amount] = player === null || visible ? w.nodeAmount[i] : fog.nodeSeen[player][i];
    nodes[o + NodeField.visible] = visible ? 1 : 0;
  });

  // Fog grid.
  const fogGrid = new Uint8Array(n * n);
  if (player === null) fogGrid.fill(FogState.Visible);
  else for (let i = 0; i < n * n; i++) fogGrid[i] = vis![i] === 1 ? FogState.Visible : exp![i] === 1 ? FogState.Explored : FogState.Unexplored;

  // Header.
  const header = new Int32Array(HEADER_LENGTH);
  header[HeaderField.tick] = w.tick;
  header[HeaderField.paused] = info?.paused ? 1 : 0;
  header[HeaderField.speed] = Math.round((info?.tps ?? 20) * 100);
  let state: number = GameState.Running;
  if (w.over) state = w.winner === -1 ? GameState.Draw : player === null || w.winner === player ? GameState.Won : GameState.Lost;
  header[HeaderField.gameState] = state;
  if (player !== null && player < PLAYER_COUNT) {
    for (let r = 0; r < 4; r++) header[HeaderField.food + r] = w.res[player * 4 + r];
    let mages = 0;
    for (let s = 0; s < w.units.count; s++) if (u.owner[s] === player && u.type[s] === UnitType.Mage) mages++;
    header[HeaderField.population] = w.population(player);
    header[HeaderField.populationCap] = w.populationCap(player);
    header[HeaderField.populationCeiling] = w.populationCeiling(player);
    // The market's prices (D-101), one's own, while it is on.
    if (MARKET.on) {
      header[HeaderField.priceFood] = w.marketPrice[player * 2];
      header[HeaderField.priceWood] = w.marketPrice[player * 2 + 1];
    }
    header[HeaderField.mages] = mages;
    header[HeaderField.mageCap] = MAGE_CAP;
    header[HeaderField.ratioFood] = w.ecoRatio[player * 3];
    header[HeaderField.ratioWood] = w.ecoRatio[player * 3 + 1];
    header[HeaderField.ratioGold] = w.ecoRatio[player * 3 + 2];
    header[HeaderField.ratioOn] = w.ecoOn[player];
    header[HeaderField.recall] = w.recall[player];
    for (let r = 0; r < 4; r++) header[HeaderField.reserveFood + r] = w.reserve[player * 4 + r];
  }
  header[HeaderField.stepMicros] = info?.stepMicros ?? 0;
  header[HeaderField.stepBatchMicros] = info?.stepBatchMicros ?? 0;
  header[HeaderField.fogTick] = fog.fogTick;
  header[HeaderField.scenario] = SCENARIO_ID[game.config.scenario] ?? Scenario.Standard;

  // Cannon warnings: each calibrating mage's blast area, when its centre cell is seen.
  const casting: number[] = [];
  for (let s = 0; s < w.units.count; s++) {
    if (u.order[s] !== Order.Cast) continue;
    if (u.owner[s] !== player && !seesCell(u.castX[s] >> CELL_SHIFT, u.castY[s] >> CELL_SHIFT)) continue;
    casting.push(s);
  }
  const warnings = new Int32Array(casting.length * WARNING_STRIDE);
  casting.forEach((s, r) => {
    const o = r * WARNING_STRIDE;
    warnings[o + WarningField.id] = u.id[s];
    warnings[o + WarningField.owner] = u.owner[s];
    warnings[o + WarningField.x] = u.castX[s];
    warnings[o + WarningField.y] = u.castY[s];
    warnings[o + WarningField.radius] = CANNON.radius;
    warnings[o + WarningField.ticksLeft] = CANNON.calibrateTicks - u.castProgress[s];
  });

  const wallShifts = wallShiftRows(game, player, seesCell);
  const wallHolds = wallHoldRows(game, player);

  // Placement: rock, nodes as last seen, and every building the player knows block;
  // unexplored cells are marked; farm land comes from own finished main cities and granaries.
  const placement = new Uint8Array(n * n);
  const terrain = w.map.terrain;
  // On a random map the ground is known only where explored (D-074).
  const rockSeen = w.map.mode === "random" ? exp : null;
  const known = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const seen = rockSeen === null || rockSeen[i] === 1;
    let bits = 0;
    if (seen) known[i] = terrain[i];
    // Castle walls and gates (D-089), known like rock; nothing is built on any ground but open
    // ground (R6-51: water and cliffs block, fords and bridges are crossings).
    if (seen && terrain[i] === Terrain.Wall) bits = PlaceBit.Blocked | PlaceBit.Wall;
    else if (seen && crossingTerrain(terrain[i])) bits = PlaceBit.Crossing;
    else if (seen && terrain[i] !== Terrain.Open) bits = PlaceBit.Blocked;
    else if (seen && w.gateAt[i] === 1) bits = PlaceBit.Gate;
    // Each gate's lane (the gate, the cell in front, the cell behind) stays open: no building.
    if (seen && w.gateLane[i] === 1) bits |= PlaceBit.GateLane;
    // A keep's ground (D-100): its keep stands again there, so no building even while it is down.
    if (seen && w.keepGround[i] === 1) bits |= PlaceBit.Blocked;
    if (exp !== null && exp[i] === 0) bits |= PlaceBit.Unexplored;
    placement[i] = bits;
  }
  for (let k = 0; k < nodeCount; k++) {
    const amount = player === null ? w.nodeAmount[k] : fog.nodeSeen[player][k];
    if (amount > 0) placement[w.nodeY[k] * n + w.nodeX[k]] |= PlaceBit.Blocked;
  }
  for (const row of rows) {
    const x0 = row[BuildingField.cellX];
    const y0 = row[BuildingField.cellY];
    const t = row[BuildingField.type];
    const sx = w.sideX(t, x0, y0);
    const sy = w.sideY(t, x0, y0);
    const size = sx;
    for (let y = y0; y < y0 + sy; y++) for (let x = x0; x < x0 + sx; x++) placement[y * n + x] |= PlaceBit.Blocked;
    // Tower land (round 7, PlaceBit.TowerLand): near an own finished main city, or (D-080) outpost.
    const towerBase = t === BuildingType.MainCity || (OUTPOST.on && t === BuildingType.Outpost);
    if (TOWERS.on && row[BuildingField.owner] === player && row[BuildingField.progress] >= 1000 && towerBase) {
      const r = t === BuildingType.Outpost ? TOWER_REACH.outpost : TOWER_REACH.mainCity;
      for (let y = Math.max(0, y0 - r); y < Math.min(n, y0 + size + r); y++) {
        for (let x = Math.max(0, x0 - r); x < Math.min(n, x0 + size + r); x++) placement[y * n + x] |= PlaceBit.TowerLand;
      }
    }
    const land = row[BuildingField.owner] === player && row[BuildingField.progress] >= 1000 && (t === BuildingType.MainCity || t === BuildingType.Granary);
    if (!land) continue;
    for (let y = Math.max(0, y0 - FARMLAND_REACH); y < Math.min(n, y0 + size + FARMLAND_REACH); y++) {
      for (let x = Math.max(0, x0 - FARMLAND_REACH); x < Math.min(n, x0 + size + FARMLAND_REACH); x++) placement[y * n + x] |= PlaceBit.FarmLand;
    }
  }

  // Tower land around towns the player repairs or governs (round 7).
  if (TOWERS.on && player !== null) {
    for (let t = 0; t < w.townSize.length; t++) {
      if (w.townOwner[t] !== player || (w.townState[t] !== TownState.Repairing && w.townState[t] !== TownState.Governed)) continue;
      // Inside the walls, and TOWER_REACH.town cells outside them (D-089; the wall is the first ring).
      const c = w.castles[t].inside;
      const r = TOWER_REACH.town + 1;
      for (let y = Math.max(0, w.townY[t] + c.y0 - r); y <= Math.min(n - 1, w.townY[t] + c.y1 + r); y++) {
        for (let x = Math.max(0, w.townX[t] + c.x0 - r); x <= Math.min(n - 1, w.townX[t] + c.x1 + r); x++) placement[y * n + x] |= PlaceBit.TowerLand;
      }
    }
  }

  return {
    player,
    tick: w.tick,
    header,
    units,
    buildings,
    towns,
    warnings,
    wallShifts,
    wallHolds,
    nodes,
    fog: fogGrid,
    fogTick: fog.fogTick,
    placement,
    terrain: known,
    idleFarmers: Int32Array.from(idle),
    mapSize: n,
  };
}

/** Turns views into snapshots: node rows only when they change, fog only when updated. */
export class SnapshotEncoder {
  private lastAmount: Int32Array;
  private lastVisible: Int8Array;
  private lastFogTick = -1;

  constructor(nodeCount: number) {
    this.lastAmount = new Int32Array(nodeCount).fill(-2);
    this.lastVisible = new Int8Array(nodeCount).fill(-1);
  }

  encode(view: PlayerView, events: Snapshot["events"]): Snapshot {
    const changed: number[] = [];
    for (let r = 0; r < view.nodes.length / NODE_STRIDE; r++) {
      const o = r * NODE_STRIDE;
      const id = view.nodes[o + NodeField.id];
      const amount = view.nodes[o + NodeField.amount];
      const visible = view.nodes[o + NodeField.visible];
      if (this.lastAmount[id] !== amount || this.lastVisible[id] !== visible) {
        this.lastAmount[id] = amount;
        this.lastVisible[id] = visible;
        changed.push(r);
      }
    }
    const nodes = new Int32Array(changed.length * NODE_STRIDE);
    changed.forEach((r, k) => nodes.set(view.nodes.subarray(r * NODE_STRIDE, (r + 1) * NODE_STRIDE), k * NODE_STRIDE));
    const fogNew = view.fogTick !== this.lastFogTick;
    this.lastFogTick = view.fogTick;
    return {
      type: "snapshot",
      header: view.header,
      units: view.units,
      buildings: view.buildings,
      towns: view.towns,
      warnings: view.warnings,
      wallShifts: view.wallShifts,
      wallHolds: view.wallHolds,
      nodes,
      fog: fogNew ? view.fog : null,
      placement: fogNew ? view.placement : null,
      terrain: fogNew ? view.terrain : null,
      idleFarmers: view.idleFarmers,
      events,
    };
  }
}

/** Buffers to transfer with a snapshot. */
export function transferables(s: Snapshot): ArrayBuffer[] {
  const out = [s.header, s.units, s.buildings, s.towns, s.warnings, s.nodes, s.idleFarmers].map((a) => a.buffer as ArrayBuffer);
  if (s.fog !== null) out.push(s.fog.buffer as ArrayBuffer);
  if (s.placement !== null) out.push(s.placement.buffer as ArrayBuffer);
  if (s.terrain != null) out.push(s.terrain.buffer as ArrayBuffer);
  return out;
}
