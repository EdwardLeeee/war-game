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
  /** Said with a failure, after what is under the point (the state the check reads, as the line has no room for more). */
  why?: () => string;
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

/** The parts this page has (the first PR: 1–3, the second 4–6, the third 7; ceo 2026-12-02). */
const PARTS = 7;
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
const GARRISON = 9;
const GATE = 13;
/** Action.Garrisoned: inside, not drawn. */
const HIDDEN = 7;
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
    // This page among those opened since the app opened (the start screen, its link, location.replace: 3), and what of the
    // save's the one before left under way (ceo 2026-12-07: whether the late ones follow a page let go mid-read).
    page: window.__proto?.page,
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
  // smaller box leaves too little to measure. Lower down after them: the tutorial's card over the top of the middle (part 7).
  for (const [w, h, dy] of [
    [360, 200, -15],
    [340, 190, -15],
    [320, 180, -15],
    [300, 160, -15],
    [300, 160, 25],
    [300, 160, 45],
  ]) {
    const left = Math.round(innerWidth / 2 - w / 2);
    const top = Math.round(innerHeight / 2 - h / 2 + dy);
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
  // The button pressed and where it was: taken out or moved before the finger lifts, WebKit makes no click (a tap on ⌄
  // that came, down and up, and scrolled nothing, 1 run in 4 here; 取消進駐 on mobile's runs).
  let pressed: { el: HTMLElement; parent: Element | null; out: string[] } | null = null;
  // Taken out with what holds it and put back (the same parent after: a row moved as a whole), while the finger is down.
  const taken = (list: MutationRecord[]) => {
    const p = pressed;
    if (p === null) return;
    for (const m of list)
      for (const n of m.removedNodes)
        if (n === p.el || n.contains(p.el)) p.out.push(n === p.el ? "它" : n instanceof Element ? `${n.tagName.toLowerCase()}.${String(n.className).split(" ")[0]}` : "-");
  };
  const watch = new MutationObserver(taken);
  watch.observe(document.body, { childList: true, subtree: true });
  // What showed between a tap's finger going down and its click: iOS's WebKit takes a tap during which new content showed
  // for a hover and sends no click (press-hold.ts). Walk part 7 step 14, mobile's run 47852601297: the 5th of 5 taps on
  // 訓練槍兵 down and up, its button in place, its touchend not cancelled, no click; the 17 runs that passed had all 5.
  // Elements put in, or their hidden, class or style changed (not the pressed button's own), on the screen after; 6 at
  // most a press. Said when the click came after some (「click 前」), or when none came (「沒有 click」: 500 ms after the
  // finger lifted, or the next finger down). Taps on buttons only: a drag's or a hold's finger makes no click, and the
  // battlefield takes its taps itself (no click there, as 22 of 22 battlefield taps in the 7 parts here).
  let press: { btn: Element; seen: string[]; els: Element[]; timer: number } | null = null;
  const said = (p: { seen: string[] }) => (p.seen.length === 0 ? "畫面上沒有新出現或改變的" : `出現或變了：${p.seen.join("、")}`);
  const unclicked = () => {
    const p = press;
    press = null;
    if (p === null) return;
    window.clearTimeout(p.timer);
    if (got.length < 40) got.push(`沒有 click；按下後${said(p)}`);
  };
  const clicked = () => {
    showed(seeing.takeRecords());
    const p = press;
    press = null;
    if (p === null) return;
    window.clearTimeout(p.timer);
    if (p.seen.length > 0 && got.length < 40) got.push(`click 前${said(p)}`);
  };
  const showed = (list: MutationRecord[]) => {
    const p = press;
    if (p === null) return;
    for (const m of list) {
      const els = m.type === "childList" ? [...m.addedNodes].filter((n): n is Element => n instanceof Element) : m.target instanceof Element && !p.btn.contains(m.target) ? [m.target] : [];
      for (const e of els) {
        // Once a press: what holds it already said (a card built again: its box, not each line).
        if (p.seen.length >= 6 || p.els.some((x) => x.contains(e)) || e.getClientRects().length === 0 || getComputedStyle(e).visibility === "hidden") continue;
        p.els.push(e);
        const k = `${m.type === "childList" ? "出現" : `變了（${m.attributeName}）`}@${describe(e)}`;
        if (!p.seen.some((x) => x.startsWith(`${k}+`))) p.seen.push(`${k}+${Math.round(performance.now() - t0)}`);
      }
    }
  };
  const seeing = new MutationObserver(showed);
  const tapping = (e: Event) => {
    if (e.type === "pointerdown") {
      showed(seeing.takeRecords());
      unclicked();
      const btn = e.target instanceof Element ? e.target.closest("button") : null;
      if (btn !== null) press = { btn, seen: [], els: [], timer: 0 };
    } else if (press !== null) press.timer = window.setTimeout(unclicked, 500);
  };
  const taps = g.how === "tap" || g.how === "double";
  if (taps) {
    seeing.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "class", "style"] });
    for (const t of ["pointerdown", "pointerup"]) document.addEventListener(t, tapping, { capture: true, passive: true });
    document.addEventListener("click", clicked, { capture: true, passive: true });
  }
  const on = (e: Event) => {
    if (!(e instanceof PointerEvent)) return;
    const p = { id: e.pointerId, x: e.clientX, y: e.clientY };
    const target = e.target instanceof Element ? e.target : null;
    const b = target?.closest<HTMLElement>("button") ?? null;
    let moved = "";
    if (e.type === "pointerdown") pressed = b === null ? null : { el: b, parent: b.parentElement, out: [] };
    else if (pressed !== null) {
      taken(watch.takeRecords());
      moved = !pressed.el.isConnected ? "（按下的按鈕已拆掉）" : pressed.el.parentElement !== pressed.parent ? "（按下的按鈕被搬走）" : pressed.out.length > 0 ? `（按著時被拿下又放回 ${pressed.out.length} 次：${[...new Set(pressed.out)].join("、")}）` : "";
    }
    if (got.length < 24) got.push(`${e.type.slice(7)}@${describe(target)}(${Math.round(p.x)},${Math.round(p.y)})+${Math.round(performance.now() - t0)}${moved}`);
    if (e.type === "pointerdown") downs.push(p);
    else ups.push(p);
  };
  for (const t of ["pointerdown", "pointerup", "pointercancel"]) document.addEventListener(t, on, { capture: true, passive: true });
  // Touches as the page left them (cancelled: no click), and the click, from the start (it may come in the same task as the
  // finger lifts, before this returns).
  const touch = (e: Event) => {
    if (got.length < 30) got.push(`${e.type}${e.defaultPrevented ? "（取消了）" : ""}@${describe(e.target instanceof Element ? e.target : null)}+${Math.round(performance.now() - t0)}`);
  };
  for (const t of ["touchend", "click"]) document.addEventListener(t, touch, { passive: true });
  // next is null a moment before it comes again (a runner waiting for null after its gesture sees it).
  await sleep(250);
  setLine({ seq: ++seq, id, ...g });
  while (!complete(g, ups, downs) && performance.now() - t0 < DELIVER_MS) await sleep(30);
  for (const t of ["pointerdown", "pointerup", "pointercancel"]) document.removeEventListener(t, on, { capture: true });
  for (const t of ["touchend", "click"]) document.removeEventListener(t, touch);
  watch.disconnect();
  if (taps) {
    for (const t of ["pointerdown", "pointerup"]) document.removeEventListener(t, tapping, { capture: true });
    // The last tap's click may come after (as the steps' 「後」): watched till then, 500 ms after it lifted at most.
    window.setTimeout(() => {
      showed(seeing.takeRecords());
      unclicked();
      seeing.disconnect();
      document.removeEventListener("click", clicked, { capture: true });
    }, 600);
  }
  setLine(null);
  return { whole: complete(g, ups, downs), got };
}

// --- a step ---------------------------------------------------------------------------------------------------------

// The message strip's words as they came (one at a time, 2.2 s each: gone by the time a step fails), the last 8.
const toasts: { text: string; at: number }[] = [];
let toastSeen: Element | null = null;
function watchToasts(): void {
  const el = document.querySelector(".toast-text");
  if (el === null || el === toastSeen) return;
  toastSeen = el;
  new MutationObserver(() => {
    toasts.push({ text: el.textContent ?? "", at: performance.now() });
    if (toasts.length > 8) toasts.shift();
  }).observe(el, { childList: true, characterData: true, subtree: true });
}

