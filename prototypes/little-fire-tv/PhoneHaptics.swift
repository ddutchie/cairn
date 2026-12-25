#if os(iOS)
import UIKit

/// Plays the game's `feedback` messages on the phone itself. The game checks its own VIBRATION setting before it sends any.
@MainActor
final class PhoneHaptics {
    /// Whether the app is in front. Pulses still to come are dropped when it is not.
    var active = true

    private let impacts: [String: UIImpactFeedbackGenerator] = [
        "impact": .init(style: .light), "impactMedium": .init(style: .medium), "impactHeavy": .init(style: .heavy),
        "rigid": .init(style: .rigid), "soft": .init(style: .soft)
    ]
    private let notifications = UINotificationFeedbackGenerator()
    private let selections = UISelectionFeedbackGenerator()
    /// Counts feedback messages: a new one cuts off the last one's later pulses.
    private var count = 0
    private static let watched = ProcessInfo.processInfo.arguments.contains("--audio-watch")

    private struct Feedback: Decodable {
        struct Pulse: Decodable { let style: String; let delayMs: Double }
        let pulses: [Pulse]
    }

    func play(_ kind: String) {
        switch kind {
        case "success": notifications.notificationOccurred(.success)
        case "warning": notifications.notificationOccurred(.warning)
        case "error": notifications.notificationOccurred(.error)
        case "selection": selections.selectionChanged()
        default: (impacts[kind] ?? impacts["impact"])?.impactOccurred()
        }
    }

    /// True when the message was one of these.
    func handle(_ json: String) -> Bool {
        guard json.hasPrefix("{\"type\":\"feedback\"") else { return false }
        guard active, let feedback = try? JSONDecoder().decode(Feedback.self, from: Data(json.utf8)) else { return true }
        if Self.watched { print("[AudioWatch] vibration:", feedback.pulses.map(\.style).joined(separator: ", ")) }
        count += 1
        let mine = count
        for pulse in feedback.pulses {
            if pulse.delayMs <= 0 { play(pulse.style); continue }
            DispatchQueue.main.asyncAfter(deadline: .now() + pulse.delayMs / 1000) { [weak self] in
                guard let self, self.count == mine, self.active else { return }
                self.play(pulse.style)
            }
        }
        return true
    }
}
#endif
