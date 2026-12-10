// Prototype page. The start screen offers the one mode (1 v 1 against the simple AI);
// 開始 brings up the battlefield, run by core's simulation Worker. `?test=1&mock=1` runs the
// fake world in mock/ instead (same messages), for the gesture tests.

import "./style.css";
import "./ui/r6.css";
import "./ui/stats/stats.css";
import { type Application, type Texture, VERSION } from "pixi.js";
import { Game } from "./game/game.ts";
import type { Settled } from "./game/settle.ts";
import type { HudLifecycle } from "./ui/hud/hud.ts";
import { type GameHook, gameHook } from "./game/test-hook.ts";
import { MockPort } from "./mock/mock-port.ts";
import { createSimPort } from "./game/port.ts";
import { parseParams, SPEED_TPS } from "./params.ts";
import { DIFFICULTY_LABEL, loadDifficulty, saveDifficulty } from "./difficulty.ts";
import { loadMapMode, MAP_LABEL, MAP_NOTE, saveMapMode } from "./map-mode.ts";
import { loadTownHintOff } from "./hint-pref.ts";
import { recordCode } from "./logs/code.ts";
import { LogCollector, logsUrlFor, MIN_ABANDONED_TICKS, makeRecord, reasonName, resultFor } from "./logs/collect.ts";
import { BEAT_EVERY_MS, Heartbeat } from "./logs/heartbeat.ts";
import { openIndexedDb, type StoredLog } from "./logs/store.ts";
import { fetchPoster } from "./logs/upload.ts";
import { ART_LABEL, type ArtChoice, artBase, artScale, loadArtChoice, loadTexChoice, type TexChoice } from "./art/pref.ts";
import { ATLAS_NAMES, type Culture, SIEGE_ATLASES } from "./art/spec.ts";
import { CULTURES, DEFAULT_CULTURE, loadCulture, saveCulture } from "./culture.ts";
import { json, loadUnitArt, type UnitArt } from "./render/unit-art.ts";
import { type Compressed, gpuBytes } from "./art/compressed.ts";
import { type EdgeArt, loadEdge } from "./render/edge.ts";
import { loadGround } from "./render/ground-load.ts";
import type { GroundTextures } from "./render/ground-draw.ts";
import { BATTLE_LABEL, markMeasuring, measureCutShort } from "./lab/panel.ts";
import { BATTLE } from "./lab/lab.ts";
import { ART_MEASURE_MS, ART_MEASURE_SCENARIO, type ArtCost, type ArtVariant, artVariant } from "./lab/art-measure.ts";
import { type LoadReport, loadLines, LoadTimes, LoadTimesBox } from "./lab/load-times.ts";
import type { AstcSample } from "./lab/astc.ts";
import { FrontClock } from "./front-clock.ts";
import { canGoOn, continueLabel, failureText, openSaveDb, progressText, type SavedGame, SaveStore, SCREEN_LOST_TEXT, SCREEN_VERSION, screenUsable, UPDATED_TEXT, waitText } from "./save/save.ts";
import { AI_DIFFICULTIES, type AiDifficulty, BUILDING_STRIDE, MAP_MODES, type MapMode, MAX_TICKS, PROTOCOL_VERSION, type ScenarioName, TICKS_PER_SECOND, UNIT_STRIDE } from "./sim.ts";
import { createStage, gpu, gpuLimits, hasAstc } from "./stage.ts";
import { resFor, setBattlefieldRes } from "./battlefield-res.ts";
import { applyTheme, loadTheme } from "./theme.ts";
import { tickRateText } from "./ui/controls.ts";
import { applyFormalUi, FORMAL_UI_DEFAULT, formalUi } from "./ui/formal.ts";
import { watchUiScale } from "./ui/ui-scale.ts";
import { Tutor, type TutorState } from "./tutorial/tutor.ts";
import { watchPresses } from "./ui/press.ts";
import { deployedCommit, isNewer, updateHref } from "./version.ts";

declare const __COMMIT__: string;
/** Which simulation this page runs (scripts/sim-build.ts, D-083). */
declare const __SIM_BUILD__: string;
/** The units' atlases' Release tag (art.lock.json; D-085), or null: none in this build. */
declare const __ART_TAG__: string | null;
/** art-v7 量測's Release (art-lab.lock.json; D-128), beside the game's; null: none in this build. */
declare const __ART_LAB_TAG__: string | null;

/** Read-only view for the Playwright tests, present only with `?test=1`. */
export interface ProtoHook {
  commit: string;
  screen: "start" | "battle";
  /** The battlefield has been drawn at least once. */
  ready: boolean;
  game?: GameHook;
  /** 紀錄代號 and the game records kept on this phone (D-056). */
  recordCode: string;
  logs: () => Promise<StoredLog[]>;
  /** 繼續上一局 (D-083): the simulation's build, the game kept on this phone, and what the last save cost. */
  simBuild: string;
  /** The save on the phone as it is (繼續上一局 offers the last write asked for while one is late: SaveStore.load). */
  saved: () => Promise<SavedGame | null>;
  lastSave: SaveCost | null;
  /** How many saves for 繼續上一局 were written (each kept one: app-away's then hidden's is one, ceo 2026-11-30). */
  saves: number;
  /** 開一局要等多久 (D-091): the last start's load times. */
  loadTimes: () => LoadReport | null;
  /** 新手教學 (R25): where the tutorial is, or null when none runs. */
  tutorial: () => TutorState | null;
  /** Waits that ran over their limit and were let go (the save's writes, save.ts): what, the last 10, for the tests and 走一遍's line. */
  slow: string[];
  /** How the last game's wait for its battlefield to settle before 開局提示 ended (game/settle.ts), for the tests and mobile-diag. */
  hintSettle?: Settled | null;
  /** This page among the ones opened since the app (the tab) opened, from 1; what of the save's the one before left under way. */
  page: PageNo;
}

/** This page among those opened since the app (or the tab) opened (sessionStorage), and what the one before left under way. */
interface PageNo {
  n: number;
  /** 讀取, 寫入, 打開資料庫 (save.ts busy); "" for nothing. */
  leftBusy: string;
}

/** What the last save for 繼續上一局 cost (ms): export_log's round trip (the Worker's work), and on the page's main thread building it and IndexedDB's put. */
export interface SaveCost {
  tick: number;
  logBytes: number;
  hashes: number;
  /** From asking the simulation for its log to having it (its Worker's time and the wait for it, mostly). */
  exportMs: number;
  /** The main thread's own (ceo 2026-11-24: a save every 15 s if these come to under 5 ms on CI's slowest runner): */
  /** the screen's state taken (army, alarms…), */
  screenMs: number;
  /** the log's message read (the browser copies it out of the Worker's), */
  receiveMs: number;
  /** the save put together, and IndexedDB's copy of it in put(). */
  buildMs: number;
  putMs: number;
}

declare global {
  interface Window {
    __proto?: ProtoHook;
  }
}

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const params = parseParams(location.search);
// 正式介面 (R6, ui/formal.ts): off unless a test page asks; with it, 介面風格 (R6-20) the device's
// choice, before anything shows, and buttons that look pressed under a finger (R6-25-01).
applyFormalUi(params.ui === "r6" || (params.ui === null && FORMAL_UI_DEFAULT));
// 正式介面 (R6-10, INV-16): the start card is a panel, its title without 原型.
if (formalUi()) {
  document.querySelector("#start .card")?.classList.add("panel");
  // Its buttons the interface's: the chosen one and the main one (no .secondary) gold, the rest wood.
  for (const b of document.querySelectorAll<HTMLButtonElement>("#start button")) b.classList.add("b");
  const title = document.getElementById("start-title");
  if (title !== null) title.textContent = "裂土稱王";
}
applyTheme(loadTheme());
// 介面放大 (R26-01): the interface bigger on a large window, as the window changes size too (ui/ui-scale.ts).
watchUiScale();
watchPresses();
/**
 * 對局紀錄 (D-056): each game's command log is kept on this phone and uploaded to the user's
 * Worker; the player sees only 紀錄代號 on the start screen. Waiting uploads go when the page opens.
 */
const code = recordCode();
/** 閃退的線索 (logs/heartbeat.ts): a heartbeat left 「playing」 by the page before becomes the note for the next record. */
const heartbeat = new Heartbeat();
heartbeat.startup();
const logs = new LogCollector(openIndexedDb(), logsUrlFor(params.test, params.logsUrl), fetchPoster());
void logs.flush();

