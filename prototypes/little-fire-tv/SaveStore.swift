import Foundation

/// Minimal local JSON save & best-score store for the standalone prototype.
/// macOS: `~/Library/Application Support/ALittleFirePrototype/save.json`. tvOS keeps it in
/// `UserDefaults`: an Apple TV app's files can be purged while it isn't running.
final class SaveStore {
    private let url: URL
    private static let defaultsKey = "ALittleFirePrototype.save.v1"
    private(set) var best: Int = 0
    private(set) var save: Any?
    private(set) var fx: [String: Any]?

    init() {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSTemporaryDirectory())
        let dir = base.appendingPathComponent("ALittleFirePrototype", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.url = dir.appendingPathComponent("save.json")
        load()
    }

    private func load() {
        #if os(tvOS)
        // A save from an older build lived in a file; read it once if the defaults are empty.
        let stored = UserDefaults.standard.data(forKey: Self.defaultsKey) ?? (try? Data(contentsOf: url))
        #else
        let stored = try? Data(contentsOf: url)
        #endif
        guard let data = stored,
              let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        self.best = dict["best"] as? Int ?? 0
        self.save = dict["save"]
        if var fxDict = dict["fx"] as? [String: Any] {
            // Never carry diagnostic pass toggles across launches.
            fxDict.removeValue(forKey: "passesOff")
            fxDict.removeValue(forKey: "passView")
            fxDict.removeValue(forKey: "inset")
            self.fx = fxDict
        }
    }

    private func persist() {
        var dict: [String: Any] = ["best": best]
        if let save { dict["save"] = save }
        if let fx { dict["fx"] = fx }
        let data: Data
        do {
            data = try JSONSerialization.data(withJSONObject: dict)
        } catch {
            print("[SaveStore] could not encode the save: \(error)")
            return
        }
        #if os(tvOS)
        UserDefaults.standard.set(data, forKey: Self.defaultsKey)
        #else
        do {
            try data.write(to: url, options: .atomic)
        } catch {
            print("[SaveStore] could not write \(url.path): \(error)")
        }
        #endif
    }

    func handleHostMessage(_ json: String) {
        guard let data = json.data(using: .utf8),
              let msg = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = msg["type"] as? String else { return }
        if type == "save" {
            self.save = msg["save"] is NSNull ? nil : msg["save"]
            persist()
        } else if type == "fx", var fxDict = msg["fx"] as? [String: Any] {
            fxDict.removeValue(forKey: "passesOff")
            fxDict.removeValue(forKey: "passView")
            fxDict.removeValue(forKey: "inset")
            self.fx = fxDict
            persist()
        } else if type == "score", let score = msg["score"] as? Int, score > best {
            self.best = score
            persist()
        } else if type == "over", let score = msg["score"] as? Int {
            if score > best { self.best = score }
            self.save = nil
            persist()
        }
    }

    func clear() {
        self.save = nil
        persist()
    }
}
