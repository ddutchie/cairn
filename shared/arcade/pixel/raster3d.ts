/**
 * Pure-TypeScript Software 3D Z-Buffer Rasterizer for Cairn Arcade.
 *
 * Renders flat-shaded, Z-buffered, distance-fogged 3D triangles and
 * voxel-to-mesh models into a raw RGBA Uint8Array buffer, so it works
 * identically on Desktop Canvas2D and Mobile Skia via `PixelBackend.makeImage`.
 */

import type { AcousticProbe, AcousticReflection } from "./acoustics";
import type { Model } from "./models";
import type { Profiler } from "./prof";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Tri3D {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
  r: number; g: number; b: number;
  /** Emissive strength (0..1) for glowing voxels such as eyes and cores; rigs only. */
  emit?: number;
  /** How the face takes light on the GPU: `FINISH`. Absent: matte. */
  finish?: number;
}

/**
 * Surface finishes, by number so the shaders can read them. Lights glint off them all. Metal tints
 * what it mirrors with its own colour, ice mirrors white, gloss (black glass, cooled lava) glints
 * partly in its own colour and mirrors only faintly. Light behind or inside ice, crystal (gloss
 * otherwise), wax (and packed snow) and anything thin (leaves, cloth, caps, spirits) glows through
 * them. Wax and thin things mirror nothing.
 *
 * A fraction is wear, 0 to 0.4: `brushed` and `worn` are metal, `satin` is gloss (rubbed stone,
 * oiled leather, varnish). The rougher, the wider and fainter the glint and the less it mirrors;
 * rain smooths it again.
 */
export const FINISH = { metal: 1, brushed: 1.2, worn: 1.4, ice: 2, gloss: 3, satin: 3.4, crystal: 4, wax: 5, thin: 6 } as const;

export interface RigPointLight {
  x: number; y: number; z: number;
  /** Light colour, 0..1 per channel. */
  r: number; g: number; b: number;
  /** Peak multiplier at the light's centre. */
  intensity: number;
  /** Falloff range in world units (matches the old `lightAt` radii). */
  range: number;
  /**
   * GPU only: shadow strength, 0..1. When no light in a rig sets it, the first
   * light casts at full strength; otherwise only lights above 0 cast.
   */
  shadow?: number;
  /** GPU only: nothing within this horizontal distance under the light casts (a held torch's own bearer). */
  shadowHole?: number;
  /** GPU only: strength of this light's volumetric shaft, 0..1 (default 1). */
  shaft?: number;
}

export interface LightRig {
  ambientR: number; ambientG: number; ambientB: number;
  /** Optional downward/ground hemisphere bounce (blended with sky ambient by surface normal Z). */
  groundR?: number; groundG?: number; groundB?: number;
  /** Normalised direction TO the sun. */
  sunDirX: number; sunDirY: number; sunDirZ: number;
  sunR: number; sunG: number; sunB: number;
  /** Optional opposing directional fill light (normalised direction + RGB intensity). */
  fillDirX?: number; fillDirY?: number; fillDirZ?: number;
  fillR?: number; fillG?: number; fillB?: number;
  /** Engine evaluates the first 8; extra entries are ignored. */
  points: RigPointLight[];
}

/** Point-light count tier from cam-space depth (far 0 / mid 4 / near 8). */
function maxPointsTier(z0: number, z1: number, z2: number): number {
  if (z0 > 420 && z1 > 420 && z2 > 420) return 0;
  if (z0 > 300 && z1 > 300 && z2 > 300) return 4;
  return 8;
}

/**
 * One kept triangle for the GPU port path (Phase 2): world-space geometry
 * plus every lighting input the CPU path used, so the shader reproduces the
 * color. Recorded by Framebuffer3D when `record` is set; the keep rules,
 * sway, LOD and culling are exact by construction (only kept tris reach the
 * hooks).
 */
export interface PortTri {
  ax: number; ay: number; az: number;
  bx: number; by: number; bz: number;
  cx: number; cy: number; cz: number;
  /** Base color: tinted, pre-lighting, pre-grade. */
  r: number; g: number; b: number;
  /** Lights rig active for this tri (null = unlit passthrough). */
  lights: LightRig | null;
  /** Precomputed lighting (terrain) or null (run litAt in-shader). */
  pre: { lr: number; lg: number; lb: number; sr: number; sg: number; sb: number } | null;
  emit: number; spec: number; shin: number; sunMul: number;
  maxPoints: number;
  /** Height-mist result (evaluated by the real evalMist at record time). */
  mist: number; mistR: number; mistG: number; mistB: number;
  stipple: boolean;
  /** `FINISH` number; 0 or missing = matte. */
  finish?: number;
  /** World units this tri's object moved since last frame (per-object motion; 0 for the static world). */
  mvx: number; mvy: number; mvz: number;
}

/** Tessellated river cell shared by streaming and resident geometry backends. */
export interface PortRiverCell {
  qx: number; qy: number; step: number;
  ry: number; hw: number;
  br: number; bg: number; bb: number;
}

export type PortTerrainBounds = readonly [minX: number, minY: number, maxX: number, maxY: number];

export interface PortTerrainChunk {
  key: string;
  bounds: PortTerrainBounds;
  /** Stable triangle lists for individual cells, in draw order. */
  blocks: readonly PortTri[][];
  triCount: number;
  records: PortTri[];
}

export interface PortStaticGeometry {
  key: string;
  version: number;
  records: PortTri[];
  /** Optional resident pieces. Identity changes only when that piece changes. */
  chunks?: readonly PortTerrainChunk[];
}

/** Last clearSky call (sky gradient for the port sky pass). */
export interface PortSky {
  topR: number; topG: number; topB: number;
  horR: number; horG: number; horB: number;
  horFrac: number;
  dither: number;
}

/** Bloom halo source captured in `gpuOnly` mode (framebuffer pixel coords). */
export interface GpuBloom {
  x: number; y: number; rad: number;
  r: number; g: number; b: number; v: number;
}

/** Lightweight 2D-in-fb overlay primitive captured in `gpuOnly` mode (screen-space weather). */
export type GpuOverlay =
  | { kind: "line"; x0: number; y0: number; x1: number; y1: number; r: number; g: number; b: number; a: number }
  | { kind: "dot"; x: number; y: number; w: number; r: number; g: number; b: number; a: number }
  | { kind: "ellipse"; x: number; y: number; rx: number; ry: number; r: number; g: number; b: number; a: number };

/** World-space Z-buffered 3D billboard captured in `gpuOnly` mode (fireflies, ground fog wisps). */
export interface GpuBillboard {
  x: number; y: number; z: number;
  rx: number; ry: number;
  r: number; g: number; b: number; a: number;
  glow: number;
}

/** Optional 3D volumetric spotlight cone (e.g. Tideglass rotating lighthouse beam). */
export interface GpuSpotLight {
  x: number; y: number; z: number;
  dx: number; dy: number; dz: number;
  cosHalf: number;
  range: number;
  r: number; g: number; b: number;
}

/** Reusable scratch for per-cell precomputed lighting (avoids per-tri allocation). */
export interface LitRGB {
  lr: number; lg: number; lb: number;
  /** Blinn-Phong sun glint, sun-coloured 0..1. */
  sr: number; sg: number; sb: number;
  /** Summed point-light contribution at this point (reused by light-lit mist). */
  pr?: number; pg?: number; pb?: number;
}

export interface Mesh3D {
  tris: Tri3D[];
  /** Bounding sphere in mesh space (centre on the Z axis), for culling whole meshes. */
  cz: number;
  rad: number;
  /** Half-resolution stand-in, drawn when the mesh is small on screen. */
  lod?: Mesh3D;
  /** Per-vertex wind weights, 3 per tri (slice 18). Absent: sway bends by height². */
  sway?: Float32Array;
}

/** Below this projected radius (framebuffer pixels) a mesh draws its `lod`. */
export const LOD_PX = 11;

