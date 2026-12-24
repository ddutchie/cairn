/**
 * Forge Husk: an empty suit of dwarf plate that still walks. Its plate turns
 * almost every blow aside until a hot grate softens it (Svartalfheim heats and
 * cools it; see `realms/svartalfheim.ts`).
 */
import { bipedRig } from "./biped";
import { defineFoe } from "./types";

export interface HuskBrain {
  /** Ticks its plate stays soft. */
  soft: number;
  /** Ticks until it says again that a blow did nothing. */
  ring: number;
}

/** What gets through cold plate, and through soft. */
const COLD = 0.22, SOFT = 1.3;

export const husk = defineFoe<HuskBrain>({
  kind: "husk",
  ambientCall: "foe-ambient-husk",
  tuning: { hp: [44, 4], speed: 0.86, damage: 11, windup: 22, recovery: 9, reach: 27, mass: 4, score: 85, deathCue: "foe-death-brute" },
  look: {
    rigScale: 1.35, hitSquash: 0.08, deathStyle: { spin: 0.7, bounce: 0.32, spread: 1.1, up: 0.8, life: 1.3 },
    deathFlash: { dz: 11, rgb: [1, 0.62, 0.25], power: 1.4, size: 24, radius: 120 },
    decal: { r: 9, color: [40, 34, 32] },
    bar: { w: 20 },
  },
  rig: bipedRig(6, 5, 13, 4, [3, 13], { kneeZ: 2, elbowZ: 7 }),
  carriesTask: false,
  accent: "#ffb066",
  menace: 1.4,

  brain: () => ({ soft: 0, ring: 0 }),
  tick: (b) => {
    if (b.soft > 0) b.soft--;
    if (b.ring > 0) b.ring--;
  },
  target: () => true,
  armor: (_e, b, damage) => Math.max(1, Math.round(damage * (b.soft > 0 ? SOFT : COLD))),
  wounded: (e, b, ctx) => {
    if (b.soft > 0 || b.ring > 0 || e.hp <= 0) return;
    b.ring = 70;
    ctx.soundAt("impact-stone", e);
    ctx.pop({ text: "PLATE HOLDS", color: "#c8c4d4", x: e.x, y: e.y, z: e.z + 26, life: 40 });
  },
  shadowRadius: () => 8,
  onDeath: (e, ctx) => ctx.burst(e.x, e.y, e.z + 8, "#ffb066", 14),

  showcase: [{ name: "SOFTENED", ticks: 50, moving: true, at: (_e, b) => { b.soft = 40; } }],
  anim: {
    // Soft plate glows, dimming as it sets again; the fists heat as they rise.
    glow: (e, b) => (b.soft > 0 ? 1.35 + 0.45 * Math.min(1, b.soft / 60) : 0.9) + (e.windup && e.windupMax ? 0.4 * (1 - e.windup / e.windupMax) : 0),
  },
});
