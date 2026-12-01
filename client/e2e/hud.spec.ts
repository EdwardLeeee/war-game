// The interface shell on the fake world (?test=1&mock=1, fixed layout), in WebKit and
// Chromium at iPhone landscape size: the gesture-table rows for the minimap, control groups
// and idle farmers, and every piece of the temporary interface (GDD §10 草稿). The prototype's
// (?ui=proto) since 正式介面 is the default (R24-01, D-150); 正式介面's own: r6*.spec, r24-bar.spec.

import { expect, type Locator, type Page, test } from "@playwright/test";
import { armyButton, expectNotSaid, expectSaid, formalOn, FULL_SCREEN, hintTownOf, injectSafeArea, INTERACTIVE, IPHONE_SAFE, keepControls, openBox, openPanel, recordToasts, resText, saidMark, saveGroup, selectForCommands, shot, tapOwnBuilding, visibleBoxes, watchErrors, watchToasts } from "./helpers.ts";
import { doubleTap, doubleTapOn, longPress, longPressOn, tap, tapOn } from "./touch.ts";

// Fake-world layout (src/mock/mock-port.ts), in cells.
const SPEAR = { x: 22, y: 68 };
const BARRACKS = { x: 4, y: 74, size: 3 };
const MAIN_CITY = { x: 8, y: 80, size: 4 };
const SIZE = 96;
const GROUP_1 = ".groups > button:nth-child(1)";
const GROUP_2 = ".groups > button:nth-child(2)";

let checkErrors: () => void;

test.beforeEach(async ({ page }) => {
  await watchToasts(page);
  checkErrors = watchErrors(page);
  await page.goto("./?test=1&mock=1&ui=proto");
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  await centre(page, 22, 71);
});

test.afterEach(() => {
  checkErrors();
});

const centre = (page: Page, x: number, y: number, scale = 1) =>
  page.evaluate(([x, y, s]) => window.__proto?.game?.centerOn(x, y, s), [x, y, scale] as const);
const at = (page: Page, c: { x: number; y: number }) => page.evaluate(([x, y]) => window.__proto?.game?.cellToScreen(x, y) ?? { x: 0, y: 0 }, [c.x, c.y] as const);
const selection = (page: Page) => page.evaluate(() => window.__proto?.game?.selection());
const lastSent = (page: Page) => page.evaluate(() => window.__proto?.game?.sent().at(-1) as Record<string, unknown> | undefined);
const units = (page: Page) => page.evaluate(() => window.__proto?.game?.units() ?? []);
const select = (page: Page, ids: number[]) => page.evaluate((u) => window.__proto?.game?.select(u), ids);
/** The cell at the centre of the screen. */
async function centreCell(page: Page): Promise<{ x: number; y: number }> {
  const c = await page.evaluate(() => window.__proto?.game?.centreCell());
  if (c === undefined) throw new Error("no camera");
  return c;
}
const minimapPoint = (c: { x: number; y: number }) => [(c.x + 0.5) / SIZE, (c.y + 0.5) / SIZE] as const;
/** The minimap in sight: 正式介面 keeps it behind 地圖 (R6-13), the prototype always shows it. */
async function showMinimap(page: Page): Promise<void> {
  if ((await formalOn(page)) && (await page.locator(".minimap.closed").count()) > 0) await page.locator(".map-btn").tap();
  await expect(page.locator(".minimap")).toBeVisible();
  // Open, and done growing (it grows from its closed size): a point on it is the cell it shows.
  const width = () => page.evaluate(() => document.querySelector(".minimap")?.getBoundingClientRect().width ?? 0);
  let was = -1;
  await expect.poll(async () => {
    const w = await width();
    const still = w === was;
    was = w;
    return still && !(await page.locator(".minimap.closed").count());
  }).toBe(true);
}
/** This test's page again in the prototype interface (?ui=proto): for what only it has (重設, D-087), or only it says so. */
async function asProto(page: Page, flags = ""): Promise<void> {
  await page.goto(`./?test=1&mock=1&ui=proto${flags}`);
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  await centre(page, 22, 71);
}

/** A point inside the small town at (30, 66) where a tap picks the town itself (not a soldier or a tree). */
async function townSpot(page: Page): Promise<{ x: number; y: number }> {
  for (const [dx, dy] of [[0, 0], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [0, 2], [-2, 0], [0, -2], [2, 2], [-2, -2]]) {
    const p = await at(page, { x: 30.5 + dx, y: 66.5 + dy });
    if ((await page.evaluate(([x, y]) => window.__proto?.game?.pickAt(x, y) ?? null, [p.x, p.y] as const)) === "town") return p;
  }
  throw new Error("no open ground inside the town");
}

const sent = (page: Page) => page.evaluate(() => (window.__proto?.game?.sent() ?? []) as Record<string, unknown>[]);
/** The last order of the player's own hand (撤退 is followed by the interface's 堅守, D-061). */
const lastOrder = async (page: Page) => (await sent(page)).filter((c) => c.auto !== true).at(-1);
const garrison = (page: Page, town: number) => page.evaluate((t) => window.__proto?.game?.garrison(t) ?? [], town);
const place = (page: Page, ids: number[], cells: { x: number; y: number }[]) => page.evaluate(([i, c]) => window.__proto?.game?.place(i, c), [ids, cells] as const);
/** Whether the message strip is drawn on top at its centre, not behind the selection info or a dialog. */
const toastOnTop = (page: Page) =>
  page.evaluate(() => {
    const t = document.querySelector<HTMLElement>(".toast");
    if (t === null || t.hidden) return false;
    // Taps go through most of the interface: let everything take this one hit test, to find what is drawn on top.
    const all = document.createElement("style");
    all.textContent = "#hud * { pointer-events: auto !important; }";
    document.head.appendChild(all);
    const r = t.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    all.remove();
    return hit !== null && t.contains(hit);
  });
/** How many lines a piece of text takes (the line height is 1.15 times the font size). */
const lines = (l: Locator) => l.evaluate((e) => Math.round(e.getBoundingClientRect().height / (parseFloat(getComputedStyle(e).fontSize) * 1.15)));
const groupInfo = (page: Page) => page.evaluate(() => window.__proto?.game?.groupInfo() ?? []);
const remove = (page: Page, ids: number[]) => page.evaluate((i) => window.__proto?.game?.remove(i), ids);

async function ownIds(page: Page, types: number[]): Promise<number[]> {
  const me = await page.evaluate(() => window.__proto?.game?.me() ?? 0);
  return (await units(page)).filter((u) => u.owner === me && types.includes(u.type)).map((u) => u.id).sort((a, b) => a - b);
}

/** A spot on screen of open ground outside the small town at (30, 66) (5 cells or more from its centre), with nothing to pick there. */
async function groundOutsideTown(page: Page): Promise<{ x: number; y: number }> {
  for (const [cx, cy] of [[25, 62], [24, 63], [25, 70], [36, 62], [36, 70], [24, 66]]) {
    const cell = await page.evaluate(([x, y]) => window.__proto?.game?.openCellNear(x, y) ?? null, [cx, cy] as const);
    if (cell === null || Math.hypot(cell.x - 30, cell.y - 66) < 5) continue;
    const p = await at(page, { x: cell.x + 0.5, y: cell.y + 0.5 });
    if ((await page.evaluate(([x, y]) => window.__proto?.game?.pickAt(x, y) ?? null, [p.x, p.y] as const)) === null) return p;
  }
  throw new Error("no open ground outside the town");
}

async function selectSpearmen(page: Page): Promise<number[]> {
  await doubleTap(page, await at(page, SPEAR));
  const ids = await ownIds(page, [1]);
  await expect.poll(() => selection(page)).toEqual({ units: ids, building: null });
  return ids;
}

for (const size of [
  { name: "工具列展開", viewport: null, who: "村民", types: [0] },
  { name: "工具列收合", viewport: FULL_SCREEN, who: "村民", types: [0] },
  // Soldiers add the stance button and its two lines of explanation (D-026); mages add 晶砲 and 自動施放.
  { name: "工具列展開", viewport: null, who: "全軍", types: [1, 2, 3] },
  { name: "工具列收合", viewport: FULL_SCREEN, who: "全軍", types: [1, 2, 3] },
]) {
  test(`介面：按鈕至少 44 pt、在安全區內、彼此不重疊（${size.name}，選了${size.who}）`, async ({ page }, info) => {
    if (size.viewport !== null) await page.setViewportSize(size.viewport);
    await injectSafeArea(page);
    // Units selected, so the command area and the selection info are showing too. Measured
    // once they are drawn (a fixed 300 ms was not always enough on WebKit: run 37512251562
    // found no stance note yet).
    const ids = await ownIds(page, size.types);
    await selectForCommands(page, ids);
    await expect(page.locator(".sel-info")).toBeVisible();
    if (size.who === "全軍") await expect(page.locator(".sel-note")).toBeVisible();
    const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
    const buttons = await visibleBoxes(page, INTERACTIVE);
    const panels = await visibleBoxes(page, ".minimap, .res-bar, .sel-info");
    for (const b of buttons) expect.soft(Math.min(b.width, b.height), `${b.label} size`).toBeGreaterThanOrEqual(44);
    const boxes = [...buttons, ...panels.map((p, i) => ({ ...p, label: ["資源列", "小地圖", "選取資訊"][i] ?? p.label }))];
    for (const b of boxes) {
      expect.soft(b.x, `${b.label} left`).toBeGreaterThanOrEqual(IPHONE_SAFE.left);
      expect.soft(b.x + b.width, `${b.label} right`).toBeLessThanOrEqual(width - IPHONE_SAFE.right);
      expect.soft(b.y + b.height, `${b.label} bottom`).toBeLessThanOrEqual(height - IPHONE_SAFE.bottom);
    }
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1;
        const nested = (x: typeof a, y: typeof a) => x.x >= y.x && x.y >= y.y && x.x + x.width <= y.x + y.width && x.y + x.height <= y.y + y.height;
        if (overlap && !nested(a, b) && !nested(b, a)) expect.soft(`${a.label} ↔ ${b.label}`, "overlapping").toBe("");
      }
    }
    // The explanation lines use the panel's full width, so they must start below the ✕.
    if (size.who === "全軍") {
      const [close] = await visibleBoxes(page, ".sel-close");
      const [note] = await visibleBoxes(page, ".sel-note");
      expect(note.y, "the stance note starts below the ✕").toBeGreaterThanOrEqual(close.y + close.height);
      const [panel] = await visibleBoxes(page, ".sel-info");
      expect(note.x + note.width, "the stance note stays inside the panel").toBeLessThanOrEqual(panel.x + panel.width);
      // 4 columns: 進攻、撤退、堅守、停止 in the first row, 隊形 and the mages' two in the second (D-050).
      const rows = new Set((await visibleBoxes(page, ".cmds button")).map((b) => Math.round(b.y)));
      expect(rows.size, "two rows of commands").toBe(2);
    }
    // 全軍撤退 (user 2026-10-01) is far from 全軍, so that one is not tapped for the other.
    const [retreatAll] = await visibleBoxes(page, ".retreat-all-btn");
    const [armyBtn] = await visibleBoxes(page, ".army-btn");
    const apart = Math.max(armyBtn.x - (retreatAll.x + retreatAll.width), retreatAll.x - (armyBtn.x + armyBtn.width), armyBtn.y - (retreatAll.y + retreatAll.height), retreatAll.y - (armyBtn.y + armyBtn.height));
    expect(apart, "全軍撤退 far from 全軍").toBeGreaterThan(100);
    await expect.poll(() => resText(page)).toMatch(/^糧 200　木 200　金 100　人口 \d+\/20　時間 \d+:\d\d$/);
    await shot(page, info, `hud-${size.who}-${width}x${height}`);
  });
}

test("開局提示：開局時說城鎮給什麼（D-135、R15-06：搶和治理各給多少，照規則的數字；沒有魔晶）、最近的城鎮在哪裡；遊戲先暫停，小地圖閃那座城鎮；看那座城鎮會跳過去（D-044）", async ({ page }, info) => {
  await page.goto("./?test=1&mock=1&hint=1");
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  const hint = page.getByRole("dialog", { name: "城鎮給什麼" });
  await expect(hint).toBeVisible();
  await expect(hint).toContainText("帶兵打倒城裡的民兵，就能選「搶」或「治理」。");
  // The fake world's towns are the simulation's (rules.towns).
  await expect(hint).toContainText(/搶：馬上拿到一大筆糧和金（小鎮各 \d+、大城各 \d+）。治理：修好之後，每分鐘都有糧和金（小鎮各 \d+、大城各 \d+），人口上限也會加（小鎮 \d+、大城 \d+）。/);
  await expect(hint).not.toContainText("魔晶");
  // The fake world's nearest small town, (18, 62), is ours already: the next one, which we can take.
  await expect(hint).toContainText(/離你的主城最近、可以攻下的小鎮在主城的(右邊|右上方|上方|左上方|左邊|左下方|下方|右下方)，約 \d+ 格/);
  const town = await hintTownOf(page);
  expect(await page.evaluate(() => window.__proto?.game?.townHint())).toEqual({ town: town.id, open: true, flashing: true });
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.header().paused), { message: "the game waits while the hint is open" }).toBe(true);
  await injectSafeArea(page);
  const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
  for (const b of await visibleBoxes(page, ".town-hint button")) {
    expect(Math.min(b.width, b.height), `${b.label} size`).toBeGreaterThanOrEqual(44);
    expect(b.x, `${b.label} left`).toBeGreaterThanOrEqual(IPHONE_SAFE.left);
    expect(b.x + b.width, `${b.label} right`).toBeLessThanOrEqual(width - IPHONE_SAFE.right);
    expect(b.y + b.height, `${b.label} bottom`).toBeLessThanOrEqual(height - IPHONE_SAFE.bottom);
  }
  await shot(page, info, "town-hint");
  // 看那座城鎮: the hint closes, the game goes on, the camera is on the town, the minimap still flashes it.
  await hint.getByRole("button", { name: "看那座城鎮" }).tap();
  await expect(hint).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.header().paused)).toBe(false);
  const c = await centreCell(page);
  expect(Math.hypot(c.x - (town.cx + 0.5), c.y - (town.cy + 0.5)), "the camera is on the town").toBeLessThan(2);
  expect(await page.evaluate(() => window.__proto?.game?.townHint())).toEqual({ town: town.id, open: false, flashing: true });
  await shot(page, info, "town-hint-look");
});

