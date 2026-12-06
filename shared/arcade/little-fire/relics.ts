/**
 * Cave relics: what the cavern chest gives. A hero carries up to three; a
 * relic found again rises to level II. Each chest offers three, drawn from
 * the run's seed: one for the hero's class, two from the rest, and in Act
 * III's guardian chest a cursed one.
 */
import { mulberry32 } from "../pixel/terrain";
import { HERO_SPECS, type HeroClass } from "./models";

export type RelicId =
  | "heavy-edge" | "long-reach" | "basalt-lining" | "silk-lining" | "deepwell" | "dawnlight"
  | "pitch-fletching" | "blast-powder" | "rune-axe" | "hearth-iron" | "ember-heart" | "storm-glass"
  | "stormcaller-coil" | "solar-ember"
  | "slow-coal" | "tallow" | "woodsman"
  | "ashen-crown";

export type RelicLevel = 1 | 2;

export interface OwnedRelic {
  id: RelicId;
  level: RelicLevel;
}

/** What relics do to the hero's numbers. Multipliers are 1 and additions 0 when nothing changes them. */
export interface RelicStats {
  power: number;
  reach: number;
  /** Multiplies the damage the hero takes. */
  guard: number;
  speed: number;
  /** Max health added. */
  health: number;
  /** Health back at dawn, on top of the usual. */
  heal: number;
}

export interface Relic {
  id: RelicId;
  name: string;
  /** What it does at each level, short enough for a chest card line. */
  lines: readonly [string, string];
  kind: "stat" | "class" | "camp" | "cursed";
  cls?: HeroClass;
  stats?: (level: RelicLevel) => Partial<RelicStats>;
}

/** How many relics a hero carries. */
export const MAX_RELICS = 3;

const by = (level: RelicLevel, one: number, two: number) => (level === 1 ? one : two);

