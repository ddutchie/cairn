/**
 * Part rigs for software-rasterized characters (realism slice 21), after
 * cinderwatch's `PartBatch` kits and `rigHuman` poses (`50-rig.js`).
 *
 * A voxel model is split into parts by a classifier (legs, torso, arms, head),
 * so the voxel look stays. Each part's mesh is re-centred on its pivot (hip,
 * shoulder, neck), found from the part's bounding box. Poses are pure
 * functions of time and state, returning per-part pitch/roll/yaw. `drawRig`
 * composes parent → child transforms and rasterizes every triangle through
 * `drawTri`, so the forward rig, glow and fog all apply as for any mesh.
 *
 * `Debris` turns a rig into tumbling parts on death (`shatter`), pooled with
 * a cap. Pure TypeScript, no DOM.
 */
import type { Model } from "./models";
import { meshFromModel, type Cam3D, type Framebuffer3D, type Mesh3D, type Tri3D } from "./raster3d";

export type V3 = [number, number, number];

export interface RigPart {
  name: string;
  /** Mesh in pivot-relative coordinates. */
  mesh: Mesh3D;
  /** Pivot in the model's mesh space (at rest). */
  pivot: V3;
  /** Index of the parent part, −1 for the root. */
  parent: number;
}

export interface RigKit {
  parts: RigPart[];
  /** Bounding sphere for whole-rig culling (mesh space). */
  cz: number;
  rad: number;
}

/** Per-part rotation in radians: pitch about the lateral (x) axis, roll about y, yaw about z. */
export interface PartPose {
  pitch: number;
  roll: number;
  yaw: number;
}

export interface RigPose {
  parts: PartPose[];
  /** Root lift (bob) in mesh units. */
  lift: number;
}

/** Which pivot of a part's bounding box it turns about. */
export type PivotAt = "top" | "bottom" | V3 | { top: number };

export interface PartSpec {
  name: string;
  parent: number;
  pivot: PivotAt;
}

/**
 * Split a model into parts: `classify` gets unpadded voxel coordinates (−1..w
 * for the outline ring) and returns a part index or −1 to drop the voxel.
 * Parts that come out empty get an empty mesh. `flat` defaults to true
 * (dynamic forward lighting); pass `false` for baked N·L shading.
 */
export function buildRig(m: Model, specs: PartSpec[], classify: (x: number, y: number, z: number) => number, scale: number, flat = true): RigKit {
  const PW = m.w, PD = m.d;
  const parts: RigPart[] = [];
  const whole = meshFromModel(m, scale, scale, flat);
  for (let p = 0; p < specs.length; p++) {
    const layers = m.layers.map((src, z) => {
      const out = new Uint8Array(src.length);
      for (let py = 0; py < PD; py++) {
        for (let px = 0; px < PW; px++) {
          const i = (py * PW + px) * 4;
          if (src[i + 3] < 128 || classify(px - 1, py - 1, z) !== p) continue;
          out[i] = src[i]; out[i + 1] = src[i + 1]; out[i + 2] = src[i + 2]; out[i + 3] = src[i + 3];
        }
      }
      return out;
    });
    const mesh = meshFromModel({ ...m, layers }, scale, scale, flat);
    mesh.lod = undefined;
    // Pivot from the part's bounds (mesh space).
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const t of mesh.tris) {
      for (const [x, y, z] of [[t.ax, t.ay, t.az], [t.bx, t.by, t.bz], [t.cx, t.cy, t.cz]]) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (z < z0) z0 = z; if (z > z1) z1 = z;
      }
    }
    const spec = specs[p];
    const pv = spec.pivot;
    const pivot: V3 = !mesh.tris.length
      ? [0, 0, 0]
      : Array.isArray(pv)
        ? pv
        : [(x0 + x1) / 2, (y0 + y1) / 2, typeof pv === "object" ? Math.min(z1, pv.top) : pv === "top" ? z1 : z0];
    for (const t of mesh.tris) {
      t.ax -= pivot[0]; t.ay -= pivot[1]; t.az -= pivot[2];
      t.bx -= pivot[0]; t.by -= pivot[1]; t.bz -= pivot[2];
      t.cx -= pivot[0]; t.cy -= pivot[1]; t.cz -= pivot[2];
    }
    parts.push({ name: spec.name, mesh, pivot, parent: spec.parent });
  }
  return { parts, cz: whole.cz, rad: whole.rad * 1.2 };
}

