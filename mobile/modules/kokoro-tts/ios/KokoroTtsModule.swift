import CoreML
import ExpoModulesCore

/// Cairn's natural voice on iPhone: a Kokoro text-to-speech model converted to Core ML.
///
/// JS does the text side with the same shared code the desktop uses (English
/// phonemes, Kokoro's token ids, the voice's style vector) and hands this module
/// token ids, a 256-value style vector and a speed. This runs the model and
/// returns mono float32 PCM at 24 kHz as bytes.
///
/// Conversions of Kokoro to Core ML name and shape their inputs differently,
/// so inputs are matched by name: token ids ("input_ids", "tokens", "ids"), the
/// style ("style", "ref_s", "voice"), the speed ("speed"), and an optional
/// attention mask. A fixed-length id input is padded with zeros, with the mask
/// set for the real tokens. The waveform is the first float output, preferring
/// one named like "waveform" or "audio"; an output named like "length" trims it.
public class KokoroTtsModule: Module {
  private var model: MLModel?
  private let queue = DispatchQueue(label: "cairn.kokoro-tts")

  public func definition() -> ModuleDefinition {
    Name("KokoroTts")

    /// Load a model from a `.mlmodelc` folder (or compile a `.mlpackage` / `.mlmodel` first).
    AsyncFunction("load") { (path: String, promise: Promise) in
      self.queue.async {
        do {
          var url = URL(fileURLWithPath: path)
          if url.pathExtension != "mlmodelc" {
            url = try MLModel.compileModel(at: url)
          }
          let config = MLModelConfiguration()
          config.computeUnits = .all
          self.model = try MLModel(contentsOf: url, configuration: config)
          promise.resolve(nil)
        } catch {
          promise.reject("ERR_KOKORO_LOAD", "Couldn't load the natural voice: \(error.localizedDescription)")
        }
      }
    }

    Function("isLoaded") { () -> Bool in
      self.model != nil
    }

    Function("unload") {
      self.queue.async { self.model = nil }
    }

    /// Run one chunk. `ids` already carries Kokoro's start and end padding tokens.
    AsyncFunction("synthesize") { (ids: Int32Array, style: Float32Array, speed: Double, promise: Promise) in
      let idValues = Array(UnsafeBufferPointer(start: ids.rawPointer.assumingMemoryBound(to: Int32.self), count: ids.length))
      let styleValues = Array(UnsafeBufferPointer(start: style.rawPointer.assumingMemoryBound(to: Float.self), count: style.length))
      self.queue.async {
        guard let model = self.model else {
          promise.reject("ERR_KOKORO_NOT_LOADED", "The natural voice isn't loaded.")
          return
        }
        do {
          let pcm = try Self.run(model, ids: idValues, style: styleValues, speed: Float(speed))
          promise.resolve(pcm.withUnsafeBufferPointer { Data(buffer: $0) })
        } catch {
          promise.reject("ERR_KOKORO_RUN", "The natural voice failed: \(error.localizedDescription)")
        }
      }
    }
  }

  // MARK: Running the model

  private enum KokoroError: LocalizedError {
    case missingInput(String)
    case tooLong(Int, Int)
    case noWaveform

    var errorDescription: String? {
      switch self {
      case .missingInput(let what): return "the model has no \(what) input"
      case .tooLong(let have, let max): return "\(have) tokens is more than the model's \(max)"
      case .noWaveform: return "the model returned no audio"
      }
    }
  }

