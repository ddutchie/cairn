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
import { voxelShades, type Model } from "./models";
import { FINISH, meshModelParts, voxelCube, type Cam3D, type Framebuffer3D, type Mesh3D, type Tri3D } from "./raster3d";

export type V3 = [number, number, number];

/**
 * Every joint name a rig may use. Names are typed so a misspelt one is a
 * compile error, not a pose that silently does nothing.
 */
export const JOINT_NAMES = [
  "root", "body", "torso", "head", "legs", "board",
  "legL", "legR", "armL", "armR",
  "foreArmL", "foreArmR", "shinL", "shinR",
  "legsL", "legsR", "legFL", "legFR", "legBL", "legBR",
  "tail", "wingL", "wingR", "clawL", "clawR", "footL", "footR", "flipperL", "flipperR",
] as const;
export type JointName = (typeof JOINT_NAMES)[number];

export interface RigPart {
  name: JointName;
  /** Mesh in pivot-relative coordinates. */
  mesh: Mesh3D;
  /** Pivot in the model's mesh space (at rest). */
  pivot: V3;
  /** Index of the parent part, −1 for the root. */
  parent: number;
}

export interface RigKit {
  parts: RigPart[];
  /** Part index by name (from the `PartSpec` names), so poses can address parts without knowing the order. */
  slot: Readonly<Partial<Record<JointName, number>>>;
  /**
   * What looked wrong when the rig was built, without being fatal: a part no
   * voxel went to (unless `optional`), or a set pivot outside the model.
   * Tests assert this is empty for every shipped rig.
   */
  issues: readonly string[];
  /** Named attachment points: a joint, and where on it (relative to its pivot). */
  sockets?: Readonly<Record<string, RigSocket>>;
  /** What it always holds (a hero's weapon): separate meshes drawn at sockets. */
  held?: readonly Held[];
  /** Bounding sphere for whole-rig culling (mesh space). */
  cz: number;
  rad: number;
}

/** An attachment point on a joint. */
export interface RigSocket {
  joint: number;
  /** Offset from the joint's pivot, in the joint's frame. */
  offset: V3;
}

/** A mesh held at a socket, authored with the grip at its origin. */
export interface Held {
  socket: string;
  mesh: Mesh3D;
}

/** Sockets for `kit` from joint names and model-space points (`"pivot"` puts the socket on the pivot itself). */
export function withSockets(kit: RigKit, specs: Readonly<Record<string, { joint: JointName; at: V3 | "pivot" }>>): RigKit {
  const sockets: Record<string, RigSocket> = {};
  for (const [name, spec] of Object.entries(specs)) {
    const joint = kit.slot[spec.joint];
    if (joint === undefined) throw new RigSpecError(`socket "${name}" names joint "${spec.joint}", which this rig lacks`);
    const pv = kit.parts[joint].pivot;
    sockets[name] = { joint, offset: spec.at === "pivot" ? [0, 0, 0] : [spec.at[0] - pv[0], spec.at[1] - pv[1], spec.at[2] - pv[2]] };
  }
  return { ...kit, sockets };
}

/** Transforms for what a rig holds, after its parts' (`partTransforms` order): one per held item that has its socket. */
export function heldTransforms(kit: RigKit, xf: readonly Xf[], held: readonly Held[]): { mesh: Mesh3D; xf: Xf }[] {
  const out: { mesh: Mesh3D; xf: Xf }[] = [];
  for (const h of held) {
    const sock = kit.sockets?.[h.socket];
    if (!sock) continue;
    const { r, t } = xf[sock.joint], d = sock.offset;
    out.push({ mesh: h.mesh, xf: { r, t: [
      t[0] + r[0] * d[0] + r[1] * d[1] + r[2] * d[2],
      t[1] + r[3] * d[0] + r[4] * d[1] + r[5] * d[2],
      t[2] + r[6] * d[0] + r[7] * d[1] + r[8] * d[2],
    ] } });
  }
  return out;
}

