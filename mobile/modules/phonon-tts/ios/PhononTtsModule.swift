import ExpoModulesCore
import PhononTTS

/// Cairn's natural voice on iPhone: Phonon, on the Neural Engine.
///
/// JS downloads the model archive; this unpacks it, loads it and turns a sentence
/// into mono float32 PCM at 24 kHz, which the voice session plays.
public class PhononTtsModule: Module {
  private let engine = PhononEngine()

  public func definition() -> ModuleDefinition {
    Name("PhononTts")

    AsyncFunction("install") { (zipPath: String, sha256: String, directory: String) in
      try PhononArchive.install(
        zip: URL(fileURLWithPath: zipPath),
        sha256: sha256,
        to: URL(fileURLWithPath: directory, isDirectory: true)
      )
    }

    AsyncFunction("load") { (directory: String, promise: Promise) in
      Task(priority: .userInitiated) {
        do {
          try await self.engine.load(URL(fileURLWithPath: directory, isDirectory: true))
          promise.resolve(nil)
        } catch {
          promise.reject("ERR_PHONON_LOAD", "Couldn't load the natural voice: \(error)")
        }
      }
    }

    AsyncFunction("unload") { (promise: Promise) in
      Task {
        await self.engine.unload()
        promise.resolve(nil)
      }
    }

    AsyncFunction("synthesize") { (text: String, voice: String, promise: Promise) in
      // User-initiated: someone is waiting to hear this, possibly with the app in the background.
      Task(priority: .userInitiated) {
        do {
          promise.resolve(try await self.engine.synthesize(text, voice: voice))
        } catch {
          promise.reject("ERR_PHONON_RUN", "The natural voice failed: \(error)")
        }
      }
    }
  }
}

private actor PhononEngine {
  private var tts: Phonon?
  /// The voice the model has been set to. Unknown until the first sentence sets one.
  private var voice: String?
  /// Bumped by unload, so a load that finishes afterwards doesn't bring the model back.
  private var generation = 0

  func load(_ directory: URL) async throws {
    if tts != nil { return }
    let asked = generation
    let loaded = try await Phonon.load(models: directory, language: .english)
    guard asked == generation else { return }
    tts = loaded
    voice = nil
  }

  func unload() {
    generation += 1
    tts = nil
    voice = nil
  }

  func synthesize(_ text: String, voice wanted: String) async throws -> Data {
    guard let tts else { throw PhononError(description: "The natural voice isn't loaded.") }
    if wanted != voice, tts.voices.contains(wanted) {
      try await tts.setVoice(wanted)
      // An unload and a new load can run during that wait; the new model hasn't been set.
      if self.tts === tts { voice = wanted }
    }
    let samples = try await tts.synthesize(text)
    return samples.withUnsafeBufferPointer { Data(buffer: $0) }
  }
}
