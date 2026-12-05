// 選取資訊和指令區不在手指下、捲動中重建 (ceo 2026-12-06, A): on the real simulation, the app's screen (932 × 430, the
// safe area as the app's), the main city with four ranged hiding in it and 自動村民 on. Its panel's key changes as it trains
// (the queue, the trains sent and not in yet, 暫停): built again then, it went back to its top and its buttons were new
// ones (走一遍's part 4, 4 runs in 4: ⌄'s click came, the panel was built again 22–275 ms after, its scroll 0, 召回 under
// its foot again). Now the same building's panel keeps its scroll, and waits while a finger is on it or it scrolls.

import { expect, type Page, test } from "@playwright/test";
import { tapOwnBuilding, watchErrors } from "./helpers.ts";

const SAFE = { top: 0, right: 59, bottom: 20, left: 59 };
const MAIN_CITY = 0;
const RANGED = 2;

test.use({ viewport: { width: 932, height: 430 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

let checkErrors: () => void;
test.beforeEach(({ page }) => {
  checkErrors = watchErrors(page);
});
test.afterEach(() => {
  checkErrors();
});

const body = ".sel-info .sel-body";
const scrollOf = (page: Page) => page.evaluate((sel) => document.querySelector<HTMLElement>(sel)?.scrollTop ?? -1, body);
const soldiersIn = (page: Page, id: number) => page.evaluate((b) => window.__proto?.game?.buildings().find((v) => v.id === b)?.soldiers ?? -1, id);

/** A game on the e2e map; the four ranged hiding in our main city, it selected; its id. */
async function mainCityWithRanged(page: Page): Promise<number> {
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
  await page.goto("./?test=1&scenario=e2e&ai=0&tps=60&res=0.5");
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true, null, { timeout: 60_000 });
  const main = await page.evaluate(
    ([type, ranged]) => {
      const g = window.__proto?.game;
      if (g === undefined) return -1;
      const me = g.me();
      const city = g.buildings().find((b) => b.owner === me && b.type === type);
      if (city === undefined) return -1;
      g.send({ c: "garrison", u: g.units().filter((u) => u.owner === me && u.type === ranged).map((u) => u.id), building: city.id });
      return city.id;
    },
    [MAIN_CITY, RANGED] as const,
  );
  expect(main, "our main city").toBeGreaterThanOrEqual(0);
  // From the squad (about 38 cells): 13 s at 60 ticks a second here.
  await expect.poll(() => soldiersIn(page, main), { timeout: 120_000 }).toBe(4);
  await tapOwnBuilding(page, main);
  await page.evaluate(() => window.__proto?.game?.resume());
  // More in it than its room: the hiding line (召回) under its foot.
  await expect.poll(() => page.evaluate((sel) => { const b = document.querySelector<HTMLElement>(sel); return b === null ? 0 : b.scrollHeight - b.clientHeight; }, body)).toBeGreaterThan(20);
  return main;
}

test("主城開著自動村民，捲到召回那一行；按訓練村民多排一名（佇列變了、面板重建）：捲動不歸零，召回還看得到，按召回有反應", async ({ page }) => {
  test.setTimeout(240_000);
  const main = await mainCityWithRanged(page);
  // Paused: 訓練村民's villager waits (待送) till 繼續, so the panel's key is another one till then. Going, the key was
  // another one only a while: CI's run 47567642212 (WebKit), the order taken (排第 2, 訓練中 2 on the status bar), the
  // queue at 1 again 3 game seconds on (自動村民 fills it in the tick it empties), as before, and the panel not built in
  // between (why not, not verified: beside a busy test WebKit draws few frames, below).
  await page.evaluate(() => window.__proto?.game?.pause());
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.header().paused)).toBe(true);
  const recall = page.getByRole("button", { name: /^沒編隊的 \d+ 名召回$/ });
  // The 召回 there, nothing over it.
  const over = () =>
    recall.evaluate((b) => {
      const r = b.getBoundingClientRect();
      return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    });
  // To its end (as a finger would), till 召回 shows there (paused: built again for it meanwhile).
  await expect
    .poll(
      async () => {
        await page.evaluate((sel) => {
          const b = document.querySelector<HTMLElement>(sel);
          if (b !== null) b.scrollTop = b.scrollHeight;
        }, body);
        await page.waitForTimeout(300);
        return (await scrollOf(page)) > 0 && (await over());
      },
      { timeout: 10_000 },
    )
    .toBe(true);
  // Marked: built again, it is another element.
  await recall.evaluate((b) => b.setAttribute("data-before", "1"));
  // One more villager by 訓練村民 (the browser's own tap): one waiting to be sent, the panel's key changed. Not by waiting
  // for one to be trained: 自動村民 keeps one in the queue, each villager trained changed no key (the probe: 15 villagers
  // in 60 s, the panel built again twice).
  const train = page.getByRole("button", { name: /^訓練村民/ });
  const t = await train.boundingBox();
  if (t === null) throw new Error("no 訓練村民");
  // What came (a note for a failure): the tap's events, builds of the panel.
  await page.evaluate((sel) => {
    const t0 = performance.now();
    const log: string[] = [];
    (window as unknown as { __log: string[] }).__log = log;
    const at = () => Math.round(performance.now() - t0);
    // Scrolls too (one in the panels holds it 250 ms, press-hold.ts).
    for (const t of ["pointerdown", "pointerup", "pointercancel", "touchend", "click", "scroll"]) document.addEventListener(t, (e) => log.length < 40 && log.push(`${t}@${at()}:${e.target instanceof Element ? (e.target.closest("button")?.textContent ?? e.target.className.toString()).slice(0, 8) : "doc"}`), { capture: true, passive: true });
    const b = document.querySelector(sel);
    if (b !== null) new MutationObserver((l) => l.some((m) => m.removedNodes.length > 0) && log.push(`重建@${at()}`)).observe(b, { childList: true });
    // Frames drawn since (the panels are built again on one).
    const w = window as unknown as { __frames: number };
    w.__frames = 0;
    const count = () => {
      w.__frames++;
      requestAnimationFrame(count);
    };
    requestAnimationFrame(count);
  }, body);
  await page.touchscreen.tap(t.x + t.width / 2, t.y + t.height / 2);
  await expect
    // Built on the next frame. 40 s: beside a test running the simulation flat out (1.5 CPUs), WebKit drew 1 frame in the
    // 15 s after the tap (paused, the order sent, its toast shown), 2 to 7 in 35 s before (map-stuck.spec).
    .poll(() => page.locator('[data-before="1"]').count(), { timeout: 40_000 })
    .toBe(0)
    .catch(async (e: unknown) => {
      const note = await page.evaluate((sel) => {
        const g = window.__proto?.game;
        const sent = JSON.stringify((g?.sent() ?? []).slice(-3));
        const toasts = [...document.querySelectorAll(".toast")].map((t) => t.textContent).join("/");
        return `${(window as unknown as { __log: string[] }).__log.join(" ")} | ${(document.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").slice(0, 80)} | ${(window as unknown as { __frames: number }).__frames} frames, paused ${g?.header().paused} tick ${g?.header().tick} sent ${sent} toasts ${toasts}`;
      }, body);
      throw new Error(`沒有重建：${note}`, { cause: e });
    });
  await page.waitForTimeout(500);
  // Still scrolled down, at the same lines (kept from its end): 召回 in sight still.
  expect(await scrollOf(page), "its scroll kept, not back at the top").toBeGreaterThan(0);
  expect(await over(), "召回 still in sight").toBe(true);
  // Going again (built again: 暫停 and the villager sent), for 召回 to bring them out.
  await page.evaluate(() => window.__proto?.game?.resume());
  // Built again between finding it and measuring it (two round trips; WebKit, 2 runs in 8), the button is a new one in the
  // same place: measured again.
  let box: { x: number; y: number; width: number; height: number } | null = null;
  for (let i = 0; i < 5 && box === null; i++) box = await recall.boundingBox({ timeout: 2_000 }).catch(() => null);
  if (box === null) throw new Error("no 召回");
  // The browser's own tap there (its click as a finger's; touch.ts's go to the map only).
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => soldiersIn(page, main), { timeout: 10_000 }).toBe(0);
});

