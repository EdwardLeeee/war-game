// 建築與資源點的圖集 (D-085, docs/sprite-atlas.md section 12, design/b1/atlas-buildings.md):
// their description files, and which frame a building or a node shows: its construction stage,
// damaged, its rubble; a tree's culture by blocks and its variant by cell, a gold mine half mined,
// a field's crops. Pure, for the unit tests; render/structure-art.ts draws.

import type { FrameRect } from "./spec.ts";

export const BUILDINGS_FORMAT = "war-game buildings 1";
export const NODES_FORMAT = "war-game nodes 1";

/** 東陸 or 西陸, as the buildings' and nodes' frames name them. */
export type Side = "E" | "W";

/** `repair` (art-v6, a keep only): its rubble with scaffolding, while its town is repaired. */
export type BuildingState = "build1" | "build2" | "build3" | "done" | "damaged" | "rubble" | "repair";

export interface BuildingEntry {
  type: number;
  footprint: [number, number];
  /** Drawn on the ground (the field): under every unit and building. */
  ground?: boolean;
  states: Partial<Record<BuildingState, string>>;
  /** A field's crops, sown to ripe. */
  crops?: string[];
  /** Other sizes of the same building (art-v4: the big city's tower 3 × 3 on random maps with neighbouring spawns, D-074). */
  sizes?: Record<string, { footprint: [number, number]; states: Partial<Record<BuildingState, string>>; stand_m?: [number, number, number][]; fronts?: Partial<Record<BuildingState, string>> }>;
  /** Where its arrows leave (art-v6: MainCity, ArrowTower, Keep): metres from its anchor, x east, y south, z up; the nearest the target. */
  shoot_at_m?: [number, number, number][];
  /**
   * Where those hiding in it are drawn standing (art-v6.4: the 3 × 3 outpost's walk on its walls,
   * D-121): metres from its anchor as shoot_at_m, z the walk's height; the first n for n inside.
   */
  stand_m?: [number, number, number][];
  /**
   * Its picture's front part by state (art-v6.4: the outpost's parapet before its walk, D-121):
   * drawn over those standing on it; the building, then them, then this.
   */
  fronts?: Partial<Record<BuildingState, string>>;
  /**
   * art-v7.12 (R27, design/r27/spec.md section 2): the outpost's 8 facings, the k-th facing k (0 east, clockwise on the
   * screen), each its states, fronts and points; the entry's own are facing 0's.
   */
  facings?: { states: Partial<Record<BuildingState, string>>; fronts?: Partial<Record<BuildingState, string>>; stand_m?: [number, number, number][]; shoot_at_m?: [number, number, number][] }[];
}

/** The entry as facing `facing` draws it (art-v7.12's facings; none, or facing 0: the entry as it is). */
export function withFacing(e: BuildingEntry, facing: number): BuildingEntry {
  const f = facing > 0 ? e.facings?.[facing] : undefined;
  return f === undefined ? e : { ...e, states: f.states, fronts: f.fronts ?? e.fronts, stand_m: f.stand_m ?? e.stand_m, shoot_at_m: f.shoot_at_m ?? e.shoot_at_m };
}

/** Which camera the pictures were drawn for (D-088): none, the diamond's (art-v2). */
export type AtlasView = "diamond" | "oblique";

export interface BuildingsJson {
  format: string;
  view?: AtlasView;
  culture: Side;
  px_per_m: number;
  pages: { color: string[]; team: string[]; shadow: string[] };
  buildings: Record<string, BuildingEntry>;
  frames: Record<string, FrameRect>;
  team: Record<string, FrameRect>;
  shadows: Record<string, FrameRect>;
}

export interface NodeEntry {
  kind: number;
  footprint: [number, number];
  /** Trees: by culture; the others: one list. */
  variants: string[] | Record<Side, string[]>;
  /** Trees: their stump, by culture. */
  depleted?: Record<Side, string>;
  /** The others: full, (mined,) depleted, as `<variant>_<stage>`. */
  stages?: string[];
}

export interface NodesJson {
  format: string;
  view?: AtlasView;
  px_per_m: number;
  pages: { color: string[]; shadow: string[] };
  nodes: Record<string, NodeEntry>;
  frames: Record<string, FrameRect>;
  shadows: Record<string, FrameRect>;
}

