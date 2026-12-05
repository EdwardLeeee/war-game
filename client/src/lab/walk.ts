// 「走一遍」 (the user 2026-12-01: 「mobile你也要測試阿 去gitactions開機器測試吧」; ceo approved the plan 2026-12-02): the
// test page that plays the game through, on core's real simulation (not the fake world), a part at a time, each its own
// game from 開始. It decides each next gesture itself and says where and how on its line (#walk), as the button page
// does (lab/stable-buttons.ts): next.how tap, double, long, drag or pinch (war-game-mobile's #607, #617), for Playwright
// (e2e/walk.spec.ts) and the app's XCUITest alike. Every step is one gesture, one check of the game's state (never of
// the clock) and a budget in the world's ticks and in seconds; the game is held still while a gesture is on its way, so
// a tap of 7 s or of 80 s comes to the same. A gesture that never comes, or a step out of seconds before its ticks, is
// the machine's (machine), and the part stops; a check that fails within its ticks is the game's (fails).
// Only ?test=1&walk=k (a dynamic import from main.ts: not in a player's bundle).

type Hook = NonNullable<NonNullable<Window["__proto"]>["game"]>;
type How = "tap" | "double" | "long" | "drag" | "pinch";

/** Where and how the runner touches (CSS px = XCUITest points). Fields as war-game-mobile's #607. */
interface Gesture {
  how: How;
  x: number;
  y: number;
  /** tap: how many, `gap` ms apart. */
  times?: number;
  gap?: number;
  /** long, drag: ms held still first. */
  hold?: number;
  /** drag: where to. */
  x2?: number;
  y2?: number;
  /** drag, pinch: ms the move takes. */
  ms?: number;
  /** drag: ms held still at the end before lifting. */
  end?: number;
  /** pinch: > 1 spreads (zoom in), < 1 closes. */
  scale?: number;
  /** pinch: the element (accessible name) to pinch on (#617): `walk-pinch`, a box over open battlefield. */
  el?: string;
}

interface Next extends Gesture {
  seq: number;
  id: string;
}

interface Step {
  id: string;
  /** What the player does, in the words of the line. */
  label: string;
  /** Not judged: the camera, what is selected… as the step needs (the test hook). A reason when it cannot. */
  prepare?: () => Promise<string | undefined> | string | undefined;
  /** The gesture, worked out now (where things are on the screen), or why not; null: nothing to touch, only to wait. */
  gesture: () => Gesture | string | null;
  /** "" when it is so, else what is not: read again and again till the budget is spent. */
  check: () => string;
  /** The world's ticks it may take (null: none run, seconds only: before the game, or the game paused). */
  ticks: number | null;
  /** Seconds at most (a slow machine): 60 unless said. */
  secs?: number;
  /** The game held still while the gesture is on its way (default): what it aims at stays where it was. */
  freeze?: boolean;
  /** The steps after need this one: not so, the part stops there. */
  needed?: boolean;
}

interface StepRecord {
  step: number;
  id: string;
  label: string;
  gesture: Gesture | null;
  /** The pointer events that came: type@what(x,y)+ms. */
  got: string[];
  result: "ok" | "fail" | "machine" | "page";
  note: string;
  ticks: number;
  ms: number;
}

interface Results {
  line: Record<string, unknown>;
  steps: StepRecord[];
  fails: string[];
  machine: string[];
  errors: string[];
  done: boolean;
}

declare global {
  interface Window {
    __walk?: Results;
  }
}

/** The parts this page has (the first PR: 1–3; ceo 2026-12-02). */
const PARTS = 3;
/** A gesture not come in this long: the machine's (taps took 81–88 s on mobile's starved 7 GB runners). */
const DELIVER_MS = 150_000;
/** The line rewritten at least this often while waiting (mobile stops a part after 60 s of no change). */
const BEAT_MS = 10_000;
/** A point within this of where a gesture was asked for is that gesture's. */
const NEAR_PX = 16;
const FARMER = 0;
const SPEARMAN = 1;
const RANGED = 2;
const MAIN_CITY = 0;
const LUMBER_CAMP = 2;
const BARRACKS = 6;
const TREE = 0;
/** Resource.Wood (sim/src/protocol.ts). */
const WOOD = 1;
const GATHER = 4;
/** The e2e scenario's squad, ten cells south of the small town (sim/src/core/scenarios.ts E2E). */
const SQUAD = { x: 26, y: 40 };

const results: Results = { line: {}, steps: [], fails: [], machine: [], errors: [], done: false };
/** Frames drawn (requestAnimationFrame) and the longest gap between two, since markFrames: whether the screen was drawn at all. */
let frames = 0;
let lastFrameAt = 0;
let longestGap = 0;
function countFrames(): void {
  const now = performance.now();
  if (lastFrameAt > 0) longestGap = Math.max(longestGap, now - lastFrameAt);
  lastFrameAt = now;
  frames++;
  requestAnimationFrame(countFrames);
}
let framesMark = 0;
let markAt = 0;
function markFrames(): void {
  framesMark = frames;
  markAt = performance.now();
  longestGap = 0;
}
function framesNote(): string {
  return `${Math.round((performance.now() - markAt) / 1000)} 秒裡畫了 ${frames - framesMark} 次，最長隔 ${Math.round(longestGap)} ms，最後一次在 ${Math.round(performance.now() - lastFrameAt)} ms 前`;
}
let part = 0;
let stepNo = 0;
let planned = 0;
let seq = 0;
let stray = 0;
let gpuLostAt: number | null = null;
let waiting = "";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
const hook = (): Hook => {
  const g = window.__proto?.game;
  if (g === undefined) throw new Error("no game");
  return g;
};
const visible = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
const labelOf = (e: Element) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().replace(/\s+/g, " ");
const round = (n: number) => Math.round(n * 10) / 10;
const tickNow = () => (window.__proto?.ready === true ? hook().header().tick : 0);

// --- the line ---------------------------------------------------------------------------------------------------------

function put(id: string, text: string): void {
  let el = document.getElementById(id);
  if (el === null) {
    el = document.createElement("div");
    el.id = id;
    el.style.cssText = "position:fixed;left:0;bottom:0;max-width:40vw;font:9px/1.1 monospace;color:#fff;background:rgba(0,0,0,0.5);pointer-events:none;z-index:99999;white-space:nowrap;overflow:hidden";
    if (id === "walk-detail") el.style.bottom = "12px";
    document.body.appendChild(el);
  }
  if (el.textContent !== text) {
    el.textContent = text;
    el.setAttribute("aria-label", text);
  }
}

function setLine(next: Next | null, done = false): void {
  results.line = {
    part,
    parts: PARTS,
    step: stepNo,
    total: Math.max(planned, stepNo),
    next,
    fails: results.fails.slice(0, 5),
    failCount: results.fails.length,
    errors: results.errors.length,
    // Pointer events while no gesture was asked for (a tap that came after its step gave up).
    late: stray,
    gpuLost: gpuLostAt,
    machine: results.machine.slice(0, 5),
    // Waits let go (the save's writes not answered in time: an IndexedDB stuck, main.ts hook.slow).
    slow: window.__proto?.slow.slice(-3) ?? [],
    waiting: next === null && !done ? waiting : "",
    tick: tickNow(),
    ok: done && results.fails.length === 0 && results.errors.length === 0 && results.machine.length === 0 && gpuLostAt === null,
    done,
  };
  results.done = done;
  put("walk", `walk ${JSON.stringify(results.line)}`);
}

function record(r: StepRecord): void {
  results.steps.push(r);
  put("walk-detail", `walk-detail ${JSON.stringify(r)}`);
}

// --- where things are -------------------------------------------------------------------------------------------------

const canvas = () => document.querySelector<HTMLElement>("#stage canvas");
/** The safe area (style.css's --safe-*, the app's 0 / 59 / 20 / 59). */
function safe(): { l: number; r: number; t: number; b: number } {
  const s = getComputedStyle(document.documentElement);
  const n = (v: string) => Number.parseFloat(s.getPropertyValue(v)) || 0;
  return { l: n("--safe-l"), r: n("--safe-r"), t: n("--safe-t"), b: n("--safe-b") };
}
/** Inside the screen's safe area, 6 px in. */
function inSafe(x: number, y: number): boolean {
  const s = safe();
  return x >= s.l + 6 && x <= innerWidth - s.r - 6 && y >= s.t + 6 && y <= innerHeight - s.b - 6;
}
/** A finger there lands on the battlefield (nothing of the interface over it), inside the safe area. */
const onField = (x: number, y: number) => inSafe(x, y) && document.elementFromPoint(x, y) === canvas();
/** A finger there lands on `el` (or inside it). */
const onEl = (x: number, y: number, el: Element) => inSafe(x, y) && el.contains(document.elementFromPoint(x, y));

