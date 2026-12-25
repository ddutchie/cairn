/**
 * Night foes: posing and squash from each kind's definition (`foes/`), the rig
 * draw, and the shatter for those that vanished since the last frame.
 * `evaluateFoe` is the one place a foe's look is decided (stride, planted feet,
 * gait, hooks, squash, glow): the surface pass, the cave pass and the model
 * viewer all call it, so no pass can skip a step.
 */
import { drawMovingRig, humanoidPose, idleLayer, posePart, QUAD_SLOTS, quadIdleLayer, quadrupedPose, type RigPose } from "../../pixel/rig";
import { lookOf } from "../biomes";
import { CharacterRigs } from "../character-rigs";
import { type FoeLook, FOES, foeTable } from "../foes";
import type { FoeKind } from "../models";
import { FOE_MASS } from "../foes";
import type { Enemy, FoeDeath } from "../sim";
import type { FrameCtx } from "./frame";
import { DEATH_STYLE, LiveFoe } from "./shared";
import { clamp } from "../../pixel/kinds";
import { fadePose } from "../../pixel/pose-fade";
import { recovering, STRIKE_TICKS } from "../foes/types";

/** How far a foe flattens when struck (lighter kinds give more). */
const DEFAULT_DEATH_FLASH: NonNullable<FoeLook["deathFlash"]> = { dz: 10, rgb: [0.55, 0.8, 1.0], power: 1.1, size: 20, radius: 105 };
const HIT_SQUASH: Record<FoeKind, number> = foeTable((_t, look) => look.hitSquash);

export type FoesFrame = Pick<FrameCtx,
  | "aoAt" | "cam" | "cx" | "cy" | "debris" | "debrisTick" | "decals" | "fb" | "flashes" | "heightFn" | "liveFoes"
  | "propR2" | "rigs" | "sim" | "sunExposure">;

/** Lift nearby silhouettes in shade. Keep the boost below hit flashes and
 * fade it out before the scenery cull so distant enemies stay in the haze. */
export function foeTint(e: Enemy, glow: number, distance: number, darkness: number, cave: boolean, floor = 1, ao = 1): number {
  if (e.dormant && !e.hitFlash) return 0.75;
  const near = clamp((200 - distance) / 100, 0, 1);
  const shade = darkness * near;
  const base = cave ? 1.2 : 1.25 * floor * (ao + (1 - ao) * shade * 0.65);
  const lift = cave ? 0.19 : 0.34;
  const boost = glow * (!cave && e.champion ? 1.5 : 1);
  // Allow existing luminous attack poses through at their authored strength.
  const normal = base * boost;
  const lit = normal + Math.min(Math.max(0, (cave ? 1.8 : 2) - normal), lift * shade * Math.min(1, boost));
  // Two bright contact frames, then settle back into the local light without dimming a tell.
  return lit + Math.max(0, (cave ? 2 : 2.2) - lit) * clamp(e.hitFlash / 6, 0, 1);
}

export function drawFoes(f: FoesFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2 } = f;
  const seen = new Map<number, LiveFoe>();
  const darkness = clamp((1 - s.daylight) / 0.84, 0, 1);
  if (!s.cozyMode) for (const e of s.enemies) {
    if (e.hp <= 0 || (e.x - cx) * (e.x - cx) + (e.y - cy) * (e.y - cy) > propR2) continue;
    const reveal = s.cutaway;
    const rise = reveal?.foeId === e.id && !s.calm ? clamp((reveal.t / reveal.len - 0.15) / 0.32, 0, 1) : 1;
    const bob = -28 * (1 - rise * rise * (3 - 2 * rise));
    // Readability floor scales with the foe's biome darkness; terrain
    // shadow and baked AO apply on top so foes sit in the world light.
    const fl = lookOf(s.zoneAt(e.x, e.y)).foeFloor;
    // Part rig (slice 21): legs stride, arms swing, the body rocks back when hit.
    const fr = f.rigs.foeRig(e.kind, false, e.giant);
    const look = evaluateFoe(f, e, fr, { asleep: (e.dormant ?? 0) > 0 });
    const tint = foeTint(e, look.glow, Math.sqrt((e.x - s.hero.x) ** 2 + (e.y - s.hero.y) ** 2), darkness, false, fl, f.aoAt(e.x, e.y));
    const fyaw = -e.yaw + Math.PI;
    const xf = drawMovingRig(e, fb, cam, fr.kit, look.pose, e.x, e.y, e.z + bob, fyaw, tint, f.sunExposure(e.x, e.y, e.z + bob + 8), look.pitch, 0, look.squash);
    seen.set(e.id, { kind: e.kind, cave: false, giant: e.giant, x: e.x, y: e.y, z: e.z + bob, yaw: fyaw, xf });
  }
  // Foes killed this tick break into their parts, each kind in its own way.
  for (const d of s.deaths) {
    const was = f.liveFoes.get(d.id) ?? seen.get(d.id);
    if (!was?.xf) continue;
    shatterFoe(f, was, d);
    const { deathFlash: flash = DEFAULT_DEATH_FLASH, decal } = FOES[d.kind].look;
    if (!s.calm) f.flashes.add(was.x, was.y, was.z + flash.dz, ...flash.rgb, flash.power, flash.size, flash.radius);
    if (decal) f.decals.add(was.x, was.y, decal.r, 420, decal.color);
  }
  s.deaths.length = 0;
  f.liveFoes = seen;
  {
    // On `fxT`, so pieces drift by fractions of a tick through slow motion instead of jumping.
    const { steps } = f.debrisTick.tick(s.fxT, s.worldVersion);
    for (let left = steps; left > 1e-6; left -= 1) f.debris.step(f.heightFn, Math.min(1, left));
    f.debris.draw(fb, cam);
  }
}

