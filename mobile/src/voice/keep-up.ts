/**
 * Whether the natural voice kept up with a reply: how fast its sentences were
 * made compared with how long they take to say, and how often the player ran
 * dry waiting for the next one. Written to the console in development builds
 * at the end of each reply, so a test on a phone (screen locked, Cairn in the
 * background) shows whether a long reply fell behind and why. Pure.
 */

/** A pause this long between sentences, with the next one known but not yet made, counts. */
export const KEEP_UP_GAP_MS = 150;

export interface KeepUpSummary {
  sentences: number;
  /** Seconds of speech made. */
  audioS: number;
  /** How many times faster than real time it was made (audio time over making time). */
  speed: number;
  /** The slowest sentence's speed. */
  slowest: number;
  /** Times the player ran dry waiting for a sentence that was already on its way. */
  gaps: number;
  longestGapMs: number;
  /** Sentences made while Cairn was in the background (screen locked, another app). */
  inBackground: number;
}

export class KeepUp {
  private sentences = 0;
  private audioMs = 0;
  private madeMs = 0;
  private slowest = Infinity;
  private gaps = 0;
  private longestGapMs = 0;
  private inBackground = 0;

  /** A sentence was made: `audioMs` of speech in `madeMs`. */
  made(audioMs: number, madeMs: number, background: boolean): void {
    if (audioMs <= 0) return;
    this.sentences += 1;
    this.audioMs += audioMs;
    this.madeMs += madeMs;
    this.slowest = Math.min(this.slowest, audioMs / Math.max(madeMs, 1));
    if (background) this.inBackground += 1;
  }

  /**
   * A sentence reached the player. `askedAt` is when it was asked for, `prevDoneAt` when
   * the one before it finished playing: null if it hadn't by the time this one arrived, or
   * if the player was already quiet when this one was asked for.
   * Only a wait for a sentence that was already asked for when the player went quiet is a
   * gap: a pause while the model is still writing the next sentence isn't the voice's.
   */
  handed(askedAt: number, prevDoneAt: number | null, handedAt: number): void {
    if (prevDoneAt === null || prevDoneAt < askedAt) return;
    const gap = handedAt - prevDoneAt;
    if (gap < KEEP_UP_GAP_MS) return;
    this.gaps += 1;
    this.longestGapMs = Math.max(this.longestGapMs, gap);
  }

  summary(): KeepUpSummary | null {
    if (this.sentences === 0) return null;
    return {
      sentences: this.sentences,
      audioS: Math.round(this.audioMs / 100) / 10,
      speed: Math.round((this.audioMs / Math.max(this.madeMs, 1)) * 10) / 10,
      slowest: Math.round(this.slowest * 10) / 10,
      gaps: this.gaps,
      longestGapMs: Math.round(this.longestGapMs),
      inBackground: this.inBackground,
    };
  }
}

/** One console line for a reply's summary. */
export function keepUpLine(s: KeepUpSummary): string {
  const where = s.inBackground === 0 ? "on screen" : s.inBackground === s.sentences ? "in the background" : `${s.inBackground} in the background`;
  const gaps = s.gaps === 0 ? "no gaps" : `${s.gaps} gap${s.gaps === 1 ? "" : "s"}, longest ${s.longestGapMs} ms`;
  return `[voice] natural voice: ${s.sentences} sentences (${where}), ${s.audioS} s of speech made ${s.speed}x real time (slowest ${s.slowest}x), ${gaps}`;
}