test("開局提示：每局一次；繼續這局不再出現，重來是新的一局會再出現；按知道了，遊戲繼續（D-044）", async ({ page }) => {
  await page.goto("./?test=1&mock=1&hint=1");
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  const hint = page.getByRole("dialog", { name: "城鎮給什麼" });
  await hint.getByRole("button", { name: "知道了" }).tap();
  await expect(hint).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.header().paused)).toBe(false);
  // 繼續這局: the same game, so no hint.
  await page.getByRole("button", { name: "選單" }).tap();
  await page.getByRole("button", { name: "回開局畫面" }).tap();
  await page.getByRole("button", { name: "繼續這局" }).tap();
  await expect(page.getByRole("button", { name: "繼續", exact: true })).toBeVisible();
  await expect(hint).toBeHidden();
  // 重來: a new game, and the hint again.
  await page.getByRole("button", { name: "選單" }).tap();
  await page.getByRole("button", { name: "回開局畫面" }).tap();
  await page.getByRole("button", { name: "重來" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  await expect(hint).toBeVisible();
});

test("開局提示：按不再提示，記在這台裝置上，重來、重新整理都不再跳；沒有魔晶時選單裡沒有提示那一行（R15-06）（D-044）", async ({ page }) => {
  await page.goto("./?test=1&mock=1&hint=1");
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  const hint = page.getByRole("dialog", { name: "城鎮給什麼" });
  const stored = () => page.evaluate(() => window.localStorage.getItem("war-game.proto.townHint"));
  await expect(hint).toBeVisible();
  expect(await stored(), "nothing kept before 不再提示").toBeNull();
  await hint.getByRole("button", { name: "不再提示" }).tap();
  await expect(hint).toBeHidden();
  // Without crystal 選單 has no line for it (R15-06): the message points at nothing.
  await expectSaid(page, "之後開局不會再提示");
  expect(await page.evaluate(() => (window as unknown as { __said?: { text: string }[] }).__said?.map((s) => s.text) ?? [])).not.toContain("之後開局不會再提示；選單裡的「魔晶怎麼拿」可以再看");
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.header().paused)).toBe(false);
  expect(await stored()).toBe("off");
  // 重來: a new game, and no hint (the Hud is new, so nothing points at a town).
  await page.getByRole("button", { name: "選單" }).tap();
  await page.getByRole("button", { name: "回開局畫面" }).tap();
  await page.getByRole("button", { name: "重來" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  await page.waitForTimeout(500);
  await expect(hint).toBeHidden();
  expect(await page.evaluate(() => window.__proto?.game?.townHint())).toBeNull();
  // Reloaded: kept on this device.
  await page.goto("./?test=1&mock=1&hint=1");
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  await page.waitForTimeout(500);
  await expect(hint).toBeHidden();
  expect(await page.evaluate(() => window.__proto?.game?.townHint())).toBeNull();
  // 選單: no line for the hint (R15-06), neither the old one nor any other.
  await page.getByRole("button", { name: "選單" }).tap();
  await expect(page.getByRole("dialog", { name: "選單" })).toBeVisible();
  await expect(page.getByRole("button", { name: /怎麼拿/ })).toHaveCount(0);
});

test("開局提示：按知道了、看那座城鎮不算不再提示，重新整理後還會提示（D-044）", async ({ page }) => {
  await page.goto("./?test=1&mock=1&hint=1");
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  const hint = page.getByRole("dialog", { name: "城鎮給什麼" });
  await hint.getByRole("button", { name: "看那座城鎮" }).tap();
  await expect(hint).toBeHidden();
  expect(await page.evaluate(() => window.localStorage.getItem("war-game.proto.townHint"))).toBeNull();
  await page.goto("./?test=1&mock=1&hint=1");
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  await expect(hint).toBeVisible();
  await expect(hint.getByRole("button", { name: "不再提示" })).toBeVisible();
});

for (const viewport of [null, FULL_SCREEN]) {
  test(`選單：全部的按鈕不用捲動就看得到，至少 44 pt、在安全區內（${viewport === null ? "工具列展開" : "工具列收合"}）`, async ({ page }, info) => {
    if (viewport !== null) await page.setViewportSize(viewport);
    await injectSafeArea(page);
    await page.getByRole("button", { name: "選單" }).tap();
    const menu = page.getByRole("dialog", { name: "選單" });
    await expect(menu).toBeVisible();
    const card = menu.locator(".dialog-card");
    expect(await card.evaluate((c) => c.scrollHeight - c.clientHeight), "the menu does not scroll").toBeLessThanOrEqual(1);
    const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
    const boxes = await visibleBoxes(page, ".menu button");
    // 正式介面 (D-087, R6-20): 全體回城 always here, and 設定.
    const formal = await formalOn(page);
    // D-135 (R15-06): no line for 開局提示 without crystal.
    expect(boxes.map((b) => b.label)).toEqual(formal ? ["兵種相剋", "全體回城", "電影色調：關", "設定", "量測與確定性檢查", "重來（開新的一局）", "投降", "回開局畫面", "關閉"] : ["兵種相剋", "電影色調：關", "量測與確定性檢查", "重來（開新的一局）", "投降", "回開局畫面", "關閉"]);
    for (const b of boxes) {
      expect(Math.min(b.width, b.height), `${b.label} size`).toBeGreaterThanOrEqual(44);
      expect(b.x, `${b.label} left`).toBeGreaterThanOrEqual(IPHONE_SAFE.left);
      expect(b.x + b.width, `${b.label} right`).toBeLessThanOrEqual(width - IPHONE_SAFE.right);
      expect(b.y, `${b.label} top`).toBeGreaterThanOrEqual(IPHONE_SAFE.top);
      expect(b.y + b.height, `${b.label} bottom`).toBeLessThanOrEqual(height - IPHONE_SAFE.bottom);
    }
    await shot(page, info, `menu-${width}x${height}`);
  });
}

test("離民兵太近：放建築的預覽在還有民兵的中立城鎮 12 格內時，提示列多一行警告，✓ 照樣蓋得下去；遠一點就沒有（ceo，D-044）", async ({ page }, info) => {
  const towns = await page.evaluate(() => window.__proto?.game?.towns() ?? []);
  // The fake world's neutral town (30, 66) still has its militia.
  const held = towns.find((t) => t.cx === 30 && t.cy === 66);
  expect(held).toMatchObject({ state: 0, militia: 3 });
  await centre(page, 24, 72);
  await selectForCommands(page, []);
  await page.getByRole("button", { name: "建造" }).tap();
  await page.getByRole("button", { name: /^民居/ }).tap();
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.mode())).toBe("place:dragging");
  const warning = page.getByText("這裡離城鎮的民兵太近，去蓋的村民會被攻擊");
  const placement = () => page.evaluate(() => window.__proto?.game?.placement());
  // (21, 76): the house's centre is 13.5 cells from the town's.
  await tap(page, await at(page, { x: 21, y: 76 }));
  await expect.poll(placement).toMatchObject({ cellX: 21, cellY: 76, militia: null });
  await expect(warning).toBeHidden();
  // (22, 74): 11.3 cells.
  await tap(page, await at(page, { x: 22, y: 74 }));
  await expect.poll(placement).toMatchObject({ cellX: 22, cellY: 74, militia: held?.id });
  await expect(warning).toBeVisible();
  await expect(page.getByText("拖曳預覽到想蓋的位置")).toBeVisible();
  await shot(page, info, "militia-warning");
  // Only a warning: ✓ builds it.
  await page.getByRole("button", { name: "確定蓋在這裡" }).tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "build", u: [], type: 1, x: 22, y: 74 });
  await expect(warning).toBeHidden();
  // The next placement starts without it.
  await page.getByRole("button", { name: "建造" }).tap();
  await page.getByRole("button", { name: /^民居/ }).tap();
  await tap(page, await at(page, { x: 21, y: 77 }));
  await expect.poll(placement).toMatchObject({ cellX: 21, cellY: 77, militia: null });
  await expect(warning).toBeHidden();
});

test("點小地圖 → 跳到那裡", async ({ page }) => {
  await showMinimap(page);
  await tapOn(page, ".minimap", ...minimapPoint({ x: 70, y: 30 }));
  const c = await centreCell(page);
  expect(Math.abs(c.x - 70.5)).toBeLessThan(1);
  expect(Math.abs(c.y - 30.5)).toBeLessThan(1);
});

test("已選部隊時長按小地圖 → 部隊移動到那裡（D-094：和點地面一樣）", async ({ page }) => {
  const ids = await selectSpearmen(page);
  await showMinimap(page);
  await longPressOn(page, ".minimap", ...minimapPoint({ x: 50, y: 50 }));
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "retreat", u: ids, x: 50, y: 50 });
});

test("移動：和攻擊一樣先選位置——點地面或小地圖走到那裡，點自己的主城或「回主城」回家；選位置時取消、移動中再按，都停下改成堅守（D-059、D-054、D-094）", async ({ page }, info) => {
  // EPYC 7763 (#537): 38.5 s of 60 (run 44794149870); twice that (the audit, ceo 2026-11-21).
  test.setTimeout(80_000);
  const ids = await selectSpearmen(page);
  const move = page.locator(".cmds").getByRole("button", { name: /^(取消)?移動/ });
  const prompt = page.getByText("點地面或小地圖：走過去，路上不還手；點主城回家");
  const mode = () => page.evaluate(() => window.__proto?.game?.mode());
  /** Stopped and holding (D-054), and the button is 移動 again. */
  const held = async () => {
    await expect.poll(async () => (await sent(page)).slice(-2)).toMatchObject([{ c: "stop", u: ids }, { c: "stance", u: ids, stance: 1 }]);
    await expect(move).toHaveText("移動點地面");
  };
  /** A 移動 (the simulation's retreat) there, and no 堅守 after it (D-094: there, 積極). */
  const moved = async (x: number, y: number) => {
    await expect.poll(() => lastSent(page)).toMatchObject({ c: "retreat", u: ids, x, y });
    expect((await sent(page)).at(-1)?.c).toBe("retreat");
  };
  await expect(move).toHaveText("移動點地面");
  await move.tap();
  await expect.poll(mode).toBe("retreat");
  await expect(prompt).toBeVisible();
  await expect(page.locator(".prompt").getByRole("button", { name: "回主城", exact: true })).toBeVisible();
  await expect(move).toHaveText("取消移動停下堅守");
  await shot(page, info, "move-prompt");
  // The ground: they go to the cell tapped (above the middle, clear of the panels).
  await centre(page, 18, 74);
  await tap(page, await at(page, { x: 16, y: 72 }));
  await moved(16, 72);
  await expect.poll(mode).toBe("normal");
  await expect(prompt).toBeHidden();
  await expect(move).toHaveText("取消移動停下堅守");
  // On their way, a tap on the ground is another 移動 there (no 攻擊移動 without 攻擊).
  const ground = { x: 12, y: 75 };
  const g = await at(page, ground);
  expect(await page.evaluate(([x, y]) => window.__proto?.game?.pickAt(x, y) ?? null, [g.x, g.y] as const), "open ground").toBeNull();
  await tap(page, g);
  await moved(ground.x, ground.y);
  expect((await sent(page)).filter((c) => c.c === "move"), "no 攻擊移動").toEqual([]);
  // 取消移動 stops them, holding.
  await move.tap();
  await held();
  // The minimap.
  await move.tap();
  await showMinimap(page);
  await tapOn(page, ".minimap", ...minimapPoint({ x: 10, y: 70 }));
  await expect.poll(() => lastOrder(page)).toMatchObject({ c: "retreat", u: ids, x: 10, y: 70 });
  await expect(move).toHaveText("取消移動停下堅守");
  await move.tap();
  await held();
  // 回主城 on the prompt strip: in front of the main city at (8, 80), 4 cells: (12, 79).
  await move.tap();
  await page.locator(".prompt").getByRole("button", { name: "回主城", exact: true }).tap();
  await expect.poll(() => lastOrder(page)).toMatchObject({ c: "retreat", u: ids, x: 12, y: 79 });
  await expect(move).toHaveText("取消移動停下堅守");
  await move.tap();
  await held();
  // A tap on the own main city: home as well, not into the building.
  await move.tap();
  await centre(page, 10, 82);
  await tap(page, await at(page, { x: 9, y: 81 }));
  await expect.poll(() => lastOrder(page)).toMatchObject({ c: "retreat", u: ids, x: 12, y: 79 });
  await expect(move).toHaveText("取消移動停下堅守");
  await move.tap();
  await held();
  // 取消 while the spot is picked: out of it, and they stop and hold.
  await move.tap();
  await expect(prompt).toBeVisible();
  await page.locator(".prompt").getByRole("button", { name: "取消" }).tap();
  await expect.poll(mode).toBe("normal");
  await expect(prompt).toBeHidden();
  await held();
});

test("點地面＝移動（D-094）：堅守的兵移動時改成積極（到了敵人靠近就打，不再自動堅守）；要邊走邊打先按攻擊，再點地面是攻擊移動、點敵人是集中打它", async ({ page }) => {
  const ids = await selectSpearmen(page);
  // Holding first (堅守).
  await page.locator(".cmds").getByRole("button", { name: /^堅守/ }).tap();
  await expect.poll(async () => (await units(page)).filter((u) => ids.includes(u.id)).every((u) => u.stance === 1)).toBe(true);
  const ground = { x: 20, y: 75 };
  const g = await at(page, ground);
  expect(await page.evaluate(([x, y]) => window.__proto?.game?.pickAt(x, y) ?? null, [g.x, g.y] as const), "open ground").toBeNull();
  await tap(page, g);
  await expect.poll(async () => (await sent(page)).slice(-2)).toMatchObject([{ c: "retreat", u: ids, x: ground.x, y: ground.y }, { c: "stance", u: ids, stance: 0, auto: true }]);
  // 攻擊, then the ground: 攻擊移動 (the simulation's move).
  await page.locator(".cmds").getByRole("button", { name: /^攻擊/ }).tap();
  await expect(page.getByText("點地面或小地圖：攻擊移動，遇到敵人就打；點敵人集中打它")).toBeVisible();
  await tap(page, await at(page, { x: 21, y: 74 }));
  await expect.poll(() => lastOrder(page)).toMatchObject({ c: "move", u: ids, x: 21, y: 74 });
});

test("全軍撤退：不用先選兵，所有士兵退回主城，選取不變（使用者 2026-10-01）", async ({ page }, info) => {
  const soldiers = await ownIds(page, [1, 2, 3]);
  await select(page, []);
  const button = page.getByRole("button", { name: "全軍撤退" });
  await shot(page, info, "retreat-all-button");
  await button.tap();
  await expect.poll(() => lastOrder(page)).toMatchObject({ c: "retreat", u: soldiers, x: 12, y: 79 });
  // With 堅守 for those not holding already (D-061).
  await expect.poll(async () => (await units(page)).filter((u) => soldiers.includes(u.id)).every((u) => u.stance === 1)).toBe(true);
  await expectSaid(page, `全軍 ${soldiers.length} 名退回主城`);
  expect(await selection(page)).toEqual({ units: [], building: null });
  // With farmers selected, they stay selected and stay home.
  const farmers = await ownIds(page, [0]);
  await select(page, farmers);
  await button.tap();
  await expect.poll(async () => (await sent(page)).filter((c) => c.c === "retreat").length).toBe(2);
  expect((await lastSent(page))?.u).toEqual(soldiers);
  expect((await selection(page))?.units).toEqual(farmers);
});