/** 3×3 rotation (row-major) for yaw·pitch·roll as used by poses. */
function rot(p: PartPose, out: number[]): number[] {
  const cy = Math.cos(p.yaw), sy = Math.sin(p.yaw);
  const cp = Math.cos(p.pitch), sp = Math.sin(p.pitch);
  const cr = Math.cos(p.roll), sr = Math.sin(p.roll);
  // Rz(yaw) · Rx(pitch) · Ry(roll)
  out[0] = cy * cr - sy * sp * sr; out[1] = -sy * cp; out[2] = cy * sr + sy * sp * cr;
  out[3] = sy * cr + cy * sp * sr; out[4] = cy * cp; out[5] = sy * sr - cy * sp * cr;
  out[6] = -cp * sr; out[7] = sp; out[8] = cp * cr;
  return out;
}

/** World transform per part: R (3×3) and t (translation), parent before child. */
interface Xf { r: number[]; t: V3 }

export function partTransforms(kit: RigKit, pose: RigPose): Xf[] {
  const out: Xf[] = [];
  const tmp = new Array(9).fill(0);
  for (let i = 0; i < kit.parts.length; i++) {
    const part = kit.parts[i];
    const local = rot(pose.parts[i] ?? ZERO, tmp.slice());
    if (part.parent < 0) {
      out.push({ r: local, t: [part.pivot[0], part.pivot[1], part.pivot[2] + pose.lift] });
      continue;
    }
    const P = out[part.parent], pp = kit.parts[part.parent].pivot;
    // Child pivot expressed relative to the parent's pivot, carried by the parent.
    const d: V3 = [part.pivot[0] - pp[0], part.pivot[1] - pp[1], part.pivot[2] - pp[2]];
    const r = P.r;
    const t: V3 = [
      P.t[0] + r[0] * d[0] + r[1] * d[1] + r[2] * d[2],
      P.t[1] + r[3] * d[0] + r[4] * d[1] + r[5] * d[2],
      P.t[2] + r[6] * d[0] + r[7] * d[1] + r[8] * d[2],
    ];
    const m = new Array(9);
    for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) m[a * 3 + b] = r[a * 3] * local[b] + r[a * 3 + 1] * local[3 + b] + r[a * 3 + 2] * local[6 + b];
    out.push({ r: m, t });
  }
  return out;
}

const ZERO: PartPose = { pitch: 0, roll: 0, yaw: 0 };

/**
 * Draw a posed rig at world (x, y, z) turned by `yaw` (and optional world
 * `pitch`, `roll` around `kit.cz`, matching `drawMeshPose`). Same lighting
 * inputs as `drawMesh` (tint, sunMul). Returns the transforms (for shatter).
 */
