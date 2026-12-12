import AVFoundation
import ExpoModulesCore

private let EVENT_INTERRUPTION = "onInterruption"
private let EVENT_ROUTE_CHANGE = "onRouteChange"
private let EVENT_MEDIA_RESET = "onMediaReset"
private let EVENT_SPEECH_DONE = "onSpeechDone"
private let EVENT_START_REQUESTED = "onStartRequested"

/// Left by the Talk to Cairn shortcut (plugins/app-intents/TalkToCairnIntent.swift, in the
/// app target): when it ran, and a notification for a Cairn that is already running.
private let START_REQUEST_KEY = "cairn.voice.startRequestedAt"
private let START_REQUEST_NOTIFICATION = Notification.Name("CairnVoiceStartRequested")
/// A request older than this is dropped rather than starting voice long after the press
/// (Cairn was closed before Chat could take it). Long enough for a slow cold launch.
private let START_REQUEST_MAX_AGE: TimeInterval = 120

/// A cut-off piece carries on from the quietest moment in this many seconds before the cut.
private let RESUME_LOOKBACK: TimeInterval = 0.6
/// The stretch measured for quietness when looking for that moment, in seconds.
private let RESUME_WINDOW: TimeInterval = 0.02
/// A piece with less than this many seconds left when it was cut off counts as heard.
private let RESUME_MIN_LEFT: TimeInterval = 0.08

/// A piece of the natural voice handed to the player.
private struct QueuedPiece {
  let id: String
  var buffer: AVAudioPCMBuffer
  /// When it starts (or started) playing, in system uptime seconds.
  var startsAt: TimeInterval = 0

  var duration: TimeInterval { Double(buffer.frameLength) / buffer.format.sampleRate }
}

/// The best built-in voice on this phone for its language. iOS speaks with a small
/// "compact" voice unless asked otherwise, even when the user has downloaded an
/// Enhanced or Premium one in Settings.
private func bestSystemVoice() -> AVSpeechSynthesisVoice? {
  let code = AVSpeechSynthesisVoice.currentLanguageCode()
  let language = code.prefix { $0 != "-" }
  let better = AVSpeechSynthesisVoice.speechVoices().filter { voice in
    voice.language.prefix { $0 != "-" } == language
      && voice.quality.rawValue > AVSpeechSynthesisVoiceQuality.default.rawValue
      && !voice.voiceTraits.contains(.isNoveltyVoice)
      && !voice.voiceTraits.contains(.isPersonalVoice)
  }
  // Quality first, then the phone's own accent; the identifier keeps the pick steady.
  let best = better.max { a, b in
    (a.quality.rawValue, a.language == code ? 1 : 0, b.identifier)
      < (b.quality.rawValue, b.language == code ? 1 : 0, a.identifier)
  }
  return best ?? AVSpeechSynthesisVoice(language: code)
}

