#if os(iOS)
import UIKit

@main
final class LittleFirePhoneAppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        configurationForConnecting session: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = LittleFirePhoneSceneDelegate.self
        return configuration
    }
}

final class LittleFirePhoneSceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private weak var game: LittleFirePhoneController?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene), game = LittleFirePhoneController()
        self.game = game
        window.rootViewController = game
        self.window = window
        window.makeKeyAndVisible()
    }

    func sceneWillResignActive(_ scene: UIScene) { game?.setActive(false) }
    func sceneDidEnterBackground(_ scene: UIScene) { game?.stopSound() }
    func sceneDidBecomeActive(_ scene: UIScene) { game?.setActive(true) }
}

/// The game alone, full screen, on iPhone and iPad: played by touch, or by a controller when one is connected.
final class LittleFirePhoneController: UIViewController {
    private let saves = SaveStore()
    private let haptics = PhoneHaptics()
    private var game: NativeGameView?
    private var sound: SoundEngine?
    private var controller: GameControllerDriver?
    private lazy var link = GameLink { [weak self] json in self?.game?.tell(json) }

    override var prefersStatusBarHidden: Bool { true }
    override var prefersHomeIndicatorAutoHidden: Bool { true }
    /// The thumbs play at the edges: a system swipe there takes a second one.
    override var preferredScreenEdgesDeferringSystemGestures: UIRectEdge { .all }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0x12 / 255.0, green: 0x10 / 255.0, blue: 0x16 / 255.0, alpha: 1)
        // The view sends its real size and safe areas before the first frame.
        var boot: [String: Any] = [
            "id": "little-fire", "width": 233, "height": 320,
            "inputMode": "touch", "standalone": true, "edgeToEdge": true, "soundSettings": true, "best": saves.best, "link": GameLink.boot,
        ]
        if let fx = saves.fx { boot["fx"] = fx }
        if let save = saves.save { boot["save"] = save }
        do {
            HermesEngine.use()
            let json = String(decoding: try JSONSerialization.data(withJSONObject: boot), as: UTF8.self)
            let game = try NativeGameView(resource: "NativeGame", boot: json, post: { [weak self] in self?.hear($0) })
            // 60 keeps the phone cool in a long session.
            game.setMaxRate(60)
            game.frame = view.bounds
            game.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            // Perf reports (--perf-log) go to the device console.
            game.report = { print($0) }
            view.addSubview(game)
            self.game = game
            sound = SoundEngine { [weak game] method, name, done in game?.renderAudio(method, name, done: done) }
            _ = link
        } catch {
            let label = UILabel(frame: view.bounds.insetBy(dx: 24, dy: 80))
            label.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            label.text = "A Little Fire could not start.\n\(error)"
            label.textColor = .white
            label.numberOfLines = 0
            label.textAlignment = .center
            view.addSubview(label)
            return
        }
        controller = GameControllerDriver(
            // A press or a push of the stick brings the controller's button hints back after a touch.
            onKey: { [weak self] code, down in
                if down { self?.showController() }
                self?.game?.sendKey(code, down: down)
            },
            onStick: { [weak self] x, y in
                if hypot(x, y) > 0.2 { self?.showController() }
                self?.game?.sendStick(x, y)
            },
            onStatus: { [weak self] _ in self?.showController() }
        )
        controller?.start()
    }

    private func showController() { game?.setControllerMode(controller?.currentMode ?? "none") }

    private func hear(_ json: String) {
        if link.handle(json) { return }
        // The controller shakes when one is held, and the phone when not.
        if controller?.currentMode == "gamepad", json.hasPrefix("{\"type\":\"feedback\"") { controller?.playFeedback(json); return }
        if haptics.handle(json) { return }
        game?.applyMetalFx(json)
        saves.handleHostMessage(json)
        sound?.handleHostMessage(json)
    }

    /// Control Center and banners only pause the game; its sound stops in the background.
    func setActive(_ active: Bool) {
        haptics.active = active
        controller?.setFeedbackActive(active)
        game?.setRunning(active)
        if active { sound?.resume() }
    }
    func stopSound() { sound?.stop() }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        passInsets()
    }
    /// They can arrive or change without a layout pass (at launch, on a fold or a turn).
    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        passInsets()
    }
    private func passInsets() { game?.hudInsets = view.safeAreaInsets }
}
#endif
