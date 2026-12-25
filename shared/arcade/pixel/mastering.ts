/**
 * Mastering for synthesised effects: every effect has a loudness target by category, and
 * `masterTrim` scales its tones so take 0 lands on it (`soundTakes` applies the trim, so every
 * host, desktop, mobile and native, plays mastered effects). See docs/audio-mastering.md.
 *
 * Targets are momentary-max LUFS of the dry effect rendered at `MASTER_RENDER_GAIN`, before cue
 * gain (distance, muffle) and bus volume. Beds are mastered in `ambience.ts`.
 */
import { dbToGain, gainToDb, momentaryMax, peakLinear } from "./loudness";
import { RATE, renderPcm, type Tone } from "./synth";

/** The gain every host renders effects at. */
export const MASTER_RENDER_GAIN = 0.8;
/** No effect is pushed or pulled further than this (dB): a target miss beyond it is a sound to redesign. */
const MAX_TRIM_DB = 18;
/** Sample peak ceiling at the render gain (−1 dBFS), so a boosted effect can't clip on its own. */
const PEAK_CEILING = dbToGain(-1);

export type MixCategory = "big" | "sting" | "alarm" | "combat" | "tell" | "world" | "ui" | "voice" | "ambient" | "step";

/** Loudness targets (LUFS, momentary max). Beds mix at about −30 to −36, so gameplay sits above them. */
export const CATEGORY_TARGET: Record<MixCategory, number> = {
  big: -22, // boss deaths, titan slams, collapses
  sting: -22, // musical stings (dusk, boss, cleared)
  alarm: -24, // the hero hurt, heartbeat
  combat: -26, // swings, hits, kills, enemy attacks and deaths, traps
  tell: -27, // enemy wind-ups and warnings: must cut through, but under the hit
  world: -28, // pickups, building, chests, gates, other games' events
  ui: -31, // menus and page turns
  voice: -30, // villager hums and murmurs
  ambient: -32, // distant animal calls, drips, ambient foes
  step: -34, // footsteps
};

const BIG = new Set(["tree-rise", "foe-death-titan", "foe-titan-slam", "kill-big", "boss-down", "trap-crash", "trap-rumble", "boss", "kraken", "aground"]);
const ALARM = new Set(["hurt", "hero-hurt", "hearth-hit", "heartbeat"]);
const UI = new Set(["page", "select", "panel", "turn", "spot", "pick", "note", "lock", "glass", "comms", "error"]);
const COMBAT = new Set(["attack", "kill", "hit", "miss", "slice", "body-fall", "spark"]);

export function mixCategory(event: string): MixCategory {
  if (BIG.has(event) || event.startsWith("blow-")) return "big";
  if (ALARM.has(event)) return "alarm";
  if (event.startsWith("sting-")) return "sting";
  if (event.startsWith("step")) return "step";
  if (event.startsWith("voice-")) return "voice";
  if ((event.startsWith("foe-") && event.endsWith("-tell")) || event.endsWith("-warn")) return "tell";
  if (event.startsWith("amb-") || event.startsWith("foe-ambient-") || event.startsWith("water-drop-") || event.startsWith("penguin-")) return "ambient";
  if (COMBAT.has(event) || /^(hit|fire|impact|trap)-/.test(event) || event.startsWith("foe-")) return "combat";
  if (UI.has(event)) return "ui";
  return "world";
}

/** Loudness and peak of tones as a host renders them. */
export function measureTones(tones: Tone[]): { loudness: number; peak: number } {
  const pcm = renderPcm(tones, MASTER_RENDER_GAIN, RATE);
  return { loudness: momentaryMax(pcm, RATE), peak: peakLinear(pcm) };
}

export const scaleTones = (tones: Tone[], k: number): Tone[] => (k === 1 ? tones : tones.map((t) => ({ ...t, v: t.v * k })));

const trimCache = new Map<string, number>();

/**
 * Volume multiplier that brings `event` (measured from `tones`, its take 0) to its category target,
 * capped by `MAX_TRIM_DB` and the peak ceiling. Cached per event. A tone's envelope decays to a fixed
 * floor, so loudness isn't exactly linear in volume: one correction pass tightens it.
 */
export function masterTrim(event: string, tones: Tone[]): number {
  const hit = trimCache.get(event);
  if (hit !== undefined) return hit;
  const target = CATEGORY_TARGET[mixCategory(event)];
  let k = 1;
  for (let pass = 0; pass < 2; pass++) {
    const { loudness, peak } = measureTones(scaleTones(tones, k));
    if (!Number.isFinite(loudness) || peak <= 0) break;
    const want = Math.max(-MAX_TRIM_DB, Math.min(MAX_TRIM_DB, target - loudness + gainToDb(k)));
    k = Math.min(dbToGain(want), (PEAK_CEILING / peak) * k);
  }
  trimCache.set(event, k);
  return k;
}