/** Runs it: true to go on, false when the part stops here. */
async function runStep(st: Step): Promise<boolean> {
  watchToasts();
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
    // A tap with no click, or something shown before its click, said in the line too.
    const unclickedNotes = got.slice(4, -1).filter((n) => n.startsWith("沒有 click") || n.startsWith("click 前"));
    const came = got.length === 0 ? "" : `；收到 ${[...got.slice(0, 4), ...unclickedNotes, ...(got.length > 4 ? [got[got.length - 1]] : [])].join(" ")}`;
    const why = st.why === undefined ? "" : `；${st.why()}`;
    results.fails.push(`${stepNo} ${st.label}：${note}${there}${why}${came}`.slice(0, 900));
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
  // Let go of the game held, if it is still the page's: 回開局畫面 after a game over lets it go (main.ts endOver, #630) and
  // 重來 makes another; hook() then threw 「no game」 and the walk stopped there (part 6, step 19).
  const held = freeze ? hook() : null;
  const release = (): void => {
    if (held !== null && window.__proto?.game === held) held.resume();
  };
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
    release();
    return fail("page", `${g}（看得到的按鈕：${buttonsSeen()}）`, null, []);
  }
  let got: string[] = [];
  if (g !== null) {
    const d = await deliver(st.id, g);
    got = d.got;
    // What was selected as it came, and the mode (a tap that never selected, or one undone after: the note tells them apart).
    if (window.__proto?.ready === true) got.push(`到時選取 ${JSON.stringify(hook().selection().units.slice(0, 6))} 建築 ${String(hook().selection().building)} 看的 ${JSON.stringify(hook().inspected())} 那一點 ${JSON.stringify(hook().pickIdAt(g.x, g.y))} 模式 ${hook().mode()} 手勢 ${before}→${JSON.stringify(hook().gestures())} 鏡頭 ${hook().camera().flinging ? "滑動中" : "停"}`);
    if (!d.whole) {
      release();
      return machine(`手勢沒有到（${Math.round(DELIVER_MS / 1000)} 秒）`, g, got);
    }
  }
  release();
  const t3 = performance.now();
  // The selection panel built again in the 3 s after (its key: a building's queue, 暫停, …): its scroll back at the top, its
  // buttons new (1.5 CPUs, 4 runs in 4: ⌄'s click came, the panel was built again 22–275 ms after, 捲 0).
  const rebuilt = new MutationObserver((list) => {
    for (const m of list) if (m.removedNodes.length > 0 && got.length < 40) got.push(`重建@${(m.target as Element).className}+${Math.round(performance.now() - t3)}`);
  });
  const body0 = document.querySelector(".sel-info .sel-body");
  if (body0 !== null) rebuilt.observe(body0, { childList: true });
  setTimeout(() => rebuilt.disconnect(), 3000);
  // Clicks later still, till the step is judged (a busy page).
  const clicked = (e: Event) => {
    if (got.length < 30) got.push(`click@${describe(e.target instanceof Element ? e.target : null)}+${Math.round(performance.now() - t3)} 後`);
  };
  document.addEventListener("click", clicked, { capture: true, passive: true });
  // The check, again and again: the world's ticks, and seconds at most.
  const judge = async (): Promise<boolean> => {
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
  };
  try {
    return await judge();
  } finally {
    document.removeEventListener("click", clicked, { capture: true });
  }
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
/** 選難度 and 開始 (on the start screen as when the page opened: also after 回開局畫面 once a game ended, #630). */
function start(): Step[] {
  let old: unknown;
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
      // Not the game before, if one ended here (it goes only once its record is kept: main.ts endOver).
      prepare: () => {
        old = window.__proto?.game;
      },
      gesture: () => tapOn(document.getElementById("start-game"), "開始"),
      check: () => (window.__proto?.ready === true && window.__proto.game !== old && hook().header().scenario === 1 && hook().header().tick > 0 ? "" : "遊戲還沒開始"),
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
    ...outpostTurned(s),
  ];
}

/**
 * 哨所轉向 (R27, the user 2026-11-27: B 八方向; ceo 2026-12-07: in part 2): placed, its preview faces the ground's own way
 * (自動), 旋轉 turns it 45 degrees clockwise (轉過), ✓ builds it that way; its panel's 轉向 turns it again (已轉向).
 */
