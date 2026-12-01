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
export const CAVE_BOSS_DAZE = 75;

/** How far a wound-up strike still reaches when it lands: step out of the ring to dodge. */
/** A cavern boss's health: enough that its phase-two combos and the dais play come into the fight. */
export const CAVE_BOSS_HP = 290;