/** A posed rig's transforms as `drawRig` returns them (parts, then what it holds), without drawing it. */
export function rigTransforms(kit: RigKit, pose: RigPose): Xf[] {
  const xf = partTransforms(kit, pose);
  if (kit.held || pose.held) for (const h of heldTransforms(kit, xf, [...(kit.held ?? []), ...(pose.held ?? [])])) xf.push(h.xf);
  return xf;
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
  /** Held this frame on top of the kit's own `held` (a torch picked up, a log carried). */
  held?: readonly Held[];
}

/** Which pivot of a part's bounding box it turns about. */
export type PivotAt = "top" | "bottom" | V3 | { top: number };

export interface PartSpec {
  name: JointName;
  /** The parent joint, by name or by index (−1 or null for a root). It must come earlier in the list. */
  parent: number | JointName | null;
  pivot: PivotAt;
  /** No voxels here is fine (a rig variant without arms). */
  optional?: boolean;
  /**
   * A cube of this side (in voxels) drawn at the joint, in the part's colour
   * nearest the pivot, so a bent knee or elbow shows no gap. `at` moves it off
   * the pivot (in voxels), as a shoulder bridging an arm that stands clear.
   */
  cap?: number | { size: number; at: V3 };
  /**
   * Move the part (and everything hanging from it) off where its voxels sit,
   * in mesh units: arms that are the torso's outer columns can stand clear of it.
   */
  shift?: V3;
}

/** Voxel colours (`#rrggbb`) and the finish each takes. */
export type Shine = Readonly<Record<string, keyof typeof FINISH>>;

/** Give a voxel mesh's faces the finish of the colour they were cut from. Needs unshaded tri colours. */
export function shineMesh(mesh: Mesh3D, shine: Shine): Mesh3D {
  const finishByRgb = new Map<number, number>();
  for (const [hex, finish] of Object.entries(shine)) for (const shade of voxelShades(hex)) finishByRgb.set(shade, FINISH[finish]);
  for (const t of [...mesh.tris, ...(mesh.lod?.tris ?? [])]) {
    const finish = finishByRgb.get((t.r << 16) | (t.g << 8) | t.b);
    if (finish && !t.emit) t.finish = finish;
  }
  return mesh;
}

/** A structural mistake in a rig spec: thrown at build, since specs are static. */
export class RigSpecError extends Error {}

/** Parent indices for `specs`, checking names are unique and parents come first. */
export function resolveParents(specs: readonly PartSpec[]): number[] {
  const seen = new Map<string, number>();
  return specs.map((spec, i) => {
    if (seen.has(spec.name)) throw new RigSpecError(`joint "${spec.name}" is declared twice`);
    seen.set(spec.name, i);
    const p = spec.parent;
    const index = p === null ? -1 : typeof p === "number" ? p : seen.get(p);
    if (index === undefined) throw new RigSpecError(`joint "${spec.name}" names parent "${String(p)}" before it is declared`);
    if (index < -1 || index >= i) throw new RigSpecError(`joint "${spec.name}" has parent ${index}, which is not an earlier joint`);
    return index;
  });
}

/**
 * Split a model into parts: `classify` gets unpadded voxel coordinates (−1..w
 * for the outline ring) and returns a part index or −1 to drop the voxel.
 * Parts that come out empty get an empty mesh. `flat` defaults to true
 * (dynamic forward lighting); pass `false` for baked N·L shading.
 * Every part is a closed mesh, bottom included: a part that swings shows any side.
 */
