import Foundation
import JavaScriptCore
import QuartzCore

enum NativeSimulationProbe {
    static func run() -> String {
        guard let url = Bundle.main.url(forResource: "NativeSimulation", withExtension: "js"),
              let script = try? String(contentsOf: url, encoding: .utf8),
              let context = JSContext() else { return "Could not load native simulation probe" }
        var failure: String?
        context.exceptionHandler = { _, exception in failure = exception?.toString() ?? "JavaScriptCore exception" }
        let clock: @convention(block) () -> Double = { CACurrentMediaTime() * 1000 }
        context.setObject(clock, forKeyedSubscript: "nativeClockMS" as NSString)
        context.evaluateScript(script, withSourceURL: url)
        guard failure == nil,
              let result = context.objectForKeyedSubscript("runNativeSimulation")?.call(withArguments: [])?.toDictionary(),
              failure == nil else {
            return failure ?? "Native simulation returned no result"
        }
        func ms(_ key: String) -> String {
            (result[key] as? Double)?.formatted(.number.precision(.fractionLength(2))) ?? "—"
        }
        return """
        JavaScriptCore · \(result["steps"] ?? 0) steps
        Day \(result["day"] ?? 0) · \(result["phase"] ?? "—") · peak \(result["enemyPeak"] ?? 0) enemies
        P50 \(ms("p50")) · P95 \(ms("p95")) · P99 \(ms("p99")) · max \(ms("max")) ms
        """
    }
}