function outpostTurned(s: Record<string, unknown>): Step[] {
  const g = () => hook();
  const OUTPOST = 12;
  const facingLabel = () => document.querySelector(".place-facing b")?.textContent?.trim() ?? "";
  const outpost = () => g().buildings().find((b) => b.id === s.outpost) ?? null;
  return [
    {
      id: "outpost-build",
      label: "選村民，按建造（蓋哨所）",
      // A villager selected by the page (tapping one is step 1 here), the camera three cells west of the spot: the
      // preview comes up in the middle, and is dragged there next.
      prepare: () => {
        const home = g().home();
        const v = ownUnits(FARMER)[0];
        if (home === null || v === undefined) return home === null ? "沒有主城" : "沒有村民";
        const spot = g().buildSpotNear(OUTPOST, home.cx + 8, home.cy - 6);
        if (spot === null) return "主城旁找不到能蓋哨所的地方";
        s.outpostSpot = spot;
        g().select([v]);
        g().centerOn(spot.x - 2, spot.y + 2, 1);
        return undefined;
      },
      gesture: () => tapOn(button(/^建造$/), "建造"),
      check: () => (button(/^哨所/) !== null ? "" : "建造的清單沒有哨所"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "outpost-pick",
      label: "哨所：出現預覽",
      gesture: () => tapOn(button(/^哨所/), "哨所"),
      check: () => (g().placement() !== null ? "" : "沒有預覽"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "outpost-drag",
      label: "把預覽拖到主城旁的空地：預覽下寫「自動」",
      gesture: () => {
        const p = g().placement();
        if (p === null) return "沒有預覽";
        const spot = s.outpostSpot as { x: number; y: number };
        // The finger on the footprint (3 × 3): a cell in from its corner, there and at the spot alike.
        const a = g().cellToScreen(p.cellX + 1, p.cellY + 1);
        const b = g().cellToScreen(spot.x + 1, spot.y + 1);
        if (!onField(a.x, a.y) || !onField(b.x, b.y)) return `拖的起點或終點不在戰場上（${describe(document.elementFromPoint(a.x, a.y))}、${describe(document.elementFromPoint(b.x, b.y))}）`;
        return { how: "drag", x: round(a.x), y: round(a.y), x2: round(b.x), y2: round(b.y), hold: 0, ms: 400, end: 150 };
      },
      check: () => {
        const p = g().placement();
        const spot = s.outpostSpot as { x: number; y: number };
        const at = p !== null && p.cellX === spot.x && p.cellY === spot.y && p.valid && p.phase === "confirm";
        if (at && p.facing !== null && p.facing.auto && facingLabel() === "自動") s.ground = p.facing.ground;
        return at && p.facing?.auto === true && facingLabel() === "自動" ? "" : `預覽：${JSON.stringify(p)}，要 ${spot.x},${spot.y}；標的是「${facingLabel()}」`;
      },
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "outpost-rotate",
      label: "旋轉：轉 45°，寫「轉過」",
      gesture: () => tapOn(button(/^旋轉/, document.querySelector(".place-confirm") ?? document), "旋轉"),
      check: () => {
        const f = g().placement()?.facing ?? null;
        const want = ((s.ground as number) + 1) % 8;
        return f !== null && f.dir === want && !f.auto && facingLabel() === "轉過" ? "" : `朝向 ${JSON.stringify(f)}，要 ${want}；標的是「${facingLabel()}」`;
      },
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "outpost-confirm",
      label: "✓：哨所的工地朝那個方向",
      prepare: () => {
        s.mark = g().sent().length;
        return undefined;
      },
      gesture: () => tapOn(button(/^確定蓋在這裡$/), "確定蓋在這裡"),
      check: () => {
        const spot = s.outpostSpot as { x: number; y: number };
        const dir = ((s.ground as number) + 1) % 8;
        const sent = sentSince(s.mark as number).some((c) => c.c === "build" && c.type === OUTPOST && c.x === spot.x && c.y === spot.y && c.dir === dir);
        const b = g().buildings().find((v) => v.owner === g().me() && v.type === OUTPOST && v.cx === spot.x && v.cy === spot.y);
        if (b !== undefined) s.outpost = b.id;
        return sent && b !== undefined && b.facing === dir ? "" : `送出 build（朝 ${dir}）：${sent}，工地：${b === undefined ? "沒有" : `朝 ${b.facing}`}`;
      },
      ticks: 300,
      needed: true,
    },
    {
      id: "outpost-tap",
      label: "點哨所：面板最後是「轉向」",
      prepare: () => lookAt(s.outpost as number),
      gesture: () => tapBuilding(s.outpost as number, "哨所"),
      check: () => {
        // The row with 轉向 (堅守's, R27): its last button.
        const name = (b: Element) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim();
        const row = [...document.querySelectorAll(".sel-info .sel-garrison")].find((r) => [...r.querySelectorAll("button")].some((b) => name(b) === "轉向"));
        const last = row === undefined ? "" : name([...row.querySelectorAll("button")].at(-1) ?? row);
        return g().selection().building === s.outpost && last === "轉向" ? "" : `選到建築 ${String(g().selection().building)}，轉向那一列最後是「${last}」`;
      },
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "outpost-turn",
      label: "轉向：再轉 45°，訊息條「已轉向」",
      // 已轉向 is said as it is tapped, for a few seconds: watched from before, not read at the check alone.
      prepare: () => {
        s.mark = g().sent().length;
        s.before = outpost()?.facing ?? -1;
        s.said = false;
        const said = () => {
          if ([...document.querySelectorAll(".toast.toast-ok")].some((t) => /已轉向/.test(t.textContent ?? ""))) s.said = true;
        };
        const watch = new MutationObserver(said);
        watch.observe(document.body, { childList: true, subtree: true, characterData: true });
        setTimeout(() => watch.disconnect(), 30_000);
        return undefined;
      },
      gesture: () => tapOn(button(/^轉向/, document.querySelector(".sel-info") ?? document), "轉向"),
      check: () => {
        const dir = ((s.before as number) + 1) % 8;
        const sent = sentSince(s.mark as number).some((c) => c.c === "face" && c.building === s.outpost && c.dir === dir);
        const now = outpost()?.facing;
        return sent && s.said === true && now === dir ? "" : `送出 face（朝 ${dir}）：${sent}，已轉向：${String(s.said)}，現在朝 ${String(now)}`;
      },
      ticks: 300,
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

/** Ours of these ids still alive. */
function alive(ids: readonly number[]): number[] {
  const all = new Set(hook().units().map((u) => u.id));
  return ids.filter((id) => all.has(id));
}
/** The e2e squad by the small town, ours (sorted ids). */
function squadIds(): number[] {
  const me = hook().me();
  return hook()
    .units()
    .filter((u) => u.owner === me && (u.type === SPEARMAN || u.type === RANGED) && Math.abs(u.cx - SQUAD.x) <= 5 && Math.abs(u.cy - SQUAD.y) <= 3)
    .map((u) => u.id)
    .sort((a, b) => a - b);
}
/** Not ours, on the screen, where a tap picks that very unit. */
function tappableFoes(): { id: number; x: number; y: number; hp: number }[] {
  const g = hook();
  const me = g.me();
  return g
    .units()
    .filter((u) => u.owner !== me && onField(u.sx, u.sy))
    .filter((u) => {
      const p = g.pickIdAt(u.sx, u.sy);
      return p !== null && p.kind === "unit" && p.id === u.id;
    })
    .map((u) => ({ id: u.id, x: round(u.sx), y: round(u.sy), hp: u.hp }));
}
/** A tap on open ground at about this cell (the camera there already; `explored` false: in the fog too), or why not. */
function groundTap(cx: number, cy: number, explored = true): { gesture: Gesture; cell: { x: number; y: number } } | string {
  const g = hook();
  for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [0, 2]]) {
    const cell = g.openCellNear(cx + dx, cy + dy, explored);
    if (cell === null) continue;
    const p = g.cellToScreen(cell.x, cell.y);
    if (onField(p.x, p.y) && g.pickAt(p.x, p.y) === null) return { gesture: { how: "tap", x: round(p.x), y: round(p.y) }, cell };
  }
  return `(${cx},${cy}) 附近沒有點得到的空地`;
}
/** The average distance of these (alive) to a cell's middle. */
function meanDistance(ids: readonly number[], c: { x: number; y: number }): number {
  const list = hook()
    .units()
    .filter((u) => ids.includes(u.id));
  return list.reduce((sum, u) => sum + Math.hypot(u.fx - (c.x + 0.5), u.fy - (c.y + 0.5)), 0) / Math.max(1, list.length);
}
/** Our soldiers hiding in `building`, and those on their way in (order Garrison, not inside yet). */
function hidingIn(building: number): { inside: number; coming: number[] } {
  const g = hook();
  const me = g.me();
  const b = g.buildings().find((v) => v.id === building);
  const coming = g
    .units()
    .filter((u) => u.owner === me && u.order === GARRISON && u.target === building && u.action !== HIDDEN)
    .map((u) => u.id);
  return { inside: b?.soldiers ?? 0, coming };
}

/** The panel's body: how far it scrolled of how far it can, and where `e`, its foot and the pinned rows are (a note). */
function panelScroll(e: Element | null): string {
  const body = document.querySelector<HTMLElement>(".sel-info .sel-body");
  const box = (q: Element | null) => {
    const r = q?.getBoundingClientRect();
    return r === undefined ? "-" : `${Math.round(r.top)}–${Math.round(r.bottom)}`;
  };
  const down = document.querySelector<HTMLElement>('.sel-info [aria-label="往下捲"]');
  return `⌄ ${down === null ? "沒有" : down.hidden ? "藏著" : box(down)}，捲了 ${body?.scrollTop ?? "-"}／${body === null ? "-" : body.scrollHeight - body.clientHeight}，本體 ${box(body)}、它 ${box(e)}、腳 ${box(document.querySelector(".sel-info .sel-foot"))}、釘住 ${box(document.querySelector(".sel-info .sel-pinned"))}`;
}
/** The steps that make the squad 編隊 1 (the bar's 軍團畫面 → 改成剛才選的; the squad selected by the hook first). */
function saveSquad(s: Record<string, unknown>): Step[] {
  const g = () => hook();
  const GROUP_1 = ".groups > button:nth-child(1)";
  const formal = () => document.documentElement.dataset.ui === "r6";
  return [
    {
      id: "group-1",
      label: "選了部隊，點編隊 1",
      prepare: () => {
        const ids = squadIds();
        if (ids.length < 8) return `部隊不在那裡（${ids.length} 名）`;
        s.squad = ids;
        g().select(ids);
        g().centerOn(SQUAD.x, SQUAD.y - 1, 0.8);
        return undefined;
      },
      gesture: () => tapOn(document.querySelector<HTMLElement>(GROUP_1), "編隊 1"),
      check: () => (/編隊 1/.test(document.querySelector(formal() ? ".sel-bar .bar-title" : ".sel-info .sel-head")?.textContent ?? "") ? "" : "沒有換到編隊 1"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "legion-open",
      label: "打開軍團畫面",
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
      check: () => (JSON.stringify([...(g().groups()[0] ?? [])].sort((a, b) => a - b)) === JSON.stringify(s.squad) ? "" : `編隊 1 是 ${JSON.stringify(g().groups()[0])}`),
      ticks: null,
      secs: 10,
      needed: true,
    },
  ];
}

/**
 * Part 4, 戰鬥: 移動 by the button, 堅守, 攻擊 a militiaman of the small town (his life goes down, the squad 積極 again),
 * 全軍撤退; then by the main city 進駐, its panel's 召回 (編隊 1), ＋遠程 and 全部離開 (the user 2026-12-01, A).
 */
function part4(): Step[] {
  const s: Record<string, unknown> = {};
  const g = () => hook();
  // South-east of the squad, 7 cells from the militiaman on the town's south-east corner (the ranged see 8, shoot 6),
  // 13 from its middle (the militia stay on their walls till the town is fought).
  const SPOT = { x: 33, y: 42 };
  const squad = () => alive(s.squad as number[]);
  const stances = () => [
    ...new Set(
      g()
        .units()
        .filter((u) => squad().includes(u.id))
        .map((u) => u.stance),
    ),
  ];
  return [
    ...start(),
    ...saveSquad(s),
    {
      id: "move-button",
      label: "移動",
      prepare: () => {
        g().select(squad());
        g().centerOn(SPOT.x, SPOT.y + 3, 0.8);
        return undefined;
      },
      gesture: () => tapOn(button(/^移動/), "移動"),
      check: () => (g().mode() === "retreat" ? "" : `模式 ${g().mode()}`),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "move-there",
      label: "點地面：部隊走過去",
      gesture: () => {
        const t = groundTap(SPOT.x, SPOT.y);
        if (typeof t === "string") return t;
        s.to = t.cell;
        s.mark = g().sent().length;
        return t.gesture;
      },
      check: () => {
        const sent = sentSince(s.mark as number).some((c) => c.c === "retreat");
        const d = meanDistance(squad(), s.to as { x: number; y: number });
        return sent && d <= 2.5 ? "" : `送出 retreat：${sent}，離那一點平均 ${d.toFixed(1)} 格`;
      },
      ticks: 900,
      needed: true,
    },
    {
      id: "more",
      label: "更多（堅守在裡面）",
      prepare: () => {
        g().select(squad());
        return undefined;
      },
      gesture: () => {
        const more = document.querySelector<HTMLElement>(".cmds > .more-btn");
        return more === null || more.getAttribute("aria-expanded") === "true" || button(/^堅守/) !== null ? null : tapOn(more, "更多");
      },
      check: () => (button(/^堅守/) !== null ? "" : "看不到堅守"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "hold",
      label: "堅守",
      gesture: () => tapOn(button(/^堅守/), "堅守"),
      check: () => (JSON.stringify(stances()) === "[1]" ? "" : `姿態 ${JSON.stringify(stances())}`),
      ticks: 120,
    },
    {
      id: "attack-button",
      label: "攻擊",
      prepare: () => {
        g().select(squad());
        return undefined;
      },
      gesture: () => tapOn(button(/^攻擊/), "攻擊"),
      check: () => (g().mode() === "advance" ? "" : `模式 ${g().mode()}`),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "attack-foe",
      label: "點城牆上的民兵：他的生命變少、部隊回到積極",
      gesture: () => {
        const v = middleMost(tappableFoes());
        if (v === undefined) return "畫面上沒有點得到的敵兵";
        s.foe = v.id;
        s.foeHp = v.hp;
        s.mark = g().sent().length;
        return { how: "tap", x: v.x, y: v.y };
      },
      check: () => {
        const sent = sentSince(s.mark as number).some((c) => c.c === "attack" && c.target === s.foe);
        const foe = g()
          .units()
          .find((u) => u.id === s.foe);
        const hurt = foe === undefined || foe.hp < (s.foeHp as number);
        return sent && hurt && JSON.stringify(stances()) === "[0]" ? "" : `送出 attack：${sent}，敵兵 #${String(s.foe)} 生命 ${String(s.foeHp)} → ${foe === undefined ? "倒了" : foe.hp}，姿態 ${JSON.stringify(stances())}`;
      },
      ticks: 900,
    },
    {
      id: "retreat-all",
      label: "全軍撤退：部隊往主城走",
      prepare: () => {
        const home = g().home();
        if (home === null) return "沒有主城";
        s.home = { x: home.cx + 1, y: home.cy + 1 };
        s.from = meanDistance(squad(), s.home as { x: number; y: number });
        s.mark = g().sent().length;
        return undefined;
      },
      gesture: () => tapOn(button(/^全軍撤退$/), "全軍撤退"),
      check: () => {
        const sent = (g().sent() as Record<string, unknown>[]).slice(s.mark as number).some((c) => c.c === "retreat");
        const d = meanDistance(squad(), s.home as { x: number; y: number });
        return sent && d <= (s.from as number) - 4 ? "" : `送出 retreat：${sent}，離主城平均 ${(s.from as number).toFixed(1)} → ${d.toFixed(1)} 格`;
      },
      ticks: 600,
      needed: true,
    },
    {
      id: "enter-button",
      label: "選遠程兵，按進駐",
      prepare: async () => {
        const main = ownBuilding(MAIN_CITY);
        if (main === null) return "沒有主城";
        s.main = main.id;
        // Home first (全軍撤退 above): the ranged by the main city, the camera on it.
        const near = () =>
          g()
            .units()
            .filter((u) => squad().includes(u.id) && u.type === RANGED && Math.hypot(u.fx - (main.cx + 2), u.fy - (main.cy + 2)) <= 12);
        for (const t0 = performance.now(); near().length < alive((s.squad as number[]).filter((id) => g().units().some((u) => u.id === id && u.type === RANGED))).length && performance.now() - t0 < 60_000; ) await sleep(300);
        const ranged = near().map((u) => u.id);
        if (ranged.length === 0) return "主城旁邊沒有編隊 1 的遠程兵";
        s.ranged = ranged;
        const why = lookAt(main.id);
        g().select(ranged);
        return why;
      },
      gesture: () => tapOn(button(/^進駐/), "進駐"),
      check: () => (g().mode() === "enter" ? "" : `模式 ${g().mode()}`),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "enter-main",
      label: "點主城：遠程兵躲進去",
      gesture: () => tapBuilding(s.main as number, "主城"),
      check: () => {
        const h = hidingIn(s.main as number);
        const n = alive(s.ranged as number[]).length;
        return h.inside === n && h.coming.length === 0 ? "" : `主城裡 ${h.inside} 名、正過來 ${h.coming.length} 名，要 ${n} 名`;
      },
      ticks: 1200,
      secs: 90,
      needed: true,
    },
    {
      id: "select-main",
      label: "點主城",
      prepare: () => lookAt(s.main as number),
      gesture: () => tapBuilding(s.main as number, "主城"),
      check: () => (g().selection().building === s.main ? "" : "沒有選到主城"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "scroll-down",
      label: "往下捲（召回在下面）",
      // The main city's panel on the app's screen: the queue's line, its kept places, then the hiding line under the fold.
      gesture: () => {
        const r = button(/^編隊 1 的 \d+ 名召回$/);
        if (r !== null && typeof tapOn(r, "召回") !== "string") return null;
        return tapOn(button(/^往下捲$/), "往下捲");
      },
      check: () => {
        const r = button(/^編隊 1 的 \d+ 名召回$/);
        const t = tapOn(r, "編隊 1 的…召回");
        return typeof t === "string" ? `${t}；${panelScroll(r)}` : "";
      },
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "recall",
      label: "編隊 1 召回：都出來",
      gesture: () => tapOn(button(/^編隊 1 的 \d+ 名召回$/), "編隊 1 的…召回"),
      check: () => {
        const h = hidingIn(s.main as number);
        return h.inside === 0 && h.coming.length === 0 ? "" : `主城裡 ${h.inside} 名、正過來 ${h.coming.length} 名`;
      },
      ticks: 300,
      needed: true,
    },
    {
      id: "call-one",
      label: "＋遠程：叫 1 名躲進來",
      gesture: () => tapOn(button(/^叫 1 名遠程兵?躲進來$/), "＋遠程"),
      check: () => {
        const h = hidingIn(s.main as number);
        return h.inside + h.coming.length === 1 ? "" : `主城裡 ${h.inside} 名、正過來 ${h.coming.length} 名`;
      },
      ticks: 300,
      needed: true,
    },
    {
      id: "leave-all",
      label: "全部離開：裡面的、正過來的都不進去",
      gesture: () => tapOn(button(/^全部離開$/), "全部離開"),
      check: () => {
        const h = hidingIn(s.main as number);
        const kept = document.querySelector(".sel-info .call-waiting")?.textContent ?? "";
        return h.inside === 0 && h.coming.length === 0 && kept === "" ? "" : `主城裡 ${h.inside} 名、正過來 ${h.coming.length} 名，留的位子「${kept}」`;
      },
      ticks: 300,
    },
  ];
}

/** The open 攻下…！ dialog (搶還是治理), or null. */
function choiceDialog(): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>("[role=dialog]")].find((d) => visible(d) && /攻下/.test(d.getAttribute("aria-label") ?? d.textContent ?? "")) ?? null;
}
/** The number the dialog's 留守 shows. */
function keepShown(): number | null {
  const n = Number(choiceDialog()?.querySelector('[aria-label^="留守幾名"]')?.textContent ?? "");
  return Number.isFinite(n) && choiceDialog() !== null ? n : null;
}

/**
 * Part 5, 城鎮: 攻擊 on the small town's gate (its life goes down, then it breaks), the town taken (攻下小鎮！), 留守 + and −,
 * 治理 (repairing, one stays), 全軍 and 移動 away: the town stays ours, no revolt counting down.
 */
function part5(): Step[] {
  const s: Record<string, unknown> = {};
  const g = () => hook();
  const squad = () => alive(s.squad as number[]);
  const town = () => g().towns().find((t) => t.id === s.town);
  const gateHp = () => g().buildings().find((b) => b.id === s.gate)?.hp;
  return [
    ...start(),
    {
      id: "attack-button",
      label: "選部隊，按攻擊",
      prepare: () => {
        const ids = squadIds();
        if (ids.length < 8) return `部隊不在那裡（${ids.length} 名）`;
        s.squad = ids;
        // The small town nearest the squad and its gate nearest it, in sight (assault.spec.ts's scene).
        const mid = { x: SQUAD.x, y: SQUAD.y };
        const t = g()
          .towns()
          .filter((v) => v.size === 0)
          .sort((a, b) => Math.hypot(a.cx - mid.x, a.cy - mid.y) - Math.hypot(b.cx - mid.x, b.cy - mid.y) || a.id - b.id)[0];
        if (t === undefined) return "地圖上沒有小鎮";
        s.town = t.id;
        const gate = g()
          .buildings()
          .filter((b) => b.type === GATE && Math.hypot(b.cx - t.cx, b.cy - t.cy) <= t.radius + 1)
          .sort((a, b) => Math.hypot(a.cx - mid.x, a.cy - mid.y) - Math.hypot(b.cx - mid.x, b.cy - mid.y) || a.id - b.id)[0];
        if (gate === undefined) return "看不到那座小鎮的城門";
        s.gate = gate.id;
        g().select(ids);
        g().centerOn(gate.cx, gate.cy + 2, 1);
        return undefined;
      },
      gesture: () => tapOn(button(/^攻擊/), "攻擊"),
      check: () => (g().mode() === "advance" ? "" : `模式 ${g().mode()}`),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "attack-gate",
      label: "點城門：城門生命變少",
      gesture: () => {
        s.gateHp = gateHp();
        s.mark = g().sent().length;
        return tapBuilding(s.gate as number, "城門");
      },
      check: () => {
        const sent = sentSince(s.mark as number).some((c) => c.c === "attack" && c.target === s.gate);
        const hp = gateHp();
        return sent && (hp === undefined || hp < (s.gateHp as number)) ? "" : `送出 attack：${sent}，城門生命 ${String(s.gateHp)} → ${String(hp)}`;
      },
      ticks: 1800,
      needed: true,
    },
    {
      id: "gate-broken",
      label: "破門",
      gesture: () => null,
      check: () => (gateHp() === undefined ? "" : `城門生命 ${String(gateHp())}`),
      ticks: 7200,
      secs: 240,
      needed: true,
    },
    {
      id: "taken",
      label: "攻下小鎮：問搶還是治理",
      gesture: () => null,
      check: () => (choiceDialog() !== null ? "" : `小鎮 ${JSON.stringify(town())}`),
      ticks: 7200,
      secs: 240,
      needed: true,
    },
    {
      id: "keep-more",
      label: "留守 +",
      prepare: () => {
        s.keep = keepShown();
        return s.keep === null ? "看不到留守幾名" : undefined;
      },
      gesture: () => tapOn(button(/^多留守 1 名/, choiceDialog() ?? document), "多留守 1 名"),
      check: () => (keepShown() === (s.keep as number) + 1 ? "" : `留守 ${String(s.keep)} → ${String(keepShown())}`),
      ticks: null,
      secs: 10,
    },
    {
      id: "keep-less",
      label: "留守 −",
      prepare: () => {
        s.keep = keepShown();
        return s.keep === null ? "看不到留守幾名" : undefined;
      },
      gesture: () => tapOn(button(/^少留守 1 名/, choiceDialog() ?? document), "少留守 1 名"),
      check: () => (keepShown() === Math.max(0, (s.keep as number) - 1) ? "" : `留守 ${String(s.keep)} → ${String(keepShown())}`),
      ticks: null,
      secs: 10,
    },
    {
      id: "govern",
      label: "治理：修繕中，留一名守城",
      prepare: () => {
        s.mark = g().sent().length;
        return undefined;
      },
      gesture: () => tapOn(button(/^治理/, choiceDialog() ?? document), "治理"),
      check: () => {
        const sent = sentSince(s.mark as number).some((c) => c.c === "town_choice" && c.town === s.town && c.choice === 1);
        const t = town();
        return sent && t?.state === 3 && t.owner === g().me() && t.garrison >= 1 ? "" : `送出 town_choice：${sent}，小鎮 ${JSON.stringify(t)}`;
      },
      ticks: 1800,
      needed: true,
    },
    {
      id: "army",
      label: "全軍：選到部隊，不含留守的",
      prepare: () => {
        g().select([]);
        return undefined;
      },
      gesture: () => tapOn(button(/^全軍 \d+$/), "全軍"),
      check: () => {
        const sel = g().selection().units;
        const kept = g().garrison(s.town as number);
        const ok = sel.length > 0 && !sel.some((id) => kept.includes(id)) && squad().every((id) => sel.includes(id) || kept.includes(id));
        s.marching = sel;
        return ok ? "" : `選到 ${JSON.stringify(sel)}，留守 ${JSON.stringify(kept)}，部隊 ${JSON.stringify(squad())}`;
      },
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "move-button",
      label: "移動",
      prepare: () => {
        g().centerOn(SQUAD.x, SQUAD.y + 3, 0.8);
        return undefined;
      },
      gesture: () => tapOn(button(/^移動/), "移動"),
      check: () => (g().mode() === "retreat" ? "" : `模式 ${g().mode()}`),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "leave",
      label: "點城外的地面：部隊都出城，小鎮還是我們的、沒有叛離",
      gesture: () => {
        const t = groundTap(SQUAD.x, SQUAD.y);
        if (typeof t === "string") return t;
        s.mark = g().sent().length;
        return t.gesture;
      },
      check: () => {
        const t = town();
        if (t === undefined) return "小鎮不在了";
        const marching = alive(s.marching as number[]);
        const out = g()
          .units()
          .filter((u) => marching.includes(u.id) && Math.hypot(u.fx - (t.cx + 0.5), u.fy - (t.cy + 0.5)) <= t.radius)
          .map((u) => u.id);
        const sent = sentSince(s.mark as number).some((c) => c.c === "retreat");
        return sent && out.length === 0 && t.owner === g().me() && t.garrison >= t.garrisonNeeded && t.revoltTimer === 0 ? "" : `送出 retreat：${sent}，還在城裡 ${JSON.stringify(out)}，小鎮 ${JSON.stringify(t)}`;
      },
      ticks: 1800,
    },
  ];
}

/** The result screen (局後統計) open, or null. */
function resultPage(): HTMLElement | null {
  return [...document.querySelectorAll<HTMLElement>(".dialog.result, [role=dialog]")].find((d) => visible(d) && /勝利|失敗|平手/.test(d.getAttribute("aria-label") ?? "")) ?? null;
}

/**
 * Part 6, 攻城和打主城: 砲坊 (the 弓兵場 it needs built first by the page, as a player would have), 攻擊 on the enemy's main
 * city with two 攻城砲 till it falls: 勝利 (局後統計, a tab, 回開局畫面); then a new game, 投降: 失敗, 重來 (ceo 2026-12-02: the
 * victory screen on the real simulation had no test). No rule or main city changed for it (ceo: ask first).
 */
function part6(): Step[] {
  const s: Record<string, unknown> = {};
  const g = () => hook();
  const RANGE_HALL = 7;
  const SIEGE_WORKS = 14;
  const SIEGE = 6;
  // Round the big town in the middle (walls 39–57 both ways) and the small one by the south-east corner (74–88): south of
  // the first, then north to 9–10 cells south of the enemy's main city (76–79, 14–17): it shoots 9, a siege engine 10 and
  // sees 10 (rules(): units[6], arrows.mainCity).
  const VIA = { x: 70, y: 58 };
  // In their sight (10) of the city's south side with room to spare (at (75,26) one run in two saw it, one did not).
  const NEAR = { x: 76, y: 24 };
  const works = () => g().buildings().find((b) => b.id === s.works) ?? null;
  const siege = () => alive(s.siege as number[]);
  const foeCity = () => g().buildings().find((b) => b.type === MAIN_CITY && b.owner === 1 - g().me()) ?? null;
  // The first leg by 移動 then the ground; the second by the ground alone (D-094: a tap on the ground is 移動): they may
  // still be 移動中 where the first ended, the bar's 移動 then 取消移動.
  const go = (id: string, label: string, to: { x: number; y: number }, ticks: number, secs: number, byButton: boolean): Step[] => [
    {
      id: `${id}-button`,
      label: byButton ? "選攻城砲，按移動" : "選攻城砲",
      prepare: () => {
        if (siege().length === 0) return "攻城砲都不在了";
        g().select(siege());
        g().centerOn(to.x, to.y + 3, 0.8);
        return undefined;
      },
      gesture: () => (byButton ? tapOn(button(/^移動/), "移動") : null),
      check: () => (!byButton || g().mode() === "retreat" ? "" : `模式 ${g().mode()}`),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id,
      label,
      gesture: () => {
        // Across the map: not seen yet (a move into the fog, as main-flow.spec.ts's into the town).
        const t = groundTap(to.x, to.y, false);
        if (typeof t === "string") return t;
        s.to = t.cell;
        s.mark = g().sent().length;
        return t.gesture;
      },
      check: () => {
        const sent = sentSince(s.mark as number).some((c) => c.c === "retreat");
        const d = meanDistance(siege(), s.to as { x: number; y: number });
        const see = to !== NEAR || foeCity() !== null;
        return sent && d <= 2.5 && see ? "" : `送出 retreat：${sent}，離那一點平均 ${d.toFixed(1)} 格（${siege().length} 台）${see ? "" : "，看不到敵方主城"}`;
      },
      ticks,
      secs,
      needed: true,
    },
  ];
  return [
    ...start(),
    {
      id: "range-built",
      label: "（測試頁派村民蓋的）弓兵場蓋好：砲坊要先有它",
      prepare: () => {
        const home = g().home();
        if (home === null) return "沒有主城";
        const spot = g().buildSpotNear(RANGE_HALL, home.cx + 8, home.cy - 4);
        if (spot === null) return "主城旁找不到能蓋弓兵場的地方";
        const farmers = ownUnits(FARMER).slice(0, 4);
        if (farmers.length === 0) return "沒有村民";
        s.builders = farmers;
        g().send({ c: "build", u: farmers, type: RANGE_HALL, x: spot.x, y: spot.y });
        return undefined;
      },
      gesture: () => null,
      check: () => {
        const b = g()
          .buildings()
          .find((v) => v.owner === g().me() && v.type === RANGE_HALL);
        return (b?.progress ?? 0) >= 1000 ? "" : `弓兵場蓋到 ${Math.floor((b?.progress ?? 0) / 10)}%`;
      },
      ticks: 2400,
      secs: 120,
      needed: true,
    },
    {
      id: "build-menu",
      label: "選了村民，按建造",
      prepare: () => {
        const home = g().home();
        if (home === null) return "沒有主城";
        const spot = g().buildSpotNear(SIEGE_WORKS, home.cx + 8, home.cy + 1);
        if (spot === null) return "主城旁找不到能蓋砲坊的地方";
        s.spot = spot;
        g().select(alive(s.builders as number[]));
        g().centerOn(spot.x + 1, spot.y + 3, 1);
        return undefined;
      },
      gesture: () => tapOn(button(/^建造$/), "建造"),
      check: () => (button(/^砲坊/) !== null ? "" : "建造的清單沒有砲坊"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "pick-works",
      label: "砲坊：出現預覽",
      gesture: () => tapOn(button(/^砲坊/), "砲坊"),
      check: () => (g().placement() !== null ? "" : "沒有預覽"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "place-works",
      label: "點空地：預覽到那裡、能蓋",
      gesture: () => {
        const spot = s.spot as { x: number; y: number };
        // 3 × 3: the finger on its middle cell.
        const p = g().cellToScreen(spot.x + 1, spot.y + 1);
        if (!onField(p.x, p.y)) return `那一格不在戰場上（${describe(document.elementFromPoint(p.x, p.y))}）`;
        return { how: "tap", x: round(p.x), y: round(p.y) };
      },
      check: () => {
        const p = g().placement();
        return p !== null && p.valid ? "" : `預覽：${JSON.stringify(p)}`;
      },
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "confirm-works",
      label: "✓：砲坊的工地",
      prepare: () => {
        s.mark = g().sent().length;
        const p = g().placement();
        s.at = p === null ? null : { x: p.cellX, y: p.cellY };
        return undefined;
      },
      gesture: () => tapOn(button(/^確定蓋在這裡$/), "確定蓋在這裡"),
      check: () => {
        const at = s.at as { x: number; y: number } | null;
        const sent = sentSince(s.mark as number).some((c) => c.c === "build" && c.type === SIEGE_WORKS);
        const b = g()
          .buildings()
          .find((v) => v.owner === g().me() && v.type === SIEGE_WORKS && (at === null || (v.cx === at.x && v.cy === at.y)));
        if (b !== undefined) s.works = b.id;
        return sent && b !== undefined ? "" : `送出 build：${sent}，工地：${b !== undefined}`;
      },
      ticks: 300,
      needed: true,
    },
    {
      id: "works-built",
      label: "砲坊蓋好",
      gesture: () => null,
      check: () => ((works()?.progress ?? 0) >= 1000 ? "" : `蓋到 ${Math.floor((works()?.progress ?? 0) / 10)}%`),
      ticks: 3000,
      secs: 120,
      needed: true,
    },
    {
      id: "tap-works",
      label: "點砲坊",
      prepare: () => lookAt(s.works as number),
      gesture: () => tapBuilding(s.works as number, "砲坊"),
      check: () => (g().selection().building === s.works ? "" : "沒有選到砲坊"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "train-siege",
      label: "訓練攻城砲兩次：練出兩台",
      prepare: () => {
        s.before = ownUnits(SIEGE);
        s.mark = g().sent().length;
        return undefined;
      },
      gesture: () => {
        const t = tapOn(button(/^訓練攻城砲/), "訓練攻城砲");
        return typeof t === "string" ? t : { ...t, times: 2, gap: 400 };
      },
      check: () => {
        const fresh = ownUnits(SIEGE).filter((id) => !(s.before as number[]).includes(id));
        s.siege = fresh;
        const sent = sentSince(s.mark as number).filter((c) => c.c === "train" && c.type === SIEGE).length;
        return fresh.length >= 2 ? "" : `送出 train ${sent} 次，練出 ${fresh.length} 台`;
      },
      ticks: 2400,
      secs: 120,
      needed: true,
    },
    ...go("move-via", "點大城東南邊的地面：攻城砲繞過去", VIA, 4800, 180, true),
    ...go("move-near", "直接點敵方主城南邊的地面：攻城砲走到看得到它", NEAR, 3600, 150, false),
    {
      id: "attack-button",
      label: "按攻擊",
      prepare: () => {
        const c = foeCity();
        if (c === null) return "看不到敵方主城";
        s.city = c.id;
        g().select(siege());
        g().centerOn(c.cx + 1.5, c.cy + 5, 0.8);
        return undefined;
      },
      gesture: () => tapOn(button(/^攻擊/), "攻擊"),
      check: () => (g().mode() === "advance" ? "" : `模式 ${g().mode()}`),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "attack-city",
      label: "點敵方主城：生命變少",
      gesture: () => {
        s.cityHp = foeCity()?.hp;
        s.mark = g().sent().length;
        return tapBuilding(s.city as number, "敵方主城");
      },
      check: () => {
        const sent = sentSince(s.mark as number).some((c) => c.c === "attack" && c.target === s.city);
        const hp = foeCity()?.hp;
        return sent && (hp === undefined || hp < (s.cityHp as number)) ? "" : `送出 attack：${sent}，主城生命 ${String(s.cityHp)} → ${String(hp)}`;
      },
      ticks: 1800,
      needed: true,
    },
    {
      id: "won",
      label: "敵方主城被摧毀：勝利畫面",
      gesture: () => null,
      check: () => {
        const r = resultPage();
        return r !== null && /勝利/.test(r.getAttribute("aria-label") ?? "") ? "" : `${r === null ? "沒有結果畫面" : `結果「${r.getAttribute("aria-label") ?? ""}」`}，敵方主城生命 ${String(foeCity()?.hp)}`;
      },
      ticks: 3600,
      secs: 150,
      needed: true,
    },
    {
      id: "stats-tab",
      label: "局後統計：點「戰鬥」分頁",
      gesture: () => tapOn(button(/^戰鬥$/, resultPage() ?? document), "戰鬥"),
      check: () => (button(/^戰鬥$/, resultPage() ?? document)?.getAttribute("aria-selected") === "true" ? "" : "「戰鬥」分頁沒有選上"),
      ticks: null,
      secs: 10,
    },
    {
      id: "to-start",
      label: "回開局畫面：和剛開頁面時一樣，大按鈕是開始",
      gesture: () => tapOn(button(/^回開局畫面$/, resultPage() ?? document), "回開局畫面"),
      // The ended game is not offered again (ceo 2026-12-06, #630): no 繼續這局, no 重來.
      check: () => {
        const b = document.getElementById("start-game");
        const again = document.getElementById("restart-game");
        return b !== null && visible(b) && resultPage() === null && b.textContent === "開始" && (again === null || !visible(again)) ? "" : `${b !== null && visible(b) ? `開局畫面的大按鈕「${b.textContent ?? ""}」${again !== null && visible(again) ? "，有重來" : ""}` : "沒有回到開局畫面"}`;
      },
      ticks: null,
      secs: 20,
      needed: true,
    },
    ...start(),
    {
      id: "menu",
      label: "選單",
      gesture: () => tapOn(button(/^選單$/), "選單"),
      check: () => (button(/^投降$/) !== null ? "" : "選單裡沒有投降"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "surrender",
      label: "投降",
      gesture: () => tapOn(button(/^投降$/), "投降"),
      check: () => (/確定投降/.test(document.querySelector<HTMLElement>("[role=dialog]:not([hidden])")?.getAttribute("aria-label") ?? "") ? "" : "沒有問確定投降"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "surrender-sure",
      label: "確定投降：失敗畫面",
      gesture: () => tapOn(button(/^投降$/), "投降"),
      check: () => {
        const r = resultPage();
        return r !== null && /失敗/.test(r.getAttribute("aria-label") ?? "") && /投降/.test(r.textContent ?? "") ? "" : `${r === null ? "沒有結果畫面" : `結果「${r.getAttribute("aria-label") ?? ""}」`}`;
      },
      ticks: null,
      secs: 20,
      needed: true,
    },
    {
      id: "restart",
      label: "重來：開新的一局",
      // Another game: the page's hook made again (main.ts newGame). Not by its tick: read before 重來 it was 5 once (why,
      // not verified), and a new game's is below that only a moment.
      prepare: () => {
        s.oldGame = window.__proto?.game;
        return undefined;
      },
      gesture: () => tapOn(button(/^重來$/, resultPage() ?? document), "重來"),
      check: () => (resultPage() === null && window.__proto?.ready === true && window.__proto.game !== undefined && window.__proto.game !== s.oldGame && hook().header().tick > 0 ? "" : `結果畫面 ${resultPage() !== null}，${window.__proto?.game === s.oldGame ? "同一局" : "新的一局"}，tick ${window.__proto?.ready === true ? hook().header().tick : "-"}`),
      ticks: null,
      secs: 60,
    },
  ];
}

// --- part 7: 新手教學 ------------------------------------------------------------------------------------------------

type TutorState = NonNullable<ReturnType<NonNullable<Window["__proto"]>["tutorial"]>>;
/** Where the tutorial is (its step, phase and frame), or null when none runs. */
const tut = (): TutorState | null => window.__proto?.tutorial() ?? null;
/** The card's 帶我去看: its target off the screen. */
const goSee = (): HTMLElement | null => button(/^帶我去看$/, document.querySelector(".tut-card") ?? document);
/** Ticked on the card's list (step 1: 拖動畫面, 兩指縮放). */
const ticked = (what: string) => [...document.querySelectorAll(".tut-card .tut-list .ok")].some((e) => (e.textContent ?? "").trim() === what);
/** The tutorial at this phase, the step not done yet, and a frame or 帶我去看 on the card: what the next step touches is up. */
function atPhase(id: string): string {
  const t = tut();
  if (t === null) return "沒有教學";
  if (t.phase !== id || t.done) return `教學在 ${t.phase}${t.done ? "（做得好，等下一步）" : ""}，要 ${id}`;
  return t.target !== null || goSee() !== null ? "" : `教學在 ${id}，還沒有框，也沒有帶我去看`;
}
/** What is at the middle of the tutorial's frame (null: no frame). */
function framed(): Element | null {
  const b = tut()?.target?.box;
  return b == null ? null : document.elementFromPoint(b.x + b.w / 2, b.y + b.h / 2);
}
/** On a 進駐 tag: they take no pointer events (the battlefield's tap finds the tag by its place: enter-layer.ts). */
function onTag(x: number, y: number): boolean {
  return [...document.querySelectorAll(".enter-tag:not(.off), .enter-chip")].some((e) => {
    const r = e.getBoundingClientRect();
    return visible(e) && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  });
}
/** The middle of the tutorial's frame on a 進駐 tag. */
function framedTag(): boolean {
  const b = tut()?.target?.box;
  return b != null && onTag(b.x + b.w / 2, b.y + b.h / 2);
}
let lastFrame = "";
/**
 * A tap in the middle of what the tutorial frames, as a player does what the card says; `inside`: what must be there (a
 * selector, or a test of the point). Only once the frame is where it was at the look before (the camera may still be
 * going there: 帶我去看, a phase's focus).
 */
function tapFramed(what: string, inside: string | ((x: number, y: number) => boolean)): Gesture | string {
  const b = tut()?.target?.box;
  if (b == null) return goSee() !== null ? `「${what}」不在畫面上（卡片上有帶我去看）` : `教學沒有框住「${what}」`;
  const at = [b.x, b.y, b.w, b.h].map((n) => Math.round(n)).join(",");
  if (at !== lastFrame) {
    lastFrame = at;
    return `框還在動（${what}）`;
  }
  const x = b.x + b.w / 2;
  const y = b.y + b.h / 2;
  if (!inSafe(x, y)) return `框住的「${what}」在安全區外（${round(x)},${round(y)}）`;
  const el = document.elementFromPoint(x, y);
  if (typeof inside === "string" ? el?.closest(inside) == null : !inside(x, y)) return `框的中間不是「${what}」，是 ${describe(el)}`;
  return { how: "tap", x: round(x), y: round(y) };
}

/**
 * Part 7, 新手教學 (R25, D-151): its nine steps done as the card says, each tap in its frame: 看地圖 (drag, pinch, the
 * minimap), 採集, 蓋兵營, 練兵, 選兵和移動 (a box), 編軍團, 守家, 打城鎮 (治理, 進駐), 打下對手主城; then 開始第一局. As a
 * player has it: the tutorial's own map, the computer on (no ai=0), 100 ticks a second (as tutorial.spec.ts).
 */
function part7(): Step[] {
  const s: Record<string, unknown> = {};
  const g = () => hook();
  const SIEGE_WORKS = 14;
  const own = (type: number) => g().buildings().find((b) => b.owner === g().me() && b.type === type) ?? null;
  const phaseNote = () => {
    const t = tut();
    return t === null ? "沒有教學" : `教學在 ${t.phase}${t.done ? "（做得好）" : ""}${t.finished ? "（完成）" : ""}`;
  };
  // A tap where the tutorial frames, judged by what comes after it.
  const tap = (id: string, label: string, what: string, inside: string | ((x: number, y: number) => boolean), check: () => string, ticks: number | null, secs: number, more: Partial<Step> = {}): Step => ({
    id,
    label,
    gesture: () => tapFramed(what, inside),
    check,
    ticks,
    secs,
    needed: true,
    ...more,
  });
  // Tapped only when the tutorial frames it (全軍 while nobody is selected, 編隊 1 …); else nothing to do.
  const ifFramed = (id: string, label: string, what: string, inside: string, check: () => string): Step => ({
    id,
    label,
    gesture: () => (framed()?.closest(inside) != null ? tapFramed(what, inside) : null),
    check,
    ticks: null,
    secs: 20,
    needed: true,
  });
  const notArmy = () => (framed()?.closest(".army-btn") == null && (tut()?.target != null || goSee() !== null) ? "" : `${phaseNote()}，框在 ${describe(framed())}`);
  // 帶我去看 while the target is off the screen: the camera there, the frame on it.
  const seeIt = (id: string, what: string): Step => ({
    id,
    label: `帶我去看${what}（不在畫面上時）`,
    gesture: () => (tut()?.target == null && goSee() !== null ? tapOn(goSee(), "帶我去看") : null),
    check: () => (tut()?.target != null ? "" : `${what}沒有框（${goSee() !== null ? "還有帶我去看" : "也沒有帶我去看"}）`),
    ticks: null,
    secs: 20,
    needed: true,
  });
  const at = (...ids: string[]) => () => (ids.includes(tut()?.phase ?? "") ? "" : `${phaseNote()}，要 ${ids.join(" 或 ")}`);
  // The trains sent and what the simulation said to them, the barracks' queue, the spearmen, food and wood, the
  // population and its room, the message on the strip.
  const trainNote = () => {
    const sent = (g().sent() as { c: string; seq: number }[]).filter((c) => c.c === "train");
    const seqs = new Set(sent.map((c) => c.seq));
    const refused = g().rejections().filter((r) => seqs.has(r.seq));
    const b = own(BARRACKS);
    const r = g().resources();
    const p = g().pop();
    const spear = g().units().filter((u) => u.owner === g().me() && u.type === SPEARMAN).length;
    const now = performance.now();
    const said = toasts.filter((t) => now - t.at < 30_000).map((t) => `「${t.text}」${((now - t.at) / 1000).toFixed(1)} 秒前`);
    return `訓練送出 ${sent.length} 次${refused.length === 0 ? "，沒有被拒" : `，被拒 ${refused.map((x) => `#${x.seq} ${x.why}@${x.tick}`).join("、")}`}；兵營佇列 ${b === null ? "-" : b.queue}；槍兵 ${spear}；糧 ${r.food} 木 ${r.wood}；人口 ${p.n}/${p.cap}；30 秒內的訊息 ${said.length === 0 ? "沒有" : said.join(" ")}`;
  };
  // The waits' ticks: twice the most of 5 runs here (4 at full speed, 1 at 1.5 CPUs with the 7 parts at once, 2026-12-06).
  return [
    {
      id: "tutorial",
      label: "新手教學：教學的地圖，第 1 步看地圖",
      gesture: () => tapOn(document.getElementById("tutorial-start"), "新手教學"),
      // Its frame only once dragged and pinched (the whole battlefield is the lesson till then).
      check: () => (window.__proto?.ready === true && window.__proto.screen === "battle" && tut()?.phase === "1" && tut()?.done === false ? "" : `教學還沒開始（${phaseNote()}）`),
      ticks: null,
      secs: 90,
      needed: true,
    },
    // 1 看地圖: the list ticks each.
    {
      id: "tut-drag",
      label: "1 看地圖：拖動畫面",
      gesture: () => {
        const c = g().centreCell();
        const a = g().cellToScreen(Math.floor(c.x), Math.floor(c.y));
        const b = { x: a.x - 200, y: a.y - 40 };
        if (!onField(a.x, a.y) || !onField(b.x, b.y)) return `拖的起點或終點不在戰場上（${describe(document.elementFromPoint(a.x, a.y))}、${describe(document.elementFromPoint(b.x, b.y))}）`;
        return { how: "drag", x: round(a.x), y: round(a.y), x2: round(b.x), y2: round(b.y), hold: 0, ms: 400, end: 250 };
      },
      check: () => (ticked("拖動畫面") ? "" : "清單的「拖動畫面」沒有打勾"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    {
      id: "tut-pinch",
      label: "兩指縮放",
      prepare: () => (pinchBox() === null ? "畫面中間找不到沒有介面的地方放捏合的框" : undefined),
      gesture: () => {
        const r = pinchBox();
        return r === null ? "沒有捏合的框" : { how: "pinch", x: round(r.x + r.width / 2), y: round(r.y + r.height / 2), scale: 2, ms: 600, el: "walk-pinch" };
      },
      check: () => (ticked("兩指縮放") ? "" : "清單的「兩指縮放」沒有打勾"),
      ticks: null,
      secs: 10,
      needed: true,
    },
    tap("tut-map", "按地圖", "地圖", ".map-btn", () => (document.querySelector(".minimap.closed") === null && framed()?.closest(".minimap") != null ? "" : `小地圖${document.querySelector(".minimap.closed") === null ? "開了，框在 " + describe(framed()) : "沒有打開"}`), null, 10),
    tap("tut-minimap", "點小地圖：畫面跳過去，第 2 步採集", "小地圖", ".minimap", () => atPhase("2a"), null, 20),
    // 2 採集.
    tap("tut-villager", "2 採集：點框住的村民", "村民", "#stage", () => atPhase("2b"), null, 20),
    tap("tut-tree", "點框住的樹：村民去砍，第 3 步蓋兵營", "樹", "#stage", () => atPhase("3a"), null, 20),
    // 3 蓋兵營: the camera by the main city first, so that the preview comes up there and the spot is on the screen.
    tap("tut-build", "3 蓋兵營：建造", "建造", ".cmds", () => atPhase("3b"), null, 20),
    tap("tut-barracks", "兵營：出現預覽", "兵營", ".cmds", () => (tut()?.phase === "3c" && g().placement() !== null ? "" : `${phaseNote()}，預覽 ${JSON.stringify(g().placement())}`), null, 20, {
      prepare: () => {
        const home = g().home();
        if (home === null) return "沒有主城";
        g().centerOn(home.cx + 4, home.cy + 4, 1.1);
        const spot = g().buildSpotNear(BARRACKS, home.cx + 6, home.cy + 4);
        if (spot === null) return "主城旁找不到能蓋兵營的地方";
        s.spot = spot;
        return undefined;
      },
    }),
    {
      id: "tut-drag-ghost",
      label: "把預覽拖到主城旁的空地",
      gesture: () => {
        const p = g().placement();
        if (p === null) return "沒有預覽";
        const spot = s.spot as { x: number; y: number };
        const a = g().cellToScreen(p.cellX + 1, p.cellY + 1);
        const b = g().cellToScreen(spot.x + 1, spot.y + 1);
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
    tap("tut-confirm", "✓：兵營的工地", "✓", ".place-ok", () => (own(BARRACKS) !== null && at("3d")() === "" ? "" : `工地 ${own(BARRACKS) !== null}，${phaseNote()}`), 300, 20),
    { id: "tut-built", label: "兵營蓋好：第 4 步練兵", gesture: () => null, check: () => atPhase("4a"), ticks: 2400, secs: 120, needed: true },
    // 4 練兵.
    tap("tut-tap-barracks", "4 練兵：點兵營", "兵營", "#stage", () => (g().selection().building === own(BARRACKS)?.id && framed()?.closest(".cmds") != null ? "" : `選到建築 ${String(g().selection().building)}，框在 ${describe(framed())}`), null, 10),
    tap("tut-train", "訓練槍兵按 5 下", "訓練槍兵", ".cmds", at("4b", "5a"), 300, 20, {
      gesture: () => {
        const t = tapFramed("訓練槍兵", ".cmds");
        return typeof t === "string" ? t : { ...t, times: 5, gap: 400 };
      },
      // What the tutorial counts, and why a train did not go in (ceo 2026-12-08: mobile's run 47852601297, 4 of 5).
      why: trainNote,
    }),
    { id: "tut-trained", label: "5 名槍兵練好：第 5 步選兵和移動", gesture: () => null, check: () => atPhase("5a"), ticks: 4000, secs: 120, needed: true },
    // 5 選兵和移動: from a corner of the frame round them, on open ground, to the one across.
    {
      id: "tut-box",
      label: "5 選兵和移動：長按拉框，把兵框起來",
      gesture: () => {
        const b = tut()?.target?.box;
        if (b == null) return "教學沒有框住兵";
        const x0 = b.x + 6;
        const y0 = b.y + 6;
        const x1 = b.x + b.w - 6;
        const y1 = b.y + b.h - 6;
        const corners = [
          [x0, y0, x1, y1],
          [x1, y1, x0, y0],
          [x1, y0, x0, y1],
          [x0, y1, x1, y0],
        ];
        const pick = corners.find(([ax, ay, bx, by]) => onField(ax, ay) && onField(bx, by) && g().pickAt(ax, ay) === null);
        if (pick === undefined) return "框的角不在空地上";
        const [ax, ay, bx, by] = pick;
        return { how: "drag", x: round(ax), y: round(ay), x2: round(bx), y2: round(by), hold: 600, ms: 400, end: 0 };
      },
      check: () => atPhase("5b"),
      ticks: null,
      secs: 20,
      needed: true,
    },
    tap("tut-rally", "點發亮的地方：兵走過去，第 6 步編軍團", "發亮的地方", "#stage", () => atPhase("6a"), 1200, 60),
    // 6 編軍團.
    tap("tut-group", "6 編軍團：按 1", "1", ".groups", () => (tut()?.phase === "6b" && framed()?.closest(".sel-info") != null ? "" : `${phaseNote()}，框在 ${describe(framed())}`), null, 20),
    tap("tut-replace", "改成剛才選的：第 7 步守家", "改成剛才選的", ".sel-info", () => atPhase("7a"), null, 20),
    // 7 守家: the computer's squad comes (core's near_home).
    tap("tut-retreat", "7 守家：敵人來了，按全軍撤退", "全軍撤退", ".retreat-all-btn", at("7b", "8a"), 300, 20),
    { id: "tut-foes", label: "敵人走近：框住敵人（或全軍、帶我去看）", gesture: () => null, check: () => atPhase("7b"), ticks: 900, secs: 60, needed: true },
    ifFramed("tut-army-7", "全軍（沒選著兵時，教學先框它）", "全軍", ".army-btn", notArmy),
    seeIt("tut-see-foe", "敵人"),
    tap("tut-foe", "點框住的敵人：軍團去打，打光，第 8 步打城鎮", "敵人", "#stage", () => atPhase("8a"), 1500, 120),
    // 8 打城鎮: 治理, then 進駐.
    ifFramed("tut-army-8", "8 打城鎮：全軍（沒選著兵時，教學先框它）", "全軍", ".army-btn", notArmy),
    seeIt("tut-see-town", "小鎮"),
    tap("tut-town", "點框住的小鎮：打倒民兵、攻下，問搶還是治理", "小鎮", "#stage", () => atPhase("8b"), 4200, 150),
    tap("tut-govern", "治理（卡片在左邊）", "治理", ".dialog", at("8c", "8d"), 300, 20),
    { id: "tut-repaired", label: "城修好：選軍團按進駐", gesture: () => null, check: () => atPhase("8d"), ticks: 450, secs: 60, needed: true },
    ifFramed("tut-group-8", "按 1（沒選著兵時，教學先框它）", "1", ".groups", () => (framed()?.closest(".cmds") != null ? "" : `${phaseNote()}，框在 ${describe(framed())}`)),
    tap("tut-enter", "進駐：小鎮亮起來、有標籤", "進駐", ".cmds", () => (g().mode() === "enter" && framedTag() ? "" : `模式 ${g().mode()}，框在 ${describe(framed())}（不在標籤上）`), null, 20),
    tap("tut-tag", "點小鎮的標籤：軍團進城守著，第 9 步打下對手主城", "小鎮的標籤", onTag, () => atPhase("9a"), 450, 30),
    // 9 打下對手主城: core's siege works (siege), two engines, then everyone at the computer's main city.
    tap("tut-works", "9 打下對手主城：點砲坊", "砲坊", "#stage", () => (g().selection().building === own(SIEGE_WORKS)?.id && framed()?.closest(".cmds") != null ? "" : `選到建築 ${String(g().selection().building)}，框在 ${describe(framed())}`), null, 10),
    tap("tut-siege", "訓練攻城砲按 2 下", "訓練攻城砲", ".cmds", at("9b", "9c"), 300, 20, {
      gesture: () => {
        const t = tapFramed("訓練攻城砲", ".cmds");
        return typeof t === "string" ? t : { ...t, times: 2, gap: 400 };
      },
    }),
    { id: "tut-siege-done", label: "兩門攻城砲練好", gesture: () => null, check: () => atPhase("9c"), ticks: 1200, secs: 120, needed: true },
    ifFramed("tut-army-9", "全軍（選的裡沒有攻城砲時，教學先框它）", "全軍", ".army-btn", notArmy),
    seeIt("tut-see-city", "對手主城"),
    tap(
      "tut-city",
      "點對手主城：打下來，教學完成",
      "對手主城",
      "#stage",
      () => {
        const card = document.querySelector(".tut-card");
        if (tut()?.finished === true && /教學完成！/.test(card?.textContent ?? "") && button(/^開始第一局$/, card ?? document) !== null) return "";
        const city = g()
          .buildings()
          .find((b) => b.type === MAIN_CITY && b.owner !== g().me());
        return `${phaseNote()}，對手主城生命 ${city?.hp ?? "-"}`;
      },
      2700,
      400,
    ),
    {
      id: "tut-first",
      label: "開始第一局：教學結束，開新的一局",
      prepare: () => {
        s.old = window.__proto?.game;
        return undefined;
      },
      gesture: () => tapOn(button(/^開始第一局$/, document.querySelector(".tut-card") ?? document), "開始第一局"),
      check: () => (tut() === null && window.__proto?.ready === true && window.__proto.game !== undefined && window.__proto.game !== s.old && hook().header().tick > 0 ? "" : `${phaseNote()}，${window.__proto?.game === s.old ? "同一局" : "新的一局還沒好"}`),
      ticks: null,
      secs: 90,
    },
  ];
}

const PART_STEPS: Record<number, () => Step[]> = { 1: part1, 2: part2, 3: part3, 4: part4, 5: part5, 6: part6, 7: part7 };

/** The run, once the page is the walk page (?test=1&walk=k, main.ts). */
export async function runWalk(): Promise<void> {
  const q = new URLSearchParams(location.search);
  // The e2e scenario (plenty of everything, a squad), the opponent standing still, 60 ticks a second: once, as the page loads.
  // Part 6 at 100 (as main-flow.spec.ts): its siege engines walk the map across, 90 cells at 1.8 a second at 60. Part 7, the
  // tutorial, on its own map with the computer as a player has it (no ai=0), at 100 (as tutorial.spec.ts).
  const tutorial = q.get("walk") === "7";
  if ((!tutorial && (q.get("scenario") !== "e2e" || q.get("ai") !== "0")) || q.get("tps") === null) {
    if (!tutorial) {
      q.set("scenario", "e2e");
      q.set("ai", "0");
    }
    if (q.get("tps") === null) q.set("tps", q.get("walk") === "6" || tutorial ? "100" : "60");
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
    // A throw here is the page's own mistake: said, and the walk over (not a page left waiting for the test's time).
    const go = await runStep(st).catch((err: unknown) => {
      results.errors.push(`第 ${stepNo} 步丟出：${err instanceof Error ? err.message : String(err)}`);
      return false;
    });
    if (!go) break;
  }
  waiting = "";
  setLine(null, true);
}
