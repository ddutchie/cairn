/**
 * Ambient sound beds (realism slice 26), after cinderwatch's layered
 * ambience (`80-audio.js`): a few looping layers whose volumes follow target
 * levels the game sets every tick, damped so they swell and fade rather than
 * jump. Layers are rendered once into seamless loops (pure PCM), so the
 * desktop host can play them as looping buffers and mobile as looping files.
 *
 * Pure TypeScript, no DOM.
 */
import { RATE } from "./sound";

export type AmbienceLayer = "fire" | "wind" | "tension" | "surf" | "cave" | "drips";
export const AMBIENCE_LAYERS: AmbienceLayer[] = ["fire", "wind", "tension", "surf", "cave", "drips"];

/** Target level per layer, 0..1. Absent layers are silent. */
export type AmbienceLevels = Partial<Record<AmbienceLayer, number>>;

/** Peak volume per layer at level 1 (beds sit well under the effects). */
const LAYER_GAIN: Record<AmbienceLayer, number> = { fire: 0.32, wind: 0.26, tension: 0.2, surf: 0.28, cave: 0.20, drips: 0.24 };

/** Loop length in seconds: long enough that the gusts and pops don't audibly repeat. */
export const LOOP_SECONDS = 6;

function lcg(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s / 2147483647) * 2 - 1;
  };
}

/**
 * One layer as a seamless loop of `seconds` at `RATE`, peak about ±1.
 * fire: warm low rumble plus random crackle pops; wind: brown noise with slow
 * gust swells and a moving whistle band; tension: two detuned low tones and a
 * fifth, slowly beating; surf: lowpassed noise breathing in long swells.
 * Every periodic part completes whole cycles in the loop, and the noise is
 * crossfaded over the seam, so the loop point is silent.
 */
export function renderAmbienceLoop(layer: AmbienceLayer, seconds = LOOP_SECONDS): Float32Array {
  const n = Math.round(seconds * RATE);
  const out = new Float32Array(n);
  const rnd = lcg(AMBIENCE_LAYERS.indexOf(layer) * 7919 + 17);
  const TAU = Math.PI * 2;
  // Whole cycles per loop, so slow LFOs line up at the seam.
  const lfo = (cycles: number, i: number) => Math.sin((TAU * cycles * i) / n);
  if (layer === "tension") {
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      // 55 Hz and 55.5 Hz beat once every two seconds; 82.5 Hz a fifth above. All whole cycles in 6 s.
      const s = Math.sin(TAU * 55 * t) + Math.sin(TAU * 55.5 * t) * 0.9 + Math.sin(TAU * 82.5 * t) * 0.35;
      out[i] = (s / 2.25) * (0.75 + 0.25 * lfo(1, i));
    }
    return out;
  }
  // Noise layers: render with a tail, then crossfade the tail into the head.
  const fade = Math.round(0.5 * RATE);
  const buf = new Float32Array(n + fade);
  let brown = 0, lp = 0, lp2 = 0, pop = 0, popF = 0;
  let dripPhase = 0;
  const echo = layer === "drips" ? new Float32Array(Math.round(0.115 * RATE)) : null;
  for (let i = 0; i < buf.length; i++) {
    const w = rnd();
    brown = Math.max(-1, Math.min(1, brown * 0.995 + w * 0.06));
    const j = i % n;
    let s: number;
    if (layer === "fire") {
      lp += (w - lp) * 0.08;
      // Crackle: sparse pops, each a short decaying bright burst.
      if (pop <= 0.01 && rnd() > 0.9993) {
        pop = 0.6 + 0.4 * Math.abs(rnd());
        popF = 0.3 + 0.5 * Math.abs(rnd());
      }
      lp2 += (w - lp2) * popF;
      s = brown * 1.6 + lp * 0.9 + lp2 * pop * 1.4;
      pop *= 0.992;
    } else if (layer === "wind") {
      const gust = 0.55 + 0.3 * lfo(1, j) + 0.15 * lfo(3, j);
      const band = 0.04 + 0.03 * (0.5 + 0.5 * lfo(2, j));
      lp += (w - lp) * band;
      s = (brown * 1.4 + lp * 2.2) * gust;
    } else if (layer === "cave") {
      lp += (w - lp) * 0.012;
      s = (brown * 0.7 + lp * 2.5) * (0.65 + 0.2 * lfo(1, j) + 0.15 * lfo(3, j));
    } else if (echo) {
      lp += (w - lp) * 0.12;
      if (pop < 0.005 && rnd() > 0.99983) {
        pop = 0.5 + Math.abs(rnd()) * 0.5;
        popF = 900 + Math.abs(rnd()) * 650;
        dripPhase = 0;
      }
      dripPhase += (TAU * popF) / RATE;
      popF *= 0.9996;
      const tap = Math.sin(dripPhase) * pop;
      pop *= 0.993;
      const slot = i % echo.length;
      s = tap + echo[slot] + lp * 0.28;
      echo[slot] = tap * 0.32 + echo[slot] * 0.27;
    } else {
      // surf: two swells per loop, brighter at their crest.
      const swell = 0.5 + 0.5 * lfo(2, j);
      lp += (w - lp) * (0.02 + 0.1 * swell);
      s = (brown * 0.8 + lp * 2.4) * (0.35 + 0.65 * swell * swell);
    }
    buf[i] = s;
  }
  for (let i = 0; i < n; i++) out[i] = buf[i];
  for (let i = 0; i < fade; i++) {
    const u = i / fade;
    out[i] = buf[n + i] * (1 - u) + out[i] * u;
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
  if (peak > 0) for (let i = 0; i < n; i++) out[i] /= peak;
  return out;
}

/**
 * Damped layer volumes: `step` moves each layer toward `target × gain` with
 * a time constant (`rate` per second) like cinderwatch's `tgt`/`cur`, faster
 * on the way down so a closed menu goes quiet promptly. `muted` targets 0.
 */
export class AmbienceMix {
  readonly cur: Record<AmbienceLayer, number> = { fire: 0, wind: 0, tension: 0, surf: 0, cave: 0, drips: 0 };

  step(target: AmbienceLevels | undefined, muted: boolean, dt = 1 / 60, rate = 1.6): Record<AmbienceLayer, number> {
    for (const l of AMBIENCE_LAYERS) {
      const want = muted || !target ? 0 : Math.max(0, Math.min(1, target[l] ?? 0)) * LAYER_GAIN[l];
      const r = want < this.cur[l] ? rate * 2 : rate;
      this.cur[l] += (want - this.cur[l]) * (1 - Math.exp(-r * dt));
      if (this.cur[l] < 1e-4 && want === 0) this.cur[l] = 0;
    }
    return this.cur;
  }
}
