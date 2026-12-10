// One game on screen: the simulation port, what the screen knows (view), the camera, the
// PixiJS world, and the gestures that turn into selections and commands. The only way
// anything reaches the simulation is `command()`, which posts a protocol command.

import { prof } from "../lab/prof.ts";
import type { TutorHooks } from "../tutorial/hooks.ts";
import { type EdgeArt, EdgeRenderer } from "../render/edge.ts";
import type { Application } from "pixi.js";
import { Camera } from "../camera/camera.ts";
import { type GestureHost, GestureRecognizer, type LongPressResult } from "../input/gestures.ts";
import {
  boxSelect,
  holdIntents,
  type Intent,
  type Pick,
  commandIntents,
  longPressKind,
  moveIntents,
  type Mode,
  retreatHome,
  selectIntents,
  tapIntents,
  toCell,
  type WheelItem,
  wheelIntents,
  wheelItems,
} from "../input/intent.ts";
import { attachPointer } from "../input/pointer.ts";
import { CURSOR_KINDS, cursorFor, type CursorKind } from "../input/cursor.ts";
import { attachViewScroll, ViewScroll } from "../input/view-scroll.ts";
import { attachHotkeys, type HotKey } from "../input/hotkeys.ts";
import { EventTicks } from "./event-ticks.ts";
import { SETTLE_MAX_MS, type Settled, SettleWatch } from "./settle.ts";
import { enemyTooClose, type GroupOrder, oneCluster, REFORM_CLEAR_CELLS, reformCell, reformFacing, reformMode, type Spot } from "./reform.ts";
import { type CheckResult, loadExpected, runCheck } from "../lab/determinism.ts";
import { type Culture, cultureOf, SIEGE_ATLASES } from "../art/spec.ts";
import { DEFAULT_CULTURE } from "../culture.ts";
import { type AstcSample, showAstcSample } from "../lab/astc.ts";
import type { ArtCost, ArtVariant } from "../lab/art-measure.ts";
import { type Projection, PROJECTIONS, VIEW_DEFAULT } from "../camera/projection.ts";
import { LabPanel } from "../lab/panel.ts";
import { SPEED_TPS } from "../params.ts";
import { atlasFor } from "../render/atlas.ts";
import type { UnitArt } from "../render/unit-art.ts";
import { WorldRenderer } from "../render/world.ts";
import type { GroundQuality, GroundTextures } from "../render/ground-draw.ts";
import { SAVE_EVERY_TICKS, SCREEN_VERSION, type SavedGame, type ScreenState } from "../save/save.ts";
import { gpu, takeDraws } from "../stage.ts";
import {
  Action,
  autoBuilders,
  type AiDifficulty,
  BUILDING_STRIDE,
  BuildingField,
  BuildingFlag,
  BuildingType,
  CELL,
  type CommandBody,
  type ContinueFailure,
  Fog,
  type Cost,
  type SimEvent,
  dir16,
  type FromWorker,
  type GameOverReason,
  type MapMode,
  HeaderField as H,
  NEUTRAL,
  NO_OWNER,
  NodeField,
  Order,
  PROTOCOL_VERSION,
  Reject,
  Resource,
  type ScenarioName,
  Stance,
  TOWN_STRIDE,
  TownChoice,
  TownField,
  TownSize,
  TownState,
  TICKS_PER_SECOND,
  type ToWorker,
  UNIT_STRIDE,
  UnitField,
  UnitFlag,
  UnitType,
  facingOn,
  type FacingWhy,
  IDENTITY,
  spawnCentre,
} from "../sim.ts";
import { HIT_RADIUS_PT, MOUSE_ZOOM, START_ZOOM, TILE_PX, UNIT_CORE_HIT_PT } from "../tuning.ts";
import { BUILDING_NAME, buildingName, CALL_WORD, NODE_NAME, UNIT_NAME } from "../ui/hud/names.ts";
import { arrivedLine, cellStretch, type ShiftRow, shiftLine, shiftRows, shiftTowns, type WallView } from "../ui/hud/wall-shift.ts";
import { KEEP_HINT_KEY, KEEP_HINT_TEXT, loadHintSeen, saveHintSeen } from "../hint-pref.ts";
import { loadGradeOn, saveGradeOn } from "../grade-pref.ts";
import { loadGroundOn, saveGroundOn } from "../ground-pref.ts";
import { filmGradeOn, setFilmGrade } from "../render/film-grade.ts";
import { PendingOrders } from "./pending.ts";
import { Controls, nextSpeed, type SpeedName } from "../ui/controls.ts";
import { Hud, type HudLifecycle } from "../ui/hud/hud.ts";
import { formalUi } from "../ui/formal.ts";
import { type PromptButton, Overlays, REPAIR_LOCKED_TEXT, rejectText, type ToastKind } from "../ui/overlays.ts";
import { Placement, placeReason, towerLandOk } from "../ui/placement.ts";
import { GameView } from "../view/view.ts";
import { ArmyBook, type ArmyUnit, groupWantMax, inTown, isSoldier, mostlyLoose, movedText, RECRUIT_MESSAGE_TICKS, redirects, type TownArea } from "./army.ts";
import { MILITIA_WARNING, militiaTownNear } from "./militia.ts";
import { enclosedText, gatherAt, reachable, type ReachCells, type ReachNode } from "./reach.ts";
import { type Depot, type DepotFarm, type DepotNode, DEPOT_RESOURCES, DEPOT_WORD, panelResources, pickToSend, pickToTake, ratioCounts, sendTarget, shiftRatio, shortest, takeTarget, type Worker, workersAt } from "./depot.ts";
import { type DispatchPool, dispatchCount, dispatchPool, NODE_RESOURCE, RESOURCE_WORD, type Villager } from "./dispatch.ts";
import { autoTrainBuildings, features, garrisonTypes, holdsOf, outpostHide, outpostSlots } from "./features.ts";
import { stoneOf } from "./siege.ts";
import { Charges } from "./follow.ts";
import { SentStances } from "./stances.ts";
import { type Callable, callFullText, callNoneText, isHiding, pickToHide, stopComing } from "./garrison.ts";
import { buildingPlan, ENTER_PROMPT, ENTER_WRONG_TARGET, enterNowhereText, enterOn, enterPlaceAt, type EnterPlan, type EnterSoldier, townPlan, walkingTo, withoutUnits } from "./enter.ts";
import { EnterLayer } from "../ui/enter-layer.ts";
import { allIn, orderState } from "./orders.ts";
import { heldTown, leaveWalls } from "./walls.ts";
import { SHORT_GARRISON_TEXT, SHORT_PLUNDER_TEXT } from "./station.ts";
import { affords, costText, GovernWaits, shortfall } from "./govern-wait.ts";
import { CallSlots, withCalls } from "./call-slots.ts";
import { AutoArmyBook, type ArmyNeed, armyNeed, affordsAbove, type Block, GROW_MARGIN, type GrowBlock, type GroupNeed, missingText, pickGrowth, pickTrains, POPULATION_CEILING_TEXT, type SentTrain, type Site, stillSent, villagersMissing } from "./auto-army.ts";
import { ASSAULT_JOIN_CELLS, type AssaultOrder, type Attacker, type AssaultScene, Assaults, assaultOrders, GATE_FOCUS_TEXT, type Target, type WallTarget } from "./assault.ts";
import { AUTO_HOUSE_TEXT, type Footprint, type Gatherer, HOME_CELLS, HOUSE_SENT_TICKS, type HouseBlock, houseBlock, houseSpot, nearFootprint, pickBuilder, type TownGround } from "./auto-house.ts";
import { type Alarm, alarmText, GroupAlarms, groupAdvancing } from "./alarm.ts";
import { isPosted, outpostModeText, POST_TYPE } from "./outpost.ts";
import { hintTown, townGivesLines, townHintLines } from "./town-hint.ts";
import { MAP_LABEL } from "../map-mode.ts";
import { type StatsWorld, townNames } from "../ui/stats/model.ts";
import { type OwnTown, retreatTown } from "./retreat.ts";
import type { SimPort } from "./port.ts";

type InitMessage = Extract<ToWorker, { type: "init" }>;

export interface GameOptions {
  seed: number;
  scenario: ScenarioName;
  tps: number;
  /** The port is the fake world (mock/), not the simulation. */
  fake: boolean;
  /** The opponent is played by the computer (false only on test pages, `?test=1&ai=0`). */
  enemyAi: boolean;
  /** The computer's 難度 (D-024). */
  difficulty: AiDifficulty;
  /** Time limit in ticks, 0 = none (players' games, D-024). */
  maxTicks: number;
  /** 地圖 (D-074): the fixed map or a new random one. */
  map: MapMode;
  /** Test pages (`?test=1&watch=1`): the computer plays both sides, the page only watches. */
  watch: boolean;
  /** Watching, player 0's computer's 難度 too (量測's 大軍交戰: both 困難); else 普通. */
  watchDifficulty?: AiDifficulty;
  /**
   * A game that measures itself (量測: perf, perf200, perf360, art-v7 量測): nothing pops up over its
   * panel and result (攻下城鎮's choice; 開局提示 is not shown either, main.ts). Absent: false.
   */
  measure?: boolean;
  env: () => Record<string, unknown>;
  /** A fresh simulation Worker for the determinism check, or null (the fake world has none). */
  checkPort: (() => SimPort) | null;
  /** 重來 and 回開局畫面 (the page owns games). */
  life: HudLifecycle;
  /** The game has ended (game_over): the page keeps its record (D-056). */
  ended?: () => void;
  /** Which simulation the page runs (scripts/sim-build.ts), sent in `init` and `continue` (D-083). */
  build: string;
  /**
   * 繼續上一局 (D-083): go on with this saved game instead of starting one (`continue`). The
   * options above are the ones it was started with; `tps` its speed.
   */
  resume?: SavedGame;
  /** 繼續上一局: how far the simulation has run the game again. */
  progress?: (tick: number, toTick: number) => void;
  /** 繼續上一局: the game cannot go on (the Worker has no game). */
  continueFailed?: (reason: ContinueFailure, tick: number) => void;
  /** Every 30 seconds of game time (SAVE_EVERY_TICKS; named for the minute it was): the page keeps the game for 繼續上一局. */
  minute?: () => void;
  /** The units drawn from war-game-ui's atlases (D-085), or none: the shapes. Only the picture: never the simulation. */
  art?: UnitArt | null;
  /** 你的陸 (the computer wears the other; art/spec.ts cultureOf); 東陸 when not given. */
  culture?: Culture;
  /** How the ground lies (a test page's ?view=, D-088); the default when not given. */
  view?: Projection["kind"];
  /** Units behind a castle's wall as their rims only (?ghost=outline, D-089), instead of whole. */
  ghost?: "outline";
  /** 寫實地面 (D-093, ?test=1&ground=real): its textures, and the quality to start with. */
  ground?: GroundTextures | null;
  /** 浮空大陸's edge (R11 C, D-118; render/edge.ts): drawn with the diamond only. */
  edge?: EdgeArt | null;
  groundQuality?: GroundQuality;
  /** This build has atlases to choose in the 量測 panel. */
  artAvailable?: boolean;
  /** The 量測 panel's 美術 was changed since this game began: 量測 starts a game of its own. */
  artChanged?: () => boolean;
  /** ASTC 樣本 (D-085): where its pages are, when the build has them. */
  astcSample?: AstcSample;
  /** art-v7 量測 (D-128, main.ts): its buttons and what the art costs, the ground apart (added here). */
  artMeasure?: { open(v: ArtVariant): void; cost(): Omit<ArtCost, "ground">; drawn(): string; gpuAstc(): boolean };
  /**
   * 戰場像素比 (battlefield-res.ts, ?test=1&res=device): the device's pixel ratio, what the battlefield is
   * drawn at now, and drawing it at 2 or at the device's; test pages only.
   */
  res?: { device: number; now(): number; set(two: boolean): void };
  /** 地面快取 (render/ground-cache.ts): on (absent: on). */
  groundCache?: boolean;
  /** 地面快取 switched in the 量測 panel (test pages only: main.ts keeps it in the address); absent, the panel has no row. */
  groundCacheSwitched?: (on: boolean) => void;
}

/** export_log's answer: the command log, the hash every HASH_EVERY ticks and the tick it got to (D-083). */
export interface ExportedLog {
  jsonl: string;
  hashes: { tick: number; hash: string }[];
  tick: number;
}

/** Why a 箭樓 preview is red off TowerLand (round 7, D-061). */
export const TOWER_LAND_TEXT = "箭樓要蓋在主城或治理的城鎮附近";
/** With outposts on (D-080), arrow towers may also go by our outposts. */
export const TOWER_LAND_TEXT_OUTPOST = "箭樓要蓋在主城、治理的城鎮或哨所附近";


/** 整理隊形 (D-095): what it faced, on the message bar. */
const REFORM_TEXT: Record<string, string> = {
  order: "整理隊形：槍兵在前，面向前進的方向",
  went: "整理隊形：槍兵在前，面向剛才走的方向",
  city: "整理隊形：槍兵在前，面向敵方主城",
  centre: "整理隊形：槍兵在前，面向地圖中央",
  keep: "整理隊形：槍兵在前，方向不變",
  march: "邊走邊排：前面的弓手和法師等槍兵走過去，照樣走到點的地方",
  near: `敵人在 ${REFORM_CLEAR_CELLS} 格內，不整理隊形：整理時不還手，先打完或先移動開`,
};

/** The squares' order (R13-01 B): spearmen, ranged, mages, cavalry, siege engines. */
const SEAT_ORDER: readonly number[] = [UnitType.Spearman, UnitType.Ranged, UnitType.Mage, UnitType.Cavalry, UnitType.Siege];
const seatOrder = (kinds: readonly number[]): number[] => [...kinds].sort((a, b) => SEAT_ORDER.indexOf(a) - SEAT_ORDER.indexOf(b));

/** 進駐: how often who can go where is looked at again. */
const ENTER_REFRESH_MS = 250;
/** An arrow tapped: the camera there in this long (R13-01-B2 rule 10). */
const ENTER_PAN_MS = 300;

/** One of the places 進駐 shows. */
type EnterChoice = { id: string; name: string; corners: { x: number; y: number }[]; big: boolean; top: number | null; plan: EnterPlan } & ({ kind: "town"; town: number } | { kind: "hide" | "post"; building: number });

const MODE_PROMPT: Record<Exclude<Mode, "normal">, string> = {
  // D-094: 攻擊 then a tap; 移動 the old 撤退.
  advance: "點地面或小地圖：攻擊移動，遇到敵人就打；點敵人集中打它",
  retreat: "點地面或小地圖：走過去，路上不還手；點主城回家",
  rally: "點地面設集結點",
  enter: ENTER_PROMPT,
};

/** The sequence number after the log's last (繼續上一局, D-083): the game's commands go on numbered after it. */
export function nextSeq(log: string): number {
  let last = 0;
  for (const m of log.matchAll(/"seq":(\d+)/g)) last = Math.max(last, Number(m[1]));
  return last + 1;
}

/** A log's header's autoTrain (each player's: the simulation's own 自動訓練 at the start), or null when it has none or cannot be read. */
export function headerAutoTrain(log: string): boolean[] | null {
  try {
    const end = log.indexOf("\n");
    const h = JSON.parse(end < 0 ? log : log.slice(0, end)) as { autoTrain?: unknown };
    return Array.isArray(h.autoTrain) && h.autoTrain.every((v) => typeof v === "boolean") ? (h.autoTrain as boolean[]) : null;
  } catch {
    return null;
  }
}

/** How the ground is laid on the screen (projection.ts VIEW_DEFAULT); another on test pages (?view=). */
const PROJECTION_DEFAULT = PROJECTIONS[VIEW_DEFAULT];
/** 浮空大陸: metres the realistic ground fades out over at the two lower edges, onto the cliff's lip (ui paints its grass a metre in). */
const EDGE_FADE_M = 0.75;
/** Orders that end a soldier's attack on a town (攻城打到底, assault.ts); 攻擊 starts one again. */
/** ＋遠程／＋法師 with nobody near (D-138 B): where each type is trained, and what is said. */
const CALL_MAKER: Partial<Record<number, number>> = { [UnitType.Ranged]: BuildingType.Range, [UnitType.Mage]: BuildingType.MageHall };
/** Why the ground turns an outpost so (R27 3.3, the label's words after 自動). */
const FACING_WHY: Record<string, string> = { bridge: "擋住橋頭", narrow: "擋住窄路", open: "背對主城" };

export const CALL_WAIT_TEXT = {
  kept: (maker: string, unit: string) => `附近沒有${unit}：${maker}會多練一名，練好走進來`,
  none: (maker: string, unit: string) => `沒有${maker}，練不出${unit}`,
  gone: "等新兵取消",
};

const ASSAULT_ENDS: ReadonlySet<string> = new Set(["move", "retreat", "attack", "stop", "garrison", "guard", "post", "gather", "build", "repair", "release"]);

/** How long 到了 stays after a walk to fight is over (R14-07 2). */
const ARRIVED_MS = 4000;

export class Game implements GestureHost {
  view: GameView | null = null;
  /** When the simulation was asked to start and when it answered (performance.now(); D-091's load times). */
  readonly started = { init: Number.NaN, ready: Number.NaN };
  camera: Camera | null = null;
  mode: Mode = "normal";
  /** 進駐 (D-125): its tags, the places now, its prompt, the camera on its way to an arrow's building. */
  private readonly enterLayer: EnterLayer;
  private enterNow: EnterChoice[] = [];
  private enterPrompt = "";
  private enterRefreshAt = 0;
  private enterPan: { id: string; x: number; y: number; fromX: number; fromY: number; toX: number; toY: number; at: number; ms: number } | null = null;
  placement: Placement | null = null;
  /** 新手教學 (R25): what the tutorial watches and lets through (tutorial/tutor.ts); null in any other game. */
  tutor: TutorHooks | null = null;
  /** Commands posted, newest last (the test hook reads them). `auto`: given by the interface, not by the player's hand. */
  readonly sent: (CommandBody & { seq: number; auto?: boolean })[] = [];
  /** Garrisons and control groups (D-026). */
  readonly army = new ArmyBook();
  /** The tick of the last message about a recruit (RECRUIT_MESSAGE_TICKS). */
  private recruitMessageTick = Number.NEGATIVE_INFINITY;
  readonly lab: LabPanel;
  paused = false;
  speed: SpeedName = "normal";
  /** Ticks per second the simulation runs at (the chosen speed, or `?tps=` on test pages). */
  tps: number;
  /** The init message this game started with (the test hook reads it). */
  initSent: InitMessage | null = null;

  /** A game of its own for 量測 (perf, perf200, perf360, 大軍交戰, art-v7 量測), not the player's. */
  get measureGame(): boolean {
    return this.options.measure === true;
  }
  /** The last state hash the simulation published (every HASH_EVERY ticks), for checking a replay of the log (D-056). */
  lastHash: { tick: number; hash: string } | null = null;
  /** How the game ended, once it has. */
  over: { winner: number; reason: GameOverReason; ticks: number } | null = null;
  private logWaiters: ((log: ExportedLog) => void)[] = [];
  /** 繼續上一局 (D-083): the saved game's screen, put back with the first snapshot once the game is where it was. */
  private restoring: SavedGame | null = null;
  /** The next tick at which the page keeps the game (every minute of game time). */
  private nextSave = SAVE_EVERY_TICKS;
  /** 繼續上一局: the game went on without its screen (a save in another format); the page says so once the battlefield shows. */
  screenLost = false;
  /** 軍團畫面 (D-054): the group shown in place of the selection info, chosen with its button; null for the usual one. */
  groupView: number | null = null;
  /** What was selected before the group button was tapped (改成剛才選的 N 名). */
  private beforeGroup: number[] = [];
  /** What the last ASTC 樣本 showed (D-085; the test hook reads it). */
  lastAstc: string | null = null;
  /** The last determinism check's result (the test hook reads it). */
  lastCheck: CheckResult | null = null;
  readonly hud: Hud;
  private readonly controls: Controls;
  private readonly hudRoot: HTMLElement;
  private readonly cleanups: (() => void)[] = [];
  private readonly tick = () => this.frame();
  private readonly app: Application;
  private readonly port: SimPort;
  private readonly overlays: Overlays;
  private readonly options: GameOptions;
  /**
   * 量測: a game that measures itself (GameOptions.measure), or the game on screen while the panel
   * measures it (量測 N 人 in that perf scenario already, or the fake world): no dialog of the game's
   * own over the panel.
   */
  get measuring(): boolean {
    const phase = this.lab.lab.phase;
    return this.options.measure === true || phase === "warmup" || phase === "measuring";
  }
  /** The battlefield's touches (the test hook reads its state: 走一遍). */
  readonly recognizer: GestureRecognizer;
  /**
   * 游標 (R26 05): where the mouse is over the battlefield (the canvas's own coordinates; null: not over it), and what
   * the cursor was worked out from last (updateCursor): worked out again only when that changes.
   */
  private hover: { x: number; y: number } | null = null;
  private cursorKey = "";
  private cursorSnap: unknown = null;
  private cursorKind: CursorKind | null = null;
  /** The arrow keys and the window's edge (R26 06 B, with a mouse). */
  private readonly viewScroll = new ViewScroll();
  private renderer: WorldRenderer | null = null;
  /** 浮空大陸's edge round the map (render/edge.ts), with the diamond and ui's edge pictures. */
  private edge: EdgeRenderer | null = null;
  private seq = 1;
  private lastFrame = performance.now();
  /** 地面快取 (render/ground-cache.ts): on unless the page or the 量測 panel says off. */
  private groundCacheOn: boolean;
  private readyWaiters: (() => void)[] = [];

  constructor(app: Application, port: SimPort, hud: HTMLElement, options: GameOptions) {
    this.app = app;
    this.port = port;
    this.options = options;
    this.groundCacheOn = options.groundCache ?? true;
    // 電影色調 as this device has it (the canvas outlives a game).
    setFilmGrade(app, loadGradeOn());
    // The fake world trains nothing by itself (mock/): the screen's 自動訓練 only when a test turns it on.
    this.autoArmyOn = !options.fake;
    this.tps = options.tps;
    this.hudRoot = hud;
    this.overlays = new Overlays(hud);
    this.controls = new Controls(hud, { togglePause: () => (this.paused ? this.resume() : this.pause()), cycleSpeed: () => this.setSpeed(nextSpeed(this.speed)) });
    const checkPort = options.checkPort;
    // The lab opens from the menu (選單 → 量測與確定性檢查).
    this.lab = new LabPanel(
      hud,
      {
        env: options.env,
        check: checkPort === null ? null : () => this.determinism(checkPort),
        fake: () => options.fake,
        // Measure "every system running" (brief): a perf scenario, in a game of its own; in that
        // game already (and with the same 美術), the game on screen.
        requestMeasure: options.fake
          ? undefined
          : (scenario) => {
              // 大軍交戰's game (watched) is not 量測 360 人's, though both are perf360.
              if (scenario === options.scenario && options.watchDifficulty === undefined && options.artChanged?.() !== true) this.lab.startMeasure(performance.now());
              else options.life.perf(scenario);
            },
        artAvailable: options.artAvailable === true,
        res: options.res,
        groundCache:
          options.groundCacheSwitched === undefined
            ? undefined
            : {
                now: () => this.groundCacheOn,
                set: (on: boolean) => {
                  this.groundCacheOn = on;
                  this.renderer?.setGroundCache(on);
                  options.groundCacheSwitched?.(on);
                },
                mb: () => this.renderer?.groundCacheState.mb ?? 0,
              },
        ground:
          (options.ground ?? null) === null
            ? undefined
            : {
                quality: () => (this.renderer?.groundLook.quality as GroundQuality | null | undefined) ?? null,
                setQuality: (q) => this.setGroundQuality(q),
                measure: () => {
                  const r = this.app.renderer;
                  const w = r.canvas.width;
                  const h = r.canvas.height;
                  const m = this.renderer?.measureGround(r, w, h) ?? null;
                  if (m === null) return null;
                  const ms = (v: number) => v.toFixed(2);
                  return `地面（${w}×${h} 像素，每格）：高 ${ms(m.high)} ms、低 ${ms(m.low)} ms、只貼一張圖 ${ms(m.plain)} ms；材質 ${m.mb.toFixed(1)} MB`;
                },
              },
        artMeasure:
          options.artMeasure === undefined
            ? undefined
            : {
                ...options.artMeasure,
                cost: () => ({ ...(options.artMeasure as NonNullable<GameOptions["artMeasure"]>).cost(), ground: Math.round((this.renderer?.groundMB ?? 0) * 2 ** 20) }),
              },
        population: () => {
          const h = this.view?.curr?.snap.header;
          return h === undefined ? null : { population: h[H.population], cap: h[H.populationCap] };
        },
        astcSample:
          options.astcSample === undefined
            ? undefined
            : () => {
                // The interface (DOM, above the battlefield's canvas: the panel, the buttons) steps aside while the sample shows.
                this.hudRoot.style.display = "none";
                void showAstcSample(this.app, options.astcSample as AstcSample, () => (this.hudRoot.style.display = "")).then((r) => {
                  this.lastAstc = r;
                  this.lab.log.add(`ASTC 樣本：${r}`);
                });
              },
      },
      null,
    );
    this.hud = new Hud(hud, this, this.controls.bar, options.life);
    this.enterLayer = new EnterLayer(hud, (id) => this.enterGoTo(id));
    this.recognizer = new GestureRecognizer(this);
    port.onmessage = (e) => {
      // 量測's breakdown (lab/prof.ts): a snapshot's arrival is part of a frame's time too.
      const t = prof.t0();
      // The log's message read (繼續上一局's save, main.ts SaveCost): Chromium copies a message's data out when it is first read.
      const r = performance.now();
      const msg = e.data as FromWorker;
      if (msg.type === "log") this.logReceiveMs = performance.now() - r;
      this.receive(msg);
      prof.add("snapshot", t);
    };
    this.cleanups.push(
      attachPointer(app.canvas, this.recognizer, () => {
        const was = this.camera?.flinging ?? false;
        this.camera?.stop();
        return was;
      }),
    );
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const cam = this.camera;
      if (cam === null) return;
      cam.zoomAt(e.offsetX, e.offsetY, cam.scale * Math.exp(-e.deltaY * 0.0015));
      // 新手教學's 第 1 步: zooming with the wheel is its 縮放 too (R26 06 B: 滾輪縮放).
      this.tutor?.pinched();
    };
    app.canvas.addEventListener("wheel", wheel, { passive: false });
    this.cleanups.push(() => app.canvas.removeEventListener("wheel", wheel));
    // 游標 (R26 05): the battlefield's cursor is style.css's (.cur-*): Pixi's events wrote their own on the canvas
    // ("inherit", inline, over any class) as the mouse moved; an empty one leaves the canvas's style alone.
    const events = (app.renderer as { events?: { cursorStyles: Record<string, string> } }).events;
    if (events !== undefined) events.cursorStyles.default = "";
    // 游標 (R26 05): the mouse over the battlefield (a finger's taps are not where a cursor is).
    const hover = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      const r = app.canvas.getBoundingClientRect();
      this.hover = { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const away = () => {
      this.hover = null;
    };
    app.canvas.addEventListener("pointermove", hover, { passive: true });
    app.canvas.addEventListener("pointerleave", away);
    this.cleanups.push(() => {
      app.canvas.removeEventListener("pointermove", hover);
      app.canvas.removeEventListener("pointerleave", away);
    });
    // With a mouse (design/r26/spec.md section 0): the arrow keys and the window's edge move the view.
    const mouse = typeof matchMedia === "function" ? matchMedia("(hover: hover) and (pointer: fine)") : null;
    this.cleanups.push(attachViewScroll(this.viewScroll, () => mouse?.matches === true && this.view !== null));
    // 快捷鍵 (R26 02 B), with a mouse too.
    this.cleanups.push(attachHotkeys(() => mouse?.matches === true && this.view !== null, (k) => this.hotkey(k)));
    app.ticker.add(this.tick);
    // 量測's breakdown: Pixi's own render (its ticker calls it at LOW, between these two).
    this.cleanups.push(prof.aroundRender(app.ticker));
    // GDD §11 (ceo 2026-09-30): going to the background or turning the phone upright pauses
    // the game; coming back leaves it paused until the player presses 繼續.
    const hidden = () => {
      if (!document.hidden) return;
      this.lab.lab.spoil("量測期間頁面切到背景");
      this.pause();
    };
    document.addEventListener("visibilitychange", hidden);
    this.cleanups.push(() => document.removeEventListener("visibilitychange", hidden));
    // The iOS app losing the foreground (#590, app-away; the user 2026-11-30: Home, the app switcher, Control Centre, a
    // call, the lock all pause): as hidden, without waiting for it (it came too late there, or never; main.ts keeps the game).
    const appAway = () => {
      this.lab.lab.spoil("量測期間頁面切到背景");
      this.pause();
    };
    document.addEventListener("app-away", appAway);
    this.cleanups.push(() => document.removeEventListener("app-away", appAway));
    const portrait = window.matchMedia("(orientation: portrait)");
    const upright = () => {
      if (portrait.matches) this.pause();
    };
    portrait.addEventListener("change", upright);
    this.cleanups.push(() => portrait.removeEventListener("change", upright));
  }

