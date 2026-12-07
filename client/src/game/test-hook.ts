// Read-only view of a game for the Playwright tests, on window.__proto.game with ?test=1 only.

import {
  BUILDING_STRIDE,
  BuildingField as B,
  checkPlacement,
  type BuildingType,
  Reject,
  type CommandBody,
  type Resource,
  HeaderField as H,
  NodeField as N,
  type SimEvent,
  Terrain,
  TOWN_STRIDE,
  TownField as T,
  UNIT_STRIDE,
  UnitField as U,
  UnitFlag,
} from "../sim.ts";
import type { GameTimeline } from "../sim.ts";
import { HIT_RADIUS_PT, TILE_PX } from "../tuning.ts";
import { FIXED_TO_PX } from "../view/view.ts";
import { MockPort } from "../mock/mock-port.ts";
import { holdMaxForTest } from "../ui/hud/press-hold.ts";
import type { Game } from "./game.ts";

export interface GameHook {
  me(): number;
  selection(): { units: number[]; building: number | null };
  inspected(): { kind: string; id: number } | null;
  /** Commands posted to the simulation, oldest first. */
  sent(): unknown[];
  /** The simulation's refusals, the last 20: the command's seq (as sent() has it), why (Reject's name), at which tick. */
  rejections(): { seq: number; why: string; tick: number }[];
  /** The population and the room the houses give (the top bar's 「10 /46」). */
  pop(): { n: number; cap: number };
  camera(): { x: number; y: number; scale: number; flinging: boolean };
  /** How high a unit's body stands above its feet on the plane (×scale on screen); a tap there takes it too. */
  bodyLift(): number;
  /** The world under the screen's centre, in cells (fractional; the camera's x, y are the plane's). */
  centreCell(): { x: number; y: number };
  mode(): string;
  wheel(): string[] | null;
  /** Put a cell in the middle of the screen at a zoom (test set-up). */
  centerOn(cx: number, cy: number, scale?: number): void;
  /** Screen position (CSS px) of a cell's centre. */
  cellToScreen(cx: number, cy: number): { x: number; y: number };
  /** Units in the latest snapshot, with screen positions, cells (and fractional cells), action, order and carried amount. */
  units(): { id: number; owner: number; type: number; sx: number; sy: number; cx: number; cy: number; fx: number; fy: number; action: number; order: number; target: number; carry: number; stance: number; loose: boolean; handPicked: boolean; hp: number }[];
  /** Select these own units (test set-up; the gestures that select are tested elsewhere). */
  select(units: number[]): void;
  startPlacement(type: number): void;
  /** `facing`: an outpost's (R27): its way, 自動 or not, the spot's own and why. */
  placement(): { cellX: number; cellY: number; valid: boolean; phase: string; militia: number | null; facing: { dir: number; auto: boolean; ground: number; reason: string } | null } | null;
  labPhase(): string;
  log(line: string): void;
  /** Latest snapshot header values. */
  header(): { tick: number; paused: boolean; speed: number; scenario: number };
  /** The last orders the screen sent a town's attackers by itself (攻城, assault.ts), and what it saw then; null for none. */
  lastAssault(): { tick: number; town: number; scene: unknown; orders: unknown[] } | null;
  /** Pause the game now, as 暫停 does (a test that must stop the clock at once: a tap's round trip is ticks at 400 a second). */
  pause(): void;
  /** The battlefield's gesture recogniser (走一遍's notes): its state, the fingers it holds. */
  gestures(): { state: string; fingers: number[]; noTap: boolean };
  /** 「走一遍」 (lab/walk.ts): on again after a gesture it held the game still for. */
  resume(): void;
  /** Buildings in the latest snapshot: top-left cell and footprint size. */
  /** `soldiers`: hiding inside (round 7; ours only). */
  buildings(): { id: number; owner: number; type: number; cx: number; cy: number; size: number; progress: number; flags: number; soldiers: number; posted: number; facing: number; hp: number; queue: number }[];
  /** The init message the game started with (難度, time limit, who the computer plays). */
  init(): Record<string, unknown> | null;
  /** Resource nodes the player knows about, with cells. */
  nodes(): { id: number; kind: number; cx: number; cy: number; amount: number }[];
  /**
   * The nearest open cell (no building, resource or rock), in rings around (cx, cy). Only cells
   * the player has explored, unless `explored` is false: the terrain is the map's, known from
   * the start, so a spot inside a town still in the fog can be aimed at too.
   */
  openCellNear(cx: number, cy: number, explored?: boolean): { x: number; y: number } | null;
  /** The nearest top-left cell (Chebyshev rings) where a building of this type may go now, by the placement grid. */
  buildSpotNear(type: number, cx: number, cy: number): { x: number; y: number } | null;
  lastCheck(): unknown;
  /** Post a command as the player (tests of commands the interface has no button for yet). */
  send(cmd: CommandBody): void;
  /** 叫 1 名…躲進來 for `building` (its nearest soldier of `type`), as the panel's button does (the test page: 按鈕不動). */
  callToHide(building: number, type: number): void;
  /** Fake world only: deliver an event with the next snapshot. */
  inject(ev: SimEvent): void;
  /** Fake world only: put units (ours or the enemy's) on these cells (one cell each, cycling). */
  place(ids: number[], cells: { x: number; y: number }[]): void;
  /** Fake world only (等錢治理): what we have, and a little economy (income a second, 自動訓練 spending above the reserve) or none. */
  stock(c: { food: number; wood: number; gold: number; crystal: number }): void;
  economy(e: { income: { food: number; wood: number; gold: number; crystal: number }; train: { food: number; wood: number; gold: number; crystal: number } } | null): void;
  /** What we have now (the resource bar's numbers). */
  resources(): { food: number; wood: number; gold: number; crystal: number };
  /** 等錢治理: the towns waiting for 治理's cost. */
  governWaits(): number[];
  /** 自動訓練 by the screen (D-098): on or off (the fake world has it off unless a test turns it on). */
  autoArmy(on: boolean): void;
  /** The main city's villagers (D-098) paused or not, as its 自動村民 button, without its message. */
  villagersPaused(on: boolean): void;
  /** 自動蓋民居 (2026-10-25): its switch, and why the last decision sent no house (null: it sent one). */
  autoHouse(): { on: boolean; block: string | null };
  /** Fake world only (自動蓋民居): the population room left now and its ceiling; null: as always (cap 20). */
  population(p: { room: number; ceiling: number } | null): void;
  /** Fake world only: a building's progress now (1000: finished). */
  progress(id: number, progress: number): void;
  /** Fake world only: commands taken this many steps late (a page behind its snapshots); 0: as always. */
  lag(steps: number): void;
  /** Fake world only: these farmers of ours gathering at the node as the economy sends them (not by hand). */
  employ(ids: number[], node: number): void;
  /** Pause marks drawn on buildings (自動訓練 paused, D-098: the player's own pause). */
  pauseMarks(): number;
  /** Control groups 1–4 as stored by the interface. */
  groups(): number[][];
  /** The soldiers stationed in a town (留守, D-026). */
  garrison(town: number): number[];
  /** 開局提示 (D-044): the town it points at, whether its dialog is open, whether the minimap flashes it. */
  townHint(): { town: number; open: boolean; flashing: boolean } | null;
  /** Our spawn (where the main city starts), in cells. */
  home(): { cx: number; cy: number } | null;
  /** Control groups with what 自動補兵 knows: 原本 by type, the switch, and the recruits still on their way. */
  groupInfo(): { ids: number[]; want: Record<number, number>; saved: number; refill: boolean; recruits: number[] }[];
  /** Fake world only: remove own units (as if they fell). */
  remove(ids: number[]): void;
  /** A press on the panels holds this long at most (ui/hud/press-hold.ts: 4 s otherwise). */
  holdMax(ms: number): void;
  /** Fake world only: a building's hit points (a gate damaged, D-096). */
  damage(id: number, hp: number): void;
  /** Fake world only: a finished building of ours of this type at (cx, cy), 自動訓練 on (D-138 B: a range); its id. */
  addBuilding(type: number, cx: number, cy: number): number;
  /** Fake world only: a unit of ours of this type (UnitType) at (cx, cy) (R27-04: as many on each outpost's wall); its id. */
  addUnit(type: number, cx: number, cy: number): number;
  /** Fake world only: a town's state (TownState) and owner from now (D-138 A: a town lost on the way). */
  setTown(id: number, state: number, owner: number): void;
  /** Fake world only: the game over, `winner` winning for `reason` (GameOverReason; the result screen); `timeline`: 局後統計's (a test's fixture). */
  endGame(winner: number, reason: number, timeline?: GameTimeline): void;
  /** Fake world only: the snapshot's 牆上換邊 rows from now on (R14-07; WALL_SHIFT_STRIDE numbers each, [] none). */
  wallShifts(rows: number[]): void;
  /** 牆上換邊's lines for a town as its panel writes them (R14-07). */
  wallShiftLines(town: number): string[];
  /** Fake world only (真的箭): own units stand and attack `target`; −1, they stop. */
  strike(ids: number[], target: number): void;
  /** 真的箭: whether arrows fly as art-v6 draws them; bowmen's and buildings' arrows so far. */
  arrows(): { real: boolean; bow: number; building: number };
  /** Arrows drawn from `shot` events so far (round 7; D-096: each of a volley's `n`). */
  shots(): number;
  /** 攻城砲 (D-099): stones drawn so far, and siege engines with their range rings this frame. */
  siege(): { shots: number; rings: number };
  /** Of them, shots that left a gate's tower (D-096, shoot_at_m). */
  towerShots(): number;
  /** Stones thrown by the militia's slings on walls (D-096). */
  stones(): number;
  /** D-096: openings drawn as broken gates, and our units drawn up on a castle's wall in the last frame. */
  brokenGates(): number;
  wallLifted(): number;
  /** 進駐 (R13-01 B): its tags (where on the screen, what they say), its arrows, its prompt; empty when not picking. */
  enter(): { tags: { id: string; name: string; mode: string; head: string; sub: string | null; off: boolean; x: number; y: number; w: number; h: number; leader: boolean }[]; arrows: { id: string; name: string; n: number; short: string; x: number; y: number }[]; blockers: { x: number; y: number; w: number; h: number }[]; prompt: string };
  /** 哨所 3 × 3 (D-121): spearmen drawn on the outposts' walks this frame, pokes drawn so far, stand points in our outpost's picture. */
  crew(): { drawn: number; pokes: number; stands: number };
  /** The units' atlases (D-085): which, how many pages, units drawn from them; null: the shapes. */
  art(): { label: string; pages: number; astc: number; bytes: number; units: number; corpses: number; buildings: number; rubble: number; nodes: number; buildingsOff: number; sling: boolean } | null;
  /** 你的陸 this game was started with (the computer wears the other). */
  culture(): string;
  /** The castles as drawn (D-089): wall pieces and floor tiles shown, towns drawn as blocks, towns no layout fits, units drawn behind a wall. */
  /** `walkable`: the pictures say where those on a wall stand (art-v5.2); `gates`: the gates drawn from pictures, by look (D-096). */
  /** `ghostIds`: the units drawn behind a wall this frame. */
  castle(): { pieces: number; tiles: number; blockTowns: number; misfit: number; ghosts: number; ghostIds: number[]; walkable: boolean; gates: Record<string, number>; decor: number; decorLeftOut: number } | null;
  /** 城內 B (castle 2): the towns' decor pieces: town, map cells, where its anchor is on screen (CSS px), shown or left out. */
  decor(): { town: number; piece: string; cells: [number, number][]; sx: number; sy: number; shown: boolean; leftOut: boolean; burnt: boolean }[];
  /** 寫實地面 (D-093): drawn or not and its quality; set its quality. */
  /** `r9`: R9's ground (art-v7 on: the relief, the film curve); `r9water`: its banks and water too. */
  groundLook(): { real: boolean; quality: string | null; water: boolean; town: boolean; r9: boolean; r9water: boolean } | null;
  /** 地面快取 (render/ground-cache.ts): on, its picture shown this frame, times the land was drawn into it, its MB; null before the battlefield. */
  groundCache(): { on: boolean; shown: boolean; taken: number; mb: number } | null;
  /** 地面快取 on or off from the next frame. */
  setGroundCache(on: boolean): void;
  /** The page's clock as the battlefield draws it held still (true) or running (false): the same frame twice, to compare pictures. */
  freezeClock(on: boolean): void;
  /** One frame drawn now (the camera's move shown in that very frame), and the units it drew and left off the screen. */
  drawNow(): void;
  unitsDrawn(): { ids: number[]; off: number; shown: number };
  /** The resource nodes as drawn from the atlases; `whole`: drawn all again first (only those changed are drawn). */
  nodeLooks(whole: boolean): string[];
  /** The castles' pictures as drawn; `whole`: every town drawn again first (only those whose fog changed are). */
  castleLooks(whole: boolean): string[];
  /** The buildings drawn in the last frame, and how many were left off the screen (鏡頭裁切). */
  buildingsDrawn(): { ids: number[]; off: number };
  /** Units whose ring flashed last frame, just ordered (R18-01 乙: 收到). */
  acked(): number;
  /** Units drawn with their owner's colour under their feet last frame (寫實地面, ceo 2026-10-25). */
  feet(): number;
  /** 電影色調 (R9-05 B): the film grade over the battlefield now. */
  filmGrade(): boolean;
  /** 浮空大陸's edge (R11): drawn or not, its cliff pieces and waterfalls. */
  edge(): { on: boolean; shown: boolean; pieces: number; falls: number; onePass: boolean };
  /** The sea of clouds a layer in one pass (cloud-pass.ts), or two TilingSprites as before. */
  setEdgeOnePass(on: boolean): void;
  /** The clouds over the battlefield drawn or not (their pixels are none of the map's). */
  setEdgeOver(on: boolean): void;
  /** How the ground is laid this game (projection.ts: diamond, oblique, top). */
  projection(): string | null;
  setGroundQuality(q: "high" | "low"): void;
  /** The ground's pictures (art-v5, R6-51): drawn from them or not, and how many pieces lie flat or stand. */
  terrain(): { pictures: boolean; pieces: number; flat: number; standing: number } | null;
  /** How far up someone in the middle of a cell is drawn (on a bridge's deck: rules.bridge.deck_top_m), in points on the plane. */
  lift(cx: number, cy: number): number;
  /** A known town's castle on the map (map cells): its walls, gates and the cells inside; null without one. */
  castleCells(town: number): { wall: [number, number][]; gate: [number, number][]; inside: { x0: number; y0: number; x1: number; y1: number } } | null;
  /** 正式介面's left (R6-13): the minimap open (and on its own; docked at the bottom left, R26 04), what 全體回城 shows (home, work or ""), how many places 地圖 counts. */
  left(): { minimap: boolean; auto: boolean; docked: boolean; recall: string; places: number };
  /** Orders sent and not in the snapshot yet (game/pending.ts): sites to come, soldiers to come in this building's queue, and how many were given while paused. */
  pending(building?: number): { sites: number; trains: number; waiting: number };
  /** What the last ASTC 樣本 showed: shown, no-astc, or why it failed (D-085). */
  astc(): string | null;
  /** Each town's wall as drawn, world px (D-084). */
  townWalls(): { id: number; x: number; y: number; side: number; visible: boolean }[];
  /** The map's mode (D-074) and what the screen knows: town ids, and how many cells of rock. */
  mapMode(): string;
  /**
   * The game's switches as its rules say (Rules.features): the simulation's (D-099 siege, D-100 keep,
   * D-101 market on by default since 2026-10-29) or the fake world's; for tests that pass either way.
   */
  features(): Record<string, boolean>;
  knownTowns(): number[];
  knownRocks(): number;
  /** The ground the player knows at a cell (R6-51: a Terrain value), and how many cells of each value. */
  ground(x: number, y: number): number;
  groundCounts(): Record<number, number>;
  /** The last frames' intervals and drawing times (ms); `clear` starts a new window. */
  frameTimes(clear?: boolean): { frames: number; gapMedian: number; gapP95: number; fps: number; drawMedian: number; drawP95: number; drawMax: number };
  /** Terrain repaints on exploring rock since the last clear (random map), their total and slowest CPU time (ms). */
  terrainRepaints(clear?: boolean): { count: number; totalMs: number; maxMs: number };
  /** Cells along a side of the map. */
  mapSize(): number;
  /** What a tap at this screen point would hit (unit, building, node, town), or null for open ground. */
  pickAt(sx: number, sy: number): string | null;
  /** 游標 (R26 05): the battlefield's cursor now ("sword", "gate", "hammer", "axe"; null: the arrow). */
  cursor(): string | null;
  /** The same, with what was picked: a building's id and type (the gate under its picture's top, D-096). */
  pickIdAt(sx: number, sy: number): { kind: string; id: number; type: number } | null;
  /**
   * The pictures a tap may land on, on the screen (CSS px): the buildings drawn from the atlases (id) and the gates' pieces
   * (their opening's map cells as [x, y]); empty without the pictures.
   */
  /** Our villagers a depot of ours counts for `resource` (its panel's 附近在採的人數, D-066), by id. */
  depotWorkers(building: number, resource: number): number[];
  pictures(): { buildings: { id: number; x0: number; y0: number; x1: number; y1: number }[]; gates: { cells: [number, number][]; x0: number; y0: number; x1: number; y1: number }[] };
  /** Every town on the map (size 0 small, 1 large): state, holder and militia as last seen (-1 before it is explored). */
  towns(): { id: number; size: number; state: number; owner: number; cx: number; cy: number; radius: number; militia: number; garrison: number; garrisonNeeded: number; revoltTimer: number }[];
}

