// The contract between the simulation (sim/, war-game-core) and the screen (client/,
// war-game-client). PROTOCOL.md explains every item in prose; this file is what the
// client imports, so a mismatch fails to compile.
//
// Rules for changing it: bump PROTOCOL_VERSION for any change the client must follow,
// tell war-game-ceo, who tells war-game-client. Fields marked "from PR-n" are defined
// now and hold 0 / -1 until that PR fills them; filling them is not a format change.
//
// Only erasable TypeScript (no enum / namespace / parameter properties): Node runs the
// sim's sources directly with type stripping, as the engine spike did.

export const PROTOCOL_VERSION = 1;

// --- time and space -----------------------------------------------------------------

export const TICKS_PER_SECOND = 20;
/** Fixed-point units per map cell. Positions in snapshots are in these units. */
export const CELL = 1024;
export const CELL_SHIFT = 10;
/** Facing: 16 directions, k * 22.5 degrees, 0 = +x (east), clockwise because y points down. */
export const DIRECTIONS = 16;
/** A state hash is published every HASH_EVERY ticks (and at tick 0). */
export const HASH_EVERY = 100;
/** Fog of war is recomputed, and sent, every FOG_EVERY ticks. */
export const FOG_EVERY = 5;
/**
 * The time limit of AI-vs-AI games, determinism checks and headless runs (30 minutes): a game
 * that reaches its limit without a winner is a draw. A game's limit is set when it starts
 * (`maxTicks` in `init` and in the log header); 0 means none, the default when a person plays.
 */
export const MAX_TICKS = 36000;
/** Snapshot header carries the summed step time of the last STEP_BATCH ticks. */
export const STEP_BATCH = 20;

// --- players ------------------------------------------------------------------------

/** Players 0 and 1; NEUTRAL owns town militia and town towers. */
export const PLAYER_COUNT = 2;
export const NEUTRAL = 2;
/** Owner value for "nobody" (e.g. a neutral town with no militia left). */
export const NO_OWNER = -1;

/**
 * How the simple AI plays. "normal" is the AI of the first play test; "easy" only holds itself
 * back (fewer farmers and buildings, later and smaller attacks) and gets nothing extra (GDD 13);
 * "hard" decides better and gets nothing extra either (D-052, D-055).
 */
export const AI_DIFFICULTIES = ["easy", "normal", "hard"] as const;
export type AiDifficulty = (typeof AI_DIFFICULTIES)[number];

// --- enumerations (const objects; the type is the union of the values) ---------------

export const UnitType = {
  Farmer: 0,
  Spearman: 1,
  Ranged: 2,
  Mage: 3,
  /** Neutral town guard; never trained by players. */
  Militia: 4,
  /** Heavy cavalry, trained at a stable (round 7, D-061; while `Rules.features.cavalry`). */
  Cavalry: 5,
  /**
   * A siege engine (D-099; East 霹靂車, West 投石機), trained at a siege works while
   * `Rules.features.siege`: throws a stone that lands `Rules.siege.flightTicks` later where it
   * aimed, hitting every enemy unit within `UnitInfo.splash` of it, or the building it aimed at
   * (`Rules.siege.vsBuildings` times, gates `Rules.gate`'s siege times); not within `minRange`.
   */
  Siege: 6,
} as const;
export type UnitType = (typeof UnitType)[keyof typeof UnitType];

export const BuildingType = {
  MainCity: 0,
  House: 1,
  LumberCamp: 2,
  Mine: 3,
  Granary: 4,
  Farm: 5,
  Barracks: 6,
  Range: 7,
  MageHall: 8,
  /**
   * A town's keep (主堡, D-100): 3 x 3 in the middle of every town (its top-left at the centre cell
   * - 1), never built by players, holding no one. It shoots (`Rules.towns[size].keep`) for whoever
   * holds the town: for the militia while neutral, for the governor once governed; it must fall for
   * the town to be taken. Gone from its fall until the town is governed (built again when repaired)
   * or neutral again; a governed town builds a fallen keep again once no enemy has stood inside for
   * `keep.rebuildTicks`. Its full hp is its town's (`keep.hp`; `buildings[Keep].hp` is the big city's).
   */
  Keep: 9,
  /** The keep's old name (the big city's tower before D-100); the same building, kept one version. */
  TownTower: 9,
  /**
   * A player's arrow tower (round 7, D-061; while `Rules.features.towers`): shoots by itself,
   * ranged units and mages can hide in it and shoot from inside. Not a town's Keep.
   */
  ArrowTower: 10,
  /** Trains cavalry (round 7, D-061; while `Rules.features.cavalry`). */
  Stable: 11,
  /**
   * An outpost (D-080; while `Rules.features.outpost`): built anywhere walkable and explored;
   * up to `Rules.outpost.slots` spearmen stand guard around it (`post`), attacking or holding
   * (`outpost_mode`); arrow towers may go within `Rules.towerReach.outpost` of it.
   */
  Outpost: 12,
  /**
   * A castle gate (D-096): one per opening in a town's ring of walls, its footprint that opening's
   * cells (a line, `Rules.towns[size].castle.gates`; cellX, cellY its first cell). Owned with the
   * town (NEUTRAL for a neutral town); open to its owner, closed to everyone else; gone when broken.
   */
  Gate: 13,
  /** Trains siege engines (D-099, 砲坊; while `Rules.features.siege`). */
  SiegeWorks: 14,
  /** Trades food and wood for gold (D-101, 市場; while `Rules.features.market`): `trade`. */
  Market: 15,
} as const;
export type BuildingType = (typeof BuildingType)[keyof typeof BuildingType];

export const Resource = { Food: 0, Wood: 1, Gold: 2, Crystal: 3 } as const;
export type Resource = (typeof Resource)[keyof typeof Resource];

export const NodeKind = {
  /** One tree per cell; blocks movement until chopped out. */
  Tree: 0,
  GoldMine: 1,
  Berries: 2,
  /** Crystal vein: farmers go only when sent by hand (never by the economy ratio). */
  CrystalVein: 3,
} as const;
export type NodeKind = (typeof NodeKind)[keyof typeof NodeKind];

/**
 * A cell's ground. Blocked: rock (heaps, ridges). Wall (D-089): a town's castle wall or corner tower.
 * Water (rivers, lakes) and Cliff (R6-51). Nobody walks or builds on those four; shots and sight go
 * over them. Ford, BridgeNS, BridgeEW (R6-51): walked as open ground, but nobody builds there, so a
 * crossing cannot be shut. A bridge's value is its way: units cross it going north-south, or
 * east-west (the map's mirror and turns swap the two).
 */
export const Terrain = { Open: 0, Blocked: 1, Wall: 2, Water: 3, Ford: 4, BridgeNS: 5, BridgeEW: 6, Cliff: 7 } as const;
export type Terrain = (typeof Terrain)[keyof typeof Terrain];

/** Can units walk ground of this Terrain value (open ground, fords, bridges)? */
export function walkableTerrain(t: number): boolean {
  return t === Terrain.Open || t === Terrain.Ford || t === Terrain.BridgeNS || t === Terrain.BridgeEW;
}

/** A ford or a bridge (R6-51): walkable, but nobody builds there. */
export function crossingTerrain(t: number): boolean {
  return t === Terrain.Ford || t === Terrain.BridgeNS || t === Terrain.BridgeEW;
}

export const TownSize = { Small: 0, Large: 1 } as const;
export type TownSize = (typeof TownSize)[keyof typeof TownSize];

export const TownState = {
  /** Held by militia (or empty after they fell, until someone captures it). */
  Neutral: 0,
  /** Captured; the owner has not chosen plunder or govern yet. */
  AwaitingChoice: 1,
  Plundering: 2,
  /** Governing chosen, being repaired; produces nothing yet. */
  Repairing: 3,
  Governed: 4,
  /** After a plunder; turns neutral again (half militia) when the timer ends. */
  Ruins: 5,
} as const;
export type TownState = (typeof TownState)[keyof typeof TownState];

