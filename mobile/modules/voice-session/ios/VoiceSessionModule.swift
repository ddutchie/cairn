import AVFoundation
import ExpoModulesCore

private let EVENT_INTERRUPTION = "onInterruption"
private let EVENT_ROUTE_CHANGE = "onRouteChange"
private let EVENT_MEDIA_RESET = "onMediaReset"
private let EVENT_SPEECH_DONE = "onSpeechDone"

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
/// voice, by playing PCM that the Kokoro module produced. Each spoken piece has
/// an id; `onSpeechDone` fires once per id, finished or cut off.
public class VoiceSessionModule: Module {
  private var observers: [NSObjectProtocol] = []
  private let synthesizer = AVSpeechSynthesizer()
  private lazy var speechDelegate = SpeechDelegate { [weak self] id, finished in
    self?.sendEvent(EVENT_SPEECH_DONE, ["id": id, "finished": finished])
  }
  private var engine: AVAudioEngine?
  private var player: AVAudioPlayerNode?
  private var pendingPcm: Set<String> = []
  private let pcmLock = NSLock()

  public func definition() -> ModuleDefinition {
    Name("VoiceSession")

    Events(EVENT_INTERRUPTION, EVENT_ROUTE_CHANGE, EVENT_MEDIA_RESET, EVENT_SPEECH_DONE)

    OnCreate {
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
      self.engine?.stop()
      self.engine = nil
      self.player = nil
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
        utterance.voice = AVSpeechSynthesisVoice(language: AVSpeechSynthesisVoice.currentLanguageCode())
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
      do {
        let player = try self.pcmPlayer(format: format)
        self.pcmLock.lock()
        self.pendingPcm.insert(id)
        self.pcmLock.unlock()
        player.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
          self?.finishPcm(id, finished: true)
        }
        if !player.isPlaying { player.play() }
      } catch {
        self.sendEvent(EVENT_SPEECH_DONE, ["id": id, "finished": false])
      }
    }

    /// Cut off everything being said or queued (barge-in, End, an interruption).
    Function("stopSpeaking") {
      self.stopAll()
    }

    OnDestroy {
      self.stopAll()
      self.removeObservers()
    }
  }

  // MARK: Speaking

  private func pcmPlayer(format: AVAudioFormat) throws -> AVAudioPlayerNode {
    if let engine, let player, engine.isRunning, player.outputFormat(forBus: 0) == format {
      return player
    }
    engine?.stop()
    let engine = AVAudioEngine()
    let player = AVAudioPlayerNode()
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: format)
    try engine.start()
    self.engine = engine
    self.player = player
    return player
  }

  private func finishPcm(_ id: String, finished: Bool) {
    pcmLock.lock()
    let wasPending = pendingPcm.remove(id) != nil
    pcmLock.unlock()
    if wasPending { sendEvent(EVENT_SPEECH_DONE, ["id": id, "finished": finished]) }
  }

  private func stopAll() {
    // iOS reports no cancel for utterances still waiting to be spoken, so settle every one here.
    // Taking them first means a cancel callback that does arrive finds nothing.
    let spoken = speechDelegate.drain()
    synthesizer.stopSpeaking(at: .immediate)
    pcmLock.lock()
    let cut = pendingPcm
    pendingPcm.removeAll()
    pcmLock.unlock()
    // Stopping the node also fires the scheduled completions; they find nothing pending.
    player?.stop()
    for id in spoken + Array(cut) { sendEvent(EVENT_SPEECH_DONE, ["id": id, "finished": false]) }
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
      self?.engine = nil
      self?.player = nil
      self?.sendEvent(EVENT_MEDIA_RESET, [:])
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