test("編隊：選了兵再點編隊、按「改成剛才選的 N 名」存起來；點一下選取並打開軍團畫面；點兩下跳過去（D-054）", async ({ page }) => {
  const ids = await selectSpearmen(page);
  await saveGroup(page, GROUP_1);
  expect((await page.evaluate(() => window.__proto?.game?.groups()))?.[0]).toEqual(ids);
  await select(page, []);
  await tapOn(page, GROUP_1);
  await expect.poll(() => selection(page)).toEqual({ units: ids, building: null });
  await centre(page, 70, 30);
  await doubleTapOn(page, GROUP_1);
  const c = await centreCell(page);
  // The spearmen stand at (22–24, 68–69).
  expect(Math.abs(c.x - 23.5)).toBeLessThan(1.5);
  expect(Math.abs(c.y - 69)).toBeLessThan(1.5);
});

test("重設（原型介面；正式介面沒有重設，D-087）：一按就取消選取、離開移動／集結點／放建築、回到指令區第一頁、關掉量測面板（D-024）", async ({ page }, info) => {
  await asProto(page);
  const reset = page.getByRole("button", { name: "重設" });
  const mode = () => page.evaluate(() => window.__proto?.game?.mode());
  const nothing = { units: [], building: null };

  // 移動：選兵 → 移動（選位置）→ 重設
  await selectSpearmen(page);
  await page.getByRole("button", { name: /^移動/ }).tap();
  await expect(page.getByText("點地面或小地圖：走過去，路上不還手；點主城回家")).toBeVisible();
  await shot(page, info, "reset-before");
  await reset.tap();
  await expect.poll(mode).toBe("normal");
  await expect(page.getByText("點地面或小地圖：走過去，路上不還手；點主城回家")).toBeHidden();
  await expect.poll(() => selection(page)).toEqual(nothing);
  await expect(page.locator(".sel-info")).toBeHidden();

  // 集結點：選兵營 → 集結點 → 重設
  await tapOwnBuilding(page, { x: BARRACKS.x + 1, y: BARRACKS.y + 1 });
  await expect(page.locator(".sel-info")).toContainText("兵營");
  await page.getByRole("button", { name: "集結點" }).tap();
  await expect.poll(mode).toBe("rally");
  await reset.tap();
  await expect.poll(mode).toBe("normal");
  await expect.poll(() => selection(page)).toEqual(nothing);

  // 建造子選單：選村民 → 建造 → 重設
  const farmers = await ownIds(page, [0]);
  await selectForCommands(page, farmers);
  await page.getByRole("button", { name: "建造" }).tap();
  await expect(page.getByRole("button", { name: /^民居/ })).toBeVisible();
  await reset.tap();
  await expect(page.getByRole("button", { name: /^民居/ })).toBeHidden();
  await expect.poll(() => selection(page)).toEqual(nothing);

  // 放建築：選村民 → 建造 → 民居 → 重設
  await selectForCommands(page, farmers);
  await page.getByRole("button", { name: "建造" }).tap();
  await page.getByRole("button", { name: /^民居/ }).tap();
  await expect.poll(mode).toBe("place:dragging");
  await reset.tap();
  await expect.poll(mode).toBe("normal");
  expect(await page.evaluate(() => window.__proto?.game?.placement())).toBeNull();
  await expect(page.getByText("拖曳預覽到想蓋的位置，放開後按 ✓ 或 ✗")).toBeHidden();

  // 量測面板（沒在量測時）
  await page.getByRole("button", { name: "選單" }).tap();
  await page.getByRole("button", { name: "量測與確定性檢查" }).tap();
  const lab = page.getByRole("region", { name: "量測與確定性檢查" });
  await expect(lab).toBeVisible();
  await reset.tap();
  await expect(lab).toBeHidden();
});

test("閒置村民：點一下跳到下一個並選取，長按全部選取", async ({ page }) => {
  const idle = await ownIds(page, [0]);
  // Its name (正式介面 adds how to use it: 「閒置 5：點一下跳到下一名，長按全選」).
  await expect(page.locator(".idle-btn")).toHaveAccessibleName(new RegExp(`^閒置 ${idle.length}`));
  await tapOn(page, ".idle-btn");
  const one = await selection(page);
  expect(one?.units.length).toBe(1);
  expect(idle).toContain(one?.units[0]);
  await longPressOn(page, ".idle-btn");
  await expect.poll(() => selection(page)).toEqual({ units: idle, building: null });
});

test("全軍：選取所有軍隊；按鈕上寫會選到幾名（ceo 2026-10-03）", async ({ page }) => {
  const army = await ownIds(page, [1, 2, 3]);
  await expect(armyButton(page)).toHaveAccessibleName(`全軍 ${army.length}`);
  await armyButton(page).tap();
  await expect.poll(() => selection(page)).toEqual({ units: army, building: null });
});

test("遊戲時間：資源列最後一項，開局後會前進，暫停時不動；是遊戲時間，每秒 20 tick（ceo 2026-10-03）", async ({ page }) => {
  const seconds = async () => {
    const m = /　時間 (\d+):(\d\d)$/.exec(await resText(page));
    return m === null ? -1 : Number(m[1]) * 60 + Number(m[2]);
  };
  await expect.poll(() => resText(page)).toMatch(/人口 \d+\/\d+　時間 \d+:\d\d$/);
  const tick = (await page.evaluate(() => window.__proto?.game?.header().tick)) ?? -1;
  expect(Math.abs((await seconds()) - tick / 20), "the simulation's ticks, 20 a second").toBeLessThanOrEqual(1);
  const start = await seconds();
  await expect.poll(seconds, { timeout: 5000 }).toBeGreaterThan(start);
  // 暫停: it stands still.
  await page.getByRole("button", { name: "暫停", exact: true }).tap();
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.header().paused)).toBe(true);
  await page.waitForTimeout(300);
  const paused = await seconds();
  await page.waitForTimeout(1500);
  expect(await seconds(), "paused").toBe(paused);
  await page.getByRole("button", { name: "繼續", exact: true }).tap();
  await expect.poll(seconds, { timeout: 5000 }).toBeGreaterThan(paused);
});

test("遊戲時間：畫面窄到放不下時，只留數字，不換行、不碰到右上的按鈕", async ({ page }, info) => {
  await injectSafeArea(page);
  const bar = page.locator(".res-bar");
  await expect.poll(() => resText(page)).toMatch(/　時間 \d+:\d\d$/);
  const [full] = await visibleBoxes(page, ".res-bar");
  const [controls] = await visibleBoxes(page, ".top-right");
  const size = page.viewportSize() ?? { width: 0, height: 0 };
  // Narrow the page until the full line misses its room (the gap before the buttons is 8) by 10 px.
  const room = controls.x - full.x - 8;
  await page.setViewportSize({ width: Math.floor(size.width - (room - (full.width - 10))), height: size.height });
  // The prototype drops the words 時間 (正式介面 the 訓練中 words and the clock's icon; its name stays whole).
  if (!(await formalOn(page))) await expect(bar).toHaveText(/人口 \d+\/20　\d+:\d\d$/);
  else await expect(bar).toHaveClass(/\bno-clock-icon\b|\bno-training\b/);
  const [short] = await visibleBoxes(page, ".res-bar");
  const [after] = await visibleBoxes(page, ".top-right");
  expect(short.height, "one line").toBe(full.height);
  expect(short.x + short.width, "clear of the top-right buttons").toBeLessThanOrEqual(after.x - 8);
  await shot(page, info, "res-bar-narrow");
});

test("全體回城：切換全體回城與回去工作", async ({ page }) => {
  // 正式介面 keeps 全體回城 in 選單 (D-087); 回去工作 shows on the left while the farmers hide.
  const formal = await formalOn(page);
  if (formal) await page.getByRole("button", { name: "選單" }).tap();
  await page.getByRole("button", { name: "全體回城" }).tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "recall", on: true });
  await page.getByRole("button", { name: "回去工作" }).tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "recall", on: false });
  if (formal) await page.getByRole("button", { name: "選單" }).tap();
  await expect(page.getByRole("button", { name: "全體回城" })).toBeVisible();
});

test("指令區：選村民 → 建造 → 民居 → 放下 → ✓", async ({ page }, info) => {
  await centre(page, 18, 77);
  const farmers = await ownIds(page, [0]);
  // A box around the five farmers (row 78), from open ground.
  const { from, to } = await openBox(page, (await units(page)).filter((u) => farmers.includes(u.id)).map((u) => ({ x: u.sx, y: u.sy })), 20);
  await longPress(page, from, to);
  await expect.poll(() => selection(page)).toEqual({ units: farmers, building: null });
  await page.getByRole("button", { name: "建造" }).tap();
  await shot(page, info, "build-menu");
  await page.getByRole("button", { name: /^民居/ }).tap();
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.mode())).toBe("place:dragging");
  await tap(page, await at(page, { x: 21, y: 76 }));
  await page.getByRole("button", { name: "確定蓋在這裡" }).tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "build", u: farmers, type: 1, x: 21, y: 76 });
});

test("不選村民也能蓋：什麼都沒選 → 建造 → 民居 → ✓，送出不帶村民的 build；挑不到村民時有提示（D-024）", async ({ page }, info) => {
  await centre(page, 18, 77);
  await selectForCommands(page, []);
  await page.getByRole("button", { name: "建造" }).tap();
  await page.getByRole("button", { name: /^民居/ }).tap();
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.mode())).toBe("place:dragging");
  await expect(page.getByText("會派最近的村民去蓋")).toBeVisible();
  await tap(page, await at(page, { x: 21, y: 76 }));
  await shot(page, info, "build-without-farmers");
  await page.getByRole("button", { name: "確定蓋在這裡" }).tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "build", u: [], type: 1, x: 21, y: 76 });
  // The fake world, like the simulation, sends the nearest farmer: a foundation appears.
  await expect.poll(async () => (await page.evaluate(() => window.__proto?.game?.buildings() ?? [])).some((b) => b.type === 1 && b.cx === 21 && b.cy === 76)).toBe(true);
  // No farmer to send (Reject.NoFarmer = 15).
  const seq = ((await lastSent(page)) as { seq: number }).seq;
  await page.evaluate((s) => window.__proto?.game?.inject({ k: "rejected", seq: s, reason: 15 }), seq);
  await expect(page.getByRole("status").filter({ hasText: "附近沒有可以派去蓋的村民" })).toBeVisible();
});

test("主城的指令區也有建造", async ({ page }) => {
  await tapOwnBuilding(page, { x: MAIN_CITY.x + 2, y: MAIN_CITY.y + 2 });
  await expect(page.locator(".sel-info")).toContainText("主城");
  await page.getByRole("button", { name: "建造" }).tap();
  await expect(page.getByRole("button", { name: /^民居/ })).toBeVisible();
  await page.getByRole("button", { name: "返回" }).tap();
  await expect(page.getByRole("button", { name: /^訓練村民/ })).toBeVisible();
});

test("指令區與選取資訊：選兵營 → 訓練槍兵 → 佇列顯示，點它取消", async ({ page }, info) => {
  await tapOwnBuilding(page, { x: BARRACKS.x + 1, y: BARRACKS.y + 1 });
  await expect(page.locator(".sel-info")).toContainText("兵營");
  await page.getByRole("button", { name: /^訓練槍兵/ }).tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "train", type: 1, n: 1 });
  await page.getByRole("button", { name: /^訓練槍兵/ }).tap();
  const queued = page.getByRole("button", { name: /取消訓練第 2 個/ });
  await expect(queued).toBeVisible();
  await shot(page, info, "train-queue");
  // Paused (orders still go, 暫停中：仍可下指令): the queue holds still, so the panel is not drawn
  // again under the tap (on WebKit, 正式介面, it was: PR 5).
  await page.evaluate(() => window.__proto?.game?.pause());
  await queued.tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "cancel_train", index: 1 });
});

test("經濟分配：選主城 → 經濟分配 → 金多一點 → 套用", async ({ page }, info) => {
  await tapOwnBuilding(page, { x: MAIN_CITY.x + 2, y: MAIN_CITY.y + 2 });
  await injectSafeArea(page);
  await page.getByRole("button", { name: "經濟分配" }).tap();
  const dialog = page.getByRole("dialog", { name: "經濟分配" });
  await expect(dialog).toBeVisible();
  // What the ratio does now (D-050, core #105).
  await expect(dialog).toContainText("自動分配開著時，改比例後，正在採糧、木、金的村民會照新比例重新分配；你親手派去採的不會動。");
  expect(await dialog.locator(".dialog-card").evaluate((c) => c.scrollHeight - c.clientHeight), "no scrolling at 814 × 380").toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "金多一點" }).tap();
  await expect(page.locator(".ratio-value").nth(2)).toHaveText("30%");
  await shot(page, info, "economy");
  await page.getByRole("button", { name: "套用" }).tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "eco_ratio", food: 35, wood: 35, gold: 30, on: true });
});

test("攻下城鎮：跳出「搶」「治理」兩個大按鈕", async ({ page }, info) => {
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_captured", town: 0, by: 0 }));
  const dialog = page.getByRole("dialog", { name: /搶還是治理/ });
  await expect(dialog).toBeVisible();
  for (const b of await visibleBoxes(page, ".choice-row button")) expect(b.height).toBeGreaterThanOrEqual(88);
  await shot(page, info, "town-choice");
  await dialog.getByRole("button", { name: /^治理/ }).tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "town_choice", town: 0, choice: 1 });
  await expect(dialog).toBeHidden();
});

test("攻下城鎮：稍後再決定之後，點城鎮會再跳出搶或治理", async ({ page }) => {
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_captured", town: 0, by: 0 }));
  const dialog = page.getByRole("dialog", { name: /搶還是治理/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /^稍後再決定/ }).tap();
  await expect(dialog).toBeHidden();
  // The small town at (30, 66) is now waiting for the choice; tapping it offers both again.
  await centre(page, 30, 66);
  // TownState.AwaitingChoice = 1.
  await expect.poll(async () => (await page.evaluate(() => window.__proto?.game?.towns() ?? [])).find((t) => t.id === 0)?.state).toBe(1);
  await tap(page, await townSpot(page));
  // The choice comes back (GDD §10): the dialog again, and 搶／治理 in the selection info under it.
  await expect(dialog).toBeVisible();
  await expect(page.locator(".sel-info").getByRole("button", { name: "搶", exact: true })).toBeAttached();
  await dialog.getByRole("button", { name: /^搶/ }).tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "town_choice", town: 0, choice: 0 });
});