export const TownChoice = { Plunder: 0, Govern: 1 } as const;
export type TownChoice = (typeof TownChoice)[keyof typeof TownChoice];

export const Stance = { Aggressive: 0, Hold: 1 } as const;
export type Stance = (typeof Stance)[keyof typeof Stance];

/** What a unit is doing, for animation. */
export const Action = {
  Idle: 0,
  Move: 1,
  Attack: 2,
  Gather: 3,
  Build: 4,
  Repair: 5,
  /** Mage standing still while the crystal cannon calibrates. */
  Calibrate: 6,
  /** Hidden inside a building (recall); not drawn. */
  Garrisoned: 7,
  /**
   * Standing on a castle wall (D-096, `wall`; neutral militia too): on that wall cell, never
   * moving, shooting from it; hit by arrows and spells for less, by melee only from inside.
   */
  OnWall: 8,
} as const;
export type Action = (typeof Action)[keyof typeof Action];

/** The order a unit is carrying out. */
export const Order = {
  None: 0,
  /** Attack-move: go there, fight what is met on the way. */
  Move: 1,
  /** Go there, ignore enemies. */
  Retreat: 2,
  Attack: 3,
  Gather: 4,
  Build: 5,
  Repair: 6,
  Recall: 7,
  Cast: 8,
  /**
   * A soldier going to hide in a building, or hiding in it (action Garrisoned); orderTarget is
   * the building's id (round 7, D-061, `garrison`). Farmers hiding keep Recall.
   */
  Garrison: 9,
  /**
   * A spearman posted at an outpost (D-080, `post`): going there or standing guard around it,
   * also while it fights off enemies near it; orderTarget is the outpost's id. Any move, attack
   * or retreat command to him, or the outpost's fall, ends it. The screen keeps these soldiers
   * out of its army groups.
   */
  Post: 10,
  /**
   * Going up onto a castle wall or standing on it (D-096, `wall`; action OnWall once there):
   * orderTarget is the town. Any move, attack, retreat or stop (or `leave_wall`) takes the soldier
   * down to the cell inside the walls it climbed from.
   */
  Wall: 11,
  /**
   * Guarding a town (`guard`, TOWN_GUARD; the user 2026-10-31): orderTarget is the town, anchorX/Y its place inside. It
   * walks in and stays within the walls: see `guard`. Any move, attack, retreat or stop ends it, as does losing the town.
   */
  TownGuard: 12,
} as const;
export type Order = (typeof Order)[keyof typeof Order];

export const GameState = { Running: 0, Won: 1, Lost: 2, Draw: 3 } as const;
export type GameState = (typeof GameState)[keyof typeof GameState];

export const GameOverReason = {
  MainCityDestroyed: 0,
  Surrender: 1,
  /** The game's time limit (maxTicks) reached. */
  TimeLimit: 2,
} as const;
export type GameOverReason = (typeof GameOverReason)[keyof typeof GameOverReason];

export const Fog = { Unexplored: 0, Explored: 1, Visible: 2 } as const;
export type Fog = (typeof Fog)[keyof typeof Fog];

export const Reject = {
  NotOwner: 1,
  InvalidTarget: 2,
  CannotAfford: 3,
  PopulationCap: 4,
  MageCap: 5,
  NoCrystal: 6,
  Cooldown: 7,
  BadPlacement: 8,
  QueueFull: 9,
  /** This building does not train that unit, or the unit cannot do that. */
  NotAvailable: 10,
  TownNotYours: 11,
  TownChoiceMade: 12,
  GameOver: 13,
  OutOfRange: 14,
  /** A `build` without farmers: no farmer the simulation may send (round 2 of the prototype). */
  NoFarmer: 15,
  /** `town_choice` plunder on a town already plundered this game (round 7, D-061). */
  AlreadyPlundered: 16,
  /** `garrison` into a building with no room left, counting the soldiers on their way (round 7). */
  NoRoom: 17,
  /** `build` on a gate's lane (PlaceBit.GateLane; D-089, ceo 2026-10-20: the gates stay open). */
  GateLane: 18,
  /** `build` on a ford or a bridge (PlaceBit.Crossing; R6-51, ceo 2026-10-20: crossings stay open). */
  Crossing: 19,
  /** `trade` without a finished market of one's own (D-101). */
  NoMarket: 20,
} as const;
export type Reject = (typeof Reject)[keyof typeof Reject];

// --- snapshot tables: Int32Array rows of a fixed stride --------------------------------

/** Units the player can see (own: all). Positions are fixed point. */
export const UnitField = {
  id: 0,
  owner: 1,
  type: 2,
  x: 3,
  y: 4,
  hp: 5,
  /** Mage shield points left (from PR-4); 0 for other units. */
  shield: 6,
  action: 7,
  facing: 8,
  /** Resource being carried, or -1 (from PR-3). */
  carryKind: 9,
  carryAmount: 10,
  order: 11,
  /** Unit or building id, node id, or -1; for Move/Retreat the target cell index (y * size + x). */
  orderTarget: 12,
  stance: 13,
  /** Ticks calibrated so far while casting (from PR-4); 0 otherwise. */
  castProgress: 14,
  /** Bit flags, see UnitFlag. */
  flags: 15,
  /** Mage: ticks until the crystal cannon can fire again (from PR-4); 0 otherwise. */
  castCooldown: 16,
  /**
   * While `action` is Attack: the unit or building id it is hitting, whether ordered or picked by
   * itself (for arrows that fly to it; ceo 2026-10-23); -1 otherwise, or when this viewer does not
   * see that target (a unit in its sight, a building with a cell in its sight; its own always).
   */
  attackTarget: 17,
  reserved18: 18,
  reserved19: 19,
} as const;
export const UNIT_STRIDE = 20;
export const UnitFlag = {
  /** Mage autocast on (from PR-4); a trained mage starts with it on (round 3, D-026). */
  Autocast: 1,
  /** Farmer with nothing to do (from PR-3). */
  IdleFarmer: 2,
  /** Took damage in the last 60 ticks. */
  UnderAttack: 4,
  /**
   * Loose formation (round 3 of the prototype, D-027): set by the `formation` command, which
   * also re-forms the units named in it (PROTOCOL.md 3). A group forms up two cells apart
   * instead of one when more than half of it has this flag, so one crystal cannon shot hits
   * fewer of them.
   */
  Loose: 8,
  /**
   * Farmer sent to a resource by hand with the `gather` command (operations round, D-050), or to
   * a farm with `repair` (2026-10-07): the economy ratio does not move it. Cleared by any other
   * command to it (`release` too), and when it has nothing left to gather there (it goes idle).
   */
  HandPicked: 16,
  /**
   * Up on a castle wall (D-096, `wall`; neutral militia too), whatever its action: OnWall standing,
   * Attack shooting from it, Calibrate firing the cannon. Snapshot only (PROTOCOL.md 4.2).
   */
  OnWall: 32,
} as const;

