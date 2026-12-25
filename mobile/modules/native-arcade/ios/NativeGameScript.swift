import Foundation
import JavaScriptCore
import os
import QuartzCore

/// A JS typed array copied out of the context: its element type and raw bytes.
struct FrameTypedArray: @unchecked Sendable {
    let type: JSTypedArrayType
    let data: Data

    var doubles: [Double] {
        data.withUnsafeBytes { raw -> [Double] in
            switch type {
            case kJSTypedArrayTypeFloat32Array: return raw.bindMemory(to: Float.self).map(Double.init)
            case kJSTypedArrayTypeFloat64Array: return Array(raw.bindMemory(to: Double.self))
            case kJSTypedArrayTypeInt32Array: return raw.bindMemory(to: Int32.self).map(Double.init)
            case kJSTypedArrayTypeUint32Array: return raw.bindMemory(to: UInt32.self).map(Double.init)
            case kJSTypedArrayTypeInt16Array: return raw.bindMemory(to: Int16.self).map(Double.init)
            case kJSTypedArrayTypeUint16Array: return raw.bindMemory(to: UInt16.self).map(Double.init)
            case kJSTypedArrayTypeInt8Array: return raw.bindMemory(to: Int8.self).map(Double.init)
            default: return raw.bindMemory(to: UInt8.self).map(Double.init)
            }
        }
    }
}

/// What `nativeGame.frame()` returned, copied into plain Swift values on the game queue so the main
/// thread can read it while the script runs the next frame.
final class FrameData: @unchecked Sendable {
    private let fields: [String: Any]
    /// How long the script's frame took in total (JS invoke + bridge convert), in ms.
    var jsMS: Double = 0
    /// How long `nativeGame.frame(...)` itself ran, in ms.
    var invokeMS: Double = 0
    /// How long `FrameData.convert(...)` took to copy the return value into Swift, in ms.
    var convertMS: Double = 0
    /// Timestamp right before dispatching delivery onto the main queue.
    var mainQueuedAt: CFTimeInterval = 0

    init(_ fields: [String: Any]) { self.fields = fields }

    func has(_ key: String) -> Bool { fields[key] != nil }
    func num(_ key: String) -> Double? { fields[key] as? Double }
    func bool(_ key: String) -> Bool { fields[key] as? Bool ?? false }
    func str(_ key: String) -> String? { fields[key] as? String }
    func bytes(_ key: String) -> Data? { (fields[key] as? FrameTypedArray)?.data }

    /// A number list, from a plain array or a typed array.
    func doubles(_ key: String) -> [Double]? {
        if let typed = fields[key] as? FrameTypedArray { return typed.doubles }
        guard let list = fields[key] as? [Any] else { return nil }
        return list.map { $0 as? Double ?? 0 }
    }

    func strings(_ key: String) -> [String]? {
        (fields[key] as? [Any])?.compactMap { $0 as? String }
    }

    /// A list of objects (terrain updates, new meshes).
    func list(_ key: String) -> [FrameData] {
        ((fields[key] as? [Any]) ?? []).compactMap { ($0 as? [String: Any]).map(FrameData.init) }
    }

    /// Copies a JSValue out of its context: numbers, bools, strings, typed arrays (bytes), arrays and
    /// objects, to `depth` levels. Null and undefined become absent keys.
    static func convert(_ ctx: JSContextRef, _ value: JSValueRef, depth: Int = 3) -> Any? {
        switch JSValueGetType(ctx, value) {
        case kJSTypeNumber: return JSValueToNumber(ctx, value, nil)
        case kJSTypeBoolean: return JSValueToBoolean(ctx, value)
        case kJSTypeString:
            guard let s = JSValueToStringCopy(ctx, value, nil) else { return nil }
            defer { JSStringRelease(s) }
            return JSStringCopyCFString(kCFAllocatorDefault, s) as String
        case kJSTypeObject:
            guard let object = JSValueToObject(ctx, value, nil) else { return nil }
            let typed = JSValueGetTypedArrayType(ctx, value, nil)
            if typed != kJSTypedArrayTypeNone && typed != kJSTypedArrayTypeArrayBuffer {
                let length = JSObjectGetTypedArrayByteLength(ctx, object, nil)
                guard length > 0, let ptr = JSObjectGetTypedArrayBytesPtr(ctx, object, nil) else {
                    return FrameTypedArray(type: typed, data: Data())
                }
                // As the view's copy(): the pointer is the array's own first byte.
                return FrameTypedArray(type: typed, data: Data(bytes: ptr, count: length))
            }
            guard depth > 0 else { return nil }
            if JSValueIsArray(ctx, value) {
                let lengthName = JSStringCreateWithUTF8CString("length")
                defer { JSStringRelease(lengthName) }
                let count = Int(JSValueToNumber(ctx, JSObjectGetProperty(ctx, object, lengthName, nil), nil))
                var out: [Any] = []
                out.reserveCapacity(count)
                for i in 0..<count {
                    let item = JSObjectGetPropertyAtIndex(ctx, object, UInt32(i), nil)
                    out.append(item.flatMap { convert(ctx, $0, depth: depth - 1) } ?? NSNull())
                }
                return out
            }
            let names = JSObjectCopyPropertyNames(ctx, object)
            defer { JSPropertyNameArrayRelease(names) }
            var out: [String: Any] = [:]
            for i in 0..<JSPropertyNameArrayGetCount(names) {
                guard let name = JSPropertyNameArrayGetNameAtIndex(names, i) else { continue }
                let key = JSStringCopyCFString(kCFAllocatorDefault, name) as String
                if let item = JSObjectGetProperty(ctx, object, name, nil), let v = convert(ctx, item, depth: depth - 1) {
                    out[key] = v
                }
            }
            return out
        default: return nil
        }
    }
}