export interface Cam3D {
  ex: number; ey: number; ez: number;
  rx: number; ry: number; rz: number;
  ux: number; uy: number; uz: number;
  fx: number; fy: number; fz: number;
  focal: number;
  hw: number;
  hh: number;
  near: number;
  far: number;
  /** Precomputed frustum slopes hw/focal, hh/focal and side-plane normal scales sqrt(1 + a^2). */
  ax: number;
  ay: number;
  sx: number;
  sy: number;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** Deterministic 2D hash for starfields: uniform coverage, mirrored between
 *  the CPU sky painter and the GPU sky shader (exact cells may differ by
 *  float precision, but the density is the same). */
const starHash = (x: number, y: number): number => {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
};
const BAYER4 = new Int8Array([-8, 0, -6, 2, 4, -4, 6, -2, -5, 3, -7, 1, 7, -1, 5, -3]);

/** Module scratch for the per-tri lighting path (written then read immediately; single-threaded). */
const LIT_SCRATCH: LitRGB = { lr: 1, lg: 1, lb: 1, sr: 0, sg: 0, sb: 0, pr: 0, pg: 0, pb: 0 };

const SHADOW_COS = new Float64Array(8);
const SHADOW_SIN = new Float64Array(8);
for (let i = 0; i < 8; i++) {
  const a = (i / 8) * Math.PI * 2;
  SHADOW_COS[i] = Math.cos(a);
  SHADOW_SIN[i] = Math.sin(a);
}
const SHADOW_RX = new Float64Array(8);
const SHADOW_RY = new Float64Array(8);
const G_SX = new Float64Array(9);
const G_SY = new Float64Array(9);
const G_CZ = new Float64Array(9);
const G_Z = new Float64Array(9);
const G_WX = new Float64Array(9);
const G_WY = new Float64Array(9);

// Box vertices use bit 0 for X, bit 1 for Y and bit 2 for Z.
const BOX_TRIANGLES = [4, 5, 7, 4, 7, 6, 0, 1, 5, 0, 5, 4, 3, 2, 6, 3, 6, 7,
  2, 0, 4, 2, 4, 6, 1, 3, 7, 1, 7, 5];

interface PackedMesh {
  len: number;
  /** 9 floats per tri: ax,ay,az, bx,by,bz, cx,cy,cz */
  v: Float32Array;
  /** 4 floats per tri: unit normal nx,ny,nz and plane offset d = n·a (or 0,0,0,0 if degenerate) */
  n: Float32Array;
  /** 3 floats per tri: mesh-space centroid mx,my,mz */
  m: Float32Array;
  /** 3 bytes per tri: r,g,b */
  col: Uint8Array;
}

const PACKED_MESHES = new WeakMap<Mesh3D, PackedMesh>();

function getPackedMesh(mesh: Mesh3D): PackedMesh {
  const tris = mesh.tris;
  const len = tris.length;
  let pm = PACKED_MESHES.get(mesh);
  if (pm && pm.len === len) return pm;
  const v = new Float32Array(len * 9);
  const n = new Float32Array(len * 4);
  const m = new Float32Array(len * 3);
  const col = new Uint8Array(len * 3);
  for (let i = 0; i < len; i++) {
    const t = tris[i];
    const vo = i * 9;
    v[vo] = t.ax; v[vo + 1] = t.ay; v[vo + 2] = t.az;
    v[vo + 3] = t.bx; v[vo + 4] = t.by; v[vo + 5] = t.bz;
    v[vo + 6] = t.cx; v[vo + 7] = t.cy; v[vo + 8] = t.cz;
    const e1x = t.bx - t.ax, e1y = t.by - t.ay, e1z = t.bz - t.az;
    const e2x = t.cx - t.ax, e2y = t.cy - t.ay, e2z = t.cz - t.az;
    let nx = e1y * e2z - e1z * e2y;
    let ny = e1z * e2x - e1x * e2z;
    let nz = e1x * e2y - e1y * e2x;
    const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
    const no = i * 4;
    if (nl > 1e-9) {
      nx /= nl; ny /= nl; nz /= nl;
      n[no] = nx; n[no + 1] = ny; n[no + 2] = nz;
      n[no + 3] = nx * t.ax + ny * t.ay + nz * t.az;
    }
    const mo = i * 3;
    m[mo] = (t.ax + t.bx + t.cx) / 3;
    m[mo + 1] = (t.ay + t.by + t.cy) / 3;
    m[mo + 2] = (t.az + t.bz + t.cz) / 3;
    col[mo] = t.r; col[mo + 1] = t.g; col[mo + 2] = t.b;
  }
  pm = { len, v, n, m, col };
  PACKED_MESHES.set(mesh, pm);
  return pm;
}

/** Build a right-handed look-at camera where +Z is up in world space. */
export function makeCam3D(
  eye: Vec3,
  target: Vec3,
  w: number,
  h: number,
  fovDeg = 54,
  near = 6,
  far = 900,
): Cam3D {
  let fx = target.x - eye.x, fy = target.y - eye.y, fz = target.z - eye.z;
  const fl = Math.hypot(fx, fy, fz) || 1;
  fx /= fl; fy /= fl; fz /= fl;

  // right = normalize(forward x worldUp(0, 0, 1))
  let rx = fy * 1 - fz * 0;
  let ry = fz * 0 - fx * 1;
  let rz = fx * 0 - fy * 0;
  const rl = Math.hypot(rx, ry, rz) || 1;
  rx /= rl; ry /= rl; rz /= rl;

  // up = right x forward
  const ux = ry * fz - rz * fy;
  const uy = rz * fx - rx * fz;
  const uz = rx * fy - ry * fx;

  const hw = w * 0.5, hh = h * 0.5;
  const focal = hh / Math.tan((fovDeg * Math.PI) / 360);
  const ax = hw / focal, ay = hh / focal;
  const sx = Math.sqrt(1 + ax * ax), sy = Math.sqrt(1 + ay * ay);
  return { ex: eye.x, ey: eye.y, ez: eye.z, rx, ry, rz, ux, uy, uz, fx, fy, fz, focal, hw, hh, near, far, ax, ay, sx, sy };
}

/** Transform world point into camera space (X right, Y up, Z forward). */
export function worldToCam(c: Cam3D, wx: number, wy: number, wz: number): Vec3 {
  const dx = wx - c.ex, dy = wy - c.ey, dz = wz - c.ez;
  return {
    x: dx * c.rx + dy * c.ry + dz * c.rz,
    y: dx * c.ux + dy * c.uy + dz * c.uz,
    z: dx * c.fx + dy * c.fy + dz * c.fz,
  };
}

/** Cast a world-space ray from screen pixel (sx, sy) in [0..w, 0..h]. */
export function screenRay(c: Cam3D, sx: number, sy: number): { origin: Vec3; dir: Vec3 } {
  const nx = (sx - c.hw) / c.focal;
  const ny = (c.hh - sy) / c.focal;
  const dx = c.fx + c.rx * nx + c.ux * ny;
  const dy = c.fy + c.ry * nx + c.uy * ny;
  const dz = c.fz + c.rz * nx + c.uz * ny;
  const l = Math.hypot(dx, dy, dz) || 1;
  return { origin: { x: c.ex, y: c.ey, z: c.ez }, dir: { x: dx / l, y: dy / l, z: dz / l } };
}

export interface ScreenPt {
  x: number;
  y: number;
  z: number;
  scale: number;
}

/** Project a world-space point into `[0..outW, 0..outH]` screen coords, or `null` when clipped. */
export function worldToScreen(
  cam: Cam3D,
  wx: number,
  wy: number,
  wz: number,
  outW: number,
  outH: number,
  fbW = cam.hw * 2,
  fbH = cam.hh * 2,
): ScreenPt | null {
  const c = worldToCam(cam, wx, wy, wz);
  if (c.z < cam.near || c.z > cam.far) return null;
  const inv = cam.focal / c.z;
  const fx = cam.hw + c.x * inv;
  const fy = cam.hh - c.y * inv;
  return {
    x: (fx / Math.max(1, fbW)) * outW,
    y: (fy / Math.max(1, fbH)) * outH,
    z: c.z,
    scale: inv,
  };
}

/** March a screen-space tap ray onto a heightfield `heightAt(x, y)` with binary refinement. */
export function raycastHeightfield(
  cam: Cam3D,
  sx: number,
  sy: number,
  outW: number,
  outH: number,
  heightAt: (x: number, y: number) => number,
  opts: { start?: number; maxDist?: number; step?: number; refine?: number } = {},
): { x: number; y: number; z: number } | null {
  const fbW = cam.hw * 2;
  const fbH = cam.hh * 2;
  const rx = (sx / Math.max(1, outW)) * fbW;
  const ry = (sy / Math.max(1, outH)) * fbH;
  const ray = screenRay(cam, rx, ry);
  const step = opts.step ?? 12;
  const maxDist = opts.maxDist ?? 820;
  const refine = opts.refine ?? 5;
  let prevT = opts.start ?? 10;
  for (let t = prevT + step; t <= maxDist; t += step) {
    const px = ray.origin.x + ray.dir.x * t;
    const py = ray.origin.y + ray.dir.y * t;
    const pz = ray.origin.z + ray.dir.z * t;
    const hz = heightAt(px, py);
    if (pz <= hz) {
      let lo = prevT;
      let hi = t;
      for (let k = 0; k < refine; k++) {
        const mid = (lo + hi) * 0.5;
        const mx = ray.origin.x + ray.dir.x * mid;
        const my = ray.origin.y + ray.dir.y * mid;
        const mz = ray.origin.z + ray.dir.z * mid;
        if (mz <= heightAt(mx, my)) hi = mid;
        else lo = mid;
      }
      const hitT = (lo + hi) * 0.5;
      const hx = ray.origin.x + ray.dir.x * hitT;
      const hy = ray.origin.y + ray.dir.y * hitT;
      return { x: hx, y: hy, z: heightAt(hx, hy) };
    }
    prevT = t;
  }
  return null;
}

/**
 * Convert a Cairn `Model` (stacked voxel slices) into a culled, shaded 3D mesh.
 * Visible faces of the same colour that touch on one plane merge into a single
 * rectangle (greedy meshing), so a prop costs tens of triangles, not hundreds.
 */
export function meshFromModel(m: Model, scale = 1.6, zScale = scale, flat = false, closeBottom = false): Mesh3D {
  const W = m.w, D = m.d, H = m.h;
  // Packed 0xRRGGBB + 1 per voxel, 0 = empty.
  const vox = new Int32Array(W * D * H);
  for (let z = 0; z < H; z++) {
    const buf = m.layers[z];
    for (let i = 0; i < W * D; i++) {
      const o = i * 4;
      if (buf[o + 3] >= 128) vox[z * W * D + i] = ((buf[o] << 16) | (buf[o + 1] << 8) | buf[o + 2]) + 1;
    }
  }
  const mesh = meshVoxels(vox, W, D, H, scale, zScale, flat, closeBottom);
  if (mesh.tris.length > 96 && W > 4 && D > 4 && H > 4) {
    const half = halveVoxels(vox, W, D, H);
    const lod = meshVoxels(half.vox, half.w, half.d, half.h, scale * (W / half.w), zScale * (H / half.h), flat, closeBottom);
    // A sparse model can halve to nothing: keep the full mesh then.
    if (lod.tris.length > 0 && lod.tris.length < mesh.tris.length * 0.7) mesh.lod = lod;
  }
  return mesh;
}

function voxelSphere(w: number, d: number, h: number, scale: number, zScale: number) {
  const cz = (h * zScale) / 2;
  return { cz, rad: Math.hypot(w * 0.5 * scale, d * 0.5 * scale, cz) };
}

/** Mesh articulated parts at their original coordinates, without building unused LODs. */
export function meshModelParts(m: Model, count: number, classify: (x: number, y: number, z: number) => number,
                               scale: number, flat: boolean, closeBottom: boolean) {
  const { w, d, h } = m;
  const parts = Array.from({ length: count }, () => ({
    voxels: [] as number[], x0: w, y0: d, z0: h, x1: 0, y1: 0, z1: 0,
  }));
  for (let z = 0; z < h; z++) {
    const layer = m.layers[z];
    for (let y = 0; y < d; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (layer[i + 3] < 128) continue;
      const part = parts[classify(x - 1, y - 1, z)];
      if (!part) continue;
      part.voxels.push(x, y, z, ((layer[i] << 16) | (layer[i + 1] << 8) | layer[i + 2]) + 1);
      part.x0 = Math.min(part.x0, x); part.x1 = Math.max(part.x1, x);
      part.y0 = Math.min(part.y0, y); part.y1 = Math.max(part.y1, y);
      part.z0 = Math.min(part.z0, z); part.z1 = Math.max(part.z1, z);
    }
  }
  const sphere = voxelSphere(w, d, h, scale, scale);
  const meshes: Mesh3D[] = parts.map(({ voxels, x0, y0, z0, x1, y1, z1 }) => {
    if (!voxels.length) return { tris: [], ...sphere };
    const width = x1 - x0 + 1, depth = y1 - y0 + 1, height = z1 - z0 + 1;
    const grid = new Int32Array(width * depth * height);
    for (let i = 0; i < voxels.length; i += 4) {
      const x = voxels[i] - x0, y = voxels[i + 1] - y0, z = voxels[i + 2] - z0;
      grid[(z * depth + y) * width + x] = voxels[i + 3];
    }
    const { tris } = meshVoxels(grid, width, depth, height, scale, scale, flat, closeBottom,
      x0 - w * 0.5, y0 - d * 0.5, z0);
    return { tris, ...sphere };
  });
  return { meshes, ...sphere };
}

/** A single voxel cube of side `size`, centred on the origin, in colour `rgb` (0xRRGGBB). */
export function voxelCube(rgb: number, size: number, flat = true): Tri3D[] {
  return meshVoxels(Int32Array.of(rgb + 1), 1, 1, 1, size, size, flat, true, -0.5, -0.5, -0.5).tris;
}

/**
 * Halve a voxel grid: each 2×2×2 block becomes one voxel when at least half of
 * it is solid, coloured by its most common colour.
 */
function halveVoxels(vox: Int32Array, W: number, D: number, H: number): { vox: Int32Array; w: number; d: number; h: number } {
  const w = Math.ceil(W / 2), d = Math.ceil(D / 2), h = Math.ceil(H / 2);
  const out = new Int32Array(w * d * h);
  const keys: number[] = [], counts: number[] = [];
  for (let z = 0; z < h; z++) for (let y = 0; y < d; y++) for (let x = 0; x < w; x++) {
    keys.length = counts.length = 0;
    let solid = 0;
    for (let k = 0; k < 8; k++) {
      const X = x * 2 + (k & 1), Y = y * 2 + ((k >> 1) & 1), Z = z * 2 + (k >> 2);
      if (X >= W || Y >= D || Z >= H) continue;
      const v = vox[(Z * D + Y) * W + X];
      if (!v) continue;
      solid++;
      const i = keys.indexOf(v);
      if (i < 0) { keys.push(v); counts.push(1); } else counts[i]++;
    }
    if (solid < 4) continue;
    let best = 0;
    for (let i = 1; i < keys.length; i++) if (counts[i] > counts[best]) best = i;
    out[(z * d + y) * w + x] = keys[best];
  }
  return { vox: out, w, d, h };
}

function meshVoxels(vox: Int32Array, W: number, D: number, H: number, scale: number, zScale: number, flat: boolean, closeBottom: boolean,
                    ox = -W * 0.5, oy = -D * 0.5, oz = 0): Mesh3D {
  const tris: Tri3D[] = [];
  const at = (x: number, y: number, z: number): number =>
    x < 0 || y < 0 || z < 0 || x >= W || y >= D || z >= H ? 0 : vox[(z * D + y) * W + x];

  const X = (x: number) => (x + ox) * scale, Y = (y: number) => (y + oy) * scale, Z = (z: number) => (z + oz) * zScale;
  const emit = (p: number[], key: number, shade: number) => {
    const c = key - 1;
    const r = clamp(Math.round(((c >> 16) & 255) * shade), 0, 255);
    const g = clamp(Math.round(((c >> 8) & 255) * shade), 0, 255);
    const b = clamp(Math.round((c & 255) * shade), 0, 255);
    tris.push({ ax: p[0], ay: p[1], az: p[2], bx: p[3], by: p[4], bz: p[5], cx: p[6], cy: p[7], cz: p[8], r, g, b });
    tris.push({ ax: p[0], ay: p[1], az: p[2], bx: p[6], by: p[7], bz: p[8], cx: p[9], cy: p[10], cz: p[11], r, g, b });
  };

  /**
   * One face direction: for each slice, mask the visible faces by colour, then
   * cover the mask with rectangles. `corners(slice, u0, u1, v0, v1)` returns
   * the quad in the same winding the single-voxel face used.
   */
  const sweep = (
    slices: number, nu: number, nv: number,
    face: (s: number, u: number, v: number) => number,
    corners: (s: number, u0: number, u1: number, v0: number, v1: number) => number[],
    shade: number,
  ) => {
    const mask = new Int32Array(nu * nv);
    for (let sl = 0; sl < slices; sl++) {
      for (let v = 0; v < nv; v++) for (let u = 0; u < nu; u++) mask[v * nu + u] = face(sl, u, v);
      for (let v = 0; v < nv; v++) {
        for (let u = 0; u < nu;) {
          const key = mask[v * nu + u];
          if (!key) { u++; continue; }
          let du = 1;
          while (u + du < nu && mask[v * nu + u + du] === key) du++;
          let dv = 1;
          grow: while (v + dv < nv) {
            for (let k = 0; k < du; k++) if (mask[(v + dv) * nu + u + k] !== key) break grow;
            dv++;
          }
          for (let j = 0; j < dv; j++) mask.fill(0, (v + j) * nu + u, (v + j) * nu + u + du);
          emit(corners(sl, u, u + du, v, v + dv), key, shade);
          u += du;
        }
      }
    }
  };

  const vis = (x: number, y: number, z: number, nx: number, ny: number, nz: number): number => {
    const k = at(x, y, z);
    return k && !at(x + nx, y + ny, z + nz) ? k : 0;
  };
  // +Z top (u = x, v = y)
  const top = flat ? 1 : 1.06, north = flat ? 1 : 0.92, south = flat ? 1 : 0.72, west = flat ? 1 : 0.84, east = flat ? 1 : 0.78;
  // +Z top (u = x, v = y)
  sweep(H, W, D, (z, x, y) => vis(x, y, z, 0, 0, 1),
    (z, x0, x1, y0, y1) => [X(x0), Y(y0), Z(z + 1), X(x1), Y(y0), Z(z + 1), X(x1), Y(y1), Z(z + 1), X(x0), Y(y1), Z(z + 1)], top);
  // Articulated parts can rotate up and expose their underside.
  if (closeBottom) sweep(H, W, D, (z, x, y) => vis(x, y, z, 0, 0, -1),
    (z, x0, x1, y0, y1) => [X(x1), Y(y0), Z(z), X(x0), Y(y0), Z(z), X(x0), Y(y1), Z(z), X(x1), Y(y1), Z(z)], flat ? 1 : 0.64);
  // -Y north (u = x, v = z)
  sweep(D, W, H, (y, x, z) => vis(x, y, z, 0, -1, 0),
    (y, x0, x1, z0, z1) => [X(x0), Y(y), Z(z0), X(x1), Y(y), Z(z0), X(x1), Y(y), Z(z1), X(x0), Y(y), Z(z1)], north);
  // +Y south
  sweep(D, W, H, (y, x, z) => vis(x, y, z, 0, 1, 0),
    (y, x0, x1, z0, z1) => [X(x1), Y(y + 1), Z(z0), X(x0), Y(y + 1), Z(z0), X(x0), Y(y + 1), Z(z1), X(x1), Y(y + 1), Z(z1)], south);
  // -X west (u = y, v = z)
  sweep(W, D, H, (x, y, z) => vis(x, y, z, -1, 0, 0),
    (x, y0, y1, z0, z1) => [X(x), Y(y1), Z(z0), X(x), Y(y0), Z(z0), X(x), Y(y0), Z(z1), X(x), Y(y1), Z(z1)], west);
  // +X east
  sweep(W, D, H, (x, y, z) => vis(x, y, z, 1, 0, 0),
    (x, y0, y1, z0, z1) => [X(x + 1), Y(y0), Z(z0), X(x + 1), Y(y1), Z(z0), X(x + 1), Y(y1), Z(z1), X(x + 1), Y(y0), Z(z1)], east);

  return { tris, ...voxelSphere(W, D, H, scale, zScale) };
}

/**
 * Render size for a 3D view shown at `w × h` game pixels: the same aspect,
 * scaled to about `budget` pixels so cost doesn't depend on the screen's
 * shape (a tall folded phone and a wide unfolded Duo cost the same).
 */
export function fbSizeFor(w: number, h: number, budget = 48_000): { w: number; h: number } {
  const k = Math.min(1, Math.sqrt(budget / Math.max(1, w * h)));
  return { w: Math.max(96, Math.round(w * k)), h: Math.max(72, Math.round(h * k)) };
}

/** Reuse `prev` when the budgeted framebuffer dimensions match, otherwise allocate a fresh one. */
export function ensureFB(prev: Framebuffer3D | null, w: number, h: number, budget = 48_000): Framebuffer3D {
  const size = fbSizeFor(w, h, budget);
  if (prev && prev.w === size.w && prev.h === size.h) return prev;
  const fb = new Framebuffer3D(size.w, size.h);
  if (prev?.glow) fb.enableGlow(true);
  if (prev) {
    fb.dither = prev.dither;
    fb.gpuOnly = prev.gpuOnly;
    fb.shaderCutaway = prev.shaderCutaway;
    fb.customBackdrop = prev.customBackdrop;
  }
  return fb;
}

interface ClipV {
  x: number; y: number; z: number;
}

/**
 * Glow byte for one lit tri: overflow past 275 on the brightest channel (×1.5)
 * plus emissive strength scaled by the base colour's peak. 0..255.
 */
export function glowOf(r: number, g: number, b: number, lr: number, lg: number, lb: number, emit: number, floor = 275): number {
  // Small overshoots (sunlit slopes nudging white) do not bloom; real hot spots do.
  const over = Math.max(lr, lg, lb) - floor;
  const v = (over > 0 ? over * 1.5 : 0) + (emit > 0 ? emit * Math.max(r, g, b) : 0);
  return v >= 255 ? 255 : v <= 0 ? 0 : Math.round(v);
}

/** Software 3D framebuffer with Z-buffer and sky/fog gradient. */
/**
 * One reused 3×4 transform for `drawResidentMesh`, which copies it straight away. A fresh array per
 * mesh was ~200 allocations a frame on the phone's interpreter.
 */
const RESIDENT_TRANSFORM = new Float32Array(12);
function residentTransform(c: number, s: number, scale: number, tx: number, ty: number, tz: number, m = RESIDENT_TRANSFORM): Float32Array {
  m[0] = c * scale; m[1] = -s * scale; m[2] = 0; m[3] = tx;
  m[4] = s * scale; m[5] = c * scale; m[6] = 0; m[7] = ty;
  m[8] = 0; m[9] = 0; m[10] = scale; m[11] = tz;
  return m;
}

/** A mesh that stays where it stands, with its placement worked out once (see `drawPlaced`). */
export interface PlacedMesh {
  readonly mesh: Mesh3D;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Height of the middle of the placed mesh. */
  readonly cz: number;
  readonly yaw: number;
  readonly scale: number;
  readonly transform: Float32Array;
}

export function placeMesh(mesh: Mesh3D, x: number, y: number, z: number, yaw: number, scale: number): PlacedMesh {
  return {
    mesh, x, y, z, cz: z + mesh.cz * scale, yaw, scale,
    transform: residentTransform(Math.cos(yaw), Math.sin(yaw), scale, x, y, z, new Float32Array(12)),
  };
}

export class Framebuffer3D {
  readonly w: number;
  readonly h: number;
  readonly rgba: Uint8Array;
  readonly buf32: Uint32Array;
  readonly zbuf: Float32Array;
  fogR = 135;
  fogG = 195;
  fogB = 225;
  fogStart = 280;
  fogEnd = 760;
  /** While set, triangles cover every other pixel: for things that would otherwise hide the player. */
  stipple = false;
  /** Forward light rig (slice 5). Null = legacy path: vertex colours pass through untouched. */
  lights: LightRig | null = null;
  /**
   * Attached profiler (bench `arcade:stress`, harness `&prof=1`). Null in
   * production: every hook site is a single branch when this is unset.
   */
  prof: Profiler | null = null;