export function buildRig(
  m: Model, specs: PartSpec[], classify: (x: number, y: number, z: number) => number, scale: number, flat = true,
  /** Voxel colours (`#rrggbb`) that glow, with their emissive strength 0..1. Needs `flat` (unshaded tri colours). */
  glow?: Readonly<Record<string, number>>,
  /** Voxel colours (`#rrggbb`) that shine, with their finish. */
  shine?: Shine,
): RigKit {
  const glowByRgb = new Map<number, number>();
  for (const [hex, emit] of Object.entries(glow ?? {})) glowByRgb.set(parseInt(hex.slice(1), 16), emit);
  const parts: RigPart[] = [];
  const parents = resolveParents(specs);
  const shifts: V3[] = [];
  const issues: string[] = [];
  const { meshes, cz, rad } = meshModelParts(m, specs.length, classify, scale, flat, true);
  for (let p = 0; p < specs.length; p++) {
    const mesh = meshes[p];
    if (glowByRgb.size) {
      for (const t of mesh.tris) {
        const emit = glowByRgb.get((t.r << 16) | (t.g << 8) | t.b);
        if (emit) t.emit = emit;
      }
    }
    if (shine) shineMesh(mesh, shine);
    // Pivot from the part's bounds (mesh space).
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const t of mesh.tris) {
      x0 = Math.min(x0, t.ax, t.bx, t.cx); x1 = Math.max(x1, t.ax, t.bx, t.cx);
      y0 = Math.min(y0, t.ay, t.by, t.cy); y1 = Math.max(y1, t.ay, t.by, t.cy);
      z0 = Math.min(z0, t.az, t.bz, t.cz); z1 = Math.max(z1, t.az, t.bz, t.cz);
    }
    const spec = specs[p];
    const pv = spec.pivot;
    if (!mesh.tris.length && !spec.optional) issues.push(`joint "${spec.name}" got no voxels`);
    if (Array.isArray(pv) && Math.hypot(pv[0], pv[1], pv[2] - cz) > rad * 1.2 + 1) issues.push(`joint "${spec.name}" pivot lies outside the model`);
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
    if (spec.cap && mesh.tris.length) {
      const cap = typeof spec.cap === "number" ? { size: spec.cap, at: [0, 0, 0] as V3 } : spec.cap;
      addCap(mesh, cap.size * scale, flat, [cap.at[0] * scale, cap.at[1] * scale, cap.at[2] * scale]);
    }
    // A shifted part carries its children with it.
    const up = parents[p] >= 0 ? shifts[parents[p]] : [0, 0, 0];
    const own = spec.shift ?? [0, 0, 0];
    shifts.push([up[0] + own[0], up[1] + own[1], up[2] + own[2]]);
    const sh = shifts[p];
    parts.push({ name: spec.name, mesh, pivot: [pivot[0] + sh[0], pivot[1] + sh[1], pivot[2] + sh[2]], parent: parents[p] });
  }
  const slot: Partial<Record<JointName, number>> = {};
  specs.forEach((spec, i) => { slot[spec.name] = i; });
  const kit = { parts, slot, cz, rad: rad * 1.2, issues };
  // Every part must be a closed, outward shell (a swung part shows any side).
  issues.push(...meshShellIssues("", kit).map((m) => m.trimStart()));
  return kit;
}

/**
 * Problems with a kit's part meshes as closed, outward-facing shells. A closed
 * surface's face normals sum to zero (an open side leaves its missing faces'
 * normal behind), a solid shows faces in all six directions (two opposite
 * openings cancel in the sum, but leave a direction bare), and outward winding
 * encloses positive volume.
 */
