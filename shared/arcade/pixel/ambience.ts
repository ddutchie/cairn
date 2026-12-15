/**
 * Ambient sound beds (realism slice 26), after cinderwatch's layered
 * ambience (`80-audio.js`): looping layers whose volumes follow target levels
 * the game sets every tick, damped so they swell and fade rather than jump.
 * Layers are rendered once into seamless loops (pure PCM), so the desktop host
 * can play them as looping buffers and mobile as looping files.
 *
 * Each layer has its own loop length (6–12 s) so the seams of layers playing
 * together drift apart and the bed doesn't audibly repeat.
 *
 * Pure TypeScript, no DOM.
 */
import type { AcousticSpace } from "./acoustics";
import { dbToGain, integratedLoudness, peakLinear } from "./loudness";
import { RATE } from "./synth";

/** Keep the original bed time constants and low-memory mobile loop rate. */
export const BED_RATE = 22050;
import { Biquad, lcg } from "./synth";

export type AmbienceLayer =
  | "fire" | "wind" | "tension" | "dread" | "surf" | "river" | "rain" | "night" | "cave" | "crypt" | "boss"
  | "blizzard" | "snow" | "mist" | "ash" | "marsh" | "valhalla";
export const AMBIENCE_LAYERS: AmbienceLayer[] = [
  "fire", "wind", "tension", "dread", "surf", "river", "rain", "night", "cave", "crypt", "boss",
  "blizzard", "snow", "mist", "ash", "marsh", "valhalla",
];

/** Layers that come from somewhere in the world, and so carry a pan. */
export const PANNED_LAYERS = ["fire", "surf", "river"] as const;
export type PannedLayer = (typeof PANNED_LAYERS)[number];

/** Target level per layer, 0..1. Absent layers are silent. */
export type AmbienceLevels = Partial<Record<AmbienceLayer, number>> & {
  firePan?: number;
  fireDirY?: number;
  surfPan?: number;
  surfDirY?: number;
  riverPan?: number;
  riverDirY?: number;
  /** The listener's space: sets the reverb on effects. Open air when absent. */
  space?: AcousticSpace;
};

export function ambiencePan(levels: AmbienceLevels | undefined, layer: AmbienceLayer): number | undefined {
  if (layer === "fire") return levels?.firePan;
  if (layer === "surf") return levels?.surfPan;
  if (layer === "river") return levels?.riverPan;
  return undefined;
}

/** Every loop is rendered at this integrated loudness (LUFS), so `LAYER_GAIN` alone sets the mix. */
export const BED_REFERENCE_LUFS = -20;
/** Mixed loudness per layer at level 1 (LUFS): under the effects (combat −26, steps −34; mastering.ts). */
export const BED_TARGET_LUFS: Record<AmbienceLayer, number> = {
  fire: -30, rain: -31, river: -32, surf: -32, boss: -32, wind: -34, cave: -34, crypt: -34, tension: -35, dread: -36, night: -36,
  blizzard: -31, snow: -36, mist: -36, ash: -33, marsh: -35, valhalla: -32,
};
/** Volume per layer at level 1: from the reference to the layer's target. */
export const LAYER_GAIN = Object.fromEntries(
  AMBIENCE_LAYERS.map((l) => [l, dbToGain(BED_TARGET_LUFS[l] - BED_REFERENCE_LUFS)]),
) as Record<AmbienceLayer, number>;

/** Loop length per layer, in seconds. Tonal layers use frequencies that complete whole cycles in it. */
export const LOOP_SECONDS: Record<AmbienceLayer, number> = {
  fire: 9, wind: 12, tension: 6, dread: 6, surf: 6, river: 10, rain: 8, night: 8, cave: 12, crypt: 11, boss: 8,
  blizzard: 10, snow: 11, mist: 12, ash: 10, marsh: 9, valhalla: 10,
};

const TAU = Math.PI * 2;

/** A periodic layer (no noise): `sample(i, n)` must line up at i = n. */
function periodic(n: number, sample: (i: number) => number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = sample(i);
  return out;
}

/**
 * One layer as a seamless loop of `seconds` at `RATE` (the unmastered render is about ±1 peak).
 * fire: warm rumble, crackle pops and the odd sap hiss; wind: brown noise with
 * slow gusts and a moving whistle; tension: two detuned low tones a fifth
 * apart, slowly beating; dread: a higher, dissonant cluster with a tremolo,
 * for danger on top of tension; surf: noise breathing in long swells; river:
 * a band of babbling noise with bubbles; rain: bright hiss, a soft body and
 * droplet ticks; night: crickets chirping in their own rhythms over still air;
 * cave: deep air; crypt: still stone air with a hollow, whistling draught;
 * boss: a very low drone that throbs like a heartbeat.
 * Periodic parts complete whole cycles in the loop, and noise is crossfaded
 * over the seam, so the loop point is silent.
 */
