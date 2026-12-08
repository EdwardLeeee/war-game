// 按鈕不動 (the user 2026-11-27 on TestFlight 0.1.0 (4): 「你app需要驗證每個按鈕跟加減法，兵按加號減號還是會框框跳動」;
// ceo 2026-11-27, D-155: the button under the finger never moves, and what comes and goes never pushes it): every
// button of every panel tapped, the ones pressed again and again (− +, 訓練, 買賣…) ten times in a row, and while it
// goes on, every button's place measured; and what each tap should do checked where it is known.
//
// The page drives itself (the test page only, ?test=1&mock=1&stable=1; loaded by main.ts): it says where to tap next on
// one line of text, and whoever runs it taps there for real (Playwright's touchscreen in e2e/app-buttons.spec.ts; the
// app's XCUITest in iOS's simulator, war-game-mobile, mobile/stable-buttons). The line (#stable-buttons, rewritten
// only when it changes: XCUITest may miss text rewritten under it):
//   stable-buttons {"step":3,"total":40,"next":{"seq":7,"id":"…","x":512.5,"y":300,"times":10,"gap":150},"moved":[…5],
//                   "movedCount":0,"pressed":0,"miss":0,"bad":0,"errors":0,"ok":true,"done":false}
//   step, next {x, y, times, gap} (CSS px from the screen's top left: XCUITest's points), done and ok keep their names
//   and meaning (mobile reads only those); ok: nothing moved, no tap landed elsewhere, no reaction wrong, no error, and
//   every screen got into (scenesMissed 0).
//   next.seq grows by one each time: a runner taps a next once, then waits for null or another seq (the same place may
//   be asked twice in a row: a building's panel opened again).
// A second line, #stable-detail ("stable-detail {…}"), each step's full record, written as each step ends.
// Everything also on window.__stableButtons (Playwright reads it).
//
// What counts as moved: a button there when the step began, still there, whose place (its layout's, transforms left
// out; and as seen, transforms in) changed by more than 1 px. The button tapped is judged by its layout only: its own
// pressed look (R6-25-01: 3 px down in 主題 A, 95 % in B) is the design's (ceo 2026-11-27). Buttons that come or go
// are not moves. Panels and the legion's texts are measured too and reported, not judged (what moved beside it).

import { adjustRatio, type Ratio } from "../ui/hud/economy-ratio.ts";
import { VILLAGER_MAX, VILLAGER_STEP } from "../game/auto-army.ts";
import { MOCK_RULES } from "../mock/mock-port.ts";
import { UNIT_NAME } from "../ui/hud/names.ts";
import { MARKET_HINT_KEY, saveHintSeen } from "../hint-pref.ts";

/** What the runner taps next: `times` taps `gap` ms apart at (x, y). */
interface Next {
  /** Grows by one each time a tap is asked for (the same id may come twice: a building tapped again). */
  seq: number;
  id: string;
  x: number;
  y: number;
  times: number;
  gap: number;
}

interface Move {
  step: number;
  /** The button tapped. */
  tapped: string;
  key: string;
  kind: "layout" | "seen" | "size";
  dx: number;
  dy: number;
  /** Judged (a button, its screen the same) or only reported (a panel, a text, or after the tap changed the screen). */
  judged: boolean;
  /** One of KNOWN (R28), within its most: listed in the line's known, not counted. */
  known?: string;
  /** The tap had changed the screen (context()) when it moved. */
  otherScreen?: boolean;
  /** Only seen, by a pressed look's size, on the button a late tap of the step before landed on (lateTaps): not judged. */
  late?: boolean;
}

interface StepRecord {
  step: number;
  scene: string;
  id: string;
  label: string;
  times: number;
  setup: boolean;
  missed: string[];
  /** Taps after the button was gone (nothing left to cancel…): noted, not misses. */
  gone: string[];
  /**
   * Taps of the step before that came only now, where that step asked for them (a slow machine: mobile 2026-12-01, a tap
   * of 81 s; the next step's first tap landed on the button before): noted, not misses, not counted as this step's.
   */
  late: string[];
  /** The tap changed the screen (another panel or dialog): what moved then is reported, not judged. */
  otherScreen: boolean;
  moved: Move[];
  /** The tapped button's own largest move as seen (its pressed look). */
  pressed: number;
  /**
   * Why (the first time a button moved in this step): what in its panel was not as at the step's start, each part as
   * "-" then and "+" now (tag.class, top, height, its own words): a line that came, a text that grew…
   */
  why: string[];
  /** exact: checked against what it should come to; changed: only that something one sees changed. */
  reaction: "ok" | "bad" | "unknown";
  reactionKind: "exact" | "changed" | "none";
  /**
   * How heavy the page was (mobile 2026-11-28: the app's taps slower and slower after step 100, then nothing for 7 min):
   * the step's ms from asking for its taps to its record, its frames and their gaps (ms, the most and the middle one),
   * the world's units and the page's elements at its end.
   */
  load?: { ms: number; frames: number; frameMax: number; frameMid: number; units: number; nodes: number; paused: boolean; ticks: number };
  reactionNote: string;
}

interface Results {
  line: Record<string, unknown>;
  /** KNOWN's moves as measured (the line's known). */
  knownSeen: { r28: string; scene: string; tapped: string; key: string; px: number }[];
  steps: StepRecord[];
  pressedList: { scene: string; label: string; times: number }[];
  notPressed: { scene: string; label: string; reason: string }[];
  noReaction: { scene: string; label: string; reason: string }[];
  /** Panels this fake world cannot show (NOT_COVERED). */
  notCovered: { panel: string; reason: string }[];
  /** Checked only that something one sees changed (not what it should be). */
  changedOnly: { scene: string; label: string }[];
  errors: string[];
  /** REACTION_EXCEPTIONS met: the button, what its reaction was, and why it is let pass. */
  excepted: { scene: string; label: string; note: string; why: string }[];
  /** ✕ and 收起 not where the user put them (R28-03 B; checkColumn): each scene's each kind once. */
  layout: { scene: string; note: string }[];
  /** What checkColumn measured right, each scene's each kind once (「伐木場：＋ 旁邊是收起（隔 6 px）」). */
  layoutSeen: string[];
  /** Buttons beside ✕, 收起 or 展開 (left of it, its line, within 16 px): listed, not judged (no one has ruled on them). */
  neighbours: string[];
  /**
   * What stopped the game or its picture, not this page (ceo 2026-12-01): 「gpu-lost 第 N 步」 (WebGL lost: the game pauses
   * and asks for a reload, mobile's run 46605113997), 「app-away」, 「hidden」, 「portrait」, each with the step.
   */
  machine: string[];
  done: boolean;
}

declare global {
  interface Window {
    __stableButtons?: Results;
  }
}

type Hook = NonNullable<NonNullable<Window["__proto"]>["game"]>;

/**
 * Taps in a row on those pressed again and again: 10, or ?reps=N (the app's XCUITest, a few seconds a tap). Read as the
 * run starts (this module is imported in Node too: e2e/app-buttons.spec.ts reads KNOWN).
 */
let REPEAT = 10;
const GAP_MS = 150;
/** After the last tap, measured this long more (what a tap sets off comes after it). */
const AFTER_MS = 1000;
const MOVE_PX = 1;
/**
 * A step not tapped in this long is given up (a runner gone, a tap that never came): 30 s and 15 s a tap (the app's
 * XCUITest takes 6–7 s a tap in CI's simulator: run 46090502053's ten took 69 s, past the 60 s this was).
 */
let stepMs: number | null = null;
const stepTimeoutMs = (times: number) => (stepMs === null ? 30_000 + 15_000 * times : stepMs * times);

/** Pressed again and again: − and +, 訓練, 買賣, 叫 1 名, 取消訓練, 村民目標. */
const REPEATED = /^(多要|少要) 1 名|^村民目標(多|少)|^(糧|木|金)(多|少)一點|^訓練|^取消訓練|^買 |^賣 |^叫 1 名/;

/** Not tapped, and why (they end or leave the game, or start another); `scene`: only there. */
const NOT_TAPPED: { re: RegExp; reason: string; scene?: string }[] = [
  { re: /^重來/, reason: "會結束這一局、開新局" },
  { re: /^回開局畫面/, reason: "會離開這一局" },
  { re: /^新手教學/, reason: "會離開這一局、開新手教學" },
  { re: /^量測/, reason: "會另開一局量測" },
  { re: /^確定性檢查/, reason: "會跑很久的檢查，不是玩家的按鈕" },
  { re: /^更新/, reason: "會重新載入頁面" },
  { re: /^投降$/, reason: "會結束這一局（確定投降）", scene: "確定投降？" },
];

/** Panels this page cannot open in its fake world (?mock=1&market=1), and why: listed with the results. */
export const NOT_COVERED: { panel: string; reason: string }[] = [
  { panel: "攻城工坊", reason: "這個假世界（市場）沒有攻城；攻城的假世界是 ?siege=1，另一套規則" },
  { panel: "搶還是治理（攻下城鎮時）", reason: "要真的打下一座城才會出來，假世界裡測試頁沒有辦法讓它出來" },
  { panel: "中立城鎮、敵方城鎮", reason: "面板只有字、沒有按鈕（panels.ts town：搶／治理只在我方攻下時，留守只在我方的城）" },
];

/**
 * Known, waiting for the user's choice (ceo 2026-11-28): measured and listed (the line's known), not failed — only
 * these buttons, in this panel, when this is tapped, by at most the most measured + 2 px. Anything else, or more, fails.
 * Only R28's items might ever be here, and they are fixed: e2e/app-buttons.spec.ts checks it is empty.
 */
export interface Known {
  r28: "R28-01" | "R28-02";
  item: string;
  scene: string;
  tapped: RegExp;
  moved: RegExp;
  maxPx: number;
}
/**
 * Reactions this fake world cannot show yet (ceo 2026-12-01, B: #585 closes, a PR after makes them measurable and empties
 * this): each a named button, its one kind of 「bad」 reaction let pass, with why. Where they are is measured as ever
 * (a move fails); another button with the same 「bad」, or this one with another, fails. Listed on the line (excepted).
 */
export const REACTION_EXCEPTIONS: readonly { scene: string; label: RegExp; note: RegExp; why: string }[] = [
];

export const KNOWN: readonly Known[] = [
  // R28-01 (只選遠程兵) and R28-02 (✕ and 收起), the user's choices 2026-11-28, fixed in this PR: none left.
];

const results: Results = { line: {}, knownSeen: [], notCovered: [], steps: [], pressedList: [], notPressed: [], noReaction: [], changedOnly: [], errors: [], excepted: [], layout: [], layoutSeen: [], neighbours: [], machine: [], done: false };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
const visible = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
const labelOf = (e: Element) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().replace(/\s+/g, " ");
const norm = (s: string) => s.replace(/[0-9]+/g, "#").slice(0, 48);
const hook = (): Hook => {
  const g = window.__proto?.game;
  if (g === undefined) throw new Error("no game");
  return g;
};

/** The two lines, each rewritten only when it changes. */
function writeLines(detail?: StepRecord): void {
  const put = (id: string, text: string) => {
    let el = document.getElementById(id);
    if (el === null) {
      el = document.createElement("div");
      el.id = id;
      el.style.cssText = "position:fixed;left:0;bottom:0;max-width:40vw;font:9px/1.1 monospace;color:#fff;background:rgba(0,0,0,0.5);pointer-events:none;z-index:99999;white-space:nowrap;overflow:hidden";
      if (id === "stable-detail") el.style.bottom = "12px";
      document.body.appendChild(el);
    }
    if (el.textContent !== text) {
      el.textContent = text;
      el.setAttribute("aria-label", text);
    }
  };
  put("stable-buttons", `stable-buttons ${JSON.stringify(results.line)}`);
  if (detail !== undefined) put("stable-detail", `stable-detail ${JSON.stringify(detail)}`);
}

