/**
 * Shadow Imp: a fast pack flanker that weaves around the camp and retaliates when hit.
 *
 * Only tuning and look live here so far. Its behaviour, pose and death effects
 * are still inline in sim.ts / render.ts / character-rigs.ts (search for
 * `kind === "imp"`) and move here as the kind is ported (see stalker.ts).
 */
import { defineFoe } from "./types";

export const imp = defineFoe({
  kind: "imp",
  tuning: { hp: [22, 3], speed: 1.42, damage: 6, windup: 12, reach: 22, mass: 0.55, score: 40, deathCue: "foe-death-small" },
  look: {
    rigScale: 1.4, hitSquash: 0.28, deathStyle: { spread: 1.7, up: 1.1, life: 0.55 },
    deathFlash: { dz: 10, rgb: [1, 0.55, 0.18], power: 1.35, size: 22, radius: 115 },
  },
  carriesTask: false,
  onDeath: (e, ctx) => ctx.burst(e.x, e.y, e.z + 8, "#ff8a3d", 10),
});
