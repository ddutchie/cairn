/**
 * Shared 3D voxel particle & procedural emitter system for Framebuffer3D games.
 *
 * Complements the 2D `particles.ts` batch with depth-tested, self-luminous or
 * forward-lit 3D voxel cubes:
 * - `drawVoxelFlame`: stateless 4-layer voxel fire (core, body, sparks, smoke)
 * - `drawVoxelPlume`: stateless continuous rising column (chimney smoke,
 *   volcano fumes, shrine motes, lantern embers, ghost wisps)
 * - `VoxelParticles`: fixed-capacity, allocation-free 3D particle pool for
 *   dynamic bursts and sprays (snow roosts, rail sparks, hit pops, dust puffs)
 *
 * Pure TypeScript, zero DOM/Node APIs.
 */

import type { Cam3D, Framebuffer3D } from "./raster3d";
import { mulberry32 } from "./terrain";

export type RGB = readonly [number, number, number];

export interface VoxelFlameOpts {
  x: number;
  y: number;
  baseZ: number;
  size?: number;
  heat?: number;
  glowK?: number;
  daylight?: number;
  windX?: number;
  windY?: number;
  t: number;
  calm?: boolean;
  emberBed?: boolean;
  smoke?: boolean;
  /** A small decorative flame (one of many): a core, two body cubes and a spark. */
  lite?: boolean;
}

export interface VoxelPlumeOpts {
  x: number;
  y: number;
  baseZ: number;
  count?: number;
  height?: number;
  spread?: number;
  size?: number;
  endSize?: number;
  speed?: number;
  windX?: number;
  windY?: number;
  color: RGB;
  tipColor?: RGB;
  glow?: number;
  stipple?: boolean;
  spiral?: number;
  t: number;
  calm?: boolean;
}

export interface VoxelSpawnOpts {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  grav?: number;
  drag?: number;
  life: number;
  size: number;
  endSize?: number;
  r: number;
  g: number;
  b: number;
  glow?: number;
  lit?: boolean;
  stipple?: boolean;
  floorZ?: number;
}

export interface VoxelBurstOpts {
  speed?: number;
  lift?: number;
  grav?: number;
  drag?: number;
  size?: number;
  endSize?: number;
  life?: number;
  glow?: number;
  lit?: boolean;
  stipple?: boolean;
  floorZ?: number;
}