/** One loop of a bed, normalised to `BED_REFERENCE_LUFS` (and kept under −1 dBFS). */
export function renderAmbienceLoop(layer: AmbienceLayer, seconds = LOOP_SECONDS[layer], rate = RATE): Float32Array {
  const pcm = renderAmbienceRaw(layer, seconds, rate, 0);
  const loud = integratedLoudness(pcm, rate), peak = peakLinear(pcm);
  if (!Number.isFinite(loud) || peak <= 0) return pcm;
  const k = Math.min(dbToGain(BED_REFERENCE_LUFS - loud), dbToGain(-1) / peak);
  for (let i = 0; i < pcm.length; i++) pcm[i] *= k;
  return pcm;
}

/** True stereo ambient bed (decorrelated L/R with spatial LFO offset), normalised to `BED_REFERENCE_LUFS`. */
export function renderAmbienceStereo(
  layer: AmbienceLayer,
  seconds = LOOP_SECONDS[layer],
  rate = RATE,
): { left: Float32Array; right: Float32Array; rate: number } {
  const left = renderAmbienceRaw(layer, seconds, rate, 0);
  const right = renderAmbienceRaw(layer, seconds, rate, 1);
  const n = left.length;
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = (left[i] + right[i]) * 0.5;
  const loud = integratedLoudness(mono, rate);
  const peak = Math.max(peakLinear(left), peakLinear(right));
  if (Number.isFinite(loud) && peak > 0) {
    const k = Math.min(dbToGain(BED_REFERENCE_LUFS - loud), dbToGain(-1) / peak);
    for (let i = 0; i < n; i++) {
      left[i] *= k;
      right[i] *= k;
    }
  }
  return { left, right, rate };
}

