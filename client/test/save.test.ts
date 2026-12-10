// 繼續上一局 (D-083): what the screen keeps beside the simulation comes back as it was after a
// trip through storage (structured clone, as IndexedDB keeps it); the save on the phone, read
// back, is trusted only when it looks like one; the start screen's and the failures' words;
// the simulation's build is the Worker's sources only.

import assert from "node:assert/strict";
import { test } from "node:test";
import { GroupAlarms } from "../src/game/alarm.ts";
import { ArmyBook } from "../src/game/army.ts";
import { Charges } from "../src/game/follow.ts";
import { nextSeq } from "../src/game/game.ts";
import { CLEAR_WAIT_MS, canGoOn, continueLabel, ENDED_KEEP, ENDED_KEY, EndedGames, failureText, MemorySaveBackend, minuteOf, progressText, READ_WAIT_MS, SAVE_EVERY_TICKS, SAVE_WAIT_MS, type SavedGame, type SaveBackend, SaveStore, SCREEN_VERSION, screenUsable, UPDATED_TEXT, type Waiting, waitText } from "../src/save/save.ts";
import { CELL, UnitType } from "../src/sim.ts";
import { simBuild } from "../scripts/sim-build.ts";
import { CallSlots } from "../src/game/call-slots.ts";

const SPEAR = UnitType.Spearman;
const RANGED = UnitType.Ranged;
const at = (id: number, type: number, cx: number, cy: number) => ({ id, type, x: cx * CELL + CELL / 2, y: cy * CELL + CELL / 2 });

/** A book with a bit of everything: groups (one never checked), a recruit, a garrison. */
function book(): ArmyBook {
  const b = new ArmyBook();
  b.saveGroup(0, [
    { id: 1, type: SPEAR },
    { id: 2, type: SPEAR },
    { id: 3, type: RANGED },
  ]);
  b.groups[0].refill = false;
  b.groups[0].goal = { x: 5000, y: 7000 };
  b.groups[0].checked = 120;
  b.saveGroup(1, [{ id: 4, type: RANGED }]);
  b.enlist(9, RANGED, (id) => (id === 9 || id === 4 ? RANGED : null));
  b.station([at(5, SPEAR, 10, 10), at(6, SPEAR, 11, 10)], { id: 2, cellX: 10, cellY: 10, radius: 4 }, 2);
  return b;
}

test("編隊、留守：存起來（經過 structured clone）再還原，一模一樣；沒檢查過的 −∞ 也還原；舊存檔的 keptOut 不管（D083-1-A 推翻了）", () => {
  const before = book();
  const state = structuredClone(before.save());
  assert.equal(state.groups[2].checked, null, "−∞ is kept as null");
  const after = new ArmyBook();
  after.restore(state);
  assert.deepEqual(after.save(), before.save());
  assert.deepEqual(after.groups, before.groups);
  assert.equal(after.groups[2].checked, Number.NEGATIVE_INFINITY);
  assert.deepEqual(after.garrisonOf(2), [5, 6]);
  assert.deepEqual(state.keptOut, [], "the format stays: always empty now");
  // An old save's soldiers kept out are ordinary soldiers now.
  const old = new ArmyBook();
  old.restore({ ...structuredClone(before.save()), keptOut: [7, 8] });
  assert.deepEqual(old.save().keptOut, []);
  // And through JSON too (null stays null; nothing else is lost).
  const viaJson = new ArmyBook();
  viaJson.restore(JSON.parse(JSON.stringify(before.save())));
  assert.deepEqual(viaJson.save(), before.save());
});

test("閃紅的基準和跳過的提示、進攻到底的兵：存起來再還原", () => {
  const a = new GroupAlarms();
  a.update(0, true, 10);
  a.update(0, true, 4);
  a.update(2, true, 6);
  const b = new GroupAlarms();
  b.restore(structuredClone(a.save()));
  assert.deepEqual(b.save(), { base: [10, null, 6, null], told: [true, false, false, false] });
  // Goes on as the saved one would: still told, no second line.
  assert.deepEqual(b.update(0, true, 3), a.update(0, true, 3));

  const c = new Charges();
  c.start([3, 1], 99, { x: 40, y: 12 }, 50);
  c.start([7], 98, null, 60);
  const d = new Charges();
  d.restore(structuredClone(c.save()));
  assert.deepEqual(d.ids(), [1, 3, 7]);
  assert.deepEqual(d.save(), c.save());
});