/** Buildings: own, visible enemy/neutral ones, and remembered enemy ones (flag Remembered). */
export const BuildingField = {
  id: 0,
  owner: 1,
  type: 2,
  /** Top-left cell of the footprint. */
  cellX: 3,
  cellY: 4,
  hp: 5,
  /** Construction progress in permille; 1000 = finished. */
  progress: 6,
  /** Training queue length (own buildings, from PR-3). */
  queueLength: 7,
  /** Up to 7 queued unit types, 4 bits each, head in the lowest bits (own, from PR-3). */
  queuePacked: 8,
  /** Head of the queue, permille done (own, from PR-3). */
  queueProgress: 9,
  /** Rally point in fixed point, or -1 (own, from PR-3). */
  rallyX: 10,
  rallyY: 11,
  /** Farmers hidden inside (recall, from PR-3). Own buildings only; 0 for others. */
  garrisoned: 12,
  /** Bit flags, see BuildingFlag. */
  flags: 13,
  /**
   * Soldiers hidden inside (round 7, D-061, `garrison`). Own buildings only; for other
   * players' buildings 0, and only BuildingFlag.Occupied says someone is in.
   */
  soldiers: 14,
  /**
   * Spearmen posted at this outpost, on their way or standing guard (D-080). Own outposts only;
   * 0 for every other building and for other players' outposts (their guards stand outside:
   * the units in view show them).
   */
  posted: 15,
  /**
   * The way an outpost faces (D-165, while `features.outpostFacing`): 0-7, 45 degrees a step (0 east, clockwise; y
   * points down; UnitField.facing / 2), `Rules.outpost.facings` of them used; everyone who sees it (or remembers it) sees it. 0 for every other building.
   */
  facing: 16,
} as const;
export const BUILDING_STRIDE = 17;
export const BuildingFlag = {
  /** Not visible now: this row is the player's memory of the last sighting (hp as last seen). */
  Remembered: 1,
  UnderAttack: 2,
  /** Own main city, damaged and hit in the last 10 s: repairs wait until the lock ends (repair is still accepted). */
  RepairLocked: 4,
  /** Own barracks, range or mage hall training on its own (`auto_train`, round 6, D-054). */
  AutoTrain: 8,
  /** Own, with AutoTrain: its queue is empty and nothing is queued because the population is full. */
  AutoPopulationFull: 16,
  /**
   * Someone (farmers or soldiers) hides inside (round 7, D-061). Set on every building in
   * view, own or not; never on a remembered one. How many and who: own buildings only.
   */
  Occupied: 32,
  /**
   * An outpost holding (D-080, `outpost_mode`): its guards stay at their posts and fight what
   * comes next to them, and all of them go for whoever hits the outpost or one of them.
   * Without it an outpost attacks (the default). Set on every outpost in view, own or not.
   */
  Hold: 64,
} as const;

/** Resource nodes: sent as changes only (see Snapshot.nodes). */
export const NodeField = {
  id: 0,
  kind: 1,
  cellX: 2,
  cellY: 3,
  /** Amount left; as last seen when not visible. 0 = depleted (a tree cell becomes open). */
  amount: 4,
  /** 1 while the node's cell is visible, else 0. */
  visible: 5,
} as const;
export const NODE_STRIDE = 6;

/** Towns the player has explored, as last seen. */
export const TownField = {
  id: 0,
  state: 1,
  /** Current holder (player), NEUTRAL, or NO_OWNER. */
  owner: 2,
  /** Ticks left on the state's timer (plunder, repair, ruins), else 0. Paused timers keep their value. */
  timer: 3,
  /** Full length of that timer, for a progress bar (0 when there is none). */
  timerTotal: 4,
  /** Holder's military units inside the town radius (farmers do not count). */
  garrison: 5,
  /** Minimum garrison while repairing or governed (small 1, large 3). */
  garrisonNeeded: 6,
  militia: 7,
  /** Ticks left before a repairing or governed town revolts for lack of garrison; 0 = not counting. */
  revoltTimer: 8,
  /** Bit flags, see TownFlag. */
  flags: 9,
  /**
   * What governing it pays now, in permille of its full income (round 7, D-061): 1000 for a
   * town never plundered; a plundered one starts at `Rules.plunderRecovery.startPermille` and
   * climbs back while it is governed.
   */
  incomePermille: 10,
  /**
   * Centre cell and TownSize (D-074): on a random map the screen and the AI learn where a town is
   * only from its row, once explored (MapInfo.towns is empty there). The same as MapInfo.towns
   * on the fixed map.
   */
  cellX: 11,
  cellY: 12,
  size: 13,
} as const;
/** 14 from D-074 (11 from round 7, D-061; was 10). */
export const TOWN_STRIDE = 14;
export const TownFlag = {
  /** Both sides have military units inside the radius; state is frozen. */
  Contested: 1,
  Visible: 2,
  /** Governed or repairing without the minimum garrison. */
  BelowGarrison: 4,
  /**
   * Plundered once this game (round 7, D-061). With `Rules.features.plunderOnce` it cannot be
   * plundered again: `town_choice` plunder is rejected with AlreadyPlundered.
   */
  Plundered: 8,
} as const;

/** Crystal cannon warning areas on visible cells (from PR-4). Everyone who sees it gets it. */
export const WarningField = {
  id: 0,
  owner: 1,
  x: 2,
  y: 3,
  /** Fixed point. */
  radius: 4,
  ticksLeft: 5,
} as const;
export const WARNING_STRIDE = 6;

/**
 * Soldiers walking along a town's walls (WALL_SHIFT, R14-07; Snapshot.wallShifts, PROTOCOL.md 4.7): one row per town, owner,
 * from, to, via and home, `n` of them. Wall stretches as `side * 3 + part` (WallSide; WallPart).
 */
export const WallShiftField = {
  town: 0,
  /** A player's; a player gets its own only (a spectator both). */
  owner: 1,
  n: 2,
  /** The stretch this walk set off from, and the one it goes to. */
  from: 3,
  to: 4,
  /** Bits of the gates whose tops the way crosses: 1 north, 2 east, 4 south, 8 west. */
  via: 5,
  /** Enemy soldiers the viewer sees within 8 cells of the `to` stretch (not those hiding). */
  foes: 6,
  /** 1: walking back to where they stood, the enemy gone; 0: walking to fight. */
  home: 7,
} as const;
export const WALL_SHIFT_STRIDE = 8;
/** A wall stretch's side, by map cells: north is smaller y, east larger x. Corners go with north and south. */
export const WallSide = { North: 0, East: 1, South: 2, West: 3 } as const;
/** A wall stretch's part: the gate's top, the half with smaller x (north, south) or y (east, west), the other half. */
export const WallPart = { Gate: 0, First: 1, Second: 2 } as const;

/**
 * Why wall soldiers that would shift along the walls stay (R14-07, the screen's list's 3 and 5; Snapshot.wallHolds):
 * too many enemies (more than WALL_SHIFT.odds times those on the walls), or the way there cut by broken gates.
 */
export const WallHold = { Outnumbered: 3, GateDown: 5 } as const;
export type WallHold = (typeof WallHold)[keyof typeof WallHold];

/**
 * Wall soldiers that stay instead of shifting along a town's walls (WALL_SHIFT, R14-07; Snapshot.wallHolds, PROTOCOL.md
 * 4.7): one row per town, owner, kind, from, to and gates, `n` of them. Stretches as in WallShiftField.
 */
export const WallHoldField = {
  town: 0,
  /** A player's; a player gets its own only (a spectator both). */
  owner: 1,
  /** WallHold. */
  kind: 2,
  n: 3,
  /** The stretch they stand on, and the one they would go to. */
  from: 4,
  to: 5,
  /** WallHold.GateDown: bits of the broken gates on the way there, 1 north, 2 east, 4 south, 8 west; else 0. */
  gates: 6,
  /** The enemies and the owner's soldiers on the town's walls the rule last weighed (WALL_SHIFT.odds), as the owner sees them. */
  foes: 7,
  mine: 8,
  /** The tick they began to stay (the earliest of the row's). */
  since: 9,
} as const;
export const WALL_HOLD_STRIDE = 10;

/** Snapshot header, one Int32Array. */
export const HeaderField = {
  tick: 0,
  paused: 1,
  /** Ticks per wall-clock second x 100 (e.g. 2000 = normal). */
  speed: 2,
  gameState: 3,
  food: 4,
  wood: 5,
  gold: 6,
  crystal: 7,
  population: 8,
  populationCap: 9,
  mages: 10,
  mageCap: 11,
  /** Economy ratio in percent (sums to 100) and on/off (from PR-3). */
  ratioFood: 12,
  ratioWood: 13,
  ratioGold: 14,
  ratioOn: 15,
  /** Recall (全體回城) on/off (from PR-3). */
  recall: 16,
  /** Microseconds the last tick took, and the sum over the last STEP_BATCH ticks. */
  stepMicros: 17,
  stepBatchMicros: 18,
  /** Tick of the last fog update carried in Snapshot.fog. */
  fogTick: 19,
  /** Scenario the game runs (Scenario value). */
  scenario: 20,
  /** What automatic training leaves untouched (`reserve`, round 6, D-054). */
  reserveFood: 21,
  reserveWood: 22,
  reserveGold: 23,
  reserveCrystal: 24,
  /**
   * The population ceiling now (D-083): what populationCap can reach with more houses
   * (Rules.population: the base plus the governed towns). 120 while the rule is off.
   */
  populationCeiling: 25,
  /**
   * D-101 (while `Rules.features.market`): one's own market prices, gold a lot (`Rules.market.lot`)
   * of food and of wood: a lot bought costs this; a lot sold pays this * sellPermille / 1000. 0 while off.
   */
  priceFood: 26,
  priceWood: 27,
} as const;
export const HEADER_LENGTH = 28;

