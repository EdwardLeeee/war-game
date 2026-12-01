// 按鈕不動，每顆都按 (the user 2026-11-27 on TestFlight: 「你app需要驗證每個按鈕跟加減法，兵按加號減號還是會框框跳動」;
// ceo 2026-11-27): the page that taps every button (lab/stable-buttons.ts, ?test=1&mock=1&stable=1) on the app's screen
// as war-game-mobile measured it in iOS's simulator (0.1.0 (4): 932 × 430, at 3, safe area 0 / 59 / 20 / 59, the same
// either way round, text not scaled by the system's size), in WebKit, by touch, motion not reduced. It says where to tap
// and this taps there, as the app's XCUITest does (mobile/stable-buttons). Every button of every panel once, those
// pressed again and again ten times; any button moved by more than 1 px, a tap that landed elsewhere, a reaction not as
// it should be or an error fails it. The buttons tapped, those not (and why) and those whose reaction is not checked are
// listed (attached, and in the log).
import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { KNOWN, REACTION_EXCEPTIONS } from "../src/lab/stable-buttons.ts";

const SAFE = { top: 0, right: 59, bottom: 20, left: 59 };

test.use({ viewport: { width: 932, height: 430 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
// The parts side by side in CI's shards (each its own game).
test.describe.configure({ mode: "parallel" });

type Line = { step: number; next: { seq: number; id: string; x: number; y: number; times: number; gap: number } | null; done: boolean; ok: boolean };

test("已知清單是空的（R28 的兩項已照使用者 2026-11-28 選的修好；ceo：不拿來放行別的）", () => {
  expect(KNOWN.map((k) => `${k.r28} ${k.item}`)).toEqual([]);
});

test("例外清單只有這三顆，而且只放過反應（ceo 2026-12-01：#585 先收，下一支清空）", () => {
  expect(REACTION_EXCEPTIONS.map((e) => `${e.scene} ${e.label.source}`)).toEqual(["箭塔 ^沒編隊的 [0-9]+ 名召回$", "糧倉 ^多派 1 名村民採糧$", "箭塔 ^全部離開$"]);
});

const PARTS = 4;

for (let k = 1; k <= PARTS; k++) {
  test(`每顆按鈕都按（app 的畫面，第 ${k}／${PARTS} 部分）：位置不動、點在它上面、反應對、沒有錯誤`, async ({ page }, info) => {
    test.skip(info.project.name !== "webkit", "the app's WebKit; the computer's windows are stable-buttons.spec's");
    test.setTimeout(900_000);
    // The safe area as the app has it (WebKit here has none): the page's --safe-* (style.css), as the page loads.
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
