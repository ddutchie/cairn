import AVFoundation
import AudioToolbox
import Foundation

/// Native `AVAudioEngine` playback for A Little Fire's procedural synth SFX and
/// looping stereo ambience beds. Renders each sound once via the shared JS synth
/// (`pixel/synth.ts` and `pixel/ambience.ts`) and caches the `AVAudioPCMBuffer`.
///
/// Works identically on macOS and tvOS.
@MainActor
final class SoundEngine {
    typealias AudioRenderer = (_ method: String, _ name: String, _ done: @escaping @MainActor @Sendable (Double, Data) -> Void) -> Void

    private static let ambienceLayers = ["fire", "wind", "tension", "dread", "surf", "river", "rain", "night", "cave", "crypt", "boss"]

    private let renderAudio: AudioRenderer
    private let engine = AVAudioEngine()
    private let sfxMixer = AVAudioMixerNode()
    private let ambMixer = AVAudioMixerNode()
    private let masterBus = AVAudioMixerNode()
    private let limiter = AVAudioUnitEffect(audioComponentDescription: AudioComponentDescription(
        componentType: kAudioUnitType_Effect, componentSubType: kAudioUnitSubType_PeakLimiter,
        componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0))
    private static let busLevel: Float = 0.8
    private var sfxPlayers: [AVAudioPlayerNode] = []
    private var nextVoice = 0

    private var sfxCache: [String: AVAudioPCMBuffer] = [:]
    private var sfxPending: Set<String> = []
    private var ambPlayers: [String: AVAudioPlayerNode] = [:]
    private var ambBuffers: [String: AVAudioPCMBuffer] = [:]
    private var ambPending: Set<String> = []
    private var lastAmbience: [String: Any] = [:]
    private var started = false

    init(renderAudio: @escaping AudioRenderer) {
        self.renderAudio = renderAudio
        setupEngine()
    }

    private func setupEngine() {
        #if os(tvOS) || os(iOS)
        DispatchQueue.global(qos: .userInitiated).async {
            let session = AVAudioSession.sharedInstance()
            try? session.setCategory(.ambient, options: [.mixWithOthers])
            try? session.setActive(true)
        }
        #endif

        engine.attach(sfxMixer)
        engine.attach(ambMixer)
        // Effects and beds are mastered to loudness targets (mastering.ts, ambience.ts), so both
        // buses share one level; the master limiter catches stacked effects.
        sfxMixer.outputVolume = Self.busLevel
        ambMixer.outputVolume = Self.busLevel

        let mainMixer = engine.mainMixerNode
        engine.attach(masterBus)
        engine.attach(limiter)
        engine.connect(sfxMixer, to: masterBus, format: nil)
        engine.connect(ambMixer, to: masterBus, format: nil)
        engine.connect(masterBus, to: limiter, format: nil)
        engine.connect(limiter, to: mainMixer, format: nil)
        // Apple's peak limiter: fast attack, short release, 0 dB pre-gain.
        AudioUnitSetParameter(limiter.audioUnit, kLimiterParam_AttackTime, kAudioUnitScope_Global, 0, 0.003, 0)
        AudioUnitSetParameter(limiter.audioUnit, kLimiterParam_DecayTime, kAudioUnitScope_Global, 0, 0.06, 0)
        AudioUnitSetParameter(limiter.audioUnit, kLimiterParam_PreGain, kAudioUnitScope_Global, 0, 0, 0)

        // Stereo 22050 Hz mixer format matches `pixel/sound.ts` (`RATE = 22050`).
        let monoFormat = AVAudioFormat(standardFormatWithSampleRate: 22050, channels: 1)!
        for _ in 0..<12 {
            let node = AVAudioPlayerNode()
            engine.attach(node)
            engine.connect(node, to: sfxMixer, format: monoFormat)
            sfxPlayers.append(node)
        }

        do {
            try engine.start()
            started = true
        } catch {
            started = false
        }
    }

    func stop() {
        for p in sfxPlayers { p.stop() }
        for p in ambPlayers.values { p.stop() }
        engine.stop()
        started = false
    }

