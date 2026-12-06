import Foundation

/// Minimal local JSON save & best-score store for the standalone prototype.
/// Stores in `~/Library/Application Support/ALittleFirePrototype/save.json`.
final class SaveStore {
    private let url: URL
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
        guard let data = try? Data(contentsOf: url),
              let dict = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        self.best = dict["best"] as? Int ?? 0
        self.save = dict["save"]
        self.fx = dict["fx"] as? [String: Any]
    }

    private func persist() {
        var dict: [String: Any] = ["best": best]
        if let save { dict["save"] = save }
        if let fx { dict["fx"] = fx }
        guard let data = try? JSONSerialization.data(withJSONObject: dict) else { return }
        try? data.write(to: url, options: .atomic)
    }

    func handleHostMessage(_ json: String) {
        guard let data = json.data(using: .utf8),
              let msg = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = msg["type"] as? String else { return }
        if type == "save" {
            self.save = msg["save"] is NSNull ? nil : msg["save"]
            persist()
        } else if type == "fx", let fxDict = msg["fx"] as? [String: Any] {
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
