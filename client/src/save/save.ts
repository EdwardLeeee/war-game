// 繼續上一局 (D-083): the game being played, kept on this phone so that it goes on after Safari
// drops the page while the phone is put away. What the simulation gives for it (export_log: the
// command log, its hashes, the tick it got to), what the game was started with, and what the
// screen keeps beside the simulation (groups, garrisons, the alarm's bases, the camera, the
// speed). Saved when the page goes to the background and every minute of game time; one game,
// the last; cleared when it ends or another starts. IndexedDB in the browser, memory in the unit
// tests; when storage fails, nothing is kept and the game goes on as before.

import type { Culture } from "../art/spec.ts";
import type { ArmyState } from "../game/army.ts";
import type { Charge } from "../game/follow.ts";
import type { AutoArmyState } from "../game/auto-army.ts";
import type { GovernWaitState } from "../game/govern-wait.ts";
import { type AiDifficulty, type ContinueFailure, type MapMode, type ScenarioName, TICKS_PER_SECOND } from "../sim.ts";
import type { SpeedName } from "../ui/controls.ts";

/** The screen's part's format. A page with another number goes on without it (ceo 2026-10-17). */
export const SCREEN_VERSION = 1;
const MINUTE_TICKS = 60 * TICKS_PER_SECOND;
/**
 * Saved every 30 seconds of game time as well: the background save does not come when the page crashes, and iOS may
 * freeze the page before it is written (WebKit aborts an IndexedDB transaction under way, bugs.webkit.org 202705).
 * Was a minute; ceo 2026-11-24: 30 s, each time (also when the log is the same: the game's time goes on). A save's
 * main-thread time on CI (continue.spec's 80-minute game, 252 KB of log): WebKit 1–2 ms, Chromium mostly 1.5–4.8 ms,
 * once 20 (IndexedDB's put).
 */
export const SAVE_EVERY_TICKS = 30 * TICKS_PER_SECOND;

/** What the screen keeps beside the simulation. */
export interface ScreenState {
  army: ArmyState;
  alarms: { base: (number | null)[]; told: boolean[] };
  charges: [number, Charge][];
  /** The world point in the middle of the screen (pixels) and the zoom. */
  camera: { x: number; y: number; scale: number } | null;
  speed: SpeedName;
  /** The next command's sequence number: the log goes on after the old ones. */
  seq: number;
  /** The tick of the last message about a recruit; null for none. */
  recruitMessageTick: number | null;
  /** 等錢治理 (ceo 2026-10-21): the towns waiting for 治理's cost and the player's own reserve; saves from before have none. */
  govern?: GovernWaitState;
  /** 自動訓練 by the screen (D-098): paused buildings and the villagers' target; saves from before have none. */
  autoArmy?: AutoArmyState;
  /** ＋遠程／＋法師's places kept for new soldiers (D-138 B), oldest first; saves from before have none. */
  callSlots?: { building: number; type: number }[];
}

/** What the game was started with (its init). */
export interface SavedInit {
  seed: number;
  scenario: ScenarioName;
  difficulty: AiDifficulty;
  map: MapMode;
  maxTicks: number;
  enemyAi: boolean;
  /** 你的陸 it was played with (only the picture); saves from before the choice have none (東陸). */
  culture?: Culture;
}

export interface SavedGame {
  savedAt: number;
  /** The site's commit, and the simulation's protocol and build (scripts/sim-build.ts), it was played on. */
  commit: string;
  protocol: number;
  build: string;
  /** Which game it is among the phone's records (logs/store.ts): going on, it keeps the same entry. */
  game: string;
  init: SavedInit;
  /** export_log's command log, hashes and tick. */
  log: string;
  hashes: { tick: number; hash: string }[];
  tick: number;
  screenVersion: number;
  screen: ScreenState;
}

/** Minutes of game time at this tick (第 N 分). */
export const minuteOf = (tick: number): number => Math.floor(tick / MINUTE_TICKS);