    func handleHostMessage(_ json: String) {
        guard let data = json.data(using: .utf8),
              let msg = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = msg["type"] as? String else { return }

        switch type {
        case "events":
            if let list = msg["list"] as? [String] {
                for event in list {
                    playSfx(event, gain: 0.7, pan: 0)
                }
            }
        case "soundCues":
            if let list = msg["list"] as? [[String: Any]] {
                for cue in list {
                    guard let event = cue["event"] as? String else { continue }
                    let gain = Float(cue["gain"] as? Double ?? 0.7)
                    let pan = Float(cue["pan"] as? Double ?? 0)
                    let muffle = Float(cue["muffle"] as? Double ?? 0)
                    playSfx(event, gain: gain * (1 - muffle * 0.45), pan: pan)
                }
            }
        case "ambience":
            let levels = msg["ambience"] as? [String: Any] ?? [:]
            updateAmbience(levels)
        case "fx":
            if let fx = msg["fx"] as? [String: Any] {
                if let sfx = fx["sfxVolume"] as? Double { sfxMixer.outputVolume = Float(sfx) * Self.busLevel }
                if let amb = fx["ambienceVolume"] as? Double { ambMixer.outputVolume = Float(amb) * Self.busLevel }
            }
        default:
            break
        }
    }

    private func ensureStarted() -> Bool {
        if started && engine.isRunning { return true }
        do {
            try engine.start()
            started = true
            return true
        } catch {
            return false
        }
    }

    private func playSfx(_ event: String, gain: Float, pan: Float) {
        guard gain > 0.01 else { return }
        if let buffer = sfxCache[event] {
            scheduleSfx(buffer, gain: gain, pan: pan)
            return
        }
        guard !sfxPending.contains(event) else { return }
        sfxPending.insert(event)
        renderAudio("renderSfx", event) { [weak self] rate, bytes in
            guard let self else { return }
            self.sfxPending.remove(event)
            guard let buffer = Self.makeMonoBuffer(rate: rate, bytes: bytes) else { return }
            self.sfxCache[event] = buffer
            self.scheduleSfx(buffer, gain: gain, pan: pan)
        }
    }

    private func scheduleSfx(_ buffer: AVAudioPCMBuffer, gain: Float, pan: Float) {
        guard ensureStarted(), !sfxPlayers.isEmpty else { return }
        let player = sfxPlayers[nextVoice]
        nextVoice = (nextVoice + 1) % sfxPlayers.count
        player.stop()
        player.volume = max(0, min(1.2, gain))
        player.pan = max(-1, min(1, pan))
        player.scheduleBuffer(buffer, at: nil, options: [], completionHandler: nil)
        player.play()
    }

    private func updateAmbience(_ levels: [String: Any]) {
        lastAmbience = levels
        for layer in Self.ambienceLayers {
            let raw = Float(levels[layer] as? Double ?? 0)
            // Beds arrive with their mix level baked in (LAYER_GAIN in ambience.ts).
            let targetVol = raw
            let panKey = "\(layer)Pan"
            let pan = Float(levels[panKey] as? Double ?? 0)

            if let player = ambPlayers[layer] {
                player.volume = max(0, min(1, targetVol))
                player.pan = max(-1, min(1, pan))
                if targetVol > 0.004 && !player.isPlaying, ensureStarted(), let buf = ambBuffers[layer] {
                    player.scheduleBuffer(buf, at: nil, options: .loops, completionHandler: nil)
                    player.play()
                } else if targetVol <= 0.004 && player.isPlaying {
                    player.stop()
                }
            } else if targetVol > 0.004 && !ambPending.contains(layer) {
                ambPending.insert(layer)
                renderAudio("renderAmbience", layer) { [weak self] rate, bytes in
                    guard let self else { return }
                    self.ambPending.remove(layer)
                    guard let buf = Self.makeMonoBuffer(rate: rate, bytes: bytes),
                          self.ensureStarted() else { return }
                    let node = AVAudioPlayerNode()
                    self.engine.attach(node)
                    self.engine.connect(node, to: self.ambMixer, format: buf.format)
                    self.ambBuffers[layer] = buf
                    self.ambPlayers[layer] = node
                    self.updateAmbience(self.lastAmbience)
                }
            }
        }
    }

    private static func makeMonoBuffer(rate: Double, bytes: Data) -> AVAudioPCMBuffer? {
        let count = bytes.count / MemoryLayout<Float>.size
        guard count > 0,
              let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count)),
              let dst = buffer.floatChannelData?[0] else { return nil }
        buffer.frameLength = AVAudioFrameCount(count)
        bytes.withUnsafeBytes { raw in
            let src = raw.bindMemory(to: Float.self)
            dst.update(from: src.baseAddress!, count: count)
        }
        return buffer
    }
}