/** 繼續上一局 (D-083): the game being played, kept on this phone (one, the last). */
// A write or 繼續上一局's read not answered in time (save.ts SAVE_WAIT_MS, READ_WAIT_MS): noted for the tests and 走一遍's
// line (hook.slow), with what it waits on and this page's place (ceo 2026-12-07: whether IndexedDB stops answering only
// after a page let go mid-read, as 走一遍's in the app: its start screen, its link, then its own location.replace); and
// whether it got through after all (mobile's run 47581711608 had both late, how they ended not known).
const PAGES_KEY = "war-game.pages";
const LEFT_BUSY_KEY = "war-game.saveBusyAtLeave";
const pageNo: PageNo = { n: 1, leftBusy: "" };
try {
  const before = Number(sessionStorage.getItem(PAGES_KEY) ?? "0");
  pageNo.n = (Number.isInteger(before) && before > 0 ? before : 0) + 1;
  sessionStorage.setItem(PAGES_KEY, String(pageNo.n));
  pageNo.leftBusy = sessionStorage.getItem(LEFT_BUSY_KEY) ?? "";
  sessionStorage.removeItem(LEFT_BUSY_KEY);
} catch {
  // No sessionStorage: page 1, nothing known before it.
}
const pageText = () => `第 ${pageNo.n} 頁，開了 ${Math.round(performance.now() / 1000)} 秒${pageNo.leftBusy === "" ? "" : `，上一頁離開時${pageNo.leftBusy}還沒回`}`;
const saveWord = (what: "save" | "clear" | "read") => (what === "clear" ? "清掉存檔" : what === "read" ? "讀存檔" : "存檔");
const saveStore = new SaveStore(openSaveDb(), {
  onLate: (what, ms, waiting) => slowNote(`${saveWord(what)} ${ms / 1000} 秒沒回：${waitText(waiting)}；${pageText()}`),
  onLateEnd: (what, result, ms) =>
    slowNote(result === "written" ? `${saveWord(what)} ${(ms / 1000).toFixed(1)} 秒後${what === "read" ? "讀到" : "寫好"}` : `${saveWord(what)}${what === "read" ? "讀不到" : "寫不進去"}`),
});

/**
 * 開一局要等多久 (D-091): every start measured, from the tap to the first frame with the
 * battlefield; in the 量測 panel, and on the screen with ?test=1&loadtimes=1.
 */
const loadTimes = new LoadTimes();
if (params.loadTimes) new LoadTimesBox(loadTimes);

/**
 * The atlases kept on the phone (D-091, amending D-042): a service worker (public/sw.js) takes this
 * build's art tag's files from its cache after the first time; the page and its code still come
 * from the network every time, so a deploy is the new version at once.
 */
if (import.meta.env.PROD && __ART_TAG__ !== null && "serviceWorker" in navigator) {
  navigator.serviceWorker.register(`sw.js?tag=${encodeURIComponent(__ART_TAG__)}`).catch((err: unknown) => console.warn(`service worker: ${String(err)}`));
}

const hook: ProtoHook = { commit: __COMMIT__, screen: "start", ready: false, recordCode: code, logs: () => logs.list(), simBuild: __SIM_BUILD__, saved: () => saveStore.stored(), lastSave: null, saves: 0, loadTimes: () => loadTimes.report, tutorial: () => tutor?.state() ?? null, slow: [], page: pageNo };
/** A wait let go (hook.slow): kept for the tests and 走一遍's line, and on the console. */
function slowNote(note: string): void {
  hook.slow.push(note);
  if (hook.slow.length > 10) hook.slow.shift();
  console.warn(note);
}
if (params.test) window.__proto = hook;

let app: Application | null = null;
let game: Game | null = null;
/** 新手教學 (R25) over the game on screen, while it is the tutorial's. */
let tutor: Tutor | null = null;
/** The tutorial's game (sim PROTOCOL 3.12): never kept, never uploaded, no crash note (R25 brief). */
const isTutorial = (g: Game | null): boolean => g !== null && g.initSent?.scenario === "tutorial";
/**
 * 新手教學 and 量測's own games (ceo 2026-11-24: 量測大軍交戰 from a game's menu took the player's game and its
 * 繼續上一局 away): beside the player's game, taking nobody's place; ending or leaving one clears nothing.
 */
const isSideGame = (g: Game | null): boolean => isTutorial(g) || g?.measureGame === true;

/** The canvas, made the first time a game starts; its renders timed while a start is measured. */
async function stage(): Promise<Application> {
  if (app !== null) return app;
  const a = await createStage($("stage"), resFor(params.res));
  const renderer = a.renderer as unknown as { render: (...args: unknown[]) => unknown };
  const render = renderer.render.bind(renderer);
  // The first render with the battlefield ends the measurement: its pictures go to the GPU then.
  renderer.render = (...args: unknown[]) => {
    if (!loadTimes.measuring) return render(...args);
    const start = performance.now();
    const out = render(...args);
    const g = game;
    if (g !== null && loadTimes.render(start, performance.now(), g.view?.curr != null, g.started)) loadMeasured(g);
    return out;
  };
  // The GPU dropped the page's context (iOS, out of memory): the pictures cannot go up again
  // (unit-art.ts lets their decoded copies go), so the game is paused and saved, and the page asks for a reload.
  a.canvas.addEventListener("webglcontextlost", gpuLost);
  app = a;
  return a;
}

/** 「畫面資源不足，請重新整理（進度已存）」 once the game is saved (a game too short to be kept: without 進度已存). */
const GPU_LOST_TEXT = "畫面資源不足，請重新整理（進度已存）";
function gpuLost(): void {
  const g = game;
  if (g === null) return;
  g.pause();
  const box = $("error");
  box.hidden = false;
  const saving = !params.mock && g.over === null && g.currentTick() >= MIN_ABANDONED_TICKS;
  box.textContent = saving ? "畫面資源不足，正在存進度…" : "畫面資源不足，請重新整理";
  const done = () => {
    box.textContent = saving ? GPU_LOST_TEXT : "畫面資源不足，請重新整理";
    const reload = document.createElement("button");
    reload.type = "button";
    reload.textContent = "重新整理";
    reload.addEventListener("click", () => location.reload());
    box.append(" ", reload);
  };
  if (saving) void keepGame(g, "minute").then(done, done);
  else done();
}

/** A start measured: in the 量測 panel, and the console on test pages (the e2e and CI read it). */
function loadMeasured(g: Game): void {
  const r = loadTimes.report;
  if (r === null) return;
  g.lab.showLoad(loadLines(r));
  if (params.test) console.log(`[loadtimes] ${JSON.stringify(r)}`);
}

/** 難度 on the start screen: 簡單 the first time, then the last choice on this device (D-024). */
let difficulty: AiDifficulty = loadDifficulty();
const difficultyButtons = [...document.querySelectorAll<HTMLButtonElement>("#start [data-difficulty]")];
function showDifficulty(): void {
  for (const b of difficultyButtons) {
    const on = b.dataset.difficulty === difficulty;
    b.setAttribute("aria-checked", on ? "true" : "false");
    b.classList.toggle("secondary", !on);
  }
}
for (const b of difficultyButtons) {
  b.addEventListener("click", () => {
    const d = AI_DIFFICULTIES.find((v) => v === b.dataset.difficulty);
    if (d === undefined) return;
    difficulty = d;
    saveDifficulty(d);
    showDifficulty();
  });
}
showDifficulty();

/** 地圖 on the start screen (D-074): 固定地圖 the first time, then the last choice on this device. */
let mapMode: MapMode = loadMapMode();
const mapButtons = [...document.querySelectorAll<HTMLButtonElement>("#start [data-map]")];
function showMapMode(): void {
  for (const b of mapButtons) {
    const on = b.dataset.map === mapMode;
    b.setAttribute("aria-checked", on ? "true" : "false");
    b.classList.toggle("secondary", !on);
  }
  $("map-note").textContent = MAP_NOTE[mapMode];
}
for (const b of mapButtons) {
  b.addEventListener("click", () => {
    const m = MAP_MODES.find((v) => v === b.dataset.map);
    if (m === undefined) return;
    mapMode = m;
    saveMapMode(m);
    showMapMode();
  });
}
showMapMode();