export function meshShellIssues(label: string, kit: RigKit): string[] {
  const out: string[] = [];
  kit.parts.forEach((part, i) => {
    let nx = 0, ny = 0, nz = 0, vol = 0, area = 0;
    // Area facing each way: +x, -x, +y, -y, +z, -z.
    const facing = [0, 0, 0, 0, 0, 0];
    for (const t of part.mesh.tris) {
      const ux = t.bx - t.ax, uy = t.by - t.ay, uz = t.bz - t.az;
      const vx = t.cx - t.ax, vy = t.cy - t.ay, vz = t.cz - t.az;
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      nx += cx; ny += cy; nz += cz;
      area += Math.hypot(cx, cy, cz);
      facing[cx > 0 ? 0 : 1] += Math.abs(cx);
      facing[cy > 0 ? 2 : 3] += Math.abs(cy);
      facing[cz > 0 ? 4 : 5] += Math.abs(cz);
      vol += t.ax * (t.by * t.cz - t.bz * t.cy) - t.ay * (t.bx * t.cz - t.bz * t.cx) + t.az * (t.bx * t.cy - t.by * t.cx);
    }
    if (!part.mesh.tris.length) return;
    if (Math.hypot(nx, ny, nz) > area * 1e-6 + 1e-6) out.push(`${label} part ${i} (${part.name}) is open: [${nx.toFixed(1)}, ${ny.toFixed(1)}, ${nz.toFixed(1)}]`);
    else if (facing.some((a) => a <= area * 1e-6)) out.push(`${label} part ${i} (${part.name}) is open: no faces one way [${facing.map((a) => a.toFixed(1)).join(", ")}]`);
    if (vol <= 0) out.push(`${label} part ${i} (${part.name}) winds inward`);
  });
  return out;
}

/** A joint cap: a cube at the pivot (the mesh origin) in the colour of the face nearest it. */
function addCap(mesh: Mesh3D, size: number, flat: boolean, at: V3 = [0, 0, 0]): void {
  let best = mesh.tris[0], bestD = Infinity;
  for (const t of mesh.tris) {
    const d = Math.hypot((t.ax + t.bx + t.cx) / 3, (t.ay + t.by + t.cy) / 3, (t.az + t.bz + t.cz) / 3);
    if (d < bestD) { bestD = d; best = t; }
  }
  for (const t of voxelCube((best.r << 16) | (best.g << 8) | best.b, size, flat)) {
    t.ax += at[0]; t.bx += at[0]; t.cx += at[0];
    t.ay += at[1]; t.by += at[1]; t.cy += at[1];
    t.az += at[2]; t.bz += at[2]; t.cz += at[2];
    mesh.tris.push(t);
  }
}

/**
 * The pose entry for a named part, or undefined when this rig has no part by
 * that name (a bat has no arms). Prefer this to `pose.parts[i]`: indices
 * differ between rigs, names don't.
 */
export function posePart(kit: RigKit, pose: RigPose, name: JointName): PartPose | undefined {
  const i = kit.slot[name];
  return i === undefined ? undefined : pose.parts[i];
}

/** 3×3 rotation (row-major) for yaw·pitch·roll as used by poses. */
function rot(p: PartPose, out: number[]): number[] {
  const yaw = p.yaw, pitch = p.pitch, roll = p.roll;
  if (yaw === 0 && roll === 0) {
    if (pitch === 0) {
      out[0] = 1; out[1] = 0; out[2] = 0;
      out[3] = 0; out[4] = 1; out[5] = 0;
      out[6] = 0; out[7] = 0; out[8] = 1;
      return out;
    }
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    out[0] = 1; out[1] = 0; out[2] = 0;
    out[3] = 0; out[4] = cp; out[5] = -sp;
    out[6] = 0; out[7] = sp; out[8] = cp;
    return out;
  }
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  // Rz(yaw) · Rx(pitch) · Ry(roll)
  out[0] = cy * cr - sy * sp * sr; out[1] = -sy * cp; out[2] = cy * sr + sy * sp * cr;
  out[3] = sy * cr + cy * sp * sr; out[4] = cy * cp; out[5] = sy * sr - cy * sp * cr;
  out[6] = -cp * sr; out[7] = sp; out[8] = cp * cr;
  return out;
}

/** World transform per part: R (3×3) and t (translation), parent before child. */
export interface Xf { r: number[]; t: V3 }

const LOCAL_ROT = new Array<number>(9);
const RIG_XF = new Float32Array(12);

