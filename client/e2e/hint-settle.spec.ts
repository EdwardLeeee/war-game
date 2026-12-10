// 開局提示 after the battlefield has settled (game/settle.ts, ceo 2026-12-10, A′). The first frames' costs (地面快取's
// first picture, then a frame or two with new state) came in the frames right after the hint opened: under 載入中 only
// 2 frames with the ground were drawn, so the picture was taken after it went. A 知道了 tapped then reached the page
// 1.28 s late and was cancelled (mobile's runs 48481557234 and 48349503741, the app's simulator). Now 載入中 stays up,
// the game paused, until the paused snapshot is drawn, the picture taken and in use, and 3 frames came under 50 ms
// apart (at most 3 s), and goes in the same frame as the hint comes.
//
// The test page with 2 倍 art and its realistic ground (as ground-cache.spec.ts): each frame, from the page's own rAF, whether 載入中 and the hint
// are on screen, the game paused and 地面快取's picture in use.

import { expect, test } from "@playwright/test";
import { watchErrors } from "./helpers.ts";

type Frame = { t: number; start: boolean; hint: boolean; paused: boolean; cache: boolean; taken: number };

let checkErrors: () => void;

test.beforeEach(({ page }) => {
  checkErrors = watchErrors(page);
});

test.afterEach(() => {
  checkErrors();
});

test("開局提示：載入中等戰場畫穩（暫停、地面快取拍好在用）才換成提示，同一個畫面換，中間沒有空檔；提示開著時快取不再重拍", async ({ page, browserName }) => {
  test.setTimeout(240_000);
  await page.addInitScript(() => {
    type Hook = { game?: { header(): { paused: boolean }; groundCache(): { shown: boolean; taken: number } | null } };
    const w = window as unknown as { __frames: Frame[]; __proto?: Hook };
    w.__frames = [];
    const look = () => {
      const g = w.__proto?.game;
      const start = document.getElementById("start");
      const hint = document.querySelector(".town-hint");
      const gc = g?.groundCache() ?? null;
      if (g !== undefined)
        w.__frames.push({
          t: performance.now(),
          start: start !== null && !start.hidden,
          hint: hint !== null && hint.getClientRects().length > 0,
          paused: g.header().paused,
          cache: gc?.shown === true,
          taken: gc?.taken ?? -1,
        });
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto("./?test=1&hint=1&ground=real&art=x2&ai=0");
  await page.getByRole("button", { name: "開始" }).tap();
  const ok = page.locator(".town-hint").getByRole("button", { name: "知道了" });
  await ok.waitFor({ state: "visible", timeout: 120_000 });
  // 知道了 at once, as a player who knows it; how soon it shut is written, not checked: here it tells little (WebKit
  // 0.48–0.97 s with the wait, 0.49–1.78 s without; Chromium 4.7–5.4 s both ways, its container's compositing; 4 each).
  const tapped = Date.now();
  await ok.tap();
  await expect(page.locator(".town-hint")).toBeHidden();
  const closeMs = Date.now() - tapped;
  const settle = await page.evaluate(() => (window as unknown as { __proto?: { hintSettle?: { reason: string; ms: number; frames: number; taken: number } | null } }).__proto?.hintSettle ?? null);
  const frames = await page.evaluate(() => (window as unknown as { __frames: Frame[] }).__frames);
  const first = frames.findIndex((f) => f.hint);
  const gapsOf = (fs: Frame[]) => fs.slice(1).map((f, i) => Math.round(f.t - fs[i].t));
  const around = first > 0 ? `; frames' gaps, the 4 before the hint ${gapsOf(frames.slice(Math.max(0, first - 4), first + 1)).join(" ")}, after it ${gapsOf(frames.slice(first, first + 5)).join(" ")}` : "";
  const why = `settle ${JSON.stringify(settle)}, 知道了 closed ${closeMs} ms after the tap${around}`;
  console.log(`hint-settle: ${why}`);
  expect(first, why).toBeGreaterThan(0);
  // The frame the hint came in: 載入中 gone in it, the frame before still 載入中 (no frame with neither).
  expect(frames[first].start, why).toBe(false);
  expect(frames[first - 1].start, why).toBe(true);
  // Settled under 載入中: paused, the ground's picture taken and in use (with the fix off: taken 0 here, the picture
  // taken in the frame after).
  expect(frames[first], why).toMatchObject({ paused: true, cache: true });
  expect(frames[first].taken, why).toBeGreaterThan(0);
  expect(settle?.taken ?? 0, why).toBeGreaterThan(0);
  // Not taken again while the hint was up: its first frames cost nothing new.
  const during = frames.filter((f) => f.hint);
  expect(Math.max(...during.map((f) => f.taken)), why).toBe(frames[first].taken);
  // When it settled (not at its 3 s), no frame after the hint came more than 650 ms after the one before, until 知道了:
  // twice the most measured, WebKit two pages at once as CI runs them (the frame right after the hint 79–310 ms, 12
  // runs; with the wait off 484–2326 ms, 6 runs: this alone does not tell them apart, the checks above do).
  // WebKit's only (the app's): Chromium in a container draws every 150–345 ms after the hint with the wait or without
  // it (its compositing; 3 runs each), and may still settle on three ~150 ms frames in a row.
  if (settle?.reason === "settled" && browserName === "webkit") {
    const gaps = gapsOf(during);
    expect(Math.max(0, ...gaps), `${why}; frames after the hint ${gaps.join(" ")}`).toBeLessThan(650);
  }
});