test("接著打的指令編號：接在紀錄裡最大的那個後面（電腦的也算）", () => {
  const log = ['{"protocol":1,"seed":5}', '{"t":3,"p":0,"seq":4,"c":"move"}', '{"t":9,"p":1,"seq":17,"c":"train"}', '{"t":12,"p":0,"seq":6,"c":"stop"}'].join("\n");
  assert.equal(nextSeq(log), 18);
  assert.equal(nextSeq('{"protocol":1}\n'), 1);
});

function saved(over: Partial<SavedGame> = {}): SavedGame {
  return {
    savedAt: 1,
    commit: "abc1234",
    protocol: 9,
    build: "0123456789ab",
    game: "g-1",
    init: { seed: 7, scenario: "standard", difficulty: "easy", map: "fixed", maxTicks: 0, enemyAi: true },
    log: '{"protocol":9}\n',
    hashes: [{ tick: 0, hash: "00000001" }],
    tick: 25_000,
    screenVersion: SCREEN_VERSION,
    screen: { army: book().save(), alarms: new GroupAlarms().save(), charges: [], camera: { x: 1, y: 2, scale: 1.5 }, speed: "fast", seq: 40, recruitMessageTick: null },
    ...over,
  };
}

test("手機上只存一局：存、讀回、清掉；讀回來的東西不像存檔就當沒有；儲存不能用時不出錯", async () => {
  const mem = new MemorySaveBackend();
  const store = new SaveStore(Promise.resolve(mem));
  assert.equal(await store.load(), null);
  assert.equal(await store.save(saved()), true);
  assert.deepEqual(await store.load(), saved());
  assert.equal(await store.save(saved({ tick: 26_000 })), true);
  assert.equal((await store.load())?.tick, 26_000, "one game, the last save");
  await store.clear();
  assert.equal(await store.load(), null);
  // Something else under the key (an old format, a broken write): nothing to go on with.
  mem.value = { log: 5 } as unknown as SavedGame;
  assert.equal(await store.load(), null);
  // No storage (private browsing), or storage failing.
  const none = new SaveStore(Promise.resolve(null));
  assert.equal(await none.save(saved()), false);
  assert.equal(await none.load(), null);
  await none.clear();
  const failing = new SaveStore(Promise.resolve({ get: () => Promise.reject(new Error("x")), put: () => Promise.reject(new Error("x")), clear: () => Promise.reject(new Error("x")) }));
  assert.equal(await failing.load(), null);
  assert.equal(await failing.save(saved()), false);
  await failing.clear();
});

