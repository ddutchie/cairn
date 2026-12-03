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
            return ["metal": device != nil, "rayTracing": device?.supportsRaytracing ?? false]
        }

        View(NativeArcadeHostView.self) {
            Events("onReport", "onError")

            Prop("running") { (view: NativeArcadeHostView, running: Bool) in
                view.running = running
            }
        }
    }
}

/// Hosts a `NativeGameView`, created on first layout so a failed start reports through `onError`.
final class NativeArcadeHostView: ExpoView {
    let onReport = EventDispatcher()
    let onError = EventDispatcher()
    private var game: NativeGameView?
    private var failed = false

    var running = true {
        didSet { MainActor.assumeIsolated { game?.setRunning(running && window != nil) } }
    }

    required init(appContext: AppContext? = nil) {
        super.init(appContext: appContext)
        clipsToBounds = true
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

    @MainActor private func start() {
        guard game == nil, !failed else { return }
        do {
            let view = try NativeGameView(resource: "NativeGame")
            view.frame = bounds
            view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.report = { [weak self] message in self?.onReport(["message": message]) }
            addSubview(view)
            game = view
        } catch {
            failed = true
            onError(["message": String(describing: error)])
        }
    }
}
