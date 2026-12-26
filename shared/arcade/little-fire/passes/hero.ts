/**
 * The hero: walk and swing poses, the forged weapon's swing, and the knockdown
 * pose and its stars (the cave and overlay passes share those).
 */
import { isSnowy } from "../weather";
import { isWeapon } from "../equipment";
import { clamp } from "../../pixel/kinds";
import type { Cam3D, RigPointLight } from "../../pixel/raster3d";
import { drawVoxelFlame } from "../../pixel/voxels";
import { drawMovingRig, humanoidPose, idleLayer, posePart, type RigKit, type RigPose } from "../../pixel/rig";
import type { HeroClass } from "../models";
import { LIFT_TICKS } from "../group";
import type { Player } from "../player";
import type { LittleFireSim } from "../sim";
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
  if (!s.calm && h.swingTimer <= 0 && !h.hurtTimer && !h.knockdownTimer && f.heroMove < .99) {
    heroIdle(s, kit, pose, 1 - f.heroMove);
  }
  if (forgedSwing) forgedSwingLayer(kit, pose, s.heroClass, h.swingTimer / 12);
  const downK = knockdownPose(f, kit, pose);
  return { kit, pose, lungeX, lungeY, pitch: -Math.PI * 0.48 * downK, zOff: -6.5 * downK, down: downK };
}

