// 糧倉's 多派 1 名村民採糧 sends only to a field whose food comes back to it (ceo 2026-12-01), on core's real simulation:
// a granary built six cells past a field by the main city sent its villager to that field, the food went to the main
// city, and the granary's count stayed 0 (client's probe on main 64e7d5be). Now: nobody goes, and it says why; a field
// of its own, and he goes there and is counted. The `e2e` scenario, the opponent standing still (ai=0).

import { expect, type Page, test } from "@playwright/test";
import type { BuildingType } from "../src/sim.ts";
import { tapOwnBuilding, watchErrors } from "./helpers.ts";

const MAIN_CITY = 0;
const GRANARY = 4 as BuildingType;
const FARM = 5 as BuildingType;
const FARMER = 0;
const GATHER = 4;
/** The simulation's ticks: building at tps=100 on a busy runner. */
const TICKS = { timeout: 120_000 };

type B = { id: number; owner: number; type: number; cx: number; cy: number; size: number; progress: number };
type U = { id: number; owner: number; type: number; order: number; target: number };
const buildings = (page: Page) => page.evaluate(() => (window.__proto?.game?.buildings() ?? []) as B[]);
const units = (page: Page) => page.evaluate(() => (window.__proto?.game?.units() ?? []) as U[]);
const sent = (page: Page) => page.evaluate(() => (window.__proto?.game?.sent() ?? []) as Record<string, unknown>[]);

/** One of our villagers builds `type` at the free spot nearest (x, y); it stands finished. */
async function build(page: Page, me: number, builder: number, type: BuildingType, x: number, y: number): Promise<B> {
  const at = await page.evaluate(([t, cx, cy]) => window.__proto?.game?.buildSpotNear(t, cx, cy) ?? null, [type, x, y] as const);
  if (at === null) throw new Error(`nowhere for ${type} near ${x},${y}`);
  await page.evaluate(([u, t, cx, cy]) => window.__proto?.game?.send({ c: "build", u: [u], type: t, x: cx, y: cy }), [builder, type, at.x, at.y] as const);
  const done = async () => (await buildings(page)).find((b) => b.owner === me && b.type === type && b.cx === at.x && b.cy === at.y && b.progress >= 1000);
  await expect.poll(async () => (await done()) !== undefined, TICKS).toBe(true);
  return (await done()) as B;
}

test("糧倉的多派 1 名村民採糧只派去糧食送回這座糧倉的空田（ceo 2026-12-01，真的模擬）：只有主城旁的田時不派、說「這座糧倉附近沒有空田」；有自己的田就派去，人數加 1", async ({ page }) => {
  test.setTimeout(240_000);
  const check = watchErrors(page);
  await page.goto("./?test=1&scenario=e2e&tps=100&ai=0");
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true);
  const me = await page.evaluate(() => window.__proto?.game?.me() ?? 0);
  await page.evaluate(() => window.__proto?.game?.autoArmy(false));
  // No farming by the economy ratio: the fields stay empty for 多派.
  await page.evaluate(() => window.__proto?.game?.send({ c: "eco_ratio", food: 0, wood: 50, gold: 50, on: true }));
  const city = (await buildings(page)).find((b) => b.owner === me && b.type === MAIN_CITY);
  if (city === undefined) throw new Error("no main city");
  const farmers = (await units(page)).filter((u) => u.owner === me && u.type === FARMER).map((u) => u.id);
  // A field against the main city's north side, the granary six cells past it: the field's food goes to the main city.
  const field = await build(page, me, farmers[0], FARM, city.cx + 1, city.cy - 4);
  const granary = await build(page, me, farmers[1], GRANARY, field.cx + 1, field.cy - 6);
  expect(field.cy + 3 <= city.cy && granary.cy + granary.size <= field.cy, "city, field, granary from south to north").toBe(true);

  await tapOwnBuilding(page, granary.id);
  const panel = page.locator(".sel-info");
  const count = panel.locator(".depot-count").first();
  await expect(count).toHaveText("附近有 0 名村民在採糧");
  let mark = (await sent(page)).length;
  await panel.getByRole("button", { name: "多派 1 名村民採糧" }).tap();
  await expect(page.getByRole("status").filter({ hasText: "這座糧倉附近沒有空田" })).toBeVisible();
  await page.waitForTimeout(1000);
  expect((await sent(page)).slice(mark).filter((c) => c.auto !== true), "nobody sent").toEqual([]);
  await expect(count).toHaveText("附近有 0 名村民在採糧");

  // A field of its own, north of it, its builder back to the economy (a villager who builds a field farms it): there, and counted.
  const own = await build(page, me, farmers[2], FARM, granary.cx, granary.cy - 4);
  await page.evaluate((u) => window.__proto?.game?.send({ c: "release", u: [u] }), farmers[2]);
  await expect.poll(async () => (await units(page)).some((u) => u.owner === me && u.order === GATHER && u.target === own.id), TICKS).toBe(false);
  await tapOwnBuilding(page, granary.id);
  mark = (await sent(page)).length;
  await panel.getByRole("button", { name: "多派 1 名村民採糧" }).tap();
  await expect.poll(async () => (await sent(page)).slice(mark).filter((c) => c.auto !== true)).toMatchObject([{ c: "repair", building: own.id }]);
  await expect(count).toHaveText("附近有 1 名村民在採糧", TICKS);
  check();
});
