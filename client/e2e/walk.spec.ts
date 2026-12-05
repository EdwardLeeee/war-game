// 走一遍 (the user 2026-12-01: 「mobile你也要測試阿 去gitactions開機器測試吧」; ceo approved 2026-12-02): the page that
// plays the game through on the real simulation (lab/walk.ts, ?test=1&walk=k), driven as the app's XCUITest drives it
// (war-game-mobile's #607, #617): it says where and how on its line, this touches there. On the app's screen (932 × 430,
// at 3, safe area 0 / 59 / 20 / 59), in WebKit. Taps go through the browser's own hit-testing; the other gestures are
// the PointerEvents a finger makes, each sent to what is under that point when it goes down (as a real finger: what the
// interface covers takes it), and on to the same element till it lifts (a touch's implicit capture).

import { writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

const SAFE = { top: 0, right: 59, bottom: 20, left: 59 };
const DELAY_MS = Number(process.env.WALK_DELAY_MS ?? "0");
const STALL_STEP = Number(process.env.WALK_STALL_STEP ?? "-1");
const PARTS = 7;

test.use({ viewport: { width: 932, height: 430 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
test.describe.configure({ mode: "parallel" });

type Next = { seq: number; id: string; how?: string; x: number; y: number; times?: number; gap?: number; hold?: number; x2?: number; y2?: number; ms?: number; end?: number; scale?: number; el?: string };
type Line = { part: number; step: number; total: number; next: Next | null; fails: string[]; failCount: number; machine: string[]; errors: number; ok: boolean; done: boolean; waiting: string; error?: string };

/** One finger's events in time: [ms before it, type, x, y]. */
type Ev = [number, "pointerdown" | "pointermove" | "pointerup", number, number];

/** Fingers' events, run in the page with its own timers, each finger's sent to what was under it as it went down. */
async function fingers(page: Page, tracks: Ev[][]): Promise<void> {
  await page.evaluate(async (tracks) => {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const merged = tracks.flatMap((t, i) => {
      let at = 0;
      return t.map(([after, type, x, y]) => {
        at += after;
        return { at, id: i + 1, type, x, y };
      });
    });
    merged.sort((a, b) => a.at - b.at || a.id - b.id);
    const target = new Map<number, Element>();
    let now = 0;
    for (const e of merged) {
      if (e.at > now) await sleep(e.at - now);
      now = e.at;
      if (e.type === "pointerdown") target.set(e.id, document.elementFromPoint(e.x, e.y) ?? document.body);
      const el = target.get(e.id) ?? document.body;
      el.dispatchEvent(new PointerEvent(e.type, { pointerId: e.id, pointerType: "touch", isPrimary: e.id === 1, clientX: e.x, clientY: e.y, button: 0, buttons: e.type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true, composed: true }));
    }
  }, tracks);
}

/** The gesture as next asks it. */
async function perform(page: Page, n: Next): Promise<void> {
  const how = n.how ?? "tap";
  if (how === "tap") {
    for (let i = 0; i < (n.times ?? 1); i++) {
      await page.touchscreen.tap(n.x, n.y);
      if (i < (n.times ?? 1) - 1) await page.waitForTimeout(n.gap ?? 150);
    }
  } else if (how === "double") {
    // Two quick taps, in one task (no timers: on a busy page they ran seconds late and the second tap came 3.8 s after the
    // first, two single taps; a finger's events carry their own times): as e2e/touch.ts doubleTap.
    await page.evaluate(([x, y]) => {
      const el = document.elementFromPoint(x, y) ?? document.body;
      for (const type of ["pointerdown", "pointerup", "pointerdown", "pointerup"]) el.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1, bubbles: true, cancelable: true, composed: true }));
    }, [n.x, n.y] as const);
  } else if (how === "long") {
    await fingers(page, [[[0, "pointerdown", n.x, n.y], [n.hold ?? 600, "pointerup", n.x, n.y]]]);
  } else if (how === "drag") {
    const to = { x: n.x2 ?? n.x, y: n.y2 ?? n.y };
    const steps = 12;
    const t: Ev[] = [[0, "pointerdown", n.x, n.y]];
    for (let i = 1; i <= steps; i++) t.push([i === 1 ? (n.hold ?? 0) + (n.ms ?? 300) / steps : (n.ms ?? 300) / steps, "pointermove", n.x + ((to.x - n.x) * i) / steps, n.y + ((to.y - n.y) * i) / steps]);
    t.push([n.end ?? 0, "pointerup", to.x, to.y]);
    await fingers(page, [t]);
  } else if (how === "pinch") {
    // As XCUITest's pinch on the element (#617): spreading from about 8 px apart at its middle; closing from near its corners.
    const box = await page.evaluate((el) => {
      const b = el === undefined ? null : document.querySelector(`[aria-label="${el}"]`);
      const r = (b ?? document.documentElement).getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    }, n.el);
    const c = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    const spread = (n.scale ?? 2) > 1;
    const a0 = spread ? { x: c.x - 4, y: c.y + 2 } : { x: box.x + 10, y: box.y + box.h - 10 };
    const b0 = spread ? { x: c.x + 4, y: c.y - 2 } : { x: box.x + box.w - 10, y: box.y + 10 };
    const a1 = spread ? { x: box.x + 20, y: box.y + box.h - 20 } : { x: c.x - 10, y: c.y + 5 };
    const b1 = spread ? { x: box.x + box.w - 20, y: box.y + 20 } : { x: c.x + 10, y: c.y - 5 };
    const track = (p0: { x: number; y: number }, p1: { x: number; y: number }, delay: number): Ev[] => {
      const t: Ev[] = [[delay, "pointerdown", p0.x, p0.y]];
      for (let i = 1; i <= 10; i++) t.push([(n.ms ?? 600) / 10, "pointermove", p0.x + ((p1.x - p0.x) * i) / 10, p0.y + ((p1.y - p0.y) * i) / 10]);
      t.push([20, "pointerup", p1.x, p1.y]);
      return t;
    };
    await fingers(page, [track(a0, a1, 0), track(b0, b1, 10)]);
  }
}

async function appSafeArea(page: Page): Promise<void> {
  await page.addInitScript((s) => {
    const put = () => {
      const r = document.documentElement.style;
      r.setProperty("--safe-t", `${s.top}px`);
      r.setProperty("--safe-r", `${s.right}px`);
      r.setProperty("--safe-b", `${s.bottom}px`);
      r.setProperty("--safe-l", `${s.left}px`);
    };
    if (document.documentElement !== null) put();
    document.addEventListener("DOMContentLoaded", put);
  }, SAFE);
}

for (let k = 1; k <= PARTS; k++) {
  test(`走一遍第 ${k} 段（真的模擬，app 的畫面）：每一步的手勢到了、遊戲照做，沒有錯誤`, async ({ page }, info) => {
    test.skip(info.project.name !== "webkit", "the app's WebKit");
    test.setTimeout(600_000 + DELAY_MS * 60 + (STALL_STEP >= 0 ? 80_000 : 0));
    await appSafeArea(page);
    await page.goto(`./?test=1&walk=${k}&res=0.5`);
    // The page loads itself again once (its scenario, opponent and speed added): read nothing meanwhile.
    const line = () => page.evaluate(() => (window.__walk?.line ?? null) as unknown as Line | null).catch(() => null);
    for (let guard = 0; guard < 5000; guard++) {
      const l = await line();
      if (l?.done === true) break;
      const next = l?.next ?? null;
      if (next === null) {
        await page.waitForTimeout(50);
        continue;
      }
      // As the app's slow runner (WALK_DELAY_MS before each gesture, WALK_STALL_STEP: 80 s before that step's): the page
      // holds the game still meanwhile, so the steps come out the same (checked by hand, not in CI).
      if (DELAY_MS > 0) await page.waitForTimeout(DELAY_MS);
      if (l?.step === STALL_STEP) await page.waitForTimeout(80_000);
      await perform(page, next);
      await expect.poll(async () => (await line())?.next?.seq ?? -1, { timeout: 160_000 }).not.toBe(next.seq);
    }
    const r = await page.evaluate(() => window.__walk ?? null);
    if (r === null) throw new Error("no results");
    const file = info.outputPath("walk.json");
    writeFileSync(file, JSON.stringify(r, null, 1));
    await info.attach("walk.json", { path: file, contentType: "application/json" });
    console.log(`WALK ${k} line ${JSON.stringify(r.line)}`);
    for (const s of r.steps) console.log(`WALK ${k} ${s.step} ${s.label}: ${s.result}${s.note === "" ? "" : ` ${s.note}`} (${s.ticks} tick, ${s.ms} ms)${s.result === "ok" ? "" : ` got ${s.got.join(" ")}`}`);
    expect(r.errors, "no errors").toEqual([]);
    expect(r.machine, "nothing from the machine").toEqual([]);
    expect(r.fails, "every step as it should be").toEqual([]);
    expect((r.line as { ok: boolean }).ok).toBe(true);
  });
}