const resources = (page: Page) => page.evaluate(() => window.__proto?.game?.resources() ?? { food: 0, wood: 0, gold: 0, crystal: 0 });
const governWaits = (page: Page) => page.evaluate(() => window.__proto?.game?.governWaits() ?? []);
const setStock = (page: Page, c: { food: number; wood: number; gold: number; crystal: number }) => page.evaluate((v) => window.__proto?.game?.stock(v), c);
const townChoices = async (page: Page) => (await sent(page)).filter((c) => c.c === "town_choice");
const reserves = async (page: Page) => (await sent(page)).filter((c) => c.c === "reserve");

test("治理的花費從規則讀（小鎮 木 80、金 80）；錢夠時沒有紅字；大城錢不夠時紅字寫還差多少（等錢治理）", async ({ page }, info) => {
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_captured", town: 0, by: 0 }));
  const dialog = page.getByRole("dialog", { name: /搶還是治理/ });
  const govern = dialog.getByRole("button", { name: /^治理/ });
  await expect(govern).toContainText("投入 木 80、金 80，修繕 45 秒");
  await expect(dialog.getByRole("button", { name: /^搶/ })).toContainText("部隊留下搶 15 秒");
  await expect(govern.locator(".choice-short")).toBeHidden();
  await shot(page, info, "govern-affordable-small-town");
  await dialog.getByRole("button", { name: /^稍後再決定/ }).tap();
  // The large city (150 each) with wood 100 and gold 120.
  await setStock(page, { food: 200, wood: 100, gold: 120, crystal: 20 });
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_captured", town: 3, by: 0 }));
  const big = page.getByRole("dialog", { name: /攻下大城/ });
  await expect(big.getByRole("button", { name: /^治理/ })).toContainText("投入 木 150、金 150，修繕 60 秒");
  await expect(big.locator(".choice-short")).toHaveText("還差 木 50、金 30");
  for (const b of await visibleBoxes(page, ".choice-row button")) expect(b.height).toBeGreaterThanOrEqual(88);
  await shot(page, info, "govern-short-large-city");
  // More comes in while it is open: the line follows.
  await setStock(page, { food: 200, wood: 150, gold: 140, crystal: 20 });
  await expect(big.locator(".choice-short")).toHaveText("還差 金 10");
});

test("等錢治理：錢不夠也能按治理，不送指令、兵照樣留守；面板寫等錢治理和還差多少，有取消；改選搶也取消等待", async ({ page }, info) => {
  await setStock(page, { food: 200, wood: 100, gold: 50, crystal: 20 });
  await place(page, await ownIds(page, [1]), [{ x: 29, y: 66 }, { x: 30, y: 67 }, { x: 31, y: 65 }]);
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_captured", town: 0, by: 0 }));
  const dialog = page.getByRole("dialog", { name: /搶還是治理/ });
  await expect(dialog.locator(".choice-short")).toHaveText("還差 金 30");
  const before = (await sent(page)).length;
  await dialog.getByRole("button", { name: /^治理/ }).tap();
  await expect(dialog).toBeHidden();
  await expectSaid(page, "錢不夠：先留守，還差 金 30，夠了自動治理");
  await expect.poll(() => governWaits(page)).toEqual([0]);
  // No 治理 sent (it would be refused), and the soldiers stay (留守 1, as for a small town).
  expect((await sent(page)).slice(before).filter((c) => c.c === "town_choice")).toEqual([]);
  await expect.poll(async () => (await garrison(page, 0)).length).toBe(1);
  // The small town's 80 each is under the default reserve (150、100): it stays as it is.
  expect(await reserves(page)).toEqual([]);
  // Tapping the town shows the wait, not the dialog again.
  await centre(page, 30, 66);
  await tap(page, await townSpot(page));
  const panel = page.locator(".sel-info");
  await expect(panel.locator(".govern-wait")).toHaveText("等錢治理（還差 金 30）");
  await expect(panel.locator(".sel-status")).toHaveText("我方攻下，等錢治理");
  await expect(dialog).toBeHidden();
  await shot(page, info, "govern-waiting-panel");
  // 取消: no more waiting; the soldiers still stay (the town still waits for a choice).
  await panel.getByRole("button", { name: /^取消\s*等錢治理/ }).tap();
  await expect.poll(() => governWaits(page)).toEqual([]);
  await expectSaid(page, "已取消等錢治理，留守的兵照樣守著");
  expect((await garrison(page, 0)).length).toBe(1);
  const govern = panel.getByRole("button", { name: /^治理/ });
  await expect(govern).toContainText("木80 金80");
  await expect(govern.locator(".choice-short")).toHaveText("還差 金 30");
  // 治理 from the panel waits again; 搶 then ends the wait and goes.
  await govern.tap();
  await expect.poll(() => governWaits(page)).toEqual([0]);
  await panel.getByRole("button", { name: "搶", exact: true }).tap();
  await expect.poll(() => governWaits(page)).toEqual([]);
  await expect.poll(async () => (await townChoices(page)).at(-1)).toMatchObject({ town: 0, choice: 0 });
});

test("等錢治理：自動訓練開著時預留暫時提高到大城的花費，金存到 150 就自動開始治理，預留再改回玩家自己的", async ({ page }, info) => {
  test.setTimeout(60_000);
  // 自動訓練 spends a ranged unit's 木 40、金 30 from what is above the reserve, every second; 木 15、金 10 come in a second.
  await setStock(page, { food: 200, wood: 300, gold: 100, crystal: 20 });
  const economy = (on: boolean) =>
    page.evaluate((o) => window.__proto?.game?.economy(o ? { income: { food: 0, wood: 15, gold: 10, crystal: 0 }, train: { food: 0, wood: 40, gold: 30, crystal: 0 } } : null), on);
  await economy(true);
  // Over the default reserve (金 100) it never gets to 150: 自動訓練 takes it at 130.
  let most = 0;
  for (let i = 0; i < 10; i++) {
    most = Math.max(most, (await resources(page)).gold);
    await page.waitForTimeout(500);
  }
  expect(most, "gold under 自動訓練 with the default reserve").toBeLessThan(150);
  // Still while the city is taken and the dialogs looked at: 金 120.
  await economy(false);
  await setStock(page, { food: 200, wood: 300, gold: 120, crystal: 20 });
  // Three spearmen in the large city at (48, 48): ours, in sight, and its 留守.
  await place(page, (await ownIds(page, [1])).slice(0, 3), [{ x: 47, y: 48 }, { x: 48, y: 49 }, { x: 49, y: 47 }]);
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_captured", town: 3, by: 0 }));
  const big = page.getByRole("dialog", { name: /攻下大城/ });
  await expect(big.locator(".choice-short")).toHaveText("還差 金 30");
  await big.getByRole("button", { name: /^治理/ }).tap();
  await expect.poll(() => governWaits(page)).toEqual([3]);
  await expect.poll(async () => (await garrison(page, 3)).length).toBe(3);
  // The reserve in effect goes up to 150 each for the wait; 預留 says so, and keeps the player's own.
  await expect.poll(async () => (await reserves(page)).at(-1)).toMatchObject({ food: 0, wood: 150, gold: 150, crystal: 0, auto: true });
  await tapOwnBuilding(page, { x: MAIN_CITY.x + 2, y: MAIN_CITY.y + 2 });
  await expect(page.getByRole("button", { name: /^預留/ })).toContainText("暫時提高");
  await page.getByRole("button", { name: /^預留/ }).tap();
  const reserve = page.getByRole("dialog", { name: "預留" });
  await expect(reserve.locator(".reserve-raised")).toHaveText("預留暫時提高到 木 150、金 150（等治理）");
  await expect(reserve.getByRole("status", { name: "金預留" })).toHaveText("100");
  await expect(page.locator(".toast")).toBeHidden({ timeout: 10_000 });
  await shot(page, info, "govern-reserve-raised");
  await reserve.getByRole("button", { name: "取消" }).tap();
  // 自動訓練 and the income on again: gold climbs to 150 (自動訓練 now leaves it), 治理 goes by
  // itself, and the reserve is the player's own again.
  await economy(true);
  await expectSaid(page, "開始治理大城", {}, { timeout: 20_000 });
  expect((await townChoices(page)).at(-1)).toMatchObject({ town: 3, choice: 1, auto: true });
  await expect.poll(() => governWaits(page)).toEqual([]);
  await expect.poll(async () => (await reserves(page)).at(-1)).toMatchObject({ food: 0, wood: 150, gold: 100, crystal: 0 });
  // TownState.Repairing = 3.
  await expect.poll(async () => (await page.evaluate(() => window.__proto?.game?.towns() ?? [])).find((t) => t.id === 3)?.state).toBe(3);
});

test("攻擊、移動、堅守：第一列是這三顆和停止，選取資訊寫目前的狀態和三句說明（有法師時加晶砲的消耗）；全部同一種時那顆亮；攻擊中、移動中再按，或選位置時取消，都停下改成堅守（D-050、D-054、D-094、D-095）", async ({ page }, info) => {
  // EPYC 7763 (#537): 57.4 s of 60 in #548's run 44838086316 (26.1 s on an EPYC 9V45); twice that.
  test.setTimeout(120_000);
  // The prototype's words and buttons, line by line (正式介面's R14 words: r6-cmds.spec, r6-sel.spec).
  await asProto(page);
  const spear = await selectSpearmen(page);
  const panel = page.locator(".sel-info");
  const button = (name: RegExp) => page.locator(".cmds").getByRole("button", { name });
  const advance = button(/^(取消)?攻擊/);
  const retreat = button(/^(取消)?移動/);
  const hold = button(/^堅守/);
  const now = panel.locator(".order-now");
  const holdSent = async (ids: number[], since: number) =>
    expect.poll(async () => (await sent(page)).slice(since)).toMatchObject([{ c: "stop", u: ids }, { c: "stance", u: ids, stance: 1 }]);
  await expect(advance).toHaveText("攻擊地面或敵人");
  expect(await lines(advance.locator(".sub")), "the line under 攻擊 on one line").toBe(1);
  await expect(retreat).toHaveText("移動點地面");
  await expect(hold).toHaveText("堅守原地不動");
  for (const line of ["攻擊：點地面或小地圖攻擊移動，遇到敵人就打；點敵人集中打它", "移動：點地面或小地圖走過去，路上不還手；點主城回家", "堅守：停在原地，敵人進到射程就打，不追出去"]) {
    await expect(panel).toContainText(line);
  }
  // Standing with no order: 待命, nothing lit (D-054).
  await expect(now).toHaveText("目前：待命 6");
  for (const b of [advance, retreat, hold]) await expect(b).not.toHaveClass(/active/);
  const first = (await visibleBoxes(page, ".cmds button")).slice(0, 4);
  expect(first.map((b) => b.label)).toEqual(["攻擊地面或敵人", "移動點地面", "堅守原地不動", "停止"]);
  expect(new Set(first.map((b) => Math.round(b.y))).size, "one row").toBe(1);
  for (const part of await panel.locator(".order-now, .order-meaning").all()) expect(await lines(part), (await part.textContent()) ?? "").toBe(1);
  await shot(page, info, "orders-idle");

  // 堅守: they stop where they are and hold (Stance.Hold = 1), and it lights up.
  let mark = (await sent(page)).length;
  await hold.tap();
  await holdSent(spear, mark);
  await expectSaid(page, "堅守：停在原地，敵人進到射程就打，不追出去");
  await expect(now).toHaveText("目前：堅守 6");
  await expect(hold).toHaveClass(/active/);

  // 全軍: 堅守 spearmen, the rest standing, a mage casting (攻擊中); none lit. With mages, their cannon's cost (D-095).
  await armyButton(page).tap();
  const army = await ownIds(page, [1, 2, 3]);
  await expect.poll(async () => (await selection(page))?.units).toEqual(army);
  await expect(now).toHaveText(`目前：攻擊中 1、堅守 6、待命 ${army.length - 7}`);
  // D-135: a shot costs nothing (no crystal); the rest as before.
  await expect(panel).toContainText("自動晶砲：冷卻 8 秒，炸到 3 名以上才放，移動中不放");
  await expect(panel).not.toContainText("魔晶");
  expect(await lines(panel.locator(".cannon-meaning")), "the cannon line on one line").toBe(1);
  await expect(page.locator(".cmds").getByRole("button", { name: /晶砲|自動施放/ })).toHaveCount(0);
  for (const b of [advance, retreat, hold]) await expect(b).not.toHaveClass(/active/);
  expect(new Set((await visibleBoxes(page, ".cmds button")).map((b) => Math.round(b.y))).size, "two rows").toBe(2);

  // 攻擊: the prompt asks for the place, and the button reads 取消攻擊.
  await advance.tap();
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.mode())).toBe("advance");
  await expect(page.getByText("點地面或小地圖：攻擊移動，遇到敵人就打；點敵人集中打它")).toBeVisible();
  await expect(advance).toHaveText("取消攻擊停下堅守");
  await expect(advance).toHaveClass(/active/);
  await shot(page, info, "orders-advance-prompt");
  // 取消 in the prompt: out of it, and they stop and hold (D-054).
  mark = (await sent(page)).length;
  await page.locator(".prompt").getByRole("button", { name: "取消" }).tap();
  await holdSent(army, mark);
  expect(await page.evaluate(() => window.__proto?.game?.mode())).toBe("normal");
  await expectSaid(page, "已停下，改成堅守");

  // 攻擊 again and a tap on open ground: everyone advances fighting (攻擊移動), the 堅守 ones go 積極.
  await advance.tap();
  mark = (await sent(page)).length;
  await tap(page, await at(page, { x: 18, y: 67 }));
  await expect.poll(async () => (await sent(page)).slice(mark)).toMatchObject([{ c: "move", u: army, x: 18, y: 67 }, { c: "stance", u: army, stance: 0, auto: true }]);
  expect(await page.evaluate(() => window.__proto?.game?.mode())).toBe("normal");
  // On their way: 攻擊中, lit, and a tap on it stops them, holding.
  await expect(now).toHaveText(`目前：攻擊中 ${army.length}`);
  await expect(advance).toHaveText("取消攻擊停下堅守");
  await expect(advance).toHaveClass(/active/);
  await shot(page, info, "orders-advancing");
  mark = (await sent(page)).length;
  await advance.tap();
  await holdSent(army, mark);
  await expect(now).toHaveText(`目前：堅守 ${army.length}`);

  // A plain tap on the ground is 移動 (D-094): a 堅守 group told to move goes 積極 with it.
  await selectForCommands(page, spear);
  mark = (await sent(page)).length;
  // Away from where the troops are, so the tap does not land on one of them.
  await tap(page, await at(page, { x: 20, y: 75 }));
  await expect.poll(async () => (await sent(page)).slice(mark)).toMatchObject([{ c: "retreat", u: spear }, { c: "stance", u: spear, stance: 0, auto: true }]);
  // Stopped again, holding, for the 移動 below.
  mark = (await sent(page)).length;
  await hold.tap();
  await holdSent(spear, mark);

  // 移動: like 攻擊, a spot first (D-059); on their way it reads 取消移動, and a tap stops them, holding.
  await retreat.tap();
  await expect.poll(() => page.evaluate(() => window.__proto?.game?.mode())).toBe("retreat");
  await tap(page, await at(page, { x: 18, y: 67 }));
  await expect.poll(() => lastOrder(page)).toMatchObject({ c: "retreat", u: spear, x: 18, y: 67 });
  await expect(now).toHaveText("目前：移動中 6");
  await expect(retreat).toHaveText("取消移動停下堅守");
  await expect(retreat).toHaveClass(/active/);
  mark = (await sent(page)).length;
  await retreat.tap();
  await holdSent(spear, mark);
  await expect(now).toHaveText("目前：堅守 6");

  // Farmers only: neither 攻擊 nor 堅守, and no note.
  await select(page, await ownIds(page, [0]));
  await expect(page.getByRole("button", { name: "建造" })).toBeVisible();
  await expect(advance).toBeHidden();
  await expect(hold).toBeHidden();
  await expect(panel.locator(".sel-note")).toHaveCount(0);
});

