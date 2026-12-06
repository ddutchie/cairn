/**
 * Procedural stereo music synthesizer for Cairn Arcade (Nordic / acoustic palette).
 *
 * Pure TypeScript, zero DOM, deterministic RNG. Renders stereo Float32 PCM at
 * `MUSIC_RATE` (44,100 Hz by default) using physical modeling and acoustic-inspired
 * synthesis:
 *   - `kraviklyra`  Nordic plucked lyre / harp (Karplus-Strong + wooden body resonance)
 *   - `tagelharpa`  Nordic bowed horsehair lyre (detuned saw + bow rosin + body formants)
 *   - `flute`       Seljefløyte / willow flute (airy chiff + warm harmonics + vibrato)
 *   - `lur`         Bronze Viking war horn (brass formants + subtle pitch scoop)
 *   - `drum`        Nordic frame drum / war taiko / rim / bone shaker
 *   - `drone`       Nordic vocal/organum fifth pad (formant-shaped stereo harmonics)
 *   - `chime`       Hearth celesta / winter frost bell (inharmonic partials)
 */

import { dbToGain, integratedLoudness, peakLinear } from "./loudness";
import { Biquad, lcg } from "./synth";

export const MUSIC_RATE = 44100;
const TAU = Math.PI * 2;

export type NordicInstrument =
  | "kraviklyra"
  | "tagelharpa"
  | "flute"
  | "lur"
  | "drum"
  | "drone"
  | "chime";

export type DrumKind = "deep" | "mid" | "rim" | "shaker";

export interface MusicNote {
  inst: NordicInstrument;
  /** MIDI note number (e.g. 62 = D4). Ignored for rim/shaker drums if omitted. */
  midi: number;
  /** Start time in seconds. */
  at: number;
  /** Duration in seconds. */
  dur: number;
  /** Velocity / level 0..1. */
  vel: number;
  /** Stereo pan -1 (left) .. +1 (right). */
  pan?: number;
  /** Extra timbre control: brightness (0..1) for strings/horn, or drum kind. */
  tone?: number;
  /** For `drum`: hit articulation. */
  drum?: DrumKind;
  /** For `drone`: vowel color ("oo" | "ah" | "mm"). */
  vowel?: "oo" | "ah" | "mm";
  /** Vibrato depth multiplier (default 1). */
  vib?: number;
}

export interface StereoPcm {
  left: Float32Array;
  right: Float32Array;
  rate: number;
}

export interface MusicReverbConfig {
  /** Tail decay in seconds (RT60). */
  decay: number;
  /** Wet mix 0..1. */
  wet: number;
  /** High-frequency damping cutoff Hz. */
  damp: number;
  /** Pre-delay in seconds. */
  predelay: number;
}

export interface MusicRenderOptions {
  /** Total loop length in seconds. Notes ringing past this wrap cleanly when `loop` is true. */
  lengthSec: number;
  /** Sample rate (default 44100). */
  rate?: number;
  /** If true, tail wraps seamlessly into the start of the buffer. */
  loop?: boolean;
  /** Stereo hall reverb applied to the mix. */
  reverb?: MusicReverbConfig;
  /** Integrated loudness target in LUFS (default -24). */
  targetLufs?: number;
  /** Deterministic RNG seed. */
  seed?: number;
}

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Soft saturation to add analog warmth and tame transient spikes. */
function softClip(x: number): number {
  if (x > 1.5) return 1;
  if (x < -1.5) return -1;
  return x - (x * x * x) / 6.75;
}

/** Band-limited polyBLEP correction for alias-free sawtooth/bowed waves. */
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

function saw(phase: number, dt: number): number {
  return 2 * phase - 1 - blep(phase, dt);
}

/** Add a mono voice into stereo buffers with constant-power panning. */
function mixInto(
  left: Float32Array,
  right: Float32Array,
  startSample: number,
  samples: Float32Array,
  pan: number,
  wrapLength: number,
): void {
  const p = Math.max(-1, Math.min(1, pan));
  const angle = (p + 1) * 0.25 * Math.PI;
  const gL = Math.cos(angle);
  const gR = Math.sin(angle);
  const totalLen = left.length;
  for (let i = 0; i < samples.length; i++) {
    let idx = startSample + i;
    if (wrapLength > 0) {
      idx = ((idx % wrapLength) + wrapLength) % wrapLength;
    } else if (idx < 0 || idx >= totalLen) {
      continue;
    }
    const s = samples[i];
    left[idx] += s * gL;
    right[idx] += s * gR;
  }
}

