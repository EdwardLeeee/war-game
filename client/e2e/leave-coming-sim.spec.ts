// 全部離開 and 召回 on a main city's panel stop those on their way in too (the user 2026-12-01 chose A, 連路上的兵一起取消):
// on core's real simulation, whose `leave` lets out only those inside; those walking in went in after it (client's probe
// on main 64e7d5be). The `e2e` scenario: 4 ranged units about 36 cells from home, the opponent standing still (ai=0).

import { expect, type Page, test } from "@playwright/test";
import { saveGroup, selectForCommands, tapOwnBuilding, watchErrors } from "./helpers.ts";
import { tapOn } from "./touch.ts";

const RANGED = 2;
const MAIN_CITY = 0;
const BARRACKS = 6;
const GARRISON = 9;
const GARRISONED = 7;
const GROUP_1 = ".groups > button:nth-child(1)";
/** The simulation's ticks: walking at tps=30 on a busy runner (slow enough that those sent are still on their way when a button is tapped). */
const TICKS = { timeout: 90_000 };

type Unit = { id: number; owner: number; type: number; order: number; action: number };
type Building = { id: number; owner: number; type: number; soldiers: number };

const units = (page: Page) => page.evaluate(() => (window.__proto?.game?.units() ?? []) as Unit[]);
const buildings = (page: Page) => page.evaluate(() => (window.__proto?.game?.buildings() ?? []) as Building[]);
const sent = (page: Page) => page.evaluate(() => (window.__proto?.game?.sent() ?? []) as Record<string, unknown>[]);
const tick = (page: Page) => page.evaluate(() => window.__proto?.game?.header().tick ?? 0);
const soldiersIn = async (page: Page, id: number) => (await buildings(page)).find((b) => b.id === id)?.soldiers ?? -1;
/** These units: none hiding nor on its way to (order Garrison), none inside. */
const outOf = async (page: Page, ids: readonly number[]) => (await units(page)).filter((u) => ids.includes(u.id)).every((u) => u.order !== GARRISON && u.action !== GARRISONED);
/** At least `n` more ticks of the simulation. */
async function ticks(page: Page, n: number): Promise<void> {
  const from = await tick(page);
  await expect.poll(() => tick(page), TICKS).toBeGreaterThanOrEqual(from + n);
}
/** The player's orders sent since `mark` (not the automatic ones). */
const ordersSince = async (page: Page, mark: number) => (await sent(page)).slice(mark).filter((c) => c.auto !== true);

test("全部離開、召回連路上的兵一起取消（使用者 2026-12-01 選 A，真的模擬）：召回只停那一組，別組照樣進去、那一組回到編隊；全部離開讓裡面的出來、路上的停下；只有路上的兵時也能按；600 tick 後都沒有進去", async ({ page }) => {
  test.setTimeout(240_000);
  const check = watchErrors(page);
  await page.goto("./?test=1&scenario=e2e&tps=30&ai=0");
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  const me = await page.evaluate(() => window.__proto?.game?.me() ?? 0);
  // 自動訓練 off (no recruit walks into a group or a place kept meanwhile).
  await page.evaluate(() => window.__proto?.game?.autoArmy(false));
  const barracks = (await buildings(page)).find((b) => b.owner === me && b.type === BARRACKS);
  if (barracks !== undefined) await page.evaluate((id) => window.__proto?.game?.send({ c: "auto_train", building: id, on: false }), barracks.id);
  const city = (await buildings(page)).find((b) => b.owner === me && b.type === MAIN_CITY);
  if (city === undefined) throw new Error("no main city");
  const ranged = (await units(page)).filter((u) => u.owner === me && u.type === RANGED).map((u) => u.id).sort((a, b) => a - b);
  expect(ranged.length).toBe(4);
  const group = ranged.slice(0, 2);
  const loose = ranged.slice(2);
  await selectForCommands(page, group);
  await saveGroup(page, GROUP_1);
  await page.evaluate(() => window.__proto?.game?.select([]));

  // All four called into the main city, its panel up: both lines at once, with those on their way.
  await tapOwnBuilding(page, city.id);
  const panel = page.locator(".sel-info");
  await page.evaluate(([u, b]) => window.__proto?.game?.send({ c: "garrison", u, building: b }), [ranged, city.id] as const);
  await expect(panel.locator(".garrison-count")).toHaveText("0/6，4 名正過來", TICKS);
  const groupRecall = panel.getByRole("button", { name: "編隊 1 的 2 名召回" });
  await expect(groupRecall).toBeVisible();
  await expect(panel.getByRole("button", { name: "沒編隊的 2 名召回" })).toBeVisible();
  const out = panel.getByRole("button", { name: "全部離開" });
  await expect(out, "only some on their way: 全部離開 on").toBeEnabled();

  // 1. 編隊 1's 召回: its two stop; the others walk on and go in; the two are group 1's again (its button selects them).
  let mark = (await sent(page)).length;
  await groupRecall.tap();
  await expect.poll(() => ordersSince(page, mark)).toMatchObject([{ c: "stop", u: group }]);
  await expect.poll(() => outOf(page, group), TICKS).toBe(true);
  await expect.poll(() => soldiersIn(page, city.id), TICKS).toBe(2);
  expect((await units(page)).filter((u) => loose.includes(u.id)).every((u) => u.action === GARRISONED), "the two in no group went in").toBe(true);
  await ticks(page, 600);
  expect(await outOf(page, group), "the group stopped stays out").toBe(true);
  expect(await soldiersIn(page, city.id)).toBe(2);
  await expect(groupRecall).toBeHidden();
  await expect(panel.getByRole("button", { name: "沒編隊的 2 名召回" })).toBeVisible();
  await tapOn(page, GROUP_1);
  await expect.poll(async () => [...((await page.evaluate(() => window.__proto?.game?.selection()))?.units ?? [])].sort((a, b) => a - b)).toEqual(group);

  // 2. 全部離開 with two inside and two on their way: those inside come out, those on their way stop.
  await tapOwnBuilding(page, city.id);
  await page.evaluate(([u, b]) => window.__proto?.game?.send({ c: "garrison", u, building: b }), [group, city.id] as const);
  await expect(panel.locator(".garrison-count")).toHaveText("2/6，2 名正過來", TICKS);
  mark = (await sent(page)).length;
  await out.tap();
  await expect.poll(() => ordersSince(page, mark)).toMatchObject([{ c: "leave", building: city.id }, { c: "stop", u: group }]);
  await expect.poll(() => soldiersIn(page, city.id), TICKS).toBe(0);
  await ticks(page, 600);
  expect(await soldiersIn(page, city.id), "none walked in after").toBe(0);
  expect(await outOf(page, ranged)).toBe(true);
  await expect(panel.locator(".garrison-count")).toHaveText("0/6");
  await expect(out, "none in, none coming, no place kept: grey").toBeDisabled();

  // 3. Only some on their way, none inside: 全部離開 on, and it stops them (no leave: the simulation would refuse it).
  await page.evaluate(([u, b]) => window.__proto?.game?.send({ c: "garrison", u, building: b }), [group, city.id] as const);
  await expect(panel.locator(".garrison-count")).toHaveText("0/6，2 名正過來", TICKS);
  await expect(out).toBeEnabled();
  mark = (await sent(page)).length;
  await out.tap();
  await expect.poll(() => ordersSince(page, mark)).toMatchObject([{ c: "stop", u: group }]);
  await ticks(page, 600);
  expect(await soldiersIn(page, city.id)).toBe(0);
  expect(await outOf(page, group)).toBe(true);
  await expect(out).toBeDisabled();
  check();
});
