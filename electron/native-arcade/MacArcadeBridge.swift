import AppKit
import Foundation
import Metal

public typealias CairnArcadeCallback = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>?) -> Void

@MainActor
private final class ArcadeInstance {
    let view: NativeGameView
    let parent: NSView
    let ctx: UnsafeMutableRawPointer?
    let onMessage: CairnArcadeCallback?
    let onPerf: CairnArcadeCallback?
    let onError: CairnArcadeCallback?
    var destroyed = false

    init(
        view: NativeGameView,
        parent: NSView,
        ctx: UnsafeMutableRawPointer?,
        onMessage: CairnArcadeCallback?,
        onPerf: CairnArcadeCallback?,
        onError: CairnArcadeCallback?
    ) {
        self.view = view
        self.parent = parent
        self.ctx = ctx
        self.onMessage = onMessage
        self.onPerf = onPerf
        self.onError = onError
    }

    func emitMessage(_ json: String) {
        guard !destroyed, let cb = onMessage else { return }
        json.withCString { cb(ctx, $0) }
    }

    func emitPerf(_ dict: [String: Any]) {
        guard !destroyed, let cb = onPerf else { return }
        guard let data = try? JSONSerialization.data(withJSONObject: dict),
              let json = String(data: data, encoding: .utf8) else { return }
        json.withCString { cb(ctx, $0) }
    }

    func applyFrame(x: Double, y: Double, w: Double, h: Double, visible: Bool) {
        guard !destroyed else { return }
        let width = max(0, w)
        let height = max(0, h)
        let convertedY = parent.isFlipped ? y : (parent.bounds.height - y - height)
        view.frame = NSRect(x: x, y: convertedY, width: width, height: height)
        view.isHidden = !visible || width < 1 || height < 1
        view.needsLayout = true
        view.layoutSubtreeIfNeeded()
    }
}

@MainActor
private var instances: [UInt: ArcadeInstance] = [:]
@MainActor
private var nextHandle: UInt = 1

private func onMain<T: Sendable>(_ body: @MainActor () -> T) -> T {
    if Thread.isMainThread {
        return MainActor.assumeIsolated(body)
    }
    return DispatchQueue.main.sync {
        MainActor.assumeIsolated(body)
    }
}

@_cdecl("cairn_arcade_capabilities")
public func cairn_arcade_capabilities() -> Int32 {
    guard let device = MTLCreateSystemDefaultDevice() else { return 0 }
    var flags: Int32 = 1 // bit 0: metal available
    if device.supportsRaytracing && device.supportsRaytracingFromRender {
        flags |= 2 // bit 1: hardware RT from render
    }
    return flags
}