export const RELICS: readonly Relic[] = [
  // The hero's numbers: trade-offs, as the chest always gave.
  { id: "heavy-edge", name: "HEAVY EDGE", kind: "stat", lines: ["+20% POWER · SHORTER REACH", "+32% POWER · SHORTER REACH"],
    stats: l => ({ power: by(l, 1.2, 1.32), reach: 0.88 }) },
  { id: "long-reach", name: "LONG REACH", kind: "stat", lines: ["+18% REACH · LESS POWER", "+30% REACH · LESS POWER"],
    stats: l => ({ reach: by(l, 1.18, 1.3), power: 0.94 }) },
  { id: "basalt-lining", name: "BASALT LINING", kind: "stat", lines: ["15% LESS DAMAGE · SLOWER", "25% LESS DAMAGE · SLOWER"],
    stats: l => ({ guard: by(l, 0.85, 0.75), speed: 0.93 }) },
  { id: "silk-lining", name: "SILK LINING", kind: "stat", lines: ["+12% SPEED · LESS DEFENSE", "+20% SPEED · LESS DEFENSE"],
    stats: l => ({ speed: by(l, 1.12, 1.2), guard: 1.08 }) },
  { id: "deepwell", name: "DEEPWELL BOON", kind: "stat", lines: ["+18 MAX HP", "+36 MAX HP"],
    stats: l => ({ health: by(l, 18, 36) }) },
  { id: "dawnlight", name: "DAWNLIGHT BOON", kind: "stat", lines: ["+18 EXTRA HP AT DAWN", "+40 EXTRA HP AT DAWN"],
    stats: l => ({ heal: by(l, 18, 40) }) },
  // One for each of a class's skills, or near them.
  { id: "pitch-fletching", name: "PITCH FLETCHING", kind: "class", cls: "range", lines: ["BURNS LAST 60% LONGER", "BURNS LAST TWICE AS LONG"] },
  { id: "blast-powder", name: "BLAST POWDER", kind: "class", cls: "range", lines: ["ARROW BURSTS REACH 40% WIDER", "ARROW BURSTS REACH 70% WIDER"] },
  { id: "rune-axe", name: "RUNE-BOUND AXE", kind: "class", cls: "melee", lines: ["THE THROWN AXE HITS 40% HARDER", "THE THROWN AXE HITS 80% HARDER"] },
  { id: "hearth-iron", name: "HEARTH IRON", kind: "class", cls: "melee", lines: ["HEARTH SHIELD BLOCKS 75%, WIDER", "HEARTH SHIELD BLOCKS 85%, WIDER"] },
  { id: "ember-heart", name: "EMBER HEART", kind: "class", cls: "magic", lines: ["BLINK READY 40% SOONER", "BLINK READY 60% SOONER"] },
  { id: "storm-glass", name: "STORM GLASS", kind: "class", cls: "magic", lines: ["BURSTS LEAP FARTHER AND HARDER", "BURSTS LEAP FAR, NEAR FULL FORCE"] },
  { id: "stormcaller-coil", name: "STORMCALLER COIL", kind: "class", cls: "keeper", lines: ["SKY BOLTS CHAIN TO +2 MORE FOES", "SKY BOLTS CHAIN TO +4 MORE FOES"] },
  { id: "solar-ember", name: "SOLAR EMBER", kind: "class", cls: "keeper", lines: ["LIVING HEARTH & TORCHES HIT +40%", "LIVING HEARTH & TORCHES HIT +80%"] },
  // The camp.
  { id: "slow-coal", name: "SLOW COAL", kind: "camp", lines: ["THE FIRE BURNS 15% SLOWER", "THE FIRE BURNS 25% SLOWER"] },
  { id: "tallow", name: "TALLOW CANDLES", kind: "camp", lines: ["TORCHES LAST A NIGHT LONGER", "TORCHES LAST TWO NIGHTS LONGER"] },
  { id: "woodsman", name: "WOODSMAN'S CHARM", kind: "camp", lines: ["A FELLED TREE DROPS A LOG MORE", "A FELLED TREE DROPS 2 LOGS MORE"] },
  // Only in the guardian's chest: a great gift with a real cost.
  { id: "ashen-crown", name: "ASHEN CROWN", kind: "cursed", lines: ["+40% POWER · -40 MAX HP", "+70% POWER · -60 MAX HP"],
    stats: l => ({ power: by(l, 1.4, 1.7), health: by(l, -40, -60) }) },
];

export const RELIC_BY_ID = Object.fromEntries(RELICS.map(r => [r.id, r])) as Record<RelicId, Relic>;

/** A relic's colour on a card or slot: its class's, the camp's amber, the curse's red, or parchment. */
export function relicColor(id: RelicId): string {
  const r = RELIC_BY_ID[id];
  return r.kind === "class" && r.cls ? HERO_SPECS[r.cls].accent : r.kind === "camp" ? "#ffb347" : r.kind === "cursed" ? "#ff5e8a" : "#ffeac3";
}

// ── What class and camp relics change ───────────────────────────────────────

/** Pitch fletching: how much longer a burn lasts. */
export const PITCH_BURN = [1, 1.6, 2] as const;
/** Blast powder: how much wider an arrow's burst. */
export const BLAST_SPLASH = [1, 1.4, 1.7] as const;
/** Rune-bound axe: how much harder the thrown axe hits. */
export const RUNE_AXE = [1, 1.4, 1.8] as const;
/** Hearth iron: what the hearth shield blocks, and how much farther from the fire it reaches. */
export const HEARTH_IRON_BLOCK = [0, 0.75, 0.85] as const;
export const HEARTH_IRON_REACH = [1, 1.2, 1.35] as const;
/** Ember heart: the blink's cooldown. */
export const EMBER_HEART = [1, 0.6, 0.4] as const;
/** Storm glass: the chained burst's reach and its share of the burst. */
export const STORM_GLASS_REACH = [1, 1.4, 1.7] as const;
export const STORM_GLASS_SHARE = [0, 0.7, 0.9] as const;
/** Stormcaller coil: extra chain lightning jumps for Hearth Keeper. */
export const STORMCALLER_JUMPS = [0, 2, 4] as const;
/** Solar ember: Living Hearth & torch damage multiplier for Hearth Keeper. */
export const SOLAR_EMBER_DMG = [1, 1.4, 1.8] as const;
/** Slow coal: the fire's burn. */
export const SLOW_COAL = [1, 0.85, 0.75] as const;