test("存檔不回（IndexedDB 卡住）：呼叫的人最多等一下就往下走；同時只寫一筆、只留最後一筆在等，新的蓋掉舊的；回了之後寫最後那筆", async () => {
  assert.equal(SAVE_WAIT_MS, 5000);
  assert.equal(CLEAR_WAIT_MS, 3000);
  // A backend that answers only when told to.
  const puts: number[] = [];
  let clears = 0;
  let answer: (() => void)[] = [];
  const kept = new MemorySaveBackend();
  const stuck: SaveBackend = {
    get: () => kept.get(),
    put: (s) => {
      puts.push(s.tick);
      return new Promise<void>((resolve) => answer.push(() => void kept.put(s).then(resolve)));
    },
    clear: () => {
      clears++;
      return new Promise<void>((resolve) => answer.push(() => void kept.clear().then(resolve)));
    },
  };
  const late: string[] = [];
  const store = new SaveStore(Promise.resolve(stuck), { saveWaitMs: 30, clearWaitMs: 20, onLate: (what, ms) => late.push(`${what} ${ms}`) });
  // The old save cleared as a game starts: not answered, the caller goes on.
  assert.equal(await store.clear(), "late");
  assert.deepEqual(late, ["clear 20"]);
  // Saves meanwhile: none is written while the clear is under way, and only the last one waits.
  const a = store.save(saved({ tick: 1000 }));
  const b = store.save(saved({ tick: 2000 }));
  const c = store.save(saved({ tick: 3000 }));
  assert.equal(await a, false, "replaced");
  assert.equal(await b, false, "replaced");
  assert.equal(await c, false, "late");
  assert.deepEqual(puts, [], "nothing written while the clear is under way");
  assert.equal(clears, 1);
  assert.deepEqual(late, ["clear 20", "save 30"]);
  // The store answers: the clear ends, then the last save is written, and only it.
  for (const f of answer.splice(0)) f();
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(puts, [3000]);
  for (const f of answer.splice(0)) f();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal((await store.load())?.tick, 3000);
  // Answering again: a save is written in time, as before.
  answer = [];
  const d = store.save(saved({ tick: 4000 }));
  await new Promise((r) => setTimeout(r, 0));
  for (const f of answer.splice(0)) f();
  assert.equal(await d, true);
  assert.equal((await store.load())?.tick, 4000);
  const e = store.clear();
  await new Promise((r) => setTimeout(r, 0));
  for (const f of answer.splice(0)) f();
  assert.equal(await e, "written");
  assert.equal(await store.load(), null);
});

/** A store whose writes answer when told to: got through, or failed (WebKit aborting the transaction). */
function heldBackend(kept: MemorySaveBackend) {
  const held: { ok: () => void; fail: () => void }[] = [];
  let clears = 0;
  const backend: SaveBackend = {
    get: () => kept.get(),
    put: (s) => new Promise<void>((resolve, reject) => held.push({ ok: () => void kept.put(s).then(resolve), fail: () => reject(new Error("aborted")) })),
    clear: () => {
      clears++;
      return new Promise<void>((resolve, reject) => held.push({ ok: () => void kept.clear().then(resolve), fail: () => reject(new Error("aborted")) }));
    },
  };
  return { backend, held, clears: () => clears };
}
class MemoryStorage {
  readonly items = new Map<string, string>();
  getItem(k: string): string | null {
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string): void {
    this.items.set(k, v);
  }
}
const turn = () => new Promise((r) => setTimeout(r, 0));

test("存檔慢的時候讀（繼續上一局）：答最後要的那一筆，要清掉就是沒有；寫不進去就照手機上的；結束的局清不掉也不再出現，app 重開也一樣（ceo 2026-12-07）", async () => {
  const kept = new MemorySaveBackend();
  kept.value = saved({ tick: 600 });
  const { backend, held, clears } = heldBackend(kept);
  const device = new MemoryStorage();
  const store = new SaveStore(Promise.resolve(backend), { saveWaitMs: 30, clearWaitMs: 20, ended: new EndedGames(device) });
  assert.equal((await store.load())?.tick, 600);
  // A save late, under way: it is the game (the one on the phone is older).
  assert.equal(await store.save(saved({ tick: 1200 })), false);
  assert.equal((await store.load())?.tick, 1200, "the save under way");
  // It fails: the one on the phone again.
  held.shift()?.fail();
  await turn();
  assert.equal((await store.load())?.tick, 600, "a write that failed: the store");
  // The game ends while a save is late: its clear waits behind it. Nothing to go on with, then or once the save got
  // through (the clear under way), though the phone has the save.
  assert.equal(await store.save(saved({ tick: 1800 })), false);
  assert.equal(await store.clear(), "late");
  assert.equal(await store.load(), null, "a clear waiting");
  held.shift()?.ok();
  await turn();
  assert.equal((await store.stored())?.tick, 1800);
  assert.equal(await store.load(), null, "a clear under way");
  // The clear fails: the save stays on the phone, never offered; cleared again.
  held.shift()?.fail();
  await turn();
  assert.equal(clears(), 1);
  assert.equal(await store.load(), null, "a game over, its save not cleared");
  assert.equal(clears(), 2, "cleared again");
  assert.equal((await store.stored())?.tick, 1800);
  held.shift()?.fail();
  await turn();
  // The app opened again (a new page, the same device): not offered, cleared again, and this time it goes.
  const again = new SaveStore(Promise.resolve(backend), { saveWaitMs: 30, clearWaitMs: 20, ended: new EndedGames(device) });
  assert.equal(await again.load(), null, "the app opened again");
  assert.equal(clears(), 3);
  held.shift()?.ok();
  await turn();
  assert.equal(await again.stored(), null);
  // Another game is kept as before.
  const next = again.save(saved({ game: "g-2", tick: 600 }));
  await turn();
  held.shift()?.ok();
  assert.equal(await next, true);
  assert.equal((await again.load())?.game, "g-2");
});

