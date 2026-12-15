/** Voice mode types shared by main, preload and renderer. */

/**
 * Downloadable voice packs.
 * - `speech`: the natural voice. Phonon on Macs with Apple silicon (as on
 *   iPhone); Kokoro-82M plus its pronunciation dictionaries everywhere else.
 * - `listening`: Moonshine speech-to-text.
 */
export type VoicePackId = "speech" | "listening";

/** The model behind the natural voice on this computer. */
export type NaturalVoiceEngine = "phonon" | "kokoro";

export type VoicePackState = "missing" | "downloading" | "ready" | "error";

export interface VoicePackStatus {
  id: VoicePackId;
  state: VoicePackState;
  /** 0–100 while downloading. */
  progress: number;
  /** Rough download size, for the settings page. */
  approxMb: number;
  error?: string;
  /** For `speech`: which model it is on this computer. */
  engine?: NaturalVoiceEngine;
  /** A model from an earlier version is here; downloading replaces it with the current one. */
  update?: boolean;
}

export type MicAccess = "granted" | "denied" | "not-determined" | "restricted" | "unknown";

export interface VoiceStatus {
  packs: VoicePackStatus[];
  mic: MicAccess;
}

export interface VoiceDownloadProgress {
  pack: VoicePackId;
  state: VoicePackState;
  progress: number;
  error?: string;
}

export interface VoiceSpeakRequest {
  /** Speakable text (already through `speakableText`). */
  text: string;
  voice: string;
  speed: number;
}

export interface VoiceSpeakResult {
  sampleRate: number;
  pcm: Float32Array;
}

export interface VoiceTranscribeRequest {
  /** Mono float PCM at 16 kHz. */
  pcm: Float32Array;
}

/** The longest single utterance voice mode records and transcribes, in seconds. */
export const MAX_UTTERANCE_SECONDS = 120;