/** 你的陸 on the start screen (the user 2026-10-19): 東陸 the first time, then the last choice on this device; the computer wears the other. */
let culture: Culture = loadCulture();
const cultureButtons = [...document.querySelectorAll<HTMLButtonElement>("#start [data-culture]")];
/** 正式介面 (R6-10 NEW-09): who the computer plays, after the two buttons. */
const computerCulture = formalUi() ? document.createElement("span") : null;
if (computerCulture !== null) {
  computerCulture.className = "computer-culture";
  document.querySelector("#start .culture")?.appendChild(computerCulture);
}
function showCulture(): void {
  for (const b of cultureButtons) {
    const on = b.dataset.culture === culture;
    b.setAttribute("aria-checked", on ? "true" : "false");
    b.classList.toggle("secondary", !on);
  }
  if (computerCulture !== null) computerCulture.textContent = `電腦：${culture === "e" ? "西陸" : "東陸"}`;
}
for (const b of cultureButtons) {
  b.addEventListener("click", () => {
    const c = CULTURES.find((v) => v === b.dataset.culture);
    if (c === undefined) return;
    culture = c;
    saveCulture(c);
    showCulture();
  });
}
showCulture();

/** This game's opponent and time limit, in words, for the lab's result and log. */
function gameText(level: AiDifficulty, maxTicks: number, enemyAi: boolean, map: MapMode, watch: boolean): string {
  const who = watch ? `電腦${DIFFICULTY_LABEL[level]}對電腦（觀戰）` : enemyAi ? `電腦${DIFFICULTY_LABEL[level]}` : "對手不動（測試）";
  const limit = maxTicks === 0 ? "沒有時間上限" : `時間上限 ${maxTicks / TICKS_PER_SECOND / 60} 分鐘`;
  return `這局：${who}、${MAP_LABEL[map]}、${limit}`;
}

const env = (scenario: ScenarioName, about: string) => () => ({
  commit: __COMMIT__,
  engine: `PixiJS ${VERSION}`,
  scenario: params.mock ? "mock" : scenario,
  data: params.mock ? "假資料（mock）" : `模擬 ${scenario}`,
  userAgent: navigator.userAgent,
  dpr: window.devicePixelRatio,
  viewport: `${window.innerWidth}x${window.innerHeight}`,
  gpu: app === null ? "" : gpuLimits(app),
  tickRate: game === null ? "" : tickRateText(game.tps),
  game: about,
  art: artText(),
});

$("commit").textContent = `commit ${__COMMIT__}`;
// 量測 cut short by a reload (D-085: Safari out of memory with the atlases): say so on the start screen.
const cutShort = measureCutShort();
if (cutShort !== null) {
  $("measure-note").hidden = false;
  $("measure-note").textContent = `上次量測到一半，頁面重新載入了（${cutShort}）`;
}
/**
 * art-v7 量測 (D-128): a page opened by its button goes straight into it, the address left without
 * it, so that Safari reloading the page for want of memory comes back to the start screen saying
 * which one it was, not into it again.
 */
const measureNow = artVariant(params.measure);
if (measureNow !== null) {
  const url = new URL(location.href);
  url.searchParams.delete("measure");
  history.replaceState(history.state, "", url.href);
}
$("record-code").textContent = `紀錄代號 ${code}`;

/**
 * What the page keeps of a game, from one export of its log each time:
 * - Its record (D-056), uploaded: when it ends, when 重來 leaves it, and (D-083) whenever the
 *   page goes to the background, so that a game Safari drops while the phone is put away is not
 *   lost with it. Only when the game has gone further than the last upload (the Worker's free
 *   plan writes 1,000 records a day). Each upload goes under a new 局編號; on the phone it takes
 *   the place of the game's earlier one, so the game keeps one entry, and of a game's uploads
 *   the one with the most ticks is the newest. In the background it is still being played
 *   (result abandoned, reason "hidden").
 * - 繼續上一局's save (D-083), on this phone only: in the background and every 30 seconds of game
 *   time while the game goes on (ceo 2026-10-17: that one is not uploaded).
 * From a minute of game time on. Resolves when the simulation has given the log (before its
 * Worker may be stopped) and the save is written; uploading goes on by itself, off the game's
 * frames. The fake world, 量測 and watching are not kept.
 */
type KeepWhy = "hidden" | "minute" | "end" | "restart" | "leave";
interface Kept {
  /** The game's key among the phone's records. */
  game: string;
  /** The ticks of the last record uploaded, and of the last save for 繼續上一局. */
  uploaded: number;
  saved: number;
  ended: boolean;
  job: Promise<void>;
}
const kept = new WeakMap<Game, Kept>();
/** The iOS app's app-away kept the game (goAway, below): hidden and pagehide after it, the game still paused, keep nothing. */
let awayKept = false;
function keptOf(g: Game): Kept {
  let k = kept.get(g);
  if (k === undefined) {
    k = { game: crypto.randomUUID(), uploaded: -1, saved: -1, ended: false, job: Promise.resolve() };
    kept.set(g, k);
  }
  return k;
}
function keepGame(g: Game, why: KeepWhy): Promise<void> {
  const init = g.initSent;
  // Not kept: the fake world, 量測 (perf, perf200, perf360), watching the computer play itself (test pages), and 新手教學 (R25).
  if (params.mock || params.watch || init === null || init.scenario.startsWith("perf") || init.scenario === "tutorial") return Promise.resolve();
  const over = g.over;
  const ticks = over === null ? g.currentTick() : over.ticks;
  // 新手教學 opened in a game (R25: 「這一局會存著，教學完…按『繼續上一局』就接得上」): kept however short, uploaded as away.
  if (over === null && ticks < MIN_ABANDONED_TICKS && why !== "leave") return Promise.resolve();
  const k = keptOf(g);
  // A game over is sent however short; one still going from a minute on (a shorter one kept for 新手教學 is not sent).
  const upload = why !== "minute" && (over !== null || ticks >= MIN_ABANDONED_TICKS) && (over !== null ? !k.ended : ticks > k.uploaded);
  const save = over === null && (why === "hidden" || why === "minute" || why === "leave") && ticks > k.saved;
  // Nothing new since the last time: no export, no write, no upload.
  if (!upload && !save) return k.job;
  if (upload) {
    k.uploaded = ticks;
    k.ended = over !== null;
  }
  // Set before it is written (so a second event in the meantime writes nothing again), put back when it was not written
  // (iOS freezing the page mid-write, WebKit aborting the transaction: mobile 2026-11-30), so the next event tries again.
  const savedBefore = k.saved;
  const unsave = () => {
    if (k.saved !== ticks) return;
    k.saved = savedBefore;
    awayKept = false;
  };
  if (save) k.saved = ticks;
  const s0 = performance.now();
  const screen = save ? g.screenState() : null;
  const asked = performance.now();
  const screenMs = asked - s0;
  k.job = k.job.then(() =>
    g.exportLog().then((log) => {
      if (log === null || log.jsonl === "") {
        if (save) unsave();
        return;
      }
      const got = performance.now();
      const keepRecord = () => {
        if (!upload) return;
        const end = over !== null ? { result: resultFor(over.winner, init.human ?? 0), reason: reasonName(over.reason), ticks } : { result: "abandoned" as const, reason: why === "hidden" || why === "leave" ? "hidden" : "", ticks };
        // 美術 and 介面 in use, and the note of the page that last died with a game on screen (once, logs/heartbeat.ts).
        const record = makeRecord({ id: crypto.randomUUID(), code, commit: __COMMIT__, protocol: PROTOCOL_VERSION, scenario: init.scenario, difficulty: init.difficulty?.[1] ?? "normal", end, lastHash: g.lastHash, log: log.jsonl, art: artInUse(), ui: formalUi() ? "r6" : "proto", crash: heartbeat.takeCrash() });
        void logs.keep(record, k.game);
      };
      if (screen === null || g.over !== null) {
        keepRecord();
        return;
      }
      const saved: SavedGame = {
        savedAt: Date.now(),
        commit: __COMMIT__,
        protocol: PROTOCOL_VERSION,
        build: __SIM_BUILD__,
        game: k.game,
        init: { seed: init.seed, scenario: init.scenario, difficulty: init.difficulty?.[1] ?? "normal", map: init.map ?? "fixed", maxTicks: init.maxTicks ?? 0, enemyAi: init.ai[1] ?? true, culture: g.culture },
        log: log.jsonl,
        hashes: log.hashes,
        tick: log.tick,
        screenVersion: SCREEN_VERSION,
        screen,
      };
      const built = performance.now();
      // 繼續上一局's save first, the record (and its upload) once it is written (ceo 2026-11-24): going to the
      // background, iOS may freeze the page soon after, and WebKit then aborts an IndexedDB transaction under
      // way (bugs.webkit.org 202705); the save is what puts the game back.
      return saveStore.save(saved).then((written) => {
        if (written) hook.saves++;
        else unsave();
        hook.lastSave = { tick: log.tick, logBytes: log.jsonl.length, hashes: log.hashes.length, exportMs: got - asked, screenMs, receiveMs: g.logReceiveMs, buildMs: built - got, putMs: saveStore.lastPutMs };
        keepRecord();
      });
    }),
  );
  return k.job;
}