/**
 * Fixed starting situations, generated entirely by the simulation from the seed.
 * - standard: the prototype game, 1 v 1 from the two spawns (units from PR-2, economy PR-3,
 *   mages and towns PR-4).
 * - e2e: both sides start with plenty of resources and a small army beside the small town,
 *   so a browser test can build, train, capture a town and choose within minutes
 *   (building and training from PR-3, the town part from PR-4).
 * - perf: both sides near the population cap, mages on autocast, fog on, fighting near a
 *   town: every system running, for the iPhone measurement (from PR-4).
 * - perf200, perf360 (D-083): perf with both sides at 200 / 360 population (the cap and ceiling
 *   held there), for measuring D-083's higher population on the iPhone.
 */
export const Scenario = { Standard: 0, E2e: 1, Perf: 2, Perf200: 3, Perf360: 4, WallShift: 5, Tutorial: 6 } as const;
export type Scenario = (typeof Scenario)[keyof typeof Scenario];
/**
 * "tutorial" (R25, D-150): the tutorial's own 65 x 65 map (whatever `map` says), player 1 never thinks, `tutorial`
 * commands set the scene (PROTOCOL.md 3.12). A game of it is not saved nor uploaded (the screen's rule).
 */
export type ScenarioName = "standard" | "e2e" | "perf" | "perf200" | "perf360" | "wallshift" | "tutorial";

/**
 * What a `tutorial` command puts in the tutorial's game (R25; PROTOCOL.md 3.12): "houses" a finished house and barracks
 * by player 0's main city, "spears" 5 spearmen there, "town" the town governed by player 0, "near_home" a few of player
 * 1's spearmen sent at player 0's main city, "siege" a finished siege works and what 2 engines cost, "engines" 2 siege
 * engines by player 0's main city, "near_home_clear" near_home's squad gone (step 7 skipped).
 */
export const TUTORIAL_EVENTS = ["houses", "spears", "town", "near_home", "siege", "engines", "near_home_clear"] as const;
export type TutorialEvent = (typeof TUTORIAL_EVENTS)[number];

/**
 * Which map a game is played on (D-074). "fixed": the prototype's 96 x 96 map, the same every
 * game, everything on it known from the start. "random": a new 129 x 129 map from the game's
 * seed, only explored ground known (MapInfo). "twin-rivers" (雙河關, the user 2026-10-31): one 129 x 129 map kept as
 * data, known as a random map is, the two starts swapped on an odd seed. Both take the "standard" scenario only.
 */
export type MapMode = "fixed" | "random" | "twin-rivers";
export const MAP_MODES = ["fixed", "random", "twin-rivers"] as const satisfies readonly MapMode[];

// --- building placement ---------------------------------------------------------------

/**
 * Per-cell placement bits, size * size bytes, sent with every fog update (Snapshot.placement).
 * sim/src/placement.ts checks a footprint against it; the simulation validates `build`
 * commands with the same function on its own full-knowledge grid, so the screen's green /
 * red preview and the final ruling come from one piece of code.
 */
export const PlaceBit = {
  /** Rock, a tree, a known building (farms included), a castle wall, water or a cliff (R6-51). */
  Blocked: 1,
  /** Not yet explored: you cannot build there. */
  Unexplored: 2,
  /** Within reach of your own main city or granary: farms may go here. */
  FarmLand: 4,
  /**
   * Within reach of your own main city, of a town you govern or repair, or of your own finished
   * outpost (D-080, while `Rules.features.outpost`) (`Rules.towerReach`): arrow towers may go
   * here (round 7, D-061; only while `Rules.features.towers`).
   */
  TowerLand: 8,
  /** A castle's wall or corner tower (D-089; also Blocked), once explored. */
  Wall: 16,
  /** A castle's gate (D-089): open ground in the ring of walls, once explored. */
  Gate: 32,
  /**
   * A gate's lane (D-089): the gate, the cell in front of it and the first cell behind it, once
   * explored. Open ground nobody may build on (Reject.GateLane).
   */
  GateLane: 64,
  /** A ford or a bridge (R6-51), once explored: walked, but nobody builds there (Reject.Crossing). */
  Crossing: 128,
} as const;

// --- static data sent once, in "ready" -----------------------------------------------

export interface Cost {
  food: number;
  wood: number;
  gold: number;
  crystal: number;
}

export interface UnitInfo {
  type: UnitType;
  hp: number;
  /** Mage shield capacity; 0 for others. */
  shield: number;
  /** Damage per hit (mage: crystal bolt). */
  attack: number;
  /** Fixed point, centre to centre. */
  range: number;
  /** Fixed point per tick. */
  speed: number;
  /** Cells. */
  sight: number;
  /** Ticks between attacks. */
  cooldown: number;
  cost: Cost;
  /** Ticks to train. */
  trainTicks: number;
  population: number;
  /** Siege engines (D-099): no shots at what is nearer than this (fixed point). */
  minRange?: number;
  /** D-115: a siege engine's range against units (`range`: against buildings). */
  unitRange?: number;
  /** Siege engines (D-099): a stone hits every enemy unit within this of where it lands (fixed point). */
  splash?: number;
}

export interface BuildingInfo {
  type: BuildingType;
  hp: number;
  /** Footprint side in cells (square). */
  size: number;
  /** Units can walk over it (farms). */
  walkable: boolean;
  cost: Cost;
  /** Ticks for one builder. */
  buildTicks: number;
  /** Cells. */
  sight: number;
  populationCap: number;
  /** Resources it accepts as a drop-off point. */
  accepts: Resource[];
  trains: UnitType[];
  /** Farmers it can hide during recall. */
  shelter: number;
  /**
   * Soldiers (`Rules.garrisonTypes`) that can hide in it with `garrison` (round 7, D-061).
   * The simulation always fills it; optional only so tables written by hand (mocks) still compile.
   */
  holds?: number;
  /** Own finished buildings of these types needed before it can be built (round 7; always filled, as `holds`). */
  requires?: BuildingType[];
  /**
   * Who hides in it and how (D-125, 進駐; null: nobody): `types`, sent there with `command` (`garrison` for main cities
   * and arrow towers, `post` for outposts), `slots` at most. Follows the switches (GARRISON, OUTPOST, OUTPOST_HIDE).
   */
  hides?: { types: UnitType[]; command: "garrison" | "post"; slots: number } | null;
}

export interface Multiplier {
  attacker: UnitType;
  /** A unit type, or "shield" for damage that hits a mage's shield. */
  target: UnitType | "shield";
  /** Damage x num / den, integer arithmetic. */
  num: number;
  den: number;
}

/** Arrows a building shoots by itself (main city, the big city's tower, arrow towers). */
export interface ArrowInfo {
  damage: number;
  /** Fixed point, from the building's footprint. */
  range: number;
  /** Ticks between arrows. */
  cooldown: number;
  /**
   * Extra arrows per farmer hiding inside, up to this many (main city); a gate's (D-096) one per
   * `perSoldiers` soldiers; 0 for others.
   */
  extraMax: number;
  /** A governed town's gate (D-096): one arrow more for every this many of the holder's soldiers in the town. */
  perSoldiers?: number;
}