/** The start screen's button. */
export const continueLabel = (s: SavedGame): string => `繼續上一局（第 ${minuteOf(s.tick)} 分）`;

/** Under the button when the simulation is not the one the game was played on. */
export const UPDATED_TEXT = "網站已經更新，這一局不能繼續，請開新局";

/** The saved game goes on on this page: the same simulation (protocol and build). */
export const canGoOn = (s: SavedGame, protocol: number, build: string): boolean => s.protocol === protocol && s.build === build;

/** The screen's part can be put back (the same format). */
export const screenUsable = (s: SavedGame): boolean => s.screenVersion === SCREEN_VERSION;

/** Said when the game went on without the screen's part. */
export const SCREEN_LOST_TEXT = "編隊沒有還原，請重新編";

/** While the simulation runs the game again up to where it was. */
export const progressText = (tick: number, toTick: number): string => `快轉中：第 ${minuteOf(tick)}／${minuteOf(toTick)} 分`;

/**
 * Why the game cannot go on, in two kinds (ceo 2026-10-17): the site was updated (another
 * simulation), or the log does not play back the same (its record went up in the background;
 * war-game-ai can look into it).
 */
export function failureText(reason: ContinueFailure, tick: number): string {
  if (reason === "protocol" || reason === "build") return UPDATED_TEXT;
  return `紀錄對不上（第 ${minuteOf(tick)} 分），這一局不能繼續`;
}

/** A record read back is a saved game (what storage gives back is not trusted blindly). */
export function isSavedGame(v: unknown): v is SavedGame {
  if (typeof v !== "object" || v === null) return false;
  const s = v as Record<string, unknown>;
  const init = s.init as Record<string, unknown> | null;
  return (
    typeof s.log === "string" &&
    Array.isArray(s.hashes) &&
    typeof s.tick === "number" &&
    typeof s.protocol === "number" &&
    typeof s.build === "string" &&
    typeof s.game === "string" &&
    typeof s.screenVersion === "number" &&
    typeof init === "object" &&
    init !== null &&
    typeof init.seed === "number" &&
    typeof init.scenario === "string"
  );
}

export interface SaveBackend {
  get(): Promise<unknown>;
  put(s: SavedGame): Promise<void>;
  clear(): Promise<void>;
}

/**
 * How long a caller waits for its write (ceo 2026-12-06), then goes on: an IndexedDB that does not answer (iOS after
 * the background, not verified: mobile's run 47544758558) must not keep a game from starting, 重來 from going on, or
 * the saves every 30 seconds from piling up. The write itself stays queued (see SaveStore).
 */
export const SAVE_WAIT_MS = 5000;
/** A new game takes the old save's place (D-083): waited for this long before the game shows. */
export const CLEAR_WAIT_MS = 3000;
/**
 * 繼續上一局's read (load): noted when it has not answered after this long (ceo 2026-12-07); the read goes on, and its
 * button comes when it answers, as before. Not measured: as long as a save's wait.
 */
export const READ_WAIT_MS = 5000;

/**
 * What a write or read not answered in time waits on (ceo 2026-12-07: mobile's runs had the old save's clearing unanswered
 * to the part's end, and whether IndexedDB did not open or its request did not answer was not known): the database
 * opening; its request (a read, a write), and whether the other kind was under way too; or, queued, the write before it
 * (and what that one waits on).
 */
export interface Waiting {
  on: "open" | "read" | "write" | "queued";
  /** A read under way beside a write waited on, or a write beside a read. */
  also?: "read" | "write";
  /** Queued: what the write under way waits on. */
  ahead?: "open" | "write";
}

/** Waiting, in words (the page's notes, hook.slow). */
export function waitText(w: Waiting): string {
  if (w.on === "queued") return `排在前一個寫入後面，它在等${w.ahead === "open" ? "資料庫打開" : "寫入"}`;
  if (w.on === "open") return "在等資料庫打開";
  const also = w.also === undefined ? "" : `，${w.also === "read" ? "讀取" : "寫入"}也還沒回`;
  return `${w.on === "read" ? "在等讀取" : "在等寫入"}${also}`;
}

