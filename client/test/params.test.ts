import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_TEST_TPS, parseParams, SPEED_TPS } from "../src/params.ts";

test("game speeds are 20, 30 and 40 ticks per second (D-024)", () => {
  assert.deepEqual(SPEED_TPS, { slow: 20, normal: 30, fast: 40 });
});

test("a plain page has no test hook and no tick-rate override", () => {
  assert.deepEqual(parseParams(""), { test: false, tps: null, mock: false, round7: false, scenario: null, enemyAi: true, hint: true, logsUrl: null, map: null, watch: false, seed: null, outpost: false, outpostHide: false, walls: false, siege: false, keep: false, market: false, mine: false, art: null, culture: null, gallery: null, ui: null, view: null, ghost: null, loadTimes: false, ground: "real", groundQuality: "high", edge: false, tex: null, measure: null, measureSeconds: null, artLab: false, res: 2, groundCache: true });
});

test("tps, mock, r7, scenario and ai are ignored without test=1", () => {
  assert.deepEqual(parseParams("?tps=200&mock=1&r7=1&scenario=e2e&ai=0&hint=0&logs=https://x.test/logs&map=random&watch=1&culture=w&gallery=1"), { test: false, tps: null, mock: false, round7: false, scenario: null, enemyAi: true, hint: true, logsUrl: null, map: null, watch: false, seed: null, outpost: false, outpostHide: false, walls: false, siege: false, keep: false, market: false, mine: false, art: null, culture: null, gallery: null, ui: null, view: null, ghost: null, loadTimes: false, ground: "real", groundQuality: "high", edge: false, tex: null, measure: null, measureSeconds: null, artLab: false, res: 2, groundCache: true });
});

test("test=1 turns on the hook and allows a faster tick rate and the fake world", () => {
  assert.deepEqual(parseParams("?test=1&tps=200"), { test: true, tps: 200, mock: false, round7: false, scenario: null, enemyAi: true, hint: false, logsUrl: null, map: null, watch: false, seed: null, outpost: false, outpostHide: false, walls: false, siege: false, keep: false, market: false, mine: false, art: null, culture: null, gallery: null, ui: null, view: null, ghost: null, loadTimes: false, ground: null, groundQuality: "high", edge: false, tex: null, measure: null, measureSeconds: null, artLab: false, res: 2, groundCache: true });
  assert.equal(parseParams("?test=1&mock=1").mock, true);
  assert.equal(parseParams("?test=1&mock=1").round7, false);
  assert.equal(parseParams("?test=1&mock=1&r7=1").round7, true);
  assert.equal(parseParams("?test=1&map=random").map, "random");
  assert.equal(parseParams("?test=1&map=twin-rivers").map, "twin-rivers");
  assert.equal(parseParams("?test=1&map=fixed").map, "fixed");
  assert.equal(parseParams("?test=1&map=huge").map, null);
  assert.equal(parseParams("?test=1&watch=1").watch, true);
  assert.equal(parseParams("?test=1&seed=12345").seed, 12345);
  assert.equal(parseParams("?test=1&mock=1&outpost=1").outpost, true);
  assert.equal(parseParams("?test=1&outpost=1").outpost, false, "the fake world only");
  assert.equal(parseParams("?test=1&mock=1&outpost=1&hide=1").outpostHide, true, "3 × 3 哨所 (D-119)");
  assert.equal(parseParams("?test=1&mock=1&hide=1").outpostHide, false, "with the outposts only");
  assert.equal(parseParams("?test=1&culture=w").culture, "w");
  assert.equal(parseParams("?test=1&culture=B").culture, null);
  assert.equal(parseParams("?test=1&mock=1&gallery=1").gallery, "units");
  assert.equal(parseParams("?test=1&mock=1&gallery=b").gallery, "buildings");
  assert.equal(parseParams("?test=1&mock=1&mine=1").mine, true);
  assert.equal(parseParams("?test=1&ghost=outline").ghost, "outline");
  assert.equal(parseParams("?ghost=outline").ghost, null, "test pages only");
  assert.equal(parseParams("?test=1&mine=1").mine, false, "the fake world only");
  assert.equal(parseParams("?test=1&gallery=1").gallery, null, "the fake world only");
  assert.equal(parseParams("?test=1&view=oblique").view, "oblique");
  assert.equal(parseParams("?view=oblique").view, null, "test pages only");
  assert.equal(parseParams("?test=1&ui=r6").ui, "r6");
  // Any page (R24-01): a real game in 正式介面, its log sent (not a test page: logs, hint, ground as always).
  assert.equal(parseParams("?ui=r6").ui, "r6");
  assert.equal(parseParams("?ui=proto").ui, "proto");
  assert.equal(parseParams("?ui=r7").ui, null);
  assert.equal(parseParams("?ui=r6").test, false);
  assert.equal(parseParams("?ui=r6").hint, true);
  assert.equal(parseParams("?ui=r6").ground, "real");
  assert.equal(parseParams("?test=1&loadtimes=1").loadTimes, true);
  assert.equal(parseParams("?loadtimes=1").loadTimes, false, "test pages only");
  assert.equal(parseParams("?test=1&ground=real").ground, "real");
  assert.equal(parseParams("?test=1").ground, null, "a test page: the greens unless asked");
  assert.equal(parseParams("").ground, "real", "the players': always (ceo 2026-10-25)");
  assert.equal(parseParams("?test=1&ground=real&groundq=low").groundQuality, "low");
  // 浮空大陸's edge (R11): a test page's only.
  assert.equal(parseParams("?test=1&edge=1").edge, true);
  assert.equal(parseParams("?edge=1").edge, false);
  assert.equal(parseParams("?test=1&scenario=e2e").scenario, "e2e");
  assert.equal(parseParams("?test=1&scenario=perf360").scenario, "perf360", "量測 360 人 (D-083)");
  assert.equal(parseParams("?test=1&scenario=wallshift").scenario, "wallshift", "牆上守軍換邊的錄影場景 (D-119)");
  assert.equal(parseParams("?scenario=wallshift").scenario, null);
  assert.equal(parseParams("?test=1&art=test").art, "test", "the e2e tests' stand-in atlases (D-085)");
  assert.equal(parseParams("?art=x3").art, null, "test pages only");
  assert.equal(parseParams("?test=1&art=x9").art, null);
  assert.equal(parseParams("?test=1&scenario=bogus").scenario, null);
});