/** The visible button whose words (or aria-label) match. */
function button(re: RegExp, within: ParentNode = document): HTMLElement | null {
  return [...within.querySelectorAll<HTMLElement>("button, [role=radio], [role=button]")].find((b) => visible(b) && re.test(labelOf(b))) ?? null;
}
/** The buttons one sees in the panel and the command area (a page step's note). */
function buttonsSeen(): string {
  return [...document.querySelectorAll<HTMLElement>(".sel-info button, .sel-bar button, .cmds button")]
    .filter(visible)
    .map(labelOf)
    .slice(0, 14)
    .join("／");
}

/** A tap on the middle of this button, or why not. */
function tapOn(el: HTMLElement | null, what: string): Gesture | string {
  if (el === null) return `找不到「${what}」`;
  const r = el.getBoundingClientRect();
  const x = r.x + r.width / 2;
  const y = r.y + r.height / 2;
  if (!onEl(x, y, el)) return `「${what}」被蓋住或在安全區外（${round(x)},${round(y)}：${describe(document.elementFromPoint(x, y))}）`;
  return { how: "tap", x: round(x), y: round(y) };
}
function describe(e: Element | null): string {
  if (e === null) return "-";
  const b = e.closest("button");
  return b !== null ? `「${labelOf(b)}」` : `${e.tagName.toLowerCase()}${e.id === "" ? "" : `#${e.id}`}${typeof e.className === "string" && e.className !== "" ? `.${e.className.split(" ")[0]}` : ""}`;
}

/** Ours of these types, on the screen, where a tap picks that very unit (no interface over it). */
function tappableUnits(types: readonly number[]): { id: number; x: number; y: number }[] {
  const g = hook();
  const me = g.me();
  // Standing still (gathering, building, idle: not walking, action Move 1) if any, as a finger aims at one that stays put;
  // else walking ones (the game is held for the gesture; early on every villager may be on his way).
  const list = g
    .units()
    .filter((u) => u.owner === me && types.includes(u.type) && onField(u.sx, u.sy))
    .filter((u) => {
      const p = g.pickIdAt(u.sx, u.sy);
      return p !== null && p.kind === "unit" && p.id === u.id;
    })
    // Two cells from every building (and off their pictures): one walking through his own barracks is not drawn nor
    // tapped till he is out (D-154), and a tap there picks the barracks (Playwright, 3 runs in 16: 「那一點 building 66」).
    .filter((u) => !g.pictures().buildings.some((b) => u.sx >= b.x0 - 12 && u.sx <= b.x1 + 12 && u.sy >= b.y0 - 12 && u.sy <= b.y1 + 12))
    .filter((u) => {
      const me = g.units().find((v) => v.id === u.id);
      return me !== undefined && !g.buildings().some((b) => me.fx > b.cx - 2 && me.fx < b.cx + b.size + 2 && me.fy > b.cy - 2 && me.fy < b.cy + b.size + 2);
    })
    .map((u) => ({ id: u.id, x: round(u.sx), y: round(u.sy), walking: u.action === 1 }));
  const standing = list.filter((u) => !u.walking);
  return (standing.length > 0 ? standing : list).map(({ id, x, y }) => ({ id, x, y }));
}

/**
 * The game held (暫停) and still for good: the Worker may send a snapshot or two after 暫停 (its batch on its way), and a
 * villager walking moved from under the point worked out (Playwright, 3 of 8: 「到時選取 []」). Up to 10 s (CI's slowest
 * runner: a walker moved off the point after 3 s were not enough, run 47275134331).
 */
async function holdStill(): Promise<void> {
  hook().pause();
  await frame();
  await frame();
  let last = tickNow();
  let still = 0;
  const t2 = performance.now();
  for (; (still < 8 || performance.now() - t2 < 400) && performance.now() - t2 < 10_000; ) {
    await frame();
    const now = tickNow();
    still = hook().header().paused && now === last ? still + 1 : 0;
    last = now;
  }
}

/**
 * Why our villagers are not tappable here, counted (mobile run 47517516753: 「畫面上沒有點得到的村民」 and nothing more): off the
 * battlefield, a tap there picking something else (what), by a building's picture, within two cells of a building.
 */
function untappable(types: readonly number[]): string {
  const g = hook();
  const me = g.me();
  const why = new Map<string, number>();
  const add = (k: string) => why.set(k, (why.get(k) ?? 0) + 1);
  for (const u of g.units().filter((v) => v.owner === me && types.includes(v.type))) {
    if (!onField(u.sx, u.sy)) {
      add("不在戰場畫面上");
      continue;
    }
    const p = g.pickIdAt(u.sx, u.sy);
    if (p === null || p.kind !== "unit" || p.id !== u.id) {
      add(`那一點是 ${p === null ? "空的" : p.kind === "unit" ? "別的單位" : `${p.kind} ${p.type}`}`);
      continue;
    }
    if (g.pictures().buildings.some((b) => u.sx >= b.x0 - 12 && u.sx <= b.x1 + 12 && u.sy >= b.y0 - 12 && u.sy <= b.y1 + 12)) add("在建築的圖旁");
    else if (g.buildings().some((b) => u.fx > b.cx - 2 && u.fx < b.cx + b.size + 2 && u.fy > b.cy - 2 && u.fy < b.cy + b.size + 2)) add("離建築不到兩格");
    else add(u.action === 1 ? "可以點（走著）" : "可以點");
  }
  return [...why].map(([k, n]) => `${k} ${n}`).join("、");
}

/**
 * Our villagers two cells from every building (one walking through his own building is not tapped, D-154): those standing
 * if any (the game is held for the gesture, but one standing is surely where he was), else those walking.
 */
function villagersAway(): { id: number; fx: number; fy: number }[] {
  const g = hook();
  const me = g.me();
  const away = g
    .units()
    .filter((u) => u.owner === me && u.type === FARMER)
    .filter((u) => !g.buildings().some((b) => u.fx > b.cx - 2 && u.fx < b.cx + b.size + 2 && u.fy > b.cy - 2 && u.fy < b.cy + b.size + 2));
  const standing = away.filter((u) => u.action !== 1);
  return standing.length > 0 ? standing : away;
}

/**
 * Camera on one of our villagers away from the buildings, where most others are within 4 cells (a double tap's 「畫面上的
 * 都選到」 is then more than one), nearest home first; at the start they are all by the main city: up to 20 s for one to
 * walk off (the game running). Why not, or undefined.
 */
async function lookAtVillager(): Promise<string | undefined> {
  const g = hook();
  const home = g.home();
  let away = villagersAway();
  for (const t0 = performance.now(); away.length === 0 && performance.now() - t0 < 20_000; away = villagersAway()) await sleep(200);
  if (away.length === 0) return "20 秒內沒有離建築兩格以上的村民";
  // Held before choosing (mobile run 47517516753, here 1 run in 3 on 1.5 CPUs): chosen with the game running, the one
  // aimed at walked back to drop his load while the step was held, and none was left to tap (「離建築不到兩格 2」).
  await holdStill();
  away = villagersAway();
  if (away.length === 0) return "停住後沒有離建築兩格以上的村民";
  const near = (v: { fx: number; fy: number }) => away.filter((w) => Math.hypot(w.fx - v.fx, w.fy - v.fy) <= 4).length;
  away.sort((a, b) => near(b) - near(a) || (home === null ? 0 : Math.hypot(a.fx - home.cx, a.fy - home.cy) - Math.hypot(b.fx - home.cx, b.fy - home.cy)) || a.id - b.id);
  g.select([]);
  // One the screen then has a tappable villager by (mobile run 47517516753: the first, chopping in a wood, had none: the
  // trees took the taps); the next if not, up to six.
  const tried: string[] = [];
  for (const v of away.slice(0, 6)) {
    g.centerOn(Math.floor(v.fx), Math.floor(v.fy), 1);
    await frame();
    await frame();
    if (tappableUnits([FARMER]).length > 0) return undefined;
    tried.push(`#${v.id}：${untappable([FARMER])}`);
  }
  return `看了 ${tried.length} 名附近都沒有點得到的村民（${tried.join("；")}）`;
}

/** Of these, the one nearest the middle of the battlefield (off the bars at the top and the panels at the foot). */
function middleMost<T extends { x: number; y: number }>(list: T[]): T | undefined {
  const mid = { x: innerWidth / 2, y: innerHeight / 2 - 20 };
  return [...list].sort((a, b) => Math.hypot(a.x - mid.x, a.y - mid.y) - Math.hypot(b.x - mid.x, b.y - mid.y))[0];
}