test("沒回的存檔後來怎樣了：寫好了記「N 秒後寫好」的時間，寫不進去記下來；準時的、被後來的蓋掉的不記（ceo 2026-12-07）", async () => {
  const { backend, held } = heldBackend(new MemorySaveBackend());
  const notes: string[] = [];
  const ms: number[] = [];
  const store = new SaveStore(Promise.resolve(backend), {
    saveWaitMs: 30,
    clearWaitMs: 20,
    ended: new EndedGames(new MemoryStorage()),
    onLate: (what) => notes.push(`${what} late`),
    onLateEnd: (what, result, t) => {
      notes.push(`${what} ${result}`);
      ms.push(t);
    },
  });
  // In time: nothing.
  const a = store.save(saved({ tick: 600 }));
  await turn();
  held.shift()?.ok();
  assert.equal(await a, true);
  assert.deepEqual(notes, []);
  // Late, then written: how long after it was asked for.
  assert.equal(await store.save(saved({ tick: 1200 })), false);
  // Replaced while it waits: never began, nothing noted for it.
  const b = store.save(saved({ tick: 1800 }));
  const c = store.save(saved({ tick: 2400 }));
  assert.equal(await b, false);
  await new Promise((r) => setTimeout(r, 40));
  held.shift()?.ok();
  await turn();
  assert.deepEqual(notes, ["save late", "save late", "save written"]);
  assert.ok(ms[0] >= 30, `written ${ms[0]} ms after`);
  // c (2400) was late too, under way now: it fails.
  assert.equal(await c, false);
  held.shift()?.fail();
  await turn();
  assert.deepEqual(notes, ["save late", "save late", "save written", "save failed"]);
  // A late clear that fails.
  assert.equal(await store.clear(), "late");
  held.shift()?.fail();
  await turn();
  assert.deepEqual(notes.slice(-2), ["clear late", "clear failed"]);
});

test("結束的局記在這台裝置上：只留最後 8 局；裝置的儲存不能用、壞掉時，這一頁還是記得", () => {
  const device = new MemoryStorage();
  const ended = new EndedGames(device);
  for (let i = 1; i <= ENDED_KEEP + 2; i++) ended.add(`g-${i}`);
  assert.equal(ENDED_KEEP, 8);
  assert.deepEqual(JSON.parse(device.getItem(ENDED_KEY) ?? "[]"), ["g-3", "g-4", "g-5", "g-6", "g-7", "g-8", "g-9", "g-10"]);
  assert.equal(new EndedGames(device).has("g-10"), true, "another page on the device");
  assert.equal(new EndedGames(device).has("g-1"), false, "only the last ones");
  // Something else under the key.
  device.setItem(ENDED_KEY, "{");
  assert.equal(new EndedGames(device).has("g-10"), false);
  // Storage throwing (blocked site data) or missing: this page still knows.
  const throwing = new EndedGames({
    getItem: () => {
      throw new Error("x");
    },
    setItem: () => {
      throw new Error("x");
    },
  });
  throwing.add("g-1");
  assert.equal(throwing.has("g-1"), true);
  const none = new EndedGames(null);
  none.add("g-1");
  assert.equal(none.has("g-1"), true);
});