export function partTransforms(kit: RigKit, pose: RigPose): Xf[] {
  const parts = kit.parts;
  const poseParts = pose.parts;
  const n = parts.length;
  const out: Xf[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const part = parts[i];
    const pp = poseParts[i] ?? ZERO;
    if (part.parent < 0) {
      out[i] = { r: rot(pp, new Array(9)), t: [part.pivot[0], part.pivot[1], part.pivot[2] + pose.lift] };
      continue;
    }
    const P = out[part.parent], parPivot = parts[part.parent].pivot;
    const dx = part.pivot[0] - parPivot[0], dy = part.pivot[1] - parPivot[1], dz = part.pivot[2] - parPivot[2];
    const r = P.r;
    const t: V3 = [
      P.t[0] + r[0] * dx + r[1] * dy + r[2] * dz,
      P.t[1] + r[3] * dx + r[4] * dy + r[5] * dz,
      P.t[2] + r[6] * dx + r[7] * dy + r[8] * dz,
    ];
    if (pp.yaw === 0 && pp.pitch === 0 && pp.roll === 0) {
      out[i] = { r: [r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8]], t };
      continue;
    }
    const l = rot(pp, LOCAL_ROT);
    const l0 = l[0], l1 = l[1], l2 = l[2], l3 = l[3], l4 = l[4], l5 = l[5], l6 = l[6], l7 = l[7], l8 = l[8];
    const r0 = r[0], r1 = r[1], r2 = r[2], r3 = r[3], r4 = r[4], r5 = r[5], r6 = r[6], r7 = r[7], r8 = r[8];
    out[i] = {
      r: [
        r0 * l0 + r1 * l3 + r2 * l6, r0 * l1 + r1 * l4 + r2 * l7, r0 * l2 + r1 * l5 + r2 * l8,
        r3 * l0 + r4 * l3 + r5 * l6, r3 * l1 + r4 * l4 + r5 * l7, r3 * l2 + r4 * l5 + r5 * l8,
        r6 * l0 + r7 * l3 + r8 * l6, r6 * l1 + r7 * l4 + r8 * l7, r6 * l2 + r7 * l5 + r8 * l8,
      ],
      t,
    };
  }
  return out;
}

const ZERO: PartPose = { pitch: 0, roll: 0, yaw: 0 };

/**
 * \`drawRig\` for something that moves (the hero, a foe): its tris carry how far
 * it moved since last frame, for the GPU's per-object motion vectors. \`key\`
 * must be the same object every frame, such as the entity being drawn.
 */
export function drawMovingRig(
  key: object,
  fb: Framebuffer3D, cam: Cam3D, kit: RigKit, pose: RigPose,
  x: number, y: number, z: number, yaw: number,
  tint = 1, sunMul = 1, pitch = 0, roll = 0, squash = 1,
): Xf[] | null {
  fb.beginMotion(key, x, y, z);
  try {
    return drawRig(fb, cam, kit, pose, x, y, z, yaw, tint, sunMul, pitch, roll, squash);
  } finally {
    fb.endMotion();
  }
}

/**
 * Draw a posed rig at world (x, y, z) turned by `yaw` (and optional world
 * `pitch`, `roll` around `kit.cz`, matching `drawMeshPose`). Same lighting
 * inputs as `drawMesh` (tint, sunMul). `squash` < 1 flattens the rig onto its
 * feet and widens it to keep the volume (a hit reaction); > 1 stretches it.
 * Returns the transforms (for shatter).
 */