/**
 * Kraviklyra (Nordic plucked lyre / harp):
 * Karplus-Strong waveguide with filtered pluck excitation and wooden soundboard resonance.
 */
function renderKraviklyra(note: MusicNote, rate: number, rnd: () => number): Float32Array {
  const f = midiToHz(note.midi);
  const ringSec = Math.max(note.dur, Math.min(4.2, 2.2 + 240 / Math.max(80, f)));
  const n = Math.max(1, Math.ceil(ringSec * rate));
  const out = new Float32Array(n);

  const delayFloat = rate / f;
  const delayLen = Math.max(4, Math.round(delayFloat));
  const line = new Float32Array(delayLen);

  // Pluck excitation: warm low-passed noise burst with comb notch for finger position (~1/5 string).
  const bright = note.tone ?? 0.55;
  const exciteFilter = new Biquad("low", 900 + bright * 3400, 0.7, rate);
  const pluckOffset = Math.max(1, Math.floor(delayLen * 0.22));
  const raw = new Float32Array(delayLen);
  for (let i = 0; i < delayLen; i++) raw[i] = exciteFilter.run(rnd());
  for (let i = 0; i < delayLen; i++) {
    const notch = i >= pluckOffset ? raw[i - pluckOffset] * 0.65 : 0;
    line[i] = (raw[i] - notch) * note.vel * 0.9;
  }

  // Wooden soundboard resonance (two gentle bandpass body modes).
  const bodyLow = new Biquad("band", 235, 2.2, rate);
  const bodyMid = new Biquad("band", 510, 2.8, rate);
  // String damping coefficient: higher notes decay faster like gut/sinew strings.
  const decayPerPeriod = Math.pow(0.0025, delayLen / (ringSec * rate));
  const damp = Math.min(0.9985, Math.max(0.96, decayPerPeriod));
  const lowpassMix = 0.28 + (1 - bright) * 0.34;
  const releaseStart = Math.floor(note.dur * rate);

  let ptr = 0;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const cur = line[ptr];
    const nextPtr = (ptr + 1) % delayLen;
    const averaged = cur * (1 - lowpassMix) + line[nextPtr] * lowpassMix;
    prev = averaged * damp;
    line[ptr] = prev;
    ptr = nextPtr;

    // Gentle finger-mute if note ends before natural ring-out (keep harp-like tail).
    let env = 1;
    if (i < 32) env = i / 32;
    else if (i > releaseStart) {
      const rem = (i - releaseStart) / Math.max(1, n - releaseStart);
      env = Math.pow(1 - rem, 1.4);
    }
    const body = bodyLow.run(cur) * 0.26 + bodyMid.run(cur) * 0.14;
    out[i] = (cur * 0.78 + body) * env;
  }
  return out;
}

/**
 * Tagelharpa (Nordic bowed horsehair lyre):
 * Dual detuned sawtooth oscillators + rosin bow-friction noise + wooden body formants.
 */