let stepNo = 0;
/** The part this page runs (?part=k), 0 for all: on the line, so the runner knows the page runs it. */
let partNo = 0;
let seq = 0;
let planned = 0;
const counts = { movedCount: 0, pressedPx: 0, miss: 0, bad: 0, scenesMissed: 0, covered: 0, layout: 0, late: 0 };
/** The step WebGL was lost at (the game paused for good, its picture gone): what is measured after it is not counted. */
let gpuLostAt: number | null = null;
/** The step's pointer events so far, as the line says them. */
let tapsNow: string | null = null;
function setLine(next: Next | null, done = false): void {
  const moved = results.steps.flatMap((s) => s.moved.filter((m) => m.judged && m.known === undefined)).slice(0, 5);
  // KNOWN's (R28), each with the most measured: never hidden (ceo 2026-11-28).
  const most = new Map<string, number>();
  for (const k of results.knownSeen) most.set(`${k.r28} ${k.scene}/${norm(k.tapped)} ${k.key}`, Math.max(most.get(`${k.r28} ${k.scene}/${norm(k.tapped)} ${k.key}`) ?? 0, k.px));
  const known = [...most].map(([what, px]) => ({ what, px }));
  results.line = {
    part: partNo,
    step: stepNo,
    total: Math.max(planned, stepNo),
    next,
    moved,
    movedCount: counts.movedCount,
    known,
    pressed: counts.pressedPx,
    miss: counts.miss,
    bad: counts.bad,
    errors: results.errors.length,
    // A screen it could not get into is buttons not tapped: not ok (its reason in notPressed).
    scenesMissed: counts.scenesMissed,
    // Why (the app reads only this line: run 47511387821 missed 糧倉 and its reason was nowhere in it).
    scenesMissedWhy: results.notPressed.filter((n) => n.label === "（整個畫面）" || n.label === "（之後的按鈕）").map((n) => `${n.scene}：${n.reason}`.slice(0, 400)),
    // A button one sees and cannot tap (something over its middle): not ok (#585: 收起 moved over 賣 100 木).
    covered: counts.covered,
    // ✕ and 收起 not as the user put them, or not measured where they should have been (R28-03 B, ceo 2026-11-30).
    layout: counts.layout,
    // The named exceptions met (their reaction let pass, REACTION_EXCEPTIONS): never hidden.
    excepted: results.excepted.map((e) => `${e.scene}/${norm(e.label)}`),
    // Taps of a step that came in the next one (a slow machine): not misses (ceo 2026-12-01), counted here.
    late: counts.late,
    // WebGL lost (the machine's memory): the step; not ok, what came after not counted as the buttons' (ceo 2026-12-01).
    gpuLost: gpuLostAt,
    // This step's pointer events so far, "down/up/cancel" (null between steps): a runner that gives up says what came.
    taps: tapsNow,
    ok: counts.movedCount === 0 && counts.miss === 0 && counts.bad === 0 && results.errors.length === 0 && counts.scenesMissed === 0 && counts.covered === 0 && counts.layout === 0 && gpuLostAt === null,
    done,
  };
  results.done = done;
  writeLines();
}

// --- measuring ------------------------------------------------------------------------------------------------

const dialogTitle = () => document.querySelector(".dialog:not([hidden])")?.getAttribute("aria-label") ?? "";
/**
 * Where the player is: what is selected, the dialog open, the panel open or folded, the lab, the mode. A tap that changes it
 * (another panel, another dialog) lays out another screen: what moves then is not a button moving under a finger, and
 * is reported, not judged.
 */
function context(): string {
  const sel = hook().selection();
  // Scrolled or not, from what scrolls (the panel's `scrolled` class follows it a scroll event late): mobile's run
  // 47555180363, 召回 judged moved 3 px, ⌄'s smooth scroll's first step read before its scroll event marked the panel
  // scrolled, the 43 after it on another screen (ceo 2026-12-06). A scroll that goes on from a scrolled panel, or a panel
  // built again at another scroll, is judged as before.
  const frame = document.querySelector(".sel-info");
  const own = frame?.className.toString().split(" ").filter((c) => c !== "scrolled").join(" ") ?? "";
  const scrolled = (frame?.querySelector(".sel-body")?.scrollTop ?? 0) > 0;
  // The mode too: another mode is another prompt over the battlefield (its words, so its 取消, elsewhere).
  return JSON.stringify([sel.building, sel.units.length > 0, dialogTitle(), own, scrolled, document.querySelector("section.lab:not([hidden])") !== null, hook().mode()]);
}

/** What is measured: every button, the panels and the legion's texts (only buttons judged). */
/**
 * Markers over the battlefield, not the interface's buttons (ceo 2026-12-01: 「鏡頭移到哨所」 moved ±1.17 px as the
 * soldiers walked): 進駐's tags on buildings and its arrows at the screen's edge (ui/enter-layer.ts), placed from where
 * the buildings and the selected soldiers are on the map. Their moves are listed, not judged; a tap on one is still
 * checked (on it, not covered, its reaction). Only these: any other button that moves is judged as ever.
 */
const MAP_MARKERS = ".enter-layer";
const MEASURED = "button, .sel-info, .sel-bar, .dialog-card, .sel-info > *, .sel-info .group-actions, .sel-info .group-places > *, .sel-info .group-row, .sel-info .group-type, .sel-info .group-has, .sel-info .group-want, .sel-info .sel-head, .sel-info .group-places, .sel-info .sel-more, .sel-info .queue";
const PANELS = ".dialog, .sel-info, .sel-bar, .cmds, .groups, .controls, .res-bar, .lab, #hud";

interface Place {
  lx: number;
  ly: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  button: boolean;
  /** On the battlefield, not the interface (MAP_MARKERS): where it is follows the map and the soldiers. */
  map: boolean;
}

function keyOf(e: HTMLElement, count: Map<string, number>): string {
  const panel = e.closest(PANELS);
  const where = panel === null ? "?" : panel.matches(".dialog") ? `dialog:${panel.getAttribute("aria-label") ?? ""}` : panel.id !== "" ? `#${panel.id}` : (panel.className.toString().split(" ")[0] ?? "?");
  const what = e.matches("button") ? norm(labelOf(e)) : `${e.tagName.toLowerCase()}.${e.className.toString().split(" ")[0]} ${norm(e.closest(".group-row")?.querySelector(".group-type")?.textContent ?? "")}`;
  const k = `${where}|${what}`;
  const n = count.get(k) ?? 0;
  count.set(k, n + 1);
  return `${k}|${n}`;
}

function placeOf(e: HTMLElement): Place {
  let lx = 0;
  let ly = 0;
  for (let n: HTMLElement | null = e; n !== null; n = n.offsetParent as HTMLElement | null) {
    lx += n.offsetLeft;
    ly += n.offsetTop;
  }
  const r = e.getBoundingClientRect();
  return { lx, ly, vx: r.x, vy: r.y, w: e.offsetWidth, h: e.offsetHeight, button: e.matches("button"), map: e.closest(MAP_MARKERS) !== null };
}

function placesNow(): Map<string, { el: HTMLElement; at: Place }> {
  const out = new Map<string, { el: HTMLElement; at: Place }>();
  const count = new Map<string, number>();
  for (const e of document.querySelectorAll<HTMLElement>(MEASURED)) {
    if (!visible(e) || e.closest("#stable-buttons, #stable-detail") !== null) continue;
    out.set(keyOf(e, count), { el: e, at: placeOf(e) });
  }
  return out;
}

/**
 * Watches from now till stop(): each change to the page (a MutationObserver's callback comes before the next paint, so
 * every state that could be painted is read), each pointer event and each frame (WebKit drawing in software at 3 has a
 * few a second). Those there at the start, compared with where they were.
 */
/** A panel's parts, one line each: path, top, height, width and its own words (numbers kept). */
function outline(root: Element): string[] {
  const out: string[] = [];
  const walk = (e: Element, path: string, depth: number) => {
    if (!visible(e)) return;
    const r = e.getBoundingClientRect();
    const own = [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent?.trim() ?? "").join("").slice(0, 24);
    const me = `${path}/${e.tagName.toLowerCase()}.${e.className.toString().split(" ").filter((c) => c !== "is-pressed").join(".")}`;
    out.push(`${me} y${Math.round(r.y)} h${Math.round(r.height)} w${Math.round(r.width)} ${own}`);
    if (depth < 7) [...e.children].forEach((c, i) => walk(c, `${me}[${i}]`, depth + 1));
  };
  walk(root, "", 0);
  return out;
}
const panelsNow = () => [...document.querySelectorAll(".sel-info, .sel-bar, .dialog-card")].filter(visible);
/** The panel's rows (its own, and what scrolls'), each its class and height: what came, went or grew. */
function panelRows(): string {
  const frame = [...document.querySelectorAll<HTMLElement>(".sel-info")].find(visible);
  if (frame === undefined) return "-";
  const row = (e: Element) => `${e.className.toString().split(" ")[0] ?? e.tagName} ${Math.round(e.getBoundingClientRect().height)}`;
  const body = frame.querySelector(":scope > .sel-body");
  const own = [...frame.children].filter(visible).map((e) => (e === body ? `body ${Math.round(e.getBoundingClientRect().height)} [${[...e.children].filter(visible).map(row).join(", ")}]` : row(e)));
  return own.join(" | ");
}

/** Two outlines' differences, at most 12 lines of each ("-" then, "+" now: both, or a long "then" hid "now"). */
function outlineDiff(a: string[], b: string[]): string[] {
  const sa = new Set(a);
  const sb = new Set(b);
  return [...a.filter((l) => !sb.has(l)).map((l) => `- ${l}`).slice(0, 12), ...b.filter((l) => !sa.has(l)).map((l) => `+ ${l}`).slice(0, 12)];
}

function watch(step: number, tapped: string, tappedKey: string): { stop: () => { moved: Move[]; pressed: number; otherScreen: boolean; why: string[]; gaps: number[] } } {
  const base = placesNow();
  const baseOutline = panelsNow().flatMap(outline);
  const baseRows = panelRows();
  let why: string[] = [];
  const ctx0 = context();
  let ctxChanged = false;
  const worst = new Map<string, Move>();
  let pressed = 0;
  let on = true;
  const sample = () => {
    if (!on) return;
    const other = context() !== ctx0;
    if (other) ctxChanged = true;
    for (const [k, now] of placesNow()) {
      const b = base.get(k);
      if (b === undefined) continue;
      const a = b.at;
      const n = now.at;
      const mine = k === tappedKey;
      const layout = { dx: n.lx - a.lx, dy: n.ly - a.ly };
      const seen = { dx: +(n.vx - a.vx).toFixed(2), dy: +(n.vy - a.vy).toFixed(2) };
      const size = { dx: n.w - a.w, dy: n.h - a.h };
      if (mine && !other) pressed = Math.max(pressed, Math.abs(seen.dx), Math.abs(seen.dy));
      for (const [kind, d] of [
        ["layout", layout],
        ["seen", seen],
        ["size", size],
      ] as const) {
        if (mine && kind === "seen") continue;
        const v = Math.max(Math.abs(d.dx), Math.abs(d.dy));
        if (v <= MOVE_PX) continue;
        const w = worst.get(`${kind}|${k}`);
        const judged = a.button && !a.map && kind !== "size" && !other;
        if (judged && why.length === 0) why = [...outlineDiff(baseOutline, panelsNow().flatMap(outline)), `rows then: ${baseRows}`, `rows now: ${panelRows()}`];
        // A judged move is kept over a bigger one on another screen.
        if (w === undefined || (judged && !w.judged) || (judged === w.judged && v > Math.max(Math.abs(w.dx), Math.abs(w.dy)))) worst.set(`${kind}|${k}`, { step, tapped, key: k, kind, dx: d.dx, dy: d.dy, judged, ...(other ? { otherScreen: true } : {}) });
      }
    }
  };
  const mo = new MutationObserver(sample);
  mo.observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "hidden", "disabled"] });
  const onEvent = () => queueMicrotask(sample);
  const types = ["pointerdown", "pointerup", "click", "touchstart", "touchend"];
  for (const t of types) document.addEventListener(t, onEvent, true);
  const gaps: number[] = [];
  let lastFrame = performance.now();
  const loop = () => {
    if (!on) return;
    const t = performance.now();
    gaps.push(t - lastFrame);
    lastFrame = t;
    sample();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  return {
    stop: () => {
      sample();
      on = false;
      mo.disconnect();
      for (const t of types) document.removeEventListener(t, onEvent, true);
      return { moved: [...worst.values()], pressed, otherScreen: ctxChanged, why, gaps };
    },
  };
}

// --- reactions --------------------------------------------------------------------------------------------------

interface Reaction {
  /** exact: the number or state it should come to; changed: only that something one sees changed (listed apart). */
  kind: "exact" | "changed";
  before: () => unknown;
  /** "" when right, else what was wrong (it may wait a moment: a panel being built anew). */
  after: (before: unknown, times: number) => string | Promise<string>;
}

/** `check` till it says "" (a panel built anew over a few frames), at most 1.5 s: its last word. */
async function settled(check: () => string): Promise<string> {
  let last = check();
  const t0 = performance.now();
  while (last !== "" && performance.now() - t0 < 1500) {
    await frame();
    last = check();
  }
  return last;
}

