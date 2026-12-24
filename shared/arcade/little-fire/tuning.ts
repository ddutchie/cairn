/**
 * Numbers and small helpers the sim and its systems share. `sim.ts` re-exports
 * the public ones.
 */
import { BAKE_R } from "./ground";

/** Hard cap on live 3D particles; oldest die first. */
export const PARTICLE_CAP = 160;

/** How many full cycles a chopped tree takes to regrow. */
export const TREE_RESPAWN_DAYS = 3;

/** One full day-night cycle: 90 seconds at 60 Hz (58s day/dusk, 32s night). */
export const CYCLE_FRAMES = 5400;

export const WOOD_DROP_TTL = Math.round(CYCLE_FRAMES * 1.5);

export const TREE_RESPAWN_FRAMES = CYCLE_FRAMES * TREE_RESPAWN_DAYS;

/** Wood drop cap and ground lifetime so late-night clearings never stay cluttered. */
export const MAX_WOOD_DROPS = 28;

export const BURN_DAY = 0.0085;

export const BURN_NIGHT = 0.022;

export const NIGHT_FRAC = 0.66;

export const DUSK_FRAC = 0.56;

export const FIRE_MAX = 100;

export const WOOD_FUEL = 18;

export const FIRE_START = 65;

/** World radius; the layout is spread by `WORLD_SCALE` (see ground.ts). */
export const WORLD_R = BAKE_R;

export const MAX_TORCHES = 4;

/** Portable camp torches: cost in wood and max active wards. */
export const TORCH_COST = 2;

export const FIRE_FEED_RANGE = 56;

export const NPC_TOPUP_GAIN = 45;

/** Topping up an NPC's craft fire costs 1 wood and restores 45% of its stack. */
export const NPC_TOPUP_COST = 1;

/** Ticks a cavern boss reels after charging into rock. */
/** The most fuel a lantern holds inside the World Tree, and its steady burn per tick (0.25 a second). */
export const EMBER_MAX = 30;
export const EMBER_DRAIN = 0.25 / 60;
/** How far a lantern shows, from its fuel. */
export function emberLight(fuel: number): number {
  return fuel <= 0 ? 0 : 46 + fuel * 5.2;
}
export const CAVE_BOSS_DAZE = 75;

/** How far a wound-up strike still reaches when it lands: step out of the ring to dodge. */
/** A cavern boss's health: enough that its phase-two combos and the dais play come into the fight. */
export const CAVE_BOSS_HP = 290;

/**
 * Stride from Trail Boots, per tier. Each tier adds less than the last, so the
 * Wayfarer's later tiers (waystones push it to 5) lean on HP and carry instead.
 */
export const BOOTS_STRIDE = [0.1, 0.08, 0.06, 0.04, 0.03];

/** Stride from each Moss Waystone stack. */
export const WAYSTONE_STRIDE = 0.04;

/** Ceiling on the hero's speed multiplier from all gear on the surface (the dirt-path bonus rides on top). */
export const HERO_SPEED_CAP = 1.45;

/** Underground the halls are tight and the foes close: the stride ceiling is lower. */
export const CAVE_SPEED_CAP = 1.22;

/** Cavern foes are tougher than the same kind on the surface, and harden with every chamber deeper. */
export const CAVE_FOE_HP_MULT = 1.45;
export const CAVE_FOE_DAMAGE_MULT = 1.3;
export const CAVE_DEPTH_GROWTH = 0.05;
/** Extra cave foe damage per day past the first: the camp's upgrades outgrow the nights' own +5%. */
export const CAVE_DAY_DAMAGE_GROWTH = 0.06;
/** Extra cave foe health per day from the fifth to the eighth, when the forge and relics come online. */
export const CAVE_LATE_HP_GROWTH = 0.08;

/** Foes on tile ground hit harder each day, so a late trip keeps pace with the camp's upgrades. */
export const caveDayDamage = (day: number): number => 1 + Math.max(0, day - 1) * CAVE_DAY_DAMAGE_GROWTH;
/** And from day 5 they take longer to fell, once the forge and relics come online. */
export const caveDayHealth = (day: number): number => 1 + Math.min(4, Math.max(0, day - 4)) * CAVE_LATE_HP_GROWTH;

