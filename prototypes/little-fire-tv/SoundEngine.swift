import AVFoundation
import Accelerate
import AudioToolbox
import Foundation

/// Native `AVAudioEngine` playback for A Little Fire's procedural synth SFX,
/// looping stereo/3D ambience beds, multichannel 5.1 / 7.1 / Atmos spatial audio,
/// and adaptive Nordic music + stingers.
///
/// Uses `AVAudioEnvironmentNode` with `.auto` rendering so Apple TV automatically
/// outputs discrete 5.1 / 7.1 surround on HomePod Home Theater & HDMI receivers,
/// HRTF Spatial Audio on AirPods, and clean stereo on built-in TV / Mac speakers.
@MainActor
final class SoundEngine {
    typealias AudioRenderer = (_ method: String, _ name: String, _ done: @escaping @MainActor @Sendable (Double, Data) -> Void) -> Void

    private static let ambienceLayers = [
        "fire", "wind", "tension", "dread", "surf", "river", "rain", "night", "cave", "crypt", "boss",
        "blizzard", "snow", "mist", "ash", "marsh", "valhalla",
    ]
    /// World-anchored beds that move in 360° 3D space around the hero on surround setups.
    private static let spatialBeds: Set<String> = ["fire", "river", "surf"]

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
    private let environment = AVAudioEnvironmentNode()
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
    /// Compensates for 5.0/7.0 rear panning energy split across surround + side speakers (+3.5 dB).
    private var surroundGain: Float { outputChannels > 2 ? 1.45 : 1.0 }
    /// Music −6 dB on surround routes: measured on the A19 (5.1.2), the music bus ran 10–15 dB
    /// over effects and beds, which buried everything but the score.
    private var surroundMusicTrim: Float { outputChannels > 2 ? 0.5 : 1.0 }

    // The environment carries both effects and directional ambience. Keep
    // independent volume controls even when the effects slider is at zero.
    private var spatialBusLevel: Float {
        #if os(iOS)
        return surroundGain
        #else
        return sfxVolumeLevel * surroundGain
        #endif
    }

    private var outputChannels: Int = 2
    /// Speaker panning on 5.1/7.1 routes. `.auto` can pick binaural or stereo rendering on tvOS
    /// HDMI routes, which smears or folds rear sources toward the front.
    private var spatialAlgorithm: AVAudio3DMixingRenderingAlgorithm { outputChannels > 2 ? .soundField : .auto }
    /// Hardware layout used for the surround graph; the speaker test writes straight into it.
    private var surroundOutFormat: AVAudioFormat?
    private var sfxPlayers: [AVAudioPlayerNode] = []
    /// Effect voices per pool. 14 ran out in fights on the A19 (`--audio-watch`: up to 11 sounds a
    /// second cut off while still ringing).
    private static let voiceCount = 32
    /// Surround routes: effects panned by hand between the two nearest speakers, straight into the
    /// hardware layout. Measured on the A19, the environment node's `.soundField` kept only ~5 dB
    /// between front and back pairs, so a sound behind the hero still came from the front.
    private var directPlayers: [AVAudioPlayerNode] = []
    private var directFormat: AVAudioFormat?
    /// Hardware channel index and azimuth (degrees, 0 = front, + = right) of each ear-level speaker.
    private var speakerRing: [(ch: Int, az: Float)] = []
    private var nextVoice = 0
    private var sfxVolumeLevel: Float = SoundEngine.busLevel
    private var ambVolumeLevel: Float = SoundEngine.busLevel
    private var spaceReverbBlend: Float = 0.14

    private var sfxCache: [String: AVAudioPCMBuffer] = [:]
    /// Hand-panned surround copies by event + azimuth bucket. The effect gain
    /// stays on the player's volume, so a cached buffer depends only on the
    /// mono source and the ring gains — repeats (footsteps, UI, weapon tails
    /// from one spot) skip the per-sample render entirely. Bounded FIFO: a
    /// 4 s entry at 44.1 kHz is ~5 MB, so only recent directions are kept.
    private var directCache: [String: AVAudioPCMBuffer] = [:]
    private var directCacheOrder: [String] = []
    private static let directCacheMax = 24
    /// Azimuth quantization for the direct cache: inaudible on transient SFX,
    /// and 60 buckets keep near-identical repeats hitting the same entry.
    private static let azimuthBucket: Float = 6
    private struct PendingEffect {
        let gain, x, y, z, reverb: Float
        let priority: Int
        let at: CFTimeInterval
    }
    private var sfxPending: [String: [PendingEffect]] = [:]
    private var staleEffects = 0
    /// Of those, the ones every voice was too busy with something more important to play.
    private var refusedEffects = 0
    /// And the ones whose first render came too late, or came to nothing.
    private var lateEffects: [String] = [] { didSet { if lateEffects.count > 60 { lateEffects.removeFirst() } } }
    private static let effectRate = 44100.0
    private var bedTargets: [String: Float] = [:]
    private var ambPlayers: [String: AVAudioPlayerNode] = [:]
    private var ambBuffers: [String: AVAudioPCMBuffer] = [:]
    /// Rear-left / rear-right surround wrap nodes for enveloping stereo beds on multichannel routes.
    private var ambPending: Set<String> = []
    private var lastAmbience: [String: Any] = [:]
    private var currentSpace: String = "open"

    private var musicPlayers: [String: AVAudioPlayerNode] = [:]
    private var musicBuffers: [String: AVAudioPCMBuffer] = [:]
    /// Subtle rear-hall surround bleed for music tracks on multichannel routes (~−8 dB).
    /// Rear copies of music and beds, written straight into the surround channels (surround only).
    private var rear: RearRenderer?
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
    private var routeObserver: NSObjectProtocol?
    private var interruptionObserver: NSObjectProtocol?
    private var configObserver: NSObjectProtocol?
    /// A graph rebuild is queued (route and configuration changes arrive in bursts).
    private var rebuildQueued = false
    /// The hardware reported no channel layout and one was assumed; then channels 6/7 of an
    /// 8-channel route may be heights (5.1.2), so rear sends stay on the surround pair.
    private var layoutGuessed = false

    /// Offline output format for the surround harness (`SurroundHarness/`): the engine renders
    /// into it by hand instead of driving hardware. Nil in the app.
    private let manualFormat: AVAudioFormat?

    init(audioAssetsDir: URL? = nil, manualRenderFormat: AVAudioFormat? = nil, renderAudio: @escaping AudioRenderer) {
        self.renderAudio = renderAudio
        self.manualFormat = manualRenderFormat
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

    private func configureAudioSession() {
        #if os(tvOS) || os(iOS)
        let session = AVAudioSession.sharedInstance()
        do {
            #if os(iOS)
            // Respect Cairn's silent-switch and mixing behaviour.
            try session.setCategory(.ambient, mode: .default)
            #else
            // `.playback` unlocks discrete 5.1 / 7.1 / Dolby Atmos HomePod Home Theater output on tvOS.
            try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            #endif
            try session.setActive(true)
            let maxCh = session.maximumOutputNumberOfChannels
            if maxCh > 2 {
                try? session.setPreferredOutputNumberOfChannels(min(maxCh, 8))
            }
            if #available(tvOS 15.0, iOS 15.0, *) {
                try? session.setSupportsMultichannelContent(true)
            }
            print("[SoundEngine] AVAudioSession active: \(session.outputNumberOfChannels) ch (max \(maxCh) ch)")
        } catch {
            print("[SoundEngine] AVAudioSession setup failed: \(error)")
        }
        if routeObserver == nil {
            routeObserver = NotificationCenter.default.addObserver(
                forName: AVAudioSession.routeChangeNotification,
                object: session,
                queue: .main
            ) { [weak self] _ in
                Task { @MainActor in
                    self?.handleRouteChange()
                }
            }
        }
        if interruptionObserver == nil {
            interruptionObserver = NotificationCenter.default.addObserver(
                forName: AVAudioSession.interruptionNotification,
                object: session,
                queue: .main
            ) { [weak self] note in
                let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                let ended = raw.flatMap(AVAudioSession.InterruptionType.init(rawValue:)) == .ended
                Task { @MainActor in
                    if ended { self?.resume() }
                }
            }
        }
        #endif
    }