/** Buttons visible now (in #hud and dialogs), by label with numbers as #. */
const labelsNow = () => [...document.querySelectorAll<HTMLButtonElement>("button")].filter((b) => visible(b) && b.closest("#stable-buttons, #stable-detail, #start") === null).map((b) => norm(labelOf(b)));
const hasLabel = (re: RegExp) => [...document.querySelectorAll<HTMLButtonElement>("button")].some((b) => visible(b) && re.test(labelOf(b)));
const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** What one sees, coarsely: the screen (context()), the buttons, which are on, paused and speed, the groups. */
function seenState(): string {
  const g = hook();
  const h = g.header();
  const on = [...document.querySelectorAll<HTMLButtonElement>("button.active, button[aria-pressed=true], button.is-active")].filter(visible).map((b) => norm(labelOf(b)));
  const words = [...document.querySelectorAll(".sel-info:not([hidden]) output, .sel-info:not([hidden]) .depot-count, .dialog:not([hidden]) output, .dialog:not([hidden]) .ratio-value, .dialog:not([hidden]) b, .dialog:not([hidden]) span")].map((e) => e.textContent ?? "");
  return JSON.stringify({ ctx: context(), labels: labelsNow(), on, paused: h.paused, speed: h.speed, groups: g.groupInfo().map((x) => [x.ids.length, x.want, x.refill]), words });
}

const exact = (before: () => unknown, after: (b: unknown, n: number) => string | Promise<string>): Reaction => ({ kind: "exact", before, after });

const numberIn = (sel: string): number | null => {
  const t = document.querySelector(sel)?.textContent ?? "";
  const m = /-?[0-9]+/.exec(t);
  return m === null ? null : Number(m[0]);
};

function ratioNow(): Ratio | null {
  const vals = [...document.querySelectorAll(".dialog .ratio-row .ratio-value")].map((e) => Number(/[0-9]+/.exec(e.textContent ?? "")?.[0] ?? "NaN"));
  return vals.length === 3 && vals.every((v) => Number.isFinite(v)) ? { food: vals[0], wood: vals[1], gold: vals[2] } : null;
}

/** What a tap on this button should do, where it is known. */
/** Soldiers in the building whose panel is up: its counts (哨所's too, not its note) and whether 召回's line is there. */
const insideCounts = () => [...document.querySelectorAll(".sel-info .garrison-count:not(.outpost-note)")].filter(visible).map((e) => (e.textContent ?? "").trim());
const recallShown = () => [...document.querySelectorAll<HTMLElement>(".sel-info button")].some((b) => visible(b) && /召回$/.test(labelOf(b)));
/** Places kept for new soldiers (等新兵) on the panel up. */
const callWaiting = () => [...document.querySelectorAll(".sel-info .call-waiting")].some((e) => visible(e) && (e.textContent ?? "").trim() !== "");
/** None in it, none on their way in (the user 2026-12-01, A: 全部離開 stops them too), no 召回, no place kept. */
const allOut = () => insideCounts().every((t) => /^0\//.test(t) && !/正過來/.test(t)) && !recallShown() && !callWaiting();
/** How long they must stay out: one on its way in that was not stopped walks in within it (the fake world's 20 ticks a second). */
const STAY_OUT_MS = 1500;
/** Till they are all out, at most 60 s, and still out STAY_OUT_MS later: "" or why not. */
async function waitAllOut(): Promise<string> {
  const t0 = performance.now();
  while (!allOut() && performance.now() - t0 < 60_000) await frame();
  if (!allOut()) return `兵沒有走出去（60 秒後：${insideCounts().join("、")}${recallShown() ? "，還有召回" : ""}${callWaiting() ? "，還有等新兵" : ""}）`;
  const t1 = performance.now();
  while (allOut() && performance.now() - t1 < STAY_OUT_MS) await frame();
  return allOut() ? "" : `兵出去了又有兵進來（${insideCounts().join("、")}）`;
}

/**
 * The +/− kind, pressed again and again (the user's 「加減法」): one that changes nothing is a failure, not a 「沒驗反應」
 * (ceo 2026-12-01: ten such were tapped and measured nothing, so a jump they would make could not be seen).
 */
const lastEvents: string[] = [];
let eventsT0 = 0;
/**
 * The last pointer and touch events (type, on what, ms since the first), kept for a switch that did not switch
 * (ceo 2026-12-01: the app's 取消進駐 twice; real touches through WKWebView — how long held, a pointercancel among them,
 * the same tap reaching the battlefield's gestures, which in 進駐 pick a building).
 */
function recordEvents(): void {
  const push = (text: string) => {
    if (eventsT0 === 0) eventsT0 = performance.now();
    lastEvents.push(`${text}+${Math.round(performance.now() - eventsT0)}`);
    if (lastEvents.length > 16) lastEvents.shift();
  };
  const on = (e: Event) => {
    const t = e.target instanceof Element ? e.target : null;
    const b = t?.closest("button");
    const what = b !== null && b !== undefined ? `「${labelOf(b)}」` : t === null ? "?" : `${t.tagName.toLowerCase()}${t.id === "" ? "" : `#${t.id}`}`;
    // The button no longer on the page (rebuilt while the finger was on it: ceo 2026-12-05, the app's 取消進駐 a third time).
    push(`${e.type}@${what}${b !== null && b !== undefined && !b.isConnected ? "（已拆掉）" : ""}`);
  };
  for (const type of ["pointerdown", "pointerup", "pointercancel", "touchstart", "touchend", "touchcancel", "click"]) document.addEventListener(type, on, { capture: true, passive: true });
  // A row of buttons built again (its buttons taken off the page): which, among the events, so that a tap whose click
  // never came says whether its button was replaced between the finger down and up.
  new MutationObserver((list) => {
    for (const m of list) {
      const gone = [...m.removedNodes].some((n) => n instanceof Element && (n.tagName === "BUTTON" || n.querySelector("button") !== null));
      if (!gone || !(m.target instanceof Element) || m.target.closest("#stable-buttons, #stable-detail") !== null) continue;
      // The same row again and again (a layer drawn each frame): one entry, counted, so the taps stay among the last.
      const what = `重建@${m.target.classList[0] ?? m.target.tagName.toLowerCase()}`;
      const last = lastEvents.at(-1) ?? "";
      const same = new RegExp(`^${escape(what)}(×(\\d+))?\\+`).exec(last);
      if (same !== null) lastEvents[lastEvents.length - 1] = `${what}×${Number(same[2] ?? "1") + 1}${last.slice(last.lastIndexOf("+"))}`;
      else push(what);
    }
  }).observe(document.body, { childList: true, subtree: true });
}

/**
 * What stops the game or its picture, not this page (ceo 2026-12-01; mobile's run 46605113997: WebGL lost, the game paused
 * with 「畫面資源不足，請重新整理」, 市場's 買賣 then 「看到 0」): each with its step, in results.machine; WebGL lost also on
 * the line (gpuLost), from where nothing is counted as the buttons'. The canvas's events do not bubble: caught on the way down.
 */
function recordMachine(): void {
  const note = (what: string) => {
    if (results.machine.length < 20) results.machine.push(`${what} 第 ${stepNo} 步`);
  };
  window.addEventListener(
    "webglcontextlost",
    () => {
      if (gpuLostAt === null) gpuLostAt = stepNo;
      note("gpu-lost");
    },
    true,
  );
  window.addEventListener("webglcontextrestored", () => note("gpu-restored"), true);
  document.addEventListener("app-away", () => note("app-away"));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) note("hidden");
  });
  const portrait = typeof matchMedia === "function" ? matchMedia("(orientation: portrait)") : null;
  portrait?.addEventListener("change", () => {
    if (portrait.matches) note("portrait");
  });
}

const PLUSMINUS = /^(多要|少要) 1 名|^村民目標(多|少)|^(糧|木|金)(多|少)(一點|留)|^(多|少)留守 1 名|^(多|少)派 1 名|^叫 1 名|^訓練|^取消訓練|^(買|賣) /;
/** `read` till it moves the way `up` says from `from` (up: more, else fewer), at most `ms`: what it read last. */
async function moved(read: () => number | null, from: number | null, up: boolean, ms: number): Promise<number | null> {
  const t0 = performance.now();
  let now = read();
  while (!(now !== null && from !== null && (up ? now > from : now < from)) && performance.now() - t0 < ms) {
    await frame();
    now = read();
  }
  return now;
}
/** Soldiers taken by the building whose panel is up: in it, on their way and waiting for recruits (等新兵); and its room. */
function takenNow(): { taken: number; room: number } | null {
  const t = insideCounts()[0] ?? "";
  const m = /^([0-9]+)\/([0-9]+)/.exec(t);
  if (m === null) return null;
  const coming = Number(/([0-9]+) 名正過來/.exec(t)?.[1] ?? "0");
  const wait = [...document.querySelectorAll(".sel-info .call-waiting")].map((e) => [...(e.textContent ?? "").matchAll(/([0-9]+)/g)].reduce((n, x) => n + Number(x[1]), 0)).reduce((a, b) => a + b, 0);
  return { taken: Number(m[1]) + coming + wait, room: Number(m[2]) };
}