export function drawRig(fb: Framebuffer3D, cam: Cam3D, kit: RigKit, pose: RigPose, x: number, y: number, z: number, yaw: number, tint = 1, sunMul = 1, pitch = 0, roll = 0): Xf[] | null {
  if (fb.sphereHidden(cam, x, y, z + kit.cz, kit.rad)) return null;
  const xf = partTransforms(kit, pose);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const tilted = pitch !== 0 || roll !== 0;
  let m00 = c, m01 = -s, m02 = 0, m10 = s, m11 = c, m12 = 0, m20 = 0, m21 = 0, m22 = 1;
  const pz = kit.cz;
  if (tilted) {
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    m00 = c * cr - s * sp * sr; m01 = -s * cp; m02 = c * sr + s * sp * cr;
    m10 = s * cr + c * sp * sr; m11 = c * cp; m12 = s * sr - c * sp * cr;
    m20 = -cp * sr; m21 = sp; m22 = cp * cr;
  }
  for (let i = 0; i < kit.parts.length; i++) {
    const { r, t } = xf[i];
    const tris = kit.parts[i].mesh.tris;
    // Per-part (not per-tri): one closure per limb instead of one per facet.
    const w = (vx: number, vy: number, vz: number, o: number[], j: number) => {
      const mx = r[0] * vx + r[1] * vy + r[2] * vz + t[0];
      const my = r[3] * vx + r[4] * vy + r[5] * vz + t[1];
      const mz = r[6] * vx + r[7] * vy + r[8] * vz + t[2];
      if (tilted) {
        const az = mz - pz;
        o[j] = m00 * mx + m01 * my + m02 * az + x;
        o[j + 1] = m10 * mx + m11 * my + m12 * az + y;
        o[j + 2] = m20 * mx + m21 * my + m22 * az + z + pz;
      } else {
        o[j] = mx * c - my * s + x;
        o[j + 1] = mx * s + my * c + y;
        o[j + 2] = mz + z;
      }
    };
    for (let k = 0; k < tris.length; k++) {
      const tr = tris[k];
      w(tr.ax, tr.ay, tr.az, V, 0);
      w(tr.bx, tr.by, tr.bz, V, 3);
      w(tr.cx, tr.cy, tr.cz, V, 6);
      fb.drawTri(
        cam, V[0], V[1], V[2], V[3], V[4], V[5], V[6], V[7], V[8],
        Math.min(255, Math.round(tr.r * tint)), Math.min(255, Math.round(tr.g * tint)), Math.min(255, Math.round(tr.b * tint)),
        false, null, 0, 0, 0, sunMul,
      );
    }
  }
  return xf;
}

const V = new Array(9).fill(0);

const ease = (u: number) => (u < 0 ? 0 : u > 1 ? 1 : u * u * (3 - 2 * u));

/** Named part slots a humanoid pose drives; absent parts are skipped. */
export interface HumanoidSlots {
  legL: number; legR: number; torso: number; head: number; armL: number; armR: number;
}

/**
 * Humanoid pose (mesh faces −Y): walk swings legs about the hip and
 * counter-swings arms, the torso leans into the stride and the head steadies;
 * `attack` 0..1 winds the right arm back, strikes through and recovers
 * (cinderwatch's eased three-phase arc); `flinch` 0..1 rocks the torso back.
 */
export function humanoidPose(n: number, slots: Partial<HumanoidSlots>, phase: number, move: number, attack: number, flinch: number): RigPose {
  const parts: PartPose[] = Array.from({ length: n }, () => ({ pitch: 0, roll: 0, yaw: 0 }));
  const sw = Math.sin(phase) * move;
  const set = (slot: keyof HumanoidSlots, p: Partial<PartPose>) => {
    const i = slots[slot];
    if (i !== undefined && i >= 0) Object.assign(parts[i], p);
  };
  // Facing −Y: positive pitch swings a hanging limb's lower end back (+Y) and up,
  // and tips a standing part's (torso, head) top forward.
  set("legL", { pitch: sw * 0.7 });
  set("legR", { pitch: -sw * 0.7 });
  set("armL", { pitch: -sw * 0.55, roll: -0.08 });
  let armR = sw * 0.45, twist = Math.sin(phase) * 0.1 * move, lean = 0.06 * move;
  if (attack >= 0 && attack <= 1) {
    if (attack < 0.38) {
      const u = ease(attack / 0.38);
      armR = armR + (2.4 - armR) * u; twist = twist + (-0.35 - twist) * u; lean -= 0.1 * u;
    } else if (attack < 0.52) {
      const u = ease((attack - 0.38) / 0.14);
      armR = 2.4 - 3.6 * u; twist = -0.35 + 0.7 * u; lean += 0.18 * u;
    } else {
      const u = ease((attack - 0.52) / 0.48);
      armR = -1.2 * (1 - u) + armR * u; twist = 0.35 * (1 - u) + twist * u; lean += 0.18 * (1 - u);
    }
  }
  set("armR", { pitch: armR });
  set("torso", { pitch: lean - flinch * 0.35, yaw: twist });
  set("head", { pitch: -lean * 0.6 + flinch * 0.2, yaw: -twist * 0.5 });
  return { parts, lift: Math.abs(Math.sin(phase)) * 0.9 * move };
}

export interface ShatterStyle {
  spread?: number;
  up?: number;
  life?: number;
}

/** Part slots a quadruped pose drives (body is the root; head and tail hang off it). */
export interface QuadrupedSlots {
  body: number; legFL: number; legFR: number; legBL: number; legBR: number; head: number; tail: number;
}

