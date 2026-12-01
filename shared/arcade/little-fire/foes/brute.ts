/**
 * Task Brute: a slow, heavy siege tank that goes for the fire unless the hero blocks it.
 *
 * Only tuning and look live here so far. Its behaviour, pose and death effects
 * are still inline in sim.ts / render.ts / character-rigs.ts (search for
 * `kind === "brute"`) and move here as the kind is ported (see stalker.ts).
 */
import { defineFoe } from "./types";

export const brute = defineFoe({
  kind: "brute",
  tuning: { hp: [70, 9], speed: 0.8, damage: 14, windup: 24, reach: 27, mass: 6.0, score: 120, deathCue: "foe-death-brute" },
  look: {
    rigScale: 1.6, hitSquash: 0.12, deathStyle: { spread: 0.6, up: 0.55, life: 1.2 },
    deathFlash: { dz: 10, rgb: [1, 0.72, 0.35], power: 1.45, size: 26, radius: 130 },
    decal: { r: 11, color: [46, 38, 30] },
    bar: { w: 24 },
  },
  fireBite: 0.88,
  menace: 1.5,
  ambientCall: "foe-ambient-heavy",
  woodChance: "always",
  killImpact: { hitstop: 4, shake: 2.5 },
  onDeath: (e, ctx) => ctx.burst(e.x, e.y, e.z + 4, "#8a8178", 10),
});
