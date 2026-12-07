// 存檔慢（ceo 2026-12-07; mobile's run 47581711608 had 「清掉存檔 3 秒沒回」「存檔 5 秒沒回」 in the app): a game kept on
// the phone, then IndexedDB stops answering and the game ends. Its save's clearing waits past its limit (save.ts
// CLEAR_WAIT_MS): back at the start screen 繼續上一局 must not offer the game that just ended (it read the save still on
// the phone before). The clear then fails: the save stays on the phone, and the app opened again does not offer it
// either (the ended games, by id, on this device: save.ts EndedGames), and clears it again.

import { expect, type Page, test } from "@playwright/test";
import { watchErrors } from "./helpers.ts";

const LOGS = "https://game-logs.test/logs";
const URL = `./?test=1&scenario=e2e&ai=0&tps=400&logs=${encodeURIComponent(LOGS)}`;
type Held = { __idbStuck?: boolean; __deletes?: number; __held?: { onerror?: ((e: Event) => void) | null }[] };
const saved = (page: Page) => page.evaluate(async () => (await window.__proto?.saved()) ?? null);
const tick = (page: Page) => page.evaluate(() => window.__proto?.game?.header().tick ?? -1);
const resume = (page: Page) => page.getByRole("button", { name: /^繼續上一局/ });

test("局結束時清存檔沒回：回開局畫面沒有「繼續上一局」；後來清不掉，app 重開也沒有，而且再清一次（ceo 2026-12-07）", async ({ page, context }) => {
  // Twice the slowest that passed: 1.5 CPUs, Chromium 72 s beside three others; WebKit 38 s beside one (CI's two workers).
  test.setTimeout(150_000);
  const check = watchErrors(page);
  await context.route(LOGS, (route) => route.fulfill({ status: 201, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true }) }));
  // The save's store: while __idbStuck, its deletes are held (never answered) and counted; __held fails them later.
  await context.addInitScript(() => {
    const w = window as unknown as Held;
    w.__deletes = 0;
    w.__held = [];
    const del = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["delete"]>) {
      if (this.name !== "game" || w.__idbStuck !== true) return del.apply(this, args);
      w.__deletes = (w.__deletes ?? 0) + 1;
      const req = {} as IDBRequest;
      w.__held?.push(req);
      return req;
    } as IDBObjectStore["delete"];
  });
  await page.goto(URL);
  await page.locator("#start-game").tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  // Kept for 繼續上一局: more than a minute, then away (D-083), then back and going on.
  await expect.poll(() => tick(page), { timeout: 60_000 }).toBeGreaterThan(1300);
  const away = (s: "hidden" | "visible") =>
    page.evaluate((v) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });
      document.dispatchEvent(new Event("visibilitychange"));
    }, s);
  await away("hidden");
  await expect.poll(async () => (await saved(page))?.tick ?? -1, { timeout: 15_000 }).toBeGreaterThan(1300);
  const game = (await saved(page))?.game;
  await away("visible");
  await page.evaluate(() => window.__proto?.game?.resume());

  // IndexedDB stops answering; the game is given up.
  await page.evaluate(() => {
    (window as unknown as Held).__idbStuck = true;
  });
  await page.getByRole("button", { name: "選單" }).tap();
  await page.getByRole("button", { name: "投降" }).tap();
  await page.getByRole("dialog").getByRole("button", { name: "投降" }).tap();
  const result = page.getByRole("dialog", { name: "失敗" });
  await expect(result).toBeVisible();
  await result.getByRole("button", { name: "回開局畫面" }).tap();
  // The clear asked for, not answered: the ended game let go once its wait ran out, then 繼續上一局 looked for.
  await expect.poll(() => page.evaluate(() => window.__proto?.game === undefined), { timeout: 20_000 }).toBe(true);
  expect(await page.evaluate(() => (window as unknown as Held).__deletes)).toBe(1);
  // What it waits on (ceo 2026-12-07): its request, the database opened; this page the first.
  expect(await page.evaluate(() => window.__proto?.slow)).toContainEqual(expect.stringMatching(/^清掉存檔 3 秒沒回：在等寫入；第 1 頁，開了 \d+ 秒$/));
  await page.waitForTimeout(500);
  await expect(page.locator("#start-game")).toHaveText("開始");
  await expect(resume(page), "the game that just ended, its save still on the phone").toBeHidden();
  expect((await saved(page))?.game).toBe(game);
  // Remembered on this device as over.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("war-game.proto.endedGames") ?? "[]") as string[])).toContain(game);

  // The clear fails (WebKit aborting it): noted, the save still on the phone, still not offered.
  await page.evaluate(() => {
    for (const r of (window as unknown as Held).__held?.splice(0) ?? []) r.onerror?.(new Event("error"));
  });
  await expect.poll(() => page.evaluate(() => window.__proto?.slow), { timeout: 5_000 }).toContain("清掉存檔寫不進去");
  expect((await saved(page))?.game).toBe(game);
  await expect(resume(page)).toBeHidden();
  check();
  await page.close();

  // The app opened again (IndexedDB answering): the save on the phone is the ended game's, not offered; cleared again.
  const again = await context.newPage();
  const checkAgain = watchErrors(again);
  await again.goto(URL);
  await expect(again.locator("#start-game")).toHaveText("開始");
  await expect.poll(() => saved(again), { timeout: 15_000 }).toBeNull();
  await again.waitForTimeout(500);
  await expect(resume(again), "the app opened again").toBeHidden();
  checkAgain();
});