function renderTagelharpa(note: MusicNote, rate: number, rnd: () => number): Float32Array {
  const f = midiToHz(note.midi);
  const release = Math.min(0.65, Math.max(0.2, note.dur * 0.35));
  const n = Math.max(1, Math.ceil((note.dur + release) * rate));
  const out = new Float32Array(n);

  const bright = note.tone ?? 0.5;
  const attackN = Math.max(1, Math.floor(Math.min(0.28, note.dur * 0.35) * rate));
  const sustainEnd = Math.floor(note.dur * rate);
  const releaseN = Math.max(1, n - sustainEnd);

  const body1 = new Biquad("band", 230, 2.4, rate);
  const body2 = new Biquad("band", 520, 3.0, rate);
  const body3 = new Biquad("band", 1180, 3.5, rate);
  const lp = new Biquad("low", 950 + bright * 2200, 0.85, rate);
  const rosinFilter = new Biquad("band", Math.min(3400, f * 3.5 + 700), 2.2, rate);

  const vibDepth = 0.0055 * (note.vib ?? 1);
  const vibHz = 4.6 + (note.midi % 5) * 0.25;
  const detuneRatio = Math.pow(2, 7 / 1200); // ~7 cents horsehair shimmer

  let ph1 = 0;
  let ph2 = 0.37;
  let phSub = 0.11;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    // Expressive bow envelope: gradual swell, slight mid-note breath, smooth release.
    let env: number;
    if (i < attackN) {
      const u = i / attackN;
      env = u * u * (3 - 2 * u);
    } else if (i < sustainEnd) {
      const u = (i - attackN) / Math.max(1, sustainEnd - attackN);
      env = 0.86 + 0.14 * Math.sin(Math.PI * u);
    } else {
      const u = (i - sustainEnd) / releaseN;
      env = Math.pow(1 - u, 1.8) * 0.86;
    }

    // Vibrato fades in gently after attack.
    const vibEnv = Math.min(1, t / 0.35);
    const fNow = f * (1 + vibDepth * vibEnv * Math.sin(TAU * vibHz * t));
    const dt1 = fNow / rate;
    const dt2 = (fNow * detuneRatio) / rate;
    ph1 = (ph1 + dt1) % 1;
    ph2 = (ph2 + dt2) % 1;
    phSub = (phSub + dt1 * 0.5) % 1;

    const raw = (saw(ph1, dt1) * 0.55 + saw(ph2, dt2) * 0.45) * 0.72 + Math.sin(TAU * phSub) * 0.18;
    const rosin = rosinFilter.run(rnd()) * (0.14 + 0.1 * bright);
    const shaped = lp.run(raw + rosin);
    const resonated = shaped * 0.55 + body1.run(shaped) * 0.45 + body2.run(shaped) * 0.32 + body3.run(shaped) * 0.16;
    out[i] = softClip(resonated * 1.15) * env * note.vel * 0.62;
  }
  return out;
}

/**
 * Seljefløyte (Nordic willow flute / wooden overtone flute):
 * Pure breathy fundamental + gentle 2nd/3rd harmonics + onset chiff + natural vibrato.
 */
function renderFlute(note: MusicNote, rate: number, rnd: () => number): Float32Array {
  const f = midiToHz(note.midi);
  const release = Math.min(0.45, Math.max(0.15, note.dur * 0.3));
  const n = Math.max(1, Math.ceil((note.dur + release) * rate));
  const out = new Float32Array(n);

  const attackN = Math.max(1, Math.floor(Math.min(0.12, note.dur * 0.22) * rate));
  const sustainEnd = Math.floor(note.dur * rate);
  const releaseN = Math.max(1, n - sustainEnd);

  const chiffFilter = new Biquad("band", Math.min(6000, f * 2.1), 2.8, rate);
  const breathFilter = new Biquad("band", Math.min(5000, f * 1.6), 1.6, rate);
  const vibDepth = 0.008 * (note.vib ?? 1);
  const vibHz = 5.1;

  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    let env: number;
    if (i < attackN) {
      env = Math.sin((i / attackN) * Math.PI * 0.5);
    } else if (i < sustainEnd) {
      env = 1 - 0.15 * ((i - attackN) / Math.max(1, sustainEnd - attackN));
    } else {
      const u = (i - sustainEnd) / releaseN;
      env = 0.85 * Math.pow(1 - u, 2.0);
    }

    const vibEnv = Math.min(1, Math.max(0, (t - 0.1) / 0.25));
    // Slight upward pitch bloom at the very start of the breath.
    const bloom = 1 - 0.012 * Math.exp(-t * 24);
    const fNow = f * bloom * (1 + vibDepth * vibEnv * Math.sin(TAU * vibHz * t));
    ph = (ph + fNow / rate) % 1;

    const tone =
      Math.sin(TAU * ph) * 0.78 +
      Math.sin(TAU * 2 * ph) * 0.17 +
      Math.sin(TAU * 3 * ph) * 0.05;
    const chiffEnv = Math.exp(-t * 28);
    const chiff = chiffFilter.run(rnd()) * chiffEnv * 0.42;
    const breath = breathFilter.run(rnd()) * 0.065;
    out[i] = (tone + chiff + breath) * env * note.vel * 0.56;
  }
  return out;
}

/**
 * Bronze Lur (Nordic Viking war horn):
 * Warm brassy formant-filtered sawtooth with characteristic flat-to-true pitch scoop.
 */
