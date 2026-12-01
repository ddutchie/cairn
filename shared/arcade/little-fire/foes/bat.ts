/**
 * Dusk Bat: a flyer that ignores the river and rocks, cruises high and swoops to strike.
 *
 * Only tuning and look live here so far. Its behaviour, pose and death effects
 * are still inline in sim.ts / render.ts / character-rigs.ts (search for
 * `kind === "bat"`) and move here as the kind is ported (see stalker.ts).
 */
import { defineFoe } from "./types";

export const bat = defineFoe({
  kind: "bat",
  tuning: { hp: [22, 3], speed: 1.48, damage: 8, windup: 0, reach: 22, mass: 0.45, score: 55, deathCue: "foe-death-bat" },
  look: {
    rigScale: 1.5, hitSquash: 0.2, deathStyle: { spread: 1.5, up: 1.4, life: 0.7 },
    deathFlash: { dz: 10, rgb: [0.85, 0.35, 1], power: 1.35, size: 22, radius: 120 },
  },
  accent: "#c86dff",
  ambientCall: "foe-ambient-bat",
  woodChance: 0.22,
  onDeath: (e, ctx) => ctx.burst(e.x, e.y, e.z + 8, "#c86dff", 10),
});
