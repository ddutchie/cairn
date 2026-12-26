import AppKit
import Foundation
import Metal

@MainActor
final class PrototypeAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var window: NSWindow!
    private var gameView: NativeGameView!
    private var couch: Couch?
    private var controllerDriver: GameControllerDriver!
    private var soundEngine: SoundEngine?
    private var awake: NSObjectProtocol?
    private var perfOverlay: PerfOverlay?
    private let saveStore = SaveStore()
    /// Only the signed app (`--app`) may use Game Center.
    private lazy var link: GameLink? = Bundle.main.bundleIdentifier == nil ? nil : GameLink { [weak self] json in self?.gameView?.tell(json) }
    /// High quality and 3x through TAAU are for a GPU that traces rays in hardware (M3 on).
    /// Older ones start as an A15 Apple TV: shadow maps, 2x.
    private static let startingGraphics: [String: Any] =
        MTLCreateSystemDefaultDevice()?.supportsFamily(.apple9) == true
            ? ["quality": "high", "crisp": 3, "res3d": "full", "upscale": true, "taa": true] : ["device": "a15"]
    private let scriptPath: String
    private let audioDir: URL?

    init(scriptPath: String, audioDir: URL?) {
        self.scriptPath = scriptPath
        self.audioDir = audioDir
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMenus()

        let rect = NSRect(x: 0, y: 0, width: 1280, height: 720)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "A Little Fire (TV Prototype) — Waiting for controller (Keyboard/Mouse active)"
        window.backgroundColor = NSColor(srgbRed: 0x12 / 255.0, green: 0x10 / 255.0, blue: 0x16 / 255.0, alpha: 1)
        window.delegate = self
        window.center()

        // Desktop window margins in logical game pixels (scale = 2 on 720p, plus HUD_PAD = 4):
        // top/bottom 2 -> 12 pt, left/right 4 -> 16 pt.
        var boot: [String: Any] = [
            "id": "little-fire",
            "width": 1280,
            "height": 720,
            "hud": [
                "top": 2, "bottom": 2, "left": 4, "right": 4,
                "topLeft": 4, "topRight": 4, "bottomLeft": 4, "bottomRight": 4,
            ],
            "inputMode": "pointer",
            "standalone": true,
            "best": saveStore.best,
            "fx": saveStore.fx ?? Self.startingGraphics,
        ]
        // Two players at this Mac need no Game Center.
        boot["link"] = GameLink.boot
        if let saved = saveStore.save {
            boot["save"] = saved
        }
        let bootData = try! JSONSerialization.data(withJSONObject: boot)
        let bootJson = String(data: bootData, encoding: .utf8)!

        do {
            gameView = try NativeGameView(
                resource: "NativeGame",
                scriptURL: URL(fileURLWithPath: scriptPath),
                boot: bootJson,
                post: { [weak self] json in
                    if self?.couch?.handle(json) == true { return }
                    if self?.link?.handle(json) == true { return }
                    if json.contains("\"type\":\"feedback\"") {
                        self?.controllerDriver?.playFeedback(json)
                        return
                    }
                    self?.gameView?.applyMetalFx(json)
                    self?.saveStore.handleHostMessage(json)
                    self?.soundEngine?.handleHostMessage(json)
                }
            )
            soundEngine = SoundEngine(audioAssetsDir: audioDir) { [weak self] method, name, done in
                self?.gameView?.renderAudio(method, name, done: done)
            }
        } catch {
            let alert = NSAlert()
            alert.messageText = "Failed to start A Little Fire"
            alert.informativeText = "\(error)"
            alert.runModal()
            NSApp.terminate(nil)
            return
        }

        gameView.setMaxRate(120)
        gameView.frame = window.contentView!.bounds
        gameView.autoresizingMask = [.width, .height]
        window.contentView!.addSubview(gameView)
        let overlay = PerfOverlay(frame: .zero)
        overlay.attach(to: window.contentView!)
        gameView.perf = { [weak overlay] stats in overlay?.update(stats) }
        // Perf/bench reports (--perf-log, --gpu-timers, --bench-cave) go to the terminal.
        gameView.report = { print($0) }
        perfOverlay = overlay
        window.makeFirstResponder(gameView)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        gameView.setRunning(true)
        couch = Couch(
            first: gameView,
            start: { [weak self] post in
                let controller = self?.controllerDriver?.mode(1) ?? "none"
                let view = try NativeGameView(resource: "NativeGame", scriptURL: URL(fileURLWithPath: self?.scriptPath ?? ""),
                                              boot: Couch.boot(from: boot, fx: self?.saveStore.fx, controller: controller),
                                              prepareAudio: false, splash: false, post: post)
                view.setMaxRate(120)
                view.report = { print("TWO", $0) }
                return view
            },
            players: { [weak self] count in
                guard let self else { return }
                controllerDriver.setPlayers(count)
                // With no controller for them, the second player has the keyboard.
                window.makeFirstResponder(count == 2 && controllerDriver.mode(1) == "none" ? couch?.second : gameView)
            },
            hear: { [weak self] json in
                if json.contains("\"type\":\"feedback\"") { self?.controllerDriver?.playFeedback(json, seat: 1) }
                else { self?.soundEngine?.handleHostMessage(json) }
            }
        )
        // A controller doesn't count as using the Mac, and a dark display stops the game, for friends too.
        awake = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .idleDisplaySleepDisabled], reason: "Playing A Little Fire")

        controllerDriver = GameControllerDriver(
            onKey: { [weak self] seat, code, down in
                if down { self?.showController(seat) }
                self?.couch?.game(seat)?.sendKey(code, down: down)
            },
            onStick: { [weak self] seat, x, y in
                if hypot(x, y) > 0.2 { self?.showController(seat) }
                self?.couch?.game(seat)?.sendStick(x, y)
            },
            onStatus: { [weak self] seat, name in
                self?.showController(seat)
                guard seat == 0 else { return }
                if let name {
                    self?.window.title = "A Little Fire (TV Prototype) — Controller: \(name)  [A: Attack · X: Interact · Y: Menu · Menu: Map · Options: Graphics · B: Back]"
                } else {
                    self?.window.title = "A Little Fire (TV Prototype) — No controller (Keyboard/Mouse active · C: Menu · M: Map · G: Graphics)"
                }
            }
        )
        controllerDriver.onSpare = { [weak self] in self?.couch?.spare($0) }
        controllerDriver.onKnock = { [weak self] in self?.couch?.knock() }
        controllerDriver.start()
        couch?.startByItself()
    }

    private func showController(_ seat: Int) {
        if let mode = controllerDriver?.mode(seat) { couch?.game(seat)?.setControllerMode(mode) }
    }

    func windowDidResize(_ notification: Notification) { couch?.layout() }

    /// For one controller and one keyboard. From the title, as with a second controller.
    @objc private func addSecondPlayer() {
        // The keyboard is the second player's then, so the first needs a controller.
        if controllerDriver.mode() == "none" { NSSound.beep() } else { couch?.knock() }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ notification: Notification) {
        controllerDriver?.stop()
        soundEngine?.stop()
        gameView?.setRunning(false)
        couch?.setRunning(false)
    }

    private func setupMenus() {
        let mainMenu = NSMenu()
        let appItem = NSMenuItem()
        mainMenu.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(toggleFullScreen), keyEquivalent: "f")
        appMenu.addItem(withTitle: "Add Second Player", action: #selector(addSecondPlayer), keyEquivalent: "2")
        appMenu.addItem(withTitle: "Clear Saved Run", action: #selector(clearSave), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit A Little Fire", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        NSApp.mainMenu = mainMenu
    }

    @objc private func toggleFullScreen() {
        window.toggleFullScreen(nil)
    }

    @objc private func clearSave() {
        saveStore.clear()
        let alert = NSAlert()
        alert.messageText = "Saved run cleared"
        alert.informativeText = "Relaunch the prototype to start with no saved run."
        alert.runModal()
    }
}

