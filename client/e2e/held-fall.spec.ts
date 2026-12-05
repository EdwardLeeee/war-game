// 選取的兵倒下，不算玩家換了選取 (ceo 2026-12-06): only the player's own change of what is selected (a tap, a box, 編隊,
// 閒置, a double tap, one taken out in the panel) builds the panels again at once. One of those selected fallen, gone into
// a building or left to 留守, or all of them, is the same selection whose state changed: not built again under a finger
// (its button would go, and its click with it), its scroll kept. Here, in the fake world (its units fall when told), the
// app's screen: a soldier of those selected falls while a command button is held; the click still comes to that button.

import { expect, type Page, test } from "@playwright/test";
import { watchErrors } from "./helpers.ts";

const ME = 0;
const FARMER = 0;

// The app's screen, 1 × (what is measured is the panels, not the pixels: at 3 × WebKit drew a frame in up to 0.7 s here,
// and a hold past 4 s is built again as before the hold).
test.use({ viewport: { width: 932, height: 430 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
test.describe.configure({ timeout: 120_000 });
/**
 * What waits for a frame (the panels are built on frames): at 1.5 CPUs beside another test, WebKit's came up to 13 s
 * apart here.
 */
const FRAME = { timeout: 30_000 };

let checkErrors: () => void;
test.beforeEach(({ page }) => {
  checkErrors = watchErrors(page);
});
test.afterEach(() => {
  checkErrors();
});

/** A game in the fake world, going (a unit taken out shows with its next tick); our soldiers selected, their ids. */
async function soldiersSelected(page: Page, more = ""): Promise<number[]> {
  await page.goto(`./?test=1&mock=1&tps=20&res=0.5${more}`);
  await page.getByRole("button", { name: "開始", exact: true }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true && window.__proto.screen === "battle");
  await page.waitForFunction(() => (window.__proto?.game?.header().tick ?? 0) > 5);
  const ids = await page.evaluate(
    ([me, farmer]) => {
      const g = window.__proto?.game;
      if (g === undefined) return [];
      const ids = g
        .units()
        .filter((u) => u.owner === me && u.type !== farmer)
        .map((u) => u.id)
        .sort((a, b) => a - b);
      g.select(ids);
      return ids;
    },
    [ME, FARMER] as const,
  );
  expect(ids.length, "soldiers of ours").toBeGreaterThanOrEqual(2);
  await page.evaluate(() => window.__proto?.game?.holdMax(60_000));
  // The command area built for them (the soldiers' row: 攻擊 移動 … 更多).
  await expect.poll(() => page.evaluate(() => document.querySelector<HTMLElement>(".cmds")?.dataset.selection), FRAME).toBe(ids.join(","));
  await expect(page.getByRole("button", { name: /^攻擊/ })).toBeVisible(FRAME);
  return ids;
}

/**
 * From now: the nodes taken out of the command area and of the selection's bar (built again), and the clicks on `button`
 * itself (the one under the finger: a new one made in its place is not it).
 */
async function watch(page: Page, button: string): Promise<void> {
  await page.evaluate((name) => {
    const w = window as unknown as { __cmds: number; __bar: number; __clicks: number };
    w.__cmds = 0;
    w.__bar = 0;
    w.__clicks = 0;
    const out = (key: "__cmds" | "__bar") => (l: MutationRecord[]) => (w[key] += l.reduce((n, m) => n + m.removedNodes.length, 0));
    const cmds = document.querySelector(".cmds");
    if (cmds !== null) new MutationObserver(out("__cmds")).observe(cmds, { childList: true });
    const bar = document.querySelector(".sel-bar");
    if (bar !== null) new MutationObserver(out("__bar")).observe(bar, { childList: true });
    const b = [...document.querySelectorAll<HTMLButtonElement>(".cmds button")].find((e) => new RegExp(`^${name}`).test(e.textContent?.trim() ?? ""));
    b?.addEventListener("click", () => w.__clicks++);
  }, button);
}

const count = (page: Page, name: "__cmds" | "__bar" | "__clicks") => page.evaluate((n) => (window as unknown as Record<string, number>)[n], name);
const selected = (page: Page) => page.evaluate(() => window.__proto?.game?.selection().units ?? []);

/**
 * Holds `name` (the mouse: Playwright holds no finger), `fall` falls meanwhile; nothing built again; then lets go. Held as
 * long as the fallen take to be out of the selection, then 2 frames and 250 ms more: the panels are looked at on frames,
 * every 100 ms at most (hud.ts UPDATE_MS; 1 frame on: built again after it, 1 run in 6 with them built as before). A press
 * holds 4 s at most (press-hold.ts), longer here (soldiersSelected): at 1.5 CPUs beside another test, WebKit drew its
 * first frame of the hold 2 s in.
 */
async function holdWhileFalling(page: Page, name: RegExp, fall: number[], left: number[]): Promise<void> {
  const b = await page.getByRole("button", { name }).boundingBox();
  if (b === null) throw new Error(`no ${name}`);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  // From now, each frame: out of the selection yet, and the frames since (the panels are built on frames).
  await page.evaluate(
    ([ids, after]) => {
      const w = window as unknown as { __cmds: number; __bar: number; __at: number; __after: number; __out: number; __done: boolean };
      w.__cmds = 0;
      w.__bar = 0;
      w.__at = performance.now();
      w.__after = -1;
      w.__done = false;
      const loop = () => {
        const now = window.__proto?.game?.selection().units.join(",") ?? "";
        if (w.__after < 0 && now === after) w.__out = performance.now();
        if (w.__after >= 0 || now === after) w.__after++;
        w.__done = w.__after >= 2 && performance.now() - w.__out >= 250;
        if (!w.__done) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      window.__proto?.game?.remove(ids);
    },
    [fall, left.join(",")] as const,
  );
  await page.waitForFunction(() => (window as unknown as { __done: boolean }).__done, null, { ...FRAME, polling: 50 });
  const built = await page.evaluate(() => {
    const w = window as unknown as { __cmds: number; __bar: number; __at: number };
    return { cmds: w.__cmds, bar: w.__bar, heldMs: Math.round(performance.now() - w.__at) };
  });
  await page.mouse.up();
  expect(await selected(page)).toEqual(left);
  // The click first (what the player loses), then why.
  await expect.poll(() => count(page, "__clicks"), { timeout: 2_000, message: `the click on the button held (taken out under the finger: ${JSON.stringify(built)})` }).toBe(1);
  expect(built.cmds, "the command area not built again under the finger").toBe(0);
  expect(built.bar, "the selection's bar not built again under the finger").toBe(0);
}

test("按著攻擊時選取的兵倒下一名：按著時指令區和選取列都不重建；放開，click 送到同一顆攻擊、進入攻擊模式，之後選取剩下的", async ({ page }) => {
  const ids = await soldiersSelected(page);
  await watch(page, "攻擊");
  const left = ids.slice(1);
  await holdWhileFalling(page, /^攻擊/, [ids[0]], left);
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.mode()), FRAME).toBe("advance");
  // Built again once let go (攻擊's mode is another page of it): for those left.
  await expect.poll(() => page.evaluate(() => document.querySelector<HTMLElement>(".cmds")?.dataset.selection), FRAME).toBe(left.join(","));
});

test("按著更多裡的堅守時選取的兵全部倒下：按著時都不重建；放開，click 送到、不出錯（命令裡的兵模擬會略過）；之後選取列收起", async ({ page }) => {
  const ids = await soldiersSelected(page);
  await page.getByRole("button", { name: /^更多/ }).tap();
  const hold = page.getByRole("button", { name: /^堅守/ });
  await expect(hold).toBeVisible(FRAME);
  await watch(page, "堅守");
  const before = await page.evaluate(() => window.__proto?.game?.sent().length ?? 0);
  await holdWhileFalling(page, /^堅守/, ids, []);
  // The button acts on those it was built for: all fallen, the simulation takes none of them (core/commands.ts ownUnits).
  // The player's only (not the game's own: 自動訓練…).
  const sent = await page.evaluate((n) => ((window.__proto?.game?.sent() ?? []).slice(n) as { c: string; u?: number[]; auto?: boolean }[]).filter((c) => c.auto !== true), before);
  expect(sent.map((c) => c.c)).toEqual(["stop", "stance"]);
  expect(sent[0].u).toEqual(ids);
  // Let go: nothing selected any more, the bar and the soldiers' row gone.
  await expect(page.locator(".sel-bar")).toBeHidden(FRAME);
  await expect(page.getByRole("button", { name: /^攻擊/ })).toBeHidden(FRAME);
});

test("按著攻擊時選取的兵全部倒下：放開，click 送到；沒有人可以攻擊，不進攻擊模式，選取列收起", async ({ page }) => {
  const ids = await soldiersSelected(page);
  await watch(page, "攻擊");
  await holdWhileFalling(page, /^攻擊/, ids, []);
  // 攻擊 with nobody selected does nothing (as 移動: retreatSelection), no prompt over the battlefield.
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__proto?.game?.mode())).toBe("normal");
  await expect(page.locator(".sel-bar")).toBeHidden(FRAME);
  await expect(page.getByRole("button", { name: /^攻擊/ })).toBeHidden(FRAME);
});

test("按著進駐時選取的兵全部倒下：放開，click 送到；沒有人可以進駐，不進進駐模式、沒有標籤", async ({ page }) => {
  // 進駐 on (outposts, towers, the main city taking ranged), as cursor.spec.
  const ids = await soldiersSelected(page, "&r7=1&outpost=1&hide=1");
  await watch(page, "進駐");
  await holdWhileFalling(page, /^進駐/, ids, []);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__proto?.game?.mode())).toBe("normal");
  expect(await page.locator(".enter-layer .enter-arrow, .enter-layer button").count()).toBe(0);
  await expect(page.locator(".sel-bar")).toBeHidden(FRAME);
});
