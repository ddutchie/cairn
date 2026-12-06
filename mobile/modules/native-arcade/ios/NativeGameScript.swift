import Foundation
import JavaScriptCore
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
    /// How long the script's frame took, in ms.
    var jsMS: Double = 0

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

/// Runs the game script on its own serial queue, off the main thread. After `start()`, every call
/// into the context goes through here, in order.
final class NativeGameScript: @unchecked Sendable {
    private let queue = DispatchQueue(label: "cairn.game", qos: .userInteractive)
    private let context: JSContext
    private let game: JSValue
    private let lock = NSLock()
    private var status = "synchronous"
    private var framesSinceStatus = 0

    init(context: JSContext, game: JSValue) {
        self.context = context
        self.game = game
    }

    /// The terrain worker's state, as of the last few frames.
    var terrainStatus: String { lock.withLock { status } }

    func call(_ method: String, _ args: [Any] = []) {
        nonisolated(unsafe) let args = args
        queue.async { [self] in
            autoreleasepool { _ = game.invokeMethod(method, withArguments: args) }
        }
    }

    /// Invokes a JS method on the game queue and hands its copied `FrameData` back on the main thread.
    func request(_ method: String, _ args: [Any] = [], done: @escaping @MainActor @Sendable (FrameData?) -> Void) {
        nonisolated(unsafe) let args = args
        queue.async { [self] in
            var result: FrameData?
            autoreleasepool {
                context.exception = nil
                if let value = game.invokeMethod(method, withArguments: args),
                   !value.isNull, !value.isUndefined,
                   let fields = FrameData.convert(context.jsGlobalContextRef, value.jsValueRef) as? [String: Any] {
                    result = FrameData(fields)
                }
            }
            let ready = result
            DispatchQueue.main.async { done(ready) }
        }
    }

    /// Runs one frame and hands the copied result (or the script's exception) to the main thread.
    func frame(_ args: [Any], done: @escaping @MainActor @Sendable (FrameData?, String?) -> Void) {
        nonisolated(unsafe) let args = args
        queue.async { [self] in
            var result: FrameData?
            var failure: String?
            autoreleasepool {
                let start = CACurrentMediaTime()
                context.exception = nil
                let value = game.invokeMethod("frame", withArguments: args)
                if let exc = context.exception {
                    failure = exc.toString()
                } else if let value, !value.isNull, !value.isUndefined,
                          let fields = FrameData.convert(context.jsGlobalContextRef, value.jsValueRef) as? [String: Any] {
                    result = FrameData(fields)
                    result?.jsMS = (CACurrentMediaTime() - start) * 1000
                }
                framesSinceStatus += 1
                if framesSinceStatus >= 30 {
                    framesSinceStatus = 0
                    let s = game.invokeMethod("terrainStatus", withArguments: [])?.toString() ?? "synchronous"
                    lock.withLock { status = s }
                }
            }
            let ready = result
            let error = failure
            DispatchQueue.main.async { done(ready, error) }
        }
    }
}