  /** End this game: stop its Worker and take its drawing, listeners and interface away. */
  destroy(): void {
    this.settleEnd?.();
    this.lab.stopMeasuring();
    this.port.onmessage = null;
    this.port.terminate();
    for (const c of this.cleanups) c();
    this.app.ticker.remove(this.tick);
    this.edge?.destroy();
    this.edge = null;
    this.renderer?.destroy();
    this.renderer = null;
    this.hud.destroy();
    this.hudRoot.replaceChildren();
  }

  /**
   * 開局提示 (D-044): what the towns give and the small town to take nearest our main city,
   * worked out from the map and what we know of its towns. The game waits while the player reads,
   * and goes on when it closes.
   */
  showTownHint(): void {
    // Held under 載入中 (holdForHint): paused then, so whether it was before is what holdForHint saw.
    const held = this.hintWasPaused !== null;
    const wasPaused = this.hintWasPaused ?? this.paused;
    this.hintWasPaused = null;
    const view = this.view;
    const home = view?.map.spawns.find((s) => s.player === view.me);
    const hint = view === null || home === undefined ? null : hintTown(view.townsNow(), home, view.me);
    // A random map with no town explored yet (D-074): the hint all the same, without a town to point at.
    if (view === null || home === undefined || (hint === null && !view.randomMap)) {
      // No hint after all: the game held for it goes on.
      if (held && !wasPaused) this.resume();
      return;
    }
    const town = hint?.town ?? null;
    this.pause();
    this.hud.openTownHint(
      // Directions as the camera shows the map (D-132).
      townHintLines(town, home, townGivesLines(view.rules.towns), hint?.passed ?? false, view.projection),
      town === null ? null : { id: town.id, cx: town.cellX, cy: town.cellY, radius: town.radius },
      () => {
        if (town !== null) this.camera?.centerOn((town.cellX + 0.5) * TILE_PX, (town.cellY + 0.5) * TILE_PX);
      },
      () => {
        if (!wasPaused) this.resume();
      },
    );
  }

  /**
   * 開局提示 under 載入中 (settle.ts, ceo 2026-12-10): the game paused now, before the wait for the battlefield to settle;
   * showTownHint after it resumes it on 知道了 unless it was paused before.
   */
  holdForHint(): void {
    this.hintWasPaused = this.paused;
    this.pause();
  }

  /**
   * Until the battlefield has settled (settle.ts): the paused snapshot drawn, 地面快取's picture taken at this camera
   * and in use, and SETTLE_FRAMES frames in a row, each like the others and under SETTLE_GAP_MS apart; or SETTLE_MAX_MS, on a timer (no frame
   * may come for a second at a time on a slow page, none while it is hidden); or the game gone. `hintSettle` says which.
   */
  settle(maxMs = SETTLE_MAX_MS): Promise<void> {
    const t0 = performance.now();
    const watch = new SettleWatch();
    return new Promise((resolve) => {
      const look = (): void => {
        const still = this.view?.header?.[H.paused] === 1 && this.renderer?.groundSettled === true;
        if (watch.frame(performance.now(), still)) end("settled");
      };
      const end = (reason: Settled["reason"]): void => {
        if (this.settleEnd === null) return;
        this.settleEnd = null;
        window.clearTimeout(cap);
        this.app.ticker.remove(look);
        this.hintSettle = { reason, ms: Math.round(performance.now() - t0), frames: watch.frames, taken: this.renderer?.groundCacheState.taken ?? 0 };
        resolve();
      };
      this.settleEnd = () => end("gone");
      const cap = window.setTimeout(() => end("cap"), maxMs);
      // After the frame's own drawing and Pixi's render (LOW, -25): what this frame showed.
      this.app.ticker.add(look, undefined, -30);
    });
  }

  /** 開局提示's state, for the test hook. */
  townHint(): { town: number; open: boolean; flashing: boolean } | null {
    return this.hud.townHint();
  }

  /** Point the camera at the fighting: the soldiers on screen or in sight, a little zoomed out (量測 perf). */
  focusBattle(): void {
    const view = this.view;
    const u = view?.curr?.snap.units;
    const cam = this.camera;
    if (view === null || u === undefined || cam === null) return;
    let x = 0;
    let y = 0;
    let n = 0;
    for (let o = 0; o < u.length; o += UNIT_STRIDE) {
      const t = u[o + UnitField.type];
      if (!isSoldier(t)) continue;
      const p = view.unitPos(o);
      x += p.x;
      y += p.y;
      n++;
    }
    if (n === 0) return;
    cam.zoomAt(0, 0, 0.75);
    cam.centerOn(x / n, y / n);
  }

  /**
   * The message a depot's − or ＋ put up, and for which building: selecting another takes it
   * off the strip, so it does not read as the new building's (ceo 2026-10-07).
   */
  private depotToast: { building: number; text: string } | null = null;

  /** The message of a depot's − or ＋. */
  private depotSay(building: number, text: string, kind?: ToastKind): void {
    this.toast(text, kind);
    this.depotToast = { building, text };
  }

  /** The port, for the test hook (it can feed events to the fake world). */
  get portForTest(): SimPort {
    return this.port;
  }

  /** The last frames: their intervals and how long drawing them took (test pages compare maps, D-074). */
  readonly frameTimes = new FrameTimes(1200);
  /** 進攻到底 (D-080): units the player sent to attack, sent on to their target's spot if the attack ends before they get there. */
  readonly charges = new Charges();
  /** Stances sent that the snapshot does not show yet (D-081), for what 前進 and 撤退 go by. */
  private readonly stances = new SentStances();
  /**
   * 整理隊形 (D-095; the user 2026-10-24: 面向前進的方向): each soldier's last order sent (移動,
   * 攻擊): where to (cells; an attack's target, by id), the way from where they stood, and when (the
   * latest of a group's is its order).
   */
  private readonly lastSent = new Map<number, { to: Spot | null; target: number | null; went: Spot; seq: number }>();
  private sentSeq = 0;
  /** 攻城砲's atlases asked for in this game (D-099: once one is seen). */
  private siegeArtAsked = false;
  /** 等錢治理 (ceo 2026-10-21): towns whose 治理 waits for its cost, and the reserve raised meanwhile. */
  readonly governWaits = new GovernWaits();
  /**
   * 自動訓練 by the screen (D-098): paused buildings and the villagers' target, the trains sent and
   * not in a snapshot yet, the simulation's own 自動訓練 turned off (when last sent, per building),
   * and what the last decision saw, for the panels. On the fake world only when a test turns it on.
   */
  readonly autoArmy = new AutoArmyBook();
  autoArmyOn = true;
  private autoSent: SentTrain[] = [];
  /** Buildings of ours that trained someone since the last decision (`unit_trained`): a train sent there is taken. */
  private readonly trainedAt = new Set<number>();
  /** ＋遠程／＋法師's places kept for new soldiers (D-138 B). */
  private readonly callSlots = new CallSlots();
  private readonly autoOff = new Map<number, number>();
  /**
   * The simulation's own 自動訓練 still on for the person in this game, so turned off building by
   * building (`auto_train off`, again every 2 s while its flag shows): a game kept for 繼續上一局
   * from before init.autoTrain. A new game starts with it off (start()).
   */
  private offEachBuilding = false;
  private armyNeedSeen: ArmyNeed = { reason: "none", missing: {}, want: {} };
  private armyBlocked = new Map<number, Block>();
  /** 自動擴編 (D-141): a group has it on (with 自動補兵); the tick one last grew; why none grows now. */
  private growOn = false;
  private grewAt = Number.NEGATIVE_INFINITY;
  private growBlock: GrowBlock | null = null;
  private autoArmyTick = 0;
  private villagersSeen = { living: 0, queued: 0, block: null as Block | null };
  /** 自動訓練 stopped by a full population (D-054's message strip), as last seen. */
  autoPopulationFull = false;
  /** The population cap at its ceiling (towns' share included), as last seen: no house adds to it. */
  populationAtCeiling = false;
  /** 開局提示 held for under 載入中 (holdForHint): whether the game was paused before; null when not held. */
  private hintWasPaused: boolean | null = null;
  /** The settle wait under way (settle), to end it if the game goes first. */
  private settleEnd: (() => void) | null = null;
  /** How 開局提示's wait ended (settle.ts), for the test hook and 走一遍's and mobile-diag's lines; null before one. */
  hintSettle: Settled | null = null;
  /** Each tick's events handled once (a pause sends the last tick's again: event-ticks.ts). */
  private readonly eventTicks = new EventTicks();
  /** The simulation's refusals, the last 20 (the tests: 走一遍 notes them on a step that failed). */
  readonly rejections: { seq: number; reason: number; tick: number }[] = [];
  /**
   * 自動蓋民居 (auto-house.ts): why no house was sent at the last decision (null: one was), the
   * house sent and not in a snapshot yet, the spots the simulation refused, and whether its first
   * message has been said this game.
   */
  autoHouseBlock: HouseBlock | null = "off";
  private houseSent: { seq: number; tick: number; spot: number } | null = null;
  private readonly houseSkip = new Set<number>();
  /** 攻城打到底 (assault.ts): soldiers the player sent at a town not ours, until it is taken or they are given another order. */
  private readonly assaults = new Assaults();
  /** The last orders the screen sent a town's attackers and what it saw then (the test page: why). */
  lastAssault: { tick: number; town: number; scene: AssaultScene; orders: AssaultOrder[] } | null = null;
  /** While 攻擊 on a gate sends its two parts (command): that gate, its town and the cell before it. */
  private focusing: { gate: number; town: number; front: { x: number; y: number } } | null = null;
  private houseTold = false;
  /** Mages a turn-on of their cannon went to (D-095: a save from before, with it turned off). */
  private readonly autocastAsked = new Set<number>();
  /** Orders from the buttons the snapshot does not show yet (a site, the queue, 自動訓練, 搶 or 治理): shown at once (pending.ts). */
  readonly pending = new PendingOrders();
  /** 閃紅提醒 (D-081): each group's base and alarm, and what the group buttons show (updated every snapshot). */
  private readonly alarms = new GroupAlarms();
  private alarmState: (Alarm & { present: number })[] = [0, 1, 2, 3].map(() => ({ advancing: false, base: null, alarm: false, tell: false, present: 0 }));

  /** D-096: openings drawn as broken gates, and units drawn up on a wall in the last frame, for the test hook. */
  get brokenGatesForTest(): number {
    return this.renderer?.brokenGateCount ?? 0;
  }

  get crewDrawnForTest(): { drawn: number; pokes: number; stands: number } {
    return { drawn: this.renderer?.crewDrawn ?? 0, pokes: this.renderer?.pokes ?? 0, stands: this.renderer?.outpostStands ?? 0 };
  }

  get wallLiftedForTest(): number {
    return this.renderer?.wallLifted ?? 0;
  }

  /** Pause marks on buildings (D-098), for the test hook. */
  get pauseMarksForTest(): number {
    return this.renderer?.pauseMarks ?? 0;
  }

  /** Arrows drawn from `shot` events so far (round 7), for the test hook. */
  get shotsForTest(): number {
    return this.renderer?.shotCount ?? 0;
  }

  /** Stones thrown from slings on walls (D-096), for the test hook. */
  get stonesForTest(): number {
    return this.renderer?.stoneCount ?? 0;
  }

  /** 攻城砲's stones drawn (D-099), and siege engines with their range rings this frame, for the test hook. */
  get siegeForTest(): { shots: number; rings: number } {
    return { shots: this.renderer?.siegeShotCount ?? 0, rings: this.renderer?.siegeRangesDrawn ?? 0 };
  }

  /** Shots that left a gate's tower (D-096 shoot_at_m, its `tower_shot` flash), for the test hook. */
  get arrowsForTest(): { real: boolean; bow: number; building: number } {
    return { real: this.renderer?.realArrows ?? false, bow: this.renderer?.bowArrowCount ?? 0, building: this.renderer?.buildingArrowCount ?? 0 };
  }

  get towerShotsForTest(): number {
    return this.renderer?.towerShotCount ?? 0;
  }

  /** The units' atlases as drawn (D-085), for the test hook. */
  /** 你的陸 this game was started with (kept with 繼續上一局's save). */
  get culture(): Culture {
    return this.options.culture ?? DEFAULT_CULTURE;
  }

  get artForTest(): { label: string; pages: number; astc: number; bytes: number; units: number; corpses: number; buildings: number; rubble: number; nodes: number; buildingsOff: number; sling: boolean } | null {
    return this.renderer?.artDrawn ?? null;
  }

  /** Each town's wall as drawn (D-084), for the test hook. */
  get townWallsForTest(): { id: number; x: number; y: number; side: number; visible: boolean }[] {
    return this.renderer?.townWalls ?? [];
  }

  /** The ground's pictures (art-v5, R6-51) as drawn; null before the first snapshot. */
  get terrainForTest(): { pictures: boolean; pieces: number; flat: number; standing: number } | null {
    return this.renderer?.terrainCounts ?? null;
  }

  /** How far up (points on the plane) someone standing in the middle of cell (cx, cy) is drawn: a bridge's deck. */
  liftForTest(cx: number, cy: number): number {
    return this.renderer?.liftAt((cx + 0.5) * TILE_PX, (cy + 0.5) * TILE_PX) ?? 0;
  }

  /** 寫實地面 (D-093): drawn or not, and its quality; null before the first snapshot. */
  get groundForTest(): { real: boolean; quality: string | null; water: boolean; town: boolean; r9: boolean; r9water: boolean } | null {
    return this.renderer?.groundLook ?? null;
  }

  /** 地面快取 (render/ground-cache.ts): on, times taken, its MB; null before the battlefield (the test page). */
  get groundCacheForTest(): { on: boolean; shown: boolean; taken: number; mb: number } | null {
    return this.renderer?.groundCacheState ?? null;
  }

  /** 地面快取 on or off (the test page; the 量測 panel's row does the same). */
  setGroundCacheForTest(on: boolean): void {
    this.groundCacheOn = on;
    this.renderer?.setGroundCache(on);
  }

  /** The battlefield's clock held still or running again (the test page: the same frame twice). */
  /** One frame drawn now, as the ticker would (tests: what the camera's move shows in that very frame). */
  drawNowForTest(): void {
    this.frame();
  }

  /** The units the last frame drew, and how many it left off the screen (tests). */
  castleLooksForTest(whole: boolean): string[] {
    return this.renderer?.castleLooksForTest(whole) ?? [];
  }

  nodeLooksForTest(whole: boolean): string[] {
    return this.renderer?.nodeLooksForTest(whole) ?? [];
  }

  get buildingsDrawnForTest(): { ids: number[]; off: number } {
    return this.renderer?.buildingsDrawnForTest ?? { ids: [], off: 0 };
  }

  get unitsDrawnForTest(): { ids: number[]; off: number; shown: number } {
    return this.renderer?.unitsDrawnForTest ?? { ids: [], off: 0, shown: 0 };
  }

  freezeClockForTest(on: boolean): void {
    this.frozenNow = on ? performance.now() : null;
  }

  /** Units whose ring flashed last frame, just ordered (R18-01 乙), for the test page. */
  get ackedForTest(): number {
    return this.renderer?.ackedCount ?? 0;
  }

  /** Units with their owner's colour under their feet last frame (寫實地面), for the test page. */
  get feetForTest(): number {
    return this.renderer?.footCount ?? 0;
  }

  /** 選單's 寫實地面 開／關 (ceo 2026-10-25): only with the ground loaded for this game. */
  groundSwitch(): boolean | null {
    return this.renderer?.groundLoaded === true ? loadGroundOn() : null;
  }

  /** 寫實地面 off or on again, at once, and remembered on this device (ground-pref.ts). */
  toggleGround(): void {
    const on = !loadGroundOn();
    saveGroundOn(on);
    this.renderer?.showGround(on);
    this.toast(on ? "寫實地面：開" : "寫實地面：關（這台裝置記住了）", "ok");
  }

  /** 選單's 電影色調 開／關 (the user 2026-11-02, R9-05 B): on or off, as this device has it. */
  gradeSwitch(): boolean {
    return loadGradeOn();
  }

  /** 電影色調 on or off, at once, and remembered on this device (grade-pref.ts). */
  toggleGrade(): void {
    const on = !loadGradeOn();
    saveGradeOn(on);
    setFilmGrade(this.app, on);
    this.toast(on ? "電影色調：開（這台裝置記住了）" : "電影色調：關（這台裝置記住了）", "ok");
  }

  /** 浮空大陸's edge (the test page): drawn or not, its cliff pieces and waterfalls. */
  get edgeForTest(): { on: boolean; shown: boolean; pieces: number; falls: number; onePass: boolean } {
    return { on: this.edge !== null, shown: this.edge?.shown ?? false, pieces: this.edge?.pieceCount ?? 0, falls: this.edge?.fallCount ?? 0, onePass: this.edge?.onePass ?? false };
  }

  /** The sea of clouds a layer in one pass (cloud-pass.ts) or two TilingSprites as before (the test page compares them). */
  setEdgeOnePassForTest(on: boolean): void {
    if (this.edge !== null) this.edge.onePass = on;
  }

  /** The clouds over the battlefield drawn or not (the test page). */
  setEdgeOverForTest(on: boolean): void {
    if (this.edge !== null) this.edge.overOn = on;
  }

  /** Whether the film grade is over the battlefield now (the test page). */
  get filmGradeForTest(): boolean {
    return filmGradeOn(this.app);
  }

  /** 寫實地面's quality (the 量測 panel, the test page). */
  setGroundQuality(q: GroundQuality): void {
    this.renderer?.setGroundQuality(q);
  }

  /** The castles as drawn (D-089), and the units drawn behind their walls, for the test hook. */
  /** The pictures a tap may land on, on the plane (the test hook converts them to the screen). */
  get picturesForTest(): { buildings: { id: number; box: { x0: number; y0: number; x1: number; y1: number } }[]; gates: { cells: number[]; box: { x0: number; y0: number; x1: number; y1: number } }[] } | null {
    return this.renderer?.picturesForTest ?? null;
  }

  get castleForTest(): { pieces: number; tiles: number; blockTowns: number; misfit: number; ghosts: number; ghostIds: number[]; walkable: boolean; gates: Record<string, number>; decor: number; decorLeftOut: number } | null {
    const r = this.renderer;
    return r === null ? null : { ...r.castleCounts, ghosts: r.ghostCount, ghostIds: [...r.ghostIds] };
  }

  /** 城內 B (castle 2): the towns' decor pieces, for the test hook. */
  get decorForTest(): { town: number; piece: string; cells: [number, number][]; x: number; y: number; shown: boolean; leftOut: boolean; burnt: boolean }[] | null {
    return this.renderer?.decorForTest ?? null;
  }

  /** Terrain repaints on exploring rock (random map, D-074), for the test hook. */
  get terrainRepaintsForTest(): { count: number; totalMs: number; maxMs: number } | null {
    return this.renderer?.terrainRepaints ?? null;
  }

  /** A line on the strip: an alarm (red), `ok` an order taken (a check, R6-31), `info` (dark). */
  toast(text: string, kind?: ToastKind): void {
    this.overlays.toast(text, kind);
  }

  /** Minimap tap (GDD §10): jump there; in 攻擊／移動／集結點 mode, pick that spot. */
  minimapTap(cx: number, cy: number): void {
    const view = this.view;
    if (view === null) return;
    if (this.tutor !== null && !this.tutor.minimapAllowed()) {
      this.tutor.blocked();
      return;
    }
    this.tutor?.minimapTapped();
    const wx = (cx + 0.5) * TILE_PX;
    const wy = (cy + 0.5) * TILE_PX;
    if (this.mode === "enter") {
      this.toast(ENTER_WRONG_TARGET);
      return;
    }
    if (this.mode !== "normal") {
      this.apply(tapIntents(view, view.selection, this.mode, wx, wy, 1, this.hitRadius()));
      return;
    }
    this.camera?.centerOn(wx, wy);
  }

  /** Minimap long press with units selected (GDD §10): they move there (D-094: as a tap on the ground). */
  minimapLongPress(cx: number, cy: number): void {
    if (this.tutor !== null && !this.tutor.minimapAllowed()) {
      this.tutor.blocked();
      return;
    }
    const view = this.view;
    const units = view?.selection.units ?? [];
    if (view === null || units.length === 0) {
      this.toast("先選部隊，再長按小地圖");
      return;
    }
    this.apply(moveIntents(view, units, cx, cy));
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    this.port.postMessage({ type: "pause" });
    this.controls.setPaused(true);
  }

  resume(): void {
    if (!this.paused) return;
    this.paused = false;
    this.port.postMessage({ type: "resume" });
    this.controls.setPaused(false);
  }

  setSpeed(s: SpeedName): void {
    this.speed = s;
    this.tps = SPEED_TPS[s];
    this.port.postMessage({ type: "speed", tps: this.tps });
    this.controls.setSpeed(s);
  }

  /** 確定性檢查: a separate Worker replays CI's AI-vs-AI game; every hash is compared. */
  private async determinism(makePort: () => SimPort): Promise<void> {
    const log = (line: string) => this.lab.log.add(line);
    const expected = await loadExpected();
    log(expected === null ? "沒有 CI 對照檔，只列出雜湊" : `對照 CI：${expected.scenario}、種子 ${expected.seed}、最多 ${expected.maxTicks} tick`);
    const r = await runCheck(makePort(), expected, (p) => {
      if (p.tick % 6000 === 0) log(`… tick ${p.tick} ${p.hash}`);
    });
    this.lastCheck = r;
    const verdict = r.same === null ? "沒有對照檔" : r.same ? `✓ 與 CI 相同（比對 ${r.compared} 個）` : `✗ 與 CI 不同（${r.mismatches} 處，第一處在 tick ${r.firstMismatchTick}）`;
    log(`確定性檢查 ${r.ticks} tick、${Math.round(r.totalMs)} ms、最終 ${r.finalHash}：${verdict}`);
    this.lab.showCheck(r);
  }

  start(): void {
    const init: InitMessage = {
      type: "init",
      protocol: PROTOCOL_VERSION,
      seed: this.options.seed,
      // Watching (test pages): no person plays, the worker shows everything.
      human: this.options.watch ? null : 0,
      ai: [this.options.watch, this.options.enemyAi],
      // One value per player, like `ai`; the person's (player 0) only when the computer plays it (watching).
      difficulty: [this.options.watch ? (this.options.watchDifficulty ?? "normal") : "normal", this.options.difficulty],
      maxTicks: this.options.maxTicks,
      tps: this.options.tps,
      scenario: this.options.scenario,
      // Only a map other than the fixed one says so (D-074, 雙河關 D-115): a fixed map's init and log stay as they were.
      ...(this.options.map !== "fixed" ? { map: this.options.map } : {}),
      build: this.options.build,
      // 自動訓練 by the screen (D-098): the simulation's own off for the person from the start (PROTOCOL.md
      // 6, init.autoTrain); the other player's as the simulation would have it (a test page's ?ai=0: on).
      // Watching (computer against computer): not sent, its log as before.
      ...(this.options.watch ? {} : { autoTrain: [false, !this.options.enemyAi] }),
    };
    this.initSent = init;
    this.started.init = performance.now();
    const resume = this.options.resume;
    if (resume === undefined) {
      this.port.postMessage(init);
      return;
    }
    // 繼續上一局 (D-083): the simulation runs the saved game again up to where it was, then waits.
    // A game started before init.autoTrain (its log's header has the person's on): the simulation's own
    // 自動訓練 is turned off building by building, as then (tickAutoArmy).
    this.offEachBuilding = headerAutoTrain(resume.log)?.[0] !== false;
    this.restoring = resume;
    this.seq = nextSeq(resume.log);
    this.port.postMessage({ type: "continue", protocol: PROTOCOL_VERSION, build: this.options.build, log: resume.log, hashes: resume.hashes, toTick: resume.tick, tps: this.tps });
  }

  /**
   * The simulation's command log (LogHeader, then one command per line), with its hashes and
   * the tick it got to (D-083), or null when it does not answer within `timeoutMs` (D-056).
   * Asked before the Worker is stopped.
   */
  /** The main thread's time reading the last log's message (main.ts SaveCost). */
  logReceiveMs = 0;

