// Phonon timing for the voice benchmark (macOS, Apple Silicon).
//
// Built by scripts/bench/voice-bench.ts together with Phonon's own Phonon.swift
// and its PhononCore static library, the same engine the iPhone app uses.
// Prints one JSON object on stdout.
//
//   phonon-bench <models dir> <ane|cpu> <voice> <repeat> <sentences.json>
import Foundation

struct Sentence: Encodable {
    let ms: Double
    let audioMs: Double
    let ttfaMs: Double
}

struct Report: Encodable {
    let unit: String
    let compiled: Bool
    let loadMs: Double
    let voiceMs: Double
    let warmMs: Double
    let sentences: [Sentence]
}

func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e6 }

let args = CommandLine.arguments
guard args.count == 6 else {
    FileHandle.standardError.write("usage: phonon-bench <models> <ane|cpu> <voice> <repeat> <sentences.json>\n".data(using: .utf8)!)
    exit(2)
}
let models = URL(fileURLWithPath: args[1], isDirectory: true)
let unit: ComputeUnit = args[2] == "cpu" ? .cpu : .neuralEngine
let voice = args[3]
let repeatCount = Int(args[4]) ?? 1
let texts = try JSONDecoder().decode([String].self, from: Data(contentsOf: URL(fileURLWithPath: args[5])))

do {
    let compiled = Phonon.needsCompiling(models)
    var t = now()
    let tts = try await Phonon.load(models: models, language: .english, computeUnit: unit)
    let loadMs = now() - t

    t = now()
    if tts.voices.contains(voice) { try await tts.setVoice(voice) }
    let voiceMs = now() - t

    t = now()
    _ = try await tts.synthesize("Warming up.")
    let warmMs = now() - t

    var out: [Sentence] = []
    for _ in 0..<repeatCount {
        for text in texts {
            let s = now()
            let stats = try await tts.speak(text) { _ in }
            let c = stats.timeToFirstAudio.components
            let ttfa = Double(c.seconds) * 1000 + Double(c.attoseconds) / 1e15
            out.append(Sentence(ms: now() - s, audioMs: stats.audioSeconds * 1000, ttfaMs: ttfa))
        }
    }
    let report = Report(unit: args[2], compiled: compiled, loadMs: loadMs, voiceMs: voiceMs, warmMs: warmMs, sentences: out)
    print(String(data: try JSONEncoder().encode(report), encoding: .utf8)!)
} catch {
    FileHandle.standardError.write("\(error)\n".data(using: .utf8)!)
    exit(1)
}
