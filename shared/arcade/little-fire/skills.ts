/**
 * Class skills: one passive upgrade to the hero's attack per act, Acts I–III.
 * Act I's comes with the run; each later act's arrives at its first dawn, on
 * the act card. The skills follow from the day, like the act, so a save needs
 * nothing new.
 */
import { actForDay } from "./acts";
import type { HeroClass } from "./models";

export type SkillId =
  | "fire-arrows" | "explosive-tips" | "rope-arrows"
  | "throwing-axe" | "shield-bash" | "hearth-shield"
  | "chain-burst" | "frost-ward" | "ember-blink"
  | "skyfire" | "living-hearth" | "tempest-nova";

export interface Skill {
  id: SkillId;
  name: string;
  /** What it does, short enough for an act card line. */
  line: string;
}

export const CLASS_SKILLS: Record<HeroClass, readonly [Skill, Skill, Skill]> = {
  range: [
    { id: "fire-arrows", name: "FIRE ARROWS", line: "ARROWS SET FOES BURNING" },
    { id: "explosive-tips", name: "EXPLOSIVE TIPS", line: "ARROWS BURST ON A HIT" },
    { id: "rope-arrows", name: "ROPE ARROWS", line: "EVERY FOURTH ARROW PINS A FOE" },
  ],
  melee: [
    { id: "throwing-axe", name: "THROWING AXE", line: "FOES OUT OF REACH GET AN AXE" },
    { id: "shield-bash", name: "SHIELD BASH", line: "A BLOW BREAKS A FOE'S WIND-UP" },
    { id: "hearth-shield", name: "HEARTH SHIELD", line: "BY THE FIRE, YOU SHIELD IT" },
  ],
  magic: [
    { id: "chain-burst", name: "CHAINED BURSTS", line: "BURSTS LEAP TO ANOTHER FOE" },
    { id: "frost-ward", name: "FROST WARD", line: "FOES NEAR YOU SLOW" },
    { id: "ember-blink", name: "EMBER BLINK", line: "BLINK CLEAR OF A BLOW" },
  ],
  keeper: [
    { id: "skyfire", name: "SKYFIRE", line: "SKY BOLTS CHAIN TO NEARBY FOES" },
    { id: "living-hearth", name: "LIVING HEARTH", line: "YOUR FIRE & TORCHES SMITE FOES" },
    { id: "tempest-nova", name: "TEMPEST NOVA", line: "EVERY 4TH STRIKE CALLS A STORM" },
  ],
};

/** How many of its skills the hero has on `day`: one per act begun, three from Act III on. */
export function skillTier(day: number): number {
  return Math.min(3, Math.max(1, actForDay(day)?.number ?? 3));
}

/** The skills a hero of `cls` has on `day`, in the order they came. */
export function skillsFor(cls: HeroClass, day: number): readonly Skill[] {
  return CLASS_SKILLS[cls].slice(0, skillTier(day));
}

/** The skill an act's first dawn brings, if it brings one. */
export function actSkill(cls: HeroClass, act: number): Skill | null {
  return act >= 1 && act <= 3 ? CLASS_SKILLS[cls][act - 1] : null;
}

// ── Tuning ──────────────────────────────────────────────────────────────────

/** Fire arrows: a burn of `BURN_SHARE` of the arrow's damage every `BURN_EVERY` ticks, `BURN_TICKS` long. */
export const BURN_TICKS = 150;
export const BURN_EVERY = 25;
export const BURN_SHARE = 0.14;
/** Explosive tips: the burst's reach. */
export const EXPLOSIVE_SPLASH = 28;
/** Rope arrows: every `ROPE_EVERY`th arrow pins a ground foe this long (a boss, `ROPE_BOSS_TICKS`). */
export const ROPE_EVERY = 4;
export const ROPE_TICKS = 100;
export const ROPE_BOSS_TICKS = 30;
/** Throwing axe: how far it is thrown, its share of a swing's damage, and its speed. */
export const AXE_RANGE = 130;
export const AXE_DAMAGE = 0.8;
export const AXE_SPEED = 5.2;
/** Shield bash: how long a bashed foe reels before it can strike again. */
export const BASH_STAGGER = 50;
/** Hearth shield: the Warden shields the fire from this close, taking this share off each blow. */
export const HEARTH_SHIELD_R = 52;
export const HEARTH_SHIELD_BLOCK = 0.6;
/** Chained bursts: the leap's reach and its share of the burst's damage. */
export const CHAIN_RANGE = 80;
export const CHAIN_SHARE = 0.5;
/** Frost ward: the ring's radius and how fast foes inside it move. */
export const FROST_R = 46;
export const FROST_SLOW = 0.55;
/** Ember blink: how far the Mystic blinks, and how long until the next. */
export const BLINK_DIST = 44;
export const BLINK_COOLDOWN = 600;