    #if os(tvOS) || os(iOS)
    private func handleRouteChange() {
        let session = AVAudioSession.sharedInstance()
        let maxCh = session.maximumOutputNumberOfChannels
        if maxCh > 2 {
            try? session.setPreferredOutputNumberOfChannels(min(maxCh, 8))
        }
        print("[SoundEngine] route changed: \(session.outputNumberOfChannels) ch (max \(maxCh) ch)")
        // A route with a different speaker count needs a new graph: the surround one is built for
        // the launch layout (and fails to start, or drops channels, on stereo).
        if max(2, session.outputNumberOfChannels) != outputChannels { queueRebuild() } else { _ = ensureStarted() }
    }
    #endif

    /// Back after an interruption (Siri, AirPlay) or from the background: the session and engine
    /// restart, and the loops that were playing pick up again on the next level update.
    func resume() {
        #if os(tvOS) || os(iOS)
        try? AVAudioSession.sharedInstance().setActive(true)
        #endif
        if manualFormat == nil, max(2, Int(engine.outputNode.outputFormat(forBus: 0).channelCount)) != outputChannels {
            queueRebuild()
            return
        }
        if ensureStarted() {
            updateAmbience(lastAmbience)
        }
    }

    private func queueRebuild() {
        guard manualFormat == nil, !rebuildQueued else { return }
        rebuildQueued = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.rebuildQueued = false
                self.rebuildGraph()
            }
        }
    }

    /// Tears the graph down to the core nodes and builds it again for the current output. Buffers
    /// and levels are kept; ambience and music players are made again from the last levels.
    private func rebuildGraph() {
        print("[SoundEngine] rebuilding graph for the new output")
        engine.stop()
        started = false
        for p in sfxPlayers { engine.detach(p) }
        sfxPlayers.removeAll()
        nextVoice = 0
        slots.removeAll()
        for p in ambPlayers.values { engine.detach(p) }
        ambPlayers.removeAll()
        for p in musicPlayers.values { engine.detach(p) }
        musicPlayers.removeAll()
        musicCurrent.removeAll()
        if let p = stingerPlayer { engine.detach(p) }
        stingerPlayer = nil
        if let r = rear { engine.detach(r.node) }
        for p in directPlayers { engine.detach(p) }
        directPlayers.removeAll()
        directFormat = nil
        speakerRing = []
        directCache.removeAll()
        directCacheOrder.removeAll()
        rear = nil
        if limiter.engine != nil { engine.detach(limiter) }
        for node in [environment, ambMixer, musicMixer, musicReverb, stingerMixer, masterBus, engine.mainMixerNode] as [AVAudioNode] {
            engine.disconnectNodeOutput(node)
        }
        hwLabels = []
        surroundOutFormat = nil
        buildGraph()
        // Spatial beds become stereo (or the reverse), so the buffers are made again too.
        ambBuffers.removeAll()
        updateAmbience(lastAmbience)
        var levels: [String: Any] = [:]
        for (k, v) in musicTargets { levels[k] = Double(v) }
        updateMusic(levels)
    }

    private func setupEngine() {
        configureAudioSession()

        engine.attach(environment)
        engine.attach(ambMixer)
        engine.attach(musicMixer)
        engine.attach(musicReverb)
        engine.attach(stingerMixer)
        engine.attach(masterBus)

        if let manualFormat {
            do {
                try engine.enableManualRenderingMode(.offline, format: manualFormat, maximumFrameCount: 4096)
            } catch {
                print("[SoundEngine] manual rendering unavailable: \(error)")
            }
        }
        if manualFormat == nil {
            // The engine stops itself when the hardware changes under it (a receiver or HomePod
            // coming up, sample rate change); rebuild for the new output.
            configObserver = NotificationCenter.default.addObserver(
                forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
            ) { [weak self] _ in
                Task { @MainActor in self?.queueRebuild() }
            }
        }
        buildGraph()
        if ProcessInfo.processInfo.arguments.contains("--speaker-test") { runSpeakerTest() }
        if ProcessInfo.processInfo.arguments.contains("--audio-levels") { startLevelMeters() }
        if ProcessInfo.processInfo.arguments.contains("--audio-watch") { startAudioWatch() }
    }

    /// Effect voices cut off while still playing, for `--audio-watch`.
    private var voiceSteals = 0
    /// Debug-only timers and taps (`--audio-watch`, `--audio-levels`), torn down in close().
    private var debugTimers: [Timer] = []
    private var tappedNodes: [AVAudioNode] = []
    var effectStats: (active: Int, pending: Int, missed: Int, interrupted: Int) {
        let now = CACurrentMediaTime()
        return (slots.filter { $0.end > now }.count, sfxPending.count, staleEffects, voiceSteals)
    }

    /// `--audio-watch`: logs every stretch where the final mix goes silent while music should be
    /// playing, and voice steals each second. A dropout heard with nothing logged happened after
    /// the app's output (HDMI, the receiver).
    private func startAudioWatch() {
        let watch = SilenceWatch()
        engine.mainMixerNode.installTap(onBus: 0, bufferSize: 1024, format: nil, block: SilenceWatch.tapBlock(watch))
        tappedNodes.append(engine.mainMixerNode)
        debugTimers.append(Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                let musicOn = self.musicCurrent.values.contains { $0 > 0.05 }
                for gap in watch.takeGaps() where musicOn {
                    print(String(format: "[AudioWatch] output silent %.0f ms with music playing", gap))
                }
                if self.staleEffects > 0 || !self.sfxPending.isEmpty {
                    print("[AudioWatch] pending keys \(self.sfxPending.count), missed effects \(self.staleEffects), \(self.refusedEffects) for want of a voice; late: \(self.lateEffects.joined(separator: ", "))")
                    self.staleEffects = 0
                    self.lateEffects.removeAll()
                    self.refusedEffects = 0
                }
                if self.voiceSteals > 0 {
                    print("[AudioWatch] \(self.voiceSteals) effect voices cut off in the last second")
                    self.voiceSteals = 0
                }
                if self.messageMs.longest > 4 {
                    print(String(format: "[AudioWatch] main thread %.0f ms on sound in the last second, longest %.1f ms", self.messageMs.total, self.messageMs.longest))
                }
                self.messageMs = (0, 0)
                if !self.engine.isRunning { print("[AudioWatch] engine not running") }
            }
        })
        print("[AudioWatch] watching the output for gaps")
    }

    /// Connects the graph for the current hardware output and starts the engine.
    private func buildGraph() {
        // Query hardware output format after activating AVAudioSession (6 ch = 5.1, 8 ch = 7.1/Atmos, 2 ch = stereo).
        // In manual rendering the output node reports numbered (discrete) channels; use the layout given.
        let hwFormat = manualFormat ?? engine.outputNode.outputFormat(forBus: 0)
        outputChannels = max(2, Int(hwFormat.channelCount))
        let isSurround = outputChannels > 2
        let rate = hwFormat.sampleRate > 0 ? hwFormat.sampleRate : 48000

        // `hwFormat` often arrives with `channelLayout == nil` (unlabelled channels), which causes
        // AVAudioEnvironmentNode to fall back to front-L/R stereo panning. Supply explicit speaker
        // layouts: AudioUnit_7_0 / _5_0 out of the environment node, mapped onto MPEG_7_1_C / _5_1_A.
        let outFormat: AVAudioFormat?
        let envFormat: AVAudioFormat?
        if isSurround {
            layoutGuessed = hwFormat.channelLayout == nil
            let hwLayout = hwFormat.channelLayout ?? AVAudioChannelLayout(
                layoutTag: outputChannels >= 8 ? kAudioChannelLayoutTag_MPEG_7_1_C : kAudioChannelLayoutTag_MPEG_5_1_A
            )!
            // The 3D panner pans into 5.0 on every surround route. On 5.1.2 (the A19's "8 channels":
            // 6/7 are height speakers) a 7.0 panner dropped everything behind the listener, and in the
            // offline harness `.soundField` into 7.0 spread every source evenly over all speakers.
            // 5.0 maps onto L R C Ls Rs of any 5.1/7.1 layout; on 7.1 the rear pair gets the music
            // and bed copies from `RearRenderer`.
            let labels = Self.channelLabels(hwLayout)
            hwLabels = labels
            print("[SoundEngine] hardware channel labels: \(labels)")
            let envLayout = AVAudioChannelLayout(layoutTag: kAudioChannelLayoutTag_AudioUnit_5_0)!
            outFormat = AVAudioFormat(standardFormatWithSampleRate: rate, channelLayout: hwLayout)
            surroundOutFormat = outFormat
            envFormat = AVAudioFormat(standardFormatWithSampleRate: rate, channelLayout: envLayout)
            print("[SoundEngine] engine output: \(outputChannels) ch @ \(Int(rate)) Hz (Multichannel Spatial: env=\(envLayout.channelCount)ch -> out=\(hwLayout.channelCount)ch)")
        } else {
            outFormat = nil
            envFormat = nil
            print("[SoundEngine] engine output: \(outputChannels) ch @ \(Int(rate)) Hz (Stereo)")
        }

        // Configure 3D listener at origin looking north (-Z), +X right, +Y up.
        // Sim already computes exact distance falloff & rock obstruction, so disable extra rolloff
        // and let AVAudioEnvironmentNode deliver pure 360° speaker panning + multichannel 3D reverb.
        environment.listenerPosition = AVAudio3DPoint(x: 0, y: 0, z: 0)
        environment.listenerAngularOrientation = AVAudio3DAngularOrientation(yaw: 0, pitch: 0, roll: 0)
        environment.distanceAttenuationParameters.distanceAttenuationModel = .inverse
        environment.distanceAttenuationParameters.referenceDistance = 1.5
        environment.distanceAttenuationParameters.rolloffFactor = 0.0
        environment.reverbParameters.enable = true
        environment.reverbParameters.level = -14
        environment.reverbParameters.loadFactoryReverbPreset(.smallRoom)
        environment.outputVolume = spatialBusLevel

        ambMixer.outputVolume = ambVolumeLevel
        musicMixer.outputVolume = musicBaseVolume * surroundMusicTrim
        stingerMixer.outputVolume = musicBaseVolume
        masterBus.outputVolume = isSurround ? 0.92 : 1.0

        musicReverb.loadFactoryPreset(.largeHall2)
        // Pre-baked music already has studio stereo reverb; only enable hardware reverb on dry JS fallback.
        musicReverb.wetDryMix = audioAssetsDir == nil ? 32 : 0

        let mainMixer = engine.mainMixerNode
        engine.connect(environment, to: masterBus, format: envFormat)
        engine.connect(ambMixer, to: masterBus, format: nil)
        engine.connect(musicMixer, to: musicReverb, format: nil)
        engine.connect(musicReverb, to: masterBus, format: nil)
        engine.connect(stingerMixer, to: masterBus, format: nil)

        if isSurround {
            // Keep discrete 5.1 / 7.1 / Atmos channel layout intact all the way to the hardware output
            // (explicitly connecting mainMixer -> outputNode prevents an implicit stereo downmix).
            engine.connect(masterBus, to: mainMixer, format: outFormat)
            engine.connect(mainMixer, to: engine.outputNode, format: outFormat)
            attachRearRenderer(format: outFormat!)
            attachDirectPanner(layout: outFormat!.channelLayout!)
        } else {
            engine.attach(limiter)
            engine.connect(masterBus, to: limiter, format: nil)
            engine.connect(limiter, to: mainMixer, format: nil)
            AudioUnitSetParameter(limiter.audioUnit, kLimiterParam_AttackTime, kAudioUnitScope_Global, 0, 0.003, 0)
            AudioUnitSetParameter(limiter.audioUnit, kLimiterParam_DecayTime, kAudioUnitScope_Global, 0, 0.06, 0)
            AudioUnitSetParameter(limiter.audioUnit, kLimiterParam_PreGain, kAudioUnitScope_Global, 0, 0, 0)
        }

        // Mono 44100 Hz 3D SFX voice pool feeding `environment` with `.auto` spatial rendering.
        let monoFormat = AVAudioFormat(standardFormatWithSampleRate: Self.effectRate, channels: 1)!
        for _ in 0..<Self.voiceCount {
            let node = AVAudioPlayerNode()
            node.renderingAlgorithm = spatialAlgorithm
            node.sourceMode = .spatializeIfMono
            node.reverbBlend = spaceReverbBlend
            engine.attach(node)
            engine.connect(node, to: environment, format: monoFormat)
            sfxPlayers.append(node)
        }

        ensureMusicTimer()

        do {
            try engine.start()
            started = true
        } catch {
            print("[SoundEngine] engine start failed: \(error)")
            started = false
        }
    }

    /// `play()` throws an uncatchable exception on a node with no output connection (for
    /// instance after the engine rebuilt its graph); log it and skip instead of crashing.
    private func safePlay(_ node: AVAudioPlayerNode, _ site: String) {
        guard node.engine != nil, !engine.outputConnectionPoints(for: node, outputBus: 0).isEmpty else {
            print("[SoundEngine] skipped play on disconnected player (\(site))")
            return
        }
        node.play()
    }

    /// Start an effect on a pooled player, cutting off whatever it still had. `stop()` would do that
    /// too, but it waits for the audio thread, and a busy fight then held the main thread 50 to 100 ms.
    private func start(_ buffer: AVAudioPCMBuffer, on player: AVAudioPlayerNode, _ site: String) {
        player.scheduleBuffer(buffer, at: nil, options: .interrupts, completionHandler: nil)
        if !player.isPlaying { safePlay(player, site) }
    }

    // MARK: Offline rendering (harness only)

    /// Renders `seconds` of output in manual rendering mode, advancing the music fades as the
    /// app's 30 Hz timer would. Returns nil outside manual mode.
    func renderOffline(seconds: Double) -> AVAudioPCMBuffer? {
        guard manualFormat != nil, ensureStarted() else { return nil }
        let fmt = engine.manualRenderingFormat
        let total = AVAudioFrameCount(seconds * fmt.sampleRate)
        guard let out = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: total),
              let chunk = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: engine.manualRenderingMaximumFrameCount) else { return nil }
        let step = AVAudioFrameCount(fmt.sampleRate / 30)
        while out.frameLength < total {
            stepMusicFade()
            let n = min(step, total - out.frameLength, chunk.frameCapacity)
            guard (try? engine.renderOffline(n, to: chunk)) == .success else { break }
            for c in 0..<Int(fmt.channelCount) {
                (out.floatChannelData![c] + Int(out.frameLength)).update(from: chunk.floatChannelData![c], count: Int(chunk.frameLength))
            }
            out.frameLength += chunk.frameLength
        }
        return out
    }

    // MARK: Bus meters (--audio-levels)

    /// Logs each bus's RMS and peak (dBFS, all channels) every 2 s, so the balance between
    /// effects, beds and music can be read off the device instead of guessed.
    private func startLevelMeters() {
        let buses: [(String, AVAudioNode)] = [("sfx3d", environment), ("beds", ambMixer), ("music", musicReverb), ("sting", stingerMixer), ("master", masterBus)] + (rear.map { [("rear", $0.node as AVAudioNode)] } ?? [])
        var meters: [(String, LevelMeter)] = []
        for (name, node) in buses {
            let m = LevelMeter()
            meters.append((name, m))
            node.installTap(onBus: 0, bufferSize: 4096, format: nil, block: LevelMeter.tapBlock(m))
            tappedNodes.append(node)
        }
        debugTimers.append(Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [meters] _ in
            var line = "[Levels]"
            for (name, m) in meters {
                m.lock.lock()
                let rms = m.n > 0 ? sqrt(m.sum / Double(m.n)) : 0
                line += String(format: " %@ %.1f/%.1f", name, 20 * log10(max(rms, 1e-6)), 20 * log10(max(Double(m.peak), 1e-6)))
                m.sum = 0; m.n = 0; m.peak = 0
                m.lock.unlock()
            }
            print(line + " dBFS rms/peak")
        })
    }

    // MARK: Speaker test (--speaker-test)

    /// Two passes, logged as they play:
    /// 1. A tone in each hardware channel in turn, written straight to the output layout:
    ///    checks the channel order and that every speaker is wired.
    /// 2. A click circling the listener through eight positions via the environment node:
    ///    checks the spatial renderer on its own.
    private func runSpeakerTest() {
        let rate = engine.outputNode.outputFormat(forBus: 0).sampleRate > 0 ? engine.outputNode.outputFormat(forBus: 0).sampleRate : 48000
        var t = 1.5
        if let fmt = surroundOutFormat {
            let tag = fmt.channelLayout?.layoutTag ?? 0
            let names: [String] = tag == kAudioChannelLayoutTag_MPEG_7_1_C
                ? ["L", "R", "C", "LFE", "Ls", "Rs", "Rls", "Rrs"]
                : tag == kAudioChannelLayoutTag_MPEG_5_1_A ? ["L", "R", "C", "LFE", "Ls", "Rs"]
                : (0..<Int(fmt.channelCount)).map { "ch\($0)" }
            print("[SpeakerTest] pass 1: \(fmt.channelCount) ch, layout tag \(tag)")
            let player = AVAudioPlayerNode()
            engine.attach(player)
            engine.connect(player, to: engine.mainMixerNode, format: fmt)
            for ch in 0..<Int(fmt.channelCount) {
                guard let buf = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: AVAudioFrameCount(rate * 0.7)) else { continue }
                buf.frameLength = buf.frameCapacity
                let n = Int(buf.frameLength)
                let freq = ch == 3 ? 60.0 : 440.0
                if let data = buf.floatChannelData?[ch] {
                    for i in 0..<n {
                        let env = min(1, Double(i) / 400) * min(1, Double(n - i) / 400)
                        data[i] = Float(sin(2 * .pi * freq * Double(i) / rate) * 0.3 * env)
                    }
                }
                let name = ch < names.count ? names[ch] : "ch\(ch)"
                DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                    guard self != nil else { return }
                    print("[SpeakerTest] channel \(ch): \(name)")
                    player.scheduleBuffer(buf, at: nil, options: [], completionHandler: nil)
                    self?.safePlay(player, "line 325")
                }
                t += 1.2
            }
        } else {
            print("[SpeakerTest] stereo route: skipping channel pass")
        }
        t += 1.0
        let angles = ["front", "front-right", "right", "back-right", "back", "back-left", "left", "front-left"]
        let mono = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1)!
        let click = AVAudioPlayerNode()
        click.renderingAlgorithm = spatialAlgorithm
        click.sourceMode = .spatializeIfMono
        click.reverbBlend = 0
        engine.attach(click)
        engine.connect(click, to: environment, format: mono)
        guard let burst = AVAudioPCMBuffer(pcmFormat: mono, frameCapacity: AVAudioFrameCount(rate * 0.25)) else { return }
        burst.frameLength = burst.frameCapacity
        if let d = burst.floatChannelData?[0] {
            var seed: UInt32 = 1
            for i in 0..<Int(burst.frameLength) {
                seed = seed &* 1664525 &+ 1013904223
                let noise = Double(seed >> 8) / Double(1 << 24) * 2 - 1
                d[i] = Float(noise * 0.5 * exp(-Double(i) / (rate * 0.06)))
            }
        }
        // Pass 2 measures as well as plays: a tap on the main mixer (the hardware layout) logs each
        // channel's level per position, once per rendering algorithm, so the panner can be checked on the device.
        let meter = ChannelMeter()
        engine.mainMixerNode.installTap(onBus: 0, bufferSize: 2048, format: nil, block: ChannelMeter.tapBlock(meter))
        let algos: [(String, AVAudio3DMixingRenderingAlgorithm)] = [("soundField", .soundField), ("auto", .auto), ("equalPower", .equalPowerPanning)]
        for (algoName, algo) in algos {
            DispatchQueue.main.asyncAfter(deadline: .now() + t - 0.5) {
                click.renderingAlgorithm = algo
                print("[SpeakerTest] pass 2 (\(algoName)): click circling clockwise from front")
            }
            for (k, label) in angles.enumerated() {
                let a = Double(k) * .pi / 4
                let pos = AVAudio3DPoint(x: Float(sin(a) * 3), y: 0, z: Float(-cos(a) * 3))
                DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                    guard self != nil else { return }
                    _ = meter.take()
                    click.position = pos
                    for r in 0..<3 { click.scheduleBuffer(burst, at: nil, options: [], completionHandler: nil); _ = r }
                    self?.safePlay(click, "line 360")
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + t + 1.0) {
                    let levels = meter.take().map { String(format: "%6.1f", $0) }.joined(separator: " ")
                    print("[SpeakerTest] \(algoName) \(label.padding(toLength: 11, withPad: " ", startingAt: 0)) dB per channel: \(levels)")
                }
                t += 1.2
            }
        }
        // The path effects take on surround routes: panned by hand between speakers.
        if let dfmt = directFormat, let dburst = AVAudioPCMBuffer(pcmFormat: AVAudioFormat(standardFormatWithSampleRate: dfmt.sampleRate, channels: 1)!, frameCapacity: AVAudioFrameCount(dfmt.sampleRate * 0.25)) {
            dburst.frameLength = dburst.frameCapacity
            if let d = dburst.floatChannelData?[0] {
                var seed: UInt32 = 1
                for i in 0..<Int(dburst.frameLength) {
                    seed = seed &* 1664525 &+ 1013904223
                    let noise = Double(seed >> 8) / Double(1 << 24) * 2 - 1
                    d[i] = Float(noise * 0.5 * exp(-Double(i) / (dfmt.sampleRate * 0.06)))
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + t - 0.5) { print("[SpeakerTest] pass 3 (direct): click circling clockwise from front") }
            for (k, label) in angles.enumerated() {
                let a = Double(k) * .pi / 4
                DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in
                    _ = meter.take()
                    for r in 0..<3 {
                        DispatchQueue.main.asyncAfter(deadline: .now() + Double(r) * 0.25) {
                            _ = self?.playDirect(dburst, event: nil, gain: 1, x: Float(sin(a) * 3), z: Float(-cos(a) * 3))
                        }
                    }
                }
                DispatchQueue.main.asyncAfter(deadline: .now() + t + 1.0) {
                    let levels = meter.take().map { String(format: "%6.1f", $0) }.joined(separator: " ")
                    print("[SpeakerTest] direct \(label.padding(toLength: 11, withPad: " ", startingAt: 0)) dB per channel: \(levels)")
                }
                t += 1.2
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + t) { [weak self] in self?.engine.mainMixerNode.removeTap(onBus: 0) }
        DispatchQueue.main.asyncAfter(deadline: .now() + t) { print("[SpeakerTest] done") }
    }

    var isRunning: Bool { engine.isRunning }

    #if os(iOS)
    func setHeadTracking(_ enabled: Bool) {
        if #available(iOS 18, *) {
            environment.isListenerHeadTrackingEnabled = enabled
            if !enabled {
                environment.listenerAngularOrientation = AVAudio3DAngularOrientation(yaw: 0, pitch: 0, roll: 0)
            }
        }
    }
    #endif

    // A closed game won't resume. Release observers as well as the audio graph.
    func close() {
        for observer in [routeObserver, interruptionObserver, configObserver].compactMap({ $0 }) {
            NotificationCenter.default.removeObserver(observer)
        }
        routeObserver = nil
        interruptionObserver = nil
        configObserver = nil
        for timer in debugTimers { timer.invalidate() }
        debugTimers.removeAll()
        for node in tappedNodes { node.removeTap(onBus: 0) }
        tappedNodes.removeAll()
        directCache.removeAll()
        directCacheOrder.removeAll()
        stop()
    }

    func stop() {
        musicTimer?.invalidate()
        musicTimer = nil
        slots.removeAll()
        sfxPending.removeAll()
        for p in directPlayers { p.stop() }
        for p in sfxPlayers { p.stop() }
        for p in ambPlayers.values { p.stop(); p.volume = 0 }
        for p in musicPlayers.values { p.stop() }
        stingerPlayer?.stop()
        engine.stop()
        started = false
    }

    /// Main-thread time the last second's messages took, and the longest one (ms), for `--audio-watch`.
    private var messageMs = (total: 0.0, longest: 0.0)

    func handleHostMessage(_ json: String) {
        let began = CACurrentMediaTime()
        defer {
            let ms = (CACurrentMediaTime() - began) * 1000
            messageMs = (messageMs.total + ms, max(messageMs.longest, ms))
        }
        guard let data = json.data(using: .utf8),
              let msg = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = msg["type"] as? String else { return }

        let effectKeys = msg["effectKeys"] as? [String] ?? []
        func effectKey(_ index: Int, _ fallback: String) -> String { index < effectKeys.count ? effectKeys[index] : fallback }
        let priorities = msg["priorities"] as? [Int] ?? []
        func priority(_ index: Int) -> Int { index < priorities.count ? priorities[index] : 1 }
        switch type {
        case "events":
            if let list = msg["list"] as? [String] {
                let hasStinger = list.contains { Self.musicStingers.contains($0) }
                for (i, event) in list.enumerated() {
                    if Self.musicStingers.contains(event) {
                        playStinger(event)
                    } else if hasStinger && Self.supersededByStinger.contains(event) {
                        continue
                    } else {
                        // UI / hero-centered events: clean front-center, dry.
                        playSfx(effectKey(i, event), gain: 0.7, x: 0, y: 0, z: -1.5, reverb: 0, priority: priority(i))
                    }
                }
            }
        case "soundCues":
            if let list = msg["list"] as? [[String: Any]] {
                for (i, cue) in list.enumerated() {
                    guard let event = cue["event"] as? String else { continue }
                    let gain = Float(cue["gain"] as? Double ?? 0.7)
                    let pan = Float(cue["pan"] as? Double ?? 0)
                    let muffle = Float(cue["muffle"] as? Double ?? 0)
                    let dx = Float(cue["dx"] as? Double ?? Double(pan))
                    let dy = Float(cue["dy"] as? Double ?? 0.25)
                    let dz = Float(cue["dz"] as? Double ?? 0)
                    // Map Little Fire world (+X right, +Y north/up, +Z elevation) into
                    // Apple 3D listener space (+X right, +Y up, -Z in front, +Z behind).
                    // Cache each rendered voice separately, including on surround routes.
                    let take = cue["take"] as? Int ?? 0
                    let key = take > 0 ? "\(event)#\(take)" : event
                    playSfx(effectKey(i, key), gain: gain * (1 - muffle * 0.45), x: dx * 8.0, y: dz * 4.0, z: -dy * 8.0, reverb: spaceReverbBlend, priority: priority(i))
                }
            }
        case "echo":
            guard let event = msg["event"] as? String,
                  let delay = msg["delayMs"] as? Double,
                  let gain = msg["gain"] as? Double,
                  let pan = msg["pan"] as? Double else { return }
            DispatchQueue.main.asyncAfter(deadline: .now() + delay / 1000) { [weak self] in
                self?.playSfx(event, gain: Float(gain), x: Float(pan) * 8, y: 0, z: -2, reverb: 0, priority: 0)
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
                #if os(iOS)
                if let tracking = fx["headTracking"] as? Bool { setHeadTracking(tracking) }
                #endif
                if let sfx = fx["sfxVolume"] as? Double {
                    sfxVolumeLevel = Float(sfx) * Self.busLevel
                    environment.outputVolume = spatialBusLevel
                    updateAmbience(lastAmbience)
                }
                if let amb = fx["ambienceVolume"] as? Double {
                    ambVolumeLevel = Float(amb) * Self.busLevel
                    ambMixer.outputVolume = ambVolumeLevel
                    updateAmbience(lastAmbience)
                }
                if let mus = fx["musicVolume"] as? Double {
                    musicBaseVolume = Float(mus) * Self.musicBusLevel
                    musicMixer.outputVolume = musicBaseVolume * musicDuck * surroundMusicTrim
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
            environment.reverbParameters.loadFactoryReverbPreset(.cathedral)
            environment.reverbParameters.level = -2
            spaceReverbBlend = 0.56
        case "cave":
            environment.reverbParameters.loadFactoryReverbPreset(.largeHall2)
            environment.reverbParameters.level = -4
            spaceReverbBlend = 0.48
        case "crypt":
            environment.reverbParameters.loadFactoryReverbPreset(.mediumChamber)
            environment.reverbParameters.level = -6
            spaceReverbBlend = 0.40
        case "ruins":
            environment.reverbParameters.loadFactoryReverbPreset(.mediumHall)
            environment.reverbParameters.level = -10
            spaceReverbBlend = 0.24
        default:
            environment.reverbParameters.loadFactoryReverbPreset(.smallRoom)
            environment.reverbParameters.level = -14
            spaceReverbBlend = 0.14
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
        // A player keeps saying it is playing after its engine stopped (a call, Siri) but stays silent
        // once the engine is back, so clear them all; effects start afresh and the loops pick up.
        for p in sfxPlayers + directPlayers { p.stop() }
        for p in ambPlayers.values { p.stop() }
        for p in musicPlayers.values { p.stop() }
        do {
            try engine.start()
            started = true
            return true
        } catch {
            return false
        }
    }

    private func playSfx(_ event: String, gain: Float, x: Float, y: Float, z: Float, reverb: Float, priority: Int) {
        guard gain > 0.01 else { return }
        if let buffer = sfxCache[event] ?? Self.loadCachedEffect(event) {
            sfxCache[event] = buffer
            scheduleSfx(buffer, event: event, gain: gain, x: x, y: y, z: z, reverb: reverb, priority: priority)
            return
        }
        // Coalesce synthesis, preserving each listener position during a cold start.
        let request = PendingEffect(gain: gain, x: x, y: y, z: z, reverb: reverb, priority: priority, at: CACurrentMediaTime())
        if sfxPending[event] != nil {
            if sfxPending[event]!.count < 8 { sfxPending[event]!.append(request) }
            else { staleEffects += 1 }
            return
        }
        sfxPending[event] = [request]
        renderAudio("renderSfx", event) { [weak self] rate, bytes in
            guard let self else { return }
            let requests = self.sfxPending.removeValue(forKey: event) ?? []
            guard rate == Self.effectRate, let buffer = Self.makeMonoBuffer(rate: rate, bytes: bytes) else {
                self.staleEffects += requests.count
                self.lateEffects.append(event + " (no sound)")
                return
            }
            self.sfxCache[event] = buffer
            Self.saveCachedEffect(event, bytes: bytes)
            let now = CACurrentMediaTime()
            for r in requests {
                guard now - r.at < 0.25 else {
                    self.staleEffects += 1
                    self.lateEffects.append(String(format: "%@ (%.0f ms)", event, (now - r.at) * 1000))
                    continue
                }
                self.scheduleSfx(buffer, event: event, gain: r.gain, x: r.x, y: r.y, z: r.z, reverb: r.reverb, priority: r.priority)
            }
        }
    }

    private func scheduleSfx(_ buffer: AVAudioPCMBuffer, event: String, gain: Float, x: Float, y: Float, z: Float, reverb: Float, priority: Int) {
        guard ensureStarted(), !sfxPlayers.isEmpty else { return }
        let secs = Double(buffer.frameLength) / buffer.format.sampleRate
        guard let slot = pickVoice(seconds: secs, priority: priority) else { return }
        let player = sfxPlayers[slot]
        player.volume = max(0, min(1.2, gain))
        #if os(iOS)
        player.volume *= sfxVolumeLevel
        #endif
        player.position = AVAudio3DPoint(x: x, y: y, z: z)
        player.reverbBlend = reverb
        // On surround the direct sound is panned by hand; the environment adds only the room.
        let direct = playDirect(buffer, event: event, gain: gain, x: x, z: z, slot: slot)
        player.obstruction = direct ? -100 : 0
        if direct && reverb < 0.01 { return }
        start(buffer, on: player, "sfx")
    }

    /// Dry and room paths share a slot so one steal cuts the same sound on both.
    private struct Slot {
        var end: CFTimeInterval = 0
        var priority = 0
    }
    private var slots: [Slot] = []

    private func pickVoice(seconds: Double, priority: Int) -> Int? {
        if slots.isEmpty { slots = Array(repeating: Slot(), count: Self.voiceCount) }
        let now = CACurrentMediaTime()
        let free = slots.indices.lazy.map { (self.nextVoice + $0) % Self.voiceCount }.first { slots[$0].end <= now }
        let index: Int
        if let free { index = free }
        else {
            guard let victim = slots.indices.min(by: {
                (slots[$0].priority, slots[$0].end) < (slots[$1].priority, slots[$1].end)
            }), slots[victim].priority <= priority else {
                staleEffects += 1
                refusedEffects += 1
                return nil
            }
            index = victim
            voiceSteals += 1
        }
        nextVoice = (index + 1) % Self.voiceCount
        slots[index] = Slot(end: now + seconds, priority: priority)
        return index
    }

    // MARK: Direct surround panning

    /// Level of the hand-panned path against the environment node's, so effects keep their
    /// loudness when the route turns surround (from the offline harness: same total energy, front).
    private static let directLevel: Float = 0.76

    private func attachDirectPanner(layout: AVAudioChannelLayout) {
        // Ear-level speakers only: LFE and heights stay out of the effects ring.
        var ring: [(ch: Int, az: Float)] = []
        for (i, label) in hwLabels.enumerated() {
            switch label {
            case kAudioChannelLabel_Left: ring.append((i, -30))
            case kAudioChannelLabel_Right: ring.append((i, 30))
            case kAudioChannelLabel_Center: ring.append((i, 0))
            case kAudioChannelLabel_LeftSurround: ring.append((i, -110))
            case kAudioChannelLabel_RightSurround: ring.append((i, 110))
            case kAudioChannelLabel_RearSurroundLeft where !layoutGuessed: ring.append((i, -150))
            case kAudioChannelLabel_RearSurroundRight where !layoutGuessed: ring.append((i, 150))
            default: break
            }
        }
        guard ring.count >= 4 else {
            print("[SoundEngine] direct panning off: speakers \(hwLabels)")
            return
        }
        speakerRing = ring.sorted { $0.az < $1.az }
        // Effects are 44.1 kHz; the mixer converts to the hardware rate.
        let fmt = AVAudioFormat(standardFormatWithSampleRate: Self.effectRate, channelLayout: layout)
        directFormat = fmt
        for _ in 0..<Self.voiceCount {
            let node = AVAudioPlayerNode()
            engine.attach(node)
            engine.connect(node, to: engine.mainMixerNode, format: fmt)
            directPlayers.append(node)
        }
        print("[SoundEngine] direct panning over \(speakerRing.map { "ch\($0.ch)@\(Int($0.az))" })")
    }

    /// Constant-power gains for a source at `az` degrees between the two ring speakers around it.
    private func ringGains(az: Float) -> [(ch: Int, g: Float)] {
        let ring = speakerRing
        for i in 0..<ring.count {
            let a = ring[i], b = ring[(i + 1) % ring.count]
            var span = b.az - a.az
            if span <= 0 { span += 360 }
            var d = az - a.az
            if d < 0 { d += 360 }
            if d <= span {
                let t = d / span * .pi / 2
                return [(a.ch, cos(t)), (b.ch, sin(t))]
            }
        }
        return [(ring[0].ch, 1)]
    }

    /// Plays a mono effect panned by hand on a surround route; false when this route has no ring.
    /// `event` enables the direct cache: repeats from the same direction reuse
    /// one render. Nil (diagnostics) always renders. The effect gain is not
    /// baked in — it stays on the player's volume — so the key needs only the
    /// event and the quantized azimuth.
    private func playDirect(_ mono: AVAudioPCMBuffer, event: String?, gain: Float, x: Float, z: Float, slot: Int = 0) -> Bool {
        guard let fmt = directFormat, !directPlayers.isEmpty, mono.format.channelCount == 1,
              mono.format.sampleRate == fmt.sampleRate, let src = mono.floatChannelData?[0] else { return false }
        // Listener space: -Z ahead, +X right. Right on top of the listener there is no direction.
        let az = (x == 0 && z == 0) ? 0 : atan2(x, -z) * 180 / .pi
        if let event {
            let norm = (az.truncatingRemainder(dividingBy: 360) + 360).truncatingRemainder(dividingBy: 360)
            let key = "\(event)#\(Int(norm / Self.azimuthBucket))"
            if let cached = directCache[key] {
                playDirectBuffer(cached, gain: gain, slot: slot)
                return true
            }
            guard let rendered = renderDirect(mono: mono, src: src, format: fmt, az: az) else { return false }
            if directCacheOrder.count >= Self.directCacheMax, let oldest = directCacheOrder.first {
                directCacheOrder.removeFirst()
                directCache.removeValue(forKey: oldest)
            }
            directCache[key] = rendered
            directCacheOrder.append(key)
            playDirectBuffer(rendered, gain: gain, slot: slot)
            return true
        }
        guard let rendered = renderDirect(mono: mono, src: src, format: fmt, az: az) else { return false }
        playDirectBuffer(rendered, gain: gain, slot: slot)
        return true
    }

    /// Allocates and fills one hand-panned buffer with Accelerate, so even a
    /// cache miss stays in the tens of microseconds instead of a per-sample
    /// Swift loop over up to ~176k frames on the main thread.
    private func renderDirect(mono: AVAudioPCMBuffer, src: UnsafePointer<Float>, format: AVAudioFormat, az: Float) -> AVAudioPCMBuffer? {
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: mono.frameLength),
              let dst = out.floatChannelData else { return nil }
        out.frameLength = mono.frameLength
        let n = Int(mono.frameLength)
        for ch in 0..<Int(format.channelCount) { memset(dst[ch], 0, n * MemoryLayout<Float>.size) }
        for (ch, g) in ringGains(az: az) where g > 0.0001 {
            var gain = g
            vDSP_vsmul(src, 1, &gain, dst[ch], 1, vDSP_Length(n))
        }
        return out
    }

    private func playDirectBuffer(_ out: AVAudioPCMBuffer, gain: Float, slot: Int) {
        let player = directPlayers[slot]
        player.volume = max(0, min(1.2, gain)) * sfxVolumeLevel * surroundGain * Self.directLevel
        start(out, on: player, "direct sfx")
    }

    private func updateAmbience(_ levels: [String: Any]) {
        lastAmbience = levels
        // Headphones expose two channels. Let .auto render directional sources
        // binaurally there and choose the appropriate stereo mix on speakers.
        #if os(iOS)
        let spatializeBeds = true
        #else
        let spatializeBeds = outputChannels > 2
        #endif
        for layer in Self.ambienceLayers {
            let targetVol = Float(levels[layer] as? Double ?? 0)
            let pan = Float(levels["\(layer)Pan"] as? Double ?? 0)
            let dirY = Float(levels["\(layer)DirY"] as? Double ?? 0.25)
            let isSpatial = spatializeBeds && Self.spatialBeds.contains(layer)

            if let player = ambPlayers[layer] {
                let envOut = max(0.001, environment.outputVolume)
                if isSpatial {
                    let ambScale = ambVolumeLevel / envOut
                    bedTargets[layer] = max(0, min(1.8, targetVol * ambScale * 1.15))
                    player.position = AVAudio3DPoint(x: pan * 6.0, y: 0, z: -dirY * 6.0)
                } else {
                    bedTargets[layer] = max(0, min(1, targetVol * (outputChannels > 2 ? 0.82 : 1.0)))
                    player.pan = max(-1, min(1, pan))
                }
                if targetVol > 0.004 && !player.isPlaying, ensureStarted(), let buf = ambBuffers[layer] {
                    player.scheduleBuffer(buf, at: nil, options: .loops, completionHandler: nil)
                    safePlay(player, "line 546")
                }
                // Keep rear-surround wrap in lockstep for enveloping weather/room beds.
                rear?.setTarget("bed:" + layer, targetVol > 0.004 ? targetVol * ambVolumeLevel * Self.bedRearLevel : 0)
            } else if targetVol > 0.004 && !ambPending.contains(layer) {
                if let baked = loadBakedAudio(sub: "ambience", name: layer), ensureStarted() {
                    attachAmbienceLayer(layer, stereoBuffer: baked, spatial: isSpatial)
                    updateAmbience(lastAmbience)
                    continue
                }
                ambPending.insert(layer)
                renderAudio("renderAmbienceStereo", layer) { [weak self] rate, bytes in
                    guard let self else { return }
                    self.ambPending.remove(layer)
                    guard let stereo = Self.makeStereoBuffer(rate: rate, bytes: bytes),
                          self.ensureStarted() else { return }
                    self.attachAmbienceLayer(layer, stereoBuffer: stereo, spatial: isSpatial)
                    self.updateAmbience(self.lastAmbience)
                }
            }
        }
    }

    private func attachAmbienceLayer(_ layer: String, stereoBuffer: AVAudioPCMBuffer, spatial: Bool) {
        let node = AVAudioPlayerNode()
        engine.attach(node)
        if spatial, let mono = Self.downmixToMono(stereoBuffer) {
            node.renderingAlgorithm = spatialAlgorithm
            node.sourceMode = .spatializeIfMono
            node.reverbBlend = 0.08
            engine.connect(node, to: environment, format: mono.format)
            ambBuffers[layer] = mono
        } else {
            engine.connect(node, to: ambMixer, format: stereoBuffer.format)
            ambBuffers[layer] = stereoBuffer
            // On 5.1/7.1/Atmos, also feed swapped decorrelated L/R channels into rear-left & rear-right
            // so rain, blizzard, wind, night crickets, and cave air genuinely wrap around the room.
            rear?.add("bed:" + layer, stereoBuffer)
        }
        node.volume = 0
        ambPlayers[layer] = node
    }

    private func updateMusic(_ levels: [String: Any]) {
        // Music alone (the title screen) must bring the engine and fade timer back after a stop.
        if levels.values.contains(where: { ($0 as? Double ?? 0) > 0.004 }) { _ = ensureStarted() }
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

        // On multichannel routes, add a subtle rear-hall surround bleed (~−8 dB) so the Nordic score
        // blooms naturally into the room while keeping lead instruments anchored in front.
        rear?.add("music:" + track, buffer)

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

    /// Rendered effects, kept between launches: a first play that has to wait for its render comes too
    /// late to be heard. The folder belongs to one build of the app, since the next may sound different.
    private static let effectCacheDir: URL? = {
        let files = FileManager.default
        guard let base = files.urls(for: .cachesDirectory, in: .userDomainMask).first,
              let app = Bundle.main.executableURL,
              let built = (try? files.attributesOfItem(atPath: app.path))?[.modificationDate] as? Date else { return nil }
        // The Mac prototype loads the game, and with it the sounds' recipes, from outside the app.
        let arguments = ProcessInfo.processInfo.arguments
        let script = arguments.firstIndex(of: "--script").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
        let scriptBuilt = script.flatMap { (try? files.attributesOfItem(atPath: $0))?[.modificationDate] as? Date }
        let prefix = "alittlefire-effects-", name = prefix + String(Int(max(built, scriptBuilt ?? built).timeIntervalSince1970))
        for old in (try? files.contentsOfDirectory(atPath: base.path)) ?? [] where old.hasPrefix(prefix) && old != name {
            try? files.removeItem(at: base.appendingPathComponent(old))
        }
        let dir = base.appendingPathComponent(name, isDirectory: true)
        try? files.createDirectory(at: dir, withIntermediateDirectories: true)
        return dir
    }()

    private static func loadCachedEffect(_ key: String) -> AVAudioPCMBuffer? {
        guard let url = effectCacheDir?.appendingPathComponent(key + ".pcm"), let data = try? Data(contentsOf: url) else { return nil }
        return makeMonoBuffer(rate: effectRate, bytes: data)
    }

    private static func saveCachedEffect(_ key: String, bytes: Data) {
        guard let url = effectCacheDir?.appendingPathComponent(key + ".pcm") else { return }
        DispatchQueue.global(qos: .utility).async { try? bytes.write(to: url, options: .atomic) }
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
        safePlay(player, "line 732")
        let secs = Double(buffer.frameLength) / buffer.format.sampleRate
        musicDuckUntil = max(musicDuckUntil, CACurrentMediaTime() + secs * 0.78)
        print(String(format: "[SoundEngine] stinger: %@ (%.1fs)", id, secs))
    }

    private func stepMusicFade() {
        let dt: Float = 1.0 / 30.0
        // Use the existing 30 Hz mixer clock. Stop a loop only once its tail is silent.
        for (layer, player) in ambPlayers where player.isPlaying {
            let target = bedTargets[layer] ?? 0
            let current = player.volume
            let rate: Float = target < current ? 6 : 3
            player.volume = current + (target - current) * (1 - exp(-rate * dt))
            if target <= 0.004 && player.volume <= 0.005 {
                player.volume = 0
                player.stop()
            }
        }
        let duckTarget: Float = CACurrentMediaTime() < musicDuckUntil ? 0.28 : 1.0
        let duckRate: Float = duckTarget < musicDuck ? 12.0 : 2.2
        musicDuck += (duckTarget - musicDuck) * (1 - exp(-duckRate * dt))
        musicMixer.outputVolume = musicBaseVolume * musicDuck * surroundMusicTrim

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
                safePlay(player, "line 758")
            } else if clamped <= 0.002 && player.isPlaying {
                player.stop()
            }
            rear?.setTarget("music:" + track, clamped > 0.002 ? clamped * musicBaseVolume * musicDuck * surroundMusicTrim * Self.musicRearLevel : 0)
        }
    }

    // MARK: Rear sends

    /// Rear copies of music and beds, relative to their front level. They go straight into the
    /// rear speaker channels (not through the 3D panner, which split them across four speakers
    /// and left each rear ~11 dB under the front).
    private static let musicRearLevel: Float = 1.0
    private static let bedRearLevel: Float = 1.0

    /// Speaker labels of the hardware output, in channel order (empty on stereo).
    private var hwLabels: [AudioChannelLabel] = []

    /// Where rear sends go: the rear-surround pair on 7.1, otherwise the surround pair
    /// (5.1 and 5.1.2, where channels 6/7 are height speakers).
    private var rearLabels: (AudioChannelLabel, AudioChannelLabel) {
        !layoutGuessed && hwLabels.contains(kAudioChannelLabel_RearSurroundLeft)
            ? (kAudioChannelLabel_RearSurroundLeft, kAudioChannelLabel_RearSurroundRight)
            : (kAudioChannelLabel_LeftSurround, kAudioChannelLabel_RightSurround)
    }

    /// Per-channel labels for a layout given as a tag or as channel descriptions.
    private static func channelLabels(_ layout: AVAudioChannelLayout) -> [AudioChannelLabel] {
        var tag = layout.layoutTag
        var size = UInt32(0)
        if tag != kAudioChannelLayoutTag_UseChannelDescriptions {
            // Expand a tag into descriptions.
            guard AudioFormatGetPropertyInfo(kAudioFormatProperty_ChannelLayoutForTag, UInt32(MemoryLayout<AudioChannelLayoutTag>.size), &tag, &size) == noErr else { return [] }
            let raw = UnsafeMutableRawPointer.allocate(byteCount: Int(size), alignment: 8)
            defer { raw.deallocate() }
            guard AudioFormatGetProperty(kAudioFormatProperty_ChannelLayoutForTag, UInt32(MemoryLayout<AudioChannelLayoutTag>.size), &tag, &size, raw) == noErr else { return [] }
            return descriptions(raw.assumingMemoryBound(to: AudioChannelLayout.self))
        }
        return descriptions(layout.layout)
    }

    private static func descriptions(_ p: UnsafePointer<AudioChannelLayout>) -> [AudioChannelLabel] {
        let n = Int(p.pointee.mNumberChannelDescriptions)
        let base = UnsafeRawPointer(p).advanced(by: MemoryLayout<AudioChannelLayout>.offset(of: \.mChannelDescriptions)!)
            .assumingMemoryBound(to: AudioChannelDescription.self)
        return (0..<n).map { base[$0].mChannelLabel }
    }

    /// One source node in the hardware layout; the speaker test proved that writing straight into
    /// that layout reaches every speaker. Mixers dropped speaker labels and converter channel maps
    /// were ignored (`docs/plans/little-fire-tv-surround.md`).
    private func attachRearRenderer(format: AVAudioFormat) {
        guard let li = hwLabels.firstIndex(of: rearLabels.0), let ri = hwLabels.firstIndex(of: rearLabels.1) else {
            print("[SoundEngine] no surround pair in \(hwLabels); rear sends off")
            return
        }
        let r = RearRenderer(format: format, left: li, right: ri)
        engine.attach(r.node)
        engine.connect(r.node, to: engine.mainMixerNode, format: format)
        rear = r
        print("[SoundEngine] rear sends -> channels \(li),\(ri)")
    }

    private static func downmixToMono(_ stereo: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        guard stereo.format.channelCount == 2,
              let srcL = stereo.floatChannelData?[0],
              let srcR = stereo.floatChannelData?[1],
              let monoFormat = AVAudioFormat(standardFormatWithSampleRate: stereo.format.sampleRate, channels: 1),
              let mono = AVAudioPCMBuffer(pcmFormat: monoFormat, frameCapacity: stereo.frameLength),
              let dst = mono.floatChannelData?[0] else { return nil }
        let frames = Int(stereo.frameLength)
        mono.frameLength = stereo.frameLength
        for i in 0..<frames {
            dst[i] = (srcL[i] + srcR[i]) * 0.5
        }
        return mono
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

/// Accumulates RMS and peak from an audio-thread tap. The tap block is built here, outside
/// the main actor, because a closure formed inside `SoundEngine` inherits main-actor isolation
/// and traps when the audio thread calls it.
/// Runs of silent output buffers (`--audio-watch`), in ms, collected on the render thread.
final class SilenceWatch: @unchecked Sendable {
    private var silentMs = 0.0
    private var gaps: [Double] = []
    private let lock = NSLock()

    func takeGaps() -> [Double] {
        lock.lock(); defer { lock.unlock() }
        let out = gaps
        gaps.removeAll()
        return out
    }

    nonisolated static func tapBlock(_ w: SilenceWatch) -> AVAudioNodeTapBlock {
        { buf, _ in
            guard let data = buf.floatChannelData else { return }
            var peak: Float = 0
            for c in 0..<Int(buf.format.channelCount) {
                for i in 0..<Int(buf.frameLength) { peak = max(peak, abs(data[c][i])) }
            }
            let ms = Double(buf.frameLength) / buf.format.sampleRate * 1000
            w.lock.lock(); defer { w.lock.unlock() }
            if peak < 0.00003 {
                w.silentMs += ms
            } else {
                if w.silentMs >= 50 { w.gaps.append(w.silentMs) }
                w.silentMs = 0
            }
        }
    }
}

/// Per-channel energy since the last `take()` (speaker test).
final class ChannelMeter: @unchecked Sendable {
    private var sums: [Double] = []
    private var n = 0
    private let lock = NSLock()

    /// dBFS RMS per channel since the last call, then resets.
    func take() -> [Double] {
        lock.lock(); defer { lock.unlock() }
        let out = sums.map { 10 * log10(max($0 / Double(max(n, 1)), 1e-14)) }
        sums = sums.map { _ in 0 }; n = 0
        return out
    }

    nonisolated static func tapBlock(_ m: ChannelMeter) -> AVAudioNodeTapBlock {
        { buf, _ in
            guard let data = buf.floatChannelData else { return }
            let chs = Int(buf.format.channelCount), frames = Int(buf.frameLength)
            m.lock.lock(); defer { m.lock.unlock() }
            if m.sums.count != chs { m.sums = Array(repeating: 0, count: chs) }
            for c in 0..<chs {
                var s = 0.0
                for i in 0..<frames { let v = Double(data[c][i]); s += v * v }
                m.sums[c] += s
            }
            m.n += frames
        }
    }
}

final class LevelMeter: @unchecked Sendable {
    var sum = 0.0
    var n = 0
    var peak: Float = 0
    let lock = NSLock()

    nonisolated static func tapBlock(_ m: LevelMeter) -> AVAudioNodeTapBlock {
        { buf, _ in
            guard let data = buf.floatChannelData else { return }
            var sum = 0.0
            var peak: Float = 0
            for c in 0..<Int(buf.format.channelCount) {
                let p = data[c]
                for i in 0..<Int(buf.frameLength) { let v = p[i]; sum += Double(v * v); peak = max(peak, abs(v)) }
            }
            m.lock.lock(); m.sum += sum; m.n += Int(buf.frameLength); m.peak = max(m.peak, peak); m.lock.unlock()
        }
    }
}

/// Plays the rear copies of music and beds: per source a stereo buffer looping at its own rate,
/// a gain that glides toward its target, written into two channels of the hardware layout (left
/// and right swapped, for decorrelation from the front). Runs on the audio thread; the main actor
/// changes sources and targets under `lock`.
final class RearRenderer: @unchecked Sendable {
    private struct Voice {
        let buffer: AVAudioPCMBuffer
        let step: Double          // source frames per output frame
        var pos = 0.0
        var gain: Float = 0
        var target: Float = 0
    }

    // An array, updated in place on the audio thread (iterating and writing a dictionary there
    // would copy it, allocating every callback); `index` maps keys to slots.
    private var voices: [Voice] = []
    private var index: [String: Int] = [:]
    private let lock = NSLock()
    private let outRate: Double
    private(set) var node: AVAudioSourceNode!

    init(format: AVAudioFormat, left: Int, right: Int) {
        outRate = format.sampleRate
        node = AVAudioSourceNode(format: format, renderBlock: Self.renderBlock(self, left: left, right: right))
    }

    func add(_ key: String, _ buffer: AVAudioPCMBuffer) {
        guard buffer.format.channelCount >= 1, buffer.frameLength > 0 else { return }
        lock.lock()
        if index[key] == nil {
            index[key] = voices.count
            voices.append(Voice(buffer: buffer, step: buffer.format.sampleRate / outRate))
        }
        lock.unlock()
    }

    func setTarget(_ key: String, _ gain: Float) {
        lock.lock()
        if let j = index[key] { voices[j].target = max(0, min(1, gain)) }
        lock.unlock()
    }

    /// Built outside the main actor: a closure formed in a `@MainActor` context traps on the audio thread.
    nonisolated private static func renderBlock(_ r: RearRenderer, left: Int, right: Int) -> AVAudioSourceNodeRenderBlock {
        { _, _, frameCount, abl in
            let out = UnsafeMutableAudioBufferListPointer(abl)
            let n = Int(frameCount)
            for b in out { if let d = b.mData { memset(d, 0, Int(b.mDataByteSize)) } }
            guard left < out.count, right < out.count,
                  let dl = out[left].mData?.assumingMemoryBound(to: Float.self),
                  let dr = out[right].mData?.assumingMemoryBound(to: Float.self) else { return noErr }
            // Glide ~50 ms, so level changes from the 30 Hz host updates don't click.
            let glide = Float(1 - exp(-1 / (0.05 * r.outRate)))
            guard r.lock.try() else { return noErr }
            defer { r.lock.unlock() }
            for j in r.voices.indices {
                var v = r.voices[j]
                if v.target == 0 && v.gain < 1e-4 { r.voices[j].gain = 0; r.voices[j].pos = 0; continue }
                guard let src = v.buffer.floatChannelData else { continue }
                let sl = src[0], sr = src[v.buffer.format.channelCount > 1 ? 1 : 0]
                let len = Int(v.buffer.frameLength)
                for i in 0..<n {
                    v.gain += (v.target - v.gain) * glide
                    let i0 = Int(v.pos), frac = Float(v.pos - Double(i0))
                    let i1 = i0 + 1 < len ? i0 + 1 : 0
                    let l = sl[i0] + (sl[i1] - sl[i0]) * frac
                    let rr = sr[i0] + (sr[i1] - sr[i0]) * frac
                    dl[i] += rr * v.gain   // swapped: source right -> rear left
                    dr[i] += l * v.gain
                    v.pos += v.step
                    if v.pos >= Double(len) { v.pos -= Double(len) }
                }
                r.voices[j] = v
            }
            return noErr
        }
    }
}
