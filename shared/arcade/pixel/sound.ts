import { FOLEY, debris } from "../little-fire/foley";
import { REALM_SOUNDS } from "../little-fire/realm-sounds";
import { muffleCutoff, SPACES, type AcousticReflection, type AcousticSpace } from "./acoustics";
import { masterTrim, scaleTones } from "./mastering";
import { lowpassPcm, MAX_EFFECT_SECONDS, RATE, renderPcm, reverbPcm, type Tone } from "./synth";
import { voiceSounds, type VoiceCue } from "./voices";

export { RATE, type Tone };

/**
 * The arcade's sound effects as data: a few synthesised notes per game event.
 * No audio files, and no player here — each host turns the notes into sound.
 */

const MELODIC_EVENTS = new Set([
  "page", "select", "start", "win", "clear", "over", "miss", "error", "carried",
  "boss", "boss-down", "perfect", "power", "wave", "note", "bell", "build", "secret",
  "endure", "phase", "done", "dock", "chart", "lost", "escape", "escape-island",
  "catch", "keep", "zone", "argue", "log", "turn", "warp", "repair",
  // A Little Fire's cues and stingers: written, not scattered, and dry (no room).
  "panel", "ember-reclaim", "trade", "boon", "heartbeat",
  "sting-dawn", "sting-dusk", "sting-night", "sting-wave", "sting-cleared", "sting-boss", "sting-cave",
]);

/** Micro pitch scatter (±5%) for repeated tactile SFX; melodic & UI cues stay at 1. */
export function pitchJitterFor(event: string, rand = Math.random): number {
  if (MELODIC_EVENTS.has(event) || !SOUNDS[event]) return 1;
  return 0.95 + rand() * 0.1;
}

/** True for effects heard over and over (steps, hits, impacts): they get several takes and pitch scatter. */
export function isTactile(event: string): boolean {
  return !MELODIC_EVENTS.has(event) && !!SOUNDS[event];
}

/** How many takes a tactile effect has; the host picks one at random each time. */
export const TAKES = 3;

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * A slightly different performance of the same effect: each note a touch
 * sharper or flatter, longer or shorter, louder or softer. Deterministic, so
 * a take renders the same file every time. Take 0 is the effect as written.
 */
export function humanize(tones: Tone[], take: number, salt: string): Tone[] {
  if (take === 0) return tones;
  let h = hashString(`${salt}#${take}`) || 1;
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
      ...(t.cut ? { cut: t.cut * (1 + r() * 0.12) } : {}),
      d: Math.min(d, MAX_EFFECT_SECONDS - t.at),
      v: Math.min(0.5, t.v * (1 + r() * 0.12)),
    };
  });
}

const takeCache = new Map<string, Tone[][]>();

/** Every take of an effect (one for melodic cues, `TAKES` for tactile ones, or a hand-written set). Empty when silent. */
export function soundTakes(event: string): Tone[][] {
  const hit = takeCache.get(event);
  if (hit) return hit;
  const written = WRITTEN_TAKES[event];
  const base = SOUNDS[event];
  const raw = written ?? (!base ? [] : isTactile(event) ? Array.from({ length: TAKES }, (_, i) => humanize(base, i, event)) : [base]);
  // Mastered: every take scaled by the event's trim to its category's loudness (mastering.ts).
  const trim = raw.length ? masterTrim(event, raw[0]) : 1;
  const takes = raw.map((t) => scaleTones(t, trim));
  takeCache.set(event, takes);
  return takes;
}

const tone = (wave: Tone["wave"], f: number, d: number, v: number, at = 0, to?: number): Tone => ({ wave, f, d, v, at, ...(to ? { to } : {}) });
/** A tone with the synth's richer controls (attack, hold, filter, detune, vibrato). */
const shape = (wave: Tone["wave"], f: number, d: number, v: number, at: number, to: number | undefined, more: Partial<Tone>): Tone =>
  ({ ...tone(wave, f, d, v, at, to), ...more });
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
const WHOOSH = [tone("noise", 500, 0.18, 0.28, 0, 2400)];
const BELL = [tone("triangle", 880, 0.5, 0.3), tone("triangle", 1320, 0.4, 0.15)];

const LITTLE_FIRE_WEAPONS = {
  "fire-bow": [tone("noise", 2300, 0.075, 0.27, 0, 470), tone("triangle", 310, 0.09, 0.22, 0.008, 150)],
  "fire-blade": [tone("noise", 620, 0.16, 0.31, 0, 3100), tone("triangle", 460, 0.09, 0.1, 0.035, 240)],
  "fire-forge": [tone("noise", 470, 0.21, 0.32, 0, 1700), tone("triangle", 181, 0.16, 0.24, 0.03, 85)],
  "fire-magic": [tone("triangle", 285, 0.24, 0.25, 0, 1200), tone("triangle", 650, 0.19, 0.14, 0.03, 340), tone("noise", 1500, 0.12, 0.12, 0.055, 440)],
};

