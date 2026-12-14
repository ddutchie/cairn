/**
 * The hero: walk and swing poses, the forged weapon's swing, and the knockdown
 * pose and its stars (the cave and overlay passes share those).
 */
import { isWeapon } from "../equipment";
import { clamp } from "../../pixel/kinds";
import type { Cam3D } from "../../pixel/raster3d";
import { drawMovingRig, humanoidPose, idleLayer, posePart, type RigKit, type RigPose } from "../../pixel/rig";
import type { HeroClass } from "../models";
import type { FrameCtx } from "./frame";

export type HeroFrame = Pick<FrameCtx,
  | "aoAt" | "cam" | "fb" | "heroMove" | "lastWalk" | "px" | "rigs" | "sim" | "sunExposure" | "toScreen2D">;

/** What posing the hero reads: the sim's hero and clocks, and the walk easing kept between frames. */
export type HeroPoseFrame = Pick<FrameCtx, "heroMove" | "lastWalk" | "rigs" | "sim">;

/** How the hero looks this frame: the pose, the swing's lunge, and the knockdown's fall (pitch and drop). */
export interface HeroLookNow { kit: RigKit; pose: RigPose; lungeX: number; lungeY: number; pitch: number; zOff: number; down: number }

/**
 * The one place the hero's pose is decided, above ground and below: walk
 * (eased so stops settle), idle, the swing or the forged weapon's own swing,
 * the flinch, then the knockdown. Advances the walk easing on `f`.
 */
export function evaluateHero(f: HeroPoseFrame): HeroLookNow {
  const s = f.sim, h = s.hero;
  // Moving while the walk phase advances; eased so stops settle.
  // Hold the stride through hitstop rather than easing to a stand.
  if (s.hitstop <= 0) {
    const moving = Math.abs(h.walkPhase - f.lastWalk) > 1e-4 ? 1 : 0;
    f.lastWalk = h.walkPhase;
    f.heroMove += (moving - f.heroMove) * 0.25;
  }
  const lungeX = h.swingTimer > 0 ? Math.sin(h.yaw) * 3.5 : 0;
  const lungeY = h.swingTimer > 0 ? Math.cos(h.yaw) * 3.5 : 0;
  const preview = s.gearPreview;
  const weapon = preview && isWeapon(preview) ? preview : s.weapon;
  const armor = preview && !isWeapon(preview) ? preview : s.armor;
  const kit = f.rigs.heroRig(s.heroClass, armor, weapon);
  const forgedSwing = h.forgedSwing && h.swingTimer > 0 && !s.calm;
  const pose = humanoidPose(kit.parts.length, kit.slot, h.walkPhase, s.calm ? 0 : f.heroMove,
    h.swingTimer > 0 && !forgedSwing ? 1 - h.swingTimer / 12 : -1, h.hurtTimer > 0 ? h.hurtTimer / 14 : 0);
  if (!s.calm && h.swingTimer <= 0) idleLayer(pose, kit.slot, s.animT, 1 - f.heroMove);
  if (forgedSwing) forgedSwingLayer(kit, pose, s.heroClass, h.swingTimer / 12);
  const downK = knockdownPose(f, kit, pose);
  return { kit, pose, lungeX, lungeY, pitch: -Math.PI * 0.48 * downK, zOff: -6.5 * downK, down: downK };
}

