import type { AcousticReflection } from "./acoustics";

/**
 * The arcade's sound effects as data: a few synthesised notes per game event.
 * No audio files, and no player here — each host turns the notes into sound.
 */

export interface Tone {
  wave: "square" | "triangle" | "sawtooth" | "noise";
  /** Frequency in Hz, and where it slides to by the end. */
  f: number;
  to?: number;
  /** Seconds from the start of the effect, and length. */
  at: number;
  d: number;
  /** Peak volume, 0 to 1. */
  v: number;
}

const MELODIC_EVENTS = new Set([
  "page", "select", "start", "win", "clear", "over", "miss", "error", "carried",
  "boss", "boss-down", "perfect", "power", "wave", "note", "bell", "build", "secret",
  "endure", "phase", "done", "dock", "chart", "lost", "escape", "escape-island",
  "catch", "keep", "zone", "argue", "log", "turn", "warp", "repair",
]);

/** Micro pitch scatter (±5%) for repeated tactile SFX; melodic & UI cues stay at 1. */
export function pitchJitterFor(event: string, rand = Math.random): number {
  if (MELODIC_EVENTS.has(event) || !SOUNDS[event]) return 1;
  return 0.95 + rand() * 0.1;
}

const tone = (wave: Tone["wave"], f: number, d: number, v: number, at = 0, to?: number): Tone => ({ wave, f, d, v, at, ...(to ? { to } : {}) });
const run = (freqs: number[], step: number, v: number, wave: Tone["wave"] = "square"): Tone[] =>
  freqs.map((f, i) => tone(wave, f, i === freqs.length - 1 ? step * 2 : step, v, i * step));

const TICK = [tone("square", 660, 0.03, 0.12)];
const BLIP = [tone("square", 440, 0.06, 0.18, 0, 660)];
const COIN = run([988, 1319], 0.06, 0.18);
const GOOD = run([523, 659, 784], 0.06, 0.2);
const FANFARE = run([523, 659, 784, 1047], 0.09, 0.22);
const THUD = [tone("triangle", 170, 0.12, 0.45, 0, 60)];
const POP = [tone("noise", 1800, 0.09, 0.22, 0, 400)];
const BOOM = [tone("noise", 900, 0.28, 0.4, 0, 80), tone("triangle", 110, 0.25, 0.4, 0, 40)];
const HURT = [tone("sawtooth", 320, 0.18, 0.25, 0, 90)];
const SAD = run([392, 330, 262], 0.13, 0.25, "triangle");
const BUZZ = [tone("sawtooth", 110, 0.12, 0.2)];
const WHOOSH = [tone("noise", 500, 0.18, 0.2, 0, 2400)];
const BELL = [tone("triangle", 880, 0.5, 0.3), tone("triangle", 1320, 0.4, 0.15)];

const LITTLE_FIRE_WEAPONS = {
  "fire-bow": [tone("noise", 2300, 0.075, 0.27, 0, 470), tone("triangle", 310, 0.09, 0.22, 0.008, 150)],
  "fire-blade": [tone("noise", 620, 0.16, 0.31, 0, 3100), tone("triangle", 460, 0.09, 0.1, 0.035, 240)],
  "fire-forge": [tone("noise", 470, 0.21, 0.32, 0, 1700), tone("triangle", 181, 0.16, 0.24, 0.03, 85)],
  "fire-magic": [tone("triangle", 285, 0.24, 0.25, 0, 1200), tone("triangle", 650, 0.19, 0.14, 0.03, 340), tone("noise", 1500, 0.12, 0.12, 0.055, 440)],
};

function caveEcho(tones: Tone[]): Tone[] {
  return [
    ...tones,
    ...tones.map((t) => ({ ...t, at: t.at + 0.075, f: t.f * 0.76, to: t.to === undefined ? undefined : t.to * 0.76, v: t.v * 0.26 })),
    ...tones.map((t) => ({ ...t, at: t.at + 0.16, f: t.f * 0.56, to: t.to === undefined ? undefined : t.to * 0.56, v: t.v * 0.12 })),
  ];
}

const FIRE_IMPACT = [tone("noise", 1300, 0.12, 0.28, 0, 220), tone("triangle", 155, 0.12, 0.29, 0, 70)];