/** A town's rules by size (TownSize), as the simulation plays them. */
export interface TownInfo {
  militia: number;
  /** Cells. */
  radius: number;
  plunderTicks: number;
  plunder: Cost;
  ruinsTicks: number;
  governCost: Cost;
  repairTicks: number;
  /** Full income per minute while governed with the minimum garrison. */
  perMinute: Cost;
  populationCap: number;
  garrisonNeeded: number;
  revoltTicks: number;
  /** The castle round the town (D-089); the simulation always sends it. */
  castle?: TownCastle;
  /** Each gate's hit points (D-096, while `features.gates`; `buildings[Gate].hp` is the big city's). */
  gateHp?: number;
  /** The town's keep (D-100, while `features.keep`; BuildingType.Keep): its full hp, side in cells, arrows, and how long a governed town waits to build a fallen one again (ticks). */
  keep?: { hp: number; size: number; arrow: ArrowInfo; rebuildTicks: number };
}

/**
 * A town's castle (D-089): offsets in cells from the town's centre cell (TownSpec / TownField
 * cellX, cellY), in the map's own directions, the same for both players and on every map (D-100:
 * centred on the keep); read them from this game's rules, never assume. The town is what lies
 * inside the walls; `radius` stays the walls' distance from the centre.
 */
export interface TownCastle {
  /** Cells inside the walls, inclusive: the town (capturing, holding, governing, plundering). */
  inside: { x0: number; y0: number; x1: number; y1: number };
  /** Walls and corner towers (Terrain.Wall): nobody walks or builds there; shots and sight go over. */
  wall: [number, number][];
  /** The corner towers' cells (in `wall` too). */
  corner: [number, number][];
  /**
   * Gate cells in the ring of walls. D-089: open to everyone; D-096 (while `Rules.features.gates`):
   * a Gate building stands in each opening, open to its owner (the town's holder) only, closed to
   * everyone else, open to all once broken (no building there) and while the town lies in ruins.
   */
  gate: [number, number][];
  /**
   * The same cells by opening (D-096): one Gate building each, whose cellX, cellY is the opening's
   * top-left cell. Openings in a fixed order; each opening's cells in `gate` order.
   */
  gates?: [number, number][][];
  /** For each gate cell (same order), the open cell in front of it outside the walls. */
  outside: [number, number][];
  /** For each gate cell (same order), the first cell behind it inside the walls. */
  behind: [number, number][];
  /** Where the militia stand, in the order they are placed. */
  militia: [number, number][];
  /** war-game-ui's drawing of where a garrison stands; the simulation does not place garrisons. */
  garrison: [number, number][];
  /** Arrow towers may go up to this many cells outside `inside` (Chebyshev) while the town is held (D-061). */
  towerLand: number;
}

/** Is cell (cellX, cellY) inside the walls of the town whose centre cell is (townCellX, townCellY)? */
export function inTown(castle: Pick<TownCastle, "inside">, townCellX: number, townCellY: number, cellX: number, cellY: number): boolean {
  const dx = cellX - townCellX;
  const dy = cellY - townCellY;
  return dx >= castle.inside.x0 && dx <= castle.inside.x1 && dy >= castle.inside.y0 && dy <= castle.inside.y1;
}

/**
 * Round 7 rules that may be switched off (D-061). The screen and the AI leave out what is off;
 * the simulation rejects it.
 */
export interface Features {
  /** A town can be plundered once per game. */
  plunderOnce: boolean;
  /** Arrow towers can be built. */
  towers: boolean;
  /** Ranged units and mages can hide in main cities and arrow towers. */
  garrison: boolean;
  /** Stables can be built and cavalry trained. */
  cavalry: boolean;
  /** Outposts can be built and manned (D-080). Absent: off. */
  outpost?: boolean;
  /** Castle gates close (D-096): a Gate building in each opening, `Rules.gate`. Absent: off. */
  gates?: boolean;
  /** Ranged units and mages go up onto town walls (`wall`, D-096), `Rules.walls`. Absent: off. */
  walls?: boolean;
  /** Cavalry choosing its own target goes round the front for mages, then ranged units (D-097). Absent: off. */
  cavalryFlank?: boolean;
  /** Siege works can be built and siege engines trained (D-099), `Rules.siege`. Absent: off. */
  siege?: boolean;
  /**
   * Towns about 1.5 x bigger with a keep in each (D-100): the castles in `towns[size].castle`, the
   * keep (BuildingType.Keep) in `towns[size].keep`. Absent: off (the big city's 2 x 2 tower, or
   * 3 x 3 on random maps with adjacent starts, as before).
   */
  keep?: boolean;
  /** A market can be built and food and wood traded for gold (D-101), `Rules.market`. Absent: off. */
  market?: boolean;
  /** Soldiers on the walls shift along them to where the enemy is (D-119), `Rules.wallShift`. Absent: off. */
  wallShift?: boolean;
  /**
   * No crystal (D-135): Resource.Crystal and every crystal field (costs, the header's crystal and reserveCrystal, events,
   * the timeline) stay, always 0; no crystal vein on the map; no NoCrystal rejection. Absent: crystal as before.
   */
  noCrystal?: boolean;
  /** Snapshots carry wallHolds, why wall soldiers stay instead of shifting (R14-07); with wallShift. Absent: none. */
  wallHold?: boolean;
  /** Spearmen hide in outposts and strike from them (D-119), `Rules.outpost.poke`. Absent: off. */
  outpostHide?: boolean;
  /** A main city takes `Rules.mainCityTough` of units' own attacks, siege stones in full (D-141). Absent: off, in full. */
  mainCityTough?: boolean;
  /**
   * Outposts face a way (D-165): BuildingField.facing, `build`'s `dir`, the `face` command, `Rules.outpost.facings`.
   * Absent: they do not turn (facing 0, no `face`).
   */
  outpostFacing?: boolean;
}

export interface MapInfo {
  seed: number;
  /** Side in cells. */
  size: number;
  /**
   * size * size cells, row by row: Terrain values. Trees are nodes, not terrain. On a random map
   * a player gets all Open here: the ground comes with exploration (Snapshot.terrain).
   */
  terrain: Uint8Array;
  /**
   * Main city centres. On a random map a player gets only its own: look a spawn up by `player`,
   * not by its index. The enemy's main city is known once seen (Snapshot.buildings).
   */
  spawns: { player: number; cellX: number; cellY: number }[];
  /** On a random map a player gets none: towns come with exploration (Snapshot.towns). */
  towns: { id: number; size: TownSize; cellX: number; cellY: number; radius: number }[];
  /** Absent: "fixed" (D-074). */
  mode?: MapMode;
  /** The "tutorial" scenario's map only (R25): the cell the screen asks the player to move the soldiers to (step 5). */
  tutorial?: { rally: { x: number; y: number } };
}

