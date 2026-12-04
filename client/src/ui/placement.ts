// Building placement (GDD §10 放建築): the preview follows the finger, snapped to cells and
// coloured by sim/src/placement.ts on the snapshot's placement grid; when the finger lifts,
// ✓ sends `build`, ✗ cancels. Pure state, drawn by render/ and ui/overlays.ts.

import { type BuildingInfo, BuildingType, checkPlacement, type CommandBody, PlaceBit, type PlacementGrid, Reject } from "../sim.ts";
import { TILE_PX } from "../tuning.ts";

export type PlacementPhase = "dragging" | "confirm";

/** Why the ground turns an outpost the way it does (sim/src/core/facing.ts FacingWhy's reason). */
export type FacingReason = "bridge" | "narrow" | "open";

/**
 * 哨所 (R27, design/r27/spec.md 3.1): the way it faces, 0-7 (0 east, clockwise on the screen), and whether it follows the
 * ground (自動: as it is dragged, the spot's own way, `ground`) or was turned (轉過: it keeps its way as it is dragged);
 * on the spot's own way again, 自動 again. `reason`: the spot's (the label's 擋住橋頭, 擋住窄路, 背對主城).
 */
export interface PlaceFacing {
  dir: number;
  auto: boolean;
  ground: number;
  reason: FacingReason;
}

export class Placement {
  readonly info: Pick<BuildingInfo, "type" | "size">;
  readonly builders: number[];
  cellX = 0;
  cellY = 0;
  valid = false;
  phase: PlacementPhase = "dragging";
  /** An outpost that turns (R27; features.outpostFacing): its way; null for every other building (no dir). */
  facing: PlaceFacing | null = null;
  /** The town whose militia reach the site (離民兵太近), set by Game; null when none. */
  militia: number | null = null;

  constructor(info: Pick<BuildingInfo, "type" | "size">, builders: number[]) {
    this.info = info;
    this.builders = builders;
  }

  /** Centre the footprint on the world point (the finger), snapped to cells. */
  moveTo(wx: number, wy: number, grid: PlacementGrid | null): void {
    const s = this.info.size;
    this.cellX = Math.floor(wx / TILE_PX - s / 2 + 0.5);
    this.cellY = Math.floor(wy / TILE_PX - s / 2 + 0.5);
    this.phase = "dragging";
    this.revalidate(grid);
  }

  /** The finger lifted: show ✓ and ✗. */
  release(): void {
    this.phase = "confirm";
  }

  /** The spot's own way (the game works it out as the preview moves): followed while 自動; met again, 自動 again. */
  setGround(dir: number, reason: FacingReason): void {
    const f = this.facing;
    if (f === null) return;
    f.ground = dir;
    f.reason = reason;
    if (f.auto || f.dir === dir) {
      f.dir = dir;
      f.auto = true;
    }
  }

  /** 旋轉 (R27 3.2): 45 degrees clockwise (7, then 0); on the spot's own way, 自動 again. */
  rotate(): void {
    const f = this.facing;
    if (f === null) return;
    f.dir = (f.dir + 1) % 8;
    f.auto = f.dir === f.ground;
  }

  revalidate(grid: PlacementGrid | null): void {
    this.valid = grid !== null && checkPlacement(grid, this.info, this.cellX, this.cellY) === 0 && towerLandOk(grid, this.info, this.cellX, this.cellY);
  }

  /** ✓: the build command, or null while the spot is red or nobody can build. */
  /** The build order; with no farmers chosen the simulation sends the nearest ones (D-024). */
  confirm(): CommandBody | null {
    if (!this.valid) return null;
    // An outpost the way it faces now (R27 section 6: build's dir).
    return this.facing === null ? { c: "build", u: this.builders, type: this.info.type, x: this.cellX, y: this.cellY } : { c: "build", u: this.builders, type: this.info.type, x: this.cellX, y: this.cellY, dir: this.facing.dir };
  }

  /** Footprint in world px, for drawing and for placing ✓ and ✗ beside it. */
  rect(): { x: number; y: number; w: number; h: number } {
    const s = this.info.size * TILE_PX;
    return { x: this.cellX * TILE_PX, y: this.cellY * TILE_PX, w: s, h: s };
  }
}

/** Why the preview is red on a castle's wall (D-089). */
export const WALL_TEXT = "城牆上不能蓋";
/** Why a building may not go on a gate's lane (D-089, ceo 2026-10-20: 城門一直開著，誰都能走). */
export const GATE_LANE_TEXT = "城門要留給人走，不能蓋";
/** Why a building may not go on a ford or a bridge (R6-51, ceo 2026-10-20: crossings stay open). */
export const CROSSING_TEXT = "橋和淺灘要留給人走，不能蓋";

/**
 * Why a building may not go there, from the simulation's own marks and rule: on a gate's lane
 * (checkPlacement's GateLane, D-089), on a ford or a bridge (its Crossing, R6-51), on a castle's
 * wall (Wall); null otherwise (the other reasons, or none).
 */
export function placeReason(grid: PlacementGrid, building: Pick<BuildingInfo, "type" | "size">, cellX: number, cellY: number): string | null {
  // The simulation's own answer first, in its order: GateLane, then Crossing (PROTOCOL.md section 7).
  const r = checkPlacement(grid, building, cellX, cellY);
  if (r === Reject.GateLane) return GATE_LANE_TEXT;
  if (r === Reject.Crossing) return CROSSING_TEXT;
  return onWall(grid, building, cellX, cellY) ? WALL_TEXT : null;
}

/** The footprint is on a castle's wall (D-089: the simulation marks it Wall, and Blocked: nothing is built there). */
export function onWall(grid: PlacementGrid, building: Pick<BuildingInfo, "size">, cellX: number, cellY: number): boolean {
  const n = grid.size;
  for (let y = cellY; y < cellY + building.size; y++) {
    for (let x = cellX; x < cellX + building.size; x++) {
      if (x >= 0 && y >= 0 && x < n && y < n && (grid.cells[y * n + x] & PlaceBit.Wall) !== 0) return true;
    }
  }
  return false;
}

/**
 * 箭樓 (round 7, D-061): every footprint cell must be TowerLand, near the own main city or a
 * town we govern or repair (sim/PROTOCOL.md section 7). Checked here as well, so the preview is
 * red there whatever `checkPlacement` of this version says. Other buildings: always true.
 */
export function towerLandOk(grid: PlacementGrid, building: Pick<BuildingInfo, "type" | "size">, cellX: number, cellY: number): boolean {
  if (building.type !== BuildingType.ArrowTower) return true;
  const n = grid.size;
  for (let y = cellY; y < cellY + building.size; y++) {
    for (let x = cellX; x < cellX + building.size; x++) {
      if (x < 0 || y < 0 || x >= n || y >= n || (grid.cells[y * n + x] & PlaceBit.TowerLand) === 0) return false;
    }
  }
  return true;
}
