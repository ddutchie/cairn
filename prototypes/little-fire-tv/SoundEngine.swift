import AVFoundation
import AudioToolbox
import Foundation

/// Native `AVAudioEngine` playback for A Little Fire's procedural synth SFX,
/// looping stereo ambience beds, acoustic room reverb, and adaptive Nordic music.
/// Renders each sound once via the shared JS synth (`pixel/synth.ts`, `pixel/ambience.ts`,
/// `little-fire/music.ts`) and caches the `AVAudioPCMBuffer`.
///
/// Works identically on macOS and tvOS.
@MainActor
final class SoundEngine {
    typealias AudioRenderer = (_ method: String, _ name: String, _ done: @escaping @MainActor @Sendable (Double, Data) -> Void) -> Void

    private static let ambienceLayers = [
        "fire", "wind", "tension", "dread", "surf", "river", "rain", "night", "cave", "crypt", "boss",
        "blizzard", "snow", "mist", "ash", "marsh", "valhalla",
    ]
    private static let musicTracks = [
        "title", "title-valhalla", "day", "village", "day-ruins", "day-winter", "cozy",
        "dusk", "night-base", "night-combat", "boss", "boss-enraged",
        "cave", "cave-sanctuary", "crypt", "valhalla",
    ]
    private static let musicStingers: Set<String> = [
        "sting-act", "sting-valhalla", "sting-oath", "sting-relic",
        "sting-level", "sting-victory", "sting-gameover",
    ]
    /// Legacy short synth cues superseded when paired with a full Nordic stinger in the same frame.
    private static let supersededByStinger: Set<String> = ["win", "over", "boon"]

    private let renderAudio: AudioRenderer
    private let audioAssetsDir: URL?
    private let engine = AVAudioEngine()
    private let sfxMixer = AVAudioMixerNode()
    private let sfxReverb = AVAudioUnitReverb()
    private let ambMixer = AVAudioMixerNode()
    private let musicMixer = AVAudioMixerNode()
    private let musicReverb = AVAudioUnitReverb()
    private let stingerMixer = AVAudioMixerNode()
    private let masterBus = AVAudioMixerNode()
    private let limiter = AVAudioUnitEffect(audioComponentDescription: AudioComponentDescription(
        componentType: kAudioUnitType_Effect, componentSubType: kAudioUnitSubType_PeakLimiter,
        componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0))
    private static let busLevel: Float = 0.8
    private static let musicBusLevel: Float = 1.25
    private var sfxPlayers: [AVAudioPlayerNode] = []
    private var nextVoice = 0

    private var sfxCache: [String: AVAudioPCMBuffer] = [:]
    private var sfxPending: Set<String> = []
    private var ambPlayers: [String: AVAudioPlayerNode] = [:]
    private var ambBuffers: [String: AVAudioPCMBuffer] = [:]
    private var ambPending: Set<String> = []
    private var lastAmbience: [String: Any] = [:]
    private var currentSpace: String = "open"

    private var musicPlayers: [String: AVAudioPlayerNode] = [:]
    private var musicBuffers: [String: AVAudioPCMBuffer] = [:]
    private var musicPending: Set<String> = []
    private var musicTargets: [String: Float] = [:]
    private var musicCurrent: [String: Float] = [:]
    private var musicBaseVolume: Float = SoundEngine.musicBusLevel
    private var musicDuck: Float = 1.0
    private var musicDuckUntil: CFTimeInterval = 0
    private var stingerPlayer: AVAudioPlayerNode?
    private var stingerBuffers: [String: AVAudioPCMBuffer] = [:]
    private var stingerPending: Set<String> = []
    private var musicTimer: Timer?
    private var started = false