export function gameHook(game: Game): GameHook {
  return {
    me: () => game.view?.me ?? 0,
    selection: () => ({ units: [...(game.view?.selection.units ?? [])], building: game.view?.selection.building ?? null }),
    inspected: () => (game.view?.inspected ? { kind: game.view.inspected.kind, id: game.view.inspected.id } : null),
    sent: () => game.sent.map((c) => ({ ...c })),
    camera: () => ({ x: game.camera?.x ?? 0, y: game.camera?.y ?? 0, scale: game.camera?.scale ?? 1, flinging: game.camera?.flinging ?? false }),
    bodyLift: () => game.view?.bodyLift() ?? 0,
    centreCell: () => {
      const cam = game.camera;
      if (cam === null) return { x: 0, y: 0 };
      const c = cam.screenToWorld(cam.width / 2, cam.height / 2);
      return { x: c.x / TILE_PX, y: c.y / TILE_PX };
    },
    mode: () => (game.placement !== null ? `place:${game.placement.phase}` : game.mode),
    wheel: () => game.wheelItems(),
    centerOn: (cx, cy, scale = 1) => {
      const cam = game.camera;
      if (cam === null) return;
      cam.stop();
      cam.zoomAt(0, 0, scale);
      cam.centerOn((cx + 0.5) * TILE_PX, (cy + 0.5) * TILE_PX);
    },
    cellToScreen: (cx, cy) => game.camera?.worldToScreen((cx + 0.5) * TILE_PX, (cy + 0.5) * TILE_PX) ?? { x: 0, y: 0 },
    units: () => {
      const u = game.view?.curr?.snap.units;
      const cam = game.camera;
      if (u === undefined || cam === null) return [];
      const out = [];
      for (let o = 0; o < u.length; o += UNIT_STRIDE) {
        const s = cam.worldToScreen(u[o + U.x] * FIXED_TO_PX, u[o + U.y] * FIXED_TO_PX);
        out.push({
          id: u[o + U.id],
          owner: u[o + U.owner],
          type: u[o + U.type],
          sx: s.x,
          sy: s.y,
          cx: u[o + U.x] >> 10,
          cy: u[o + U.y] >> 10,
          fx: u[o + U.x] / 1024,
          fy: u[o + U.y] / 1024,
          action: u[o + U.action],
          order: u[o + U.order],
          target: u[o + U.orderTarget],
          carry: u[o + U.carryAmount],
          stance: u[o + U.stance],
          loose: (u[o + U.flags] & UnitFlag.Loose) !== 0,
          hp: u[o + U.hp],
          handPicked: (u[o + U.flags] & UnitFlag.HandPicked) !== 0,
        });
      }
      return out;
    },
    select: (units) => game.apply([{ kind: "select", units: [...units].sort((a, b) => a - b) }]),
    startPlacement: (type) => game.startPlacement(type as BuildingType),
    placement: () =>
      game.placement === null ? null : { cellX: game.placement.cellX, cellY: game.placement.cellY, valid: game.placement.valid, phase: game.placement.phase, militia: game.placement.militia, facing: game.placement.facing === null ? null : { ...game.placement.facing } },
    labPhase: () => game.lab.lab.phase,
    log: (line) => game.lab.log.add(line),
    header: () => {
      const h = game.view?.header;
      return { tick: h?.[H.tick] ?? -1, paused: h?.[H.paused] === 1, speed: h?.[H.speed] ?? 0, scenario: h?.[H.scenario] ?? -1 };
    },
    buildings: () => {
      const b = game.view?.curr?.snap.buildings;
      if (b === undefined || game.view === null) return [];
      const out = [];
      for (let o = 0; o < b.length; o += BUILDING_STRIDE) {
        out.push({ id: b[o + B.id], owner: b[o + B.owner], type: b[o + B.type], cx: b[o + B.cellX], cy: b[o + B.cellY], size: game.view.rules.buildings[b[o + B.type]]?.size ?? 1, progress: b[o + B.progress], flags: b[o + B.flags], soldiers: b[o + B.soldiers], posted: b[o + B.posted], facing: b[o + B.facing], hp: b[o + B.hp], queue: b[o + B.queueLength] });
      }
      return out;
    },
    nodes: () => [...(game.view?.nodes.values() ?? [])].map((r) => ({ id: r[N.id], kind: r[N.kind], cx: r[N.cellX], cy: r[N.cellY], amount: r[N.amount] })),
    openCellNear: (cx, cy, explored = true) => game.view?.openCellNear(cx, cy, explored) ?? null,
    buildSpotNear: (type, cx, cy) => {
      const view = game.view;
      const info = view?.rules.buildings[type];
      if (view === null || view.placement === null || info === undefined) return null;
      const size = view.map.size;
      for (let r = 0; r < size; r++) {
        for (let y = cy - r; y <= cy + r; y++) {
          for (let x = cx - r; x <= cx + r; x++) {
            if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r) continue;
            if (checkPlacement(view.placement, info, x, y) === 0) return { x, y };
          }
        }
      }
      return null;
    },
    lastCheck: () => game.lastCheck,
    send: (cmd) => game.command(cmd),
    callToHide: (building, type) => game.callToHide(building, type),
    inject: (ev) => {
      if (game.portForTest instanceof MockPort) game.portForTest.inject(ev);
    },
    place: (ids, cells) => {
      if (game.portForTest instanceof MockPort) game.portForTest.place(ids, cells);
    },
    stock: (c) => {
      if (game.portForTest instanceof MockPort) game.portForTest.setStock(c);
    },
    economy: (e) => {
      if (game.portForTest instanceof MockPort) game.portForTest.setEconomy(e);
    },
    resources: () => game.stock(),
    rejections: () => game.rejections.map((r) => ({ seq: r.seq, why: Object.entries(Reject).find(([, v]) => v === r.reason)?.[0] ?? String(r.reason), tick: r.tick })),
    pop: () => ({ n: game.view?.header?.[H.population] ?? -1, cap: game.view?.header?.[H.populationCap] ?? -1 }),
    governWaits: () => game.governWaits.list(),
    autoArmy: (on) => {
      game.autoArmyOn = on;
    },
    villagersPaused: (on) => {
      game.autoArmy.villagersPaused = on;
    },
    autoHouse: () => ({ on: game.autoArmy.autoHouse, block: game.autoHouseBlock }),
    population: (p) => {
      if (game.portForTest instanceof MockPort) game.portForTest.setPopulation(p);
    },
    progress: (id, progress) => {
      if (game.portForTest instanceof MockPort) game.portForTest.setProgress(id, progress);
    },
    lag: (steps) => {
      if (game.portForTest instanceof MockPort) game.portForTest.setLag(steps);
    },
    employ: (ids, node) => {
      if (game.portForTest instanceof MockPort) game.portForTest.employ(ids, node);
    },
    pauseMarks: () => game.pauseMarksForTest,
    lastAssault: () => (game.lastAssault === null ? null : (JSON.parse(JSON.stringify(game.lastAssault)) as { tick: number; town: number; scene: unknown; orders: unknown[] })),
    pause: () => game.pause(),
    gestures: () => game.recognizer.debug(),
    resume: () => game.resume(),
    groups: () => game.army.groups.map((g) => [...g.ids]),
    garrison: (town) => game.army.garrisonOf(town),
    townHint: () => game.townHint(),
    home: () => {
      const view = game.view;
      const s = view?.map.spawns.find((v) => v.player === view.me);
      return s === undefined ? null : { cx: s.cellX, cy: s.cellY };
    },
    groupInfo: () => game.army.groups.map((g) => ({ ids: [...g.ids], want: { ...g.want }, saved: g.saved, refill: g.refill, recruits: g.recruits.map((r) => r.id) })),
    remove: (ids) => {
      if (game.portForTest instanceof MockPort) game.portForTest.remove(ids);
    },
    holdMax: (ms) => holdMaxForTest(ms),
    strike: (ids, target) => {
      if (game.portForTest instanceof MockPort) game.portForTest.strike(ids, target);
    },
    arrows: () => game.arrowsForTest,
    damage: (id, hp) => {
      if (game.portForTest instanceof MockPort) game.portForTest.damage(id, hp);
    },
    addBuilding: (type, cx, cy) => (game.portForTest instanceof MockPort ? game.portForTest.addBuilding(type as Parameters<MockPort["addBuilding"]>[0], cx, cy) : -1),
    addUnit: (type, cx, cy) => (game.portForTest instanceof MockPort ? game.portForTest.addUnit(type as Parameters<MockPort["addUnit"]>[0], cx, cy) : -1),
    setTown: (id, state, owner) => {
      if (game.portForTest instanceof MockPort) game.portForTest.setTown(id, state as Parameters<MockPort["setTown"]>[1], owner);
    },
    endGame: (winner, reason, timeline) => {
      if (game.portForTest instanceof MockPort) game.portForTest.endGame(winner, reason, timeline);
    },
    wallShifts: (rows) => {
      if (game.portForTest instanceof MockPort) game.portForTest.setWallShifts(rows);
    },
    wallShiftLines: (town) => game.wallShiftLines(town),
    shots: () => game.shotsForTest,
    siege: () => game.siegeForTest,
    towerShots: () => game.towerShotsForTest,
    stones: () => game.stonesForTest,
    brokenGates: () => game.brokenGatesForTest,
    wallLifted: () => game.wallLiftedForTest,
    crew: () => game.crewDrawnForTest,
    enter: () => game.enterForTest(),
    townWalls: () => game.townWallsForTest,
    art: () => game.artForTest,
    culture: () => game.culture,
    castle: () => game.castleForTest,
    decor: () =>
      (game.decorForTest ?? []).map(({ x, y, ...d }) => {
        const at = game.camera?.worldToScreen(x, y) ?? { x: 0, y: 0 };
        return { ...d, sx: at.x, sy: at.y };
      }),
    groundLook: () => game.groundForTest,
    groundCache: () => game.groundCacheForTest,
    setGroundCache: (on) => game.setGroundCacheForTest(on),
    freezeClock: (on) => game.freezeClockForTest(on),
    drawNow: () => game.drawNowForTest(),
    unitsDrawn: () => game.unitsDrawnForTest,
    buildingsDrawn: () => game.buildingsDrawnForTest,
    nodeLooks: (whole) => game.nodeLooksForTest(whole),
    castleLooks: (whole) => game.castleLooksForTest(whole),
    acked: () => game.ackedForTest,
    feet: () => game.feetForTest,
    filmGrade: () => game.filmGradeForTest,
    edge: () => game.edgeForTest,
    setEdgeOnePass: (on) => game.setEdgeOnePassForTest(on),
    setEdgeOver: (on) => game.setEdgeOverForTest(on),
    projection: () => game.view?.projection.kind ?? null,
    setGroundQuality: (q) => game.setGroundQuality(q),
    terrain: () => game.terrainForTest,
    lift: (cx, cy) => game.liftForTest(cx, cy),
    castleCells: (town) => {
      const view = game.view;
      const t = view?.knownTowns.get(town);
      const c = t === undefined ? null : (view?.castleOf(t) ?? null);
      if (t === undefined || c === null) return null;
      const at = ([x, y]: readonly [number, number]): [number, number] => [t.cellX + x, t.cellY + y];
      return { wall: c.wall.map(at), gate: c.gate.map(at), inside: { x0: t.cellX + c.inside.x0, y0: t.cellY + c.inside.y0, x1: t.cellX + c.inside.x1, y1: t.cellY + c.inside.y1 } };
    },
    left: () => game.hud.leftForTest,
    pending: (building) => ({ sites: game.pending.sites().length, trains: building === undefined ? 0 : game.pending.trains(building).length, waiting: game.pending.waiting }),
    astc: () => game.lastAstc,
    mapMode: () => game.view?.map.mode ?? "fixed",
    features: () => ({ ...(game.view?.rules.features ?? {}) }) as Record<string, boolean>,
    knownTowns: () => game.view?.townList().map((t) => t.id) ?? [],
    knownRocks: () => game.view?.ground.reduce((n, t) => n + (t === Terrain.Blocked ? 1 : 0), 0) ?? 0,
    ground: (x, y) => {
      const v = game.view;
      return v === null ? -1 : (v.ground[y * v.map.size + x] ?? -1);
    },
    groundCounts: () => {
      const out: Record<number, number> = {};
      for (const t of game.view?.ground ?? []) out[t] = (out[t] ?? 0) + 1;
      return out;
    },
    frameTimes: (clear = false) => {
      const s = game.frameTimes.summary();
      if (clear) game.frameTimes.clear();
      return s;
    },
    terrainRepaints: (clear = false) => {
      const r = game.terrainRepaintsForTest;
      const out = r === null ? { count: 0, totalMs: 0, maxMs: 0 } : { ...r };
      if (clear && r !== null) {
        r.count = 0;
        r.totalMs = 0;
        r.maxMs = 0;
      }
      return out;
    },
    mapSize: () => game.view?.map.size ?? 0,
    init: () => (game.initSent === null ? null : { ...game.initSent }),
    cursor: () => game.cursorForTest,
    pickAt: (sx, sy) => {
      const cam = game.camera;
      const view = game.view;
      if (cam === null || view === null) return null;
      const w = cam.screenToWorld(sx, sy);
      return view.pick(w.x, w.y, HIT_RADIUS_PT / cam.scale)?.kind ?? null;
    },
    pickIdAt: (sx, sy) => {
      const cam = game.camera;
      const view = game.view;
      if (cam === null || view === null) return null;
      const w = cam.screenToWorld(sx, sy);
      const p = view.pick(w.x, w.y, HIT_RADIUS_PT / cam.scale);
      return p === null ? null : { kind: p.kind, id: p.id, type: p.type };
    },
    depotWorkers: (building, resource) => game.depotWorkerIds(building, resource as Resource),
    pictures: () => {
      const cam = game.camera;
      const view = game.view;
      const p = game.picturesForTest;
      if (cam === null || view === null || p === null) return { buildings: [], gates: [] };
      const box = (b: { x0: number; y0: number; x1: number; y1: number }) => ({ x0: (b.x0 - cam.x) * cam.scale, y0: (b.y0 - cam.y) * cam.scale, x1: (b.x1 - cam.x) * cam.scale, y1: (b.y1 - cam.y) * cam.scale });
      const n = view.map.size;
      return {
        buildings: p.buildings.map((b) => ({ id: b.id, ...box(b.box) })),
        gates: p.gates.map((g) => ({ cells: g.cells.map((c) => [c % n, Math.floor(c / n)] as [number, number]), ...box(g.box) })),
      };
    },
    towns: () => {
      const view = game.view;
      const t = view?.curr?.snap.towns;
      if (view === null || t === undefined) return [];
      return view.townList().map((info) => {
        let o = -1;
        for (let i = 0; i < t.length; i += TOWN_STRIDE) if (t[i + T.id] === info.id) o = i;
        return {
          id: info.id,
          size: info.size,
          state: o < 0 ? -1 : t[o + T.state],
          owner: o < 0 ? -1 : t[o + T.owner],
          cx: info.cellX,
          cy: info.cellY,
          radius: info.radius,
          militia: o < 0 ? -1 : t[o + T.militia],
          garrison: o < 0 ? -1 : t[o + T.garrison],
          garrisonNeeded: o < 0 ? -1 : t[o + T.garrisonNeeded],
          revoltTimer: o < 0 ? -1 : t[o + T.revoltTimer],
        };
      });
    },
  };
}