  /**
   * Glow buffer (slice 13): one byte per pixel holding how far the lit colour
   * overflowed 255 plus emissive strength, the LDR stand-in for an HDR target.
   * Null until `enableGlow(true)`; only written on the rig path. Opaque tris
   * with no glow write 0, so occluders hide glow behind them.
   */
  glow: Uint8Array | null = null;
  /** Glow of the tri being rasterised (set by drawTri, read by rasterCamTri). */
  private triGlow = 0;
  /**
   * Glow written by unlit (rig-bypassing) tris: emissive paint such as wisps
   * and magic bolts. Callers set it around the draw and reset it to 0.
   */
  glowPaint = 0;
  /** `FINISH` number for loose triangles drawn while set (GPU only); 0 = matte. Meshes carry their own. */
  finishPaint = 0;
  /** Identifies flame geometry separately from other glow paint during native capture. */
  flamePaint = false;
  /**
   * World units the tris being drawn moved since last frame, for the GPU's
   * per-object motion vectors. Set with `beginMotion` around a mover's draw and
   * cleared with `endMotion`; everything else draws with no motion of its own.
   */
  motionX = 0;
  motionY = 0;
  motionZ = 0;
  private motionFrame = 0;
  private readonly motionPrev = new WeakMap<object, { x: number; y: number; z: number; frame: number; mx: number; my: number; mz: number }>();
  /**
   * Per-tri colour grade (slice 14): 768-byte table, R curve then G then B,
   * applied after fog with `gradeSat` saturation. Tris are flat-coloured, so
   * grading per tri equals grading per pixel at a fraction of the cost.
   * Null = no grade. Also grades the clearSky gradient.
   */
  gradeLUT: Uint8Array | null = null;
  /** Lit value a channel must pass before overflow glows (raise it for bright scenes like snow). */
  glowFloor = 275;
  gradeSat = 1;
  /**
   * Height mist (slice 14/29): tris whose average world z sits below `top` mix
   * toward the mist colour, fading in over `near` camera units. Optional wind
   * & patch params modulate density in drifting waves; `lightGain` warms mist
   * using nearby rig point lights.
   */
  mist: {
    r: number; g: number; b: number;
    amount: number; top: number; depth: number; near: number;
    windX?: number; windY?: number; patch?: number; lightGain?: number;
    /** GPU volumetrics: daytime haze, fog thickness, sun shafts and the glow round lights (see `PortMistUniforms`). */
    haze?: number; density?: number; shafts?: number; glow?: number;
    /**
     * GPU volumetrics: the fog's own amount and top, where a game wants the
     * volumetric layer to differ from the per-surface mist (default: the same).
     */
    volAmount?: number; volTop?: number;
    clearings?: readonly { x: number; y: number; r: number; strength: number }[];
  } | null = null;
  private triMist = 0;
  private triMistR = 0;
  private triMistG = 0;
  private triMistB = 0;
  /**
   * Wind & wake sway for the next `drawMesh` calls (slices 16 & 37): world-space offset at
   * mesh height `swayH`, scaled by `mesh.sway` or (height / swayH)², so roots stay planted
   * and crowns bend or flatten. Callers set it around flora draws and reset to 0.
   */
  swayX = 0;
  swayY = 0;
  swayZ = 0;
  swayH = 1;
  /** True once any non-zero glow was written since the last clear (lets post skip the scan). */
  glowDirty = false;
  /** 4×4 ordered Bayer dither amplitude in `clearSky` (0 = off, 1 = standard). */
  dither = 0;
  /**
   * GPU port record mode (Phase 2): when set, every kept triangle is pushed
   * here (world space + lighting inputs) AND rasterized normally, so one run
   * yields both the CPU reference image and the GPU soup. Null = off.
   */
  record: PortTri[] | null = null;
  /** Reusable backing pools for `gpuOnly` recording (zero per-frame PortTri/LitRGB allocations). */
  private readonly gpuRecordArr: PortTri[] = [];
  private readonly recordPool: PortTri[] = [];
  private readonly prePool: LitRGB[] = [];
  /** Last clearSky args while recording (sky pass inputs). */
  recordSky: PortSky | null = null;
  /** Last camera seen while recording (for GPU projection without changing blitFB). */
  recordCam: Cam3D | null = null;
  /**
   * GPU-only mode (Phase 3): skip CPU lighting (except mist lightGain) and
   * CPU rasterization, recording kept tris for the GPU PortRenderer instead.
   */
  gpuOnly = false;
  /**
   * True while a GPU shader (Metal's ray-traced camera cutaway) cuts overhead geometry itself. Default false:
   * `gpuOnly` alone only means GPU rendering, and on devices without ray tracing the draw code must omit
   * bridge decks and overhead props itself so they don't hide the hero.
   */
  shaderCutaway = false;
  /** Cave deck clearance requested by the shared renderer for the current native frame. */
  overheadDeckCutaway = false;
  /**
   * When true alongside `gpuOnly`, `clearSky` still paints the CPU sky into
   * `buf32` so pre-3D pixel backdrops (starfields, mountain ridges, planets)
   * can draw onto it and composite behind a transparent WebGL 3D pass.
   */
  customBackdrop = false;
  /** Captured post-processing settings when `PostFx.apply` skips CPU pixels in `gpuOnly` mode. */
  gpuAcoustics: { probe: AcousticProbe; accept: (probe: AcousticProbe, reflection: AcousticReflection | undefined) => void } | null = null;
  gpuPost: { bloom: number; vignette: number; grain: number; seed: number } | null = null;
  /** Bloom halo sources captured during a `gpuOnly` frame. */
  gpuBlooms: GpuBloom[] = [];
  /** Weather streaks captured during a `gpuOnly` frame. */
  gpuOverlays: GpuOverlay[] = [];
  /** World-space Z-buffered 3D billboards (fireflies, ground fog wisps) captured during a `gpuOnly` frame. */
  gpuBillboards: GpuBillboard[] = [];
  /** Packed GPU-instanced grass buffer (6 floats per tuft: x, y, z, scale, yaw, kind), uploaded only when `gpuGrassVersion` changes. */
  gpuGrass: Float32Array | null = null;
  gpuGrassCount = 0;
  gpuGrassBalancedCount = 0;
  gpuGrassVersion = 0;
  gpuGrassWind = 0;
  /** Where tall grass is trampled down so the hero stays in view: world x, y and radius (null = nowhere). */
  gpuGrassFocus: [number, number, number] | null = null;
  /** World-space focus XY, start of scale fade, and zero-scale radius. */
  gpuGrassLod: [number, number, number, number] = [0, 0, 0, 0];
  /**
   * GPU composite foam on water where it meets banks and objects (0 = off). A
   * game that sets it should leave its own per-tri foam out on the GPU path.
   */
  waterFoam = 0;
  /** Ripple frequency on water and puddles (1 = outdoors). Closer cameras, as in the cave, want finer ripples. */
  waterScale = 1;
  /** Optional static GPU VBO chunk (re-baked/uploaded only when `version` changes, drawn before dynamic stream). */
  gpuStatic: PortStaticGeometry | null = null;
  /** Little Fire terrain material marks: x, y, radius, darkness. */
  readonly gpuScorches = new Float32Array(12 * 4);
  gpuScorchCount = 0;
  gpuLandWetness: { amount: number; level: number; rain: number; puddles: Uint8Array; side: number; extent: number } | null = null;
  /** Optional backend that draws its own resident river geometry. */
  drawResidentRiver?: (version: number, cells: readonly PortRiverCell[]) => void;
  /** Let a backend prepare a cell's upload data when terrain is generated ahead of view. */
  prepareTerrainBlock?: (triangles: PortTri[], lit: boolean) => void;
  terrainBackground?: import("../little-fire/passes/terrain-work").TerrainBackground;
  /** Optional GPU backend that consumes dynamic triangles without the WebGL record format. */
  captureGpuTriangle?: (ax: number, ay: number, az: number, bx: number, by: number, bz: number,
                        cx: number, cy: number, cz: number, r: number, g: number, b: number,
                        emit: number, sunMul: number, lit: boolean) => void;
  /** The same for a flat four-cornered face, drawn as a-b-c and a-c-d: a box is all of these. */
  captureGpuQuad?: (ax: number, ay: number, az: number, bx: number, by: number, bz: number,
                    cx: number, cy: number, cz: number, dx: number, dy: number, dz: number,
                    r: number, g: number, b: number, emit: number, lit: boolean) => void;
  /** Optional backend accepting a mesh-space to world-space affine matrix (three rows of four). */
  drawResidentMesh?: (mesh: Mesh3D, transform: ArrayLike<number>, tint: number,
                      emit: number | undefined, sunMul: number, lit: boolean,
                      swayX?: number, swayY?: number, swayZ?: number, swayWeightScale?: number,
                      spec?: number, shin?: number) => boolean;
  /** Optional 3D volumetric spotlight cone (cleared each frame on `clear`). */
  gpuSpot: GpuSpotLight | null = null;
  /**
   * Depth of field for close-up shots, set by the game each frame: what lies
   * beyond `dist` (view distance, world units) softens, `amount` 0 to 1. GPU only.
   */
  focus: { dist: number; amount: number } | null = null;
  /** GPU only, set by the game: cloud cover in the enhanced sky and its reflections, 0 clear (default) to 1 overcast. */
  skyClouds = 0;
  /** Rainbow strength 0..1 (Little Fire, after rain), drawn by the GPU skies. */
  skyRainbow = 0;
  /** Northern lights, 0..1 (the native renderer draws them). */
  skyAurora = 0;
  /** Heat shimmer columns: up to 4 × (base u, base v, height, strength) in screen 0..1, y down. */
  heatHaze: Float32Array | null = null;
  /** GPU only, set by the game: multiplies the GI bounce light (1 = the engine's default). */
  giGain = 1;
  /** GPU only, set by the game: a wide, soft bloom halo on top of the tight one (0 = off). */
  bloomWide = 0;
  /**
   * Set by the GPU backend after a frame that ran real shadow maps
   * (sun/moon and/or point-light atlas). Games read the *previous* frame's
   * value to skip their fake blob shadows when real ones are on.
   */
  shadowActive = false;
  /** Point lights the GPU backend can shadow this frame; games budget `RigPointLight.shadow` to it. */
  shadowSlots = 1;
  /**
   * `gpuOnly`: world positions (9 floats each) of lit triangles the camera
   * doesn't draw (facing away or off screen). The GPU draws them into the
   * shadow maps only, so shadows come from whole objects.
   */
  casterPos = new Float32Array(9 * 1024);
  casterCount = 0;

  /** Pack an RGB colour, through the grade when one is set. */
  private grade(r: number, g: number, b: number): number {
    const lut = this.gradeLUT;
    if (lut) {
      const sat = this.gradeSat;
      if (sat !== 1) {
        const l = r * 0.299 + g * 0.587 + b * 0.114;
        r = l + (r - l) * sat; g = l + (g - l) * sat; b = l + (b - l) * sat;
      }
      const stride = lut.length === 1536 ? 512 : 256;
      const lim = stride - 1;
      r = lut[r <= 0 ? 0 : r >= lim ? lim : r | 0];
      g = lut[stride + (g <= 0 ? 0 : g >= lim ? lim : g | 0)];
      b = lut[stride * 2 + (b <= 0 ? 0 : b >= lim ? lim : b | 0)];
    }
    return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
  }

  /**
   * Push a kept tri to the record log (record-and-render: the CPU image is
   * unaffected). Call sites sit after the keep rules, so only kept tris are
   * logged; `pre` is copied because callers reuse their objects.
   */
  private capture(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    r: number, g: number, b: number,
    lights: LightRig | null,
    pre: LitRGB | null,
    emit: number, spec: number, shin: number, sunMul: number,
    maxPoints: number,
    stipple: boolean,
  ): void {
    const rec = this.record;
    if (!rec) return;
    // In live GPU mode, forward CPU `glowPaint` (magic bolts, ribbons, embers,
    // torches, shrine crystals, voxel bursts) to the GPU emissive channel so
    // they bloom, skip AO darkening, and bounce light in SSGI/SSR.
    // Keep `gpuOnly === false` untouched so the CPU parity oracle stays exact.
    if (this.gpuOnly && rec === this.gpuRecordArr) {
      const effEmit = emit === 0 && this.glowPaint > 0 ? this.glowPaint / 255 : emit;
      if (this.captureGpuTriangle) {
        this.captureGpuTriangle(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, effEmit, sunMul, lights !== null);
        return;
      }
      const idx = rec.length;
      let preCopy: LitRGB | null = null;
      if (pre) {
        let p = this.prePool[idx];
        if (!p) {
          p = { lr: pre.lr, lg: pre.lg, lb: pre.lb, sr: pre.sr, sg: pre.sg, sb: pre.sb };
          this.prePool[idx] = p;
        } else {
          p.lr = pre.lr; p.lg = pre.lg; p.lb = pre.lb;
          p.sr = pre.sr; p.sg = pre.sg; p.sb = pre.sb;
        }
        preCopy = p;
      }
      let t = this.recordPool[idx];
      if (!t) {
        t = {
          ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, lights,
          pre: preCopy, emit: effEmit, spec, shin, sunMul, maxPoints,
          mist: this.triMist, mistR: this.triMistR, mistG: this.triMistG, mistB: this.triMistB,
          stipple, finish: 0, mvx: 0, mvy: 0, mvz: 0,
        };
        this.recordPool[idx] = t;
      } else {
        t.ax = ax; t.ay = ay; t.az = az;
        t.bx = bx; t.by = by; t.bz = bz;
        t.cx = cx; t.cy = cy; t.cz = cz;
        t.r = r; t.g = g; t.b = b;
        t.lights = lights; t.pre = preCopy;
        t.emit = effEmit; t.spec = spec; t.shin = shin; t.sunMul = sunMul; t.maxPoints = maxPoints;
        t.mist = this.triMist; t.mistR = this.triMistR; t.mistG = this.triMistG; t.mistB = this.triMistB;
        t.stipple = stipple;
      }
      t.finish = this.finishPaint;
      t.mvx = this.motionX; t.mvy = this.motionY; t.mvz = this.motionZ;
      rec.push(t);
      return;
    }
    const effEmit = this.gpuOnly && emit === 0 && this.glowPaint > 0 ? this.glowPaint / 255 : emit;
    rec.push({
      ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, lights,
      pre: pre ? { lr: pre.lr, lg: pre.lg, lb: pre.lb, sr: pre.sr, sg: pre.sg, sb: pre.sb } : null,
      emit: effEmit, spec, shin, sunMul, maxPoints,
      mist: this.triMist, mistR: this.triMistR, mistG: this.triMistG, mistB: this.triMistB,
      stipple, mvx: this.motionX, mvy: this.motionY, mvz: this.motionZ,
    });
  }

  /**
   * Start drawing a mover: `key` is any object that stays the same from frame
   * to frame (the hero, a foe), and x, y, z where it is drawn now. Its motion
   * is how far it moved since it was drawn last frame; a mover that wasn't
   * drawn last frame, or jumped further than a stride, has none.
   */
  beginMotion(key: object, x: number, y: number, z: number): void {
    let m = this.motionPrev.get(key);
    if (!m) {
      m = { x, y, z, frame: this.motionFrame, mx: 0, my: 0, mz: 0 };
      this.motionPrev.set(key, m);
    } else if (m.frame !== this.motionFrame) {
      // First draw this frame: motion from where it was drawn last frame.
      const dx = x - m.x, dy = y - m.y, dz = z - m.z;
      const keep = m.frame === this.motionFrame - 1 && dx * dx + dy * dy + dz * dz <= 24 * 24;
      m.mx = keep ? dx : 0; m.my = keep ? dy : 0; m.mz = keep ? dz : 0;
      m.x = x; m.y = y; m.z = z; m.frame = this.motionFrame;
    }
    // A second draw in the same frame (another pass) keeps the first motion.
    this.motionX = m.mx; this.motionY = m.my; this.motionZ = m.mz;
  }

  /** Stop tagging tris with a mover's motion. */
  endMotion(): void {
    this.motionX = this.motionY = this.motionZ = 0;
  }

  /** Whether triangles culled from this frame's view should still cast shadows. */
  private get casting(): boolean {
    return this.gpuOnly && this.lights !== null && this.record === this.gpuRecordArr;
  }

  /** Record a shadow-only triangle (see `casterPos`). Check `casting` first. */
  private cast(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ): void {
    const o = this.casterCount * 9;
    if (o === this.casterPos.length) {
      const grown = new Float32Array(o * 2);
      grown.set(this.casterPos);
      this.casterPos = grown;
    }
    const p = this.casterPos;
    p[o] = ax; p[o + 1] = ay; p[o + 2] = az;
    p[o + 3] = bx; p[o + 4] = by; p[o + 5] = bz;
    p[o + 6] = cx; p[o + 7] = cy; p[o + 8] = cz;
    this.casterCount++;
  }

  enableGlow(on: boolean): void {
    if (!on) this.glow = null;
    else if (!this.glow) this.glow = new Uint8Array(this.w * this.h);
  }

