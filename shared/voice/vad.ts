/**
 * Energy-based voice activity detection for hands-free voice mode.
 *
 * Feed fixed-size frames; it reports when speech starts and when it has ended
 * (after `silenceMs` of quiet, about 600 ms by default). The threshold follows
 * the room's noise floor. While Cairn itself is speaking, `strict` asks for a
 * louder, longer sound before it counts, because laptop speakers leak into the
 * microphone even with echo cancellation. Pure; a neural VAD (Silero) can
 * replace it behind the same interface later.
 */
import { dbfs } from "./pcm";

export interface VadOptions {
  sampleRate: number;
  /** Quiet after speech before the utterance ends (default 600 ms). */
  silenceMs?: number;
  /** Voiced audio needed before speech counts as started (default 200 ms). */
  minSpeechMs?: number;
  /** Speech must be this many dB above the noise floor (default 12). */
  marginDb?: number;
  /** Never treat anything quieter than this as speech (default -50 dBFS). */
  floorDb?: number;
  /**
   * Speech rises and falls between words. Sound that stays this steady (within
   * `steadyDb`) for this long is background (a fan, a hum), so it is learned as
   * the new noise floor and the utterance ends (default 3000 ms). Speech over a
   * loud hum still rises above it, so it keeps going.
   */
  sustainMs?: number;
  /** How little the level may vary over `sustainMs` to count as steady (default 6 dB). */
  steadyDb?: number;
  /** End an utterance after this long however it sounds (default 60 s). */
  maxSpeechMs?: number;
}

export type VadEvent = "speech-start" | "speech-end";

export class EnergyVad {
  private readonly silenceMs: number;
  private readonly minSpeechMs: number;
  private readonly marginDb: number;
  private readonly floorDb: number;
  private readonly sampleRate: number;
  private readonly sustainMs: number;
  private readonly steadyDb: number;
  private readonly maxSpeechMs: number;
  private noiseDb = -60;
  private speechMs = 0;
  /** Quietest and loudest frames in the current sustain window, and how long it has run. */
  private windowMinDb = Infinity;
  private windowMaxDb = -Infinity;
  private windowMs = 0;
  private speaking = false;
  private voicedMs = 0;
  private quietMs = 0;
  /** Louder, longer onset required (set while the voice is playing). */
  strict = false;

  constructor(opts: VadOptions) {
    this.sampleRate = opts.sampleRate;
    this.silenceMs = opts.silenceMs ?? 600;
    this.minSpeechMs = opts.minSpeechMs ?? 200;
    this.marginDb = opts.marginDb ?? 12;
    this.floorDb = opts.floorDb ?? -50;
    this.sustainMs = opts.sustainMs ?? 3000;
    this.steadyDb = opts.steadyDb ?? 6;
    this.maxSpeechMs = opts.maxSpeechMs ?? 60_000;
  }

  get isSpeaking(): boolean {
    return this.speaking;
  }

  /** Current noise floor estimate, dBFS. */
  get noiseFloorDb(): number {
    return this.noiseDb;
  }

  reset(): void {
    this.speaking = false;
    this.voicedMs = 0;
    this.quietMs = 0;
  }

  process(frame: Float32Array): VadEvent | null {
    const ms = (frame.length / this.sampleRate) * 1000;
    const level = dbfs(frame);
    const margin = this.marginDb + (this.strict ? 8 : 0);
    const needed = this.minSpeechMs * (this.strict ? 2 : 1);
    const voiced = level > Math.max(this.floorDb, this.noiseDb + margin);

    if (!voiced) {
      // Track the noise floor: fall fast, rise slowly.
      const rate = level < this.noiseDb ? 0.3 : 0.02;
      this.noiseDb += (level - this.noiseDb) * rate;
    }

    if (!this.speaking) {
      this.voicedMs = voiced ? this.voicedMs + ms : 0;
      if (this.voicedMs >= needed) {
        this.speaking = true;
        this.quietMs = 0;
        this.speechMs = 0;
        this.resetWindow();
        return "speech-start";
      }
      return null;
    }
    this.speechMs += ms;
    this.windowMinDb = Math.min(this.windowMinDb, level);
    this.windowMaxDb = Math.max(this.windowMaxDb, level);
    this.windowMs += ms;
    if (this.windowMs >= this.sustainMs) {
      const threshold = Math.max(this.floorDb, this.noiseDb + this.marginDb);
      if (this.windowMinDb > threshold && this.windowMaxDb - this.windowMinDb < this.steadyDb) {
        // Loud and flat for the whole window: that's the room, not a voice.
        this.noiseDb = this.windowMinDb;
        return this.end();
      }
      this.resetWindow();
    }
    if (this.speechMs >= this.maxSpeechMs) return this.end();
    this.quietMs = voiced ? 0 : this.quietMs + ms;
    if (this.quietMs >= this.silenceMs) return this.end();
    return null;
  }

  private resetWindow(): void {
    this.windowMinDb = Infinity;
    this.windowMaxDb = -Infinity;
    this.windowMs = 0;
  }

  private end(): VadEvent {
    this.speaking = false;
    this.voicedMs = 0;
    this.quietMs = 0;
    return "speech-end";
  }
}