/** Both worlds use the last visible rig, including custom cave kits. */
export function shatterFoe(f: Pick<FrameCtx, "sim" | "rigs" | "debris">, was: LiveFoe, d: FoeDeath): void {
  if (!was.xf) return;
  const kit = was.kit ?? f.rigs.foeRig(was.kind, was.cave, was.giant).kit;
  const base = DEATH_STYLE[d.kind];
  const style = f.sim.calm
    ? { spin: 0, bounce: 0, spread: 0.12, up: 0.1, life: 0.28 }
    : d.boss ? { ...base, life: (base.life ?? 1) * 6 } : base;
  const k = f.sim.calm ? 0 : 1.4 / Math.sqrt(FOE_MASS[d.kind]);
  f.debris.shatter(kit, was.xf, was.x, was.y, was.z, was.yaw, d.kx * k, d.ky * k, 1, style);
}

/** What posing a foe reads, so the model viewer can pose one without a run. */
export interface PoseFrame { readonly sim: { readonly calm: boolean; readonly animT: number } }

/** How a foe looks this frame: its pose, whole-body pitch, squash and tint boost. */
export interface FoeLookNow { pose: RigPose; pitch: number; squash: number; glow: number }

// Render-only history. Repeated draws of a tick must not change the pose.
const strides = new WeakMap<Enemy, { x: number; y: number; tick: number; weight: number }>();

function walkWeight(e: Enemy, tick: number, planted: boolean): number {
  const last = strides.get(e);
  if (!last || tick < last.tick || tick - last.tick > 8) {
    strides.set(e, { x: e.x, y: e.y, tick, weight: 0 });
    return 0;
  }
  const dt = tick - last.tick;
  if (planted) last.weight = 0;
  else if (dt > 0) {
    const speed = Math.sqrt((e.x - last.x) ** 2 + (e.y - last.y) ** 2) / dt;
    const target = clamp(speed / Math.max(0.1, e.speed), 0, 1);
    last.weight += clamp(target - last.weight, -dt / 4, dt / 4);
  }
  last.tick = tick;
  last.x = e.x;
  last.y = e.y;
  return last.weight;
}

/** The viewer specifies motion explicitly. Gameplay uses actual travel between draws. */
export function evaluateFoe(f: PoseFrame, e: Enemy, fr: ReturnType<CharacterRigs["foeRig"]>, opts: { moving?: boolean; asleep?: boolean }): FoeLookNow {
  const s = f.sim;
  const def = FOES[e.kind], anim = def.anim, brain = e.brain as never;
  const strideRate = anim?.stride?.(brain) ?? 0.2;
  const ph = opts.asleep ? e.id : s.calm ? 0 : s.animT * strideRate + e.id;
  const telling = !!e.windup || !!def.telling?.(brain);
  const planted = s.calm || !!opts.asleep || !!e.pinned || telling || recovering(e, def.tuning) || !!anim?.planted?.(brain);
  const mv = opts.moving === undefined ? walkWeight(e, s.animT, planted) : opts.moving && !planted ? 1 : 0;
  // A quick recoil with a softer return. Heavy bodies give less on impact.
  const hit = s.calm || opts.asleep ? 0 : clamp(e.hitFlash / 8, 0, 1);
  const flinch = (e.hitWeight ?? 1) * hit * hit * (3 - 2 * hit) * clamp(HIT_SQUASH[e.kind] / 0.22, 0.35, 1.25);
  // Flying gaits sample animation time directly, independently of stride phase.
  const frame = opts.asleep ? { sim: { calm: s.calm, animT: 0 } } : f;
  const { pose, pitch } = foePose(frame, e, fr, ph, mv, flinch, !opts.asleep && !telling && !e.hitFlash);
  const state = anim?.state?.(e, brain) ?? null;
  state?.apply(pose, fr.kit);
  const out = fadePose(e, state?.key ?? null, pose, s.animT, state?.blend);
  return { pose: out, pitch, squash: foeSquash(f, e), glow: anim?.glow?.(e, brain) ?? 1 };
}