/** A point of our building `id` where a tap picks it (no unit or interface over it), or null. */
function buildingPoint(id: number): { x: number; y: number } | null {
  const g = hook();
  const b = g.buildings().find((v) => v.id === id);
  if (b === undefined) return null;
  const pts: [number, number][] = [];
  for (let dy = 0; dy < b.size * 2; dy++) for (let dx = 0; dx < b.size * 2; dx++) pts.push([b.cx + dx / 2, b.cy + dy / 2]);
  const mid = { x: b.cx + b.size / 2 - 0.5, y: b.cy + b.size / 2 - 0.5 };
  pts.sort((p, q) => Math.hypot(p[0] - mid.x, p[1] - mid.y) - Math.hypot(q[0] - mid.x, q[1] - mid.y));
  for (const [cx, cy] of pts) {
    const p = g.cellToScreen(cx - 0.25, cy - 0.25);
    const hit = g.pickIdAt(p.x, p.y);
    if (onField(p.x, p.y) && hit !== null && hit.kind === "building" && hit.id === id) return { x: round(p.x), y: round(p.y) };
  }
  return null;
}
/** The first number in the visible element's words, or null. */
function numberIn(sel: string): number | null {
  const e = [...document.querySelectorAll(sel)].find(visible);
  const m = /-?[0-9]+/.exec(e?.textContent ?? "");
  return m === null ? null : Number(m[0]);
}
/** Ours of this type (alive, in sight or not). */
function ownUnits(type: number): number[] {
  const g = hook();
  const me = g.me();
  return g
    .units()
    .filter((u) => u.owner === me && u.type === type)
    .map((u) => u.id);
}
function ownBuilding(type: number): { id: number; cx: number; cy: number; size: number; progress: number } | null {
  const g = hook();
  const me = g.me();
  return g.buildings().find((b) => b.owner === me && b.type === type) ?? null;
}
/** The player's own orders sent after the first `from` (the interface's are marked auto). */
function sentSince(from: number): Record<string, unknown>[] {
  return (hook().sent() as Record<string, unknown>[]).slice(from).filter((c) => c.auto !== true);
}
/** Our villagers by what they do (a note): node kind or 田 when gathering (* by hand), else their order; ids. */
function farmersNote(): string {
  const g = hook();
  const me = g.me();
  const kind = new Map(g.nodes().map((n) => [n.id, n.kind]));
  const by = new Map<string, string[]>();
  for (const u of g.units().filter((v) => v.owner === me && v.type === FARMER)) {
    const k = u.order === GATHER ? (kind.has(u.target) ? `採${String(kind.get(u.target))}` : "田") : `order${String(u.order)}`;
    by.set(k, [...(by.get(k) ?? []), `${String(u.id)}${u.handPicked ? "*" : ""}`]);
  }
  return [...by.entries()].map(([k, ids]) => `${k}:${ids.join(",")}`).join(" ");
}
/** Selects our building `id` with a tap (prepare: the camera on it, nothing selected), or why not. */
function tapBuilding(id: number, what: string): Gesture | string {
  const p = buildingPoint(id);
  return p === null ? `${what}沒有點得到的地方` : { how: "tap", x: p.x, y: p.y };
}
function lookAt(id: number): string | undefined {
  const b = hook().buildings().find((v) => v.id === id);
  if (b === undefined) return "建築不在了";
  hook().select([]);
  hook().centerOn(b.cx + b.size / 2 - 0.5, b.cy + b.size / 2 + 1.5, 1);
  return undefined;
}

/** The box over open battlefield XCUITest pinches on (#617: role img, accessible name walk-pinch; touches go through). */
function pinchBox(): DOMRect | null {
  let box = document.getElementById("walk-pinch");
  if (box === null) {
    box = document.createElement("div");
    box.id = "walk-pinch";
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", "walk-pinch");
    box.style.cssText = "position:fixed;pointer-events:none;z-index:1;outline:1px dashed rgba(255,255,255,0.25)";
    document.body.appendChild(box);
  }
  // The largest of these, centred a little above the middle, with only the battlefield under its corners and middle. Not
  // under 300 × 160: closing, XCUITest's fingers start some 10 px in from its corners (mobile's run 46714328133), and a
  // smaller box leaves too little to measure.
  for (const [w, h] of [
    [360, 200],
    [340, 190],
    [320, 180],
    [300, 160],
  ]) {
    const left = Math.round(innerWidth / 2 - w / 2);
    const top = Math.round(innerHeight / 2 - h / 2 - 15);
    const pts = [
      [left + 4, top + 4],
      [left + w - 4, top + 4],
      [left + 4, top + h - 4],
      [left + w - 4, top + h - 4],
      [left + w / 2, top + h / 2],
    ];
    if (pts.every(([x, y]) => onField(x, y))) {
      box.style.left = `${left}px`;
      box.style.top = `${top}px`;
      box.style.width = `${w}px`;
      box.style.height = `${h}px`;
      return box.getBoundingClientRect();
    }
  }
  return null;
}

// --- the gesture, and its coming ----------------------------------------------------------------------------------

/** Whether these pointer events are the whole gesture. */
function complete(g: Gesture, ups: { id: number; x: number; y: number }[], downs: { id: number; x: number; y: number }[]): boolean {
  const near = (p: { x: number; y: number }, x: number, y: number) => Math.hypot(p.x - x, p.y - y) <= NEAR_PX;
  switch (g.how) {
    case "tap":
      return ups.filter((u) => near(u, g.x, g.y)).length >= (g.times ?? 1);
    case "double":
      return ups.filter((u) => near(u, g.x, g.y)).length >= 2;
    case "long":
      return ups.some((u) => near(u, g.x, g.y));
    case "drag":
      return downs.some((d) => near(d, g.x, g.y)) && ups.some((u) => near(u, g.x2 ?? g.x, g.y2 ?? g.y));
    case "pinch":
      return new Set(ups.map((u) => u.id)).size >= 2 || ups.length >= 2;
  }
}

/** Ask for the gesture and wait for it: the events that came, and whether it came whole. */
async function deliver(id: string, g: Gesture): Promise<{ whole: boolean; got: string[] }> {
  const downs: { id: number; x: number; y: number }[] = [];
  const ups: { id: number; x: number; y: number }[] = [];
  const got: string[] = [];
  const t0 = performance.now();
  const on = (e: Event) => {
    if (!(e instanceof PointerEvent)) return;
    const p = { id: e.pointerId, x: e.clientX, y: e.clientY };
    if (got.length < 24) got.push(`${e.type.slice(7)}@${describe(e.target instanceof Element ? e.target : null)}(${Math.round(p.x)},${Math.round(p.y)})+${Math.round(performance.now() - t0)}`);
    if (e.type === "pointerdown") downs.push(p);
    else ups.push(p);
  };
  for (const t of ["pointerdown", "pointerup", "pointercancel"]) document.addEventListener(t, on, { capture: true, passive: true });
  // next is null a moment before it comes again (a runner waiting for null after its gesture sees it).
  await sleep(250);
  setLine({ seq: ++seq, id, ...g });
  while (!complete(g, ups, downs) && performance.now() - t0 < DELIVER_MS) await sleep(30);
  for (const t of ["pointerdown", "pointerup", "pointercancel"]) document.removeEventListener(t, on, { capture: true });
  setLine(null);
  return { whole: complete(g, ups, downs), got };
}

// --- a step ---------------------------------------------------------------------------------------------------------

