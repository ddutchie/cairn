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
}

export type VadEvent = "speech-start" | "speech-end";

export class EnergyVad {
  private readonly silenceMs: number;
  private readonly minSpeechMs: number;
  private readonly marginDb: number;
  private readonly floorDb: number;
  private readonly sampleRate: number;
  private noiseDb = -60;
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
        return "speech-start";
      }
      return null;
    }
    this.quietMs = voiced ? 0 : this.quietMs + ms;
    if (this.quietMs >= this.silenceMs) {
      this.speaking = false;
      this.voicedMs = 0;
      return "speech-end";
    }
    return null;
  }
}
