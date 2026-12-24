import Metal
import QuartzCore
import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        configurationForConnecting session: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: nil, sessionRole: session.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private weak var prototype: PrototypeController?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        if ProcessInfo.processInfo.arguments.contains("--sky-lab") {
            window.rootViewController = SkyLabController()
        } else {
            let controller = PrototypeController()
            prototype = controller
            window.rootViewController = RailController(rootViewController: controller)
        }
        self.window = window
        window.makeKeyAndVisible()
    }

    func sceneWillResignActive(_ scene: UIScene) {
        prototype?.setSceneActive(false)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        prototype?.setSceneActive(true)
    }
}

/// Holds the prototype's buttons as real bar items, which iOS docks in the side rail on the iPhone Duo
/// and floats at the top right elsewhere, as Cairn's own game screens do.
final class RailController: UINavigationController {
    override func viewDidLoad() {
        super.viewDidLoad()
        let clear = UINavigationBarAppearance()
        clear.configureWithTransparentBackground()
        navigationBar.standardAppearance = clear
        navigationBar.scrollEdgeAppearance = clear
        navigationBar.compactAppearance = clear
    }

    override var childForStatusBarHidden: UIViewController? { topViewController }
    override var childForHomeIndicatorAutoHidden: UIViewController? { topViewController }
}

final class DisplayView: UIView {
    override class var layerClass: AnyClass { CAMetalLayer.self }
    var metalLayer: CAMetalLayer { layer as! CAMetalLayer }

    override func layoutSubviews() {
        super.layoutSubviews()
        let scale = window?.windowScene?.screen.scale ?? traitCollection.displayScale
        metalLayer.drawableSize = CGSize(width: bounds.width * scale, height: bounds.height * scale)
    }
}

private final class FrameReceiver: NSObject, WKScriptMessageHandler {
    weak var controller: PrototypeController?

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        self.controller?.receive(message)
    }
}

final class PrototypeController: UIViewController {
    private let width = ProcessInfo.processInfo.arguments.contains("--wide") ? 440 : 233
    private let height = 320
    private let display = DisplayView()
    private let sceneHost = UIView()
    private let scenePicker = UISegmentedControl(items: ["Pattern", "Little Fire", "Night 8", "Metal"])
    private let crispPicker = UISegmentedControl(items: ["Off", "2×", "4×"])
    private let resolutionPicker = UISegmentedControl(items: ["Game", "Double", "Full"])
    private let graphicsControls = UIStackView()
    private let crispValues = [0, 2, 4]
    private let resolutionValues = ["game", "double", "full"]
    private var game = false
    private var nativeGame: NativeGameView?
    private var nativeSound: SoundEngine?
    /// The game only posts a loop's levels when they change, so a new engine is given the last ones.
    private var soundLoops: [String: String] = [:]
    private var nativeSelected = false
    private var sourceVersion = 0
    private let status = UILabel()
    private let sceneFPS = UILabel()
    private let controls = UIStackView()
    private let fullscreenItem = UIBarButtonItem()
    private let mute = UIButton(type: .system)
    private let realms = UIBarButtonItem(title: "Realms", image: UIImage(systemName: "tree"))
    private var realmHero = "melee"
    private var windowedConstraints: [NSLayoutConstraint] = []
    private var fullscreenConstraints: [NSLayoutConstraint] = []
    private var fullscreen = false
    private var muted = ProcessInfo.processInfo.arguments.contains("--muted")
    private var sceneActive = true
    private var lastGameInsets: UIEdgeInsets?
    private let saveKey = "cairn-edr-little-fire-save"
    private let bestKey = "cairn-edr-little-fire-best"
    private let toggle = UISwitch()
    private let web = WKWebView(frame: .zero)
    private var queue: MTLCommandQueue?
    private var pipeline: MTLRenderPipelineState?
    private var texture: MTLTexture?
    private var results: [(mode: String, text: String)] = []