test("test=1&ai=0 leaves the opponent to stand still (main-flow e2e); anything else keeps the computer", () => {
  assert.equal(parseParams("?test=1&ai=0").enemyAi, false);
  assert.equal(parseParams("?test=1&ai=1").enemyAi, true);
  assert.equal(parseParams("?test=1").enemyAi, true);
});

test("seed: test pages only, a whole number from 1 to 2^31 - 1", () => {
  assert.equal(parseParams("?seed=7").seed, null);
  assert.equal(parseParams(`?test=1&seed=${0x7fffffff}`).seed, 0x7fffffff);
  for (const bad of ["0", "-5", "1.5", "abc", "", "2147483648", "99999999999"]) {
    assert.equal(parseParams(`?test=1&seed=${bad}`).seed, null, bad);
  }
});

test("tps is capped and must be a positive whole number", () => {
  assert.equal(parseParams(`?test=1&tps=${MAX_TEST_TPS * 10}`).tps, MAX_TEST_TPS);
  for (const bad of ["0", "-5", "1.5", "abc", ""]) {
    assert.equal(parseParams(`?test=1&tps=${bad}`).tps, null, bad);
  }
});

test("開局提示：玩家的頁面每局都有；測試頁要加 hint=1 才有，其他測試直接進戰場（D-044）", () => {
  assert.equal(parseParams("").hint, true);
  assert.equal(parseParams("?v=7a8b202").hint, true);
  assert.equal(parseParams("?test=1").hint, false);
  assert.equal(parseParams("?test=1&hint=1").hint, true);
  assert.equal(parseParams("?test=1&hint=0").hint, false);
});

test("對局紀錄：test=1&logs= 改傳到那個網址（e2e 攔截用）；沒有 test=1、或不是 http(s) 都不算（D-056）", () => {
  assert.equal(parseParams("?test=1&logs=https://game-logs.test/logs").logsUrl, "https://game-logs.test/logs");
  assert.equal(parseParams("?logs=https://game-logs.test/logs").logsUrl, null);
  assert.equal(parseParams("?test=1&logs=javascript:alert(1)").logsUrl, null);
  assert.equal(parseParams("?test=1").logsUrl, null);
});

test("貼圖與 art-v7 量測（D-128）：?tex=、?measure= 玩家的頁面也有（手機量測）；?measures= 只有測試頁", () => {
  assert.equal(parseParams("?tex=astc").tex, "astc");
  assert.equal(parseParams("?tex=png").tex, "png");
  assert.equal(parseParams("?tex=etc").tex, null);
  assert.equal(parseParams("?measure=x3-astc").measure, "x3-astc");
  assert.equal(parseParams("?measure=x3").measure, null);
  assert.equal(parseParams("?test=1&measures=5").measureSeconds, 5);
  assert.equal(parseParams("?measures=5").measureSeconds, null);
  assert.equal(parseParams("?test=1&measures=0").measureSeconds, null);
});

test("?test=1&artlab=1：這一局用 art-lab.lock.json 的美術（art-v7 的 R9 地面、菱形）；玩家的頁面沒有", () => {
  assert.equal(parseParams("?test=1&artlab=1").artLab, true);
  assert.equal(parseParams("?artlab=1").artLab, false);
});

test("戰場像素比 is 2 (the user 2026-11-07); a test page may ask the device's or a number from 0.1 to 4 (ceo 2026-12-01); a player's page always 2", () => {
  // A player's page (no test=1): 2, whatever it asks.
  assert.equal(parseParams("").res, 2);
  assert.equal(parseParams("?res=device").res, 2);
  assert.equal(parseParams("?res=1").res, 2);
  assert.equal(parseParams("?res=0.5").res, 2);
  // A test page: as asked.
  assert.equal(parseParams("?test=1").res, 2);
  assert.equal(parseParams("?test=1&res=2").res, 2);
  assert.equal(parseParams("?test=1&res=device").res, "device");
  assert.equal(parseParams("?test=1&res=1").res, 1);
  assert.equal(parseParams("?test=1&res=0.5").res, 0.5);
  assert.equal(parseParams("?test=1&res=0.1").res, 0.1);
  assert.equal(parseParams("?test=1&res=4").res, 4);
  // Out of 0.1–4, or not a number: 2.
  assert.equal(parseParams("?test=1&res=0.05").res, 2);
  assert.equal(parseParams("?test=1&res=5").res, 2);
  assert.equal(parseParams("?test=1&res=0").res, 2);
  assert.equal(parseParams("?test=1&res=-1").res, 2);
  assert.equal(parseParams("?test=1&res=x").res, 2);
  assert.equal(parseParams("?test=1&res=").res, 2);
});

test("地面快取 (ceo b2 2026-11-07) is on unless ?test=1&gcache=0; a plain page cannot turn it off", () => {
  assert.equal(parseParams("").groundCache, true);
  assert.equal(parseParams("?test=1").groundCache, true);
  assert.equal(parseParams("?test=1&gcache=0").groundCache, false);
  assert.equal(parseParams("?test=1&gcache=1").groundCache, true);
  assert.equal(parseParams("?gcache=0").groundCache, true);
});
