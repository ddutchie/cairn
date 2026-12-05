/**
 * The hero: walk and swing poses, the forged weapon's swing, and the knockdown
 * pose and its stars (the cave and overlay passes share those).
 */
import { clamp } from "../../pixel/kinds";
import type { Cam3D } from "../../pixel/raster3d";
import { drawMovingRig, HUMANOID_SLOTS, humanoidPose, posePart, type RigKit, type RigPose } from "../../pixel/rig";
import type { FrameCtx } from "./frame";

export type HeroFrame = Pick<FrameCtx,
  | "aoAt" | "cam" | "fb" | "heroMove" | "lastWalk" | "px" | "rigs" | "sim" | "sunExposure" | "toScreen2D">;

/** Hero Character (including flat-on-back knockdown pose from Titan ground slam) */
export function drawHero(f: HeroFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  {
    const h = s.hero;
    // Moving while the walk phase advances; eased so stops settle.
    // Hold the stride through hitstop rather than easing to a stand.
    if (s.hitstop <= 0) {
      const moving = Math.abs(h.walkPhase - f.lastWalk) > 1e-4 ? 1 : 0;
      f.lastWalk = h.walkPhase;
      f.heroMove += (moving - f.heroMove) * 0.25;
    }
    const bob = 0;
    const tint = h.hurtTimer > 0 && (s.t & 2) ? 2.2 : 1.1 * f.aoAt(h.x, h.y);
    const lungeX = h.swingTimer > 0 ? Math.sin(h.yaw) * 3.5 : 0;
    const lungeY = h.swingTimer > 0 ? Math.cos(h.yaw) * 3.5 : 0;
    const kit = f.rigs.heroRig(s.heroClass, s.armor, s.weapon);
    const forgedSwing = h.forgedSwing && h.swingTimer > 0 && !s.calm;
    const pose = humanoidPose(kit.parts.length, kit.slot, h.walkPhase, s.calm ? 0 : f.heroMove,
      h.swingTimer > 0 && !forgedSwing ? 1 - h.swingTimer / 12 : -1, h.hurtTimer > 0 ? h.hurtTimer / 14 : 0);
    if (!s.calm && h.swingTimer <= 0) heroIdle(kit, pose, s.animT, 1 - f.heroMove);
    if (forgedSwing) {
      const release = h.swingTimer / 12;
      const armR = pose.parts[HUMANOID_SLOTS.armR];
      const armL = pose.parts[HUMANOID_SLOTS.armL];
      const torso = pose.parts[HUMANOID_SLOTS.torso];
      if (s.heroClass === "range") {
        armR.pitch -= 0.55 * release;
        armR.yaw -= 0.62 * release;
        armL.pitch -= 1.1 * release;
        torso.yaw -= 0.36 * release;
      } else if (s.heroClass === "magic") {
        armR.pitch -= 1.3 * release;
        armR.roll += 0.22 * release;
        armL.pitch -= 0.6 * release;
        torso.pitch += 0.22 * release;
      } else {
        armR.pitch -= 0.72 * release;
        armR.yaw += (1.5 - 2.65 * release) * release;
        armR.roll += 0.8 * release;
        torso.yaw += (1.35 - 2.3 * release) * release;
      }
    }
    const downK = knockdownPose(f, kit, pose);
    const heroPitch = -Math.PI * 0.48 * downK;
    const heroZOff = -6.5 * downK;
    drawMovingRig(h, fb, cam, kit, pose, h.x + lungeX, h.y + lungeY, h.z + bob + heroZOff, -h.yaw + Math.PI, tint, f.sunExposure(h.x + lungeX, h.y + lungeY, h.z + bob + 8), heroPitch);
  }
}

/** Ticks between the idle hero's glances around, and how long one takes. */
export const IDLE_GLANCE_EVERY = 300;
const IDLE_GLANCE = 110;

/**
 * The hero standing still: it breathes (chest and shoulders rise), shifts its
 * weight, and every few seconds looks over one shoulder and back. `still` (0..1)
 * is how far it has stopped walking, so the idle fades in as a walk settles.
 */