/** What a game that ended still had to do (its record, its save cleared: forgetGame at game_over), by game. */
const ending = new WeakMap<Game, Promise<void>>();

/** The game is over, or another takes its place: its record as above, then no 繼續上一局 for it. */
function forgetGame(g: Game, why: "end" | "restart"): Promise<void> {
  const k = keptOf(g);
  // 新手教學 and 量測: the game kept before them stays kept (R25; ceo 2026-11-24: a 量測 game that ends clears nothing).
  if (isSideGame(g)) return k.job;
  // Never offered again, from now (its record and its save's clearing come after; ceo 2026-12-07: a clear that never got
  // through left it on the phone for 繼續上一局).
  saveStore.forget(k.game);
  return keepGame(g, why).then(() => {
    k.job = k.job.then(() => saveStore.clear()).then(() => undefined);
    return k.job;
  });
}

// To the background (D-083): iPhone Safari may drop the page while it is away, with the game.
// The iOS app says so itself as it loses the foreground (#590: app-away at sceneWillResignActive — Home, the app switcher,
// Control Centre, Notification Centre, a call, the lock): hidden came too late there (some 0.3 s before the page froze)
// or never (mobile's run 46372572084), so the game was neither paused nor kept. app-away does what hidden does (the user
// 2026-11-30: all of them save and pause; game.ts pauses), and once: hidden and pagehide after it, the game still paused
// there, keep nothing more (its last ticks, sent before the pause took, would be a second export and write). The web
// page gets no app-away: hidden and pagehide as before.
function goAway(from: "app" | "page"): void {
  heartbeat.leave("away");
  if (game === null) return;
  if (from === "page" && awayKept && game.paused) return;
  awayKept = from === "app";
  void keepGame(game, "hidden");
}
document.addEventListener("app-away", () => goAway("app"));
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") goAway("page");
});
window.addEventListener("pagehide", () => goAway("page"));
// What the save's store leaves under way as the page goes (after goAway's save): the next page notes it (pageText).
window.addEventListener("pagehide", () => {
  try {
    sessionStorage.setItem(LEFT_BUSY_KEY, saveStore.busy());
  } catch {
    // No sessionStorage: not known.
  }
});

/** 美術 the game on screen is drawn with: x3, x2, test, or off (none chosen, or they would not load). */
function artInUse(): string {
  return loadedArt?.inUse ?? "off";
}

/** The last error the page met (for the heartbeat), without its stack. */
let lastError: string | null = null;
window.addEventListener("error", (e) => {
  lastError = String(e.message).slice(0, 200);
});
window.addEventListener("unhandledrejection", (e) => {
  lastError = String(e.reason instanceof Error ? e.reason.message : e.reason).slice(0, 200);
});

/** Every BEAT_EVERY_MS while a game is on screen and seen: what it is doing (logs/heartbeat.ts). */
function beatNow(): void {
  const g = game;
  // 新手教學: no crash note for it (the next record would carry one about a game never sent).
  if (g === null || !hook.ready || hook.screen !== "battle" || g.over !== null || document.visibilityState === "hidden" || isTutorial(g)) {
    heartbeat.leave(g === null || g.over !== null ? "ended" : "away");
    return;
  }
  const snap = g.view?.curr?.snap;
  heartbeat.beat({
    state: "playing",
    since: Math.round(performance.timeOrigin),
    tick: g.currentTick(),
    units: snap === undefined ? 0 : snap.units.length / UNIT_STRIDE,
    buildings: snap === undefined ? 0 : snap.buildings.length / BUILDING_STRIDE,
    art: artInUse(),
    gpuPages: loadedArt?.art.resident.pages ?? 0,
    gpuMB: Math.round((loadedArt?.art.resident.bytes ?? 0) / 1e6),
    contextLost: gpu.contextLost,
    lastError,
    commit: __COMMIT__,
  });
}
setInterval(beatNow, BEAT_EVERY_MS);

/**
 * 有新版本 (D-042): checked when the page opens and whenever it comes back from the
 * background. The start screen offers 更新 (a reload); during a game the player is only told
 * once, and nothing reloads under him.
 */
let newerTold = false;
let newer: string | null = null;
async function checkVersion(): Promise<void> {
  const deployed = await deployedCommit();
  if (deployed === null || !isNewer(__COMMIT__, deployed)) return;
  newer = deployed;
  $("update").hidden = false;
  if (hook.screen === "battle" && game !== null && !newerTold) {
    newerTold = true;
    game.toast("有新版本：回到開局畫面（選單 → 回開局畫面）就能更新");
  }
}
$("update-now").addEventListener("click", () => {
  if (newer !== null) location.assign(updateHref(location.href, newer));
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void checkVersion();
});
void checkVersion();
$("start-game").addEventListener("click", () => {
  // A game that ended is not gone on (ceo 2026-12-06): 開始 is a new one, also while it is still being let go (endOver).
  const playing = game !== null && game.over === null;
  void (playing ? continueGame() : newGame(params.scenario ?? "standard")).catch(loadFailed);
});
$("restart-game").addEventListener("click", () => {
  void newGame().catch(loadFailed);
});
// 新手教學 (R25): under 開始, 正式介面 only (ceo 2026-11-15: the prototype has none).
$("tutorial-start").hidden = !formalUi();
$("tutorial-start").addEventListener("click", () => startTutorial());

/**
 * Start a game, ending the one on screen if there is one (開始, 重來). `measure`: the perf
 * scenario for 量測, which opens the lab and starts measuring once the game runs; `variant`:
 * art-v7 量測's (D-128), with its art, measured for 10 minutes.
 */