/** Event name (as a sim reports it) to effect. Anything not listed is silent. */
export const SOUNDS: Record<string, Tone[]> = {
  // Menu and common
  page: TICK,
  select: BLIP,
  start: run([392, 523, 784], 0.07, 0.2),
  win: FANFARE,
  clear: FANFARE,
  over: SAD,
  hit: HURT,
  hurt: HURT,
  miss: SAD,
  error: BUZZ,
  // Task Force
  kill: POP,
  "kill-big": BOOM,
  carried: BUZZ,
  boss: run([220, 175, 220, 175], 0.16, 0.25, "sawtooth"),
  "boss-down": [...BOOM, ...FANFARE.map((t) => ({ ...t, at: t.at + 0.25 }))],
  pickup: COIN,
  // Stacker and Breakout
  drop: THUD,
  perfect: COIN,
  slice: [tone("noise", 3000, 0.07, 0.2, 0, 900), ...THUD],
  launch: BLIP,
  brick: [tone("square", 523, 0.05, 0.18)],
  streak: [tone("square", 784, 0.06, 0.18)],
  paddle: [tone("triangle", 262, 0.05, 0.35)],
  power: GOOD,
  // Inbox Zero
  pick: TICK,
  place: THUD,
  upgrade: GOOD,
  triage: COIN,
  leak: HURT,
  wave: run([330, 440], 0.09, 0.2),
  // Powder Run
  collect: COIN,
  note: GOOD,
  trick: WHOOSH,
  land: THUD,
  bail: [...BOOM, ...HURT],
  // Basecamp & A Little Fire
  ...LITTLE_FIRE_WEAPONS,
  "fire-bow-cave": caveEcho(LITTLE_FIRE_WEAPONS["fire-bow"]),
  "fire-blade-cave": caveEcho(LITTLE_FIRE_WEAPONS["fire-blade"]),
  "fire-forge-cave": caveEcho(LITTLE_FIRE_WEAPONS["fire-forge"]),
  "fire-magic-cave": caveEcho(LITTLE_FIRE_WEAPONS["fire-magic"]),
  "fire-impact": FIRE_IMPACT,
  "fire-impact-cave": caveEcho(FIRE_IMPACT),
  chop: THUD,
  fell: [...THUD, ...POP],
  spark: COIN,
  ember: BLIP,
  bell: BELL,
  sluice: WHOOSH,
  build: GOOD,
  secret: FANFARE,
  feed: BLIP,
  dispel: WHOOSH,
  dim: BUZZ,
  endure: GOOD,
  phase: [tone("triangle", 392, 0.3, 0.2, 0, 523)],
  // Tideglass
  crank: TICK,
  tune: BLIP,
  jam: BUZZ,
  lock: COIN,
  flare: WHOOSH,
  intercept: THUD,
  witness: GOOD,
  shard: COIN,
  glass: COIN,
  zone: BELL,
  // Wayfinder
  chart: GOOD,
  load: THUD,
  deliver: COIN,
  late: BUZZ,
  aground: BOOM,
  kraken: [tone("sawtooth", 70, 0.6, 0.3, 0, 140)],
  escape: GOOD,
  done: FANFARE,
  dock: BELL,
  attack: POP,
  loot: COIN,
  // Angler
  cast: WHOOSH,
  nibble: TICK,
  bite: BLIP,
  hook: GOOD,
  early: BUZZ,
  strain: [tone("sawtooth", 200, 0.05, 0.12)],
  snap: [...POP, ...SAD],
  catch: FANFARE,
  keep: COIN,
  release: WHOOSH,
  spot: TICK,
  // Astro Miner
  pulse: [tone("triangle", 620, 0.22, 0.25, 0, 180), tone("noise", 1200, 0.14, 0.16, 0, 320)],
  scan: [tone("triangle", 330, 0.3, 0.18, 0, 1320), tone("square", 1320, 0.08, 0.1, 0.32)],
  warp: [
    tone("triangle", 110, 0.34, 0.22, 0, 440),
    tone("sawtooth", 220, 0.56, 0.24, 0.26, 1240),
    tone("noise", 420, 0.48, 0.14, 0.30, 2200),
    ...GOOD.map((t) => ({ ...t, at: t.at + 0.68 })),
  ],
  comms: [tone("square", 740, 0.04, 0.14), tone("square", 988, 0.05, 0.14, 0.045)],
  repair: GOOD,
};

export type HapticKind =
  | "selection"
  | "impact"
  | "impactMedium"
  | "impactHeavy"
  | "rigid"
  | "soft"
  | "warning"
  | "error"
  | "success";