/// The iPhone voice session's audio.
///
/// One owner for the shared `AVAudioSession` while a voice session is live:
/// `.playAndRecord` in `.voiceChat` mode, which turns on Apple's echo
/// cancellation and gain control so Cairn doesn't hear its own voice as the
/// user talking, with Bluetooth headsets and the loudspeaker allowed. Keeping
/// this session active with the microphone open is what lets the app keep
/// running with the phone locked (the `audio` background mode).
///
/// It reports interruptions (a phone call), route changes (AirPods taken out)
/// and media-services resets to JS, and speaks replies: with the system voice
/// (`AVSpeechSynthesizer`, writing into this same session) or, for the natural
/// voice, by playing PCM that the Phonon module produced. Each spoken piece has
/// an id; `onSpeechDone` fires once per id, finished or cut off.
public class VoiceSessionModule: Module {
  private var observers: [NSObjectProtocol] = []
  /// The Talk to Cairn shortcut's notification, kept apart from the audio observers.
  private var startRequestObserver: NSObjectProtocol?
  private let synthesizer = AVSpeechSynthesizer()
  private lazy var speechDelegate = SpeechDelegate { [weak self] id, finished in
    self?.sendEvent(EVENT_SPEECH_DONE, ["id": id, "finished": finished])
  }
  // The natural voice's player. `engineLock` guards the engine and player, which the
  // JS thread and the main queue (audio changes) both touch. `pcmLock` guards what's
  // queued; the player's completion handlers take only that one, so stopping a player
  // while holding `engineLock` can't deadlock with them.
  private var engine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var engineObserver: NSObjectProtocol?
  private let engineLock = NSRecursiveLock()
  /// Pieces handed to the player and not yet heard, in order, so they can be scheduled
  /// again on a new engine when iOS stops the old one.
  private var queuedPcm: [QueuedPiece] = []
  /// When the last piece handed to the player will have played (system uptime, seconds).
  private var playheadEnd: TimeInterval = 0
  /// When iOS stopped an engine. Noted on the engine's own queue as it happens, because the
  /// recovery runs later on the main queue and the piece playing stopped at this moment.
  private var engineStop: (engine: ObjectIdentifier, at: TimeInterval)?
  /// Bumped for each new player; completions from an older one are ignored.
  private var playerGen = 0
  /// Guards `queuedPcm`, `playheadEnd`, `engineStop` and `playerGen`.
  private let pcmLock = NSLock()

  public func definition() -> ModuleDefinition {
    Name("VoiceSession")

    Events(EVENT_INTERRUPTION, EVENT_ROUTE_CHANGE, EVENT_MEDIA_RESET, EVENT_SPEECH_DONE, EVENT_START_REQUESTED)

    OnCreate {
      self.startRequestObserver = NotificationCenter.default.addObserver(
        forName: START_REQUEST_NOTIFICATION, object: nil, queue: .main
      ) { [weak self] _ in
        self?.sendEvent(EVENT_START_REQUESTED, [:])
      }
      self.synthesizer.delegate = self.speechDelegate
      // Write into the voice-chat session rather than one of its own, so echo
      // cancellation sees what Cairn says.
      self.synthesizer.usesApplicationAudioSession = true
    }

    /// Configure and activate the voice-chat session. Throws when iOS refuses
    /// (another app holds a non-mixable session, a call is in progress).
    Function("activate") {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(
        .playAndRecord,
        mode: .voiceChat,
        options: [.allowBluetooth, .defaultToSpeaker]
      )
      try session.setActive(true)
      self.observe()
    }

    /// Activate again after an interruption. False when iOS still refuses,
    /// which happens in the background after a phone call until the app is opened.
    Function("reactivate") { () -> Bool in
      do {
        try AVAudioSession.sharedInstance().setActive(true)
        return true
      } catch {
        return false
      }
    }

    /// Stop speaking, stop listening for session events and give the audio back.
    Function("deactivate") {
      self.stopAll()
      self.removeObservers()
      self.engineLock.lock()
      self.dropEngine()
      self.engineLock.unlock()
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    /// Whether the current route plays through headphones or a headset (wired, AirPods, the car).
    Function("isHeadsetRoute") { () -> Bool in
      Self.isHeadset(AVAudioSession.sharedInstance().currentRoute)
    }

    /// Speak `text` with the system voice. `rate` is 0.5 (slow) to 2 (fast), 1 normal.
    Function("speak") { (id: String, text: String, rate: Double, voiceId: String?) in
      let utterance = AVSpeechUtterance(string: text)
      let normal = Double(AVSpeechUtteranceDefaultSpeechRate)
      let scaled = normal * min(max(rate, 0.5), 2.0)
      utterance.rate = Float(min(max(scaled, Double(AVSpeechUtteranceMinimumSpeechRate)), Double(AVSpeechUtteranceMaximumSpeechRate)))
      if let voiceId, let voice = AVSpeechSynthesisVoice(identifier: voiceId) {
        utterance.voice = voice
      } else {
        utterance.voice = bestSystemVoice()
      }
      self.speechDelegate.track(utterance, id: id)
      self.synthesizer.speak(utterance)
    }

    /// Play mono float PCM (the natural voice's output) after anything already queued.
    Function("playPcm") { (id: String, pcm: Float32Array, sampleRate: Double) in
      guard let format = AVAudioFormat(standardFormatWithSampleRate: sampleRate, channels: 1),
            let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(pcm.length)),
            let channel = buffer.floatChannelData?[0]
      else {
        self.sendEvent(EVENT_SPEECH_DONE, ["id": id, "finished": false])
        return
      }
      buffer.frameLength = AVAudioFrameCount(pcm.length)
      channel.update(from: pcm.rawPointer.assumingMemoryBound(to: Float.self), count: pcm.length)
      self.engineLock.lock()
      defer { self.engineLock.unlock() }
      do {
        let player = try self.pcmPlayer(format: format)
        self.pcmLock.lock()
        // It starts once everything ahead of it has played, or now if the player has run dry.
        var piece = QueuedPiece(id: id, buffer: buffer)
        piece.startsAt = max(Self.uptime(), self.playheadEnd)
        self.playheadEnd = piece.startsAt + piece.duration
        self.queuedPcm.append(piece)
        let gen = self.playerGen
        self.pcmLock.unlock()
        self.schedule(id, buffer, on: player, gen: gen)
        if !player.isPlaying { player.play() }
      } catch {
        self.sendEvent(EVENT_SPEECH_DONE, ["id": id, "finished": false])
      }
    }

    /// Cut off everything being said or queued (barge-in, End, an interruption).
    Function("stopSpeaking") {
      self.stopAll()
    }

    /// Whether the Talk to Cairn shortcut asked for a voice conversation in the last
    /// two minutes. Clears the request, so only one caller gets true.
    Function("takeStartRequest") { () -> Bool in
      let defaults = UserDefaults.standard
      let at = defaults.double(forKey: START_REQUEST_KEY)
      guard at > 0 else { return false }
      defaults.removeObject(forKey: START_REQUEST_KEY)
      let age = Date().timeIntervalSince1970 - at
      return age >= -5 && age <= START_REQUEST_MAX_AGE
    }

    OnDestroy {
      if let observer = self.startRequestObserver {
        NotificationCenter.default.removeObserver(observer)
        self.startRequestObserver = nil
      }
      self.stopAll()
      self.removeObservers()
      self.engineLock.lock()
      self.dropEngine()
      self.engineLock.unlock()
    }
  }

