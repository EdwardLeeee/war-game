// The app's smoke test (D-163, stage 1), on an iPhone simulator made fresh for it, with the smoke
// copy of the game (mobile/scripts/web.ts --smoke: the game records' Worker turned into a dead
// address, so the app reaches nothing on the network). Played as a person would, by the page's own
// buttons, no test page: a fresh install starts a game, plays past 2 minutes of game time, goes to
// the background (the page saves), is killed, opens again and goes on with 繼續上一局.
//
// Not committed into the Xcode project: mobile/ci/add-ui-tests.rb adds it on the runner.
// Each step prints a "SMOKE <seconds> <what>" line; the workflow puts them in the run's Summary.
// The main path stops at its first failure (with the accessibility tree printed, to see what the
// test could see in the web view); page errors and the like are collected and fail the test at the end.

import ObjectiveC
import XCTest

/// XCUITest waits for the app to go quiet before every tap, and the game draws every frame: in the
/// 按鈕不動 test each tap took 6–7 s (client, run 46090502053: ten taps in 69 s). For that test only,
/// the wait is skipped, WebDriverAgent's way: the test runner's XCUIApplicationProcess
/// waitForQuiescenceIncludingAnimationsIdle: (and …:isPreEvent:) made to return at once. A private
/// API of the test runner, never in the app; when Xcode renames it, nothing is skipped and taps are
/// only slow. Returns the names it replaced.
private enum Quiescence {
    static func skip() -> [String] {
        guard let cls = NSClassFromString("XCUIApplicationProcess") else { return [] }
        let one: @convention(block) (AnyObject, Bool) -> Void = { _, _ in }
        let two: @convention(block) (AnyObject, Bool, Bool) -> Void = { _, _, _ in }
        var skipped: [String] = []
        for (name, block) in [("waitForQuiescenceIncludingAnimationsIdle:", unsafeBitCast(one, to: AnyObject.self)),
                              ("waitForQuiescenceIncludingAnimationsIdle:isPreEvent:", unsafeBitCast(two, to: AnyObject.self))] {
            guard let m = class_getInstanceMethod(cls, NSSelectorFromString(name)) else { continue }
            method_setImplementation(m, imp_implementationWithBlock(block))
            skipped.append(name)
        }
        return skipped
    }
}

final class SmokeUITests: XCTestCase {
    private let app = XCUIApplication()
    private var t0 = Date()
    /// Problems that do not stop the main path; the test fails on them at the end.
    private var findings: [String] = []