  /**
   * Max-blend a soft radial glow disc into the glow buffer at framebuffer
   * pixel (cx, cy). For glow sources painted in 2D after the blit (fire cores).
   * Ignores depth: callers only splat sources they already decided are visible.
   */
  splatGlow(cx: number, cy: number, rad: number, v: number): void {
    if (this.gpuOnly) {
      if (rad > 0 && v > 0) this.gpuBlooms.push({ x: cx, y: cy, rad, r: 255, g: 210, b: 140, v: Math.min(1, v / 255) });
      return;
    }
    const glow = this.glow;
    if (!glow || rad <= 0 || v <= 0) return;
    const w = this.w, h = this.h;
    const x0 = Math.max(0, Math.floor(cx - rad)), x1 = Math.min(w - 1, Math.ceil(cx + rad));
    const y0 = Math.max(0, Math.floor(cy - rad)), y1 = Math.min(h - 1, Math.ceil(cy + rad));
    const ir2 = 1 / (rad * rad);
    this.glowDirty = true;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        const f = 1 - (dx * dx + dy * dy) * ir2;
        if (f <= 0) continue;
        const g = Math.round(v * f * f);
        const idx = y * w + x;
        if (g > glow[idx]) glow[idx] = g > 255 ? 255 : g;
      }
    }
  }

  /** Precomputed point light range² and 1/range for the active light rig. */
  private readonly ptR2 = new Float64Array(8);
  private readonly ptInvR = new Float64Array(8);

  /** Install or clear the forward light rig. Only the first 8 point lights are evaluated. */
  setLights(rig: LightRig | null): void {
    this.lights = rig;
    if (rig) {
      const pts = rig.points;
      const n = pts.length < 8 ? pts.length : 8;
      for (let i = 0; i < n; i++) {
        const range = pts[i].range;
        this.ptR2[i] = range * range;
        this.ptInvR[i] = range > 0 ? 1 / range : 0;
      }
    }
  }

  constructor(w: number, h: number) {
    this.w = Math.max(1, w | 0);
    this.h = Math.max(1, h | 0);
    this.rgba = new Uint8Array(this.w * this.h * 4);
    this.buf32 = new Uint32Array(this.rgba.buffer);
    this.zbuf = new Float32Array(this.w * this.h);
  }

  /** Fill sky-to-horizon vertical gradient and reset 1/Z depth buffer. */
  clearSky(topR: number, topG: number, topB: number, horR: number, horG: number, horB: number, horFrac = 0.45): void {
    this.motionFrame++;
    this.motionX = this.motionY = this.motionZ = 0;
    if (this.gpuOnly) {
      this.gpuRecordArr.length = 0;
      this.casterCount = 0;
      this.record = this.gpuRecordArr;
      this.recordSky = { topR, topG, topB, horR, horG, horB, horFrac, dither: this.dither };
      this.recordCam = null;
      this.gpuPost = null;
      this.gpuAcoustics = null;
      this.gpuBlooms.length = 0;
      this.gpuOverlays.length = 0;
      this.gpuBillboards.length = 0;
      this.gpuStatic = null;
      this.gpuScorchCount = 0;
      this.gpuLandWetness = null;
      this.gpuSpot = null;
      this.glowDirty = false;
      if (!this.customBackdrop) return;
    }
    this.zbuf.fill(0);
    if (this.glow) this.glow.fill(0);
    this.glowDirty = false;
    if (this.record) {
      this.recordSky = { topR, topG, topB, horR, horG, horB, horFrac, dither: this.dither };
    }
    const w = this.w, h = this.h;
    const horY = Math.max(1, Math.round(h * horFrac));
    const dither = this.dither * 0.5;
    for (let y = 0; y < h; y++) {
      const t = clamp(y / horY, 0, 1);
      const r = Math.round(topR + (horR - topR) * t);
      const g = Math.round(topG + (horG - topG) * t);
      const b = Math.round(topB + (horB - topB) * t);
      const row = y * w;
      if (dither > 0 && y < horY) {
        const bo = (y & 3) << 2;
        const o0 = BAYER4[bo] * dither, o1 = BAYER4[bo + 1] * dither, o2 = BAYER4[bo + 2] * dither, o3 = BAYER4[bo + 3] * dither;
        const p0 = this.grade(clamp(Math.round(r + o0), 0, 255), clamp(Math.round(g + o0), 0, 255), clamp(Math.round(b + o0), 0, 255));
        const p1 = this.grade(clamp(Math.round(r + o1), 0, 255), clamp(Math.round(g + o1), 0, 255), clamp(Math.round(b + o1), 0, 255));
        const p2 = this.grade(clamp(Math.round(r + o2), 0, 255), clamp(Math.round(g + o2), 0, 255), clamp(Math.round(b + o2), 0, 255));
        const p3 = this.grade(clamp(Math.round(r + o3), 0, 255), clamp(Math.round(g + o3), 0, 255), clamp(Math.round(b + o3), 0, 255));
        let x = 0;
        for (; x + 3 < w; x += 4) {
          this.buf32[row + x] = p0;
          this.buf32[row + x + 1] = p1;
          this.buf32[row + x + 2] = p2;
          this.buf32[row + x + 3] = p3;
        }
        if (x < w) this.buf32[row + x] = p0;
        if (x + 1 < w) this.buf32[row + x + 1] = p1;
        if (x + 2 < w) this.buf32[row + x + 2] = p2;
      } else {
        const packed = this.grade(r, g, b);
        this.buf32.fill(packed, row, row + w);
      }
    }
  }

  /**
   * Sun/moon disc, halo and night stars painted into the cleared sky, driven
   * by the same light rig as the GPU enhanced sky: a single bright body that
   * is the sun by day and the moon by night (see `rigSun`'s handoff). Call
   * right after `clearSky`, before any geometry. No-op on the GPU path (the
   * sky shader computes the same bodies from its sun uniforms).
   */
  paintSkyBodies(
    cam: Cam3D,
    o: {
      dirX: number;
      dirY: number;
      dirZ: number;
      /** Light colour in 0..1 (same space as the GPU uSunCol). */
      r: number;
      g: number;
      b: number;
      /** 0 by day, 1 in deep night: gates the stars and moon palette. */
      darkness: number;
      /** Seconds, for star twinkle. */
      time: number;
      /** Sky gradient horizon fraction (mirrors the clearSky call). */
      horFrac: number;
    },
  ): void {
    if (this.gpuOnly) return;
    const luma = o.r * 0.299 + o.g * 0.587 + o.b * 0.114;
    const moonK = clamp((0.3 - luma) / 0.2, 0, 1);
    const cosR = moonK > 0.5 ? 0.99896 : 0.99939;
    const w = this.w, h = this.h;
    const horY = Math.max(1, Math.round(h * o.horFrac));
    const sr = o.r * 255, sg = o.g * 255, sb = o.b * 255;
    for (let y = 0; y < h; y++) {
      const ny = (h * 0.5 - (y + 0.5)) / cam.focal;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const nx = (x + 0.5 - w * 0.5) / cam.focal;
        // Camera basis (world-space): ray = fwd + right*nx + up*ny.
        const wx = cam.fx + cam.rx * nx + cam.ux * ny;
        const wy = cam.fy + cam.ry * nx + cam.uy * ny;
        const wz = cam.fz + cam.rz * nx + cam.uz * ny;
        const wl = Math.hypot(wx, wy, wz) || 1;
        const sd = (wx * o.dirX + wy * o.dirY + wz * o.dirZ) / wl;
        const i = row + x;
        const p = this.buf32[i];
        let r = p & 255, g = (p >> 8) & 255, b = (p >> 16) & 255;
        // Bright-body disc with a soft limb and cratered maria on the moon.
        if (sd > cosR) {
          let dr = 255, dg = 252, db = 240;
          if (moonK > 0.01) {
            dr = 232;
            dg = 238;
            db = 248;
            const mx = Math.floor(x * 0.25), my = Math.floor(y * 0.25);
            if (starHash(mx + 7, my + 7) > 0.55) {
              // Darker maria blotches on the face.
              dr = Math.round(dr * 0.86);
              dg = Math.round(dg * 0.86);
              db = Math.round(db * 0.86);
            }
          }
          let u = (sd - cosR) / Math.max(1 - cosR, 1e-4);
          u = u < 0 ? 0 : u > 1 ? 1 : u * u * (3 - 2 * u);
          r = Math.round(r + (dr - r) * u);
          g = Math.round(g + (dg - g) * u);
          b = Math.round(b + (db - b) * u);
          if (this.glow) {
            const gl = Math.round(u * (0.9 - moonK * 0.45) * 255);
            if (gl > this.glow[i]) this.glow[i] = gl;
          }
        }
        // Atmospheric halo around the body (mirrors the GPU sky shader).
        if (sd > 0) {
          const halo = Math.pow(sd, 24) * 0.3 + Math.pow(sd, 180) * 0.9;
          if (halo > 0.004) {
            const k = halo * (1 - moonK * 0.55);
            r = Math.min(255, Math.round(r + sr * k));
            g = Math.min(255, Math.round(g + sg * k));
            b = Math.min(255, Math.round(b + sb * k));
          }
        }
        // Night stars, twinkling (mirrors the GPU sky shader recipe).
        if (o.darkness > 0.02 && y < horY * 0.85) {
          const cx = Math.floor(x * 0.5), cy = Math.floor(y * 0.5);
          const hr = starHash(cx, cy);
          if (hr > 0.9935) {
            const tw = 0.55 + 0.45 * Math.sin(o.time * 2.4 + hr * 628);
            const fade = (1 - y / (horY * 0.85)) * o.darkness;
            const twf = tw * fade * 0.65;
            r = Math.min(255, Math.round(r + 195 * twf));
            g = Math.min(255, Math.round(g + 215 * twf));
            b = Math.min(255, Math.round(b + 255 * twf));
          }
        }
        this.buf32[i] = this.grade(clamp(Math.round(r), 0, 255), clamp(Math.round(g), 0, 255), clamp(Math.round(b), 0, 255));
      }
    }
  }

  /** Evaluate height mist (with optional drifting patchiness & point-light warmth) per triangle. */
  private get recordedTriangleMist(): Framebuffer3D["mist"] {
    // A direct triangle consumer handles its own fog and has no per-triangle mist attribute.
    return this.gpuOnly && this.captureGpuTriangle && this.record === this.gpuRecordArr ? null : this.mist;
  }

  private evalMist(wx: number, wy: number, wz: number, avgCamZ: number, pr: number, pg: number, pb: number): void {
    const mist = this.mist;
    if (!mist) {
      this.triMist = 0;
      return;
    }
    const m = (mist.top - wz) / mist.depth;
    if (m <= 0) {
      this.triMist = 0;
      return;
    }
    const n = avgCamZ / mist.near;
    let tm = (m > 1 ? 1 : m) * mist.amount * (n > 1 ? 1 : n < 0 ? 0 : n);
    const clearings = mist.clearings;
    if (clearings && clearings.length > 0) {
      for (let i = 0; i < clearings.length; i++) {
        const c = clearings[i];
        const dx = wx - c.x, dy = wy - c.y;
        const maxR = c.r * 1.15;
        if (Math.abs(dx) > maxR || Math.abs(dy) > maxR) continue;
        const d2 = dx * dx + dy * dy;
        const r2 = c.r * c.r;
        if (d2 < r2) {
          const u = 1 - Math.sqrt(d2) / c.r;
          tm *= 1 - u * u * c.strength;
        } else if (d2 < maxR * maxR) {
          const rim = (maxR - Math.sqrt(d2)) / (c.r * 0.15);
          tm *= 1 + 0.18 * rim * c.strength;
        }
      }
    }
    const patch = mist.patch ?? 0;
    if (patch > 0) {
      const px = wx * 0.022 + (mist.windX ?? 0);
      const py = wy * 0.022 + (mist.windY ?? 0);
      const u1 = px * 0.15915 + py * 0.11;
      const w1 = 1 - 4 * Math.abs(u1 - Math.floor(u1) - 0.5);
      const u2 = py * 0.2546 - px * 0.1114;
      const w2 = 1 - 4 * Math.abs(u2 - Math.floor(u2) - 0.5);
      const wisp = 0.55 + 0.28 * w1 + 0.22 * w2;
      const pk = wisp < 0.15 ? 0.15 : wisp > 1.15 ? 1.15 : wisp;
      tm *= 1 - patch + patch * pk;
    }
    this.triMist = tm > 1 ? 1 : tm;
    const lg = (mist.lightGain ?? 0) * 180;
    if (lg > 0 && pr + pg + pb > 0.001) {
      this.triMistR = Math.min(255, mist.r + pr * lg);
      this.triMistG = Math.min(255, mist.g + pg * lg);
      this.triMistB = Math.min(255, mist.b + pb * lg);
    } else {
      this.triMistR = mist.r;
      this.triMistG = mist.g;
      this.triMistB = mist.b;
    }
  }

  /**
   * Draw a world-space triangle with near-plane clipping, Z-buffer, and distance fog.
   * `pre` carries precomputed rig multipliers from `litAt` (per-cell terrain
   * lighting); null evaluates per-tri. `emit` adds unlit base-colour glow
   * (crystals); `spec`/`shin` add a Blinn-Phong sun glint (water, crystal).
   */
  /** A triangle the view drops: it still casts a shadow. */
  private cullTri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ): void {
    if (this.casting) this.cast(ax, ay, az, bx, by, bz, cx, cy, cz);
  }

  drawTri(
    cam: Cam3D,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    r: number, g: number, b: number,
    doubleSided = false,
    pre: LitRGB | null = null,
    emit = 0,
    spec = 0,
    shin = 0,
    /** Sunlight multiplier for dynamic entities in terrain shadow (1 = open). */
    sunMul = 1,
  ): void {
    if (this.gpuOnly) {
      this.recordCam = cam;
      // Direct Metal fast path: Metal performs hardware vertex transform, clipping, and shading.
      // Only a 3D backface check is needed here to avoid streaming back-facing dynamic tris.
      const cap = this.captureGpuTriangle;
      if (cap && this.record === this.gpuRecordArr) {
        if (!doubleSided) {
          const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
          const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
          const nx = e1y * e2z - e1z * e2y;
          const ny = e1z * e2x - e1x * e2z;
          const nz = e1x * e2y - e1y * e2x;
          if (nx * (ax - cam.ex) + ny * (ay - cam.ey) + nz * (az - cam.ez) >= 0) {
            if (this.casting) this.cast(ax, ay, az, bx, by, bz, cx, cy, cz);
            return;
          }
        }
        const effEmit = emit === 0 && this.glowPaint > 0 ? this.glowPaint / 255 : emit;
        cap(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, effEmit, sunMul, this.lights !== null);
        return;
      }
    if (this.prof) this.prof.add("tri");
    }
    // Base color for the record log (lighting below overwrites r/g/b).
    const br = r, bgr = g, bbr = b;
    // World to camera space, inline (no per-vertex objects on the hot path).
    let dx = ax - cam.ex, dy = ay - cam.ey, dz = az - cam.ez;
    const x0 = dx * cam.rx + dy * cam.ry + dz * cam.rz, y0 = dx * cam.ux + dy * cam.uy + dz * cam.uz, z0 = dx * cam.fx + dy * cam.fy + dz * cam.fz;
    dx = bx - cam.ex; dy = by - cam.ey; dz = bz - cam.ez;
    const x1 = dx * cam.rx + dy * cam.ry + dz * cam.rz, y1 = dx * cam.ux + dy * cam.uy + dz * cam.uz, z1 = dx * cam.fx + dy * cam.fy + dz * cam.fz;
    dx = cx - cam.ex; dy = cy - cam.ey; dz = cz - cam.ez;
    const x2 = dx * cam.rx + dy * cam.ry + dz * cam.rz, y2 = dx * cam.ux + dy * cam.uy + dz * cam.uz, z2 = dx * cam.fx + dy * cam.fy + dz * cam.fz;

    const near = cam.near;
    const far = cam.far;
    if ((z0 < near && z1 < near && z2 < near) || (z0 > far && z1 > far && z2 > far)) {
      if (this.casting) this.cast(ax, ay, az, bx, by, bz, cx, cy, cz);
      return;
    }

    // Fast path: all 3 vertices in front of near plane.
    if (z0 >= near && z1 >= near && z2 >= near) {
      // Frustum trivial reject before projection/lighting.
      const camAx = cam.ax, camAy = cam.ay;
      if (x0 < -z0 * camAx && x1 < -z1 * camAx && x2 < -z2 * camAx) return this.cullTri(ax, ay, az, bx, by, bz, cx, cy, cz);
      if (x0 > z0 * camAx && x1 > z1 * camAx && x2 > z2 * camAx) return this.cullTri(ax, ay, az, bx, by, bz, cx, cy, cz);
      if (y0 < -z0 * camAy && y1 < -z1 * camAy && y2 < -z2 * camAy) return this.cullTri(ax, ay, az, bx, by, bz, cx, cy, cz);
      if (y0 > z0 * camAy && y1 > z1 * camAy && y2 > z2 * camAy) return this.cullTri(ax, ay, az, bx, by, bz, cx, cy, cz);

      const inv0 = cam.focal / z0, inv1 = cam.focal / z1, inv2 = cam.focal / z2;
      const sx0 = cam.hw + x0 * inv0, sy0 = cam.hh - y0 * inv0;
      const sx1 = cam.hw + x1 * inv1, sy1 = cam.hh - y1 * inv1;
      const sx2 = cam.hw + x2 * inv2, sy2 = cam.hh - y2 * inv2;

      const area = (sx1 - sx0) * (sy2 - sy0) - (sy1 - sy0) * (sx2 - sx0);
      if (!doubleSided && area >= 0) return this.cullTri(ax, ay, az, bx, by, bz, cx, cy, cz);
      if (area > -0.25 && area < 0.25) return this.cullTri(ax, ay, az, bx, by, bz, cx, cy, cz);

      let minX = sx0 < sx1 ? (sx0 < sx2 ? sx0 : sx2) : (sx1 < sx2 ? sx1 : sx2);
      let maxX = sx0 > sx1 ? (sx0 > sx2 ? sx0 : sx2) : (sx1 > sx2 ? sx1 : sx2);
      minX = minX <= 0 ? 0 : Math.floor(minX);
      maxX = maxX >= this.w - 1 ? this.w - 1 : Math.ceil(maxX);
      if (minX > maxX) return this.cullTri(ax, ay, az, bx, by, bz, cx, cy, cz);

      let minY = sy0 < sy1 ? (sy0 < sy2 ? sy0 : sy2) : (sy1 < sy2 ? sy1 : sy2);
      let maxY = sy0 > sy1 ? (sy0 > sy2 ? sy0 : sy2) : (sy1 > sy2 ? sy1 : sy2);
      minY = minY <= 0 ? 0 : Math.floor(minY);
      maxY = maxY >= this.h - 1 ? this.h - 1 : Math.ceil(maxY);
      if (minY > maxY) return this.cullTri(ax, ay, az, bx, by, bz, cx, cy, cz);

      if (this.gpuOnly) {
        const mist = this.recordedTriangleMist;
        if (mist) {
          const mz = (az + bz + cz) * 0.3333;
          if (mz < mist.top) {
            let src: LitRGB | null = this.lights ? pre : null;
            if (this.lights && !pre && (mist.lightGain ?? 0) > 0) {
              const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
              const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
              let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
              const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
              if (nl > 1e-9) { nx /= nl; ny /= nl; nz /= nl; } else { nx = 0; ny = 0; nz = 1; }
              this.litAt(cam, nx, ny, nz, (ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3, LIT_SCRATCH, maxPointsTier(z0, z1, z2), spec, shin, sunMul);
              src = LIT_SCRATCH;
            }
            this.evalMist((ax + bx + cx) * 0.3333, (ay + by + cy) * 0.3333, mz, (z0 + z1 + z2) * 0.3333, src?.pr ?? 0, src?.pg ?? 0, src?.pb ?? 0);
          } else this.triMist = 0;
        } else this.triMist = 0;
        this.capture(ax, ay, az, bx, by, bz, cx, cy, cz, br, bgr, bbr,
          this.lights, pre, emit, spec, shin, sunMul, maxPointsTier(z0, z1, z2), this.stipple);
        return;
      }

      if (this.lights) {
        const maxCh = this.gradeLUT && this.gradeLUT.length === 1536 ? 511 : 255;
        if (this.prof && !pre) this.prof.add("trlit");
        if (!pre) {
          const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
          const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
          let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
          const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
          if (nl > 1e-9) {
            nx /= nl; ny /= nl; nz /= nl;
          } else {
            nx = 0; ny = 0; nz = 1;
          }
          const farPts = z0 > 420 && z1 > 420 && z2 > 420;
          const midPts = !farPts && z0 > 300 && z1 > 300 && z2 > 300;
          this.litAt(cam, nx, ny, nz, (ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3, LIT_SCRATCH, farPts ? 0 : midPts ? 4 : 8, spec, shin, sunMul);
          const lr = LIT_SCRATCH.lr, lg = LIT_SCRATCH.lg, lb = LIT_SCRATCH.lb;
          const sr = LIT_SCRATCH.sr, sg = LIT_SCRATCH.sg, sb = LIT_SCRATCH.sb;
          const rr = r * lr + r * emit + sr * 255, gg = g * lg + g * emit + sg * 255, bb = b * lb + b * emit + sb * 255;
          if (this.glow) this.triGlow = glowOf(r, g, b, rr, gg, bb, emit, this.glowFloor);
          r = rr >= maxCh ? maxCh : Math.round(rr);
          g = gg >= maxCh ? maxCh : Math.round(gg);
          b = bb >= maxCh ? maxCh : Math.round(bb);
        } else {
          const lr = pre.lr, lg = pre.lg, lb = pre.lb;
          const rr = r * lr + r * emit + pre.sr * 255, gg = g * lg + g * emit + pre.sg * 255, bb = b * lb + b * emit + pre.sb * 255;
          if (this.glow) this.triGlow = glowOf(r, g, b, rr, gg, bb, emit, this.glowFloor);
          r = rr >= maxCh ? maxCh : Math.round(rr);
          g = gg >= maxCh ? maxCh : Math.round(gg);
          b = bb >= maxCh ? maxCh : Math.round(bb);
        }
      } else {
        this.triGlow = this.glowPaint;
      }

      const mist = this.mist;
      if (mist) {
        const mz = (az + bz + cz) * 0.3333;
        if (mz < mist.top) {
          const src = this.lights ? (pre ?? LIT_SCRATCH) : null;
          this.evalMist((ax + bx + cx) * 0.3333, (ay + by + cy) * 0.3333, mz, (z0 + z1 + z2) * 0.3333, src?.pr ?? 0, src?.pg ?? 0, src?.pb ?? 0);
        } else this.triMist = 0;
      } else this.triMist = 0;

      this.capture(ax, ay, az, bx, by, bz, cx, cy, cz, br, bgr, bbr,
        this.lights, pre, emit, spec, shin, sunMul, maxPointsTier(z0, z1, z2), this.stipple);
      this.rasterProjected(sx0, sy0, z0, sx1, sy1, z1, sx2, sy2, z2, area, minX, maxX, minY, maxY, r, g, b);
      return;
    }

    if (this.gpuOnly) {
      const mist = this.recordedTriangleMist;
      if (mist) {
        const mz = (az + bz + cz) * 0.3333;
        if (mz < mist.top) {
          let src: LitRGB | null = this.lights ? pre : null;
          if (this.lights && !pre && (mist.lightGain ?? 0) > 0) {
            const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
            const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
            let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
            const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
            if (nl > 1e-9) { nx /= nl; ny /= nl; nz /= nl; } else { nx = 0; ny = 0; nz = 1; }
            this.litAt(cam, nx, ny, nz, (ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3, LIT_SCRATCH, maxPointsTier(z0, z1, z2), spec, shin, sunMul);
            src = LIT_SCRATCH;
          }
          this.evalMist((ax + bx + cx) * 0.3333, (ay + by + cy) * 0.3333, mz, (z0 + z1 + z2) * 0.3333, src?.pr ?? 0, src?.pg ?? 0, src?.pb ?? 0);
        } else this.triMist = 0;
      } else this.triMist = 0;
      this.capture(ax, ay, az, bx, by, bz, cx, cy, cz, br, bgr, bbr,
        this.lights, pre, emit, spec, shin, sunMul, maxPointsTier(z0, z1, z2), this.stipple);
      return;
    }

    if (this.lights) {
      const maxCh = this.gradeLUT && this.gradeLUT.length === 1536 ? 511 : 255;
      if (!pre) {
        const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
        const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
        let nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
        if (nl > 1e-9) {
          nx /= nl; ny /= nl; nz /= nl;
        } else {
          nx = 0; ny = 0; nz = 1;
        }
        const farPts = z0 > 420 && z1 > 420 && z2 > 420;
        const midPts = !farPts && z0 > 300 && z1 > 300 && z2 > 300;
        this.litAt(cam, nx, ny, nz, (ax + bx + cx) / 3, (ay + by + cy) / 3, (az + bz + cz) / 3, LIT_SCRATCH, farPts ? 0 : midPts ? 4 : 8, spec, shin, sunMul);
        const lr = LIT_SCRATCH.lr, lg = LIT_SCRATCH.lg, lb = LIT_SCRATCH.lb;
        const sr = LIT_SCRATCH.sr, sg = LIT_SCRATCH.sg, sb = LIT_SCRATCH.sb;
        if (this.glow) this.triGlow = glowOf(r, g, b, r * lr + r * emit + sr * 255, g * lg + g * emit + sg * 255, b * lb + b * emit + sb * 255, emit, this.glowFloor);
        r = r * lr + r * emit + sr * 255 > maxCh ? maxCh : Math.round(r * lr + r * emit + sr * 255);
        g = g * lg + g * emit + sg * 255 > maxCh ? maxCh : Math.round(g * lg + g * emit + sg * 255);
        b = b * lb + b * emit + sb * 255 > maxCh ? maxCh : Math.round(b * lb + b * emit + sb * 255);
      } else {
        const lr = pre.lr, lg = pre.lg, lb = pre.lb;
        if (this.glow) this.triGlow = glowOf(r, g, b, r * lr + r * emit + pre.sr * 255, g * lg + g * emit + pre.sg * 255, b * lb + b * emit + pre.sb * 255, emit, this.glowFloor);
        r = r * lr + r * emit + pre.sr * 255 > maxCh ? maxCh : Math.round(r * lr + r * emit + pre.sr * 255);
        g = g * lg + g * emit + pre.sg * 255 > maxCh ? maxCh : Math.round(g * lg + g * emit + pre.sg * 255);
        b = b * lb + b * emit + pre.sb * 255 > maxCh ? maxCh : Math.round(b * lb + b * emit + pre.sb * 255);
      }
    } else {
      this.triGlow = this.glowPaint;
    }

    const mist = this.mist;
    if (mist) {
      const mz = (az + bz + cz) * 0.3333;
      if (mz < mist.top) {
        const src = this.lights ? (pre ?? LIT_SCRATCH) : null;
        this.evalMist((ax + bx + cx) * 0.3333, (ay + by + cy) * 0.3333, mz, (z0 + z1 + z2) * 0.3333, src?.pr ?? 0, src?.pg ?? 0, src?.pb ?? 0);
      } else this.triMist = 0;
    } else this.triMist = 0;

    // Near-plane crossing: record the original tri (the GPU clips it; the
    // shading was computed at the original centroid, so colors still match).
    this.capture(ax, ay, az, bx, by, bz, cx, cy, cz, br, bgr, bbr,
      this.lights, pre, emit, spec, shin, sunMul, maxPointsTier(z0, z1, z2), this.stipple);
    // Sutherland-Hodgman clip against z >= near.
    const pts: ClipV[] = [{ x: x0, y: y0, z: z0 }, { x: x1, y: y1, z: z1 }, { x: x2, y: y2, z: z2 }];
    const out: ClipV[] = [];
    for (let i = 0; i < 3; i++) {
      const a = pts[i], d = pts[(i + 1) % 3];
      const aIn = a.z >= near, dIn = d.z >= near;
      if (aIn) out.push(a);
      if (aIn !== dIn) {
        const t = (near - a.z) / (d.z - a.z);
        out.push({ x: a.x + (d.x - a.x) * t, y: a.y + (d.y - a.y) * t, z: near });
      }
    }
    const o = out[0];
    for (let i = 1; i + 1 < out.length; i++) {
      const p = out[i], q = out[i + 1];
      this.rasterCamTri(cam, o.x, o.y, o.z, p.x, p.y, p.z, q.x, q.y, q.z, r, g, b, doubleSided);
    }
  }

  /**
   * Pre-project a 3×3 regular ground patch (`x0 + col*step, y0 + row*step`) once
   * so all 4 sub-cells share transformed screen coords. Returns `1` when projected,
   * `-1` when wholly outside the frustum, or `0` when near-plane clipping is needed.
   */
  projectGrid3x3(
    cam: Cam3D,
    x0: number, y0: number, step: number,
    z00: number, z10: number, z20: number,
    z01: number, z11: number, z21: number,
    z02: number, z12: number, z22: number,
  ): -1 | 0 | 1 {
    if (this.gpuOnly) this.recordCam = cam;
    G_Z[0] = z00; G_Z[1] = z10; G_Z[2] = z20;
    G_Z[3] = z01; G_Z[4] = z11; G_Z[5] = z21;
    G_Z[6] = z02; G_Z[7] = z12; G_Z[8] = z22;
    const near = cam.near, far = cam.far, focal = cam.focal, hw = cam.hw, hh = cam.hh;
    const ax = cam.ax, ay = cam.ay;
    let nearCnt = 0, farCnt = 0, lCnt = 0, rCnt = 0, bCnt = 0, tCnt = 0;
    const rx = cam.rx, ry = cam.ry, rz = cam.rz;
    const ux = cam.ux, uy = cam.uy, uz = cam.uz;
    const fx = cam.fx, fy = cam.fy, fz = cam.fz;
    for (let row = 0, k = 0; row < 3; row++) {
      const wy = y0 + row * step;
      const dy = wy - cam.ey;
      for (let col = 0; col < 3; col++, k++) {
        const wx = x0 + col * step;
        G_WX[k] = wx;
        G_WY[k] = wy;
        const dx = wx - cam.ex;
        const dz = G_Z[k] - cam.ez;
        const cz = dx * fx + dy * fy + dz * fz;
        if (cz < near) { nearCnt++; continue; }
        if (cz > far) farCnt++;
        const cx = dx * rx + dy * ry + dz * rz;
        if (cx < -cz * ax) lCnt++; else if (cx > cz * ax) rCnt++;
        const cy = dx * ux + dy * uy + dz * uz;
        if (cy < -cz * ay) bCnt++; else if (cy > cz * ay) tCnt++;
        const inv = focal / cz;
        G_SX[k] = hw + cx * inv;
        G_SY[k] = hh - cy * inv;
        G_CZ[k] = cz;
      }
    }
    if (nearCnt === 9 || farCnt === 9 || lCnt === 9 || rCnt === 9 || bCnt === 9 || tCnt === 9) return -1;
    if (nearCnt > 0) return 0;
    return 1;
  }

  /** Rasterize one triangle from the active `projectGrid3x3` patch using precomputed lighting. */
  drawGridTri(
    i0: number, i1: number, i2: number,
    r: number, g: number, b: number,
    pre: LitRGB | null,
    wx = 0, wy = 0, wz = 0,
  ): void {
    if (this.prof) this.prof.add("grid");
    const br = r, bgr = g, bbr = b;
    const sx0 = G_SX[i0], sy0 = G_SY[i0], z0 = G_CZ[i0];
    const sx1 = G_SX[i1], sy1 = G_SY[i1], z1 = G_CZ[i1];
    const sx2 = G_SX[i2], sy2 = G_SY[i2], z2 = G_CZ[i2];
    const area = (sx1 - sx0) * (sy2 - sy0) - (sy1 - sy0) * (sx2 - sx0);
    if (area >= 0 || area > -0.25) return;

    let minX = sx0 < sx1 ? (sx0 < sx2 ? sx0 : sx2) : (sx1 < sx2 ? sx1 : sx2);
    let maxX = sx0 > sx1 ? (sx0 > sx2 ? sx0 : sx2) : (sx1 > sx2 ? sx1 : sx2);
    minX = minX <= 0 ? 0 : Math.floor(minX);
    maxX = maxX >= this.w - 1 ? this.w - 1 : Math.ceil(maxX);
    if (minX > maxX) return;

    let minY = sy0 < sy1 ? (sy0 < sy2 ? sy0 : sy2) : (sy1 < sy2 ? sy1 : sy2);
    let maxY = sy0 > sy1 ? (sy0 > sy2 ? sy0 : sy2) : (sy1 > sy2 ? sy1 : sy2);
    minY = minY <= 0 ? 0 : Math.floor(minY);
    maxY = maxY >= this.h - 1 ? this.h - 1 : Math.ceil(maxY);
    if (minY > maxY) return;

    if (this.gpuOnly) {
      const mist = this.recordedTriangleMist;
      if (mist && wz < mist.top) {
        this.evalMist(wx, wy, wz, (z0 + z1 + z2) * 0.3333, pre?.pr ?? 0, pre?.pg ?? 0, pre?.pb ?? 0);
      } else this.triMist = 0;
      this.capture(
        G_WX[i0], G_WY[i0], G_Z[i0],
        G_WX[i1], G_WY[i1], G_Z[i1],
        G_WX[i2], G_WY[i2], G_Z[i2],
        br, bgr, bbr,
        this.lights && pre ? this.lights : null, this.lights && pre ? pre : null,
        0, 0, 0, 1, maxPointsTier(z0, z1, z2), this.stipple,
      );
      return;
    }

    if (this.lights && pre) {
      const maxCh = this.gradeLUT && this.gradeLUT.length === 1536 ? 511 : 255;
      const rr = r * pre.lr + pre.sr * 255;
      const gg = g * pre.lg + pre.sg * 255;
      const bb = b * pre.lb + pre.sb * 255;
      if (this.glow) this.triGlow = glowOf(r, g, b, rr, gg, bb, 0, this.glowFloor);
      r = rr >= maxCh ? maxCh : Math.round(rr);
      g = gg >= maxCh ? maxCh : Math.round(gg);
      b = bb >= maxCh ? maxCh : Math.round(bb);
    } else {
      this.triGlow = this.glowPaint;
    }

    const mist = this.mist;
    if (mist && wz < mist.top) {
      this.evalMist(wx, wy, wz, (z0 + z1 + z2) * 0.3333, pre?.pr ?? 0, pre?.pg ?? 0, pre?.pb ?? 0);
    } else this.triMist = 0;

    this.capture(
      G_WX[i0], G_WY[i0], G_Z[i0],
      G_WX[i1], G_WY[i1], G_Z[i1],
      G_WX[i2], G_WY[i2], G_Z[i2],
      br, bgr, bbr,
      this.lights && pre ? this.lights : null, this.lights && pre ? pre : null,
      0, 0, 0, 1, maxPointsTier(z0, z1, z2), this.stipple,
    );
    this.rasterProjected(sx0, sy0, z0, sx1, sy1, z1, sx2, sy2, z2, area, minX, maxX, minY, maxY, r, g, b);
  }

  /**
   * True when a world-space sphere is wholly off screen, behind the camera or
   * past the far plane, so a whole mesh can be skipped before its triangles.
   */
  sphereHidden(cam: Cam3D, wx: number, wy: number, wz: number, rad: number): boolean {
    const dx = wx - cam.ex, dy = wy - cam.ey, dz = wz - cam.ez;
    const z = dx * cam.fx + dy * cam.fy + dz * cam.fz;
    if (z + rad < cam.near || z - rad > cam.far) return true;
    const x = dx * cam.rx + dy * cam.ry + dz * cam.rz;
    const kx = rad * cam.sx, axz = cam.ax * z;
    if (x - axz > kx || -x - axz > kx) return true;
    const y = dx * cam.ux + dy * cam.uy + dz * cam.uz;
    const ky = rad * cam.sy, ayz = cam.ay * z;
    return y - ayz > ky || -y - ayz > ky;
  }

  /** Whether a world-space sphere is wholly out of view, partly in it, or wholly in. */
  sphereView(cam: Cam3D, wx: number, wy: number, wz: number, rad: number): "out" | "part" | "in" {
    if (this.sphereHidden(cam, wx, wy, wz, rad)) return "out";
    const dx = wx - cam.ex, dy = wy - cam.ey, dz = wz - cam.ez;
    const z = dx * cam.fx + dy * cam.fy + dz * cam.fz;
    const x = Math.abs(dx * cam.rx + dy * cam.ry + dz * cam.rz), y = Math.abs(dx * cam.ux + dy * cam.uy + dz * cam.uz);
    return z - rad >= cam.near && z + rad <= cam.far && x + rad * cam.sx <= cam.ax * z && y + rad * cam.sy <= cam.ay * z ? "in" : "part";
  }

  /**
   * True when an off-screen lit mesh still lies inside the GPU sun shadow box
   * or primary point-light shadow range so its shadow shouldn't pop out.
   */
  /** Whether a world sphere can throw a shadow map texel: public so passes can pre-submit static geometry. */
  inShadowZone(cam: Cam3D, wx: number, wy: number, wz: number, rad: number): boolean {
    const focusDist = cam.fz < -0.05
      ? Math.max(140, Math.min(290, cam.ez / Math.max(0.25, -cam.fz)))
      : 180;
    const fx = cam.ex + cam.fx * focusDist;
    const fy = cam.ey + cam.fy * focusDist;
    const fz = cam.ez + cam.fz * focusDist;
    const lim = 340 + rad;
    const dx = wx - fx, dy = wy - fy, dz = wz - fz;
    if (dx * dx + dy * dy + dz * dz <= lim * lim) return true;
    const pts = this.lights?.points;
    if (!pts) return false;
    // Any light that may cast a shadow: one the game chose, or else the first.
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (!((p.shadow ?? 0) > 0.001 || (i === 0 && p.intensity > 0.25))) continue;
      const plim = p.range + rad;
      const px = wx - p.x, py = wy - p.y, pz = wz - p.z;
      if (px * px + py * py + pz * pz <= plim * plim) return true;
    }
    return false;
  }

  /** Whether `mesh` covers too few pixels at (x, y, z) to need more than its coarse version. */
  private coarseAt(cam: Cam3D, x: number, y: number, z: number, rad: number): boolean {
    const depth = (x - cam.ex) * cam.fx + (y - cam.ey) * cam.fy + (z - cam.ez) * cam.fz;
    return depth > 0 && (rad * cam.focal) / depth < (this.gpuOnly ? LOD_PX * 0.5 : LOD_PX);
  }

  /** `drawMesh` for a mesh that never moves. Call it only for one in view: unlike `drawMesh`, it does not check. */
  drawPlaced(cam: Cam3D, p: PlacedMesh, emit = 0): void {
    let mesh = p.mesh;
    if (this.gpuOnly && this.drawResidentMesh && !this.stipple) {
      const sx = this.swayX, sy = this.swayY, sz = this.swayZ;
      const rad = mesh.rad * p.scale + Math.abs(sx) + Math.abs(sy) + Math.abs(sz);
      this.recordCam = cam;
      if (mesh.lod && this.coarseAt(cam, p.x, p.y, p.cz, rad)) mesh = mesh.lod;
      if (this.drawResidentMesh(mesh, p.transform, 1, emit, 1, this.lights !== null, sx, sy, sz, p.scale / Math.max(1e-3, this.swayH), 0, 0)) {
        if (this.prof) { this.prof.add("mesh"); this.prof.add("meshtri", p.mesh.tris.length); }
        return;
      }
    }
    this.drawMesh(cam, p.mesh, p.x, p.y, p.z, p.yaw, p.scale, 1, emit);
  }

  /** Draw a Mesh3D at world (tx, ty, tz) rotated around Z by `yaw`. */
  drawMesh(cam: Cam3D, mesh: Mesh3D, tx: number, ty: number, tz: number, yaw = 0, scale = 1, tint = 1, emit = 0, spec = 0, shin = 0, sunMul = 1): void {
    if (this.prof) { this.prof.add("mesh"); this.prof.add("meshtri", mesh.tris.length); }
    if (this.gpuOnly) this.recordCam = cam;
    const swPad = Math.abs(this.swayX) + Math.abs(this.swayY) + Math.abs(this.swayZ);
    const wz = tz + mesh.cz * scale, rad = mesh.rad * scale + swPad;
    if (this.sphereHidden(cam, tx, ty, wz, rad)) {
      // Off-screen shadow casters: submit coarse LOD directly to GPU record so
      // sun & campfire shadows don't pop out when a tree/prop leaves the view.
      if (this.gpuOnly && this.lights !== null && this.inShadowZone(cam, tx, ty, wz, rad)) {
        const sm = mesh.lod ?? mesh;
        const c = Math.cos(yaw), s = Math.sin(yaw);
        // A resident copy casts from the GPU's own shadow pass (and is clipped from the view), so
        // nothing goes triangle by triangle through JS; a cave's off-screen chunks were ~2k a frame.
        if (this.drawResidentMesh && !this.stipple &&
            this.drawResidentMesh(sm, residentTransform(c, s, scale, tx, ty, tz), tint, emit, sunMul, true, this.swayX, this.swayY, this.swayZ, scale / Math.max(1e-3, this.swayH), spec, shin)) return;
        const tris = sm.tris;
        this.triMist = 0;
        for (let i = 0; i < tris.length; i++) {
          const t = tris[i];
          this.capture(
            (t.ax * c - t.ay * s) * scale + tx, (t.ax * s + t.ay * c) * scale + ty, t.az * scale + tz,
            (t.bx * c - t.by * s) * scale + tx, (t.bx * s + t.by * c) * scale + ty, t.bz * scale + tz,
            (t.cx * c - t.cy * s) * scale + tx, (t.cx * s + t.cy * c) * scale + ty, t.cz * scale + tz,
            tint === 1 ? t.r : Math.min(255, Math.round(t.r * tint)),
            tint === 1 ? t.g : Math.min(255, Math.round(t.g * tint)),
            tint === 1 ? t.b : Math.min(255, Math.round(t.b * tint)),
            this.lights, null, emit, spec, shin, sunMul, 0, false,
          );
        }
      }
      return;
    }
    if (mesh.lod && this.coarseAt(cam, tx, ty, wz, rad)) mesh = mesh.lod;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    if (this.gpuOnly && this.drawResidentMesh && !this.stipple &&
        this.drawResidentMesh(mesh, residentTransform(c, s, scale, tx, ty, tz), tint, emit, sunMul, this.lights !== null,
        this.swayX, this.swayY, this.swayZ, scale / Math.max(1e-3, this.swayH), spec, shin)) return;
    const pm = getPackedMesh(mesh);
    const pn = pm.n;
    // Camera eye in mesh-local space for early backface culling.
    const invS = 1 / scale;
    const edx = (cam.ex - tx) * invS, edy = (cam.ey - ty) * invS, edz = (cam.ez - tz) * invS;
    const exL = edx * c + edy * s, eyL = -edx * s + edy * c, ezL = edz;
    const swX = this.swayX, swY = this.swayY, swZ = this.swayZ, sway = swX !== 0 || swY !== 0 || swZ !== 0;
    if (sway) {
      const tris = mesh.tris;
      const ih = 1 / Math.max(1e-3, this.swayH);
      const wts = mesh.sway;
      for (let i = 0; i < tris.length; i++) {
        const no = i * 4;
        const away = pn[no] * exL + pn[no + 1] * eyL + pn[no + 2] * ezL <= pn[no + 3] - 0.2;
        if (away && !this.casting) continue;
        const t = tris[i];
        let ax = (t.ax * c - t.ay * s) * scale + tx;
        let ay = (t.ax * s + t.ay * c) * scale + ty;
        let az = t.az * scale + tz;
        let bx = (t.bx * c - t.by * s) * scale + tx;
        let by = (t.bx * s + t.by * c) * scale + ty;
        let bz = t.bz * scale + tz;
        let cx = (t.cx * c - t.cy * s) * scale + tx;
        let cy = (t.cx * s + t.cy * c) * scale + ty;
        let cz = t.cz * scale + tz;
        let wa: number, wb: number, wc: number;
        if (wts) {
          wa = wts[i * 3]; wb = wts[i * 3 + 1]; wc = wts[i * 3 + 2];
        } else {
          const ka = t.az > 0 ? t.az * scale * ih : 0, kb = t.bz > 0 ? t.bz * scale * ih : 0, kc = t.cz > 0 ? t.cz * scale * ih : 0;
          wa = ka * ka; wb = kb * kb; wc = kc * kc;
        }
        ax += swX * wa; ay += swY * wa;
        bx += swX * wb; by += swY * wb;
        cx += swX * wc; cy += swY * wc;
        if (swZ !== 0) {
          const minZ = tz + 0.1;
          if (wa > 0) az = Math.max(minZ, az + swZ * wa);
          if (wb > 0) bz = Math.max(minZ, bz + swZ * wb);
          if (wc > 0) cz = Math.max(minZ, cz + swZ * wc);
        }
        if (away) {
          this.cast(ax, ay, az, bx, by, bz, cx, cy, cz);
          continue;
        }
        const rr = tint === 1 ? t.r : Math.min(255, Math.round(t.r * tint));
        const gg = tint === 1 ? t.g : Math.min(255, Math.round(t.g * tint));
        const bb = tint === 1 ? t.b : Math.min(255, Math.round(t.b * tint));
        if (this.gpuOnly && this.lights !== null) {
          const mist = this.recordedTriangleMist;
          if (mist) {
            const mz = (az + bz + cz) * 0.3333;
            if (mz < mist.top) {
              const mx = (ax + bx + cx) * 0.3333, my = (ay + by + cy) * 0.3333;
              const czAvg = (mx - cam.ex) * cam.fx + (my - cam.ey) * cam.fy + (mz - cam.ez) * cam.fz;
              this.evalMist(mx, my, mz, Math.max(cam.near, czAvg), 0, 0, 0);
            } else this.triMist = 0;
          } else this.triMist = 0;
          this.capture(ax, ay, az, bx, by, bz, cx, cy, cz, rr, gg, bb, this.lights, null, emit, spec, shin, sunMul, 8, this.stipple);
          continue;
        }
        this.drawTri(cam, ax, ay, az, bx, by, bz, cx, cy, cz, rr, gg, bb, false, null, emit, spec, shin, sunMul);
      }
      return;
    }

    const len = pm.len, pv = pm.v, pcol = pm.col;

    // Composed Mesh-local -> Camera-space 3x3 matrix + translation.
    const cs = c * scale, ss = s * scale;
    const m00 = cs * cam.rx + ss * cam.ry, m01 = -ss * cam.rx + cs * cam.ry, m02 = scale * cam.rz;
    const m10 = cs * cam.ux + ss * cam.uy, m11 = -ss * cam.ux + cs * cam.uy, m12 = scale * cam.uz;
    const m20 = cs * cam.fx + ss * cam.fy, m21 = -ss * cam.fx + cs * cam.fy, m22 = scale * cam.fz;
    const dtx = tx - cam.ex, dty = ty - cam.ey, dtz = tz - cam.ez;
    const ox = dtx * cam.rx + dty * cam.ry + dtz * cam.rz;
    const oy = dtx * cam.ux + dty * cam.uy + dtz * cam.uz;
    const oz = dtx * cam.fx + dty * cam.fy + dtz * cam.fz;

    const near = cam.near, far = cam.far, focal = cam.focal, hw = cam.hw, hh = cam.hh;
    const camAx = cam.ax, camAy = cam.ay, wLim = this.w - 1, hLim = this.h - 1;
    const hasLights = this.lights !== null;
    const maxCh = hasLights && this.gradeLUT && this.gradeLUT.length === 1536 ? 511 : 255;
    const mist = this.recordedTriangleMist;
    const noTint = tint === 1;
    const pmCent = pm.m;
    const casting = this.casting;
    const castAt = (i: number): void => {
      const o = i * 9;
      this.cast(
        (pv[o] * c - pv[o + 1] * s) * scale + tx, (pv[o] * s + pv[o + 1] * c) * scale + ty, pv[o + 2] * scale + tz,
        (pv[o + 3] * c - pv[o + 4] * s) * scale + tx, (pv[o + 3] * s + pv[o + 4] * c) * scale + ty, pv[o + 5] * scale + tz,
        (pv[o + 6] * c - pv[o + 7] * s) * scale + tx, (pv[o + 6] * s + pv[o + 7] * c) * scale + ty, pv[o + 8] * scale + tz,
      );
    };

    for (let i = 0; i < len; i++) {
      const no = i * 4;
      const nxL = pn[no], nyL = pn[no + 1], nzL = pn[no + 2];
      // Early backface cull in mesh-local space (~50% of tris).
      if (nxL * exL + nyL * eyL + nzL * ezL <= pn[no + 3] - 1e-6) {
        if (casting) castAt(i);
        continue;
      }

      const vo = i * 9;
      const lax = pv[vo], lay = pv[vo + 1], laz = pv[vo + 2];
      const lbx = pv[vo + 3], lby = pv[vo + 4], lbz = pv[vo + 5];
      const lcx = pv[vo + 6], lcy = pv[vo + 7], lcz = pv[vo + 8];

      const z0 = m20 * lax + m21 * lay + m22 * laz + oz;
      const z1 = m20 * lbx + m21 * lby + m22 * lbz + oz;
      const z2 = m20 * lcx + m21 * lcy + m22 * lcz + oz;
      if ((z0 < near && z1 < near && z2 < near) || (z0 > far && z1 > far && z2 > far)) {
        if (casting) castAt(i);
        continue;
      }

      const x0 = m00 * lax + m01 * lay + m02 * laz + ox;
      const x1 = m00 * lbx + m01 * lby + m02 * lbz + ox;
      const x2 = m00 * lcx + m01 * lcy + m02 * lcz + ox;
      const skipEdgeCull = this.gpuOnly && hasLights;
      if (!skipEdgeCull && z0 >= near && z1 >= near && z2 >= near) {
        if (x0 < -z0 * camAx && x1 < -z1 * camAx && x2 < -z2 * camAx) continue;
        if (x0 > z0 * camAx && x1 > z1 * camAx && x2 > z2 * camAx) continue;
      }

      const y0 = m10 * lax + m11 * lay + m12 * laz + oy;
      const y1 = m10 * lbx + m11 * lby + m12 * lbz + oy;
      const y2 = m10 * lcx + m11 * lcy + m12 * lcz + oy;
      if (z0 >= near && z1 >= near && z2 >= near) {
        if (!skipEdgeCull) {
          if (y0 < -z0 * camAy && y1 < -z1 * camAy && y2 < -z2 * camAy) continue;
          if (y0 > z0 * camAy && y1 > z1 * camAy && y2 > z2 * camAy) continue;
        }

        const inv0 = focal / z0, inv1 = focal / z1, inv2 = focal / z2;
        const sx0 = hw + x0 * inv0, sy0 = hh - y0 * inv0;
        const sx1 = hw + x1 * inv1, sy1 = hh - y1 * inv1;
        const sx2 = hw + x2 * inv2, sy2 = hh - y2 * inv2;
        const area = (sx1 - sx0) * (sy2 - sy0) - (sy1 - sy0) * (sx2 - sx0);
        if (area >= 0 || area > -0.25) {
          if (casting) castAt(i);
          continue;
        }

        let minX = sx0 < sx1 ? (sx0 < sx2 ? sx0 : sx2) : (sx1 < sx2 ? sx1 : sx2);
        let maxX = sx0 > sx1 ? (sx0 > sx2 ? sx0 : sx2) : (sx1 > sx2 ? sx1 : sx2);
        minX = minX <= 0 ? 0 : Math.floor(minX);
        maxX = maxX >= wLim ? wLim : Math.ceil(maxX);
        if (!skipEdgeCull && minX > maxX) continue;

        let minY = sy0 < sy1 ? (sy0 < sy2 ? sy0 : sy2) : (sy1 < sy2 ? sy1 : sy2);
        let maxY = sy0 > sy1 ? (sy0 > sy2 ? sy0 : sy2) : (sy1 > sy2 ? sy1 : sy2);
        minY = minY <= 0 ? 0 : Math.floor(minY);
        maxY = maxY >= hLim ? hLim : Math.ceil(maxY);
        if (!skipEdgeCull && minY > maxY) continue;

        const mo = i * 3;
        let r = noTint ? pcol[mo] : Math.min(255, Math.round(pcol[mo] * tint));
        let g = noTint ? pcol[mo + 1] : Math.min(255, Math.round(pcol[mo + 1] * tint));
        let b = noTint ? pcol[mo + 2] : Math.min(255, Math.round(pcol[mo + 2] * tint));

        if (this.gpuOnly) {
          if (mist) {
            const lmx = pmCent[mo], lmy = pmCent[mo + 1], lmz = pmCent[mo + 2];
            const wmz = lmz * scale + tz;
            if (wmz < mist.top) {
              const wx = (lmx * c - lmy * s) * scale + tx;
              const wy = (lmx * s + lmy * c) * scale + ty;
              let pr = 0, pg = 0, pb = 0;
              if (hasLights && (mist.lightGain ?? 0) > 0) {
                const wnx = nxL * c - nyL * s, wny = nxL * s + nyL * c;
                this.litAt(cam, wnx, wny, nzL, wx, wy, wmz, LIT_SCRATCH, maxPointsTier(z0, z1, z2), spec, shin, sunMul);
                pr = LIT_SCRATCH.pr ?? 0; pg = LIT_SCRATCH.pg ?? 0; pb = LIT_SCRATCH.pb ?? 0;
              }
              this.evalMist(wx, wy, wmz, (z0 + z1 + z2) * 0.3333, pr, pg, pb);
            } else this.triMist = 0;
          } else this.triMist = 0;
          this.capture(
            (lax * c - lay * s) * scale + tx, (lax * s + lay * c) * scale + ty, laz * scale + tz,
            (lbx * c - lby * s) * scale + tx, (lbx * s + lby * c) * scale + ty, lbz * scale + tz,
            (lcx * c - lcy * s) * scale + tx, (lcx * s + lcy * c) * scale + ty, lcz * scale + tz,
            r, g, b, this.lights, null, emit, spec, shin, sunMul, maxPointsTier(z0, z1, z2), this.stipple);
          continue;
        }

        let wx = 0, wy = 0, wmz = 0;
        if (hasLights) {
          const wnx = nxL * c - nyL * s, wny = nxL * s + nyL * c;
          const lmx = pmCent[mo], lmy = pmCent[mo + 1], lmz = pmCent[mo + 2];
          wx = (lmx * c - lmy * s) * scale + tx;
          wy = (lmx * s + lmy * c) * scale + ty;
          wmz = lmz * scale + tz;
          const farPts = z0 > 420 && z1 > 420 && z2 > 420;
          const midPts = !farPts && z0 > 300 && z1 > 300 && z2 > 300;
          this.litAt(cam, wnx, wny, nzL, wx, wy, wmz, LIT_SCRATCH, farPts ? 0 : midPts ? 4 : 8, spec, shin, sunMul);
          const lr = LIT_SCRATCH.lr, lg = LIT_SCRATCH.lg, lb = LIT_SCRATCH.lb;
          const sr = LIT_SCRATCH.sr, sg = LIT_SCRATCH.sg, sb = LIT_SCRATCH.sb;
          const rr = r * lr + r * emit + sr * 255, gg = g * lg + g * emit + sg * 255, bb = b * lb + b * emit + sb * 255;
          if (this.glow) this.triGlow = glowOf(r, g, b, rr, gg, bb, emit, this.glowFloor);
          r = rr >= maxCh ? maxCh : Math.round(rr);
          g = gg >= maxCh ? maxCh : Math.round(gg);
          b = bb >= maxCh ? maxCh : Math.round(bb);
        } else {
          this.triGlow = this.glowPaint;
          if (mist) {
            const lmx = pmCent[mo], lmy = pmCent[mo + 1], lmz = pmCent[mo + 2];
            wx = (lmx * c - lmy * s) * scale + tx;
            wy = (lmx * s + lmy * c) * scale + ty;
            wmz = lmz * scale + tz;
          }
        }

        if (mist && wmz < mist.top) {
          this.evalMist(wx, wy, wmz, (z0 + z1 + z2) * 0.3333, hasLights ? (LIT_SCRATCH.pr ?? 0) : 0, hasLights ? (LIT_SCRATCH.pg ?? 0) : 0, hasLights ? (LIT_SCRATCH.pb ?? 0) : 0);
        } else this.triMist = 0;

        this.capture(
          (lax * c - lay * s) * scale + tx, (lax * s + lay * c) * scale + ty, laz * scale + tz,
          (lbx * c - lby * s) * scale + tx, (lbx * s + lby * c) * scale + ty, lbz * scale + tz,
          (lcx * c - lcy * s) * scale + tx, (lcx * s + lcy * c) * scale + ty, lcz * scale + tz,
          noTint ? pcol[mo] : Math.min(255, Math.round(pcol[mo] * tint)),
          noTint ? pcol[mo + 1] : Math.min(255, Math.round(pcol[mo + 1] * tint)),
          noTint ? pcol[mo + 2] : Math.min(255, Math.round(pcol[mo + 2] * tint)),
          this.lights, null, emit, spec, shin, sunMul, maxPointsTier(z0, z1, z2), this.stipple);
        this.rasterProjected(sx0, sy0, z0, sx1, sy1, z1, sx2, sy2, z2, area, minX, maxX, minY, maxY, r, g, b);
        continue;
      }

      // Near-plane crossing: fall back to clipping path.
      const mo = i * 3;
      let r = noTint ? pcol[mo] : Math.min(255, Math.round(pcol[mo] * tint));
      let g = noTint ? pcol[mo + 1] : Math.min(255, Math.round(pcol[mo + 1] * tint));
      let b = noTint ? pcol[mo + 2] : Math.min(255, Math.round(pcol[mo + 2] * tint));
      if (this.gpuOnly) {
        if (mist) {
          const lmx = pmCent[mo], lmy = pmCent[mo + 1], lmz = pmCent[mo + 2];
          const wmz = lmz * scale + tz;
          if (wmz < mist.top) {
            const wx = (lmx * c - lmy * s) * scale + tx;
            const wy = (lmx * s + lmy * c) * scale + ty;
            let pr = 0, pg = 0, pb = 0;
            if (hasLights && (mist.lightGain ?? 0) > 0) {
              const wnx = nxL * c - nyL * s, wny = nxL * s + nyL * c;
              this.litAt(cam, wnx, wny, nzL, wx, wy, wmz, LIT_SCRATCH, maxPointsTier(z0, z1, z2), spec, shin, sunMul);
              pr = LIT_SCRATCH.pr ?? 0; pg = LIT_SCRATCH.pg ?? 0; pb = LIT_SCRATCH.pb ?? 0;
            }
            this.evalMist(wx, wy, wmz, (z0 + z1 + z2) * 0.3333, pr, pg, pb);
          } else this.triMist = 0;
        } else this.triMist = 0;
        this.capture(
          (lax * c - lay * s) * scale + tx, (lax * s + lay * c) * scale + ty, laz * scale + tz,
          (lbx * c - lby * s) * scale + tx, (lbx * s + lby * c) * scale + ty, lbz * scale + tz,
          (lcx * c - lcy * s) * scale + tx, (lcx * s + lcy * c) * scale + ty, lcz * scale + tz,
          r, g, b, this.lights, null, emit, spec, shin, sunMul, maxPointsTier(z0, z1, z2), this.stipple);
        continue;
      }
      let wx = 0, wy = 0, wmz = 0;
      if (hasLights) {
        const wnx = nxL * c - nyL * s, wny = nxL * s + nyL * c;
        const lmx = pmCent[mo], lmy = pmCent[mo + 1], lmz = pmCent[mo + 2];
        wx = (lmx * c - lmy * s) * scale + tx;
        wy = (lmx * s + lmy * c) * scale + ty;
        wmz = lmz * scale + tz;
        const farPts = z0 > 420 && z1 > 420 && z2 > 420;
        const midPts = !farPts && z0 > 300 && z1 > 300 && z2 > 300;
        this.litAt(cam, wnx, wny, nzL, wx, wy, wmz, LIT_SCRATCH, farPts ? 0 : midPts ? 4 : 8, spec, shin, sunMul);
        const lr = LIT_SCRATCH.lr, lg = LIT_SCRATCH.lg, lb = LIT_SCRATCH.lb;
        const sr = LIT_SCRATCH.sr, sg = LIT_SCRATCH.sg, sb = LIT_SCRATCH.sb;
        const rr = r * lr + r * emit + sr * 255, gg = g * lg + g * emit + sg * 255, bb = b * lb + b * emit + sb * 255;
        if (this.glow) this.triGlow = glowOf(r, g, b, rr, gg, bb, emit, this.glowFloor);
        r = rr >= maxCh ? maxCh : Math.round(rr);
        g = gg >= maxCh ? maxCh : Math.round(gg);
        b = bb >= maxCh ? maxCh : Math.round(bb);
      } else {
        this.triGlow = this.glowPaint;
        if (mist) {
          const lmx = pmCent[mo], lmy = pmCent[mo + 1], lmz = pmCent[mo + 2];
          wx = (lmx * c - lmy * s) * scale + tx;
          wy = (lmx * s + lmy * c) * scale + ty;
          wmz = lmz * scale + tz;
        }
      }
      if (mist && wmz < mist.top) {
        this.evalMist(wx, wy, wmz, (z0 + z1 + z2) * 0.3333, hasLights ? (LIT_SCRATCH.pr ?? 0) : 0, hasLights ? (LIT_SCRATCH.pg ?? 0) : 0, hasLights ? (LIT_SCRATCH.pb ?? 0) : 0);
      } else this.triMist = 0;

      // Near-plane crossing: record the original tri (see drawTri).
      this.capture(
        (lax * c - lay * s) * scale + tx, (lax * s + lay * c) * scale + ty, laz * scale + tz,
        (lbx * c - lby * s) * scale + tx, (lbx * s + lby * c) * scale + ty, lbz * scale + tz,
        (lcx * c - lcy * s) * scale + tx, (lcx * s + lcy * c) * scale + ty, lcz * scale + tz,
        noTint ? pcol[mo] : Math.min(255, Math.round(pcol[mo] * tint)),
        noTint ? pcol[mo + 1] : Math.min(255, Math.round(pcol[mo + 1] * tint)),
        noTint ? pcol[mo + 2] : Math.min(255, Math.round(pcol[mo + 2] * tint)),
        this.lights, null, emit, spec, shin, sunMul, maxPointsTier(z0, z1, z2), this.stipple);
      const pts: ClipV[] = [{ x: x0, y: y0, z: z0 }, { x: x1, y: y1, z: z1 }, { x: x2, y: y2, z: z2 }];
      const out: ClipV[] = [];
      for (let k = 0; k < 3; k++) {
        const a = pts[k], d = pts[(k + 1) % 3];
        const aIn = a.z >= near, dIn = d.z >= near;
        if (aIn) out.push(a);
        if (aIn !== dIn) {
          const tt = (near - a.z) / (d.z - a.z);
          out.push({ x: a.x + (d.x - a.x) * tt, y: a.y + (d.y - a.y) * tt, z: near });
        }
      }
      const o = out[0];
      for (let k = 1; k + 1 < out.length; k++) {
        const p = out[k], q = out[k + 1];
        this.rasterCamTri(cam, o.x, o.y, o.z, p.x, p.y, p.z, q.x, q.y, q.z, r, g, b, false);
      }
    }
  }

  /**
   * Draw a Mesh3D with a full pose, pivoting on its bounding-sphere centre:
   * `roll` tips it about the forward (+Y) axis, `pitch` about the side (+X)
   * axis, then `yaw` turns it about +Z. For riders mid-flip; static props
   * should use `drawMesh`.
   */
  drawMeshPose(cam: Cam3D, mesh: Mesh3D, tx: number, ty: number, tz: number, yaw: number, pitch: number, roll: number, scale = 1): void {
    if (pitch === 0 && roll === 0) {
      this.drawMesh(cam, mesh, tx, ty, tz, yaw, scale);
      return;
    }
    const pz = mesh.cz;
    const wz = tz + pz * scale;
    if (this.sphereHidden(cam, tx, ty, wz, mesh.rad * scale)) return;
    // R = Rz(yaw) · Rx(pitch) · Ry(roll)
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);
    const m00 = cy * cr - sy * sp * sr, m01 = -sy * cp, m02 = cy * sr + sy * sp * cr;
    const m10 = sy * cr + cy * sp * sr, m11 = cy * cp, m12 = sy * sr - cy * sp * cr;
    const m20 = -cp * sr, m21 = sp, m22 = cp * cr;
    const k = scale;
    if (this.gpuOnly && this.drawResidentMesh && !this.stipple) {
      const m = RESIDENT_TRANSFORM;
      m[0] = m00 * k; m[1] = m01 * k; m[2] = m02 * k; m[3] = tx - m02 * pz * k;
      m[4] = m10 * k; m[5] = m11 * k; m[6] = m12 * k; m[7] = ty - m12 * pz * k;
      m[8] = m20 * k; m[9] = m21 * k; m[10] = m22 * k; m[11] = wz - m22 * pz * k;
      if (this.drawResidentMesh(mesh, m, 1, 0, 1, this.lights !== null, 0, 0, 0, 0, 0, 0)) return;
    }
    const tris = mesh.tris;
    for (let i = 0; i < tris.length; i++) {
      const t = tris[i];
      const az = t.az - pz, bz = t.bz - pz, cz = t.cz - pz;
      this.drawTri(
        cam,
        (m00 * t.ax + m01 * t.ay + m02 * az) * k + tx, (m10 * t.ax + m11 * t.ay + m12 * az) * k + ty, (m20 * t.ax + m21 * t.ay + m22 * az) * k + wz,
        (m00 * t.bx + m01 * t.by + m02 * bz) * k + tx, (m10 * t.bx + m11 * t.by + m12 * bz) * k + ty, (m20 * t.bx + m21 * t.by + m22 * bz) * k + wz,
        (m00 * t.cx + m01 * t.cy + m02 * cz) * k + tx, (m10 * t.cx + m11 * t.cy + m12 * cz) * k + ty, (m20 * t.cx + m21 * t.cy + m22 * cz) * k + wz,
        t.r, t.g, t.b,
      );
    }
  }

  /**
   * An axis-aligned box (no bottom face), for posts, gates and banners.
   * `flat` skips the baked face shades so the forward light rig does the
   * shading instead; `emit` adds unlit glow on top (lamp heads). Default
   * keeps the legacy baked look.
   */
  drawBox(cam: Cam3D, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, g: number, b: number, flat = false, emit = 0): void {
    if (this.prof) this.prof.add("box");
    if (this.gpuOnly) {
      const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
      const radius = Math.sqrt(dx * dx + dy * dy + dz * dz) * 0.5;
      if (this.sphereHidden(cam, x0 + dx * 0.5, y0 + dy * 0.5, z0 + dz * 0.5, radius)) {
        this.recordCam = cam;
        // Off-screen geometry still casts shadows. Write the same faces
        // straight to the caster buffer without projecting each triangle.
        if (this.casting) {
          const base = this.casterCount * 9;
          const end = base + BOX_TRIANGLES.length * 3;
          if (end > this.casterPos.length) {
            const grown = new Float32Array(Math.max(end, this.casterPos.length * 2));
            grown.set(this.casterPos);
            this.casterPos = grown;
          }
          const vertices = this.casterPos;
          let i = base;
          for (const corner of BOX_TRIANGLES) {
            vertices[i++] = corner & 1 ? x1 : x0;
            vertices[i++] = corner & 2 ? y1 : y0;
            vertices[i++] = corner & 4 ? z1 : z0;
          }
          this.casterCount += BOX_TRIANGLES.length / 3;
        }
        return;
      }
    }
    // For a box entirely in front of the near plane, the eye's side of
    // each face determines its winding. Keep back faces in the shadow
    // stream in draw order, without projecting six vertices per face.
    const reject = this.gpuOnly && x1 > x0 && y1 > y0 && z1 > z0 &&
      ((cam.fx > 0 ? x0 : x1) - cam.ex) * cam.fx +
      ((cam.fy > 0 ? y0 : y1) - cam.ey) * cam.fy +
      ((cam.fz > 0 ? z0 : z1) - cam.ez) * cam.fz > cam.near;
    const cast = reject && this.casting;
    const cap = reject && this.record === this.gpuRecordArr ? this.captureGpuTriangle : null;
    if (cap) {
      this.recordCam = cam;
      const effEmit = emit === 0 && this.glowPaint > 0 ? this.glowPaint / 255 : emit;
      const lit = this.lights !== null;
      const quad: NonNullable<typeof this.captureGpuQuad> = this.captureGpuQuad ??
        ((ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, qr, qg, qb, e, l) => {
          cap(ax, ay, az, bx, by, bz, cx, cy, cz, qr, qg, qb, e, 1, l);
          cap(ax, ay, az, cx, cy, cz, dx, dy, dz, qr, qg, qb, e, 1, l);
        });
      // top (+Z)
      if (cam.ez < z1) {
        if (cast) { this.cast(x0, y0, z1, x1, y0, z1, x1, y1, z1); this.cast(x0, y0, z1, x1, y1, z1, x0, y1, z1); }
      } else {
        quad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, r, g, b, effEmit, lit);
      }
      // front/back (+-y)
      const fr = flat ? r : Math.round(r * 0.84), fg = flat ? g : Math.round(g * 0.84), fb = flat ? b : Math.round(b * 0.84);
      if (cam.ey > y0) {
        if (cast) { this.cast(x0, y0, z0, x1, y0, z0, x1, y0, z1); this.cast(x0, y0, z0, x1, y0, z1, x0, y0, z1); }
      } else {
        quad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, fr, fg, fb, effEmit, lit);
      }
      if (cam.ey < y1) {
        if (cast) { this.cast(x1, y1, z0, x0, y1, z0, x0, y1, z1); this.cast(x1, y1, z0, x0, y1, z1, x1, y1, z1); }
      } else {
        quad(x1, y1, z0, x0, y1, z0, x0, y1, z1, x1, y1, z1, fr, fg, fb, effEmit, lit);
      }
      // sides (+-x)
      const sr = flat ? r : Math.round(r * 0.72), sg = flat ? g : Math.round(g * 0.72), sb = flat ? b : Math.round(b * 0.72);
      if (cam.ex > x0) {
        if (cast) { this.cast(x0, y1, z0, x0, y0, z0, x0, y0, z1); this.cast(x0, y1, z0, x0, y0, z1, x0, y1, z1); }
      } else {
        quad(x0, y1, z0, x0, y0, z0, x0, y0, z1, x0, y1, z1, sr, sg, sb, effEmit, lit);
      }
      if (cam.ex < x1) {
        if (cast) { this.cast(x1, y0, z0, x1, y1, z0, x1, y1, z1); this.cast(x1, y0, z0, x1, y1, z1, x1, y0, z1); }
      } else {
        quad(x1, y0, z0, x1, y1, z0, x1, y1, z1, x1, y0, z1, sr, sg, sb, effEmit, lit);
      }
      return;
    }
    const sh = (v: number, k: number) => Math.round(v * k);
    // top (+Z)
    if (reject && cam.ez < z1) {
      if (cast) {
        this.cast(x0, y0, z1, x1, y0, z1, x1, y1, z1);
        this.cast(x0, y0, z1, x1, y1, z1, x0, y1, z1);
      }
    } else {
      this.drawTri(cam, x0, y0, z1, x1, y0, z1, x1, y1, z1, r, g, b, false, null, emit);
      this.drawTri(cam, x0, y0, z1, x1, y1, z1, x0, y1, z1, r, g, b, false, null, emit);
    }
    // front/back (+-y)
    const fr = flat ? r : sh(r, 0.84), fg = flat ? g : sh(g, 0.84), fb = flat ? b : sh(b, 0.84);
    if (reject && cam.ey > y0) {
      if (cast) {
        this.cast(x0, y0, z0, x1, y0, z0, x1, y0, z1);
        this.cast(x0, y0, z0, x1, y0, z1, x0, y0, z1);
      }
    } else {
      this.drawTri(cam, x0, y0, z0, x1, y0, z0, x1, y0, z1, fr, fg, fb, false, null, emit);
      this.drawTri(cam, x0, y0, z0, x1, y0, z1, x0, y0, z1, fr, fg, fb, false, null, emit);
    }
    if (reject && cam.ey < y1) {
      if (cast) {
        this.cast(x1, y1, z0, x0, y1, z0, x0, y1, z1);
        this.cast(x1, y1, z0, x0, y1, z1, x1, y1, z1);
      }
    } else {
      this.drawTri(cam, x1, y1, z0, x0, y1, z0, x0, y1, z1, fr, fg, fb, false, null, emit);
      this.drawTri(cam, x1, y1, z0, x0, y1, z1, x1, y1, z1, fr, fg, fb, false, null, emit);
    }
    // sides (+-x)
    const sr = flat ? r : sh(r, 0.72), sg = flat ? g : sh(g, 0.72), sb = flat ? b : sh(b, 0.72);
    if (reject && cam.ex > x0) {
      if (cast) {
        this.cast(x0, y1, z0, x0, y0, z0, x0, y0, z1);
        this.cast(x0, y1, z0, x0, y0, z1, x0, y1, z1);
      }
    } else {
      this.drawTri(cam, x0, y1, z0, x0, y0, z0, x0, y0, z1, sr, sg, sb, false, null, emit);
      this.drawTri(cam, x0, y1, z0, x0, y0, z1, x0, y1, z1, sr, sg, sb, false, null, emit);
    }
    if (reject && cam.ex < x1) {
      if (cast) {
        this.cast(x1, y0, z0, x1, y1, z0, x1, y1, z1);
        this.cast(x1, y0, z0, x1, y1, z1, x1, y0, z1);
      }
    } else {
      this.drawTri(cam, x1, y0, z0, x1, y1, z0, x1, y1, z1, sr, sg, sb, false, null, emit);
      this.drawTri(cam, x1, y0, z0, x1, y1, z1, x1, y0, z1, sr, sg, sb, false, null, emit);
    }
  }

  /** Draw a camera-facing glowing 3D quad ribbon between world points A and B (slice 34a). */
  drawRibbon(
    cam: Cam3D,
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    halfWidth: number,
    r: number, g: number, b: number,
    glow = 0,
  ): void {
    if (halfWidth <= 0) return;
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    const vx = (ax + bx) * 0.5 - cam.ex;
    const vy = (ay + by) * 0.5 - cam.ey;
    const vz = (az + bz) * 0.5 - cam.ez;
    let px = dy * vz - dz * vy;
    let py = dz * vx - dx * vz;
    let pz = dx * vy - dy * vx;
    const pl = Math.sqrt(px * px + py * py + pz * pz);
    if (pl < 1e-6) return;
    const s = halfWidth / pl;
    px *= s; py *= s; pz *= s;
    const prevLights = this.lights;
    const prevGlow = this.glowPaint;
    this.lights = null;
    this.glowPaint = glow;
    this.drawTri(cam, ax - px, ay - py, az - pz, ax + px, ay + py, az + pz, bx + px, by + py, bz + pz, r, g, b, true);
    this.drawTri(cam, ax - px, ay - py, az - pz, bx + px, by + py, bz + pz, bx - px, by - py, bz - pz, r, g, b, true);
    this.lights = prevLights;
    this.glowPaint = prevGlow;
  }

  /** Draw a ground-hugging octagonal shadow fan under an airborne or grounded entity. */
  drawGroundShadow(
    cam: Cam3D,
    wx: number,
    wy: number,
    zAt: (x: number, y: number) => number,
    rad: number,
    r = 16,
    g = 22,
    b = 34,
    maxDrop = 14,
  ): void {
    if (this.prof) this.prof.add("shadow");
    const cz = zAt(wx, wy);
    const z = cz + 0.35;
    // Fans smaller than ~3 framebuffer pixels contribute nothing: skip the
    // heightfield walk, the light eval and all 8 tris (distant debris, wisps).
    const sdx = wx - cam.ex, sdy = wy - cam.ey, sdz = z - cam.ez;
    const sdepth = sdx * cam.fx + sdy * cam.fy + sdz * cam.fz;
    if (sdepth > 0 && (rad * cam.focal) / sdepth < 3) return;
    for (let i = 0; i < 8; i++) {
      const vx = wx + SHADOW_COS[i] * rad;
      const vy = wy + SHADOW_SIN[i] * rad;
      if (cz - zAt(vx, vy) > maxDrop) return;
      SHADOW_RX[i] = vx;
      SHADOW_RY[i] = vy;
    }
    let pre: LitRGB | null = null;
    if (this.lights) {
      this.litAt(cam, 0, 0, 1, wx, wy, z, LIT_SCRATCH);
      pre = LIT_SCRATCH;
    }
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) & 7;
      this.drawTri(cam, wx, wy, z, SHADOW_RX[i], SHADOW_RY[i], z, SHADOW_RX[j], SHADOW_RY[j], z, r, g, b, true, pre);
    }
  }

  /**
   * Forward N·L for one surface point with a known normal: flips the normal
   * toward the viewer for double-sided surfaces, then evaluates ambient +
   * sun + up to 8 point lights into `out`. Point falloff is
   * `(1 - d/range)^1.5` (near the old `lightAt` curve, no pow() per light),
   * blended 45% omnidirectional / 55% directional so facets open up without
   * losing the hot-core pools. `spec`/`shin` add a Blinn-Phong sun glint
   * (sun-only: fire shimmer on water stays screen-space); skipped when 0.
   */
  litAt(
    cam: Cam3D,
    nx: number, ny: number, nz: number,
    mx: number, my: number, mz: number,
    out: LitRGB,
    /** How many of the rig's point lights to evaluate (far/fogged tris pass 0). */
    maxPoints = 8,
    /** Blinn-Phong strength (0 = off). */
    spec = 0,
    /** Blinn-Phong shininess (tight sparkle vs broad sheen). */
    shin = 0,
    /** Sunlight multiplier for entities in terrain shadow (terrain itself passes 1). */
    sunMul = 1,
  ): void {
    if (this.prof) this.prof.add("lit");
    const L = this.lights!;
    if (nx * (mx - cam.ex) + ny * (my - cam.ey) + nz * (mz - cam.ez) > 0) {
      nx = -nx; ny = -ny; nz = -nz;
    }
    const sd = nx * L.sunDirX + ny * L.sunDirY + nz * L.sunDirZ;
    const sunF = (sd > 0 ? sd : 0) * sunMul;
    let pr = 0, pg = 0, pb = 0;
    const pts = L.points;
    const total = pts.length < 8 ? pts.length : 8;
    const n = maxPoints < total ? maxPoints : total;
    const ptR2 = this.ptR2, ptInvR = this.ptInvR;
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      const lx = p.x - mx, ly = p.y - my, lz = p.z - mz;
      const d2 = lx * lx + ly * ly + lz * lz;
      if (d2 >= ptR2[i]) continue;
      const d = Math.sqrt(d2);
      const u = Math.max(0, 1 - d * ptInvR[i]);
      const atten = p.intensity * u * Math.sqrt(u);
      if (atten <= 0.001) continue;
      let pd = d > 1e-6 ? (lx * nx + ly * ny + lz * nz) / d : 1;
      if (pd < 0) pd = 0;
      const f = atten * (0.45 + 0.55 * pd);
      pr += p.r * f;
      pg += p.g * f;
      pb += p.b * f;
    }
    let ambR = L.ambientR, ambG = L.ambientG, ambB = L.ambientB;
    if (L.groundR !== undefined) {
      const h = nz * 0.5 + 0.5;
      const gR = L.groundR;
      const gG = L.groundG ?? gR;
      const gB = L.groundB ?? gR;
      ambR = gR + (ambR - gR) * h;
      ambG = gG + (ambG - gG) * h;
      ambB = gB + (ambB - gB) * h;
    }
    let fillR = 0, fillG = 0, fillB = 0;
    if (L.fillDirX !== undefined && L.fillR !== undefined) {
      const fd = nx * L.fillDirX + ny * (L.fillDirY ?? 0) + nz * (L.fillDirZ ?? 0);
      if (fd > 0) {
        fillR = L.fillR * fd;
        fillG = (L.fillG ?? L.fillR) * fd;
        fillB = (L.fillB ?? L.fillR) * fd;
      }
    }
    out.lr = ambR + L.sunR * sunF + fillR + pr;
    out.lg = ambG + L.sunG * sunF + fillG + pg;
    out.lb = ambB + L.sunB * sunF + fillB + pb;
    out.pr = pr;
    out.pg = pg;
    out.pb = pb;
    out.sr = 0;
    out.sg = 0;
    out.sb = 0;
    if (spec > 0 && shin > 0 && sunF > 0) {
      const vx = cam.ex - mx, vy = cam.ey - my, vz = cam.ez - mz;
      const vl = Math.sqrt(vx * vx + vy * vy + vz * vz) || 1;
      const hx = L.sunDirX + vx / vl, hy = L.sunDirY + vy / vl, hz = L.sunDirZ + vz / vl;
      const hl = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
      const d = (nx * hx + ny * hy + nz * hz) / hl;
      if (d > 0) {
        const s = Math.pow(d, shin) * spec;
        out.sr = L.sunR * s;
        out.sg = L.sunG * s;
        out.sb = L.sunB * s;
      }
    }
  }

  private rasterCamTri(
    cam: Cam3D,
    cx0: number, cy0: number, cz0: number,
    cx1: number, cy1: number, cz1: number,
    cx2: number, cy2: number, cz2: number,
    r: number, g: number, b: number,
    doubleSided: boolean,
  ): void {
    const inv0 = cam.focal / cz0, inv1 = cam.focal / cz1, inv2 = cam.focal / cz2;
    const x0 = cam.hw + cx0 * inv0, y0 = cam.hh - cy0 * inv0;
    const x1 = cam.hw + cx1 * inv1, y1 = cam.hh - cy1 * inv1;
    const x2 = cam.hw + cx2 * inv2, y2 = cam.hh - cy2 * inv2;

    const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
    if (!doubleSided && area >= 0) return;
    if (area > -0.25 && area < 0.25) return;

    let minX = x0 < x1 ? (x0 < x2 ? x0 : x2) : (x1 < x2 ? x1 : x2);
    let maxX = x0 > x1 ? (x0 > x2 ? x0 : x2) : (x1 > x2 ? x1 : x2);
    minX = minX <= 0 ? 0 : Math.floor(minX);
    maxX = maxX >= this.w - 1 ? this.w - 1 : Math.ceil(maxX);
    if (minX > maxX) return;

    let minY = y0 < y1 ? (y0 < y2 ? y0 : y2) : (y1 < y2 ? y1 : y2);
    let maxY = y0 > y1 ? (y0 > y2 ? y0 : y2) : (y1 > y2 ? y1 : y2);
    minY = minY <= 0 ? 0 : Math.floor(minY);
    maxY = maxY >= this.h - 1 ? this.h - 1 : Math.ceil(maxY);
    if (minY > maxY) return;

    this.rasterProjected(x0, y0, cz0, x1, y1, cz1, x2, y2, cz2, area, minX, maxX, minY, maxY, r, g, b);
  }

  private rasterProjected(
    x0: number, y0: number, cz0: number,
    x1: number, y1: number, cz1: number,
    x2: number, y2: number, cz2: number,
    area: number,
    minX: number, maxX: number,
    minY: number, maxY: number,
    r: number, g: number, b: number,
  ): void {
    // Fog factor computed per triangle (fast & clean at retro pixel res).
    const avgZ = (cz0 + cz1 + cz2) * 0.3333;
    const fog = clamp((avgZ - this.fogStart) / (this.fogEnd - this.fogStart), 0, 0.85);
    const tm = this.triMist;
    if (tm > 0) {
      r += (this.triMistR - r) * tm; g += (this.triMistG - g) * tm; b += (this.triMistB - b) * tm;
    }
    const fr = (r + (this.fogR - r) * fog + 0.5) | 0;
    const fg = (g + (this.fogG - g) * fog + 0.5) | 0;
    const fb = (b + (this.fogB - b) * fog + 0.5) | 0;
    const packed = this.gradeLUT
      ? this.grade(fr, fg, fb)
      : ((255 << 24) | ((fb <= 0 ? 0 : fb >= 255 ? 255 : fb) << 16) | ((fg <= 0 ? 0 : fg >= 255 ? 255 : fg) << 8) | (fr <= 0 ? 0 : fr >= 255 ? 255 : fr)) >>> 0;
    const glow = this.glow;
    // Fog swallows glow the same way it swallows colour.
    const gv = glow ? Math.round(this.triGlow * (1 - fog)) : 0;
    if (gv > 0) this.glowDirty = true;

    const invArea = 1 / area;
    const w = this.w;
    const zbuf = this.zbuf;
    const buf32 = this.buf32;

    const a0 = (y1 - y2) * invArea, b0 = (x2 - x1) * invArea;
    const a1 = (y2 - y0) * invArea, b1 = (x0 - x2) * invArea;
    const a2 = -a0 - a1;

    const iz0 = 1 / cz0, iz1 = 1 / cz1, iz2 = 1 / cz2;
    const dz0 = iz0 - iz2, dz1 = iz1 - iz2;
    const dizdx = a0 * dz0 + a1 * dz1;
    const EPS = 0.001;
    const ia0 = a0 !== 0 ? 1 / a0 : 0, ia1 = a1 !== 0 ? 1 / a1 : 0, ia2 = a2 !== 0 ? 1 / a2 : 0;

    const py0 = minY + 0.5;
    let c0 = b0 * (py0 - y2) - a0 * x2;
    let c1 = b1 * (py0 - y0) - a1 * x0;
    const minLo = minX + 0.5, maxHi = maxX + 0.5;
    const stipple = this.stipple;

    if (stipple) {
      const d2iz = dizdx * 2;
      for (let y = minY; y <= maxY; y++, c0 += b0, c1 += b1) {
        const c2 = 1 - c0 - c1;
        let lo = minLo, hi = maxHi;
        if (a0 > 0) { const t = (-EPS - c0) * ia0; if (t > lo) lo = t; }
        else if (a0 < 0) { const t = (-EPS - c0) * ia0; if (t < hi) hi = t; }
        else if (c0 < -EPS) continue;
        if (a1 > 0) { const t = (-EPS - c1) * ia1; if (t > lo) lo = t; }
        else if (a1 < 0) { const t = (-EPS - c1) * ia1; if (t < hi) hi = t; }
        else if (c1 < -EPS) continue;
        if (a2 > 0) { const t = (-EPS - c2) * ia2; if (t > lo) lo = t; }
        else if (a2 < 0) { const t = (-EPS - c2) * ia2; if (t < hi) hi = t; }
        else if (c2 < -EPS) continue;
        if (lo > hi) continue;
        const ls = lo - 0.5, li = ls | 0;
        const xs = ls > li ? li + 1 : li;
        const xe = (hi - 0.5) | 0;
        if (xs > xe) continue;
        const skip = (xs + y) & 1;
        const px = xs + skip + 0.5;
        let iz = iz2 + (a0 * px + c0) * dz0 + (a1 * px + c1) * dz1;
        const row = y * w;
        for (let idx = row + xs + skip, end = row + xe; idx <= end; idx += 2) {
          if (iz > zbuf[idx]) {
            zbuf[idx] = iz;
            buf32[idx] = packed;
            if (glow) glow[idx] = gv;
          }
          iz += d2iz;
        }
      }
      return;
    }

    if (glow) {
      for (let y = minY; y <= maxY; y++, c0 += b0, c1 += b1) {
        const c2 = 1 - c0 - c1;
        let lo = minLo, hi = maxHi;
        if (a0 > 0) { const t = (-EPS - c0) * ia0; if (t > lo) lo = t; }
        else if (a0 < 0) { const t = (-EPS - c0) * ia0; if (t < hi) hi = t; }
        else if (c0 < -EPS) continue;
        if (a1 > 0) { const t = (-EPS - c1) * ia1; if (t > lo) lo = t; }
        else if (a1 < 0) { const t = (-EPS - c1) * ia1; if (t < hi) hi = t; }
        else if (c1 < -EPS) continue;
        if (a2 > 0) { const t = (-EPS - c2) * ia2; if (t > lo) lo = t; }
        else if (a2 < 0) { const t = (-EPS - c2) * ia2; if (t < hi) hi = t; }
        else if (c2 < -EPS) continue;
        if (lo > hi) continue;
        const ls = lo - 0.5, li = ls | 0;
        const xs = ls > li ? li + 1 : li;
        const xe = (hi - 0.5) | 0;
        if (xs > xe) continue;
        const px = xs + 0.5;
        let iz = iz2 + (a0 * px + c0) * dz0 + (a1 * px + c1) * dz1;
        const row = y * w;
        for (let idx = row + xs, end = row + xe; idx <= end; idx++) {
          if (iz > zbuf[idx]) {
            zbuf[idx] = iz;
            buf32[idx] = packed;
            glow[idx] = gv;
          }
          iz += dizdx;
        }
      }
      return;
    }

    for (let y = minY; y <= maxY; y++, c0 += b0, c1 += b1) {
      const c2 = 1 - c0 - c1;
      let lo = minLo, hi = maxHi;
      if (a0 > 0) { const t = (-EPS - c0) * ia0; if (t > lo) lo = t; }
      else if (a0 < 0) { const t = (-EPS - c0) * ia0; if (t < hi) hi = t; }
      else if (c0 < -EPS) continue;
      if (a1 > 0) { const t = (-EPS - c1) * ia1; if (t > lo) lo = t; }
      else if (a1 < 0) { const t = (-EPS - c1) * ia1; if (t < hi) hi = t; }
      else if (c1 < -EPS) continue;
      if (a2 > 0) { const t = (-EPS - c2) * ia2; if (t > lo) lo = t; }
      else if (a2 < 0) { const t = (-EPS - c2) * ia2; if (t < hi) hi = t; }
      else if (c2 < -EPS) continue;
      if (lo > hi) continue;
      const ls = lo - 0.5, li = ls | 0;
      const xs = ls > li ? li + 1 : li;
      const xe = (hi - 0.5) | 0;
      if (xs > xe) continue;
      const px = xs + 0.5;
      let iz = iz2 + (a0 * px + c0) * dz0 + (a1 * px + c1) * dz1;
      const row = y * w;
      for (let idx = row + xs, end = row + xe; idx <= end; idx++) {
        if (iz > zbuf[idx]) {
          zbuf[idx] = iz;
          buf32[idx] = packed;
        }
        iz += dizdx;
      }
    }
  }
}
