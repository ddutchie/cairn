/**
 * The arcade's one synthesiser: turns a list of `Tone`s into PCM samples.
 * Both hosts play what this renders (desktop as AudioBuffers, mobile as WAV
 * files), so an effect sounds the same everywhere and a new synth feature is
 * written once. Pure TypeScript, no DOM.
 */

/** Sample rate of the mobile WAVs and the ambience loops. Desktop renders at its context's rate. */
export const RATE = 44100;
export const MAX_EFFECT_SECONDS = 4;
/** Mono PCM, signed float samples in [-1, 1]. Shared between all takes. */
export interface Sample {
  pcm: Float32Array;
  rate: number;
}

export type Wave = "sample" | "square" | "triangle" | "sawtooth" | "sine" | "noise";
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
  /** Attack in seconds. Defaults to the shorter of 2 ms and a tenth of the note. */
  a?: number;
  /** Seconds held at the peak after the attack, before the decay. */
  hold?: number;
  /** Filter shape. Noise is always filtered (low-pass by default) with `f`/`to` as the cutoff; a tonal wave only when this is set, at `cut`. */
  filter?: FilterShape;
  /** Cutoff in Hz for a filtered tonal wave. */
  cut?: number;
  /** End cutoff for an exponential sweep on a filtered oscillator or sample. */
  cutTo?: number;
  /** Optional post-hold decay into a sustained fraction, then a release. */
  sustain?: { decay: number; level: number; release: number };
  /** For sample voices, f is the playback ratio and offset is in seconds. */
  sample?: Sample;
  offset?: number;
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

