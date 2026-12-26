/**
 * What the relay remembers of each browser game: heroes, days, foes, how it ended.
 * Never who played or from where. Browsers are not to be trusted, so what a host
 * says is checked here; how long it lasted is the relay's own word.
 */
import type { HeroClass } from "../models";

/** One of each; the Hearth Keeper is balanced to stand alone. */
export const GROUP_HEROES: readonly HeroClass[] = ["range", "magic", "melee"];

/** How a run is going, by its host. `fell`: what was lost, once it is over. */
export interface GameTold { heroes: HeroClass[]; day: number; slain: number; score: number; direct: boolean; fell?: "hero" | "fire" }

export interface GameRecord {
  /** When it ended, in ms. */
  at: number;
  how: "link" | "open";
  seconds: number;
  /** `left`: the host went. `nobody`: it never began. */
  end: "hero" | "fire" | "left" | "nobody";
  /** Nothing where it never began. */
  game?: Omit<GameTold, "fell">;
}

const count = (value: unknown, most: number): value is number => Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= most;

/** Only what makes sense, and nothing besides. */
export function readGame(raw: unknown): GameTold | null {
  const { heroes, day, slain, score, direct, fell } = (raw ?? {}) as Partial<GameTold>;
  if (!Array.isArray(heroes) || heroes.length < 2 || new Set(heroes).size !== heroes.length || !heroes.every(hero => GROUP_HEROES.includes(hero))) return null;
  if (!count(day, 999) || !count(slain, 99_999) || !count(score, 9_999_999)) return null;
  return { heroes: [...heroes], day, slain, score, direct: direct === true, ...(fell === "hero" || fell === "fire") && { fell } };
}

/** A line of the log, read back. */
export function readRecord(line: string): GameRecord | null {
  try {
    const { at, how, seconds, end, game: raw } = JSON.parse(line) as GameRecord, game = readGame(raw);
    if (!Number.isFinite(at) || !count(seconds, 1e6) || !["link", "open"].includes(how) || !["hero", "fire", "left", "nobody"].includes(end) || (end !== "nobody" && !game)) return null;
    return { at, how, seconds, end, ...game && { game } };
  } catch { return null; }
}