function renderLur(note: MusicNote, rate: number, rnd: () => number): Float32Array {
  const f = midiToHz(note.midi);
  const release = Math.min(0.8, Math.max(0.3, note.dur * 0.35));
  const n = Math.max(1, Math.ceil((note.dur + release) * rate));
  const out = new Float32Array(n);

  const bright = note.tone ?? 0.55;
  const attackN = Math.max(1, Math.floor(Math.min(0.24, note.dur * 0.3) * rate));
  const sustainEnd = Math.floor(note.dur * rate);
  const releaseN = Math.max(1, n - sustainEnd);

  const lp = new Biquad("low", 480 + bright * 1100, 1.2, rate);
  const bell = new Biquad("band", Math.min(1800, f * 3.2), 2.0, rate);
  const breath = new Biquad("band", Math.min(1400, f * 2.5), 1.8, rate);

  let ph1 = 0;
  let ph2 = 0.23;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    let env: number;
    if (i < attackN) {
      const u = i / attackN;
      env = u * u;
    } else if (i < sustainEnd) {
      env = 1 - 0.12 * ((i - attackN) / Math.max(1, sustainEnd - attackN));
    } else {
      const u = (i - sustainEnd) / releaseN;
      env = 0.88 * Math.pow(1 - u, 1.9);
    }

    // Authentic bronze horn entry: starts ~25 cents flat and settles into pitch.
    const scoop = 1 - 0.015 * Math.exp(-t * 8.5);
    const vib = 1 + 0.0035 * Math.min(1, t / 0.5) * Math.sin(TAU * 4.1 * t);
    const fNow = f * scoop * vib;
    const dt = fNow / rate;
    ph1 = (ph1 + dt) % 1;
    ph2 = (ph2 + dt * 1.003) % 1;

    // Filter opens slightly with horn swell (brass brilliance).
    if (i % 32 === 0) lp.set(340 + env * (420 + bright * 1250));
    const brass = saw(ph1, dt) * 0.62 + saw(ph2, dt * 1.003) * 0.38;
    const sub = Math.sin(TAU * ph1) * 0.25;
    const air = breath.run(rnd()) * 0.08;
    const filtered = lp.run(brass + air) + bell.run(brass) * 0.28 + sub;
    out[i] = softClip(filtered * 1.1) * env * note.vel * 0.6;
  }
  return out;
}

/**
 * Nordic Percussion:
 * - `deep`: war taiko / bass frame drum (chest-thumping pitch drop + skin slap)
 * - `mid`: bodhrán / hand frame drum (woody resonance)
 * - `rim`: wooden rim / bone stick click
 * - `shaker`: Nordic seed/bone rattle
 */
function renderDrum(note: MusicNote, rate: number, rnd: () => number): Float32Array {
  const kind = note.drum ?? "mid";
  const dur = kind === "deep" ? 0.65 : kind === "mid" ? 0.36 : kind === "rim" ? 0.09 : 0.14;
  const n = Math.max(1, Math.ceil(dur * rate));
  const out = new Float32Array(n);

  if (kind === "shaker") {
    const bp = new Biquad("band", 4800, 1.5, rate);
    const hp = new Biquad("high", 2400, 0.71, rate);
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      const env = Math.min(1, t / 0.015) * Math.exp(-t * 28);
      out[i] = (bp.run(rnd()) * 0.7 + hp.run(rnd()) * 0.3) * env * note.vel * 0.35;
    }
    return out;
  }

  if (kind === "rim") {
    const click = new Biquad("band", 1900, 4.5, rate);
    const wood = new Biquad("band", 860, 5.5, rate);
    for (let i = 0; i < n; i++) {
      const t = i / rate;
      const env = Math.exp(-t * 58);
      const w = rnd();
      out[i] = (click.run(w) * 0.65 + wood.run(w) * 0.85) * env * note.vel * 0.7;
    }
    return out;
  }

  const baseHz = note.midi > 0 ? midiToHz(note.midi) : kind === "deep" ? 58 : 112;
  const startHz = baseHz * (kind === "deep" ? 2.15 : 1.75);
  const slapFilter = new Biquad("band", kind === "deep" ? 420 : 880, 1.6, rate);
  const bodyDecay = kind === "deep" ? 6.2 : 11.5;
  let ph = 0;
  let ph2 = 0;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const fNow = baseHz + (startHz - baseHz) * Math.exp(-t * (kind === "deep" ? 26 : 38));
    ph = (ph + fNow / rate) % 1;
    // Second inharmonic drumhead mode (~1.59x fundamental for circular membrane).
    ph2 = (ph2 + (fNow * 1.59) / rate) % 1;
    const body = Math.sin(TAU * ph) * Math.exp(-t * bodyDecay);
    const overtone = Math.sin(TAU * ph2) * 0.24 * Math.exp(-t * bodyDecay * 2.1);
    const slap = slapFilter.run(rnd()) * Math.exp(-t * 65) * 0.55;
    const atk = Math.min(1, i / Math.max(1, Math.floor(0.002 * rate)));
    out[i] = softClip((body + overtone + slap) * 1.25) * atk * note.vel * (kind === "deep" ? 0.85 : 0.68);
  }
  return out;
}