  exportLog(timeoutMs = 3000): Promise<ExportedLog | null> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.logWaiters = this.logWaiters.filter((w) => w !== got);
        resolve(null);
      }, timeoutMs);
      const got = (log: ExportedLog) => {
        clearTimeout(timer);
        resolve(log);
      };
      this.logWaiters.push(got);
      this.port.postMessage({ type: "export_log" });
    });
  }

  /** 繼續上一局 (D-083): what the screen keeps beside the simulation, to save with its log. */
  screenState(): ScreenState {
    const cam = this.camera;
    const mid = cam === null ? null : cam.screenToWorld(cam.width / 2, cam.height / 2);
    return {
      army: this.army.save(),
      alarms: this.alarms.save(),
      charges: this.charges.save(),
      camera: cam === null || mid === null ? null : { x: mid.x, y: mid.y, scale: cam.scale },
      speed: this.speed,
      seq: this.seq,
      recruitMessageTick: Number.isFinite(this.recruitMessageTick) ? this.recruitMessageTick : null,
      govern: this.governWaits.save(),
      autoArmy: this.autoArmy.save(),
      callSlots: this.callSlots.save(),
    };
  }

  /**
   * 繼續上一局: with the first snapshot of the game run again, the screen as it was saved. A
   * save in another format (an update of the screen alone) goes on without it (ceo 2026-10-17).
   */
  private restoreScreen(saved: SavedGame, tick: number): void {
    this.restoring = null;
    this.nextSave = (Math.floor(tick / SAVE_EVERY_TICKS) + 1) * SAVE_EVERY_TICKS;
    if (saved.screenVersion !== SCREEN_VERSION) {
      this.screenLost = true;
      return;
    }
    const s = saved.screen;
    this.army.restore(s.army);
    this.alarms.restore(s.alarms);
    this.charges.restore(s.charges);
    this.recruitMessageTick = s.recruitMessageTick ?? Number.NEGATIVE_INFINITY;
    this.governWaits.restore(s.govern);
    this.autoArmy.restore(s.autoArmy);
    this.callSlots.restore(s.callSlots);
    this.seq = Math.max(this.seq, s.seq);
    this.speed = s.speed;
    this.controls.setSpeed(s.speed);
    const cam = this.camera;
    if (cam !== null && s.camera !== null) {
      cam.zoomAt(0, 0, s.camera.scale);
      cam.centerOn(s.camera.x, s.camera.y);
    }
  }

  /** The tick the game has reached (the last snapshot's). */
  currentTick(): number {
    return this.view?.header?.[H.tick] ?? 0;
  }

  /** Frames the frame loop ran (loadState). */
  private framesRun = 0;

  /**
   * Of what whenReady waits for, what has come (main.ts: 準備地圖 that ran over its limit says it): the simulation's
   * answer to init (the map), its first snapshot, and the frames run (whenReady is let go on a frame).
   */
  loadState(): string {
    const answered = !Number.isNaN(this.started.ready);
    return [answered ? "模擬回了" : "模擬沒回", this.view?.curr != null ? "第一個畫面到了" : "第一個畫面沒到", `畫了 ${this.framesRun} 次`].join("、");
  }

  /** Resolves once the first snapshot has been drawn. */
  whenReady(): Promise<void> {
    return new Promise((resolve) => {
      if (this.renderer !== null && this.view?.curr !== null) resolve();
      else this.readyWaiters.push(resolve);
    });
  }

  /**
   * An order from the player's own hand. Returns its sequence number, or -1 when nobody it names
   * may take it. `hold`: a retreat whose soldiers hold once there (全軍撤退、退1–退4); any other
   * retreat is 移動 (D-094), whose soldiers stand 積極 there.
   */
  command(given: CommandBody, hold = false): number {
    // 前進、攻擊、撤退 leave those hiding in a building where they are: only the building's
    // 全部出來 lets them out (round 7, ceo 2026-10-07), so tapping a group and ordering it on
    // does not empty the towers.
    let cmd = given;
    if ((cmd.c === "move" || cmd.c === "attack" || cmd.c === "retreat") && this.view !== null) {
      const view = this.view;
      const out = cmd.u.filter((id) => !isHiding(view.unitOrder(id)));
      if (out.length === 0 && cmd.u.length > 0) {
        this.toast("躲著的兵要從建築的「全部離開」叫出來");
        return -1;
      }
      cmd = { ...cmd, u: out };
    }
    // Its two parts below are this order already out of the towns.
    const group = this.focusing !== null ? { cmd, kept: 0 } : this.groupOrderOut(cmd);
    if (group === null) return -1;
    cmd = group.cmd;
    // 攻擊 on a gate of a town not ours (the user 2026-11-01): those that hit it go at it; the ranged
    // and the mages walk before it, fighting on the way (攻擊移動), then 攻城打到底 has them shoot
    // those on the walls by it.
    const gate = this.focusing === null && cmd.c === "attack" ? this.gateFront(cmd.target) : null;
    if (gate !== null && cmd.c === "attack" && this.view !== null) {
      const view = this.view;
      const shooters = cmd.u.filter((id) => view.unitType(id) === UnitType.Ranged || view.unitType(id) === UnitType.Mage);
      if (shooters.length > 0) {
        const hitters = cmd.u.filter((id) => !shooters.includes(id));
        this.focusing = gate;
        let seq = -1;
        try {
          if (hitters.length > 0) seq = this.command({ ...cmd, u: hitters });
          const walk = this.command({ c: "move", u: shooters, x: gate.front.x, y: gate.front.y });
          if (seq < 0) seq = walk;
        } finally {
          this.focusing = null;
        }
        this.toast(group.kept > 0 ? `${GATE_FOCUS_TEXT}；留 ${group.kept} 名守城` : GATE_FOCUS_TEXT, "ok");
        return seq;
      }
    }
    const seq = this.post(cmd, false);
    this.acknowledge(cmd, seq);
    if (group.kept > 0 && "u" in cmd && Array.isArray(cmd.u)) this.toast(`${cmd.u.length} 名出發，留 ${group.kept} 名守城`, "ok");
    // 攻城打到底 (assault.ts): another order ends a soldier's attack on a town; 攻擊 at a town not ours starts one.
    if (ASSAULT_ENDS.has(cmd.c) && "u" in cmd && Array.isArray(cmd.u)) {
      this.assaults.drop(cmd.u);
      const view = this.view;
      const town = this.focusing?.town ?? ((cmd.c === "move" || cmd.c === "attack") && view !== null ? this.assaultTown(cmd) : null);
      const focus = this.focusing?.gate ?? (cmd.c === "attack" ? (this.gateFront(cmd.target)?.gate ?? null) : null);
      if (town !== null && view !== null) this.assaults.begin(town, cmd.u.filter((id) => isSoldier(view.unitType(id))), focus);
    }
    this.controls.setWaiting(this.pending.waiting);
    // 堅守 or 取消 (stop and hold): what the next order goes by until the snapshot shows it (D-081).
    if (cmd.c === "stance") this.stances.note(cmd.u, cmd.stance, this.view?.header?.[H.tick] ?? 0);
    // 全部離開 gives up the places it kept too (D-138 B); a group's 召回 (leave naming them) leaves them (the user 2026-12-01:
    // 召回只管那一組), 沒編隊的 gives them up itself (buildingRecall).
    if (cmd.c === "leave" && cmd.u === undefined && this.callSlots.drop(cmd.building) > 0) this.toast(CALL_WAIT_TEXT.gone);
    if (cmd.c === "move" || cmd.c === "attack" || cmd.c === "retreat") {
      // The player's own 前進, 攻擊 or 撤退 ends a soldier's stay in a garrison (GDD §5); it stays
      // in its group and goes where he sent it. Below the least a town needs, he is told.
      const from = this.army.townsOf(cmd.u);
      const released = this.army.release(cmd.u);
      const short = released.length > 0 ? this.shortText(from) : null;
      if (short !== null) this.toast(short);
      const view = this.view;
      if (cmd.c === "retreat" && hold) {
        // 撤到就堅守 (D-061: 「撤到之後兵自己回頭打」), for 全軍撤退 and 退1–退4 (D-094 keeps them):
        // a retreating soldier fights no one, and once there, holding, it shoots only what comes
        // in range and does not chase. Those released from a garrison hold already.
        const soldiers = view === null ? [] : cmd.u.filter((id) => !released.includes(id) && isSoldier(view.unitType(id)) && this.stances.of(id, view.unitStance(id)) !== Stance.Hold);
        this.setStance(soldiers, Stance.Hold);
      } else {
        // 攻擊 and 移動 (D-094; 移動 is a retreat: it fights no one on the way): there, those
        // holding go 積極 (D-094: 「站著，敵人靠近就自己打」), as 進攻 always did (D-050).
        // With the stance just sent (取消, 堅守) counted, though the snapshot may not show it yet (D-081).
        const holding = view === null ? [] : cmd.u.filter((id) => !released.includes(id) && isSoldier(view.unitType(id)) && this.stances.of(id, view.unitStance(id)) === Stance.Hold);
        this.setStance([...released, ...holding], Stance.Aggressive);
      }
    }
    // 整理隊形's fallback (D-095): the way each was sent last, from where the lot stood.
    if (cmd.c === "move" || cmd.c === "retreat" || cmd.c === "attack") this.noteSent(cmd);
    // His own order sending a recruit somewhere: 自動補兵 no longer leads it to its group (GDD §10).
    this.army.playerCommand(cmd);
    // 進攻到底 (D-080): another order of his, 堅守 or 躲進去 included, ends it; an attack starts it.
    const named = (cmd as { u?: number | number[] }).u;
    if (named !== undefined && (cmd.c === "stance" || cmd.c === "garrison" || cmd.c === "post" || redirects(cmd))) this.charges.drop(Array.isArray(named) ? named : [named]);
    // 退回駐守的城 (D-138 A): his own order for them ends their way back (theirs is the last word).
    if (named !== undefined && redirects(cmd)) this.dropRetreats(Array.isArray(named) ? named : [named]);
    if (cmd.c === "attack") this.charges.start(cmd.u, cmd.target, this.targetCell(cmd.target), this.view?.header?.[H.tick] ?? 0);
    return seq;
  }

  /**
   * An order from 軍團畫面, whose group's button selects those in towns too (the user 2026-10-31):
   * 攻擊 and 移動 take them out, each town keeping the least it needs; any other order is not for
   * them. Those selected by hand go by the player's word (command, below). Null: nobody to send.
   */
  private groupOrderOut(cmd: CommandBody): { cmd: CommandBody; kept: number } | null {
    // 駐軍 itself (stationAt has left each town what it keeps).
    if (cmd.c === "guard") return { cmd, kept: 0 };
    const inTown = "u" in cmd && Array.isArray(cmd.u) && this.groupView !== null ? cmd.u.filter((id) => this.army.isGarrisoned(id)) : [];
    if (inTown.length === 0 || !("u" in cmd) || !Array.isArray(cmd.u)) return { cmd, kept: 0 };
    let stay = inTown;
    if (cmd.c === "move" || cmd.c === "attack" || cmd.c === "retreat") {
      const units = this.soldiers();
      stay = this.army.townsOf(inTown).flatMap((town) => {
        const area = this.townArea(town);
        return area === null ? [] : this.army.split(units, area, (id) => inTown.includes(id), this.garrisonMin(town)).kept;
      });
    }
    const u = cmd.u.filter((id) => !stay.includes(id));
    if (u.length > 0) return { cmd: { ...cmd, u } as CommandBody, kept: cmd.c === "move" || cmd.c === "attack" || cmd.c === "retreat" ? stay.length : 0 };
    this.toast(cmd.c === "move" || cmd.c === "attack" || cmd.c === "retreat" ? `城裡的 ${stay.length} 名都要留下守城：要帶走按「全部帶走」` : "駐守的兵留在城裡");
    return null;
  }

  /**
   * An order from a button shows at once (the user 2026-10-19: 「不然還以為沒按到」; R6-31): what it
   * will do is kept until the snapshot shows it (pending.ts), and a line with a check says what was
   * ordered; while the game is paused, that it starts on 繼續 (the simulation takes the orders in
   * the order sent on its first step after 繼續; their resources are spent then).
   */
  private acknowledge(cmd: CommandBody, seq: number): void {
    const view = this.view;
    if (view === null || seq < 0) return;
    const tick = view.header?.[H.tick] ?? 0;
    const later = this.paused;
    if (later) this.pending.hold(seq, tick);
    switch (cmd.c) {
      case "build": {
        this.pending.add({ k: "build", seq, tick, type: cmd.type, x: cmd.x, y: cmd.y });
        const name = BUILDING_NAME[cmd.type] ?? "建築";
        // With no farmers selected the simulation sends the nearest free ones, by the building's size (D-024).
        const sent = cmd.u.length > 0 ? cmd.u.length : autoBuilders(view.rules.buildings[cmd.type]?.size ?? 2);
        this.toast(later ? `已下令蓋${name}，按繼續後開工` : `已下令蓋${name}，派 ${sent} 名村民`, "ok");
        break;
      }
      case "train": {
        // Its place in the queue: those in it, those sent before, then this one.
        const o = view.buildingRow(cmd.building);
        const queued = o < 0 ? 0 : (view.curr?.snap.buildings[o + BuildingField.queueLength] ?? 0);
        const place = queued + this.pending.trains(cmd.building).length + 1;
        for (let i = 0; i < (cmd.n ?? 1); i++) this.pending.add({ k: "train", seq, tick, building: cmd.building, unit: cmd.type });
        const name = UNIT_NAME[cmd.type] ?? "兵";
        this.toast(later ? `已下令訓練${name}，按繼續後開始` : `已下令訓練${name}（排第 ${place}）`, "ok");
        break;
      }
      case "auto_train": {
        this.pending.add({ k: "auto", seq, tick, building: cmd.building, on: cmd.on });
        const o = view.buildingRow(cmd.building);
        const name = (o < 0 ? undefined : BUILDING_NAME[view.curr?.snap.buildings[o + BuildingField.type] ?? -1]) ?? "建築";
        this.toast(`已${cmd.on ? "恢復" : "暫停"}這座${name}的自動訓練${later ? "，按繼續後生效" : ""}`, "ok");
        break;
      }
      case "town_choice": {
        this.pending.add({ k: "town", seq, tick, town: cmd.town, choice: cmd.choice });
        const plunder = cmd.choice === TownChoice.Plunder;
        this.toast(plunder ? (later ? "已選搶，按繼續後開始搶" : "已選搶，部隊留下搶") : later ? "已選治理，按繼續後開始修繕" : "已選治理，開始修繕", "ok");
        break;
      }
      case "eco_ratio":
        this.pending.add({ k: "eco", seq, tick, food: cmd.food, wood: cmd.wood, gold: cmd.gold, on: cmd.on });
        this.toast(later ? "已改經濟分配，按繼續後生效" : "已改經濟分配", "ok");
        break;
    }
  }

  /** Where a unit or building is (cells, its centre), or null when it is not in the snapshot. */
  private targetCell(id: number): { x: number; y: number } | null {
    const view = this.view;
    const snap = view?.curr?.snap;
    if (view === null || snap === undefined) return null;
    const u = view.unitRow(id);
    if (u >= 0) return { x: snap.units[u + UnitField.x] / CELL, y: snap.units[u + UnitField.y] / CELL };
    const b = view.buildingRow(id);
    if (b < 0) return null;
    return view.footprintCentre(snap.buildings, b);
  }

  /**
   * 進攻到底 (D-080: 「就算有一部分已經到了，後面那些還沒到的也要聚集過來」): every snapshot, the
   * units whose attack ended (their target fell) still far from it go on to where it was. Not
   * those hiding in a building or staying in a town (留守).
   */
  private followCharges(): void {
    const view = this.view;
    const u = view?.curr?.snap.units;
    const tick = view?.header?.[H.tick];
    if (view === null || u === undefined || tick === undefined) return;
    const unit = (id: number) => {
      const o = view.unitRow(id);
      if (o < 0 || isHiding(u[o + UnitField.order]) || isPosted(u[o + UnitField.order]) || this.army.isGarrisoned(id)) return null;
      return { x: u[o + UnitField.x] / CELL, y: u[o + UnitField.y] / CELL, attacking: u[o + UnitField.order] === Order.Attack };
    };
    for (const o of this.charges.update(tick, unit, (id) => this.targetCell(id))) this.autoCommand({ c: "move", u: o.ids, x: o.x, y: o.y });
  }

  /** An order the interface gives on its own (a garrison's stance, a recruit's march or formation): a rejection is not shown to the player. */
  autoCommand(cmd: CommandBody): number {
    return this.post(cmd, true);
  }

  private post(cmd: CommandBody, auto: boolean): number {
    const seq = this.seq++;
    const withSeq = { ...cmd, seq };
    this.sent.push(auto ? { ...withSeq, auto } : withSeq);
    if (this.sent.length > 200) this.sent.shift();
    this.port.postMessage({ type: "command", cmd: withSeq });
    return seq;
  }

  private setStance(ids: number[], stance: Stance): void {
    if (ids.length === 0) return;
    this.autoCommand({ c: "stance", u: ids, stance });
    this.stances.note(ids, stance, this.view?.header?.[H.tick] ?? 0);
  }

  // --- garrisons (留守, D-026) ----------------------------------------------------------

  /**
   * Our soldiers with the simulation's own positions, for the garrison rules. Those hiding in a
   * building (round 7) are left out unless `hiding`: they are out of 全軍, 留守 and the drafts.
   * Those posted at an outpost (D-080) unless `posted`: 自動補兵's drafts count them in their groups.
   */
  private soldiers(hiding = false, posted = false): ArmyUnit[] {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined) return [];
    const out: ArmyUnit[] = [];
    for (let o = 0; o < u.length; o += UNIT_STRIDE) {
      const type = u[o + UnitField.type];
      // Those hiding in a building (round 7) are out of 全軍, 留守 and 自動補兵's drafts (ceo 2026-10-07);
      // those posted at an outpost (D-080) out of all of it too, hiding asked for or not, unless `posted`.
      const order = u[o + UnitField.order];
      if (u[o + UnitField.owner] === view.me && isSoldier(type) && (hiding || !isHiding(order)) && (posted || !isPosted(order))) out.push({ id: u[o + UnitField.id], type, x: u[o + UnitField.x], y: u[o + UnitField.y], wall: order === Order.Wall });
    }
    return out;
  }

  private townArea(town: number): TownArea | null {
    const view = this.view;
    const t = view?.knownTowns.get(town);
    if (view === null || t === undefined) return null;
    // Inside its walls (D-089), as the simulation counts a garrison.
    const c = view.castleOf(t);
    return { ...t, inside: c === null ? null : { x0: t.cellX + c.inside.x0, y0: t.cellY + c.inside.y0, x1: t.cellX + c.inside.x1, y1: t.cellY + c.inside.y1 } };
  }

  /** How many soldiers stay by default: the least a governed town needs (GDD §5: small 1, large 3). */
  garrisonNeeded(town: number): number {
    const view = this.view;
    const t = view?.curr?.snap.towns;
    const o = view?.townRow(town) ?? -1;
    const needed = t !== undefined && o >= 0 ? t[o + TownField.garrisonNeeded] : 0;
    if (needed > 0) return needed;
    return view?.knownTowns.get(town)?.size === TownSize.Large ? 3 : 1;
  }

  /** Soldiers that could still be stationed in the town right now. */
  garrisonCandidates(town: number): number {
    const area = this.townArea(town);
    return area === null ? 0 : this.army.candidates(this.soldiers(), area).length;
  }

  /**
   * Station up to n more soldiers in the town: they guard it (`guard`), and 全軍 no longer takes
   * them (they are still the groups', 出城歸隊). They leave what is
   * selected too (the user 2026-10-22:
   * 「我選駐守以後馬上把那個兵團的兵拉走 有時候還是會把原本要駐守的兵拉走」: the group selected
   * before the town fell still held them, and the next 移動 took them along); the 軍團畫面 stays
   * open. Returns how many were stationed.
   */
  stationGarrison(town: number, n: number): number[] {
    const area = this.townArea(town);
    if (area === null || n <= 0) return [];
    const ids = this.army.station(this.soldiers(), area, n);
    // Still the group's (the user 2026-10-26), but out of its alarm's base: only the fallen bring it (D-083).
    this.army.perGroup(ids).forEach((k, i) => {
      if (k > 0) this.alarms.left(i, k);
    });
    if (ids.length > 0) this.autoCommand({ c: "guard", u: ids, town });
    const view = this.view;
    if (view !== null && ids.length > 0 && view.selection.units.some((id) => ids.includes(id))) {
      view.selection = { ...view.selection, units: view.selection.units.filter((id) => !ids.includes(id)) };
    }
    return ids;
  }

  /**
   * 搶 or 治理, leaving `keep` soldiers behind. If the simulation refuses the choice, they are
   * released again. 治理 without its cost (ceo 2026-10-21): the soldiers stay all the same and the
   * town waits for it (等錢治理); 治理 starts by itself once it is there.
   */
  chooseTown(town: number, choice: TownChoice, keep: number): void {
    const cost = this.governCost(town);
    if (choice === TownChoice.Govern && cost !== null && !affords(cost, this.stock())) {
      this.stationGarrison(town, keep);
      this.startGovernWait(town, cost);
      return;
    }
    // 搶 instead: no more waiting.
    if (choice === TownChoice.Plunder) this.endGovernWait(town);
    const seq = this.command({ c: "town_choice", town, choice });
    this.army.awaitChoice(town, seq, this.stationGarrison(town, keep));
  }

  /** 治理's cost for this town, from the rules (小鎮 木 80、金 80; 大城 木 150、金 150), or null when not known. */
  governCost(town: number): Cost | null {
    const view = this.view;
    const size = view?.knownTowns.get(town)?.size;
    return size === undefined ? null : (view?.rules.towns?.[size]?.governCost ?? null);
  }

  /** What we have now (the resource bar's numbers). */
  stock(): Cost {
    const h = this.view?.header;
    return h === null || h === undefined ? { food: 0, wood: 0, gold: 0, crystal: 0 } : { food: h[H.food], wood: h[H.wood], gold: h[H.gold], crystal: h[H.crystal] };
  }

  /** What is missing for this town's 治理 (0 everywhere when it is there), or null when its cost is not known. */
  governShortfall(town: number): Cost | null {
    const cost = this.governWaits.costOf(town) ?? this.governCost(town);
    return cost === null ? null : shortfall(cost, this.stock());
  }

  /** The reserve the simulation has now (預留, D-054). */
  private reserveInEffect(): Cost {
    const h = this.view?.header;
    return h === null || h === undefined ? { food: 0, wood: 0, gold: 0, crystal: 0 } : { food: h[H.reserveFood], wood: h[H.reserveWood], gold: h[H.reserveGold], crystal: h[H.reserveCrystal] };
  }

  /** The player's own reserve (預留's dialog): while towns wait for 治理, not the raised one in effect. */
  ownReserve(): Cost {
    return this.governWaits.ownReserve(this.reserveInEffect());
  }

  /** The reserve raised while towns wait for 治理 (「木 150、金 150」), or "" while none does. */
  raisedReserveText(): string {
    return this.governWaits.raisedText();
  }

  /** 預留 → 套用: the player's own reserve; while towns wait for 治理, the raise stays on top. */
  setReserve(r: Cost): void {
    this.command({ c: "reserve", ...this.governWaits.setOwn(r) });
  }

  private sendReserve(r: Cost | null): void {
    if (r !== null) this.autoCommand({ c: "reserve", ...r });
  }

  private startGovernWait(town: number, cost: Cost): void {
    this.sendReserve(this.governWaits.start(town, cost, this.reserveInEffect()));
    this.toast(`錢不夠：先留守，還差 ${costText(shortfall(cost, this.stock()))}，夠了自動治理`);
  }

  private endGovernWait(town: number): void {
    this.sendReserve(this.governWaits.end(town));
  }

  // --- 自動訓練 by the screen (D-098) -------------------------------------------------------

  /** The unit types in an own building's queue (up to 7, 4 bits each, head first). */
  private static queueOf(b: Int32Array, o: number): number[] {
    const n = Math.min(b[o + BuildingField.queueLength], 7);
    const packed = b[o + BuildingField.queuePacked];
    return Array.from({ length: n }, (_, i) => (packed >>> (4 * i)) & 15);
  }

  /**
   * Every snapshot while the game runs: the main city's villagers up to the target and the
   * groups' missing soldiers, as `train` orders. The simulation's own 自動訓練 is off for the
   * person from the start (init.autoTrain); a game kept from before it, building by building.
   */
  private tickAutoArmy(): void {
    const view = this.view;
    const snap = view?.curr?.snap;
    const h = view?.header;
    if (view === null || snap === undefined || h === null || h === undefined || this.options.watch || !this.autoArmyOn) return;
    const tick = h[H.tick];
    const b = snap.buildings;
    const u = snap.units;
    // Taken by now: the queue in the snapshot has it, or its building trained someone (refused ones
    // go with their `rejected`). A train is sent only to an empty queue, so one that shows in its
    // building's queue is taken: counted there, not twice (that made a full population for a
    // snapshot and a false 人口滿了: CI run 39659340330). Until then it is on its way (stillSent).
    const queuedAt = new Set<number>();
    for (let o = 0; o < b.length; o += BUILDING_STRIDE) if (b[o + BuildingField.owner] === view.me && b[o + BuildingField.queueLength] > 0) queuedAt.add(b[o + BuildingField.id]);
    this.autoSent = stillSent(this.autoSent, tick, queuedAt, this.trainedAt);
    this.trainedAt.clear();
    const queued: Record<number, number> = {};
    const add = (t: number) => {
      queued[t] = (queued[t] ?? 0) + 1;
    };
    const inFlight = (id: number) => this.autoSent.some((t) => t.building === id) || this.pending.trains(id).length > 0;
    const sites: Site[] = [];
    const cities: number[] = [];
    for (let o = 0; o < b.length; o += BUILDING_STRIDE) {
      if (b[o + BuildingField.owner] !== view.me) continue;
      const id = b[o + BuildingField.id];
      const type = b[o + BuildingField.type];
      if (this.offEachBuilding && (b[o + BuildingField.flags] & BuildingFlag.AutoTrain) !== 0 && tick - (this.autoOff.get(id) ?? Number.NEGATIVE_INFINITY) >= 40) {
        this.autoOff.set(id, tick);
        this.autoCommand({ c: "auto_train", building: id, on: false });
      }
      for (const t of Game.queueOf(b, o)) add(t);
      for (const t of this.pending.trains(id)) add(t);
      const trains = view.rules.buildings[type]?.trains[0];
      const finished = b[o + BuildingField.progress] >= 1000 && b[o + BuildingField.hp] > 0;
      const free = finished && b[o + BuildingField.queueLength] === 0 && !inFlight(id);
      if (type === BuildingType.MainCity) {
        if (free) cities.push(id);
      } else if (autoTrainBuildings(view.rules).includes(type) && trains !== undefined) {
        sites.push({ id, trains, free: free && !this.autoArmy.paused.has(id) });
      }
    }
    for (const t of this.autoSent) add(t.unit);
    let farmers = 0;
    for (let o = 0; o < u.length; o += UNIT_STRIDE) if (u[o + UnitField.owner] === view.me && u[o + UnitField.type] === UnitType.Farmer) farmers++;
    const queuedAll = Object.values(queued).reduce((n, k) => n + k, 0);
    const budget = {
      have: this.stock(),
      reserve: this.reserveInEffect(),
      room: h[H.populationCap] - h[H.population] - queuedAll,
      mageRoom: h[H.mageCap] - h[H.mages] - (queued[UnitType.Mage] ?? 0),
    };
    const cost = (t: number) => view.rules.units[t]?.cost ?? { food: 0, wood: 0, gold: 0, crystal: 0 };
    const send = (building: number, unit: number) => {
      const seq = this.autoCommand({ c: "train", building, type: unit as UnitType, n: 1 });
      this.autoSent.push({ seq, tick, building, unit });
      const c = cost(unit);
      budget.have = { food: budget.have.food - c.food, wood: budget.have.wood - c.wood, gold: budget.have.gold - c.gold, crystal: budget.have.crystal - c.crystal };
      budget.room--;
    };
    const paused = h[H.paused] === 1;
    // A house first (自動蓋民居): nothing trains while the population is full.
    if (!paused) this.tickAutoHouse(view, tick, budget);
    // The main city's villagers first (one at a time in each city), then the groups' soldiers.
    const missingVillagers = villagersMissing(this.autoArmy.villagerTarget, farmers, queued[UnitType.Farmer] ?? 0);
    let villagerBlock: Block | null = null;
    if (!this.autoArmy.villagersPaused && missingVillagers > 0) {
      let left = missingVillagers;
      for (const city of cities) {
        if (left <= 0 || paused) break;
        if (budget.room <= 0) villagerBlock = "population";
        else if (!affordsAbove(cost(UnitType.Farmer), budget.have, budget.reserve)) villagerBlock = "money";
        else {
          send(city, UnitType.Farmer);
          left--;
        }
      }
      if (cities.length === 0 && budget.room <= 0) villagerBlock = "population";
    }
    this.villagersSeen = { living: farmers, queued: queued[UnitType.Farmer] ?? 0, block: villagerBlock };
    const groups: GroupNeed[] = this.army.groups.map((g) => {
      const have: Record<number, number> = {};
      for (const id of g.ids) {
        if (view.unitRow(id) < 0) continue;
        const t = view.unitType(id);
        have[t] = (have[t] ?? 0) + 1;
      }
      return { refill: g.refill, want: g.want, have };
    });
    let groupNeed = armyNeed(groups, queued);
    // 自動擴編 (D-141): every group full and much more than the reserve: one more for a group with it on, in its mix.
    this.growOn = this.army.groups.some((g) => g.grow && g.refill);
    this.autoArmyTick = tick;
    const grown = paused ? { block: null } : pickGrowth(groupNeed, this.army.groups.map((g) => ({ grow: g.grow, refill: g.refill, want: g.want, base: g.growBase ?? g.want })), sites, cost, budget);
    if ("group" in grown) {
      this.regroup(this.army.grow(grown.group, grown.type, (id) => (view.unitRow(id) >= 0 ? view.unitType(id) : null)));
      groups[grown.group].want = this.army.groups[grown.group].want;
      groupNeed = armyNeed(groups, queued);
      this.grewAt = tick;
      this.growBlock = null;
    } else this.growBlock = grown.block;
    // ＋遠程／＋法師 with nobody near (D-138 B): one more of that type for each place a building keeps.
    const lost = this.callSlots.prune((id) => {
      const o = view.buildingRow(id);
      return o >= 0 && b[o + BuildingField.owner] === view.me && b[o + BuildingField.hp] > 0;
    });
    if (lost.length > 0) this.toast(CALL_WAIT_TEXT.gone);
    const need = withCalls(groupNeed, armyNeed(groups, {}).missing, this.callSlots.wanted(), queued);
    const picked = pickTrains(need, paused ? [] : sites, cost, budget);
    for (const t of picked.trains) send(t.building, t.type);
    this.armyNeedSeen = groupNeed;
    this.armyBlocked = picked.blocked;
    this.autoPopulationFull = villagerBlock === "population" || [...picked.blocked.values()].includes("population");
    this.populationAtCeiling = h[H.populationCap] >= h[H.populationCeiling];
  }

  /**
   * 自動蓋民居 (the user 2026-10-25): a house when the room left is one house's or less, none of
   * ours is being built, the cap is below its ceiling, no enemy soldier is at home and its wood is
   * there (the reserve not kept back from it). The gathering villager nearest the main city not
   * sent by hand builds it; once it stands the simulation leaves the villager idle for the economy, as after
   * any house. An auto command, so in the game's log like 自動訓練's trains.
   */
  private tickAutoHouse(view: GameView, tick: number, budget: { have: Cost; room: number }): void {
    const snap = view.curr?.snap;
    const h = view.header;
    const info = view.rules.buildings[BuildingType.House];
    if (snap === undefined || h === null || info === undefined) return;
    const b = snap.buildings;
    const u = snap.units;
    let city: Footprint | null = null;
    let unfinished = false;
    let sentShows = false;
    for (let o = 0; o < b.length; o += BUILDING_STRIDE) {
      if (b[o + BuildingField.owner] !== view.me || b[o + BuildingField.hp] <= 0) continue;
      const type = b[o + BuildingField.type];
      if (type === BuildingType.House && b[o + BuildingField.progress] < 1000) unfinished = true;
      if (type === BuildingType.House && this.houseSent?.spot === b[o + BuildingField.cellY] * view.map.size + b[o + BuildingField.cellX]) sentShows = true;
      if (type === BuildingType.MainCity && city === null && b[o + BuildingField.progress] >= 1000) city = view.footprint(b, o);
    }
    // The house sent shows (or was refused, or never came): the snapshot decides again. Not by the
    // next step: a page behind its snapshots sees the simulation take an order tens of steps late.
    if (this.houseSent !== null && (sentShows || tick > this.houseSent.tick + HOUSE_SENT_TICKS)) this.houseSent = null;
    let enemyNear = false;
    for (let o = 0; city !== null && o < u.length; o += UNIT_STRIDE) {
      const owner = u[o + UnitField.owner];
      if (owner === view.me || owner === NEUTRAL || owner === NO_OWNER || u[o + UnitField.type] === UnitType.Farmer) continue;
      if (nearFootprint(city, u[o + UnitField.x] / CELL, u[o + UnitField.y] / CELL, HOME_CELLS)) enemyNear = true;
    }
    let block = houseBlock({
      on: this.autoArmy.autoHouse,
      room: budget.room,
      houseCap: info.populationCap,
      cap: h[H.populationCap],
      ceiling: h[H.populationCeiling],
      unfinished: unfinished || this.houseSent !== null,
      enemyNear,
      have: budget.have,
      cost: info.cost,
    });
    if (block === null && (city === null || view.placement === null)) block = "spot";
    if (block !== null || city === null || view.placement === null) {
      this.autoHouseBlock = block;
      return;
    }
    // Gathering and not sent there by hand.
    const handPicked = new Set<number>();
    for (let o = 0; o < u.length; o += UNIT_STRIDE) if ((u[o + UnitField.flags] & UnitFlag.HandPicked) !== 0) handPicked.add(u[o + UnitField.id]);
    const gatherers: Gatherer[] = this.villagers().filter((v) => v.gathers !== null && !v.idle && !handPicked.has(v.id));
    const builder = pickBuilder(gatherers, city);
    const towns: TownGround[] = [];
    for (const town of view.knownTowns.values()) towns.push(view.castleBox(town) ?? { cx: town.cellX + 0.5, cy: town.cellY + 0.5, r: town.radius });
    const buildings: Footprint[] = [];
    for (let o = 0; o < b.length; o += BUILDING_STRIDE) buildings.push(view.footprint(b, o));
    const spot = builder === null ? null : houseSpot({ grid: view.placement, buildings, towns, node: (c) => view.nodeAt[c] >= 0, skip: this.houseSkip }, city, info.size, { x: view.map.size / 2, y: view.map.size / 2 });
    this.autoHouseBlock = builder === null ? "farmer" : spot === null ? "spot" : null;
    if (builder === null || spot === null) return;
    const seq = this.autoCommand({ c: "build", u: [builder], type: BuildingType.House, x: spot.x, y: spot.y });
    this.houseSent = { seq, tick, spot: spot.y * view.map.size + spot.x };
    const c = info.cost;
    budget.have = { food: budget.have.food - c.food, wood: budget.have.wood - c.wood, gold: budget.have.gold - c.gold, crystal: budget.have.crystal - c.crystal };
    if (!this.houseTold) {
      this.houseTold = true;
      this.toast(AUTO_HOUSE_TEXT, "ok");
    }
  }

  autoHouseOn(): boolean {
    return this.autoArmy.autoHouse;
  }

  toggleAutoHouse(): void {
    this.autoArmy.autoHouse = !this.autoArmy.autoHouse;
    this.toast(`已${this.autoArmy.autoHouse ? "開啟" : "關閉"}自動蓋民居`, "ok");
  }

  /**
   * The town not ours an 攻擊 goes at, or null: an attack-move into its walls (or by them), or an
   * attack on what is in it or on its walls (its gate, militia, tower, soldiers).
   */
  private assaultTown(cmd: Extract<CommandBody, { c: "move" } | { c: "attack" }>): number | null {
    const view = this.view;
    const snap = view?.curr?.snap;
    if (view === null || snap === undefined) return null;
    let at: { x: number; y: number } | null = null;
    let margin = 0;
    if (cmd.c === "move") {
      at = { x: cmd.x, y: cmd.y };
      margin = 2;
    } else {
      const uo = view.unitRow(cmd.target);
      const bo = view.buildingRow(cmd.target);
      if (uo >= 0 && snap.units[uo + UnitField.owner] !== view.me) at = { x: Math.floor(snap.units[uo + UnitField.x] / CELL), y: Math.floor(snap.units[uo + UnitField.y] / CELL) };
      else if (uo < 0 && bo >= 0 && snap.buildings[bo + BuildingField.owner] !== view.me) at = { x: snap.buildings[bo + BuildingField.cellX], y: snap.buildings[bo + BuildingField.cellY] };
    }
    if (at === null) return null;
    const t = snap.towns;
    for (const town of view.knownTowns.values()) {
      const box = view.castleBox(town);
      const hit =
        box !== null
          ? at.x >= box.x0 - margin && at.x <= box.x1 + margin && at.y >= box.y0 - margin && at.y <= box.y1 + margin
          : (at.x - town.cellX) ** 2 + (at.y - town.cellY) ** 2 <= (town.radius + margin) ** 2;
      if (!hit) continue;
      const row = view.townRow(town.id);
      return row >= 0 && t[row + TownField.owner] === view.me ? null : town.id;
    }
    return null;
  }

  /**
   * Every snapshot (攻城打到底): a town's attackers standing with no order are sent at its nearest
   * defender (assault.ts); a town taken, in ruins, or ours ends its attack.
   */
  private tickAssaults(): void {
    const view = this.view;
    const snap = view?.curr?.snap;
    const h = view?.header;
    if (view === null || snap === undefined || h === null || h === undefined || this.options.watch || h[H.paused] === 1) return;
    const tick = h[H.tick];
    this.assaults.prune((id) => view.unitRow(id) >= 0);
    for (const { town, ids } of this.assaults.list()) {
      const row = view.townRow(town);
      if (row >= 0 && (snap.towns[row + TownField.owner] === view.me || snap.towns[row + TownField.state] === TownState.Ruins)) {
        this.assaults.end(town);
        continue;
      }
      const late = this.joinAssault(town, ids);
      if (!this.assaults.due(town, tick, (id) => view.unitRow(id) >= 0 && view.unitOrder(id) !== Order.None)) continue;
      const scene = this.assaultScene(town, [...ids, ...late]);
      if (scene === null) continue;
      const orders = assaultOrders(scene);
      if (orders.length > 0) this.lastAssault = { tick, town, scene, orders };
      for (const o of orders) this.assaults.sentNow(town, this.autoCommand(o), tick, o.u);
    }
  }

  /**
   * The rest of the groups attacking `town` (assault.ts): those standing by it with no order and
   * not holding join the attack, no longer led to the group (it would call them back). Returns them.
   */
  private joinAssault(town: number, ids: readonly number[]): number[] {
    const view = this.view;
    const spot = view?.knownTowns.get(town);
    const u = view?.curr?.snap.units;
    if (view === null || spot === undefined || u === undefined) return [];
    const reach = spot.radius + ASSAULT_JOIN_CELLS;
    const near = (o: number): boolean => Math.max(Math.abs(Math.floor(u[o + UnitField.x] / CELL) - spot.cellX), Math.abs(Math.floor(u[o + UnitField.y] / CELL) - spot.cellY)) <= reach;
    const late = this.army.groups
      .flatMap((g, i) => (g.ids.some((id) => ids.includes(id)) ? this.army.marching(i) : []))
      .filter((id) => {
        const o = view.unitRow(id);
        return o >= 0 && isSoldier(view.unitType(id)) && u[o + UnitField.order] === Order.None && this.stances.of(id, view.unitStance(id)) !== Stance.Hold && near(o);
      });
    const joined = this.assaults.join(town, late);
    this.army.playerOrdered(joined);
    return joined;
  }

  /**
   * A gate standing in a town not ours (攻擊 on it, assault.ts): its town and the cell before it
   * outside, two cells out from its middle; null for anything else.
   */
  private gateFront(id: number): { gate: number; town: number; front: { x: number; y: number } } | null {
    const view = this.view;
    const b = view?.curr?.snap.buildings;
    const o = view === null || view === undefined ? -1 : view.buildingRow(id);
    if (view === null || view === undefined || b === undefined || o < 0 || b[o + BuildingField.type] !== BuildingType.Gate || b[o + BuildingField.owner] === view.me) return null;
    const town = view.gateTown(b, o);
    const castle = town === null ? null : view.castleOf(town);
    const t = view.curr?.snap.towns;
    const row = town === null ? -1 : view.townRow(town.id);
    if (town === null || castle === null || (row >= 0 && t !== undefined && t[row + TownField.owner] === view.me)) return null;
    const x0 = b[o + BuildingField.cellX] - town.cellX;
    const y0 = b[o + BuildingField.cellY] - town.cellY;
    const opening = (castle.gates ?? []).find((cells) => cells.length > 0 && Math.min(...cells.map(([x]) => x)) === x0 && Math.min(...cells.map(([, y]) => y)) === y0);
    const mid = opening?.[Math.floor(opening.length / 2)];
    const k = mid === undefined ? -1 : castle.gate.findIndex(([x, y]) => x === mid[0] && y === mid[1]);
    const out = k < 0 ? undefined : castle.outside[k];
    if (mid === undefined || out === undefined) return null;
    const n = view.map.size;
    const clamp = (v: number) => Math.max(0, Math.min(n - 1, v));
    return { gate: id, town: town.id, front: { x: clamp(town.cellX + out[0] + 2 * (out[0] - mid[0])), y: clamp(town.cellY + out[1] + 2 * (out[1] - mid[1])) } };
  }

  /** What town `town` under attack by `ids` shows now (assault.ts). */
  private assaultScene(town: number, ids: readonly number[]): AssaultScene | null {
    const view = this.view;
    const snap = view?.curr?.snap;
    const spot = view?.knownTowns.get(town);
    const area = this.townArea(town);
    if (view === null || snap === undefined || spot === undefined || area === null) return null;
    const box = view.castleBox(spot);
    const inBox = (x: number, y: number) => (box !== null ? x >= box.x0 && x <= box.x1 && y >= box.y0 && y <= box.y1 : (x - spot.cellX) ** 2 + (y - spot.cellY) ** 2 <= spot.radius ** 2);
    const inner = area.inside;
    const inside = (x: number, y: number) => (inner !== null && inner !== undefined ? x >= inner.x0 && x <= inner.x1 && y >= inner.y0 && y <= inner.y1 : inBox(x, y));
    const u = snap.units;
    const attackers: Attacker[] = [];
    for (const id of ids) {
      const o = view.unitRow(id);
      if (o < 0 || u[o + UnitField.action] === Action.Garrisoned) continue;
      const x = Math.floor(u[o + UnitField.x] / CELL);
      const y = Math.floor(u[o + UnitField.y] / CELL);
      const type = u[o + UnitField.type];
      // Fighting by itself (no order, hitting someone in reach: a ranged one before the gate at those on the walls) is left to it.
      const idle = u[o + UnitField.order] === Order.None && u[o + UnitField.action] !== Action.Attack;
      attackers.push({ id, x, y, idle, inside: inside(x, y), shoots: type === UnitType.Ranged || type === UnitType.Mage });
    }
    const defenders: Target[] = [];
    const wall: WallTarget[] = [];
    for (let o = 0; o < u.length; o += UNIT_STRIDE) {
      const owner = u[o + UnitField.owner];
      if (owner === view.me || owner === NO_OWNER || u[o + UnitField.type] === UnitType.Farmer || u[o + UnitField.action] === Action.Garrisoned) continue;
      const x = Math.floor(u[o + UnitField.x] / CELL);
      const y = Math.floor(u[o + UnitField.y] / CELL);
      if (!inBox(x, y)) continue;
      defenders.push({ id: u[o + UnitField.id], x, y });
      // Up on the walls; shooting one of ours (its target in our rows).
      if ((u[o + UnitField.flags] & UnitFlag.OnWall) !== 0) {
        const hit = u[o + UnitField.attackTarget];
        const r = hit >= 0 ? view.unitRow(hit) : -1;
        wall.push({ id: u[o + UnitField.id], x, y, shooting: r >= 0 && u[r + UnitField.owner] === view.me });
      }
    }
    const b = snap.buildings;
    const gates: Target[] = [];
    const standing = new Set<number>();
    const size = view.map.size;
    for (let o = 0; o < b.length; o += BUILDING_STRIDE) {
      const type = b[o + BuildingField.type];
      if ((type !== BuildingType.Gate && type !== BuildingType.Keep) || b[o + BuildingField.owner] === view.me || b[o + BuildingField.hp] <= 0) continue;
      if ((b[o + BuildingField.flags] & BuildingFlag.Remembered) !== 0) continue;
      const f = view.footprint(b, o);
      if (!inBox(f.x, f.y)) continue;
      const t = { id: b[o + BuildingField.id], x: f.x + f.w / 2, y: f.y + f.h / 2 };
      if (type === BuildingType.Keep) defenders.push(t);
      else {
        gates.push(t);
        for (let y = f.y; y < f.y + f.h; y++) for (let x = f.x; x < f.x + f.w; x++) standing.add(y * size + x);
      }
    }
    // A gate broken: an opening we see with no gate in it (one out of sight counts as standing).
    const fog = view.fog;
    const openings = (view.castleOf(spot)?.gates ?? []).flatMap((cells) => {
      const c = cells[0];
      if (c === undefined) return [];
      const i = (spot.cellY + c[1]) * size + spot.cellX + c[0];
      return [{ x: spot.cellX + c[0], y: spot.cellY + c[1], visible: fog !== null && fog[i] === Fog.Visible, standing: standing.has(i) }];
    });
    const open = openings.some((g) => g.visible && !g.standing);
    // The gate tapped, while it stands and we see it.
    const tapped = this.assaults.focusOf(town);
    const focus = tapped === null ? null : (gates.find((g) => g.id === tapped) ?? null);
    return { attackers, defenders, gates, open, centre: { x: spot.cellX + 0.5, y: spot.cellY + 0.5 }, focus, wall, openings };
  }

  /** 自動訓練 paused for this building (D-098: the screen's own, kept in the save). */
  autoPaused(building: number): boolean {
    return this.autoArmy.paused.has(building);
  }

  toggleAutoPaused(building: number): void {
    const now = this.autoArmy.togglePaused(building);
    const o = this.view?.buildingRow(building) ?? -1;
    const name = (o < 0 ? undefined : BUILDING_NAME[this.view?.curr?.snap.buildings[o + BuildingField.type] ?? -1]) ?? "建築";
    this.toast(`已${now ? "暫停" : "恢復"}這座${name}的自動訓練`, "ok");
  }

  /**
   * What a barracks, range, mage hall or stable of ours does about 自動訓練 (D-098), in the
   * player's words: 「補軍團缺的：槍 3、遠 2」, 「軍團都滿，不訓練」, 「還沒設軍團，不會自動訓練」.
   */
  trainingLine(building: number): string {
    if (this.autoArmy.paused.has(building)) return "自動訓練暫停";
    const need = this.armyNeedSeen;
    if (need.reason === "none") return "還沒設軍團，不會自動訓練";
    if (need.reason === "off") return "軍團都關了自動補兵，不會自動訓練";
    // 自動擴編 (D-141): why it trains, or why not (money: a building free and too little; none: still training the last).
    if (need.reason === "full" && this.growOn) {
      if (this.growBlock === "population") return `軍團都滿，不擴編：${this.populationAtCeiling ? POPULATION_CEILING_TEXT : "人口滿了"}`;
      if (this.growBlock === "money") return `軍團都滿；資源沒多到預留以上各 ${GROW_MARGIN}，不擴編`;
      return "資源多，自動擴編中";
    }
    if (need.reason === "full") return "軍團都滿，不訓練";
    const view = this.view;
    const o = view?.buildingRow(building) ?? -1;
    const type = o < 0 ? undefined : view?.curr?.snap.buildings[o + BuildingField.type];
    const trains = type === undefined ? undefined : view?.rules.buildings[type]?.trains[0];
    const block = trains === undefined ? undefined : this.armyBlocked.get(trains);
    const full = this.populationAtCeiling ? `（${POPULATION_CEILING_TEXT}）` : "（人口滿了：蓋民居）";
    const why = block === "population" ? full : block === "money" ? "（錢不夠：只用預留以上的）" : block === "mages" ? "（法師已到上限）" : "";
    return `${this.grewAt === this.autoArmyTick ? "資源多，自動擴編：" : "補軍團缺的："}${missingText(need.missing)}${why}`;
  }

  /** The main city's villagers (D-098): 「村民 32／40，訓練中」. */
  villagerLine(): string {
    const a = this.autoArmy;
    const v = this.villagersSeen;
    if (a.villagersPaused) return `村民 ${v.living}／${a.villagerTarget}，自動訓練暫停`;
    if (villagersMissing(a.villagerTarget, v.living, v.queued) === 0) return `村民 ${v.living}／${a.villagerTarget}${v.queued > 0 ? "，訓練中" : "，夠了"}`;
    const full = this.populationAtCeiling ? `，${POPULATION_CEILING_TEXT}` : "，人口滿了：蓋民居";
    const why = v.block === "population" ? full : v.block === "money" ? "，錢不夠：只用預留以上的" : "，訓練中";
    return `村民 ${v.living}／${a.villagerTarget}${why}`;
  }

  stepVillagerTarget(by: number): void {
    this.autoArmy.stepTarget(by);
  }

  toggleVillagers(): void {
    this.autoArmy.villagersPaused = !this.autoArmy.villagersPaused;
    this.toast(`已${this.autoArmy.villagersPaused ? "暫停" : "恢復"}主城自動訓練村民`, "ok");
  }

  /** 取消 on the town's panel: no more waiting; the 留守 soldiers stay (the town still waits for a choice). */
  cancelGovernWait(town: number): void {
    if (!this.governWaits.has(town)) return;
    this.endGovernWait(town);
    this.toast("已取消等錢治理，留守的兵照樣守著");
  }

  /**
   * Every snapshot: a waiting town still ours and waiting for a choice gets its 治理 once the cost
   * is there; one where 治理 has started, or no longer ours or waiting, is let go.
   */
  private tickGovernWaits(): void {
    const view = this.view;
    const t = view?.curr?.snap.towns;
    if (view === null || t === undefined || this.governWaits.size === 0) return;
    const tick = view.header?.[H.tick] ?? 0;
    const have = this.stock();
    for (const town of this.governWaits.list()) {
      const o = view.townRow(town);
      if (o < 0) continue;
      const ours = t[o + TownField.owner] === view.me;
      const state = t[o + TownField.state];
      if (ours && state === TownState.AwaitingChoice) {
        if (this.governWaits.due(town, have, tick)) this.governWaits.sent(town, this.autoCommand({ c: "town_choice", town, choice: TownChoice.Govern }));
        continue;
      }
      const started = ours && state === TownState.Repairing && this.governWaits.isSent(town);
      this.endGovernWait(town);
      if (started) this.toast(`開始治理${view.knownTowns.get(town)?.size === TownSize.Large ? "大城" : "小鎮"}`, "ok");
    }
  }

  /** Our villagers, with what each gathers now (派村民, D-061). Those hiding in a building are left out. */
  private villagers(): Villager[] {
    const view = this.view;
    const u = view?.curr?.snap.units;
    const b = view?.curr?.snap.buildings;
    if (view === null || u === undefined || b === undefined) return [];
    const out: Villager[] = [];
    for (let o = 0; o < u.length; o += UNIT_STRIDE) {
      if (u[o + UnitField.owner] !== view.me || u[o + UnitField.type] !== UnitType.Farmer || u[o + UnitField.action] === Action.Garrisoned) continue;
      const x = u[o + UnitField.x] / CELL;
      const y = u[o + UnitField.y] / CELL;
      const order = u[o + UnitField.order];
      const t = u[o + UnitField.orderTarget];
      let gathers: Resource | null = null;
      let node: number | null = null;
      if (order === Order.Gather) {
        // The target is a node, or a farm of ours (ids of nodes and of buildings can be the
        // same number): the one nearer the villager.
        const row = view.nodes.get(t);
        const bo = view.buildingRow(t);
        const farm = bo >= 0 && b[bo + BuildingField.owner] === view.me && b[bo + BuildingField.type] === BuildingType.Farm;
        const toNode = row === undefined ? Infinity : Math.hypot(x - (row[NodeField.cellX] + 0.5), y - (row[NodeField.cellY] + 0.5));
        const toFarm = farm ? Math.hypot(x - (b[bo + BuildingField.cellX] + 1.5), y - (b[bo + BuildingField.cellY] + 1.5)) : Infinity;
        if (row !== undefined && toNode <= toFarm) {
          node = t;
          gathers = NODE_RESOURCE[row[NodeField.kind]] ?? null;
        } else if (farm) {
          gathers = Resource.Food;
        }
      }
      const idle = order === Order.None || (u[o + UnitField.flags] & UnitFlag.IdleFarmer) !== 0;
      out.push({ id: u[o + UnitField.id], x, y, gathers, node, idle });
    }
    return out;
  }

  /**
   * 點存放建築派村民 (D-066): our villagers as the depot panel needs them. Those hiding in a
   * building (全體回城) are left out.
   */
  private workers(): Worker[] {
    const view = this.view;
    const u = view?.curr?.snap.units;
    const b = view?.curr?.snap.buildings;
    if (view === null || u === undefined || b === undefined) return [];
    const out: Worker[] = [];
    for (let o = 0; o < u.length; o += UNIT_STRIDE) {
      if (u[o + UnitField.owner] !== view.me || u[o + UnitField.type] !== UnitType.Farmer || u[o + UnitField.action] === Action.Garrisoned) continue;
      const x = u[o + UnitField.x] / CELL;
      const y = u[o + UnitField.y] / CELL;
      const order = u[o + UnitField.order];
      const t = u[o + UnitField.orderTarget];
      let gathers: Resource | null = null;
      let at: { x: number; y: number } | null = null;
      if (order === Order.Gather) {
        // A node, or a farm of ours (ids of nodes and of buildings can be the same number): the one nearer the villager, as villagers() does.
        const row = view.nodes.get(t);
        const bo = view.buildingRow(t);
        const farm = bo >= 0 && b[bo + BuildingField.owner] === view.me && b[bo + BuildingField.type] === BuildingType.Farm;
        const node = row === undefined ? null : { x: row[NodeField.cellX] + 0.5, y: row[NodeField.cellY] + 0.5 };
        const field = farm ? { x: b[bo + BuildingField.cellX] + 1.5, y: b[bo + BuildingField.cellY] + 1.5 } : null;
        const dist = (p: { x: number; y: number } | null) => (p === null ? Infinity : Math.hypot(x - p.x, y - p.y));
        if (row !== undefined && dist(node) <= dist(field)) {
          gathers = NODE_RESOURCE[row[NodeField.kind]] ?? null;
          at = node;
        } else if (farm) {
          gathers = Resource.Food;
          at = field;
        }
      }
      const idle = order === Order.None || (u[o + UnitField.flags] & UnitFlag.IdleFarmer) !== 0;
      const busy = order === Order.Build || order === Order.Repair;
      out.push({ id: u[o + UnitField.id], x, y, gathers, at, idle, busy });
    }
    return out;
  }

  /** Our finished buildings that take food, wood or gold (D-066). */
  private depots(): Depot[] {
    const view = this.view;
    const b = view?.curr?.snap.buildings;
    if (view === null || b === undefined) return [];
    const out: Depot[] = [];
    for (let o = 0; o < b.length; o += BUILDING_STRIDE) {
      if (b[o + BuildingField.owner] !== view.me || b[o + BuildingField.progress] < 1000) continue;
      const info = view.rules.buildings[b[o + BuildingField.type]];
      if (info === undefined || !info.accepts.some((r) => DEPOT_RESOURCES.includes(r))) continue;
      out.push({ id: b[o + BuildingField.id], cx: b[o + BuildingField.cellX], cy: b[o + BuildingField.cellY], size: info.size, accepts: info.accepts });
    }
    return out;
  }

  /** The resources a depot panel shows for this building of ours (none for others, nor for the main city, D-070). */
  depotResources(building: number): Resource[] {
    const view = this.view;
    const d = this.depots().find((v) => v.id === building);
    const o = view?.buildingRow(building) ?? -1;
    const b = view?.curr?.snap.buildings;
    if (view === null || d === undefined || o < 0 || b === undefined) return [];
    return panelResources(b[o + BuildingField.type], d.accepts);
  }

  /** How many of our villagers bring `resource` back to this building (D-066). */
  depotWorkers(building: number, resource: Resource): number {
    return workersAt(this.workers(), this.depots(), building, resource).length;
  }

  /** Which (the test page's 走一遍: whom 少派 took, who came meanwhile). */
  depotWorkerIds(building: number, resource: Resource): number[] {
    return workersAt(this.workers(), this.depots(), building, resource).map((w) => w.id);
  }

  /** ＋遠程／＋法師 (D-080): our soldiers on their way to hide in this building, not inside yet. */
  hidingComing(building: number): number {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined) return 0;
    let n = 0;
    for (let o = 0; o < u.length; o += UNIT_STRIDE) {
      if (u[o + UnitField.owner] === view.me && isHiding(u[o + UnitField.order]) && u[o + UnitField.orderTarget] === building && u[o + UnitField.action] !== Action.Garrisoned) n++;
    }
    return n;
  }

  /**
   * ＋遠程／＋法師 (D-080: 「箭塔應該是可以點擊然後把弓箭手或是法師放進去」): one soldier of this
   * type called in to hide in this building of ours, by the player's own `garrison` order
   * (garrison.ts says whom); on an outpost, ＋槍兵 posts one (`post`). The message says why nobody
   * came when nobody does.
   */
  callToHide(building: number, type: number): void {
    const view = this.view;
    const snap = view?.curr?.snap;
    const o = view?.buildingRow(building) ?? -1;
    if (view === null || snap === undefined || o < 0) return;
    const b = snap.buildings;
    const kind = b[o + BuildingField.type];
    const holds = holdsOf(view.rules, kind);
    const name = BUILDING_NAME[kind] ?? "建築";
    // 哨所 (D-080): spearmen posted there, those on their way included (`posted`).
    const outpost = kind === BuildingType.Outpost;
    const room = outpost ? outpostSlots(view.rules) : holds;
    const taken = outpost ? b[o + BuildingField.posted] : b[o + BuildingField.soldiers] + this.hidingComing(building);
    if (taken + (outpost ? 0 : this.callSlots.count(building)) >= room) {
      this.depotSay(building, callFullText(name, room));
      return;
    }
    const u = snap.units;
    const units: Callable[] = [];
    for (let p = 0; p < u.length; p += UNIT_STRIDE) {
      if (u[p + UnitField.owner] !== view.me) continue;
      const id = u[p + UnitField.id];
      const order = u[p + UnitField.order];
      units.push({ id, type: u[p + UnitField.type], x: u[p + UnitField.x] / CELL, y: u[p + UnitField.y] / CELL, idle: order === Order.None, hiding: isHiding(order) || isPosted(order), stationed: this.army.isGarrisoned(id) });
    }
    const size = view.rules.buildings[kind]?.size ?? 1;
    const id = pickToHide(units, type, { cx: b[o + BuildingField.cellX], cy: b[o + BuildingField.cellY], size });
    if (id === null) {
      if (outpost) {
        this.depotSay(building, callNoneText(UNIT_NAME[type] ?? "兵"));
        return;
      }
      // D-138 B: nobody near, a place kept; 自動訓練 trains one more where that type is trained, and it walks in.
      const unit = CALL_WORD[type] ?? UNIT_NAME[type] ?? "兵";
      let where: number | null = null;
      for (let k = 0; k < b.length; k += BUILDING_STRIDE) {
        const t = b[k + BuildingField.type];
        if (b[k + BuildingField.owner] === view.me && b[k + BuildingField.progress] >= 1000 && b[k + BuildingField.hp] > 0 && view.rules.buildings[t]?.trains.includes(type as UnitType) === true) where = t;
      }
      const maker = BUILDING_NAME[CALL_MAKER[type] ?? -1] ?? "訓練的建築";
      if (where === null) {
        this.depotSay(building, CALL_WAIT_TEXT.none(maker, unit));
        return;
      }
      this.callSlots.add(building, type);
      this.depotSay(building, CALL_WAIT_TEXT.kept(maker, unit));
      return;
    }
    if (kind === BuildingType.Outpost) {
      this.command({ c: "post", u: [id], building });
      this.depotSay(building, "叫 1 名槍兵來駐守");
      return;
    }
    this.command({ c: "garrison", u: [id], building });
    this.depotSay(building, `叫 1 名${UNIT_NAME[type] ?? "兵"}躲進${name}`);
  }

  /** The places this building keeps for new soldiers (D-138 B): 「等新兵：遠程 1」, or "" with none. */
  callWaiting(building: number): string {
    const parts = garrisonTypes(this.view?.rules).map((t) => [t, this.callSlots.count(building, t)] as const).filter(([, n]) => n > 0);
    return parts.length === 0 ? "" : `等新兵：${parts.map(([t, n]) => `${CALL_WORD[t] ?? UNIT_NAME[t] ?? "兵"} ${n}`).join("、")}`;
  }

  /** 哨所 (D-080): how many it takes, how many are posted there (on their way or on guard), and whether it holds. */
  outpostState(building: number): { slots: number; posted: number; inside: number | null; hold: boolean; text: string } | null {
    const view = this.view;
    const b = view?.curr?.snap.buildings;
    const o = view?.buildingRow(building) ?? -1;
    if (view === null || b === undefined || o < 0 || b[o + BuildingField.type] !== BuildingType.Outpost) return null;
    const hold = (b[o + BuildingField.flags] & BuildingFlag.Hold) !== 0;
    // 3 × 3 (D-119): those hiding in it, the rest of the posted on their way.
    const hide = outpostHide(view.rules);
    return { slots: outpostSlots(view.rules), posted: b[o + BuildingField.posted], inside: hide ? b[o + BuildingField.soldiers] : null, hold, text: outpostModeText(view.rules, hold, hide) };
  }

  /** ＋ on a depot (D-066): one villager more gathering `resource` for it, as the player's own order. */
  depotSend(building: number, resource: Resource): void {
    const view = this.view;
    const depot = this.depots().find((v) => v.id === building);
    const b = view?.curr?.snap.buildings;
    if (view === null || depot === undefined || b === undefined) return;
    const workers = this.workers();
    const id = pickToSend(workers, depot, resource);
    if (id === null) {
      this.depotSay(building, "沒有可以派的村民");
      return;
    }
    const nodes = this.depotNodes();
    // Worked, or someone on the way to it.
    const farms = this.depotFarms(workers);
    const to = sendTarget(depot, resource, nodes, farms, this.depots());
    if ("error" in to) {
      this.depotSay(building, to.error);
      return;
    }
    // A farm is worked with `repair`, a node with `gather` (sim/PROTOCOL.md 3.1); both make the villager the player's own (HandPicked, core #149).
    const cmd: CommandBody = "farm" in to ? { c: "repair", u: [id], building: to.farm } : { c: "gather", u: [id], node: to.node };
    this.apply([{ kind: "command", cmd }]);
    // 經濟分配 one villager's share toward this resource (A2): from the one he gathered, or idle, the one shortest.
    const who = workers.find((w) => w.id === id);
    const from = who?.gathers !== null && who?.gathers !== undefined ? who.gathers : shortest(this.ratioNow(), workers, resource);
    const eco = this.shiftEco(from, resource, workers);
    this.depotSay(building, `派 1 名村民去${"farm" in to ? "種田" : `採${RESOURCE_WORD[resource] ?? ""}`}${eco}`);
  }

  /** 經濟分配 now (percent: food, wood, gold), as the snapshot has it. */
  private ratioNow(): number[] {
    const h = this.view?.header;
    return h === null || h === undefined ? [0, 0, 0] : [h[H.ratioFood], h[H.ratioWood], h[H.ratioGold]];
  }

  /**
   * ＋／－ (the user 2026-12-02, A2): 經濟分配 moves one villager's share `from` → `to` with the one moved by hand, so the
   * ratio does not send another to fill his place (shiftRatio). Sent as the interface's own (auto); off, nothing. The
   * words for the message line: 「；經濟分配改成 糧 40%・木 35%・金 25%」, or "".
   */
  private shiftEco(from: Resource, to: Resource, workers: readonly Worker[]): string {
    const h = this.view?.header;
    if (h === null || h === undefined || h[H.ratioOn] !== 1) return "";
    const next = shiftRatio(this.ratioNow(), from, to, ratioCounts(workers).total);
    if (next === null) return "";
    this.autoCommand({ c: "eco_ratio", food: next[0], wood: next[1], gold: next[2], on: true });
    return `；經濟分配改成 糧 ${next[0]}%・木 ${next[1]}%・金 ${next[2]}%`;
  }

  /**
   * － on a depot (D-066): the villager gathering `resource` here farthest from it gathers what 經濟分配 is shortest of
   * besides (the user 2026-12-02 chose A; takeTarget), by hand: one fewer here, for sure (given back to the ratio, `release`,
   * it was often sent straight back here). Nowhere else to go: back to the ratio, as before.
   */
  depotTake(building: number, resource: Resource): void {
    const view = this.view;
    const depot = this.depots().find((v) => v.id === building);
    if (view === null || depot === undefined) return;
    const workers = this.workers();
    const id = pickToTake(workers, this.depots(), depot, resource);
    const who = workers.find((w) => w.id === id);
    if (id === null || who === undefined) {
      this.depotSay(building, `這裡沒有村民在採${DEPOT_WORD[resource] ?? ""}`);
      return;
    }
    const to = takeTarget(who, resource, this.ratioNow(), workers, this.depotNodes(), this.depotFarms(workers));
    if (to === null) {
      this.apply([{ kind: "command", cmd: { c: "release", u: [id] } }]);
      this.depotSay(building, `1 名採${DEPOT_WORD[resource] ?? ""}的村民放下工作，交給經濟分配（沒有別種資源可以去）`);
      return;
    }
    // A farm is worked with `repair`, a node with `gather` (as +); both make him the player's own (HandPicked, core #149).
    const cmd: CommandBody = "farm" in to.to ? { c: "repair", u: [id], building: to.to.farm } : { c: "gather", u: [id], node: to.to.node };
    this.apply([{ kind: "command", cmd }]);
    const eco = this.shiftEco(resource, to.resource, workers);
    this.depotSay(building, `1 名採${DEPOT_WORD[resource] ?? ""}的村民改去採${DEPOT_WORD[to.resource] ?? ""}${eco}`);
  }

  /** Nodes a depot's ＋／－ may send to (cells, known). */
  private depotNodes(): DepotNode[] {
    // Only those it can gather at (被圍住的資源點: nothing walkable round it, the simulation refuses).
    const cells = this.reachCells();
    return cells === null ? this.knownNodes() : reachable(cells, this.knownNodes());
  }

  /** Our finished farms, and whether someone works one or walks to it. */
  private depotFarms(workers: readonly Worker[]): DepotFarm[] {
    const view = this.view;
    const b = view?.curr?.snap.buildings;
    if (view === null || b === undefined) return [];
    const farms: DepotFarm[] = [];
    for (let o = 0; o < b.length; o += BUILDING_STRIDE) {
      if (b[o + BuildingField.owner] !== view.me || b[o + BuildingField.type] !== BuildingType.Farm || b[o + BuildingField.progress] < 1000) continue;
      const cx = b[o + BuildingField.cellX];
      const cy = b[o + BuildingField.cellY];
      const centre = { x: cx + 1.5, y: cy + 1.5 };
      const taken = workers.some((w) => w.gathers === Resource.Food && w.at !== null && w.at.x === centre.x && w.at.y === centre.y);
      farms.push({ id: b[o + BuildingField.id], cx, cy, size: view.rules.buildings[BuildingType.Farm]?.size ?? 3, taken });
    }
    return farms;
  }

  /** 派村民 (D-061): whom a tap on this node can send, nearest first; null for an unknown node. */
  dispatchPool(nodeId: number): DispatchPool | null {
    const row = this.view?.nodes.get(nodeId);
    if (row === undefined) return null;
    return dispatchPool(this.villagers(), { id: nodeId, kind: row[NodeField.kind], cx: row[NodeField.cellX], cy: row[NodeField.cellY] });
  }

  /** The cells as the simulation's walkable asks (被圍住的資源點): the ground learnt, the nodes left, the buildings that block (not a farm, nor a gate). */
  private reachCells(): ReachCells | null {
    const view = this.view;
    const b = view?.curr?.snap.buildings;
    if (view === null || b === undefined) return null;
    const size = view.map.size;
    const built = new Uint8Array(size * size);
    for (let o = 0; o < b.length; o += BUILDING_STRIDE) {
      const type = b[o + BuildingField.type];
      if (type === BuildingType.Gate || view.rules.buildings[type]?.walkable === true) continue;
      const f = view.footprint(b, o);
      for (let y = f.y; y < f.y + f.h; y++) {
        for (let x = f.x; x < f.x + f.w; x++) if (x >= 0 && y >= 0 && x < size && y < size) built[y * size + x] = 1;
      }
    }
    return { size, ground: view.ground, nodeAt: view.nodeAt, built };
  }

  /** The nodes the player knows (cells, what is left). */
  private knownNodes(): ReachNode[] {
    const view = this.view;
    return view === null ? [] : [...view.nodes.values()].map((r) => ({ id: r[NodeField.id], kind: r[NodeField.kind], cx: r[NodeField.cellX], cy: r[NodeField.cellY], amount: r[NodeField.amount] }));
  }

  /**
   * Where a gather at `node` goes (被圍住的資源點, ceo 2026-12-05): there when one of the eight cells round it is walkable
   * (the simulation refuses it else); else the nearest open one of its kind, saying so; none: null, saying so.
   */
  private openGather(node: number): number | null {
    const cells = this.reachCells();
    if (cells === null) return node;
    const nodes = this.knownNodes();
    const to = gatherAt(cells, nodes, node);
    if (to === node) return node;
    const kind = nodes.find((n) => n.id === node)?.kind ?? -1;
    this.toast(enclosedText(kind, to !== null));
    return to;
  }

  /** 派村民: a share of them gathers at the node, by the player's own `gather` (the economy ratio leaves them, D-050). */
  dispatch(nodeId: number, share: number): void {
    const row = this.view?.nodes.get(nodeId);
    const pool = this.dispatchPool(nodeId);
    if (row === undefined || pool === null) return;
    const n = dispatchCount(pool.ids.length, share);
    if (n === 0) {
      this.toast("沒有可以派的村民");
      return;
    }
    const u = pool.ids.slice(0, n).sort((a, c) => a - c);
    // 被圍住的資源點: sent to one beside it, or nowhere; openGather says which.
    const to = this.openGather(nodeId);
    if (to === null) return;
    this.apply([{ kind: "command", cmd: { c: "gather", u, node: to } }]);
    if (to === nodeId) this.toast(`派 ${n} 名村民去採${RESOURCE_WORD[NODE_RESOURCE[row[NodeField.kind]]] ?? ""}`);
  }

  /** 全軍: every soldier of ours that is not stationed in a town. */
  armyIds(): number[] {
    return this.army.army(this.soldiers());
  }

  /** Whether we have soldiers at all (全軍 with everyone stationed says so). */
  hasSoldiers(): boolean {
    return this.soldiers().length > 0;
  }

  /** 留守 +: one more soldier from inside the town. */
  garrisonMore(town: number): void {
    if (this.stationGarrison(town, 1).length === 0) this.toast("城鎮裡沒有其他的兵可以留守");
  }

  /** 留守 −: the last-chosen soldier goes back to 積極, and to its group (it walks back) or to 全軍. */
  garrisonLess(town: number): void {
    const area = this.townArea(town);
    if (area === null) return;
    const id = this.army.releaseOne(this.soldiers(), area);
    if (id === null) return;
    this.setStance([id], Stance.Aggressive);
    this.offWalls([id]);
    this.regroup();
  }

  /** Those of these no longer 留守 stop guarding: those on a wall come down into the town, the others stand (a group to walk to sends them on from there). */
  private offWalls(ids: readonly number[]): void {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined) return;
    const rows = ids
      .map((id) => ({ id, o: view.unitRow(id) }))
      .filter((r) => r.o >= 0)
      .map((r) => ({ id: r.id, order: u[r.o + UnitField.order], town: u[r.o + UnitField.orderTarget] }));
    for (const cmd of leaveWalls(rows)) this.autoCommand(cmd);
    const guards = rows.filter((r) => r.order === Order.TownGuard).map((r) => r.id);
    if (guards.length > 0) this.autoCommand({ c: "stop", u: guards });
  }

  /**
   * The least a town of ours keeps (the user 2026-10-26, 自動留最少人數): what the simulation
   * counts (sim/src/core/towns.ts): a town repaired or governed revolts below its minimum (small
   * 1, large 3); one plundered stops with nobody in it. Nothing for one waiting for 搶 or 治理.
   */
  garrisonMin(town: number): number {
    const view = this.view;
    const t = view?.curr?.snap.towns;
    const o = view?.townRow(town) ?? -1;
    if (view === null || t === undefined || o < 0 || t[o + TownField.owner] !== view.me) return 0;
    const state = t[o + TownField.state];
    if (state === TownState.Repairing || state === TownState.Governed) return this.garrisonNeeded(town);
    return state === TownState.Plundering ? 1 : 0;
  }

  /** What a town of these with fewer 留守 than it needs now does (it revolts, or its plunder stops), or null. */
  private shortText(towns: readonly number[]): string | null {
    const view = this.view;
    const t = view?.curr?.snap.towns;
    if (view === null || t === undefined) return null;
    for (const town of towns) {
      if (this.army.garrisonOf(town).length >= this.garrisonMin(town)) continue;
      const o = view.townRow(town);
      return o >= 0 && t[o + TownField.state] === TownState.Plundering ? SHORT_PLUNDER_TEXT : SHORT_GARRISON_TEXT;
    }
    return null;
  }

  /**
   * 出城歸隊 (軍團畫面) or 歸隊／解除留守 (a town's panel), and 全部帶走 beside them (the user
   * 2026-10-26): `whose` of the 留守 of these towns come out; each town keeps the least it needs
   * unless `all`. Those in a group walk back to it, those in none are 全軍's again; all of them
   * 積極. The strip says how many came out and stayed, and what a town short of 留守 does.
   */
  private comeOut(towns: readonly number[], whose: (id: number) => boolean, all: boolean, what: string, extra = 0): { out: number[]; kept: number } {
    const units = this.soldiers(true);
    const out: number[] = [];
    let kept = 0;
    for (const town of towns) {
      const area = this.townArea(town);
      if (area === null) continue;
      const r = this.army.unstation(units, area, whose, all ? 0 : this.garrisonMin(town));
      out.push(...r.out);
      kept += r.kept.length;
    }
    this.setStance(out, Stance.Aggressive);
    this.offWalls(out);
    this.regroup();
    if (out.length + extra === 0) {
      this.toast(kept > 0 ? `城裡的 ${kept} 名都要留下守城：要帶走按「全部帶走」` : "沒有留守的兵");
      return { out, kept };
    }
    // One line: the strip shows the last message only. `extra`: those off an outpost too.
    const done = `${out.length + extra} 名${what}${kept > 0 ? `，留 ${kept} 名守城` : ""}`;
    const short = all ? this.shortText(towns) : null;
    if (short === null) this.toast(done, "ok");
    else this.toast(`${done}。${short}`);
    return { out, kept };
  }

  /**
   * 軍團畫面's 出城歸隊 (`all`: 全部帶走): group i's 留守 come out of every town, those at outposts
   * leave them and those hiding in buildings come out (D-119), and walk back to it; the group shown
   * is selected again with them.
   */
  groupOut(i: number, all: boolean): void {
    const g = this.army.groups[i];
    const posted = this.groupPosted(i);
    this.offPosts(i, posted);
    const hid = this.recallHiding(i);
    const towns = this.army.stationedOf(i).map((e) => e.town);
    const { out } = this.comeOut(towns, (id) => g.ids.includes(id), all, `出城歸隊編隊 ${i + 1}`, posted.length + hid);
    if (out.length > 0 && this.groupView === i) this.showGroup(i, false);
  }

  /**
   * 軍團畫面's 召回 (the user 2026-11-04, D-119: 「駐守箭塔跟主堡應該是在哪都可以把兵叫回去」): group i's
   * soldiers hiding in our buildings come out and walk back to it, from wherever the player is.
   */
  groupRecall(i: number): void {
    const n = this.recallHiding(i);
    if (n === 0) this.toast("這個編隊沒有躲著的兵");
    else this.toast(`${n} 名躲著的兵出來，走回編隊 ${i + 1}`, "ok");
  }

  /**
   * Group i's soldiers hiding in buildings come out: those inside by the building's `leave` naming
   * them only (the others of that building stay), those on their way in by 停止. Standing with no
   * order once out, they walk back to the group (updateAway, D-111). Returns how many.
   */
  private recallHiding(i: number): number {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined) return 0;
    const inside = new Map<number, number[]>();
    const going: number[] = [];
    for (const id of this.groupHiding(i)) {
      const o = view.unitRow(id);
      if (u[o + UnitField.action] === Action.Garrisoned) {
        const b = u[o + UnitField.orderTarget];
        inside.set(b, [...(inside.get(b) ?? []), id]);
      } else going.push(id);
    }
    for (const [building, ids] of [...inside].sort((a, b) => a[0] - b[0])) this.command({ c: "leave", building, u: ids });
    for (const cmd of stopComing(going.map((id) => ({ id, type: view.unitType(id) })))) this.command(cmd);
    return going.length + [...inside.values()].reduce((n, ids) => n + ids.length, 0);
  }

  /** Group i's living members at outposts (哨所, D-080). */
  private groupPosted(i: number): number[] {
    const view = this.view;
    return view === null ? [] : this.army.awayOf(i).filter((id) => view.unitRow(id) >= 0 && isPosted(view.unitOrder(id)));
  }

  /** Group i's living members hiding in buildings (躲進建築, D-083), on their way too: its button's 躲N. */
  groupHiding(i: number): number[] {
    const view = this.view;
    return view === null ? [] : this.army.awayOf(i).filter((id) => view.unitRow(id) >= 0 && isHiding(view.unitOrder(id)));
  }

  /**
   * These spearmen of group i leave their outposts for it: a 移動 to where it stands (one order
   * takes a spearman off his post; 停止 does not), or, with nobody of it elsewhere, to where they are.
   */
  private offPosts(i: number, ids: readonly number[]): void {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined || ids.length === 0) return;
    const where = (id: number): { x: number; y: number } | null => {
      const o = view.unitRow(id);
      return o < 0 ? null : { x: u[o + UnitField.x], y: u[o + UnitField.y] };
    };
    let to = this.army.centreOf(i, where);
    if (to === null) {
      const at = ids.map(where).filter((p): p is { x: number; y: number } => p !== null);
      if (at.length === 0) return;
      to = { x: at.reduce((n, p) => n + p.x, 0) / at.length, y: at.reduce((n, p) => n + p.y, 0) / at.length };
    }
    this.autoCommand({ c: "retreat", u: [...ids], x: Math.floor(to.x / CELL), y: Math.floor(to.y / CELL) });
  }

  // --- 進駐's places (R13-01 B 7a–8): who is in each, by kind, as squares ----------------------------

  /**
   * A main city, arrow tower or outpost of ours (7a, 7b): the kinds of those inside, how many are on
   * their way, and those inside by group (null: in no group); in a main city or arrow tower, a group's
   * on their way in too (`coming`, the user 2026-12-01: 召回 stops them as well), a group with only those listed.
   */
  buildingSeats(building: number): { kinds: number[]; coming: number; out: number; groups: { group: number | null; ids: number[]; coming: number[] }[] } {
    const view = this.view;
    const u = view?.curr?.snap.units;
    const b = view?.curr?.snap.buildings;
    const row = view?.buildingRow(building) ?? -1;
    if (view === null || u === undefined || b === undefined || row < 0) return { kinds: [], coming: 0, out: 0, groups: [] };
    const outpost = b[row + BuildingField.type] === BuildingType.Outpost;
    const kinds: number[] = [];
    const by = new Map<number | null, number[]>();
    const comingBy = new Map<number | null, number[]>();
    let coming = 0;
    // An outpost's posted out fighting (攻擊 mode, R14-05: 「5 名出去打」), apart from those on their way in.
    let out = 0;
    for (let o = 0; o < u.length; o += UNIT_STRIDE) {
      if (u[o + UnitField.owner] !== view.me || u[o + UnitField.orderTarget] !== building) continue;
      const order = u[o + UnitField.order];
      if (outpost ? !isPosted(order) : !isHiding(order)) continue;
      const id = u[o + UnitField.id];
      const g = this.army.groupOf(id);
      if (u[o + UnitField.action] !== Action.Garrisoned) {
        if (outpost && u[o + UnitField.action] === Action.Attack) out++;
        else {
          coming++;
          if (!outpost) comingBy.set(g, [...(comingBy.get(g) ?? []), id]);
        }
        continue;
      }
      kinds.push(u[o + UnitField.type]);
      by.set(g, [...(by.get(g) ?? []), id]);
    }
    const groups = [...new Set([...by.keys(), ...comingBy.keys()])].map((group) => ({ group, ids: by.get(group) ?? [], coming: comingBy.get(group) ?? [] }));
    return { kinds: seatOrder(kinds), coming, out, groups: groups.sort((x, y) => (x.group ?? 9) - (y.group ?? 9)) };
  }

  /**
   * 召回 on a main city's or arrow tower's panel (7a): that group's there come out and walk back to it (army.ts), and
   * those of it on their way in stop (the user 2026-12-01, A), those of a group walking back to it then (D-111).
   * 沒編隊的 gives up the places kept for new soldiers too (they would come in as 沒編隊); a group's leaves them.
   */
  buildingRecall(building: number, group: number | null): void {
    const g = this.buildingSeats(building).groups.find((x) => x.group === group);
    if (g === undefined) return;
    if (g.ids.length > 0) this.command({ c: "leave", building, u: [...g.ids] });
    for (const cmd of stopComing(g.coming.map((id) => ({ id, type: this.view?.unitType(id) ?? -1 })))) this.command(cmd);
    if (group === null && this.callSlots.drop(building) > 0) this.toast(CALL_WAIT_TEXT.gone);
  }

  /**
   * 全部離開 on a main city's or arrow tower's panel: those inside come out (leave), those on their way in stop (the user
   * 2026-12-01 chose A: 連路上的兵一起取消; leave alone let them walk in after it), the places kept for new soldiers are
   * given up (D-138 B). With none inside (leave would be refused), the others all the same.
   */
  buildingLeaveAll(building: number): void {
    const seats = this.buildingSeats(building);
    if (seats.groups.some((g) => g.ids.length > 0)) this.command({ c: "leave", building });
    else if (this.callSlots.drop(building) > 0) this.toast(CALL_WAIT_TEXT.gone);
    const coming = seats.groups.flatMap((g) => g.coming);
    for (const cmd of stopComing(coming.map((id) => ({ id, type: this.view?.unitType(id) ?? -1 })))) this.command(cmd);
  }

  /**
   * 牆上換邊 (R14-07, ui/hud/wall-shift.ts): our town's lines under its 牆上／城內, at most two: the
   * snapshot's walks (換邊, 走回原位), the most soldiers first, then for ARRIVED_MS after a walk to
   * fight is over, how many of ours stand on that stretch (到了). Only reads: what is over is kept
   * once a snapshot (trackWallShifts), however often this is asked (the panel, the test hook).
   */
  wallShiftLines(town: number): string[] {
    const view = this.view;
    const snap = view?.curr?.snap;
    if (view === null || snap === undefined) return [];
    // The screen's directions (D-132): the diamond's, or north up.
    const names: WallView = view.projection.kind === "diamond" ? "diamond" : "square";
    const rule = view.rules.wallShift;
    const odds = rule?.odds ?? 2;
    const back = Math.round((rule?.back ?? 10 * TICKS_PER_SECOND) / TICKS_PER_SECOND);
    const rows = shiftRows(snap.wallShifts, town, view.me);
    const now = performance.now();
    const going = new Set(rows.filter((r) => !r.home).map((r) => r.to));
    const lines = rows.map((r) => shiftLine(r, odds, back, names));
    for (const [key, until] of this.arrived) {
      const [t, to] = key.split(":").map(Number);
      if (t !== town || now >= until || going.has(to)) continue;
      const n = this.onStretch(town, to);
      if (n > 0) lines.push(arrivedLine(to, n, names));
    }
    return lines.slice(0, 2);
  }

  /**
   * Once a snapshot (R14-07 2): each walk to fight that was in the last one and is not in this one
   * is over, its 到了 shown for ARRIVED_MS; those past their time go.
   */
  private trackWallShifts(): void {
    const view = this.view;
    const snap = view?.curr?.snap;
    if (view === null || snap === undefined) return;
    const now = performance.now();
    for (const [key, until] of this.arrived) if (now >= until) this.arrived.delete(key);
    for (const town of new Set([...this.shiftsSeen.keys(), ...shiftTowns(snap.wallShifts, view.me)])) {
      const rows = shiftRows(snap.wallShifts, town, view.me);
      const going = new Set(rows.filter((r) => !r.home).map((r) => r.to));
      for (const r of this.shiftsSeen.get(town) ?? []) if (!r.home && !going.has(r.to)) this.arrived.set(`${town}:${r.to}`, now + ARRIVED_MS);
      if (rows.length > 0) this.shiftsSeen.set(town, rows);
      else this.shiftsSeen.delete(town);
    }
  }

  /** The walks to fight in the last snapshot by town, and when each 到了 goes (`town:stretch`). */
  private readonly shiftsSeen = new Map<number, ShiftRow[]>();
  private readonly arrived = new Map<string, number>();

  /** Ours up on a town's wall on that stretch (as the simulation reckons a cell's: wall-walk.ts wallStretch). */
  private onStretch(town: number, stretch: number): number {
    const view = this.view;
    const u = view?.curr?.snap.units;
    const t = view?.knownTowns.get(town);
    if (view === null || u === undefined || t === undefined) return 0;
    let n = 0;
    for (let o = 0; o < u.length; o += UNIT_STRIDE) {
      if (u[o + UnitField.owner] !== view.me || (u[o + UnitField.flags] & UnitFlag.OnWall) === 0) continue;
      if (u[o + UnitField.order] !== Order.Wall || u[o + UnitField.orderTarget] !== town) continue;
      const x = Math.floor(u[o + UnitField.x] / CELL);
      const y = Math.floor(u[o + UnitField.y] / CELL);
      if (cellStretch(x, y, t.cellX, t.cellY, false) === stretch) n++;
    }
    return n;
  }

  /** A town of ours (7c): its 留守 up on the walls and inside, by kind. */
  townSeats(town: number): { wall: number[]; inside: number[] } {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined) return { wall: [], inside: [] };
    const wall: number[] = [];
    const inside: number[] = [];
    for (const id of this.army.garrisonOf(town)) {
      const o = view.unitRow(id);
      if (o < 0) continue;
      ((u[o + UnitField.flags] & UnitFlag.OnWall) !== 0 ? wall : inside).push(u[o + UnitField.type]);
    }
    return { wall: seatOrder(wall), inside: seatOrder(inside) };
  }

  /**
   * 軍團畫面 (8): where group i's soldiers are in: each town it keeps (留守), each building they hide
   * in, each outpost; the kinds of those in each, and how many in all.
   */
  groupPlaces(i: number): { places: { name: string; kinds: number[]; town: boolean }[]; n: number } {
    const view = this.view;
    const u = view?.curr?.snap.units;
    const b = view?.curr?.snap.buildings;
    if (view === null || u === undefined || b === undefined) return { places: [], n: 0 };
    const places: { name: string; kinds: number[]; town: boolean }[] = [];
    for (const e of this.army.stationedOf(i)) {
      const kinds = e.ids.flatMap((id) => (view.unitRow(id) < 0 ? [] : [view.unitType(id)]));
      if (kinds.length > 0) places.push({ name: view.knownTowns.get(e.town)?.size === TownSize.Large ? "大城" : "小鎮", kinds: seatOrder(kinds), town: true });
    }
    const by = new Map<number, number[]>();
    for (const id of [...this.groupHiding(i), ...this.groupPosted(i)]) {
      const o = view.unitRow(id);
      if (o < 0) continue;
      const at = u[o + UnitField.orderTarget];
      by.set(at, [...(by.get(at) ?? []), view.unitType(id)]);
    }
    for (const [at, kinds] of by) {
      const o = view.buildingRow(at);
      places.push({ name: o < 0 ? "建築" : (BUILDING_NAME[b[o + BuildingField.type]] ?? "建築"), kinds: seatOrder(kinds), town: false });
    }
    return { places, n: places.reduce((n, p) => n + p.kinds.length, 0) };
  }

  /** 哨所's panel: its spearmen by group (null: in no group). */
  outpostGroups(building: number): { group: number | null; n: number }[] {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined) return [];
    const by = new Map<number | null, number>();
    for (let o = 0; o < u.length; o += UNIT_STRIDE) {
      if (u[o + UnitField.owner] !== view.me || !isPosted(u[o + UnitField.order]) || u[o + UnitField.orderTarget] !== building) continue;
      const g = this.army.groupOf(u[o + UnitField.id]);
      by.set(g, (by.get(g) ?? 0) + 1);
    }
    return [...by].map(([group, n]) => ({ group, n })).sort((a, b) => (a.group ?? 9) - (b.group ?? 9));
  }

  /** 哨所's panel, 歸隊 (ceo 2026-10-26): group i's spearmen there leave it and walk back to the group. */
  /** 轉向 (R27 section 4): our outpost (going up, done or damaged) 45 degrees clockwise (7, then 0), free and at once. */
  turnOutpost(building: number): void {
    const view = this.view;
    const b = view?.curr?.snap.buildings;
    const o = view?.buildingRow(building) ?? -1;
    if (view === null || b === undefined || o < 0 || b[o + BuildingField.owner] !== view.me || b[o + BuildingField.type] !== BuildingType.Outpost) return;
    this.command({ c: "face", building, dir: (b[o + BuildingField.facing] + 1) % 8 });
    this.toast("已轉向", "ok");
  }

  outpostOut(building: number, i: number): void {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined) return;
    const ids = this.army.groups[i].ids.filter((id) => {
      const o = view.unitRow(id);
      return o >= 0 && isPosted(u[o + UnitField.order]) && u[o + UnitField.orderTarget] === building;
    });
    if (ids.length === 0) return;
    this.offPosts(i, ids);
    this.toast(`${ids.length} 名離開哨所，走回編隊 ${i + 1}`, "ok");
  }

  /** A town's panel: one group's 留守 歸隊 (or, group null, those in no group 解除留守), or everyone's (`"all"`, 全部帶走). */
  townOut(town: number, group: number | null | "all"): void {
    if (group === "all") {
      this.comeOut([town], () => true, true, "離開這座城");
      return;
    }
    const whose = group === null ? (id: number) => this.army.groupOf(id) === null : (id: number) => this.army.groups[group].ids.includes(id);
    this.comeOut([town], whose, false, group === null ? "解除留守，回到全軍" : `出城歸隊編隊 ${group + 1}`);
  }

  /** The town's 留守 by group, for its panel: group null for those in no group. */
  garrisonGroups(town: number): { group: number | null; n: number }[] {
    const view = this.view;
    return this.army.garrisonByGroup(town).map((e) => ({ group: e.group, n: view === null ? e.ids.length : e.ids.filter((id) => view.unitRow(id) >= 0).length }));
  }

  /** Group i's living members stationed in towns or at outposts (its button's 駐N). */
  groupStationedCount(i: number): number {
    const view = this.view;
    return view === null ? 0 : this.army.stationedOf(i).reduce((n, e) => n + e.ids.filter((id) => view.unitRow(id) >= 0).length, 0) + this.groupPosted(i).length;
  }

  /** Group i's living members not stationed in a town nor away. */
  groupMarching(i: number): number[] {
    const view = this.view;
    return view === null ? [] : this.army.marching(i).filter((id) => view.unitRow(id) >= 0);
  }

  /** Group i's living members its button selects: those stationed in towns too, not those at outposts or in buildings. */
  groupOnCall(i: number): number[] {
    const view = this.view;
    return view === null ? [] : this.army.onCall(i).filter((id) => view.unitRow(id) >= 0);
  }

  /** What is selected, those in towns out of it while 軍團畫面 shows them: orders other than 攻擊 and 移動 are not for them. */
  private freeSelected(): number[] {
    const units = this.view?.selection.units ?? [];
    return this.groupView === null ? units : units.filter((id) => !this.army.isGarrisoned(id));
  }

  /** Every snapshot: forget dead soldiers; a town that is no longer ours has no garrison. */
  private pruneArmy(): void {
    const view = this.view;
    const t = view?.curr?.snap.towns;
    if (view === null || t === undefined) return;
    const held = (town: number): boolean => {
      for (let o = 0; o < t.length; o += TOWN_STRIDE) {
        if (t[o + TownField.id] !== town) continue;
        const state = t[o + TownField.state];
        return t[o + TownField.owner] === view.me && state !== TownState.Neutral && state !== TownState.Ruins;
      }
      return false;
    };
    this.setStance(this.army.prune((id) => view.unitRow(id) >= 0, held), Stance.Aggressive);
    this.army.settle((town) => view.townAwaitsMyChoice(town));
    const u = view.curr?.snap.units;
    if (u === undefined) return;
    const orderOf = (id: number): number => {
      const o = view.unitRow(id);
      return o < 0 ? -1 : u[o + UnitField.order];
    };
    // 哨所 (D-080) and 躲進建築 (D-083; the user 2026-10-26, overturning D083-1-A: 「都照駐軍的新做法」):
    // those posted at an outpost and the soldiers hiding in a building, on their way too, stay their
    // groups' but are out of their buttons, as those stationed in a town; back with no order
    // (全部離開, 全部出來, the building gone), they walk back to their group. Out of the alarm's base
    // too: only the fallen bring it.
    const away = (id: number): boolean => {
      const order = orderOf(id);
      return isPosted(order) || (isHiding(order) && isSoldier(view.unitType(id)));
    };
    this.army.updateAway(away, (id) => orderOf(id) === Order.None).left.forEach((n, i) => {
      if (n > 0) this.alarms.left(i, n);
    });
  }

  // --- 編隊自動補兵 (D-026, GDD §10) ------------------------------------------------------

  /**
   * A soldier of ours was trained: it joins the control group short of its type; with none
   * short, the group with the most soldiers (D-054); with no group at all, it stays where
   * the simulation put it. It sets off for the group at once, if anyone is in it (D-080:
   * otherwise it stays where it stands).
   */
  private enlist(id: number, type: number): void {
    const view = this.view;
    if (view === null) return;
    const typeOf = (m: number): number | null => (view.unitRow(m) >= 0 ? view.unitType(m) : null);
    const short = this.army.enlist(id, type, typeOf);
    const i = short ?? this.army.joinLargest(id, type, typeOf);
    if (i === null) return;
    const others = this.army.marching(i).filter((m) => m !== id && view.unitRow(m) >= 0);
    const tick = view.header?.[H.tick] ?? 0;
    if (tick - this.recruitMessageTick >= RECRUIT_MESSAGE_TICKS) {
      this.recruitMessageTick = tick;
      const going = others.length > 0 ? "，正走過去" : this.army.stationedOf(i).length > 0 ? "，走進城裡留守" : "，在原地待命";
      this.toast(short !== null ? `新的${UNIT_NAME[type] ?? "兵"}補進編隊 ${i + 1}${going}` : `新的${UNIT_NAME[type] ?? "兵"}加入兵最多的編隊 ${i + 1}${going}`);
    }
    // It takes the group's formation (D-027): 散開 when more than half of the others are. New
    // units are 密集, and on their way to the rally point the simulation only sets the flag.
    if (mostlyLoose(others, (m) => view.unitLoose(m))) this.autoCommand({ c: "formation", u: [id], loose: true });
  }

  /** Every snapshot: recruits are sent to where their group stands, and again when it moves on (D-054). */
  private musterRecruits(): void {
    const view = this.view;
    const u = view?.curr?.snap.units;
    const tick = view?.header?.[H.tick];
    if (view === null || u === undefined || tick === undefined) return;
    // Those hiding in a building (round 7) are not where the group stands.
    const where = (id: number): { x: number; y: number } | null => {
      const o = view.unitRow(id);
      return o < 0 || isHiding(u[o + UnitField.order]) ? null : { x: u[o + UnitField.x], y: u[o + UnitField.y] };
    };
    // New to a group all in a town: into it, as its 留守 (the user 2026-10-31).
    for (const w of this.army.walkIns((id) => view.unitRow(id) >= 0 && isSoldier(view.unitType(id)))) {
      const spot = view.knownTowns.get(w.town);
      if (spot === undefined) continue;
      this.autoCommand({ c: "guard", u: w.ids, town: w.town });
      this.keepIn(w.town, w.ids);
    }
    for (const o of this.army.muster(tick, where)) this.autoCommand({ c: "move", u: o.ids, x: o.cellX, y: o.cellY });
  }

  /**
   * 軍團 (D-050): every snapshot, the soldiers in no group and not stationed join the groups
   * short of their type, and set off to them (musterRecruits). Only those standing with no
   * order and not holding: an order of the player's, 堅守 included, is not undone. But `leaving`,
   * those the player just put out of a group (the user 2026-10-31: 「兵如果從一個編隊被踢出，假如有別的
   * 編隊缺兵應該要加入」), are taken at once, whatever they are doing, those stationed, posted or
   * hiding apart: their 進攻到底 and 攻城打到底 end, and they take the stance of most of those with the
   * new group (積極 with none there). With no group short of them they stay free, as before.
   */
  private draftArmy(leaving: readonly number[] = []): void {
    const view = this.view;
    if (view === null) return;
    const isHeld = (id: number): boolean => this.stances.of(id, view.unitStance(id)) === Stance.Hold;
    const idle = (id: number): boolean => view.unitOrder(id) === Order.None && !isHeld(id);
    const put = (id: number): boolean => leaving.includes(id) && !isHiding(view.unitOrder(id)) && !isPosted(view.unitOrder(id));
    const moved: string[] = [];
    // Those hiding in a building in no group are not drafted while inside (order Garrison, not
    // idle); once out, like any other (the user 2026-10-26).
    // Those posted at outposts too: still their groups', a group of them is not short (they are not idle: never drafted).
    for (const d of this.army.draft(this.soldiers(true, true), (id) => idle(id) || put(id))) {
      const others = this.army.marching(d.group).filter((m) => !d.ids.includes(m) && view.unitRow(m) >= 0);
      const taken = d.ids.filter(put);
      if (taken.length > 0) {
        moved.push(movedText(taken.map((id) => view.unitType(id)), d.group, UNIT_NAME));
        this.assaults.drop(taken, false);
        this.charges.drop(taken);
        const recruits = this.army.groups[d.group].recruits;
        const hold = mostlyLoose(others.filter((m) => !recruits.some((r) => r.id === m)), isHeld);
        this.setStance(taken.filter((id) => isHeld(id) !== hold), hold ? Stance.Hold : Stance.Aggressive);
      } else {
        // With nobody in the group to join, they are the group where they stand (D-080).
        const inTown = others.length === 0 && this.army.stationedOf(d.group).length > 0;
        this.toast(`${d.ids.length} 名沒編隊的兵補進編隊 ${d.group + 1}${others.length > 0 ? "，正走過去" : inTown ? "，走進城裡留守" : "，在原地待命"}`);
      }
      // They take the group's formation, as recruits do (D-027).
      if (mostlyLoose(others, (m) => view.unitLoose(m))) this.autoCommand({ c: "formation", u: d.ids, loose: true });
    }
    // One line: the strip shows the last message only.
    if (moved.length > 0) this.toast(moved.join("，"));
  }

  // --- 軍團設定 (D-050) ------------------------------------------------------------------

  /**
   * 編隊按鈕 (D-054): select the group and show the 軍團畫面 in place of the selection info,
   * even with nobody in it (to set what it wants); a double tap also looks at it. What was
   * selected before is kept for 改成剛才選的 N 名.
   */
  showGroup(i: number, jump: boolean): void {
    const view = this.view;
    if (view === null) return;
    const alive = this.groupOnCall(i);
    const now = view.selection.units;
    const same = now.length === alive.length && now.every((id) => alive.includes(id));
    const before = this.groupView === i ? this.beforeGroup : same ? [] : [...now];
    this.apply([alive.length > 0 ? { kind: "select", units: alive } : { kind: "clear" }]);
    this.groupView = i;
    this.beforeGroup = before;
    if (!jump || alive.length === 0) return;
    let x = 0;
    let y = 0;
    for (const id of alive) {
      const p = view.unitPos(view.unitRow(id));
      x += p.x;
      y += p.y;
    }
    this.camera?.centerOn(x / alive.length, y / alive.length);
  }

  /** Shift+1–4 (R26 02 B): what is selected now made group i, as 改成剛才選的 N 名 does; how many (none selected: 0, the group as it was). */
  saveSelectionIntoGroup(i: number): number {
    const view = this.view;
    if (view === null || view.selection.units.length === 0) return 0;
    this.beforeGroup = [...view.selection.units];
    return this.saveBeforeIntoGroup(i);
  }

  /** How many units 改成剛才選的 N 名 would put in the group shown (the living ones selected before). */
  beforeGroupCount(): number {
    const view = this.view;
    return view === null ? 0 : this.beforeGroup.filter((id) => view.unitRow(id) >= 0).length;
  }

  /** 改成剛才選的 N 名: the units selected before become group i (the long press of D-026), and it is shown with them. */
  saveBeforeIntoGroup(i: number): number {
    const view = this.view;
    if (view === null) return 0;
    const units = this.beforeGroup.filter((id) => view.unitRow(id) >= 0).map((id) => ({ id, type: view.unitType(id) }));
    if (units.length === 0) return 0;
    this.regroup(this.army.saveGroup(i, units, (id) => (view.unitRow(id) >= 0 ? view.unitType(id) : null)));
    this.beforeGroup = [];
    this.showGroup(i, false);
    return units.length;
  }

  /**
   * 閃紅提醒 and 「退」 (D-081): every snapshot, whether each group advances (alarm.ts
   * groupAdvancing: some soldier of it 進攻中, those hiding in a building and the new soldiers
   * 自動補兵 leads to it left out) and its 現有 (living members, as its button counts them); the
   * strip says it once when one is down to fewer than half.
   */
  private updateGroupAlarms(): void {
    const view = this.view;
    if (view === null) return;
    this.alarmState = this.army.groups.map((g, i) => {
      // Those stationed in towns are not in its attack (the user 2026-10-26).
      const alive = this.groupMarching(i);
      const advancing = groupAdvancing(alive, g.recruits, (id) => (isHiding(view.unitOrder(id)) || !isSoldier(view.unitType(id)) ? null : orderState(view, id)));
      const a = this.alarms.update(i, advancing, alive.length);
      if (a.tell && a.base !== null) this.toast(alarmText(i, alive.length, a.base));
      return { ...a, present: alive.length };
    });
  }

  /** Group i's advance and alarm, for its button and its 「退」 (D-081). */
  groupAlarm(i: number): Alarm & { present: number } {
    return this.alarmState[i];
  }

  /**
   * 「退」 beside an advancing group's button (D-081, the user's choice 3b-A): the group, recruits
   * on their way included, retreats to the main city as 退回主城 does; those hiding in a building
   * stay (orders to many leave them, ceo 2026-10-07), and those stationed in towns (2026-10-26).
   * What is selected stays selected.
   */
  retreatGroup(i: number): void {
    const view = this.view;
    if (view === null) return;
    const u = this.groupMarching(i).filter((id) => !isHiding(view.unitOrder(id)));
    if (u.length === 0) return;
    // D-138 A: back to the town it last left soldiers in, while ours; else our nearest; else the main city.
    const to = this.fallBack(i, u);
    if (to === undefined) {
      this.toast("主城不在了，沒有地方可以撤退");
      return;
    }
    this.toast(to === null ? `編隊 ${i + 1} 撤回主城` : `編隊 ${i + 1} 退回${this.townName(to)}`);
  }

  /** 退回駐守的城 (D-138 A): each group on its way back to a town, stationed there as each comes in (as 進駐). */
  private retreats: { group: number; town: number; ids: number[]; inside: number }[] = [];

  /** Our towns a group may fall back to: governed or being repaired (D-138 A). */
  private ownTowns(): OwnTown[] {
    const view = this.view;
    if (view === null) return [];
    return view
      .townsNow()
      .filter((t) => t.owner === view.me && (t.state === TownState.Governed || t.state === TownState.Repairing))
      .map((t) => ({ id: t.id, cellX: t.cellX, cellY: t.cellY }));
  }

  /** Where these units stand on average (cells), or null: none alive. */
  private middleOf(ids: readonly number[]): { x: number; y: number } | null {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined) return null;
    const rows = ids.map((id) => view.unitRow(id)).filter((o) => o >= 0);
    if (rows.length === 0) return null;
    return { x: rows.reduce((n, o) => n + u[o + UnitField.x], 0) / rows.length / CELL, y: rows.reduce((n, o) => n + u[o + UnitField.y], 0) / rows.length / CELL };
  }

  /** A town's name as the game's statistics write it (D-132: 小鎮・左上, as the screen shows the map). */
  private townName(town: number): string {
    const w = this.statsWorld();
    if (w === null) return "城鎮";
    return townNames(w, [...w.towns.keys()]).get(town)?.name ?? (this.view?.knownTowns.get(town)?.size === TownSize.Large ? "大城" : "小鎮");
  }

  /** A cell inside the town's walls a soldier can stand on, nearest its middle; or nearest the town's centre without walls. */
  private townCell(town: number): { x: number; y: number } | null {
    const view = this.view;
    const area = this.townArea(town);
    if (view === null || area === null) return null;
    const box = area.inside ?? null;
    const cx = box === null ? area.cellX : Math.round((box.x0 + box.x1) / 2);
    const cy = box === null ? area.cellY : Math.round((box.y0 + box.y1) / 2);
    return view.openCellNear(cx, cy, false, box);
  }

  /**
   * Group i's `ids` fall back (D-138 A): to its town (the way back watched: stationed as they come in) or the main city
   * (撤到就堅守, as before). Returns the town, null for the main city, undefined: nowhere (no main city).
   */
  private fallBack(i: number, ids: number[]): number | null | undefined {
    const view = this.view;
    if (view === null) return undefined;
    const town = retreatTown(this.army.lastTown[i], this.ownTowns(), this.middleOf(ids));
    const cell = town === null ? null : this.townCell(town);
    if (town !== null && cell !== null) {
      this.command({ c: "retreat", u: ids, x: cell.x, y: cell.y }, true);
      this.retreats = this.retreats.filter((r) => r.group !== i);
      this.retreats.push({ group: i, town, ids: [...ids], inside: 0 });
      return town;
    }
    const home = view.homeCell();
    if (home === null) return undefined;
    this.command({ c: "retreat", u: ids, x: home.x, y: home.y }, true);
    return null;
  }

  /** His own order for these ends their way back to a town (D-138 A). */
  private dropRetreats(ids: readonly number[]): void {
    if (this.retreats.length === 0) return;
    for (const r of this.retreats) r.ids = r.ids.filter((id) => !ids.includes(id));
    this.retreats = this.retreats.filter((r) => r.ids.length > 0);
  }

  /**
   * Every snapshot: those back inside their town are stationed there, as 進駐 does (guard; 駐N on the group's button;
   * 全軍 and 撤退 no longer take them); a town lost on the way, they fall back again by the same rule (D-138 A).
   */
  private checkRetreats(): void {
    const view = this.view;
    if (view === null || this.retreats.length === 0) return;
    const own = new Set(this.ownTowns().map((t) => t.id));
    const units = this.soldiers();
    for (const r of [...this.retreats]) {
      r.ids = r.ids.filter((id) => view.unitRow(id) >= 0 && !this.army.isGarrisoned(id));
      if (r.ids.length === 0) {
        this.retreats = this.retreats.filter((x) => x !== r);
        continue;
      }
      if (!own.has(r.town)) {
        this.retreats = this.retreats.filter((x) => x !== r);
        const to = this.fallBack(r.group, r.ids);
        if (to !== undefined) this.toast(`${this.townName(r.town)}丟了，編隊 ${r.group + 1} ${to === null ? "撤回主城" : `改去${this.townName(to)}`}`);
        continue;
      }
      const area = this.townArea(r.town);
      if (area === null) continue;
      const inside = units.filter((u) => r.ids.includes(u.id) && inTown(u, area)).map((u) => u.id);
      if (inside.length === 0) continue;
      this.autoCommand({ c: "guard", u: inside, town: r.town });
      this.keepIn(r.town, inside);
      r.ids = r.ids.filter((id) => !inside.includes(id));
      r.inside += inside.length;
      if (r.ids.length === 0) {
        this.retreats = this.retreats.filter((x) => x !== r);
        this.toast(`編隊 ${r.group + 1} 到了${this.townName(r.town)}，留守 ${r.inside} 名`, "ok");
      }
    }
  }

  /** The most of one type a group may want: the population's ceiling (D-083), the snapshot's. */
  groupWantMax(): number {
    const view = this.view;
    if (view === null) return 1;
    const ceiling = view.header?.[H.populationCeiling] ?? 0;
    return groupWantMax(view.rules, ceiling > 0 ? ceiling : null);
  }

  /** Living soldiers of this type in group i (現有). */
  groupHas(i: number, type: number): number {
    const view = this.view;
    if (view === null) return 0;
    return this.army.groups[i].ids.filter((id) => view.unitRow(id) >= 0 && view.unitType(id) === type).length;
  }

  /** 軍團設定 −／+: group i wants n of this type; the free soldiers come at once, the extra ones leave. */
  setGroupWant(i: number, type: number, n: number): void {
    const view = this.view;
    if (view === null) return;
    this.regroup(this.army.setWant(i, type, n, (id) => (view.unitRow(id) >= 0 ? view.unitType(id) : null)));
  }

  /** 軍團設定 清空: the group has nobody and wants nobody (its soldiers may join the groups still short). */
  clearGroup(i: number): void {
    this.regroup(this.army.clearGroup(i));
  }

  /** After the player changed a group: draft and send at once, without waiting for the next snapshot (the game may be paused). `leaving`: those he put out of it. */
  private regroup(leaving: readonly number[] = []): void {
    this.draftArmy(leaving);
    this.musterRecruits();
  }

  private receive(msg: FromWorker): void {
    switch (msg.type) {
      case "ready": {
        // A game begun or restored: its first snapshot's events are handled, whatever its tick.
        this.eventTicks.reset();
        this.started.ready = performance.now();
        this.view = new GameView(msg.player ?? 0, msg.map, msg.rules);
        this.siegeArtAsked = false;
        // The map as a diamond (D-085; docs/sprite-atlas.md section 1): the camera, taps and boxes, and the drawing.
        const projection = this.options.view === undefined ? PROJECTION_DEFAULT : PROJECTIONS[this.options.view];
        this.view.projection = projection;
        const world = msg.map.size * TILE_PX;
        this.camera = new Camera(world, world, projection);
        this.camera.resize(this.app.screen.width, this.app.screen.height);
        // With a mouse (a computer, R26 預設拉近): 1.3 times as close, a soldier about 55 px (40–45 at START_ZOOM).
        const mouse = typeof matchMedia === "function" && matchMedia("(hover: hover) and (pointer: fine)").matches;
        this.camera.zoomAt(0, 0, START_ZOOM * (mouse ? MOUSE_ZOOM : 1));
        const home = msg.map.spawns.find((s) => s.player === this.view?.me);
        if (home !== undefined) this.camera.centerOn((home.cellX + 0.5) * TILE_PX, (home.cellY + 0.5) * TILE_PX);
        const cam = this.camera;
        this.view.onScreen = (wx, wy) => {
          const v = cam.visible();
          return wx >= v.x0 && wx <= v.x1 && wy >= v.y0 && wy <= v.y1;
        };
        const view = this.view;
        const mine = this.culture;
        this.renderer = new WorldRenderer(this.app, view, atlasFor(this.app.renderer), this.options.art ?? null, (owner) => cultureOf(mine, owner, view.me), projection);
        this.renderer.setGroundCache(this.groundCacheOn);
        this.renderer.pending = this.pending;
        this.renderer.autoPaused = (id) => this.autoArmy.paused.has(id);
        if (this.options.ghost === "outline") this.renderer.ghostStyle = "outline";
        const ground = this.options.ground ?? null;
        if (ground !== null && !this.renderer.useGround(ground, this.options.groundQuality ?? "high")) console.warn("ground: 寫實地面 needs ui's terrain pictures (art-v5, square on); the flat ground stays");
        // 選單's 寫實地面 開／關 (ceo 2026-10-25), as this device was left.
        else if (ground !== null) this.renderer.showGround(loadGroundOn());
        // 浮空大陸 (R11 C): the sea of clouds under the battlefield, the cliff under the ground; drawn for the diamond only.
        const edgeArt = this.options.edge ?? null;
        if (edgeArt !== null && projection.kind === "diamond") {
          this.edge?.destroy();
          this.edge = new EdgeRenderer(edgeArt, projection, msg.map.size);
          this.app.stage.addChildAt(this.edge.back, 0);
          this.renderer.addEdge(this.edge.under, this.edge.over, EDGE_FADE_M);
        }
        const resize = (w: number, h: number) => cam.resize(w, h);
        this.app.renderer.on("resize", resize);
        this.cleanups.push(() => this.app.renderer.off("resize", resize));
        this.lab.log.add(`ready seed ${this.options.seed} ${JSON.stringify(this.options.env())}`);
        // 繼續上一局: the simulation waits where the game was, as when the page comes back from
        // the background (GDD §11): paused until 繼續.
        if (this.restoring !== null) {
          this.paused = true;
          this.controls.setPaused(true);
        }
        break;
      }
      case "snapshot": {
        const view = this.view;
        if (view === null) return;
        const now = performance.now();
        view.push(msg, now);
        this.trackWallShifts();
        this.lab.snapshot(msg.header, now);
        const tick = view.header?.[H.tick] ?? 0;
        if (this.restoring !== null) this.restoreScreen(this.restoring, tick);
        else if (tick >= this.nextSave) {
          this.nextSave = (Math.floor(tick / SAVE_EVERY_TICKS) + 1) * SAVE_EVERY_TICKS;
          this.options.minute?.();
        }
        for (const ev of this.eventTicks.take(msg.header[H.tick], msg.events)) {
          if (ev.k === "rejected") {
            this.pending.refused(ev.seq);
            this.rejections.push({ seq: ev.seq, reason: ev.reason, tick: view.header?.[H.tick] ?? 0 });
            if (this.rejections.length > 20) this.rejections.shift();
            const cmd = this.sent.find((c) => c.seq === ev.seq);
            // 攻城打到底's own: its town decides again.
            this.assaults.refused(ev.seq);
            // 自動訓練's own train (D-098): forget it; the next snapshot decides again.
            this.autoSent = this.autoSent.filter((t) => t.seq !== ev.seq);
            // 自動蓋民居's house: the next snapshot decides again, somewhere else if the spot was refused.
            if (this.houseSent?.seq === ev.seq) {
              if (ev.reason === Reject.BadPlacement || ev.reason === Reject.GateLane || ev.reason === Reject.Crossing) this.houseSkip.add(this.houseSent.spot);
              this.houseSent = null;
            }
            const waiting = this.governWaits.townOf(ev.seq);
            if (waiting >= 0) {
              // 等錢治理's own 治理: spent the same step (自動訓練), try again; else (taken, lost) stop waiting.
              if (ev.reason === Reject.CannotAfford) this.governWaits.retry(waiting, view.header?.[H.tick] ?? 0);
              else this.endGovernWait(waiting);
              continue;
            }
            if (cmd?.c === "town_choice" && cmd.choice === TownChoice.Govern && cmd.auto !== true && ev.reason === Reject.CannotAfford) {
              // 治理 the screen thought affordable, spent the same step: the soldiers stay, and it waits (ceo 2026-10-21).
              this.army.keepStationed(ev.seq);
              const cost = this.governCost(cmd.town);
              if (cost !== null) this.startGovernWait(cmd.town, cost);
              continue;
            }
            // A refused 搶 or 治理: the soldiers stationed with it go back to 積極 and to 全軍.
            const released = this.army.refused(ev.seq);
            this.setStance(released, Stance.Aggressive);
            this.offWalls(released);
            // A gather refused at a node still there: nothing walkable round it (被圍住的資源點), not 目標不在了.
            const enclosed = cmd?.c === "gather" && ev.reason === Reject.InvalidTarget ? view.nodes.get(cmd.node) : undefined;
            const text = enclosed !== undefined && enclosed[NodeField.amount] > 0 ? enclosedText(enclosed[NodeField.kind], false) : rejectText(ev.reason, cmd);
            if (cmd?.auto !== true) this.overlays.toast(text);
          } else {
            if (ev.k === "unit_trained") {
              // A place kept for its type (D-138 B): it walks into that building, not to a group.
              const kept = this.callSlots.take(ev.type);
              if (kept !== null) this.autoCommand({ c: "garrison", u: [ev.id], building: kept });
              else this.enlist(ev.id, ev.type);
              this.trainedAt.add(ev.building);
            }
            if (ev.k === "shot") this.drawShot(ev.building, ev.target, now, ev.n ?? 1);
            if (ev.k === "poke") this.drawPoke(ev.building, ev.target, ev.n ?? 1);
            if (ev.k === "siege_shot") this.drawSiegeShot(ev);
            this.hud.onEvent(ev);
          }
        }
        this.askSiegeArt(view);
        // 敵軍接近主城 (D-141): on each snapshot, not each frame (a busy page may draw none for seconds).
        this.hud.homeNearCheck(performance.now());
        // 新手教學: whether this step is done, on each snapshot too.
        this.tutor?.snapshot();
        this.stances.settle(view.header?.[H.tick] ?? 0, (id) => (view.unitRow(id) >= 0 ? view.unitStance(id) : null));
        this.cannonsOn(view);
        this.pending.settle(view.header?.[H.tick] ?? 0);
        this.controls.setWaiting(this.pending.waiting);
        this.pruneArmy();
        this.tickGovernWaits();
        this.tickAutoArmy();
        this.tickAssaults();
        this.draftArmy();
        this.musterRecruits();
        this.checkRetreats();
        this.followCharges();
        this.updateGroupAlarms();
        if (this.placement !== null) {
          this.placement.revalidate(view.placement);
          this.warnMilitia();
          this.showPlaceButtons();
        }
        break;
      }
      case "error":
        this.lab.log.add(`error ${msg.message}`);
        this.overlays.toast(`模擬回報錯誤：${msg.message}`);
        break;
      case "game_over":
        this.lab.log.add(`game_over winner ${msg.winner} reason ${msg.reason} tick ${msg.stats.ticks}`);
        this.over = { winner: msg.winner, reason: msg.reason, ticks: msg.stats.ticks };
        this.hud.showResult(msg.winner, msg.reason, msg.stats);
        this.options.ended?.();
        break;
      case "hash":
        this.lastHash = { tick: msg.tick, hash: msg.hash };
        break;
      case "log":
        for (const w of this.logWaiters.splice(0)) w({ jsonl: msg.jsonl, hashes: msg.hashes ?? [], tick: msg.tick ?? this.currentTick() });
        break;
      case "continue_progress":
        this.options.progress?.(msg.tick, msg.toTick);
        break;
      case "continue_failed":
        this.lab.log.add(`continue_failed ${msg.reason} tick ${msg.tick} ${msg.message}`);
        this.restoring = null;
        this.options.continueFailed?.(msg.reason, msg.tick);
        break;
      default:
        break;
    }
  }

  /** The test page's clock held still (freezeClockForTest): the same frame drawn again, to compare pictures. */
  private frozenNow: number | null = null;

  private frame(): void {
    this.framesRun++;
    const now = this.frozenNow ?? performance.now();
    const dt = now - this.lastFrame;
    this.lastFrame = now;
    prof.frame(dt);
    let t = prof.t0();
    this.recognizer.update(now);
    const cam = this.camera;
    const view = this.view;
    if (cam === null || view === null || this.renderer === null) return;
    this.scrollView(cam, dt);
    cam.update(dt);
    this.renderer.paused = this.paused;
    this.edge?.update(now, cam, view.ground, view.groundVersion, view.fog, view.fogVersion);
    if (this.mode === "enter") this.enterFrame(now, cam);
    prof.add("other", t);
    t = prof.t0();
    this.renderer.draw(now, cam, this.placement);
    prof.add("draw", t);
    t = prof.t0();
    this.hud.frame(now);
    prof.add("hud", t);
    t = prof.t0();
    this.updateCursor(view, cam);
    this.frameTimes.add(dt, performance.now() - now);
    // ✓ and ✗ follow the preview on screen while the camera pinches or flings (a few style writes).
    if (this.placement?.phase === "confirm") this.showPlaceButtons();
    this.showFacing();
    prof.add("other", t);
    const header = view.header;
    this.lab.frame(now, dt, {
      hidden: document.hidden,
      paused: header !== null && header[H.paused] === 1,
      normalSpeed: header === null || header[H.speed] === SPEED_TPS.normal * 100,
      draws: takeDraws(),
      contextLost: gpu.contextLost,
    });
    if (view.curr !== null && this.readyWaiters.length > 0) {
      for (const r of this.readyWaiters.splice(0)) r();
    }
  }

  // --- gestures -----------------------------------------------------------------------

  private hitRadius(): number {
    return HIT_RADIUS_PT / (this.camera?.scale ?? 1);
  }

  private world(sx: number, sy: number): { x: number; y: number } {
    return this.camera?.screenToWorld(sx, sy) ?? { x: 0, y: 0 };
  }

  tap(x: number, y: number, count: 1 | 2): void {
    const view = this.view;
    if (view === null) return;
    // 新手教學's dim (R25 A, ceo 2026-11-15): a tap outside what is framed does nothing; drags and pinches still do.
    if (this.tutor !== null && this.placement === null && !this.tutor.tapAllowed(x, y)) {
      this.tutor.blocked();
      return;
    }
    const w = this.world(x, y);
    if (this.placement !== null) {
      this.placement.moveTo(w.x, w.y, view.placement);
      this.groundFacing();
      this.placement.release();
      this.warnMilitia();
      this.showPlaceButtons();
      return;
    }
    if (this.mode === "enter") return this.enterTap(x, y);
    this.apply(this.tapWould(x, y, count));
  }

  /**
   * What a tap at this screen point does now, on the battlefield (as tap does it, the frame of 新手教學 aside): the
   * tutorial frames only what a tap there takes (a villager behind the main city's picture is not: the tap takes the
   * city).
   */
  tapWould(x: number, y: number, count: 1 | 2 = 1): Intent[] {
    const view = this.view;
    if (view === null) return [];
    const w = this.world(x, y);
    return tapIntents(view, view.selection, this.mode, w.x, w.y, count, this.hitRadius(), UNIT_CORE_HIT_PT / (this.camera?.scale ?? 1));
  }

  /**
   * 牆上 (D-096): our units on a town's wall or on their way up (they hold a place, as the
   * simulation counts them), and its wall cells (walls and corner towers); null for a town not ours
   * (ceo: nothing about others' walls).
   */
  wallCount(town: number): { on: number; capacity: number } | null {
    const view = this.view;
    const spot = view?.knownTowns.get(town);
    const u = view?.curr?.snap.units;
    const t = view?.curr?.snap.towns;
    const o = view?.townRow(town) ?? -1;
    if (view === null || spot === undefined || u === undefined || t === undefined || o < 0) return null;
    if (view.rules.features?.walls !== true || !heldTown(t[o + TownField.owner], t[o + TownField.state], view.me)) return null;
    let on = 0;
    for (let k = 0; k < u.length; k += UNIT_STRIDE) if (u[k + UnitField.owner] === view.me && u[k + UnitField.order] === Order.Wall && u[k + UnitField.orderTarget] === town) on++;
    return { on, capacity: view.castleOf(spot)?.wall.length ?? 0 };
  }

  /** 駐軍 (station.ts): we hold some town now (the button shows then). */
  holdsTown(): boolean {
    const view = this.view;
    const t = view?.curr?.snap.towns;
    if (view === null || t === undefined) return false;
    for (let o = 0; o < t.length; o += TOWN_STRIDE) if (heldTown(t[o + TownField.owner], t[o + TownField.state], view.me)) return true;
    return false;
  }

  /** These soldiers, told to guard it, are the town's 留守 from now, on their way in too. */
  private keepIn(town: number, ids: number[]): void {
    this.army.stationAll(town, ids).forEach((n, i) => {
      if (n > 0) this.alarms.left(i, n);
    });
  }

  // --- 進駐 (D-124, D-125; game/enter.ts, ui/enter-layer.ts) ------------------------------------

  /** Those selected who can go in anywhere: alive, soldiers, not kept in a town's list. */
  private enterSelected(): EnterSoldier[] {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined) return [];
    return this.freeSelected().flatMap((id) => {
      const o = view.unitRow(id);
      return o < 0 || !isSoldier(view.unitType(id)) ? [] : [{ id, type: u[o + UnitField.type], x: u[o + UnitField.x] / CELL, y: u[o + UnitField.y] / CELL }];
    });
  }

  /** Who goes into town `town`: the selected and the rest of their groups; those another town keeps as its least stay. */
  private enterTownGoing(town: number): { go: EnterSoldier[]; kept: number[] } {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined) return { go: [], kept: [] };
    const ids = this.army.withGroups(view.selection.units).filter((id) => view.unitRow(id) >= 0 && isSoldier(view.unitType(id)));
    const units = this.soldiers();
    const kept = this.army.townsOf(ids).flatMap((from) => {
      const area = from === town ? null : this.townArea(from);
      return area === null ? [] : this.army.split(units, area, (id) => ids.includes(id), this.garrisonMin(from)).kept;
    });
    const here = this.army.garrisonOf(town);
    const go = ids.filter((id) => !kept.includes(id) && !here.includes(id));
    return {
      kept,
      go: go.map((id) => {
        const o = view.unitRow(id);
        return { id, type: u[o + UnitField.type], x: u[o + UnitField.x] / CELL, y: u[o + UnitField.y] / CELL };
      }),
    };
  }

  /** The places of ours 進駐 can show now, with who goes in. */
  private enterChoices(): EnterChoice[] {
    const view = this.view;
    const snap = view?.curr?.snap;
    if (view === null || snap === undefined) return [];
    const selected = this.enterSelected();
    const out: EnterChoice[] = [];
    const t = snap.towns;
    for (let o = 0; o < t.length; o += TOWN_STRIDE) {
      if (!heldTown(t[o + TownField.owner], t[o + TownField.state], view.me)) continue;
      const id = t[o + TownField.id];
      const spot = view.knownTowns.get(id);
      const box = spot === undefined ? null : view.castleBox(spot);
      if (spot === undefined || box === null) continue;
      const { go, kept } = this.enterTownGoing(id);
      const name = spot.size === TownSize.Large ? "大城" : "小鎮";
      const corners = [
        { x: box.x0 * TILE_PX, y: box.y0 * TILE_PX },
        { x: (box.x1 + 1) * TILE_PX, y: box.y0 * TILE_PX },
        { x: (box.x1 + 1) * TILE_PX, y: (box.y1 + 1) * TILE_PX },
        { x: box.x0 * TILE_PX, y: (box.y1 + 1) * TILE_PX },
      ];
      out.push({ kind: "town", town: id, id: `t${id}`, name, corners, big: true, top: null, plan: townPlan(go, kept.length, view.rules.features?.walls === true) });
    }
    const b = snap.buildings;
    const hides = garrisonTypes(view.rules);
    for (let o = 0; o < b.length; o += BUILDING_STRIDE) {
      if (b[o + BuildingField.owner] !== view.me || b[o + BuildingField.progress] < 1000) continue;
      const type = b[o + BuildingField.type];
      const id = b[o + BuildingField.id];
      const outpost = type === BuildingType.Outpost && outpostSlots(view.rules) > 0;
      const holds = holdsOf(view.rules, type);
      if (!outpost && holds <= 0) continue;
      const f = view.footprint(b, o);
      const name = BUILDING_NAME[type] ?? "建築";
      const cap = outpost ? outpostSlots(view.rules) : holds;
      const taken = outpost ? b[o + BuildingField.posted] : b[o + BuildingField.soldiers] + this.hidingComing(id);
      // Those in it or on their way to it already neither go nor stay.
      const others = selected.filter((s) => {
        const r = view.unitRow(s.id);
        const order = snap.units[r + UnitField.order];
        return !((order === Order.Garrison || order === Order.Post) && snap.units[r + UnitField.orderTarget] === id);
      });
      const plan = buildingPlan(others, { name, x: f.x + f.w / 2, y: f.y + f.h / 2, cap, room: cap - taken }, outpost ? [POST_TYPE] : hides);
      const corners = [
        { x: f.x * TILE_PX, y: f.y * TILE_PX },
        { x: (f.x + f.w) * TILE_PX, y: f.y * TILE_PX },
        { x: (f.x + f.w) * TILE_PX, y: (f.y + f.h) * TILE_PX },
        { x: f.x * TILE_PX, y: (f.y + f.h) * TILE_PX },
      ];
      out.push({ kind: outpost ? "post" : "hide", building: id, id: `b${id}`, name, corners, big: false, top: this.renderer?.buildingTop(id) ?? null, plan });
    }
    return out;
  }

  /** The choices looked at again (a few times a second): the tags, the rings, the prompt. Off when nobody selected can go any more. */
  private enterRefresh(): void {
    const view = this.view;
    if (view === null) return;
    const selected = this.enterSelected();
    // Nobody left who could go anywhere (those kept in a town still can: into another, as 駐軍 did).
    if (this.army.withGroups(view.selection.units).every((id) => view.unitRow(id) < 0 || !isSoldier(view.unitType(id)))) {
      this.setMode("normal");
      return;
    }
    this.enterNow = this.enterChoices();
    this.enterLayer.setPlaces(
      this.enterNow.map((c) => ({ id: c.id, name: c.name, corners: c.corners, top: c.top, big: c.big, off: c.plan.off, head: c.plan.head, sub: c.plan.sub, chip: c.plan.chip, short: c.plan.short, say: `${c.name}${c.plan.head}${c.plan.sub ?? ""}` })),
    );
    this.renderer?.setEnterRings(this.enterNow.map((c) => ({ id: c.id, corners: c.corners, off: c.plan.off })));
    // Rule 12: nowhere to go, here or off the screen: why, and only 取消.
    const open = this.enterNow.some((c) => !c.plan.off);
    const full = this.enterNow.some((c) => c.plan.off && c.plan.full);
    const types = selected.length > 0 ? selected.map((s) => s.type) : this.enterTownGoing(-1).go.map((s) => s.type);
    const text = open ? ENTER_PROMPT : enterNowhereText(types, full, view.rules);
    if (text !== this.enterPrompt) {
      this.enterPrompt = text;
      this.overlays.showPrompt(text, [{ label: "取消", onTap: () => this.setMode("normal") }]);
    }
  }

  /** Every frame while picking. */
  private enterFrame(now: number, camera: Camera): void {
    if (now >= this.enterRefreshAt) {
      this.enterRefreshAt = now + ENTER_REFRESH_MS;
      this.enterRefresh();
      if (this.mode !== "enter") return;
    }
    const pan = this.enterPan;
    if (pan !== null) {
      const k = pan.ms <= 0 ? 1 : Math.min(1, (now - pan.at) / pan.ms);
      const ease = k * k * (3 - 2 * k);
      const here = camera.worldToScreen(pan.x, pan.y);
      const wantX = pan.fromX + (pan.toX - pan.fromX) * ease;
      const wantY = pan.fromY + (pan.toY - pan.fromY) * ease;
      camera.panBy(wantX - here.x, wantY - here.y);
      if (k >= 1) {
        this.enterPan = null;
        this.renderer?.flashEnterRing(pan.id, now);
      }
    }
    // The squad's middle on the screen (rule 2: the nearest building first): all of theirs, those kept in a town too.
    const view = this.view;
    if (view === null) return;
    let x = 0;
    let y = 0;
    let n = 0;
    for (const id of this.army.withGroups(view.selection.units)) {
      const o = view.unitRow(id);
      if (o < 0 || !isSoldier(view.unitType(id))) continue;
      const at = view.unitPos(o);
      const p = camera.worldToScreen(at.x, at.y);
      x += p.x;
      y += p.y;
      n++;
    }
    this.enterLayer.frame(now, camera, n === 0 ? [camera.width / 2, camera.height / 2] : [x / n, y / n]);
  }

  /** An arrow tapped (rule 10): the camera to that building, its ring flashes; still picking, no order. */
  private enterGoTo(id: string): void {
    const camera = this.camera;
    const c = this.enterNow.find((v) => v.id === id);
    if (camera === null || c === undefined) return;
    camera.stop();
    const x = c.corners.reduce((a, p) => a + p.x, 0) / c.corners.length;
    const y = c.corners.reduce((a, p) => a + p.y, 0) / c.corners.length;
    const from = camera.worldToScreen(x, y);
    const to = this.enterLayer.freeMiddle();
    const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    this.enterPan = { id, x, y, fromX: from.x, fromY: from.y, toX: to.x, toY: to.y, at: performance.now(), ms: still ? 0 : ENTER_PAN_MS };
  }

  /** A tap while picking: on a place (its ring, tag or small tag) they go in; a grey one says why; elsewhere, what to tap. */
  private enterTap(sx: number, sy: number): void {
    const view = this.view;
    if (view === null) return;
    let id = this.enterLayer.tapAt(sx, sy);
    // Nothing there: what can be entered looked at again now (a town just taken, a building just
    // finished: the tags are a quarter of a second behind), and the tap once more.
    if (id === null && this.camera !== null) {
      this.enterRefreshAt = 0;
      this.enterFrame(performance.now(), this.camera);
      id = this.enterLayer.tapAt(sx, sy);
    }
    const c = this.enterNow.find((v) => v.id === id);
    if (c === undefined) {
      this.toast(ENTER_WRONG_TARGET);
      return;
    }
    if (c.plan.off) {
      this.toast(c.plan.why ?? ENTER_WRONG_TARGET);
      return;
    }
    this.enterInto(c, true);
  }

  /**
   * Those selected into place `c`, lit, as its tag says (進駐's tap; the mouse's right click, R26 06 a): the order, those
   * who went out of what is selected (a town: all of their soldiers), what is said. `end`: out of picking (進駐's tap).
   */
  private enterInto(c: EnterChoice, end: boolean): void {
    const view = this.view;
    if (view === null) return;
    const went = c.plan.go;
    // Out of what is selected (the user's reports: a next order for those selected would take them out again).
    const leave = (ids: readonly number[]) => {
      view.selection = { ...view.selection, units: view.selection.units.filter((u) => !ids.includes(u)) };
    };
    if (c.kind === "town") {
      const spot = view.knownTowns.get(c.town);
      if (spot === undefined) return;
      const { go, kept } = this.enterTownGoing(c.town);
      const ids = go.map((s) => s.id);
      // Every soldier of theirs out of what is selected: those going, those already in this town and
      // those another town keeps back (as 駐軍 did): a next order would take them out of it.
      leave(this.army.withGroups(view.selection.units).filter((u) => view.unitRow(u) >= 0 && isSoldier(view.unitType(u))));
      if (end) this.apply([{ kind: "endMode" }]);
      if (ids.length === 0) return;
      this.command({ c: "guard", u: ids, town: c.town });
      this.keepIn(c.town, ids);
      const done = `${ids.length} 名駐軍在${spot.size === TownSize.Large ? "大城" : "小鎮"}：敵人來了會反擊，不追出城`;
      this.toast(kept.length > 0 ? `${done}，原本的城留 ${kept.length} 名守城` : done, "ok");
      return;
    }
    const cmd: CommandBody = c.kind === "post" ? { c: "post", u: went, building: c.building } : { c: "garrison", u: went, building: c.building };
    this.apply(end ? [{ kind: "command", cmd }, { kind: "endMode" }] : [{ kind: "command", cmd }]);
    leave(went);
    this.toast(c.kind === "post" ? `${went.length} 名槍兵${outpostHide(view.rules) ? "躲進" : "去駐守"}哨所` : `${went.length} 名躲進${c.name}`);
  }

  /** For the test page. */
  enterForTest(): ReturnType<EnterLayer["forTest"]> & { prompt: string } {
    return { ...this.enterLayer.forTest(), prompt: this.mode === "enter" ? this.enterPrompt : "" };
  }

  longPress(x: number, y: number): LongPressResult {
    const view = this.view;
    if (view === null) return "none";
    // Nothing done (placing a building; a building or an enemy under the finger): a quick tap that a busy page read
    // late is still a tap (gestures.ts).
    if (this.placement !== null) return "ignored";
    // 新手教學's dim (R25): kept off outside the frame, which has flashed for it; so no tap after it either (none).
    if (this.tutor !== null && !this.tutor.tapAllowed(x, y)) {
      this.tutor.blocked();
      return "none";
    }
    const w = this.world(x, y);
    const kind = longPressKind(view, w.x, w.y, this.hitRadius());
    if (kind === "wheel") {
      const pick = view.pick(w.x, w.y, this.hitRadius());
      if (pick === null) return "ignored";
      if (!view.selection.units.includes(pick.id)) this.apply([{ kind: "select", units: [pick.id] }]);
      this.openWheel(x, y, pick.type);
    }
    return kind === "none" ? "ignored" : kind;
  }

  pressCue(x: number, y: number, on: boolean): void {
    this.overlays.showCue(x, y, on);
  }

  /** A long press's wheel, closed: the finger was up before the hold was long (gestures.ts). */
  closeWheel(): void {
    this.overlays.closeWheel();
  }

  /**
   * The mouse's left click (R26 06 B): it selects, never orders (intent.ts selectIntents). Placing a building or
   * choosing a place (進駐, 攻擊, 移動, 集合點), it picks the place, as a tap.
   */
  click(x: number, y: number, count: 1 | 2): void {
    const view = this.view;
    if (view === null) return;
    if (this.placement !== null || this.mode !== "normal") return this.tap(x, y, count);
    if (this.tutor !== null && !this.tutor.tapAllowed(x, y)) {
      this.tutor.blocked();
      return;
    }
    const w = this.world(x, y);
    this.apply(selectIntents(view, w.x, w.y, count, this.hitRadius()));
  }

  /**
   * The mouse's right click (R26 06 B): the order a tap would give the units selected; what is selected stays (ceo
   * 2026-11-20), but for those who went into a place of ours (enterByClick). With no units selected, nothing. Placing
   * a building, 取消; choosing a place, that place (as the left button).
   */
  order(x: number, y: number): void {
    const view = this.view;
    if (view === null) return;
    // A building being placed: 取消, as ✗ (ceo 2026-11-20). Picking a place (攻擊, 移動, 進駐, 集結點): that place, as the
    // left button (ceo 2026-11-20: one who orders with the right button presses Q, then the right button on an enemy).
    if (this.placement !== null) return this.cancelPlacement();
    if (this.mode !== "normal") return this.tap(x, y, 1);
    if (this.tutor !== null && !this.tutor.tapAllowed(x, y)) {
      this.tutor.blocked();
      return;
    }
    const plan = this.rightPlan(x, y);
    if (plan === null) return;
    const c = plan.enter;
    if (c !== null && !c.plan.off) {
      this.enterInto(c, false);
      this.apply(withoutUnits(plan.orders, plan.taken));
      return;
    }
    if (c !== null && c.plan.full && c.plan.why !== null) this.toast(c.plan.why);
    this.apply(plan.orders);
  }

  /**
   * The mouse's right button at (x, y), worked out and not done (Game.order does it; the cursor shows it, R26 05): the
   * orders a tap would give the units selected (commandIntents), and the place of ours 進駐 goes into there, if any.
   *
   * A place of ours (R26 06 a, ceo 2026-11-20: 「右鍵點自己能進駐的地方：進得去的進駐，進不去的走到旁邊」), where the
   * click is a walk there (an enemy in our town is still 攻擊, a tree 採集, a farmer's building with work 修): lit
   * (`enter` not off), `taken` go in and out of what is selected (a town: as its tag says, those another town keeps
   * stay), the rest walk there; grey, all walk there, as before (full: Game.order says so; their kind cannot, they are
   * in it already, or their town keeps them: the order says that itself).
   */
  private rightPlan(x: number, y: number): { orders: Intent[]; enter: EnterChoice | null; taken: number[] } | null {
    const view = this.view;
    if (view === null) return null;
    const w = this.world(x, y);
    const r = this.hitRadius();
    const orders = commandIntents(view, view.selection, w.x, w.y, r, UNIT_CORE_HIT_PT / (this.camera?.scale ?? 1));
    const none = { orders, enter: null, taken: [] };
    if (!enterOn(view.rules)) return none;
    if (!walkingTo(orders, toCell(w.x), toCell(w.y)).some((id) => isSoldier(view.unitType(id)))) return none;
    const pick = view.pick(w.x, w.y, r);
    const choices = this.enterChoices();
    const at = enterPlaceAt(choices, pick !== null && pick.kind === "building" && pick.owner === view.me ? pick.id : null, w.x, w.y);
    const c = choices.find((v) => v.id === at);
    if (c === undefined) return none;
    const taken = c.plan.off ? [] : c.kind === "town" ? this.army.withGroups(view.selection.units).filter((u) => isSoldier(view.unitType(u))) : c.plan.go;
    return { orders, enter: c, taken };
  }

  /**
   * 游標 (R26 05): the battlefield's cursor (style.css .cur-*), worked out again as the mouse moves, a snapshot comes (an
   * enemy walks in under a mouse held still), the selection, the mode, a building being placed or the camera changes.
   */
  private updateCursor(view: GameView, cam: Camera): void {
    const h = this.hover;
    const sel = view.selection;
    const key = h === null ? "" : `${h.x},${h.y}|${this.mode}|${this.placement !== null}|${sel.units.length},${sel.units[0] ?? -1},${sel.units.at(-1) ?? -1},${sel.building ?? -1}|${cam.x},${cam.y},${cam.scale}`;
    if (key === this.cursorKey && view.curr === this.cursorSnap) return;
    this.cursorKey = key;
    this.cursorSnap = view.curr;
    const kind = h === null ? null : this.cursorAt(h.x, h.y);
    if (kind === this.cursorKind) return;
    this.cursorKind = kind;
    const c = this.app.canvas.classList;
    for (const k of CURSOR_KINDS) c.toggle(`cur-${k}`, k === kind);
  }

  /** 游標 (tests): the cursor now; null, the arrow. */
  get cursorForTest(): CursorKind | null {
    return this.cursorKind;
  }

  /**
   * 游標 (R26 05, input/cursor.ts): what the right button would do at (x, y) now, as Game.order would (rightPlan); null,
   * the arrow: picking a place, placing a building, or where 新手教學 takes no tap.
   */
  cursorAt(x: number, y: number): CursorKind | null {
    if (this.placement !== null || this.mode !== "normal") return null;
    if (this.tutor !== null && !this.tutor.tapAllowed(x, y)) return null;
    const plan = this.rightPlan(x, y);
    const view = this.view;
    return plan === null || view === null ? null : cursorFor(plan.orders, plan.enter !== null && !plan.enter.plan.off, (id) => view.farmed(id));
  }

  /**
   * 快捷鍵 (R26 02 B, with a mouse): Esc the game's own (escape); while a dialog is up, nothing else (its buttons take
   * no keys); otherwise the interface presses the key's button (Hud.hotkey). True: the key did something.
   */
  private hotkey(k: HotKey): boolean {
    if (k.kind === "escape") return this.escape();
    if (this.hud.dialogOpen || document.querySelector(".tut-confirm:not([hidden])") !== null) return false;
    return this.hud.hotkey(k);
  }

  /**
   * Esc (R26 02, ceo 2026-11-20): the first of these there is, one a press. A dialog shut (as its 取消; the result
   * screen stays); a building being placed, 取消 (as ✗); a place being picked, the prompt's 取消 (攻擊, 移動: they stop
   * and hold, D-054); 更多, ？, 軍團畫面 or 建造's page shut; the selection cleared (as ✕); else 選單.
   */
  escape(): boolean {
    if (this.hud.shutDialog()) return true;
    if (document.querySelector(".tut-confirm:not([hidden])") !== null) return false;
    if (this.placement !== null) {
      this.cancelPlacement();
      return true;
    }
    if (this.mode !== "normal") {
      if (this.mode === "advance" || this.mode === "retreat") this.cancelToHold();
      else this.setMode("normal");
      return true;
    }
    if (this.hud.shutOne()) return true;
    const view = this.view;
    if (view !== null && (view.selection.units.length > 0 || view.selection.building !== null || view.inspected !== null || this.groupView !== null)) {
      this.hud.clearSelection();
      return true;
    }
    this.hud.openMenu();
    return true;
  }

  /** The mouse's middle button dragged: the view, 1 to 1, even while a building is being placed. */
  drag(dx: number, dy: number): void {
    this.camera?.panBy(dx, dy);
    this.tutor?.panned();
  }

  dragEnd(vx: number, vy: number): void {
    this.camera?.fling(vx, vy);
  }

  /** The arrow keys and the window's edge (R26 06 B): the view along, at SCROLL_PX_PER_S. */
  private scrollView(cam: Camera, dt: number): void {
    const v = this.viewScroll.velocity(innerWidth, innerHeight, document.hasFocus(), this.recognizer.state === "box");
    if (v.x === 0 && v.y === 0) return;
    const ms = Math.min(dt, 100);
    cam.panBy(-v.x * ms, -v.y * ms);
    this.tutor?.panned();
  }

  panStart(x: number, y: number): void {
    if (this.placement !== null) this.moveGhost(x, y);
  }

  pan(dx: number, dy: number, x: number, y: number): void {
    if (this.placement !== null) this.moveGhost(x, y);
    else {
      this.camera?.panBy(dx, dy);
      this.tutor?.panned();
    }
  }

  panEnd(vx: number, vy: number): void {
    if (this.placement !== null) {
      this.placement.release();
      this.showPlaceButtons();
    } else {
      this.camera?.fling(vx, vy);
    }
  }

  box(x0: number, y0: number, x1: number, y1: number, phase: "start" | "move" | "end" | "cancel"): void {
    // The mouse's left button dragged while a building is placed (R26 06 B): it drags the building, as a finger does.
    if (this.placement !== null) {
      if (phase === "start" || phase === "move") this.moveGhost(x1, y1);
      else if (phase === "end") {
        this.placement.release();
        this.showPlaceButtons();
      }
      return;
    }
    if (phase === "cancel") {
      this.overlays.hideBox();
      return;
    }
    this.overlays.showBox(x0, y0, x1, y1);
    if (phase !== "end") return;
    this.overlays.hideBox();
    const view = this.view;
    if (view === null) return;
    // The box as the screen shows it, on the plane (as a diamond it is no box of cells: D-085).
    const cam = this.camera;
    if (cam === null) return;
    const a = cam.screenToPlane(x0, y0);
    const b = cam.screenToPlane(x1, y1);
    this.apply([{ kind: "select", units: boxSelect(view, a.x, a.y, b.x, b.y) }]);
  }

  pinchStart(): void {
    this.camera?.stop();
  }

  pinch(cx: number, cy: number, factor: number, dx: number, dy: number): void {
    const cam = this.camera;
    if (cam === null) return;
    cam.panBy(dx, dy);
    cam.zoomAt(cx, cy, cam.scale * factor);
    this.tutor?.pinched();
  }

  pinchEnd(): void {}

  // --- intents, modes, wheel, placement --------------------------------------------

  apply(intents: Intent[]): void {
    const view = this.view;
    if (view === null) return;
    for (const it of intents) {
      // Selecting anything else closes the 軍團畫面 (showGroup opens it again after its own select).
      if (it.kind === "select" || it.kind === "selectBuilding" || it.kind === "clear" || it.kind === "inspect") {
        this.groupView = null;
        this.beforeGroup = [];
      }
      switch (it.kind) {
        case "select":
          if (view.selection.building !== null || view.selection.units.join(",") !== it.units.join(",")) view.selectionEpoch++;
          view.selection = { units: it.units, building: null };
          view.inspected = null;
          break;
        case "selectBuilding":
          if (view.selection.building !== it.id || view.selection.units.length > 0) view.selectionEpoch++;
          view.selection = { units: [], building: it.id };
          view.inspected = null;
          break;
        case "inspect":
          view.inspected = it.pick;
          this.overlays.toast(this.describe(it.pick));
          // A town of ours still waiting for 搶 or 治理: the choice again (GDD §10, after 稍後再決定 or 重設).
          // Not once chosen while paused (R6-31: it waits for 繼續).
          // Not while it waits for 治理's cost (等錢治理): its panel has 搶 and 取消.
          if (it.pick.kind === "town" && view.townAwaitsMyChoice(it.pick.id) && this.pending.townChoice(it.pick.id) === null && !this.governWaits.has(it.pick.id)) this.hud.openTownChoice(it.pick.id);
          break;
        case "clear":
          if (view.selection.building !== null || view.selection.units.length > 0) view.selectionEpoch++;
          view.selection = { units: [], building: null };
          view.inspected = null;
          break;
        case "command": {
          // 被圍住的資源點 (ceo 2026-12-05): a gather at one with nothing walkable round it goes to the nearest open one of its kind, or nowhere.
          let cmd = it.cmd;
          if (cmd.c === "gather") {
            const to = this.openGather(cmd.node);
            if (to === null) break;
            if (to !== cmd.node) cmd = { ...cmd, node: to };
          }
          this.command(cmd);
          this.markCommand(cmd);
          if (cmd.c === "repair" && view.buildingRepairLocked(cmd.building)) this.overlays.toast(REPAIR_LOCKED_TEXT);
          break;
        }
        case "townAttack":
          // 點城鎮＝攻擊這座城 (D-100): once on this device.
          if (!loadHintSeen(KEEP_HINT_KEY)) {
            saveHintSeen(KEEP_HINT_KEY);
            this.overlays.toast(KEEP_HINT_TEXT);
          }
          break;
        case "endMode":
          this.setMode("normal");
          break;
      }
    }
    // Another building selected (or none): a depot's message about the one before goes.
    if (this.depotToast !== null && view.selection.building !== this.depotToast.building) {
      this.overlays.clearToast(this.depotToast.text);
      this.depotToast = null;
    }
  }

  /** What a tapped thing is, for the message line (nothing of yours was selected). */
  private describe(p: Pick): string {
    const view = this.view;
    if (view === null) return "";
    const whose = p.owner === view.me ? "我方" : p.owner === NEUTRAL ? "中立" : p.owner === NO_OWNER ? "" : "敵方";
    switch (p.kind) {
      case "node": {
        const row = view.nodes.get(p.id);
        const res = ["木", "金", "糧"][p.type] ?? "";
        return `${NODE_NAME[p.type] ?? "資源"}（${res}）剩 ${row?.[NodeField.amount] ?? "?"}：下面可以派村民過來`;
      }
      case "unit":
        return `${whose}${UNIT_NAME[p.type] ?? "單位"}`;
      case "building":
        return `${whose}${buildingName(p.type, view.rules) ?? "建築"}`;
      case "town":
        return `${p.type === 1 ? "大城" : "小鎮"}${whose === "" ? "" : `（${whose}）`}`;
    }
  }

  /** Flash a ring where an order goes, so the player sees it was sent. */
  private markCommand(cmd: CommandBody): void {
    const view = this.view;
    const r = this.renderer;
    if (view === null || r === null) return;
    // The frames' clock (held still on the test page: the ring then stays, to be compared).
    const now = this.frozenNow ?? performance.now();
    // R18-01 乙: those ordered flash their rings.
    if ("u" in cmd && Array.isArray(cmd.u)) r.ack(cmd.u, now);
    const cell = (x: number, y: number) => ({ x: (x + 0.5) * TILE_PX, y: (y + 0.5) * TILE_PX });
    let at: { x: number; y: number } | null = null;
    let color = 0xffffff;
    switch (cmd.c) {
      case "move":
        at = cell(cmd.x, cmd.y);
        break;
      case "retreat":
        at = cell(cmd.x, cmd.y);
        color = 0x9cc4ff;
        break;
      case "rally":
        at = cell(cmd.x, cmd.y);
        color = 0xfff3b0;
        break;
      case "gather": {
        const row = view.nodes.get(cmd.node);
        if (row !== undefined) at = cell(row[NodeField.cellX], row[NodeField.cellY]);
        color = 0xf2c230;
        break;
      }
      case "attack": {
        const o = view.unitRow(cmd.target);
        if (o >= 0) at = view.unitPos(o);
        else at = this.buildingCentre(cmd.target);
        color = 0xff5a4f;
        break;
      }
      case "repair":
        at = this.buildingCentre(cmd.building);
        color = 0x4fd06a;
        break;
      case "cast":
        at = { x: (cmd.fx * TILE_PX) / 1024, y: (cmd.fy * TILE_PX) / 1024 };
        color = 0xff8a2a;
        break;
      default:
        break;
    }
    if (at !== null) r.mark(at.x, at.y, color, now);
  }

  /**
   * 攻城砲 (D-099, `siege_shot`): its stone from the engine when we see it, else from `from`'s side
   * (game/siege.ts), landing at `lands`; thrown at this snapshot's tick.
   */
  private drawSiegeShot(ev: Extract<SimEvent, { k: "siege_shot" }>): void {
    const view = this.view;
    if (view === null || this.renderer === null) return;
    const o = view.unitRow(ev.u);
    const u = view.curr?.snap.units;
    const engine = o < 0 || u === undefined ? null : { ...(({ x, y }) => ({ x: x / TILE_PX, y: y / TILE_PX }))(view.unitPos(o)), facing: u[o + UnitField.facing] };
    // art-v6's stone (effects siege_stone): from the engine's arm, its arc, from afar as ui drew it.
    const look = this.renderer.stoneLook(o < 0 || u === undefined ? null : u[o + UnitField.owner]);
    const stone = stoneOf(ev, engine, view.header?.[H.tick] ?? 0, (fixed) => fixed / CELL, look);
    if (stone !== null) this.renderer.siegeShot(stone);
  }

  /** 射箭 (round 7, `shot`): an arrow from the building's centre to the unit it shot at; a town gate's from its tower (D-096 shoot_at_m). */
  private drawShot(building: number, target: number, now: number, n = 1): void {
    const view = this.view;
    const from = this.buildingCentre(building);
    const o = view?.unitRow(target) ?? -1;
    if (view === null || this.renderer === null || from === null || o < 0) return;
    const to = view.unitPos(o);
    const b = view.curr?.snap.buildings;
    const row = view.buildingRow(building);
    const tower = b !== undefined && row >= 0 && b[row + BuildingField.type] === BuildingType.Gate ? this.renderer.gateShootFrom(b[row + BuildingField.cellX], b[row + BuildingField.cellY], to.x, to.y) : null;
    // 真的箭 (R8-35 B, art-v6): from where its picture's arrows leave (a gate's tower, a main city's,
    // an arrow tower's or a keep's shoot_at_m) to the chest, at the arrow's speed, no flash.
    if (this.renderer.realArrows) {
      const at = tower ?? (row >= 0 ? this.renderer.buildingShootFrom(row, to.x, to.y) : null);
      this.renderer.arrow(at?.x ?? from.x, at?.y ?? from.y, at?.lift ?? 0, to.x, to.y, now, n);
      return;
    }
    this.renderer.shot(tower?.x ?? from.x, tower?.y ?? from.y, to.x, to.y, now, n, tower?.lift ?? 0);
  }

  /** Spearmen hiding in an outpost poked `target` (D-121): that many of those on its walk thrust at it. */
  private drawPoke(building: number, target: number, n: number): void {
    const o = this.view?.unitRow(target) ?? -1;
    if (this.view === null || this.renderer === null || o < 0) return;
    const to = this.view.unitPos(o);
    this.renderer.poke(building, to.x, to.y, n);
  }

  private buildingCentre(id: number): { x: number; y: number } | null {
    const view = this.view;
    const o = view?.buildingRow(id) ?? -1;
    const b = view?.curr?.snap.buildings;
    if (view === null || o < 0 || b === undefined) return null;
    const c = view.footprintCentre(b, o);
    return { x: c.x * TILE_PX, y: c.y * TILE_PX };
  }

  /**
   * 整理隊形 (D-095): the soldiers selected re-form where they are, spearmen in front, ranged next,
   * mages last, at their spacing, facing the way reform.ts picks: standing together, the
   * simulation's re-forming in place with that `face`; spread out, a walk of one cell that way
   * (the simulation lays a walk's formation out facing its way), which gathers them; with nothing
   * to face, the re-forming in place without `face`, which keeps the way they face now. Not with
   * an enemy within REFORM_CLEAR_CELLS (reform.ts): a line says why, and nothing is sent.
   */
  reform(): void {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined) return;
    const soldiers = this.freeSelected().filter((id) => isSoldier(view.unitType(id)) && !isHiding(view.unitOrder(id)));
    if (soldiers.length === 0) return;
    const at = soldiers.map((id) => {
      const o = view.unitRow(id);
      return { x: u[o + UnitField.x] / CELL, y: u[o + UnitField.y] / CELL };
    });
    const inSight = this.enemiesInSight(view);
    if (enemyTooClose(at, inSight)) {
      this.toast(REFORM_TEXT.near);
      return;
    }
    const centre = { x: at.reduce((n, p) => n + p.x, 0) / at.length, y: at.reduce((n, p) => n + p.y, 0) / at.length };
    const n = view.map.size;
    const { dir, from } = reformFacing(centre, this.groupOrder(soldiers), this.enemyCity(view), { x: n / 2, y: n / 2 });
    // The formation command re-forms them at the spacing most of them have (PROTOCOL.md 第三輪): the way they face now, or `face`.
    const loose = soldiers.filter((id) => (u[view.unitRow(id) + UnitField.flags] & UnitFlag.Loose) !== 0).length * 2 > soldiers.length;
    const states = soldiers.map((id) => {
      const order = u[view.unitRow(id) + UnitField.order];
      return order === Order.Move || order === Order.Retreat ? "march" : order === Order.Attack ? "attack" : "stand";
    });
    const mode = reformMode(states, oneCluster(at), dir !== null);
    if (mode === "walk" && dir !== null) {
      // Spread out (spearmen gone after the enemy): a walk of one cell gathers them into one.
      const c = reformCell(centre, dir);
      this.command({ c: "retreat", u: soldiers, x: c.x, y: c.y });
    } else {
      const face = dir === null ? {} : { face: dir16(Math.round(dir.x * 1024), Math.round(dir.y * 1024)) };
      this.command({ c: "formation", u: soldiers, loose, ...face, ...(mode === "ranks" ? { ranks: true } : {}) });
    }
    this.toast(mode === "ranks" ? REFORM_TEXT.march : REFORM_TEXT[from]);
  }

  /**
   * 整理隊形's order for these soldiers (the user 2026-10-24: 面向前進的方向): the first one's move,
   * attack or retreat now (the snapshot's), else the latest sent to any of them; null when none was
   * ever sent anywhere (fresh from training). An attack goes where its target is now, if we see it.
   */
  private groupOrder(soldiers: readonly number[]): GroupOrder | null {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined) return null;
    const n = view.map.size;
    for (const id of soldiers) {
      const o = view.unitRow(id);
      const order = o < 0 ? Order.None : u[o + UnitField.order];
      const target = o < 0 ? -1 : u[o + UnitField.orderTarget];
      const went = this.lastSent.get(id)?.went ?? null;
      if ((order === Order.Move || order === Order.Retreat) && target >= 0) return { to: { x: (target % n) + 0.5, y: Math.floor(target / n) + 0.5 }, went };
      const at = order === Order.Attack ? this.targetCell(target) : null;
      if (at !== null) return { to: at, went };
    }
    let latest: { to: Spot | null; target: number | null; went: Spot; seq: number } | null = null;
    for (const id of soldiers) {
      const s = this.lastSent.get(id);
      if (s !== undefined && (latest === null || s.seq > latest.seq)) latest = s;
    }
    if (latest === null) return null;
    const to = latest.target === null ? latest.to : (this.targetCell(latest.target) ?? latest.to);
    return to === null ? null : { to, went: latest.went };
  }

  /**
   * 攻城砲 (D-099): their atlases once one is first seen in this game, ours or anyone's (drawn as shapes
   * until they are in), not as soon as the rules have them (SIEGE on with art-v6): most games have
   * none for a long while, and a page left in the middle of loading them throws on WebKit.
   */
  private askSiegeArt(view: GameView): void {
    const u = view.curr?.snap.units;
    if (this.siegeArtAsked || u === undefined || features(view.rules).siege !== true) return;
    for (let o = 0; o < u.length; o += UNIT_STRIDE) {
      if (u[o + UnitField.type] !== UnitType.Siege) continue;
      this.siegeArtAsked = true;
      void this.options.art?.addAtlases(SIEGE_ATLASES);
      return;
    }
  }

  /** Enemies in sight now (cells): units of the other players and the towns' militia. */
  private enemiesInSight(view: GameView): Spot[] {
    const u = view.curr?.snap.units;
    const out: Spot[] = [];
    if (u === undefined) return out;
    for (let o = 0; o < u.length; o += UNIT_STRIDE) {
      if (u[o + UnitField.owner] === view.me) continue;
      out.push({ x: u[o + UnitField.x] / CELL, y: u[o + UnitField.y] / CELL });
    }
    return out;
  }

  /**
   * 局後統計 (R13-02, b2 2026-11-07): what this side knew of the map for the page's names and places: the towns known
   * (a random map's explored ones), how many there are when that is known (the fixed map), the main cities known.
   * The timeline's `places` (core #425) lays them all open once the simulation sends it (ui/stats/model.ts withPlaces).
   */
  statsWorld(): StatsWorld | null {
    const view = this.view;
    if (view === null) return null;
    const city = (p: number) => {
      const s = view.map.spawns.find((x) => x.player === p);
      if (s !== undefined) return { cellX: s.cellX, cellY: s.cellY };
      const e = p === view.me ? null : this.enemyCity(view);
      return e === null ? null : { cellX: Math.floor(e.x), cellY: Math.floor(e.y) };
    };
    return {
      me: view.me,
      towns: view.knownTowns,
      townCount: (view.map.mode ?? "fixed") === "fixed" ? view.map.towns.length : null,
      cities: [city(0), city(1)],
      mapSize: view.map.size,
      projection: view.projection,
      mapLabel: MAP_LABEL[this.options.map] ?? "",
    };
  }

  /** The enemy's main city if this side knows where it is (seen, remembered), else null. */
  private enemyCity(view: GameView): Spot | null {
    const b = view.curr?.snap.buildings;
    if (b === undefined) return null;
    for (let o = 0; o < b.length; o += BUILDING_STRIDE) {
      if (b[o + BuildingField.type] !== BuildingType.MainCity || b[o + BuildingField.owner] === view.me) continue;
      const size = view.rules.buildings[BuildingType.MainCity]?.size ?? 4;
      return { x: b[o + BuildingField.cellX] + size / 2, y: b[o + BuildingField.cellY] + size / 2 };
    }
    return null;
  }

  /**
   * D-095 (「拿掉，永遠自動」): a mage of ours with its cannon off (a game saved before, when it could
   * be turned off) gets it on again, once; the log keeps the order, so the replay is the same.
   */
  private cannonsOn(view: GameView): void {
    const u = view.curr?.snap.units;
    if (u === undefined || this.restoring !== null) return;
    const off: number[] = [];
    for (let o = 0; o < u.length; o += UNIT_STRIDE) {
      const id = u[o + UnitField.id];
      if (u[o + UnitField.owner] !== view.me || u[o + UnitField.type] !== UnitType.Mage || (u[o + UnitField.flags] & UnitFlag.Autocast) !== 0 || this.autocastAsked.has(id)) continue;
      off.push(id);
      this.autocastAsked.add(id);
    }
    if (off.length > 0) this.autoCommand({ c: "autocast", u: off, on: true });
  }

  /** Where each was sent (移動, 攻擊) and the way from the middle of those sent, for 整理隊形. */
  private noteSent(cmd: CommandBody): void {
    const view = this.view;
    const u = view?.curr?.snap.units;
    if (view === null || u === undefined || !("u" in cmd) || !Array.isArray(cmd.u)) return;
    const rows = cmd.u.map((id) => view.unitRow(id)).filter((o) => o >= 0);
    if (rows.length === 0) return;
    const cx = rows.reduce((n, o) => n + u[o + UnitField.x], 0) / rows.length / CELL;
    const cy = rows.reduce((n, o) => n + u[o + UnitField.y], 0) / rows.length / CELL;
    let to: Spot | null = null;
    if (cmd.c === "move" || cmd.c === "retreat") to = { x: cmd.x + 0.5, y: cmd.y + 0.5 };
    else if (cmd.c === "attack") to = this.targetCell(cmd.target);
    if (to === null || (to.x === cx && to.y === cy)) return;
    const seq = ++this.sentSeq;
    const target = cmd.c === "attack" ? cmd.target : null;
    for (const id of cmd.u) this.lastSent.set(id, { to, target, went: { x: to.x - cx, y: to.y - cy }, seq });
  }

  /** 移動 in the command area (D-094; D-059's 撤退), with units selected: pick where to, as for 攻擊. */
  retreatSelection(): void {
    if ((this.view?.selection.units.length ?? 0) > 0) this.setMode("retreat");
  }

  /**
   * 全軍撤退 (user 2026-10-01): every soldier but the garrisons back to the main city, without
   * selecting them first. What is selected stays selected.
   */
  retreatAll(): void {
    const view = this.view;
    if (view === null) return;
    const u = this.armyIds();
    if (u.length === 0) {
      this.toast("沒有可以撤退的士兵");
      return;
    }
    // D-138 A: each group back to its own town by the same rule as its 退; those in no group to the main city.
    const parts: string[] = [];
    const taken = new Set<number>();
    for (let i = 0; i < this.army.groups.length; i++) {
      const ids = this.groupMarching(i).filter((id) => u.includes(id) && !taken.has(id) && !isHiding(view.unitOrder(id)));
      if (ids.length === 0) continue;
      const town = retreatTown(this.army.lastTown[i], this.ownTowns(), this.middleOf(ids));
      // Those going home go with the rest (one order below).
      if (town === null || this.townCell(town) === null) continue;
      for (const id of ids) taken.add(id);
      if (this.fallBack(i, ids) === town) parts.push(`編隊 ${i + 1} ${this.townName(town)}`);
    }
    const rest = u.filter((id) => !taken.has(id));
    const home = view.homeCell();
    if (rest.length > 0 && home === null && parts.length === 0) {
      this.toast("主城不在了，沒有地方可以撤退");
      return;
    }
    if (rest.length > 0 && home !== null) this.command({ c: "retreat", u: rest, x: home.x, y: home.y }, true);
    if (parts.length === 0) this.toast(`全軍 ${u.length} 名退回主城`);
    else this.toast(`全軍退回：${parts.join("、")}${rest.length > 0 && home !== null ? `，其他 ${rest.length} 名回主城` : ""}`);
  }

  setMode(mode: Mode): void {
    // 攻擊, 移動 and 進駐 are for those selected: nobody selected (all of them fell while the button was held: it stays till
    // the finger lifts, ceo 2026-12-06), none (as retreatSelection; 進駐 opened would shut on its next look, enterRefresh).
    if ((mode === "advance" || mode === "retreat" || mode === "enter") && (this.view?.selection.units.length ?? 0) === 0) return;
    if (this.mode === "enter" && mode !== "enter") {
      this.enterNow = [];
      this.enterPan = null;
      this.enterLayer.close();
      this.renderer?.setEnterRings([]);
      this.hud.foldForEnter(false);
    }
    this.mode = mode;
    if (mode === "normal") {
      this.overlays.hidePrompt();
      return;
    }
    const buttons: PromptButton[] = [];
    // 回主城 (D-059; D-094's name), while there is a main city to go back to.
    const home = this.view?.homeCell() ?? null;
    if (mode === "retreat" && home !== null) {
      buttons.push({ label: "回主城", primary: true, tone: "retreat", onTap: () => this.apply(retreatHome(this.view?.selection ?? { units: [], building: null }, home)) });
    }
    // 取消 while picking where to attack or move to: they stop and hold (D-054).
    const holds = mode === "advance" || mode === "retreat";
    buttons.push({ label: "取消", onTap: () => (holds ? this.cancelToHold() : this.setMode("normal")) });
    if (mode === "enter") {
      this.enterPrompt = ENTER_PROMPT;
      this.enterRefreshAt = 0;
      this.enterLayer.open();
      this.hud.foldForEnter(true);
    }
    this.overlays.showPrompt(MODE_PROMPT[mode], buttons);
  }

  /**
   * 取消即堅守 (D-054: 「撤退按鈕應該點第二下就是取消撤退變成原地堅守」「點取消進攻還是會看到
   * 敵人就打不會變成固守」): out of the mode, and the soldiers selected stop where they are and hold.
   */
  cancelToHold(): void {
    const view = this.view;
    this.setMode("normal");
    if (view === null) return;
    const intents = holdIntents(view, view.selection.units);
    if (intents.length === 0) return;
    this.apply(intents);
    this.toast("已停下，改成堅守");
  }

  private openWheel(x: number, y: number, pressedType: number): void {
    const view = this.view;
    if (view === null) return;
    const items = wheelItems(pressedType);
    // D-094: 攻擊、移動 (the old 進攻、撤退); D-095: no cannon or autocast on a mage's.
    const label: Record<WheelItem, string> = {
      advance: allIn(view, view.selection.units, "advance") ? "取消攻擊" : "攻擊",
      retreat: allIn(view, view.selection.units, "retreat") ? "取消移動" : "移動",
      hold: "堅守",
    };
    this.overlays.openWheel(
      x,
      y,
      items.map((id) => ({ id, label: label[id], ...(id === "advance" || id === "retreat" ? { tone: id } : {}) })),
      (id) => {
        // 攻擊 while they attack, 移動 while they move: they stop and hold (D-054).
        if ((id === "advance" || id === "retreat") && allIn(view, view.selection.units, id)) return this.cancelToHold();
        const r = wheelIntents(view, view.selection, id as WheelItem);
        this.apply(r.intents);
        if (r.mode !== null) this.setMode(r.mode);
      },
    );
  }

  wheelItems(): string[] | null {
    return this.overlays.wheelItems;
  }

  /**
   * 重設 (D-024, GDD §10): back to nothing selected, no mode, no building preview, no skill
   * wheel and no open panel. The result screen stays (it holds 重來), and so does the lab
   * panel while it measures or checks.
   */
  reset(): void {
    this.setMode("normal");
    if (this.placement !== null) this.endPlacement();
    this.overlays.closeWheel();
    this.apply([{ kind: "clear" }]);
    this.hud.closePanels();
    if (!this.lab.busy) this.lab.hide();
  }


  /** Start placing a building with the selected farmers (the command area calls this). */
  startPlacement(type: BuildingType): void {
    const view = this.view;
    const cam = this.camera;
    if (view === null || cam === null) return;
    const info = view.rules.buildings[type];
    if (info === undefined) return;
    // The selected farmers build it; with none selected the simulation sends the nearest (D-024).
    const builders = view.selection.units.filter((id) => view.unitType(id) === UnitType.Farmer);
    this.setMode("normal");
    this.placement = new Placement(info, builders);
    // 哨所 (R27): it faces the ground's own way for each spot it is dragged to, till 旋轉 turns it.
    if (type === BuildingType.Outpost && features(view.rules).outpostFacing === true) this.placement.facing = { dir: 0, auto: true, ground: 0, reason: "open" };
    const c = cam.screenToWorld(cam.width / 2, cam.height / 2);
    this.placement.moveTo(c.x, c.y, view.placement);
    this.groundFacing();
    // 箭樓 (round 7) says where it may go in the same short line (a longer one ran under the group buttons).
    // With outposts on (D-080) the line names them too, as short as before.
    const drag = type !== BuildingType.ArrowTower ? "拖曳預覽到想蓋的位置" : outpostSlots(view.rules) > 0 ? "拖曳箭樓到主城、城鎮或哨所附近" : "拖曳箭樓到主城或治理的城鎮附近";
    // 正式介面 (R6-30, NEW-12): 取消 here too, as 重設 is gone; after letting go, ✓ and ✗ as before.
    const cancel: PromptButton[] = formalUi() ? [{ label: "取消", onTap: () => this.cancelPlacement() }] : [];
    this.overlays.showPrompt(builders.length > 0 ? `${drag}，放開後按 ✓ 或 ✗` : `${drag}，放開後按 ✓ 或 ✗；會派最近的村民去蓋`, cancel);
    this.warnMilitia();
  }

  private moveGhost(x: number, y: number): void {
    const w = this.world(x, y);
    this.placement?.moveTo(w.x, w.y, this.view?.placement ?? null);
    this.groundFacing();
    this.warnMilitia();
    this.overlays.hidePlace();
  }

  /** 離民兵太近 (ceo, D-044): a warning under the prompt while militia would reach the farmers building there; ✓ still builds. */
  private warnMilitia(): void {
    const p = this.placement;
    const view = this.view;
    if (p === null || view === null) return;
    const town = militiaTownNear(view.townsNow(), p.cellX, p.cellY, p.info.size);
    p.militia = town?.id ?? null;
    // 箭樓 off TowerLand (round 7): why the spot is red comes first.
    const offTowerLand = view.placement !== null && !towerLandOk(view.placement, p.info, p.cellX, p.cellY);
    const landText = outpostSlots(view.rules) > 0 ? TOWER_LAND_TEXT_OUTPOST : TOWER_LAND_TEXT;
    // On a gate's lane, a ford or a bridge, or a castle's wall (D-089, R6-51): those first, the simulation's own reasons.
    const blocked = view.placement === null ? null : placeReason(view.placement, p.info, p.cellX, p.cellY);
    this.overlays.promptWarning(blocked ?? (offTowerLand ? landText : town === null ? null : MILITIA_WARNING));
  }

  /**
   * 哨所 (R27 3.1): the spot's own way, by the simulation's own function (facingOn) on the ground we know, from our
   * main city (the client knows no frame: IDENTITY; only exact ties may differ, and its build carries its dir).
   */
  private groundFacing(): void {
    const p = this.placement;
    const view = this.view;
    if (p === null || p.facing === null || view === null) return;
    const spawn = view.map.spawns.find((s) => s.player === view.me);
    if (spawn === undefined) return;
    const why = { facing: 0, reason: "open", widths: [], road: -1 } as FacingWhy;
    facingOn(view.ground, view.map.size, IDENTITY, p.cellX, p.cellY, p.info.size, spawnCentre(IDENTITY, spawn), why);
    p.setGround(why.facing, why.reason);
  }

  /** 旋轉 (R27 3.2), or R with a mouse: the outpost being placed 45 degrees clockwise. */
  rotatePlacement(): void {
    this.placement?.rotate();
  }

  /** The outpost's way under its preview (R27 3.3), as it moves; none for other buildings. */
  private showFacing(): void {
    const p = this.placement;
    const cam = this.camera;
    if (p === null || p.facing === null || cam === null) {
      this.overlays.showFacing(null, true, "");
      return;
    }
    const r = p.rect();
    // The footprint's lowest corner on the screen, and its middle across.
    const corners = [cam.worldToScreen(r.x, r.y), cam.worldToScreen(r.x + r.w, r.y), cam.worldToScreen(r.x, r.y + r.h), cam.worldToScreen(r.x + r.w, r.y + r.h)];
    const mid = cam.worldToScreen(r.x + r.w / 2, r.y + r.h / 2);
    const low = Math.max(...corners.map((c) => c.y));
    const f = p.facing;
    this.overlays.showFacing({ x: mid.x, y: low }, f.auto, f.auto ? FACING_WHY[f.reason] : "按「旋轉」轉回去");
  }

  private showPlaceButtons(): void {
    const p = this.placement;
    const cam = this.camera;
    if (p === null || cam === null || p.phase !== "confirm") return;
    const r = p.rect();
    const tl = cam.worldToScreen(r.x, r.y);
    // Keep ✓ and ✗ off the interface panels (the preview can be dragged under any of them).
    const avoid = [...this.hudRoot.querySelectorAll<HTMLElement>(".top-right, .res-bar, .side-left, .side-right, .minimap, .sel-info, .sel-bar, .sel-help, .cmds, .cmds-more, .prompt")]
      .filter((e) => !e.hidden && e.offsetParent !== null)
      .map((e) => e.getBoundingClientRect());
    this.overlays.showPlace(
      { x: tl.x, y: tl.y, w: r.w * cam.scale, h: r.h * cam.scale },
      p.valid,
      () => this.confirmPlacement(),
      () => this.cancelPlacement(),
      avoid,
      p.facing === null ? null : () => this.rotatePlacement(),
    );
  }

  private confirmPlacement(): void {
    const cmd = this.placement?.confirm() ?? null;
    if (cmd === null) {
      this.overlays.toast("這裡不能蓋");
      return;
    }
    this.command(cmd);
    this.endPlacement();
  }

  /** ✗ (R6-31, R6-25-11): the preview shrinks and fades, and a line says so (no check: nothing was ordered). */
  private cancelPlacement(): void {
    const p = this.placement;
    if (p === null) return;
    this.renderer?.dropGhost(p.rect(), p.valid, performance.now());
    this.toast(`已取消蓋${BUILDING_NAME[p.info.type] ?? "建築"}`, "info");
    this.endPlacement();
  }

  private endPlacement(): void {
    this.placement = null;
    this.overlays.hidePlace();
    this.overlays.hidePrompt();
  }
}