async function newGame(scenario: ScenarioName = "standard", measure = false, variant: ArtVariant | null = null, battle = false): Promise<void> {
  loadTimes.begin(measure ? "量測" : game === null ? "開始" : "重來");
  // Kept from here, before its 100-odd MB come down: a reload while they load is the memory too.
  if (variant !== null) markMeasuring(`art-v7 ${variant.label}（載入圖）`);
  const load: Loading = { stopped: false, stage: "art", again: () => void newGame(scenario, measure, variant, battle).catch(loadFailed) };
  loading = load;
  hook.screen = "battle";
  hook.ready = false;
  loadingShow();
  const app = await stage();
  // 重來 leaves the game on screen: keep its record first (D-056). A new game takes the place
  // of the one kept for 繼續上一局 (D-083), once it shows (取消 meanwhile leaves that one kept).
  // 新手教學 (R25) and 量測 (ceo 2026-11-24) take nobody's place: a game on screen is kept for 繼續上一局 (however
  // short), the one kept before stays; a game after them is new.
  const tutorial = scenario === "tutorial";
  const side = tutorial || measure;
  const takesSave = !side && (game === null || isSideGame(game));
  if (game !== null && !isSideGame(game)) await (side ? keepGame(game, "leave") : forgetGame(game, "restart"));
  hideSaved();
  endTutor();
  game?.destroy();
  game = null;
  hook.game = undefined;
  if (load.stopped) return;
  const port = params.mock ? new MockPort(params.round7, params.map ?? mapMode, params.outpostHide ? "hide" : params.outpost, params.gallery, params.mine, params.walls, params.siege, params.keep, params.market) : createSimPort(simFailed);
  // Players get the chosen 難度 and no time limit (D-024); 量測 always plays 普通 with the
  // 30-minute limit, like the determinism check and CI, so the numbers compare between runs.
  // 大軍交戰 (lab.ts BATTLE): both sides the computer at 困難, no time limit (they fight at once).
  const level: AiDifficulty = battle ? BATTLE.difficulty : measure ? "normal" : difficulty;
  const maxTicks = battle ? 0 : measure ? MAX_TICKS : 0;
  const enemyAi = measure || params.enemyAi;
  // 地圖 (D-074): the start screen's choice (a test page may ask for one); 量測 always the fixed map, so the numbers compare between runs.
  const map: MapMode = measure ? "fixed" : (params.map ?? mapMode);
  const art = await artForGame(variant);
  if (load.stopped) return port.terminate?.();
  load.stage = "ground";
  loadingShow();
  const ground = await groundForGame();
  const edge = await edgeForGame();
  if (load.stopped) return port.terminate?.();
  load.stage = "map";
  loadingShow();
  const watch = mapWatch(load);
  const g = new Game(app, port, $("hud"), {
    seed: params.seed ?? newSeed(),
    scenario,
    tps: measure ? SPEED_TPS.normal : (params.tps ?? SPEED_TPS.normal),
    fake: params.mock,
    // 量測 always has the computer playing (all systems on).
    enemyAi,
    difficulty: level,
    maxTicks,
    map,
    watch: battle || (params.watch && !measure),
    watchDifficulty: battle ? BATTLE.difficulty : undefined,
    measure,
    env: ((e) => (battle ? () => ({ ...e(), measure: BATTLE_LABEL }) : e))(env(scenario, gameText(level, maxTicks, enemyAi, map, battle || (params.watch && !measure)))),
    checkPort: params.mock ? null : () => createSimPort(showError),
    art,
    culture: params.culture ?? culture,
    view: params.view ?? (params.edge ? "diamond" : (loadedArt?.view ?? undefined)),
    ghost: params.ghost ?? undefined,
    ground,
    edge,
    groundQuality: params.groundQuality,
    artAvailable,
    artChanged,
    astcSample,
    artMeasure: artMeasureHook,
    res: resHook,
    groundCache: params.groundCache,
    groundCacheSwitched: groundCacheSwitched,
    life,
    ended: () => void ending.set(g, forgetGame(g, "end")),
    build: __SIM_BUILD__,
    minute: () => void keepGame(g, "minute"),
  });
  game = g;
  if (params.test) hook.game = gameHook(g);
  // 新手教學 (R25): 自動村民 paused before the first snapshot (core 2026-11-15: they would eat the food 5 spearmen need).
  if (tutorial) g.autoArmy.villagersPaused = true;
  g.start();
  watch.on("模擬回第一個畫面", () => g.loadState());
  await g.whenReady();
  // The battlefield drawn once behind the start screen, then shown (not a black screen while its pictures go up).
  watch.on("第一個畫面畫出來");
  await firstFrame();
  if (game !== g || load.stopped) return watch.done();
  // The old save cleared before the game shows, waited for at most CLEAR_WAIT_MS (save.ts: a store that does not answer
  // must not keep the game from starting; 重試 would wait on it again). A late one stays queued, before the new game's
  // first save. The old game is not offered again even so (SaveStore.clear: EndedGames).
  if (takesSave) {
    watch.on("清掉上一局的存檔");
    await saveStore.clear();
  }
  // 開局提示 (D-044): once per game, here at its start (重來 is a new game; 繼續這局 is not),
  // unless the player chose 不再提示 (正式介面's 設定 turns it back on). Not in 新手教學 (R25).
  const hinting = !tutorial && !measure && params.hint && !loadTownHintOff();
  if (hinting && game === g && !load.stopped) {
    // Under 載入中, the game paused, until the battlefield's first frames are drawn (game/settle.ts, ceo 2026-12-10):
    // the hint then comes over a page that takes its 知道了 at once. Within 準備地圖's limit, as a step of its own.
    watch.on("畫面穩定");
    g.holdForHint();
    await g.settle();
    hook.hintSettle = g.hintSettle;
    // For the app's diag line too (mobile-diag reads the page, not the test hook): how it ended, its time, its frames.
    const st = g.hintSettle;
    if (st !== null) document.documentElement.dataset.hintSettle = `${st.reason} ${st.ms} ms, ${st.frames} frames, 地面快取 ${st.taken}`;
  }
  watch.done();
  if (game !== g || load.stopped) return;
  loadingDone();
  $("start").hidden = true;
  hook.ready = true;
  if (tutorial) {
    // 新手教學 (R25): no 開局提示.
    tutor = new Tutor(g, $("hud"), { leave: () => endTutorial("start"), finish: (next) => endTutorial(next) });
    return;
  }
  // In the frame 載入中 went in (same task): no frame between them.
  if (hinting) g.showTownHint();
  if (measure) {
    g.focusBattle();
    g.lab.show();
    const seconds = params.measureSeconds;
    const windowMs = battle ? (seconds !== null ? seconds * 1000 : BATTLE.windowMs) : variant === null ? undefined : seconds !== null ? seconds * 1000 : ART_MEASURE_MS;
    g.lab.startMeasure(performance.now(), windowMs, variant ?? undefined, battle ? BATTLE.warmupMs : undefined);
  }
}

function endTutor(): void {
  tutor?.destroy();
  tutor = null;
}

/** 新手教學 (R25): from the start screen, or from 設定 in a game (that game kept for 繼續上一局 first). */
function startTutorial(): void {
  void newGame("tutorial").catch(loadFailed);
}

/**
 * A new game on its way (開始, 重來, 新手教學, the first game after it, 量測): the start screen stays, its buttons giving
 * way to what it is doing, where 繼續上一局 shows its progress (ceo 2026-11-18: the screen was black until the game
 * showed, and the player took it for broken). No share of it is known for real: the bar runs back and forth.
 * 取消 goes back to the start screen; a failure says why, with 重試.
 */
interface Loading {
  stopped: boolean;
  stage: "art" | "ground" | "map";
  again: () => void;
}
let loading: Loading | null = null;
const LOADING_TEXT: Record<Loading["stage"], string> = { art: "載入中：下載圖片", ground: "載入中：準備地面", map: "載入中：準備地圖" };
/**
 * 準備地圖 (ceo 2026-12-06): the new game's simulation answering and its first frame, at most this long; then 載入失敗
 * saying what it was waiting for, with 重試 and 回開局畫面. mobile's run 47544758558 (the app's simulator, after
 * bg-trips' trips to the background): 開始's click came, the card stayed on 準備地圖 for 60 s; the app opened again, the
 * same start took 4.6 s. Its two waits with no end of their own: the Worker's first snapshot and the old save's clearing
 * (which of them, not verified). 35 s, about twice the slowest start measured: mobile's 54 starts of 走一遍 on the app's
 * simulator (12/04–12/06, 7 GB machines) took 15.6 s at most from the tap (median 6.6 s), the main test's 22 starts
 * 16.5 s at most to 開局提示; here 準備地圖 alone took 8.4 s at most (1.5 CPUs, two at once, both browsers).
 */
const MAP_LIMIT_MS = 35_000;

/** How often 準備地圖's limit is looked at (ms); a step counts this twice at most (FrontClock). */
const MAP_WATCH_STEP_MS = 500;

/**
 * 準備地圖's limit (MAP_LIMIT_MS) for this load, counted while the page is in front (front-clock.ts: hidden, its frames
 * and its load stop; that is no load stuck): `on` says what it waits for now, `done` once it waits no more.
 */
function mapWatch(load: Loading): { on: (what: string, state?: () => string) => void; done: () => void } {
  let what = "";
  let state: (() => string) | undefined;
  const clock = new FrontClock(performance.now(), 2 * MAP_WATCH_STEP_MS);
  const timer = window.setInterval(() => {
    if (loading !== load || load.stopped) return window.clearInterval(timer);
    if (clock.step(performance.now(), document.visibilityState === "visible") < MAP_LIMIT_MS) return;
    window.clearInterval(timer);
    const why = `準備地圖超過 ${MAP_LIMIT_MS / 1000} 秒，在等${what}${state === undefined ? "" : `（${state()}）`}`;
    // In 走一遍's line too (hook.slow): the card's words go with the load's retry.
    slowNote(why);
    loadFailed(new Error(why));
  }, MAP_WATCH_STEP_MS);
  return {
    on: (w, s) => {
      what = w;
      state = s;
    },
    done: () => window.clearInterval(timer),
  };
}

/** Under 下載圖片 (ceo 2026-11-18): why the first game is slower. */
const FIRST_DOWNLOAD_NOTE = "第一次要下載圖片，之後就不用了";
loadTimes.onStep = () => {
  if (loading?.stage === "art") loadingShow();
};