test("按著 ⌄ 的時候佇列變了（多訓練三名村民）：放開，click 照樣送到，往下捲一行；面板放開後才重建，捲動還在", async ({ page }) => {
  test.setTimeout(240_000);
  const main = await mainCityWithRanged(page);
  await page.evaluate((sel) => {
    const b = document.querySelector<HTMLElement>(sel);
    if (b !== null) b.scrollTop = 0;
  }, body);
  await page.waitForTimeout(400);
  const down = page.getByRole("button", { name: "往下捲" });
  await expect(down).toBeVisible();
  // ⌄'s clicks, and the panel built again (its body's lines taken out).
  await page.evaluate((sel) => {
    const w = window as unknown as { __clicks: number; __rebuilt: number };
    w.__clicks = 0;
    w.__rebuilt = 0;
    document.querySelector('[aria-label="往下捲"]')?.addEventListener("click", () => w.__clicks++);
    const b = document.querySelector(sel);
    // What came (a note for a failure): pointers, clicks, scrolls, builds, by the ms.
    const t0 = performance.now();
    const at = () => Math.round(performance.now() - t0);
    const log: string[] = [];
    (window as unknown as { __log: string[] }).__log = log;
    if (b !== null)
      new MutationObserver((l) => {
        const n = l.filter((m) => m.removedNodes.length > 0).length;
        w.__rebuilt += n;
        if (n > 0) log.push(`重建@${at()}`);
      }).observe(b, { childList: true });
    for (const t of ["pointerdown", "pointerup", "pointercancel", "click", "scroll"]) document.addEventListener(t, () => log.length < 60 && log.push(`${t}@${at()}`), { capture: true, passive: true });
  }, body);
  const count = (name: "__clicks" | "__rebuilt") => page.evaluate((n) => (window as unknown as Record<string, number>)[n], name);
  const note = () => page.evaluate((sel) => `${(window as unknown as { __log: string[] }).__log.join(" ")} | ${(document.querySelector(sel)?.textContent ?? "").replace(/\s+/g, " ").slice(0, 80)} | 暫停 ${window.__proto?.game?.header().paused}`, body);
  const box = await down.boundingBox();
  if (box === null) throw new Error("no ⌄");
  // Held down with the mouse (Playwright cannot hold a finger down; the panels hold for any pointer the same), three more
  // villagers to train meanwhile: its key changes (the trains sent and not in yet, then the queue).
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  // Counted from here (自動村民's own changes before the press may have built it again).
  await page.evaluate((b) => {
    (window as unknown as { __rebuilt: number }).__rebuilt = 0;
    // Three: one more ends in a villager's time (4 s) and the queue was as before by the release (2 runs in 3, Chromium).
    window.__proto?.game?.send({ c: "train", building: b, type: 0, n: 3 });
  }, main);
  await page.waitForTimeout(700);
  expect(await count("__rebuilt"), "not built again under the finger").toBe(0);
  await page.mouse.up();
  await expect.poll(() => count("__clicks"), { timeout: 2_000 }).toBe(1);
  // Built again after (the change waited), and its scroll where ⌄ took it: a row and 6 px (the main city's panel has none
  // of the rows ⌄ measures: 40 + 6), or the end.
  await expect.poll(() => count("__rebuilt"), { timeout: 5_000 }).toBeGreaterThan(0).catch(async (e: unknown) => {
    throw new Error(`沒有重建：${await note()}`, { cause: e });
  });
  await page.waitForTimeout(500);
  const end = await page.evaluate((sel) => { const b = document.querySelector<HTMLElement>(sel); return b === null ? 0 : b.scrollHeight - b.clientHeight; }, body);
  expect(await scrollOf(page), "one row down, built again since").toBeGreaterThanOrEqual(Math.min(46, end) - 1);
});

