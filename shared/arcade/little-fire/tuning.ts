/**
 * Numbers and small helpers the sim and its systems share. `sim.ts` re-exports
 * the public ones.
 */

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