/**
 * A write's end for its caller: written (or cleared); failed (no storage, an error); late (not answered within its wait,
 * still queued or under way); replaced (a later write took its place before it began).
 */
export type WriteResult = "written" | "failed" | "late" | "replaced";

interface Write {
  /** The save, or null: clear it. */
  value: SavedGame | null;
  end: (r: WriteResult) => void;
}

type Store = Pick<Storage, "getItem" | "setItem">;

function browserStore(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/** Where the games over or given up are remembered (EndedGames). */
export const ENDED_KEY = "war-game.proto.endedGames";
/** How many: the phone keeps one save, so the last few are plenty. */
export const ENDED_KEEP = 8;

/**
 * The games over or given up (ceo 2026-12-07): never offered by 繼續上一局 again, even when clearing their save never
 * got through (an IndexedDB that fails or does not answer, the app closed meanwhile) and the save is still on the phone
 * when the app opens again. By the save's game, on this device (localStorage, apart from IndexedDB), and for the page's
 * life where that storage is missing or throws.
 */
export class EndedGames {
  private readonly store: Store | null;
  private readonly here: string[] = [];

  constructor(store: Store | null = browserStore()) {
    this.store = store;
  }

  has(game: string): boolean {
    return this.here.includes(game) || this.kept().includes(game);
  }

  add(game: string): void {
    if (!this.here.includes(game)) this.here.push(game);
    const games = [...this.kept().filter((g) => g !== game), game].slice(-ENDED_KEEP);
    try {
      this.store?.setItem(ENDED_KEY, JSON.stringify(games));
    } catch {
      // Not kept on the device: this page still knows.
    }
  }

  private kept(): string[] {
    try {
      const v: unknown = JSON.parse(this.store?.getItem(ENDED_KEY) ?? "[]");
      return Array.isArray(v) ? v.filter((g): g is string => typeof g === "string") : [];
    } catch {
      return [];
    }
  }
}

/**
 * The one saved game; storage failing never reaches the game. One write at a time (they are all of the one key): one
 * asked for while another is under way waits, and only the last one asked for does (the one before it is replaced, the
 * game's state since is in the later one). A store that never answers holds one write under way and one waiting, never
 * a queue of the game's logs.
 *
 * Read while a write is waiting or under way, the last one asked for is the answer (ceo 2026-12-07): its caller went on,
 * the save on the phone may be the one before. A game over whose save's clearing was late was offered by 繼續上一局 at
 * the start screen (the start screen read the save it replaced); and with the clear failing, again when the app opened.
 * A clear is the end of the games it knows (the save read, the last one asked for: EndedGames), so neither comes back.
 */
export class SaveStore {
  private readonly backend: Promise<SaveBackend | null>;
  /** The main thread's time in the last put (IndexedDB copies the save there), ms. */
  lastPutMs = 0;
  private readonly saveWaitMs: number;
  private readonly clearWaitMs: number;
  private readonly readWaitMs: number;
  /** A wait that ran out: which write, or 繼續上一局's read, and what it waits on (the page notes it for the tests and 走一遍's line). */
  private readonly onLate: (what: "save" | "clear" | "read", waitMs: number, waiting: Waiting) => void;
  /** One that was late, ended: written or read after all (how long after it was asked for, ms), or failed. */
  private readonly onLateEnd: (what: "save" | "clear" | "read", result: "written" | "failed", ms: number) => void;
  private readonly ended: EndedGames;
  /** The write under way: its value (null: a clear), or undefined: none. */
  private running: SavedGame | null | undefined = undefined;
  /** The write under way, itself (a late one waits on its request, or on the one under way). */
  private current: Write | null = null;
  private next: Write | null = null;
  /** The database opened (or found missing); reads under way (stored). */
  private opened = false;
  private reads = 0;
  /** The games this page knows are on the phone or going there: the one read, the last one asked for. */
  private lastRead: string | null = null;
  private lastAsked: string | null = null;

  constructor(
    backend: Promise<SaveBackend | null>,
    opts: {
      saveWaitMs?: number;
      clearWaitMs?: number;
      readWaitMs?: number;
      onLate?: (what: "save" | "clear" | "read", waitMs: number, waiting: Waiting) => void;
      onLateEnd?: (what: "save" | "clear" | "read", result: "written" | "failed", ms: number) => void;
      ended?: EndedGames;
    } = {},
  ) {
    this.backend = backend;
    const opened = () => {
      this.opened = true;
    };
    void backend.then(opened, opened);
    this.saveWaitMs = opts.saveWaitMs ?? SAVE_WAIT_MS;
    this.clearWaitMs = opts.clearWaitMs ?? CLEAR_WAIT_MS;
    this.readWaitMs = opts.readWaitMs ?? READ_WAIT_MS;
    this.onLate = opts.onLate ?? (() => {});
    this.onLateEnd = opts.onLateEnd ?? (() => {});
    this.ended = opts.ended ?? new EndedGames();
  }

  /**
   * The game to go on with (繼續上一局): the last write asked for while one is waiting or under way, else the one on the
   * phone; never a game over or given up (one still on the phone is cleared again).
   */
  async load(): Promise<SavedGame | null> {
    const asked = this.pending();
    if (asked !== undefined) return this.goesOn(asked);
    const s = await this.readTimed();
    // A write asked for meanwhile answers instead.
    const meanwhile = this.pending();
    if (meanwhile !== undefined) return this.goesOn(meanwhile);
    if (s !== null && this.ended.has(s.game)) {
      void this.clear();
      return null;
    }
    if (s !== null) this.lastRead = s.game;
    return s;
  }

  /** The save on the phone, as it is (the tests: what a page opened now finds). */
  async stored(): Promise<SavedGame | null> {
    return (await this.read()).saved;
  }

  private async read(): Promise<{ saved: SavedGame | null; failed: boolean }> {
    this.reads++;
    try {
      const b = await this.backend;
      if (b === null) return { saved: null, failed: true };
      const v = await b.get();
      return { saved: isSavedGame(v) ? v : null, failed: false };
    } catch {
      return { saved: null, failed: true };
    } finally {
      this.reads--;
    }
  }

  /** 繼續上一局's read, noted when it is late and when it answers after all (it is not given up). */
  private async readTimed(): Promise<SavedGame | null> {
    const asked = performance.now();
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      this.onLate("read", this.readWaitMs, this.opened ? { on: "read", ...(this.current !== null ? { also: "write" as const } : {}) } : { on: "open" });
    }, this.readWaitMs);
    const r = await this.read();
    clearTimeout(timer);
    if (late) this.onLateEnd("read", r.failed ? "failed" : "written", performance.now() - asked);
    return r.saved;
  }

  /** What is under way now, in words (the page going away notes it for the next page): 打開資料庫, 讀取, 寫入; "" for nothing. */
  busy(): string {
    if (this.reads === 0 && this.current === null) return "";
    if (!this.opened) return "打開資料庫";
    return [...(this.reads > 0 ? ["讀取"] : []), ...(this.current !== null ? ["寫入"] : [])].join("、");
  }

  /** What a write not answered in time waits on. */
  private waitingFor(w: Write): Waiting {
    if (w !== this.current) return { on: "queued", ahead: this.opened ? "write" : "open" };
    if (!this.opened) return { on: "open" };
    return this.reads > 0 ? { on: "write", also: "read" } : { on: "write" };
  }

  /** This game is over or given up: never offered again (the page calls it at the end, before its save is cleared). */
  forget(game: string): void {
    this.ended.add(game);
  }

  /** The last write asked for, while one is waiting or under way (null: a clear); undefined: none. */
  private pending(): SavedGame | null | undefined {
    return this.next !== null ? this.next.value : this.running;
  }

  private goesOn(s: SavedGame | null): SavedGame | null {
    return s !== null && !this.ended.has(s.game) ? s : null;
  }

  /** Returns whether it was kept (written in time). */
  async save(s: SavedGame): Promise<boolean> {
    this.lastAsked = s.game;
    return (await this.write(s, this.saveWaitMs)) === "written";
  }

  /** The games it knows on the phone end here (EndedGames): cleared or not, never offered again. */
  clear(): Promise<WriteResult> {
    for (const g of [this.lastRead, this.lastAsked]) if (g !== null) this.ended.add(g);
    return this.write(null, this.clearWaitMs);
  }

  private write(value: SavedGame | null, waitMs: number): Promise<WriteResult> {
    return new Promise((resolve) => {
      const what = value === null ? "clear" : "save";
      const asked = performance.now();
      let late = false;
      let ended = false;
      const w: Write = {
        value,
        end: (r: WriteResult) => {
          clearTimeout(timer);
          if (ended) return;
          ended = true;
          // Its caller went on: whether it got through after all is noted (a replaced one never began).
          if (late && (r === "written" || r === "failed")) this.onLateEnd(what, r, performance.now() - asked);
          resolve(r);
        },
      };
      const timer = setTimeout(() => {
        if (ended) return;
        late = true;
        this.onLate(what, waitMs, this.waitingFor(w));
        resolve("late");
      }, waitMs);
      this.next?.end("replaced");
      this.next = w;
      this.pump();
    });
  }

  /** The waiting write, once none is under way. */
  private pump(): void {
    const w = this.next;
    if (this.running !== undefined || w === null) return;
    this.next = null;
    this.running = w.value;
    this.current = w;
    void this.run(w.value).then((r) => {
      this.running = undefined;
      this.current = null;
      w.end(r);
      this.pump();
    });
  }

  private async run(value: SavedGame | null): Promise<WriteResult> {
    try {
      const b = await this.backend;
      if (b === null) return "failed";
      if (value === null) {
        await b.clear();
        return "written";
      }
      const t = performance.now();
      const put = b.put(value);
      this.lastPutMs = performance.now() - t;
      await put;
      return "written";
    } catch {
      return "failed";
    }
  }
}