/** The base and action layers: gait, its adjustment, the strike wind-up and the kind's own action, then pitch. */
export function foePose(f: PoseFrame, e: Enemy, fr: ReturnType<CharacterRigs["foeRig"]>, ph: number, mv: number, flinch: number, idle = true): { pose: RigPose; pitch: number } {
  const s = f.sim;
  const anim = FOES[e.kind].anim, brain = e.brain as never;
  let pose: RigPose;
  let worldPitch = 0;
  if (anim?.gait) {
    ({ pose, pitch: worldPitch } = anim.gait(e, brain, { parts: fr.kit.parts.length, slots: fr.slots }, { ph, mv, flinch, calm: s.calm, animT: s.animT }));
  } else if (fr.quad) {
    pose = quadrupedPose(fr.kit.parts.length, QUAD_SLOTS, ph, mv, flinch);
  } else {
    pose = humanoidPose(fr.kit.parts.length, fr.slots, ph, mv, -1, flinch);
  }
  anim?.base?.(e, brain, pose, s.calm);
  if (s.calm) return { pose, pitch: worldPitch };
  // Standing still, a foe breathes and looks about (its own gait or a strike takes over).
  if (idle && mv < 1 && !anim?.gait && !e.windup && !e.struck) {
    if (fr.quad) quadIdleLayer(pose, QUAD_SLOTS, s.animT, 1 - mv, e.id * 97);
    else idleLayer(pose, fr.slots, s.animT, 1 - mv, e.id * 97);
    const t = s.animT + e.id * 97;
    const watch = Math.max(0, Math.sin(t * .026)) ** 3 * (1 - mv);
    if (e.kind === "crawler") {
      // Probe the ground twice with the snout, counterbalancing with the tail.
      pose.parts[QUAD_SLOTS.head].pitch += watch * (.32 + .16 * Math.sin(t * .22));
      pose.parts[QUAD_SLOTS.tail].yaw += watch * .48 * Math.sin(t * .09);
    } else if (e.kind === "brute") {
      // Turn the shoulders to survey the perimeter, keeping both arms low.
      const turn = watch * .32 * Math.sin(t * .045);
      pose.parts[0].yaw += turn;
      const head = posePart(fr.kit, pose, "head");
      if (head) head.yaw += turn;
    }
  }
  // Tells: every strike rears back before it lands, so it can be read and dodged.
  // Settle into the ready pose slightly early so the silhouette holds before contact.
  const progress = e.windup && e.windupMax ? clamp((1 - e.windup / e.windupMax) / 0.85, 0, 1) : 0;
  const windup = progress * progress * (3 - 2 * progress);
  const body = pose.parts[0];
  if (windup > 0) {
    if (fr.quad) {
      body.pitch -= 0.32 * windup;
      pose.lift += 1.4 * windup;
    } else if (anim?.rearUp !== undefined) {
      body.pitch -= 0.5 * windup;
      pose.lift += anim.rearUp * windup;
    } else {
      body.pitch -= 0.3 * windup;
      const armL = posePart(fr.kit, pose, "armL"), armR = posePart(fr.kit, pose, "armR");
      if (armL) armL.pitch = -2.3 * windup;
      if (armR) armR.pitch = -2.3 * windup;
    }
  }
  // Follow-through: the blow lands hard and eases back (a shot kicks back instead).
  const struck = e.struck && !anim?.ownStrike ? e.struck / STRIKE_TICKS : 0;
  if (struck > 0) {
    const k = struck * struck * (3 - 2 * struck);
    if (e.struckShot) {
      body.pitch -= 0.4 * k;
      pose.lift += 0.6 * k;
    } else if (fr.quad) {
      body.pitch += 0.42 * k;
      pose.lift -= 1.1 * k;
    } else if (anim?.rearUp !== undefined) {
      body.pitch += 0.6 * k;
      pose.lift -= 0.8 * k;
    } else {
      body.pitch += 0.38 * k;
      pose.lift -= 0.5 * k;
      const armL = posePart(fr.kit, pose, "armL"), armR = posePart(fr.kit, pose, "armR");
      if (armL) armL.pitch = -1.25 * k;
      if (armR) armR.pitch = -1.25 * k;
    }
  }
  if (flinch && !e.windup && !e.struck && !FOES[e.kind].telling?.(brain)) {
    // Staged previews have no incoming impulse.
    const twist = (e.hitSide ?? (e.id % 2 ? 1 : -1)) * flinch;
    body.roll += 0.14 * twist;
    const head = posePart(fr.kit, pose, "head");
    if (head) head.yaw -= 0.22 * twist;
  }
  anim?.action?.(e, brain, pose, fr.kit);
  worldPitch = anim?.pitch?.(e, brain, worldPitch) ?? worldPitch;
  return { pose, pitch: worldPitch };
}

/** Hit squash (lighter kinds give more), and any change of shape the kind makes. */
export function foeSquash(f: PoseFrame, e: Enemy): number {
  if (f.sim.calm) return 1;
  let squash = 1 - (e.hitWeight ?? 1) * HIT_SQUASH[e.kind] * Math.min(1, e.hitFlash / 8);
  squash = FOES[e.kind].anim?.squash?.(e, e.brain as never, squash) ?? squash;
  return squash;
}