/**
 * Four-legged trot (cinderwatch's `rigWolf`), mesh facing −Y: diagonal pairs
 * move together (front-left with back-right), the body bobs twice per stride
 * and pitches into it, the head steadies against the body and the tail swings
 * a beat behind. `flinch` 0..1 rears the body back.
 */
export function quadrupedPose(n: number, slots: Partial<QuadrupedSlots>, phase: number, move: number, flinch: number): RigPose {
  const parts: PartPose[] = Array.from({ length: n }, () => ({ pitch: 0, roll: 0, yaw: 0 }));
  const set = (slot: keyof QuadrupedSlots, p: Partial<PartPose>) => {
    const i = slots[slot];
    if (i !== undefined && i >= 0) Object.assign(parts[i], p);
  };
  const a = Math.sin(phase) * 0.75 * move, g = Math.sin(phase * 2);
  set("legFL", { pitch: a });
  set("legBR", { pitch: a });
  set("legFR", { pitch: -a });
  set("legBL", { pitch: -a });
  const body = g * 0.05 * move - flinch * 0.4;
  set("body", { pitch: body, roll: Math.sin(phase) * 0.04 * move });
  set("head", { pitch: -body * 0.8 + flinch * 0.15, yaw: Math.sin(phase * 0.5) * 0.12 * move });
  set("tail", { pitch: -0.25 + Math.sin(phase * 2 + 1) * 0.18 * move, yaw: Math.sin(phase + 1) * 0.3 * Math.max(0.3, move) });
  return { parts, lift: Math.abs(g) * 0.7 * move };
}

/** Standard 6-part biped spec & slot map: torso root, legs independent, arms/head parented to torso. */
export const HUMANOID_PARTS: PartSpec[] = [
  { name: "torso", parent: -1, pivot: "bottom" },
  { name: "legL", parent: -1, pivot: "top" },
  { name: "legR", parent: -1, pivot: "top" },
  { name: "head", parent: 0, pivot: "bottom" },
  { name: "armL", parent: 0, pivot: "top" },
  { name: "armR", parent: 0, pivot: "top" },
];
export const HUMANOID_SLOTS: HumanoidSlots = { torso: 0, legL: 1, legR: 2, head: 3, armL: 4, armR: 5 };

/** Standard 7-part quadruped spec & slot map: body root with four legs, head and tail attached. */
export const QUAD_PARTS: PartSpec[] = [
  { name: "body", parent: -1, pivot: "bottom" },
  { name: "legFL", parent: 0, pivot: "top" },
  { name: "legFR", parent: 0, pivot: "top" },
  { name: "legBL", parent: 0, pivot: "top" },
  { name: "legBR", parent: 0, pivot: "top" },
  { name: "head", parent: 0, pivot: "bottom" },
  { name: "tail", parent: 0, pivot: "bottom" },
];
export const QUAD_SLOTS: QuadrupedSlots = { body: 0, legFL: 1, legFR: 2, legBL: 3, legBR: 4, head: 5, tail: 6 };

/** Part slots for a snowboarder rig (carve, tuck and grab in air). */
export interface BoarderSlots {
  board: number; legs: number; torso: number; head: number; armL: number; armR: number;
}

/**
 * Snowboarder pose: leans into `carve` (−1..1), tucks under speed/drag (`tuck`
 * 0..1), counter-rotates shoulders and head downhill, and bends into a board
 * `grab` (0..1) while airborne.
 */
