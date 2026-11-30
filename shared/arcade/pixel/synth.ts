/**
 * The arcade's one synthesiser: turns a list of `Tone`s into PCM samples.
 * Both hosts play what this renders (desktop as AudioBuffers, mobile as WAV
 * files), so an effect sounds the same everywhere and a new synth feature is
 * written once. Pure TypeScript, no DOM.
 */

/** Sample rate of the mobile WAVs and the ambience loops. Desktop renders at its context's rate. */
export const RATE = 22050;

export type Wave = "square" | "triangle" | "sawtooth" | "sine" | "noise";
export type FilterShape = "low" | "high" | "band";

export interface Tone {
  wave: Wave;
  /** Frequency in Hz, and where it slides to by the end. For noise, the filter cutoff. */
  f: number;
  to?: number;
  /** Seconds from the start of the effect, and length. */
  at: number;
  d: number;
  /** Peak volume, 0 to 1. */
  v: number;
  /** Attack in seconds (default 2 ms, at most a tenth of `d`), so a note swells in instead of clicking. */
  a?: number;
  /** Seconds held at the peak after the attack, before the decay. */
  hold?: number;
  /** Filter shape. Noise is always filtered (low-pass by default) with `f`/`to` as the cutoff; a tonal wave only when this is set, at `cut`. */
  filter?: FilterShape;
  /** Cutoff in Hz for a filtered tonal wave. */
  cut?: number;
  /** Filter resonance (default 0.71, or 1.4 for band-pass). */
  q?: number;
  /** Cents: a second voice this far sharp, for a thicker, beating tone. */
  detune?: number;
  /** Vibrato depth as a fraction of the frequency, and its rate in Hz (default 6). */
  vib?: number;
  vibHz?: number;
}

/** Biquad coefficients (RBJ cookbook), normalised: [b0, b1, b2, a1, a2]. */
export function biquad(shape: FilterShape, f: number, q: number, rate: number, out = new Float64Array(5)): Float64Array {
  const w = (2 * Math.PI * Math.max(20, Math.min(f, rate * 0.45))) / rate;
  const cos = Math.cos(w), alpha = Math.sin(w) / (2 * q);
  let b0: number, b1: number, b2: number;
  if (shape === "low") {
    b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = b0;
  } else if (shape === "high") {
    b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = b0;
  } else {
    b0 = alpha; b1 = 0; b2 = -alpha;
  }
  const a0 = 1 + alpha;
  out[0] = b0 / a0; out[1] = b1 / a0; out[2] = b2 / a0; out[3] = (-2 * cos) / a0; out[4] = (1 - alpha) / a0;
  return out;
}

/** A running biquad: `run` filters one sample. */
export class Biquad {
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  readonly c = new Float64Array(5);
  constructor(public shape: FilterShape, f: number, public q: number, public rate: number) {
    biquad(shape, f, q, rate, this.c);
  }
  set(f: number): void {
    biquad(this.shape, f, this.q, this.rate, this.c);
  }
  run(x: number): number {
    const c = this.c;
    const y = c[0] * x + c[1] * this.x1 + c[2] * this.x2 - c[3] * this.y1 - c[4] * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

/** Band-limited step correction, so square and sawtooth don't alias into hiss. */
function blep(t: number, dt: number): number {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}

function oscillator(wave: Exclude<Wave, "noise">, phase: number, dt: number): number {
  switch (wave) {
    case "sine": return Math.sin(2 * Math.PI * phase);
    case "triangle": return 1 - 4 * Math.abs(phase - 0.5);
    case "sawtooth": return 2 * phase - 1 - blep(phase, dt);
    case "square": return (phase < 0.5 ? 1 : -1) + blep(phase, dt) - blep((phase + 0.5) % 1, dt);
  }
}

/** Seeded white noise in −1..1, so an effect renders the same every time. */
export function lcg(seed: number): () => number {
  let s = Math.max(1, Math.floor(seed) % 2147483647);
  return () => {
    s = (s * 16807) % 2147483647;
    return (s / 2147483647) * 2 - 1;
  };
}

/** Samples recomputing a sliding filter: often enough to sound smooth, rare enough to be cheap. */
const FILTER_STRIDE = 16;

/** Mix `tones` into mono samples at `rate`, scaled by `gain`. */
export function renderPcm(tones: Tone[], gain = 0.8, rate = RATE, seed = 1): Float32Array {
  const length = Math.max(1, Math.ceil(Math.max(...tones.map((t) => t.at + t.d)) * rate));
  const mix = new Float32Array(length);
  const noise = lcg(seed);
  for (const t of tones) {
    const from = Math.floor(t.at * rate), n = Math.max(1, Math.floor(t.d * rate));
    const attack = Math.max(1, Math.floor((t.a ?? Math.min(0.002, t.d * 0.1)) * rate));
    const hold = Math.floor((t.hold ?? 0) * rate);
    const decayN = Math.max(1, n - attack - hold);
    // Volume decays and frequency slides exponentially: one multiply per sample.
    const decay = Math.pow(0.001 / t.v, 1 / decayN);
    const slide = t.to ? Math.pow(t.to / t.f, 1 / n) : 1;
    const shape: FilterShape | undefined = t.wave === "noise" ? (t.filter ?? "low") : t.filter;
    const filter = shape ? new Biquad(shape, t.wave === "noise" ? t.f : (t.cut ?? 2000), t.q ?? (shape === "band" ? 1.4 : 0.71), rate) : undefined;
    const sharp = t.detune ? Math.pow(2, t.detune / 1200) : 0;
    const vibW = (2 * Math.PI * (t.vibHz ?? 6)) / rate;
    let f = t.f, env = 0, phase = 0, phase2 = 0.25;
    for (let i = 0; i < n && from + i < length; i++) {
      env = i < attack ? (t.v * i) / attack : i < attack + hold ? t.v : (i === attack + hold ? t.v : env * decay);
      let s: number;
      if (t.wave === "noise") {
        if (filter && i % FILTER_STRIDE === 0) filter.set(f);
        s = filter!.run(noise());
      } else {
        const fNow = t.vib ? f * (1 + t.vib * Math.sin(vibW * i)) : f;
        const dt = fNow / rate;
        phase = (phase + dt) % 1;
        s = oscillator(t.wave, phase, dt);
        if (sharp) {
          const dt2 = dt * sharp;
          phase2 = (phase2 + dt2) % 1;
          s = (s + oscillator(t.wave, phase2, dt2)) * 0.6;
        }
        if (filter) s = filter.run(s);
      }
      mix[from + i] += s * env * gain;
      f *= slide;
    }
  }
  return mix;
}

/** Peak absolute sample. */
export function peakOf(pcm: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  return peak;
}