export interface VoxelSprayOpts {
  spread?: number;
  grav?: number;
  drag?: number;
  size?: number;
  endSize?: number;
  life?: number;
  glow?: number;
  lit?: boolean;
  stipple?: boolean;
  floorZ?: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function drawCube(
  fb: Framebuffer3D,
  cam: Cam3D,
  x: number,
  y: number,
  z: number,
  hs: number,
  hz: number,
  r: number,
  g: number,
  b: number,
  glow: number,
  emit = glow / 255,
): void {
  fb.glowPaint = glow;
  // The same heat reaches the GPU emissive channel (recorded per-tri), so
  // voxel flames/plumes bloom on WebGL instead of only in the CPU buffer.
  fb.drawBox(cam, x - hs, y - hs, z - hz, x + hs, y + hs, z + hz, r, g, b, false, emit);
}

/**
 * Draw a multi-layer 3D voxel flame directly inside `fb` using faceted boxes:
 * cream-yellow hot core, rising amber/orange staggered body blocks, detached
 * ember sparks, and optional cool smoke voxels above the crown.
 */
export function drawVoxelFlame(fb: Framebuffer3D, cam: Cam3D, o: VoxelFlameOpts): void {
  const prevLights = fb.lights;
  const prevMist = fb.mist;
  const prevGlow = fb.glowPaint;
  const prevStipple = fb.stipple;
  fb.setLights(null);
  fb.mist = null;
  fb.stipple = false;

  const size = o.size ?? 1;
  const heat = clamp01(o.heat ?? 1);
  const glowK = clamp01(o.glowK ?? 1);
  const daylight = clamp01(o.daylight ?? 0.5);
  const windX = o.windX ?? 0;
  const windY = o.windY ?? 0;
  const t = o.calm ? 12 : o.t;
  const S = size * (0.68 + 0.44 * heat);
  const H = (10 + 13 * heat) * size;
  const seed = o.x * 0.13 + o.y * 0.19;

  const heatGlow = 0.65 + 0.35 * heat;
  const coreGlow = Math.round((24 + 210 * glowK) * heatGlow);
  const bodyGlow = Math.round((16 + 154 * glowK) * heatGlow);
  const tipGlow = Math.round((10 + 96 * glowK) * heatGlow);

  // Layer A: Hot cream-yellow base core nestled in the logs + pulsing shoulders
  drawCube(fb, cam, o.x, o.y, o.baseZ + 2.1 * S, 2.35 * S, 2.3 * S, 255, 244, 175, coreGlow);
  const shoulderN = o.lite ? 0 : size >= 0.6 ? 2 : 1;
  for (let i = 0; i < shoulderN; i++) {
    const ang = i * 2.39996 + seed + Math.sin(t * 0.11 + i) * 0.25;
    const off = 1.85 * S;
    const bx = o.x + Math.cos(ang) * off;
    const by = o.y + Math.sin(ang) * off * 0.85;
    const bob = Math.sin(t * 0.22 + i * 2.1 + seed) * 0.55 * S;
    if (i === 0) drawCube(fb, cam, bx, by, o.baseZ + 2.4 * S + bob, 1.85 * S, 1.9 * S, 255, 222, 108, coreGlow);
    else drawCube(fb, cam, bx, by, o.baseZ + 2.2 * S + bob, 1.85 * S, 1.9 * S, 255, 204, 80, coreGlow);
  }
  if ((o.emberBed ?? true) && size >= 0.6) {
    for (let i = 0; i < 2; i++) {
      const ang = seed + 1.1 + i * 3.14;
      drawCube(fb, cam, o.x + Math.cos(ang) * 2.6 * size, o.y + Math.sin(ang) * 2.2 * size, o.baseZ - 0.5, 1.45 * size, 0.75 * size, 255, 118, 32, bodyGlow);
    }
  }

  // Layer B: Rising staggered flame body cubes tapering upward
  const bodyN = o.lite ? 2 : size >= 0.9 ? 8 : size >= 0.6 ? 6 : 3;
  for (let i = 0; i < bodyN; i++) {
    const u = (t * (0.028 + (i % 3) * 0.006) + i * 0.371 + Math.abs(seed)) % 1;
    const ang = i * 2.39996 + seed + u * 0.9;
    const rad = (3.2 * (1 - u * 0.82) + Math.sin(u * 6.28 + i) * 0.35) * S;
    const bx = o.x + Math.cos(ang) * rad + windX * u * u * size;
    const by = o.y + Math.sin(ang) * rad + windY * u * u * size;
    const bz = o.baseZ + 1.4 * S + u * H * 0.92;
    const hs = 2.15 * (1 - u * 0.52) * S;
    const hz = hs * (1.05 + u * 0.2);
    let r = 224, g = 72, b = 20;
    if (u < 0.25) { r = 255; g = 226; b = 102; }
    else if (u < 0.55) { r = 255; g = 174; b = 46; }
    else if (u < 0.82) { r = 248; g = 118; b = 26; }
    drawCube(fb, cam, bx, by, bz, hs, hz, r, g, b, u < 0.55 ? bodyGlow : tipGlow);
  }

  // Layer C: Detached rising ember/spark cubes
  const sparkN = size >= 0.9 ? 4 : size >= 0.6 ? 2 : 1;
  for (let i = 0; i < sparkN; i++) {
    const u = (t * (0.022 + i * 0.004) + i * 0.29 + Math.abs(seed) * 0.7) % 1;
    const ang = i * 1.9 + seed + u * 2.4;
    const rad = (2.2 + u * 2.6) * S * (i === 0 ? 0.35 : 1);
    const sx = o.x + Math.cos(ang) * rad + windX * (0.6 + u) * size;
    const sy = o.y + Math.sin(ang) * rad + windY * (0.6 + u) * size;
    const sz = o.baseZ + H * (0.55 + u * 0.78);
    const hs = Math.max(0.55, (1.0 - u * 0.45) * S);
    if (i % 2 === 0) drawCube(fb, cam, sx, sy, sz, hs, hs, 255, 184, 58, tipGlow);
    else drawCube(fb, cam, sx, sy, sz, hs, hs, 255, 118, 28, tipGlow);
  }

  // Layer D: Tiny cool blue-grey smoke voxels above crown
  const smokeN = (o.smoke ?? true) ? (size >= 0.9 ? 3 : size >= 0.6 ? 1 : 0) : 0;
  if (smokeN > 0) {
    const sr = Math.round(72 + 44 * daylight);
    const sg = Math.round(92 + 52 * daylight);
    const sb = Math.round(112 + 56 * daylight);
    for (let i = 0; i < smokeN; i++) {
      const u = (t * 0.014 + i * 0.33 + Math.abs(seed) * 0.5) % 1;
      const sx = o.x + Math.sin(u * 4 + i * 2.1 + seed) * 1.3 * size + windX * (1.0 + u * 1.1) * size;
      const sy = o.y + Math.cos(u * 3.5 + i * 1.7) * 0.9 * size + windY * (1.0 + u * 1.1) * size;
      const sz = o.baseZ + H * (1.02 + u * 0.58);
      const hs = (0.75 + u * 0.35) * size;
      drawCube(fb, cam, sx, sy, sz, hs, hs, sr, sg, sb, 0);
    }
  }

  fb.glowPaint = prevGlow;
  fb.stipple = prevStipple;
  fb.mist = prevMist;
  fb.setLights(prevLights);
}

/**
 * Draw a stateless rising column or spiral plume of 3D voxel cubes
 * (chimney smoke, volcano summit fumes, shrine motes, lantern sparks, ghost wisps).
 */
export function drawVoxelPlume(fb: Framebuffer3D, cam: Cam3D, o: VoxelPlumeOpts): void {
  const count = o.count ?? 5;
  if (count <= 0) return;

  const prevLights = fb.lights;
  const prevMist = fb.mist;
  const prevGlow = fb.glowPaint;
  const prevStipple = fb.stipple;
  fb.setLights(null);
  fb.mist = null;
  fb.stipple = o.stipple ?? false;

  const height = o.height ?? 24;
  const spread = o.spread ?? 2;
  const s0 = o.size ?? 1.1;
  const s1 = o.endSize ?? s0 * 0.6;
  const speed = o.speed ?? 0.016;
  const windX = o.windX ?? 0;
  const windY = o.windY ?? 0;
  const spiral = o.spiral ?? 0;
  const baseGlow = o.glow ?? 0;
  const c0 = o.color;
  const c1 = o.tipColor ?? c0;
  const t = o.calm ? 12 : o.t;
  const seed = Math.abs(o.x * 0.17 + o.y * 0.23);

  for (let i = 0; i < count; i++) {
    const u = (t * speed + i / count + seed) % 1;
    let ox: number;
    let oy: number;
    if (spiral > 0) {
      const ang = i * 2.39996 + u * spiral + seed;
      const rad = spread * (0.4 + 0.6 * u);
      ox = Math.cos(ang) * rad;
      oy = Math.sin(ang) * rad;
    } else {
      ox = Math.sin(u * 4.5 + i * 2.1 + seed) * spread * (0.35 + 0.65 * u);
      oy = Math.cos(u * 3.8 + i * 1.7 + seed) * spread * (0.35 + 0.65 * u);
    }
    const px = o.x + ox + windX * u * u;
    const py = o.y + oy + windY * u * u;
    const pz = o.baseZ + u * height;
    const hs = s0 + (s1 - s0) * u;
    const r = Math.round(c0[0] + (c1[0] - c0[0]) * u);
    const g = Math.round(c0[1] + (c1[1] - c0[1]) * u);
    const b = Math.round(c0[2] + (c1[2] - c0[2]) * u);
    const glow = Math.round(baseGlow * (1 - u * 0.6));
    drawCube(fb, cam, px, py, pz, hs, hs, r, g, b, glow);
  }

  fb.glowPaint = prevGlow;
  fb.stipple = prevStipple;
  fb.mist = prevMist;
  fb.setLights(prevLights);
}

interface VoxelSlot {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  grav: number;
  drag: number;
  life: number;
  maxLife: number;
  size: number;
  endSize: number;
  r: number;
  g: number;
  b: number;
  glow: number;
  lit: boolean;
  stipple: boolean;
  floorZ: number;
}

function emptySlot(): VoxelSlot {
  return {
    x: 0, y: 0, z: 0,
    vx: 0, vy: 0, vz: 0,
    grav: 0, drag: 1,
    life: 0, maxLife: 1,
    size: 1, endSize: 1,
    r: 255, g: 255, b: 255,
    glow: 0, lit: false, stipple: false,
    floorZ: -1e9,
  };
}

/**
 * Fixed-capacity, allocation-free 3D voxel particle pool rendered through
 * `Framebuffer3D`. Supports both glowing unlit sparks/magic and forward-lit
 * terrain debris (snow roosts, dust puffs, wood/stone chips).
 */
export class VoxelParticles {
  private readonly rand: () => number;
  private readonly pool: VoxelSlot[];
  private active = 0;