function reactionFor(label: string, el: HTMLElement): Reaction | string {
  // 叫 1 名…: each tap one more taken (in, on the way, or waiting for a recruit) till it is full.
  if (/^叫 1 名/.test(label)) {
    return exact(
      () => takenNow()?.taken ?? null,
      async (b, n) => {
        const t0 = performance.now();
        let now = takenNow();
        while (now !== null && b !== null && now.taken <= (b as number) && now.taken < now.room && performance.now() - t0 < 3000) {
          await frame();
          now = takenNow();
        }
        if (now === null || b === null) return "讀不到駐守幾名";
        return now.taken > (b as number) || now.taken >= now.room ? "" : `按了沒造成變化：駐守（含正過來、等新兵）按 ${n} 下前後都是 ${now.taken}／${now.room}`;
      },
    );
  }
  // 多派／少派 1 名村民採X: those gathering by it, more or fewer (those sent walk there first: up to 20 s).
  let pm = /^(多|少)派 1 名村民採(.)$/.exec(label);
  if (pm !== null) {
    const up = pm[1] === "多";
    const read = () => numberIn(".sel-info .depot-count");
    return exact(read, async (b) => {
      const now = await moved(read, b as number | null, up, 20_000);
      return now !== null && b !== null && (up ? now > (b as number) : now < (b as number)) ? "" : `按了沒造成變化：附近在採的人數 ${String(b)} → ${String(now)}`;
    });
  }
  // 多留守／少留守 1 名: the town's 留守 count.
  pm = /^(多|少)留守 1 名$/.exec(label);
  if (pm !== null) {
    const up = pm[1] === "多";
    const read = () => numberIn('.sel-info [aria-label="留守幾名"]');
    return exact(read, async (b) => {
      const now = await moved(read, b as number | null, up, 5000);
      return now !== null && b !== null && (up ? now > (b as number) : now < (b as number)) ? "" : `按了沒造成變化：留守 ${String(b)} → ${String(now)}`;
    });
  }
  // 預留: X多留／X少留 N.
  pm = /^(糧|木|金)(多|少)留 [0-9]+$/.exec(label);
  if (pm !== null) {
    const up = pm[2] === "多";
    const read = () => numberIn(`.dialog:not([hidden]) [aria-label="${pm?.[1]}預留"]`);
    return exact(read, async (b) => {
      const now = await moved(read, b as number | null, up, 2000);
      return now !== null && b !== null && (up ? now > (b as number) : now < (b as number)) ? "" : `按了沒造成變化：${pm?.[1]}預留 ${String(b)} → ${String(now)}`;
    });
  }
  // 召回 (a group out of a building, those of it on their way in stopped too: the user 2026-12-01, A): its line gone before
  // the next step, and still gone STAY_OUT_MS later (none of the group walked in after it).
  if (/召回$/.test(label)) {
    // Whose (「編隊 1 的」「沒編隊的」), not how many: the group's number kept, the count not.
    const whose = label.replace(/ [0-9]+ 名召回$/, "");
    const inside = () => insideCounts()[0] ?? "";
    // The group's line, whatever its number now.
    const shown = () => [...document.querySelectorAll<HTMLElement>(".sel-info button")].some((x) => visible(x) && /召回$/.test(labelOf(x)) && labelOf(x).replace(/ [0-9]+ 名召回$/, "") === whose);
    return exact(
      () => inside(),
      async () => {
        const t0 = performance.now();
        while (shown() && performance.now() - t0 < 60_000) await frame();
        if (shown()) return `召回以後兵沒有走出去（60 秒後「${label}」還在，${inside()}）`;
        const t1 = performance.now();
        while (!shown() && performance.now() - t1 < STAY_OUT_MS) await frame();
        return shown() ? `召回以後這一組又有兵進去（${inside()}）` : "";
      },
    );
  }
  // Out, all of them (ceo 2026-12-01), before the next step, however slow the machine: a slow one went on with them still
  // inside, and the next step (訓練村民) met R28-05's case (the queue's line pushing 召回's down: run 46522565678).
  if (label === "全部離開") return exact(() => insideCounts().join(" "), () => waitAllOut());
  let m = /^(多要|少要) 1 名(.+)$/.exec(label);
  if (m !== null) {
    const sel = `.sel-info [aria-label="${m[2]}要幾名"]`;
    const by = m[1] === "多要" ? 1 : -1;
    return exact(
      () => numberIn(sel),
      (b, n) => {
        const want = Math.max(0, (b as number) + by * n);
        const got = numberIn(sel);
        return got === want ? "" : `${m?.[2]}要幾名：${String(b)} 按 ${n} 下應該是 ${want}，看到 ${String(got)}`;
      },
    );
  }
  m = /^村民目標(多|少) /.exec(label);
  if (m !== null) {
    const sel = '.sel-info [aria-label="村民目標幾名"]';
    const by = m[1] === "多" ? 1 : -1;
    return exact(
      () => numberIn(sel),
      (b, n) => {
        let want = b as number;
        for (let i = 0; i < n; i++) want = Math.min(VILLAGER_MAX, Math.max(0, want + by * VILLAGER_STEP));
        const got = numberIn(sel);
        return got === want ? "" : `村民目標：${String(b)} 按 ${n} 下應該是 ${want}，看到 ${String(got)}`;
      },
    );
  }
  m = /^(糧|木|金)(多|少)一點$/.exec(label);
  if (m !== null) {
    const key = ({ 糧: "food", 木: "wood", 金: "gold" } as const)[m[1] as "糧" | "木" | "金"];
    const by = m[2] === "多" ? 1 : -1;
    return exact(
      () => ratioNow(),
      (b, n) => {
        if (b === null) return "看不到比例";
        let want = b as Ratio;
        for (let i = 0; i < n; i++) want = adjustRatio(want, key, by);
        const got = ratioNow();
        return got !== null && got.food === want.food && got.wood === want.wood && got.gold === want.gold ? "" : `比例：${JSON.stringify(b)} 按 ${n} 下應該是 ${JSON.stringify(want)}，看到 ${JSON.stringify(got)}`;
      },
    );
  }
  if (/^訓練/.test(label)) {
    // Each tap one more for the queue, or the queue full then (訓練佇列已滿): none lost, at any pace. The queue as the
    // world has it: those in it and those sent, not in it yet (等待中). Those trained meanwhile count: at the app's pace
    // (1.2 s a tap, the fake world training one in 3 s at 20 ticks a second) the queue may never hold 5 at once (mobile
    // 2026-11-30, step 91: 4 at most; here at 0.15 s a tap it does). Its own auto-training may add more: not fewer.
    const queued = () => document.querySelectorAll(".sel-info .sel-queue .queue-item").length;
    // In it (sent ones not counted: one sent to a full queue shows, waiting, till it is refused).
    const inIt = () => document.querySelectorAll('.sel-info .queue-item[aria-label^="取消訓練"]').length;
    let mostIn = 0;
    const type = Number(Object.entries(UNIT_NAME).find(([, name]) => name !== "" && label.startsWith(`訓練${name}`))?.[0] ?? -1);
    const trained = () => hook().units().filter((u) => u.owner === hook().me() && u.type === type).length;
    let most = 0;
    let timer = 0;
    let q0 = 0;
    let t0 = 0;
    return exact(
      () => {
        q0 = queued();
        t0 = trained();
        most = q0;
        mostIn = inIt();
        timer = window.setInterval(() => {
          most = Math.max(most, queued());
          mostIn = Math.max(mostIn, inIt());
        }, 20);
        return q0;
      },
      (_b, n) => {
        clearInterval(timer);
        const inQueue = queued() - q0;
        const made = trained() - t0;
        const taken = inQueue + made;
        const max = MOCK_RULES.queueMax;
        if (type < 0) return `不知道「${label}」訓練哪一種兵`;
        if (mostIn > max) return `佇列：最多看到 ${mostIn} 個，超過上限 ${max}`;
        if (most < max && taken < n) return `佇列：${q0} 個按 ${n} 下，佇列沒滿過（最多 ${most} 個，含等待中），卻只收了 ${taken} 下（佇列多了 ${inQueue}、練好 ${made}）`;
        if (taken < Math.min(n, max - q0)) return `佇列：${q0} 個按 ${n} 下，只收了 ${taken} 下（佇列多了 ${inQueue}、練好 ${made}），還沒滿就不收`;
        return "";
      },
    );
  }
  if (/^取消訓練/.test(label)) {
    const queue = () => document.querySelectorAll('.sel-info .queue-item[aria-label^="取消訓練"]').length;
    return exact(
      () => queue(),
      (b, n) => {
        const want = Math.max(0, (b as number) - n);
        return queue() === want ? "" : `佇列：${String(b)} 個取消 ${n} 下應該剩 ${want} 個，看到 ${queue()}`;
      },
    );
  }
  m = /^(買|賣) 100 (糧|木|金)/.exec(label);
  if (m !== null) {
    const key = ({ 糧: "food", 木: "wood", 金: "gold" } as const)[m[2] as "糧" | "木" | "金"];
    const buy = m[1] === "買";
    return exact(
      () => hook().resources()[key],
      (b, n) => {
        const got = hook().resources()[key];
        const d = got - (b as number);
        return (buy ? d >= 100 * n : d <= -100 * n) ? "" : `${m?.[2]}：按 ${n} 下應該${buy ? "多" : "少"} ${100 * n}，看到 ${d > 0 ? "+" : ""}${d}`;
      },
    );
  }
  m = /^只選(.+)$/.exec(label);
  if (m !== null) {
    const name = m[1];
    return exact(
      () => null,
      () => {
        const sel = hook().selection().units;
        const names = new Set(sel.map((id) => hook().units().find((u) => u.id === id)?.type));
        return sel.length > 0 && names.size === 1 ? "" : `只選${name}：選到 ${sel.length} 名、${names.size} 種`;
      },
    );
  }
  if (label === "暫停" || label === "繼續") {
    const want = label === "暫停";
    return exact(
      () => null,
      () => (hook().header().paused === want ? "" : `應該${want ? "暫停" : "繼續"}，表頭寫 paused=${String(hook().header().paused)}`),
    );
  }
  if (label === "取消選取") return exact(() => null, () => (hook().selection().units.length === 0 && hook().selection().building === null ? "" : "應該什麼都沒選，還有選著的"));
  if (label === "關閉" && el.closest(".dialog") !== null) return exact(() => dialogTitle(), (b) => (dialogTitle() !== b ? "" : `「${String(b)}」應該關掉，還開著`));
  m = /^編隊 ([0-9]+)：/.exec(label);
  if (m !== null) {
    const n = m[1];
    return exact(() => null, () => (document.querySelector(".sel-info .sel-head")?.textContent?.includes(`編隊 ${n}`) === true ? "" : `應該打開編隊 ${n} 的軍團畫面`));
  }
  if (/^全軍 [0-9]+$/.test(label)) return exact(() => null, () => (hook().selection().units.length > 0 ? "" : "應該選到全軍"));
  if (/^閒置 [0-9]+/.test(label)) return exact(() => null, () => (hook().selection().units.length === 1 ? "" : `應該選到一名閒置的村民，選到 ${hook().selection().units.length} 名`));
  if (label === "清空") return exact(() => null, () => (hook().groupInfo().some((g) => g.ids.length === 0 && Object.values(g.want).every((v) => v === 0)) ? "" : "應該有一個編隊清空"));
  if (/^改成剛才選的/.test(label)) return exact(() => null, () => (hook().groupInfo().some((g) => g.ids.length > 0) ? "" : "編隊應該有兵"));
  // A mode or a setting turned on: its 取消… comes, or its words flip (開 ↔ 關, 暫停, 收起 ↔ 展開…).
  const FLIPS: [RegExp, RegExp][] = [
    [/^攻擊地面或敵人$/, /^取消攻擊/],
    [/^取消攻擊/, /^攻擊地面或敵人$/],
    [/^移動點地面$/, /^取消移動/],
    [/^取消移動/, /^移動點地面$/],
    [/^進駐點建築$/, /^取消進駐$/],
    [/^取消進駐$/, /^進駐點建築$/],
    [/^集結點$/, /^取消集結點$/],
    [/^取消集結點$/, /^集結點$/],
    [/^收起選取資訊$/, /^展開選取資訊$/],
    [/^展開選取資訊$/, /^收起選取資訊$/],
  ];
  const flip = FLIPS.find(([a]) => a.test(label));
  // Not come: what the screen was then (ceo 2026-12-01: 取消進駐 once left 進駐點建築 away in the app, never here in 30):
  // the mode, how many selected, the buttons one sees, so that the next time says why.
  if (flip !== undefined)
    return exact(
      () => null,
      () => settled(() => (hasLabel(flip[1]) ? "" : `按了應該出現「${flip[1].source.replace(/[\^$]/g, "")}」，沒有（模式 ${hook().mode()}、選了 ${hook().selection().units.length} 名、看得到的按鈕：${labelsNow().slice(0, 16).join("／")}；最後的事件：${lastEvents.join(" ")}）`)),
    );
  m = /^(.+)：(開|關|暫停)$/.exec(label) ?? /^(.+目前)：(開|暫停)$/.exec(label);
  if (m !== null) {
    const head = m[1];
    const was = m[2];
    return exact(() => null, () => settled(() => (hasLabel(new RegExp(`^${escape(head)}：(?!${was}$)`)) ? "" : `「${label}」按了應該換成另一種，還是一樣`)));
  }
  if (el.getAttribute("aria-haspopup") === "dialog" || /^(選單|兵種相剋|設定|投降|經濟分配|預留)/.test(label)) {
    return exact(
      () => dialogTitle(),
      (b) => (dialogTitle() !== "" && dialogTitle() !== b ? "" : `應該打開對話框，${dialogTitle() === "" ? "沒有" : `還是「${dialogTitle()}」`}`),
    );
  }
  // Else: that something one sees changed (listed as checked only so far).
  return { kind: "changed", before: () => seenState(), after: (b) => (seenState() !== b ? "" : "按了以後看得到的東西都沒變") };
}

// --- the scenes ---------------------------------------------------------------------------------------------------

/** Within this of where a step asked for its taps, a tap is that step's (a finger's slop, TAP_SLOP_PX, and some). */
const TAP_NEAR_PX = 12;
/** A pressed look's largest move (theme A 3 px down, B 0.97 of its size) and 1 px: a late tap's mark on what it hit. */
const LATE_PRESS_PX = 4;
/** A step that timed out: where it asked for its taps and how many never came (they may come in the next step). */
let owed: { x: number; y: number; left: number } | null = null;

/**
 * A step whose taps stopped coming, given up this long after the last pointer event (one came at least): mobile's run
 * 47867706566, part 3 step 4 (軍團：多要 1 名遠程兵 ×10) tapped in 8.1 s, then the page waited for an up that never came
 * (30 s and 15 s a tap) while the runner gave up 60 s after its taps, the page's line all it had (ceo 2026-12-08).
 */
const QUIET_MS = 20_000;
/** The line's counts written this long after the last pointer event: not while a finger is on the screen. */
const TAPS_LINE_MS = 1500;