/** The forged weapon's own swing over the pose, each class its own; `release` runs 1 → 0 through it. */
export function forgedSwingLayer(kit: RigKit, pose: RigPose, cls: HeroClass, release: number): void {
  const armR = posePart(kit, pose, "armR")!, armL = posePart(kit, pose, "armL")!, torso = posePart(kit, pose, "torso")!;
  if (cls === "range") {
    armR.pitch -= 0.55 * release;
    armR.yaw -= 0.62 * release;
    armL.pitch -= 1.1 * release;
    torso.yaw -= 0.36 * release;
  } else if (cls === "magic") {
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

/** Hero Character (including flat-on-back knockdown pose from Titan ground slam) */
export function drawHero(f: HeroFrame): void {
  const s = f.sim, h = s.hero;
  const tint = h.hurtTimer > 0 && (s.t & 2) ? 2.2 : 1.1 * f.aoAt(h.x, h.y);
  const { kit, pose, lungeX, lungeY, pitch, zOff } = evaluateHero(f);
  const x = h.x + lungeX, y = h.y + lungeY;
  drawMovingRig(h, f.fb, f.cam, kit, pose, x, y, h.z + zOff, -h.yaw + Math.PI, tint, f.sunExposure(x, y, h.z + 8), pitch);
  drawHeroSkillWisps(f, f.cam, x, y, h.z + zOff);
}

/** Orbiting glowing wisps around the hero indicating ready/active class skills (surface and cave). */
export function drawHeroSkillWisps(f: Pick<HeroFrame, "sim" | "fb">, cam: HeroFrame["cam"], x: number, y: number, baseZ: number): void {
  const s = f.sim, fb = f.fb;
  const t = s.calm ? 0 : s.animT;
  const drawWisp = (angle: number, radius: number, z: number, outer: readonly [number, number, number], core: readonly [number, number, number]) => {
    const wx = x + Math.cos(angle) * radius;
    const wy = y + Math.sin(angle) * radius;
    const rig = fb.lights;
    if (!fb.gpuOnly) fb.setLights(null);
    fb.glowPaint = 150;
    fb.drawBox(cam, wx - 1.5, wy - 1.5, z - 1.5, wx + 1.5, wy + 1.5, z + 1.5, outer[0], outer[1], outer[2]);
    fb.glowPaint = 235;
    fb.drawBox(cam, wx - 0.8, wy - 0.8, z - 0.8, wx + 0.8, wy + 0.8, z + 0.8, core[0], core[1], core[2]);
    fb.glowPaint = 0;
    if (!fb.gpuOnly) fb.setLights(rig);
  };

  if (s.heroClass === "keeper" && !s.calm) {
    // Radiant golden solar motes orbiting the ascended Hearth Keeper.
    fb.glowPaint = 230;
    for (let i = 0; i < 3; i++) {
      const a = t * 0.08 + (i * Math.PI * 2) / 3;
      const mx = x + Math.cos(a) * 9.5, my = y + Math.sin(a) * 9.5;
      const mz = baseZ + 13 + Math.sin(t * 0.11 + i * 2.1) * 3.5;
      fb.drawBox(cam, mx - 0.85, my - 0.85, mz - 0.85, mx + 0.85, my + 0.85, mz + 0.85, 255, i === 0 ? 248 : 224, i === 0 ? 185 : 102, false, 1);
    }
    fb.glowPaint = 0;
    if (s.hasSkill("tempest-nova") && s.skillCharge % 4 === 3) {
      drawWisp(-t * 0.1 + 1.2, 11.5, baseZ + 16 + Math.sin(t * 0.14) * 2, [110, 215, 255], [235, 250, 255]);
    }
    return;
  }

  if (s.heroClass === "magic" && s.hasSkill("ember-blink") && s.hero.blinkCd === 0) {
    drawWisp(t * 0.09, 10.5, baseZ + 13 + Math.sin(t * 0.13) * 2.2, [46, 230, 200], [255, 224, 150]);
  } else if (s.heroClass === "range" && s.hasSkill("rope-arrows") && s.skillCharge % 4 === 3) {
    drawWisp(t * 0.09, 10.5, baseZ + 13 + Math.sin(t * 0.13) * 2.2, [168, 224, 95], [235, 255, 195]);
  } else if (s.heroClass === "melee" && s.hearthShieldUp) {
    drawWisp(t * 0.075, 11, baseZ + 12 + Math.sin(t * 0.11) * 2, [255, 168, 72], [255, 240, 190]);
  }
}

export function knockdownPose(f: Pick<FrameCtx, "sim">, kit: RigKit, pose: RigPose): number {
  const remaining = f.sim.hero.knockdownTimer;
  if (remaining <= 0) return 0;
  const down = Math.min(clamp((f.sim.hero.knockdownFrom - remaining) / 8, 0, 1), clamp(remaining / 18, 0, 1));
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
  // No dizzy stars over a hero lying out a fall: they are out cold, then waking.
  if (s.hero.knockdownTimer > 0 && !s.fallingFromCave) {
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