test("隊形：按鈕寫出現在是密集還是散開、按了會變成哪一種，選取資訊寫出意思；混合時全部改成散開；只選村民時沒有隊形鈕（D-027）", async ({ page }, info) => {
  // The prototype's words (正式介面's: r6-cmds.spec, r6-sel.spec).
  await asProto(page);
  const spear = await selectSpearmen(page);
  const formation = page.getByRole("button", { name: /^隊形/ });
  const panel = page.locator(".sel-info");
  await expect(formation).toHaveText("隊形：密集按一下改成散開");
  await expect(panel).toContainText("密集：站位間隔 1 格，火力集中");
  await formation.tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "formation", u: spear, loose: true });
  await expectSaid(page, "已改成散開。散開：站位間隔 2 格，站好時一發晶砲只炸得到 1 名");
  await expect(formation).toHaveText("隊形：散開按一下改成密集");
  await expect(panel).toContainText("散開：站位間隔 2 格，站好時一發晶砲只炸得到 1 名");
  await expect(panel).toContainText("行軍、追擊、交戰時也盡量保持 2 格；隊伍較寬，過窄路較慢");
  // The formation lines take one line each, and the button's two lines one each.
  for (const part of [".formation-meaning", ".formation-more"]) {
    expect(await lines(panel.locator(part)), `${part} on one line`).toBe(1);
  }
  expect(await lines(formation.locator(".label")), "the label on one line").toBe(1);
  expect(await lines(formation.locator(".sub")), "the line under it on one line").toBe(1);
  await shot(page, info, "formation-loose");

  // 全軍 now mixes 散開 spearmen with 密集 archers and mages: one tap makes them all 散開.
  await armyButton(page).tap();
  const army = await ownIds(page, [1, 2, 3]);
  await expect.poll(async () => (await selection(page))?.units).toEqual(army);
  await expect(formation).toHaveText("隊形：混合按一下全部改成散開");
  await expect(panel).toContainText("隊形：有的密集、有的散開");
  // Soldiers and mages: 攻擊、移動、堅守、停止 in the first row; 整理隊形 and 隊形 below (D-095: no mage buttons).
  await shot(page, info, "formation-mixed-4-columns");
  await formation.tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "formation", u: army, loose: true });
  await expect(formation).toHaveText("隊形：散開按一下改成密集");
  await formation.tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "formation", u: army, loose: false });
  await expect(formation).toHaveText("隊形：密集按一下改成散開");

  // No 晶砲 or 自動施放 (D-095); 整理隊形 on one line.
  await expect(page.getByRole("button", { name: /^(自動施放|晶砲)/ })).toHaveCount(0);
  const reform = page.getByRole("button", { name: /^整理隊形/ });
  await expect(reform).toHaveText("整理隊形槍兵在前");
  expect(await lines(reform.locator(".label")), "整理隊形 on one line").toBe(1);

  // Farmers: no 隊形 button.
  await select(page, await ownIds(page, [0]));
  await expect(page.getByRole("button", { name: "建造" })).toBeVisible();
  await expect(formation).toBeHidden();
  await expect(panel).not.toContainText("隊形");
});

test("整理隊形（D-095）：敵人在 8 格內不整理、說為什麼；從沒下過指令、沒看過敵方主城就面向地圖中央：8 格內連得起來就原地排（face），更分散時往那邊走一格集合（移動）；下了指令就面向前進的方向（使用者 2026-10-24），行軍中邊走邊排、不再走一格（D-119）", async ({ page }, info) => {
  const me = await page.evaluate(() => window.__proto?.game?.me() ?? 0);
  const ids = await ownIds(page, [1, 2, 3]);
  await selectForCommands(page, ids);
  const reform = page.getByRole("button", { name: /^整理隊形/ });
  // The fake world's enemy soldiers stand 4 cells from ours: nothing sent, and a line says why.
  const before = (await sent(page)).length;
  await reform.tap();
  await expectSaid(page, "敵人在 8 格內，不整理隊形：整理時不還手，先打完或先移動開");
  expect((await sent(page)).slice(before).filter((c) => c.auto !== true)).toEqual([]);
  await shot(page, info, "reform-enemy-near");

  // West, out of sight of them all (the enemy's soldiers and the militia, 14 cells east and more).
  const cells = [];
  for (let y = 64; y <= 66; y++) for (let x = 11; x <= 14; x++) cells.push({ x, y });
  await place(page, ids, cells);
  await expect.poll(async () => (await units(page)).filter((u) => u.owner !== me).length).toBe(0);
  const ours = (await units(page)).filter((u) => ids.includes(u.id));
  const centre = { x: ours.reduce((n, u) => n + u.cx + 0.5, 0) / ours.length, y: ours.reduce((n, u) => n + u.cy + 0.5, 0) / ours.length };
  expect(centre).toEqual({ x: 13, y: 65.5 });
  await reform.tap();
  // Never sent anywhere, the enemy's main city never seen: towards the middle of the map (48, 48:
  // north-east, a little east of it). Standing together: the simulation re-forms them in place facing
  // that way (D-095 B).
  await expectSaid(page, "整理隊形：槍兵在前，面向地圖中央");
  const order = await lastOrder(page);
  expect(order).toMatchObject({ c: "formation", u: ids, loose: false, face: 15 });

  // Farther apart than 8 cells (two lots 10 cells apart): a walk of one cell east gathers them into one formation.
  const spread = [[11, 62], [12, 62], [13, 62], [14, 62], [11, 63], [12, 63], [11, 73], [12, 73], [13, 73], [14, 73], [11, 74], [12, 74]].map(([x, y]) => ({ x, y }));
  await place(page, ids, spread);
  await expect.poll(async () => (await units(page)).filter((u) => ids.includes(u.id) && u.cy >= 73).length).toBe(6);
  const mark = (await sent(page)).length;
  await reform.tap();
  await expect.poll(async () => (await sent(page)).slice(mark).filter((c) => c.auto !== true).at(-1)).toMatchObject({ c: "retreat", u: ids, x: 13, y: 67 });

  // Sent west (移動 to 2, 64; still on their way): they face where they go, whatever else (使用者 2026-10-24: 面向前進的方向).
  await place(page, ids, cells);
  await page.evaluate((u) => window.__proto?.game?.send({ c: "retreat", u, x: 2, y: 64 }), ids);
  await expect.poll(async () => (await units(page)).filter((u) => ids.includes(u.id) && u.order === 2).length).toBe(ids.length);
  await reform.tap();
  // On the march (the user 2026-11-04, D-119 邊走邊排): the formation with ranks, the march going on.
  await expectSaid(page, "邊走邊排：前面的弓手和法師等槍兵走過去，照樣走到點的地方");
  expect(await lastOrder(page)).toMatchObject({ c: "formation", u: ids, face: 8, ranks: true });
  // Spread out on the march too: no walk of one cell (it would put the march's end where they stand).
  await place(page, ids, spread);
  await page.evaluate((u) => window.__proto?.game?.send({ c: "retreat", u, x: 2, y: 64 }), ids);
  await expect.poll(async () => (await units(page)).filter((u) => ids.includes(u.id) && u.order === 2).length).toBe(ids.length);
  const mark2 = (await sent(page)).length;
  await reform.tap();
  await expect.poll(async () => (await sent(page)).slice(mark2).filter((c) => c.auto !== true).at(-1)).toMatchObject({ c: "formation", u: ids, ranks: true });
  expect((await sent(page)).slice(mark2).filter((c) => c.auto !== true && c.c === "retreat")).toEqual([]);
});

test("隊形：編隊裡超過一半是散開時，補進來的新兵也送散開（D-027）", async ({ page }) => {
  const spear = await selectSpearmen(page);
  await saveGroup(page, GROUP_1);
  await page.getByRole("button", { name: /^隊形/ }).tap();
  await expect.poll(async () => (await units(page)).filter((u) => spear.includes(u.id)).every((u) => u.loose)).toBe(true);
  // One falls; the next spearman from the barracks joins group 1 and is told 散開 by the interface.
  await remove(page, [spear[0]]);
  await tapOwnBuilding(page, { x: BARRACKS.x + 1, y: BARRACKS.y + 1 });
  await expect(page.locator(".sel-info")).toContainText("兵營");
  await page.getByRole("button", { name: /^訓練槍兵/ }).tap();
  await expect.poll(async () => (await groupInfo(page))[0].recruits.length, { timeout: 15_000 }).toBe(1);
  const [recruit] = (await groupInfo(page))[0].recruits;
  await expect
    .poll(async () => (await sent(page)).find((c) => c.c === "formation" && c.auto === true))
    .toMatchObject({ c: "formation", u: [recruit], loose: true, auto: true });
  await expect.poll(async () => (await units(page)).find((u) => u.id === recruit)?.loose).toBe(true);
});

test("留守：治理預設留最少駐軍數、搶預設 0，用 −／+ 調；留守的兵守城、還算原本的編隊（按鈕寫駐N）、不跟全軍走（D-026、使用者 2026-10-26）", async ({ page }, info) => {
  // EPYC 7763 (#537): 54.3 s of 60 in #548's run 44838086316; twice that.
  test.setTimeout(120_000);
  const spear = await ownIds(page, [1]);
  const mage = (await ownIds(page, [3]))[0];
  // Three spearmen and a mage walk into the small town at (30, 66), radius 4. In the order
  // they are chosen to stay: 1, 2 and 3 cells from the centre, and the mage last though it
  // stands on the centre.
  const inside = [spear[2], spear[0], spear[4]];
  await place(page, inside, [{ x: 30, y: 67 }, { x: 32, y: 66 }, { x: 30, y: 69 }]);
  await place(page, [mage], [{ x: 30, y: 66 }]);
  await select(page, spear);
  await saveGroup(page, GROUP_1);
  await select(page, []);
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_captured", town: 0, by: 0 }));
  const dialog = page.getByRole("dialog", { name: /搶還是治理/ });
  await expect(dialog).toBeVisible();
  const keepGovern = (await keepControls(page, dialog, "治理")).count;
  await expect(keepGovern).toHaveText("1");
  await expect((await keepControls(page, dialog, "搶")).count).toHaveText("1");
  for (const b of await visibleBoxes(page, ".keep .step")) expect(Math.min(b.width, b.height), `${b.label} size`).toBeGreaterThanOrEqual(44);
  const more = (await keepControls(page, dialog, "治理")).more;
  await more.tap();
  await more.tap();
  await more.tap();
  await expect(keepGovern).toHaveText("4");
  // Only four soldiers are inside the town.
  await more.tap();
  await expect(keepGovern).toHaveText("4");
  await expectSaid(page, "城鎮範圍內只有 4 名兵可以留守");
  expect(await toastOnTop(page), "the message is not behind the dialog").toBe(true);
  await (await keepControls(page, dialog, "治理")).less.tap();
  await expect(keepGovern).toHaveText("3");
  await shot(page, info, "town-choice-keep");
  await dialog.getByRole("button", { name: /^治理/ }).tap();
  await expect(dialog).toBeHidden();

  // 治理, then the three nearest soldiers are told to guard the town (the mage is the last choice).
  await expect.poll(async () => (await sent(page)).at(-2)).toMatchObject({ c: "town_choice", town: 0, choice: 1 });
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "guard", u: inside, town: 0, auto: true });
  expect(await garrison(page, 0)).toEqual(inside);
  // Still control group 1's (the user 2026-10-26), 駐3 on its button; 全軍 does not take them.
  expect((await page.evaluate(() => window.__proto?.game?.groups()))?.[0]).toEqual(spear);
  await expect(page.locator(GROUP_1)).toContainText("駐3");
  const army = (await ownIds(page, [1, 2, 3])).filter((id) => !inside.includes(id));
  await expect(armyButton(page), "the garrison left out").toHaveAccessibleName(`全軍 ${army.length}`);
  await armyButton(page).tap();
  await expect.poll(async () => (await selection(page))?.units).toEqual(army);
  await select(page, []);

  // The town's selection info: both counts, and 留守 − N +.
  await centre(page, 30, 66);
  await expect.poll(async () => (await page.evaluate(() => window.__proto?.game?.towns() ?? [])).find((t) => t.id === 0)?.garrison).toBe(4);
  await tap(page, await townSpot(page));
  const panel = page.locator(".sel-info");
  await expect(panel).toContainText("城裡有 4 名兵（至少要 1 名）");
  const kept = panel.getByRole("status", { name: "留守幾名" });
  await expect(kept).toHaveText("3");
  await shot(page, info, "town-keep");
  await panel.getByRole("button", { name: "多留守 1 名" }).tap();
  await expect(kept).toHaveText("4");
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "guard", u: [mage], town: 0, auto: true });
  await panel.getByRole("button", { name: "多留守 1 名" }).tap();
  await expectSaid(page, "城鎮裡沒有其他的兵可以留守");
  await expect(kept).toHaveText("4");
  // One fewer: the last choice (the mage) goes back to 積極.
  await panel.getByRole("button", { name: "少留守 1 名" }).tap();
  await expect(kept).toHaveText("3");
  // Back to 積極, and it stops guarding.
  await expect.poll(async () => (await sent(page)).slice(-2)).toMatchObject([{ c: "stance", u: [mage], stance: 0, auto: true }, { c: "stop", u: [mage], auto: true }]);

  // The player's own 前進 ends a soldier's stay, and its stance goes back to 積極.
  await select(page, [inside[2]]);
  await tap(page, await groundOutsideTown(page));
  await expect.poll(async () => (await sent(page)).at(-2)).toMatchObject({ c: "retreat", u: [inside[2]] });
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "stance", u: [inside[2]], stance: 0, auto: true });
  expect(await garrison(page, 0)).toEqual([inside[0], inside[1]]);

  // The enemy takes the town: its garrison ends and the survivors go back to 積極, and walk back to group 1.
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_captured", town: 0, by: 1 }));
  await expect.poll(() => garrison(page, 0)).toEqual([]);
  // (The walk back follows, so look for the stance among what was sent.)
  await expect
    .poll(async () => (await sent(page)).filter((c) => c.c === "stance" && c.auto === true).at(-1))
    .toMatchObject({ c: "stance", u: [inside[0], inside[1]], stance: 0, auto: true });
  await armyButton(page).tap();
  await expect.poll(async () => (await selection(page))?.units).toEqual(await ownIds(page, [1, 2, 3]));
});