/** The runner taps (x, y) `times` times: resolves when it has, or with the taps' misses. */
async function tapStep(id: string, x: number, y: number, times: number, gap: number, target: HTMLElement | null): Promise<{ missed: string[]; gone: string[]; late: string[]; lateOn: string[]; timedOut: boolean; short: string }> {
  const missed: string[] = [];
  const goneTaps: string[] = [];
  const late: string[] = [];
  const lateOn: string[] = [];
  const before = owed;
  let got = 0;
  const near = (e: Event, p: { x: number; y: number }) => e instanceof MouseEvent && Math.hypot(e.clientX - p.x, e.clientY - p.y) <= TAP_NEAR_PX;
  const up = (e: Event) => {
    // A tap the step before asked for, at its place and not at this one's: its, late (ceo 2026-12-01), not this step's.
    if (before !== null && before.left > 0 && near(e, before) && !near(e, { x, y })) {
      before.left--;
      const hit = (e.target instanceof Element ? e.target.closest("button") : null) as HTMLElement | null;
      if (hit !== null) lateOn.push(labelOf(hit));
      late.push(`上一步晚到的點擊落在 ${hit === null ? `${(e.target as Element | null)?.tagName ?? "?"}` : labelOf(hit)}`);
      return;
    }
    got++;
    if (target !== null) {
      const hit = (e.target instanceof Element ? e.target.closest("button") : null) as HTMLElement | null;
      const same = hit === target || (hit !== null && norm(labelOf(hit)) === norm(labelOf(target)));
      // Gone by then (the queue empty, nothing left to cancel; a panel the taps closed): not a miss, noted.
      const gone = !target.isConnected || !visible(target);
      if (!same) (gone ? goneTaps : missed).push(`第 ${got} 下點到 ${hit === null ? `${(e.target as Element | null)?.tagName ?? "?"}.${String((e.target as Element | null)?.className ?? "")}` : labelOf(hit)}${gone ? "（按鈕已經不在）" : ""}`);
    }
  };
  document.addEventListener("pointerup", up, true);
  // Every pointer event of the step (a late one of the step before too), and each finger down with no up or cancel yet:
  // its tap's number and the button it went down on.
  const kinds = { down: 0, up: 0, cancel: 0 };
  const open = new Map<number, { n: number; btn: Element | null }>();
  const noUp: { n: number; btn: Element | null }[] = [];
  let lastAt = 0;
  const pointer = (e: Event) => {
    if (!(e instanceof PointerEvent)) return;
    lastAt = performance.now();
    const was = open.get(e.pointerId);
    if (e.type === "pointerdown") {
      kinds.down++;
      if (was !== undefined) noUp.push(was);
      open.set(e.pointerId, { n: kinds.down, btn: e.target instanceof Element ? e.target.closest("button") : null });
    } else {
      if (e.type === "pointerup") kinds.up++;
      else kinds.cancel++;
      open.delete(e.pointerId);
    }
  };
  for (const t of ["pointerdown", "pointerup", "pointercancel"]) document.addEventListener(t, pointer, true);
  // next is null a moment before it comes again, so a runner waiting for null after its taps sees it.
  await sleep(250);
  const next = { seq: ++seq, id, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, times, gap };
  tapsNow = "0/0/0";
  setLine(next);
  const t0 = performance.now();
  const counted = () => `${kinds.down}/${kinds.up}/${kinds.cancel}`;
  let quiet = false;
  while (got < times && performance.now() - t0 < stepTimeoutMs(times)) {
    await sleep(30);
    const since = performance.now() - lastAt;
    if (lastAt > 0 && since > QUIET_MS) {
      quiet = true;
      break;
    }
    if (lastAt > 0 && since > TAPS_LINE_MS && tapsNow !== counted()) {
      tapsNow = counted();
      setLine(next);
    }
  }
  for (const t of ["pointerdown", "pointerup", "pointercancel"]) document.removeEventListener(t, pointer, true);
  document.removeEventListener("pointerup", up, true);
  // What did not come, said with the step (its -detail line): the downs, ups and cancels, each tap down with no up (and
  // its button gone from the page since: its up went to it, not to the page), the taps that never came down.
  const left = [...noUp, ...open.values()];
  const short =
    got >= times
      ? ""
      : [
          `${quiet ? `最後一下後 ${QUIET_MS / 1000} 秒沒有再來` : "逾時"}：收到 down ${kinds.down}、up ${kinds.up}、cancel ${kinds.cancel}（要 ${times} 下）`,
          ...left.map((o) => `第 ${o.n} 下沒有 up${o.btn !== null && !o.btn.isConnected ? "（按下的按鈕已經不在頁面上）" : ""}`),
          ...(kinds.cancel > 0 ? [`${kinds.cancel} 下是 cancel（沒有 up，也沒有 click）`] : []),
          ...(kinds.down < times ? [`少 ${times - kinds.down} 下 down（點擊沒到頁面）`] : []),
        ].join("；");
  tapsNow = null;
  setLine(null);
  // Owed now: this step's taps that never came; else what the step before still owes.
  owed = got < times ? { x, y, left: times - got } : before !== null && before.left > 0 ? before : null;
  counts.late += late.length;
  return { missed, gone: goneTaps, late, lateOn, timedOut: got < times, short };
}

/** The step's load (StepRecord.load); `tick0`: the world's tick as it began (how far the game went meanwhile). */
function loadNow(t0: number, gaps: number[], tick0: number): NonNullable<StepRecord["load"]> {
  const sorted = [...gaps].sort((a, b) => a - b);
  const h = hook().header();
  return {
    ms: Math.round(performance.now() - t0),
    frames: gaps.length,
    frameMax: Math.round(sorted.at(-1) ?? 0),
    frameMid: Math.round(sorted[sorted.length >> 1] ?? 0),
    units: hook().units().length,
    nodes: document.getElementsByTagName("*").length,
    // Whether the game stood still (paused at the end, or not one tick): a reaction then could not come (ceo 2026-12-01).
    paused: h.paused,
    ticks: h.tick - tick0,
  };
}

/** Closes what is open over the battlefield (a dialog, the lab panel), back to normal speed, unpaused, nothing selected. */
async function calm(): Promise<void> {
  for (let i = 0; i < 4; i++) {
    const d = document.querySelector<HTMLElement>(".dialog:not([hidden])");
    if (d === null) break;
    const close = [...d.querySelectorAll<HTMLButtonElement>("button")].find((b) => /^(關閉|取消|稍後再決定|知道了|✕)$/.test(labelOf(b)) || b.getAttribute("aria-label") === "關閉");
    if (close === undefined) break;
    close.click();
    await frame();
  }
  const lab = document.querySelector<HTMLElement>('section.lab:not([hidden])');
  [...(lab?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => labelOf(b) === "關閉")?.click();
  const g = hook();
  // A mode left on (攻擊, 移動, 進駐, 集結點, a building being placed): its 取消, or a tap on a building would set a rally
  // point or an order instead of opening it.
  for (let i = 0; i < 4 && g.mode() !== "normal"; i++) {
    const cancel = [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => visible(b) && /^取消(攻擊|移動|進駐|集結點|$)|^✕$|^取消放置/.test(labelOf(b)) && b.closest(".dialog") === null);
    if (cancel === undefined) break;
    cancel.click();
    await frame();
  }
  if (g.header().paused) document.querySelector<HTMLButtonElement>('button[aria-label="繼續"], button[aria-label="暫停"]')?.click();
  g.select([]);
  await frame();
  await frame();
}

interface Scene {
  name: string;
  /** Into it (may ask for a tap: a building on the battlefield), false when it cannot be. */
  enter: () => Promise<boolean>;
  /** Still in it. */
  holds: () => boolean;
  /** Where its buttons are, and what in there is another scene's. */
  roots: () => Element[];
  exclude?: string;
}

const click = (sel: string) => document.querySelector<HTMLElement>(sel)?.click();

/** Till `ok` holds (polled each frame), at most `ms`: whether it did. */
async function until(ok: () => boolean, ms = 3000): Promise<boolean> {
  const t0 = performance.now();
  while (!ok()) {
    if (performance.now() - t0 > ms) return false;
    await frame();
  }
  return true;
}

/** Till the buttons one sees stop changing (a panel is built over a few updates): the same for 300 ms, at most 3 s. */
async function settle(): Promise<void> {
  let last = "";
  let since = performance.now();
  const t0 = performance.now();
  while (performance.now() - t0 < 3000) {
    await frame();
    const now = labelsNow().join("|");
    if (now !== last) {
      last = now;
      since = performance.now();
    } else if (performance.now() - since >= 300) return;
  }
}
/** Why the last scene could not be entered (its reason in notPressed). */
let why = "";
const byLabel = (re: RegExp) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => visible(b) && re.test(labelOf(b)));

/**
 * Five points on a building of `size` cells round `mid` (cells), the farthest from every unit first (a unit's cell
 * centre is fx − 0.5, fy − 0.5 in these): a 3 × 3 grid over it, 0.3 cells in from its edges, then its middle.
 */
export function freeSpots(mid: { x: number; y: number }, size: number, units: readonly { fx: number; fy: number }[]): { x: number; y: number }[] {
  const r = Math.max(0, size / 2 - 0.3);
  const pts: { x: number; y: number }[] = [];
  for (const dy of [0, -r, r]) for (const dx of [0, -r, r]) pts.push({ x: mid.x + dx, y: mid.y + dy });
  const clear = (p: { x: number; y: number }) => units.reduce((m, u) => Math.min(m, Math.hypot(u.fx - 0.5 - p.x, u.fy - 0.5 - p.y)), Infinity);
  // Stable: the middle first among those as clear.
  return pts
    .map((p, i) => ({ p, i, c: Math.min(clear(p), 2) }))
    .sort((a, b) => b.c - a.c || a.i - b.i)
    .slice(0, 5)
    .map((e) => e.p);
}

/** Our building of `type` (made beside home if none), tapped on the battlefield (a setup tap: not judged). */
function buildingScene(type: number, name: string): Scene {
  let id = -1;
  return {
    name,
    enter: async () => {
      await calm();
      const g = hook();
      // 糧倉: its own, made once (the fake world's first is beside home, and its fields too, counted by the main city).
      let b = g.buildings().find((v) => v.type === type && v.owner === g.me() && (type !== 4 || v.id === id));
      if (b === undefined) {
        const home = g.home() ?? { cx: 20, cy: 70 };
        // 礦場 by a gold mine, 糧倉 by berries (their 多派 sends someone to gather by them only then: 「附近沒有金礦」; a
        // 糧倉 away from both sent its villager to a field far off, never counted near it: ceo 2026-12-01), the nearest to home.
        // 糧倉: by a 農田 of its own, away from home (its 多派 sends a villager to the nearest empty field, counted by the
        // building nearest that field: by the farms beside the main city, the main city's, and the 糧倉's stayed 0, #585).
        let farm: { cx: number; cy: number } | undefined;
        if (type === 4) {
          const at = g.buildSpotNear(5, home.cx + 12, home.cy - 10);
          if (at !== null) {
            g.addBuilding(5, at.x, at.y);
            for (let i = 0; i < 60 && farm === undefined; i++) {
              await sleep(100);
              farm = g.buildings().find((v) => v.type === 5 && v.owner === g.me() && v.cx === at.x && v.cy === at.y);
            }
          }
        }
        const kind = type === 3 ? 1 : type === 4 ? 2 : -1;
        // In front of its field (south-east): behind it, the field's picture took the taps meant for it.
        const gold = farm !== undefined ? { cx: farm.cx + 3, cy: farm.cy + 3 } : kind < 0 ? undefined : g.nodes().filter((n) => n.kind === kind).sort((a, c) => Math.hypot(a.cx - home.cx, a.cy - home.cy) - Math.hypot(c.cx - home.cx, c.cy - home.cy))[0];
        const spot = gold !== undefined ? g.buildSpotNear(type, gold.cx, gold.cy) : g.buildSpotNear(type, home.cx + 5, home.cy + 5);
        if (spot === null) {
          why = "找不到地方蓋";
          return false;
        }
        g.addBuilding(type, spot.x, spot.y);
        for (let i = 0; i < 60 && b === undefined; i++) {
          await sleep(100);
          b = g.buildings().find((v) => v.type === type && v.owner === g.me() && v.cx === spot.x && v.cy === spot.y);
        }
        if (b === undefined) {
          why = "蓋了沒出現";
          return false;
        }
      }
      id = b.id;
      const mid = { x: b.cx + b.size / 2 - 0.5, y: b.cy + b.size / 2 - 0.5 };
      g.centerOn(mid.x, mid.y, 1);
      await sleep(300);
      // Points over it, those farthest from every unit first: a unit standing on it is picked first (tap rules, #534).
      // (mobile run 47511387821: five taps 0.2 cells apart on the 糧倉's middle each selected a unit, not it.)
      const spots = freeSpots(mid, b.size, g.units());
      let tried = "";
      for (const spot of spots) {
        const at = g.cellToScreen(spot.x, spot.y);
        const t = await tapStep(`setup:${name}`, at.x, at.y, 1, GAP_MS, null);
        await until(() => g.selection().building === id || g.selection().units.length > 0, 3000);
        if (g.selection().building === id) break;
        tried += `${t.timedOut ? `沒點到（${t.short}）` : `點了（${Math.round(at.x)},${Math.round(at.y)}）選到 ${JSON.stringify(g.selection())}`}；`;
        g.select([]);
        await frame();
      }
      if (g.selection().building !== id) {
        why = `點${name}選不到它：${tried}模式 ${g.mode()}`;
        return false;
      }
      await settle();
      return true;
    },
    holds: () => hook().selection().building === id && dialogTitle() === "",
    roots: () => [...document.querySelectorAll(".sel-info, .cmds")],
  };
}

function dialogScene(name: string, open: () => Promise<boolean>): Scene {
  return {
    name,
    enter: async () => {
      await calm();
      return open();
    },
    holds: () => dialogTitle().includes(name),
    roots: () => [...document.querySelectorAll(".dialog:not([hidden])")],
  };
}