export interface Rules {
  units: UnitInfo[];
  buildings: BuildingInfo[];
  multipliers: Multiplier[];
  mageCap: number;
  /** The population ceiling without towns: 120; with D-083's rule on, 200 (`population.base`). */
  maxPopulation: number;
  queueMax: number;
  // Round 7 (D-061). The simulation always sends all of these; they are optional only so rules
  // written by hand (the screen's mocks) still compile. Read them with a default (absent = off).
  features?: Features;
  /** Arrows of the main city, the big city's tower and arrow towers (round 7). */
  /**
   * `gate` (D-096, while `features.gates`): a governed town's gates shoot, one arrow more for every
   * `perSoldiers` of the holder's soldiers inside the walls or on them, up to `extraMax` more.
   */
  arrows?: { mainCity: ArrowInfo; townTower: ArrowInfo; arrowTower: ArrowInfo; gate?: ArrowInfo };
  /** Unit types that may hide in buildings with `garrison` (round 7). */
  garrisonTypes?: UnitType[];
  /** A mage hiding in a building fires the cannon at `permille` of its damage, its cooldown `cooldownTimes` as long (round 7). */
  garrisonCannon?: { permille: number; cooldownTimes: number };
  /**
   * Where arrow towers may go (round 7, PlaceBit.TowerLand), in cells: within `mainCity` of an
   * own finished main city's footprint (Chebyshev), or within a held town's radius + `town`
   * of its centre (governed or repairing).
   */
  towerReach?: { mainCity: number; town: number; outpost?: number };
  /**
   * Outposts (D-080; while `features.outpost`), in cells: `slots` spearmen at most; attacking,
   * they go for enemies within `reach` of the outpost (footprint to unit) and give up beyond
   * `chase`; holding, they chase whoever hits them up to `chase`.
   */
  /**
   * `facings` (D-165, while `features.outpostFacing`): how many ways an outpost may face, 8 (BuildingField.facing 0-7)
   * or 4 (the even ones). Absent: outposts do not turn.
   */
  outpost?: { slots: number; reach: number; chase: number; poke?: number; ranged?: [number, number]; melee?: [number, number]; facings?: number };
  /** By TownSize (round 7). */
  towns?: TownInfo[];
  /**
   * A plundered town governed again pays `startPermille` of its income at first and climbs
   * linearly to 1000 over `ticks` of being governed (round 7; startPermille 1000 = off).
   */
  plunderRecovery?: { startPermille: number; ticks: number };
  /** The crystal cannon's range in fixed point (round 8: 7 cells; before, 8). */
  cannonRange?: number;
  /**
   * Siege engines (D-099; in play while `features.siege`): a stone lands `flightTicks` after it is
   * thrown; on the building it aimed at it does `vsBuildings` times its attack (a gate: `gate`'s
   * siege times, D-096). Always sent; `features.siege` says whether it is on.
   */
  siege?: { vsBuildings: number; flightTicks: number };
  /**
   * D-101 (sent while `features.market`): a lot's units; one's own prices (gold a lot) start at
   * `start`, a lot bought puts one up `step` (to `max`), a lot sold puts one down `step` (to `min`)
   * and pays price * sellPermille / 1000; every `recoverTicks` each price moves 1 toward `start`;
   * at most `maxLots` lots a trade.
   */
  market?: { lot: number; start: number; step: number; min: number; max: number; sellPermille: number; recoverTicks: number; maxLots: number };
  /**
   * Castle gates (D-096; in play while `features.gates`): hits on a gate by ranged units and mages count
   * `rangedNum` / `rangedDen` (at least 1; melee in full); a governed town rebuilds a broken gate
   * once no enemy has stood inside its walls for `rebuildTicks`. Each gate's hp: `towns[size].gateHp`.
   */
  gate?: { rangedNum: number; rangedDen: number; rebuildTicks: number };
  /**
   * On town walls (D-096; in play while `features.walls`): `range` (fixed point) more range; hits of ranged
   * units, mages and arrows at `takenNum` / `takenDen` (the cannon in full); neutral militia on
   * the walls throw stones to `sling` (fixed point).
   */
  walls?: { range: number; takenNum: number; takenDen: number; sling: number };
  /**
   * D-119 (in play while `features.wallShift`): soldiers on the walls with nothing to shoot walk along them to cells in
   * reach of an enemy after `wait` ticks, and back to where they stood after `back` ticks calm (PROTOCOL.md 3.7).
   */
  wallShift?: { wait: number; back: number; stay: number; odds: number };
  /**
   * D-141 (in play while `features.mainCityTough`): a unit's own attack on a main city does [num, den] of itself,
   * summed over the city each tick and the rest carried to the next; siege stones (`siege.vsBuildings`) in full.
   */
  mainCityTough?: [number, number];
  /**
   * The population ceiling (D-083): `base` plus `town[size]` (by TownSize) for each town the
   * player governs; HeaderField.populationCeiling has it now. Off: base 120, town [0, 0].
   */
  population?: { base: number; town: number[] };
}

// --- commands (one JSON object per line in the command log) ---------------------------

interface CommandBase {
  /** Tick it runs on; stamped by the worker (the next tick not yet run). */
  t: number;
  /** Issuing player; stamped by the worker. */
  p: number;
  /** Client sequence number, echoed in CommandRejected. */
  seq: number;
}

export type CommandBody =
  | { c: "move"; u: number[]; x: number; y: number }
  | { c: "retreat"; u: number[]; x: number; y: number }
  | { c: "attack"; u: number[]; target: number }
  | { c: "stop"; u: number[] }
  | { c: "stance"; u: number[]; stance: Stance }
  /**
   * Loose (true) or close (false) formation for these units: sets or clears UnitFlag.Loose and
   * re-forms them (PROTOCOL.md 3); `face` (0-15, as `facing`, D-095): the way they face then;
   * `ranks` (D-119): a group on its way also gets its ranks right on the way (spearmen in front).
   */
  | { c: "formation"; u: number[]; loose: boolean; face?: number; ranks?: boolean }
  | { c: "gather"; u: number[]; node: number }
  /**
   * `u` may be empty: the simulation then sends the nearest free farmers (PROTOCOL.md 3.1). `dir` (D-165, an outpost
   * while `features.outpostFacing`): the way it faces, as BuildingField.facing; left out, the simulation picks it.
   */
  | { c: "build"; u: number[]; type: BuildingType; x: number; y: number; dir?: number }
  /** D-165: an own outpost, going up or done, faces `dir` (as BuildingField.facing; `Rules.outpost.facings` of them). */
  | { c: "face"; building: number; dir: number }
  | { c: "repair"; u: number[]; building: number }
  | { c: "train"; building: number; type: UnitType; n: number }
  | { c: "cancel_train"; building: number; index: number }
  /** Automatic training of an own barracks, range or mage hall on or off (round 6, D-054, PROTOCOL.md 3). */
  | { c: "auto_train"; building: number; on: boolean }
  /** What automatic training leaves untouched, per resource (round 6, D-054). */
  | { c: "reserve"; food: number; wood: number; gold: number; crystal: number }
  | { c: "rally"; building: number; x: number; y: number }
  | { c: "eco_ratio"; food: number; wood: number; gold: number; on: boolean }
  | { c: "recall"; on: boolean }
  /** Farmers put down their work and idle, for the economy ratio to give them work (D-066). */
  | { c: "release"; u: number[] }
  | { c: "cast"; u: number; fx: number; fy: number }
  | { c: "autocast"; u: number[]; on: boolean }
  | { c: "town_choice"; town: number; choice: TownChoice }
  /** Ranged units and mages go and hide in an own finished main city or arrow tower (round 7). */
  | { c: "garrison"; u: number[]; building: number }
  /** Soldiers hiding in the building come out: all of them, or those in `u` (round 7). */
  | { c: "leave"; building: number; u?: number[] }
  /**
   * Ranged units and mages of `u` go up onto the walls of town `town`, held by the player (D-096;
   * awaiting the choice, plundering, repairing, governed): each to the free wall cell nearest it.
   * Down again with `leave_wall` or any move, attack, retreat or stop.
   */
  | { c: "wall"; u: number[]; town: number }
  /** Units of `u` standing on (or going up onto) town `town`'s walls come down (D-096). */
  | { c: "leave_wall"; u: number[]; town: number }
  /**
   * Soldiers of `u` guard town `town`, held by the player (the user 2026-10-31): ranged units and mages go up onto its
   * walls as `wall` does; the others, and those with no wall cell left, walk in and hold (Order.TownGuard). They hit what
   * they can reach from where they stand; go for an enemy inside the walls; go onto a gate being broken and hit who is
   * at it, never further out; hide inside from shooters they cannot reach; and go back to their place when it is over.
   */
  | { c: "guard"; u: number[]; town: number }
  /** Spearmen in `u` go and stand guard at an own finished outpost (D-080; others in `u` are left as they are). */
  | { c: "post"; u: number[]; building: number }
  /** Every spearman posted at the outpost stops guarding it (D-080). */
  | { c: "unpost"; building: number }
  /** An own outpost attacks (hold false, the default) or holds (true) (D-080). */
  | { c: "outpost_mode"; building: number; hold: boolean }
  /**
   * D-101 (while `Rules.features.market`): buy (`buy` true) or sell `lots` lots (1 to Rules.market.maxLots)
   * of food or wood (`resource`, Resource.Food or Wood) for gold at one's own prices, lot by lot; with a
   * finished market of one's own (else NoMarket); all or nothing (CannotAfford).
   */
  | { c: "trade"; resource: number; buy: boolean; lots: number }
  | { c: "surrender" }
  /** R25: player 0 in the "tutorial" scenario only, else NotAvailable; see TutorialEvent. */
  | { c: "tutorial"; event: TutorialEvent };

