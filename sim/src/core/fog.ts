// Fog of war, per player: a visible grid (rebuilt every FOG_EVERY ticks by stamping integer
// circle masks for every own unit and building), an explored grid (everything ever
// visible), and memory — the last sighting of each enemy or neutral building, each
// resource node and each town. Memory is simulation state: the AI decides from it.

import { IDENTITY, footprintCentre } from "../frame.ts";
import { Action, BuildingType, CELL_SHIFT, NEUTRAL, Order, PLAYER_COUNT, TOWN_STRIDE, TownField, TownFlag, TownState, UnitType } from "../protocol.ts";
import { BUILDINGS, CANNON, OUTPOST_FACING, PLUNDER_RECOVERY, REVEAL_CAST, TOWN_ONCE, TOWNS, townIncomePermille, UNITS } from "./rules.ts";
import type { World } from "./world.ts";
import { alwaysSeen } from "./tutorial.ts";

const MAX_SIGHT = 10;
/** MASKS[r] = [dx, dy, dx, dy, ...] of the disc of radius r (cells). */
const MASKS: number[][] = [];
for (let r = 0; r <= MAX_SIGHT; r++) {
  const m: number[] = [];
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy <= r * r + r) m.push(dx, dy);
    }
  }
  MASKS.push(m);
}

/** One remembered building: [id, owner, type, cellX, cellY, hp]. */
export const MEM_STRIDE = 6;

export class Fog {
  visible: Uint8Array[] = [];
  explored: Uint8Array[] = [];
  /** Remembered enemy/neutral buildings per player, rows of MEM_STRIDE, in id order. */
  memory: number[][][] = [];
  /** Last seen amount of each node per player, -1 = never seen. */
  nodeSeen: Int32Array[] = [];
  /** Last seen town rows (TownField layout) per player; flags 0 = never explored. */
  townSeen: Int32Array[] = [];
  /** 1 once the player has seen the town (any cell of its castle, D-089), per player. */
  townKnown: Uint8Array[] = [];
  fogTick = -1;

  constructor(w: World) {
    const cells = w.size * w.size;
    for (let p = 0; p < PLAYER_COUNT; p++) {
      this.visible.push(new Uint8Array(cells));
      this.explored.push(new Uint8Array(cells));
      this.memory.push([]);
      this.nodeSeen.push(new Int32Array(w.nodeAmount.length).fill(-1));
      this.townSeen.push(new Int32Array(w.townSize.length * TOWN_STRIDE));
      this.townKnown.push(new Uint8Array(w.townSize.length));
    }
  }

  /** Start of game: each player has explored the area around its spawn and knows its nodes. */
  reveal(w: World, radius: number): void {
    const n = w.size;
    for (let p = 0; p < PLAYER_COUNT; p++) {
      const s = w.homes[p];
      const exp = this.explored[p];
      for (let y = Math.max(0, s.cellY - radius); y <= Math.min(n - 1, s.cellY + radius); y++) {
        for (let x = Math.max(0, s.cellX - radius); x <= Math.min(n - 1, s.cellX + radius); x++) {
          if ((x - s.cellX) * (x - s.cellX) + (y - s.cellY) * (y - s.cellY) <= radius * radius) exp[y * n + x] = 1;
        }
      }
      const seen = this.nodeSeen[p];
      for (let k = 0; k < seen.length; k++) if (exp[w.nodeY[k] * n + w.nodeX[k]] === 1) seen[k] = w.nodeAmount[k];
    }
  }