const MAIN = 0;
/** Every building of ours this fake world has (round 7's and the market: BuildingType in sim/src/protocol.ts). */
const BUILDINGS: [number, string][] = [
  [MAIN, "主城"],
  [1, "民居"],
  [2, "伐木場"],
  [3, "礦場"],
  [4, "糧倉"],
  [5, "農田"],
  [6, "兵營"],
  [7, "靶場"],
  [8, "法師館"],
  [10, "箭塔"],
  [11, "馬廄"],
  [15, "市場"],
  // 哨所 (ceo 2026-12-01): the market's world with the 3 × 3 outpost's rules (?outpost=1&hide=1, ours only).
  [12, "哨所"],
];

/** A town (ours, or one no one holds), tapped on the battlefield (a setup tap): its panel. */
function townScene(name: string, pick: (t: { owner: number }, me: number) => boolean): Scene {
  let head = "";
  return {
    name,
    enter: async () => {
      await calm();
      const g = hook();
      const t = g.towns().find((x) => pick(x, g.me()));
      if (t === undefined) {
        why = "這個假世界沒有這種城鎮";
        return false;
      }
      // A cell of it no one stands on (soldiers walked in and kept: a tap on them selects them, not the town).
      const free = [[0, 0], [-2, 0], [0, -2], [-2, -2], [2, -2], [-2, 2], [-3, 0], [0, -3]].map(([dx, dy]) => ({ cx: t.cx + dx, cy: t.cy + dy })).find((c) => !g.units().some((u) => Math.hypot(u.cx - c.cx, u.cy - c.cy) < 1.2)) ?? { cx: t.cx, cy: t.cy };
      g.centerOn(free.cx, free.cy, 1);
      await sleep(300);
      const at = g.cellToScreen(free.cx, free.cy);
      const tap = await tapStep(`setup:${name}`, at.x, at.y, 1, GAP_MS, null);
      if (!(await until(() => document.querySelector(".sel-info:not([hidden]) .sel-head") !== null))) {
        why = tap.timedOut ? `點${name}沒點到（${tap.short}）` : `點了${name}（${Math.round(at.x)},${Math.round(at.y)}）沒有打開它的面板`;
        return false;
      }
      await settle();
      head = document.querySelector(".sel-info .sel-head")?.textContent ?? "";
      return true;
    },
    holds: () => dialogTitle() === "" && head !== "" && (document.querySelector(".sel-info:not([hidden]) .sel-head")?.textContent ?? "") === head,
    roots: () => [...document.querySelectorAll(".sel-info, .cmds")],
  };
}

/** The menu (選單), then `open` in it: that dialog. */
const fromMenu = (open: RegExp) => async () => {
  byLabel(/^選單$/)?.click();
  if (!(await until(() => dialogTitle() !== ""))) {
    why = "按了選單沒有打開";
    return false;
  }
  const b = byLabel(open);
  if (b === undefined) {
    why = `選單裡找不到 ${open.source}`;
    return false;
  }
  const before = dialogTitle();
  b.click();
  if (!(await until(() => dialogTitle() !== "" && dialogTitle() !== before))) {
    why = `按了 ${open.source} 沒有打開`;
    return false;
  }
  await settle();
  return true;
};

function scenes(): Scene[] {
  const list: Scene[] = [
    {
      name: "戰場（沒選東西）",
      enter: async () => {
        await calm();
        return true;
      },
      holds: () => hook().selection().units.length === 0 && hook().selection().building === null && document.querySelector(".dialog:not([hidden])") === null,
      roots: () => [...document.querySelectorAll("#hud")],
      exclude: ".dialog, .sel-info, .sel-bar, .cmds, .lab",
    },
    {
      name: "全軍",
      enter: async () => {
        await calm();
        click(".army-btn");
        if (!(await until(() => hook().selection().units.length > 0))) {
          why = "按了全軍沒選到兵";
          return false;
        }
        await settle();
        return true;
      },
      holds: () => hook().selection().units.length > 0 && dialogTitle() === "" && document.querySelector(".sel-info .group-row") === null,
      roots: () => [...document.querySelectorAll(".sel-bar, .sel-info, .cmds")],
    },
    {
      name: "軍團",
      enter: async () => {
        await calm();
        click(".army-btn");
        if (!(await until(() => hook().selection().units.length > 0))) {
          why = "按了全軍沒選到兵";
          return false;
        }
        await settle();
        click(".groups > button");
        if (!(await until(() => byLabel(/^改成剛才選的/) !== undefined))) {
          why = `按了編隊 1 沒看到「改成剛才選的」：${labelsNow().join("、")}`;
          return false;
        }
        const save = byLabel(/^改成剛才選的/);
        if (save !== undefined && !save.disabled) save.click();
        if (!(await until(() => document.querySelector(".sel-info .group-row") !== null))) {
          why = "軍團畫面沒有兵種列";
          return false;
        }
        await settle();
        return true;
      },
      holds: () => document.querySelector(".sel-info .group-row") !== null && dialogTitle() === "",
      roots: () => [...document.querySelectorAll(".sel-info, .cmds")],
    },
    ...BUILDINGS.map(([t, n]) => buildingScene(t, n)),
    dialogScene("選單", async () => {
      byLabel(/^選單$/)?.click();
      for (let i = 0; i < 40 && dialogTitle() === ""; i++) await sleep(50);
      return dialogTitle() !== "";
    }),
    townScene("我方城鎮", (t, me) => t.owner === me),
    dialogScene("兵種相剋", fromMenu(/^兵種相剋$/)),
    dialogScene("確定投降？", fromMenu(/^投降$/)),
    dialogScene("預留", async () => {
      const s = buildingScene(MAIN, "主城");
      if (!(await s.enter())) return false;
      const b = byLabel(/^預留/);
      if (b === undefined) {
        why = "主城的面板裡找不到「預留」";
        return false;
      }
      b.click();
      if (!(await until(() => dialogTitle() !== ""))) {
        why = "按了預留沒有打開對話框";
        return false;
      }
      await settle();
      return true;
    }),
    dialogScene("經濟分配", async () => {
      const s = buildingScene(MAIN, "主城");
      if (!(await s.enter())) return false;
      for (let i = 0; i < 40 && byLabel(/^經濟分配$/) === undefined; i++) await sleep(50);
      const b = byLabel(/^經濟分配$/);
      if (b === undefined) {
        why = `主城的面板裡找不到「經濟分配」：${labelsNow().join("、")}`;
        return false;
      }
      b.click();
      for (let i = 0; i < 40 && dialogTitle() === ""; i++) await sleep(50);
      if (dialogTitle() === "") why = "按了經濟分配，沒有打開對話框";
      return dialogTitle() !== "";
    }),
    // Last: 介面風格 B changes the theme for what follows (put back to A at the end).
    dialogScene("設定", fromMenu(/^設定$/)),
  ];
  return list;
}

/** The buttons in a scene's roots now, in order, by key (the same button made again keeps its key). */
function buttonsIn(scene: Scene): Map<string, HTMLButtonElement> {
  const out = new Map<string, HTMLButtonElement>();
  const count = new Map<string, number>();
  for (const root of scene.roots()) {
    for (const b of root.querySelectorAll<HTMLButtonElement>("button")) {
      if (!visible(b) || (scene.exclude !== undefined && b.closest(scene.exclude) !== null)) continue;
      const k = keyOf(b, count);
      if (!out.has(k)) out.set(k, b);
    }
  }
  return out;
}

// --- ✕ and 收起 ------------------------------------------------------------------------------------------------------

/** The scenes with 派村民's −／＋ (a depot's panel): ＋ must have 收起 beside it. */
const DEPOTS = new Set(["伐木場", "礦場", "糧倉"]);
const layoutKinds = new Set<string>();
const seenKinds = new Set<string>();
const neighbourKinds = new Set<string>();
/** Scenes got into, and whether any had 收起 pressed (then the folded pair must have been measured). */
const entered = new Set<string>();
let foldPressed = false;

function layoutBad(scene: string, kind: string, note: string): void {
  if (layoutKinds.has(`${scene}|${kind}`)) return;
  layoutKinds.add(`${scene}|${kind}`);
  results.layout.push({ scene, note });
  counts.layout++;
}

function layoutSeen(scene: string, kind: string, note: string): void {
  if (seenKinds.has(`${scene}|${kind}`)) return;
  seenKinds.add(`${scene}|${kind}`);
  results.layoutSeen.push(`${scene}：${note}`);
}

const px = (n: number) => Math.round(n);
const rectText = (r: DOMRect) => `x${px(r.x)}–${px(r.right)} y${px(r.y)}–${px(r.bottom)}`;

/**
 * ✕ and 收起 in the panel's right column as the user put them (R28-03 B, the user 2026-11-28; ceo 2026-11-30): ✕ over
 * 收起; folded, 展開 left of ✕ on its line (✕ the rightmost); 派村民's ＋ beside 收起, not ✕. A wrong one is a layout
 * failure (not ok). What else lies beside them (left, on its line, within 16 px) is listed, not judged.
 */
function checkColumn(scene: string): void {
  const frame = [...document.querySelectorAll<HTMLElement>(".sel-info")].find(visible);
  if (frame === undefined) return;
  const close = frame.querySelector<HTMLElement>(":scope > .sel-close");
  const fold = frame.querySelector<HTMLElement>(":scope > .sel-fold");
  if (close === null || fold === null || !visible(close) || !visible(fold)) return;
  const c = close.getBoundingClientRect();
  const f = fold.getBoundingClientRect();
  const folded = frame.classList.contains("collapsed");
  if (folded) {
    if (Math.abs(c.y - f.y) <= 1 && f.right <= c.x + 0.5) layoutSeen(scene, "folded", `收起時「展開」在 ✕ 左邊、同一行（隔 ${px(c.x - f.right)} px）`);
    else layoutBad(scene, "folded", `收起時「展開」和 ✕ 不是並排、✕ 在最右（展開 ${rectText(f)}，✕ ${rectText(c)}）`);
  } else {
    if (c.bottom <= f.y + 0.5 && Math.abs(c.x - f.x) <= 1) layoutSeen(scene, "order", "✕ 在收起上面");
    else layoutBad(scene, "order", `✕ 不在收起上面（✕ ${rectText(c)}，收起 ${rectText(f)}）`);
    const plus = [...frame.querySelectorAll<HTMLElement>('button[aria-label^="多派"]')].find(visible);
    if (plus !== undefined) {
      const p = plus.getBoundingClientRect();
      const beside = [...frame.querySelectorAll<HTMLElement>("button")]
        .filter((b) => b !== plus && visible(b))
        .map((b) => ({ b, r: b.getBoundingClientRect() }))
        .filter(({ r }) => r.x >= p.right - 1 && Math.min(r.bottom, p.bottom) - Math.max(r.y, p.y) > p.height / 2)
        .sort((a, b) => a.r.x - b.r.x)[0];
      if (beside?.b === fold) layoutSeen(scene, "plus", `＋ 旁邊是收起（隔 ${px(beside.r.x - p.right)} px）`);
      else layoutBad(scene, "plus", `＋ 旁邊是 ${beside === undefined ? "沒有按鈕" : `「${labelOf(beside.b)}」`}，不是收起`);
    }
  }
  // Beside them (left, its line, within 16 px): listed.
  for (const [which, el] of [
    ["✕", close],
    [folded ? "展開" : "收起", fold],
  ] as const) {
    const r = el.getBoundingClientRect();
    for (const b of frame.querySelectorAll<HTMLElement>("button")) {
      if (b === close || b === fold || !visible(b)) continue;
      const q = b.getBoundingClientRect();
      const gap = r.x - q.right;
      if (gap < -0.5 || gap > 16 || Math.min(q.bottom, r.bottom) - Math.max(q.y, r.y) <= Math.min(q.height, r.height) / 2) continue;
      const kind = `${scene}|${which}|${norm(labelOf(b))}`;
      if (neighbourKinds.has(kind)) continue;
      neighbourKinds.add(kind);
      results.neighbours.push(`${scene}：「${labelOf(b)}」在 ${which} 左邊，隔 ${px(gap)} px`);
    }
  }
}

/** 市場's 買／賣 (the words before 「，」: their prices are in the rest), where they are. */
function marketPlaces(): Map<string, DOMRect> {
  const out = new Map<string, DOMRect>();
  for (const b of document.querySelectorAll<HTMLElement>(".sel-info button")) {
    const l = labelOf(b);
    if (visible(b) && /^(買|賣) \d+ /.test(l)) out.set(l.split("，")[0] ?? l, b.getBoundingClientRect());
  }
  return out;
}
const marketNote = () => [...document.querySelectorAll(".sel-info .market-note")].some(visible);

