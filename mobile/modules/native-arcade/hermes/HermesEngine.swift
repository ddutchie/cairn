import Foundation
import JavaScriptCore

/// Hermes in place of JavaScriptCore. iOS and tvOS let no app compile JavaScript to machine code, and of
/// the two engines' interpreters Hermes is the faster (docs/arcade-performance.md). On a Mac, where
/// JavaScriptCore does compile, it is far slower. It runs `NativeGame.hbc`, the bytecode the build makes
/// from NativeGame.js.
final class HermesEngine: ScriptEngine {
    /// Runs new games in Hermes. `--engine jsc` keeps the system's engine, to compare them.
    static func use() {
        let args = ProcessInfo.processInfo.arguments
        if zip(args, args.dropFirst()).contains(where: { $0 == ("--engine", "jsc") }) { return }
        ScriptEngines.make = { HermesEngine() }
    }

    private static let types: [String: JSTypedArrayType] = [
        "Float32Array": kJSTypedArrayTypeFloat32Array, "Float64Array": kJSTypedArrayTypeFloat64Array,
        "Int32Array": kJSTypedArrayTypeInt32Array, "Uint32Array": kJSTypedArrayTypeUint32Array,
        "Int16Array": kJSTypedArrayTypeInt16Array, "Uint16Array": kJSTypedArrayTypeUint16Array,
        "Int8Array": kJSTypedArrayTypeInt8Array,
    ]
    private let runtime = HermesRuntime(arrays: { type, bytes in
        FrameTypedArray(type: HermesEngine.types[type] ?? kJSTypedArrayTypeUint8Array, data: bytes)
    })

    var copyMS: Double { runtime.copyMS }
    func installClock() { runtime.installClock() }
    func setGlobal(_ name: String, _ value: Bool) { runtime.setGlobal(name, flag: value) }
    func setGlobal(_ name: String, _ body: @escaping (String) -> Void) { runtime.setGlobal(name, body: body) }

    func run(contentsOf url: URL) throws {
        let bytecode = url.deletingPathExtension().appendingPathExtension("hbc")
        let data = try (try? Data(contentsOf: bytecode, options: .alwaysMapped)) ?? Data(contentsOf: url)
        try reporting { try runtime.run(data, name: url.lastPathComponent) }
    }

    func run(source: String) throws { try reporting { try runtime.run(Data(source.utf8), name: "source") } }

    func call(_ method: String, _ args: [Any], copying: Bool) throws -> Any? {
        var result: AnyObject?
        try reporting { try runtime.call(method, args: args, copying: copying, result: &result) }
        return result
    }

    func property(_ name: String) -> Any? { runtime.property(name) }
    func callGlobal(_ name: String, _ argument: String) -> String? { runtime.callGlobal(name, argument: argument) }

    private func reporting(_ body: () throws -> Void) throws {
        do { try body() } catch { throw NativeGameError.script(error.localizedDescription) }
    }
}
