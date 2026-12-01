/**
 * Spitter: holds a band of range and lobs a glob that splashes where it lands.
 *
 * Only tuning and look live here so far. Its behaviour, pose and death effects
 * are still inline in sim.ts / render.ts / character-rigs.ts (search for
 * `kind === "spitter"`) and move here as the kind is ported (see stalker.ts).
 */
import { defineFoe } from "./types";

export const spitter = defineFoe({
  kind: "spitter",
  tuning: { hp: [26, 3], speed: 0.95, damage: 9, windup: 12, reach: 22, mass: 0.8, score: 70, deathCue: "foe-death-spitter" },
  look: { rigScale: 1.4, hitSquash: 0.3, deathStyle: { spread: 1.4, up: 1.5, life: 0.75 } },
});
