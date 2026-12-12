/**
 * Dusk Bat: a flyer that ignores the river and rocks, cruises high and swoops to strike.
 */
import type { PartSpec } from "../../pixel/rig";
import type { Enemy } from "../sim";
import { FROST_SLOW } from "../skills";
import { defineFoe, type FoeCtx } from "./types";

export interface BatBrain {
  /** Height above the ground. */
  altitude: number;
  swoopPhase: "cruise" | "dive" | "climb";
  /** Ticks left of the dive or the climb out. */
  swoopTimer: number;
  /** Which way it wheels out after a dive. */
  flankSign: 1 | -1;
}

const CRUISE = 18;
const DIVE_TICKS = 48, CLIMB_TICKS = 36;
/** Goes for the hero inside this range (or while aggroed). */
const NOTICE = 140;

/** A flyer's height above the ground; undefined for anything on foot. */
export function altitudeOf(e: Enemy): number | undefined {
  return (e.brain as { altitude?: number } | undefined)?.altitude;
}

/** Too high for a blade to reach. */
export function outOfBladeReach(e: Enemy): boolean {
  return (altitudeOf(e) ?? 0) > 14;
}

/** Break off after a blow and climb out. */
function peelOff(b: BatBrain, e: Enemy, ctx: FoeCtx, attackCd: number): void {
  e.attackCd = attackCd;
  b.swoopPhase = "climb";
  ctx.soundAt("foe-bat-strike", e);
  b.swoopTimer = CLIMB_TICKS;
}

// Winged: body, and left and right wings hinged at the shoulders.
const BAT_PARTS: PartSpec[] = [
  { name: "body", parent: -1, pivot: "bottom" },
  { name: "wingL", parent: 0, pivot: [-2.0, 0, 5.8] },
  { name: "wingR", parent: 0, pivot: [2.0, 0, 5.8] },
];

export const bat = defineFoe<BatBrain>({
  kind: "bat",
  tuning: { hp: [22, 3], speed: 1.48, damage: 8, windup: 0, reach: 22, mass: 0.45, score: 55, deathCue: "foe-death-bat" },
  look: {
    rigScale: 1.5, hitSquash: 0.2, deathStyle: { spin: 1.28, bounce: 0.16, spread: 1.5, up: 1.4, life: 0.7 },
    deathFlash: { dz: 10, rgb: [0.85, 0.35, 1], power: 1.35, size: 22, radius: 120 },
  },
  rig: {
    parts: BAT_PARTS,
    classify: (x) => {
      if (x <= 4) return 1;
      if (x >= 8) return 2;
      return 0;
    },
    gait: "winged",
  },
  flies: CRUISE,
  accent: "#c86dff",
  ambientCall: "foe-ambient-bat",
  woodChance: 0.22,
  onDeath: (e, ctx) => ctx.burst(e.x, e.y, e.z + 8, "#c86dff", 10),

  brain: (id) => ({ altitude: CRUISE, swoopPhase: "cruise", swoopTimer: 0, flankSign: (id & 1) === 0 ? 1 : -1 }),
  act: (e, b, ctx, dHero) => {
    const { hero, fire } = ctx;
    const targetHero = ctx.inCave || dHero < NOTICE || (e.aggroTimer ?? 0) > 0;
    const tx = targetHero ? hero.x : fire.x;
    const ty = targetHero ? hero.y : fire.y;
    const dx = tx - e.x, dy = ty - e.y;
    const dist = Math.hypot(dx, dy) || 1;
    const phase = b.swoopPhase;
    let alt = b.altitude;
    let moveSpd = e.speed * (e.chilled ? FROST_SLOW : 1);
    let moveAng = Math.atan2(dy, dx);

    if (phase === "cruise") {
      alt += (CRUISE - alt) * 0.12;
      moveAng += Math.sin(ctx.animT * 0.1 + e.id * 1.7) * 0.32;
      if (dist <= 64 && e.attackCd <= 10) {
        b.swoopPhase = "dive";
        ctx.soundAt("foe-bat-tell", e);
        b.swoopTimer = DIVE_TICKS;
        // Marked on the ground for the length of the dive.
        e.aim = { x: tx, y: ty, atFire: !targetHero };
      }
    } else if (phase === "dive") {
      alt += (4 - alt) * 0.18;
      moveSpd *= 1.35;
      if (--b.swoopTimer <= 0) {
        b.swoopPhase = "climb";
        ctx.soundAt("foe-bat-strike", e);
        b.swoopTimer = CLIMB_TICKS;
        e.aim = undefined;
      }
    } else {
      // Climb & wheel tangentially out before setting up the next swoop
      alt += (CRUISE - alt) * 0.14;
      moveSpd *= 1.15;
      moveAng += Math.PI * 0.65 * b.flankSign;
      if (--b.swoopTimer <= 0) b.swoopPhase = "cruise";
    }

    let nx = ctx.bound(e.x + Math.cos(moveAng) * moveSpd);
    let ny = ctx.bound(e.y + Math.sin(moveAng) * moveSpd);
    // Underground, bats wheel back at the rock instead of flying through it.
    if (!ctx.open(e.x, e.y, nx, ny)) {
      b.flankSign = b.flankSign === 1 ? -1 : 1;
      nx = e.x;
      ny = e.y;
    }
    e.vx = nx - e.x;
    e.vy = ny - e.y;
    e.x = nx;
    e.y = ny;
    e.yaw = Math.atan2(e.vx, e.vy);
    b.altitude = alt;
    e.z = ctx.surfaceZ(e.x, e.y) + alt;

    const dHeroNow = Math.hypot(hero.x - e.x, hero.y - e.y);
    const dFireNow = Math.hypot(fire.x - e.x, fire.y - e.y);
    if (alt <= 10 && e.attackCd === 0) {
      if (dHeroNow <= 22 && hero.hurtTimer <= 0) {
        peelOff(b, e, ctx, 48);
        if (ctx.strikeHero(e.damage, 2.0)) return "end";
      } else if (!ctx.inCave && dHeroNow > 22 && dFireNow <= 24 && fire.hurtTimer === 0) {
        fire.hurtTimer = 18;
        peelOff(b, e, ctx, 52);
        if (ctx.strikeFire(e.damage * 0.8, 2.2)) return "end";
      }
    }
    return "done";
  },
  busy: (b) => b.swoopPhase === "dive",

  shadowRadius: (_e, b) => Math.max(3.5, 6.5 - b.altitude * 0.14),
  drawTell: (e, b, _hero, paint) => {
    if (b.swoopPhase !== "dive" || !e.aim) return;
    const r = 8 + 8 * Math.min(1, Math.max(0, b.swoopTimer / DIVE_TICKS));
    paint.ring(e.aim.x, e.aim.y, r - 2.5, r, 255, 77, 158, 14);
  },

  anim: {
    gait: (e, b, _rig, m) => {
      const flap = m.calm ? 0.2 : Math.sin(m.animT * 0.48 + e.id * 1.9) * 0.78;
      return {
        pose: {
          parts: [
            { pitch: m.flinch * -0.35, roll: 0, yaw: 0 },
            { pitch: 0, roll: flap, yaw: 0 },
            { pitch: 0, roll: -flap, yaw: 0 },
          ],
          lift: m.calm ? 0 : Math.sin(m.animT * 0.24 + e.id) * 1.4,
        },
        pitch: b.swoopPhase === "dive" ? 0.45 : b.swoopPhase === "climb" ? -0.25 : 0.1,
      };
    },
  },
});