export type Command = CommandBase & CommandBody;
export type CommandKind = CommandBody["c"];

/** Every command kind, at run time (the type check below keeps it complete). */
export const COMMAND_KINDS = [
  "move",
  "retreat",
  "attack",
  "stop",
  "stance",
  "formation",
  "gather",
  "build",
  "face",
  "repair",
  "train",
  "cancel_train",
  "auto_train",
  "reserve",
  "rally",
  "eco_ratio",
  "recall",
  "release",
  "cast",
  "autocast",
  "town_choice",
  "garrison",
  "leave",
  "wall",
  "leave_wall",
  "guard",
  "post",
  "unpost",
  "outpost_mode",
  "trade",
  "surrender",
  "tutorial",
] as const satisfies readonly CommandKind[];
type MissingCommand = Exclude<CommandKind, (typeof COMMAND_KINDS)[number]>;
export const COMMAND_KINDS_COMPLETE: [MissingCommand] extends [never] ? true : MissingCommand = true;

// --- events ---------------------------------------------------------------------------

export type SimEvent =
  /** At most one per 8 x 8-cell block per 60 ticks. */
  /**
   * Own unit or building hurt (fixed point). `by` (D-087): the attacker's owner, a player or
   * NEUTRAL (militia, the big city's tower); hurt by more than one owner in a tick, one event
   * each. At most one per 8 x 8-cell block per 60 ticks per attacker's owner.
   */
  | { k: "attacked"; x: number; y: number; target: number; by: number }
  | { k: "unit_trained"; id: number; type: UnitType; building: number }
  | { k: "building_done"; id: number; type: BuildingType }
  | { k: "node_depleted"; id: number }
  /** by = new holder; if it is you, choose with town_choice. */
  | { k: "town_captured"; town: number; by: number }
  | { k: "town_plundered"; town: number; by: number; food: number; gold: number; crystal: number }
  | { k: "town_repaired"; town: number; by: number }
  | { k: "town_revolted"; town: number; from: number }
  | { k: "town_restored"; town: number }
  | { k: "mage_killed"; id: number; owner: number; killer: number; crystal: number }
  /**
   * A building's own arrow, or a soldier hiding in it, shot at `target` (unit id) this tick
   * (round 7, D-061). To every player who sees the building or the target.
   */
  /** `n` (D-096): this many arrows at once, absent for one (PROTOCOL.md 5). */
  | { k: "shot"; building: number; target: number; n?: number }
  /** D-119 (OUTPOST_HIDE): the spearmen in outpost `building` struck unit `target`, `n` of them (absent: 1). */
  | { k: "poke"; building: number; target: number; n?: number }
  /**
   * A siege engine `u` threw a stone (D-099): it lands at (x, y), fixed point; `lands` is the tick of
   * the first snapshot that shows it landed (this event's snapshot tick + Rules.siege.flightTicks). To
   * every player who sees the engine or where it lands; one who does not see the engine also gets
   * `from`, the way the stone comes from (0-15, as `facing`), and nothing of where the engine is.
   */
  | { k: "siege_shot"; u: number; x: number; y: number; lands: number; from?: number }
  /** D-101: one's own `trade` went through: `lots` lots (`amount` units) of `resource` bought or sold for `gold`. To that player. */
  | { k: "traded"; resource: number; buy: boolean; lots: number; amount: number; gold: number }
  | { k: "rejected"; seq: number; reason: Reject }
  | { k: "game_over"; winner: number; reason: GameOverReason };
export type EventKind = SimEvent["k"];

/** Every event kind, at run time (the type check below keeps it complete). */
export const EVENT_KINDS = [
  "attacked",
  "unit_trained",
  "building_done",
  "node_depleted",
  "town_captured",
  "town_plundered",
  "town_repaired",
  "town_revolted",
  "town_restored",
  "mage_killed",
  "shot",
  "siege_shot",
  "poke",
  "traded",
  "rejected",
  "game_over",
] as const satisfies readonly EventKind[];
type MissingEvent = Exclude<EventKind, (typeof EVENT_KINDS)[number]>;
export const EVENT_KINDS_COMPLETE: [MissingEvent] extends [never] ? true : MissingEvent = true;

// --- worker messages ------------------------------------------------------------------

export type ToWorker =
  | {
      type: "init";
      protocol: number;
      seed: number;
      /** The player the screen plays, or null to watch AI against AI (sees everything). */
      human: number | null;
      /** Which players the simple AI plays. */
      ai: boolean[];
      /** Ticks per second (normal = 30 from round 2 of the prototype). */
      tps: number;
      scenario: ScenarioName;
      /** Time limit in ticks, 0 = none. Absent: 0 when a person plays, MAX_TICKS for AI against AI. */
      maxTicks?: number;
      /** Per player (aligned with `ai`), how its simple AI plays. Absent: all "normal". */
      difficulty?: AiDifficulty[];
      /**
       * Absent: "fixed". "random" (D-074): a new map from the seed; a player, person or AI, starts
       * knowing only its own main city (MapInfo). "twin-rivers": 雙河關, one map, known the same way.
       */
      map?: MapMode;
      /**
       * Per player (aligned with `ai`): whether its barracks, ranges, mage halls and stables train
       * by themselves (round 6, D-054). Absent: on for the people, off for the AIs. D-098: the
       * client sends all off and trains for its groups itself. Written into the log header
       * (LogHeader.autoTrain) as before.
       */
      autoTrain?: boolean[];
      /**
       * Which simulation this is (D-083), written into the log header (LogHeader.build): a game
       * goes on (`continue`) only on the same build. The screen sends an id of the simulation's
       * sources, not of the site, so a release that changes only the screen keeps games going.
       */
      build?: string;
    }
  /**
   * Go on with a game whose page was closed (D-083, 繼續上一局): the game is run again from tick 0
   * as fast as possible up to `toTick`, its AIs thinking as ever and the person's commands taken
   * from `log`; every AI command must match the log and every hash `hashes` (PROTOCOL.md 9.1).
   * Then `ready` and a snapshot, paused; the game goes on after `resume`. `continue_progress`
   * meanwhile; `continue_failed` if it cannot go on. `log`, `hashes` and `toTick` as `export_log`
   * sent them; `build` this simulation's (as `init`'s).
   */
  | { type: "continue"; protocol: number; build?: string; log: string; hashes: { tick: number; hash: string }[]; toTick: number; tps: number }
  /** The worker stamps t (next tick not yet run) and p (the human player). */
  | { type: "command"; cmd: CommandBody & { seq: number } }
  | { type: "pause" }
  | { type: "resume" }
  /** Ticks per wall-clock second: 20 slow, 30 normal, 40 fast (D-024; tests may go higher). Never changes the game. */
  | { type: "speed"; tps: number }
  /** Run a whole AI-vs-AI game as fast as possible and report hashes. Use a separate Worker. */
  | { type: "determinism"; protocol: number; seed: number; scenario: ScenarioName; maxTicks: number; map?: MapMode }
  | { type: "export_log" };