/**
 * A World Tree realm's foes, over a cavern's of the same day: tougher, softer
 * hitting (there is no resting between rooms), and level from day 9, as gear is.
 */
export const REALM_FOE_HP = 1.35;
export const REALM_FOE_DAMAGE = 0.72;
export const REALM_FOE_DAY_CAP = 8;

/** Extra cavern-boss health and damage for each day past the first. */
export const CAVE_BOSS_HP_PER_DAY = 45;
export const CAVE_BOSS_DAMAGE = 16;
export const CAVE_BOSS_DAMAGE_PER_DAY = 0.08;

/** Falling in the cavern: the hero wakes by the fire with this share of health, and the fire burns this much lower. */
export const CAVE_FALL_HP = 0.35;
/** The cavern fall's fade, in ticks: to black where the hero fell, held black, then up on them by the fire. */
export const CAVE_FALL_OUT = 36;
export const CAVE_FALL_DARK = 20;
export const CAVE_FALL_IN = 40;
export const CAVE_FALL_FUEL = 20;
/** How much of a knockdown's slide carries into the next tick. */
export const KNOCK_SLIDE = 0.84;

/** Burn multiplier by weather. A storm with a windbreak up burns like a squall. */
export const SQUALL_BURN = 1.32;
export const STORM_BURN = 1.45;
/** Storm gusts at night: ticks between gusts, the warning before one lands, and the fuel it tears off. */
export const GUST_GAP_MIN = 480;
export const GUST_GAP_SPREAD = 360;
export const GUST_WARN = 120;
export const GUST_FUEL_MIN = 4;
export const GUST_FUEL_SPREAD = 3;
/** A windbreak at the fire: what it costs, and the brute blows it takes before it falls. */
export const WINDBREAK_COST = 3;
export const WINDBREAK_HP = 60;

/**
 * Act III's cavern guardian: one foe for the whole act, waiting at the end of
 * each day's cavern and keeping its wounds between visits. It flees deeper once
 * a visit has taken this share of its health, so killing it takes a strong
 * visit on each of the act's three days.
 */
export const GUARDIAN_HP = 1200;
export const GUARDIAN_VISIT_SHARE = 0.4;
export const GUARDIAN_DAMAGE = 26;
/** Its blows when it climbs out on night 9, over that night's Titan. */
export const GUARDIAN_SURFACE_DAMAGE_MULT = 1.35;
export const GUARDIAN_SCORE = 1500;

/** Act II's burned village (`systems/village.ts`). */
export const VILLAGE_ACT = 2;
export const VILLAGE_COTTAGES = 7;
/** A smouldering beam: heavier to break than a tree, and 3–4 wood when it goes. Two per cottage, no regrowth. */
export const BEAM_HP = 70;
export const BEAM_WOOD_MIN = 3;
export const BEAM_WOOD_SPREAD = 2;
/** Embers in the ruins: the burn, and the ticks between burns while the hero stands in them. */
export const EMBER_DAMAGE = 4;
export const EMBER_TICK = 24;
/** On Act II's nights, the share of raider packs that come from the village's side. */
export const VILLAGE_RAID_SHARE = 0.5;

/** Lightning on storm nights: ticks between strikes (40 to 100 s). */
export const LIGHTNING_GAP_MIN = 2400;
export const LIGHTNING_GAP_SPREAD = 3600;
/** Strikes land on a tree within this reach of the hero (so they're seen), never inside the fire's light. */
export const LIGHTNING_REACH = 320;
/** A struck tree burns this long, then falls as logs. */
export const LIGHTNING_BURN = 240;
/** Standing this close to a struck tree hurts. */
export const LIGHTNING_HURT_R = 26;
export const LIGHTNING_DAMAGE = 15;
/** Raiders on a night with the northern lights: a calm night. */
export const AURORA_RAIDERS = 0.8;

