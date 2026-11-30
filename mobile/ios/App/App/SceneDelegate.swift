import UIKit
import Capacitor
import WebKit
import os

/// bg-probe branch only (ceo 2026-11-30: never in the app that ships): when the scene changes, in
/// epoch ms, to the simulator's log; and at willResignActive a "mobile-away" document event to the
/// page, to see whether it arrives every time and before the app is in the background.
private let probe = Logger(subsystem: "com.edwardleeee.wargame", category: "bg-probe")
private func epochMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = CAPBridgeViewController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    /// The game keeps itself when the page goes to the background (繼續上一局, D-083): the page asks
    /// the simulation for its log and writes it to IndexedDB. Without more time iOS suspends the app
    /// at once and the write never lands, so a game killed in the background went back to its last
    /// minute's save (D-163, the smoke test). Up to 10 s, ended early if iOS asks for it back.
    private var keeping: UIBackgroundTaskIdentifier = .invalid

    func sceneWillResignActive(_ scene: UIScene) {
        let sent = epochMs()
        probe.notice("PROBE willResignActive \(sent, privacy: .public)")
        guard let web = (window?.rootViewController as? CAPBridgeViewController)?.webView else {
            probe.notice("PROBE away: no web view")
            return
        }
        web.evaluateJavaScript("document.dispatchEvent(new CustomEvent('mobile-away', {detail: {sent: \(sent)}})); Date.now()") { result, error in
            let page = (result as? NSNumber)?.int64Value ?? -1
            probe.notice("PROBE away js done sent \(sent, privacy: .public) page \(page, privacy: .public) back \(epochMs(), privacy: .public) error \(String(describing: error), privacy: .public)")
        }
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        probe.notice("PROBE didBecomeActive \(epochMs(), privacy: .public)")
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        probe.notice("PROBE didEnterBackground \(epochMs(), privacy: .public)")
        guard keeping == .invalid else { return }
        var task: UIBackgroundTaskIdentifier = .invalid
        task = UIApplication.shared.beginBackgroundTask(withName: "keep the game") { [weak self] in
            probe.notice("PROBE background task expired \(epochMs(), privacy: .public)")
            self?.endKeeping(task)
        }
        probe.notice("PROBE background task began \(epochMs(), privacy: .public) remaining \(UIApplication.shared.backgroundTimeRemaining, privacy: .public)")
        keeping = task
        DispatchQueue.main.asyncAfter(deadline: .now() + 10) { [weak self] in
            self?.endKeeping(task)
        }
    }

    func sceneWillEnterForeground(_ scene: UIScene) {
        probe.notice("PROBE willEnterForeground \(epochMs(), privacy: .public)")
        endKeeping(keeping)
    }

    /// Ends `task` only while it is the one running: the timer or expiry of an earlier trip to the
    /// background (away, back and away again within 10 s) never ends a later one (ceo 2026-11-24).
    private func endKeeping(_ task: UIBackgroundTaskIdentifier) {
        guard task != .invalid, task == keeping else { return }
        UIApplication.shared.endBackgroundTask(task)
        probe.notice("PROBE background task ended \(epochMs(), privacy: .public)")
        keeping = .invalid
    }
}