export function boarderPose(n: number, slots: Partial<BoarderSlots>, t: number, carve: number, tuck: number, grab: number): RigPose {
  const parts: PartPose[] = Array.from({ length: n }, () => ({ pitch: 0, roll: 0, yaw: 0 }));
  const set = (slot: keyof BoarderSlots, p: Partial<PartPose>) => {
    const i = slots[slot];
    if (i !== undefined && i >= 0) Object.assign(parts[i], p);
  };
  const idle = Math.sin(t * 2.2) * 0.04;
  // BOARDER_MODEL faces +Y (downhill): negative pitch leans standing parts (+Z) forward (+Y).
  set("board", { roll: carve * 0.14 });
  set("legs", { pitch: tuck * 0.25 - grab * 0.45, roll: carve * 0.18 });
  set("torso", { pitch: -(0.16 + tuck * 0.45 + grab * 0.5 + idle), roll: carve * 0.28, yaw: -carve * 0.25 });
  set("head", { pitch: 0.14 + tuck * 0.22 + grab * 0.25, roll: -carve * 0.12, yaw: carve * 0.35 });
  set("armL", { pitch: -0.15 - tuck * 0.25 + grab * 0.8 + Math.sin(t * 3.1) * 0.08, roll: -0.55 - Math.abs(carve) * 0.35 + tuck * 0.35 });
  set("armR", { pitch: -0.15 - tuck * 0.25 + grab * 1.15 - Math.sin(t * 3.1) * 0.08, roll: 0.55 + Math.abs(carve) * 0.35 - tuck * 0.35 });
  return { parts, lift: -tuck * 0.45 + grab * 0.8 };
}

/** Part slots for low-slung / segmented crawlers (crabs, scorpions, beetles, snakes, slugs). */
export interface CreatureSlots {
  body: number; legsL: number; legsR: number; head: number; tail: number; clawL: number; clawR: number;
}

/**
 * Multi-legged / crawling creature pose: opposite-phase lateral leg scuttling,
 * body roll/rear, tail whip and pincer snap on `attack` (0..1 or <0 at rest).
 */
export function creaturePose(n: number, slots: Partial<CreatureSlots>, phase: number, move: number, attack: number, flinch: number): RigPose {
  const parts: PartPose[] = Array.from({ length: n }, () => ({ pitch: 0, roll: 0, yaw: 0 }));
  const set = (slot: keyof CreatureSlots, p: Partial<PartPose>) => {
    const i = slots[slot];
    if (i !== undefined && i >= 0) Object.assign(parts[i], p);
  };
  const sc = Math.sin(phase) * move;
  set("legsL", { pitch: sc * 0.45, roll: sc * 0.14 });
  set("legsR", { pitch: -sc * 0.45, roll: sc * 0.14 });
  let lunge = 0, tailWhip = Math.sin(phase * 0.5 + 0.8) * 0.22 * Math.max(0.25, move), claw = Math.sin(phase) * 0.15;
  if (attack >= 0 && attack <= 1) {
    if (attack < 0.4) {
      const u = ease(attack / 0.4);
      lunge = -0.25 * u; tailWhip = 0.5 * u; claw = -0.65 * u;
    } else if (attack < 0.6) {
      const u = ease((attack - 0.4) / 0.2);
      lunge = -0.25 + 0.65 * u; tailWhip = 0.5 - 1.45 * u; claw = -0.65 + 1.4 * u;
    } else {
      const u = ease((attack - 0.6) / 0.4);
      lunge = 0.4 * (1 - u); tailWhip = -0.95 * (1 - u) + tailWhip * u; claw = 0.75 * (1 - u) + claw * u;
    }
  }
  set("body", { pitch: lunge - flinch * 0.35, roll: Math.sin(phase) * 0.08 * move });
  set("head", { pitch: -lunge * 0.4 + flinch * 0.15, yaw: Math.sin(phase * 0.7) * 0.18 * move });
  set("tail", { pitch: tailWhip, yaw: Math.sin(phase + 1.1) * 0.28 * Math.max(0.25, move) });
  set("clawL", { pitch: claw, yaw: 0.18 * Math.sin(phase) * move });
  set("clawR", { pitch: claw, yaw: -0.18 * Math.sin(phase) * move });
  return { parts, lift: Math.abs(Math.sin(phase * 2)) * 0.45 * move };
}

/**
 * Hover (cinderwatch's `rigWraith`): no stride, the body floats and bobs on
 * `t` (seconds-ish clock, seeded per foe), sways side to side and leans into
 * its travel; legs trail back and arms drift. Uses the humanoid slots.
 */
