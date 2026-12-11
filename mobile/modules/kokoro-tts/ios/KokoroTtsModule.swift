import CryptoKit
import ExpoModulesCore

/// Cairn's natural voice on iPhone: Kokoro on ONNX Runtime, the same model file
/// the desktop runs.
///
/// JS does the text side with the shared code (English phonemes, Kokoro's token
/// ids, the voice's style vector) and hands this module token ids, a 256-value
/// style vector and a speed. This runs the model and returns mono float32 PCM at
/// 24 kHz as bytes. It also checks the SHA-256 of what the app downloaded, which
/// would be slow and memory-hungry to do in JS for a 90 MB file.
public class KokoroTtsModule: Module {
  private var model: KokoroOrt?
  /// Mirrors whether `model` is set, readable from the JS thread without waiting behind a run.
  private var loaded = false
  private let loadedLock = NSLock()

  /// Bumped by each unload. A load that started before the latest unload is stale: it
  /// must not install its model, or a voice the user ended would stay loaded.
  private var generation = 0

  private func setLoaded(_ value: Bool) {
    loadedLock.lock()
    loaded = value
    loadedLock.unlock()
  }

  private func currentGeneration() -> Int {
    loadedLock.lock()
    defer { loadedLock.unlock() }
    return generation
  }
  // User-initiated: someone is waiting to hear this. At the default priority iOS lets the
  // work fall behind once the app is in the background, and the voice breaks up.
  private let queue = DispatchQueue(label: "cairn.kokoro-tts", qos: .userInitiated)

  public func definition() -> ModuleDefinition {
    Name("KokoroTts")

    AsyncFunction("load") { (path: String, promise: Promise) in
      let gen = self.currentGeneration()
      self.queue.async {
        do {
          let model = try KokoroOrt(modelPath: path)
          guard self.currentGeneration() == gen else {
            promise.reject("ERR_KOKORO_UNLOADED", "The natural voice was turned off while it loaded.")
            return
          }
          self.model = model
          self.setLoaded(true)
          promise.resolve(nil)
        } catch {
          promise.reject("ERR_KOKORO_LOAD", "Couldn't load the natural voice: \(error.localizedDescription)")
        }
      }
    }

    Function("isLoaded") { () -> Bool in
      self.loadedLock.lock()
      defer { self.loadedLock.unlock() }
      return self.loaded
    }

    Function("unload") {
      self.loadedLock.lock()
      self.generation += 1
      let gen = self.generation
      self.loaded = false
      self.loadedLock.unlock()
      self.queue.async {
        // A load that started after this unload has its own model: leave it alone.
        guard self.currentGeneration() == gen else { return }
        self.model = nil
        self.setLoaded(false)
      }
    }

    /// Run one chunk. `ids` already carries Kokoro's start and end padding tokens.
    AsyncFunction("synthesize") { (ids: Int32Array, style: Float32Array, speed: Double, promise: Promise) in
      // Copied here: the JS arrays can't be read once we leave this thread.
      let idValues = UnsafeBufferPointer(start: ids.rawPointer.assumingMemoryBound(to: Int32.self), count: ids.length).map { Int64($0) }
      let idData = idValues.withUnsafeBufferPointer { Data(buffer: $0) }
      let styleData = Data(bytes: style.rawPointer, count: style.length * MemoryLayout<Float>.size)
      self.queue.async {
        guard let model = self.model else {
          promise.reject("ERR_KOKORO_NOT_LOADED", "The natural voice isn't loaded.")
          return
        }
        do {
          promise.resolve(try model.synthesizeIds(idData, style: styleData, speed: Float(speed)))
        } catch {
          promise.reject("ERR_KOKORO_RUN", "The natural voice failed: \(error.localizedDescription)")
        }
      }
    }

    /// Hex SHA-256 of the file at `path`, read in pieces.
    AsyncFunction("sha256") { (path: String) -> String in
      let handle = try FileHandle(forReadingFrom: URL(fileURLWithPath: path))
      defer { try? handle.close() }
      var hash = SHA256()
      while let chunk = try handle.read(upToCount: 1 << 20), !chunk.isEmpty {
        hash.update(data: chunk)
      }
      return hash.finalize().map { String(format: "%02x", $0) }.joined()
    }
  }
}