enum NativeGameError: Error { case unavailable, script(String) }

/// One JavaScript engine with a script in it. Not thread-safe: callers keep to one queue at a time.
protocol ScriptEngine: AnyObject {
    /// How long the last `call` spent copying its result out, in ms.
    var copyMS: Double { get }
    /// Gives the script `performance.now()`.
    func installClock()
    func setGlobal(_ name: String, _ value: Bool)
    /// A global function taking one string.
    func setGlobal(_ name: String, _ body: @escaping (String) -> Void)
    func run(contentsOf url: URL) throws
    func run(source: String) throws
    /// Calls a method of `nativeGame`. Its result is copied out (see `FrameData`) when `copying`.
    func call(_ method: String, _ args: [Any], copying: Bool) throws -> Any?
    /// Copies out a property of `nativeGame`.
    func property(_ name: String) -> Any?
    /// Calls a global function with one string; nil unless it returns one.
    func callGlobal(_ name: String, _ argument: String) -> String?
}

extension ScriptEngine {
    /// Fire and forget: the script reports its own trouble.
    func tell(_ method: String, _ args: [Any] = []) { _ = try? call(method, args, copying: false) }
}

/// What new games run in. An app that ships another engine sets this before it makes a view.
enum ScriptEngines {
    nonisolated(unsafe) static var make: () -> ScriptEngine? = { SystemScriptEngine() }
}

/// JavaScriptCore, which every Apple system has. Apps get it without the JIT.
final class SystemScriptEngine: ScriptEngine {
    private let context: JSContext
    private lazy var game: JSValue? = context.objectForKeyedSubscript("nativeGame").flatMap { $0.isUndefined ? nil : $0 }
    private(set) var copyMS = 0.0

    init?() {
        guard let context = JSContext() else { return nil }
        self.context = context
    }

    func installClock() {
        let now: @convention(block) () -> Double = { CACurrentMediaTime() * 1000 }
        context.setObject(now, forKeyedSubscript: "nativeClockMS" as NSString)
        context.evaluateScript("globalThis.performance = { now: nativeClockMS }")
    }

    func setGlobal(_ name: String, _ value: Bool) { context.setObject(value, forKeyedSubscript: name as NSString) }

    func setGlobal(_ name: String, _ body: @escaping (String) -> Void) {
        let block: @convention(block) (String) -> Void = body
        context.setObject(block, forKeyedSubscript: name as NSString)
    }

    func run(contentsOf url: URL) throws {
        context.evaluateScript(try String(contentsOf: url, encoding: .utf8), withSourceURL: url)
        try check()
    }

    func run(source: String) throws {
        context.evaluateScript(source)
        try check()
    }

    private func check() throws {
        guard let exception = context.exception else { return }
        context.exception = nil
        throw NativeGameError.script(exception.toString())
    }

    func call(_ method: String, _ args: [Any], copying: Bool) throws -> Any? {
        copyMS = 0
        context.exception = nil
        let value = game?.invokeMethod(method, withArguments: args)
        try check()
        guard copying, let value else { return nil }
        let start = CACurrentMediaTime()
        defer { copyMS = (CACurrentMediaTime() - start) * 1000 }
        return FrameData.convert(context.jsGlobalContextRef, value.jsValueRef)
    }

    func property(_ name: String) -> Any? {
        guard let value = game?.objectForKeyedSubscript(name) else { return nil }
        return FrameData.convert(context.jsGlobalContextRef, value.jsValueRef)
    }

    func callGlobal(_ name: String, _ argument: String) -> String? {
        context.exception = nil
        let reply = context.objectForKeyedSubscript(name)?.call(withArguments: [argument])
        return context.exception == nil && reply?.isString == true ? reply?.toString() : nil
    }
}

