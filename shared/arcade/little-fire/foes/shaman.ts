/**
 * Hollow Shaman: a support foe that holds range and wards nearby foes (halved damage).
 */
import { posePart } from "../../pixel/rig";
import type { Enemy } from "../sim";
import { bipedRig } from "./biped";
import { holdBand } from "./ranged";
import { defineFoe, type FoeCtx } from "./types";

/** Shaman: how far its ward reaches, how long it holds, how often it is cast. */
export const WARD_RANGE = 80;
const WARD_TICKS = 210;
export const WARD_EVERY = 250;
/** Ticks the cast pose plays for, from the moment the ward goes out. */
const CAST_TICKS = 26;
const NOTICE = 130;

/** Ward up to three nearby allies: they take half damage for a while. */
export function castWard(shaman: Enemy, ctx: FoeCtx): void {
  const allies = ctx.enemies
    .filter(o => o !== shaman && o.hp > 0 && !o.nest && !o.isBoss && !(o.warded && o.warded > 30) && Math.hypot(o.x - shaman.x, o.y - shaman.y) <= WARD_RANGE)
    .sort((a, b) => Math.hypot(a.x - shaman.x, a.y - shaman.y) - Math.hypot(b.x - shaman.x, b.y - shaman.y))
    .slice(0, 3);
  shaman.attackCd = allies.length ? WARD_EVERY : 40;
  if (!allies.length) return;
  ctx.soundAt("foe-ward", shaman);
  for (const ally of allies) {
    ally.warded = WARD_TICKS;
    ctx.burst(ally.x, ally.y, ally.z + 10, "#c9a6ff", 5);
  }
  ctx.burst(shaman.x, shaman.y, shaman.z + 20, "#ffcf6b", 6);
  ctx.pop({ text: "WARDED", color: "#c9a6ff", x: shaman.x, y: shaman.y, z: shaman.z + 26, life: 34 });
}

export const shaman = defineFoe({
  kind: "shaman",
  ambientCall: "foe-ambient-shaman",
  tuning: { hp: [30, 4], speed: 0.8, damage: 5, windup: 12, recovery: 6, reach: 22, mass: 0.7, score: 90, deathCue: "foe-death-shaman" },
  look: {
    rigScale: 1.4, hitSquash: 0.2, deathStyle: { spin: 0.46, bounce: 0.2, spread: 0.8, up: 1.7, life: 1.1 },
    deathFlash: { dz: 14, rgb: [0.78, 0.6, 1], power: 1.4, size: 26, radius: 125 },
  },
  firstAttackDelay: 60,
  rig: bipedRig(4, 3, 10, 3),

  target: (e, _b, _ctx, dHero) => dHero < NOTICE || (e.aggroTimer ?? 0) > 0,
  holdRange: (e, _b, ctx, tx, ty) => holdBand(e, ctx, tx, ty, 0, () => castWard(e, ctx)),
  onDeath: (e, ctx) => {
    ctx.burst(e.x, e.y, e.z + 14, "#c9a6ff", 14);
    // Its wards fade with it.
    for (const o of ctx.enemies) if (o.warded) o.warded = Math.min(o.warded, 20);
  },

  showcase: [
    { name: "CAST WARD", ticks: CAST_TICKS + 10, at: (e, _b, u) => { e.attackCd = WARD_EVERY - Math.min(CAST_TICKS, Math.round((CAST_TICKS + 10) * u)); } },
  ],

  anim: {
    action: (e, _b, pose, kit) => {
      if (e.attackCd <= WARD_EVERY - CAST_TICKS) return;
      const cast = Math.sin(((WARD_EVERY - e.attackCd) / CAST_TICKS) * Math.PI);
      const armL = posePart(kit, pose, "armL"), armR = posePart(kit, pose, "armR");
      if (armR) armR.pitch = -2.6 * cast;
      if (armL) armL.pitch = -1.4 * cast;
      pose.lift += 1.5 * cast;
    },
  },
});
