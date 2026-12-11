/**
 * The dot-matrix pill that stands in for the text box during voice: which
 * animation it shows and how bright each dot is at a moment. Pure, so the
 * desktop (canvas) and the iPhone (Skia) draw the same thing.
 */
import type { VoicePhase } from "./session-machine";

export type PillMood =
  /** Waiting for the user; ripples a little with whatever the microphone picks up. */
  | "listening"
  /** The user is speaking. */
  | "you"
  /** Writing down what was said, or a turn is running. */
  | "thinking"
  /** Cairn is speaking. */
  | "cairn"
  /** Muted or paused: nothing moves. */
  | "quiet";

/** Rows of dots from the top of the pill to the bottom. How many columns depends on its width. */
export const PILL_ROWS = 7;
/** How bright an unlit dot is. */
export const PILL_OFF = 0.12;

export function pillMood(phase: VoicePhase, quiet = false): PillMood {
  if (quiet || phase === "off") return "quiet";
  if (phase === "hearing") return "you";
  if (phase === "transcribing" || phase === "thinking") return "thinking";
  if (phase === "speaking") return "cairn";
  return "listening";
}

/** The grid that covers a pill of this size edge to edge: dot spacing, column count and the first column's centre. */
export function pillGrid(width: number, height: number): { step: number; cols: number; left: number } {
  const step = height / PILL_ROWS;
  if (!(step > 0) || !(width > 0)) return { step: 0, cols: 0, left: 0 };
  const cols = Math.ceil(width / step);
  return { step, cols, left: (width - cols * step) / 2 + step / 2 };
}

const clamp01 = (n: number): number => (n > 0 ? Math.min(1, n) : 0);

/**
 * Brightness (0..1) of every dot, column by column: `out[col * PILL_ROWS + row]`.
 * `time` is in seconds; `level` is how loud it is right now, 0..1.
 */
export function pillDots(mood: PillMood, time: number, level: number, cols: number, out = new Float32Array(cols * PILL_ROWS)): Float32Array {
  const loud = clamp01(level);
  const middle = (PILL_ROWS - 1) / 2;
  const sweep = ((time * 0.7) % 1.4) - 0.2;
  for (let col = 0; col < cols; col++) {
    const u = col / Math.max(1, cols - 1);
    // Tall in the middle, flat at the ends.
    const shape = Math.sin(Math.PI * u) ** 2;
    let reach = -1;
    if (mood === "you") {
      const ripple = Math.abs(Math.sin(time * 7 + col * 0.7) * Math.sin(time * 3.1 - col * 0.23));
      reach = shape * (0.15 + loud * (0.35 + 0.75 * ripple));
    } else if (mood === "cairn") {
      const ring = Math.abs(Math.sin(time * 5 - Math.abs(u - 0.5) * 18));
      reach = shape * (0.15 + loud * (0.35 + 0.75 * ring));
    } else if (mood === "listening") {
      reach = 0.04 + shape * (0.05 * (1 + Math.sin(time * 2 + col * 0.3)) + loud * 0.4);
    } else if (mood === "quiet") {
      reach = 0;
    }
    for (let row = 0; row < PILL_ROWS; row++) {
      const away = Math.abs(row - middle) / (middle + 0.5);
      let bright = PILL_OFF;
      if (mood === "thinking") {
        if (row === middle) bright = 0.2 + 0.8 * Math.max(0, 1 - Math.abs(u - sweep) * 7);
      } else if (away <= reach) {
        bright = mood === "quiet" ? 0.35 : 1 - away * 0.5;
      }
      out[col * PILL_ROWS + row] = bright;
    }
  }
  return out;
}

/** Loudness (0..1) of some samples: quiet speech is already visible, shouting tops out. */
export function loudness(samples: Float32Array, from = 0, count = samples.length - from): number {
  const start = Math.max(0, Math.floor(from));
  const end = Math.min(samples.length, start + Math.max(0, Math.floor(count)));
  if (end <= start) return 0;
  let sum = 0;
  for (let i = start; i < end; i++) sum += samples[i]! * samples[i]!;
  const rms = Math.sqrt(sum / (end - start));
  if (rms <= 0) return 0;
  // -50 dB and below is silence, -10 dB and above is full.
  return clamp01((20 * Math.log10(rms) + 50) / 40);
}

/** Loudness of a clip around `seconds` into its playback; 0 before it starts and after it ends. */
export function loudnessAt(samples: Float32Array, sampleRate: number, seconds: number): number {
  if (seconds < 0) return 0;
  return loudness(samples, seconds * sampleRate, sampleRate * 0.05);
}

/** A stand-in for loudness when the voice playing can't be measured (the system voice). */
export function pretendLoudness(time: number): number {
  return 0.55 + 0.25 * Math.sin(time * 9) * Math.sin(time * 2.3);
}

/** Eases towards `target`: rises quickly, falls slowly, so the dots don't flicker. */
export function easeLevel(current: number, target: number): number {
  return current + (clamp01(target) - current) * (target > current ? 0.5 : 0.15);
}
