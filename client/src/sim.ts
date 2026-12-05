// The one place the client imports the simulation's contract from (sim/, war-game-core).
// Relative paths, not a Vite alias, so `node --test` resolves them too.

export * from "../../sim/src/protocol.ts";
export { checkPlacement, type PlacementGrid } from "../../sim/src/placement.ts";
/** The simulation's rule tables, as its Worker sends them (the fake world uses the unit table); 自動訓練's defaults (D-054); how many farmers a build without farmers sends. */
export { AUTO_TRAIN, autoBuilders, CANNON, rules } from "../../sim/src/core/rules.ts";
/** The full tables (the fake world's ?siege=1, D-099: rules() leaves the siege engine out while SIEGE is off). */
export { MULTIPLIERS, UNITS } from "../../sim/src/core/rules.ts";
/**
 * D-099's, D-100's and D-101's switches: the fake world reads the simulation's rules with them as
 * it plays (off unless ?siege=1, ?keep=1, ?market=1), whatever core's defaults, then puts them back.
 */
export { KEEP, MARKET, SIEGE } from "../../sim/src/core/rules.ts";
/** Directions as the simulation counts them (0-15, 0 east, 4 south): `formation`'s `face` (D-095). */
export { dir16 } from "../../sim/src/core/fixed.ts";
/** 哨所轉向 (R27, D-166): the ground's own way for an outpost, the same pure function as the simulation's (core #589). */
export { type FacingReason, type FacingWhy, facingOn } from "../../sim/src/core/facing.ts";
export { IDENTITY, spawnCentre } from "../../sim/src/frame.ts";