const SMALL_FALL = [tone("noise", 1400, 0.18, 0.3, 0, 300), tone("triangle", 380, 0.16, 0.2, 0, 120)];
const LITTLE_FIRE_CUES = {
  ...FOLEY,
  ...REALM_SOUNDS,
  dash: WHOOSH,
  "world-fire-light": [tone("noise", 480, 0.34, 0.37, 0, 2100), tone("noise", 4300, 0.045, 0.25, 0.16, 850)],
  "world-pot-break": [tone("noise", 4500, 0.12, 0.37, 0, 970), tone("triangle", 740, 0.12, 0.18, 0, 290), tone("noise", 2600, 0.07, 0.2, 0.09, 820)],
  // A warm rising chime with a shimmer on top: the hero drinks from a healing pot.
  "world-heal": [...run([523, 659, 784, 1047], 0.07, 0.2, "triangle").map(t => ({ ...t, at: t.at + 0.12 })),
    shape("sine", 1568, 0.5, 0.07, 0.3, 2093, { a: 0.08 })],
  "world-wardstone": [tone("triangle", 392, 0.44, 0.29, 0, 480), tone("triangle", 659, 0.40, 0.2, 0.09, 820)],
  "world-sluice": [tone("noise", 320, 0.31, 0.4, 0, 130), tone("noise", 2400, 0.77, 0.36, 0.13, 500)],
  "world-gate": [tone("noise", 330, 0.5, 0.44, 0, 870), tone("triangle", 94, 0.23, 0.35, 0.4, 42)],
  "trap-click": [tone("triangle", 620, 0.05, 0.3, 0, 410), tone("noise", 2600, 0.05, 0.22, 0.03, 900)],
  "trap-darts": [tone("noise", 5200, 0.06, 0.3, 0, 2400), tone("noise", 4800, 0.06, 0.26, 0.05, 2200), tone("noise", 5400, 0.06, 0.24, 0.1, 2500)],
  "trap-spikes": [tone("noise", 3400, 0.08, 0.32, 0, 1200), tone("triangle", 880, 0.06, 0.16, 0, 520)],
  "trap-rumble": [tone("triangle", 62, 0.9, 0.45, 0, 48), tone("noise", 180, 0.9, 0.36, 0.05, 90)],
  "trap-blade": [tone("noise", 1800, 0.22, 0.2, 0, 700), tone("triangle", 330, 0.12, 0.08, 0.05, 280)],
  "trap-crumble": [tone("noise", 900, 0.3, 0.3, 0, 300), tone("noise", 2200, 0.12, 0.2, 0.12, 700), tone("noise", 1500, 0.12, 0.2, 0.22, 500)],
  "trap-crash": [tone("noise", 420, 0.45, 0.5, 0, 120), tone("triangle", 70, 0.35, 0.42, 0, 40)],
  "world-chest": [tone("noise", 650, 0.19, 0.27, 0, 1200), ...run([392, 523, 659, 784], 0.105, 0.24, "triangle").map(t => ({ ...t, at: t.at + 0.17 }))],
  // Keep heel contact on the walk beat. The short tail carries the surface.
  "step-dirt": [
    tone("noise", 520, 0.10, 0.15, 0, 220),
    shape("noise", 1350, 0.065, 0.07, 0.038, 610, { filter: "band", q: 1.2 }),
  ],
  "step-stone": [
    tone("noise", 2200, 0.055, 0.13, 0, 490), tone("triangle", 290, 0.065, 0.09, 0, 130),
    shape("noise", 3100, 0.035, 0.06, 0.049, 1200, { filter: "band", q: 2 }),
  ],
  "step-wood": [
    tone("triangle", 148, 0.085, 0.17, 0, 91), tone("noise", 1900, 0.04, 0.08),
    shape("triangle", 315, 0.12, 0.045, 0.014, 276, { a: 0.006 }),
  ],
  "step-water": [
    tone("noise", 3200, 0.14, 0.18, 0, 530),
    shape("noise", 1640, 0.10, 0.11, 0.062, 760, { filter: "band", q: 1.3, a: 0.012 }),
    shape("sine", 310, 0.053, 0.05, 0.084, 610, { a: 0.004 }),
  ],
  "impact-stone": [tone("noise", 3400, 0.14, 0.38, 0, 440), tone("triangle", 260, 0.10, 0.18, 0, 100)],
  "impact-magic": [tone("noise", 3400, 0.25, 0.33, 0, 340), tone("triangle", 590, 0.24, 0.24, 0, 160)],
  "impact-wood": [tone("noise", 1100, 0.12, 0.34, 0, 380), tone("triangle", 150, 0.14, 0.26, 0, 82)],
  // Short, low-level signatures between attacks. Keep rising warning sweeps distinct.
  "foe-ambient-imp": [0, 0.115].map((at, i) =>
    shape("triangle", 630 - i * 95, 0.095, 0.16, at, 370 - i * 55, { a: 0.008, vib: 0.04, vibHz: 28 })),
  "foe-ambient-spitter": [
    shape("noise", 580, 0.32, 0.3, 0, 290, { filter: "band", q: 4, a: 0.045 }),
    shape("sine", 220, 0.18, 0.16, 0.055, 109, { vib: 0.18, vibHz: 19 }),
  ],
  "foe-ambient-crawler": [0, 0.048, 0.136, 0.22].map((at, i) =>
    shape("noise", 1750 + (i % 2) * 690, 0.047, 0.27 - i * 0.03, at, 920, { filter: "band", q: 3, a: 0.002 })),
  "foe-ambient-shaman": [
    shape("sine", 201, 0.63, 0.14, 0, 182, { a: 0.12, hold: 0.14, vib: 0.016, vibHz: 5 }),
    shape("triangle", 303, 0.46, 0.07, 0.085, 272, { a: 0.09 }),
  ],
  "foe-ambient-skeleton": [0, 0.085, 0.235].flatMap((at, i) => [
    shape("noise", 1680, 0.045, 0.18, at, 810, { filter: "band", q: 2 }),
    tone("sine", [805, 590, 720][i], 0.065, 0.13, at, 450),
  ]),
  "foe-ambient-thief": [
    shape("noise", 1450, 0.29, 0.27, 0, 680, { filter: "band", q: 1.4, a: 0.045 }),
    tone("triangle", 1060, 0.055, 0.075, 0.095, 870),
    tone("triangle", 1470, 0.04, 0.06, 0.158, 1300),
  ],
  "foe-ambient-lurker": [
    shape("noise", 2200, 0.5, 0.26, 0, 720, { filter: "band", q: 5, a: 0.13 }),
    shape("noise", 930, 0.26, 0.18, 0.22, 460, { filter: "band", q: 3, a: 0.05 }),
  ],
  "foe-ambient-titan": [
    shape("triangle", 82, 0.61, 0.21, 0, 65, { a: 0.11, vib: 0.025, vibHz: 8 }),
    shape("noise", 230, 0.52, 0.36, 0.06, 135, { filter: "band", q: 2, a: 0.075 }),
    shape("sine", 164, 0.42, 0.12, 0.12, 130, { a: 0.09 }),
  ],
  "foe-ambient-growl": [tone("noise", 370, 0.27, 0.24, 0, 190), tone("triangle", 120, 0.22, 0.14, 0.04, 83)],
  "foe-ambient-bat": [tone("triangle", 1250, 0.075, 0.14, 0, 1950), tone("noise", 950, 0.13, 0.14, 0.04, 360)],
  "foe-ambient-husk": [tone("triangle", 138, 0.24, 0.2, 0, 96), tone("square", 410, 0.05, 0.05, 0.02, 380), tone("noise", 520, 0.2, 0.16, 0.05, 210)],
  "foe-ambient-heavy": [tone("triangle", 104, 0.22, 0.24, 0, 63), tone("noise", 265, 0.26, 0.24, 0.015, 105)],
  "water-drop-light": [tone("triangle", 1420, 0.085, 0.22, 0, 610), tone("noise", 2100, 0.06, 0.14, 0.002, 650)],
  "water-drop-deep": [tone("triangle", 780, 0.13, 0.24, 0, 315), tone("triangle", 1120, 0.10, 0.09, 0.047, 400)],
  "foe-stalker-tell": [tone("noise", 680, 0.25, 0.44, 0, 240), tone("triangle", 130, 0.2, 0.22, 0, 76)],
  "foe-stalker-pounce": [tone("noise", 360, 0.16, 0.43, 0, 2800), tone("triangle", 116, 0.1, 0.27, 0.04, 63)],
  "foe-bat-tell": [tone("triangle", 2350, 0.095, 0.23, 0, 970), tone("triangle", 1820, 0.1, 0.28, 0.08, 680)],
  "foe-bat-strike": [tone("noise", 2250, 0.13, 0.34, 0, 420)],
  "foe-spit-tell": [tone("sawtooth", 85, 0.26, 0.17, 0, 235), tone("noise", 480, 0.19, 0.27, 0.05, 880)],
  "foe-spit-release": [tone("noise", 540, 0.14, 0.32, 0, 1700)],
  "foe-spit-splash": [tone("noise", 2400, 0.23, 0.41, 0, 330), tone("triangle", 175, 0.13, 0.2, 0, 57)],
  "foe-ward": [tone("triangle", 365, 0.34, 0.25, 0, 605), tone("triangle", 543, 0.3, 0.16, 0.075, 444)],
  "foe-titan-tell": [tone("triangle", 87, 0.48, 0.4, 0, 54), tone("noise", 310, 0.33, 0.34, 0.08, 135)],
  "foe-titan-slam": [tone("triangle", 124, 0.32, 0.5, 0, 45), tone("noise", 1600, 0.38, 0.5, 0, 180)],
  "foe-melee-tell": [
    tone("noise", 310, 0.15, 0.36, 0, 940),
    tone("triangle", 175, 0.13, 0.17, 0.01, 345),
  ],
  "foe-melee-strike": [tone("noise", 1000, 0.12, 0.26, 0, 180)],
  "step-snow": [shape("noise", 1300, 0.12, 0.17, 0, 600, { filter: "band", q: 0.9, a: 0.02 }), shape("noise", 3600, 0.05, 0.06, 0.01, undefined, { filter: "high" })],
  "step-grass": [
    tone("noise", 430, 0.072, 0.11, 0, 215),
    shape("noise", 1900, 0.105, 0.13, 0.019, 900, { filter: "band", q: 0.8, a: 0.01 }),
  ],
  "step-gravel": [...debris(0, .115, 5, 3200, 217), shape("noise", 2600, 0.07, 0.16, 0, undefined, { filter: "band", q: 1.5 }), shape("noise", 4200, 0.04, 0.1, 0.02, undefined, { filter: "high" })],
  "body-fall": [tone("triangle", 110, 0.25, 0.45, 0, 45), tone("noise", 700, 0.25, 0.35, 0, 150)],
  "fire-sputter": [tone("noise", 900, 0.25, 0.22, 0, 300), shape("noise", 3500, 0.06, 0.15, 0.08, undefined, { filter: "band", q: 2 }), tone("triangle", 120, 0.15, 0.15, 0.02, 70)],
  // Each foe falls its own way.
  "foe-death-small": SMALL_FALL,
  "foe-death-skeleton": SMALL_FALL,
  "foe-death-bat": [shape("triangle", 2200, 0.14, 0.2, 0, 700, { vib: 0.05, vibHz: 24 }), shape("noise", 3000, 0.1, 0.15, 0, undefined, { filter: "band", q: 2 })],
  "foe-death-stalker": [shape("sawtooth", 260, 0.4, 0.25, 0, 90, { filter: "low", cut: 1200, vib: 0.05, vibHz: 9 }), tone("noise", 500, 0.2, 0.2, 0)],
  "foe-death-spitter": [tone("noise", 2400, 0.3, 0.32, 0, 400), shape("sine", 180, 0.25, 0.3, 0.02, 60, {})],
  "foe-death-shaman": [shape("triangle", 660, 0.45, 0.2, 0, 330, { hold: 0.05, detune: 25 }), shape("noise", 5000, 0.2, 0.15, 0, undefined, { filter: "high" })],
  "foe-death-brute": [tone("noise", 600, 0.5, 0.4, 0, 120), tone("triangle", 90, 0.4, 0.4, 0, 40), shape("noise", 2600, 0.12, 0.2, 0.12, undefined, { filter: "band", q: 2 })],
  "foe-death-titan": [
    ...debris(.23, 1.42, 16, 1400, 725),
    shape("sine", 86, 1.65, .2, .08, 36, { sustain: { decay: .19, level: .22, release: .91 } }),
    shape("triangle", 70, 0.9, 0.5, 0, 30, { a: 0.02 }),
    tone("noise", 400, 0.9, 0.45, 0, 60),
    shape("noise", 3000, 0.2, 0.25, 0.25, undefined, { filter: "band", q: 2 }),
    shape("sawtooth", 110, 0.7, 0.2, 0.05, 55, { filter: "low", cut: 600 }),
  ],
  // Campfire penguins.
  "penguin-noot": [
    shape("sawtooth", 520, 0.11, 0.26, 0, 610, { a: 0.01, filter: "band", cut: 1100, q: 3, vib: 0.03, vibHz: 18 }),
    shape("sawtooth", 600, 0.16, 0.28, 0.12, 470, { a: 0.01, filter: "band", cut: 1000, q: 3, vib: 0.03, vibHz: 18 }),
  ],
  "penguin-chirp": [shape("triangle", 900, 0.09, 0.16, 0, 1250, { a: 0.01, vib: 0.04, vibHz: 22 }), shape("triangle", 1100, 0.07, 0.12, 0.1, 1400, { a: 0.01 })],
  "penguin-snicker": [0, 0.07, 0.14].map((at, i) => shape("sawtooth", 760 - i * 70, 0.05, 0.16, at, 640 - i * 70, { filter: "band", cut: 1300, q: 3, a: 0.005 })),
  "penguin-pat": [shape("noise", 1300, 0.045, 0.19, 0, 700, { filter: "band", q: 1.2, a: 0.002 })],
  "penguin-flap": [0, 0.05, 0.1].map((at) => shape("noise", 900, 0.035, 0.12, at, undefined, { filter: "band", q: 1.5, a: 0.003 })),
  "penguin-splash": [tone("noise", 2600, 0.2, 0.24, 0, 600), shape("sine", 340, 0.12, 0.12, 0.05, 820, { a: 0.005 })],
  // Distant one-offs (little-fire/soundscape.ts): quiet, and placed in the world.
  "amb-ember-pop": [
    shape("noise", 960, 0.08, 0.27, 0, 340, { filter: "band", q: 1.4, a: 0.002 }),
    shape("noise", 3100, 0.055, 0.16, 0.095, 1400, { filter: "band", q: 2, a: 0.002 }),
    shape("noise", 2200, 0.42, 0.14, 0.11, 800, { filter: "band", q: 1.2, a: 0.035 }),
  ],
  "amb-river-ripple": [
    shape("noise", 730, 0.54, 0.29, 0, 1650, { filter: "band", q: 1.5, a: 0.09 }),
    shape("sine", 365, 0.09, 0.075, 0.12, 670, { a: 0.01 }),
    shape("sine", 490, 0.07, 0.055, 0.21, 790, { a: 0.006 }),
    shape("noise", 1480, 0.39, 0.23, 0.27, 470, { filter: "band", q: 1.6, a: 0.06 }),
  ],
  "amb-leaves": [
    shape("noise", 1250, 0.68, 0.29, 0, 2500, { filter: "band", q: 1.3, a: 0.15 }),
    shape("noise", 3100, 0.46, 0.18, 0.31, 1650, { filter: "band", q: 2, a: 0.08 }),
    shape("noise", 2200, 0.26, 0.13, 0.74, 1300, { filter: "band", q: 1.2, a: 0.06 }),
  ],
  "amb-cave-drip": [
    shape("noise", 2400, 0.045, 0.22, 0, 850, { filter: "band", q: 2, a: 0.002 }),
    shape("sine", 610, 0.11, 0.18, 0.006, 1050, { a: 0.003 }),
    shape("sine", 820, 0.08, 0.09, 0.37, 1350, { a: 0.002 }),
  ],
  "amb-anvil": [tone("triangle", 917, .23, .16, 0, 870), tone("sine", 2130, .12, .08, 0, 2110)],
  "amb-raven": [shape("triangle", 580, .31, .17, 0, 320, { a: .03, vib: .14, vibHz: 39 }), tone("noise", 930, .23, .09, 0, 540)],
  "amb-raven-reply": [shape("triangle", 490, .38, .16, 0, 250, { a: .04, vib: .12, vibHz: 34 }), tone("noise", 820, .29, .08, 0, 410)],
  "amb-bird-chirp": [shape("sine", 3200, 0.06, 0.12, 0, 4300, { a: 0.008 }), shape("sine", 3450, 0.05, 0.1, 0.09, 4600, { a: 0.006 })],
  "amb-bird-trill": [shape("sine", 2850, 0.34, 0.1, 0, 2950, { a: 0.02, hold: 0.2, vib: 0.07, vibHz: 27 }), shape("sine", 3650, 0.12, 0.09, 0.38, 3200, { a: 0.01 })],
  "amb-woodpecker": [0, 0.055, 0.105, 0.15, 0.19, 0.23].map((at, i) => shape("noise", 1900, 0.028, 0.22 - i * 0.02, at, undefined, { filter: "band", q: 4, a: 0.001 })),
  "amb-evening-song": [
    shape("sine", 1800, 0.18, 0.1, 0, 2400, { a: 0.03 }),
    shape("sine", 2400, 0.24, 0.09, 0.22, 1700, { a: 0.02 }),
    shape("sine", 2050, 0.32, 0.08, 0.5, undefined, { a: 0.03, hold: 0.12, vib: 0.03, vibHz: 9 }),
  ],
  "amb-owl": [
    shape("sine", 420, 0.3, 0.15, 0, 390, { a: 0.05, hold: 0.1 }),
    shape("sine", 440, 0.45, 0.17, 0.42, 370, { a: 0.06, hold: 0.16, vib: 0.01, vibHz: 5 }),
  ],
  "amb-howl": [shape("sine", 330, 0.95, 0.13, 0, 560, { a: 0.25, hold: 0.35, detune: 12, vib: 0.018, vibHz: 5 })],
  "amb-branch-creak": [shape("sawtooth", 140, 0.42, 0.12, 0, 118, { a: 0.06, filter: "band", cut: 900, q: 6, vib: 0.04, vibHz: 11 })],
  "amb-wind-gust": [
    shape("noise", 600, 0.95, 0.24, 0, 1400, { filter: "band", q: 1.2, a: 0.35, hold: 0.15 }),
    shape("noise", 280, 0.9, 0.18, 0.05, undefined, { a: 0.3 }),
  ],
  // A storm gust: the howl building down the valley, then the blast at the fire.
  "storm-gust-warn": [
    shape("noise", 320, 0.88, 0.2, 0, 1700, { filter: "band", q: 1.4, a: 0.6, hold: 0.12 }),
    shape("noise", 180, 0.8, 0.14, 0.05, 420, { a: 0.55 }),
  ],
  "storm-gust": [
    shape("noise", 1500, 0.75, 0.36, 0, 220, { filter: "band", q: 0.9, a: 0.02, hold: 0.1 }),
    shape("noise", 160, 0.85, 0.3, 0.02, 70, { a: 0.05 }),
  ],
  "amb-thunder": [
    shape("noise", 900, 0.28, 0.3, 0, 200, { a: 0.01 }),
    shape("noise", 240, 0.95, 0.5, 0.02, 80, { a: 0.04, hold: 0.15 }),
    shape("triangle", 48, 0.9, 0.36, 0.03, 34, { a: 0.06 }),
  ],
  "amb-cave-pebbles": [0, 0.07, 0.16, 0.21, 0.33].map((at, i) => shape("noise", 3000 - i * 220, 0.03, 0.2 - i * 0.025, at, undefined, { filter: "band", q: 3, a: 0.001 })),
  "amb-cave-groan": [
    shape("sawtooth", 55, 0.95, 0.3, 0, 47, { a: 0.2, filter: "low", cut: 320, q: 2, detune: 18 }),
    shape("noise", 140, 0.8, 0.2, 0.08, undefined, { a: 0.12 }),
  ],
  "amb-cave-moan": [shape("noise", 260, 0.95, 0.45, 0, 340, { filter: "band", q: 8, a: 0.3, hold: 0.2 })],
  "amb-crypt-settle": [
    shape("noise", 700, 0.5, 0.25, 0, 480, { filter: "band", q: 2, a: 0.05 }),
    shape("triangle", 70, 0.4, 0.2, 0.02, 58, { a: 0.03 }),
  ],
};