/// Runs the game script on its own serial queue, off the main thread. After `start()`, every call
/// into the context goes through here, in order.
final class NativeGameScript: @unchecked Sendable {
    private static let signposter = OSSignposter(subsystem: "dev.cairn.arcade", category: .pointsOfInterest)
    private let queue: DispatchQueue
    private let engine: ScriptEngine
    private let lock = NSLock()
    private var status = "synchronous"
    private var framesSinceStatus = 0
    /// Per report window: time each queue job ran and waited to start, by kind (`--perf-log` etc.).
    /// A frame that waits behind a slow audio render or terrain reply misses its refresh without
    /// any of it showing in the frame's own JS time.
    private struct JobStat { var count = 0; var total = 0.0; var max = 0.0; var maxName = "" }
    private var jobs: [String: JobStat] = [:]
    private var frameWaitMax = 0.0
    private var frameWaits: [Double] = []

    private func timed(_ kind: String, _ name: String, queued: CFTimeInterval, _ body: () -> Void) {
        let start = CACurrentMediaTime()
        body()
        let ms = (CACurrentMediaTime() - start) * 1000
        let wait = (start - queued) * 1000
        lock.withLock {
            var stat = jobs[kind] ?? JobStat()
            stat.count += 1
            stat.total += ms
            if ms > stat.max { stat.max = ms; stat.maxName = name }
            jobs[kind] = stat
            if kind == "frame" {
                frameWaits.append(wait)
                frameWaitMax = max(frameWaitMax, wait)
            }
        }
    }

    /// The queue's jobs since the last call, one line, and resets the window.
    func drainQueueReport() -> String {
        lock.withLock {
            let waits = frameWaits.sorted()
            let p95 = waits.isEmpty ? 0 : waits[min(waits.count - 1, Int(Double(waits.count) * 0.95))]
            var parts = [String(format: "Script queue: frame wait p95 %.2f max %.2f ms", p95, frameWaitMax)]
            for (kind, stat) in jobs.sorted(by: { $0.value.max > $1.value.max }) {
                parts.append(String(format: "%@ %d× total %.1f max %.2f ms (%@)", kind, stat.count, stat.total, stat.max, stat.maxName))
            }
            jobs.removeAll(keepingCapacity: true)
            frameWaits.removeAll(keepingCapacity: true)
            frameWaitMax = 0
            return parts.joined(separator: " · ")
        }
    }

    init(engine: ScriptEngine, label: String = "cairn.game", qos: DispatchQoS = .userInteractive) {
        self.engine = engine
        self.queue = DispatchQueue(label: label, qos: qos)
    }

    /// The terrain worker's state, as of the last few frames.
    var terrainStatus: String { lock.withLock { status } }

    func call(_ method: String, _ args: [Any] = []) {
        nonisolated(unsafe) let args = args
        let queued = CACurrentMediaTime()
        queue.async { [self] in
            let state = Self.signposter.beginInterval("script.call", "\(method, privacy: .public)")
            defer { Self.signposter.endInterval("script.call", state) }
            timed("call", method, queued: queued) {
                autoreleasepool { engine.tell(method, args) }
            }
        }
    }

    /// Invokes a JS method on the game queue and hands its copied `FrameData` back on the main thread.
    func request(_ method: String, _ args: [Any] = [], done: @escaping @MainActor @Sendable (FrameData?) -> Void) {
        nonisolated(unsafe) let args = args
        let queued = CACurrentMediaTime()
        let label = args.first.map { "\(method) \($0)" } ?? method
        queue.async { [self] in
            let state = Self.signposter.beginInterval("script.request", "\(label, privacy: .public)")
            var result: FrameData?
            timed("request", label, queued: queued) { autoreleasepool {
                if let fields = (try? engine.call(method, args, copying: true)) as? [String: Any] { result = FrameData(fields) }
            } }
            Self.signposter.endInterval("script.request", state)
            let ready = result
            DispatchQueue.main.async { done(ready) }
        }
    }

    /// Runs one frame and hands the copied result (or the script's exception) to the main thread.
    func frame(_ args: [Any], done: @escaping @MainActor @Sendable (FrameData?, String?) -> Void) {
        nonisolated(unsafe) let args = args
        let queued = CACurrentMediaTime()
        queue.async { [self] in
            let frameState = Self.signposter.beginInterval("script.frame")
            var result: FrameData?
            var failure: String?
            timed("frame", "frame", queued: queued) { autoreleasepool {
                let start = CACurrentMediaTime()
                do {
                    if let fields = try engine.call("frame", args, copying: true) as? [String: Any] {
                        let data = FrameData(fields)
                        data.jsMS = (CACurrentMediaTime() - start) * 1000
                        data.convertMS = engine.copyMS
                        data.invokeMS = data.jsMS - data.convertMS
                        result = data
                    }
                } catch NativeGameError.script(let message) {
                    failure = message
                } catch {
                    failure = error.localizedDescription
                }
                framesSinceStatus += 1
                if framesSinceStatus >= 30 {
                    framesSinceStatus = 0
                    let s = (try? engine.call("terrainStatus", [], copying: true)) as? String ?? "synchronous"
                    lock.withLock { status = s }
                }
            } }
            Self.signposter.endInterval("script.frame", frameState)
            result?.mainQueuedAt = CACurrentMediaTime()
            let ready = result
            let error = failure
            DispatchQueue.main.async { done(ready, error) }
        }
    }
}