  constructor(
    public readonly cap = 48,
    seed = 1337,
  ) {
    this.rand = mulberry32(seed);
    this.pool = Array.from({ length: Math.max(1, cap) }, emptySlot);
  }

  get count(): number {
    return this.active;
  }

  clear(): void {
    this.active = 0;
  }

  spawn(s: VoxelSpawnOpts): void {
    let slot: VoxelSlot;
    if (this.active < this.pool.length) {
      slot = this.pool[this.active++];
    } else {
      // Shift slot 0 out? Swapping slot 0 with oldest-ish overwritten keeps O(1) alloc-free.
      slot = this.pool[0];
    }
    slot.x = s.x;
    slot.y = s.y;
    slot.z = s.z;
    slot.vx = s.vx;
    slot.vy = s.vy;
    slot.vz = s.vz;
    slot.grav = s.grav ?? -0.08;
    slot.drag = s.drag ?? 0.96;
    slot.life = Math.max(1, Math.round(s.life));
    slot.maxLife = slot.life;
    slot.size = s.size;
    slot.endSize = s.endSize ?? s.size * 0.4;
    slot.r = s.r;
    slot.g = s.g;
    slot.b = s.b;
    slot.glow = s.glow ?? 0;
    slot.lit = s.lit ?? false;
    slot.stipple = s.stipple ?? false;
    slot.floorZ = s.floorZ ?? -1e9;
  }

