/**
 * Champions: now and then a raider comes as a named champion, drawn a size up
 * and glowing brighter, with one trait. It takes longer to kill and pays
 * three times the score and an extra log. Pure: the roll, names and numbers.
 */
import type { FoeKind } from "./models";

export type ChampionTrait = "swift" | "warded" | "brooding" | "hulking";

export const CHAMPION_TRAITS: readonly ChampionTrait[] = ["swift", "warded", "brooding", "hulking"];

/** What each trait is called, and what it does. */
export const CHAMPION_TRAIT_INFO: Record<ChampionTrait, { name: string; line: string }> = {
  swift: { name: "SWIFT", line: "MOVES HALF AGAIN AS FAST" },
  warded: { name: "WARDED", line: "TAKES 40% LESS FROM EVERY BLOW" },
  brooding: { name: "BROODING", line: "SPLITS INTO TWO IMPS WHEN IT FALLS" },
  hulking: { name: "HULKING", line: "TWICE THE HEALTH" },
};

/** What a champion of each kind is called (the trait goes in front). */
const KIND_NAME: Record<FoeKind, string> = {
  imp: "IMP", stalker: "STALKER", brute: "BRUTE", titan: "TITAN", bat: "BAT", spitter: "SPITTER",
  crawler: "CRAWLER", shaman: "SHAMAN", skeleton: "DANCER", thief: "THIEF", lurker: "LURKER", husk: "HUSK",
};

/** Kinds that never come as champions (bosses, and the thief, which is about the chase). */
const NEVER: ReadonlySet<FoeKind> = new Set(["titan", "thief"]);

/** Chance a raider is a champion: none before night 3, then rising to 10%. */
export function championChance(day: number): number {
  return day < 3 ? 0 : Math.min(0.1, 0.04 + day * 0.005);
}

/** Health over an ordinary foe of the same kind, before a hulking champion's own boost. */
export const CHAMPION_HP = 1.8;
export const HULKING_HP = 2;
export const SWIFT_SPEED = 1.45;
export const WARDED_TAKE = 0.6;
/** Score over an ordinary kill. */
export const CHAMPION_SCORE = 3;

/**
 * Rolls a champion for a new foe: draws one number from `rand` for the
 * chance, and one more for the trait only when it hits. Null for none.
 */
export function rollChampion(kind: FoeKind, day: number, rand: () => number): ChampionTrait | null {
  if (NEVER.has(kind) || championChance(day) <= 0) return null;
  if (rand() >= championChance(day)) return null;
  return CHAMPION_TRAITS[Math.floor(rand() * CHAMPION_TRAITS.length) % CHAMPION_TRAITS.length];
}

export function championName(kind: FoeKind, trait: ChampionTrait): string {
  return `${CHAMPION_TRAIT_INFO[trait].name} ${KIND_NAME[kind]}`;
}