function renderAmbienceRaw(layer: AmbienceLayer, seconds: number, rate = RATE, channel = 0): Float32Array {
  const n = Math.round(seconds * rate);
  const rnd = lcg(AMBIENCE_LAYERS.indexOf(layer) * 7919 + 17 + channel * 104729);
  const phaseShift = channel === 0 ? 0 : Math.PI * 0.42;
  // Whole cycles per loop, so slow LFOs line up at the seam.
  const lfo = (cycles: number, i: number) => Math.sin((TAU * cycles * i) / n + phaseShift);
  const rateScale = rate / BED_RATE;
  if (layer === "tension") {
    // 55 Hz and 55.5 Hz beat once every two seconds; 82.5 Hz a fifth above. Whole cycles in any even-second loop.
    return periodic(n, (i) => {
      const t = i / rate;
      const det = channel === 0 ? 55.5 : 55.25;
      const s = Math.sin(TAU * 55 * t) + Math.sin(TAU * det * t) * 0.9 + Math.sin(TAU * 82.5 * t) * 0.35;
      return (s / 2.25) * (0.75 + 0.25 * lfo(1, i));
    });
  }
  if (layer === "dread") {
    // A minor second and a tritone over 110 Hz, with a 3 Hz tremolo that swells and ebbs.
    return periodic(n, (i) => {
      const t = i / rate;
      const s = Math.sin(TAU * 110 * t) + Math.sin(TAU * 116.5 * t) * 0.8 + Math.sin(TAU * 155.5 * t) * 0.6 + Math.sin(TAU * 233 * t) * 0.2;
      const trem = 0.7 + 0.3 * Math.sin(TAU * 3 * t + phaseShift) * (0.5 + 0.5 * lfo(1, i));
      return (s / 2.6) * trem;
    });
  }
  if (layer === "boss") {
    // 41 Hz under 41.5 Hz and 61.5 Hz, throbbing twice per second-and-a-third: lub-dub.
    const beats = Math.round(seconds * 0.75);
    return periodic(n, (i) => {
      const t = i / rate;
      const s = Math.sin(TAU * 41 * t) + Math.sin(TAU * 41.5 * t) * 0.8 + Math.sin(TAU * 61.5 * t) * 0.4;
      const phase = ((i * beats) / n) % 1;
      const lub = Math.exp(-phase * 18), dub = phase > 0.18 ? Math.exp(-(phase - 0.18) * 22) * 0.7 : 0;
      return (s / 2.2) * (0.35 + 0.65 * Math.min(1, lub + dub));
    });
  }
  // Noise layers: render with a tail, then crossfade the tail into the head.
  const fade = Math.round(0.5 * rate);
  const buf = new Float32Array(n + fade);
  let brown = 0, lp = 0, lp2 = 0, pop = 0, popF = 0, hiss = 0, bubble = 0, bubbleF = 0, bubbleP = 0, tick = 0;
  const band = new Biquad("band", 700, 1.2, rate);
  const high = new Biquad("high", 1800, 0.71, rate);
  const hollow = new Biquad("band", 180, 7, rate);
  const howl = new Biquad("band", 480, 6.5, rate);
  const grit = new Biquad("band", 2800, 1.4, rate);
  // Crickets: each chirps a whole number of times per loop, three pulses a chirp.
  const crickets = [
    { f: 4400, per: Math.round(seconds * 1.6), offset: channel === 0 ? 0.1 : 0.27, v: 1 },
    { f: 4750, per: Math.round(seconds * 1.25), offset: channel === 0 ? 0.43 : 0.61, v: 0.6 },
    { f: 4100, per: Math.round(seconds * 0.9), offset: channel === 0 ? 0.71 : 0.08, v: 0.45 },
  ];
  // Marsh frogs (Peat Hollow): slow resonant croaks synced to the loop.
  const frogs = [
    { f: 210, per: Math.max(1, Math.round(seconds * 0.45)), offset: channel === 0 ? 0.12 : 0.54, v: 0.75 },
    { f: 265, per: Math.max(1, Math.round(seconds * 0.35)), offset: channel === 0 ? 0.63 : 0.21, v: 0.5 },
  ];
  const brownDecay = Math.pow(0.995, 1 / rateScale);
  const popDecay = Math.pow(0.992, 1 / rateScale);
  const hissDecay = Math.pow(0.99985, 1 / rateScale);
  const bubbleDecay = Math.pow(0.9965, 1 / rateScale);
  const tickDecay = Math.pow(0.85, 1 / rateScale);
  for (let i = 0; i < buf.length; i++) {
    const w = rnd();
    brown = Math.max(-1, Math.min(1, brown * brownDecay + w * (0.06 / Math.sqrt(rateScale))));
    const j = i % n;
    let s: number;
    if (layer === "fire") {
      lp += (w - lp) * (0.08 / rateScale);
      // Crackle: sparse pops, each a short decaying bright burst.
      if (pop <= 0.01 && rnd() > 1 - 0.0007 / rateScale) {
        pop = 0.6 + 0.4 * Math.abs(rnd());
        popF = (0.3 + 0.5 * Math.abs(rnd())) / rateScale;
      }
      // Now and then, sap hisses out of a log.
      if (hiss <= 0.01 && rnd() > 1 - 0.00003 / rateScale) hiss = 0.5;
      lp2 += (w - lp2) * popF;
      s = brown * 1.6 + lp * 0.9 + lp2 * pop * 1.4 + high.run(w) * hiss * 0.6;
      pop *= popDecay;
      hiss *= hissDecay;
    } else if (layer === "wind") {
      const gust = 0.55 + 0.3 * lfo(1, j) + 0.15 * lfo(3, j);
      const whistle = (0.04 + 0.03 * (0.5 + 0.5 * lfo(2, j))) / rateScale;
      lp += (w - lp) * whistle;
      s = (brown * 1.4 + lp * 2.2) * gust;
    } else if (layer === "blizzard") {
      // Howling Nordic alpine gale: sweeping resonant howl + icy snow grit + heavy low gusts.
      const gust = 0.5 + 0.32 * lfo(1, j) + 0.18 * lfo(2, j);
      if (i % 32 === 0) howl.set(360 + 240 * (0.5 + 0.5 * lfo(1, j)) + 90 * lfo(3, j));
      lp += (w - lp) * (0.05 / rateScale);
      s = (brown * 1.5 + lp * 1.8 + howl.run(w) * 2.4 + grit.run(w) * 0.95) * gust;
    } else if (layer === "snow") {
      // Hushed winter stillness: soft muffled air + very delicate crystalline drift.
      lp += (w - lp) * (0.014 / rateScale);
      const hush = 0.72 + 0.28 * lfo(1, j);
      s = (brown * 0.45 + lp * 2.6 + high.run(w) * 0.22) * hush;
    } else if (layer === "mist") {
      // Damp, eerie still valley air with slow low hollow breath.
      lp += (w - lp) * (0.009 / rateScale);
      if (i % 32 === 0) hollow.set(135 + 22 * lfo(1, j));
      s = brown * 0.5 + lp * 2.4 + hollow.run(w) * (1.2 + 0.8 * Math.max(0, lfo(2, j)));
    } else if (layer === "ash") {
      // Smouldering Act II village ruins: slow dying embers, sparse crackle, dark wind.
      lp += (w - lp) * (0.025 / rateScale);
      if (pop <= 0.01 && rnd() > 1 - 0.00028 / rateScale) {
        pop = 0.5 + 0.5 * Math.abs(rnd());
        popF = (0.25 + 0.4 * Math.abs(rnd())) / rateScale;
      }
      lp2 += (w - lp2) * popF;
      const sway = 0.65 + 0.35 * lfo(1, j);
      s = (brown * 1.1 + lp * 1.7) * sway + lp2 * pop * 1.3;
      pop *= popDecay;
    } else if (layer === "marsh") {
      // Peat Hollow damp reeds & distant marsh frogs.
      lp += (w - lp) * (0.02 / rateScale);
      let croak = 0;
      for (const f of frogs) {
        const phase = ((j / n) * f.per + f.offset) % 1;
        const at = phase * (seconds / f.per);
        if (at < 0.16) {
          const env = Math.sin((Math.PI * at) / 0.16) ** 2;
          const pitch = f.f * (1 + 0.15 * (at / 0.16));
          croak += env * Math.sin((TAU * pitch * j) / rate) * (0.5 + 0.5 * Math.sin(TAU * 28 * at)) * f.v;
        }
      }
      s = brown * 0.45 + lp * 1.8 + croak * 0.65;
    } else if (layer === "valhalla") {
      // Burning afterlife: deep volcanic rumble + drifting bright embers + dark harmonic glow.
      lp += (w - lp) * (0.03 / rateScale);
      if (pop <= 0.01 && rnd() > 1 - 0.0005 / rateScale) {
        pop = 0.7 + 0.3 * Math.abs(rnd());
        popF = (0.4 + 0.45 * Math.abs(rnd())) / rateScale;
      }
      lp2 += (w - lp2) * popF;
      const t = j / rate;
      const sub = Math.sin(TAU * 36.7 * t) * 0.45 + Math.sin(TAU * 55 * t) * 0.22; // D1 + A1 subtle rumble
      s = (brown * 1.6 + lp * 1.2) * (0.75 + 0.25 * lfo(1, j)) + sub * 0.55 + lp2 * pop * 1.1;
      pop *= popDecay;
    } else if (layer === "cave") {
      lp += (w - lp) * (0.012 / rateScale);
      s = (brown * 0.7 + lp * 2.5) * (0.65 + 0.2 * lfo(1, j) + 0.15 * lfo(3, j));
    } else if (layer === "crypt") {
      lp += (w - lp) * (0.006 / rateScale);
      // A draught through a gap: a narrow band that breathes over the loop.
      if (i % 32 === 0) hollow.set(170 + 30 * lfo(2, j));
      const draught = hollow.run(w) * (0.4 + 0.6 * Math.max(0, lfo(1, j)) ** 2);
      s = brown * 0.5 + lp * 3 + draught * 3.2;
    } else if (layer === "river") {
      // Babble: a band of noise wandering between 450 and 1100 Hz, plus bubbles.
      if (i % 32 === 0) band.set(700 + 250 * lfo(3, j) + 150 * lfo(7, j));
      if (bubble <= 0.01 && rnd() > 1 - 0.0015 / rateScale) {
        bubble = 0.5 + 0.5 * Math.abs(rnd());
        bubbleF = 260 + 500 * Math.abs(rnd());
      }
      bubbleP += (bubbleF * (1 + (1 - bubble) * 1.5)) / rate;
      s = band.run(w) * 3 + brown * 0.5 + Math.sin(TAU * bubbleP) * bubble * 0.35;
      bubble *= bubbleDecay;
    } else if (layer === "rain") {
      lp += (w - lp) * (0.05 / rateScale);
      if (tick <= 0.01 && rnd() > 1 - 0.004 / rateScale) tick = 0.4 + 0.6 * Math.abs(rnd());
      s = (high.run(w) * 1.6 + lp * 1.2) * (0.8 + 0.2 * lfo(1, j)) + w * tick * 0.8;
      tick *= tickDecay;
    } else if (layer === "night") {
      lp += (w - lp) * (0.01 / rateScale);
      let chirp = 0;
      for (const c of crickets) {
        const phase = ((j / n) * c.per + c.offset) % 1;
        // Three 18 ms pulses spaced 45 ms apart at the start of each chirp period.
        const at = phase * (seconds / c.per);
        const k = Math.floor(at / 0.045);
        const within = at - k * 0.045;
        if (k < 3 && within < 0.018) chirp += Math.sin((Math.PI * within) / 0.018) ** 2 * Math.sin((TAU * c.f * j) / rate) * c.v;
      }
      s = lp * 1.5 + brown * 0.3 + chirp * 0.9;
    } else {
      // surf: two swells per loop, brighter at their crest.
      const swell = 0.5 + 0.5 * lfo(2, j);
      lp += (w - lp) * ((0.02 + 0.1 * swell) / rateScale);
      s = (brown * 0.8 + lp * 2.4) * (0.35 + 0.65 * swell * swell);
    }
    buf[i] = s;
  }
  const out = new Float32Array(n);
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
  readonly cur = Object.fromEntries(AMBIENCE_LAYERS.map((l) => [l, 0])) as Record<AmbienceLayer, number>;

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
