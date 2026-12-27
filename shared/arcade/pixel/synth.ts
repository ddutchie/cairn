/**
 * The arcade's synthesiser: turns a list of `Tone`s into PCM samples. Both
 * hosts play what this renders (desktop as AudioBuffers, mobile as WAV files),
 * so an effect sounds the same everywhere. Pure TypeScript, no DOM.
 */

/** Sample rate of the mobile WAVs. Desktop renders at its context's rate. */
export const RATE = 44100;
export const MAX_EFFECT_SECONDS = 1.5;

export interface Tone {
  wave: "square" | "triangle" | "sawtooth" | "noise";
  /** Frequency in Hz, and where it slides to by the end. For noise, the low-pass cutoff. */
  f: number;
  to?: number;
  /** Seconds from the start of the effect, and length. */
  at: number;
  d: number;
  /** Peak volume, 0 to 1. */
  v: number;
}

/** A running low-pass filter (RBJ biquad, no resonance). */
class LowPass {
  private x1 = 0; private x2 = 0; private y1 = 0; private y2 = 0;
  private b0 = 0; private b1 = 0; private a1 = 0; private a2 = 0;
  constructor(private readonly rate: number) {}

  set(f: number): void {
    const w = (2 * Math.PI * Math.max(20, Math.min(f, this.rate * 0.45))) / this.rate;
    const cos = Math.cos(w), alpha = Math.sin(w) / (2 * 0.71), a0 = 1 + alpha;
    this.b0 = (1 - cos) / 2 / a0;
    this.b1 = (1 - cos) / a0;
    this.a1 = (-2 * cos) / a0;
    this.a2 = (1 - alpha) / a0;
  }

  run(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b0 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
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

function oscillator(wave: Exclude<Tone["wave"], "noise">, phase: number, dt: number): number {
  switch (wave) {
    case "triangle": return 1 - 4 * Math.abs(phase - 0.5);
    case "sawtooth": return 2 * phase - 1 - blep(phase, dt);
    case "square": return (phase < 0.5 ? 1 : -1) + blep(phase, dt) - blep((phase + 0.5) % 1, dt);
  }
}

/** Seeded white noise in −1..1, so an effect renders the same every time. */
function noiseSource(): () => number {
  let s = 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s / 2147483647) * 2 - 1;
  };
}

/** Samples between updates of a sliding filter: often enough to sound smooth, rare enough to be cheap. */
const FILTER_STRIDE = 16;

/** Mix `tones` into mono samples at `rate`, scaled by `gain`. */
export function renderPcm(tones: Tone[], gain = 0.8, rate = RATE): Float32Array {
  const length = Math.max(1, Math.ceil(Math.max(...tones.map((t) => t.at + t.d)) * rate));
  const mix = new Float32Array(length);
  const noise = noiseSource();
  // Preserve noise power per Hz in a fixed passband as the Nyquist limit rises.
  const noiseGain = Math.sqrt(rate / 22050);
  for (const t of tones) {
    if (t.v <= 0) continue;
    const from = Math.floor(t.at * rate), n = Math.max(1, Math.floor(t.d * rate));
    const attack = Math.max(1, Math.floor(Math.min(0.002, t.d * 0.1) * rate));
    // Volume decays and frequency slides exponentially: one multiply per sample.
    const decay = Math.pow(0.001 / t.v, 1 / Math.max(1, n - attack));
    const slide = t.to ? Math.pow(t.to / t.f, 1 / n) : 1;
    const filter = new LowPass(rate);
    let f = t.f, env = 0, phase = 0;
    for (let i = 0; i < n && from + i < length; i++) {
      env = i < attack ? (t.v * i) / attack : i === attack ? t.v : env * decay;
      let s: number;
      if (t.wave === "noise") {
        if (i % FILTER_STRIDE === 0) filter.set(f);
        s = filter.run(noise()) * noiseGain;
      } else {
        const dt = f / rate;
        phase = (phase + dt) % 1;
        s = oscillator(t.wave, phase, dt);
      }
      mix[from + i] += s * env * gain;
      f *= slide;
    }
  }
  return mix;
}

/**
 * The room effects are heard in: a short, dark open-air tail. `decay` is the
 * length to −60 dB, `damp` how dark the tail is, `predelay` the gap before it.
 */
const ROOM = { decay: 0.45, damp: 3800, predelay: 0.006 };
/** How much of an effect's reverb is mixed under it. */
export const ROOM_WET = 0.12;

const COMBS = [1116, 1188, 1277, 1356, 1422, 1491];
const ALLPASSES = [556, 441, 341];
/** Right-channel offset (samples at 44.1 kHz), so the tail is wide. */
const SPREAD = 23;

/** Schroeder/Freeverb-style reverb: parallel damped combs into series allpasses, one set per ear. Wet tail only. */
function reverb(pcm: Float32Array, rate: number, norm: number): [Float32Array, Float32Array] {
  const length = pcm.length + Math.ceil((ROOM.decay + ROOM.predelay) * rate);
  const scale = rate / 44100;
  const pre = Math.floor(ROOM.predelay * rate);
  // One-pole damping in each comb's loop: the tail darkens as it decays.
  const damp = Math.exp((-2 * Math.PI * ROOM.damp) / rate);
  const ear = (offset: number): Float32Array => {
    const out = new Float32Array(length);
    const combs = COMBS.map((d) => {
      const size = Math.max(1, Math.round((d + offset) * scale));
      return { buf: new Float32Array(size), i: 0, store: 0, g: Math.pow(10, (-3 * size) / (ROOM.decay * rate)) };
    });
    const alls = ALLPASSES.map((d) => ({ buf: new Float32Array(Math.max(1, Math.round((d + offset) * scale))), i: 0 }));
    for (let n = 0; n < length; n++) {
      const x = n - pre >= 0 && n - pre < pcm.length ? pcm[n - pre] * 0.15 : 0;
      let y = 0;
      for (const c of combs) {
        const o = c.buf[c.i];
        c.store = o * (1 - damp) + c.store * damp;
        c.buf[c.i] = x + c.store * c.g;
        c.i = (c.i + 1) % c.buf.length;
        y += o;
      }
      for (const a of alls) {
        const o = a.buf[a.i];
        a.buf[a.i] = y + o * 0.5;
        a.i = (a.i + 1) % a.buf.length;
        y = o - y * 0.5;
      }
      out[n] = y * norm;
    }
    return out;
  };
  return [ear(0), ear(SPREAD)];
}

const UNIT = Float32Array.of(1);
const norms = new Map<number, number>();

/** The room's wet tail for `pcm`, scaled so a unit impulse comes out with unit energy. */
export function reverbPcm(pcm: Float32Array, rate = RATE): [Float32Array, Float32Array] {
  let norm = norms.get(rate);
  if (norm === undefined) {
    const [l, r] = reverb(UNIT, rate, 1);
    let energy = 0;
    for (let i = 0; i < l.length; i++) energy += (l[i] * l[i] + r[i] * r[i]) / 2;
    norm = 1 / Math.sqrt(energy);
    norms.set(rate, norm);
  }
  return reverb(pcm, rate, norm);
}

/** The room's impulse response (stereo), for a host that convolves. */
export const renderImpulse = (rate = RATE): [Float32Array, Float32Array] => reverbPcm(UNIT, rate);
