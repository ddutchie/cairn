/**
 * Hollow Shaman: a support foe that holds range and wards nearby foes (halved damage).
 *
 * Only tuning and look live here so far. Its behaviour, pose and death effects
 * are still inline in sim.ts / render.ts / character-rigs.ts (search for
 * `kind === "shaman"`) and move here as the kind is ported (see stalker.ts).
 */
import { defineFoe } from "./types";

export const shaman = defineFoe({
  kind: "shaman",
  tuning: { hp: [30, 4], speed: 0.8, damage: 5, windup: 12, reach: 22, mass: 0.7, score: 90, deathCue: "foe-death-shaman" },
  look: {
    rigScale: 1.4, hitSquash: 0.2, deathStyle: { spread: 0.8, up: 1.7, life: 1.1 },
    deathFlash: { dz: 14, rgb: [0.78, 0.6, 1], power: 1.4, size: 26, radius: 125 },
  },
  firstAttackDelay: 60,
  onDeath: (e, ctx) => {
    ctx.burst(e.x, e.y, e.z + 14, "#c9a6ff", 14);
    // Its wards fade with it.
    for (const o of ctx.enemies) if (o.warded) o.warded = Math.min(o.warded, 20);
  },
});
