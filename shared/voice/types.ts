/** Voice mode types shared by main, preload and renderer. */

/**
 * Downloadable voice packs.
 * - `speech`: Kokoro-82M (natural voice) plus the pronunciation dictionaries.
 * - `listening`: Moonshine speech-to-text.
 */
export type VoicePackId = "speech" | "listening";

export type VoicePackState = "missing" | "downloading" | "ready" | "error";

export interface VoicePackStatus {
  id: VoicePackId;
  state: VoicePackState;
  /** 0–100 while downloading. */
  progress: number;
  /** Rough download size, for the settings page. */
  approxMb: number;
  error?: string;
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