test("開局畫面和快轉的字；能不能接著打看模擬（protocol 和 build）；畫面狀態格式不同時照樣接著打", () => {
  assert.equal(SAVE_EVERY_TICKS, 600, "every 30 seconds of game time (ceo 2026-11-24; was a minute)");
  assert.equal(minuteOf(25_000), 20);
  assert.equal(continueLabel(saved()), "繼續上一局（第 20 分）");
  assert.equal(progressText(2400, 96_000), "快轉中：第 2／80 分");
  assert.equal(canGoOn(saved(), 9, "0123456789ab"), true);
  assert.equal(canGoOn(saved(), 10, "0123456789ab"), false, "another protocol");
  assert.equal(canGoOn(saved(), 9, "ba9876543210"), false, "another simulation");
  assert.equal(screenUsable(saved()), true);
  assert.equal(screenUsable(saved({ screenVersion: SCREEN_VERSION + 1 })), false);
  // Two kinds of words (ceo 2026-10-17).
  assert.equal(failureText("protocol", 0), UPDATED_TEXT);
  assert.equal(failureText("build", 0), "網站已經更新，這一局不能繼續，請開新局");
  for (const reason of ["log", "commands", "hash"] as const) assert.equal(failureText(reason, 15_000), "紀錄對不上（第 12 分），這一局不能繼續");
});

test("模擬的 build：只算 worker 打包進去的模擬檔案，12 碼，每次一樣", async () => {
  const a = await simBuild();
  assert.match(a.id, /^[0-9a-f]{12}$/);
  assert.ok(a.files.includes("sim/src/worker.ts"));
  assert.ok(a.files.includes("sim/src/core/game.ts"));
  assert.ok(a.files.every((f) => f.startsWith("sim/src/")), a.files.join(", "));
  // core's measuring tools are not in the Worker.
  assert.ok(!a.files.includes("sim/src/tournament.ts"));
  assert.ok(!a.files.includes("sim/src/continue-bench.ts"));
  assert.equal((await simBuild()).id, a.id);
});

test("等錢治理存進畫面狀態（等待中的城鎮、花費、玩家自己的預留），讀回來一樣；沒有這一項的舊存檔照樣能接著打", async () => {
  const govern = { towns: [{ town: 3, cost: { food: 0, wood: 150, gold: 150, crystal: 0 } }], own: { food: 0, wood: 150, gold: 100, crystal: 15 } };
  const withWait = saved();
  withWait.screen.govern = govern;
  const store = new SaveStore(Promise.resolve(new MemorySaveBackend()));
  assert.equal(await store.save(withWait), true);
  const back = await store.load();
  assert.deepEqual(back?.screen.govern, govern);
  assert.equal(screenUsable(saved()), true, "a save from before, without it");
  assert.equal(saved().screen.govern, undefined);
});

test("留給新兵的位子（＋遠程／＋法師）存進畫面狀態，「繼續上一局」讀回來照舊；沒有這一項的舊存檔就是沒有位子", async () => {
  const slots = new CallSlots();
  slots.add(21, 4);
  slots.add(22, 5);
  const withCalls = saved();
  withCalls.screen.callSlots = slots.save();
  const store = new SaveStore(Promise.resolve(new MemorySaveBackend()));
  assert.equal(await store.save(withCalls), true);
  const back = new CallSlots();
  back.restore((await store.load())?.screen.callSlots);
  assert.deepEqual(back.save(), [{ building: 21, type: 4 }, { building: 22, type: 5 }]);
  assert.equal(saved().screen.callSlots, undefined);
  const old = new CallSlots();
  old.restore(saved().screen.callSlots);
  assert.deepEqual(old.wanted(), {});
});