  update(w: World): void {
    this.fogTick = w.tick;
    const n = w.size;
    const u = w.units.col;
    const b = w.buildings.col;
    for (let p = 0; p < PLAYER_COUNT; p++) {
      const vis = this.visible[p];
      const exp = this.explored[p];
      vis.fill(0);
      const stamp = (cx: number, cy: number, r: number) => {
        const m = MASKS[Math.min(r, MAX_SIGHT)];
        for (let i = 0; i < m.length; i += 2) {
          const x = cx + m[i];
          const y = cy + m[i + 1];
          if (x >= 0 && y >= 0 && x < n && y < n) vis[y * n + x] = 1;
        }
      };
      for (let s = 0; s < w.units.count; s++) {
        if (u.owner[s] !== p) continue;
        stamp(u.x[s] >> CELL_SHIFT, u.y[s] >> CELL_SHIFT, UNITS[u.type[s]].sight);
      }
      for (let s = 0; s < w.buildings.count; s++) {
        if (b.owner[s] !== p) continue;
        const info = BUILDINGS[b.type[s]];
        const c = footprintCentre(w.map.frames[p] ?? IDENTITY, b.cellX[s], b.cellY[s], info.size);
        stamp(c.x, c.y, info.sight + (info.size >> 1));
      }
      // Another player's mage calibrating the cannon, or that fired it in the last
      // REVEAL_CAST.ticks, shows in its own cell (D-057).
      if (REVEAL_CAST.on) {
        for (let s = 0; s < w.units.count; s++) {
          if (u.owner[s] === p || u.owner[s] >= PLAYER_COUNT || u.type[s] !== UnitType.Mage) continue;
          if (u.order[s] === Order.Cast || u.castCooldown[s] > CANNON.cooldownTicks - REVEAL_CAST.ticks) stamp(u.x[s] >> CELL_SHIFT, u.y[s] >> CELL_SHIFT, 0);
        }
      }
      // R25: in the tutorial each side always sees the other's main city.
      alwaysSeen(w, p, (x, y) => {
        if (x >= 0 && y >= 0 && x < n && y < n) vis[y * n + x] = 1;
      });
      for (let i = 0; i < vis.length; i++) if (vis[i] === 1) exp[i] = 1;

      // Buildings: currently visible ones replace their memory; memories whose footprint is
      // visible but whose building is gone are dropped; the rest are kept.
      const next: number[][] = [];
      const old = this.memory[p];
      const footprintVisible = (type: number, cellX: number, cellY: number) => {
        const sx = w.sideX(type, cellX, cellY);
        const sy = w.sideY(type, cellX, cellY);
        for (let y = cellY; y < cellY + sy; y++) {
          for (let x = cellX; x < cellX + sx; x++) if (vis[y * n + x] === 1) return true;
        }
        return false;
      };
      let oi = 0;
      for (let s = 0; s < w.buildings.count; s++) {
        const id = b.id[s];
        while (oi < old.length && old[oi][0] < id) {
          const m = old[oi++];
          if (!footprintVisible(m[2], m[3], m[4])) next.push(m);
        }
        const keepOld = oi < old.length && old[oi][0] === id ? old[oi++] : null;
        if (b.owner[s] === p) continue;
        if (footprintVisible(b.type[s], b.cellX[s], b.cellY[s])) {
          const m = [id, b.owner[s], b.type[s], b.cellX[s], b.cellY[s], b.hp[s]];
          // D-165: an outpost is remembered facing as last seen (only while OUTPOST_FACING is on: else as before).
          if (OUTPOST_FACING.on && b.type[s] === BuildingType.Outpost) m.push(b.facing[s]);
          next.push(m);
        } else if (keepOld !== null) {
          next.push(keepOld);
        }
      }
      while (oi < old.length) {
        const m = old[oi++];
        if (!footprintVisible(m[2], m[3], m[4])) next.push(m);
      }
      this.memory[p] = next;

      const seen = this.nodeSeen[p];
      for (let i = 0; i < seen.length; i++) {
        if (vis[w.nodeY[i] * n + w.nodeX[i]] === 1) seen[i] = w.nodeAmount[i];
      }

      const towns = this.townSeen[p];
      for (let t = 0; t < w.townSize.length; t++) {
        const o = t * TOWN_STRIDE;
        if (townInSight(w, vis, t)) {
          writeTownRow(w, t, towns, o);
          towns[o + TownField.flags] |= TownFlag.Visible;
          this.townKnown[p][t] = 1;
        } else {
          towns[o + TownField.flags] &= ~TownFlag.Visible;
        }
      }
    }
  }
}

/** Does a player with these visible cells see town t: any cell of its castle (D-089)? */
export function townInSight(w: World, vis: Uint8Array, t: number): boolean {
  const cells = w.castleCells[t];
  for (let i = 0; i < cells.length; i++) if (vis[cells[i]] === 1) return true;
  return false;
}

/** The live row of a town (TownField layout), as everyone who sees it gets it. */
export function writeTownRow(w: World, t: number, out: Int32Array, o: number): void {
  const rule = TOWNS[w.townSize[t]];
  out[o + TownField.id] = t;
  out[o + TownField.state] = w.townState[t];
  out[o + TownField.owner] = w.townOwner[t];
  out[o + TownField.timer] = w.townTimer[t];
  out[o + TownField.timerTotal] = w.townTimerTotal[t];
  let militia = 0;
  let garrison = 0;
  const u = w.units.col;
  for (let s = 0; s < w.units.count; s++) {
    if (u.home[s] === t && u.owner[s] === NEUTRAL) militia++;
    if (u.owner[s] === w.townOwner[t] && u.owner[s] !== NEUTRAL && u.type[s] !== UnitType.Farmer && u.action[s] !== Action.Garrisoned) {
      // Inside the walls or on them, as what holds the town (towns.ts).
      if (w.standsIn(t, s)) garrison++;
    }
  }
  out[o + TownField.garrison] = garrison;
  out[o + TownField.garrisonNeeded] = rule.garrisonNeeded;
  out[o + TownField.militia] = militia;
  out[o + TownField.revoltTimer] = w.townRevolt[t];
  const held = w.townState[t] === TownState.Repairing || w.townState[t] === TownState.Governed;
  // Plundered (round 7, D-061): shown only while a rule uses it, so games without them see what they saw.
  const plundered = (TOWN_ONCE.on || PLUNDER_RECOVERY.on) && w.townPlundered[t] !== 0;
  out[o + TownField.flags] =
    (out[o + TownField.flags] & TownFlag.Visible) |
    (held && garrison < rule.garrisonNeeded ? TownFlag.BelowGarrison : 0) |
    (w.townContested[t] === 1 ? TownFlag.Contested : 0) |
    (plundered ? TownFlag.Plundered : 0);
  out[o + TownField.incomePermille] = townIncomePermille(w.townPlundered[t], w.townRecover[t]);
  out[o + TownField.cellX] = w.townX[t];
  out[o + TownField.cellY] = w.townY[t];
  out[o + TownField.size] = w.townSize[t];
}
