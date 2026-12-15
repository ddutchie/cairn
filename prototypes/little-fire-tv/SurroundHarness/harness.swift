// Offline surround harness: builds the real SoundEngine graph in manual rendering mode for
// several speaker layouts and prints the level reaching each output channel.
// Run: prototypes/little-fire-tv/SurroundHarness/run.sh
import AVFoundation
import Foundation

func layout(_ labels: [AudioChannelLabel]) -> AVAudioChannelLayout {
    let size = MemoryLayout<AudioChannelLayout>.size + MemoryLayout<AudioChannelDescription>.size * (labels.count - 1)
    let raw = UnsafeMutableRawPointer.allocate(byteCount: size, alignment: 8)
    defer { raw.deallocate() }
    raw.initializeMemory(as: UInt8.self, repeating: 0, count: size)
    let acl = raw.assumingMemoryBound(to: AudioChannelLayout.self)
    acl.pointee.mChannelLayoutTag = kAudioChannelLayoutTag_UseChannelDescriptions
    acl.pointee.mNumberChannelDescriptions = UInt32(labels.count)
    let d = raw.advanced(by: MemoryLayout<AudioChannelLayout>.offset(of: \.mChannelDescriptions)!).assumingMemoryBound(to: AudioChannelDescription.self)
    for (i, l) in labels.enumerated() { d[i].mChannelLabel = l }
    return AVAudioChannelLayout(layout: acl)
}

let configs: [(String, AVAudioChannelLayout, [String])] = [
    ("A19 5.1.2 (descriptions)", layout([1, 2, 3, 4, 5, 6, 49, 51]), ["L", "R", "C", "LFE", "Ls", "Rs", "Ltm", "Rtm"]),
    ("5.1 MPEG_5_1_A", AVAudioChannelLayout(layoutTag: kAudioChannelLayoutTag_MPEG_5_1_A)!, ["L", "R", "C", "LFE", "Ls", "Rs"]),
    ("7.1 MPEG_7_1_C", AVAudioChannelLayout(layoutTag: kAudioChannelLayoutTag_MPEG_7_1_C)!, ["L", "R", "C", "LFE", "Ls", "Rs", "Rls", "Rrs"]),
    ("stereo", AVAudioChannelLayout(layoutTag: kAudioChannelLayoutTag_Stereo)!, ["L", "R"]),
]

let assets = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "AudioAssets")

func noise(rate: Double, seconds: Double) -> Data {
    var seed: UInt32 = 7
    let n = Int(rate * seconds)
    var out = [Float](repeating: 0, count: n)
    for i in 0..<n {
        seed = seed &* 1664525 &+ 1013904223
        out[i] = (Float(seed >> 8) / Float(1 << 24) * 2 - 1) * 0.5
    }
    return out.withUnsafeBufferPointer { Data(buffer: $0) }
}

func report(_ title: String, _ buf: AVAudioPCMBuffer?, _ names: [String]) {
    guard let buf, buf.frameLength > 0 else { print("  \(title): NO OUTPUT"); return }
    var cells: [String] = []
    for c in 0..<Int(buf.format.channelCount) {
        let p = buf.floatChannelData![c]
        var sum = 0.0
        for i in 0..<Int(buf.frameLength) { sum += Double(p[i] * p[i]) }
        let db = 20 * log10(max(sqrt(sum / Double(buf.frameLength)), 1e-7))
        cells.append(String(format: "%@ %6.1f", c < names.count ? names[c] : "ch\(c)", db))
    }
    print("  \(title.padding(toLength: 14, withPad: " ", startingAt: 0)) " + cells.joined(separator: " │ "))
}

@MainActor func run() {
    for (name, lay, names) in configs {
        print("── \(name)")
        let fmt = AVAudioFormat(standardFormatWithSampleRate: 48000, channelLayout: lay)
        // Simulate a cold cache. One render must serve both requests, then
        // a fully occupied pool of warnings must reject an incidental cue.
        if fmt.channelCount == 2 {
            var finish: (@MainActor @Sendable (Double, Data) -> Void)?
            var renders = 0
            let e = SoundEngine(audioAssetsDir: assets, manualRenderFormat: fmt) { _, _, done in
                renders += 1
                finish = done
            }
            let warning = #"{"type":"events","list":["test"],"priorities":[3]}"#
            e.handleHostMessage(warning)
            e.handleHostMessage(warning)
            precondition(renders == 1 && e.effectStats.pending == 1)
            finish?(44100, noise(rate: 44100, seconds: 2))
            precondition(e.effectStats.active == 2 && e.effectStats.pending == 0)
            for _ in 2..<32 { e.handleHostMessage(warning) }
            e.handleHostMessage(#"{"type":"events","list":["test"],"priorities":[0]}"#)
            precondition(e.effectStats.missed == 1 && e.effectStats.interrupted == 0)
            e.handleHostMessage(#"{"type":"events","list":["test"],"priorities":[4]}"#)
            precondition(e.effectStats.interrupted == 1)
            print("  Cold-cache replay and priority checks passed")
        }
        func engine() -> SoundEngine {
            SoundEngine(audioAssetsDir: assets, manualRenderFormat: fmt) { _, _, done in done(44100, noise(rate: 44100, seconds: 0.5)) }
        }
        do {
            let e = engine()
            e.handleHostMessage(#"{"type":"music","music":{"day":1}}"#)
            _ = e.renderOffline(seconds: 2)
            report("music", e.renderOffline(seconds: 3), names)
        }
        do {
            let e = engine()
            e.handleHostMessage(#"{"type":"ambience","ambience":{"rain":1}}"#)
            _ = e.renderOffline(seconds: 1)
            report("bed rain", e.renderOffline(seconds: 3), names)
        }
        for (label, dx, dy) in [("sfx front", 0.0, 1.0), ("sfx right", 1.0, 0.0), ("sfx behind", 0.0, -1.0), ("sfx left", -1.0, 0.0)] {
            let e = engine()
            let cue = #"{"type":"soundCues","list":[{"event":"t","gain":0.9,"dx":\#(dx),"dy":\#(dy)}]}"#
            e.handleHostMessage(cue)
            report(label, e.renderOffline(seconds: 0.5), names)
        }
    }
}

@main struct Harness { static func main() { MainActor.assumeIsolated { run() } } }