export function parseBuildings(v: unknown): BuildingsJson {
  const b = v as BuildingsJson;
  if (typeof b !== "object" || b === null || b.format !== BUILDINGS_FORMAT) throw new Error(`not a ${BUILDINGS_FORMAT} description`);
  if ((b.culture !== "E" && b.culture !== "W") || !(b.px_per_m > 0) || typeof b.buildings !== "object" || typeof b.frames !== "object") throw new Error("incomplete buildings description");
  return b;
}

export function parseNodes(v: unknown): NodesJson {
  const n = v as NodesJson;
  if (typeof n !== "object" || n === null || n.format !== NODES_FORMAT) throw new Error(`not a ${NODES_FORMAT} description`);
  if (!(n.px_per_m > 0) || typeof n.nodes !== "object" || typeof n.frames !== "object") throw new Error("incomplete nodes description");
  return n;
}

/** The pictures fit the ground as it is drawn: their camera's (no view: the diamond's) is the projection's. */
export const viewFits = (view: AtlasView | undefined, projection: "top" | "diamond" | "oblique"): boolean => (view ?? "diamond") === projection;

/**
 * The entry for a sim building type, or undefined (the outpost has none yet: its shape); with
 * `size` (the rules' for this map), the entry of that size when it is another one.
 */
export function buildingEntry(b: BuildingsJson, type: number, size?: number, name?: string): BuildingEntry | undefined {
  // By name first when two share a type (art-v6.1: TownTower before Keep, both type 9).
  const named = name === undefined ? undefined : b.buildings[name];
  const e = named?.type === type ? named : Object.values(b.buildings).find((v) => v.type === type);
  const other = size === undefined || e === undefined || e.footprint[0] === size ? undefined : e.sizes?.[String(size)];
  return other === undefined || e === undefined ? e : { ...e, footprint: other.footprint, states: other.states, stand_m: other.stand_m, fronts: other.fronts };
}

/**
 * A building's state (atlas-buildings.md section 8): its construction in three stages by
 * `progress` (per mille), then done; at half its hit points or less, damaged.
 */
export function buildingState(progress: number, hp: number, maxHp: number): BuildingState {
  if (progress < 334) return "build1";
  if (progress < 667) return "build2";
  if (progress < 1000) return "build3";
  return maxHp > 0 && hp * 2 <= maxHp ? "damaged" : "done";
}

/** The frame a building shows in a state, falling back on done (a state it has none of). */
export function buildingFrame(e: BuildingEntry, state: BuildingState): string | null {
  return e.states[state] ?? e.states.done ?? null;
}

/** Seconds of sim time rubble lies, then fades (atlas-buildings.md section 8, ceo 2026-10-18). */
export const RUBBLE_HOLD_S = 28;
export const RUBBLE_FADE_S = 2;

/** A field's crops move on a stage every so many seconds a farmer works it (section 3). */
export const CROP_STAGE_S = 20;

/** The crop a field shows after `worked` seconds of farmers at work there: sown, growing, ripe, then sown again. */
export function cropStage(worked: number, stages: number): number {
  return stages <= 0 ? 0 : Math.floor(Math.max(0, worked) / CROP_STAGE_S) % stages;
}

/**
 * Which culture's trees grow on a cell (ceo 2026-10-18): both, in 6 × 6-cell blocks so that
 * woods come in clumps, not a chessboard.
 */
export function treeSide(cellX: number, cellY: number): Side {
  return (Math.floor(cellX / 6) * 7 + Math.floor(cellY / 6) * 13) % 2 === 0 ? "E" : "W";
}

/** A node's variant by its cell: the same every time, not the same all along a row. */
export function nodeVariant(cellX: number, cellY: number, count: number): number {
  return count <= 0 ? 0 : (cellX * 7 + cellY * 13) % count;
}

/** A node's frame: a tree its culture's variant or stump; the others `<variant>_<stage>` (a gold mine mined at half what was first seen). */
export function nodeFrame(e: NodeEntry, cellX: number, cellY: number, amount: number, firstSeen: number): string | null {
  if (Array.isArray(e.variants)) {
    const v = e.variants[nodeVariant(cellX, cellY, e.variants.length)];
    const stages = e.stages ?? ["full", "depleted"];
    const stage = amount <= 0 ? "depleted" : stages.includes("mined") && amount * 2 <= firstSeen ? "mined" : "full";
    return v === undefined ? null : `${v}_${stage}`;
  }
  const side = treeSide(cellX, cellY);
  if (amount <= 0) return e.depleted?.[side] ?? null;
  const list = e.variants[side];
  return list[nodeVariant(cellX, cellY, list.length)] ?? null;
}