export interface LittleFireCue {
  /** Native buffer variant for repeated creature calls. */
  take?: number;
  event: keyof typeof LITTLE_FIRE_CUES | VoiceCue;
  x: number;
  y: number;
  gain: number;
  pan: number;
  /** 0 = clear, 1 = far and behind rock (see `muffleCutoff`). */
  muffle: number;
  /** Optional relative 3D offset from the listener (-1..1 across hearing range) for multichannel / 5.1 / Atmos spatialization. */
  dx?: number;
  dy?: number;
  dz?: number;
}

export const PLAYER_ACTIONS = new Set(["chop", "fire-bow", "fire-blade", "fire-forge", "fire-magic"]);

export function cuePriority(event: string): number {
  if (PLAYER_ACTIONS.has(event)) return 2;
  if (event === "hurt" || event === "hero-hurt" || event === "hearth-hit" || event === "heartbeat") return 4;
  if (event.startsWith("sting-")) return 2;
  if (event.startsWith("foe-") && event.endsWith("-tell")) return 3;
  if (event.startsWith("step-") || event.startsWith("foe-ambient-") || event.startsWith("water-drop-") || event.startsWith("amb-")) return 0;
  return 1;
}

const FIRE_IMPACT = [tone("noise", 1300, 0.12, 0.28, 0, 220), tone("triangle", 155, 0.12, 0.29, 0, 70)];

