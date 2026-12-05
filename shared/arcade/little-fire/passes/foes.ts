/**
 * Night foes: posing and squash from each kind's definition (`foes/`), the rig
 * draw, and the shatter for those that vanished since the last frame.
 * `evaluateFoe` is the one place a foe's look is decided (stride, planted feet,
 * gait, hooks, squash, glow): the surface pass, the cave pass and the model
 * viewer all call it, so no pass can skip a step.
 */
import { drawMovingRig, humanoidPose, posePart, QUAD_SLOTS, quadrupedPose, type RigPose } from "../../pixel/rig";
import { lookOf } from "../biomes";
import { CharacterRigs } from "../character-rigs";
import { type FoeLook, FOES, foeTable } from "../foes";
import type { FoeKind } from "../models";
import { FOE_MASS } from "../foes";
import type { Enemy } from "../sim";
import type { FrameCtx } from "./frame";
import { DEATH_STYLE, LiveFoe } from "./shared";

/** How far a foe flattens when struck (lighter kinds give more). */
const DEFAULT_DEATH_FLASH: NonNullable<FoeLook["deathFlash"]> = { dz: 10, rgb: [0.55, 0.8, 1.0], power: 1.1, size: 20, radius: 105 };
const HIT_SQUASH: Record<FoeKind, number> = foeTable((_t, look) => look.hitSquash);

export type FoesFrame = Pick<FrameCtx,
  | "aoAt" | "cam" | "cx" | "cy" | "debris" | "debrisTick" | "decals" | "fb" | "flashes" | "heightFn" | "liveFoes"
  | "propR2" | "rigs" | "sim" | "sunExposure">;

export function drawFoes(f: FoesFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2 } = f;
  const seen = new Map<number, LiveFoe>();
  if (!s.cozyMode) for (const e of s.enemies) {
    if (e.hp <= 0 || (e.x - cx) ** 2 + (e.y - cy) ** 2 > propR2) continue;
    const bob = 0;
    // Readability floor scales with the foe's biome darkness; terrain
    // shadow and baked AO apply on top so foes sit in the world light.
    const fl = lookOf(s.zoneAt(e.x, e.y)).foeFloor;
    // Part rig (slice 21): legs stride, arms swing, the body rocks back when hit.
    const fr = f.rigs.foeRig(e.kind, false, e.giant);
    const look = evaluateFoe(f, e, fr, { moving: true });
    const boost = look.glow * (e.champion ? 1.5 : 1);
    const tint = e.hitFlash > 0 ? 2.2 : 1.25 * fl * boost * f.aoAt(e.x, e.y); // flat floor; the rig darkens with distance
    const fyaw = -e.yaw + Math.PI;
    const xf = drawMovingRig(e, fb, cam, fr.kit, look.pose, e.x, e.y, e.z + bob, fyaw, tint, f.sunExposure(e.x, e.y, e.z + bob + 8), look.pitch, 0, look.squash);
    seen.set(e.id, { kind: e.kind, cave: false, giant: e.giant, x: e.x, y: e.y, z: e.z + bob, yaw: fyaw, xf });
  }
  // Foes killed this tick break into their parts, each kind in its own way.
  for (const d of s.deaths) {
    const was = f.liveFoes.get(d.id) ?? seen.get(d.id);
    if (!was?.xf) continue;
    const k = 1.4 / Math.sqrt(FOE_MASS[d.kind]);
    f.debris.shatter(f.rigs.foeRig(was.kind, was.cave, was.giant).kit, was.xf, was.x, was.y, was.z, was.yaw, d.kx * k, d.ky * k, 1, DEATH_STYLE[d.kind]);
    const { deathFlash: flash = DEFAULT_DEATH_FLASH, decal } = FOES[d.kind].look;
    if (!s.calm) f.flashes.add(was.x, was.y, was.z + flash.dz, ...flash.rgb, flash.power, flash.size, flash.radius);
    if (decal) f.decals.add(was.x, was.y, decal.r, 420, decal.color);
  }
  s.deaths.length = 0;
  f.liveFoes = seen;
  {
    const { steps } = f.debrisTick.tick(s.animT, s.worldVersion);
    for (let i = 0; i < steps; i++) f.debris.step(f.heightFn);
    f.debris.draw(fb, cam);
  }
}

