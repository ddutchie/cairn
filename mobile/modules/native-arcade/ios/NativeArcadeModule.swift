import ExpoModulesCore
import Metal
import os
import UIKit

/// The native Metal arcade renderer as an Expo view. The game runs in the renderer's own
/// JavaScriptCore context; React Native only hosts the view and toggles it.
public final class NativeArcadeModule: Module {
    private let audio = ArcadeAudioSession()

    public func definition() -> ModuleDefinition {
        Name("NativeArcade")

        /// Whether this device can run the renderer (Metal, and hardware ray tracing for the higher tiers).
        /// headTracking is the OS floor only: it needs compatible AirPods on top, which can
        /// connect or disconnect at any time (capabilities() is read once per launch), so a
        /// point-in-time route check here would go stale. The toggle stays available on
        /// iOS 18+ and is a no-op without a tracking-capable route.
        Function("capabilities") { () -> [String: Bool] in
            let device = MTLCreateSystemDefaultDevice()
            let rt = (device?.supportsRaytracing ?? false) && (device?.supportsRaytracingFromRender ?? false)
            let tracking: Bool
            if #available(iOS 18, *) { tracking = true } else { tracking = false }
            return ["metal": device != nil, "rayTracing": rt, "headTracking": tracking]
        }

        AsyncFunction("startAudio") { [audio] (id: Int, promise: Promise) in
            MainActor.assumeIsolated { audio.start(id, promise) }
        }.runOnQueue(.main)

        AsyncFunction("audioMessage") { [audio] (id: Int, json: String) in
            MainActor.assumeIsolated { audio.send(id, json) }
        }.runOnQueue(.main)

        AsyncFunction("stopAudio") { [audio] (id: Int) in
            MainActor.assumeIsolated { audio.stop(id) }
        }.runOnQueue(.main)

        OnDestroy { [audio] in
            Task { @MainActor in audio.stop() }
        }

        View(NativeArcadeHostView.self) {
            Events("onMessage", "onReport", "onPerf", "onError")

            Prop("boot") { (view: NativeArcadeHostView, boot: String?) in
                view.boot = boot
            }

            Prop("running") { (view: NativeArcadeHostView, running: Bool) in
                view.running = running
            }

            Prop("cap60") { (view: NativeArcadeHostView, cap60: Bool) in
                view.cap60 = cap60
            }

            AsyncFunction("command") { (view: NativeArcadeHostView, json: String) in
                MainActor.assumeIsolated {
                    view.command(json)
                }
            }.runOnQueue(.main)
        }
    }
}

/// Hosts a `NativeGameView`, created once the view is in a window and `boot` has arrived so a
/// failed start reports through `onError`. Pass `boot: ""` to run the Night 8 prototype fixture.
final class NativeArcadeHostView: ExpoView {
    let onMessage = EventDispatcher()
    let onReport = EventDispatcher()
    let onPerf = EventDispatcher()
    let onError = EventDispatcher()
    private var game: NativeGameView?
    private var failed = false
    private var pendingCommands: [String] = []

    var boot: String? {
        didSet {
            MainActor.assumeIsolated {
                if window != nil { start() }
            }
        }
    }

    var running = true {
        didSet { MainActor.assumeIsolated { game?.setRunning(running && window != nil) } }
    }

    var cap60 = false {
        didSet { MainActor.assumeIsolated { game?.setMaxRate(cap60 ? 60 : 120) } }
    }

    required init(appContext: AppContext? = nil) {
        super.init(appContext: appContext)
        clipsToBounds = true
        isMultipleTouchEnabled = true
    }

    override func willMove(toWindow newWindow: UIWindow?) {
        super.willMove(toWindow: newWindow)
        if newWindow == nil {
            MainActor.assumeIsolated {
                game?.command("{\"type\":\"pause\",\"paused\":true}")
            }
        }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        MainActor.assumeIsolated {
            if window != nil { start() }
            game?.setRunning(running && window != nil)
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        game?.frame = bounds
    }

    @MainActor func command(_ json: String) {
        if let game {
            game.command(json)
        } else {
            pendingCommands.append(json)
        }
    }

    @MainActor private func start() {
        guard game == nil, !failed, let boot else { return }
        do {
            let bootArg = boot.isEmpty ? nil : boot
            let bridgeSignposter = OSSignposter(subsystem: "dev.cairn.arcade", category: .pointsOfInterest)
            let view = try NativeGameView(resource: "NativeGame", boot: bootArg, prepareAudio: false) { [weak self] data in
                bridgeSignposter.withIntervalSignpost("onMessage") { self?.onMessage(["data": data]) }
            }
            view.frame = bounds
            view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.report = { [weak self] message in
                bridgeSignposter.withIntervalSignpost("onReport") { self?.onReport(["message": message]) }
            }
            view.perf = { [weak self] stats in
                bridgeSignposter.withIntervalSignpost("onPerf") { self?.onPerf(stats) }
            }
            addSubview(view)
            game = view
            let queued = pendingCommands
            pendingCommands.removeAll()
            for cmd in queued { view.command(cmd) }
            view.setMaxRate(cap60 ? 60 : 120)
            view.setRunning(running && window != nil)
        } catch {
            failed = true
            pendingCommands.removeAll()
            onError(["message": String(describing: error)])
        }
    }
}

/// Both WebGL and Metal use this session. A late script load or cleanup from
/// a previous game must never restart its sound or stop the current game.
@MainActor
private final class ArcadeAudioSession {
    nonisolated init() {}
    private var current: Int?
    private var engine: SoundEngine?

    func start(_ id: Int, _ promise: Promise) {
        stop()
        guard let url = NativeGameView.scriptURL("NativeGame") else {
            promise.resolve(false)
            return
        }
        current = id
        NativeGameView.makeAudioScript(url: url) { [weak self] script in
            guard let self, self.current == id, let script else {
                promise.resolve(false)
                return
            }
            let assets = url.deletingLastPathComponent().appendingPathComponent("AudioAssets")
            let mixer = SoundEngine(audioAssetsDir: assets) { method, name, done in
                script.request(method, [name]) { data in
                    done(data?.num("rate") ?? 0, data?.bytes("pcm") ?? Data())
                }
            }
            guard mixer.isRunning else {
                mixer.close()
                promise.resolve(false)
                return
            }
            self.engine = mixer
            promise.resolve(true)
        }
    }

    func send(_ id: Int, _ json: String) {
        guard id == current else { return }
        engine?.handleHostMessage(json)
    }

    func stop(_ id: Int? = nil) {
        guard id == nil || id == current else { return }
        current = nil
        engine?.close()
        engine = nil
    }
}