test("留守的兵離開選取（使用者 2026-10-22 回報）：選著編隊 1 攻下城鎮、選治理留 1 名，軍團畫面還開著；接著點地面移動，送出的移動沒有留守的兵；編隊鈕、全軍、全軍撤退也不帶他", async ({ page }) => {
  const spear = await ownIds(page, [1]);
  // One spearman in the small town at (30, 66), the others just north of its wall: he is the one who stays.
  const stays = spear[0];
  const rest = spear.slice(1);
  await place(page, [stays], [{ x: 30, y: 66 }]);
  await place(page, rest, [{ x: 27, y: 58 }, { x: 28, y: 58 }, { x: 29, y: 58 }, { x: 30, y: 58 }, { x: 31, y: 58 }]);
  await select(page, spear);
  await saveGroup(page, GROUP_1);
  await select(page, []);
  // Group 1 selected, its 軍團畫面 open, when the town falls (as the user had it).
  await tapOn(page, GROUP_1);
  const panel = page.locator(".sel-info");
  await expect(panel.locator(".sel-head")).toContainText("編隊 1");
  await expect.poll(async () => (await selection(page))?.units).toEqual(spear);
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_captured", town: 0, by: 0 }));
  const dialog = page.getByRole("dialog", { name: /搶還是治理/ });
  await expect((await keepControls(page, dialog, "治理")).count).toHaveText("1");
  await dialog.getByRole("button", { name: /^治理/ }).tap();
  await expect(dialog).toBeHidden();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "guard", u: [stays], town: 0, auto: true });
  // He left the selection; the 軍團畫面 is still open.
  await expect.poll(async () => (await selection(page))?.units).toEqual(rest);
  await expect(panel.locator(".sel-head")).toContainText("編隊 1");
  // 移動 right after: the group goes, he stays.
  await centre(page, 30, 66);
  await tap(page, await groundOutsideTown(page));
  await expect.poll(() => lastOrder(page)).toMatchObject({ c: "retreat", u: rest });
  expect(await garrison(page, 0)).toEqual([stays]);
  // Group 1's button selects him too (the user 2026-10-31); 全軍 and 全軍撤退 leave him.
  await tapOn(page, GROUP_1);
  await expect.poll(async () => (await selection(page))?.units.slice().sort((a, b) => a - b)).toEqual(spear);
  await armyButton(page).tap();
  await expect.poll(async () => (await selection(page))?.units.includes(stays)).toBe(false);
  await page.getByRole("button", { name: "全軍撤退" }).tap();
  await expect.poll(async () => (await lastOrder(page))?.c).toBe("retreat");
  expect((await lastOrder(page))?.u as number[]).not.toContain(stays);
  expect(await garrison(page, 0)).toEqual([stays]);
});

test("留守的兵離開選取：只選了他時選取變空，選取資訊收掉，不留著舊的單位；城鎮的少留守 1 名到 0 就變灰（ceo 2026-12-01，和礦場、糧倉的少派一樣）", async ({ page }) => {
  const [stays] = await ownIds(page, [1]);
  await place(page, [stays], [{ x: 30, y: 66 }]);
  await select(page, [stays]);
  await expect(page.locator(".sel-info .sel-head")).toContainText("槍兵");
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_captured", town: 0, by: 0 }));
  const dialog = page.getByRole("dialog", { name: /搶還是治理/ });
  await dialog.getByRole("button", { name: /^治理/ }).tap();
  await expect(dialog).toBeHidden();
  await expect.poll(() => garrison(page, 0)).toEqual([stays]);
  await expect.poll(async () => (await selection(page))?.units).toEqual([]);
  await expect(page.locator(".sel-info")).toBeHidden();
  // The town's panel: 1 kept, − on; − once: 0, and − grey.
  await centre(page, 30, 66);
  await tap(page, await townSpot(page));
  const panel = page.locator(".sel-info");
  const kept = panel.getByRole("status", { name: "留守幾名" });
  const less = panel.getByRole("button", { name: "少留守 1 名" });
  await expect(kept).toHaveText("1");
  await expect(less).toBeEnabled();
  await less.tap();
  await expect(kept).toHaveText("0");
  await expect(less).toBeDisabled();
  expect(await garrison(page, 0)).toEqual([]);
});

test("留守：搶也預設留最少駐軍數（小鎮 1 名，D-084）；所有的兵都留守時，全軍會說明", async ({ page }) => {
  // EPYC 7763 (#537): 36.5 s of 60 (run 44794149870); twice that (the audit, ceo 2026-11-21).
  test.setTimeout(75_000);
  const army = await ownIds(page, [1, 2, 3]);
  await place(page, army, [{ x: 30, y: 66 }, { x: 31, y: 66 }, { x: 29, y: 66 }, { x: 30, y: 67 }]);
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_captured", town: 0, by: 0 }));
  const dialog = page.getByRole("dialog", { name: /搶還是治理/ });
  await dialog.getByRole("button", { name: /^搶/ }).tap();
  await expect.poll(async () => (await sent(page)).filter((c) => c.c === "town_choice").at(-1)).toMatchObject({ c: "town_choice", town: 0, choice: 0 });
  await expect.poll(() => garrison(page, 0)).toHaveLength(1);
  // Station everyone from the town's selection info: 全軍 then has nobody to take.
  await centre(page, 30, 66);
  await select(page, []);
  await tap(page, await townSpot(page));
  const panel = page.locator(".sel-info");
  const more = panel.getByRole("button", { name: "多留守 1 名" });
  for (let i = 1; i < army.length; i++) await more.tap();
  await expect(panel.getByRole("status", { name: "留守幾名" })).toHaveText(`${army.length}`);
  expect((await garrison(page, 0)).slice().sort((x, y) => x - y)).toEqual(army);
  await expect(armyButton(page)).toHaveAccessibleName("全軍 0");
  await armyButton(page).tap();
  await expectSaid(page, "所有的兵都在留守");
  await expect.poll(async () => (await selection(page))?.units).toEqual([]);
  // 全軍撤退 leaves the garrisons too: nobody to send, and it says so.
  const before = (await sent(page)).length;
  await page.getByRole("button", { name: "全軍撤退" }).tap();
  await expectSaid(page, "沒有可以撤退的士兵");
  expect((await sent(page)).length, "no order").toBe(before);
});

test("搶的留守（D-084）：稍後再決定、點城鎮按搶，也留最少駐軍數，守城、還算原本的編隊、不跟全軍；搶完變廢墟，改回積極、回到全軍，走回原本的編隊（使用者 2026-10-26）", async ({ page }) => {
  const spear = await ownIds(page, [1]);
  const inside = spear.slice(0, 2);
  await place(page, inside, [{ x: 30, y: 67 }, { x: 31, y: 66 }]);
  await select(page, spear);
  await saveGroup(page, GROUP_1);
  // 自動補兵 off: he walks back as the group's own all the same (not as a replacement).
  const refill = page.locator(".sel-info").getByRole("button", { name: /^自動補兵：/ });
  await refill.tap();
  await expect(refill).toHaveAccessibleName("自動補兵：關");
  await select(page, []);
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_captured", town: 0, by: 0 }));
  const dialog = page.getByRole("dialog", { name: /搶還是治理/ });
  await expect((await keepControls(page, dialog, "搶")).count).toHaveText("1");
  await dialog.getByRole("button", { name: /^稍後再決定/ }).tap();
  await expect(dialog).toBeHidden();
  // Later, from the town's selection info.
  await centre(page, 30, 66);
  await expect.poll(async () => (await page.evaluate(() => window.__proto?.game?.towns() ?? [])).find((t) => t.id === 0)?.state).toBe(1);
  await tap(page, await townSpot(page));
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /^稍後再決定/ }).tap();
  await page.locator(".sel-info").getByRole("button", { name: "搶", exact: true }).tap();
  await expect.poll(async () => (await sent(page)).filter((c) => c.c === "town_choice").at(-1)).toMatchObject({ c: "town_choice", town: 0, choice: 0 });
  // The nearest stays (1 cell from the centre), guards it, and leaves 全軍; still group 1's.
  await expect.poll(() => garrison(page, 0)).toEqual([inside[0]]);
  await expect.poll(async () => (await sent(page)).filter((c) => c.c === "guard").at(-1)).toMatchObject({ c: "guard", u: [inside[0]], town: 0, auto: true });
  expect((await page.evaluate(() => window.__proto?.game?.groups()))?.[0]).toContain(inside[0]);
  const army = await ownIds(page, [1, 2, 3]);
  await expect(armyButton(page)).toHaveAccessibleName(`全軍 ${army.length - 1}`);
  // Plundered: ruins. He goes back to 積極 and 全軍, and walks back to group 1.
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_plundered", town: 0, by: 0, food: 300, gold: 300, crystal: 0 }));
  await expect.poll(() => garrison(page, 0)).toEqual([]);
  await expect.poll(async () => (await sent(page)).filter((c) => c.c === "stance").at(-1)).toMatchObject({ c: "stance", u: [inside[0]], stance: 0, auto: true });
  await expect(armyButton(page)).toHaveAccessibleName(`全軍 ${army.length}`);
  expect((await page.evaluate(() => window.__proto?.game?.groups()))?.[0]).toContain(inside[0]);
});

test("搶的留守（D-084）：大城要 3 名，城裡只有 2 名時留 2 名", async ({ page }) => {
  const spear = await ownIds(page, [1]);
  // The big city at (48, 48), radius 6; its tower stands at (47, 45).
  await place(page, spear.slice(0, 2), [{ x: 48, y: 50 }, { x: 50, y: 49 }]);
  await place(page, spear.slice(2), [{ x: 20, y: 80 }]);
  await page.evaluate(() => window.__proto?.game?.inject({ k: "town_captured", town: 3, by: 0 }));
  const dialog = page.getByRole("dialog", { name: /搶還是治理/ });
  await expect((await keepControls(page, dialog, "搶")).count).toHaveText("3");
  await dialog.getByRole("button", { name: /^搶/ }).tap();
  await expect.poll(async () => (await sent(page)).filter((c) => c.c === "town_choice").at(-1)).toMatchObject({ c: "town_choice", town: 3, choice: 0 });
  await expect.poll(async () => (await garrison(page, 3)).slice().sort((a, b) => a - b)).toEqual(spear.slice(0, 2).sort((a, b) => a - b));
});

test("編隊自動補兵：缺人時新訓練的兵補進來，按鈕顯示現有／目標；訓練出來就走去會合；可以關掉（D-026、D-054）", async ({ page }, info) => {
  // CI's slowest machines (EPYC 7763, #537): over 60 s in #548's run 44838086316 (41.2 s on an EPYC 9V74, main's 44836538099),
  // three buildings tapped (tapOwnBuilding pauses for each); twice about that.
  test.setTimeout(150_000);
  const spear = await selectSpearmen(page);
  await saveGroup(page, GROUP_1);
  const g1 = page.locator(GROUP_1);
  await expect(g1).toHaveText("1·6/6");
  // Three fall: the group keeps what it was saved with.
  await remove(page, spear.slice(0, 3));
  await expect(g1).toHaveText("1·3/6");
  expect((await groupInfo(page))[0]).toMatchObject({ ids: spear.slice(3), want: { 1: 6 }, saved: 6, refill: true });

  // Three spearmen from the barracks: each joins group 1 as it is trained.
  await tapOwnBuilding(page, { x: BARRACKS.x + 1, y: BARRACKS.y + 1 });
  await expect(page.locator(".sel-info")).toContainText("兵營");
  const train = page.getByRole("button", { name: /^訓練槍兵/ });
  await train.tap();
  await train.tap();
  await train.tap();
  await expectSaid(page, /^新的槍兵補進編隊 1，正走過去$/, {}, { timeout: 15_000 });
  await expect(g1).toHaveText("1·6/6", { timeout: 30_000 });
  const recruits = (await ownIds(page, [1])).filter((id) => !spear.includes(id));
  expect(recruits).toHaveLength(3);
  expect((await groupInfo(page))[0].ids).toEqual([...spear.slice(3), ...recruits]);
  await shot(page, info, "group-refill");
  // Each sets off as soon as it is trained (D-054: no waiting for company), for where the group
  // stands (the three survivors are on cells (22–24, 69)), by an order the player did not give.
  const marches = async () => (await sent(page)).filter((c) => c.c === "move" && c.auto === true) as { u: number[]; x: number; y: number }[];
  for (const id of recruits) {
    await expect.poll(async () => (await marches()).some((m) => m.u.includes(id) && m.x === 23 && m.y === 69), `recruit ${id} sent`).toBe(true);
  }

  // The switch is on the group's panel (D-054), shown with its button.
  await tapOn(page, GROUP_1);
  await expect.poll(async () => (await selection(page))?.units).toEqual([...spear.slice(3), ...recruits]);
  await openPanel(page);
  const sw = page.locator(".sel-info").getByRole("button", { name: /^自動補兵：/ });
  await expect(sw).toHaveAccessibleName("自動補兵：開");
  await sw.tap();
  await expect(sw).toHaveAccessibleName("自動補兵：關");
  await expectSaid(page, "編隊 1 自動補兵：關");
  // Off: a fallen soldier is not replaced; the new spearman stays by the barracks.
  await remove(page, [spear[3]]);
  await expect(g1).toHaveText("1·5/6");
  await select(page, []);
  await tapOwnBuilding(page, { x: BARRACKS.x + 1, y: BARRACKS.y + 1 });
  await train.tap();
  await expect.poll(async () => (await ownIds(page, [1])).length, { timeout: 15_000 }).toBe(6);
  await page.waitForTimeout(300);
  await expect(g1).toHaveText("1·5/6");

  // A soldier belongs to one group: saving two of group 1 as group 2 takes them out of group 1, whose 原本 shrinks with them.
  await select(page, [spear[4], spear[5]]);
  await saveGroup(page, GROUP_2);
  await expect(page.locator(GROUP_2)).toHaveText("2·2/2");
  await expect(g1).toHaveText("1·3/4");
});