/** Runs it: true to go on, false when the part stops here. */
async function runStep(st: Step): Promise<boolean> {
  stepNo++;
  planned = Math.max(planned, stepNo);
  const t0 = performance.now();
  const rec = (result: StepRecord["result"], note: string, gesture: Gesture | null, got: string[], tick0: number): StepRecord => ({
    step: stepNo,
    id: st.id,
    label: st.label,
    gesture,
    got,
    result,
    note,
    ticks: tickNow() - tick0,
    ms: Math.round(performance.now() - t0),
  });
  let tick0 = tickNow();
  const fail = (kind: "fail" | "page", note: string, gesture: Gesture | null, got: string[]): boolean => {
    // For the app's runs (mobile reads the line, not every step's detail): what came, and what is under the point now.
    const there = gesture === null ? "" : `；那一點現在是 ${describe(document.elementFromPoint(gesture.x, gesture.y))}${window.__proto?.ready === true ? `（戰場上 ${JSON.stringify(hook().pickIdAt(gesture.x, gesture.y))}）` : ""}`;
    const came = got.length === 0 ? "" : `；收到 ${[...got.slice(0, 4), ...(got.length > 4 ? [got[got.length - 1]] : [])].join(" ")}`;
    results.fails.push(`${stepNo} ${st.label}：${note}${there}${came}`.slice(0, 600));
    record(rec(kind, note, gesture, got, tick0));
    setLine(null);
    return st.needed !== true;
  };
  const machine = (note: string, gesture: Gesture | null, got: string[]): boolean => {
    results.machine.push(`${stepNo} ${st.label}：${note}`);
    record(rec("machine", note, gesture, got, tick0));
    setLine(null);
    return false;
  };
  waiting = st.label;
  const why = st.prepare === undefined ? undefined : await st.prepare();
  if (typeof why === "string") return fail("page", `準備不到：${why}`, null, []);
  // Held by the step's own wish, not by the snapshot's paused flag: a step right after another's 繼續 read 「paused」 still on a
  // slow page, held nothing, and the villager aimed at walked off (CI's slowest, run 47275134331; 1.5 CPUs here).
  const freeze = st.freeze !== false && window.__proto?.ready === true;
  if (freeze) await holdStill();
  else {
    await frame();
    await frame();
  }
  // What to touch, again for up to 3 s while it is not there (on the app's slow simulator a panel came frames after the
  // selection: 「找不到「訓練村民」」 37 ms after its building was selected, mobile's run 46849086452).
  const before = window.__proto?.ready === true ? JSON.stringify(hook().gestures()) : "";
  let g = st.gesture();
  for (const t2 = performance.now(); typeof g === "string" && performance.now() - t2 < 3000; g = st.gesture()) await sleep(100);
  if (typeof g === "string") {
    if (freeze) hook().resume();
    return fail("page", `${g}（看得到的按鈕：${buttonsSeen()}）`, null, []);
  }
  let got: string[] = [];
  if (g !== null) {
    const d = await deliver(st.id, g);
    got = d.got;
    // What was selected as it came, and the mode (a tap that never selected, or one undone after: the note tells them apart).
    if (window.__proto?.ready === true) got.push(`到時選取 ${JSON.stringify(hook().selection().units.slice(0, 6))} 建築 ${String(hook().selection().building)} 看的 ${JSON.stringify(hook().inspected())} 那一點 ${JSON.stringify(hook().pickIdAt(g.x, g.y))} 模式 ${hook().mode()} 手勢 ${before}→${JSON.stringify(hook().gestures())} 鏡頭 ${hook().camera().flinging ? "滑動中" : "停"}`);
    if (!d.whole) {
      if (freeze) hook().resume();
      return machine(`手勢沒有到（${Math.round(DELIVER_MS / 1000)} 秒）`, g, got);
    }
  }
  if (freeze) hook().resume();
  // The check, again and again: the world's ticks, and seconds at most.
  tick0 = tickNow();
  markFrames();
  const secs = st.secs ?? 60;
  const t1 = performance.now();
  let beat = t1;
  let note = st.check();
  // Its ticks gone by, still 3 frames drawn after before it is judged: the panel's numbers are written as the screen is drawn,
  // and a starved page went on ticking (the simulation's worker) with no frame for 5 s (1.5 CPUs, 3 pages: 少派 read 2 → 2
  // with the game's own count already 1, 6 s, 4 frames, the last 5 s before).
  let framesAtTicks: number | null = null;
  const ticksGone = (): boolean => {
    if (st.ticks === null || tickNow() - tick0 < st.ticks) return false;
    framesAtTicks ??= frames;
    return frames - framesAtTicks >= 3;
  };
  while (note !== "" && performance.now() - t1 < secs * 1000 && !ticksGone() && gpuLostAt === null) {
    await sleep(100);
    note = st.check();
    if (performance.now() - beat >= BEAT_MS) {
      beat = performance.now();
      setLine(null);
    }
  }
  if (gpuLostAt !== null && note !== "") return machine(`WebGL 掉了（${note}）`, g, got);
  if (note === "") {
    record(rec("ok", "", g, got, tick0));
    setLine(null);
    return true;
  }
  // Out of seconds before its ticks, or with the screen not drawn since: a machine too slow to tell.
  if (st.ticks !== null && tickNow() - tick0 < st.ticks) return machine(`${secs} 秒只走了 ${tickNow() - tick0} tick（要 ${st.ticks}）：${note}`, g, got);
  if (framesAtTicks !== null && frames - framesAtTicks < 3) return machine(`${st.ticks} tick 走完後畫面只畫了 ${frames - framesAtTicks} 次（${framesNote()}）：${note}`, g, got);
  return fail("fail", note, g, got);
}

// --- what stops the game, not this page (as lab/stable-buttons.ts) ----------------------------------------------------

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
  document.addEventListener("app-away", () => note("app-away"));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) note("hidden");
  });
  // A pointer event while no gesture is asked for: a late one (counted, not judged).
  for (const t of ["pointerup"]) {
    document.addEventListener(
      t,
      () => {
        if ((results.line as { next?: unknown }).next === null) stray++;
      },
      { capture: true, passive: true },
    );
  }
  window.addEventListener("error", (e) => results.errors.push(`error: ${e.message}`));
  window.addEventListener("unhandledrejection", (e) => results.errors.push(`rejection: ${String(e.reason)}`));
  const error = console.error.bind(console);
  console.error = (...a: unknown[]) => {
    results.errors.push(`console: ${a.map(String).join(" ")}`.slice(0, 300));
    error(...a);
  };
}

// --- the parts ------------------------------------------------------------------------------------------------------

