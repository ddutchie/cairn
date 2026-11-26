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
  // Basecamp
  chop: THUD,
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
};