@_cdecl("cairn_arcade_create")
public func cairn_arcade_create(
    _ parentPtr: UnsafeMutableRawPointer?,
    _ scriptPathPtr: UnsafePointer<CChar>?,
    _ bootJsonPtr: UnsafePointer<CChar>?,
    _ x: Double,
    _ y: Double,
    _ w: Double,
    _ h: Double,
    _ cap60: Int32,
    _ cbCtx: UnsafeMutableRawPointer?,
    _ onMessage: CairnArcadeCallback?,
    _ onPerf: CairnArcadeCallback?,
    _ onError: CairnArcadeCallback?,
    _ errBuf: UnsafeMutablePointer<CChar>?,
    _ errBufLen: Int
) -> UInt {
    guard let parentPtr, let scriptPathPtr else {
        writeError("Missing parent view or script path", to: errBuf, maxLen: errBufLen)
        return 0
    }
    let scriptPath = String(cString: scriptPathPtr)
    let bootJson = bootJsonPtr.map { String(cString: $0) }
    // Capture raw addresses as UInt so the closure is Sendable across the main-thread hop.
    let parentAddr = UInt(bitPattern: parentPtr)
    let ctxAddr = cbCtx.map { UInt(bitPattern: $0) } ?? 0
    let errAddr = errBuf.map { UInt(bitPattern: $0) } ?? 0

    return onMain {
        let parent = Unmanaged<NSView>.fromOpaque(UnsafeRawPointer(bitPattern: parentAddr)!).takeUnretainedValue()
        let rawCtx = ctxAddr != 0 ? UnsafeMutableRawPointer(bitPattern: ctxAddr) : nil
        let rawErr = errAddr != 0 ? UnsafeMutablePointer<CChar>(bitPattern: errAddr) : nil
        let scriptURL = URL(fileURLWithPath: scriptPath)

        // Weak: instance → view → JSContext → post block → this closure would
        // otherwise keep every destroyed game (and its GPU memory) alive.
        weak var pendingInstance: ArcadeInstance?
        do {
            let view = try NativeGameView(
                resource: "NativeGame",
                scriptURL: scriptURL,
                boot: bootJson,
                post: { json in
                    pendingInstance?.emitMessage(json)
                }
            )
            let instance = ArcadeInstance(
                view: view,
                parent: parent,
                ctx: rawCtx,
                onMessage: onMessage,
                onPerf: onPerf,
                onError: onError
            )
            pendingInstance = instance
            view.perf = { [weak instance] dict in
                instance?.emitPerf(dict)
            }
            view.setMaxRate(cap60 != 0 ? 60 : 120)
            view.autoresizingMask = []
            parent.addSubview(view)
            instance.applyFrame(x: x, y: y, w: w, h: h, visible: true)
            view.setRunning(true)

            let handle = nextHandle
            nextHandle += 1
            instances[handle] = instance
            return handle
        } catch {
            writeError("\(error)", to: rawErr, maxLen: errBufLen)
            return 0
        }
    }
}

@_cdecl("cairn_arcade_set_frame")
public func cairn_arcade_set_frame(_ handle: UInt, _ x: Double, _ y: Double, _ w: Double, _ h: Double, _ visible: Int32) {
    onMain {
        instances[handle]?.applyFrame(x: x, y: y, w: w, h: h, visible: visible != 0)
    }
}

@_cdecl("cairn_arcade_set_running")
public func cairn_arcade_set_running(_ handle: UInt, _ running: Int32) {
    onMain {
        instances[handle]?.view.setRunning(running != 0)
    }
}

@_cdecl("cairn_arcade_set_cap60")
public func cairn_arcade_set_cap60(_ handle: UInt, _ cap60: Int32) {
    onMain {
        instances[handle]?.view.setMaxRate(cap60 != 0 ? 60 : 120)
    }
}

@_cdecl("cairn_arcade_command")
public func cairn_arcade_command(_ handle: UInt, _ jsonPtr: UnsafePointer<CChar>?) {
    guard let jsonPtr else { return }
    let json = String(cString: jsonPtr)
    onMain {
        instances[handle]?.view.command(json)
    }
}

@_cdecl("cairn_arcade_key")
public func cairn_arcade_key(_ handle: UInt, _ codePtr: UnsafePointer<CChar>?, _ down: Int32) {
    guard let codePtr else { return }
    let code = String(cString: codePtr)
    onMain {
        instances[handle]?.view.sendKey(code, down: down != 0)
    }
}

@_cdecl("cairn_arcade_destroy")
public func cairn_arcade_destroy(_ handle: UInt) {
    onMain {
        guard let instance = instances.removeValue(forKey: handle) else { return }
        instance.destroyed = true
        instance.view.setRunning(false)
        instance.view.perf = nil
        instance.view.removeFromSuperview()
    }
}

private func writeError(_ message: String, to buf: UnsafeMutablePointer<CChar>?, maxLen: Int) {
    guard let buf, maxLen > 1 else { return }
    message.withCString { src in
        let len = min(strlen(src), maxLen - 1)
        memcpy(buf, src, len)
        buf[len] = 0
    }
}
