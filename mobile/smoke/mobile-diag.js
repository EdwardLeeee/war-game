// The smoke test's eyes in the page (mobile/scripts/web.ts --smoke puts it first in <head>; never in
// the app that ships). It counts page errors from the very start, notes a few facts about the web
// view, and writes them as one line of text at the bottom-left corner, where the XCUITest
// (mobile/ci/SmokeUITests.swift) reads it through the accessibility tree:
//   mobile-diag {"errors":0,"first":"","sw":false,"astc":true,...,"saved":2400,"prev":[...]}
//
// The background save (D-083: the page keeps the game on visibilitychange / pagehide): what happened
// after the page went away is kept in localStorage and shown by the next page as "prev":
//   "app-away <t>" / "hidden <t>"  the event, at Date.now() (the full list is further down)
//   "saved 2615 <t>"               the kept game's tick (IndexedDB) changed, then
//   "alive <t>"                    the page still ran then (written every 500 ms for 20 s)
// and "saved" is the kept game's tick as this page finds it.
(() => {
  const LOG = "mobile-diag-log";
  /** 美術 for the next game (client/src/art/pref.ts's ART_KEY): "off" loads no atlases (units', buildings', ground's). */
  const ART = "war-game.proto.art";
  const d = {
    errors: 0,
    first: "",
    /** navigator.serviceWorker exists (the client registers sw.js only then). */
    sw: "serviceWorker" in navigator,
    swRegs: null,
    webgl2: null,
    /** WEBGL_compressed_texture_astc on a WebGL 2 context: the iPhone's art path (D-128) or x2 PNG. */
    astc: null,
    proto: location.protocol,
    native: null,
    /** The kept game's tick (繼續上一局's IndexedDB), null: none. */
    saved: null,
    /** The kept game's sim build (its "build"), null: none. */
    savedBuild: null,
    /** localStorage's war-game.proto.art, 美術 for the next game (client): null none (3 倍), "off"… */
    art: null,
    /** What the page before did after it went away. */
    prev: [],
    /** What this page did since it last went away (read again each second). */
    now: [],
  };
  const note = (what) => {
    d.errors += 1;
    if (d.first === "") d.first = String(what).slice(0, 160);
  };
  // Capture: elements that fail to load (a missing file) as well as script errors.
  addEventListener("error", (e) => note(e.message || `load failed: ${e.target?.src ?? e.target?.href ?? "?"}`), true);
  addEventListener("unhandledrejection", (e) => note(`unhandled rejection: ${e.reason?.message ?? e.reason}`));
  const error = console.error.bind(console);
  console.error = (...args) => {
    note(args.map(String).join(" "));
    error(...args);
  };
  try {
    const gl = document.createElement("canvas").getContext("webgl2");
    d.webgl2 = gl !== null;
    d.astc = gl === null ? null : gl.getExtension("WEBGL_compressed_texture_astc") !== null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  } catch (e) {
    note(`diag webgl: ${e}`);
  }

  // The page before's log, then a fresh one for this page.
  try {
    d.prev = JSON.parse(localStorage.getItem(LOG) ?? "[]");
  } catch {
    d.prev = ["unreadable"];
  }
  localStorage.setItem(LOG, "[]");

  /**
   * The kept game's tick, read without ever creating the database: a fresh install has none yet,
   * and making it here (with no store) would break the client's own first open.
   */
  const savedTick = () =>
    new Promise((resolve) => {
      let req;
      try {
        req = indexedDB.open("war-game-continue");
      } catch {
        resolve("no indexedDB");
        return;
      }
      req.onupgradeneeded = () => req.transaction.abort();
      req.onerror = (e) => {
        e.preventDefault();
        resolve(null);
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          const get = db.transaction("game", "readonly").objectStore("game").get("last");
          get.onsuccess = () => {
            d.savedBuild = typeof get.result?.build === "string" ? get.result.build : null;
            resolve(typeof get.result?.tick === "number" ? get.result.tick : null);
            db.close();
          };
          get.onerror = () => {
            resolve(null);
            db.close();
          };
        } catch {
          resolve(null);
          db.close();
        }
      };
    });
  /**
   * The kept game changed by `change` (given it, or null: none; it returns the new one, null to
   * delete it, or undefined to leave it), without ever creating the database. Resolves to what
   * was done: "changed", "deleted", "left", or why not.
   */
  const changeSave = (change) =>
    new Promise((resolve) => {
      let req;
      try {
        req = indexedDB.open("war-game-continue");
      } catch {
        resolve("no indexedDB");
        return;
      }
      req.onupgradeneeded = () => req.transaction.abort();
      req.onerror = (e) => {
        e.preventDefault();
        resolve("no database");
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          const store = db.transaction("game", "readwrite").objectStore("game");
          const get = store.get("last");
          get.onsuccess = () => {
            const next = change(get.result ?? null);
            if (next === undefined) {
              resolve("left");
              db.close();
              return;
            }
            const done = next === null ? store.delete("last") : store.put(next, "last");
            done.onsuccess = () => {
              resolve(next === null ? "deleted" : "changed");
              db.close();
            };
            done.onerror = () => {
              resolve("not written");
              db.close();
            };
          };
          get.onerror = () => {
            resolve("not read");
            db.close();
          };
        } catch (e) {
          resolve(`failed: ${e}`);
          db.close();
        }
      };
    });
  /** TestFlight 0.1.0 (4)'s sim build (ceo 2026-12-01): a game kept by it is one the app can no longer go on with. */
  const OLD_BUILD = "40b95e9b4837";

  // The background save (#590's app-away, #596; ceo 2026-11-30): every event of every trip away,
  // each with Date.now() (the simulator shares the Mac's clock with the XCUITest):
  //   "app-away <t>"      the app's willResignActive event (SceneDelegate, #590)
