// Copied into the app target by plugins/withAppIntents.js at prebuild. iOS reads App
// Intents and App Shortcuts from the app target's own metadata, so they can't live in
// a module pod (a static library), where they would compile but never appear.

import AppIntents
import Foundation

/// Must match VoiceSessionModule.swift, which takes the request for the JS side.
private let startRequestKey = "cairn.voice.startRequestedAt"
private let startRequestNotification = Notification.Name("CairnVoiceStartRequested")

/// "Talk to Cairn": opens Cairn and starts a voice conversation in Chat. Assign it to the
/// Action button (Settings > Action Button > Shortcut > Cairn), or run it from Siri,
/// Spotlight or the Shortcuts app.
struct TalkToCairnIntent: AppIntent {
  // Stored literals, as Apple's examples write them: Xcode reads these at build time to
  // list the intent, so they stay plain constants. (The app target builds in Swift 5 mode.)
  static var title: LocalizedStringResource = "Talk to Cairn"
  static var description = IntentDescription("Opens Cairn and starts a voice conversation in Chat.")
  // The microphone and the audio session need Cairn in the foreground to start.
  static var openAppWhenRun: Bool = true

  @MainActor
  func perform() async throws -> some IntentResult {
    // A cold launch has no JS yet: the stamp waits for Chat to take it. A running app
    // also hears the notification, in case it is already in the foreground.
    UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: startRequestKey)
    NotificationCenter.default.post(name: startRequestNotification, object: nil)
    return .result()
  }
}

struct CairnAppShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: TalkToCairnIntent(),
      phrases: [
        "Talk to \(.applicationName)",
        "Start a voice conversation in \(.applicationName)",
      ],
      shortTitle: "Talk to Cairn",
      systemImageName: "waveform"
    )
  }
}