test("進駐模式，按著取消進駐時鏡頭動了（進駐的標籤和邊上的箭頭該重排）：按著時標籤層不增刪節點；放開，click 送到、離開進駐模式", async ({ page }) => {
  // What iOS does with new content under a finger (no click: its content change observer) Playwright's WebKit does not:
  // here, that nothing is made or taken out under the finger, and the click (mobile's run 47536927748: 取消進駐 pressed,
  // 進駐's edge arrows made again under it, no click; the app's runs tell whether this was it).
  test.setTimeout(180_000);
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
  await page.goto("./?test=1&scenario=e2e&ai=0&tps=60&res=0.5");
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true, null, { timeout: 60_000 });
  // The squad selected, the camera far east: every place to go into off the screen, an arrow at its edge for each.
  await page.evaluate(() => {
    const g = window.__proto?.game;
    if (g === undefined) return;
    const me = g.me();
    g.select(g.units().filter((u) => u.owner === me && u.type !== 0).map((u) => u.id));
    g.centerOn(80, 50, 0.8);
  });
  const enter = page.getByRole("button", { name: /^進駐/ });
  const e = await enter.boundingBox();
  if (e === null) throw new Error("no 進駐");
  await page.touchscreen.tap(e.x + e.width / 2, e.y + e.height / 2);
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.mode())).toBe("enter");
  await expect.poll(() => page.locator(".enter-layer .enter-arrow").count(), { timeout: 10_000 }).toBeGreaterThan(0);
  // Paused: no soldier of the squad hit or falling meanwhile. One that fell is another selection, the command area built
  // again at once (as asked: a new selection is not waited for), its 取消進駐 a new button (CI's run 47548887645: the
  // militia on the wall's corner shooting, 1 處被攻擊, 進駐 left by a click the old button's counter never saw). The
  // layer lays out paused as going (the camera's rest).
  await page.evaluate(() => window.__proto?.game?.pause());
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.header().paused)).toBe(true);
  // What is made or taken out in the layer and in the command area, and clicks on 取消進駐 (whichever button it is).
  await page.evaluate(() => {
    const w = window as unknown as { __changed: number; __clicks: number; __cmds: number };
    w.__changed = 0;
    w.__clicks = 0;
    w.__cmds = 0;
    const layer = document.querySelector(".enter-layer");
    if (layer !== null) new MutationObserver((l) => (w.__changed += l.reduce((n, m) => n + m.addedNodes.length + m.removedNodes.length, 0))).observe(layer, { childList: true, subtree: true });
    const cmds = document.querySelector(".cmds");
    if (cmds !== null) new MutationObserver((l) => (w.__cmds += l.reduce((n, m) => n + m.removedNodes.length, 0))).observe(cmds, { childList: true });
    document.addEventListener(
      "click",
      (e) => {
        if (/^取消\s*進駐/.test((e.target as Element).closest("button")?.textContent ?? "")) w.__clicks++;
      },
      true,
    );
  });
  const count = (name: "__changed" | "__clicks" | "__cmds") => page.evaluate((n) => (window as unknown as Record<string, number>)[n], name);
  const cancel = page.getByRole("button", { name: /^取消\s*進駐/ });
  const c = await cancel.boundingBox();
  if (c === null) throw new Error("no 取消進駐");
  // Held (the mouse: Playwright holds no finger), the camera moved meanwhile: at rest 120 ms after, the layer lays out
  // again, its arrows taken out and made again (enter-layer.ts layout).
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.mouse.down();
  await page.evaluate(() => {
    (window as unknown as { __changed: number; __cmds: number }).__changed = 0;
    (window as unknown as { __changed: number; __cmds: number }).__cmds = 0;
    window.__proto?.game?.centerOn(84, 44, 0.8);
  });
  await page.waitForTimeout(700);
  expect(await count("__changed"), "nothing made or taken out under the finger").toBe(0);
  expect(await count("__cmds"), "the command area not built again under the finger").toBe(0);
  await page.mouse.up();
  await expect.poll(() => count("__clicks"), { timeout: 2_000 }).toBe(1);
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.mode())).not.toBe("enter");
});