/**
 * 市場 first opened (R28-04 A, ceo 2026-11-30): its note there; read, and the market opened again, the note gone; 買／賣
 * not moved by it (under it, they dropped two lines). Then the note back (its key cleared), so the taps that follow are
 * made while it is there (第一次打開馬上連按, judged as every tap is).
 */
async function checkMarketNote(scene: Scene): Promise<void> {
  if (!marketNote()) {
    layoutBad(scene.name, "note", "第一次打開沒有說明（量不到說明收掉前後）");
    return;
  }
  const before = marketPlaces();
  saveHintSeen(MARKET_HINT_KEY);
  if (!(await scene.enter())) return;
  await settle();
  const after = marketPlaces();
  if (marketNote()) layoutBad(scene.name, "note", "看過說明以後再打開，說明還在");
  else if (before.size === 0 || after.size !== before.size) layoutBad(scene.name, "note", `說明收掉前後買賣的按鈕數不同（${before.size}、${after.size}）`);
  else {
    const moved = [...before].map(([k, a]) => ({ k, d: Math.max(Math.abs((after.get(k)?.x ?? Number.NaN) - a.x), Math.abs((after.get(k)?.y ?? Number.NaN) - a.y)) })).filter((m) => !(m.d <= MOVE_PX));
    if (moved.length === 0) layoutSeen(scene.name, "note", "說明收掉前後，買賣的按鈕都沒有動");
    else layoutBad(scene.name, "note", `說明收掉以後 ${moved.map((m) => `「${m.k}」移了 ${Number.isNaN(m.d) ? "?" : px(m.d)} px`).join("、")}`);
  }
  try {
    localStorage.removeItem(MARKET_HINT_KEY);
  } catch {
    // Not kept.
  }
  if ((await scene.enter()) && (await settle(), !marketNote())) layoutBad(scene.name, "note-again", "說明清掉以後再打開，說明沒有回來");
}

/**
 * Soldiers called in (叫…躲進來, as its button does) and coming in (ceo 2026-12-01: every time, not once in three): the
 * panel's buttons where they were once the call is made, as they arrive (召回's line comes then: kept for them before).
 */
async function checkArrival(scene: Scene): Promise<void> {
  const building = hook().selection().building;
  if (building === null) return;
  const count = () => [...document.querySelectorAll(".sel-info .seat-row .garrison-count")].find(visible)?.textContent ?? "";
  const places = () => {
    const m = new Map<string, DOMRect>();
    for (const b of document.querySelectorAll<HTMLElement>(".sel-info button")) if (visible(b) && !/召回$/.test(labelOf(b))) m.set(norm(labelOf(b)), b.getBoundingClientRect());
    // The panel itself: grown upward, what is over the row that grew (the queue, its 取消) moves, buttons there or not.
    const frame = [...document.querySelectorAll<HTMLElement>(".sel-info")].find(visible);
    if (frame !== undefined) {
      const r = frame.getBoundingClientRect();
      m.set("（面板頂端）", r);
      m.set("（面板高度）", new DOMRect(0, r.height, 0, 0));
    }
    return m;
  };
  const ranged = Number(Object.entries(UNIT_NAME).find(([, n]) => n === "遠程兵")?.[0] ?? -1);
  for (let i = 0; i < 2; i++) hook().callToHide(building, ranged);
  await settle();
  if (!/正過來/.test(count())) {
    layoutSeen(scene.name, "arrival", `沒有兵走過來（${count()}），沒量到兵走進來時`);
    return;
  }
  const before = places();
  const t0 = performance.now();
  while (/正過來/.test(count()) && performance.now() - t0 < 30_000) await frame();
  await settle();
  const after = places();
  const moved = [...before].filter(([k]) => after.has(k)).map(([k, a]) => ({ k, d: Math.max(Math.abs((after.get(k)?.x ?? 0) - a.x), Math.abs((after.get(k)?.y ?? 0) - a.y)) })).filter((m) => m.d > MOVE_PX);
  if (/正過來/.test(count())) layoutBad(scene.name, "arrival", `30 秒後兵還沒走進來（${count()}）`);
  else if (moved.length === 0) layoutSeen(scene.name, "arrival", "兵走進來時，面板的按鈕都沒有動");
  else layoutBad(scene.name, "arrival", `兵走進來時 ${moved.map((m) => `「${m.k}」移了 ${px(m.d)} px`).join("、")}`);
  // 主城, soldiers in it: training started then, 召回 and the rest where they were (ceo 2026-12-01; the app's run 46544327523,
  // step 10: the queue's line came and pushed 召回 down 14 px). Every time: the queue emptied first, a villager ordered.
  if (scene.name === "主城" && !/正過來/.test(count())) {
    // 自動村民 paused meanwhile (it would fill the queue again), as it was after.
    const auto = byLabel(/^自動村民/);
    const autoOn = auto !== undefined && /開/.test(labelOf(auto));
    if (autoOn) {
      auto?.click();
      await settle();
    }
    for (let i = 0; i < 8 && document.querySelector('.sel-info .queue-item[aria-label^="取消訓練"]') !== null; i++) {
      hook().send({ c: "cancel_train", building, index: 0 });
      await settle();
    }
    const beforeTrain = places();
    hook().send({ c: "train", building, type: 0, n: 1 });
    const t2 = performance.now();
    while (document.querySelector('.sel-info .queue-item[aria-label^="取消訓練"]') === null && performance.now() - t2 < 10_000) await frame();
    await settle();
    const afterTrain = places();
    const pushed = [...beforeTrain].filter(([k]) => afterTrain.has(k)).map(([k, a]) => ({ k, d: Math.max(Math.abs((afterTrain.get(k)?.x ?? 0) - a.x), Math.abs((afterTrain.get(k)?.y ?? 0) - a.y)) })).filter((m) => m.d > MOVE_PX);
    if (document.querySelector('.sel-info .queue-item[aria-label^="取消訓練"]') === null) layoutBad(scene.name, "train-in", "兵在裡面時下令訓練，10 秒後佇列還是空的");
    else if (pushed.length === 0) layoutSeen(scene.name, "train-in", "兵在裡面時開始訓練，面板的按鈕都沒有動");
    else layoutBad(scene.name, "train-in", `兵在裡面時開始訓練，${pushed.map((m) => `「${m.k}」移了 ${px(m.d)} px`).join("、")}`);
    hook().send({ c: "cancel_train", building, index: 0 });
    await settle();
    if (autoOn) {
      byLabel(/^自動村民/)?.click();
      await settle();
    }
  }
  // Out again (全部離開's order): the screen's own steps from where they started.
  hook().send({ c: "leave", building });
  const out = await waitAllOut();
  if (out !== "") layoutBad(scene.name, "leave", out);
  await settle();
}

/**
 * Numbers before a button on its line (ceo 2026-12-01: the app's 「沒編隊的 1 名」 → 「2 名」 moved 召回 2 px, iOS's
 * digits not all as wide, Linux's are): each such number's digits equal in width (tabular-nums), and the button not
 * moved by one digit more (2 名 → 28 名, tried in the page and put back at once, nothing painted between). Each button
 * once a scene.
 */
const digitKinds = new Set<string>();
let digitsChecked = 0;
function checkDigits(scene: string): void {
  const roots = [...document.querySelectorAll<HTMLElement>(".sel-info, .sel-bar, .dialog:not([hidden])")].filter(visible);
  for (const root of roots) {
    for (const b of root.querySelectorAll<HTMLElement>("button")) {
      if (!visible(b)) continue;
      const key = `${scene}|${norm(labelOf(b))}`;
      if (digitKinds.has(key)) continue;
      // Its line: the nearest box laid out as a row or a block (an inline wrapper, as 召回's group, is not one).
      let row: HTMLElement | null = b.parentElement;
      while (row !== null && row !== root && /^inline/.test(getComputedStyle(row).display)) row = row.parentElement;
      if (row === null) continue;
      const r = b.getBoundingClientRect();
      const texts: Text[] = [];
      const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) {
        const t = n as Text;
        if (!/[0-9]/.test(t.data) || b.contains(t) || (b.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_PRECEDING) === 0) continue;
        const range = document.createRange();
        range.selectNodeContents(t);
        const q = range.getBoundingClientRect();
        if (q.width === 0 || Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top) <= 0) continue;
        texts.push(t);
      }
      if (texts.length === 0) continue;
      digitKinds.add(key);
      const proportional = texts.filter((t) => !/tabular-nums/.test(getComputedStyle(t.parentElement ?? row).fontVariantNumeric));
      if (proportional.length > 0) layoutBad(scene, `digits-width|${key}`, `「${labelOf(b)}」前面的數字不等寬（${proportional.map((t) => t.data.trim()).join("、")}）`);
      const was = texts.map((t) => t.data);
      for (const t of texts) t.data = t.data.replace(/[0-9]+/g, (d) => `${d}8`);
      const moved = b.getBoundingClientRect();
      texts.forEach((t, i) => (t.data = was[i] ?? t.data));
      const d = Math.max(Math.abs(moved.x - r.x), Math.abs(moved.y - r.y));
      if (d > MOVE_PX) layoutBad(scene, `digits-more|${key}`, `「${labelOf(b)}」前面的數字多一位（${was.map((t) => t.trim()).join("、")}），它移了 ${px(d)} px`);
      digitsChecked++;
    }
  }
}

/** Four of our soldiers walked into our town (2 cells off its middle), at most 40 s; then the town's panel again. */
async function soldiersIntoTown(scene: Scene): Promise<void> {
  const g = hook();
  const town = g.towns().find((t) => t.owner === g.me());
  if (town === undefined) return;
  const near = (u: { cx: number; cy: number }) => Math.hypot(u.cx - town.cx, u.cy - town.cy) <= town.radius;
  const inTown = g.units().filter((u) => u.owner === g.me() && u.type !== 0 && near(u)).length;
  const ids = g.units().filter((u) => u.owner === g.me() && u.type !== 0 && !near(u)).slice(0, Math.max(0, 4 - inTown)).map((u) => u.id);
  if (ids.length > 0) {
    g.send({ c: "move", u: ids, x: town.cx + 2, y: town.cy + 2 });
    const t0 = performance.now();
    while (g.units().filter((u) => ids.includes(u.id) && near(u)).length < ids.length && performance.now() - t0 < 40_000) await sleep(200);
  }
  if (!scene.holds()) await scene.enter();
  await settle();
  // One kept already, so that 少留守 (before 多留守 on the screen) has one to let go.
  byLabel(/^多留守 1 名$/)?.click();
  await settle();
}

/** At the end: what should have been measured and was not (a depot without ＋ beside 收起, 收起 pressed with the folded pair never seen). */
function checkColumnMeasured(): void {
  for (const scene of entered) {
    if (DEPOTS.has(scene) && !seenKinds.has(`${scene}|plus`)) layoutBad(scene, "plus-unseen", "沒量到 ＋ 旁邊是什麼（派村民那一列不在、或 ✕／收起不在）");
  }
  if ([...entered].some((s) => DEPOTS.has(s) || /^(兵營|馬廄|靶場|法師館|主城|箭塔|民居|農田|市場)$/.test(s)) && ![...seenKinds].some((k) => k.endsWith("|order"))) layoutBad("（全部）", "order-unseen", "沒有一個面板量到 ✕ 和收起的上下");
  if (foldPressed && ![...seenKinds].some((k) => k.endsWith("|folded"))) layoutBad("（全部）", "folded-unseen", "按了收起，卻沒量到收起時「展開」和 ✕ 並排");
  if (entered.has("市場") && !seenKinds.has("市場|note") && !layoutKinds.has("市場|note")) layoutBad("市場", "note", "沒量到說明收掉前後");
}

// --- the run --------------------------------------------------------------------------------------------------------