    override func setUpWithError() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .landscapeLeft
    }

    /// Each test ends saying how many timed-out UI queries it let pass (record(_:)); over 10, a
    /// WARNING too: the runner itself may be unfit (ceo 2026-12-02). smoke.sh lists these lines.
    override func tearDown() {
        log("UI queries timed out \(queryTimeouts) time(s) in \(name)")
        if queryTimeouts > 10 {
            log("WARNING: UI queries timed out \(queryTimeouts) times in \(name): the runner may be unfit (at \(epochMs()))")
        }
        super.tearDown()
    }

    private func log(_ what: String) {
        print(String(format: "SMOKE %6.1fs %@", Date().timeIntervalSince(t0), what))
    }

    /// XCUITest's "Failed to get matching snapshots: Timed out while evaluating UI query" (the app
    /// too busy to answer its accessibility tree: release run 46713336800's main test at 258 s,
    /// opening a game with the real art on a 7 GB runner; #616's bg-trips): the runner's, not the
    /// app's or the test's. Not a failure: a WARNING with the time (smoke.sh adds the runner's
    /// memory then, by "(at <ms>)"), counted; the wait it came in goes on (waitLong) until its own
    /// time is up (ceo 2026-12-02). Only within a wait (waitLong, waitForGameTime: `waiting` > 0);
    /// anywhere else, and every other issue, as XCTest records it.
    private var queryTimeouts = 0
    private var waiting = 0
    /// In terminate() before its last try: XCUITest's "Failed to terminate" let pass, the app's state read instead.
    private var terminating = false
    override func record(_ issue: XCTIssue) {
        let d = issue.compactDescription
        if waiting > 0 && (d.contains("Timed out while evaluating UI query") || d.contains("Failed to get matching snapshot")) {
            queryTimeouts += 1
            print(String(format: "SMOKE %6.1fs WARNING: UI query timed out (%d so far): %@ (at %lld)",
                         Date().timeIntervalSince(t0), queryTimeouts, String(d.prefix(140)), epochMs()))
            return
        }
        if terminating && d.contains("Failed to terminate") {
            print(String(format: "SMOKE %6.1fs WARNING: %@ (at %lld)", Date().timeIntervalSince(t0), String(d.prefix(140)), epochMs()))
            return
        }
        if tapping && d.contains("Timed out while synthesizing event") {
            tapTimeouts += 1
            print(String(format: "SMOKE %6.1fs WARNING: %@ (at %lld)", Date().timeIntervalSince(t0), String(d.prefix(140)), epochMs()))
            return
        }
        super.record(issue)
    }

    /// In tapAgain() before its last try: XCUITest's "Timed out while synthesizing event" let pass
    /// (the app too busy to take the tap: run 47544753165's 知道了, the game just opened, 43 s).
    private var tapping = false
    private var tapTimeouts = 0

    /// e.tap() that one "Timed out while synthesizing event" does not end: if `e` is still there
    /// after it, tapped again, three tries in all (gone: the tap went in); the last try's failure
    /// is XCTest's as ever.
    private func tapAgain(_ e: XCUIElement, _ name: String) {
        for attempt in 1 ... 3 {
            let before = tapTimeouts
            tapping = attempt < 3
            e.tap()
            tapping = false
            if tapTimeouts == before { return }
            sleep(3)
            if !waitLong(e, timeout: 2) {
                log("tap \(name) \(attempt): the event timed out, and \(name) is gone (the tap went in)")
                return
            }
            log("tap \(name) \(attempt): the event timed out, \(name) still there; again")
        }
    }

    /// app.terminate() that one "Failed to terminate" does not end: the app's state read, and
    /// terminate again 3 s later, three tries in all; the last one's failure is XCTest's as ever.
    private func terminate() {
        for attempt in 1 ... 3 {
            terminating = attempt < 3
            app.terminate()
            terminating = false
            if app.state == .notRunning { return }
            log("terminate \(attempt): the app still running (state \(app.state.rawValue)); again in 3 s")
            sleep(3)
        }
    }

    /// app.launch(), the app still running first closed by terminate(). launch() closes it itself,
    /// with no second try: "Failed to terminate" came from testOldBuildSave's first launch, the app
    /// testFreshInstallPlaySaveContinue left open (2026-12-05, main's run 47510986079 and run
    /// 47524166720; #624 had put the tries on terminate() alone).
    private func launch() {
        if app.state != .notRunning { terminate() }
        app.launch()
    }

    /// waitForExistence that a timed-out UI query does not end early: asked again 3 s later, until
    /// `timeout` is up (a plain wait that runs out ends it).
    private func waitLong(_ e: XCUIElement, timeout: TimeInterval) -> Bool {
        waiting += 1
        defer { waiting -= 1 }
        let end = Date().addingTimeInterval(timeout)
        while Date() < end {
            let before = queryTimeouts
            if e.waitForExistence(timeout: max(1, end.timeIntervalSinceNow)) { return true }
            if queryTimeouts == before { return false }
            sleep(3)
        }
        return false
    }

    private func shot(_ name: String) {
        let a = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        a.name = name
        a.lifetime = .keepAlways
        add(a)
        log("screenshot \(name)")
    }

    private struct Stopped: Error, CustomStringConvertible {
        let description: String
    }

    /// The main path cannot go on: what was on screen and in the accessibility tree, and the error
    /// to throw (the test fails with it; the screenshots so far stay in the result).
    private func stop(_ why: String) -> Stopped {
        shot("failed")
        // The findings so far too: a test stopped midway never gets to its end, where they are
        // printed (ceo 2026-12-01: run 46482934142 stopped on the game time and hid them).
        for f in findings { log("FINDING: \(f)") }
        log("FAILED: \(why)")
        print(app.debugDescription)
        return Stopped(description: why)
    }

    /// The first element of a type whose label matches.
    private func first(_ type: XCUIElement.ElementType, _ format: String, _ arg: String) -> XCUIElement {
        app.descendants(matching: type).matching(NSPredicate(format: format, arg)).firstMatch
    }

    /// smoke/mobile-diag.js's line: page errors since the page opened, and the web view's facts.
    @discardableResult
    private func checkDiag(_ when: String) -> String {
        let e = first(.staticText, "label BEGINSWITH %@", "mobile-diag ")
        guard e.waitForExistence(timeout: 10) else {
            findings.append("mobile-diag not found \(when)")
            log("diag \(when): not found")
            return ""
        }
        // Read once: each read is a new query of a line the page rewrites.
        let label = e.label
        log("diag \(when): \(label)")
        if !label.contains("\"errors\":0") { findings.append("page errors \(when): \(label)") }
        return label
    }

    /// The game time the HUD shows (m:ss) in seconds; nil when none is on screen. A wait too: a
    /// timed-out UI query in it (run 47511390805's bg-trips, 2026-12-05: the runner at 4% free) is
    /// let pass and the clock read again 3 s later, three reads in all; nil if none answered.
    private func gameSeconds() -> Int? {
        waiting += 1
        defer { waiting -= 1 }
        for attempt in 1 ... 3 {
            let before = queryTimeouts
            let clocks = app.descendants(matching: .staticText).matching(NSPredicate(format: "label MATCHES %@", "^[0-9]+:[0-9]{2}$"))
            var best: Int?
            for i in 0 ..< clocks.count {
                let parts = clocks.element(boundBy: i).label.split(separator: ":")
                if parts.count == 2, let m = Int(parts[0]), let s = Int(parts[1]) { best = max(best ?? 0, m * 60 + s) }
            }
            if queryTimeouts == before { return best }
            if attempt < 3 { sleep(3) }
        }
        return nil
    }

    /// Waits until the HUD's game time reaches `seconds`, closing any 知道了 dialog on the way
    /// and saying when the clock stops; the last time seen (-1: no clock at all).
    private func waitForGameTime(_ seconds: Int, timeout: TimeInterval) -> Int {
        // A wait: a timed-out UI query in it is let pass (record(_:)), the clock read again.
        waiting += 1
        defer { waiting -= 1 }
        var last = -1
        var since = Date()
        var stalled = false
        let end = Date().addingTimeInterval(timeout)
        while Date() < end {
            let ok = app.buttons["知道了"].firstMatch
            if ok.exists && ok.isHittable {
                shot("dialog-\(Int(Date().timeIntervalSince(t0)))s")
                closeOk(ok, "a 知道了 dialog")
            }
            if let s = gameSeconds() {
                if s != last {
                    if last < 0 || s / 30 != last / 30 { log(String(format: "game time %d:%02d", s / 60, s % 60)) }
                    last = s
                    since = Date()
                    stalled = false
                } else if !stalled && Date().timeIntervalSince(since) > 20 && s < seconds {
                    stalled = true
                    log(String(format: "game time stuck at %d:%02d for 20 s", s / 60, s % 60))
                    shot("stuck-\(s)s")
                }
                if s >= seconds { break }
            }
            sleep(2)
        }
        return last
    }

    /// The web view's screen (mobile-diag.js's "mobile-view" line) in both landscapes, for the
    /// client's tests (2026-11-27). smoke.sh runs it on its own, after the smoke test, with
    /// VIEW_LABEL saying the system's text size; testViewFactsSafari reads the same page in Safari.
    private func readView(_ a: XCUIApplication, _ label: String) throws {
        let e = a.descendants(matching: .staticText).matching(NSPredicate(format: "label BEGINSWITH %@", "mobile-view ")).firstMatch
        if !e.waitForExistence(timeout: 180) { throw stop("no mobile-view line (\(label))") }
        for (name, o) in [("left", UIDeviceOrientation.landscapeLeft), ("right", .landscapeRight), ("left again", .landscapeLeft)] {
            XCUIDevice.shared.orientation = o
            sleep(4)
            log("VIEW \(label) landscape \(name): \(e.label)")
            shot("view-\(label)-\(name.replacingOccurrences(of: " ", with: "-"))")
        }
    }

    func testViewFacts() throws {
        t0 = Date()
        launch()
        try readView(app, ProcessInfo.processInfo.environment["VIEW_LABEL"] ?? "app")
    }

    /// client/src/lab/stable-buttons.ts's line: the client keeps these names (2026-11-27).
    private struct Stable {
        let step: Int
        let total: Int
        let done: Bool
        let ok: Bool
        /// The part the page runs (?part=k), nil: a page without parts, which runs everything.
        let part: Int?
        /// seq: one more for every tap the page asks for (the same place may be asked twice in a row).
        let next: Next?
    }

    /// What the page asks for next (client and mobile, 2026-12-01): where (CSS px, this window's
    /// points), and how. how: "tap" (none given: the same), `times` taps `gap` ms apart; "double",
    /// the system's double tap; "long", held `hold` ms (600); "drag" from x,y to x2,y2, held `hold`
    /// ms first (0; over 350 is the game's 框選), moving for `ms` (300), held `end` ms at the end (0);
    /// "pinch", two fingers to `scale` (over 1 apart, under 1 together) in `ms` (500), on the page's
    /// element whose accessible name is `el` (client 2026-12-01: a clear box over the battlefield, so
    /// both fingers land on it, not on the HUD or the minimap: the web view's pinch began at
    /// (59,374) and (873,56)), else the whole web view; XCUITest pinches an element, not a point,
    /// so x,y are not used.
    private struct Next {
        let id: String
        let x: Double, y: Double
        let times: Int, gap: Int
        let seq: Int?
        let how: String
        let hold: Int, ms: Int, end: Int
        let x2: Double, y2: Double
        let scale: Double
        let el: String?
    }

    private func stable(_ label: String) -> Stable? {
        guard let i = label.firstIndex(of: "{"),
              let o = (try? JSONSerialization.jsonObject(with: Data(label[i...].utf8))) as? [String: Any]
        else { return nil }
        let num = { (v: Any?) in (v as? NSNumber)?.doubleValue }
        var next: Next?
        if let n = o["next"] as? [String: Any], let x = num(n["x"]), let y = num(n["y"]) {
            let how = n["how"] as? String ?? "tap"
            next = Next(id: n["id"] as? String ?? "?", x: x, y: y, times: Int(num(n["times"]) ?? 1),
                        gap: Int(num(n["gap"]) ?? 150), seq: num(n["seq"]).map { Int($0) }, how: how,
                        hold: Int(num(n["hold"]) ?? (how == "long" ? 600 : 0)), ms: Int(num(n["ms"]) ?? (how == "pinch" ? 500 : 300)),
                        end: Int(num(n["end"]) ?? 0), x2: num(n["x2"]) ?? x, y2: num(n["y2"]) ?? y,
                        scale: num(n["scale"]) ?? 1, el: n["el"] as? String)
        }
        return Stable(step: Int(num(o["step"]) ?? -1), total: Int(num(o["total"]) ?? -1),
                      done: o["done"] as? Bool ?? false, ok: o["ok"] as? Bool ?? false,
                      part: num(o["part"]).map { Int($0) }, next: next)
    }

    /// One gesture of `n` other than a tap, as a finger does it (Next's rules). Returns what was
    /// done, for the log; nil: not a gesture this test knows (then nothing is done).
    private func gesture(_ n: Next, _ origin: XCUICoordinate) -> String? {
        let at = origin.withOffset(CGVector(dx: n.x, dy: n.y))
        switch n.how {
        case "double":
            at.doubleTap()
            return "double"
        case "long":
            at.press(forDuration: Double(max(n.hold, 1)) / 1000)
            return "long \(n.hold) ms"
        case "drag":
            let to = origin.withOffset(CGVector(dx: n.x2, dy: n.y2))
            let distance = hypot(n.x2 - n.x, n.y2 - n.y)
            // Points a second, so the move takes about `ms`.
            let speed = XCUIGestureVelocity(rawValue: max(distance / Double(max(n.ms, 1)) * 1000, 1))
            // press(forDuration:) at least 0.05 s: XCUITest's drag starts with a press.
            at.press(forDuration: max(Double(n.hold) / 1000, 0.05), thenDragTo: to, withVelocity: speed,
                     thenHoldForDuration: Double(max(n.end, 0)) / 1000)
            return "drag to \(Int(n.x2)),\(Int(n.y2)) held \(n.hold) ms, \(n.ms) ms"
        case "pinch":
            // Scale a second: negative to bring the fingers together (XCUIElement.pinch's rule).
            let secs = max(Double(n.ms) / 1000, 0.1)
            var v = (n.scale - 1) / secs
            if abs(v) < 0.2 { v = n.scale < 1 ? -0.2 : 0.2 }
            let web = app.webViews.firstMatch
            var target = web
            var on = "the web view"
            if let el = n.el, !el.isEmpty {
                let e = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", el)).firstMatch
                if e.waitForExistence(timeout: 5) {
                    target = e
                    on = "\(el) at \(Int(e.frame.minX)),\(Int(e.frame.minY)) \(Int(e.frame.width))×\(Int(e.frame.height))"
                } else {
                    on = "the web view (no \(el) found)"
                }
            }
            target.pinch(withScale: CGFloat(n.scale), velocity: CGFloat(v))
            return String(format: "pinch to %.2f on %@", n.scale, on)
        default:
            return nil
        }
    }

    /// 按鈕不動 (ceo 2026-11-27; the user on TestFlight 0.1.0 (4): the boxes jump when a unit's + and −
    /// are pressed). client's page (?test=1&mock=1&stable=1) lists the buttons, says where to tap next
    /// and measures every box from the first touch to a second after the last; this test taps there
    /// for real, as a finger does. The page's CSS px are this window's points (run 45970799576: 開始
    /// at 446.19,189.5 on the page, 446,189 here). Fails when the page ends not ok: a box moved more
    /// than 1 px, a tap landed elsewhere, or a button did the wrong thing. STABLE_REQUIRED (smoke.sh:
    /// the build has the client's module) makes a page without the line a failure.
    /// STABLE_LINE "walk" (ceo 2026-12-01): client's 走一遍 page (?test=1&walk=k, the real game in
    /// parts) instead, its lines walk and walk-detail, the same rules; the game may make it wait
    /// (a unit training, a siege): a line that changes keeps it going (WalkWait below).
    func testStableButtons() throws {
        t0 = Date()
        let env = ProcessInfo.processInfo.environment
        let required = env["STABLE_REQUIRED"] == "1"
        let lineName = env["STABLE_LINE"] ?? "stable-buttons"
        let detailName = lineName == "stable-buttons" ? "stable-detail" : "\(lineName)-detail"
        let walk = lineName != "stable-buttons"
        // mobile-stable-fake: mobile-diag.js's stand-in, checking this side alone (smoke.sh).
        let which = env["STABLE_LINK"] ?? "mobile-stable-buttons"
        // The part smoke.sh asked for (mobile-stable-buttons-k), none: the whole page.
        let part = Int(env["STABLE_PART"] ?? "")
        launch()
        let link = app.links[which].firstMatch
        if !waitLong(link, timeout: 180) { throw stop("no \(which) link on the start screen") }
        link.tap()
        log("opened \(which)")
        let line = first(.staticText, "label BEGINSWITH %@", "\(lineName) ")
        // In 30 s pieces with a line each: smoke.sh's watchdog stops a test after 120 s without a
        // SMOKE line (run 46427408923 attempt 3: stopped while waiting here on a page without the line).
        var found = false
        for k in 1 ... 4 where !found {
            found = line.waitForExistence(timeout: 30)
            if !found { log("STABLE no \(lineName) line yet after \(k * 30) s") }
        }
        if !found {
            shot("stable-no-line")
            if required { throw stop("the page shows no \(lineName) line") }
            log("STABLE skipped: no \(lineName) line (this build has not the client's page)")
            return
        }
        // The page's whole account, written at the end of each step (client, 2026-11-27): which boxes
        // moved and by how much, where each tap landed, whether the reaction was right.
        let detail = first(.staticText, "label BEGINSWITH %@", "\(detailName) ")
        // With both lines' lengths (ceo 2026-11-30): does the text XCUITest reads each step grow, and
        // the taps slow with it (run 46116501545: slow taps after step 100)?
        let readDetail = { (when: String, line: String) in
            let d = detail.exists ? detail.label : ""
            self.log("STABLE size \(when): \(lineName) \(line.count) chars, \(detailName) \(d.count) chars")
            if !d.isEmpty { self.log("STABLE detail \(when): \(d)") }
        }
        // WalkWait: on 走一遍, the line's last text and when a wait was last logged.
        var lastLabel = ""
        var waitLogged = Date.distantPast
        let skipped = Quiescence.skip()
        log("STABLE taps without waiting for the app to go quiet: \(skipped.isEmpty ? "not available, taps wait" : skipped.joined(separator: ", "))")
        let origin = app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0))
        // A tap is asked for once: by next.seq (client 2026-11-28: run 46053784184 read a step's
        // finished next a second time and tapped the old place again, hitting another button), or
        // by step on a page without seq. Nothing is tapped again until the page asks anew.
        var tapped: String?
        var partChecked = false
        var seenStep = -1
        var since = Date()
        let end = Date().addingTimeInterval(3000)
        while Date() < end {
            let label = line.label
            guard let s = stable(label) else { throw stop("unreadable \(lineName) line: \(label)") }
            // A part asked for: the page must run that part, as its first line that asks for a tap
            // (or ends) says. Not its very first line: the page writes one (part 0) as it loads,
            // before it reads ?part= (run 46479702064: every part failed on it). A page without
            // parts runs everything at part 1 (smoke.sh then runs no other part), nothing at others.
            if let part, !partChecked, s.next != nil || s.done {
                partChecked = true
                if s.part == nil {
                    log("STABLE page has no parts: \(part == 1 ? "the whole page as part 1" : "nothing to run as part \(part)")")
                    if part > 1 { return }
                } else if s.part != part {
                    throw stop("asked for part \(part), the page runs part \(s.part ?? -1)")
                }
            }
            if s.done {
                readDetail("at the end", label)
                // mobile-diag's line too: its "gpu-lost <ms>" says when WebGL was lost (smoke.sh
                // looks up the runner's memory then; ceo 2026-12-01).
                _ = diagLine("STABLE end")
                log("STABLE \(label)")
                shot("stable-done")
                if !s.ok { XCTFail("\(walk ? "走一遍" : "按鈕不動"): \(label)") }
                return
            }
            if s.step != seenStep {
                if seenStep >= 0 { readDetail("after step \(seenStep)", label) }
                seenStep = s.step
            }
            let ask = s.next.map { n in n.seq.map { "seq \($0)" } ?? "step \(s.step)" }
            if let n = s.next, let ask, ask != tapped {
                let t = Date()
                if n.how != "tap" {
                    guard let did = gesture(n, origin) else { throw stop("the page asked for \"\(n.how)\", not a gesture this test knows: \(label)") }
                    log(String(format: "STABLE step %d/%d %@ %@ %@ at %d,%d in %.1f s", s.step, s.total, ask, n.id, did,
                               Int(n.x), Int(n.y), Date().timeIntervalSince(t)))
                    tapped = ask
                    since = Date()
                    continue
                }
                for k in 0 ..< max(n.times, 1) {
                    if k > 0 { usleep(useconds_t(max(n.gap, 0) * 1000)) }
                    let one = Date()
                    origin.withOffset(CGVector(dx: n.x, dy: n.y)).tap()
                    // A tap waits until the app has taken the touch: a slow one says the page is busy
                    // (run 46116501545: 14.8 s a tap at step 116), and keeps smoke.sh's watchdog fed.
                    let took = Date().timeIntervalSince(one)
                    if took > 5 { log(String(format: "STABLE slow tap %d/%d of step %d: %.1f s", k + 1, n.times, s.step, took)) }
                }
                log(String(format: "STABLE step %d/%d %@ %@ at %d,%d ×%d in %.1f s", s.step, s.total, ask, n.id,
                           Int(n.x), Int(n.y), n.times, Date().timeIntervalSince(t)))
                tapped = ask
                since = Date()
            } else if walk && label != lastLabel {
                // WalkWait: the game plays on (training, a siege) and the page says so on its line;
                // a line that changes is not a page gone quiet. Logged every 30 s at most, which
                // also keeps smoke.sh's watchdog fed.
                lastLabel = label
                since = Date()
                if Date().timeIntervalSince(waitLogged) > 30 {
                    waitLogged = Date()
                    let waiting = label.range(of: #""waiting":"[^"]*""#, options: .regularExpression).map { String(label[$0]) } ?? "the line changed"
                    log("STABLE \(lineName) waiting at step \(s.step): \(waiting)")
                }
                usleep(300_000)
            } else if Date().timeIntervalSince(since) > 60 {
                throw stop("the page asked nothing new for 60 s (step \(s.step), last \(tapped ?? "none")): \(label)")
            } else {
                usleep(300_000)
            }
        }
        throw stop("not done in 50 minutes: \(line.label)")
    }

    func testViewFactsSafari() throws {
        t0 = Date()
        // smoke.sh opened the smoke copy in Safari (simctl openurl) just before.
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        safari.activate()
        try readView(safari, "safari")
    }

    private func epochMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

    /// Taps mobile-diag.js's 美術 link `link` on the start screen, then reads the diag line's "art"
    /// (localStorage's war-game.proto.art as JSON: null, or "off") until it is `want`, at most
    /// 10 s. Returns the last read; "no link" when the link never showed.
    private func setArt(_ link: String, want: String) -> String {
        let a = app.links[link].firstMatch
        if !a.waitForExistence(timeout: 30) { return "no link" }
        a.tap()
        var last = "not read"
        let end = Date().addingTimeInterval(10)
        repeat {
            let e = first(.staticText, "label BEGINSWITH %@", "mobile-diag ")
            if e.waitForExistence(timeout: 5), let r = e.label.range(of: #""art":(null|"[^"]*")"#, options: .regularExpression) {
                last = String(e.label[r].dropFirst(6))
                if last == want { return last }
            }
            usleep(500_000)
        } while Date() < end
        return last
    }

    /// The diag line once, raw, logged.
    private func diagLine(_ tag: String) -> String {
        let e = first(.staticText, "label BEGINSWITH %@", "mobile-diag ")
        guard e.waitForExistence(timeout: 10) else {
            log("\(tag) diag not found")
            return ""
        }
        let label = e.label
        log("\(tag) diag \(label)")
        return label
    }

    /// The page's Date.now() of each "<event> <t>" in a diag line's logs (mobile-diag.js).
    private func times(_ event: String, _ label: String) -> [Int64] {
        label.components(separatedBy: "\"").compactMap { $0.hasPrefix("\(event) ") ? Int64($0.dropFirst(event.count + 1)) : nil }
    }

    /// The first leave at or after `since` in a diag line's logs: mobile-diag's "clock <event> <s> <t>"
    /// for app-away, hidden or pagehide, the earliest, with the HUD's game time then; nil: none.
    private func firstLeave(_ label: String, since: Int64) -> (event: String, at: Int64, clock: Int?)? {
        var best: (event: String, at: Int64, clock: Int?)?
        for s in label.components(separatedBy: "\"") {
            let p = s.split(separator: " ").map(String.init)
            guard p.count == 4, p[0] == "clock", ["app-away", "hidden", "pagehide"].contains(p[1]),
                  let t = Int64(p[3]), t >= since else { continue }
            if best == nil || t < best!.at { best = (p[1], t, Int(p[2])) }
        }
        return best
    }

    /// Presses Home: the time it was pressed and the time the call came back, in epoch ms. A call
    /// over 5 s (the simulator's, on a runner short of memory: run 46487201165, trip 10, 5.8 s) is a
    /// WARNING only; smoke.sh adds the runner's memory then, by its "(at <ms>)".
    private func pressHome(_ tag: String) -> (press: Int64, pressed: Int64) {
        let press = epochMs()
        XCUIDevice.shared.press(.home)
        let pressed = epochMs()
        if pressed - press > 5000 { log("WARNING: \(tag): the Home press took \(pressed - press) ms (at \(press))") }
        return (press, pressed)
    }

    /// The kept game's tick as last seen at or after `since` in a diag line's logs (mobile-diag's
    /// "start <tick> <t>", the kept tick when it began watching or the page opened, and "saved
    /// <tick> <t>", each change): what the game goes on from. And the first "saved" then.
    private func kept(_ label: String, since: Int64) -> (tick: Int, at: Int64, firstSaved: Int64?)? {
        var last: (tick: Int, at: Int64)?
        var firstSaved: Int64?
        for s in label.components(separatedBy: "\"") {
            let p = s.split(separator: " ").map(String.init)
            guard p.count == 3, p[0] == "start" || p[0] == "saved", let tick = Int(p[1]), let t = Int64(p[2]), t >= since else { continue }
            if last == nil || t >= last!.at { last = (tick, t) }
            if p[0] == "saved" && (firstSaved == nil || t < firstSaved!) { firstSaved = t }
        }
        guard let last else { return nil }
        return (tick: last.tick, at: last.at, firstSaved: firstSaved)
    }

    /// The leave checks (ceo 2026-11-30) for a trip away or a kill: app-away came within 10 s of
    /// the Home press, and three game times agree: L, the HUD's at the first leave (app-away, or
    /// hidden / pagehide when one came first; not the test's reading before Home: the simulator's
    /// press can take seconds to reach the app, run 46427077216, kill 3); S, the kept game's
    /// (its tick ÷ 20, kept()); R, `now` (back, or gone on with).
    /// By direction (ceo 2026-12-01), not one tolerance for all: run 46563868824's main test had
    /// L 78 s, S 82.55 s saved 1.4 s after app-away, R 82 s, on a slow 7 GB runner: the game went
    /// on from where it was kept, and the HUD read at the leave was behind the game (or the game
    /// ran on a few steps before its pause took hold). So:
    /// - |R − S| > 1 s: a finding; the game ran while away, or did not go on from what was kept.
    /// - S < L − 1 s: a finding; what was kept is older than what the player saw (the save at
    ///   leaving missed or was late, and the 30 s save is what is left).
    /// - S > L + 10 s: a finding; more than a HUD behind can explain.
    /// - S > L + 1 s: a WARNING only, with L, S, R, app-away's and the save's delays and the
    ///   runner's memory then (smoke.sh, by "(at <ms>)"): the game ahead of the HUD; the player
    ///   goes on from the right place.
    /// The save's delay after the leave is logged, not judged; the kill 1 s after Home says it.
    /// Logs, adds findings; returns app-away's delay in ms.
    @discardableResult
    private func checkLeave(_ tag: String, _ label: String, press: Int64, pressed: Int64, now: Int) -> Int64? {
        let away = times("app-away", label).first(where: { $0 >= press - 2000 })
        let delay = away.map { $0 - press }
        // Within 10 s of the Home press's call coming back (ceo 2026-12-01: how long the call
        // itself takes is the simulator's; it is logged, and a slow one is a warning).
        let shown = away.map { "+\($0 - press) ms (+\($0 - pressed) ms after the call came back)" } ?? "none"
        if away == nil || away! - pressed > 10_000 { findings.append("\(tag): no app-away within 10 s of the Home press (\(shown))") }
        guard let lead = firstLeave(label, since: press - 2000), let l = lead.clock else {
            findings.append("\(tag): no game time at app-away, hidden or pagehide")
            log("\(tag): app-away \(shown); no leave with a game time")
            return delay
        }
        let k = kept(label, since: lead.at)
        let s = k.map { $0.tick / 20 }
        let savedAfter = k?.firstSaved.map { "saved +\($0 - lead.at) ms after the leave" } ?? "no save seen after the leave, kept as found"
        let keptShown = k.map { "kept game \($0.tick / 20) s (tick \($0.tick); \(savedAfter))" } ?? "no kept game seen"
        log("\(tag): app-away \(shown); first leave \(lead.event) +\(lead.at - press) ms at game \(l) s; now \(now) s (\(now - l) s); \(keptShown)")
        guard let s else {
            findings.append("\(tag): no kept game seen after the leave (game \(now) s, \(lead.event) at game \(l) s)")
            return delay
        }
        let all = "\(lead.event) at game \(l) s, kept \(s) s, now \(now) s"
        if abs(now - s) > 1 { findings.append("\(tag): went on at game \(now) s, the kept game is at \(s) s (\(all))") }
        if s < l - 1 {
            findings.append("\(tag): the kept game (\(s) s) is older than the game at the leave (\(l) s) (\(all))")
        } else if s > l + 10 {
            findings.append("\(tag): the kept game (\(s) s) is more than 10 s ahead of the HUD at the leave (\(l) s) (\(all))")
        } else if s > l + 1 {
            log("WARNING: \(tag): the kept game \(s) s is ahead of the HUD at the leave, \(l) s (now \(now) s; app-away \(shown); \(savedAfter)) (at \(lead.at))")
        }
        return delay
    }

    /// 繼續 on screen and hittable within `seconds`: the app may still be coming back (run
    /// 46433051004 attempt 3, trip 2: read 2 s after activate, before the app's resume came; the
    /// game was paused). A game that is not paused shows no 繼續, so this still fails then.
    private func shows(_ e: XCUIElement, within seconds: Double) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        repeat {
            if e.exists && e.isHittable { return true }
            usleep(500_000)
        } while Date() < end
        return false
    }

    /// 繼續 no longer on screen (the game going on) within `seconds`.
    private func goesOn(_ resume: XCUIElement, within seconds: Double) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if !(resume.exists && resume.isHittable) { return true }
            usleep(500_000)
        }
        return false
    }

    /// mobile-diag's "tap <type> <label> <t>" lines at or after `since`.
    private func pageTaps(_ label: String, since: Int64) -> [String] {
        label.components(separatedBy: "\"").filter { $0.hasPrefix("tap ") && (Int64($0.split(separator: " ").last ?? "") ?? 0) >= since }
    }

    /// What the page made of a tap on 繼續 (or 開始, 知道了: tapTaken), from mobile-diag's "tap <type> <label> <t>"
    /// lines at or after `since`: a click; a press that never became one (ceo 2026-12-01: release run
    /// 46522137398, pointerdowns on 繼續 and no click, on a runner short of memory); or no tap at all.
    private enum TapSeen {
        case click(String, String)
        case pressOnly(String)
        case none(String)

        /// What it was, for the log and the findings.
        var said: String {
            switch self {
            case let .click(button, seen): return "the page got a click on \(button) (\(seen))"
            case let .pressOnly(seen): return "the tap never became a click on the page (\(seen))"
            case let .none(seen): return "the tap never reached the page (\(seen))"
            }
        }

        var clicked: Bool {
            if case .click = self { return true }
            return false
        }
    }

    private func tapSeen(_ label: String, since: Int64, on button: String = "繼續") -> TapSeen {
        let taps = pageTaps(label, since: since)
        let seen = taps.isEmpty ? "no tap at all" : taps.joined(separator: ", ")
        let on = taps.filter { $0.contains(button) }
        let time = { (type: String) -> Int64? in on.first { $0.hasPrefix("tap \(type) ") }.flatMap { Int64($0.split(separator: " ").last ?? "") } }
        if time("click") != nil { return .click(button, seen) }
        if let down = time("pointerdown") {
            let up = time("pointerup").map { "up \($0 - down) ms after down" } ?? "no pointerup"
            let cancel = time("pointercancel").map { ", pointercancel \($0 - down) ms after down" } ?? ", no pointercancel"
            return .pressOnly("\(up)\(cancel); \(seen)")
        }
        return .none(seen)
    }

    /// Taps 繼續 and checks the game goes on within 5 s (ceo 2026-12-01: run 46433051004's main
    /// smoke test tapped 繼續 and the game stayed paused for 10 minutes). A tap that does nothing is
    /// told by mobile-diag's "tap" lines (TapSeen); then one more tap, never quietly. Judged (ceo
    /// 2026-12-01): a click on 繼續 and the game not going on, either tap: a finding, our bug. A first
    /// tap that never reached the page or never became a click, and the second going on: a warning
    /// only, the simulator's. Both taps so: a finding. The warnings and those findings carry
    /// "(at <ms>)", for smoke.sh to add the runner's memory then. Returns the taps made.
    @discardableResult
    private func tapResume(_ tag: String, _ resume: XCUIElement) -> Int {
        let t = epochMs()
        resume.tap()
        if goesOn(resume, within: 5) {
            log("\(tag): tapped 繼續, going on (1 tap)")
            return 1
        }
        let first = tapSeen(diagLine("\(tag) 繼續 did nothing"), since: t - 500)
        log("\(tag): tapped 繼續, still paused after 5 s; \(first.said)")
        if first.clicked { findings.append("\(tag): \(first.said) and the game did not go on") }
        let t2 = epochMs()
        resume.tap()
        let again = goesOn(resume, within: 5)
        let second = tapSeen(diagLine("\(tag) 繼續 again"), since: t2 - 500)
        log("\(tag): tapped 繼續 again: \(again ? "going on" : "still paused") (2 taps); \(second.said)")
        if again {
            if !first.clicked { log("WARNING: \(tag): first tap on 繼續: \(first.said); the second went on (at \(t))") }
        } else if second.clicked {
            findings.append("\(tag): second tap: \(second.said) and the game did not go on")
        } else if !first.clicked {
            findings.append("\(tag): two taps on 繼續, neither a click: \(first.said); then \(second.said) (at \(t2))")
        }
        return 2
    }

    /// `gone` true within `seconds` (checked every 0.5 s).
    private func went(_ gone: () -> Bool, within seconds: Double) -> Bool {
        let end = Date().addingTimeInterval(seconds)
        repeat {
            if gone() { return true }
            usleep(500_000)
        } while Date() < end
        return false
    }

    /// mobile-diag's "dialog <title> <t>" / "dialog shut <t>" lines at or after `since`, joined; nil
    /// when none: the HUD's dialog closed or another came in its place after the tap.
    private func dialogChanged(_ label: String, since: Int64) -> String? {
        let lines = label.components(separatedBy: "\"").filter { $0.hasPrefix("dialog ") && (Int64($0.split(separator: " ").last ?? "") ?? 0) >= since }
        return lines.isEmpty ? nil : lines.joined(separator: ", ")
    }

    /// After a tap on a button that goes once the page takes it: 開始 (main.ts: its click starts newGame,
    /// whose loadingShow hides the start screen's buttons before anything loads; ceo 2026-12-09: runs
    /// 46426892107 and 48259369990 tapped 開始 and kept the start screen for 10 minutes) and 知道了
    /// (hud.ts: its click closes the dialog; closeOk). Still there `seconds` on is a tap the page did
    /// not take: told as 繼續's (tapResume), mobile-diag's "tap" lines on it and a screenshot; then one
    /// more tap while it is still there, never quietly. Judged the same way: a click on it and `place`
    /// staying, either tap, a finding (ours); a first tap that never reached the page or never became
    /// a click and the second taking, a warning only (the simulator's); both taps so, a finding.
    /// `replaced`: from the diag line and the tap's time, what came in its place (another dialog), nil
    /// if nothing: then the tap took. Returns the taps made.
    @discardableResult
    private func tapTaken(_ e: XCUIElement, _ name: String, tappedAt t: Int64, within seconds: Double, place: String, shotName: String,
                          gone: () -> Bool, replaced: ((String, Int64) -> String?)? = nil) -> Int {
        if went(gone, within: seconds) { return 1 }
        let label = diagLine("\(name) did nothing")
        if let r = replaced?(label, t) {
            log("tapped \(name): \(place) went, another in its place (\(r))")
            return 1
        }
        let first = tapSeen(label, since: t - 500, on: name)
        shot("\(shotName)-did-nothing")
        log("tapped \(name), \(place) still there after \(Int(seconds)) s; \(first.said)")
        if first.clicked { findings.append("\(name): \(first.said) and \(place) stayed") }
        guard !gone() else {
            log("\(name) gone before a second tap: the first one went in late")
            return 1
        }
        let t2 = epochMs()
        e.tap()
        let again = went(gone, within: seconds)
        let label2 = diagLine("\(name) again")
        let other = again ? nil : replaced?(label2, t2)
        let second = tapSeen(label2, since: t2 - 500, on: name)
        let took = again || other != nil
        log("tapped \(name) again: \(place) \(took ? "went" : "still there")\(other.map { ", another in its place (\($0))" } ?? "") (2 taps); \(second.said)")
        if took {
            if !first.clicked { log("WARNING: first tap on \(name): \(first.said); the second took (at \(t))") }
        } else if second.clicked {
            findings.append("\(name): second tap: \(second.said) and \(place) stayed")
        } else if !first.clicked {
            findings.append("two taps on \(name), neither a click: \(first.said); then \(second.said) (at \(t2))")
        }
        return 2
    }

    /// Taps 知道了 and logs "closed <what>" only once its dialog is gone (ceo 2026-12-10: walk-full run
    /// 48349503741 logged "closed 開局提示" after a first tap the page got as a pointerdown and a
    /// pointercancel, no click; its dialog-51s screenshot still shows the hint, closed by the 知道了
    /// loop's tap at 53.4 s). Gone: 知道了 no longer there within 10 s, or mobile-diag's "dialog" lines
    /// saying it closed or another dialog came. Judged as 開始's (tapTaken). Returns the taps made.
    @discardableResult
    private func closeOk(_ ok: XCUIElement, _ what: String, _ more: String = "") -> Int {
        let t = epochMs()
        tapAgain(ok, "知道了")
        let taps = tapTaken(ok, "知道了", tappedAt: t, within: 10, place: "the 知道了 dialog", shotName: "ok",
                            gone: { !ok.exists }, replaced: { self.dialogChanged($0, since: $1) })
        let shut = !ok.exists || dialogChanged(diagLine("\(what) closed?"), since: t) != nil
        log("\(shut ? "closed" : "did not close") \(what)\(more)" + (taps > 1 ? ", \(taps) taps on 知道了" : ""))
        return taps
    }

    /// The background save (#590's app-away, #596; ceo 2026-11-30, run by smoke.sh after the rest).
    /// 12 trips away and back (6 s away): each back paused, at the game time it left. Then 4 times
    /// Home and killed (3, 3, 3 and 1 s after the Home press is done): each goes on where it left.
    /// Where it left: the HUD's game time at the first leave (checkLeave), within 1 s.
    /// Every trip and kill is checked; any miss fails the test at the end. Times in epoch ms: the
    /// page's Date.now() and this test share the Mac's clock.
    func testBackgroundTrips() throws {
        t0 = Date()
        log("quiescence skipped: \(Quiescence.skip())")
        launch()
        log("launched")
        let start = app.buttons["開始"].firstMatch
        if !waitLong(start, timeout: 180) { throw stop("開始 never appeared") }
        // 美術 off for this game (ceo 2026-12-01; mobile-diag.js's link): the background save has no
        // use for it, and on a 7 GB runner it ran short of memory. With smoke.sh's services removed
        // too, swap at most 0.6–1.5 GB against 2.1–4.4 GB, three pairs on one runner each (runs
        // 46565163916, 46576292958). Not turned off: a warning only (the same test, more memory).
        let artOff = setArt("mobile-art-off", want: "\"off\"")
        log(artOff == "\"off\"" ? "美術 off for this game" : "WARNING: 美術 not turned off for the background save (art \(artOff))")
        start.tap()
        log("tapped 開始")
        let ok = app.buttons["知道了"].firstMatch
        if waitLong(ok, timeout: 240) { closeOk(ok, "開局提示") }
        let early = waitForGameTime(70, timeout: 300)
        if early < 70 { throw stop("the game time never passed 1:10 (last seen \(early) s)") }

        var delays: [Int64] = []
        for i in 1 ... 12 {
            let g = gameSeconds() ?? -1
            let (press, pressed) = pressHome("TRIP \(i)")
            log("TRIP \(i) Home, game \(g) s read before, press \(press), returned +\(pressed - press) ms")
            sleep(6)
            app.activate()
            sleep(2)
            let label = diagLine("TRIP \(i)")
            let resume = app.buttons["繼續"].firstMatch
            let w0 = Date()
            let paused = shows(resume, within: 10)
            let waited = Date().timeIntervalSince(w0)
            let after = gameSeconds() ?? -1
            log(String(format: "TRIP %d back: paused %@ (繼續 waited for %.1f s), game %d s", i, paused ? "true" : "false", waited, after))
            if !paused { findings.append("trip \(i): not paused when back") }
            if let d = checkLeave("TRIP \(i)", label, press: press, pressed: pressed, now: after) { delays.append(d) }
            if paused { tapResume("TRIP \(i)", resume) }
            sleep(3)
        }

        for (k, wait) in [3, 3, 3, 1].enumerated() {
            let g = gameSeconds() ?? -1
            let (press, pressed) = pressHome("KILL \(k + 1)")
            log("KILL \(k + 1) Home, game \(g) s read before, press \(press), returned +\(pressed - press) ms")
            // `wait` s after the Home press is done (the press itself can take over a second).
            let left = Int64(wait * 1000) - (epochMs() - pressed)
            if left > 0 { usleep(useconds_t(left * 1000)) }
            log("KILL \(k + 1) terminate at +\(epochMs() - press) ms")
            terminate()
            launch()
            let goOn = first(.button, "label BEGINSWITH %@", "繼續上一局")
            if !waitLong(goOn, timeout: 180) {
                findings.append("kill \(k + 1): no 繼續上一局")
                throw stop(findings.joined(separator: "\n"))
            }
            let opened = diagLine("KILL \(k + 1) opened")
            let offered = goOn.label
            goOn.tap()
            let minute = Int(offered.components(separatedBy: CharacterSet.decimalDigits.inverted).joined()) ?? 0
            _ = waitForGameTime(minute * 60, timeout: 300)
            sleep(3)
            let back = gameSeconds() ?? -1
            log("KILL \(k + 1) continued at game \(back) s (offered \(offered))")
            if let d = checkLeave("KILL \(k + 1) (\(wait) s after Home)", opened, press: press, pressed: pressed, now: back) { delays.append(d) }
            let resume = app.buttons["繼續"].firstMatch
            if resume.waitForExistence(timeout: 10) && resume.isHittable { tapResume("KILL \(k + 1)", resume) }
            // Some game time before the next one, so its save is told from this one's.
            _ = waitForGameTime(back + 40, timeout: 120)
        }

        // 美術 back to its default, checked (ceo 2026-12-01): a key left "off" would give the next
        // test or the next launch on this simulator a game without art. On the start screen again.
        terminate()
        launch()
        if !first(.button, "label BEGINSWITH %@", "繼續上一局").waitForExistence(timeout: 180) { log("no 繼續上一局 on the start screen after the last kill") }
        let artNow = setArt("mobile-art-default", want: "null")
        log("美術 back to its default: art \(artNow)")
        if artNow != "null" { findings.append("美術 not back to its default after the background save (art \(artNow))") }

        let sorted = delays.sorted()
        if let last = sorted.last {
            log("app-away after the Home press: median \(sorted[sorted.count / 2]) ms, max \(last) ms, over \(sorted.count)")
        }
        log(findings.isEmpty ? "done" : "done, \(findings.count) finding(s)")
        for f in findings { log("FINDING: \(f)") }
        if !findings.isEmpty { XCTFail(findings.joined(separator: "\n")) }
    }

    func testFreshInstallPlaySaveContinue() throws {
        t0 = Date()

        // 1. A fresh install opens on the start screen, with nothing to go on with.
        launch()
        log("launched")
        let start = app.buttons["開始"].firstMatch
        if !waitLong(start, timeout: 180) { throw stop("開始 never appeared") }
        log("start screen")
        shot("01-start-screen")
        checkDiag("on the start screen")
        if first(.button, "label BEGINSWITH %@", "繼續上一局").exists { findings.append("a fresh install already offers 繼續上一局") }

        // 2. A game: 開局提示 (D-044) pauses it until 知道了. How long the game took to open (ceo
        // 2026-12-02: 開始 to 開局提示, which comes once the game is drawn with its art, and to the
        // first game time read), logged now and again at the end. Both from the first tap on 開始;
        // a second one (tapTaken) is said on the line.
        let startAt = epochMs()
        start.tap()
        let tapped = Date()
        log("tapped 開始")
        let startTaps = tapTaken(start, "開始", tappedAt: startAt, within: 20, place: "the start screen", shotName: "start",
                                 gone: { !(start.exists && start.isHittable) })
        let ok = app.buttons["知道了"].firstMatch
        var hintAfter = -1.0
        if waitLong(ok, timeout: 240) {
            hintAfter = Date().timeIntervalSince(tapped)
            // What was on screen as 知道了 was found (ceo 2026-12-10: run 48349503741's 02-town-hint
            // shows 載入中 over the game; a first tap then may be the test's, not the page's).
            let hittable = ok.isHittable
            let loading = first(.staticText, "label CONTAINS %@", "載入中").exists
            shot("02-town-hint")
            closeOk(ok, "開局提示", String(format: " (it came %.1f s after 開始; as found: 知道了 %@, 載入中 %@)", hintAfter,
                                         hittable ? "hittable" : "not hittable", loading ? "on screen" : "not on screen"))
        } else {
            log("no 開局提示 within 240 s")
            // What was on screen then (ceo 2026-12-09): the page's diag line (its errors, first error,
            // prev and now logs), a screenshot, and whether 開始 is still there.
            _ = diagLine("no 開局提示")
            shot("no-town-hint")
            log("開始 \(start.exists ? "still on the start screen" : "not on screen")")
        }
        var clockAfter = -1.0
        let clockBy = Date().addingTimeInterval(60)
        waiting += 1
        while Date() < clockBy {
            if gameSeconds() != nil {
                clockAfter = Date().timeIntervalSince(tapped)
                break
            }
            usleep(500_000)
        }
        waiting -= 1
        let openedIn = String(format: "the game opened: 開局提示 %.1f s, the game time first read %.1f s after 開始 (-1: never)", hintAfter, clockAfter)
            + (startTaps > 1 ? ", \(startTaps) taps on 開始" : "")
        log(openedIn)

        // 3a. Away and back, not killed (D-163, the background save): the page's live log says
        // whether "hidden" came, how long the page ran and when the save landed.
        let early = waitForGameTime(70, timeout: 300)
        if early < 70 { throw stop("the game time never passed 1:10 (last seen \(early) s)") }
        let (away, awayPressed) = pressHome("away and back")
        log(String(format: "pressed Home at %d:%02d, coming back", early / 60, early % 60))
        sleep(8)
        app.activate()
        log("back in front")
        sleep(3)
        let backDiag = checkDiag("back from Home")
        // The page pauses as the app loses the front (app-away, the user 2026-11-30: Home, the app
        // switcher, Control Center, a call), so it is back paused, at the game time it left.
        let resume = app.buttons["繼續"].firstMatch
        checkLeave("away and back", backDiag, press: away, pressed: awayPressed, now: gameSeconds() ?? -1)
        let w0 = Date()
        let shown = shows(resume, within: 10)
        log(String(format: "away and back: paused %@ (繼續 waited for %.1f s)", shown ? "true" : "false", Date().timeIntervalSince(w0)))
        if shown {
            tapResume("away and back", resume)
        } else {
            findings.append("not paused after Home and back")
        }

        // 3. Past 2 minutes of game time (normal speed, 30 ticks a second: about 80 s).
        let played = waitForGameTime(130, timeout: 600)
        if played < 130 { throw stop("the game time never passed 2:10 (last seen \(played) s)") }
        shot("03-battle-past-2-minutes")
        checkDiag("after 2 minutes")

        // 4. Away (the page keeps the game on visibilitychange), then killed.
        let atHome = gameSeconds() ?? played
        log(String(format: "game time at Home %d:%02d", atHome / 60, atHome % 60))
        let (press, pressed) = pressHome("away and killed")
        log("pressed Home")
        sleep(5)
        terminate()
        log("terminated")

        // 5. Opened again: 「繼續上一局（第 N 分）」 with N ≥ 2.
        launch()
        log("launched again")
        let goOn = first(.button, "label BEGINSWITH %@", "繼續上一局")
        if !waitLong(goOn, timeout: 180) { throw stop("no 繼續上一局 after opening again") }
        let opened = checkDiag("after opening again")
        // Read before the tap: the button is gone after it.
        let offered = goOn.label
        log("offered: \(offered)")
        shot("04-continue-offered")
        let minute = Int(offered.components(separatedBy: CharacterSet.decimalDigits.inverted).joined()) ?? -1
        if minute < 2 { throw stop("kept at minute \(minute): \(offered)") }

        // 6. Going on: the simulation runs again up to where it was, then the battlefield, paused.
        goOn.tap()
        log("tapped \(offered)")
        let back = waitForGameTime(minute * 60, timeout: 300)
        if back < minute * 60 { throw stop("the battlefield did not come back at minute \(minute) (last seen \(back) s)") }
        // Paused where the kept game was: the background save's time, not only the last minute's.
        sleep(3)
        let continued = gameSeconds() ?? back
        log(String(format: "continued at %d:%02d (Home at %d:%02d)", continued / 60, continued % 60, atHome / 60, atHome % 60))
        // Kept as the app left the front: within 1 s of the HUD's game time then.
        checkLeave("away and killed", opened, press: press, pressed: pressed, now: continued)
        if start.exists && start.isHittable { findings.append("開始 still on screen after going on") }
        shot("05-continued")
        checkDiag("after going on")

        log(openedIn)
        log(findings.isEmpty ? "done" : "done, \(findings.count) finding(s)")
        for f in findings { log("FINDING: \(f)") }
        if !findings.isEmpty {
            print(app.debugDescription)
            XCTFail(findings.joined(separator: "\n"))
        }
    }

    /// mobile-diag's "savedBuild", the kept game's sim build, as read now: nil, none; "?", no line.
    private func keptBuild() -> String? {
        let e = first(.staticText, "label BEGINSWITH %@", "mobile-diag ")
        guard e.waitForExistence(timeout: 10) else { return "?" }
        let label = e.label
        guard let r = label.range(of: #""savedBuild":(null|"[^"]*")"#, options: .regularExpression) else { return "?" }
        let v = String(label[r].dropFirst(13))
        return v == "null" ? nil : String(v.dropFirst().dropLast())
    }

    /// keptBuild() until it is `want` (nil: none kept) or `seconds` pass; the last read.
    private func waitKept(_ want: String?, within seconds: Double) -> String? {
        let end = Date().addingTimeInterval(seconds)
        var last = keptBuild()
        while last != want && Date() < end {
            usleep(500_000)
            last = keptBuild()
        }
        return last
    }

    /// keptBuild() until some game is kept or `seconds` pass; nil: none.
    private func waitKeptSome(within seconds: Double) -> String? {
        let end = Date().addingTimeInterval(seconds)
        var last = keptBuild()
        while (last == nil || last == "?") && Date() < end {
            usleep(500_000)
            last = keptBuild()
        }
        return last == "?" ? nil : last
    }

    /// An app updated over a game kept by an older build (ceo 2026-12-01, the release list's item
    /// 16: TestFlight 0.1.0 (4) kept its games with sim build 40b95e9b4837, mobile-diag.js's
    /// OLD_BUILD): opened again, 繼續上一局 is there but grey with 「網站已經更新，這一局不能繼續」,
    /// a tap on it does nothing (the app neither leaves nor hangs), and 開始 starts a new game. At
    /// the end the kept game is cleared, so no test after meets it. smoke.sh runs it on its own after
    /// the simulator's restart that follows testFreshInstallPlaySaveContinue, on the game that test
    /// kept (2026-12-05); with none kept, a game is played past its 30 s save first.
    func testOldBuildSave() throws {
        t0 = Date()
        let old = "40b95e9b4837"
        launch()
        log("launched")
        let start = app.buttons["開始"].firstMatch
        if !start.waitForExistence(timeout: 180) { throw stop("開始 never appeared") }
        var kept = waitKeptSome(within: 5)
        if kept == nil {
            log("no kept game: playing one past its 30 s save")
            start.tap()
            let played = waitForGameTime(40, timeout: 300)
            if played < 40 { throw stop("the game time never passed 0:40 (last seen \(played) s)") }
            terminate()
            launch()
            if !start.waitForExistence(timeout: 180) { throw stop("開始 never appeared after the game") }
            kept = waitKeptSome(within: 10)
        }
        guard let before = kept else { throw stop("no kept game to make an old build's") }
        log("kept game's build \(before)")

        // The kept game made the old build's, then the app closed and opened again.
        let link = app.links["mobile-save-old-build"].firstMatch
        if !link.waitForExistence(timeout: 30) { throw stop("no mobile-save-old-build link on the start screen") }
        link.tap()
        if waitKept(old, within: 10) != old { throw stop("the kept game's build was not made \(old)") }
        log("kept game's build made \(old)")
        terminate()
        launch()
        log("opened again")

        let resume = first(.button, "label BEGINSWITH %@", "繼續上一局")
        if !resume.waitForExistence(timeout: 180) {
            findings.append("an old build's game: no 繼續上一局 on the start screen")
        } else {
            log("繼續上一局: enabled \(resume.isEnabled), label \(resume.label)")
            if resume.isEnabled { findings.append("an old build's game: 繼續上一局 not grey") }
            let note = first(.staticText, "label CONTAINS %@", "網站已經更新，這一局不能繼續")
            if !note.waitForExistence(timeout: 10) { findings.append("an old build's game: no 「網站已經更新，這一局不能繼續」") }
            shot("07-old-build-blocked")
            resume.tap()
            sleep(3)
            if app.state != .runningForeground {
                findings.append("an old build's game: the app left after a tap on the grey 繼續上一局 (state \(app.state.rawValue))")
            }
            if !(start.exists && start.isHittable) { findings.append("an old build's game: 開始 gone after a tap on the grey 繼續上一局") }
        }
        checkDiag("an old build's game")

        // 開始: a new game, its time going.
        start.tap()
        log("tapped 開始")
        let ran = waitForGameTime(10, timeout: 300)
        if ran < 10 { findings.append("an old build's game: the new game's time never passed 0:10 (last seen \(ran) s)") }
        log("the new game at \(ran) s")

        // The kept game cleared, for the tests after.
        terminate()
        launch()
        if !start.waitForExistence(timeout: 180) { throw stop("開始 never appeared to clear the kept game") }
        let clear = app.links["mobile-save-clear"].firstMatch
        if !clear.waitForExistence(timeout: 30) { throw stop("no mobile-save-clear link on the start screen") }
        clear.tap()
        if let left = waitKept(nil, within: 10) {
            findings.append("the kept game not cleared (savedBuild \(left))")
        } else {
            log("kept game cleared")
        }

        log(findings.isEmpty ? "done" : "done, \(findings.count) finding(s)")
        for f in findings { log("FINDING: \(f)") }
        if !findings.isEmpty {
            print(app.debugDescription)
            XCTFail(findings.joined(separator: "\n"))
        }
    }
}