    override func viewDidLoad() {
        super.viewDidLoad()
        overrideUserInterfaceStyle = .dark
        view.backgroundColor = .black
        status.textColor = .white
        status.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
        status.numberOfLines = 0
        status.text = "Waiting for the first 60 frames…"
        let args = ProcessInfo.processInfo.arguments
        toggle.isOn = !args.contains("--sdr")
        scenePicker.selectedSegmentIndex = args.contains("--metal") ? 3 : args.contains("--night8") ? 2 : args.contains("--game") ? 1 : 0
        scenePicker.addTarget(self, action: #selector(loadScene), for: .valueChanged)
        toggle.accessibilityLabel = "EDR output"
        toggle.addTarget(self, action: #selector(updateOutput), for: .valueChanged)
        let label = UILabel()
        label.text = "EDR output"
        label.textColor = .white
        let row = UIStackView(arrangedSubviews: [label, toggle])
        row.spacing = 10
        crispPicker.selectedSegmentIndex = args.contains("--crisp4") ? 2 : args.contains("--crisp-off") ? 0 : 1
        resolutionPicker.selectedSegmentIndex = args.contains("--full") ? 2 : args.contains("--double") ? 1 : 0
        crispPicker.addTarget(self, action: #selector(updateGraphics), for: .valueChanged)
        resolutionPicker.addTarget(self, action: #selector(updateGraphics), for: .valueChanged)
        graphicsControls.axis = .horizontal
        graphicsControls.distribution = .fillEqually
        graphicsControls.spacing = 12
        graphicsControls.addArrangedSubview(controlGroup("Crisp", crispPicker))
        graphicsControls.addArrangedSubview(controlGroup("Resolution", resolutionPicker))
        mute.setTitle(muted ? "Unmute" : "Mute", for: .normal)
        mute.addTarget(self, action: #selector(toggleSound), for: .touchUpInside)
        row.addArrangedSubview(mute)
        fullscreenItem.target = self
        fullscreenItem.action = #selector(toggleFullscreen)
        realms.menu = realmMenu()
        updateRail()
        sceneFPS.font = .monospacedDigitSystemFont(ofSize: 13, weight: .semibold)
        sceneFPS.textColor = .white
        sceneFPS.backgroundColor = UIColor.black.withAlphaComponent(0.75)
        sceneFPS.translatesAutoresizingMaskIntoConstraints = false
        sceneFPS.isHidden = true
        controls.axis = .vertical
        controls.spacing = 8
        controls.translatesAutoresizingMaskIntoConstraints = false
        [scenePicker, graphicsControls, row, status].forEach { controls.addArrangedSubview($0) }
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.isUserInteractionEnabled = false
        web.accessibilityElementsHidden = true
        web.translatesAutoresizingMaskIntoConstraints = false
        display.translatesAutoresizingMaskIntoConstraints = false
        sceneHost.addSubview(web)
        sceneHost.addSubview(display)
        sceneHost.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(sceneHost)
        view.addSubview(controls)
        view.addSubview(sceneFPS)
        let safe = view.safeAreaLayoutGuide
        windowedConstraints = [
            sceneHost.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 16),
            sceneHost.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -16),
            sceneHost.topAnchor.constraint(equalTo: safe.topAnchor, constant: 16),
            sceneHost.bottomAnchor.constraint(equalTo: controls.topAnchor, constant: -8)
        ]
        fullscreenConstraints = [
            sceneHost.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            sceneHost.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            sceneHost.topAnchor.constraint(equalTo: view.topAnchor),
            sceneHost.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ]
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: sceneHost.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: sceneHost.trailingAnchor),
            web.topAnchor.constraint(equalTo: sceneHost.topAnchor),
            web.bottomAnchor.constraint(equalTo: sceneHost.bottomAnchor),
            display.leadingAnchor.constraint(equalTo: sceneHost.leadingAnchor),
            display.trailingAnchor.constraint(equalTo: sceneHost.trailingAnchor),
            display.topAnchor.constraint(equalTo: sceneHost.topAnchor),
            display.bottomAnchor.constraint(equalTo: sceneHost.bottomAnchor),
            controls.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 16),
            controls.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -16),
            controls.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -12),
            // Mid-edge: the game's own HUD fills the corners.
            sceneFPS.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 6),
            sceneFPS.centerYAnchor.constraint(equalTo: view.centerYAnchor)
        ])
        NSLayoutConstraint.activate(windowedConstraints)
        status.setContentCompressionResistancePriority(.defaultLow, for: .vertical)
        if args.contains("--fullscreen") { setFullscreen(true) }
        if args.contains("--native-sim") {
            status.text = "Running Night 8 simulation in JavaScriptCore…"
            Task.detached { [weak self] in
                let result = NativeSimulationProbe.run()
                await MainActor.run { [weak self] in self?.status.text = result }
                NSLog("%@", result)
            }
            return
        }
        do {
            try setupMetal()
            let receiver = FrameReceiver()
            receiver.controller = self
            let content = web.configuration.userContentController
            content.add(receiver, name: "edr")
            loadScene()
        } catch {
            status.text = String(describing: error)
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        sendGameInsets()
        // The bar places its buttons after this view, so look again once it has.
        DispatchQueue.main.async { [weak self] in self?.sendGameInsets() }
    }

    override func viewWillTransition(to size: CGSize, with coordinator: any UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        coordinator.animate(alongsideTransition: nil) { [weak self] _ in self?.sendGameInsets() }
    }

    /// They can arrive or change without a layout pass (at launch, on a fold or a turn).
    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        sendGameInsets()
    }

    /// The window's own insets, not the view's: those add the bar the buttons float in, which the game draws under.
    /// Unfolded, the iPhone Duo leaves the button rail out of them, so the right one also clears the buttons themselves.
    private var windowInsets: UIEdgeInsets {
        guard fullscreen, let window = view.window else { return .zero }
        var insets = window.safeAreaInsets
        let buttons = (navigationItem.rightBarButtonItems ?? []).compactMap { $0.frame(in: window) }.filter { !$0.isEmpty }
        if let left = buttons.map(\.minX).min(), left > window.bounds.midX {
            insets.right = max(insets.right, window.bounds.maxX - left + 8)
        }
        return insets
    }

    private func updateRail() {
        fullscreenItem.title = fullscreen ? "Exit full screen" : "Full screen"
        fullscreenItem.image = UIImage(systemName: fullscreen ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right")
        navigationItem.rightBarButtonItems = nativeSelected ? [fullscreenItem, realms] : [fullscreenItem]
    }

    private func sendGameInsets(force: Bool = false) {
        guard game else { return }
        if nativeSelected {
            nativeGame?.hudInsets = windowInsets
            return
        }
        let insets = windowInsets
        guard force || insets != lastGameInsets else { return }
        lastGameInsets = insets
        let values = [insets.top, insets.right, insets.bottom, insets.left].map { String(Double($0)) }
        web.evaluateJavaScript("window.setGameInsets?.([\(values.joined(separator: ","))])", completionHandler: nil)
    }

    override var prefersStatusBarHidden: Bool { fullscreen }
    override var prefersHomeIndicatorAutoHidden: Bool { fullscreen }

    @objc private func toggleSound() {
        muted.toggle()
        mute.setTitle(muted ? "Unmute" : "Mute", for: .normal)
        web.evaluateJavaScript("window.setGameMuted?.(\(muted))", completionHandler: nil)
        updateNativeSound()
    }

    @objc private func toggleFullscreen() { setFullscreen(!fullscreen) }

    private func setFullscreen(_ value: Bool) {
        guard value != fullscreen else { return }
        fullscreen = value
        NSLayoutConstraint.deactivate(value ? windowedConstraints : fullscreenConstraints)
        NSLayoutConstraint.activate(value ? fullscreenConstraints : windowedConstraints)
        controls.isHidden = value
        updateRail()
        sceneFPS.isHidden = !value || !game
        setNeedsStatusBarAppearanceUpdate()
        setNeedsUpdateOfHomeIndicatorAutoHidden()
        web.evaluateJavaScript("window.setGameFullscreen?.(\(value))", completionHandler: nil)
    }

    func setSceneActive(_ active: Bool) {
        sceneActive = active
        if nativeSelected {
            nativeGame?.setRunning(active)
            updateNativeSound()
        }
        else if game { web.evaluateJavaScript("window.setGameActive?.(\(active))", completionHandler: nil) }
    }

    @objc private func loadScene() {
        sourceVersion += 1
        texture = nil
        results.removeAll()
        nativeSelected = scenePicker.selectedSegmentIndex == 3
        game = scenePicker.selectedSegmentIndex != 0
        graphicsControls.isHidden = !game || nativeSelected
        mute.isHidden = !game
        updateRail()
        if nativeSelected {
            web.evaluateJavaScript("window.setGameActive?.(false)", completionHandler: nil)
            showNativeGame()
            return
        }
        nativeGame?.setRunning(false)
        nativeGame?.isHidden = true
        updateNativeSound()
        sceneFPS.isHidden = !fullscreen || !game
        lastGameInsets = nil
        status.text = "Waiting for frames…"
        if game {
            sceneHost.bringSubviewToFront(web)
            web.isUserInteractionEnabled = true
            web.accessibilityElementsHidden = false
        } else {
            sceneHost.bringSubviewToFront(display)
            web.isUserInteractionEnabled = false
            web.accessibilityElementsHidden = true
        }
        guard let url = Bundle.main.url(forResource: game ? "LittleFire" : "FrameSource", withExtension: "html") else {
            status.text = "Missing prototype HTML"
            return
        }
        let content = web.configuration.userContentController
        content.removeAllUserScripts()
        let savedGame = UserDefaults.standard.string(forKey: saveKey) ?? "null"
        let best = UserDefaults.standard.integer(forKey: bestKey)
        content.addUserScript(WKUserScript(
            source: """
            window.edrFrameWidth = \(width);
            window.edrCrisp = \(crispValues[crispPicker.selectedSegmentIndex]);
            window.edrResolution = "\(resolutionValues[resolutionPicker.selectedSegmentIndex])";
            window.edrNight8 = \(scenePicker.selectedSegmentIndex == 2);
            window.edrTerrainWalk = \(ProcessInfo.processInfo.arguments.contains("--edge-walk"));
            window.edrGameStartsSDR = \(!toggle.isOn);
            window.edrFullscreen = \(fullscreen);
            window.edrMuted = \(muted);
            window.edrSceneActive = \(sceneActive);
            window.edrSave = \(savedGame);
            window.edrBest = \(best);
            """,
            injectionTime: .atDocumentStart,
            forMainFrameOnly: true
        ))
        web.loadFileURL(url, allowingReadAccessTo: url)
    }

    /// Jump into any World Tree realm, as any class (the native Metal scene only).
    private func realmMenu() -> UIMenu {
        let places = [("camp", "Dream camp"), ("bifrost", "Bifröst"), ("niflheim", "Niflheim"), ("jotunheim", "Jötunheim"),
                      ("svartalfheim", "Svartalfheim"), ("muspelheim", "Muspelheim"), ("helheim", "Helheim")]
        let classes = [("melee", "Melee"), ("range", "Ranged"), ("magic", "Magic"), ("keeper", "Keeper")]
        let heroes = classes.map { id, name in
            UIAction(title: name, state: id == realmHero ? .on : .off) { [weak self] _ in
                guard let self else { return }
                self.realmHero = id
                self.realms.menu = self.realmMenu()
            }
        }
        let starts = places.map { id, name in
            UIAction(title: name) { [weak self] _ in
                guard let self else { return }
                self.nativeGame?.startRealm(id, hero: self.realmHero)
            }
        }
        return UIMenu(children: [UIMenu(title: "Play as", options: [.displayInline, .singleSelection], children: heroes),
                                 UIMenu(title: "Go to", options: .displayInline, children: starts)])
    }

    /// The Metal game's sound plays through the app's own engine while it is on screen and not muted.
    private func updateNativeSound() {
        guard nativeSelected, sceneActive, !muted, let game = nativeGame else {
            nativeSound?.close()
            nativeSound = nil
            return
        }
        guard nativeSound == nil else { return }
        nativeSound = SoundEngine { [weak game] method, name, done in game?.renderAudio(method, name, done: done) }
        for json in soundLoops.values { nativeSound?.handleHostMessage(json) }
    }

    private let impacts: [String: UIImpactFeedbackGenerator] = [
        "impact": .init(style: .light), "impactMedium": .init(style: .medium), "impactHeavy": .init(style: .heavy),
        "rigid": .init(style: .rigid), "soft": .init(style: .soft)
    ]
    private let notifications = UINotificationFeedbackGenerator()
    private let selections = UISelectionFeedbackGenerator()

    private func playHaptic(_ kind: String) {
        switch kind {
        case "success": notifications.notificationOccurred(.success)
        case "warning": notifications.notificationOccurred(.warning)
        case "error": notifications.notificationOccurred(.error)
        case "selection": selections.selectionChanged()
        default: (impacts[kind] ?? impacts["impact"])?.impactOccurred()
        }
    }

    private struct Feedback: Decodable {
        struct Pulse: Decodable { let style: String; let delayMs: Double }
        let pulses: [Pulse]
    }
    /// Counts feedback messages: a new one cuts off the last one's later pulses.
    private var feedbackCount = 0
    private static let watchesFeedback = ProcessInfo.processInfo.arguments.contains("--audio-watch")

    /// What the native game posts: vibrations are played here, the rest goes to the sound engine.
    private func handleNativeMessage(_ json: String) {
        // The game checks its own VIBRATION setting before it sends any.
        if json.hasPrefix("{\"type\":\"feedback\"") {
            guard sceneActive, let feedback = try? JSONDecoder().decode(Feedback.self, from: Data(json.utf8)) else { return }
            if Self.watchesFeedback { print("[AudioWatch] vibration:", feedback.pulses.map(\.style).joined(separator: ", ")) }
            feedbackCount += 1
            let count = feedbackCount
            for pulse in feedback.pulses {
                if pulse.delayMs <= 0 { playHaptic(pulse.style); continue }
                DispatchQueue.main.asyncAfter(deadline: .now() + pulse.delayMs / 1000) { [weak self] in
                    guard let self, self.feedbackCount == count, self.sceneActive else { return }
                    self.playHaptic(pulse.style)
                }
            }
            return
        }
        playNativeSound(json)
    }

    private func playNativeSound(_ json: String) {
        for kind in ["ambience", "music"] where json.hasPrefix("{\"type\":\"\(kind)\"") { soundLoops[kind] = json }
        nativeSound?.handleHostMessage(json)
    }

    private func showNativeGame() {
        status.text = "Starting native Metal Night 8…"
        sceneFPS.isHidden = !fullscreen
        do {
            let native: NativeGameView
            if let existing = nativeGame {
                native = existing
            } else {
                HermesEngine.use()
                native = try NativeGameView(resource: "NativeGame", post: { [weak self] json in self?.handleNativeMessage(json) })
                // 60 keeps the phone cool in a long session; `--120` is for pacing and GPU runs.
                native.setMaxRate(ProcessInfo.processInfo.arguments.contains("--120") ? 120 : 60)
                native.translatesAutoresizingMaskIntoConstraints = false
                sceneHost.addSubview(native)
                NSLayoutConstraint.activate([
                    native.leadingAnchor.constraint(equalTo: sceneHost.leadingAnchor),
                    native.trailingAnchor.constraint(equalTo: sceneHost.trailingAnchor),
                    native.topAnchor.constraint(equalTo: sceneHost.topAnchor),
                    native.bottomAnchor.constraint(equalTo: sceneHost.bottomAnchor)
                ])
                native.report = { [weak self] message in
                    guard let self, self.nativeSelected else { return }
                    self.status.text = message
                    self.sceneFPS.text = " \(message.components(separatedBy: "\n").first ?? message) "
                    NSLog("%@", message)
                }
                nativeGame = native
            }
            updateNativeSound()
            native.isHidden = false
            sceneHost.bringSubviewToFront(native)
            native.hdr = toggle.isOn
            sendGameInsets(force: true)
            native.setRunning(sceneActive)
        } catch {
            status.text = String(describing: error)
            NSLog("%@", status.text ?? "")
        }
    }

    private func controlGroup(_ title: String, _ control: UISegmentedControl) -> UIStackView {
        let caption = UILabel()
        caption.text = title
        caption.font = .preferredFont(forTextStyle: .caption1)
        control.accessibilityLabel = title
        let group = UIStackView(arrangedSubviews: [caption, control])
        group.axis = .vertical
        group.spacing = 4
        return group
    }

    @objc private func updateGraphics() {
        guard game else { return }
        let crisp = crispValues[crispPicker.selectedSegmentIndex]
        let resolution = resolutionValues[resolutionPicker.selectedSegmentIndex]
        status.text = "Measuring Crisp \(crisp) · \(resolution)…"
        web.evaluateJavaScript("window.setGameResolution?.(\(crisp), '\(resolution)')", completionHandler: nil)
    }

    @objc private func updateOutput() {
        display.metalLayer.wantsExtendedDynamicRangeContent = toggle.isOn
        if nativeSelected { nativeGame?.hdr = toggle.isOn }
        else if game { web.evaluateJavaScript("window.setGameEDR?.(\(toggle.isOn))", completionHandler: nil) }
    }

    private func setupMetal() throws {
        let layer = display.metalLayer
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else {
            throw PrototypeError.metalUnavailable
        }
        self.queue = queue
        layer.device = device
        layer.pixelFormat = .rgba16Float
        layer.colorspace = CGColorSpace(name: CGColorSpace.extendedLinearSRGB)
        layer.isOpaque = true
        updateOutput()
        let library = try device.makeLibrary(source: Self.shader, options: nil)
        let descriptor = MTLRenderPipelineDescriptor()
        descriptor.vertexFunction = library.makeFunction(name: "fullscreenVertex")
        descriptor.fragmentFunction = library.makeFunction(name: "presentFrame")
        descriptor.colorAttachments[0].pixelFormat = layer.pixelFormat
        pipeline = try device.makeRenderPipelineState(descriptor: descriptor)
    }

    private func inputTexture(width: Int, height: Int) -> MTLTexture? {
        if let texture, texture.width == width && texture.height == height { return texture }
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(
            pixelFormat: .rgba8Unorm, width: width, height: height, mipmapped: false
        )
        descriptor.storageMode = .shared
        descriptor.usage = .shaderRead
        texture = display.metalLayer.device?.makeTexture(descriptor: descriptor)
        return texture
    }

    fileprivate func receive(_ message: WKScriptMessage) {
        let started = CACurrentMediaTime()
        guard !nativeSelected, message.frameInfo.isMainFrame, let body = message.body as? [String: Any] else { return }
        if game, let count = body["terrainWorkerCells"] as? Int {
            NSLog("WebGL terrain worker built %d cells", count)
            return
        }
        if let error = body["error"] as? String {
            status.text = error
            return
        }
        if game, body["type"] as? String == "gameReady" {
            sendGameInsets(force: true)
            setSceneActive(sceneActive)
            return
        }
        if game, body["type"] as? String == "save" {
            if let save = body["save"], JSONSerialization.isValidJSONObject(save),
               let data = try? JSONSerialization.data(withJSONObject: save) {
                UserDefaults.standard.set(String(decoding: data, as: UTF8.self), forKey: saveKey)
            } else if body["save"] is NSNull {
                UserDefaults.standard.removeObject(forKey: saveKey)
            }
            return
        }
        if game, body["type"] as? String == "best", let best = body["best"] as? Int {
            if best > UserDefaults.standard.integer(forKey: bestKey) {
                UserDefaults.standard.set(best, forKey: bestKey)
            }
            return
        }
        if game, body["type"] as? String == "haptic", sceneActive, let kind = body["kind"] as? String {
            playHaptic(kind)
            return
        }
        if game, body["gameStats"] as? Bool == true {
            let mode = body["enabled"] as? Bool == true ? "Native HDR" : "SDR"
            let headroom = view.window?.windowScene?.screen.currentEDRHeadroom
            let output = "\(body["outputW"] as? Int ?? 0)×\(body["outputH"] as? Int ?? 0)"
            let sceneRate = format(body["sceneFPS"] as? Double)
            sceneFPS.text = " \(mode) · \(sceneRate) scene fps "
            sceneFPS.accessibilityLabel = "\(mode), \(sceneRate) scene frames per second"
            status.text = """
            \(mode) · \(output) · \(format(body["fps"] as? Double)) fps
            EDR \(format(headroom.map { Double($0) }))×
            P95 frame \(format(body["p95"] as? Double)) · P99 \(format(body["p99"] as? Double)) ms
            P95 read \(format(body["read"] as? Double)) · encode \(format(body["encode"] as? Double)) ms
            P95 bridge \(format(body["roundTrip"] as? Double)) ms · \(sceneRate) scene fps
            """
            NSLog("%@", status.text ?? "")
            return
        }
        if let fps = body["fps"] as? Double, let mode = body["mode"] as? String {
            let screen = view.window?.windowScene?.screen
            let summary = """
            \(mode) · \(format(fps)) fps
            P95 wait \(format(body["wait"] as? Double)) · read \(format(body["copy"] as? Double)) · encode \(format(body["encode"] as? Double)) ms
            Bridge \(format(body["bridge"] as? Double)) · native \(format(body["native"] as? Double)) · GPU \(format(body["gpu"] as? Double)) ms
            """
            if let index = results.firstIndex(where: { $0.mode == mode }) {
                results[index].text = summary
            } else {
                results.append((mode, summary))
                let current = format(screen.map { Double($0.currentEDRHeadroom) })
                let potential = format(screen.map { Double($0.potentialEDRHeadroom) })
                NSLog("%@", "\(width)×\(height) · EDR \(current)× now, \(potential)× max\n\(summary)")
            }
            let headroom = "\(width)×\(height) · EDR now \(format(screen.map { Double($0.currentEDRHeadroom) }))× · max \(format(screen.map { Double($0.potentialEDRHeadroom) }))×"
            status.text = ([headroom] + results.map(\.text)).joined(separator: "\n\n")
            return
        }
        let frameWidth = game ? body["width"] as? Int ?? 0 : width
        let frameHeight = game ? body["height"] as? Int ?? 0 : height
        guard (1...2048).contains(frameWidth), (1...2048).contains(frameHeight),
              let payload = body["payload"] as? String,
              payload.utf8.count == (frameWidth * frameHeight * 4 + 2) / 3 * 4,
              let bytes = Data(base64Encoded: payload),
              bytes.count == frameWidth * frameHeight * 4 else {
            status.text = "Invalid test frame"
            return
        }
        var rect: CGRect?
        if game {
            guard let values = body["rect"] as? [Double], values.count == 4,
                  values.allSatisfy({ $0.isFinite }), values[2] > 0, values[3] > 0 else { return }
            rect = CGRect(x: values[0], y: values[1], width: values[2], height: values[3])
        }
        present(bytes, width: frameWidth, height: frameHeight, rect: rect, started: started,
                readMS: body["readMS"] as? Double ?? 0, encodeMS: body["encodeMS"] as? Double ?? 0)
    }

    private func format(_ value: Double?) -> String {
        value?.formatted(.number.precision(.fractionLength(2))) ?? "—"
    }

    private func present(_ bytes: Data, width: Int, height: Int, rect: CGRect?,
                         started: CFTimeInterval, readMS: Double, encodeMS: Double) {
        let gameFrame = rect != nil
        guard let texture = inputTexture(width: width, height: height), let queue, let pipeline,
              display.window != nil,
              let drawable = display.metalLayer.nextDrawable(),
              let command = queue.makeCommandBuffer() else {
            let callback = gameFrame ? "gameFramePresented(0, 0, false)" : "framePresented(null, null)"
            web.evaluateJavaScript(callback, completionHandler: nil)
            return
        }
        bytes.withUnsafeBytes { pixels in
            if let address = pixels.baseAddress {
                texture.replace(region: MTLRegionMake2D(0, 0, width, height), mipmapLevel: 0,
                                withBytes: address, bytesPerRow: width * 4)
            }
        }
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = drawable.texture
        pass.colorAttachments[0].loadAction = .clear
        pass.colorAttachments[0].clearColor = MTLClearColorMake(0, 0, 0, 1)
        pass.colorAttachments[0].storeAction = .store
        guard let encoder = command.makeRenderCommandEncoder(descriptor: pass) else {
            status.text = "Could not encode the Metal frame"
            return
        }
        var ceiling: Float = toggle.isOn ? 4 : 1
        let drawableWidth = Double(drawable.texture.width)
        let drawableHeight = Double(drawable.texture.height)
        if let rect, display.bounds.width > 0, display.bounds.height > 0 {
            let scaleX = drawableWidth / display.bounds.width
            let scaleY = drawableHeight / display.bounds.height
            encoder.setViewport(MTLViewport(originX: rect.minX * scaleX, originY: rect.minY * scaleY,
                                            width: rect.width * scaleX, height: rect.height * scaleY,
                                            znear: 0, zfar: 1))
        } else {
            let scale = min(drawableWidth / Double(width), drawableHeight / Double(height))
            let viewportWidth = Double(width) * scale
            let viewportHeight = Double(height) * scale
            encoder.setViewport(MTLViewport(originX: (drawableWidth - viewportWidth) / 2,
                                            originY: (drawableHeight - viewportHeight) / 2,
                                            width: viewportWidth, height: viewportHeight, znear: 0, zfar: 1))
        }
        var packedSRGB: UInt32 = gameFrame ? 1 : 0
        encoder.setFragmentBytes(&packedSRGB, length: MemoryLayout<UInt32>.size, index: 1)
        encoder.setRenderPipelineState(pipeline)
        encoder.setFragmentTexture(texture, index: 0)
        encoder.setFragmentBytes(&ceiling, length: MemoryLayout<Float>.size, index: 0)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
        command.present(drawable)
        let submitMS = (CACurrentMediaTime() - started) * 1000
        let sourceVersion = self.sourceVersion
        command.addCompletedHandler { [weak self] buffer in
            let gpuMS = max(0, buffer.gpuEndTime - buffer.gpuStartTime) * 1000
            let failed = buffer.status == .error
            Task { @MainActor [weak self] in
                guard let self, self.sourceVersion == sourceVersion else { return }
                if failed {
                    self.status.text = "Metal command buffer failed"
                    return
                }
                let callback = gameFrame ? "gameFramePresented(\(readMS), \(encodeMS), true)" : "framePresented(\(submitMS), \(gpuMS))"
                _ = try? await self.web.evaluateJavaScript(callback)
            }
        }
        command.commit()
    }

    private enum PrototypeError: Error { case metalUnavailable }

    private static let shader = """
    #include <metal_stdlib>
    using namespace metal;

    struct VertexOut { float4 position [[position]]; float2 uv; };

    vertex VertexOut fullscreenVertex(uint id [[vertex_id]]) {
        float2 uv = float2((id << 1) & 2, id & 2);
        return {float4(uv * 2.0 - 1.0, 0.0, 1.0), uv};
    }

    fragment half4 presentFrame(VertexOut in [[stage_in]],
                                texture2d<half> packed [[texture(0)]],
                                constant float& ceiling [[buffer(0)]],
                                constant uint& packedSRGB [[buffer(1)]]) {
        constexpr sampler pointSampler(filter::nearest, address::clamp_to_edge);
        float3 rgb = float3(packed.sample(pointSampler, in.uv).rgb);
        if (packedSRGB != 0) {
            rgb *= 2.0;
            rgb = select(rgb / 12.92, pow((rgb + 0.055) / 1.055, float3(2.4)), rgb > 0.04045);
        } else {
            rgb *= 4.0;
        }
        return half4(half3(min(rgb, ceiling)), 1.0);

    }
    """
}