    init(audioAssetsDir: URL? = nil, renderAudio: @escaping AudioRenderer) {
        self.renderAudio = renderAudio
        let candidate = audioAssetsDir ?? Bundle.main.resourceURL?.appendingPathComponent("AudioAssets", isDirectory: true)
        if let dir = candidate, FileManager.default.fileExists(atPath: dir.path) {
            self.audioAssetsDir = dir
            print("[SoundEngine] using pre-baked AudioAssets at \(dir.path)")
        } else {
            self.audioAssetsDir = nil
            print("[SoundEngine] AudioAssets not found; falling back to runtime JS synth")
        }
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
        engine.attach(sfxReverb)
        engine.attach(ambMixer)
        engine.attach(musicMixer)
        engine.attach(musicReverb)
        engine.attach(stingerMixer)
        engine.attach(masterBus)
        engine.attach(limiter)

        // Effects, beds, and music are mastered to loudness targets (mastering.ts, ambience.ts, music.ts);
        // music sits slightly higher for living-room TV clarity, and the master limiter catches peaks.
        sfxMixer.outputVolume = Self.busLevel
        ambMixer.outputVolume = Self.busLevel
        musicMixer.outputVolume = musicBaseVolume
        stingerMixer.outputVolume = Self.musicBusLevel

        sfxReverb.loadFactoryPreset(.smallRoom)
        sfxReverb.wetDryMix = 10
        musicReverb.loadFactoryPreset(.largeHall2)
        // Pre-baked music already has studio stereo reverb; only enable hardware reverb on dry JS fallback.
        musicReverb.wetDryMix = audioAssetsDir == nil ? 32 : 0

        let mainMixer = engine.mainMixerNode
        engine.connect(sfxMixer, to: sfxReverb, format: nil)
        engine.connect(sfxReverb, to: masterBus, format: nil)
        engine.connect(ambMixer, to: masterBus, format: nil)
        engine.connect(musicMixer, to: musicReverb, format: nil)
        engine.connect(musicReverb, to: masterBus, format: nil)
        engine.connect(stingerMixer, to: masterBus, format: nil)
        engine.connect(masterBus, to: limiter, format: nil)
        engine.connect(limiter, to: mainMixer, format: nil)

        // Apple's peak limiter: fast attack, short release, 0 dB pre-gain.
        AudioUnitSetParameter(limiter.audioUnit, kLimiterParam_AttackTime, kAudioUnitScope_Global, 0, 0.003, 0)
        AudioUnitSetParameter(limiter.audioUnit, kLimiterParam_DecayTime, kAudioUnitScope_Global, 0, 0.06, 0)
        AudioUnitSetParameter(limiter.audioUnit, kLimiterParam_PreGain, kAudioUnitScope_Global, 0, 0, 0)

        // Mono 22050 Hz SFX voice pool matches `pixel/sound.ts` (`RATE = 22050`).
        let monoFormat = AVAudioFormat(standardFormatWithSampleRate: 22050, channels: 1)!
        for _ in 0..<14 {
            let node = AVAudioPlayerNode()
            engine.attach(node)
            engine.connect(node, to: sfxMixer, format: monoFormat)
            sfxPlayers.append(node)
        }

        // Smooth musical crossfades at ~30 Hz.
        musicTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 30.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.stepMusicFade()
            }
        }

        do {
            try engine.start()
            started = true
        } catch {
            started = false
        }
    }

    func stop() {
        musicTimer?.invalidate()
        musicTimer = nil
        for p in sfxPlayers { p.stop() }
        for p in ambPlayers.values { p.stop() }
        for p in musicPlayers.values { p.stop() }
        stingerPlayer?.stop()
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
                let hasStinger = list.contains { Self.musicStingers.contains($0) }
                for event in list {
                    if Self.musicStingers.contains(event) {
                        playStinger(event)
                    } else if hasStinger && Self.supersededByStinger.contains(event) {
                        continue
                    } else {
                        playSfx(event, gain: 0.7, pan: 0)
                    }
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
            if let space = levels["space"] as? String {
                updateAcousticSpace(space)
            }
            updateAmbience(levels)
        case "music":
            let levels = msg["music"] as? [String: Any] ?? [:]
            updateMusic(levels)
        case "fx", "fxPatch":
            let fx = (msg["fx"] as? [String: Any]) ?? (msg["patch"] as? [String: Any])
            if let fx {
                if let sfx = fx["sfxVolume"] as? Double { sfxMixer.outputVolume = Float(sfx) * Self.busLevel }
                if let amb = fx["ambienceVolume"] as? Double { ambMixer.outputVolume = Float(amb) * Self.busLevel }
                if let mus = fx["musicVolume"] as? Double {
                    musicBaseVolume = Float(mus) * Self.musicBusLevel
                    musicMixer.outputVolume = musicBaseVolume * musicDuck
                    stingerMixer.outputVolume = musicBaseVolume
                }
            }
        default:
            break
        }
    }

    private func updateAcousticSpace(_ space: String) {
        guard space != currentSpace else { return }
        currentSpace = space
        switch space {
        case "chamber":
            sfxReverb.loadFactoryPreset(.cathedral)
            sfxReverb.wetDryMix = 46
        case "cave":
            sfxReverb.loadFactoryPreset(.largeHall2)
            sfxReverb.wetDryMix = 38
        case "crypt":
            sfxReverb.loadFactoryPreset(.mediumChamber)
            sfxReverb.wetDryMix = 32
        case "ruins":
            sfxReverb.loadFactoryPreset(.mediumHall)
            sfxReverb.wetDryMix = 22
        default:
            sfxReverb.loadFactoryPreset(.smallRoom)
            sfxReverb.wetDryMix = 10
        }
    }

    private func ensureMusicTimer() {
        guard musicTimer == nil else { return }
        musicTimer = Timer.scheduledTimer(withTimeInterval: 1.0 / 30.0, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.stepMusicFade()
            }
        }
    }

    private func ensureStarted() -> Bool {
        ensureMusicTimer()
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
            let targetVol = Float(levels[layer] as? Double ?? 0)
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
                if let buf = loadBakedAudio(sub: "ambience", name: layer), ensureStarted() {
                    let node = AVAudioPlayerNode()
                    engine.attach(node)
                    engine.connect(node, to: ambMixer, format: buf.format)
                    ambBuffers[layer] = buf
                    ambPlayers[layer] = node
                    updateAmbience(lastAmbience)
                    continue
                }
                ambPending.insert(layer)
                renderAudio("renderAmbienceStereo", layer) { [weak self] rate, bytes in
                    guard let self else { return }
                    self.ambPending.remove(layer)
                    guard let buf = Self.makeStereoBuffer(rate: rate, bytes: bytes),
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

    private func updateMusic(_ levels: [String: Any]) {
        for track in Self.musicTracks {
            let target = max(0, min(1, Float(levels[track] as? Double ?? 0)))
            musicTargets[track] = target
            if target > 0.004 && musicPlayers[track] == nil && !musicPending.contains(track) {
                if let baked = loadBakedAudio(sub: "music", name: track) {
                    attachMusicTrack(track, buffer: baked, source: "baked")
                    continue
                }
                if let cached = Self.loadCachedMusic(track) {
                    attachMusicTrack(track, buffer: cached, source: "cached")
                    continue
                }
                musicPending.insert(track)
                print("[SoundEngine] rendering music: \(track)")
                renderAudio("renderMusic", track) { [weak self] rate, bytes in
                    guard let self else { return }
                    self.musicPending.remove(track)
                    guard let buf = Self.makeStereoBuffer(rate: rate, bytes: bytes) else { return }
                    Self.saveCachedMusic(track, rate: rate, bytes: bytes)
                    self.attachMusicTrack(track, buffer: buf, source: "js")
                }
            }
        }
    }

    private func loadBakedAudio(sub: String, name: String) -> AVAudioPCMBuffer? {
        guard let url = audioAssetsDir?.appendingPathComponent(sub).appendingPathComponent("\(name).m4a"),
              FileManager.default.fileExists(atPath: url.path),
              let file = try? AVAudioFile(forReading: url) else { return nil }
        let frameCount = AVAudioFrameCount(file.length)
        guard frameCount > 0,
              let buf = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: frameCount) else { return nil }
        do {
            try file.read(into: buf)
            return buf
        } catch {
            print("[SoundEngine] failed reading \(url.lastPathComponent): \(error)")
            return nil
        }
    }

    private func attachMusicTrack(_ track: String, buffer: AVAudioPCMBuffer, source: String) {
        let node = AVAudioPlayerNode()
        node.volume = 0
        engine.attach(node)
        engine.connect(node, to: musicMixer, format: buffer.format)
        _ = ensureStarted()
        musicBuffers[track] = buffer
        musicPlayers[track] = node
        musicCurrent[track] = 0
        let secs = Double(buffer.frameLength) / buffer.format.sampleRate
        print(String(format: "[SoundEngine] music ready (%@): %@ (%.1fs @ %.0f Hz)", source, track, secs, buffer.format.sampleRate))
    }

    private static var musicCacheDir: URL? {
        guard let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return nil }
        let dir = base.appendingPathComponent("alittlefire-music-v1", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }

    private static func loadCachedMusic(_ track: String) -> AVAudioPCMBuffer? {
        guard let url = musicCacheDir?.appendingPathComponent("\(track).pcm"),
              let data = try? Data(contentsOf: url),
              data.count > 8 else { return nil }
        let rate = data.withUnsafeBytes { $0.load(as: Double.self) }
        return makeStereoBuffer(rate: rate, bytes: data.subdata(in: 8..<data.count))
    }

    private static func saveCachedMusic(_ track: String, rate: Double, bytes: Data) {
        guard let url = musicCacheDir?.appendingPathComponent("\(track).pcm") else { return }
        var out = Data(capacity: 8 + bytes.count)
        var r = rate
        withUnsafeBytes(of: &r) { out.append(contentsOf: $0) }
        out.append(bytes)
        try? out.write(to: url, options: .atomic)
    }

    private func playStinger(_ id: String) {
        if let buf = stingerBuffers[id] {
            scheduleStinger(buf, id: id)
            return
        }
        if let baked = loadBakedAudio(sub: "stingers", name: id) {
            stingerBuffers[id] = baked
            scheduleStinger(baked, id: id)
            return
        }
        guard !stingerPending.contains(id) else { return }
        stingerPending.insert(id)
        renderAudio("renderStinger", id) { [weak self] rate, bytes in
            guard let self else { return }
            self.stingerPending.remove(id)
            guard let buf = Self.makeStereoBuffer(rate: rate, bytes: bytes) else { return }
            self.stingerBuffers[id] = buf
            self.scheduleStinger(buf, id: id)
        }
    }

    private func scheduleStinger(_ buffer: AVAudioPCMBuffer, id: String) {
        if stingerPlayer == nil {
            let node = AVAudioPlayerNode()
            engine.attach(node)
            engine.connect(node, to: stingerMixer, format: buffer.format)
            stingerPlayer = node
        }
        guard ensureStarted(), let player = stingerPlayer else { return }
        player.stop()
        player.volume = 1.0
        player.scheduleBuffer(buffer, at: nil, options: [], completionHandler: nil)
        player.play()
        let secs = Double(buffer.frameLength) / buffer.format.sampleRate
        musicDuckUntil = max(musicDuckUntil, CACurrentMediaTime() + secs * 0.78)
        print(String(format: "[SoundEngine] stinger: %@ (%.1fs)", id, secs))
    }

    private func stepMusicFade() {
        let dt: Float = 1.0 / 30.0
        let duckTarget: Float = CACurrentMediaTime() < musicDuckUntil ? 0.28 : 1.0
        let duckRate: Float = duckTarget < musicDuck ? 12.0 : 2.2
        musicDuck += (duckTarget - musicDuck) * (1 - exp(-duckRate * dt))
        musicMixer.outputVolume = musicBaseVolume * musicDuck

        for track in Self.musicTracks {
            let want = musicTargets[track] ?? 0
            let cur = musicCurrent[track] ?? 0
            if want <= 0.001 && cur <= 0.001 { continue }
            let rate: Float = want < cur ? 1.15 : 0.75
            let next = cur + (want - cur) * (1 - exp(-rate * dt))
            let clamped = (next < 0.002 && want == 0) ? 0 : next
            musicCurrent[track] = clamped

            guard let player = musicPlayers[track] else { continue }
            player.volume = clamped
            if clamped > 0.002 && !player.isPlaying, ensureStarted(), let buf = musicBuffers[track] {
                player.scheduleBuffer(buf, at: nil, options: .loops, completionHandler: nil)
                player.play()
            } else if clamped <= 0.002 && player.isPlaying {
                player.stop()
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

    /// De-interleaves L/R Float32 samples into a standard non-interleaved stereo `AVAudioPCMBuffer`.
    private static func makeStereoBuffer(rate: Double, bytes: Data) -> AVAudioPCMBuffer? {
        let totalFloats = bytes.count / MemoryLayout<Float>.size
        let frames = totalFloats / 2
        guard frames > 0,
              let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 2),
              let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames)),
              let dstL = buffer.floatChannelData?[0],
              let dstR = buffer.floatChannelData?[1] else { return nil }
        buffer.frameLength = AVAudioFrameCount(frames)
        bytes.withUnsafeBytes { raw in
            let src = raw.bindMemory(to: Float.self)
            for i in 0..<frames {
                dstL[i] = src[i * 2]
                dstR[i] = src[i * 2 + 1]
            }
        }
        return buffer
    }
}