function loadingShow(): void {
  const l = loading;
  // Stopped (取消, or failed: its reason stays up while the pictures it asked for still come in).
  if (l === null || l.stopped) return;
  const start = $("start");
  start.classList.remove("over-battle");
  start.classList.add("continuing");
  start.hidden = false;
  $("hud").style.visibility = "hidden";
  $("start-buttons").hidden = true;
  $("continue-progress").hidden = false;
  const files = loadTimes.filesIn;
  $("continue-progress-text").textContent = l.stage === "art" && files > 0 ? `${LOADING_TEXT.art}（已下載 ${files} 個檔）` : LOADING_TEXT[l.stage];
  const bar = $("continue-bar") as HTMLProgressElement;
  bar.hidden = false;
  bar.removeAttribute("value");
  $("continue-retry").hidden = true;
  $("continue-cancel").textContent = "取消";
  const note = $("loading-note");
  note.textContent = FIRST_DOWNLOAD_NOTE;
  note.hidden = l.stage !== "art";
}

/** The start screen's buttons back where the line was (the game shows, or 取消). */
function loadingDone(): void {
  loading = null;
  $("start").classList.remove("continuing");
  $("hud").style.visibility = "";
  $("start-buttons").hidden = false;
  $("continue-progress").hidden = true;
  $("loading-note").hidden = true;
  $("continue-retry").hidden = true;
  $("continue-cancel").textContent = "取消";
}

/** The first frame with the new game's battlefield (the load measurement's end); at most 10 s, for a page that draws none. */
function firstFrame(): Promise<void> {
  const until = performance.now() + 10_000;
  return new Promise((resolve) => {
    const look = () => {
      if (!loadTimes.measuring || performance.now() > until) resolve();
      else window.setTimeout(look, 50);
    };
    look();
  });
}

/** A new game that could not start: why, 重試 and 回開局畫面 (no game is left on screen). Else the error box, as before. */
function loadFailed(err: unknown): void {
  const l = loading;
  if (l === null) {
    showError(err);
    return;
  }
  console.error(err);
  l.stopped = true;
  game?.destroy();
  game = null;
  hook.game = undefined;
  $("continue-progress-text").textContent = `載入失敗：${err instanceof Error ? err.message : String(err)}`;
  ($("continue-bar") as HTMLElement).hidden = true;
  $("loading-note").hidden = true;
  $("continue-retry").hidden = false;
  $("continue-cancel").textContent = "回開局畫面";
}
/** The simulation's Worker failed (createSimPort): on the loading line while a game loads. */
const simFailed = (message: string): void => loadFailed(new Error(message));

$("continue-retry").addEventListener("click", () => {
  const again = loading?.again;
  if (again === undefined) return;
  loading = null;
  again();
});

/** 取消 while a new game loads, or 回開局畫面 after it failed: the start screen as when the page opened. */
function stopLoading(): void {
  const l = loading;
  if (l === null) return;
  l.stopped = true;
  endTutor();
  game?.destroy();
  game = null;
  hook.game = undefined;
  loadingDone();
  freshStart();
}

/** The start screen as when the page opened: 開始, and 繼續上一局 if a game is kept. */
function freshStart(saved = true): void {
  hook.screen = "start";
  hook.ready = false;
  $("difficulty-note").hidden = true;
  $("about-note").hidden = false;
  $("start-game").textContent = "開始";
  $("restart-game").hidden = true;
  $("start").classList.remove("over-battle");
  $("start").hidden = false;
  // 繼續上一局: looked for now, or by the caller once its game is gone (endOver).
  if (saved) void showSaved();
}

/**
 * 回開局畫面 after the game ended (won, lost, given up; ceo 2026-12-06): the start screen as when the page opened, no
 * 繼續這局 (it went back to the game over, stopped). The game goes once its record is kept and its save cleared (forgetGame
 * at game_over; its log comes from the game itself); only then is 繼續上一局 looked for, so the ended one is never offered.
 */
function endOver(g: Game): void {
  freshStart(false);
  void (ending.get(g) ?? keptOf(g).job).then(() => {
    // 開始 or 重來 meanwhile: newGame let it go.
    if (game !== g) return;
    g.destroy();
    game = null;
    hook.game = undefined;
    void showSaved();
  });
}

/**
 * The tutorial left (✕ → 離開), or over (開始第一局, 回開局畫面): its game gone, the start screen as when the page
 * opened, 繼續上一局 offered again if a game was kept.
 */
function endTutorial(next: "first" | "start"): void {
  endTutor();
  game?.destroy();
  game = null;
  hook.game = undefined;
  if (next === "first") {
    void newGame("standard").catch(loadFailed);
    return;
  }
  freshStart();
}

/** 地面快取 switched in the 量測 panel (render/ground-cache.ts): kept in the address (the art-v7 量測 pages it opens), test pages only. */
const groundCacheSwitched = params.test
  ? (on: boolean) => {
      const url = new URL(location.href);
      if (on) url.searchParams.delete("gcache");
      else url.searchParams.set("gcache", "0");
      history.replaceState(history.state, "", url);
    }
  : undefined;

/** 戰場像素比 for the 量測 panel (battlefield-res.ts): test pages only. */
const resHook = params.test
  ? {
      device: window.devicePixelRatio,
      now: () => app?.renderer.resolution ?? resFor(params.res),
      set: (two: boolean) => {
        if (app !== null) setBattlefieldRes(app, two);
      },
    }
  : undefined;

/**
 * art-v7 量測 (D-128) for the 量測 panel: its buttons, with this build's art-lab.lock.json (or the
 * test page's stand-ins); each opens a page of its own straight into it (?measure=), so that one's
 * textures are gone before the next. What it cost, for its result.
 */
const artMeasureHook =
  __ART_LAB_TAG__ === null && __ART_TAG__ === null && params.art !== "test"
    ? undefined
    : {
        open: (v: ArtVariant) => {
          const url = new URL(location.href);
          url.searchParams.set("measure", v.id);
          location.assign(url.href);
        },
        cost: artCost,
        drawn: () => (loadedArt === null ? "關" : `${loadedArt.art.label}${astcMissing === null ? "" : `（${astcMissing}）`}`),
        gpuAstc: () => app !== null && hasAstc(app),
      };

/**
 * 美術 (D-085): the units drawn from war-game-ui's atlases, as chosen in the 量測 panel (a test
 * page may ask with ?art=), loaded when a game starts and kept while the choice holds. Off, or
 * when they will not load: the shapes. Only the picture: the game itself is the same.
 */
const artAvailable = __ART_TAG__ !== null || params.art === "test";
/**
 * ASTC 樣本 (D-085): the spearman from the PNG page and from the ASTC one, at 3×, premultiplied as
 * the game draws them (art-v7.1 on, D-128): art-lab.lock.json's Release while there is one, else
 * the game's own; the test page's stand-ins.
 */
const sampleTag = __ART_LAB_TAG__ ?? __ART_TAG__;
const astcSample: AstcSample | undefined =
  params.art === "test"
    ? { unit: "spear_e", png: "./art/test/x3/units/spear_e/", astc: "./art/test/x3/units/spear_e/", straight: false }
    : sampleTag === null
      ? undefined
      : { unit: "spear_e", png: `./art/${sampleTag}/x3/units/spear_e/`, astc: `./art/${sampleTag}/x3/units/spear_e/`, straight: false };
/**
 * `view`: how the art's Release is drawn (art-release.json, ui's design/r11/edge-format.md): "diamond"
 * for art-v7 on (the user 2026-11-02 chose 菱形斜看 again, D-117), switching the battlefield to the
 * diamond and 浮空大陸's edge with it; absent (art-v6.3 and before), 方形斜看 as before. `key`: its
 * folder and whether it is compressed; `compressed`: its ASTC pages' list (D-128), the edge's too;
 * `inUse`: for the heartbeat (x3, x3_astc…).
 */
