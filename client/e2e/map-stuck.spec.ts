// 準備地圖 that does not end (ceo 2026-12-06; mobile's run 47544758558, after bg-trips: 開始's click came, the card stayed
// on 準備地圖 for 60 s). Its two waits with no end of their own, made to hang here: the simulation's Worker never answering,
// and IndexedDB never answering (the old save's clearing, then the saves every 30 seconds). Which one it was on the app is
// not verified.

import { expect, type Page, test } from "@playwright/test";
import { watchErrors } from "./helpers.ts";

// One after the other: the IndexedDB test runs the simulation as fast as it goes, and WebKit beside it (1.5 CPUs) drew 2–7
// frames in 35 s, the load after 重試 49–52 s (3.9 s at most one after the other). Other files' heavy tests may still run
// beside it on CI: the retry's limit allows for that.
test.describe.configure({ mode: "serial" });

type Stuck = { __simStuck?: boolean; __idbStuck?: boolean; __puts?: number; __deletes?: number; __gets?: number };
const flag = (page: Page, name: keyof Stuck) => page.evaluate((n) => (window as unknown as Stuck)[n] ?? 0, name);
const tick = (page: Page) => page.evaluate(() => window.__proto?.game?.header().tick ?? -1);

test.describe("手機大小", () => {
  test.use({ viewport: { width: 932, height: 430 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  test("模擬一直不回：準備地圖 35 秒後顯示載入失敗、在等什麼，有重試；模擬回了，按重試就開局", async ({ page }) => {
    test.setTimeout(240_000);
    // The failure is said on the console too (loadFailed): that one error, no other.
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text().split("\n")[0]);
    });
    // The simulation's Worker (port.ts; its file worker-<hash>.js): what the page sends it is lost while __simStuck (no init,
    // no snapshot, no error either). Only it: PixiJS decodes pictures in Workers of its own (loadTextures' preferWorkers).
    await page.addInitScript(() => {
      const w = window as unknown as Stuck;
      w.__simStuck = true;
      const sims = new WeakSet<Worker>();
      window.Worker = new Proxy(window.Worker, {
        construct(target, args: [string | URL, WorkerOptions?]) {
          const made = Reflect.construct(target, args) as Worker;
          if (/(^|\/)worker[-.][^/]*$/.test(new URL(String(args[0]), location.href).pathname)) sims.add(made);
          return made;
        },
      });
      const post = Worker.prototype.postMessage as (...args: unknown[]) => void;
      Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
        if (w.__simStuck && sims.has(this)) return;
        post.apply(this, args);
      } as Worker["postMessage"];
    });
    await page.goto("./?test=1&scenario=e2e&ai=0&res=0.5");
    await page.locator("#start-game").tap();
    const text = page.locator("#continue-progress-text");
    await expect(text).toHaveText("載入中：準備地圖", { timeout: 30_000 });
    // 35 s (main.ts MAP_LIMIT_MS) from 準備地圖; 準備地圖 waits no longer than that.
    // What had come: the Worker's answer, its first snapshot, the frames run (they go on: the frame loop is not what waits).
    await expect(text).toHaveText(/^載入失敗：準備地圖超過 35 秒，在等模擬回第一個畫面（模擬沒回、第一個畫面沒到、畫了 [1-9]\d* 次）$/, { timeout: 60_000 });
    expect(await page.evaluate(() => window.__proto?.slow.at(-1))).toMatch(/^準備地圖超過 35 秒，在等模擬回第一個畫面（模擬沒回/);
    await expect(page.locator("#continue-retry")).toBeVisible();
    await expect(page.locator("#continue-cancel")).toHaveText("回開局畫面");
    expect(await page.evaluate(() => window.__proto?.game === undefined), "the stuck game taken down").toBe(true);
    // The simulation answers again: 重試 starts the game.
    await page.evaluate(() => ((window as unknown as Stuck).__simStuck = false));
    await page.locator("#continue-retry").tap();
    // 3.9 s at most on 1.5 CPUs (WebKit; 2.1 s Chromium) with nothing heavy beside it; 49–52 s in WebKit beside a test
    // running the simulation flat out (CI runs files side by side): its frames nearly stopped (2–7 in 35 s), and the load
    // waits on a frame. Twice that.
    await expect.poll(() => page.evaluate(() => window.__proto?.ready === true && window.__proto.screen === "battle"), { timeout: 100_000 }).toBe(true);
    await expect(page.locator("#start")).toBeHidden();
    // Going on (as slow beside a heavy test as the load: 60 s).
    await expect.poll(() => tick(page), { timeout: 60_000 }).toBeGreaterThan(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^Error: 準備地圖超過 35 秒，在等模擬回第一個畫面（模擬沒回、第一個畫面沒到、畫了 \d+ 次）$/);
  });
});