/** A ring of the last frames' intervals and drawing times (ms). */
export class FrameTimes {
  private readonly gaps: Float64Array;
  private readonly draws: Float64Array;
  private count = 0;

  constructor(size: number) {
    this.gaps = new Float64Array(size);
    this.draws = new Float64Array(size);
  }

  add(gapMs: number, drawMs: number): void {
    const i = this.count % this.gaps.length;
    this.gaps[i] = gapMs;
    this.draws[i] = drawMs;
    this.count++;
  }

  clear(): void {
    this.count = 0;
  }

  /** Median and slowest 5 % of the frames kept (ms), the slowest draw, and fps from the median gap. */
  summary(): { frames: number; gapMedian: number; gapP95: number; fps: number; drawMedian: number; drawP95: number; drawMax: number } {
    const n = Math.min(this.count, this.gaps.length);
    const pick = (a: Float64Array, q: number) => {
      const s = Array.from(a.subarray(0, n)).sort((x, y) => x - y);
      return n === 0 ? 0 : s[Math.min(n - 1, Math.floor(q * n))];
    };
    const gapMedian = pick(this.gaps, 0.5);
    return { frames: n, gapMedian, gapP95: pick(this.gaps, 0.95), fps: gapMedian > 0 ? 1000 / gapMedian : 0, drawMedian: pick(this.draws, 0.5), drawP95: pick(this.draws, 0.95), drawMax: pick(this.draws, 1) };
  }
}