  private static func run(_ model: MLModel, ids: [Int32], style: [Float], speed: Float) throws -> [Float] {
    let inputs = model.modelDescription.inputDescriptionsByName
    func find(_ names: [String]) -> MLFeatureDescription? {
      for name in names {
        if let hit = inputs.first(where: { $0.key.lowercased() == name }) { return hit.value }
      }
      for name in names {
        if let hit = inputs.first(where: { $0.key.lowercased().contains(name) }) { return hit.value }
      }
      return nil
    }

    guard let idsDesc = find(["input_ids", "tokens", "ids"]) else { throw KokoroError.missingInput("token") }
    guard let styleDesc = find(["style", "ref_s", "voice"]) else { throw KokoroError.missingInput("style") }
    let speedDesc = find(["speed"])
    let maskDesc = find(["attention_mask", "mask"])

    // Fixed-length conversions take a padded id array; flexible ones take exactly the ids.
    let fixedLength = idsDesc.multiArrayConstraint.flatMap { constraint -> Int? in
      guard constraint.shapeConstraint.type != .range, let last = constraint.shape.last?.intValue, last > 0 else { return nil }
      return last
    }
    let length = fixedLength ?? ids.count
    if ids.count > length { throw KokoroError.tooLong(ids.count, length) }

    var features: [String: MLFeatureValue] = [:]
    features[idsDesc.name] = MLFeatureValue(multiArray: try intArray(ids, length: length, type: idsDesc.multiArrayConstraint?.dataType))
    if let maskDesc {
      let mask = [Int32](repeating: 1, count: ids.count)
      features[maskDesc.name] = MLFeatureValue(multiArray: try intArray(mask, length: length, type: maskDesc.multiArrayConstraint?.dataType))
    }
    features[styleDesc.name] = MLFeatureValue(multiArray: try floatArray(style, shape: [1, style.count], type: styleDesc.multiArrayConstraint?.dataType))
    if let speedDesc {
      let shape = speedDesc.multiArrayConstraint?.shape.map(\.intValue) ?? [1]
      features[speedDesc.name] = MLFeatureValue(multiArray: try floatArray([speed], shape: shape.isEmpty ? [1] : shape, type: speedDesc.multiArrayConstraint?.dataType))
    }

    let output = try model.prediction(from: MLDictionaryFeatureProvider(dictionary: features))
    return try waveform(output)
  }

  private static func intArray(_ values: [Int32], length: Int, type: MLMultiArrayDataType?) throws -> MLMultiArray {
    let dataType: MLMultiArrayDataType = type == .float32 || type == .float16 || type == .double ? type! : .int32
    let array = try MLMultiArray(shape: [1, NSNumber(value: length)], dataType: dataType)
    for i in 0..<length {
      array[i] = NSNumber(value: i < values.count ? values[i] : 0)
    }
    return array
  }

  private static func floatArray(_ values: [Float], shape: [Int], type: MLMultiArrayDataType?) throws -> MLMultiArray {
    let dataType: MLMultiArrayDataType = type == .float16 || type == .double ? type! : .float32
    let array = try MLMultiArray(shape: shape.map { NSNumber(value: $0) }, dataType: dataType)
    for (i, value) in values.enumerated() where i < array.count {
      array[i] = NSNumber(value: value)
    }
    return array
  }

  private static func waveform(_ output: MLFeatureProvider) throws -> [Float] {
    let names = Array(output.featureNames)
    let floats = names.compactMap { name -> (String, MLMultiArray)? in
      guard let array = output.featureValue(for: name)?.multiArrayValue,
            array.dataType == .float32 || array.dataType == .float16 || array.dataType == .double
      else { return nil }
      return (name, array)
    }
    let preferred = floats.first { pair in ["wave", "audio", "pcm"].contains { pair.0.lowercased().contains($0) } }
      ?? floats.max { $0.1.count < $1.1.count }
    guard let array = preferred?.1 else { throw KokoroError.noWaveform }

    var samples = [Float](repeating: 0, count: array.count)
    for i in 0..<array.count { samples[i] = array[i].floatValue }

    // Some conversions pad the waveform and report its real length separately.
    if let lengthName = names.first(where: { $0.lowercased().contains("length") }),
       let value = output.featureValue(for: lengthName) {
      let length = value.multiArrayValue.map { $0.count > 0 ? $0[0].intValue : 0 } ?? Int(value.int64Value)
      if length > 0 && length < samples.count { samples.removeSubrange(length...) }
    }
    return samples
  }
}
