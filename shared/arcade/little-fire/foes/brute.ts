/**
 * Task Brute: a slow, heavy siege tank that goes for the fire unless the hero blocks it.
 */
import { bipedRig } from "./biped";
import { defineFoe } from "./types";

/** How close the hero must stand in its way to draw it off the fire. */
const BLOCKING = 42;

export const brute = defineFoe({
  kind: "brute",
  tuning: { hp: [70, 9], speed: 0.8, damage: 14, windup: 24, recovery: 10, reach: 27, mass: 6.0, score: 120, deathCue: "foe-death-brute" },
  look: {
    rigScale: 1.6, hitSquash: 0.12, deathStyle: { spin: 0.38, bounce: 0.12, spread: 0.6, up: 0.55, life: 1.2 },
    deathFlash: { dz: 10, rgb: [1, 0.72, 0.35], power: 1.45, size: 26, radius: 130 },
    decal: { r: 11, color: [46, 38, 30] },
    bar: { w: 24 },
  },
  rig: bipedRig(6, 3, 11, 4),
  anim: {
    // Heat builds as the fists rise, then drops immediately on interruption.
    glow: (e) => e.windup && e.windupMax ? 1 + 0.85 * (1 - e.windup / e.windupMax) : 1,
  },
  target: (_e, _b, _ctx, dHero) => dHero < BLOCKING,
  fireBite: 0.88,
  menace: 1.5,
  ambientCall: "foe-ambient-heavy",
  woodChance: "always",
  killImpact: { hitstop: 4, shake: 2.5 },
  shadowRadius: () => 8,
  onDeath: (e, ctx) => ctx.burst(e.x, e.y, e.z + 4, "#8a8178", 10),
});