async function runScene(scene: Scene): Promise<void> {
  why = "";
  if (!(await scene.enter())) {
    results.notPressed.push({ scene: scene.name, label: "（整個畫面）", reason: `進不去${why === "" ? "" : `：${why}`}` });
    counts.scenesMissed++;
    return;
  }
  entered.add(scene.name);
  if (scene.name === "市場") await checkMarketNote(scene);
  // 預留: each kind above 0, so that its 少留 has something to take away (ceo 2026-12-01: 糧少留 at 0 changed nothing).
  if (scene.name === "預留") {
    for (const kind of ["糧", "木", "金"]) {
      for (let i = 0; i < 2; i++) byLabel(new RegExp(`^${kind}多留 `))?.click();
    }
    await settle();
  }
  // 我方城鎮: soldiers walked into it (off its middle, where the town is tapped), so that 多留守 has someone to keep.
  if (scene.name === "我方城鎮") await soldiersIntoTown(scene);
  // 哨所: 堅守 first, so that 攻擊 and then 堅守 (their order on the screen) both switch it (ceo 2026-12-01: each tap
  // measured as it changes the line under them).
  if (scene.name === "哨所") {
    const post = hook().selection().building;
    if (post !== null) hook().send({ c: "outpost_mode", building: post, hold: true });
    await settle();
  }
  if (scene.name === "主城" || scene.name === "箭塔") await checkArrival(scene);
  const done = new Set<string>();
  for (let guard = 0; guard < 200; guard++) {
    if (!scene.holds() && !(await scene.enter())) {
      results.notPressed.push({ scene: scene.name, label: "（之後的按鈕）", reason: `回不到這個畫面${why === "" ? "" : `：${why}`}` });
      counts.scenesMissed++;
      return;
    }
    await settle();
    checkColumn(scene.name);
    checkDigits(scene.name);
    const now = buttonsIn(scene);
    const next = [...now].find(([k]) => !done.has(k));
    if (next === undefined) return;
    const [key, first] = next;
    let el = first;
    done.add(key);
    const label = labelOf(el);
    const skip = NOT_TAPPED.find((n) => n.re.test(label) && (n.scene === undefined || n.scene === scene.name));
    if (skip !== undefined) {
      results.notPressed.push({ scene: scene.name, label, reason: skip.reason });
      continue;
    }
    if (el.disabled) {
      results.notPressed.push({ scene: scene.name, label, reason: "現在不能按（灰的）" });
      continue;
    }
    // 少留守 with none kept (解除留守、全部帶走, over it on the screen, came first): one kept again, so that it has one to let go.
    if (scene.name === "我方城鎮" && /^少留守 1 名$/.test(label) && numberIn('.sel-info [aria-label="留守幾名"]') === 0) {
      await soldiersIntoTown(scene);
      const again = buttonsIn(scene).get(key);
      if (again !== undefined) el = again;
    }
    // A mode already on, tapped: nothing switches, nothing to measure (ceo 2026-12-01: 哨所's 攻擊／堅守 never switched).
    if (scene.name === "哨所" && /^(攻擊|堅守)$/.test(label) && el.getAttribute("aria-pressed") === "true") layoutBad(scene.name, `mode|${label}`, `按「${label}」時本來就是這個模式，量不到切換`);
    // Under the foot of what scrolls (a tall panel: the ⌄ row there): scrolled to, as a player does before tapping it.
    const body = el.closest<HTMLElement>(".sel-body");
    if (body !== null) {
      const e = el.getBoundingClientRect();
      const v = body.getBoundingClientRect();
      if (e.top < v.top - 0.5 || e.bottom > v.bottom + 0.5) {
        el.scrollIntoView({ block: "nearest" });
        await settle();
      }
    }
    // Built anew meanwhile (#585's CI: 召回's line as soldiers came in): the same button, found again.
    if (!el.isConnected) {
      const again = buttonsIn(scene).get(key);
      if (again === undefined) {
        done.delete(key);
        continue;
      }
      el = again;
    }
    const r = el.getBoundingClientRect();
    const x = r.x + r.width / 2;
    const y = r.y + r.height / 2;
    const top = document.elementFromPoint(x, y)?.closest("button");
    if (top !== el) {
      const what = document.elementFromPoint(x, y);
      // Where it, what scrolls and the panel were (why: a panel that cuts its body, a body not scrolled to it…).
      const at = (e: Element | null | undefined) => (e === null || e === undefined ? "-" : rectText(e.getBoundingClientRect()));
      const sb = el.closest<HTMLElement>(".sel-body");
      const where = `按鈕 ${rectText(r)}，捲動區 ${at(sb)}（捲到 ${sb === null ? "-" : `${px(sb.scrollTop)}/${px(sb.scrollHeight - sb.clientHeight)}`}），面板 ${at(el.closest(".sel-info"))}`;
      results.notPressed.push({ scene: scene.name, label, reason: `被蓋住（中間是 ${top !== null && top !== undefined ? labelOf(top) : `${what?.tagName ?? "?"}.${String(what?.className ?? "")}`}；${where}）` });
      counts.covered++;
      continue;
    }
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) {
      results.notPressed.push({ scene: scene.name, label, reason: "在畫面外" });
      continue;
    }
    const times = REPEATED.test(label) ? REPEAT : 1;
    const reaction = reactionFor(label, el);
    const before = typeof reaction === "string" ? null : reaction.before();
    stepNo++;
    planned = Math.max(planned, stepNo + 1);
    const t0 = performance.now();
    const tick0 = hook().header().tick;
    const w = watch(stepNo, norm(label), `${key}`);
    const tap = await tapStep(`${scene.name}:${norm(label)}`, x, y, times, GAP_MS, el);
    await sleep(AFTER_MS);
    const { moved, pressed, otherScreen, why: whyMoved, gaps } = w.stop();
    // A late tap of the step before on a button here: its pressed look, only seen, is not this step's move (ceo 2026-12-01;
    // mobile's run 46607747140: 回選單 1 px down as 關閉 was tapped, the tap of 81 s before landing on it).
    for (const m of moved) {
      if (m.kind !== "seen" || Math.max(Math.abs(m.dx), Math.abs(m.dy)) > LATE_PRESS_PX) continue;
      if (!tap.lateOn.some((l) => norm(l) === m.key.split("|")[1])) continue;
      m.late = true;
      m.judged = false;
    }
    for (const m of moved) {
      if (!m.judged) continue;
      const px = Math.max(Math.abs(m.dx), Math.abs(m.dy));
      const k = KNOWN.find((e) => e.scene === scene.name && e.tapped.test(label) && e.moved.test(m.key) && px <= e.maxPx);
      if (k === undefined) continue;
      m.known = k.r28;
      if (m.kind === "layout") results.knownSeen.push({ r28: k.r28, scene: scene.name, tapped: label, key: m.key, px });
    }
    const note = tap.timedOut ? `沒點滿（${tap.short}）` : typeof reaction === "string" ? reaction : await reaction.after(before, times);
    const rec: StepRecord = {
      step: stepNo,
      scene: scene.name,
      id: key,
      label,
      times,
      setup: false,
      missed: tap.missed,
      gone: tap.gone,
      late: tap.late,
      otherScreen,
      moved,
      pressed,
      why: whyMoved,
      reaction: typeof reaction === "string" ? "unknown" : note === "" ? "ok" : "bad",
      reactionKind: typeof reaction === "string" ? "none" : reaction.kind,
      reactionNote: note,
      load: loadNow(t0, gaps, tick0),
    };
    results.steps.push(rec);
    results.pressedList.push({ scene: scene.name, label, times });
    if (label === "收起選取資訊") foldPressed = true;
    if (typeof reaction === "string") results.noReaction.push({ scene: scene.name, label, reason: reaction });
    else if (reaction.kind === "changed" && rec.reaction === "ok") results.changedOnly.push({ scene: scene.name, label });
    else if (reaction.kind === "changed" && !PLUSMINUS.test(label)) results.noReaction.push({ scene: scene.name, label, reason: "不知道該有什麼反應，按了也看不到任何變化" });
    counts.movedCount += moved.filter((m) => m.judged && m.known === undefined).length;
    counts.pressedPx = Math.max(counts.pressedPx, pressed);
    counts.miss += tap.missed.length + (tap.timedOut ? 1 : 0);
    // Not tapped as asked (沒點滿): said as it is, not as a button that changed nothing.
    if (rec.reaction === "bad" && rec.reactionKind === "changed" && !tap.timedOut && !PLUSMINUS.test(label)) rec.reaction = "unknown";
    if (rec.reaction === "bad" && rec.reactionKind === "changed" && !tap.timedOut) rec.reactionNote = `加減類按了沒造成變化（${rec.reactionNote}）`;
    // A named exception (REACTION_EXCEPTIONS): its reaction only, listed; its place was measured above as every other's.
    const excused = rec.reaction === "bad" ? REACTION_EXCEPTIONS.find((e) => e.scene === scene.name && e.label.test(label) && e.note.test(rec.reactionNote)) : undefined;
    if (excused !== undefined) {
      rec.reaction = "unknown";
      results.excepted.push({ scene: scene.name, label, note: rec.reactionNote, why: excused.why });
    }
    // The game stood still meanwhile, not by this page (WebGL lost, the app away…): said with its reaction.
    if (rec.reaction === "bad" && rec.load !== undefined && (rec.load.paused || rec.load.ticks === 0) && results.machine.length > 0) rec.reactionNote += `（遊戲停著：${results.machine.join("、")}）`;
    // WebGL lost (the machine's memory, ceo 2026-12-01): from that step on, nothing is counted as the buttons' (the line's
    // gpuLost says so, and ok is false: the rest was not measured).
    if (gpuLostAt !== null) {
      counts.movedCount -= moved.filter((m) => m.judged && m.known === undefined).length;
      counts.miss -= tap.missed.length + (tap.timedOut ? 1 : 0);
      if (rec.reaction === "bad") rec.reactionNote += "（WebGL 掉了以後，不算）";
    } else if (rec.reaction === "bad") counts.bad++;
    setLine(null);
    writeLines(rec);
  }
}

/** The run, once the page is the test page with ?stable=1 (main.ts). */
export async function runStableButtons(): Promise<void> {
  // The fake world with a market, at 20 ticks a second (the app opens ./?test=1&mock=1&stable=1): once, as the page loads.
  const q = new URLSearchParams(location.search);
  if (q.get("market") !== "1" || q.get("tps") !== "20" || q.get("outpost") !== "1" || q.get("hide") !== "1") {
    q.set("market", "1");
    q.set("tps", "20");
    q.set("outpost", "1");
    q.set("hide", "1");
    location.replace(`${location.pathname}?${q.toString()}${location.hash}`);
    return;
  }
  window.__stableButtons = results;
  recordEvents();
  recordMachine();
  // ?part=k/m or ?part=k (of 4): every m-th screen from the k-th, each part its own game from 開始 (this page's load),
  // what it needs set up by its screens. Playwright's tests and the app (mobile 2026-12-01, #598: a run in four) alike.
  // Read first: the line says which part from its first writing (mobile 2026-12-01, #602).
  const part = /^([0-9]+)(?:\/([0-9]+))?$/.exec(q.get("part") ?? "");
  const parts = part === null ? 1 : Number(part[2] ?? "4");
  partNo = part === null ? 0 : Number(part[1]);
  // 市場's note not read yet (the app's simulator keeps what an earlier run saved): its first opening as a new player's.
  try {
    localStorage.removeItem(MARKET_HINT_KEY);
  } catch {
    // Not kept: the note shows anyway.
  }
  const reps = Number(q.get("reps") ?? "10");
  REPEAT = Number.isInteger(reps) && reps >= 2 && reps <= 10 ? reps : 10;
  // ?stepms=N (500–60000): a step given up after N ms a tap; the late-tap test (e2e/app-buttons.spec.ts) lets one time out.
  const ms = Number(q.get("stepms") ?? "");
  stepMs = Number.isInteger(ms) && ms >= 500 && ms <= 60_000 ? ms : null;
  window.addEventListener("error", (e) => results.errors.push(`error: ${e.message}`));
  window.addEventListener("unhandledrejection", (e) => results.errors.push(`rejection: ${String(e.reason)}`));
  const error = console.error.bind(console);
  console.error = (...a: unknown[]) => {
    results.errors.push(`console: ${a.map(String).join(" ")}`.slice(0, 300));
    error(...a);
  };
  setLine(null);
  let themeBefore = "a";
  try {
    themeBefore = localStorage.getItem("war-game.proto.theme") ?? "a";
  } catch {
    // Unreadable: A.
  }
  // The game from 開始 (not under test).
  for (let i = 0; i < 600 && document.getElementById("start-game") === null; i++) await sleep(50);
  document.getElementById("start-game")?.click();
  for (let i = 0; i < 1200 && window.__proto?.ready !== true; i++) await sleep(50);
  for (let i = 0; i < 200 && (window.__proto?.game?.header().tick ?? 0) < 5; i++) await sleep(50);
  hook().stock({ food: 99999, wood: 99999, gold: 99999, crystal: 999 });
  const all = scenes();
  const list = part === null ? all : all.filter((_, i) => i % parts === partNo - 1);
  planned = list.length;
  for (const s of list) await runScene(s);
  await calm();
  // 主題 put back as it was (介面風格 B may have been tapped in 設定): this device's choice, not the test's.
  try {
    localStorage.setItem("war-game.proto.theme", themeBefore);
  } catch {
    // Not kept: nothing to put back.
  }
  results.notCovered = NOT_COVERED;
  checkColumnMeasured();
  setLine(null, true);
  writeLines(results.steps.at(-1));
}