  /** Radial 3D fountain burst of `n` voxel cubes from `(x, y, z)`. */
  burst(x: number, y: number, z: number, n: number, colors: readonly RGB[], opts: VoxelBurstOpts = {}): void {
    const speed = opts.speed ?? 1.6;
    const lift = opts.lift ?? 1.1;
    const baseSize = opts.size ?? 1.1;
    const life = opts.life ?? 18;
    for (let i = 0; i < n; i++) {
      const a = this.rand() * Math.PI * 2;
      const sp = (0.35 + this.rand() * 0.85) * speed;
      const col = colors[Math.floor(this.rand() * colors.length) % colors.length];
      this.spawn({
        x: x + (this.rand() - 0.5) * 2,
        y: y + (this.rand() - 0.5) * 2,
        z,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        vz: lift * (0.55 + this.rand() * 0.75),
        grav: opts.grav ?? -0.1,
        drag: opts.drag ?? 0.95,
        life: life + Math.floor(this.rand() * 6) - 3,
        size: baseSize * (0.8 + this.rand() * 0.4),
        endSize: opts.endSize ?? baseSize * 0.38,
        r: col[0],
        g: col[1],
        b: col[2],
        glow: opts.glow ?? 0,
        lit: opts.lit ?? false,
        stipple: opts.stipple ?? false,
        floorZ: opts.floorZ,
      });
    }
  }

