import ExpoModulesCore
import Metal
import UIKit

/// The native Metal arcade renderer as an Expo view. The game runs in the renderer's own
/// JavaScriptCore context; React Native only hosts the view and toggles it.
public final class NativeArcadeModule: Module {
    public func definition() -> ModuleDefinition {
        Name("NativeArcade")

        /// Whether this device can run the renderer (Metal, and hardware ray tracing for the higher tiers).
        Function("capabilities") { () -> [String: Bool] in
            let device = MTLCreateSystemDefaultDevice()
            let rt = (device?.supportsRaytracing ?? false) && (device?.supportsRaytracingFromRender ?? false)
            return ["metal": device != nil, "rayTracing": rt]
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
            let view = try NativeGameView(resource: "NativeGame", boot: bootArg) { [weak self] data in
                self?.onMessage(["data": data])
            }
            view.frame = bounds
            view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.report = { [weak self] message in self?.onReport(["message": message]) }
            view.perf = { [weak self] stats in self?.onPerf(stats) }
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
