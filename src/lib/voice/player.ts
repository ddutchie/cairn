/**
 * Plays sentences in order with the chosen voice, and stops instantly.
 *
 * Natural voice audio (Phonon or Kokoro, made outside the main process) is
 * synthesised one sentence ahead of playback, so the next sentence is ready
 * when the current one ends. The system voice (speechSynthesis) is the
 * fallback when the natural voice isn't downloaded or fails. Every item that plays (or fails to) reports `onDone`
 * once; items dropped by `stop()` don't.
 */
import { voiceClient } from "@/lib/ipc/voice";
import { loudnessAt, pretendLoudness } from "../../../shared/voice/pill";
import type { VoiceSpeakResult } from "../../../shared/voice/types";
import { sayNames, sayNamesReady } from "./say-names";
import type { VoiceSettings } from "./settings";

interface Item {
  text: string;
  audio?: Promise<VoiceSpeakResult | null>;
  onDone: () => void;
  done: boolean;
}

export class SentencePlayer {
  private ctx: AudioContext | null = null;
  private queue: Item[] = [];
  private current: { item: Item; source?: AudioBufferSourceNode } | null = null;
  private generation = 0;
  /** What is coming out of the speaker, for the animation. */
  private sounding: { audio: VoiceSpeakResult; startedAt: number } | "system" | null = null;
  /** Set when the natural voice failed once this session, so we stop trying it. */
  private naturalFailed = false;

  constructor(
    private readonly settings: () => VoiceSettings,
    private readonly onLevel?: (playing: boolean) => void,
    /** A sentence has started to be heard. */
    private readonly onSentence?: (text: string) => void,
  ) {
    void sayNamesReady();
  }

  get playing(): boolean {
    return this.current !== null || this.queue.length > 0;
  }

  /** How loud the voice is right now (0..1). */
  level(): number {
    const s = this.sounding;
    if (!s || !this.current) return 0;
    if (s === "system") return pretendLoudness(Date.now() / 1000);
    return this.ctx ? loudnessAt(s.audio.pcm, s.audio.sampleRate, this.ctx.currentTime - s.startedAt) : 0;
  }

  enqueue(text: string, onDone: () => void): void {
    const item: Item = { text, onDone, done: false };
    this.queue.push(item);
    this.prefetch();
    if (!this.current) void this.next();
  }

  /** Stop at once and drop everything queued. */
  stop(): void {
    this.generation += 1;
    // Each new start may try the natural voice again (it may have been downloaded since).
    this.naturalFailed = false;
    const dropped = [...(this.current ? [this.current.item] : []), ...this.queue];
    this.queue = [];
    try {
      this.current?.source?.stop();
    } catch {
      /* already stopped */
    }
    this.current = null;
    this.sounding = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
    // Dropped items end quietly: whoever called stop() already knows they won't play.
    for (const item of dropped) item.done = true;
    this.onLevel?.(false);
  }

  dispose(): void {
    this.stop();
    void this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  private useNatural(): boolean {
    return this.settings().engine === "natural" && !this.naturalFailed && voiceClient.isAvailable();
  }

  private async synth(item: Item): Promise<VoiceSpeakResult | null> {
    const gen = this.generation;
    await sayNamesReady();
    // Stopped while People loaded: nothing will play this.
    if (gen !== this.generation) return null;
    const s = this.settings();
    return voiceClient.speak({ text: sayNames(item.text), voice: s.voice, speed: s.speed }).catch((e: unknown) => {
      console.warn("[cairn:voice] natural voice failed, using the system voice", e);
      this.naturalFailed = true;
      return null;
    });
  }

  /** Start synthesising the next item or two so playback has no gaps. */
  private prefetch(): void {
    if (!this.useNatural()) return;
    for (const item of this.queue.slice(0, 2)) if (!item.audio) item.audio = this.synth(item);
  }

  private finish(item: Item): void {
    if (item.done) return;
    item.done = true;
    item.onDone();
  }

  private async next(): Promise<void> {
    const item = this.queue.shift();
    if (!item) {
      this.onLevel?.(false);
      return;
    }
    const gen = this.generation;
    this.current = { item };
    this.onLevel?.(true);
    this.prefetch();
    try {
      const audio = this.useNatural() || item.audio ? await (item.audio ?? this.synth(item)) : null;
      if (gen !== this.generation) return;
      if (audio && audio.pcm.length > 0) await this.playPcm(audio, item.text, gen);
      else await this.speakSystem(item.text, gen);
    } catch (e) {
      console.warn("[cairn:voice] playback failed", e);
    }
    if (gen !== this.generation) return;
    this.current = null;
    this.sounding = null;
    this.finish(item);
    void this.next();
  }

  private playPcm(audio: VoiceSpeakResult, text: string, gen: number): Promise<void> {
    if (!this.ctx) this.ctx = new AudioContext();
    const ctx = this.ctx;
    const buffer = ctx.createBuffer(1, audio.pcm.length, audio.sampleRate);
    buffer.copyToChannel(new Float32Array(audio.pcm), 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    if (this.current) this.current.source = source;
    return new Promise((resolve) => {
      source.onended = () => resolve();
      if (gen !== this.generation) {
        resolve();
        return;
      }
      ctx.resume().then(
        () => {
          // Stopped while the audio device was waking up: don't start a cancelled sentence.
          if (gen !== this.generation) {
            resolve();
            return;
          }
          this.sounding = { audio, startedAt: ctx.currentTime };
          source.start();
          this.onSentence?.(text);
        },
        // No audio device to play on: move on rather than wait for a sentence that never plays.
        () => resolve(),
      );
    });
  }

  private async speakSystem(text: string, gen: number): Promise<void> {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    await sayNamesReady();
    return new Promise((resolve) => {
      if (gen !== this.generation) {
        resolve();
        return;
      }
      const u = new SpeechSynthesisUtterance(sayNames(text));
      u.rate = this.settings().speed;
      u.onstart = () => {
        if (gen === this.generation) this.onSentence?.(text);
      };
      u.onend = () => resolve();
      u.onerror = () => resolve();
      this.sounding = "system";
      window.speechSynthesis.speak(u);
    });
  }
}