  /** Directional jet spray of `n` voxel cubes along `(vx, vy, vz)`. */
  spray(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    n: number,
    colors: readonly RGB[],
    opts: VoxelSprayOpts = {},
  ): void {
    const spread = opts.spread ?? 0.7;
    const baseSize = opts.size ?? 1.0;
    const life = opts.life ?? 16;
    for (let i = 0; i < n; i++) {
      const col = colors[Math.floor(this.rand() * colors.length) % colors.length];
      this.spawn({
        x: x + (this.rand() - 0.5) * 1.5,
        y: y + (this.rand() - 0.5) * 1.5,
        z,
        vx: vx + (this.rand() - 0.5) * 2 * spread,
        vy: vy + (this.rand() - 0.5) * 2 * spread,
        vz: vz * (0.75 + this.rand() * 0.5) + (this.rand() - 0.5) * spread * 0.6,
        grav: opts.grav ?? -0.12,
        drag: opts.drag ?? 0.95,
        life: life + Math.floor(this.rand() * 4) - 2,
        size: baseSize * (0.82 + this.rand() * 0.36),
        endSize: opts.endSize ?? baseSize * 0.4,
        r: col[0],
        g: col[1],
        b: col[2],
        glow: opts.glow ?? 0,
        lit: opts.lit ?? false,
        stipple: opts.stipple ?? false,
        floorZ: opts.floorZ,
      });
    }
  }

  /** Advance active particles by `steps` frames with optional wind drift. */
  step(steps = 1, windX = 0, windY = 0, calm = false): void {
    const nSteps = Math.max(0, steps);
    if (nSteps === 0 || this.active === 0) return;
    for (let k = 0; k < nSteps; k++) {
      for (let i = this.active - 1; i >= 0; i--) {
        const p = this.pool[i];
        p.life--;
        if (p.life <= 0) {
          // Swap-with-last into inactive slot cleanly without allocation.
          const last = --this.active;
          if (i !== last) {
            const tmp = this.pool[i];
            this.pool[i] = this.pool[last];
            this.pool[last] = tmp;
          }
          continue;
        }
        if (calm) continue;
        p.vx = (p.vx + windX) * p.drag;
        p.vy = (p.vy + windY) * p.drag;
        p.vz = (p.vz + p.grav) * p.drag;
        p.x += p.vx;
        p.y += p.vy;
        p.z += p.vz;
        if (p.z < p.floorZ) {
          p.z = p.floorZ;
          if (p.vz < 0) p.vz = -p.vz * 0.25;
        }
      }
    }
  }

  /** Render all active particles as 3D faceted voxel cubes into `fb`. */
  draw(fb: Framebuffer3D, cam: Cam3D): void {
    if (this.active === 0) return;
    const prevLights = fb.lights;
    const prevMist = fb.mist;
    const prevGlow = fb.glowPaint;
    const prevStipple = fb.stipple;
    let lightsOn = prevLights !== null;
    fb.mist = null;

    for (let i = 0; i < this.active; i++) {
      const p = this.pool[i];
      if (p.lit) {
        if (!lightsOn && prevLights) {
          fb.setLights(prevLights);
          lightsOn = true;
        }
      } else if (lightsOn) {
        fb.setLights(null);
        lightsOn = false;
      }
      const age = 1 - p.life / p.maxLife;
      const hs = p.size + (p.endSize - p.size) * age;
      if (hs <= 0.1) continue;
      fb.stipple = p.stipple;
      fb.glowPaint = p.glow > 0 ? Math.round(p.glow * (1 - age * 0.6)) : 0;
      fb.drawBox(cam, p.x - hs, p.y - hs, p.z - hs, p.x + hs, p.y + hs, p.z + hs, p.r, p.g, p.b, false);
    }

    fb.glowPaint = prevGlow;
    fb.stipple = prevStipple;
    fb.mist = prevMist;
    fb.setLights(prevLights);
  }
}
