/**
 * Mastering for synthesised effects: every effect has a loudness target by category, and
 * `masterTrim` scales its tones so take 0 lands on it (`soundTakes` applies the trim, so desktop
 * and mobile both play mastered effects).
 *
 * Targets are momentary-max LUFS of the dry effect rendered at `MASTER_RENDER_GAIN`.
 */
import { dbToGain, gainToDb, momentaryMax, peakLinear } from "./loudness";
import { RATE, renderPcm, type Tone } from "./synth";

/** The gain every host renders effects at. */
export const MASTER_RENDER_GAIN = 0.8;
/** No effect is pushed or pulled further than this (dB): a target miss beyond it is a sound to redesign. */
const MAX_TRIM_DB = 18;
/** Sample peak ceiling at the render gain (−1 dBFS), so a boosted effect can't clip on its own. */
const PEAK_CEILING = dbToGain(-1);

export type MixCategory = "big" | "combat" | "world" | "ui" | "ambient";

/** Loudness targets (LUFS, momentary max). */
export const CATEGORY_TARGET: Record<MixCategory, number> = {
  big: -22, // boss arrivals and deaths, running aground
  combat: -26, // hits and kills
  world: -28, // pickups, placing, everything else
  ui: -31, // menus and page turns
  ambient: -40, // the office, which sits open while you work
};

const BIG = new Set(["kill-big", "boss-down", "boss", "kraken", "aground"]);
const COMBAT = new Set(["kill", "hit", "miss", "slice"]);
const UI = new Set(["page", "select", "pick", "error"]);

export function mixCategory(event: string): MixCategory {
  if (BIG.has(event)) return "big";
  if (COMBAT.has(event)) return "combat";
  if (UI.has(event)) return "ui";
  if (event.startsWith("office-")) return "ambient";
  return "world";
}

/** Loudness and peak of tones as a host renders them. */
function measureTones(tones: Tone[]): { loudness: number; peak: number } {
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