/** The level of `id` among `relics` (0 when not carried). */
export function relicLevel(relics: readonly OwnedRelic[], id: RelicId): 0 | RelicLevel {
  return relics.find(r => r.id === id)?.level ?? 0;
}

/** The carried relics' numbers, combined: multipliers multiply, additions add. */
export function relicStats(relics: readonly OwnedRelic[]): RelicStats {
  const out: RelicStats = { power: 1, reach: 1, guard: 1, speed: 1, health: 0, heal: 0 };
  for (const owned of relics) {
    const s = RELIC_BY_ID[owned.id]?.stats?.(owned.level);
    if (!s) continue;
    out.power *= s.power ?? 1;
    out.reach *= s.reach ?? 1;
    out.guard *= s.guard ?? 1;
    out.speed *= s.speed ?? 1;
    out.health += s.health ?? 0;
    out.heal += s.heal ?? 0;
  }
  return out;
}

/** What a relic does at the level it would have once taken: the next level if carried, else level I. */
export function relicLine(id: RelicId, relics: readonly OwnedRelic[]): string {
  const level = relicLevel(relics, id);
  return RELIC_BY_ID[id].lines[level === 0 ? 0 : 1];
}

/**
 * The chest's three relics: one for the hero's class, then two of the
 * others, or one and the cursed crown in the guardian's chest. Relics carried
 * at level II are done and never offered; from the same seed, the same offer.
 */
export function relicOffer(seed: number, cls: HeroClass, carried: readonly OwnedRelic[], guardianChest: boolean): RelicId[] {
  const rand = mulberry32(seed >>> 0);
  const open = (r: Relic) => relicLevel(carried, r.id) < 2;
  const pick = (pool: Relic[]): RelicId | null => {
    if (!pool.length) return null;
    const r = pool[Math.floor(rand() * pool.length)];
    pool.splice(pool.indexOf(r), 1);
    return r.id;
  };
  const offer: RelicId[] = [];
  const classPool = RELICS.filter(r => r.kind === "class" && r.cls === cls && open(r));
  const restPool = RELICS.filter(r => (r.kind === "stat" || r.kind === "camp") && open(r));
  const first = pick(classPool) ?? pick(restPool);
  if (first) offer.push(first);
  const crown = RELIC_BY_ID["ashen-crown"];
  const wantCrown = guardianChest && open(crown);
  while (offer.length < (wantCrown ? 2 : 3)) {
    const next = pick(restPool) ?? pick(classPool);
    if (!next) break;
    offer.push(next);
  }
  if (wantCrown) offer.push(crown.id);
  return offer;
}

/**
 * Takes relic `id`: a carried one rises to level II; a new one joins, or,
 * with all three carried, replaces the one at `giveUp`. Returns the new list,
 * or null when it needs a relic to give up first.
 */
export function takeRelic(carried: readonly OwnedRelic[], id: RelicId, giveUp?: number): OwnedRelic[] | null {
  const has = carried.findIndex(r => r.id === id);
  if (has >= 0) return carried.map((r, i) => (i === has ? { id, level: 2 } : r));
  if (carried.length < MAX_RELICS) return [...carried, { id, level: 1 }];
  if (giveUp === undefined || giveUp < 0 || giveUp >= carried.length) return null;
  return carried.map((r, i) => (i === giveUp ? { id, level: 1 } : r));
}

/** A save from before relics carried one chest reward, named; it becomes the first relic. */
export function relicFromLegacyReward(reward: { name?: string } | null | undefined): OwnedRelic[] {
  const name = reward?.name?.toUpperCase();
  const found = name ? RELICS.find(r => r.name === name) : undefined;
  return found ? [{ id: found.id, level: 1 }] : [];
}