test("IndexedDB 一直不回：開局不等清舊存檔（3 秒就開）；之後每 30 秒的存檔只留一筆在等，遊戲照跑；重來也不會卡住；沒回的提示寫在等什麼、第幾頁、上一頁讀到一半就換掉", async ({ page }) => {
  test.setTimeout(240_000);
  const checkErrors = watchErrors(page);
  // The save's store: its deletes and puts never answer while __idbStuck (counted).
  await page.addInitScript(() => {
    const w = window as unknown as Stuck;
    w.__idbStuck = true;
    w.__puts = 0;
    w.__deletes = 0;
    const put = IDBObjectStore.prototype.put;
    const del = IDBObjectStore.prototype.delete;
    const get = IDBObjectStore.prototype.get;
    const never = () => ({}) as IDBRequest;
    // The first page's reads never answer either, and it goes before they do (as 走一遍's pages in the app: the start
    // screen, its link, location.replace; ceo 2026-12-07).
    const first = sessionStorage.getItem("__e2eSecond") === null;
    sessionStorage.setItem("__e2eSecond", "1");
    w.__gets = 0;
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["get"]>) {
      if (this.name !== "game" || !first) return get.apply(this, args);
      w.__gets = (w.__gets ?? 0) + 1;
      return never();
    } as IDBObjectStore["get"];
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
      if (this.name !== "game" || !w.__idbStuck) return put.apply(this, args);
      w.__puts = (w.__puts ?? 0) + 1;
      return never();
    } as IDBObjectStore["put"];
    IDBObjectStore.prototype.delete = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["delete"]>) {
      if (this.name !== "game" || !w.__idbStuck) return del.apply(this, args);
      w.__deletes = (w.__deletes ?? 0) + 1;
      return never();
    } as IDBObjectStore["delete"];
  });
  await page.goto("./?test=1&scenario=e2e&ai=0&tps=400");
  // 繼續上一局's read asked for, not answered: the page goes; the next one says so.
  await expect.poll(() => flag(page, "__gets"), { timeout: 20_000 }).toBe(1);
  await page.goto("./?test=1&scenario=e2e&ai=0&tps=400");
  expect(await page.evaluate(() => window.__proto?.page)).toEqual({ n: 2, leftBusy: "讀取" });
  await page.locator("#start-game").tap();
  // The old save's clearing (a new game takes its place) not answered: the game starts after 3 s of it.
  await expect.poll(() => page.evaluate(() => window.__proto?.ready === true), { timeout: 40_000 }).toBe(true);
  await expect(page.locator("#start")).toBeHidden();
  // Asked for, maybe after the game started: 0 when read at once, once (1.5 CPUs beside a test running the simulation flat
  // out; why, not verified: the store opening late would do it, and the game does not wait for it).
  await expect.poll(() => flag(page, "__deletes"), { timeout: 20_000 }).toBe(1);
  // What it waits on: its request (the database opened); this page, the second, the first left with a read under way.
  expect(await page.evaluate(() => window.__proto?.slow)).toContainEqual(expect.stringMatching(/^清掉存檔 3 秒沒回：在等寫入；第 2 頁，開了 \d+ 秒，上一頁離開時讀取還沒回$/));
  // The saves every 30 seconds of game time (600 ticks; from a minute on): 2 of them by 1800. The clear is still under way,
  // so none reaches the store; each takes the place of the one waiting. The game goes on. 60 s: 1.5 CPUs ran some 65 ticks
  // a second here (asked for 400), 1800 in about 28 s.
  await expect.poll(() => tick(page), { timeout: 60_000 }).toBeGreaterThan(1200 + 600);
  // Then paused: no more saves asked for. Each waits for the one before (keepGame's job): the first told late 5 s after it
  // was asked (its record exported first, 3 s at most). CI's run 47567642212: at 400 ticks a second, 3000 came 4.5 s after
  // the first save, before it was late.
  await page.evaluate(() => window.__proto?.game?.pause());
  await expect.poll(() => page.evaluate(() => window.__proto?.slow), { timeout: 20_000 }).toContainEqual(expect.stringMatching(/^存檔 5 秒沒回：排在前一個寫入後面，它在等寫入；第 2 頁，/));
  expect(await flag(page, "__puts"), "nothing written while the clear is under way").toBe(0);
  expect(await flag(page, "__deletes")).toBe(1);
  expect(await page.evaluate(() => window.__proto?.saves)).toBe(0);
  // 重來 keeps the game's record and clears its save first (forgetGame): waited for no longer than its writes' limits.
  await page.getByRole("button", { name: "選單" }).tap();
  await page.getByRole("button", { name: "回開局畫面" }).tap();
  const old = await tick(page);
  await page.locator("#restart-game").tap();
  await expect.poll(() => page.evaluate((t) => window.__proto?.ready === true && window.__proto.screen === "battle" && (window.__proto.game?.header().tick ?? t) < t, old), { timeout: 40_000 }).toBe(true);
  expect(await flag(page, "__puts")).toBe(0);
  expect(await flag(page, "__deletes")).toBe(1);
  checkErrors();
});