/** Effects with hand-written takes instead of humanized copies (each still listed in `SOUNDS` as take 0). */
const WRITTEN_TAKES: Record<string, Tone[][]> = {};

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
  ...LITTLE_FIRE_CUES,
  ...voiceSounds(),
  "fire-impact": FIRE_IMPACT,
  // A short leading edge, then the body of the hit a few milliseconds later.
  "hit-bow": [
    shape("noise", 3300, 0.035, 0.32, 0, 1150, { filter: "band", q: 1.5 }),
    tone("triangle", 245, 0.082, 0.29, 0.006, 105),
    tone("triangle", 510, 0.045, 0.09, 0.024, 365),
  ],
  "hit-blade": [
    shape("noise", 2450, 0.062, 0.34, 0, 650, { filter: "band", q: 0.85 }),
    tone("triangle", 185, 0.125, 0.36, 0.005, 68),
    tone("sine", 1180, 0.077, 0.075, 0.012, 970),
  ],
  "hit-maul": [
    shape("noise", 1200, 0.08, 0.32, 0, 290, { filter: "band", q: 0.9 }),
    tone("triangle", 155, 0.18, 0.4, 0.004, 54),
    tone("sine", 330, 0.09, 0.14, 0.012, 170),
  ],
  "hit-magic": [
    shape("noise", 4200, 0.056, 0.19, 0, undefined, { filter: "high" }),
    tone("sine", 920, 0.14, 0.21, 0, 400),
    tone("triangle", 310, 0.11, 0.23, 0.008, 126),
    tone("sine", 610, 0.11, 0.085, 0.047, 825),
  ],
  "hearth-hit": [tone("triangle", 220, 0.11, 0.38, 0, 95), tone("noise", 1700, 0.13, 0.25, 0, 380), tone("triangle", 165, 0.12, 0.3, 0.105, 80)],
  "hero-hurt": [tone("triangle", 140, 0.12, 0.45, 0, 70), shape("sawtooth", 380, 0.18, 0.3, 0.01, 200, { filter: "band", cut: 900, q: 3, vib: 0.06, vibHz: 30 })],
  "wood-pickup": [tone("triangle", 330, 0.07, 0.3, 0, 260), tone("triangle", 420, 0.07, 0.25, 0.06, 330), shape("noise", 1500, 0.03, 0.15, 0, undefined, { filter: "band", q: 2 })],
  "ember-reclaim": [shape("sine", 880, 0.3, 0.2, 0, undefined, { a: 0.01 }), shape("sine", 1320, 0.3, 0.15, 0.08, undefined, { a: 0.01 }), shape("noise", 3000, 0.2, 0.1, 0, undefined, { filter: "band", q: 3 })],
  trade: [tone("triangle", 160, 0.1, 0.35, 0, 90), shape("sine", 1318, 0.25, 0.18, 0.1, undefined, {}), shape("sine", 1760, 0.3, 0.16, 0.18, undefined, {})],
  boon: [...run([523, 659, 784, 1047, 1319], 0.07, 0.18, "sine"), shape("noise", 6000, 0.5, 0.1, 0.05, undefined, { filter: "high", a: 0.1 })],
  panel: [tone("triangle", 520, 0.05, 0.14, 0, 600), shape("noise", 2500, 0.04, 0.08, 0, undefined, { filter: "band", q: 2 })],
  heartbeat: [shape("sine", 60, 0.12, 0.45, 0, 40, { a: 0.004 }), shape("sine", 55, 0.12, 0.35, 0.16, 38, { a: 0.004 })],
  "sting-dawn": [...run([392, 494, 587, 784], 0.12, 0.2, "triangle").map((t) => ({ ...t, a: 0.02 })), shape("sine", 1568, 0.5, 0.08, 0.4, undefined, { a: 0.05, hold: 0.1 })],
  "sting-dusk": [shape("triangle", 392, 0.5, 0.2, 0, undefined, { a: 0.05, hold: 0.15 }), shape("triangle", 330, 0.6, 0.2, 0.35, undefined, { a: 0.05, hold: 0.15, detune: 8 })],
  "sting-night": [
    shape("sawtooth", 147, 0.9, 0.2, 0, undefined, { a: 0.08, filter: "low", cut: 700, detune: 10 }),
    shape("triangle", 175, 0.8, 0.16, 0.15, undefined, { a: 0.06 }),
    shape("triangle", 208, 0.65, 0.14, 0.3, undefined, { a: 0.06 }),
    shape("noise", 120, 0.9, 0.15, 0, undefined, { a: 0.2 }),
  ],
  "sting-wave": [
    ...[0, 0.25, 0.5].flatMap((at) => [tone("triangle", 90, 0.2, 0.45, at, 45), tone("noise", 500, 0.15, 0.25, at, 100)]),
    shape("sawtooth", 110, 0.45, 0.2, 0.5, undefined, { a: 0.04, filter: "low", cut: 900, detune: 15 }),
  ],
  "sting-cleared": [...run([523, 659, 784], 0.1, 0.2, "triangle"), shape("sine", 1047, 0.55, 0.14, 0.3, undefined, { a: 0.02, hold: 0.1 })],
  "sting-boss": [
    shape("triangle", 55, 0.9, 0.5, 0, 40, { a: 0.02 }),
    shape("sawtooth", 110, 0.9, 0.25, 0, undefined, { a: 0.1, filter: "low", cut: 500, detune: 20 }),
    shape("sawtooth", 116.5, 0.6, 0.18, 0.3, undefined, { a: 0.08, filter: "low", cut: 700 }),
    tone("noise", 300, 0.6, 0.25, 0),
  ],
  "sting-cave": [
    shape("sine", 196, 0.9, 0.2, 0, undefined, { a: 0.15, hold: 0.2, vib: 0.01, vibHz: 4 }),
    shape("sine", 294, 0.7, 0.14, 0.2, undefined, { a: 0.15 }),
    shape("noise", 400, 0.9, 0.15, 0, undefined, { a: 0.3 }),
  ],
  chop: [...THUD, tone("noise", 2500, 0.11, 0.31, 0, 390)],
  fell: [...THUD, ...POP],
  spark: COIN,
  ember: BLIP,
  bell: BELL,
  sluice: WHOOSH,
  build: GOOD,
  secret: FANFARE,
  feed: [
    tone("triangle", 112, 0.105, 0.33, 0, 58),
    tone("noise", 2000, 0.19, 0.26, 0.02, 480),
    tone("noise", 3700, 0.035, 0.14, 0.128, 1200),
    tone("noise", 2900, 0.045, 0.1, 0.215, 950),
  ],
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
  "fire-blade": "impact",
  "fire-forge": "impact",
  "fire-magic": "impact",
  "fire-impact": "warning",
  "hit-bow": "impact",
  "hit-blade": "impact",
  "hit-maul": "impactHeavy",
  "hit-magic": "impact",
  "hero-hurt": "warning",
  "foe-fell": "impact",
  "wood-pickup": "selection",
  "world-heal": "success",
  "ember-reclaim": "impact",
  dash: "impactMedium",
  trade: "impactMedium",
  boon: "success",
  panel: "selection",
  heartbeat: "soft",
  "sting-dawn": "impactMedium",
  "sting-dusk": "selection",
  "sting-night": "impactMedium",
  "sting-wave": "impactHeavy",
  "sting-cleared": "success",
  "sting-boss": "impactHeavy",
  "sting-cave": "impactMedium",
  "storm-gust": "impactHeavy",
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