export function hoverPose(n: number, slots: Partial<HumanoidSlots>, t: number, move: number, flinch: number, height = 3): RigPose {
  const parts: PartPose[] = Array.from({ length: n }, () => ({ pitch: 0, roll: 0, yaw: 0 }));
  const set = (slot: keyof HumanoidSlots, p: Partial<PartPose>) => {
    const i = slots[slot];
    if (i !== undefined && i >= 0) Object.assign(parts[i], p);
  };
  const trail = 0.35 + 0.25 * move + Math.sin(t * 1.9) * 0.08;
  set("legL", { pitch: trail, roll: 0.08 });
  set("legR", { pitch: trail - 0.1, roll: -0.08 });
  set("armL", { pitch: -0.25 + Math.sin(t * 1.7) * 0.22, roll: -0.25 });
  set("armR", { pitch: -0.25 + Math.sin(t * 1.7 + 1) * 0.22, roll: 0.25 });
  set("torso", { pitch: 0.16 * move - flinch * 0.4, roll: Math.sin(t * 1.3) * 0.06 });
  set("head", { pitch: -0.08 * move + flinch * 0.2, yaw: Math.sin(t * 0.9) * 0.15 });
  return { parts, lift: height + Math.sin(t * 2.1) * height * 0.3 };
}

interface Piece {
  mesh: Mesh3D;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number; pitch: number; roll: number;
  wy: number; wp: number; wr: number;
  life: number;
  tint: number;
}

/** Tumbling part debris after a kill: gravity, ground bounce, spin, shrink-out. Capped. */
export class Debris {
  private readonly pieces: Piece[] = [];
  constructor(readonly cap = 48, private readonly rand: () => number = Math.random) {}

  get count(): number {
    return this.pieces.length;
  }

  /**
   * Break a posed rig (transforms from `drawRig`) into pieces flung along
   * (ix, iy). `style` sets the death's character (cinderwatch's `killMonster`):
   * `spread` scatters sideways, `up` tosses higher, `life` scales how long
   * pieces linger.
   */
  shatter(kit: RigKit, xf: Xf[], x: number, y: number, z: number, yaw: number, ix: number, iy: number, tint = 1, style: ShatterStyle = {}): void {
    const c = Math.cos(yaw), s = Math.sin(yaw), r = this.rand;
    const spread = style.spread ?? 1, up = style.up ?? 1, lifeK = style.life ?? 1;
    for (let i = 0; i < kit.parts.length; i++) {
      if (!kit.parts[i].mesh.tris.length) continue;
      if (this.pieces.length >= this.cap) this.pieces.shift();
      const t = xf[i].t;
      this.pieces.push({
        mesh: kit.parts[i].mesh,
        x: t[0] * c - t[1] * s + x, y: t[0] * s + t[1] * c + y, z: t[2] + z,
        vx: ix * (0.8 + r() * 0.8) + (r() - 0.5) * 1.6 * spread, vy: iy * (0.8 + r() * 0.8) + (r() - 0.5) * 1.6 * spread, vz: (1.4 + r() * 2.2) * up,
        yaw, pitch: 0, roll: 0,
        wy: (r() - 0.5) * 0.5, wp: (r() - 0.5) * 0.6, wr: (r() - 0.5) * 0.6,
        life: Math.round((70 + Math.floor(r() * 30)) * lifeK), tint,
      });
    }
  }

  /** One sim tick: `ground(x, y)` gives the floor height. */
  step(ground: (x: number, y: number) => number): void {
    const ps = this.pieces;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      p.vz -= 0.22;
      p.x += p.vx; p.y += p.vy; p.z += p.vz;
      p.yaw += p.wy; p.pitch += p.wp; p.roll += p.wr;
      const g = ground(p.x, p.y);
      if (p.z < g) {
        p.z = g;
        p.vz = Math.abs(p.vz) * 0.35;
        p.vx *= 0.6; p.vy *= 0.6; p.wy *= 0.6; p.wp *= 0.5; p.wr *= 0.5;
      }
      if (--p.life <= 0) ps.splice(i, 1);
    }
  }

  draw(fb: Framebuffer3D, cam: Cam3D): void {
    for (const p of this.pieces) {
      const k = p.life < 20 ? p.life / 20 : 1;
      fb.drawMeshPose(cam, p.mesh, p.x, p.y, p.z, p.yaw, p.pitch, p.roll, k);
    }
  }

  clear(): void {
    this.pieces.length = 0;
  }
}

export type { Tri3D };