/** What posing a foe reads, so the model viewer can pose one without a run. */
export interface PoseFrame { readonly sim: { readonly calm: boolean; readonly animT: number } }

/** How a foe looks this frame: its pose, whole-body pitch, squash and tint boost. */
export interface FoeLookNow { pose: RigPose; pitch: number; squash: number; glow: number }

/**
 * Everything about a foe's look, in one place. `moving` is whether it may walk
 * at all (false for a sleeper or a still preview); the kind's own `planted`
 * stops its legs on top of that. A sleeper holds a fixed phase.
 */
export function evaluateFoe(f: PoseFrame, e: Enemy, fr: ReturnType<CharacterRigs["foeRig"]>, opts: { moving: boolean; asleep?: boolean }): FoeLookNow {
  const s = f.sim;
  const def = FOES[e.kind], brain = e.brain as never;
  const strideRate = def.strideRate?.(brain) ?? 0.2;
  const ph = s.calm || opts.asleep ? (opts.asleep ? e.id : 0) : s.animT * strideRate + e.id;
  const mv = s.calm || !opts.moving || opts.asleep || def.planted?.(brain) ? 0 : 1;
  const flinch = e.hitFlash > 0 ? e.hitFlash / 8 : 0;
  const { pose, pitch } = foePose(f, e, fr, ph, mv, flinch);
  return { pose, pitch, squash: foeSquash(f, e), glow: def.glow?.(e, brain) ?? 1 };
}

/** Foe poses: a kind's own gait (hover, flapping wings), a four-legged trot, or a walk. */
export function foePose(f: PoseFrame, e: Enemy, fr: ReturnType<CharacterRigs["foeRig"]>, ph: number, mv: number, flinch: number): { pose: RigPose; pitch: number } {
  const out = foeBasePose(f, e, fr, ph, mv, flinch);
  // A kind's last word on its pose (a skeleton's bone pile, its dance), above ground and below alike.
  FOES[e.kind].lastPose?.(e, e.brain as never, out.pose, fr.kit);
  return out;
}

function foeBasePose(f: PoseFrame, e: Enemy, fr: ReturnType<CharacterRigs["foeRig"]>, ph: number, mv: number, flinch: number): { pose: RigPose; pitch: number } {
  const s = f.sim;
  const def = FOES[e.kind], brain = e.brain as never;
  let pose: RigPose;
  let worldPitch = 0;
  if (def.basePose) {
    ({ pose, pitch: worldPitch } = def.basePose(e, brain, { parts: fr.kit.parts.length, slots: fr.slots }, { ph, mv, flinch, calm: s.calm, animT: s.animT }));
  } else if (fr.quad) {
    pose = quadrupedPose(fr.kit.parts.length, QUAD_SLOTS, ph, mv, flinch);
  } else {
    pose = humanoidPose(fr.kit.parts.length, fr.slots, ph, mv, -1, flinch);
  }
  def.pose?.(e, brain, pose, s.calm);
  if (s.calm) return { pose, pitch: worldPitch };
  // Tells: every strike rears back before it lands, so it can be read and dodged.
  const windup = e.windup && e.windupMax ? 1 - e.windup / e.windupMax : 0;
  const body = pose.parts[0];
  if (windup > 0) {
    if (fr.quad) {
      body.pitch -= 0.32 * windup;
      pose.lift += 1.4 * windup;
    } else if (def.rearUp !== undefined) {
      body.pitch -= 0.5 * windup;
      pose.lift += def.rearUp * windup;
    } else {
      body.pitch -= 0.3 * windup;
      const armL = posePart(fr.kit, pose, "armL"), armR = posePart(fr.kit, pose, "armR");
      if (armL) armL.pitch = -2.3 * windup;
      if (armR) armR.pitch = -2.3 * windup;
    }
  }
  def.posePost?.(e, brain, pose, fr.kit);
  worldPitch = def.worldPitch?.(e, brain, worldPitch) ?? worldPitch;
  return { pose, pitch: worldPitch };
}

/** Hit squash (lighter kinds give more), and any change of shape the kind makes. */
export function foeSquash(f: PoseFrame, e: Enemy): number {
  if (f.sim.calm) return 1;
  let squash = 1 - HIT_SQUASH[e.kind] * Math.min(1, e.hitFlash / 8);
  squash = FOES[e.kind].squash?.(e, e.brain as never, squash) ?? squash;
  return squash;
}