test("沒回的時候記在等什麼：資料庫還沒打開、在等讀取或寫入（另一種也還沒回）、排在前一個寫入後面；讀存檔也有時限，只記不放棄（ceo 2026-12-07）", async () => {
  assert.equal(READ_WAIT_MS, 5000);
  const notes: string[] = [];
  const opts = (ended: EndedGames) => ({
    saveWaitMs: 40,
    clearWaitMs: 20,
    readWaitMs: 30,
    ended,
    onLate: (what: string, _ms: number, w: Waiting) => notes.push(`${what} late: ${waitText(w)}`),
    onLateEnd: (what: string, result: string) => notes.push(`${what} ${result}`),
  });
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

  // The database never opens (as the app's IndexedDB may): all three wait on it; the save, queued, on the clear.
  let open: (b: SaveBackend) => void = () => {};
  const kept = new MemorySaveBackend();
  await kept.put(saved({ game: "old", tick: 600 }));
  const store = new SaveStore(new Promise<SaveBackend | null>((r) => (open = r)), opts(new EndedGames(new MemoryStorage())));
  assert.equal(store.busy(), "");
  const read = store.load();
  assert.equal(await store.clear(), "late");
  assert.equal(await store.save(saved({ tick: 1200 })), false);
  assert.deepEqual(notes, ["clear late: 在等資料庫打開", "read late: 在等資料庫打開", "save late: 排在前一個寫入後面，它在等資料庫打開"]);
  assert.equal(store.busy(), "打開資料庫");
  // It opens: the read answers after all (noted, not given up), the clear and the save go through; the read answers with
  // the last write asked for (SaveStore.load).
  open(kept);
  assert.equal((await read)?.game, "g-1");
  await wait(0);
  assert.deepEqual(notes.slice(3), ["read written", "clear written", "save written"]);
  assert.equal(store.busy(), "");

  // Opened, its requests not answered: the read waits on its request, the clear on its own with the read still out.
  notes.length = 0;
  const held: (() => void)[] = [];
  const stuck: SaveBackend = {
    get: () => new Promise((r) => held.push(() => r(undefined))),
    put: () => new Promise((r) => held.push(() => r())),
    clear: () => new Promise((r) => held.push(() => r())),
  };
  const s2 = new SaveStore(Promise.resolve(stuck), opts(new EndedGames(new MemoryStorage())));
  await wait(0);
  const r2 = s2.load();
  // Until its request is out, on microtasks only: no timer before the clear starts, which a busy runner could stretch
  // past the read's limit (#653's check, run 48589549112, stretched a wait(0) past 10 ms).
  for (let i = 0; i < 100 && held.length === 0; i++) await Promise.resolve();
  assert.equal(held.length, 1);
  assert.equal(await s2.clear(), "late");
  await wait(15);
  assert.equal(s2.busy(), "讀取、寫入");
  // Which of the two is noted first is not the point (a runner held up past both limits may note either first): each
  // says what was out when its own limit passed, the same either way.
  assert.deepEqual([...notes].sort(), ["clear late: 在等寫入，讀取也還沒回", "read late: 在等讀取，寫入也還沒回"].sort());
  assert.equal(await s2.save(saved({ tick: 1800 })), false);
  assert.deepEqual(notes.slice(2), ["save late: 排在前一個寫入後面，它在等寫入"]);
  for (const f of held.splice(0)) f();
  assert.equal((await r2)?.game, "g-1");
  await wait(0);
  for (const f of held.splice(0)) f();
  await wait(0);
  assert.deepEqual(notes.slice(3), ["read written", "clear written", "save written"]);
  // In time: nothing noted.
  notes.length = 0;
  const r3 = s2.load();
  await wait(0);
  for (const f of held.splice(0)) f();
  await r3;
  assert.deepEqual(notes, []);
});

test("在等什麼的字", () => {
  assert.equal(waitText({ on: "open" }), "在等資料庫打開");
  assert.equal(waitText({ on: "read" }), "在等讀取");
  assert.equal(waitText({ on: "write", also: "read" }), "在等寫入，讀取也還沒回");
  assert.equal(waitText({ on: "read", also: "write" }), "在等讀取，寫入也還沒回");
  assert.equal(waitText({ on: "queued", ahead: "write" }), "排在前一個寫入後面，它在等寫入");
});