export function heroIdle(kit: RigKit, pose: RigPose, t: number, still: number): void {
  if (still <= 0.01) return;
  const breath = Math.sin(t * 0.07) * still;
  const sway = Math.sin(t * 0.019) * still;
  const torso = posePart(kit, pose, "torso"), head = posePart(kit, pose, "head");
  const armL = posePart(kit, pose, "armL"), armR = posePart(kit, pose, "armR");
  pose.lift += 0.22 * breath;
  if (torso) { torso.pitch -= 0.035 * breath; torso.roll += 0.04 * sway; }
  if (armL) { armL.roll -= 0.05 * breath; armL.pitch += 0.04 * sway; }
  if (armR) { armR.roll += 0.05 * breath; armR.pitch -= 0.04 * sway; }
  // A glance: ease round, hold, ease back; alternate sides.
  const n = Math.floor(t / IDLE_GLANCE_EVERY), into = t - n * IDLE_GLANCE_EVERY;
  if (into < IDLE_GLANCE) {
    const g = Math.sin((into / IDLE_GLANCE) * Math.PI) ** 0.6 * still * (n & 1 ? 1 : -1);
    if (head) { head.yaw += 0.55 * g; head.pitch -= 0.06 * Math.abs(g); }
    if (torso) torso.yaw += 0.1 * g;
  }
  if (head) head.roll -= 0.03 * sway;
}

export function knockdownPose(f: HeroFrame, kit: RigKit, pose: RigPose): number {
  const remaining = f.sim.hero.knockdownTimer;
  if (remaining <= 0) return 0;
  const down = Math.min(clamp((45 - remaining) / 8, 0, 1), clamp(remaining / 18, 0, 1));
  posePart(kit, pose, "legL")!.pitch = -0.35 * down;
  posePart(kit, pose, "legR")!.pitch = -0.2 * down;
  posePart(kit, pose, "armL")!.pitch = -0.6 * down;
  posePart(kit, pose, "armR")!.pitch = -0.5 * down;
  pose.lift = 0;
  return down;
}

/** Ticks the heal glow lasts after the hero drinks from a healing pot. */
export const HEAL_FX_TICKS = 60;

/**
 * The heal: green motes spiral up round the hero from the feet, with a ring
 * of light at the ground that widens and fades.
 */
export function drawHealGlow(f: Pick<HeroFrame, "fb" | "sim">, cam: Cam3D): void {
  const s = f.sim, h = s.hero, fb = f.fb;
  const age = s.animT - s.healFxT;
  if (age < 0 || age >= HEAL_FX_TICKS) return;
  const k = age / HEAL_FX_TICKS;
  fb.glowPaint = 230;
  for (let i = 0; i < 8; i++) {
    const lift = ((k * 1.6 + i / 8) % 1);
    const a = age * 0.16 + (i * Math.PI * 2) / 8;
    const r = 6.5 - lift * 3;
    const fade = (1 - k) * (1 - lift * 0.6);
    const mx = h.x + Math.cos(a) * r, my = h.y + Math.sin(a) * r, mz = h.z + 1 + lift * 22;
    fb.drawBox(cam, mx - 0.9, my - 0.9, mz, mx + 0.9, my + 0.9, mz + 1.8,
      Math.round(120 + 100 * fade), Math.round(200 + 50 * fade), Math.round(130 + 60 * fade), false, 1);
  }
  const ring = 3 + k * 9, w = 0.7, z = h.z + 0.3;
  const g = Math.round(90 + 140 * (1 - k));
  for (const [x0, y0, x1, y1] of [[-ring, -ring, ring, -ring + w], [-ring, ring - w, ring, ring], [-ring, -ring, -ring + w, ring], [ring - w, -ring, ring, ring]]) {
    fb.drawBox(cam, h.x + x0, h.y + y0, z, h.x + x1, h.y + y1, z + 0.1, Math.round(g * 0.55), g, Math.round(g * 0.65), true);
  }
  fb.glowPaint = 0;
}

export function drawKnockdownStars(f: HeroFrame, cam: Cam3D): void {
  const s = f.sim;
  if (s.hero.knockdownTimer > 0) {
    const sp = f.toScreen2D(cam, s.hero.x, s.hero.y, s.hero.z + 12);
    if (sp) {
      for (let i = 0; i < 3; i++) {
        const a = s.t * 0.24 + (i * Math.PI * 2) / 3;
        const sx = sp.x + Math.cos(a) * 7;
        const sy = sp.y + Math.sin(a) * 3 - 4;
        f.px(sx, sy, i % 2 ? "#fff2a0" : "#ffb347", 2);
      }
    }
  }
}