function oscillator(wave: Exclude<Wave, "noise" | "sample">, phase: number, dt: number): number {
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

/** A tapered slice of a mono recording. Offsets and lengths are in seconds.
 * A positive playback ratio controls pitch independently of the output rate. */
export function sampleSlice(sample: Sample, at: number, offset: number, seconds: number, ratio: number, v: number): Tone {
  if (!(sample.rate > 0 && ratio > 0 && seconds > 0 && offset >= 0 && at >= 0)) throw new RangeError("Invalid sample slice");
  const d = Math.min(seconds, (sample.pcm.length / sample.rate - offset) / ratio, MAX_EFFECT_SECONDS - at);
  if (!(d > 0)) throw new RangeError("Sample slice outside clip");
  return { wave: "sample", sample, at, offset, f: ratio, d, v, a: Math.min(.006, d / 3),
    sustain: { decay: .02, level: 1, release: Math.min(.016, d / 3) } };
}

/** Seeded, overlapping grains with independent source positions and playback speeds. */
export function grains(sample: Sample, start: number, span: number, count: number, v: number, seed: number): Tone[] {
  const random = lcg(seed);
  const length = sample.pcm.length / sample.rate;
  return Array.from({ length: count }, (_, i) => {
    const at = start + (i + .4 + .35 * random()) * span / count;
    const d = Math.min(length * .6, .052 + .024 * random());
    const offset = (random() + 1) * .5 * (length - d * 1.2);
    return sampleSlice(sample, at, offset, d, 1 + .19 * random(), v * (.78 + .22 * random()));
  });
}

/** Samples recomputing a sliding filter: often enough to sound smooth, rare enough to be cheap. */
const FILTER_STRIDE = 16;

/** Mix `tones` into mono samples at `rate`, scaled by `gain`. */
export function renderPcm(tones: Tone[], gain = 0.8, rate = RATE, seed = 1): Float32Array {
  const length = Math.max(1, Math.ceil(Math.max(...tones.map((t) => t.at + t.d)) * rate));
  const mix = new Float32Array(length);
  const noise = lcg(seed);
  // Preserve noise power per Hz in a fixed passband as the Nyquist limit rises.
  const noiseGain = Math.sqrt(rate / 22050);
  for (const t of tones) {
    const from = Math.floor(t.at * rate), n = Math.max(1, Math.floor(t.d * rate));
    const attack = Math.max(1, Math.floor((t.a ?? Math.min(0.002, t.d * 0.1)) * rate));
    const hold = Math.floor((t.hold ?? 0) * rate);
    const decayN = Math.max(1, n - attack - hold);
    // Volume decays and frequency slides exponentially: one multiply per sample.
    if (t.v <= 0) continue;
    const decay = Math.pow(0.001 / t.v, 1 / decayN);
    const sustain = t.sustain;
    const decaySamples = sustain ? Math.max(1, sustain.decay * rate) : 1;
    const releaseSamples = sustain ? Math.max(1, sustain.release * rate) : 1;
    const sample = t.sample;
    let cursor = (t.offset ?? 0) * (sample?.rate ?? 0);
    const slide = t.to ? Math.pow(t.to / t.f, 1 / n) : 1;
    const shape: FilterShape | undefined = t.wave === "noise" ? (t.filter ?? "low") : t.filter;
    const filter = shape ? new Biquad(shape, t.wave === "noise" ? t.f : (t.cut ?? 2000), t.q ?? (shape === "band" ? 1.4 : 0.71), rate) : undefined;
    const sharp = t.detune ? Math.pow(2, t.detune / 1200) : 0;
    const vibW = (2 * Math.PI * (t.vibHz ?? 6)) / rate;
    let f = t.f, env = 0, phase = 0, phase2 = 0.25;
    for (let i = 0; i < n && from + i < length; i++) {
      env = i < attack ? (t.v * i) / attack : i < attack + hold ? t.v : (i === attack + hold ? t.v : env * decay);
      if (sustain) {
        const after = Math.max(0, i - attack - hold);
        const level = 1 - (1 - sustain.level) * Math.min(1, after / decaySamples);
        env = t.v * Math.min(1, i / attack) * level * Math.min(1, (n - i) / releaseSamples);
      }
      if (filter && t.cutTo && t.wave !== "noise" && i % FILTER_STRIDE === 0) {
        const start = t.cut ?? 2000;
        filter.set(start * Math.pow(t.cutTo / start, i / n));
      }
      let s: number;
      if (t.wave === "sample") {
        if (!sample || cursor < 0 || cursor >= sample.pcm.length) break;
        const index = Math.floor(cursor);
        const a = sample.pcm[index];
        s = a + ((sample.pcm[index + 1] ?? 0) - a) * (cursor - index);
        cursor += f * sample.rate / rate;
        if (filter) s = filter.run(s);
      } else if (t.wave === "noise") {
        if (filter && i % FILTER_STRIDE === 0) filter.set(f);
        s = filter!.run(noise()) * (shape === "high" ? 1 : noiseGain);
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

/** Low-pass `pcm` in place at `cutoff` (a gentle 12 dB/octave slope): a far or blocked source loses its top end. */
export function lowpassPcm(pcm: Float32Array, cutoff: number, rate = RATE): Float32Array {
  const filter = new Biquad("low", cutoff, 0.71, rate);
  for (let i = 0; i < pcm.length; i++) pcm[i] = filter.run(pcm[i]);
  return pcm;
}

/** A room's reverb: tail length (to −60 dB), wet level, how dark the tail is, and the gap before it. */
export interface RoomReverb {
  decay: number;
  wet: number;
  damp: number;
  predelay: number;
}

const COMBS = [1116, 1188, 1277, 1356, 1422, 1491];
const ALLPASSES = [556, 441, 341];
/** Right-channel offset (samples at 44.1 kHz), so the tail is wide. */
const SPREAD = 23;

/**
 * Schroeder/Freeverb-style reverb: parallel damped combs into series
 * allpasses, one set per ear. Returns only the wet tail (no dry), normalised
 * so a unit impulse comes out with unit energy, which keeps `wet` meaning the
 * same on both hosts (desktop convolves with `renderImpulse`, mobile runs this
 * on each effect).
 */
export function reverbPcm(pcm: Float32Array, room: RoomReverb, rate = RATE): [Float32Array, Float32Array] {
  const tail = Math.ceil((room.decay + room.predelay) * rate);
  const length = pcm.length + tail;
  const scale = rate / 44100;
  const pre = Math.floor(room.predelay * rate);
  // One-pole damping in each comb's loop: the tail darkens as it decays.
  const damp = Math.exp((-2 * Math.PI * room.damp) / rate);
  const norm = reverbNorm(room, rate);
  const ear = (offset: number): Float32Array => {
    const out = new Float32Array(length);
    const combs = COMBS.map((d) => {
      const size = Math.max(1, Math.round((d + offset) * scale));
      return { buf: new Float32Array(size), i: 0, store: 0, g: Math.pow(10, (-3 * size) / (room.decay * rate)) };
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

const normCache = new Map<string, number>();

/** Gain that gives the reverb of a unit impulse unit energy (averaged over both ears). */
function reverbNorm(room: RoomReverb, rate: number): number {
  const key = `${room.decay}/${room.damp}/${room.predelay}/${rate}`;
  const hit = normCache.get(key);
  if (hit !== undefined) return hit;
  normCache.set(key, 1);
  const impulse = new Float32Array(1);
  impulse[0] = 1;
  const [l, r] = reverbPcm(impulse, room, rate);
  let energy = 0;
  for (let i = 0; i < l.length; i++) energy += (l[i] * l[i] + r[i] * r[i]) / 2;
  const norm = energy > 0 ? 1 / Math.sqrt(energy) : 1;
  normCache.set(key, norm);
  return norm;
}

/** The room's impulse response (stereo), for a host that convolves. */
export function renderImpulse(room: RoomReverb, rate = RATE): [Float32Array, Float32Array] {
  const impulse = new Float32Array(1);
  impulse[0] = 1;
  return reverbPcm(impulse, room, rate);
}
