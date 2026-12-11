import { NativeModule, requireOptionalNativeModule } from "expo";

export type InterruptionEvent = {
  /** "began" when a call or another app took the audio; "ended" when it's back. */
  phase: "began" | "ended";
  /** On "ended": iOS's hint that resuming now is appropriate. */
  shouldResume: boolean;
};

export type RouteChangeEvent = {
  reason: string;
  /** Headphones, AirPods or the car went away; speaking already stopped. */
  headsetLost: boolean;
  /** Whether the route now plays through headphones or a headset. */
  headset: boolean;
};

export type SpeechDoneEvent = {
  id: string;
  /** False when the piece was cut off (barge-in, End, an interruption). */
  finished: boolean;
};

export type VoiceSessionEvents = {
  onInterruption: (e: InterruptionEvent) => void;
  onRouteChange: (e: RouteChangeEvent) => void;
  onMediaReset: () => void;
  onSpeechDone: (e: SpeechDoneEvent) => void;
  /** The Talk to Cairn shortcut ran while Cairn was running: call `takeStartRequest`. */
  onStartRequested: () => void;
};

declare class VoiceSessionNativeModule extends NativeModule<VoiceSessionEvents> {
  /** Set up the voice-chat audio session (echo cancellation, Bluetooth) and activate it. Throws when iOS refuses. */
  activate(): void;
  /** Activate again after an interruption; false while iOS still refuses. */
  reactivate(): boolean;
  /** Stop speaking and give the audio back to other apps. */
  deactivate(): void;
  isHeadsetRoute(): boolean;
  /** Speak with the system voice. `rate` 1 is normal. Ends with one `onSpeechDone` for `id`. */
  speak(id: string, text: string, rate: number, voiceId: string | null): void;
  /** Queue mono float PCM (the natural voice). Ends with one `onSpeechDone` for `id`. */
  playPcm(id: string, pcm: Float32Array, sampleRate: number): void;
  /** Cut off everything said or queued; each piece reports `finished: false`. */
  stopSpeaking(): void;
  /**
   * Whether the Talk to Cairn shortcut (Action button, Siri, Shortcuts) asked for a voice
   * conversation in the last two minutes. Clears the request. Missing in builds before it.
   */
  takeStartRequest?(): boolean;
}

/**
 * The native module, or null when the build doesn't include it (Expo Go, web,
 * Android). Voice conversations are then unavailable; dictation still works.
 */
export const VoiceSession = requireOptionalNativeModule<VoiceSessionNativeModule>("VoiceSession");

let nextId = 0;

/**
 * Say `text` and resolve once it has been spoken (true) or cut off (false).
 * Pieces queue behind each other, so callers can hand over sentences as they
 * arrive and await each one.
 */
export function speakText(text: string, rate = 1, voiceId: string | null = null): Promise<boolean> {
  return play((id) => VoiceSession!.speak(id, text, rate, voiceId));
}

/** Play PCM from the natural voice and resolve as `speakText` does. */
export function playPcm(pcm: Float32Array, sampleRate: number): Promise<boolean> {
  return play((id) => VoiceSession!.playPcm(id, pcm, sampleRate));
}

function play(start: (id: string) => void): Promise<boolean> {
  if (!VoiceSession) return Promise.resolve(false);
  const native = VoiceSession;
  const id = `say-${++nextId}`;
  return new Promise((resolve) => {
    const sub = native.addListener("onSpeechDone", (e) => {
      if (e.id !== id) return;
      sub.remove();
      resolve(e.finished);
    });
    try {
      start(id);
    } catch {
      sub.remove();
      resolve(false);
    }
  });
}