/** An effect as a 16-bit mono WAV file, for hosts that play files rather than synthesise live. */
export function renderWav(tones: Tone[], gain = 0.8): Uint8Array {
  return pcmWav(renderPcm(tones, gain));
}

export interface CueRender {
  pan?: number;
  muffle?: number;
  space?: AcousticSpace;
  /** How much of the effect reaches the room (0 for UI and fanfares). */
  send?: number;
}

/**
 * One take as a finished stereo WAV for a host without live filters (mobile):
 * muffled, panned, and with the room's reverb tail baked in, the same
 * processing the desktop graph applies live.
 */
export function renderCueWav(tones: Tone[], opts: CueRender = {}): Uint8Array {
  const dry = renderPcm(tones, 0.8);
  if (opts.muffle) lowpassPcm(dry, muffleCutoff(opts.muffle));
  const pan = opts.pan ?? 0;
  const room = opts.space && opts.send ? SPACES[opts.space] : undefined;
  if (!room && !pan) return pcmWav(dry);
  const [wetL, wetR] = room ? reverbPcm(dry, room) : [new Float32Array(0), new Float32Array(0)];
  const length = Math.max(dry.length, wetL.length);
  const left = new Float32Array(length), right = new Float32Array(length);
  const gl = Math.min(1, 1 - pan), gr = Math.min(1, 1 + pan);
  for (let i = 0; i < dry.length; i++) {
    left[i] = dry[i] * gl;
    right[i] = dry[i] * gr;
  }
  if (room) {
    const wet = room.wet * (opts.send ?? 1);
    for (let i = 0; i < wetL.length; i++) {
      left[i] += wetL[i] * wet;
      right[i] += wetR[i] * wet;
    }
  }
  return pcmWav(left, right);
}

/** Stereo WAV for hosts that don't provide a pan control on the native player. */
export function renderPannedWav(tones: Tone[], pan: number, delayMs = 0): Uint8Array {
  const pcm = renderPcm(delayMs ? tones.map(tone => ({ ...tone, at: tone.at + delayMs / 1000 })) : tones, 0.8);
  const left = Math.min(1, 1 - pan), right = Math.min(1, 1 + pan);
  return pcmWav(pcm.map(sample => sample * left), pcm.map(sample => sample * right));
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
export function pcmWav(mix: Float32Array, right?: Float32Array, rate = RATE): Uint8Array {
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
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * stride, true);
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
