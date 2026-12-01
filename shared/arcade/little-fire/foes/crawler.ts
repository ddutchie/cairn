/**
 * Crawler: a cavern-only climber that scales walls instead of stepping them.
 *
 * Only tuning and look live here so far. Its behaviour, pose and death effects
 * are still inline in sim.ts / render.ts / character-rigs.ts (search for
 * `kind === "crawler"`) and move here as the kind is ported (see stalker.ts).
 */
import { defineFoe } from "./types";

export const crawler = defineFoe({
  kind: "crawler",
  tuning: { hp: [34, 4], speed: 1.2, damage: 9, windup: 14, reach: 24, mass: 0.9, score: 65, deathCue: "foe-death-small" },
  look: {
    rigScale: 1.4, hitSquash: 0.18, deathStyle: { spread: 1.0, up: 0.7, life: 1.0 },
    decal: { r: 9, color: [26, 16, 32] },
  },
  carriesTask: false,
  onDeath: (e, ctx) => ctx.burst(e.x, e.y, e.z + 4, "#cfc9b4", 12),
});
