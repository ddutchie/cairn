/**
 * Adaptive Nordic music director for A Little Fire.
 *
 * Maps live game state (title, cozy mode, act, phase, danger, boss, cavern,
 * crypt, afterlife/Valhalla) into target stem levels (`MusicLevels`). Hosts
 * crossfade smoothly toward these targets so transitions feel seamless and
 * musical rather than abrupt cuts.
 *
 * Pure TypeScript, zero DOM.
 */

import type { AcousticSpace } from "../../pixel/acoustics";
import { clamp } from "../../pixel/kinds";
import { MUSIC_STINGERS, MUSIC_TRACKS, type MusicStingerId, type MusicTrackId } from "../music";

/** Target mix level (0..1) per music track. Absent tracks target 0. */
export type MusicLevels = Partial<Record<MusicTrackId, number>>;

export interface MusicDirectorInput {
  /** Sim state: "title" | "play" | "over" | "win" etc. */
  state: string;
  phase: "day" | "dusk" | "night";
  /** 1-based act number (1..4, or 5+ for Valhalla). */
  act: number;
  /** True during Cozy Mode beside the campfire penguin. */
  cozyMode: boolean;
  /** True when inside the cavern/crypt. */
  inCave: boolean;
  /** Current acoustic space (distinguishes cave vs crypt vs boss chamber). */
  space: AcousticSpace;
  /** True when in Valhalla / Afterlife mode (or Valhalla toggle on title). */
  afterlife: boolean;
  /** Weighted enemy threat near the hero (0 = safe, 4+ = heavy combat). */
  danger: number;
  /** True when a living boss (Titan or Cavern Guardian) is active. */
  bossActive: boolean;
  /** True when the active boss is below 50% HP (enraged). */
  bossEnraged: boolean;
  /** True when snow is falling or Act IV winter is active. */
  winter: boolean;
  /** True when standing inside Act I's intact village. */
  inVillage?: boolean;
  /** True when inside a peaceful cavern sanctuary (Spring Basin / Quiet Grotto). */
  caveSanctuary?: boolean;
}

/** Compute the target music stem levels for the current game state. */
export function computeMusicLevels(input: MusicDirectorInput): MusicLevels {
  if (input.state === "title") {
    return input.afterlife ? { "title-valhalla": 0.9 } : { title: 0.9 };
  }
  if (input.state !== "play") {
    // Victory / Game Over: let the stinger carry the moment; drop loops.
    return {};
  }
  if (input.cozyMode && !input.inCave) {
    return { cozy: 0.85 };
  }
  if (input.bossActive) {
    return {
      // Both boss stems are mastered hot. Share the available level as
      // the drums enter so the attack warning stays above the score.
      boss: input.bossEnraged ? 0.43 : 0.57,
      ...(input.bossEnraged ? { "boss-enraged": 0.36 } : {}),
    };
  }
  if (input.inCave) {
    // Peaceful cavern sanctuaries (Spring Basin, Quiet Grotto) and cleared boss chambers: luminous oasis!
    if (input.caveSanctuary || input.space === "chamber") {
      return { "cave-sanctuary": 0.78 };
    }
    const isCrypt = input.space === "crypt";
    const combatLift = clamp((input.danger - 1.5) * 0.15, 0, 0.4);
    return {
      ...(isCrypt ? { crypt: 0.59 } : { cave: 0.66 }),
      ...(combatLift > 0.05 ? { "night-combat": combatLift } : {}),
    };
  }
  if (input.phase === "night") {
    // Base brooding layer always plays; Viking war drums & horn fade in with danger.
    const intensity = clamp((input.danger - 0.8) / 4.2, 0, 1);
    return {
      "night-base": 0.66 - intensity * 0.21,
      ...(intensity > 0.04 ? { "night-combat": intensity * 0.46 } : {}),
    };
  }
  if (input.phase === "dusk") {
    return input.afterlife ? { valhalla: 0.72, dusk: 0.35 } : { dusk: 0.64 };
  }
  // Day exploration: shifts by Valhalla / Act I Standing Village / Act II Burned Village / Act IV Winter / Sunlit Clearing.
  if (input.afterlife) {
    return { valhalla: 0.75 };
  }
  if (input.inVillage) {
    return { village: 0.46 };
  }
  if (input.winter || input.act >= 4) {
    return { "day-winter": 0.78 };
  }
  if (input.act === 2) {
    return { "day-ruins": 0.65 };
  }
  return { day: 0.63 };
}

/** Damped per-track music mixer (mirrors `AmbienceMix` with slower musical crossfades). */
export class MusicMix {
  readonly cur = Object.fromEntries(MUSIC_TRACKS.map((t) => [t, 0])) as Record<MusicTrackId, number>;

  step(target: MusicLevels | undefined, muted: boolean, dt = 1 / 60, rate = 0.75): Record<MusicTrackId, number> {
    for (const id of MUSIC_TRACKS) {
      const want = muted || !target ? 0 : Math.max(0, Math.min(1, target[id] ?? 0));
      // Fade out slightly faster than fading in so transitions stay crisp.
      const r = want < this.cur[id] ? rate * 1.4 : rate;
      this.cur[id] += (want - this.cur[id]) * (1 - Math.exp(-r * dt));
      if (this.cur[id] < 1e-4 && want === 0) this.cur[id] = 0;
    }
    return this.cur;
  }
}

/** Whether a game event is a music stinger (`sting-*`) rather than a sound effect. */
export const isMusicStinger = (event: string): event is MusicStingerId => (MUSIC_STINGERS as readonly string[]).includes(event);

/** Short cues a stinger in the same event batch replaces, so the moment isn't doubled. */
export const SUPERSEDED_BY_STINGER: ReadonlySet<string> = new Set(["win", "over", "boon"]);

/**
 * Dips the music loops under a stinger: down fast to 28% for most of the
 * stinger, then back up slowly. The same curve as the Apple TV's SoundEngine.
 */
export class MusicDuck {
  level = 1;
  private until = 0;

  /** A stinger of `seconds` starts at `now` (ms). */
  trigger(now: number, seconds: number): void {
    this.until = Math.max(this.until, now + seconds * 780);
  }

  step(now: number, dt: number): number {
    const target = now < this.until ? 0.28 : 1;
    this.level += (target - this.level) * (1 - Math.exp(-(target < this.level ? 12 : 2.2) * dt));
    return this.level;
  }

  reset(): void {
    this.level = 1;
    this.until = 0;
  }
}

export function musicChanged(a: MusicLevels | undefined, b: MusicLevels | undefined): boolean {
  if (a === b) return false;
  if (!a || !b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<MusicTrackId>;
  for (const k of keys) {
    if (Math.abs((a[k] ?? 0) - (b[k] ?? 0)) > 0.03) return true;
  }
  return false;
}
