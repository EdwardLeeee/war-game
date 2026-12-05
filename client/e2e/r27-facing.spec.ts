// 哨所轉向 (R27, the user 2026-11-27: B 八方向; design/r27/spec.md, ui's boards R27-02): placing an outpost, its preview
// faces the ground's own way (自動 and why under it), 旋轉 left of ✓ turns it 45 degrees clockwise (轉過), round again
// to the ground's way is 自動 again; ✓ sends build's dir. Our outpost's panel has 轉向 last (going up too): face, 已轉向.
// With a mouse, R does either. The fake world (?mock=1) with outposts, which face as the simulation's do.

import { expect, type Page, test } from "@playwright/test";
import { selectForCommands, shot, watchErrors } from "./helpers.ts";
import { tap } from "./touch.ts";

const OUTPOST = 12;
// hide=1: the 3 × 3 outpost men hide in (D-119), as the simulation's. res=0.5: the battlefield drawn at half (the page's
// layout as the device's): at the app's 3 the players' 2 made every tap 5–7 s on CI (run 47505884266: 11 taps, past 120 s).
const URL = "./?test=1&mock=1&r7=1&outpost=1&hide=1&tps=20&ui=r6&res=0.5";

const placement = (page: Page) => page.evaluate(() => window.__proto?.game?.placement() ?? null);
const sent = (page: Page) => page.evaluate(() => (window.__proto?.game?.sent() ?? []) as Record<string, unknown>[]);
const lastOrder = async (page: Page) => (await sent(page)).filter((c) => c.auto !== true).at(-1);
const buildings = (page: Page) => page.evaluate(() => window.__proto?.game?.buildings() ?? []);
const centre = (page: Page, x: number, y: number) => page.evaluate(([cx, cy]) => window.__proto?.game?.centerOn(cx, cy, 1), [x, y] as const);
const toScreen = (page: Page, x: number, y: number) => page.evaluate(([cx, cy]) => window.__proto?.game?.cellToScreen(cx, cy) ?? { x: 0, y: 0 }, [x, y] as const);

async function start(page: Page): Promise<void> {
  await page.goto(URL);
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
}

/** 建造 → 哨所, then a tap where it may go (its middle under the finger): the preview there, ✓ ✗ and 旋轉 beside it. */
async function placeOutpost(page: Page): Promise<{ x: number; y: number }> {
  await selectForCommands(page, []);
  await page.getByRole("button", { name: "建造" }).tap();
  await page.getByRole("button", { name: /^哨所/ }).tap();
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.mode())).toBe("place:dragging");
  const home = await page.evaluate(() => window.__proto?.game?.home() ?? { cx: 20, cy: 70 });
  const spot = await page.evaluate(([x, y]) => window.__proto?.game?.buildSpotNear(12, x, y) ?? null, [home.cx + 8, home.cy - 6] as const);
  if (spot === null) throw new Error("nowhere for an outpost");
  await centre(page, spot.x + 1, spot.y + 3);
  await tap(page, await toScreen(page, spot.x + 1, spot.y + 1));
  await expect.poll(async () => await placement(page)).toMatchObject({ cellX: spot.x, cellY: spot.y, valid: true, phase: "confirm" });
  return spot;
}