export class MemorySaveBackend implements SaveBackend {
  value: SavedGame | undefined = undefined;
  async get(): Promise<unknown> {
    // Structured clone, as IndexedDB keeps it.
    return this.value === undefined ? undefined : structuredClone(this.value);
  }
  async put(s: SavedGame): Promise<void> {
    this.value = structuredClone(s);
  }
  async clear(): Promise<void> {
    this.value = undefined;
  }
}

const DB_NAME = "war-game-continue";
const STORE = "game";
const KEY = "last";

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

class IdbSaveBackend implements SaveBackend {
  private readonly db: IDBDatabase;

  constructor(db: IDBDatabase) {
    this.db = db;
  }

  private store(mode: IDBTransactionMode): IDBObjectStore {
    return this.db.transaction(STORE, mode).objectStore(STORE);
  }

  get(): Promise<unknown> {
    return done(this.store("readonly").get(KEY));
  }

  async put(s: SavedGame): Promise<void> {
    await done(this.store("readwrite").put(s, KEY));
  }

  async clear(): Promise<void> {
    await done(this.store("readwrite").delete(KEY));
  }
}

/** The browser's store (its own database, apart from the records'), or null where IndexedDB is missing or will not open. */
export async function openSaveDb(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<SaveBackend | null> {
  if (factory === undefined) return null;
  try {
    const req = factory.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    return new IdbSaveBackend(await done(req));
  } catch {
    return null;
  }
}