//   "clock <event> <s> <t>"   the HUD's game time in seconds as app-away, hidden or pagehide came
//   "tap <type> <label> <t>"  a pointerdown, pointerup, pointercancel or click while 繼續 is on screen, or on 開始 or 知道了
  //   "dialog <title> <t>" / "dialog shut <t>"   the HUD's dialog with a 知道了 opened, and what came after it
  //   "pause <t>" / "resume <t>"   Capacitor's (scene didEnterBackground / willEnterForeground)
  //   "hidden <t>" / "visible <t>" / "pagehide <t>" / "blur <t>" / "focus <t>"
  //   "start <tick> <t>", "saved <tick> <t>"   the kept game's tick, watched for 20 s from a leave
  //   "alive <t>"         the last time the page ran within those 20 s (one line, overwritten)
  //   "gpu-lost <t>" / "gpu-restored <t>"   a canvas's WebGL context lost and given back (below)
  const record = (line) => {
    try {
      const log = JSON.parse(localStorage.getItem(LOG) ?? "[]");
      log.push(line);
      localStorage.setItem(LOG, JSON.stringify(log.slice(-120)));
    } catch {
      // nothing to do: the log is only the test's
    }
  };
  let trip = 0;
  let watching = false;
  const leaving = async (what) => {
    record(`${what} ${Date.now()}`);
    if (watching) return;
    watching = true;
    const mine = ++trip;
    // Watch the save land, and how long the page keeps running, for 20 s (or until it is back).
    let last = await savedTick();
    record(`start ${last} ${Date.now()}`);
    let lastAlive = 0;
    const end = Date.now() + 20000;
    while (Date.now() < end && trip === mine && watching) {
      await new Promise((r) => setTimeout(r, 250));
      const now = await savedTick();
      if (now !== last) {
        last = now;
        record(`saved ${now} ${Date.now()}`);
      }
      if (Date.now() - lastAlive >= 500) {
        lastAlive = Date.now();
        try {
          const log = JSON.parse(localStorage.getItem(LOG) ?? "[]").filter((l) => !String(l).startsWith("alive "));
          log.push(`alive ${lastAlive}`);
          localStorage.setItem(LOG, JSON.stringify(log.slice(-120)));
        } catch {
          // as above
        }
      }
    }
  };
  const back = (what) => {
    record(`${what} ${Date.now()}`);
    watching = false;
  };
  /** The HUD's game time (m:ss, the largest shown) in seconds; null: none on the page. */
  const hudSeconds = () => {
    let best = null;
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n !== null; n = walk.nextNode()) {
      const m = /^\s*(\d+):(\d{2})\s*$/.exec(n.nodeValue ?? "");
      if (m) best = Math.max(best ?? 0, Number(m[1]) * 60 + Number(m[2]));
    }
    return best;
  };
  // "clock <event> <s> <t>": the game time on the HUD as each of app-away, hidden and pagehide came
  // (ceo 2026-11-30: the save is checked against the first of them, not against the test's
  // reading before it pressed Home: the simulator's Home press can take seconds to reach the app,
  // run 46427077216's kill 3).
  const leave = (what) => {
    void leaving(what);
    record(`clock ${what} ${hudSeconds()} ${Date.now()}`);
  };
  document.addEventListener("app-away", () => leave("app-away"));
  // "tap <type> <label> <t>": pointerdown and click on the page while a 繼續 is on screen (ceo
  // 2026-12-01: run 46433051004's main smoke test tapped 繼續 and the game stayed paused: did the
  // page get that tap?). <label>: the button's (or link's) aria-label or text, spaces taken out;
  // the element's tag when it is not in one.
  const resumeShown = () => [...document.querySelectorAll("button")].some((b) => (b.textContent ?? "").includes("繼續") && b.getClientRects().length > 0);
  const tapLabel = (target) => {
    if (!(target instanceof Element)) return "?";
    const e = target.closest("button,[role=button],a") ?? target;
    return ((e.getAttribute("aria-label") ?? e.textContent ?? "").replace(/\s+/g, "") || e.tagName).slice(0, 16);
  };
  // pointerup and pointercancel too (ceo 2026-12-01: release run 46522137398 had pointerdowns on
  // 繼續 that never became a click).
  // And on 開始 itself (ceo 2026-12-09: runs 46426892107 and 48259369990 tapped 開始 and the start
  // screen stayed for 10 minutes: did the page get that tap?). Only taps on that button: the
  // start screen's other buttons (難度, 地圖; 按鈕不動 taps them) would fill the log.
  // And on 知道了 (ceo 2026-12-10: walk-full run 48349503741's tap on 開局提示's 知道了 was a
  // pointerdown and a pointercancel, no click, and the hint stayed): logged then only because the
  // paused HUD's 繼續 was on screen. Its dialogs come one at a time, so the log stays short.
  const onStart = (target) => target instanceof Element && target.closest("#start-game") !== null;
  const onOk = (target) => tapLabel(target) === "知道了";
  for (const type of ["pointerdown", "pointerup", "pointercancel", "click"]) {
    addEventListener(type, (e) => {
      if (resumeShown() || onStart(e.target) || onOk(e.target)) record(`tap ${type} ${tapLabel(e.target)} ${Date.now()}`);
    }, true);
  }
  // The HUD's dialog (hud.ts openDialog: one div.dialog, hidden when shut, aria-label its title):
  // whether a tap on 知道了 closed it, or another dialog came in its place (the smoke test's
  // tapTaken). Only dialogs with a 知道了, and what came after one (ceo 2026-12-10: the menus and
  // panels 走一遍 opens filled the 32 lines kept for taps, leaves and saves). Read once the change's
  // task is done, so the dialog's buttons are in.
  let dialogSaid = "";
  let okSaid = false;
  new MutationObserver((changes) => {
    for (const d of new Set(changes.map((c) => c.target))) {
      if (!(d instanceof HTMLElement) || !d.classList.contains("dialog")) continue;
      const ok = !d.hidden && [...d.querySelectorAll("button")].some((b) => tapLabel(b) === "知道了");
      const now = d.hidden ? "dialog shut" : `dialog ${(d.getAttribute("aria-label") ?? "?").replace(/\s+/g, "")}`;
      if (now === dialogSaid || !(ok || okSaid)) continue;
      dialogSaid = now;
      okSaid = ok;
      record(`${now} ${Date.now()}`);
    }
  }).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ["hidden", "aria-label"] });
  document.addEventListener("pause", () => void leaving("pause"));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") leave("hidden");
    else back("visible");
  });
  addEventListener("pagehide", () => leave("pagehide"));
  addEventListener("blur", () => record(`blur ${Date.now()}`));
  addEventListener("focus", () => record(`focus ${Date.now()}`));
  document.addEventListener("freeze", () => record(`freeze ${Date.now()}`));
  document.addEventListener("resume", () => back("resume"));
  // "gpu-lost <t>" / "gpu-restored <t>": a canvas's WebGL context lost and given back (client
  // 2026-12-01: run 46605113997's part 3 lost it with the runner short of memory, and the game,
  // as designed, stopped with 「畫面資源不足，請重新整理」; its steps after read as buttons that did
  // nothing). The events are the canvas's and do not bubble: caught on the way down.
  addEventListener("webglcontextlost", () => record(`gpu-lost ${Date.now()}`), true);
  addEventListener("webglcontextrestored", () => record(`gpu-restored ${Date.now()}`), true);

  const box = document.createElement("div");
  box.id = "mobile-diag";
  box.style.cssText =
    "position:fixed;left:2px;bottom:2px;z-index:2147483647;pointer-events:none;font:9px/1.2 monospace;color:#fff;background:rgba(0,0,0,.55);padding:1px 3px;max-width:70vw;white-space:normal";
  /**
   * Writes a line only when it changed: a text node replaced every second can be missing from the
   * accessibility tree just when XCUITest reads it (PR #580's first run: "No matches found" for
   * mobile-diag, read a second time right after the first).
   */
  const put = (el, text) => {
    if (el.textContent !== text) el.textContent = text;
  };
  const show = () => {
    try {
      d.now = JSON.parse(localStorage.getItem(LOG) ?? "[]").slice(-32);
    } catch {
      d.now = ["unreadable"];
    }
    d.native = typeof window.Capacitor?.isNativePlatform === "function" ? window.Capacitor.isNativePlatform() : null;
    try {
      d.art = localStorage.getItem(ART);
    } catch {
      d.art = "unreadable";
    }
    put(box, `mobile-diag ${JSON.stringify(d)}`);
  };
  // The web view's screen, measured (client 2026-11-27: the app's numbers for its own tests, not
  // looked up): a second line at the top-left corner, read by SmokeUITests.testViewFacts in each
  // landscape, at the system's default and largest text size, and in Safari for comparison:
  //   mobile-view {"iw":932,"ih":430,"vv":[932,430,1,0,0],"dpr":3,"safe":[0,59,21,59],...}
  // safe: env(safe-area-inset-top, right, bottom, left) in CSS px; sysBody: -apple-system-body's
  // size (Dynamic Type reaches the page only through it); w15: four 國 at 15px -apple-system (the
  // client's font), wider than 60 when text is inflated.
  const view = document.createElement("div");
  view.id = "mobile-view";
  view.style.cssText =
    "position:fixed;left:2px;top:2px;z-index:2147483647;pointer-events:none;font:9px/1.2 monospace;color:#fff;background:rgba(0,0,0,.55);padding:1px 3px;max-width:70vw;white-space:normal";
  const probes = document.createElement("div");
  probes.style.cssText = "position:fixed;left:0;top:0;visibility:hidden;pointer-events:none";
  const safe = document.createElement("div");
  safe.style.cssText =
    "position:fixed;inset:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)";
  const sysBody = document.createElement("span");
  sysBody.style.font = "-apple-system-body";
  sysBody.textContent = "國";
  const w15 = document.createElement("span");
  w15.style.cssText = "font:15px -apple-system;white-space:nowrap";
  w15.textContent = "國國國國";
  probes.append(safe, sysBody, w15);
  const r2 = (v) => Math.round(v * 100) / 100;
  const facts = () => {
    try {
      const cs = getComputedStyle(safe);
      const html = getComputedStyle(document.documentElement);
      const body = getComputedStyle(document.body);
      const vv = window.visualViewport;
      const button = [...document.querySelectorAll("button")].find((b) => b.getClientRects().length > 0);
      return {
        iw: innerWidth,
        ih: innerHeight,
        cw: document.documentElement.clientWidth,
        ch: document.documentElement.clientHeight,
        vv: vv ? [r2(vv.width), r2(vv.height), r2(vv.scale), r2(vv.offsetLeft), r2(vv.offsetTop)] : null,
        scr: [screen.width, screen.height, screen.availWidth, screen.availHeight],
        dpr: devicePixelRatio,
        safe: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map((v) => r2(parseFloat(v))),
        orient: screen.orientation?.type ?? null,
        wo: typeof window.orientation === "number" ? window.orientation : null,
        tsa: [html.webkitTextSizeAdjust ?? null, body.webkitTextSizeAdjust ?? null],
        fs: [html.fontSize, body.fontSize],
        sysBody: getComputedStyle(sysBody).fontSize,
        w15: r2(w15.getBoundingClientRect().width),
        button: button ? [button.textContent.trim().slice(0, 8), getComputedStyle(button).fontSize, r2(button.getBoundingClientRect().height)] : null,
        ua: navigator.userAgent,
      };
    } catch (e) {
      return { failed: String(e) };
    }
  };
  /**
   * A stand-in for client's stable-buttons page (only at ?test=1&mock=1&stable=fake), so the tapping
   * side (SmokeUITests.testStableButtons) is checked without it: the start screen's choices as the
   * targets, one of them tapped three times. Its "ok" is about the taps only (none missed, each step
   * reached); whether a box moved is the client's page's question.
   */
  const fakeStable = () => {
    const line = document.createElement("div");
    line.style.cssText =
      "position:fixed;left:2px;bottom:40px;z-index:2147483647;pointer-events:none;font:9px/1.2 monospace;color:#fff;background:rgba(0,0,0,.55);padding:1px 3px;max-width:70vw";
    document.body.append(line);
    const s = { step: 0, total: 0, next: null, miss: 0, misses: [], done: false, ok: false };
    let seq = 0;
    let targets = [];
    let count = 0;
    const publish = () => put(line, `stable-buttons ${JSON.stringify(s)}`);
    const next = () => {
      if (s.step >= targets.length) {
        s.next = null;
        s.done = true;
        s.ok = s.miss === 0;
      } else {
        const b = targets[s.step];
        const r = b.getBoundingClientRect();
        seq += 1;
        s.next = { id: b.textContent.trim(), x: r2(r.x + r.width / 2), y: r2(r.y + r.height / 2), times: s.step === 1 ? 3 : 1, gap: 150, seq };
      }
      publish();
    };
    addEventListener(
      "pointerup",
      (e) => {
        if (s.done || s.next === null) return;
        if (!targets[s.step].contains(e.target)) {
          s.miss += 1;
          s.misses.push(`${Math.round(e.clientX)},${Math.round(e.clientY)} ${e.target.tagName} ${String(e.target.textContent).trim().slice(0, 8)}`);
          publish();
          return;
        }
        count += 1;
        if (count < s.next.times) return;
        count = 0;
        s.step += 1;
        // As the client's page: no next while it measures, then a new seq.
        s.next = null;
        publish();
        setTimeout(next, 1000);
      },
      true,
    );
    // The start screen's choices (not 開始 or 新手教學, which leave it), once it is drawn.
    const wait = setInterval(() => {
      targets = [...document.querySelectorAll("#start button")].filter(
        (b) => b.getClientRects().length > 0 && !["開始", "新手教學"].includes(b.textContent.trim()),
      );
      if (targets.length < 3) return;
      clearInterval(wait);
      targets = targets.slice(0, 4);
      s.total = targets.length;
      next();
    }, 500);
  };
  // The gestures' stand-in (stable=gestures; ceo 2026-12-01: the 走一遍 page will ask for more than
  // taps): the same line as client's 按鈕不動 page, with next.how (SmokeUITests.Next's rules), over
  // a surface that takes every pointer. Each gesture is judged by the game's own lines (client/src/
  // tuning.ts and input/gestures.ts, client 2026-12-01): a tap under LONG_PRESS_MS 350 and within
  // TAP_SLOP_PX 10; two taps let go within DOUBLE_TAP_MS 300 and DOUBLE_TAP_SLOP_PX 30; a long press
  // held over 350 and within 10; a drag moved over 10, its hold under 350 (the camera's) or over it
  // (a box); a pinch, two fingers at once, their distance the asked way. Each one's press times
  // and moves are kept in "got", to set against those lines.
  const fakeGestures = () => {
    const line = document.createElement("div");
    line.style.cssText =
      "position:fixed;left:2px;bottom:40px;z-index:2147483647;pointer-events:none;font:9px/1.2 monospace;color:#fff;background:rgba(0,0,0,.55);padding:1px 3px;max-width:70vw";
    const surface = document.createElement("div");
    surface.style.cssText = "position:fixed;inset:0;z-index:2147483646;touch-action:none;background:rgba(40,60,90,.25)";
    const cx = Math.round(innerWidth / 2);
    const cy = Math.round(innerHeight / 2);
    // A clear box the pinch can be asked on by its name (next.el; client 2026-12-01: the 走一遍
    // page's "walk-pinch" over the battlefield, so that neither finger lands on the HUD), letting
    // the touches through to what is under it.
    const pinchBox = { x: cx - 180, y: cy - 100, w: 360, h: 200 };
    const box = document.createElement("div");
    box.setAttribute("role", "img");
    box.setAttribute("aria-label", "walk-pinch");
    box.style.cssText = `position:fixed;left:${pinchBox.x}px;top:${pinchBox.y}px;width:${pinchBox.w}px;height:${pinchBox.h}px;z-index:2147483647;pointer-events:none;border:1px dashed rgba(255,255,255,.5)`;
    document.body.append(surface, box, line);
    const asks = [
      { id: "tap", how: "tap", x: 320, y: 180 },
      { id: "double", how: "double", x: 480, y: 180 },
      { id: "long", how: "long", x: 640, y: 180, hold: 600 },
      { id: "drag", how: "drag", x: 250, y: 300, x2: 650, y2: 320, hold: 0, ms: 300 },
      { id: "box", how: "drag", x: 300, y: 150, x2: 560, y2: 330, hold: 600, ms: 300 },
      { id: "pinch-out", how: "pinch", x: cx, y: cy, scale: 2, ms: 500 },
      { id: "pinch-in", how: "pinch", x: cx, y: cy, scale: 0.5, ms: 500 },
      { id: "pinch-box-out", how: "pinch", x: cx, y: cy, scale: 2, ms: 500, el: "walk-pinch" },
      { id: "pinch-box-in", how: "pinch", x: cx, y: cy, scale: 0.5, ms: 500, el: "walk-pinch" },
    ];
    const s = { step: 0, total: asks.length, next: null, miss: 0, misses: [], got: [], done: false, ok: false };
    let seq = 0;
    let presses = [];
    const live = new Map();
    let quiet = 0;
    const publish = () => put(line, `stable-buttons ${JSON.stringify(s)}`);
    const next = () => {
      presses = [];
      if (s.step >= asks.length) {
        s.next = null;
        s.done = true;
        s.ok = s.miss === 0;
      } else {
        seq += 1;
        s.next = { ...asks[s.step], seq };
      }
      publish();
    };
    const near = (ax, ay, bx, by, px) => Math.hypot(ax - bx, ay - by) <= px;
    const ms = (p) => Math.round(p.t - p.t0);
    const judge = (a, ps) => {
      const one = ps[0];
      const got = {
        id: a.id,
        presses: ps.map((p) => ({ ms: ms(p), moved: Math.round(p.moved), held: p.firstMove === null ? null : Math.round(p.firstMove - p.t0), from: [Math.round(p.x0), Math.round(p.y0)], to: [Math.round(p.x), Math.round(p.y)], up: p.up })),
      };
      const why = [];
      const atOnce = ps.length === 0 ? 0 : Math.max(...ps.map((p) => ps.filter((q) => q.t0 <= p.t0 && q.t >= p.t0).length));
      if (ps.length === 0) why.push("nothing came");
      else if (a.how === "tap") {
        if (ps.length !== 1) why.push(`${ps.length} presses`);
        else if (!(ms(one) < 350 && one.moved <= 10 && near(one.x0, one.y0, a.x, a.y, 20))) why.push("not a tap");
      } else if (a.how === "double") {
        if (ps.length !== 2) why.push(`${ps.length} presses`);
        else {
          got.apart = Math.round(ps[1].t - ps[0].t);
          if (!ps.every((p) => ms(p) < 350 && p.moved <= 10 && near(p.x0, p.y0, a.x, a.y, 20))) why.push("a press not a tap");
          if (got.apart > 300 || !near(ps[0].x, ps[0].y, ps[1].x, ps[1].y, 30)) why.push(`let go ${got.apart} ms apart`);
        }
      } else if (a.how === "long") {
        if (ps.length !== 1) why.push(`${ps.length} presses`);
        else if (!(ms(one) > 350 && one.moved <= 10 && near(one.x0, one.y0, a.x, a.y, 20))) why.push("not a long press");
      } else if (a.how === "drag") {
        if (ps.length !== 1) why.push(`${ps.length} presses`);
        else {
          if (!(one.moved > 10 && near(one.x0, one.y0, a.x, a.y, 20) && near(one.x, one.y, a.x2, a.y2, 20))) why.push("not from and to the asked places");
          const held = one.firstMove === null ? ms(one) : one.firstMove - one.t0;
          if ((a.hold ?? 0) > 350 ? held <= 350 : held >= 350) why.push(`held ${Math.round(held)} ms before moving`);
        }
      } else if (a.how === "pinch") {
        if (ps.length !== 2 || atOnce < 2) why.push(`${ps.length} presses, ${atOnce} at once`);
        else {
          const d0 = Math.hypot(ps[0].x0 - ps[1].x0, ps[0].y0 - ps[1].y0);
          const d1 = Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y);
          got.ratio = Math.round((d1 / Math.max(d0, 1)) * 100) / 100;
          got.centre = [Math.round((ps[0].x0 + ps[1].x0) / 2), Math.round((ps[0].y0 + ps[1].y0) / 2)];
          if (a.scale > 1 ? got.ratio < 1.2 : got.ratio > 0.83) why.push(`fingers ${got.ratio}× apart`);
          // On the box: both fingers down inside it (10 px of leeway).
          const inBox = (p) => p.x0 >= pinchBox.x - 10 && p.x0 <= pinchBox.x + pinchBox.w + 10 && p.y0 >= pinchBox.y - 10 && p.y0 <= pinchBox.y + pinchBox.h + 10;
          if (a.el && !(inBox(ps[0]) && inBox(ps[1]))) why.push(`a finger down outside ${a.el}`);
        }
      }
      got.ok = why.length === 0;
      if (!got.ok) {
        s.miss += 1;
        s.misses.push(`${a.id}: ${why.join(", ")}`);
      }
      s.got.push(got);
    };
    const finish = () => {
      judge(asks[s.step], presses);
      s.step += 1;
      s.next = null;
      publish();
      setTimeout(next, 1000);
    };
    surface.addEventListener("pointerdown", (e) => {
      if (s.next === null) return;
      const p = { x0: e.clientX, y0: e.clientY, t0: e.timeStamp, x: e.clientX, y: e.clientY, t: e.timeStamp, up: false, moved: 0, firstMove: null };
      live.set(e.pointerId, p);
      presses.push(p);
      clearTimeout(quiet);
    });
    surface.addEventListener("pointermove", (e) => {
      const p = live.get(e.pointerId);
      if (p === undefined) return;
      p.x = e.clientX;
      p.y = e.clientY;
      p.t = e.timeStamp;
      p.moved = Math.max(p.moved, Math.hypot(p.x - p.x0, p.y - p.y0));
      if (p.firstMove === null && p.moved > 10) p.firstMove = e.timeStamp;
    });
    const up = (e) => {
      const p = live.get(e.pointerId);
      if (p === undefined) return;
      p.x = e.clientX;
      p.y = e.clientY;
      p.t = e.timeStamp;
      p.up = e.type === "pointerup";
      live.delete(e.pointerId);
      if (live.size > 0 || s.next === null) return;
      // All fingers off: 700 ms more without a press and the gesture is over (a double tap's second
      // press comes well within it).
      clearTimeout(quiet);
      quiet = setTimeout(finish, 700);
    };
    surface.addEventListener("pointerup", up);
    surface.addEventListener("pointercancel", up);
    publish();
    setTimeout(next, 1500);
  };
  const start = () => {
    // The way into client's 按鈕不動 page (client/src/lab/stable-buttons.ts; ceo 2026-11-27) for
    // SmokeUITests.testStableButtons, which cannot type a URL into the web view: a small link at the
    // top-right corner, only on the plain page's start screen (never over a button under test).
    // A second link opens the stand-in below (stable=fake), which checks the tapping side alone.
    // Then one link a part (ceo 2026-12-01: the page in parts, each on a fresh app, smoke.sh).
    // The battlefield's canvas drawn at 0.5 (client #609, ?test=1&res=0.5; the page and its buttons
    // as ever): on a 7 GB runner the simulator's drawing took 8–9 GB at 2 and part 3 crawled (16–26
    // minutes, 2–3% free); at 0.5, 0.5–3 GB and about 8 minutes (run 46607747140, one runner).
    const buttons = "./?test=1&mock=1&stable=1&res=0.5";
    const links = [
      ["mobile-stable-buttons", buttons, 2],
      ["mobile-stable-fake", "./?test=1&mock=1&stable=fake", 34],
      ...[1, 2, 3, 4].map((k) => [`mobile-stable-buttons-${k}`, `${buttons}&part=${k}`, 34 + 32 * k]),
      // 美術 off for the next game, and back to the default (ceo 2026-12-01: the background save
      // has no use for the art, and on a 7 GB runner it ran short of memory; client: the key is
      // read when a game starts, and the game and its save are the same either way).
      // SmokeUITests.testBackgroundTrips turns it off before its game and clears it at its end,
      // checked by "art" on the diag line.
      ["mobile-art-off", "#art-off", 194],
      ["mobile-art-default", "#art-default", 226],
      // The gestures' stand-in (fakeGestures above), checked by smoke.sh like stable=fake.
      ["mobile-stable-gestures", "./?test=1&mock=1&stable=gestures", 258],
      // Parts 5 to 8, for a page cut finer (ceo 2026-12-01: smoke.sh runs as many as the page says).
      ...[5, 6, 7, 8].map((k) => [`mobile-stable-buttons-${k}`, `${buttons}&part=${k}`, 290 + 32 * (k - 5)]),
      // The kept game made an older build's (OLD_BUILD), and cleared (ceo 2026-12-01, the list's
      // item 16: an app updated over a game kept by TestFlight 0.1.0 (4)): on the left, the right
      // being full.
      ["mobile-save-old-build", "#save-old", 2, "left"],
      ["mobile-save-clear", "#save-clear", 34, "left"],
      // client's 走一遍 page (ceo 2026-12-01: the real game in parts, each a new game), one link a
      // part, the battlefield drawn at 0.5 like 按鈕不動's; smoke.sh's SMOKE_WALK runs them.
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((k) => [`mobile-walk-${k}`, `./?test=1&walk=${k}&res=0.5`, 66 + 32 * (k - 1), "left"]),
    ].map(([name, href, top, side]) => {
      const a = document.createElement("a");
      a.id = a.textContent = name;
      a.href = href;
      a.style.cssText = `position:fixed;${side === "left" ? "left" : "right"}:70px;top:${top}px;z-index:2147483647;font:11px/1.6 monospace;color:#fff;background:rgba(0,0,0,.7);padding:4px 8px`;
      if (name.startsWith("mobile-save-")) {
        a.addEventListener("click", (e) => {
          e.preventDefault();
          const change = name === "mobile-save-clear" ? () => null : (s) => (s === null ? undefined : { ...s, build: OLD_BUILD });
          void changeSave(change).then((r) => {
            record(`${name.slice(7)} ${r} ${Date.now()}`);
            void savedTick().then((t) => {
              d.saved = t;
              show();
            });
          });
        });
      }
      if (name.startsWith("mobile-art-")) {
        a.addEventListener("click", (e) => {
          e.preventDefault();
          try {
            if (name === "mobile-art-off") localStorage.setItem(ART, "off");
            else localStorage.removeItem(ART);
          } catch {
            // Left as it was: "art" on the diag line says so.
          }
          show();
        });
      }
      return a;
    });
    const showLink = () => {
      const screen = document.getElementById("start");
      const off = location.search !== "" || screen === null || screen.hidden || screen.getClientRects().length === 0;
      for (const a of links) a.hidden = off;
    };
    showLink();
    document.body.append(box, view, probes, ...links);
    if (new URLSearchParams(location.search).get("stable") === "fake") fakeStable();
    if (new URLSearchParams(location.search).get("stable") === "gestures") fakeGestures();
    show();
    put(view, `mobile-view ${JSON.stringify(facts())}`);
    setInterval(() => {
      void savedTick().then((t) => (d.saved = t));
      show();
      put(view, `mobile-view ${JSON.stringify(facts())}`);
      showLink();
    }, 1000);
    navigator.serviceWorker
      ?.getRegistrations()
      .then((r) => (d.swRegs = r.length))
      .catch((e) => (d.swRegs = `failed: ${e}`));
  };
  if (document.body !== null) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