test("軍團畫面：點編隊按鈕就選取並打開；設定每種兵要幾名，沒編隊的兵馬上被拉進來，編隊沒人時站在原地（D-080）；前往中、堅守的兵不拉（D-050、D-054）", async ({ page }, info) => {
  // Long on Chromium's software renderer: 36 s on main (run 37520318345), past 60 s on a busy runner (run 37535738590);
  // 78 s of 120 on an EPYC 7763 (#548's run 44838086316): twice that (the audit, ceo 2026-11-21).
  test.setTimeout(160_000);
  await select(page, []);
  await tapOn(page, GROUP_1);
  const panel = page.locator(".sel-info");
  await expect(panel.locator(".sel-head")).toContainText("編隊 1");
  const want = (name: string) => panel.getByRole("status", { name: `${name}要幾名` });
  const more = (name: string) => panel.getByRole("button", { name: `多要 1 名${name}` });
  const less = (name: string) => panel.getByRole("button", { name: `少要 1 名${name}` });
  for (const name of ["槍兵", "遠程兵", "法師"]) await expect(want(name)).toHaveText("0");
  await expect(panel.locator(".sel-head")).toContainText("還沒有兵");
  await expect(panel.getByRole("button", { name: /^改成剛才選的/ }), "nothing was selected before").toBeHidden();
  const g1 = page.locator(GROUP_1);
  const ranged = await ownIds(page, [2]);
  const spear = await ownIds(page, [1]);

  // Two ranged, one tap each. The first joins the empty group and stays where it stands (D-080:
  // 「部隊剛編兵的時候預測就是站在原地，不要往主城集合」), not to the rally point or the main city;
  // the second then has someone to join (D-054; it stands beside the first already, so it has joined).
  const marches = async (id: number) => (await sent(page)).filter((c) => c.c === "move" && c.auto === true && Array.isArray(c.u) && (c.u as number[]).includes(id));
  await more("遠程兵").tap();
  await expectSaid(page, /^1 名沒編隊的兵補進編隊 1，在原地待命$/);
  await expect.poll(async () => (await groupInfo(page))[0].ids).toEqual(ranged.slice(0, 1));
  await more("遠程兵").tap();
  await expect(want("遠程兵")).toHaveText("2");
  await expect.poll(async () => (await groupInfo(page))[0].ids).toEqual(ranged.slice(0, 2));
  await expect(panel.locator(".group-row").nth(1)).toContainText("現有 2");
  await expectSaid(page, /^1 名沒編隊的兵補進編隊 1，正走過去$/);
  await page.waitForTimeout(2_500);
  expect(await marches(ranged[0]), "the first one: no march to the rally point or the main city").toEqual([]);
  expect(await marches(ranged[1]), "the second stands beside the first: nothing to walk").toEqual([]);
  await expect(g1).toHaveText("1·2/2");
  await expect(panel.locator(".sel-head")).toContainText("2/2");
  await shot(page, info, "group-panel");

  // Down to 1: the last to join leaves the group.
  await less("遠程兵").tap();
  await expect.poll(async () => (await groupInfo(page))[0].ids).toEqual([ranged[0]]);
  await expect(g1).toHaveText("1·1/1");

  // One ranged on its way somewhere the player sent it, another told to 堅守: neither is taken.
  await select(page, [ranged[2]]);
  await tap(page, await at(page, { x: 12, y: 66 }));
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "retreat", u: [ranged[2]] });
  await selectForCommands(page, [ranged[3]]);
  await page.getByRole("button", { name: /^堅守/ }).tap();
  await expect.poll(async () => (await units(page)).find((u) => u.id === ranged[3])?.stance).toBe(1);
  await select(page, []);
  await tapOn(page, GROUP_1);
  await openPanel(page);
  for (let i = 0; i < 3; i++) await more("遠程兵").tap();
  await expect(want("遠程兵")).toHaveText("4");
  const members = async () => (await groupInfo(page))[0].ids.slice().sort((a, b) => a - b);
  // About 11 cells to walk at 1.5 a second: still on its way.
  expect(await members(), "not while it walks where the player sent it").not.toContain(ranged[2]);
  // Both join once they stand still. The fake world runs on the page's timers: on a slow
  // Chromium runner it walked them 2.7 cells in 12 s (run 37215667850), so wait for the walk.
  await expect.poll(members, { timeout: 60_000 }).toEqual(ranged.slice(0, 3));
  await page.waitForTimeout(500);
  expect(await members(), "the 堅守 one stays where it was told").toEqual(ranged.slice(0, 3));

  // 清空, then 改成剛才選的 N 名: three spearmen selected, then the group button.
  await more("槍兵").tap();
  await expect.poll(async () => (await groupInfo(page))[0].ids).toContain(spear[0]);
  await expect(g1).toHaveText("1·4/5");
  await panel.getByRole("button", { name: "清空" }).tap();
  await expect.poll(async () => (await groupInfo(page))[0]).toMatchObject({ ids: [], want: {}, saved: 0 });
  for (const name of ["槍兵", "遠程兵", "法師"]) await expect(want(name)).toHaveText("0");
  await expect(g1).toHaveText("1");
  await select(page, spear.slice(0, 3));
  await tapOn(page, GROUP_1);
  await expect(panel.getByRole("button", { name: "改成剛才選的 3 名" })).toBeVisible();
  await shot(page, info, "group-panel-from-selection");
  await panel.getByRole("button", { name: "改成剛才選的 3 名" }).tap();
  await expectSaid(page, "已存成編隊 1（3 名）");
  expect((await groupInfo(page))[0]).toMatchObject({ ids: spear.slice(0, 3), want: { 1: 3 }, saved: 3 });
  // The group is selected and still shown; another selection closes the panel.
  await expect.poll(async () => (await selection(page))?.units).toEqual(spear.slice(0, 3));
  await expect(panel.locator(".sel-head")).toContainText("編隊 1");
  await select(page, [ranged[3]]);
  await expect(panel.locator(".sel-head")).not.toContainText("編隊");
});

test("新兵補不進任何編隊時，加入兵最多的編隊並走過去，那個編隊多要一名（D-054）", async ({ page }) => {
  const spear = await selectSpearmen(page);
  await saveGroup(page, GROUP_1);
  await select(page, (await ownIds(page, [2])).slice(0, 2));
  await saveGroup(page, GROUP_2);
  // Group 1 (6) is full and has the most: a new spearman joins it, and it wants 7.
  await tapOwnBuilding(page, { x: BARRACKS.x + 1, y: BARRACKS.y + 1 });
  await page.getByRole("button", { name: /^訓練槍兵/ }).tap();
  await expectSaid(page, /^新的槍兵加入兵最多的編隊 1，正走過去$/, {}, { timeout: 15_000 });
  const recruit = (await ownIds(page, [1])).find((id) => !spear.includes(id));
  expect((await groupInfo(page))[0]).toMatchObject({ want: { 1: 7 }, saved: 7 });
  expect((await groupInfo(page))[0].ids).toContain(recruit);
  await expect(page.locator(GROUP_1)).toHaveText("1·7/7");
  await expect.poll(async () => (await sent(page)).filter((c) => c.c === "move" && c.auto === true).at(-1)).toMatchObject({ c: "move", u: [recruit], x: 23, y: 69 });
});

test("收起：選取資訊可以收起，只剩標題列；換選取時照舊收著，再按展開；軍團畫面自己算，不影響別的選取（D-054、使用者 2026-10-31）", async ({ page }, info) => {
  const spears = await selectSpearmen(page);
  await saveGroup(page, GROUP_1);
  await select(page, spears);
  const panel = page.locator(".sel-info");
  const fold = panel.getByRole("button", { name: "收起選取資訊" });
  await expect(panel.locator(".sel-note")).toBeVisible();
  const open = (await visibleBoxes(page, ".sel-info"))[0];
  await fold.tap();
  await expect(panel.getByRole("button", { name: "展開選取資訊" })).toBeVisible();
  await expect(panel.locator(".sel-note")).toBeHidden();
  await expect(panel.locator(".sel-head")).toContainText("已選 6 個單位");
  const folded = (await visibleBoxes(page, ".sel-info"))[0];
  expect(folded.height, "only the title line").toBeLessThan(60);
  expect(folded.height).toBeLessThan(open.height);
  await shot(page, info, "info-folded");
  // Another selection: still folded.
  await armyButton(page).tap();
  await expect(panel.locator(".sel-head")).toContainText("已選 12 個單位");
  await expect(panel.locator(".sel-note")).toBeHidden();
  await panel.getByRole("button", { name: "展開選取資訊" }).tap();
  await expect(panel.locator(".sel-note")).toBeVisible();
  // Folded again by hand, then the group's panel, which has its own; 展開 there leaves this one folded.
  await panel.getByRole("button", { name: "收起選取資訊" }).tap();
  await expect(panel.locator(".sel-note")).toBeHidden();
  await armyButton(page).tap();
  await tapOn(page, GROUP_1);
  await expect(panel.locator(".sel-head")).toContainText("編隊 1");
  await panel.getByRole("button", { name: "展開選取資訊" }).tap();
  await expect(panel.locator(".group-row").first()).toBeVisible();
  await select(page, spears);
  await expect(panel.locator(".sel-head")).toContainText("已選 6 個單位");
  await expect(panel.locator(".sel-note")).toBeHidden();
});

test("點編隊：有兵時選取資訊先收起，點地面照樣下移動；同一個編隊再點一次也收起；按展開看得到軍團畫面；之後點建築照舊展開；空的編隊照舊展開（使用者 2026-10-31）", async ({ page }, info) => {
  const spear = await selectSpearmen(page);
  await saveGroup(page, GROUP_1);
  await select(page, []);
  await centre(page, 24, 70);
  const panel = page.locator(".sel-info");
  const rows = panel.locator(".group-row").first();
  await tapOn(page, GROUP_1);
  await expect(panel.locator(".sel-head")).toContainText("編隊 1");
  await expect(panel.getByRole("button", { name: "展開選取資訊" })).toBeVisible();
  await expect(rows).toBeHidden();
  const box = (await visibleBoxes(page, ".sel-info"))[0];
  expect(box.height, "only the title line").toBeLessThan(60);
  await shot(page, info, "group-folded");
  // A tap on the ground goes straight to 移動.
  await expect.poll(async () => [...((await selection(page))?.units ?? [])].sort((a, b) => a - b)).toEqual([...spear].sort((a, b) => a - b));
  await page.locator(".cmds").getByRole("button", { name: /^移動/ }).tap();
  await tap(page, await at(page, { x: 24, y: 70 }));
  await expect.poll(async () => (await sent(page)).filter((c) => c.auto !== true).at(-1)).toMatchObject({ c: "retreat", x: 24, y: 70 });
  // 展開: the group's panel; a second tap on the group folds it again, with no rebuild.
  await panel.getByRole("button", { name: "展開選取資訊" }).tap();
  await expect(rows).toBeVisible();
  await tapOn(page, GROUP_1);
  await expect(rows).toBeHidden();
  // A building: open, as before, the group's fold not carried over.
  await tapOwnBuilding(page, { x: BARRACKS.x + 1, y: BARRACKS.y + 1 });
  await expect(panel).toContainText("兵營");
  await expect(panel.getByRole("button", { name: "收起選取資訊" })).toBeVisible();
  // An empty group: nothing to order, the panel is what the tap is for.
  await tapOn(page, GROUP_2);
  await expect(panel.locator(".sel-head")).toContainText("編隊 2");
  await expect(rows).toBeVisible();
  await expect(panel.getByRole("button", { name: "收起選取資訊" })).toBeVisible();
});

for (const short of [true, false]) {
  test(`編隊 1 減少槍兵，走到一半被踢出的兵：${short ? "編隊 2 缺人就馬上改編入、走去會合，姿態跟編隊 2 的多數" : "沒有編隊缺人就變自由兵，繼續走"}（使用者 2026-10-31）`, async ({ page }, info) => {
    const spear = await selectSpearmen(page);
    const ranged = (await ownIds(page, [2])).slice(0, 3);
    await saveGroup(page, GROUP_1);
    // Group 2: its ranged standing, holding; it wants 2 spearmen with nobody free to give them.
    await place(page, ranged, [{ x: 30, y: 74 }, { x: 31, y: 74 }, { x: 32, y: 74 }]);
    await select(page, ranged);
    await saveGroup(page, GROUP_2);
    await page.locator(".cmds").getByRole("button", { name: /^堅守/ }).tap();
    await expect.poll(async () => (await units(page)).filter((u) => ranged.includes(u.id)).every((u) => u.stance === 1), { timeout: 30_000 }).toBe(true);
    const panel = page.locator(".sel-info");
    if (short) {
      const more = panel.getByRole("button", { name: "多要 1 名槍兵" });
      await more.tap();
      await more.tap();
      await expect(panel.getByRole("status", { name: "槍兵要幾名" })).toHaveText("2");
    }
    // Group 1 on the march (an order of the player's): not idle, so the draft would have left them.
    await select(page, spear);
    await page.evaluate((u) => window.__proto?.game?.send({ c: "move", u, x: 50, y: 40 }), spear);
    await expect.poll(async () => (await units(page)).filter((u) => spear.includes(u.id)).every((u) => u.order !== 0), { timeout: 30_000 }).toBe(true);
    await tapOn(page, GROUP_1);
    await openPanel(page);
    const less = panel.getByRole("button", { name: "少要 1 名槍兵" });
    const saidBefore = await saidMark(page);
    await less.tap();
    await less.tap();
    await expect(panel.getByRole("status", { name: "槍兵要幾名" })).toHaveText(`${spear.length - 2}`);
    const groups = () => page.evaluate(() => window.__proto?.game?.groups() ?? []);
    const kept = (await groups())[0];
    const kicked = spear.filter((id) => !kept.includes(id));
    expect(kicked).toHaveLength(2);
    if (short) {
      // One a tap of −.
      await expectSaid(page, "1 名槍兵改編入編隊 2");
      expect((await groups())[1]).toEqual(expect.arrayContaining(kicked));
      await expect.poll(async () => (await sent(page)).filter((c) => c.auto === true && c.c === "move" && kicked.every((id) => (c.u as number[]).includes(id))).at(-1)).toMatchObject({ x: 31, y: 74 });
      // The stance of most of those with group 2: 堅守.
      await expect.poll(async () => (await units(page)).filter((u) => kicked.includes(u.id)).every((u) => u.stance === 1), { timeout: 30_000 }).toBe(true);
      await shot(page, info, "group-kicked-joined");
    } else {
      await page.waitForTimeout(500);
      expect((await groups()).some((g) => g.some((id) => kicked.includes(id))), "in no group").toBe(false);
      await expectNotSaid(page, "改編入", saidBefore);
    }
  });
}