let loadedArt: { key: string; base: string; art: UnitArt; view: "diamond" | null; compressed: Compressed | null; inUse: string } | null = null;
/** The choice the game on screen was started with (美術, 貼圖, the Release). */
let artChoiceUsed: string | null = null;
/** 美術 and 貼圖 as asked for (the 量測 panel's or the page's), and the Release they come from. */
function artWanted(variant: ArtVariant | null = null): { choice: ArtChoice | "test"; tex: TexChoice; tag: string | null; key: string } {
  const choice = params.art === "test" ? "test" : (variant?.scale ?? params.art ?? loadArtChoice());
  const tex = variant?.tex ?? params.tex ?? loadTexChoice();
  // art-v7 量測 (D-128), and a test page's ?artlab=1: art-lab.lock.json's Release (the test page's stand-ins with ?art=test).
  const tag = (variant !== null || params.artLab) && choice !== "test" ? (__ART_LAB_TAG__ ?? __ART_TAG__) : __ART_TAG__;
  return { choice, tex, tag, key: `${choice}|${tex}|${tag}` };
}
const artChanged = (): boolean => artWanted().key !== artChoiceUsed;
let artFailed: string | null = null;
/** Why 貼圖 ASTC was asked for and the PNGs drawn (D-128), or null. */
let astcMissing: string | null = null;
/** The ASTC pages under `base` (art-release-astc.json, art-v7.1 on), or null: none there; once a page (a Release's files never change). */
const astcLists = new Map<string, Promise<Compressed | null>>();
function astcList(base: string): Promise<Compressed | null> {
  let list = astcLists.get(base);
  if (list === undefined) {
    list = fetchAstcList(base);
    astcLists.set(base, list);
  }
  return list;
}
async function fetchAstcList(base: string): Promise<Compressed | null> {
  try {
    const list = (await json(`${base}art-release-astc.json`, loadTimes)) as { files?: Record<string, unknown> };
    const files = Object.keys(list.files ?? {});
    return files.length === 0 ? null : { base, files: new Set(files) };
  } catch {
    return null;
  }
}
/**
 * `variant`: art-v7 量測's (D-128): art-lab.lock.json's Release at its scale and 貼圖, every atlas
 * loaded (the siege engines' too), so that what it costs is all of it.
 */
async function artForGame(variant: ArtVariant | null = null): Promise<UnitArt | null> {
  loadTimes.mark("art");
  const wanted = artWanted(variant);
  const { choice, tex, tag } = wanted;
  artChoiceUsed = wanted.key;
  // The fake world draws the shapes, unless the page asks (?art=: its gallery, D-085).
  let base = params.mock && params.art === null ? null : artBase(choice, tag);
  // 貼圖 ASTC (D-128): the pages art-release-astc.json lists, on a GPU that takes ASTC; else the
  // PNGs, 3 倍's at 2 倍 (art-v7's 3 倍 as PNG is more than the iPhone kept).
  let compressed: Compressed | null = null;
  let scale = choice;
  astcMissing = null;
  if (base !== null && tex === "astc") {
    const gpuAstc = app !== null && hasAstc(app);
    compressed = gpuAstc ? await astcList(base) : null;
    if (compressed === null) {
      astcMissing = gpuAstc ? "這版美術沒有壓縮圖" : "這台的顯示卡沒有 ASTC";
      scale = artScale(choice, tex, false);
      base = artBase(scale, tag);
    }
  }
  const key = `${base}|${compressed === null ? "png" : "astc"}`;
  if (loadedArt !== null && loadedArt.key === key) {
    loadTimes.artDone("沿用");
    return loadedArt.art;
  }
  loadedArt?.art.destroy();
  loadedArt = null;
  artFailed = null;
  if (base === null) {
    loadTimes.artDone("關");
    return null;
  }
  try {
    loadTimes.artFrom(base);
    // Each page to the GPU as it is decoded, its decoded picture let go (unit-art.ts: the iPhone dropped long games).
    const renderer = app?.renderer ?? null;
    const upload = renderer === null ? null : (t: Texture) => renderer.texture.initSource(t.source);
    const label = `${scale === "test" ? "測試圖" : ART_LABEL[scale]}${compressed === null ? "" : " ASTC"}`;
    const names = variant !== null && scale !== "test" ? [...ATLAS_NAMES, ...SIEGE_ATLASES] : ATLAS_NAMES;
    const art = await loadUnitArt(base, label, names, loadTimes, upload, compressed);
    // The Release's own description: missing (the test page's stand-ins) or older, no view.
    const release = (await json(`${base}art-release.json`, loadTimes).catch(() => null)) as { view?: unknown } | null;
    const inUse = `${scale}${compressed === null ? "" : "_astc"}`;
    loadedArt = { key, base, art, view: release?.view === "diamond" ? "diamond" : null, compressed, inUse };
    loadTimes.artDone("載入");
    return loadedArt.art;
  } catch (err) {
    artFailed = err instanceof Error ? err.message : String(err);
    console.warn(`art: ${artFailed}`);
    loadTimes.artDone("失敗");
    return null;
  }
}
/**
 * 浮空大陸's edge (R11 C, D-118): ui's edge/ beside the atlases, with the diamond the art asks for
 * (or a test page's ?edge=1); a test page's else the development set (public/art/edge-dev/, local),
 * else the stand-ins. Null: none (it is not drawn). Loaded once a page.
 */
let loadedEdge: { key: string; edge: Promise<EdgeArt | null> } | null = null;
/** The edge loaded, once it is (art-v7 量測's cost). */
let edgeLoaded: EdgeArt | null = null;
function edgeForGame(): Promise<EdgeArt | null> {
  if (!params.edge && loadedArt?.view !== "diamond") return Promise.resolve(null);
  // Beside the atlases, as they are: another scale or 貼圖 (art-v7 量測), the edge with it.
  const key = loadedArt?.key ?? "";
  if (loadedEdge === null || loadedEdge.key !== key) {
    const art = loadedArt === null ? [] : [`${loadedArt.base}edge/`];
    const bases = params.test ? [...art, "./art/edge-dev/x3/edge/", "./art/test/x3/edge/"] : art;
    const compressed = loadedArt?.compressed ?? null;
    // On the GPU at once, what it was made from let go, as the atlases' pages.
    const renderer = app?.renderer ?? null;
    const upload = renderer === null ? null : (t: Texture) => renderer.texture.initSource(t.source);
    const edge = (async () => {
      for (const b of bases) {
        const e = await loadEdge(b, loadTimes, compressed, upload);
        if (e !== null) return e;
      }
      return null;
    })().catch((err: unknown) => {
      console.warn(`edge: ${String(err)}`);
      return null;
    });
    loadedEdge = { key, edge };
    void edge.then((e) => {
      if (loadedEdge?.edge === edge) edgeLoaded = e;
    });
  }
  return loadedEdge.edge;
}
/**
 * 寫實地面 (D-093): war-game-ui's ground set beside the atlases (art-v6 on); the players' only that
 * (美術關 or no set: the two greens). A test page's (?test=1&ground=real) else the development set
 * from R7's CC0 textures (scripts/fetch-ground-dev.ts, local), else its stand-ins. Loaded once a page.
 */