/** Keep planted feet and the held item attached to the same rig in both worlds. */
function heroIdle(s: HeroPoseFrame["sim"], kit: RigKit, pose: RigPose, still: number): void {
  const h = s.hero, t = s.animT, cls = s.heroClass;
  idleLayer(pose, kit.slot, t * (cls === "keeper" ? .65 : 1), still * (cls === "keeper" ? .4 : .8));
  const head = posePart(kit, pose, "head")!, body = posePart(kit, pose, "torso")!;
  const left = posePart(kit, pose, "armL")!, right = posePart(kit, pose, "armR")!;
  const recovery = clamp((h.attackCd || 0) / 14, 0, 1) * still;
  body.pitch += .15 * recovery;
  right.pitch -= .32 * recovery;
  const rest = still - recovery;
  if (cls === "range") {
    const scan = Math.sin(t * .032) * rest;
    head.yaw += .32 * scan;
    body.yaw += .12 * scan;
    body.pitch += .07 * rest;
  } else if (cls === "magic") {
    const focus = Math.max(0, Math.sin(t * .023)) ** 4 * rest;
    left.pitch -= .94 * focus;
    left.roll -= .21 * focus;
    head.pitch += .24 * focus;
  } else if (cls === "keeper") {
    head.pitch -= .11 * rest;
    left.roll -= .14 * rest;
    right.roll += .14 * rest;
  } else {
    body.yaw += .13 * rest;
    left.pitch -= .32 * rest;
    head.yaw -= .13 * rest;
  }
  if (s.cave || s.realm || !rest) return;
  const warm = s.fire?.lit ? clamp((47 - Math.hypot(h.x - s.fire.x, h.y - s.fire.y)) / 22, 0, 1) : 0;
  const cold = isSnowy(s.weather) ? (1 - warm) * rest * (cls === "keeper" ? .25 : 1) : 0;
  const shiver = cold * Math.max(0, Math.sin(t * .035)) ** 6 * Math.sin(t * .91);
  body.roll += .048 * shiver;
  body.pitch += .12 * cold;
  head.pitch += .12 * warm * rest;
  left.pitch -= .35 * cold + .08 * shiver;
  right.pitch -= .27 * cold - .08 * shiver;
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

/** Work on each friend in the run in turn: `s.hero`, their class and gear are theirs meanwhile. */
export function eachFriend(s: LittleFireSim, work: (friend: Player) => void): void {
  if (s.players.length === 1) return;
  for (const player of s.players) if (player !== s.local) s.asPlayer(player, () => work(player));
}

/** Each friend's walk easing between frames; the local hero's is the renderer's own. */
const strides = new WeakMap<Player, { lastWalk: number; heroMove: number }>();

export function drawFriends(f: HeroFrame, draw: (f: HeroFrame) => void = drawHero): void {
  const { lastWalk, heroMove } = f;
  eachFriend(f.sim, friend => {
    const stride = strides.get(friend) ?? { lastWalk: friend.body.walkPhase, heroMove: 0 };
    f.lastWalk = stride.lastWalk;
    f.heroMove = stride.heroMove;
    draw(f);
    stride.lastWalk = f.lastWalk;
    stride.heroMove = f.heroMove;
    strides.set(friend, stride);
  });
  f.lastWalk = lastWalk;
  f.heroMove = heroMove;
}

/** Where a hero's lantern hangs from the belt on their free side, and the way it swings out. */
const hipLantern = (h: LittleFireSim["hero"]) => {
  const sin = Math.sin(h.yaw), cos = Math.cos(h.yaw);
  return { x: h.x + sin * 1.5 + cos * 5.6, y: h.y + cos * 1.5 - sin * 5.6, z: h.z + 8.8, outX: cos * 3.7, outY: -sin * 3.7 };
};

/** Friends in a cave or up the World Tree, each with their lantern while it burns. */
export function drawFriendsBelow(f: HeroFrame, cam: Cam3D, lit = true): void {
  drawFriends(f, () => {
    const s = f.sim, { hero } = s, { fb } = f, look = evaluateHero(f);
    const x = hero.x + look.lungeX, y = hero.y + look.lungeY, z = hero.z + look.zOff;
    drawMovingRig(hero, fb, cam, look.kit, look.pose, x, y, z, -hero.yaw + Math.PI, 1.3, 1, look.pitch);
    drawHeroSkillWisps(f, cam, x, y, z);
    drawHealGlow(f, cam);
    if (!lit || look.down > 0) return;
    const at = hipLantern(hero);
    drawVoxelFlame(fb, cam, { x: at.x, y: at.y, baseZ: at.z - 0.9, size: 0.2, heat: 0.75, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: false, smoke: false });
  });
}

/** The light of each friend's lantern. Only the local hero's throws shadows. */
export function friendLanterns(s: LittleFireSim, intensity: number, range: number): RigPointLight[] {
  if (s.players.length === 1) return [];
  return s.players.filter(p => p !== s.local).map(({ body }) => {
    const at = hipLantern(body);
    return { x: at.x + at.outX, y: at.y + at.outY, z: at.z + 2.2, r: 1, g: 0.75, b: 0.47, intensity, range };
  });
}

/** A name over each friend, their health while hurt, and how far a fallen one has been lifted. */
export function drawFriendTags(f: Pick<FrameCtx, "sim" | "toScreen2D" | "rect" | "textC">, cam: Cam3D): void {
  const s = f.sim;
  if (s.players.length === 1) return;
  for (const { body, name, color, fallen, lift } of s.players) {
    // Under one camera for two, both are somebody else's hero to one of them.
    if (body === s.local.body && !fallen && !s.joined) continue;
    const sp = f.toScreen2D(cam, body.x, body.y, body.z + (fallen ? 14 : 26));
    if (!sp) continue;
    f.textC(fallen ? `${name} · ${lift ? "LIFTING" : "FALLEN"}` : name, sp.x, sp.y - 8, fallen ? "#ff4d6d" : color);
    const full = fallen ? lift / LIFT_TICKS : body.hp / body.maxHp;
    if (!fallen && full >= 1) continue;
    f.rect(sp.x - 12, sp.y - 1, 24, 4, "#05070d", 0.85);
    f.rect(sp.x - 11, sp.y, Math.round(22 * full), 2, fallen ? "#8dff9a" : color);
  }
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
  if (s.hero.knockdownTimer > 0 && !s.heroFalling && !s.heroDown) {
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