for (const viewport of [null, FULL_SCREEN]) {
  test(`軍團畫面：按鈕至少 44 pt、在安全區內、不和其他按鈕重疊（${viewport === null ? "工具列展開" : "工具列收合"}）`, async ({ page }, info) => {
    if (viewport !== null) await page.setViewportSize(viewport);
    await injectSafeArea(page);
    // Through the hook: a tap right after the resize can land before the camera follows it.
    await select(page, await ownIds(page, [1, 2, 3]));
    await tapOn(page, GROUP_2);
    const panel = page.locator(".sel-info");
    await expect(panel.locator(".sel-head")).toContainText("編隊 2");
    const { width, height } = page.viewportSize() ?? { width: 0, height: 0 };
    const mine = await visibleBoxes(page, ".sel-info button");
    // 正式介面: the ✕ an icon (its name); 改成剛才選的／12 名, 自動補兵／目前：開 and 自動擴編／目前：關 (D-141) of two lines (ui 2026-11-07).
    const formal = await formalOn(page);
    expect(mine.map((b) => b.label)).toEqual([formal ? "取消選取" : "✕", "收起", "−", "+", "−", "+", "−", "+", formal ? "改成剛才選的12 名" : "改成剛才選的 12 名", "清空", formal ? "自動補兵目前：開" : "自動補兵：開", formal ? "自動擴編目前：關" : "自動擴編：關"]);
    const others = await visibleBoxes(page, ".cmds button, .side-left button, .side-right button, .top-right button, .retreat-all-btn, .minimap, .res-bar");
    for (const b of mine) {
      expect(Math.min(b.width, b.height), `${b.label} size`).toBeGreaterThanOrEqual(44);
      expect(b.x, `${b.label} left`).toBeGreaterThanOrEqual(IPHONE_SAFE.left);
      expect(b.x + b.width, `${b.label} right`).toBeLessThanOrEqual(width - IPHONE_SAFE.right);
      expect(b.y, `${b.label} top`).toBeGreaterThanOrEqual(0);
      expect(b.y + b.height, `${b.label} bottom`).toBeLessThanOrEqual(height - IPHONE_SAFE.bottom);
    }
    const [box] = await visibleBoxes(page, ".sel-info");
    for (const o of others) {
      const overlap = Math.min(box.x + box.width, o.x + o.width) - Math.max(box.x, o.x) > 1 && Math.min(box.y + box.height, o.y + o.height) - Math.max(box.y, o.y) > 1;
      expect(overlap, `the panel and ${o.label}`).toBe(false);
    }
    await shot(page, info, `group-panel-${width}x${height}`);
  });
}

test("人口：資源列的人口含訓練中的兵，後面寫訓練中幾名；訓練完括號就不見（D-050）", async ({ page }, info) => {
  const bar = () => resText(page);
  await expect.poll(bar).toMatch(/人口 17\/20　時間/);
  await tapOwnBuilding(page, { x: BARRACKS.x + 1, y: BARRACKS.y + 1 });
  const train = page.getByRole("button", { name: /^訓練槍兵/ });
  await train.tap();
  await train.tap();
  await expect.poll(bar).toMatch(/人口 19\/20（訓練中 2）　時間 \d+:\d\d$/);
  await shot(page, info, "population-training");
  await expect.poll(bar, { timeout: 30_000 }).toMatch(/人口 19\/20　時間/);
  expect((await ownIds(page, [1])).length).toBe(8);
});

const autoArmy = (page: Page, on: boolean) => page.evaluate((o) => window.__proto?.game?.autoArmy(o), on);
const autoTrains = async (page: Page) => (await sent(page)).filter((c) => c.c === "train" && c.auto === true);

test("自動訓練（D-098）：兵營只補軍團缺的；沒設軍團不訓練、軍團都滿不訓練，選取資訊寫為什麼；暫停是畫面自己的，不送指令", async ({ page }, info) => {
  await autoArmy(page, true);
  await tapOwnBuilding(page, { x: BARRACKS.x + 1, y: BARRACKS.y + 1 });
  const panel = page.locator(".sel-info");
  const line = panel.locator(".auto-train-line");
  await expect(panel).toContainText("兵營");
  await expect(line).toHaveText("還沒設軍團，不會自動訓練");
  const barracks = (await page.evaluate(() => window.__proto?.game?.selection()))?.building;
  const auto = page.locator(".cmds").getByRole("button", { name: /^自動訓練/ });
  await expect(auto).toHaveText("自動訓練目前：開");
  await shot(page, info, "auto-army-no-group");
  // The six spearmen as group 1: it wants six and has them.
  await centre(page, 22, 71);
  const spear = await selectSpearmen(page);
  await saveGroup(page, GROUP_1);
  await select(page, []);
  await tapOwnBuilding(page, { x: BARRACKS.x + 1, y: BARRACKS.y + 1 });
  await expect(line).toHaveText("軍團都滿，不訓練");
  // (The main city trains villagers meanwhile: its own target, below.)
  expect((await autoTrains(page)).filter((c) => c.building === barracks)).toEqual([]);
  await shot(page, info, "auto-army-full");
  // Two fall: the barracks trains spearmen for group 1, one at a time.
  await remove(page, spear.slice(0, 2));
  await expect.poll(async () => (await autoTrains(page)).filter((c) => c.building === barracks).at(-1)).toMatchObject({ c: "train", building: barracks, type: 1, n: 1 });
  await expect(line).toHaveText(/^補軍團缺的：槍 [12]$/);
  await shot(page, info, "auto-army-short");
  // No pause mark on the barracks while it trains (the simulation's own 自動訓練 is off for the player, D-098).
  const marks = () => page.evaluate(() => window.__proto?.game?.pauseMarks() ?? -1);
  expect(await marks()).toBe(0);
  // 暫停: the screen's own (no order to the simulation); the line says so, and nothing more is queued.
  const before = (await sent(page)).length;
  // Its message read from the strip's record: it shows 2.2 s, less than the checks before it can take.
  await recordToasts(page);
  await auto.tap();
  await expect(auto).toHaveText("自動訓練目前：暫停");
  await expect.poll(marks).toBe(1);
  await expect(line).toHaveText("自動訓練暫停");
  await expectSaid(page, "已暫停這座兵營的自動訓練");
  await page.waitForTimeout(4000);
  expect((await sent(page)).slice(before).filter((c) => c.c === "auto_train" || (c.c === "train" && c.building === barracks))).toEqual([]);
  await auto.tap();
  await expect(auto).toHaveText("自動訓練目前：開");
});

test("自動訓練（D-098）：主城自動補村民到目標（預設 40，−／+ 一次 5，可暫停）；人口滿了，訊息列提示一次，主城寫人口滿了", async ({ page }, info) => {
  await autoArmy(page, true);
  await tapOwnBuilding(page, { x: MAIN_CITY.x + 2, y: MAIN_CITY.y + 2 });
  const panel = page.locator(".sel-info");
  const target = panel.getByRole("group", { name: "村民目標" });
  await expect(target.locator("output")).toHaveText("40");
  // 5 villagers, 17 of 20 in all: the main city trains one.
  await expect.poll(async () => (await autoTrains(page)).at(-1)).toMatchObject({ c: "train", type: 0, n: 1 });
  await expect(panel.locator(".auto-train-line")).toHaveText(/^村民 \d+／40，訓練中$/);
  await shot(page, info, "auto-army-main-city");
  await target.getByRole("button", { name: "村民目標多 5 名" }).tap();
  await expect(target.locator("output")).toHaveText("45");
  await target.getByRole("button", { name: "村民目標少 5 名" }).tap();
  await expect(target.locator("output")).toHaveText("40");
  // Three more fill the population (20): the strip says it once, the main city's line too.
  await expectSaid(page, "人口滿了，自動訓練停下來：蓋民居", {}, { timeout: 30_000 });
  // The last one in the queue already takes the room: 7, then 8 once it is out (slow on a busy CI: run 39647183375).
  await expect(panel.locator(".auto-train-line")).toHaveText(/^村民 [78]／40，人口滿了：蓋民居$/);
  // 自動村民 paused.
  const villagers = page.locator(".cmds").getByRole("button", { name: /^自動村民/ });
  await villagers.tap();
  await expect(villagers).toHaveText("自動村民目前：暫停");
  await expect(panel.locator(".auto-train-line")).toHaveText(/^村民 [78]／40，自動訓練暫停$/);
});

test("預留：選主城 → 預留 → 對話框寫現在的預留額（預設木 150、金 100；D-135 沒有魔晶那行），−／+ 後套用送出 reserve；預設鈕回到預設（D-054）", async ({ page }, info) => {
  await tapOwnBuilding(page, { x: MAIN_CITY.x + 2, y: MAIN_CITY.y + 2 });
  await injectSafeArea(page);
  await page.locator(".cmds").getByRole("button", { name: /^預留/ }).tap();
  const dialog = page.getByRole("dialog", { name: "預留" });
  await expect(dialog).toBeVisible();
  // D-135 (ceo 2026-11-08): the mage hall's cost, read from the rules (the fake world's own placeholder here).
  await expect(dialog).toContainText(/自動訓練只用超過這些的資源；要存錢蓋法術營（木 \d+、金 (\d+)），把金調到 \1。/);
  await expect(dialog).not.toContainText("晶");
  const value = (name: string) => dialog.getByRole("status", { name: `${name}預留` });
  await expect(value("糧")).toHaveText("0");
  await expect(value("木")).toHaveText("150");
  await expect(value("金")).toHaveText("100");
  await expect(value("晶")).toHaveCount(0);
  expect(await dialog.locator(".dialog-card").evaluate((c) => c.scrollHeight - c.clientHeight), "no scrolling").toBeLessThanOrEqual(1);
  await shot(page, info, "reserve-dialog");
  await dialog.getByRole("button", { name: "木少留 10" }).tap();
  await dialog.getByRole("button", { name: "糧少留 10" }).tap();
  await expect(value("木")).toHaveText("140");
  await expect(value("糧")).toHaveText("0", { timeout: 1000 });
  await dialog.getByRole("button", { name: "套用" }).tap();
  await expect.poll(() => lastSent(page)).toMatchObject({ c: "reserve", food: 0, wood: 140, gold: 100, crystal: 0 });
  // Open again: what the simulation reports now; 預設 puts the defaults back.
  await page.locator(".cmds").getByRole("button", { name: /^預留/ }).tap();
  await expect(value("木")).toHaveText("140");
  await dialog.getByRole("button", { name: "預設" }).tap();
  await expect(value("木")).toHaveText("150");
  await dialog.getByRole("button", { name: "取消" }).tap();
  await expect(dialog).toBeHidden();
});

test("被攻擊：小地圖閃、畫面邊緣出現箭頭，點箭頭跳過去", async ({ page }, info) => {
  await page.evaluate(() => window.__proto?.game?.inject({ k: "attacked", x: 80 * 1024 + 512, y: 20 * 1024 + 512, target: 1, by: 1 }));
  const arrow = page.getByRole("button", { name: "有東西被攻擊：點一下跳過去" });
  await expect(arrow).toBeVisible();
  await shot(page, info, "attack-arrow");
  await arrow.tap();
  const c = await centreCell(page);
  expect(Math.abs(c.x - 80.5)).toBeLessThan(1);
  expect(Math.abs(c.y - 20.5)).toBeLessThan(1);
});

test("選單 → 投降 → 勝負畫面 → 重來開新局", async ({ page }, info) => {
  await page.getByRole("button", { name: "選單" }).tap();
  await page.getByRole("button", { name: "投降" }).tap();
  await page.getByRole("dialog").getByRole("button", { name: "投降" }).tap();
  const result = page.getByRole("dialog", { name: "失敗" });
  await expect(result).toBeVisible();
  await expect(result).toContainText("投降");
  await shot(page, info, "result");
  await result.getByRole("button", { name: "重來" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  await expect(page.getByRole("dialog")).toBeHidden();
  expect((await page.evaluate(() => window.__proto?.game?.header()))?.tick ?? 999).toBeLessThan(200);
});

test("選單 → 回開局畫面 → 繼續這局（維持暫停）／重來", async ({ page }) => {
  await page.getByRole("button", { name: "選單" }).tap();
  await page.getByRole("button", { name: "回開局畫面" }).tap();
  await expect(page.getByRole("button", { name: "繼續這局" })).toBeVisible();
  await page.getByRole("button", { name: "繼續這局" }).tap();
  await expect(page.getByRole("button", { name: "繼續", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "選單" }).tap();
  await page.getByRole("button", { name: "回開局畫面" }).tap();
  await page.getByRole("button", { name: "重來" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  await expect(page.getByRole("button", { name: "暫停", exact: true })).toBeVisible();
});

test("村民（D-061）：介面上找不到「農民」——戰場、選了村民、主城、經濟分配、選單", async ({ page }) => {
  const noOldWord = async (where: string) => expect(await page.evaluate(() => document.body.innerText), where).not.toContain("農民");
  await noOldWord("戰場");
  await selectForCommands(page, await ownIds(page, [0]));
  await expect(page.locator(".sel-info")).toContainText("村民");
  await noOldWord("選了村民");
  await tapOwnBuilding(page, { x: MAIN_CITY.x + 2, y: MAIN_CITY.y + 2 });
  await expect(page.locator(".sel-info")).toContainText("主城");
  await expect(page.getByRole("button", { name: /^訓練村民/ })).toBeVisible();
  await noOldWord("主城");
  await page.getByRole("button", { name: "經濟分配" }).tap();
  await expect(page.getByRole("dialog", { name: "經濟分配" })).toContainText("村民");
  await noOldWord("經濟分配");
  await page.getByRole("dialog", { name: "經濟分配" }).getByRole("button", { name: "取消" }).tap();
  await page.getByRole("button", { name: "選單" }).tap();
  await noOldWord("選單");
});