  // MARK: Speaking

  /// The player for `format`, on a running engine. When the engine has stopped (iOS
  /// stops it when the audio setup changes, as when the speech recognizer restarts) a
  /// new one is built and whatever was waiting to be heard is scheduled on it, so the
  /// reply carries on instead of waiting forever for pieces that will never finish.
  /// Call with `engineLock` held.
  private func pcmPlayer(format: AVAudioFormat) throws -> AVAudioPlayerNode {
    if let engine, let player, engine.isRunning, player.outputFormat(forBus: 0) == format {
      return player
    }
    return try rebuild(format: format)
  }

  /// A new engine and player, with the queued pieces scheduled again. The one that was
  /// playing carries on from a pause just before where it stopped, rather than from its
  /// start: in a long reply iOS stops the engine each time the speech recognizer restarts,
  /// and starting the sentence over every time put the voice further and further behind.
  /// Call with `engineLock` held.
  @discardableResult
  private func rebuild(format: AVAudioFormat) throws -> AVAudioPlayerNode {
    // How far the old engine got. A running engine (another format) stops now; a stopped
    // one stopped when iOS said so. What is still in the output's buffers wasn't heard.
    let stoppedAt = stopTime() - AVAudioSession.sharedInstance().outputLatency
    pcmLock.lock()
    playerGen += 1
    let gen = playerGen
    let resumed = Self.resume(queuedPcm, stoppedAt: stoppedAt)
    queuedPcm = resumed.waiting
    engineStop = nil
    pcmLock.unlock()
    // Pieces that had already played to the end before the engine stopped.
    for id in resumed.heard { sendEvent(EVENT_SPEECH_DONE, ["id": id, "finished": true]) }
    // Completions this fires belong to the old generation and are ignored.
    dropEngine()

    let engine = AVAudioEngine()
    let player = AVAudioPlayerNode()
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: format)
    do {
      try engine.start()
    } catch {
      failQueued()
      throw error
    }
    self.engine = engine
    self.player = player
    // The handler runs on the engine's own queue, and releasing the engine from inside it
    // can deadlock, so the recovery runs on a later main-queue turn.
    let notifying = ObjectIdentifier(engine)
    engineObserver = NotificationCenter.default.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil
    ) { [weak self] _ in
      // Only `pcmLock` here: this is the engine's queue (see above).
      self?.noteEngineStopped(notifying)
      DispatchQueue.main.async { self?.recoverFromEngineChange(of: notifying) }
    }

    // Pieces in another format can't go on this player: report them cut off. The rest play
    // back to back from now.
    pcmLock.lock()
    let mismatched = queuedPcm.filter { $0.buffer.format != format }.map { $0.id }
    queuedPcm.removeAll { $0.buffer.format != format }
    // A notice from the engine just dropped mustn't be taken for one from this engine.
    engineStop = nil
    var at = Self.uptime()
    for index in queuedPcm.indices {
      queuedPcm[index].startsAt = at
      at += queuedPcm[index].duration
    }
    playheadEnd = at
    let waiting = queuedPcm
    pcmLock.unlock()
    for id in mismatched { sendEvent(EVENT_SPEECH_DONE, ["id": id, "finished": false]) }

    for piece in waiting {
      schedule(piece.id, piece.buffer, on: player, gen: gen)
    }
    if !waiting.isEmpty { player.play() }
    return player
  }

  /// When the current engine stopped: when iOS said so, or now if it hasn't stopped.
  /// Call with `engineLock` held.
  private func stopTime() -> TimeInterval {
    pcmLock.lock()
    defer { pcmLock.unlock() }
    if let engine, let stop = engineStop, stop.engine == ObjectIdentifier(engine) { return stop.at }
    return Self.uptime()
  }

  /// Runs on the engine's own queue as iOS stops it. The first notice is the one that counts.
  private func noteEngineStopped(_ engine: ObjectIdentifier) {
    let now = Self.uptime()
    pcmLock.lock()
    if engineStop?.engine != engine { engineStop = (engine: engine, at: now) }
    pcmLock.unlock()
  }

  private static func uptime() -> TimeInterval {
    ProcessInfo.processInfo.systemUptime
  }

  /// Split the queue at the moment playback stopped: pieces heard to the end, and the
  /// pieces still to hear, with the one cut off trimmed to start at a pause before the cut.
  private static func resume(_ queue: [QueuedPiece], stoppedAt: TimeInterval) -> (heard: [String], waiting: [QueuedPiece]) {
    var heard: [String] = []
    var waiting: [QueuedPiece] = []
    for var piece in queue {
      let played = stoppedAt - piece.startsAt
      if played <= 0 {
        waiting.append(piece)
      } else if played >= piece.duration - RESUME_MIN_LEFT {
        heard.append(piece.id)
      } else {
        let cut = AVAudioFrameCount(played * piece.buffer.format.sampleRate)
        if let rest = tail(of: piece.buffer, from: pauseBefore(cut, in: piece.buffer)) { piece.buffer = rest }
        waiting.append(piece)
      }
    }
    return (heard, waiting)
  }

  /// The frame to carry on from: the quietest moment (the gap between two words) in the
  /// stretch just before `frame`, so a word cut in half is heard again whole.
  private static func pauseBefore(_ frame: AVAudioFrameCount, in buffer: AVAudioPCMBuffer) -> AVAudioFrameCount {
    guard let samples = buffer.floatChannelData?[0] else { return 0 }
    let rate = buffer.format.sampleRate
    let window = max(1, Int(rate * RESUME_WINDOW))
    let step = max(1, window / 2)
    let end = Int(min(frame, buffer.frameLength))
    let start = max(0, end - Int(rate * RESUME_LOOKBACK))
    guard end - start >= window else { return AVAudioFrameCount(start) }
    var best = start
    var quietest = Float.greatestFiniteMagnitude
    // From the cut backwards, so of equally quiet moments the latest wins.
    var at = end - window
    while at >= start {
      var energy: Float = 0
      for i in at..<(at + window) { energy += samples[i] * samples[i] }
      if energy < quietest {
        quietest = energy
        best = at
      }
      at -= step
    }
    return AVAudioFrameCount(best + window / 2)
  }

  /// A copy of `buffer` from `frame` on, or nil when nothing is left of it.
  private static func tail(of buffer: AVAudioPCMBuffer, from frame: AVAudioFrameCount) -> AVAudioPCMBuffer? {
    guard frame < buffer.frameLength else { return nil }
    if frame == 0 { return buffer }
    let left = buffer.frameLength - frame
    guard let out = AVAudioPCMBuffer(pcmFormat: buffer.format, frameCapacity: left),
          let from = buffer.floatChannelData,
          let to = out.floatChannelData
    else { return nil }
    out.frameLength = left
    for channel in 0..<Int(buffer.format.channelCount) {
      to[channel].update(from: from[channel].advanced(by: Int(frame)), count: Int(left))
    }
    return out
  }

  /// iOS stopped the engine (a route or category change, another engine turning on
  /// voice processing). Start again on a fresh one if anything is still to be heard.
  private func recoverFromEngineChange(of notifying: ObjectIdentifier) {
    engineLock.lock()
    defer { engineLock.unlock() }
    // An engine that has since been replaced has nothing left to recover.
    guard let engine, ObjectIdentifier(engine) == notifying else { return }
    pcmLock.lock()
    let format = queuedPcm.first?.buffer.format
    pcmLock.unlock()
    guard let format else {
      // Nothing waiting: the next piece builds a new engine when it needs one.
      dropEngine()
      return
    }
    _ = try? rebuild(format: format)
  }

  /// Stop and forget the engine. Call with `engineLock` held (or when nothing else runs).
  private func dropEngine() {
    if let engineObserver { NotificationCenter.default.removeObserver(engineObserver) }
    engineObserver = nil
    player?.stop()
    engine?.stop()
    engine = nil
    player = nil
  }

  private func schedule(_ id: String, _ buffer: AVAudioPCMBuffer, on player: AVAudioPlayerNode, gen: Int) {
    player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
      self?.finishPcm(id, gen: gen)
    }
  }

  /// A piece was heard to the end on the current player.
  private func finishPcm(_ id: String, gen: Int) {
    pcmLock.lock()
    guard gen == playerGen, let index = queuedPcm.firstIndex(where: { $0.id == id }) else {
      pcmLock.unlock()
      return
    }
    queuedPcm.remove(at: index)
    pcmLock.unlock()
    sendEvent(EVENT_SPEECH_DONE, ["id": id, "finished": true])
  }

  /// Report every queued piece as cut off and forget them.
  private func failQueued() {
    pcmLock.lock()
    let cut = queuedPcm.map { $0.id }
    queuedPcm.removeAll()
    playheadEnd = 0
    pcmLock.unlock()
    for id in cut { sendEvent(EVENT_SPEECH_DONE, ["id": id, "finished": false]) }
  }

  private func stopAll() {
    // iOS reports no cancel for utterances still waiting to be spoken, so settle every one here.
    // Taking them first means a cancel callback that does arrive finds nothing.
    let spoken = speechDelegate.drain()
    synthesizer.stopSpeaking(at: .immediate)
    // Held across both steps so a piece queued by playPcm can't slip in between and be cut off
    // unreported. Taking the queue first means the completions that stopping the node fires
    // find nothing.
    engineLock.lock()
    failQueued()
    player?.stop()
    engineLock.unlock()
    for id in spoken { sendEvent(EVENT_SPEECH_DONE, ["id": id, "finished": false]) }
  }

  // MARK: Session events

  private func observe() {
    guard observers.isEmpty else { return }
    let center = NotificationCenter.default
    let session = AVAudioSession.sharedInstance()

    observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] note in
      guard let info = note.userInfo,
            let raw = info[AVAudioSessionInterruptionTypeKey] as? UInt,
            let type = AVAudioSession.InterruptionType(rawValue: raw)
      else { return }
      switch type {
      case .began:
        self?.stopAll()
        self?.sendEvent(EVENT_INTERRUPTION, ["phase": "began", "shouldResume": false])
      case .ended:
        let optionsRaw = info[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
        let shouldResume = AVAudioSession.InterruptionOptions(rawValue: optionsRaw).contains(.shouldResume)
        self?.sendEvent(EVENT_INTERRUPTION, ["phase": "ended", "shouldResume": shouldResume])
      @unknown default:
        break
      }
    })

    observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: session, queue: .main) { [weak self] note in
      guard let info = note.userInfo,
            let raw = info[AVAudioSessionRouteChangeReasonKey] as? UInt,
            let reason = AVAudioSession.RouteChangeReason(rawValue: raw)
      else { return }
      let previous = info[AVAudioSessionRouteChangePreviousRouteKey] as? AVAudioSessionRouteDescription
      // Headphones went away: speaking on from the loudspeaker would surprise the user.
      let headsetLost = reason == .oldDeviceUnavailable && previous.map(Self.isHeadset) == true
      if headsetLost { self?.stopAll() }
      self?.sendEvent(EVENT_ROUTE_CHANGE, [
        "reason": Self.reasonName(reason),
        "headsetLost": headsetLost,
        "headset": Self.isHeadset(AVAudioSession.sharedInstance().currentRoute),
      ])
    })

    observers.append(center.addObserver(forName: AVAudioSession.mediaServicesWereResetNotification, object: session, queue: .main) { [weak self] _ in
      guard let self else { return }
      self.engineLock.lock()
      // The old engine is gone with the media services; its pieces won't finish.
      self.failQueued()
      self.dropEngine()
      self.engineLock.unlock()
      self.sendEvent(EVENT_MEDIA_RESET, [:])
    })
  }

  private func removeObservers() {
    for observer in observers { NotificationCenter.default.removeObserver(observer) }
    observers.removeAll()
  }

  private static func isHeadset(_ route: AVAudioSessionRouteDescription) -> Bool {
    route.outputs.contains { output in
      switch output.portType {
      case .headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE, .carAudio, .usbAudio:
        return true
      default:
        return false
      }
    }
  }

  private static func reasonName(_ reason: AVAudioSession.RouteChangeReason) -> String {
    switch reason {
    case .newDeviceAvailable: return "new-device"
    case .oldDeviceUnavailable: return "device-lost"
    case .categoryChange: return "category"
    case .override: return "override"
    case .wakeFromSleep: return "wake"
    case .noSuitableRouteForCategory: return "no-route"
    case .routeConfigurationChange: return "configuration"
    default: return "other"
    }
  }
}

/// Maps system-voice utterances back to the ids JS gave them.
private final class SpeechDelegate: NSObject, AVSpeechSynthesizerDelegate {
  private var ids: [ObjectIdentifier: String] = [:]
  private let lock = NSLock()
  private let onDone: (String, Bool) -> Void

  init(onDone: @escaping (String, Bool) -> Void) {
    self.onDone = onDone
  }

  func track(_ utterance: AVSpeechUtterance, id: String) {
    lock.lock()
    ids[ObjectIdentifier(utterance)] = id
    lock.unlock()
  }

  /// Every id still waiting to be reported, forgotten as it's handed over.
  func drain() -> [String] {
    lock.lock()
    defer { lock.unlock() }
    let waiting = Array(ids.values)
    ids.removeAll()
    return waiting
  }

  private func take(_ utterance: AVSpeechUtterance) -> String? {
    lock.lock()
    defer { lock.unlock() }
    return ids.removeValue(forKey: ObjectIdentifier(utterance))
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    if let id = take(utterance) { onDone(id, true) }
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    if let id = take(utterance) { onDone(id, false) }
  }
}
