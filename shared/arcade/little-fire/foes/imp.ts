/**
 * Shadow Imp: a fast pack flanker that weaves around the camp and retaliates when hit.
 */
import { hoverPose } from "../../pixel/rig";
import { bipedRig } from "./biped";
import { defineFoe } from "./types";

export interface ImpBrain {
  /** Which side it weaves round, so packs wrap the camp instead of lining up single-file. */
  flankSign: 1 | -1;
}

/** Hunts a hero this close (when also nearer than the fire is), or this close once struck. */
const NOTICE = 72, RETALIATE = 120;

export const imp = defineFoe<ImpBrain>({
  kind: "imp",
  ambientCall: "foe-ambient-imp",
  tuning: { hp: [22, 3], speed: 1.42, damage: 6, windup: 12, recovery: 4, reach: 22, mass: 0.55, score: 40, deathCue: "foe-death-small" },
  look: {
    rigScale: 1.4, hitSquash: 0.28, deathStyle: { spin: 1.52, bounce: 0.38, spread: 1.7, up: 1.1, life: 0.55 },
    deathFlash: { dz: 10, rgb: [1, 0.55, 0.18], power: 1.35, size: 22, radius: 115 },
  },
  rig: bipedRig(4, 2, 7, 3, [3, 6]),
  carriesTask: false,

  brain: (id) => ({ flankSign: (id & 1) === 0 ? 1 : -1 }),
  target: (e, _b, _ctx, dHero, dFire) =>
    (dHero < NOTICE && dHero < dFire + 15) || ((e.aggroTimer ?? 0) > 0 && dHero < RETALIATE),
  heading: (_e, b, angle, waypoint, dist) => (!waypoint && dist > 52 ? angle + b.flankSign * 0.42 : angle),
  onDeath: (e, ctx) => ctx.burst(e.x, e.y, e.z + 8, "#ff8a3d", 10),

  anim: {
    gait: (e, _b, rig, m) => ({
      pose: hoverPose(rig.parts, rig.slots, m.calm ? 0 : m.animT * 0.05 + e.id, m.mv, m.flinch, m.calm ? 2 : 3),
      pitch: 0,
    }),
    rearUp: 2.4,
  },
});
