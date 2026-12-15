/**
 * Forest Stalker: a hunter wolf that keeps after the hero rather than the fire.
 * In mid range it crouches (a visible, audible tell with a lane drawn toward
 * the hero), then springs forward at speed.
 */
import { QUAD_PARTS, QUAD_SLOTS } from "../../pixel/rig";
import { defineFoe } from "./types";

export interface StalkerBrain {
  /** Ticks left of the pounce (fast run). */
  pounce: number;
  /** Briefly sample the air on first contact. Rearm only after losing the trail. */
  scent?: number;
  /** Ticks before it can crouch again. */
  cooldown: number;
  /** Ticks left of the crouch before it springs; 0 when not crouching. */
  crouch: number;
}

/** Ticks of crouch before the spring. */
export const STALKER_CROUCH = 16;
const POUNCE_TICKS = 18;
const POUNCE_SPEED = 1.85;
const COOLDOWN = 110;
/** Cooldown at spawn, so a fresh stalker doesn't pounce on arrival. */
const FIRST_COOLDOWN = 45;
/** Hunts the hero inside this range (or while aggroed). */
const HUNT_RANGE = 135;
/** Crouches when the hero is in this band. */
const POUNCE_NEAR = 42, POUNCE_FAR = 95;

export const stalker = defineFoe<StalkerBrain>({
  kind: "stalker",
  ambientCall: "foe-ambient-growl",
  tuning: { hp: [36, 5], speed: 1.1, damage: 10, windup: 14, recovery: 6, reach: 24, mass: 1, score: 70, deathCue: "foe-death-stalker" },
  look: {
    rigScale: 1.45, hitSquash: 0.22, deathStyle: { spin: 0.86, bounce: 0.26, spread: 1.2, up: 1.3, life: 0.9 },
    decal: { r: 9, color: [26, 16, 32] },
  },
  // Four-legged wolf: legs by quarter, muzzle and ears the head, the tail behind.
  rig: {
    parts: QUAD_PARTS,
    classify: (x, y, z) => {
      if (z < 4) return y < 8 ? (x < 4 ? 1 : 2) : x < 4 ? 3 : 4;
      if ((y <= 3 && z >= 5) || z >= 9) return 5;
      if (y >= 13) return 6;
      return 0;
    },
    gait: "quad",
  },

  brain: () => ({ pounce: 0, cooldown: FIRST_COOLDOWN, crouch: 0 }),
  tick: (b) => {
    if (b.pounce > 0) b.pounce--;
    if (b.cooldown > 0) b.cooldown--;
  },
  react: (e, b, ctx) => {
    if (!b.crouch) return false;
    e.yaw = Math.atan2(ctx.hero.x - e.x, ctx.hero.y - e.y);
    if (--b.crouch > 0) return true;
    b.crouch = 0;
    b.pounce = POUNCE_TICKS;
    ctx.soundAt("foe-stalker-pounce", e);
    ctx.burst(e.x, e.y, e.z + 6, e.cave ? "#9ff1ff" : "#7cf5e6", 5);
    return false;
  },
  target: (e, b, ctx, dHero) => {
    const hunting = dHero < HUNT_RANGE || (e.aggroTimer ?? 0) > 0;
    if (hunting && dHero >= POUNCE_NEAR && dHero <= POUNCE_FAR && b.cooldown <= 0 && b.pounce <= 0) {
      b.crouch = STALKER_CROUCH;
      e.yaw = Math.atan2(ctx.hero.x - e.x, ctx.hero.y - e.y);
      ctx.soundAt("foe-stalker-tell", e);
      b.cooldown = COOLDOWN;
      return "hold";
    }
    if (!hunting) {
      if (dHero > HUNT_RANGE + 30) b.scent = undefined;
    } else if (ctx.inCave || dHero <= POUNCE_FAR || b.pounce || e.hitFlash || e.aggroTimer) {
      b.scent = 0;
    } else {
      b.scent ??= 12 + e.id % 9;
      if (b.scent > 0) {
        b.scent--;
        e.yaw = Math.atan2(ctx.hero.x - e.x, ctx.hero.y - e.y);
        return "hold";
      }
    }
    return hunting;
  },
  speed: (_e, b, speed) => (b.pounce > 0 ? speed * POUNCE_SPEED : speed),
  beginMelee: (b) => { b.pounce = 0; },
  telling: (b) => b.crouch > 0,

  drawTell: (e, b, hero, paint) => {
    if (!b.crouch) return;
    // The pounce lane, from the crouching stalker toward the hero.
    const dx = hero.x - e.x, dy = hero.y - e.y, d = Math.hypot(dx, dy) || 1;
    const ux = dx / d, uy = dy / d, len = Math.min(d + 10, 96) * (1 - b.crouch / STALKER_CROUCH * 0.6);
    const half = 5;
    const [r, g, bl] = e.cave ? [150, 240, 255] : [124, 245, 230];
    paint.lane(e.x + ux * 8, e.y + uy * 8, e.x + ux * len, e.y + uy * len, -uy * half, ux * half, r, g, bl);
  },

  showcase: [
    { name: "CROUCH", ticks: 30, at: (_e, b, u) => { b.crouch = Math.max(1, Math.round(STALKER_CROUCH * (1 - Math.min(1, u * 1.6)))); } },
    { name: "POUNCE", ticks: POUNCE_TICKS * 2, moving: true, at: (_e, b, u) => { b.pounce = Math.max(1, Math.round(POUNCE_TICKS * (1 - u))); } },
  ],

  anim: {
    stride: (b) => (b.pounce > 0 ? 0.36 : undefined),
    base: (_e, b, pose, calm) => {
      const body = pose.parts[0];
      if (b.pounce > 0) {
        body.pitch = 0.28;
        pose.lift += 1.6;
      }
      if (!calm && b.scent && !b.crouch && !b.pounce && !_e.windup && !_e.hitFlash) {
        const lift = Math.sin(Math.PI * b.scent / (12 + _e.id % 9));
        pose.parts[QUAD_SLOTS.head].pitch -= lift * (.34 + .11 * Math.sin(b.scent * 1.3));
        pose.parts[QUAD_SLOTS.tail].yaw += .32 * lift;
      }
      if (!calm && b.crouch) {
        // Drops low, head down, before it springs.
        const crouch = 1 - b.crouch / STALKER_CROUCH;
        body.pitch += 0.22 * crouch;
        pose.lift -= 1.9 * crouch;
      }
    },
  },
});
