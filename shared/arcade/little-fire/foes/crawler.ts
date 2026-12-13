/**
 * Crawler: a cavern-only climber that scales walls instead of stepping them.
 */
import { QUAD_PARTS } from "../../pixel/rig";
import { defineFoe } from "./types";

export interface CrawlerBrain {
  /** Height still to climb this tick (pitches it up or down a wall). */
  climb: number;
}

const NOTICE = 150;

export const crawler = defineFoe<CrawlerBrain>({
  kind: "crawler",
  ambientCall: "foe-ambient-crawler",
  tuning: { hp: [34, 4], speed: 1.2, damage: 9, windup: 14, recovery: 5, reach: 24, mass: 0.9, score: 65, deathCue: "foe-death-small" },
  look: {
    rigScale: 1.4, hitSquash: 0.18, deathStyle: { spin: 1.18, bounce: 0.3, spread: 1.0, up: 0.7, life: 1.0 },
    decal: { r: 9, color: [26, 16, 32] },
  },
  // Splayed legs by quarter, the head forward, the stinger tail behind.
  rig: {
    parts: QUAD_PARTS,
    classify: (x, y, z) => {
      if (z < 3 && Math.abs(x - 6) >= 4) return y < 7 ? (x < 6 ? 1 : 2) : x < 6 ? 3 : 4;
      if (y <= 2) return 5;
      if (y >= 12) return 6;
      return 0;
    },
    gait: "quad",
  },
  carriesTask: false,

  brain: () => ({ climb: 0 }),
  target: (e, _b, _ctx, dHero) => dHero < NOTICE || (e.aggroTimer ?? 0) > 0,
  climb: (e, b, ground) => {
    b.climb = ground - e.z;
    e.z += Math.abs(b.climb) < 0.4 ? b.climb : b.climb * 0.22;
  },
  onDeath: (e, ctx) => ctx.burst(e.x, e.y, e.z + 4, "#cfc9b4", 12),

  anim: {
    pitch: (_e, b, pitch) => (b.climb ? Math.min(1.2, Math.max(-1.2, -b.climb * 0.14)) : pitch),
  },
});
