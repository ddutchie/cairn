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
  look: {
    rigScale: 1.85, hitSquash: 0.06, deathStyle: { spread: 0.75, up: 0.7, life: 1.4 },
    deathFlash: { dz: 12, rgb: [1, 0.45, 0.18], power: 1.8, size: 34, radius: 175 },
    decal: { r: 16, color: [46, 38, 30] },
    bar: { z: 34, w: 32 },
  },
  menace: 3,
  ambientCall: "foe-ambient-heavy",
  killImpact: { hitstop: 6, shake: 4.0 },
  onDeath: (e, ctx) => {
    ctx.burst(e.x, e.y, e.z + 10, "#ff7242", 22);
    ctx.burst(e.x, e.y, e.z + 6, "#8a8178", 12);
    ctx.addScorch(e.x, e.y, 30, 1400);
  },
});