/**
 * Nordic Vocal / Organum Drone Pad:
 * Warm detuned harmonics shaped through dark choral vowel formants.
 */
function renderDrone(note: MusicNote, rate: number): Float32Array {
  const f = midiToHz(note.midi);
  const release = Math.min(1.4, Math.max(0.5, note.dur * 0.35));
  const n = Math.max(1, Math.ceil((note.dur + release) * rate));
  const out = new Float32Array(n);

  const attackN = Math.max(1, Math.floor(Math.min(0.9, note.dur * 0.4) * rate));
  const sustainEnd = Math.floor(note.dur * rate);
  const releaseN = Math.max(1, n - sustainEnd);

  const vowel = note.vowel ?? "oo";
  const [f1Hz, f2Hz] =
    vowel === "ah" ? [650, 1120] : vowel === "mm" ? [280, 620] : [330, 780];
  const form1 = new Biquad("band", f1Hz, 3.2, rate);
  const form2 = new Biquad("band", f2Hz, 4.0, rate);
  const lp = new Biquad("low", 1400, 0.71, rate);

  let ph1 = 0;
  let ph2 = 0.31;
  let ph3 = 0.67;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    let env: number;
    if (i < attackN) {
      const u = i / attackN;
      env = u * u * (3 - 2 * u);
    } else if (i < sustainEnd) {
      env = 0.9 + 0.1 * Math.sin(TAU * 0.35 * t);
    } else {
      const u = (i - sustainEnd) / releaseN;
      env = 0.9 * Math.pow(1 - u, 1.7);
    }

    const dt = f / rate;
    ph1 = (ph1 + dt) % 1;
    ph2 = (ph2 + dt * 1.004) % 1;
    ph3 = (ph3 + dt * 0.996) % 1;
    const raw = (saw(ph1, dt) + saw(ph2, dt * 1.004) + saw(ph3, dt * 0.996)) / 3;
    const sub = Math.sin(TAU * ph1) * 0.35;
    const vocal = form1.run(raw) * 0.95 + form2.run(raw) * 0.45 + lp.run(raw) * 0.18 + sub;
    out[i] = vocal * env * note.vel * 0.55;
  }
  return out;
}

/**
 * Hearth Celesta / Frost Chime:
 * Pure crystalline partials with woody mallet attack for Cozy Mode, Winter, and Cavern springs.
 */
function renderChime(note: MusicNote, rate: number): Float32Array {
  const f = midiToHz(note.midi);
  const ring = Math.max(note.dur, 2.2);
  const n = Math.max(1, Math.ceil(ring * rate));
  const out = new Float32Array(n);
  const atkN = Math.max(1, Math.floor(0.004 * rate));
  const partials: [number, number, number][] = [
    [1.0, 1.0, 1.5],
    [2.0, 0.38, 2.8],
    [3.0, 0.12, 4.4],
    [4.07, 0.08, 6.2],
  ];
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const atk = i < atkN ? i / atkN : 1;
    let s = 0;
    for (const [ratio, amp, decay] of partials) {
      if (f * ratio >= rate * 0.45) continue;
      s += Math.sin(TAU * f * ratio * t) * amp * Math.exp(-t * decay);
    }
    out[i] = s * atk * note.vel * 0.45;
  }
  return out;
}

/**
 * Stereo Schroeder/Freeverb-style hall reverb with pre-delay and wrap-around support
 * so looping music beds carry their reverb tail cleanly across the loop boundary.
 */
