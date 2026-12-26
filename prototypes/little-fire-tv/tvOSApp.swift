#if os(tvOS)
import GameController
import UIKit

@main
@MainActor
final class LittleFireTVAppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let config = UISceneConfiguration(name: "Default Configuration", sessionRole: connectingSceneSession.role)
        config.delegateClass = LittleFireTVSceneDelegate.self
        return config
    }
}

@MainActor
final class LittleFireTVSceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private weak var gameVC: LittleFireTVViewController?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let win = UIWindow(windowScene: windowScene)
        win.backgroundColor = .black
        let vc = LittleFireTVViewController()
        self.gameVC = vc
        win.rootViewController = vc
        win.makeKeyAndVisible()
        self.window = win
    }

    /// Control Center and banners only pause the game; audio stops in the background.
    func sceneWillResignActive(_ scene: UIScene) {
        gameVC?.setActive(false, background: false)
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        gameVC?.setActive(false, background: true)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        gameVC?.setActive(true)
    }
}

/// Hosts `NativeGameView` full-screen on Apple TV.
/// Subclassing `GCEventViewController` with `controllerUserInteractionEnabled = false`
/// keeps the controller's `B` / `Menu` button inside the game; the game's `menuRoot` message
/// hands it back to the system at the top of the title screen, so Menu goes Home there.
@MainActor
final class LittleFireTVViewController: GCEventViewController {
    private let saveStore = SaveStore()
    private var gameView: NativeGameView?
    private var couch: Couch?
    private var controllerDriver: GameControllerDriver?
    private var soundEngine: SoundEngine?
    private var perfOverlay: PerfOverlay?
    private lazy var link = GameLink { [weak self] json in self?.gameView?.tell(json) }

    override func viewDidLoad() {
        super.viewDidLoad()
        controllerUserInteractionEnabled = false
        view.backgroundColor = UIColor(red: 0x12 / 255.0, green: 0x10 / 255.0, blue: 0x16 / 255.0, alpha: 1)

        guard let scriptURL = Bundle.main.url(forResource: "NativeGame", withExtension: "js") else {
            showFatalLabel("Missing NativeGame.js in app bundle.")
            return
        }

        // TV-safe overscan margins in logical game pixels (scale = 3 on 1080p, plus HUD_PAD = 4):
        // top/bottom 6 -> 30 pt, left/right 10 -> 42 pt.
        let isBench = ProcessInfo.processInfo.arguments.contains("--bench-night") || ProcessInfo.processInfo.arguments.contains("--bench-cave")
        let bootFx: [String: Any] = isBench ? ["crisp": 0] : (saveStore.fx ?? ["crisp": 0])
        var boot: [String: Any] = [
            "id": "little-fire",
            "width": 1920,
            "height": 1080,
            "hud": [
                "top": 6, "bottom": 6, "left": 10, "right": 10,
                "topLeft": 10, "topRight": 10, "bottomLeft": 10, "bottomRight": 10,
            ],
            "inputMode": "pointer",
            "standalone": true,
            "controller": "remote",
            "best": saveStore.best,
            "fx": bootFx,
            "link": GameLink.boot,
        ]
        if let saved = saveStore.save {
            boot["save"] = saved
        }
        let bootData = try! JSONSerialization.data(withJSONObject: boot)
        let bootJson = String(data: bootData, encoding: .utf8)!

        HermesEngine.use()
        do {
            let gv = try NativeGameView(
                resource: "NativeGame",
                scriptURL: scriptURL,
                boot: bootJson,
                post: { [weak self] json in
                    if self?.couch?.handle(json) == true { return }
                    if self?.link.handle(json) == true { return }
                    if json.contains("\"menuRoot\"") {
                        // tvOS HIG: Menu at an app's top level returns to the Home Screen.
                        self?.controllerUserInteractionEnabled = json.contains("\"root\":true")
                        return
                    }
                    if json.contains("\"type\":\"feedback\"") {
                        self?.controllerDriver?.playFeedback(json)
                        return
                    }
                    self?.gameView?.applyMetalFx(json)
                    self?.saveStore.handleHostMessage(json)
                    self?.soundEngine?.handleHostMessage(json)
                }
            )
            gv.frame = view.bounds
            gv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            // At 60 a siege overheats the box within a minute and it falls to 30 anyway. Starting at 30 it
            // still gets hot, but the rate never changes. (docs/arcade-performance.md)
            gv.setMaxRate(gv.tracesRays ? 30 : 60)
            view.addSubview(gv)
            let overlay = PerfOverlay(frame: .zero)
            overlay.attach(to: view)
            gv.perf = { [weak overlay] stats in overlay?.update(stats) }
            // Perf/bench reports (--perf-log, --gpu-timers, --bench-cave) go to the device console.
            gv.report = { print($0) }
            self.perfOverlay = overlay
            self.gameView = gv
            self.soundEngine = SoundEngine { [weak self] method, name, done in
                self?.gameView?.renderAudio(method, name, done: done)
            }
            gv.setRunning(true)
            _ = link
            couch = Couch(
                first: gv,
                start: { [weak self] post in
                    let view = try NativeGameView(resource: "NativeGame", scriptURL: scriptURL,
                                                  boot: Couch.boot(from: boot, fx: self?.saveStore.fx ?? bootFx, controller: "gamepad"),
                                                  prepareAudio: false, splash: false, post: post)
                    view.setMaxRate(view.tracesRays ? 30 : 60)
                    view.report = { print("TWO", $0) }
                    return view
                },
                players: { [weak self] in self?.controllerDriver?.setPlayers($0) },
                hear: { [weak self] json in
                    if json.contains("\"type\":\"feedback\"") { self?.controllerDriver?.playFeedback(json, seat: 1) }
                    else { self?.soundEngine?.handleHostMessage(json) }
                }
            )
        } catch {
            showFatalLabel("Failed to start A Little Fire:\n\(error)")
            return
        }

        controllerDriver = GameControllerDriver(
            onKey: { [weak self] seat, code, down in
                if down { self?.showController(seat) }
                self?.couch?.game(seat)?.sendKey(code, down: down)
            },
            onStick: { [weak self] seat, x, y in
                if hypot(x, y) > 0.2 { self?.showController(seat) }
                self?.couch?.game(seat)?.sendStick(x, y)
            },
            onStatus: { [weak self] seat, _ in self?.showController(seat) }
        )
        controllerDriver?.onSpare = { [weak self] in self?.couch?.spare($0) }
        controllerDriver?.onKnock = { [weak self] in self?.couch?.knock() }
        controllerDriver?.start()
        couch?.startByItself()
    }

    private func showController(_ seat: Int) {
        if let mode = controllerDriver?.mode(seat) { couch?.game(seat)?.setControllerMode(mode) }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        couch?.layout()
    }

    func setActive(_ active: Bool, background: Bool = true) {
        controllerDriver?.setFeedbackActive(active)
        gameView?.setRunning(active)
        couch?.setRunning(active)
        if active { soundEngine?.resume() } else if background { soundEngine?.stop() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        setActive(false)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        setActive(true)
    }

    private func showFatalLabel(_ text: String) {
        let label = UILabel(frame: view.bounds.insetBy(dx: 80, dy: 80))
        label.text = text
        label.textColor = .white
        label.numberOfLines = 0
        label.textAlignment = .center
        label.font = .systemFont(ofSize: 32, weight: .medium)
        view.addSubview(label)
    }
}
#endif