export interface Snapshot {
  type: "snapshot";
  header: Int32Array;
  units: Int32Array;
  buildings: Int32Array;
  towns: Int32Array;
  warnings: Int32Array;
  /**
   * R14-07 (WALL_SHIFT_STRIDE rows): the viewer's soldiers walking along town walls now. Absent from older simulations and
   * from hand-made snapshots: nobody walking.
   */
  wallShifts?: Int32Array;
  /**
   * R14-07 (WALL_HOLD_STRIDE rows): the viewer's wall soldiers that stay instead of shifting along the walls, and why.
   * Absent from older simulations and from hand-made snapshots: none.
   */
  wallHolds?: Int32Array;
  /** Rows that changed since the previous snapshot (new, amount changed, visibility changed). */
  nodes: Int32Array;
  /** size * size Fog values; present only in snapshots that carry a fog update. */
  fog: Uint8Array | null;
  /** size * size PlaceBit values for this player, sent together with fog. */
  placement: Uint8Array | null;
  /**
   * size * size Terrain values the player knows (R6-51), sent together with fog: on a random map
   * the explored cells (Open elsewhere), on the fixed map every cell. The simulation always sends
   * it (null between fog updates); optional only so that snapshots made by hand still type-check.
   */
  terrain?: Uint8Array | null;
  /** Own idle farmers, in id order (from PR-3). */
  idleFarmers: Int32Array;
  events: SimEvent[];
}

/**
 * The post-game timeline (D-124, D-125; PROTOCOL.md 6.1), in `game_over`'s stats: both sides laid open. Kept by the
 * simulation outside the hash; `continue` runs the game again from tick 0, so it comes back by itself.
 */
export interface GameTimeline {
  /** Ticks between samples (200: 10 seconds). */
  every: number;
  /** From tick 0, one every `every` ticks, and one at the end. */
  samples: TimelineSample[];
  /** A row whenever a town's state or holder changes (none for how they start). */
  towns: TownLogRow[];
  /** Every death, neutral militia too, in order. */
  deaths: DeathRow[];
  /** Player 0, player 1. */
  sides: [TimelineSide, TimelineSide];
  /**
   * R13 (the post-game statistics' place names): every town by town id, and both main cities, both laid open like the rest.
   * `towns.length` is the number of towns, so near[]'s `place` from it on is a main city. Absent from older simulations.
   */
  places?: TimelinePlaces;
}

export interface TimelinePlaces {
  /** By town id: TownSize and centre cell, as in the map (MapInfo.towns, TownField). */
  towns: { size: number; cellX: number; cellY: number }[];
  /** Player 0's, player 1's: the main city's centre cell (World.homes; its 4 x 4 cells are round it), there from the start. */
  cities: [{ cellX: number; cellY: number }, { cellX: number; cellY: number }];
}

export interface TimelineSample {
  tick: number;
  /** Per player, all earned so far [food, wood, gold, crystal]: gathered, towns' pay, plunder, main cities' crystal, mage bounties; markets not. */
  earned: [number[], number[]];
  /** Per player, in stock now, in the same order. */
  stock: [number[], number[]];
  /** Per player, alive now, by UnitType (hiding too); soldiers are all but [UnitType.Farmer]. */
  units: [number[], number[]];
  /**
   * Soldiers of player 0 and of player 1 near a place, places with someone only. `place`: a town's id; towns + p: player p's
   * main city. Near: TIMELINE.nearTown cells out of a town's walls, TIMELINE.nearCity out of a main city's footprint. Passing by counts.
   */
  near: [place: number, n0: number, n1: number][];
}

/**
 * The town's state (TownState) and holder (a player, NEUTRAL, NO_OWNER) from this tick. AwaitingChoice: taken by `owner`; Plundering,
 * Repairing: `owner` chose; Governed: repairs done; Ruins: plundered (the row before says by whom). Neutral: after Ruins the ruins are over;
 * after Repairing or Governed, a revolt.
 */
export type TownLogRow = [tick: number, town: number, state: number, owner: number];

/** `by`: who last hit it (a player, NEUTRAL; -1 nobody); `cause`: with what (HitCause: 0 none, 1 militia, 2 unit, 3 cannon, 4 arrow); (x, y): its cell. */
export type DeathRow = [tick: number, owner: number, type: number, x: number, y: number, by: number, cause: number];

export interface TimelineSide {
  /** So far, by UnitType. */
  trained: number[];
  lost: number[];
  /** Crystal cannon shots, units hit, units killed; `best`: the shot that killed most (the first such), `types` by UnitType, (x, y) the cell of one it killed. */
  cannon: { shots: number; hits: number; kills: number; best: { kills: number; tick: number; x: number; y: number; types: number[] } | null };
  /** This player's main city under attack: each spell (no hit for TIMELINE.calmTicks ends it) from, to, its lowest hp. */
  cityHits: [from: number, to: number, lowestHp: number][];
  /** A computer's difficulty and style; null for a person (or a replay). */
  ai: { difficulty: AiDifficulty; style: "plunder" | "govern" | "balanced" } | null;
}

export interface GameStats {
  ticks: number;
  winner: number;
  reason: GameOverReason;
  /** D-124. Absent from older simulations. */
  timeline?: GameTimeline;
  perPlayer: {
    gathered: Cost;
    unitsTrained: number[];
    unitsLost: number[];
    magesTrained: number;
    magesLost: number;
    /** Round 7 (D-061): unitsTrained and unitsLost stay farmers, spearmen, ranged, mages. */
    cavalryTrained?: number;
    cavalryLost?: number;
    /** D-099: siege engines, only while `features.siege`. */
    siegeTrained?: number;
    siegeLost?: number;
    /** D-101: lots traded at the market (bought and sold), only while `features.market`. */
    marketLots?: number;
    townsPlundered: number;
    townsGoverned: number;
  }[];
}

export type FromWorker =
  | { type: "ready"; protocol: number; player: number | null; map: MapInfo; rules: Rules }
  | Snapshot
  | { type: "hash"; tick: number; hash: string }
  | { type: "game_over"; winner: number; reason: GameOverReason; stats: GameStats }
  | { type: "determinism_progress"; tick: number; hash: string }
  | { type: "determinism_done"; ticks: number; finalHash: string; totalMs: number; tickMedianMs: number; tickMaxMs: number }
  /**
   * Replay log: config line, then one command per line. With it (D-083; the simulation always
   * sends them, optional for the screen's mocks): the hash every HASH_EVERY ticks from tick 0
   * (8 hex digits) and the tick it got to; what `continue` needs.
   */
  | { type: "log"; jsonl: string; hashes?: { tick: number; hash: string }[]; tick?: number }
  /** `continue`: the game run again up to `tick` of `toTick` (every CONTINUE_PROGRESS_EVERY ticks). */
  | { type: "continue_progress"; tick: number; toTick: number }
  /** `continue` could not go on (ContinueFailure): the worker has no game. */
  | { type: "continue_failed"; reason: ContinueFailure; tick: number; message: string }
  | { type: "error"; message: string };

/** First line of an exported log. */
export interface LogHeader {
  protocol: number;
  seed: number;
  scenario: ScenarioName;
  ai: boolean[];
  /** Time limit in ticks, 0 = none. Absent (logs from before round 2): MAX_TICKS. */
  maxTicks?: number;
  /** Per player, how its AI played (informational: a replay runs without AIs). Absent: "normal". */
  difficulty?: AiDifficulty[];
  /** Per player, whether its barracks, ranges and mage halls start with automatic training on (round 6). Absent: all off. */
  autoTrain?: boolean[];
  /** The map (D-074). Absent (every fixed-map log): "fixed". */
  map?: MapMode;
  /** The simulation's build (`init`'s `build`, D-083). Absent: none was given. */
  build?: string;
}

/**
 * Why `continue` stopped (D-083): another protocol or build; the log or hashes not readable or
 * not whole; an AI command not what the log says; a hash not what `hashes` says.
 */
export type ContinueFailure = "protocol" | "build" | "log" | "commands" | "hash";
/** `continue_progress` comes every this many ticks. */
export const CONTINUE_PROGRESS_EVERY = 1200;

/**
 * What `node sim/src/headless.ts --expected <file>` writes (from PR-2): the hashes an
 * AI-vs-AI game must produce, for the phone-side determinism check to compare against.
 */
export interface ExpectedHashes {
  protocol: number;
  seed: number;
  scenario: ScenarioName;
  maxTicks: number;
  /** Absent: "fixed" (D-074). */
  map?: MapMode;
  /** Tick (as a string key, every HASH_EVERY) -> 8-digit hex hash. */
  hashes: Record<string, string>;
  final: { tick: number; hash: string; winner: number };
}
