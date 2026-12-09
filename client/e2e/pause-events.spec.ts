// The simulation's 暫停 sends the last tick's snapshot again, with that tick's events (sim/src/worker.ts); paused, let go
// and paused again before a tick ran, the screen read them twice: 攻下小鎮 opened its dialog again and its 留守 went back
// to the least under the finger (走一遍 part 5 on the app, mobile's run 48259378260: 2 → 0 with one tap on −). The screen
// now reads each tick's events once (src/game/event-ticks.ts).
//
// On the real simulation (scenario e2e, the enemy's computer off): our soldiers take the nearest small town; the page
// pauses in the very task that brings the capture (so the simulation's last tick is the capture's, its events still
// there), 留守 goes to 3, then 繼續 and 暫停 at once, no tick between: the dialog is the one it was, 留守 still 3.
// The simulation is slowed to 10 ticks a second once 3 militia or fewer are left, by the page in the task that brings that
// snapshot: at 60 a worker behind runs up to 4 ticks in a row before it reads the 暫停, and the capture's events are gone
// by then (4 of 16 here when slowed from Playwright once all the militia were down: the town was taken in that tick).

import { expect, type Page, test } from "@playwright/test";
import { HeaderField, TOWN_STRIDE, TownField } from "../../sim/src/protocol.ts";
import { keepControls, watchErrors } from "./helpers.ts";

const SMALL = 0;
const GATE = 13;
const FARMER = 0;
const SLOW_TPS = 10;
const SLOW_MILITIA = 3;

/** What the page saw of the simulation: the town watched, the tick it was slowed at, the ticks whose snapshot had a capture. */
type Sim = { town: number; slowed: number; captured: number[] };

let checkErrors: () => void;

test.beforeEach(({ page }) => {
  checkErrors = watchErrors(page);
});

test.afterEach(() => {
  checkErrors();
});

const me = (page: Page) => page.evaluate(() => window.__proto?.game?.me() ?? 0);
const units = (page: Page) => page.evaluate(() => window.__proto?.game?.units() ?? []);
const towns = (page: Page) => page.evaluate(() => window.__proto?.game?.towns() ?? []);
const buildings = (page: Page) => page.evaluate(() => window.__proto?.game?.buildings() ?? []);
const header = (page: Page) => page.evaluate(() => window.__proto?.game?.header() ?? { tick: -1, paused: false });
const captured = (page: Page) => page.evaluate(() => (window as unknown as { __sim: Sim }).__sim.captured);

test("真模擬：攻下小鎮時暫停，留守改成 3，再按繼續、馬上暫停（中間沒有跑 tick）：攻下的事件不再讀第二次，對話框沒有重開，留守還是 3", async ({ page }) => {
  test.setTimeout(600_000);
  // The simulation's own messages, before the game reads them (its onmessage is set after this listener).
  await page.addInitScript(
    ({ TICK, STRIDE, ID, MILITIA, few, tps }) => {
      const Real = window.Worker;
      const sim: Sim = { town: -1, slowed: -1, captured: [] };
      (window as unknown as { __sim: Sim }).__sim = sim;
      window.Worker = class extends Real {
        constructor(url: string | URL, opts?: WorkerOptions) {
          super(url, opts);
          this.addEventListener("message", (e: MessageEvent) => {
            const d = e.data as { type?: string; header?: Int32Array; towns?: Int32Array; events?: { k: string }[] };
            if (d.type !== "snapshot" || d.header === undefined) return;
            if (sim.town >= 0 && sim.slowed < 0 && d.towns !== undefined) {
              for (let o = 0; o < d.towns.length; o += STRIDE) {
                if (d.towns[o + ID] !== sim.town || d.towns[o + MILITIA] > few) continue;
                this.postMessage({ type: "speed", tps });
                sim.slowed = d.header[TICK];
              }
            }
            if (!(d.events ?? []).some((ev) => ev.k === "town_captured")) return;
            sim.captured.push(d.header[TICK]);
            if (sim.captured.length === 1) window.__proto?.game?.pause();
          });
        }
      };
    },
    { TICK: HeaderField.tick, STRIDE: TOWN_STRIDE, ID: TownField.id, MILITIA: TownField.militia, few: SLOW_MILITIA, tps: SLOW_TPS },
  );
  await page.goto("./?test=1&scenario=e2e&ai=0&tps=60");
  await page.getByRole("button", { name: "開始" }).tap();
  await page.waitForFunction(() => window.__proto?.ready === true, null, { timeout: 60_000 });
  const m = await me(page);
  const soldiers = (await units(page)).filter((u) => u.owner === m && u.type !== FARMER);
  const ids = soldiers.map((u) => u.id).sort((a, b) => a - b);
  const from = { x: Math.round(soldiers.reduce((s, u) => s + u.cx, 0) / soldiers.length), y: Math.round(soldiers.reduce((s, u) => s + u.cy, 0) / soldiers.length) };
  const town = (await towns(page)).filter((t) => t.size === SMALL).sort((a, b) => Math.hypot(a.cx - from.x, a.cy - from.y) - Math.hypot(b.cx - from.x, b.cy - from.y))[0];
  const gate = (await buildings(page)).filter((b) => b.type === GATE && Math.abs(b.cx - town.cx) <= 8 && Math.abs(b.cy - town.cy) <= 8).sort((a, b) => Math.hypot(a.cx - from.x, a.cy - from.y) - Math.hypot(b.cx - from.x, b.cy - from.y))[0];
  // Take the town (攻城打到底 carries the attack through); slowed near the end.
  await page.evaluate((t) => {
    (window as unknown as { __sim: Sim }).__sim.town = t;
  }, town.id);
  await page.evaluate(([u, x, y]) => window.__proto?.game?.send({ c: "move", u, x, y }), [ids, gate.cx, gate.cy] as const);
  const choice = page.locator(".town-choice");
  await expect(choice.getByRole("heading", { name: /^攻下小鎮！/ })).toBeVisible({ timeout: 300_000 });

  // Paused on the capture's tick: its snapshot came again with 暫停, the capture in it.
  const sim = await page.evaluate(() => (window as unknown as { __sim: Sim }).__sim);
  const take = sim.captured[0];
  const why = `slowed at tick ${sim.slowed}, captured at ${take}`;
  await expect.poll(() => captured(page), { message: `暫停 sends the capture's tick again (${why})` }).toEqual([take, take]);
  expect(await header(page), why).toMatchObject({ tick: take, paused: true });

  // 留守 3, on this dialog.
  const keep = await keepControls(page, choice, "治理");
  const first = Number(await keep.count.textContent());
  for (let n = first; n < 3; n++) {
    await keep.more.tap();
    await expect(keep.count).toHaveText(`${n + 1}`);
  }
  // The card, as the dialog opened again would be a new one (hud.ts openDialog: the same .dialog, its children replaced).
  const card = choice.locator(".dialog-card");
  await card.evaluate((c) => {
    (c as HTMLElement).dataset.mark = "kept";
  });
  // 繼續, then 暫停 at once: no tick between (the simulation's next is 1/10 s away), the capture's snapshot again.
  await page.evaluate(() => {
    window.__proto?.game?.resume();
    window.__proto?.game?.pause();
  });
  await expect.poll(() => captured(page), { message: `繼續 then 暫停 sends the capture's tick again (${why})` }).toEqual([take, take, take]);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(await header(page), why).toMatchObject({ tick: take, paused: true });
  // Read once: the dialog not opened again, 留守 as it was left.
  await expect(card).toHaveAttribute("data-mark", "kept");
  await expect(keep.count).toHaveText("3");
});
