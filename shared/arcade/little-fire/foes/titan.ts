/**
 * Cinder Titan: the night boss (spawned by `spawnBoss`, whose own stats override these) with Ground Slam, Cinder Charge and enrage.
 *
 * Only tuning and look live here so far. Its behaviour, pose and death effects
 * are still inline in sim.ts / render.ts / character-rigs.ts (search for
 * `kind === "titan"`) and move here as the kind is ported (see stalker.ts).
 */
import { defineFoe } from "./types";

export const titan = defineFoe({
  kind: "titan",
  tuning: { hp: [22, 3], speed: 0.8, damage: 6, windup: 0, reach: 30, mass: 25, score: 350, deathCue: "foe-death-titan" },
  look: { rigScale: 1.85, hitSquash: 0.06, deathStyle: { spread: 0.75, up: 0.7, life: 1.4 } },
});