export function drawRig(fb: Framebuffer3D, cam: Cam3D, kit: RigKit, pose: RigPose, x: number, y: number, z: number, yaw: number, tint = 1, sunMul = 1, pitch = 0, roll = 0, squash = 1): Xf[] | null {
  if (fb.sphereHidden(cam, x, y, z + kit.cz, kit.rad)) return null;
  const xf = partTransforms(kit, pose);
  if (fb.gpuOnly && fb.drawResidentMesh) fb.recordCam = cam;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const tilted = pitch !== 0 || roll !== 0;
  let m00 = c, m01 = -s, m02 = 0, m10 = s, m11 = c, m12 = 0, m20 = 0, m21 = 0, m22 = 1;
  const pz = kit.cz;
  const wide = squash === 1 ? 1 : 1 / Math.sqrt(squash);
  if (tilted) {
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    m00 = c * cr - s * sp * sr; m01 = -s * cp; m02 = c * sr + s * sp * cr;
    m10 = s * cr + c * sp * sr; m11 = c * cp; m12 = s * sr - c * sp * cr;
    m20 = -cp * sr; m21 = sp; m22 = cp * cr;
  }
  const held = kit.held || pose.held ? heldTransforms(kit, xf, [...(kit.held ?? []), ...(pose.held ?? [])]) : null;
  const count = kit.parts.length + (held?.length ?? 0);
  for (let i = 0; i < count; i++) {
    const item = i < kit.parts.length ? null : held![i - kit.parts.length];
    const { r, t } = item ? item.xf : xf[i];
    const mesh = item ? item.mesh : kit.parts[i].mesh;
    if (!mesh.tris.length) continue;
    if (fb.gpuOnly && fb.drawResidentMesh && !fb.stipple) {
      // Compose the posed part, squash and world yaw/tilt once per part into a reused 3×4 buffer.
      const tx = t[0] * wide, ty = t[1] * wide, tz = t[2] * squash - pz;
      const r0 = r[0] * wide, r1 = r[1] * wide, r2 = r[2] * wide;
      const r3 = r[3] * wide, r4 = r[4] * wide, r5 = r[5] * wide;
      const r6 = r[6] * squash, r7 = r[7] * squash, r8 = r[8] * squash;
      RIG_XF[0] = m00 * r0 + m01 * r3 + m02 * r6;
      RIG_XF[1] = m00 * r1 + m01 * r4 + m02 * r7;
      RIG_XF[2] = m00 * r2 + m01 * r5 + m02 * r8;
      RIG_XF[3] = m00 * tx + m01 * ty + m02 * tz + x;
      RIG_XF[4] = m10 * r0 + m11 * r3 + m12 * r6;
      RIG_XF[5] = m10 * r1 + m11 * r4 + m12 * r7;
      RIG_XF[6] = m10 * r2 + m11 * r5 + m12 * r8;
      RIG_XF[7] = m10 * tx + m11 * ty + m12 * tz + y;
      RIG_XF[8] = m20 * r0 + m21 * r3 + m22 * r6;
      RIG_XF[9] = m20 * r1 + m21 * r4 + m22 * r7;
      RIG_XF[10] = m20 * r2 + m21 * r5 + m22 * r8;
      RIG_XF[11] = m20 * tx + m21 * ty + m22 * tz + z + pz;
      if (fb.drawResidentMesh(mesh, RIG_XF, tint, undefined, sunMul, fb.lights !== null)) continue;
    }
    const tris = mesh.tris;
    // Per-part (not per-tri): one closure per limb instead of one per facet.
    const w = (vx: number, vy: number, vz: number, o: number[], j: number) => {
      const mx = (r[0] * vx + r[1] * vy + r[2] * vz + t[0]) * wide;
      const my = (r[3] * vx + r[4] * vy + r[5] * vz + t[1]) * wide;
      const mz = (r[6] * vx + r[7] * vy + r[8] * vz + t[2]) * squash;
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
      // Glowing voxels (eyes, cores) keep their light when the night tint darkens the body.
      const lit = tr.emit ? Math.max(tint, 1.15) : tint;
      fb.drawTri(
        cam, V[0], V[1], V[2], V[3], V[4], V[5], V[6], V[7], V[8],
        Math.min(255, Math.round(tr.r * lit)), Math.min(255, Math.round(tr.g * lit)), Math.min(255, Math.round(tr.b * lit)),
        false, null, tr.emit ?? 0, 0, 0, sunMul,
      );
    }
  }
  if (held) for (const h of held) xf.push(h.xf);
  return xf;
}