/** Shared haptic cue for every arcade event, kept beside `SOUNDS` so sound & feel stay in sync. */
export const HAPTICS: Record<string, HapticKind> = {
  // Menu and common
  page: "selection",
  select: "selection",
  start: "impactMedium",
  win: "impactHeavy",
  clear: "impactMedium",
  over: "error",
  hit: "warning",
  hurt: "warning",
  error: "warning",
  // Task Force
  kill: "impact",
  "kill-big": "impactHeavy",
  carried: "selection",
  boss: "impactHeavy",
  "boss-down": "impactHeavy",
  pickup: "impact",
  // Stacker & Breakout
  perfect: "impactHeavy",
  slice: "impact",
  launch: "impact",
  brick: "impact",
  streak: "impactHeavy",
  paddle: "impact",
  power: "impactMedium",
  miss: "error",
  // Inbox Zero
  pick: "selection",
  place: "impact",
  upgrade: "impactMedium",
  triage: "selection",
  leak: "warning",
  wave: "impactMedium",
  // Powder Run
  collect: "selection",
  note: "selection",
  trick: "impactMedium",
  land: "impactMedium",
  bail: "impactHeavy",
  // Basecamp & A Little Fire
  "fire-bow": "impact",
  "fire-bow-cave": "impact",
  "fire-blade": "impact",
  "fire-blade-cave": "impact",
  "fire-forge": "impact",
  "fire-forge-cave": "impact",
  "fire-magic": "impact",
  "fire-magic-cave": "impact",
  "fire-impact": "warning",
  "fire-impact-cave": "warning",
  chop: "impact",
  fell: "impactMedium",
  spark: "impact",
  ember: "impact",
  bell: "impactMedium",
  sluice: "impact",
  build: "impactMedium",
  secret: "impactHeavy",
  feed: "impactMedium",
  dispel: "impact",
  dim: "impactMedium",
  endure: "impactMedium",
  phase: "selection",
  attack: "impact",
  // Tideglass
  crank: "impactMedium",
  tune: "impact",
  jam: "impactMedium",
  lock: "selection",
  argue: "selection",
  flare: "selection",
  intercept: "impact",
  witness: "impact",
  shard: "impact",
  glass: "selection",
  drop: "impact",
  zone: "impact",
  log: "impact",
  step: "selection",
  // Wayfinder
  chart: "impact",
  lost: "impact",
  load: "impact",
  deliver: "impactMedium",
  late: "warning",
  aground: "impactHeavy",
  kraken: "impactHeavy",
  escape: "impactMedium",
  "escape-island": "impactMedium",
  done: "impact",
  dock: "impactMedium",
  loot: "impact",
  // Angler
  cast: "impact",
  nibble: "selection",
  bite: "rigid",
  hook: "impactHeavy",
  strain: "soft",
  tired: "warning",
  snap: "error",
  catch: "success",
  keep: "success",
  release: "impact",
  turn: "selection",
  spot: "selection",
  // Astro Miner
  pulse: "impactHeavy",
  scan: "impactMedium",
  warp: "success",
  comms: "selection",
  repair: "impactMedium",
};

/** Sample rate of every rendered sound (effects and ambience loops). */
export const RATE = 22050;

/** An effect as a 16-bit mono WAV file, for hosts that play files rather than synthesise live. */
export function renderWav(tones: Tone[], gain = 0.8): Uint8Array {
  return pcmWav(renderPcm(tones, gain));
}

function renderPcm(tones: Tone[], gain: number): Float32Array {
  const length = Math.max(1, Math.ceil(Math.max(...tones.map((t) => t.at + t.d)) * RATE));
  const mix = new Float32Array(length);
  // A fixed noise sequence, so an effect is the same file every time.
  let seed = 1;
  const noise = (): number => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };
  for (const t of tones) {
    const from = Math.floor(t.at * RATE), n = Math.floor(t.d * RATE);
    let phase = 0, low = 0;
    for (let i = 0; i < n && from + i < length; i++) {
      const p = i / n;
      // Frequency and volume slide exponentially, as the live synth does.
      const f = t.to ? t.f * Math.pow(t.to / t.f, p) : t.f;
      const vol = t.v * Math.pow(0.001 / t.v, p);
      let s: number;
      if (t.wave === "noise") {
        low += (noise() - low) * Math.min(1, (2 * Math.PI * f) / RATE);
        s = low;
      } else {
        phase = (phase + f / RATE) % 1;
        s = t.wave === "square" ? (phase < 0.5 ? 1 : -1) : t.wave === "sawtooth" ? phase * 2 - 1 : 1 - 4 * Math.abs(phase - 0.5);
      }
      mix[from + i] += s * vol * gain;
    }
  }
  return mix;
}

/** Keep the existing sound centered and add a softer, directional copy. */
export function renderReflectedWav(tones: Tone[], reflected: Tone[], echo: Pick<AcousticReflection, "delayMs" | "gain" | "pan">): Uint8Array {
  const direct = renderPcm(tones, 0.8);
  const bounce = renderPcm(reflected, 0.8);
  const offset = Math.round(echo.delayMs * RATE / 1000);
  const length = Math.max(direct.length, offset + bounce.length);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  left.set(direct);
  right.set(direct);
  for (let i = 0; i < bounce.length; i++) {
    const sample = bounce[i] * echo.gain;
    left[offset + i] += sample * Math.min(1, 1 - echo.pan);
    right[offset + i] += sample * Math.min(1, 1 + echo.pan);
  }
  return pcmWav(left, right);
}

/** 16-bit PCM WAV at the arcade's sample rate from samples in −1..1. */
export function pcmWav(mix: Float32Array, right?: Float32Array): Uint8Array {
  const length = mix.length;
  const channels = right ? 2 : 1;
  const stride = channels * 2;
  const out = new Uint8Array(44 + length * stride);
  const view = new DataView(out.buffer);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i);
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + length * stride, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, channels, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * stride, true);
  view.setUint16(32, stride, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, length * stride, true);
  const toSample = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 32767);
  for (let i = 0; i < length; i++) {
    view.setInt16(44 + i * stride, toSample(mix[i]), true);
    if (right) view.setInt16(46 + i * stride, toSample(right[i]), true);
  }
  return out;
}