test.describe("手機（app 尺寸）", () => {
  test.use({ viewport: { width: 932, height: 430 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  test("放哨所：預覽下寫「自動」和原因；旋轉在打勾左邊、一樣大；按一次轉 45°、寫「轉過」；轉一圈回到自動；打勾帶著朝向蓋下去", async ({ page }, info) => {
    // 33 s on 1 CPU here (WebKit, res=0.5), about 50 on CI (1.5 times as slow): twice that.
    test.setTimeout(100_000);
    const check = watchErrors(page);
    await start(page);
    const spot = await placeOutpost(page);
    const label = page.locator(".place-facing");
    await expect(label).toBeVisible();
    await expect(label.locator("b")).toHaveText("自動");
    await expect(label.locator(".why")).toHaveText(/^(擋住橋頭|擋住窄路|背對主城)$/);
    const f0 = (await placement(page))?.facing;
    if (f0 === null || f0 === undefined) throw new Error("no facing");
    expect(f0).toMatchObject({ auto: true, dir: f0.ground });
    // 旋轉 left of ✓, the same size, all in the safe area (left 59, right 59, bottom 20).
    const rotate = page.locator(".place-confirm").getByRole("button", { name: "旋轉" });
    const ok = page.locator(".place-confirm").getByRole("button", { name: "確定蓋在這裡" });
    const r = await rotate.boundingBox();
    const o = await ok.boundingBox();
    if (r === null || o === null) throw new Error("no buttons");
    expect(r.x + r.width).toBeLessThanOrEqual(o.x);
    expect(Math.abs(r.y - o.y)).toBeLessThan(1);
    expect([r.width, r.height]).toEqual([o.width, o.height]);
    expect(r.width).toBeGreaterThanOrEqual(44);
    expect(r.x).toBeGreaterThanOrEqual(59);
    // Under the preview: its middle across within a cell of the footprint's.
    const l = await label.boundingBox();
    const mid = await toScreen(page, spot.x + 1, spot.y + 1);
    expect(Math.abs((l?.x ?? 0) + (l?.width ?? 0) / 2 - mid.x)).toBeLessThan(20);
    expect(l?.y ?? 0).toBeGreaterThan(mid.y);
    await shot(page, info, "r27-01-auto");
    // Once: 45 degrees clockwise, 轉過.
    await rotate.tap();
    await expect.poll(async () => (await placement(page))?.facing).toMatchObject({ dir: (f0.ground + 1) % 8, auto: false });
    await expect(label.locator("b")).toHaveText("轉過");
    await expect(label.locator(".why")).toHaveText("按「旋轉」轉回去");
    await shot(page, info, "r27-02-turned");
    // Seven more: round to the ground's own way, 自動 again.
    for (let k = 0; k < 7; k++) await rotate.tap();
    await expect.poll(async () => (await placement(page))?.facing).toMatchObject({ dir: f0.ground, auto: true });
    await expect(label.locator("b")).toHaveText("自動");
    // Once more, and ✓: built that way.
    await rotate.tap();
    await ok.tap();
    const dir = (f0.ground + 1) % 8;
    await expect.poll(() => lastOrder(page)).toMatchObject({ c: "build", type: OUTPOST, x: spot.x, y: spot.y, dir });
    await expect.poll(async () => (await buildings(page)).find((b) => b.type === OUTPOST && b.cx === spot.x && b.cy === spot.y)?.facing).toBe(dir);
    await expect(label).toBeHidden();
    await expect(rotate).toBeHidden();
    check();
  });

  test("蓋好以前也能轉：選自己的哨所，面板那一排最後是「轉向」；按了轉 45°（face），訊息條「已轉向」打勾", async ({ page }, info) => {
    // 19 s on 1 CPU here (res=0.5), about 30 on CI: the default 60.
    const check = watchErrors(page);
    await start(page);
    const spot = await placeOutpost(page);
    await page.locator(".place-confirm").getByRole("button", { name: "確定蓋在這裡" }).tap();
    await expect.poll(async () => (await buildings(page)).find((b) => b.type === OUTPOST && b.cx === spot.x && b.cy === spot.y)).toBeDefined();
    const id = (await buildings(page)).find((b) => b.type === OUTPOST && b.cx === spot.x && b.cy === spot.y)?.id ?? -1;
    const before = (await buildings(page)).find((b) => b.id === id)?.facing ?? -1;
    await page.evaluate(() => window.__proto?.game?.pause());
    await page.evaluate(() => window.__proto?.game?.select([]));
    await tap(page, await toScreen(page, spot.x + 1, spot.y + 1));
    await expect.poll(() => page.evaluate(() => window.__proto?.game?.selection().building ?? null)).toBe(id);
    const row = page.locator(".sel-info .sel-garrison").filter({ has: page.getByRole("button", { name: "堅守" }) });
    const turn = row.getByRole("button", { name: "轉向" });
    await expect(turn).toBeVisible();
    // Last, after 堅守.
    expect(await row.getByRole("button").last().getAttribute("aria-label")).toBe("轉向");
    await shot(page, info, "r27-04-panel-turn");
    await turn.tap();
    await expect.poll(() => lastOrder(page)).toMatchObject({ c: "face", building: id, dir: (before + 1) % 8 });
    const said = page.locator(".toast.toast-ok");
    await expect(said).toContainText("已轉向");
    await page.getByRole("button", { name: "繼續", exact: true }).tap();
    await expect.poll(async () => (await buildings(page)).find((b) => b.id === id)?.facing).toBe((before + 1) % 8);
    await shot(page, info, "r27-05-turned-toast");
    check();
  });
});

test.describe("八個朝向牆上都有兵", () => {
  test.use({ viewport: { width: 932, height: 430 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });

  // ceo 2026-12-05 (R27-04's shot had none on 4 and 6: too few spearmen for eight, not the picture): each facing's own
  // stand_m (spec section 2) puts the crew on its wall, the diagonals' on their smaller walls. The real pictures.
  test("同一座哨所、牆上 3 名，轉過八個朝向，每個朝向牆上都畫出 3 名", async ({ page }) => {
    // 36 s on CI (run 47505884266, before res=0.5), 24 on 1 CPU here: twice CI's.
    test.setTimeout(75_000);
    const check = watchErrors(page);
    await page.goto(`${URL}&art=x3`);
    await page.getByRole("button", { name: "開始" }).tap();
    await page.waitForFunction(() => window.__proto?.ready === true);
    const home = await page.evaluate(() => window.__proto?.game?.home() ?? { cx: 20, cy: 70 });
    const spot = await page.evaluate(([x, y]) => window.__proto?.game?.buildSpotNear(12, x, y) ?? null, [home.cx + 8, home.cy - 6] as const);
    if (spot === null) throw new Error("nowhere for an outpost");
    await page.evaluate(([x, y]) => window.__proto?.game?.centerOn(x, y, 2), [spot.x + 1.5, spot.y + 1.5] as const);
    // Those drawn on walls here before ours (another's outpost in view).
    await page.waitForTimeout(500);
    const before = (await page.evaluate(() => window.__proto?.game?.crew()))?.drawn ?? 0;
    const id = await page.evaluate(([x, y]) => window.__proto?.game?.addBuilding(12, x, y) ?? -1, [spot.x, spot.y] as const);
    const men: number[] = [];
    for (let i = 0; i < 3; i++) men.push(await page.evaluate(([x, y]) => window.__proto?.game?.addUnit(1, x, y) ?? -1, [spot.x + i, spot.y + 4] as const));
    await page.evaluate(([u, b]) => window.__proto?.game?.send({ c: "post", u, building: b }), [men, id] as const);
    await expect.poll(async () => (await buildings(page)).find((b) => b.id === id)?.soldiers, { timeout: 30_000 }).toBe(3);
    for (let k = 0; k < 8; k++) {
      await page.evaluate(([b, d]) => window.__proto?.game?.send({ c: "face", building: b, dir: d }), [id, k] as const);
      await expect.poll(async () => (await buildings(page)).find((b) => b.id === id)?.facing).toBe(k);
      await expect.poll(async () => ((await page.evaluate(() => window.__proto?.game?.crew()))?.drawn ?? 0) - before, { message: `facing ${k}` }).toBe(3);
    }
    check();
  });
});

test.describe("電腦（滑鼠）", () => {
  test.use({ viewport: { width: 1366, height: 768 }, isMobile: false, hasTouch: false, deviceScaleFactor: 1 });

  test("R 鍵：放哨所時等於「旋轉」，選了哨所時等於「轉向」；兩顆都標 R", async ({ page }) => {
    test.skip(test.info().project.name !== "chromium", "a mouse: Chromium");
    const check = watchErrors(page);
    await page.goto(URL);
    await page.getByRole("button", { name: "開始" }).click();
    await page.waitForFunction(() => window.__proto?.ready === true);
    await page.evaluate(() => window.__proto?.game?.select([]));
    await page.getByRole("button", { name: "建造" }).click();
    await page.getByRole("button", { name: /^哨所/ }).click();
    const home = await page.evaluate(() => window.__proto?.game?.home() ?? { cx: 20, cy: 70 });
    const spot = await page.evaluate(([x, y]) => window.__proto?.game?.buildSpotNear(12, x, y) ?? null, [home.cx + 8, home.cy - 6] as const);
    if (spot === null) throw new Error("nowhere for an outpost");
    await centre(page, spot.x + 1, spot.y + 3);
    const p = await toScreen(page, spot.x + 1, spot.y + 1);
    await page.mouse.click(p.x, p.y);
    await expect.poll(async () => (await placement(page))?.phase).toBe("confirm");
    const rotate = page.locator(".place-confirm").getByRole("button", { name: "旋轉" });
    await expect(rotate.locator(".hk")).toHaveText("R");
    const f0 = (await placement(page))?.facing?.dir ?? -1;
    await page.keyboard.press("r");
    await expect.poll(async () => (await placement(page))?.facing?.dir).toBe((f0 + 1) % 8);
    await page.locator(".place-confirm").getByRole("button", { name: "確定蓋在這裡" }).click();
    await expect.poll(async () => (await buildings(page)).find((b) => b.type === OUTPOST && b.cx === spot.x && b.cy === spot.y)).toBeDefined();
    const id = (await buildings(page)).find((b) => b.type === OUTPOST && b.cx === spot.x && b.cy === spot.y)?.id ?? -1;
    await page.evaluate(() => window.__proto?.game?.select([]));
    await page.mouse.click(p.x, p.y);
    await expect.poll(() => page.evaluate(() => window.__proto?.game?.selection().building ?? null)).toBe(id);
    const turn = page.locator(".sel-info").getByRole("button", { name: "轉向" });
    await expect(turn.locator(".hk")).toHaveText("R");
    const before = (await buildings(page)).find((b) => b.id === id)?.facing ?? -1;
    await page.keyboard.press("r");
    await expect.poll(() => lastOrder(page)).toMatchObject({ c: "face", building: id, dir: (before + 1) % 8 });
    check();
  });
});
