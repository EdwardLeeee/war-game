// 回開局畫面 after the game ended (ceo 2026-12-06): no game in progress any more. The start screen as when the page
// opened (開始, no 繼續這局, no 重來), 開始 a new game; the ended game's save (繼續上一局) cleared. Before, 繼續這局 went
// back to the game over, stopped, and only 重來 made a new one (走一遍's part 6 found it).

import { expect, type Page, test } from "@playwright/test";
import { watchErrors } from "./helpers.ts";

const LOGS = "https://game-logs.test/logs";
const saved = (page: Page) => page.evaluate(async () => (await window.__proto?.saved()) ?? null);
const tick = (page: Page) => page.evaluate(() => window.__proto?.game?.header().tick ?? -1);

let checkErrors: () => void;
test.beforeEach(({ page }) => {
  checkErrors = watchErrors(page);
});
test.afterEach(() => {
  checkErrors();
});

/** The start screen as when the page opened: 開始 the main button, no 繼續這局, no 重來. */
async function freshStartScreen(page: Page): Promise<void> {
  await expect(page.locator("#start")).toBeVisible();
  await expect(page.locator("#start-game")).toHaveText("開始");
  await expect(page.getByRole("button", { name: "繼續這局" })).toHaveCount(0);
  await expect(page.locator("#restart-game")).toBeHidden();
}

test("打贏 → 回開局畫面：沒有「繼續這局」、沒有重來，大按鈕是開始；按開始是新的一局", async ({ page }) => {
  await page.goto("./?test=1&mock=1&tps=20");
  await page.locator("#start-game").tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  // The game this was (its hook is made again for a new one).
  await page.evaluate(() => {
    const g = window.__proto?.game;
    if (g === undefined) return;
    (g as unknown as { won?: boolean }).won = true;
    g.endGame(g.me(), 0);
  });
  const result = page.getByRole("dialog", { name: "勝利" });
  await expect(result).toBeVisible();
  await result.getByRole("button", { name: "回開局畫面" }).tap();
  await freshStartScreen(page);
  await page.locator("#start-game").tap();
  await page.waitForFunction(() => window.__proto?.ready === true && window.__proto.screen === "battle");
  expect(await page.evaluate(() => (window.__proto?.game as unknown as { won?: boolean } | undefined)?.won === true), "another game").toBe(false);
  await expect(page.getByRole("dialog", { name: "勝利" })).toBeHidden();
});

test("真的模擬：存過的局投降 → 回開局畫面：沒有「繼續這局」，存的那局清掉了，也沒有「繼續上一局」；按開始是新的一局", async ({ page }) => {
  test.setTimeout(120_000);
  await page.route(LOGS, (route) => route.fulfill({ status: 201, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true }) }));
  await page.goto(`./?test=1&scenario=e2e&ai=0&tps=400&logs=${encodeURIComponent(LOGS)}`);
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
  await away("visible");
  await page.evaluate(() => window.__proto?.game?.resume());
  await page.getByRole("button", { name: "選單" }).tap();
  await page.getByRole("button", { name: "投降" }).tap();
  await page.getByRole("dialog").getByRole("button", { name: "投降" }).tap();
  const result = page.getByRole("dialog", { name: "失敗" });
  await expect(result).toBeVisible();
  const ended = await tick(page);
  await result.getByRole("button", { name: "回開局畫面" }).tap();
  await freshStartScreen(page);
  await expect.poll(() => saved(page), { timeout: 15_000 }).toBeNull();
  // The ended game let go, 繼續上一局 looked for: none.
  await expect.poll(() => page.evaluate(() => window.__proto?.game === undefined), { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(500);
  await expect(page.getByRole("button", { name: /^繼續上一局/ })).toBeHidden();
  // Nothing kept for a page opened again either: saved() reads the store the start screen reads as the page opens (not
  // reloaded here: WebKit tells a fetch the reload cut off, 有新版本's version.json, as a page error).
  expect(await saved(page)).toBeNull();
  await page.locator("#start-game").tap();
  await page.waitForFunction(() => window.__proto?.ready === true && window.__proto.screen === "battle");
  expect(await tick(page)).toBeLessThan(ended);
  await expect(page.getByRole("dialog", { name: "失敗" })).toBeHidden();
});