let scriptPath: String = {
    if let idx = CommandLine.arguments.firstIndex(of: "--script"), idx + 1 < CommandLine.arguments.count {
        return CommandLine.arguments[idx + 1]
    }
    if let bundled = Bundle.main.path(forResource: "NativeGame", ofType: "js") { return bundled }
    return FileManager.default.currentDirectoryPath + "/mobile/modules/native-arcade/ios/NativeGame.js"
}()

let audioDir: URL? = {
    if let idx = CommandLine.arguments.firstIndex(of: "--audio-dir"), idx + 1 < CommandLine.arguments.count {
        return URL(fileURLWithPath: CommandLine.arguments[idx + 1], isDirectory: true)
    }
    if let bundled = Bundle.main.url(forResource: "AudioAssets", withExtension: nil) { return bundled }
    let fallback = FileManager.default.currentDirectoryPath + "/prototypes/little-fire-tv/AudioAssets"
    return FileManager.default.fileExists(atPath: fallback) ? URL(fileURLWithPath: fallback, isDirectory: true) : nil
}()

setlinebuf(stdout) // so a log sent to a file is up to date
MainActor.assumeIsolated {
    let app = NSApplication.shared
    app.setActivationPolicy(.regular)
    let delegate = PrototypeAppDelegate(scriptPath: scriptPath, audioDir: audioDir)
    app.delegate = delegate
    app.run()
}
