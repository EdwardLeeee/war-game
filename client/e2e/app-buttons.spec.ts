// 按鈕不動，每顆都按 (the user 2026-11-27 on TestFlight: 「你app需要驗證每個按鈕跟加減法，兵按加號減號還是會框框跳動」;
// ceo 2026-11-27): the page that taps every button (lab/stable-buttons.ts, ?test=1&mock=1&stable=1) on the app's screen
// as war-game-mobile measured it in iOS's simulator (0.1.0 (4): 932 × 430, at 3, safe area 0 / 59 / 20 / 59, the same
// either way round, text not scaled by the system's size), in WebKit, by touch, motion not reduced. It says where to tap
// and this taps there, as the app's XCUITest does (mobile/stable-buttons). Every button of every panel once, those
// pressed again and again ten times; any button moved by more than 1 px, a tap that landed elsewhere, a reaction not as
// it should be or an error fails it. The buttons tapped, those not (and why) and those whose reaction is not checked are
// listed (attached, and in the log).
import { writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { KNOWN, REACTION_EXCEPTIONS } from "../src/lab/stable-buttons.ts";

const SAFE = { top: 0, right: 59, bottom: 20, left: 59 };

test.use({ viewport: { width: 932, height: 430 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
// The parts side by side in CI's shards (each its own game).
test.describe.configure({ mode: "parallel" });

type Line = { step: number; next: { seq: number; id: string; x: number; y: number; times: number; gap: number } | null; done: boolean; ok: boolean; late?: number; gpuLost?: number | null; taps?: string | null; bad?: number };

/** The safe area as the app has it (WebKit here has none): the page's --safe-* (style.css), as the page loads. */
async function appSafeArea(page: Page): Promise<void> {
  await page.addInitScript((s) => {
    const put = () => {
      const r = document.documentElement.style;
      r.setProperty("--safe-t", `${s.top}px`);
      r.setProperty("--safe-r", `${s.right}px`);
      r.setProperty("--safe-b", `${s.bottom}px`);
      r.setProperty("--safe-l", `${s.left}px`);
    };
    if (document.documentElement !== null) put();
    document.addEventListener("DOMContentLoaded", put);
  }, SAFE);
}

test("已知清單是空的（R28 的兩項已照使用者 2026-11-28 選的修好；ceo：不拿來放行別的）", () => {
  expect(KNOWN.map((k) => `${k.r28} ${k.item}`)).toEqual([]);
});

test("例外清單是空的（ceo 2026-12-01：#585 的三顆在下一支清掉：箭塔兩顆照使用者選的 A 修好，糧倉蓋在自己的田旁）", () => {
  expect(REACTION_EXCEPTIONS).toEqual([]);
});

const PARTS = 4;

for (let k = 1; k <= PARTS; k++) {
  test(`每顆按鈕都按（app 的畫面，第 ${k}／${PARTS} 部分）：位置不動、點在它上面、反應對、沒有錯誤`, async ({ page }, info) => {
    test.skip(info.project.name !== "webkit", "the app's WebKit; the computer's windows are stable-buttons.spec's");
    test.setTimeout(900_000);
    await appSafeArea(page);
    await page.goto(`./?test=1&mock=1&stable=1&market=1&tps=20&outpost=1&hide=1&part=${k}/${PARTS}`);
    const line = () => page.evaluate(() => (window.__stableButtons?.line ?? null) as unknown);
    for (let guard = 0; guard < 20_000; guard++) {
      const l = (await line()) as Line | null;
      if (l?.done === true) break;
      const next = l?.next ?? null;
      if (next === null) {
        await page.waitForTimeout(50);
        continue;
      }
      for (let i = 0; i < next.times; i++) {
        await page.touchscreen.tap(next.x, next.y);
        if (i < next.times - 1) await page.waitForTimeout(next.gap);
      }
      // Taken: the page clears next once it has them all, then asks for the next tap with a new seq.
      await expect.poll(async () => ((await line()) as Line | null)?.next?.seq ?? -1, { timeout: 70_000 }).not.toBe(next.seq);
    }
    const r = await page.evaluate(() => window.__stableButtons ?? null);
    if (r === null) throw new Error("no results");
    const file = info.outputPath("stable-buttons.json");
    writeFileSync(file, JSON.stringify(r, null, 1));
    await info.attach("stable-buttons.json", { path: file, contentType: "application/json" });
    console.log(`STABLE ${k}/${PARTS} line ${JSON.stringify(r.line)}`);
    console.log(`STABLE ${k}/${PARTS} 已知（R28，待使用者選）：${JSON.stringify((r.line as { known?: unknown }).known ?? [])}`);
    console.log(`STABLE ${k}/${PARTS} 按過 ${r.pressedList.length}：${r.pressedList.map((p) => `${p.scene}/${p.label}×${p.times}`).join("、")}`);
    console.log(`STABLE ${k}/${PARTS} 沒按 ${r.notPressed.length}：${r.notPressed.map((p) => `${p.scene}/${p.label}（${p.reason}）`).join("、")}`);
    console.log(`STABLE ${k}/${PARTS} 沒驗反應 ${r.noReaction.length}：${r.noReaction.map((p) => `${p.scene}/${p.label}（${p.reason}）`).join("、")}`);
    console.log(`STABLE ${k}/${PARTS} 只驗了有變化 ${r.changedOnly.length}：${r.changedOnly.map((p) => `${p.scene}/${p.label}`).join("、")}`);
    console.log(`STABLE ${k}/${PARTS} ✕ 和收起量到 ${r.layoutSeen.length}：${r.layoutSeen.join("、")}`);
    console.log(`STABLE ${k}/${PARTS} 在 ✕、收起、展開旁邊的按鈕（只列出）${r.neighbours.length}：${r.neighbours.join("、")}`);
    console.log(`STABLE ${k}/${PARTS} 例外（只放過反應，ceo 2026-12-01）${r.excepted.length}：${r.excepted.map((e) => `${e.scene}/${e.label}（${e.note}；${e.why}）`).join("、")}`);
    // Each excepted one is a named REACTION_EXCEPTIONS entry (no other passes).
    expect(r.excepted.filter((e) => !REACTION_EXCEPTIONS.some((x) => x.scene === e.scene && x.label.test(e.label) && x.note.test(e.note))), "excepted only as named").toEqual([]);
    if (k === 1) console.log(`STABLE 沒涵蓋的面板 ${r.notCovered.length}：${r.notCovered.map((p) => `${p.panel}（${p.reason}）`).join("、")}`);
    for (const s of r.steps) {
      const judged = s.moved.filter((m) => m.judged && m.known === undefined);
      if (judged.length > 0 || s.missed.length > 0 || s.reaction === "bad") console.log(`STABLE step ${s.step} ${s.scene}/${s.label}×${s.times}: moved ${judged.map((m) => `${m.key} ${m.kind} ${m.dx},${m.dy}`).join("; ")} missed ${s.missed.join("; ")} gone ${s.gone.length} reaction ${s.reaction} ${s.reactionNote}${s.why.length > 0 ? `\n  why:\n    ${s.why.join("\n    ")}` : ""}`);
    }
    expect(r.errors, "no errors").toEqual([]);
    // Nothing stopped the game or its picture here (WebGL lost, hidden…), no tap came late.
    expect(r.machine, "nothing from the machine").toEqual([]);
    expect((r.line as Line).late, "no tap late").toBe(0);
    expect(r.notPressed.filter((n) => /^(進不去|回不到)/.test(n.reason)).map((n) => `${n.scene}: ${n.reason}`), "every screen got into").toEqual([]);
    expect(r.notPressed.filter((n) => /^被蓋住/.test(n.reason)).map((n) => `${n.scene}/${n.label}: ${n.reason}`), "no button covered").toEqual([]);
    // R28-03 B (the user 2026-11-28; ceo 2026-11-30): ✕ over 收起, 派村民's ＋ beside 收起 (not ✕), folded 展開 beside ✕.
    expect(r.layout.map((l) => `${l.scene}: ${l.note}`), "✕ and 收起 as the user put them").toEqual([]);
    for (const depot of ["伐木場", "礦場", "糧倉"]) {
      if (r.pressedList.some((p) => p.scene === depot)) expect(r.layoutSeen.some((l) => l.startsWith(`${depot}：＋ 旁邊是收起`)), `${depot}: ＋ beside 收起 measured`).toBe(true);
    }
    // Soldiers coming in (ceo 2026-12-01): 主城's buttons where they were.
    if (r.pressedList.some((p) => p.scene === "主城")) expect(r.layoutSeen.some((l) => l.startsWith("主城：兵走進來時，面板的按鈕都沒有動")), "主城: nothing moved as soldiers came in").toBe(true);
    if (r.pressedList.some((p) => p.scene === "主城")) expect(r.layoutSeen.some((l) => l.startsWith("主城：兵在裡面時開始訓練，面板的按鈕都沒有動")), "主城: nothing moved as training began, soldiers in").toBe(true);
    // 哨所 (ceo 2026-12-01): 攻擊 and 堅守 both tapped, where this part has it (each switching: the page says if not).
    if (r.pressedList.some((p) => p.scene === "哨所")) expect(["攻擊", "堅守"].filter((m) => !r.pressedList.some((p) => p.scene === "哨所" && p.label === m)), "哨所: 攻擊 and 堅守 tapped").toEqual([]);
    // R28-04 A (ceo 2026-11-30): 市場's note going does not move 買／賣.
    if (r.pressedList.some((p) => p.scene === "市場")) expect(r.layoutSeen.some((l) => l.startsWith("市場：說明收掉前後")), "市場: 買／賣 not moved as the note went").toBe(true);
    if (r.pressedList.some((p) => p.label === "收起選取資訊")) expect(r.layoutSeen.some((l) => l.includes("收起時「展開」在 ✕ 左邊")), "folded: 展開 beside ✕ measured").toBe(true);
    // 軍團畫面's − and + (what the user saw jump), each kind's, where this part has it.
    if (r.pressedList.some((p) => p.scene === "軍團")) expect(r.pressedList.filter((p) => p.scene === "軍團" && /^(多要|少要) 1 名/.test(p.label)).length, "軍團畫面's − and +").toBeGreaterThanOrEqual(6);
    expect(r.steps.flatMap((s) => s.moved.filter((m) => m.judged && m.known === undefined).map((m) => `${s.scene}/${s.label}: ${m.key} ${m.kind} ${m.dx},${m.dy}`)), "no button moved over 1 px (but R28's known)").toEqual([]);
    expect(r.steps.flatMap((s) => s.missed.map((m) => `${s.scene}/${s.label}: ${m}`)), "every tap on its button").toEqual([]);
    expect(r.steps.filter((s) => s.reaction === "bad").map((s) => `${s.scene}/${s.label}: ${s.reactionNote}`), "reactions as they should be").toEqual([]);
    expect((r.line as { ok: boolean }).ok).toBe(true);
  });
}

test("點擊晚到（ceo 2026-12-01；mobile 的 run 46607747140：一下點了 81 秒，落到下一步的「回選單」上）：上一步沒點到就逾時，它的點擊在下一步才來、落在它原來的地方，記成晚到，不算這一步的點擊、不算沒點到；落點那顆按下去的樣子不判移動", async ({ page }, info) => {
  test.skip(info.project.name !== "webkit", "the app's WebKit");
  test.setTimeout(180_000);
  await appSafeArea(page);
  // Each step given up after 3 s a tap: the one not tapped times out at once.
  await page.goto("./?test=1&mock=1&stable=1&market=1&tps=20&outpost=1&hide=1&part=1/4&stepms=3000");
  const line = () => page.evaluate(() => (window.__stableButtons?.line ?? null) as Line | null);
  const newSeq = async (seq: number) => expect.poll(async () => (await line())?.next?.seq ?? -1, { timeout: 70_000 }).not.toBe(seq);
  let owed: { x: number; y: number } | null = null;
  let late: { id: string } | null = null;
  for (let guard = 0; guard < 2000 && late === null; guard++) {
    const l = await line();
    if (l?.done === true) break;
    const next = l?.next ?? null;
    if (next === null) {
      await page.waitForTimeout(50);
      continue;
    }
    // A button's step tapped once, not the first ones: not tapped (as a runner too slow), its tap owed.
    if (owed === null && next.times === 1 && !next.id.startsWith("setup:") && (l?.step ?? 0) >= 3) {
      owed = { x: next.x, y: next.y };
      await newSeq(next.seq);
      continue;
    }
    // The step after (where it is not the owed one's place): the owed tap first, where it was asked for, then its own.
    if (owed !== null && !next.id.startsWith("setup:") && Math.hypot(next.x - owed.x, next.y - owed.y) > 20) {
      await page.touchscreen.tap(owed.x, owed.y);
      await page.waitForTimeout(200);
      late = { id: next.id };
    }
    for (let i = 0; i < next.times; i++) {
      await page.touchscreen.tap(next.x, next.y);
      if (i < next.times - 1) await page.waitForTimeout(next.gap);
    }
    await newSeq(next.seq);
  }
  expect(late, "a step after the one not tapped").not.toBeNull();
  // Its record comes after its reaction is read (next is cleared as its taps are in).
  await expect.poll(() => page.evaluate(() => window.__stableButtons?.steps.some((s) => s.late.length > 0) ?? false), { timeout: 30_000 }).toBe(true);
  const r = await page.evaluate(() => window.__stableButtons ?? null);
  if (r === null) throw new Error("no results");
  const rec = r.steps.find((s) => s.late.length > 0);
  console.log(`STABLE late ${JSON.stringify(rec)}`);
  expect(rec, "the late tap noted on the step it came in").toBeDefined();
  expect(rec?.late.length).toBe(1);
  expect(rec?.missed, "not a miss of this step").toEqual([]);
  expect(rec?.moved.filter((m) => m.late === true && m.judged), "the pressed look where it landed not judged").toEqual([]);
  expect((r.line as Line).late).toBe(1);
});

test("一下的 up 沒到頁面（mobile 的 run 47867706566：第 3 部分第 4 步 ×10，點完頁面一直等，runner 60 秒後放棄）：那一行寫出收到幾個 down／up／cancel；最後一下後 20 秒放棄這一步，寫出第幾下沒有 up，接著下一步", async ({ page }, info) => {
  test.skip(info.project.name !== "webkit", "the app's WebKit");
  test.setTimeout(240_000);
  await appSafeArea(page);
  // The 5th up of the taps asked for after the flag is set kept from the page (as one sent to a button taken out of it).
  await page.addInitScript(() => {
    let ups = 0;
    window.addEventListener(
      "pointerup",
      (e) => {
        const w = window as unknown as { __dropUp?: number };
        if (w.__dropUp === undefined) return;
        if (++ups === w.__dropUp) e.stopImmediatePropagation();
      },
      true,
    );
  });
  await page.goto("./?test=1&mock=1&stable=1&market=1&tps=20&outpost=1&hide=1&part=1/4");
  const line = () => page.evaluate(() => (window.__stableButtons?.line ?? null) as Line | null);
  let dropped: { seq: number; id: string; at: number } | null = null;
  for (let guard = 0; guard < 2000 && dropped === null; guard++) {
    const l = await line();
    if (l?.done === true) break;
    const next = l?.next ?? null;
    if (next === null) {
      await page.waitForTimeout(50);
      continue;
    }
    const drop = next.times === 10 && !next.id.startsWith("setup:");
    if (drop) await page.evaluate(() => ((window as unknown as { __dropUp?: number }).__dropUp = 5));
    for (let i = 0; i < next.times; i++) {
      await page.touchscreen.tap(next.x, next.y);
      if (i < next.times - 1) await page.waitForTimeout(next.gap);
    }
    if (drop) {
      dropped = { seq: next.seq, id: next.id, at: Date.now() };
      break;
    }
    await expect.poll(async () => (await line())?.next?.seq ?? -1, { timeout: 70_000 }).not.toBe(next.seq);
  }
  if (dropped === null) throw new Error("no step of 10 taps");
  // Waiting, the line says what came (written once no finger is on the screen).
  await expect.poll(async () => (await line())?.taps, { timeout: 10_000 }).toBe("10/9/0");
  expect((await line())?.next?.seq).toBe(dropped.seq);
  // Given up 20 s after the last tap (not 30 s and 15 s a tap); its record comes after its reaction is read, then the next
  // step is asked for.
  const given = () => page.evaluate(() => window.__stableButtons?.steps.find((s) => s.reactionNote.startsWith("沒點滿")) ?? null);
  await expect.poll(async () => (await given()) !== null, { timeout: 40_000 }).toBe(true);
  const waited = Date.now() - dropped.at;
  const rec = await given();
  console.log(`STABLE dropped up ${Math.round(waited / 1000)} s ${rec?.scene}/${rec?.label}×${rec?.times} ${rec?.reaction} ${rec?.reactionNote}`);
  expect(waited, "given up about 20 s after the last tap").toBeGreaterThan(19_000);
  expect(rec?.reaction).toBe("bad");
  expect(rec?.reactionNote).toBe("沒點滿（最後一下後 20 秒沒有再來：收到 down 10、up 9、cancel 0（要 10 下）；第 5 下沒有 up）");
  await expect.poll(async () => (await line())?.next?.seq ?? -1, { timeout: 30_000 }).toBeGreaterThan(dropped.seq);
  expect((await line())?.taps, "the next step's own count").toBe("0/0/0");
  expect((await line())?.bad).toBe(1);
});