/** 開局: 難度 簡單, 開始; the e2e scenario's game running. */
function start(): Step[] {
  return [
    {
      id: "difficulty",
      label: "選難度：簡單",
      gesture: () => tapOn(button(/^簡單$/, document.querySelector('[aria-labelledby="difficulty-label"]') ?? document), "簡單"),
      check: () => (button(/^簡單$/)?.getAttribute("aria-checked") === "true" || (button(/^簡單$/) as HTMLInputElement | null)?.checked === true ? "" : "簡單沒有選上"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "start",
      label: "開始",
      gesture: () => tapOn(document.getElementById("start-game"), "開始"),
      check: () => (window.__proto?.ready === true && hook().header().scenario === 1 && hook().header().tick > 0 ? "" : "遊戲還沒開始"),
      ticks: null,
      secs: 90,
      needed: true,
    },
  ];
}

/** Part 1, 鏡頭與選取. */
function part1(): Step[] {
  const s: Record<string, unknown> = {};
  const g = () => hook();
  return [
    ...start(),
    {
      id: "drag-camera",
      label: "拖鏡頭",
      prepare: () => {
        const home = g().home();
        if (home === null) return "沒有主城";
        g().select([]);
        g().centerOn(home.cx + 6, home.cy - 6, 1);
        return undefined;
      },
      gesture: () => {
        const c = g().centreCell();
        const cell = { x: Math.floor(c.x), y: Math.floor(c.y) };
        const a = g().cellToScreen(cell.x, cell.y);
        const b = { x: a.x - 200, y: a.y - 60 };
        if (!onField(a.x, a.y) || !onField(b.x, b.y)) return `拖的起點或終點不在戰場上（${describe(document.elementFromPoint(a.x, a.y))}、${describe(document.elementFromPoint(b.x, b.y))}）`;
        s.drag = { cell, to: b };
        return { how: "drag", x: round(a.x), y: round(a.y), x2: round(b.x), y2: round(b.y), hold: 0, ms: 400, end: 250 };
      },
      // The ground follows the finger: the cell under the start is under the end (and the camera has stopped).
      check: () => {
        const d = s.drag as { cell: { x: number; y: number }; to: { x: number; y: number } };
        const p = g().cellToScreen(d.cell.x, d.cell.y);
        const off = Math.hypot(p.x - d.to.x, p.y - d.to.y);
        return off <= 30 && !g().camera().flinging ? "" : `手指下的地沒有跟著走：差 ${round(off)} px`;
      },
      ticks: null,
      secs: 10,
    },
    {
      id: "pinch-in",
      label: "捏合放大",
      prepare: () => {
        const c = g().centreCell();
        g().centerOn(Math.floor(c.x), Math.floor(c.y), 1);
        s.scale = g().camera().scale;
        return pinchBox() === null ? "畫面中間找不到沒有介面的地方放捏合的框" : undefined;
      },
      gesture: () => {
        const r = pinchBox();
        return r === null ? "沒有捏合的框" : { how: "pinch", x: round(r.x + r.width / 2), y: round(r.y + r.height / 2), scale: 2, ms: 600, el: "walk-pinch" };
      },
      check: () => (g().camera().scale > (s.scale as number) * 1.1 ? "" : `沒有放大：${round(s.scale as number)} → ${round(g().camera().scale)}`),
      ticks: null,
      secs: 10,
    },
    {
      id: "pinch-out",
      label: "捏合縮小",
      prepare: () => {
        s.scale = g().camera().scale;
        return pinchBox() === null ? "畫面中間找不到沒有介面的地方放捏合的框" : undefined;
      },
      gesture: () => {
        const r = pinchBox();
        return r === null ? "沒有捏合的框" : { how: "pinch", x: round(r.x + r.width / 2), y: round(r.y + r.height / 2), scale: 0.5, ms: 600, el: "walk-pinch" };
      },
      check: () => (g().camera().scale < (s.scale as number) / 1.1 ? "" : `沒有縮小：${round(s.scale as number)} → ${round(g().camera().scale)}`),
      ticks: null,
      secs: 10,
    },
    {
      id: "minimap-open",
      label: "打開小地圖",
      prepare: () => {
        g().centerOn(SQUAD.x, SQUAD.y + 30, 1);
        return undefined;
      },
      // 正式介面 keeps it closed till its button (R14); open: nothing to do (a tap on 地圖 would close it).
      gesture: () => (document.querySelector(".minimap.closed") === null ? null : tapOn(document.querySelector<HTMLElement>(".map-btn"), "地圖")),
      check: () => (document.querySelector(".minimap.closed") === null && document.querySelector(".minimap") !== null ? "" : "小地圖沒有打開"),
      ticks: null,
      secs: 10,
    },
    {
      id: "minimap-tap",
      label: "點小地圖",
      gesture: () => {
        const m = document.querySelector<HTMLElement>("canvas.minimap");
        if (m === null) return "找不到小地圖";
        const size = g().mapSize();
        const to = { x: 70, y: 30 };
        const r = m.getBoundingClientRect();
        const x = r.x + ((to.x + 0.5) / size) * r.width;
        const y = r.y + ((to.y + 0.5) / size) * r.height;
        if (!onEl(x, y, m)) return `小地圖上要點的地方被蓋住（${describe(document.elementFromPoint(x, y))}）`;
        s.mini = to;
        return { how: "tap", x: round(x), y: round(y) };
      },
      check: () => {
        const to = s.mini as { x: number; y: number };
        const c = g().centreCell();
        return Math.abs(c.x - (to.x + 0.5)) < 1.5 && Math.abs(c.y - (to.y + 0.5)) < 1.5 ? "" : `鏡頭沒有跳過去：在 ${round(c.x)},${round(c.y)}，要 ${to.x},${to.y}`;
      },
      ticks: null,
      secs: 10,
    },
    {
      id: "tap-villager",
      label: "點一名村民",
      prepare: () => {
        const home = g().home();
        if (home === null) return "沒有主城";
        g().select([]);
        return lookAtVillager();
      },
      gesture: () => {
        const list = tappableUnits([FARMER]);
        const v = middleMost(list);
        if (v === undefined) return `畫面上沒有點得到的村民（${untappable([FARMER])}）`;
        s.villager = v.id;
        return { how: "tap", x: v.x, y: v.y };
      },
      check: () => {
        const sel = g().selection().units;
        return sel.length === 1 && sel[0] === s.villager ? "" : `選到的不是那一名村民：${JSON.stringify(sel)}`;
      },
      ticks: null,
      secs: 10,
    },
    {
      id: "deselect",
      label: "取消選取（✕）",
      gesture: () => tapOn(button(/^取消選取$/), "取消選取"),
      check: () => (g().selection().units.length === 0 && g().selection().building === null ? "" : "還選著"),
      ticks: null,
      secs: 10,
    },
    {
      id: "double-villager",
      label: "點兩下村民：畫面上的村民都選到",
      prepare: () => lookAtVillager(),
      gesture: () => {
        const list = tappableUnits([FARMER]);
        if (list.length === 0) return `畫面上沒有點得到的村民（${untappable([FARMER])}）`;
        const v = middleMost(list) ?? list[0];
        // Ours within 120 px of it, well inside the screen (those at its edges the game may count or not).
        const me = g().me();
        s.farmers = g()
          .units()
          .filter((u) => u.owner === me && u.type === FARMER && Math.hypot(u.sx - v.x, u.sy - v.y) <= 120 && u.sx >= 80 && u.sx <= innerWidth - 80 && u.sy >= 60 && u.sy <= innerHeight - 60)
          .map((u) => u.id);
        s.tapped = v.id;
        return { how: "double", x: v.x, y: v.y };
      },
      check: () => {
        const sel = g().selection().units;
        const want = s.farmers as number[];
        const types = new Set(sel.map((id) => g().units().find((u) => u.id === id)?.type));
        return sel.includes(s.tapped as number) && types.size === 1 && types.has(FARMER) && want.every((id) => sel.includes(id)) ? "" : `選到 ${sel.length} 名（點的那名和旁邊的村民 ${want.length} 名：${JSON.stringify(want)}；選到 ${JSON.stringify(sel)}）`;
      },
      ticks: null,
      secs: 10,
    },
    {
      id: "box-select",
      label: "長按後拖，框選部隊",
      prepare: () => {
        g().select([]);
        g().centerOn(SQUAD.x, SQUAD.y - 1, 0.8);
        return undefined;
      },
      gesture: () => {
        const me = g().me();
        const squad = g()
          .units()
          .filter((u) => u.owner === me && (u.type === SPEARMAN || u.type === RANGED) && Math.abs(u.cx - SQUAD.x) <= 5 && Math.abs(u.cy - SQUAD.y) <= 3);
        if (squad.length < 4) return `部隊不在那裡（${squad.length} 名）`;
        const xs = squad.map((u) => u.sx);
        const ys = squad.map((u) => u.sy);
        // From a corner of open battlefield 30 px out, to the opposite one.
        const box = { x0: Math.min(...xs) - 30, y0: Math.min(...ys) - 30, x1: Math.max(...xs) + 30, y1: Math.max(...ys) + 30 };
        const corners = [
          [box.x0, box.y0, box.x1, box.y1],
          [box.x1, box.y1, box.x0, box.y0],
          [box.x0, box.y1, box.x1, box.y0],
          [box.x1, box.y0, box.x0, box.y1],
        ];
        const pick = corners.find(([ax, ay, bx, by]) => onField(ax, ay) && onField(bx, by) && g().pickAt(ax, ay) === null);
        if (pick === undefined) return "框的角不在空地上";
        const [ax, ay, bx, by] = pick;
        s.boxed = g()
          .units()
          .filter((u) => u.owner === me && u.type !== FARMER && u.sx >= box.x0 && u.sx <= box.x1 && u.sy >= box.y0 && u.sy <= box.y1)
          .map((u) => u.id)
          .sort((a, b) => a - b);
        return { how: "drag", x: round(ax), y: round(ay), x2: round(bx), y2: round(by), hold: 600, ms: 400, end: 0 };
      },
      check: () => {
        const sel = [...g().selection().units].sort((a, b) => a - b);
        return JSON.stringify(sel) === JSON.stringify(s.boxed) ? "" : `框到 ${sel.length} 名，框裡有 ${(s.boxed as number[]).length} 名`;
      },
      ticks: null,
      secs: 10,
    },
    {
      id: "army",
      label: "全軍",
      gesture: () => tapOn(button(/^全軍 \d+$/), "全軍"),
      check: () => {
        const me = g().me();
        const soldiers = g().units().filter((u) => u.owner === me && u.type !== FARMER);
        const sel = g().selection().units;
        return sel.length > 0 && sel.length === soldiers.length ? "" : `全軍選到 ${sel.length} 名，兵有 ${soldiers.length} 名`;
      },
      ticks: null,
      secs: 10,
    },
    {
      id: "pause",
      label: "暫停",
      freeze: false,
      gesture: () => tapOn(button(/^暫停$/), "暫停"),
      check: () => {
        if (!g().header().paused) return "沒有停";
        s.frozen = g().header().tick;
        return "";
      },
      ticks: null,
      secs: 10,
    },
    {
      id: "paused-holds",
      label: "停著：時間不走",
      freeze: false,
      prepare: async () => {
        s.frozen = g().header().tick;
        await sleep(1500);
        return undefined;
      },
      gesture: () => null,
      check: () => (g().header().tick === s.frozen ? "" : `停著還在走：${String(s.frozen)} → ${g().header().tick}`),
      ticks: null,
      secs: 2,
    },
    {
      id: "resume",
      label: "繼續",
      freeze: false,
      gesture: () => tapOn(button(/^繼續$/), "繼續"),
      check: () => (!g().header().paused && g().header().tick > (s.frozen as number) ? "" : "沒有繼續走"),
      ticks: null,
      secs: 15,
    },
    {
      id: "speed",
      label: "速度：快",
      freeze: false,
      prepare: () => {
        s.speed = g().header().speed;
        return undefined;
      },
      gesture: () => tapOn(button(/^速度/), "速度"),
      check: () => (g().header().speed !== s.speed ? "" : `速度沒有變：${String(s.speed)}`),
      ticks: null,
      secs: 10,
    },
  ];
}

/** A tree of the map 8–20 cells from our main city, and a spot for a lumber camp beside it, nearer it than the main city. */
function campSpot(): { x: number; y: number; tree: { cx: number; cy: number } } | null {
  const g = hook();
  const city = ownBuilding(MAIN_CITY);
  if (city === null) return null;
  const toCity = (x: number, y: number) => Math.hypot(Math.max(city.cx - x, 0, x - (city.cx + city.size)), Math.max(city.cy - y, 0, y - (city.cy + city.size)));
  const trees = g
    .nodes()
    .filter((n) => n.kind === TREE && n.amount > 0 && toCity(n.cx + 0.5, n.cy + 0.5) >= 8 && toCity(n.cx + 0.5, n.cy + 0.5) <= 20)
    .sort((a, b) => toCity(a.cx + 0.5, a.cy + 0.5) - toCity(b.cx + 0.5, b.cy + 0.5) || a.id - b.id);
  for (const t of trees) {
    const spot = g.buildSpotNear(LUMBER_CAMP, t.cx, t.cy);
    if (spot === null || Math.hypot(spot.x + 1 - (t.cx + 0.5), spot.y + 1 - (t.cy + 0.5)) > 3.5) continue;
    if (toCity(spot.x + 1, spot.y + 1) < 6) continue;
    return { x: spot.x, y: spot.y, tree: { cx: t.cx, cy: t.cy } };
  }
  return null;
}

/** Part 2, 經濟與建造. */
function part2(): Step[] {
  const s: Record<string, unknown> = {};
  const g = () => hook();
  const camp = () => g().buildings().find((b) => b.id === s.camp) ?? null;
  return [
    ...start(),
    {
      id: "tap-villager",
      label: "點一名村民",
      prepare: () => {
        const spot = campSpot();
        if (spot === null) return "主城 8–20 格外找不到樹旁能蓋伐木場的地方";
        s.spot = spot;
        const home = g().home();
        if (home === null) return "沒有主城";
        g().select([]);
        return lookAtVillager();
      },
      gesture: () => {
        const list = tappableUnits([FARMER]);
        if (list.length === 0) return `畫面上沒有點得到的村民（${untappable([FARMER])}）`;
        const v = middleMost(list) ?? list[0];
        s.builder = v.id;
        return { how: "tap", x: v.x, y: v.y };
      },
      check: () => (JSON.stringify(g().selection().units) === JSON.stringify([s.builder]) ? "" : `選到 ${JSON.stringify(g().selection().units)}`),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "build-menu",
      label: "建造",
      gesture: () => tapOn(button(/^建造$/), "建造"),
      check: () => (button(/^伐木場/) !== null ? "" : "建造的清單沒有伐木場"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "pick-camp",
      label: "伐木場：預覽出現在畫面中間",
      // The camera three cells west of where it goes: the preview comes up in the middle, and is dragged there next.
      prepare: () => {
        const spot = s.spot as { x: number; y: number };
        g().centerOn(spot.x - 3, spot.y + 1, 1);
        return undefined;
      },
      gesture: () => {
        const c = g().centreCell();
        s.ghost = { x: Math.floor(c.x - 0.5), y: Math.floor(c.y - 0.5) };
        return tapOn(button(/^伐木場/), "伐木場");
      },
      check: () => {
        const p = g().placement();
        const at = s.ghost as { x: number; y: number };
        return p !== null && p.cellX === at.x && p.cellY === at.y ? "" : `預覽在 ${p === null ? "-" : `${p.cellX},${p.cellY}`}，畫面中間是 ${at.x},${at.y}`;
      },
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "drag-ghost",
      label: "把預覽拖到樹旁",
      gesture: () => {
        const spot = s.spot as { x: number; y: number };
        const ghost = s.ghost as { x: number; y: number };
        const a = g().cellToScreen(ghost.x + 0.5, ghost.y + 0.5);
        // The finger at the footprint's middle (2 × 2: its cell + 1, cellToScreen's + 0.5).
        const b = g().cellToScreen(spot.x + 0.5, spot.y + 0.5);
        if (!onField(a.x, a.y) || !onField(b.x, b.y)) return `拖的起點或終點不在戰場上（${describe(document.elementFromPoint(a.x, a.y))}、${describe(document.elementFromPoint(b.x, b.y))}）`;
        return { how: "drag", x: round(a.x), y: round(a.y), x2: round(b.x), y2: round(b.y), hold: 0, ms: 400, end: 150 };
      },
      check: () => {
        const p = g().placement();
        const spot = s.spot as { x: number; y: number };
        return p !== null && p.cellX === spot.x && p.cellY === spot.y && p.valid && p.phase === "confirm" ? "" : `預覽：${JSON.stringify(p)}，要 ${spot.x},${spot.y}`;
      },
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "confirm",
      label: "✓ 確定蓋在這裡",
      prepare: () => {
        s.mark = g().sent().length;
        return undefined;
      },
      gesture: () => tapOn(button(/^確定蓋在這裡$/), "確定蓋在這裡"),
      check: () => {
        const spot = s.spot as { x: number; y: number };
        const sent = sentSince(s.mark as number).some((c) => c.c === "build" && c.type === LUMBER_CAMP && c.x === spot.x && c.y === spot.y);
        const b = g().buildings().find((v) => v.owner === g().me() && v.type === LUMBER_CAMP && v.cx === spot.x && v.cy === spot.y);
        if (b !== undefined) s.camp = b.id;
        return sent && b !== undefined ? "" : `送出 build：${sent}，工地：${b !== undefined}`;
      },
      ticks: 300,
      needed: true,
    },
    {
      id: "camp-built",
      label: "伐木場蓋好",
      gesture: () => null,
      check: () => ((camp()?.progress ?? 0) >= 1000 ? "" : `蓋到 ${Math.floor((camp()?.progress ?? 0) / 10)}%`),
      ticks: 2400,
      secs: 120,
      needed: true,
    },
    {
      id: "tap-camp",
      label: "點伐木場",
      prepare: () => lookAt(s.camp as number),
      gesture: () => tapBuilding(s.camp as number, "伐木場"),
      check: () => (g().selection().building === s.camp && numberIn(".sel-info .depot-count") !== null ? "" : "沒有選到伐木場"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "depot-more",
      label: "多派 1 名村民採木",
      gesture: () => {
        // The count as the game is held, just before the tap (read while it ran, one walking in meanwhile made 4 → 5 → 4).
        s.count = numberIn(".sel-info .depot-count");
        s.mark = g().sent().length;
        return tapOn(button(/^多派 1 名村民採木$/), "多派 1 名村民採木");
      },
      check: () => {
        const n = numberIn(".sel-info .depot-count");
        // And the one sent at work there in the simulation (his order arrived): else the next step began before it, and
        // his gather landing during 少派 put the count back (1 → 1; 1.5 CPUs, 1 run in 15, 2026-12-05).
        const cmd = sentSince(s.mark as number).find((c) => c.c === "gather" || c.c === "repair") as { u: number[]; node?: number; building?: number } | undefined;
        const u = cmd === undefined ? undefined : g().units().find((v) => v.id === cmd.u[0]);
        const there = cmd !== undefined && u !== undefined && u.order === GATHER && u.target === (cmd.node ?? cmd.building);
        if (n !== null && n > (s.count as number) && there) return "";
        return `附近在採木的人數 ${String(s.count)} → ${String(n)}；${cmd === undefined ? "沒有送出 gather" : `#${String(cmd.u[0])} 現在 order ${String(u?.order)} 目標 ${String(u?.target)}（送去 ${String(cmd.node ?? cmd.building)}）`}`;
      },
      ticks: 900,
    },
    {
      id: "depot-less",
      label: "少派 1 名村民採木",
      gesture: () => {
        // As 多派: read held (1.5 CPUs, 1 run in 3: 4 → 4, one more counted there before the tap than when read).
        s.count = numberIn(".sel-info .depot-count");
        s.here = hook().depotWorkers(s.camp as number, WOOD);
        s.mark = g().sent().length;
        s.farmers = farmersNote();
        return tapOn(button(/^少派 1 名村民採木$/), "少派 1 名村民採木");
      },
      check: () => {
        const n = numberIn(".sel-info .depot-count");
        if (n !== null && n < (s.count as number)) return "";
        // The one taken counted here before and not now, and the count no higher than those counted here since can make it
        // (1.5 CPUs, 2 runs in 10: 2 → 2, #98 just trained by 自動村民 sent to the camp's trees by the ratio; 3 → 3, one
        // cutting wood already moved to a tree nearer this camp).
        const taken = ((hook().sent() as Record<string, unknown>[]).slice(s.mark as number).find((c) => c.auto !== true && Array.isArray(c.u)) as { u: number[] } | undefined)?.u[0];
        const here = hook().depotWorkers(s.camp as number, WOOD);
        const before = s.here as number[];
        const newcomers = here.filter((id) => !before.includes(id));
        if (n !== null && taken !== undefined && before.includes(taken) && !here.includes(taken) && n <= (s.count as number) - 1 + newcomers.length) return "";
        // What went out (A2: gather or repair elsewhere, and 經濟分配's eco_ratio; release when there is nowhere else), where
        // the one sent is now, and what the page said.
        const all = (hook().sent() as Record<string, unknown>[]).slice(s.mark as number);
        const orders = all.map((c) => `${String(c.c)}${c.auto === true ? "(auto)" : ""}${c.u === undefined ? "" : ` u${JSON.stringify(c.u)}`}${c.node === undefined ? "" : ` node ${String(c.node)}`}${c.building === undefined ? "" : ` building ${String(c.building)}`}${c.ratio === undefined ? "" : ` ratio ${JSON.stringify(c.ratio)}`}`);
        const sentU = (all.find((c) => c.auto !== true && Array.isArray(c.u)) as { u: number[] } | undefined)?.u[0];
        const u = sentU === undefined ? undefined : g().units().find((v) => v.id === sentU);
        const said = document.querySelector(".toast")?.textContent ?? "";
        // The panel's own last text, the frames drawn since the tap (it is written as the screen is drawn: 1.5 CPUs, 2 runs in 15,
        // the hook said 1 and the panel still 2, 4 frames in 6 s), and the page's errors.
        const shown = (document.querySelector(".sel-info .depot-count") as HTMLElement | null)?.dataset.text ?? "（沒有）";
        return `附近在採木的人數 ${String(s.count)} → ${String(n)}（面板最後寫的「${shown}」，${framesNote()}，錯誤 ${results.errors.length} ${results.errors.slice(-2).join(" / ").slice(0, 300)}）；這裡數的 之前 ${JSON.stringify(before)} 現在 ${JSON.stringify(here)}；送出 ${orders.length === 0 ? "沒有" : orders.join("、")}；${sentU === undefined ? "" : `#${sentU} 現在 order ${String(u?.order)} 目標 ${String(u?.target)} 在 ${String(u?.cx)},${String(u?.cy)}；`}訊息「${said}」；村民 之前 ${String(s.farmers)} 之後 ${farmersNote()}`;
      },
      ticks: 300,
    },
    {
      id: "tap-city",
      label: "點主城",
      prepare: () => {
        const city = ownBuilding(MAIN_CITY);
        if (city === null) return "沒有主城";
        s.city = city.id;
        return lookAt(city.id);
      },
      gesture: () => tapBuilding(s.city as number, "主城"),
      check: () => (g().selection().building === s.city ? "" : "沒有選到主城"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "train-villager",
      label: "訓練村民：練出一名",
      prepare: () => {
        s.mark = g().sent().length;
        s.farmers = ownUnits(FARMER);
        return undefined;
      },
      gesture: () => tapOn(button(/^訓練村民/), "訓練村民"),
      check: () => {
        const sent = sentSince(s.mark as number).some((c) => c.c === "train" && c.building === s.city && c.type === FARMER);
        const born = ownUnits(FARMER).some((id) => !(s.farmers as number[]).includes(id));
        return sent && born ? "" : `送出 train：${sent}，新村民：${born}`;
      },
      ticks: 1200,
      secs: 90,
    },
    {
      id: "tap-tree",
      label: "點一棵樹",
      prepare: () => {
        const spot = s.spot as { tree: { cx: number; cy: number } };
        g().select([]);
        g().centerOn(spot.tree.cx, spot.tree.cy + 1, 1);
        return undefined;
      },
      gesture: () => {
        // A tree near the middle of the screen (away from its edges and the panels), where a tap picks that tree.
        const mid = { x: innerWidth / 2, y: innerHeight / 2 - 30 };
        const trees = g()
          .nodes()
          .filter((v) => v.kind === TREE && v.amount > 0)
          .map((n) => ({ n, p: g().cellToScreen(n.cx, n.cy) }))
          .filter(({ p }) => p.y >= 70 && p.y <= innerHeight - 150 && onField(p.x, p.y))
          .sort((a, b) => Math.hypot(a.p.x - mid.x, a.p.y - mid.y) - Math.hypot(b.p.x - mid.x, b.p.y - mid.y));
        for (const { n, p } of trees) {
          const hit = g().pickIdAt(p.x, p.y);
          if (hit !== null && hit.kind === "node" && hit.id === n.id) {
            s.tree = n.id;
            return { how: "tap", x: round(p.x), y: round(p.y) };
          }
        }
        return "畫面中間沒有點得到的樹";
      },
      check: () => (g().inspected()?.id === s.tree && button(/^派 ½ 村民過來：[1-9]/) !== null ? "" : `看的是 ${JSON.stringify(g().inspected())}`),
      ticks: null,
      secs: 10,
    },
    {
      id: "dispatch-half",
      label: "派一半的人去採（½）",
      prepare: () => {
        s.mark = g().sent().length;
        return undefined;
      },
      gesture: () => tapOn(button(/^派 ½ 村民過來：[1-9]/), "派 ½ 村民過來"),
      check: () => {
        // To that tree, or (被圍住的樹, #623: trees all round it, as the app's 642) to one beside it the page chose.
        const cmd = sentSince(s.mark as number).find((c) => c.c === "gather") as { u: number[]; node: number } | undefined;
        if (cmd === undefined) return "沒有送出 gather";
        const tree = g().nodes().find((n) => n.id === s.tree);
        const sentTo = g().nodes().find((n) => n.id === cmd.node);
        if (cmd.node !== s.tree && (tree === undefined || sentTo === undefined || sentTo.kind !== TREE || Math.hypot(sentTo.cx - tree.cx, sentTo.cy - tree.cy) > 4)) return `送去 node ${cmd.node}，不是那棵樹（${String(s.tree)}）旁邊的樹`;
        // At it or one beside it (within 4 cells: the simulation's own choice when it is crowded), sent by hand.
        const near = new Set(g().nodes().filter((n) => n.kind === TREE && sentTo !== undefined && Math.hypot(n.cx - sentTo.cx, n.cy - sentTo.cy) <= 4).map((n) => n.id));
        const them = g().units().filter((u) => cmd.u.includes(u.id));
        const going = them.filter((u) => u.order === GATHER && (u.target === cmd.node || near.has(u.target)) && u.handPicked);
        return going.length === cmd.u.length ? "" : `派了 ${cmd.u.length} 名，在那棵樹附近採的 ${going.length} 名（${them.map((u) => `#${u.id} order ${u.order} 目標 ${u.target}${u.handPicked ? " 親手" : ""}`).join("、")}）`;
      },
      ticks: 300,
    },
    {
      id: "economy-open",
      label: "主城的經濟分配",
      prepare: () => lookAt(s.city as number),
      gesture: () => tapBuilding(s.city as number, "主城"),
      check: () => (g().selection().building === s.city && button(/^經濟分配$/) !== null ? "" : "主城沒有經濟分配"),
      ticks: null,
      secs: 10,
    },
    {
      id: "economy-dialog",
      label: "打開經濟分配",
      gesture: () => tapOn(button(/^經濟分配$/), "經濟分配"),
      check: () => (document.querySelector('.dialog:not([hidden])[aria-label="經濟分配"]') !== null ? "" : "經濟分配沒有打開"),
      ticks: null,
      secs: 10,
    },
    {
      id: "economy-more-food",
      label: "糧多一點",
      prepare: () => {
        s.food = numberIn('.dialog:not([hidden]) .ratio-row .ratio-value');
        return undefined;
      },
      gesture: () => tapOn(button(/^糧多一點$/), "糧多一點"),
      check: () => {
        const n = numberIn('.dialog:not([hidden]) .ratio-row .ratio-value');
        return n !== null && n > (s.food as number) ? "" : `糧 ${String(s.food)}% → ${String(n)}%`;
      },
      ticks: null,
      secs: 10,
    },
    {
      id: "economy-apply",
      label: "套用",
      prepare: () => {
        s.mark = g().sent().length;
        s.food = numberIn('.dialog:not([hidden]) .ratio-row .ratio-value');
        return undefined;
      },
      gesture: () => tapOn(button(/^套用$/), "套用"),
      check: () => {
        const cmd = sentSince(s.mark as number).find((c) => c.c === "eco_ratio") as { food: number } | undefined;
        return cmd !== undefined && cmd.food === s.food && document.querySelector('.dialog:not([hidden])[aria-label="經濟分配"]') === null ? "" : `送出：${JSON.stringify(cmd)}，糧要 ${String(s.food)}%`;
      },
      ticks: null,
      secs: 10,
    },
  ];
}

/** Part 3, 訓練與編隊. */
function part3(): Step[] {
  const s: Record<string, unknown> = {};
  const g = () => hook();
  const GROUP_1 = ".groups > button:nth-child(1)";
  const formal = () => document.documentElement.dataset.ui === "r6";
  return [
    ...start(),
    {
      id: "tap-barracks",
      label: "點兵營",
      prepare: () => {
        const b = ownBuilding(BARRACKS);
        if (b === null) return "沒有兵營";
        s.barracks = b.id;
        return lookAt(b.id);
      },
      gesture: () => tapBuilding(s.barracks as number, "兵營"),
      check: () => (g().selection().building === s.barracks ? "" : "沒有選到兵營"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "train-spearman",
      label: "訓練槍兵：練出一名",
      prepare: () => {
        s.mark = g().sent().length;
        s.spear = ownUnits(SPEARMAN);
        return undefined;
      },
      gesture: () => tapOn(button(/^訓練槍兵/), "訓練槍兵"),
      check: () => {
        const sent = sentSince(s.mark as number).some((c) => c.c === "train" && c.building === s.barracks && c.type === SPEARMAN);
        const born = ownUnits(SPEARMAN).some((id) => !(s.spear as number[]).includes(id));
        return sent && born ? "" : `送出 train：${sent}，新槍兵：${born}`;
      },
      ticks: 1500,
      secs: 90,
    },
    {
      id: "box-squad",
      label: "框選部隊",
      prepare: () => {
        g().select([]);
        g().centerOn(SQUAD.x, SQUAD.y - 1, 0.8);
        return undefined;
      },
      gesture: () => {
        const me = g().me();
        const squad = g()
          .units()
          .filter((u) => u.owner === me && (u.type === SPEARMAN || u.type === RANGED) && Math.abs(u.cx - SQUAD.x) <= 5 && Math.abs(u.cy - SQUAD.y) <= 3);
        if (squad.length < 4) return `部隊不在那裡（${squad.length} 名）`;
        const xs = squad.map((u) => u.sx);
        const ys = squad.map((u) => u.sy);
        const box = { x0: Math.min(...xs) - 30, y0: Math.min(...ys) - 30, x1: Math.max(...xs) + 30, y1: Math.max(...ys) + 30 };
        const corners = [
          [box.x0, box.y0, box.x1, box.y1],
          [box.x1, box.y1, box.x0, box.y0],
          [box.x0, box.y1, box.x1, box.y0],
          [box.x1, box.y0, box.x0, box.y1],
        ];
        const pick = corners.find(([ax, ay, bx, by]) => onField(ax, ay) && onField(bx, by) && g().pickAt(ax, ay) === null);
        if (pick === undefined) return "框的角不在空地上";
        s.boxed = g()
          .units()
          .filter((u) => u.owner === me && u.type !== FARMER && u.sx >= box.x0 && u.sx <= box.x1 && u.sy >= box.y0 && u.sy <= box.y1)
          .map((u) => u.id)
          .sort((a, b) => a - b);
        const [ax, ay, bx, by] = pick;
        return { how: "drag", x: round(ax), y: round(ay), x2: round(bx), y2: round(by), hold: 600, ms: 400, end: 0 };
      },
      check: () => (JSON.stringify([...g().selection().units].sort((a, b) => a - b)) === JSON.stringify(s.boxed) ? "" : `框到 ${g().selection().units.length} 名`),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "group-1",
      label: "點編隊 1",
      gesture: () => tapOn(document.querySelector<HTMLElement>(GROUP_1), "編隊 1"),
      check: () => (/編隊 1/.test(document.querySelector(formal() ? ".sel-bar .bar-title" : ".sel-info .sel-head")?.textContent ?? "") ? "" : "沒有換到編隊 1"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "legion-open",
      label: "打開軍團畫面",
      // 正式介面 (R24-02): the bar's 軍團畫面; open already with nobody in the group (nothing to do then).
      gesture: () => {
        if (!formal()) return null;
        const b = button(/^軍團畫面$/);
        return b?.getAttribute("aria-expanded") === "true" ? null : tapOn(b, "軍團畫面");
      },
      check: () => (button(/^改成剛才選的 \d+ 名$/) !== null ? "" : "軍團畫面沒有「改成剛才選的」"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "group-save",
      label: "改成剛才選的：存成編隊 1",
      gesture: () => tapOn(button(/^改成剛才選的 \d+ 名$/), "改成剛才選的"),
      check: () => (JSON.stringify([...(g().groups()[0] ?? [])].sort((a, b) => a - b)) === JSON.stringify(s.boxed) ? "" : `編隊 1 是 ${JSON.stringify(g().groups()[0])}`),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "deselect",
      label: "取消選取",
      gesture: () => tapOn(button(/^取消選取$/), "取消選取"),
      check: () => (g().selection().units.length === 0 ? "" : "還選著"),
      ticks: null,
      secs: 10,
    },
    {
      id: "group-select",
      label: "點編隊 1：選到這一組",
      gesture: () => tapOn(document.querySelector<HTMLElement>(GROUP_1), "編隊 1"),
      // The group as it is now: a soldier trained meanwhile joins a group short of its kind (1.5 CPUs, 2 runs in 5: 選到 11 名,
      // 編隊 1 有 10 名 as saved; the group then had 11).
      check: () => {
        const now = [...(g().groups()[0] ?? [])].sort((a, b) => a - b);
        const sel = [...g().selection().units].sort((a, b) => a - b);
        return now.length > 0 && JSON.stringify(sel) === JSON.stringify(now) ? "" : `選到 ${sel.length} 名 ${JSON.stringify(sel)}，編隊 1 現在 ${now.length} 名 ${JSON.stringify(now)}（存的時候 ${(s.boxed as number[]).length} 名）`;
      },
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "legion-again",
      label: "打開軍團畫面",
      gesture: () => {
        if (!formal()) return null;
        const b = button(/^軍團畫面$/);
        return b?.getAttribute("aria-expanded") === "true" ? null : tapOn(b, "軍團畫面");
      },
      check: () => (button(/^多要 1 名槍兵$/) !== null ? "" : "軍團畫面沒有「多要 1 名槍兵」"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "want-more",
      label: "多要槍兵：比沒編隊的槍兵多一名",
      prepare: () => {
        const grouped = g().groups().flat();
        // Those in no group are drafted first (D-050): one more than they, so that the barracks trains one.
        s.loose = ownUnits(SPEARMAN).filter((id) => !grouped.includes(id)).length;
        s.want = g().groupInfo()[0]?.want[SPEARMAN] ?? 0;
        s.spear = ownUnits(SPEARMAN);
        return undefined;
      },
      gesture: () => {
        const t = tapOn(button(/^多要 1 名槍兵$/), "多要 1 名槍兵");
        return typeof t === "string" ? t : { ...t, times: (s.loose as number) + 1, gap: 400 };
      },
      check: () => {
        const want = g().groupInfo()[0]?.want[SPEARMAN] ?? 0;
        return want === (s.want as number) + (s.loose as number) + 1 ? "" : `槍兵要 ${String(s.want)} → ${want}`;
      },
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "recruit-joins",
      label: "自動訓練練出來的槍兵補進編隊 1",
      gesture: () => null,
      check: () => {
        const ids = g().groupInfo()[0]?.ids ?? [];
        const fresh = ownUnits(SPEARMAN).find((id) => !(s.spear as number[]).includes(id) && ids.includes(id));
        return fresh !== undefined ? "" : `編隊 1 還沒有新練的槍兵（${ids.length} 名）`;
      },
      ticks: 2400,
      secs: 120,
    },
    {
      id: "more",
      label: "更多（隊形在裡面）",
      prepare: () => {
        g().select(g().groups()[0] ?? []);
        return undefined;
      },
      // 正式介面 (R24-03): 隊形 under 更多; the prototype shows it: nothing to do.
      gesture: () => {
        const more = document.querySelector<HTMLElement>(".cmds > .more-btn");
        return more === null || more.getAttribute("aria-expanded") === "true" || button(/^隊形/) !== null ? null : tapOn(more, "更多");
      },
      check: () => (button(/^隊形/) !== null ? "" : "看不到隊形"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "formation",
      label: "隊形：散開",
      gesture: () => tapOn(button(/^隊形/), "隊形"),
      check: () => {
        const sel = g().selection().units;
        const loose = g()
          .units()
          .filter((u) => sel.includes(u.id) && u.loose).length;
        return sel.length > 0 && loose === sel.length ? "" : `散開的 ${loose} 名，選著 ${sel.length} 名`;
      },
      ticks: 300,
    },
    {
      id: "tap-barracks-2",
      label: "點兵營",
      prepare: () => lookAt(s.barracks as number),
      gesture: () => tapBuilding(s.barracks as number, "兵營"),
      check: () => (g().selection().building === s.barracks ? "" : "沒有選到兵營"),
      ticks: null,
      secs: 10,
    },
    {
      id: "auto-train-off",
      label: "自動訓練：暫停",
      gesture: () => tapOn(button(/^自動訓練/), "自動訓練"),
      check: () => (button(/^自動訓練目前：暫停$/) !== null ? "" : `自動訓練：${button(/^自動訓練/)?.textContent ?? "-"}`),
      ticks: null,
      secs: 10,
    },
  ];
}

const PART_STEPS: Record<number, () => Step[]> = { 1: part1, 2: part2, 3: part3 };

/** The run, once the page is the walk page (?test=1&walk=k, main.ts). */
export async function runWalk(): Promise<void> {
  const q = new URLSearchParams(location.search);
  // The e2e scenario (plenty of everything, a squad), the opponent standing still, 60 ticks a second: once, as the page loads.
  if (q.get("scenario") !== "e2e" || q.get("ai") !== "0" || q.get("tps") === null) {
    q.set("scenario", "e2e");
    q.set("ai", "0");
    if (q.get("tps") === null) q.set("tps", "60");
    location.replace(`${location.pathname}?${q.toString()}${location.hash}`);
    return;
  }
  window.__walk = results;
  recordMachine();
  requestAnimationFrame(countFrames);
  part = Number(q.get("walk") ?? "");
  const make = PART_STEPS[part];
  if (!Number.isInteger(part) || make === undefined) {
    results.line = { error: `要 walk=k（1–${PARTS}）`, parts: PARTS, done: true, ok: false };
    put("walk", `walk ${JSON.stringify(results.line)}`);
    return;
  }
  for (let i = 0; i < 600 && document.getElementById("start-game") === null; i++) await sleep(50);
  const steps = make();
  planned = steps.length;
  setLine(null);
  for (const st of steps) {
    if (!(await runStep(st))) break;
  }
  waiting = "";
  setLine(null, true);
}
