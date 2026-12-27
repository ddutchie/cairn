import { fnv1a } from "./hash";
import { masterTrim, scaleTones } from "./mastering";
import { MAX_EFFECT_SECONDS, RATE, renderPcm, reverbPcm, ROOM_WET, type Tone } from "./synth";

/**
 * The arcade's sound effects as data: a few synthesised notes per game event.
 * No audio files, and no player here — each host turns the notes into sound.
 */

/** Written cues: one take, no pitch scatter, no reverb. */
const MELODIC_EVENTS = new Set([
  "page", "select", "start", "win", "clear", "over", "miss", "error", "carried",
  "boss", "boss-down", "perfect", "power", "wave", "done", "dock", "chart", "escape", "catch",
  "office-pin", "office-cheer", "office-ask", "office-done",
]);

/** Micro pitch scatter (±5%) for repeated tactile SFX; melodic & UI cues stay at 1. */
export function pitchJitterFor(event: string, rand = Math.random): number {
  if (MELODIC_EVENTS.has(event) || !SOUNDS[event]) return 1;
  return 0.95 + rand() * 0.1;
}

/** True for effects heard over and over (hits, drops, impacts): they get several takes and pitch scatter. */
export function isTactile(event: string): boolean {
  return !MELODIC_EVENTS.has(event) && !!SOUNDS[event];
}

/** How many takes a tactile effect has; the host picks one at random each time. */
export const TAKES = 3;

/**
 * A slightly different performance of the same effect: each note a touch
 * sharper or flatter, longer or shorter, louder or softer. Deterministic, so
 * a take renders the same file every time. Take 0 is the effect as written.
 */
export function humanize(tones: Tone[], take: number, salt: string): Tone[] {
  if (take === 0) return tones;
  let h = fnv1a(`${salt}#${take}`) || 1;
  const r = () => {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
    return ((h >>> 0) / 4294967296) * 2 - 1;
  };
  return tones.map((t) => {
    const pitch = 1 + r() * 0.06;
    const d = t.d * (1 + r() * 0.1);
    return {
      ...t,
      f: t.f * pitch,
      ...(t.to ? { to: t.to * (pitch + r() * 0.05) } : {}),
      d: Math.min(d, MAX_EFFECT_SECONDS - t.at),
      v: Math.min(0.5, t.v * (1 + r() * 0.12)),
    };
  });
}

const takeCache = new Map<string, Tone[][]>();

/** Every take of an effect (one for melodic cues, `TAKES` for tactile ones). Empty when silent. */
export function soundTakes(event: string): Tone[][] {
  const hit = takeCache.get(event);
  if (hit) return hit;
  const base = SOUNDS[event];
  const raw = !base ? [] : isTactile(event) ? Array.from({ length: TAKES }, (_, i) => humanize(base, i, event)) : [base];
  // Mastered: every take scaled by the event's trim to its category's loudness (mastering.ts).
  const trim = raw.length ? masterTrim(event, raw[0]) : 1;
  const takes = raw.map((t) => scaleTones(t, trim));
  takeCache.set(event, takes);
  return takes;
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
const BELL = [tone("triangle", 880, 0.5, 0.3), tone("triangle", 1320, 0.4, 0.15)];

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
  loot: COIN,
  catch: FANFARE,
  // The Workspace: soft and low, mastered well under the games
  "office-type": [0, 0.11, 0.2, 0.36, 0.45, 0.58, 0.8].map((at, i) => tone("noise", 1500 + ((i * 370) % 700), 0.025, 0.1, at, 700)),
  "office-print": [0, 0.17, 0.34, 0.51].map((at) => tone("noise", 1300, 0.13, 0.1, at, 800)),
  "office-brew": [tone("noise", 420, 0.9, 0.12, 0, 900), tone("noise", 2200, 0.35, 0.05, 0.85, 700)],
  "office-water": [tone("triangle", 210, 0.09, 0.14, 0, 340), tone("triangle", 180, 0.1, 0.14, 0.16, 300), tone("triangle", 240, 0.08, 0.1, 0.33, 380)],
  "office-bin": [tone("noise", 1600, 0.08, 0.12, 0, 500), tone("triangle", 190, 0.07, 0.12, 0.05, 120)],
  "office-stone": [tone("triangle", 330, 0.05, 0.2, 0, 210), tone("noise", 900, 0.03, 0.1)],
  "office-tumble": [0, 0.09, 0.2, 0.29].map((at, i) => tone("triangle", 330 - i * 35, 0.06, 0.18, at, 170)),
  "office-purr": Array.from({ length: 12 }, (_, i) => tone("noise", 260, 0.05, 0.16, i * 0.075, 140)),
  "office-switch": [tone("noise", 1500, 0.02, 0.12), tone("triangle", 260, 0.03, 0.12, 0.01, 160)],
  "office-pin": [tone("triangle", 180, 0.05, 0.14, 0, 110), tone("triangle", 587, 0.22, 0.12, 0.05), tone("triangle", 784, 0.3, 0.1, 0.14)],
  "office-cheer": run([523, 659, 784, 1047], 0.1, 0.12, "triangle"),
  "office-ask": [tone("triangle", 659, 0.25, 0.14), tone("triangle", 880, 0.4, 0.14, 0.18)],
  "office-done": [tone("triangle", 587, 0.35, 0.12)],
};

export type HapticKind =
  | "selection"
  | "impact"
  | "impactMedium"
  | "impactHeavy"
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
  error: "warning",
  // Task Force
  kill: "impact",
  "kill-big": "impactHeavy",
  carried: "selection",
  boss: "impactHeavy",
  "boss-down": "impactHeavy",
  pickup: "impact",
  // Stacker & Breakout
  drop: "impact",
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
  // Wayfinder
  chart: "impact",
  lost: "impact",
  load: "impact",
  deliver: "impactMedium",
  late: "warning",
  aground: "impactHeavy",
  kraken: "impactHeavy",
  escape: "impactMedium",
  done: "impact",
  dock: "impactMedium",
  loot: "impact",
  catch: "success",
};

/** One take as a finished WAV, for a host that plays files: tactile effects get the room's tail baked in. */
export function renderCueWav(event: string, tones: Tone[]): Uint8Array {
  const dry = renderPcm(tones);
  if (!isTactile(event)) return pcmWav(dry);
  const [left, right] = reverbPcm(dry);
  for (let i = 0; i < left.length; i++) {
    left[i] = (dry[i] ?? 0) + left[i] * ROOM_WET;
    right[i] = (dry[i] ?? 0) + right[i] * ROOM_WET;
  }
  return pcmWav(left, right);
}

/** 16-bit PCM WAV at the arcade's sample rate from samples in −1..1. */
function pcmWav(mix: Float32Array, right?: Float32Array): Uint8Array {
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
