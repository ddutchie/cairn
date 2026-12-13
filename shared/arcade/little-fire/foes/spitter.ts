/**
 * Spitter: holds a band of range and lobs a glob that splashes where it lands.
 */
import { bipedRig } from "./biped";
import { holdBand } from "./ranged";
import { defineFoe } from "./types";

/** Spitter glob: wind-up and splash radius. */
export const SPIT_WINDUP = 32;
export const SPIT_SPLASH = 15;
/** Picks the hero inside this range (or while aggroed), else the fire. */
const NOTICE = 130;

export const spitter = defineFoe({
  kind: "spitter",
  ambientCall: "foe-ambient-spitter",
  tuning: { hp: [26, 3], speed: 0.95, damage: 9, windup: 12, recovery: 5, reach: 22, mass: 0.8, score: 70, deathCue: "foe-death-spitter" },
  look: {
    rigScale: 1.4, hitSquash: 0.3, deathStyle: { spin: 0.96, bounce: 0.48, spread: 1.4, up: 1.5, life: 0.75 },
    deathFlash: { dz: 8, rgb: [1, 0.6, 0.2], power: 1.5, size: 24, radius: 125 },
  },
  firstAttackDelay: 60,
  rig: bipedRig(5, 2, 8, 0),

  target: (e, _b, _ctx, dHero) => dHero < NOTICE || (e.aggroTimer ?? 0) > 0,
  // Marks the spot as it begins to wind up; the sim looses the glob when the wind-up ends.
  holdRange: (e, _b, ctx, tx, ty, targetHero) => holdBand(e, ctx, tx, ty, 20, () => {
    e.aim = { x: tx, y: ty, atFire: !targetHero };
    e.windup = e.windupMax = SPIT_WINDUP;
    ctx.soundAt("foe-spit-tell", e);
  }),
  onDeath: (e, ctx) => {
    ctx.burst(e.x, e.y, e.z + 6, "#ff9a3d", 12);
    ctx.addScorch(e.x, e.y, 16, 900);
  },

  // It swells as it winds up its glob.

  anim: {
    shoots: true,
    rearUp: 1.2,
    squash: (e, _b, squash) => (e.windup && e.aim && e.windupMax ? squash - 0.16 * (1 - e.windup / e.windupMax) : squash),
  },
});