let loadedGround: Promise<GroundTextures | null> | null = null;
function groundForGame(): Promise<GroundTextures | null> {
  if (params.ground !== "real") return Promise.resolve(null);
  if (loadedGround === null) {
    const art = loadedArt === null ? [] : [`${loadedArt.base}ground/`];
    const bases = params.test ? [...art, "./art/ground-dev/", "./art/test/ground/"] : art;
    if (bases.length === 0) return Promise.resolve(null);
    loadedGround = loadGround(bases, loadTimes).catch((err: unknown) => {
      console.warn(`ground: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    });
  }
  return loadedGround;
}

/** For the lab's result: which atlases and how many pages, or why none. */
function artText(): string {
  if (artFailed !== null) return `載入失敗（${artFailed}）`;
  if (loadedArt === null) return "關";
  const r = loadedArt.art.resident;
  const astc = r.astc > 0 ? `，ASTC ${r.astc} 頁` : "";
  const missing = astcMissing === null ? "" : `（要 ASTC，但${astcMissing}，用 PNG）`;
  return `${loadedArt.art.label}，${loadedArt.art.pages} 頁圖${astc}，顯示卡 ${(r.bytes / 2 ** 20).toFixed(1)} MB${missing}`;
}

/** What the atlases and the edge take on the GPU now (art-v7 量測, D-128); the ground is the game's to add. */
function artCost(): Omit<ArtCost, "ground"> {
  const r = loadedArt?.art.resident ?? { pages: 0, bytes: 0, astc: 0 };
  const edge = [...(edgeLoaded?.textures.values() ?? [])];
  return {
    atlas: r.bytes,
    edge: edge.reduce((n, t) => n + gpuBytes(t.source), 0),
    pages: r.pages + edge.length,
    astcPages: r.astc + edge.filter((t) => t.source.format.startsWith("astc")).length,
  };
}

/** 重來, 回開局畫面 and 量測, from the game's menu. */
const life: HudLifecycle = {
  restart: () => void newGame().catch(loadFailed),
  // 新手教學's 回開局畫面 (the result's, the menu's): the tutorial over.
  // 新手教學's and 量測's: their game gone, 繼續上一局 offered again (ceo 2026-11-24).
  // A game that ended (won, lost, given up): no game in progress any more (ceo 2026-12-06).
  toStart: () => (isSideGame(game) ? endTutorial("start") : game !== null && game.over !== null ? endOver(game) : showStart()),
  tutorial: () => startTutorial(),
  perf: (k) => void (k === "battle" ? newGame(BATTLE.scenario, true, null, true) : newGame(k, true)).catch(loadFailed),
};

/**
 * 繼續上一局 (D-083) on the start screen of a page just opened: the game this phone kept, if
 * any. Played on another simulation (the site was updated), it cannot go on: the button is
 * grey and says why.
 */
let savedGame: SavedGame | null = null;
function continueNote(text: string | null): void {
  const note = $("continue-note");
  note.hidden = text === null;
  note.textContent = text ?? "";
  $("about-note").hidden = text !== null;
}
async function showSaved(): Promise<void> {
  const button = $("continue-last") as HTMLButtonElement;
  const s = params.mock || params.watch ? null : await saveStore.load();
  // A game started meanwhile.
  if (game !== null) return;
  savedGame = s;
  button.hidden = s === null;
  if (s === null) return;
  button.textContent = continueLabel(s);
  const ok = canGoOn(s, PROTOCOL_VERSION, __SIM_BUILD__);
  button.disabled = !ok;
  // The likelier wish, and 開始 clears the game kept: 繼續上一局 is the main button then.
  button.classList.toggle("secondary", !ok);
  $("start-game").classList.toggle("secondary", ok);
  continueNote(ok ? null : UPDATED_TEXT);
}
void showSaved();
/** A game is on: the start screen offers 繼續這局 and 重來 from now on. */
function hideSaved(): void {
  savedGame = null;
  $("continue-last").hidden = true;
  $("start-game").classList.remove("secondary");
  continueNote(null);
}
$("continue-last").addEventListener("click", () => {
  if (savedGame !== null && game === null) void resumeGame(savedGame).catch(showError);
});

/** While the simulation runs the saved game again: how far, and 取消. */
function continueProgress(tick: number | null, toTick = 0): void {
  const busy = tick !== null;
  $("start").classList.toggle("continuing", busy);
  // The game's buttons wait behind, out of sight, until it is where it was.
  $("hud").style.visibility = busy ? "hidden" : "";
  $("start-buttons").hidden = busy;
  $("continue-progress").hidden = !busy;
  if (!busy) return;
  $("continue-progress-text").textContent = progressText(tick, toTick);
  const bar = $("continue-bar") as HTMLProgressElement;
  bar.hidden = false;
  bar.value = toTick > 0 ? tick / toTick : 0;
}
/** Ends the wait for the game being run again (取消, or it cannot go on). */
let stopResume: (() => void) | null = null;
$("continue-cancel").addEventListener("click", () => {
  if (loading !== null) {
    stopLoading();
    return;
  }
  // The Worker stops where it is (PROTOCOL.md 9.1: no cancelling message); the save stays.
  game?.destroy();
  game = null;
  hook.game = undefined;
  continueProgress(null);
  stopResume?.();
  void showSaved();
});

/**
 * 繼續上一局: the saved game, run again by the simulation up to where it was (the progress on
 * the start screen), then its screen as it was, paused until 繼續. When it cannot go on, the
 * start screen says why in one of two kinds (ceo 2026-10-17) and the save is cleared; the
 * game's record went up in the background already.
 */
async function resumeGame(saved: SavedGame): Promise<void> {
  loadTimes.begin("繼續上一局");
  continueNote(null);
  continueProgress(0, saved.tick);
  hook.ready = false;
  const app = await stage();
  const { init } = saved;
  const speed = screenUsable(saved) ? saved.screen.speed : "normal";
  const art = await artForGame();
  const stopped = new Promise<void>((resolve) => {
    stopResume = resolve;
  });
  const g: Game = new Game(app, createSimPort(showError), $("hud"), {
    seed: init.seed,
    scenario: init.scenario,
    tps: params.tps ?? SPEED_TPS[speed],
    fake: false,
    enemyAi: init.enemyAi,
    difficulty: init.difficulty,
    maxTicks: init.maxTicks,
    map: init.map,
    watch: false,
    env: env(init.scenario, gameText(init.difficulty, init.maxTicks, init.enemyAi, init.map, false)),
    checkPort: () => createSimPort(showError),
    art,
    // The art's view (a game kept from before art-v7 is drawn as the art now is: only the picture).
    view: params.view ?? (params.edge ? "diamond" : (loadedArt?.view ?? undefined)),
    ground: await groundForGame(),
    edge: await edgeForGame(),
    groundQuality: params.groundQuality,
    // As it was played, not the start screen's choice now (a save from before the choice: 東陸).
    culture: CULTURES.find((c) => c === init.culture) ?? DEFAULT_CULTURE,
    artAvailable,
    artChanged,
    astcSample,
    artMeasure: artMeasureHook,
    res: resHook,
    groundCache: params.groundCache,
    groundCacheSwitched: groundCacheSwitched,
    life,
    ended: () => void ending.set(g, forgetGame(g, "end")),
    build: __SIM_BUILD__,
    minute: () => void keepGame(g, "minute"),
    resume: saved,
    progress: (tick, toTick) => {
      if (game === g) continueProgress(tick, toTick);
    },
    continueFailed: (reason, tick) => {
      if (game !== g) return;
      g.destroy();
      game = null;
      hook.game = undefined;
      void saveStore.clear();
      continueProgress(null);
      hideSaved();
      continueNote(failureText(reason, tick));
      stopResume?.();
    },
  });
  game = g;
  // The same game: its record keeps its entry on the phone, uploaded again only once further.
  kept.set(g, { game: saved.game, uploaded: saved.tick, saved: saved.tick, ended: false, job: Promise.resolve() });
  if (params.test) hook.game = gameHook(g);
  g.start();
  const ready = await Promise.race([g.whenReady().then(() => true), stopped.then(() => false)]);
  stopResume = null;
  if (!ready || game !== g) return;
  continueProgress(null);
  hideSaved();
  $("start").hidden = true;
  hook.screen = "battle";
  hook.ready = true;
  // Said now that the battlefield shows (the strip waited hidden while the game was run again).
  if (g.screenLost) g.toast(SCREEN_LOST_TEXT);
}

/** Back from the start screen to the game in progress; it stays paused until 繼續. */
async function continueGame(): Promise<void> {
  $("start").hidden = true;
  hook.screen = "battle";
}

/** 回開局畫面: pause the game and offer 繼續這局 or 重來. */
function showStart(): void {
  game?.pause();
  hook.screen = "start";
  // A game is in progress: a new 難度 or 地圖 applies from the next game. That line takes the
  // place of the note on the stand-in shapes, so the card still fits the phone held sideways.
  $("difficulty-note").hidden = false;
  $("about-note").hidden = true;
  $("start-game").textContent = "繼續這局";
  $("restart-game").hidden = false;
  // 正式介面: the game itself behind the card, not the still of when the page opens (ui/r6.css).
  $("start").classList.toggle("over-battle", game !== null);
  $("start").hidden = false;
}

/** A new game's seed. It is an input to the simulation (recorded in the command log), not simulation state. */
function newSeed(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] >>> 1 || 1;
}

function showError(err: unknown): void {
  const box = $("error");
  box.hidden = false;
  box.textContent = `出錯了：${err instanceof Error ? err.message : String(err)}`;
  console.error(err);
}

// art-v7 量測 (D-128): a page its button opened goes straight into it (not one reloaded in the middle of one).
if (measureNow !== null && cutShort === null) void newGame(ART_MEASURE_SCENARIO, true, measureNow).catch(loadFailed);
// 按鈕不動 (the user 2026-11-27, ceo; lab/stable-buttons.ts): the test page that taps every button, for Playwright and the
// app's XCUITest. Loaded only then.
if (params.test && params.mock && new URLSearchParams(location.search).get("stable") === "1") void import("./lab/stable-buttons.ts").then((m) => m.runStableButtons());
// 走一遍 (the user 2026-12-01; ceo 2026-12-02; lab/walk.ts): the game played through on the real simulation, a part at a
// time, for Playwright and the app's XCUITest. Loaded only then.
if (params.test && !params.mock && new URLSearchParams(location.search).get("walk") !== null) void import("./lab/walk.ts").then((m) => m.runWalk());