const V = new Array(9).fill(0);

export interface ShatterStyle {
  spread?: number;
  up?: number;
  life?: number;
  /** Angular speed multiplier and fraction of vertical speed retained on landing. */
  spin?: number;
  bounce?: number;
}

interface Piece {
  mesh: Mesh3D;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  yaw: number; pitch: number; roll: number;
  wy: number; wp: number; wr: number; bounce: number;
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
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const spread = style.spread ?? 1, up = style.up ?? 1, lifeK = style.life ?? 1;
    for (let i = 0; i < kit.parts.length; i++) {
      if (!kit.parts[i].mesh.tris.length) continue;
      this.fling(kit.parts[i].mesh, xf[i].t, c, s, x, y, z, yaw, ix, iy, tint, spread, up, lifeK, style);
    }
    // What it held breaks away on its own (transforms `drawRig` appended after the parts).
    // Only held items whose socket the rig has were given a transform, in order (`heldTransforms`).
    const held = (kit.held ?? []).filter((h) => kit.sockets?.[h.socket]);
    for (let h = 0; h < held.length && kit.parts.length + h < xf.length; h++) {
      this.fling(held[h].mesh, xf[kit.parts.length + h].t, c, s, x, y, z, yaw, ix, iy, tint, spread, up * 1.3, lifeK, style);
    }
  }

  private fling(mesh: Mesh3D, t: V3, c: number, s: number, x: number, y: number, z: number, yaw: number,
    ix: number, iy: number, tint: number, spread: number, up: number, lifeK: number, { spin = 1, bounce = 0.35 }: ShatterStyle): void {
    const r = this.rand;
    if (this.pieces.length >= this.cap) this.pieces.shift();
    this.pieces.push({
      mesh,
      x: t[0] * c - t[1] * s + x, y: t[0] * s + t[1] * c + y, z: t[2] + z,
      vx: ix * (0.8 + r() * 0.8) + (r() - 0.5) * 1.6 * spread, vy: iy * (0.8 + r() * 0.8) + (r() - 0.5) * 1.6 * spread, vz: (1.4 + r() * 2.2) * up,
      yaw, pitch: 0, roll: 0,
      wy: (r() - 0.5) * 0.5 * spin, wp: (r() - 0.5) * 0.6 * spin, wr: (r() - 0.5) * 0.6 * spin, bounce,
      life: Math.round((70 + Math.floor(r() * 30)) * lifeK), tint,
    });
  }

  /** One sim tick, or `dt` of one (slow motion): `ground(x, y)` gives the floor height. */
  step(ground: (x: number, y: number) => number, dt = 1): void {
    const ps = this.pieces;
    for (let i = ps.length - 1; i >= 0; i--) {
      const p = ps[i];
      p.vz -= 0.22 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      p.yaw += p.wy * dt; p.pitch += p.wp * dt; p.roll += p.wr * dt;
      const g = ground(p.x, p.y);
      if (p.z < g) {
        p.z = g;
        p.vz = Math.abs(p.vz) * p.bounce;
        p.vx *= 0.6; p.vy *= 0.6; p.wy *= 0.6; p.wp *= 0.5; p.wr *= 0.5;
      }
      if ((p.life -= dt) <= 0) ps.splice(i, 1);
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

export {
  type HumanoidSlots,
  humanoidPose,
  type QuadrupedSlots,
  quadrupedPose,
  HUMANOID_PARTS,
  HUMANOID_SLOTS,
  QUAD_PARTS,
  QUAD_SLOTS,
  type BoarderSlots,
  boarderPose,
  type CreatureSlots,
  creaturePose,
  hoverPose,
  IDLE_GLANCE_EVERY,
  idleLayer,
  quadIdleLayer,
} from "./rig-animation";