function applyStereoReverb(
  left: Float32Array,
  right: Float32Array,
  cfg: MusicReverbConfig,
  rate: number,
  loop: boolean,
): void {
  const n = left.length;
  const tailSamples = loop ? 0 : Math.ceil((cfg.decay + cfg.predelay) * rate);
  const pre = Math.floor(cfg.predelay * rate);
  const scale = rate / 44100;
  const damp = Math.exp((-TAU * cfg.damp) / rate);
  const COMBS = [1116, 1188, 1277, 1356, 1422, 1491];
  const ALLPASSES = [556, 441, 341];
  const SPREAD = 23;

  const processEar = (input: Float32Array, offset: number): Float32Array => {
    const combs = COMBS.map((d) => {
      const size = Math.max(1, Math.round((d + offset) * scale));
      return { buf: new Float32Array(size), i: 0, store: 0, g: Math.pow(10, (-3 * size) / (cfg.decay * rate)) };
    });
    const alls = ALLPASSES.map((d) => ({
      buf: new Float32Array(Math.max(1, Math.round((d + offset) * scale))),
      i: 0,
    }));

    // When looping, run one warm-up pass so the reverb tail is already ringing at sample 0!
    const totalPasses = loop ? 2 : 1;
    const out = new Float32Array(n + tailSamples);
    for (let pass = 0; pass < totalPasses; pass++) {
      const passLen = pass === 0 && loop ? n : n + tailSamples;
      for (let i = 0; i < passLen; i++) {
        const srcIdx = i - pre;
        let x = 0;
        if (loop) {
          x = input[((srcIdx % n) + n) % n] * 0.14;
        } else if (srcIdx >= 0 && srcIdx < n) {
          x = input[srcIdx] * 0.14;
        }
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
        if (pass === totalPasses - 1) out[i] = y;
      }
    }
    return out;
  };

  // Feed stereo sum slightly cross-blended so each ear hears wide natural reflections.
  const inL = new Float32Array(n);
  const inR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    inL[i] = left[i] * 0.72 + right[i] * 0.28;
    inR[i] = right[i] * 0.72 + left[i] * 0.28;
  }
  const wetL = processEar(inL, 0);
  const wetR = processEar(inR, SPREAD);
  const dry = 1 - cfg.wet * 0.35;
  const wet = cfg.wet * 0.52;
  for (let i = 0; i < n; i++) {
    left[i] = left[i] * dry + wetL[i] * wet;
    right[i] = right[i] * dry + wetR[i] * wet;
  }
}

/** Measure stereo loudness (mono sum power average) and normalize to `targetLufs` (ceiling -1.5 dBFS). */
export function normalizeStereo(pcm: StereoPcm, targetLufs = -24, peakCeilingDb = -1.5): StereoPcm {
  const { left, right, rate } = pcm;
  const n = left.length;
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = (left[i] + right[i]) * 0.5;
  const loud = integratedLoudness(mono, rate);
  const peak = Math.max(peakLinear(left), peakLinear(right));
  if (!Number.isFinite(loud) || peak <= 0) return pcm;
  const gain = Math.min(dbToGain(targetLufs - loud), dbToGain(peakCeilingDb) / peak);
  for (let i = 0; i < n; i++) {
    left[i] *= gain;
    right[i] *= gain;
  }
  return pcm;
}

/** Render a list of `MusicNote`s into a mastered stereo buffer. */
export function renderMusicPcm(notes: MusicNote[], opts: MusicRenderOptions): StereoPcm {
  const rate = opts.rate ?? MUSIC_RATE;
  const n = Math.max(1, Math.round(opts.lengthSec * rate));
  const left = new Float32Array(n);
  const right = new Float32Array(n);
  const rnd = lcg(opts.seed ?? 4201);
  const wrapLen = opts.loop ? n : 0;

  for (const note of notes) {
    if (note.vel <= 0) continue;
    let voice: Float32Array;
    switch (note.inst) {
      case "kraviklyra":
        voice = renderKraviklyra(note, rate, rnd);
        break;
      case "tagelharpa":
        voice = renderTagelharpa(note, rate, rnd);
        break;
      case "flute":
        voice = renderFlute(note, rate, rnd);
        break;
      case "lur":
        voice = renderLur(note, rate, rnd);
        break;
      case "drum":
        voice = renderDrum(note, rate, rnd);
        break;
      case "drone":
        voice = renderDrone(note, rate);
        break;
      case "chime":
        voice = renderChime(note, rate);
        break;
    }
    const startSample = Math.round(note.at * rate);
    mixInto(left, right, startSample, voice, note.pan ?? 0, wrapLen);
  }

  if (opts.reverb && opts.reverb.wet > 0) {
    applyStereoReverb(left, right, opts.reverb, rate, !!opts.loop);
  }

  // Gentle soft-clip safety before LUFS normalization.
  for (let i = 0; i < n; i++) {
    left[i] = softClip(left[i]);
    right[i] = softClip(right[i]);
  }

  const pcm: StereoPcm = { left, right, rate };
  if (opts.targetLufs !== undefined) {
    normalizeStereo(pcm, opts.targetLufs);
  }
  return pcm;
}
