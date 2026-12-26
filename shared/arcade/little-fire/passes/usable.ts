/**
 * How the game shows what can be used: from across a room a band of light
 * sweeps over it now and then; within reach it is outlined, with a marker over
 * it. Both are drawn as geometry, so every renderer shows the same thing.
 */
import { clamp } from "../../pixel/kinds";
import type { Cam3D, Framebuffer3D, Mesh3D } from "../../pixel/raster3d";
import type { FrameCtx } from "./frame";

/** A usable thing as it is drawn. */
export interface UsableSpot { mesh: Mesh3D; x: number; y: number; z: number; yaw: number; scale: number }

/** A usable thing and how to show it. */
export interface Usable {
  spot: UsableSpot;
  /** The button acts on this one now, and whether it would work. */
  near: boolean;
  can: boolean;
  /** Not shown from afar: a secret, or a thing that already shines. */
  quiet?: boolean;
  /** No rim: its shape as drawn is not one still mesh. */
  bare?: boolean;
  /** No pointer: something else already hangs over it. */
  named?: boolean;
}

/** This pale light means "you can use this" and nothing else. */
const PALE = [232, 246, 255] as const;
const SPENT = [126, 122, 132] as const;
export const GLINT_PERIOD = 220;
const GLINT_TICKS = 48;
const BAND = 2.2, LIFT = 0.25, EDGE = 0.6;

interface Shape { hull: Float32Array; top: number }
const shapes = new WeakMap<Mesh3D, Shape>();

/** The mesh swollen by `EDGE`: seen from behind, it shows only as a rim. */
function shapeOf(mesh: Mesh3D): Shape {
  const known = shapes.get(mesh);
  if (known) return known;
  const key = (x: number, y: number, z: number) => `${Math.round(x * 50)},${Math.round(y * 50)},${Math.round(z * 50)}`;
  const push = new Map<string, [number, number, number]>();
  let top = 0;
  for (const t of mesh.tris) {
    const ux = t.bx - t.ax, uy = t.by - t.ay, uz = t.bz - t.az, vx = t.cx - t.ax, vy = t.cy - t.ay, vz = t.cz - t.az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
    for (const [x, y, z] of [[t.ax, t.ay, t.az], [t.bx, t.by, t.bz], [t.cx, t.cy, t.cz]]) {
      const at = key(x, y, z), sum = push.get(at) ?? [0, 0, 0];
      sum[0] += nx / l; sum[1] += ny / l; sum[2] += nz / l;
      push.set(at, sum);
      top = Math.max(top, z);
    }
  }
  const hull = new Float32Array(mesh.tris.length * 9);
  mesh.tris.forEach((t, i) => {
    [[t.ax, t.ay, t.az], [t.bx, t.by, t.bz], [t.cx, t.cy, t.cz]].forEach(([x, y, z], j) => {
      const n = push.get(key(x, y, z))!;
      hull[i * 9 + j * 3] = x + clamp(n[0], -1, 1) * EDGE;
      hull[i * 9 + j * 3 + 1] = y + clamp(n[1], -1, 1) * EDGE;
      hull[i * 9 + j * 3 + 2] = z + clamp(n[2], -1, 1) * EDGE;
    });
  });
  const shape = { hull, top };
  shapes.set(mesh, shape);
  return shape;
}

/** How far through its sweep a thing's glint is, 0 to 1, or null between sweeps. Neighbours take turns. */
export function glintAt(t: number, x: number, y: number): number | null {
  const at = (((t + x * 1.7 + y * 2.3) % GLINT_PERIOD) + GLINT_PERIOD) % GLINT_PERIOD;
  return at < GLINT_TICKS ? at / GLINT_TICKS : null;
}

/** Corners of the band as it is cut, x, y, z, d each: a triangle cut twice has at most five. */
const bandIn = new Float64Array(24), bandOut = new Float64Array(24);

/** The part of a convex polygon of `n` corners where `d` is at least `at` (`side` 1) or at most it (`side` -1). */
function cut(from: Float64Array, n: number, at: number, side: 1 | -1, to: Float64Array): number {
  let o = 0;
  for (let i = 0; i < n; i++) {
    const a = i * 4, b = (i + 1) % n * 4, da = (from[a + 3] - at) * side, db = (from[b + 3] - at) * side;
    if (da >= 0) { for (let j = 0; j < 4; j++) to[o + j] = from[a + j]; o += 4; }
    if (da >= 0 !== db >= 0) {
      const k = da / (da - db);
      for (let j = 0; j < 4; j++) to[o + j] = from[a + j] + (from[b + j] - from[a + j]) * k;
      o += 4;
    }
  }
  return o / 4;
}

function unlit(fb: Framebuffer3D, glow: number, draw: () => void): void {
  const { lights, glowPaint } = fb;
  fb.setLights(null);
  fb.glowPaint = glow;
  draw();
  fb.glowPaint = glowPaint;
  fb.setLights(lights);
}

/** A slanted band of light part-way (`k`, 0 to 1) across a thing. */
export function drawGlint(fb: Framebuffer3D, cam: Cam3D, s: UsableSpot, k: number): void {
  const c = Math.cos(s.yaw) * s.scale, n = Math.sin(s.yaw) * s.scale, rad = s.mesh.rad * s.scale, cz = s.z + s.mesh.cz * s.scale;
  const ax = cam.rx * 0.85 + cam.ux * 0.53, ay = cam.ry * 0.85 + cam.uy * 0.53, az = cam.rz * 0.85 + cam.uz * 0.53;
  const middle = (k * 2 - 1) * (rad + BAND), lo = middle - BAND, hi = middle + BAND;
  // The same sweep measured in the thing's own space, a shade wider: most facets are nowhere near the
  // band, and this passes over them before they are placed in the world.
  const la = ax * c + ay * n, lb = ay * c - ax * n, lc = az * s.scale, off = s.mesh.cz * lc;
  const under = lo + off - 0.01, over = hi + off + 0.01;
  unlit(fb, 0, () => {
    for (const t of s.mesh.tris) {
      const da = t.ax * la + t.ay * lb + t.az * lc, db = t.bx * la + t.by * lb + t.bz * lc, dc = t.cx * la + t.cy * lb + t.cz * lc;
      if ((da < under && db < under && dc < under) || (da > over && db > over && dc > over)) continue;
      const px = t.ax * c - t.ay * n + s.x, py = t.ax * n + t.ay * c + s.y, pz = t.az * s.scale + s.z;
      const qx = t.bx * c - t.by * n + s.x, qy = t.bx * n + t.by * c + s.y, qz = t.bz * s.scale + s.z;
      const rx = t.cx * c - t.cy * n + s.x, ry = t.cx * n + t.cy * c + s.y, rz = t.cz * s.scale + s.z;
      const pd = (px - s.x) * ax + (py - s.y) * ay + (pz - cz) * az, qd = (qx - s.x) * ax + (qy - s.y) * ay + (qz - cz) * az;
      const rd = (rx - s.x) * ax + (ry - s.y) * ay + (rz - cz) * az;
      if ((pd < lo && qd < lo && rd < lo) || (pd > hi && qd > hi && rd > hi)) continue;
      const ux = qx - px, uy = qy - py, uz = qz - pz, vx = rx - px, vy = ry - py, vz = rz - pz;
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (nx * (px - cam.ex) + ny * (py - cam.ey) + nz * (pz - cam.ez) >= 0) continue;
      const l = LIFT / (Math.hypot(nx, ny, nz) || 1);
      nx *= l; ny *= l; nz *= l;
      const p = bandIn;
      p[0] = px; p[1] = py; p[2] = pz; p[3] = pd; p[4] = qx; p[5] = qy; p[6] = qz; p[7] = qd; p[8] = rx; p[9] = ry; p[10] = rz; p[11] = rd;
      const end = cut(bandOut, cut(p, 3, lo, 1, bandOut), hi, -1, p) * 4;
      // The thing's own colour shows through, so it reads as light on it and not a stripe.
      const cr = t.r * 0.5 + PALE[0] * 0.4, cg = t.g * 0.5 + PALE[1] * 0.4, cb = t.b * 0.5 + PALE[2] * 0.4;
      for (let i = 8; i < end; i += 4) {
        fb.drawTri(cam, p[0] + nx, p[1] + ny, p[2] + nz, p[i - 4] + nx, p[i - 3] + ny, p[i - 2] + nz, p[i] + nx, p[i + 1] + ny, p[i + 2] + nz, cr, cg, cb, false);
      }
    }
  });
}

/** The last few rims where they stand in the world: usable things don't move, so each is placed once. */
const placed = new Map<string, { mesh: Mesh3D; hull: Float32Array }>();

function placedHull(s: UsableSpot): Float32Array {
  const key = `${s.x},${s.y},${s.z},${s.yaw},${s.scale}`, known = placed.get(key);
  if (known?.mesh === s.mesh) return known.hull;
  const from = shapeOf(s.mesh).hull, hull = new Float32Array(from.length), c = Math.cos(s.yaw) * s.scale, n = Math.sin(s.yaw) * s.scale;
  for (let i = 0; i < from.length; i += 3) {
    hull[i] = from[i] * c - from[i + 1] * n + s.x;
    hull[i + 1] = from[i] * n + from[i + 1] * c + s.y;
    hull[i + 2] = from[i + 2] * s.scale + s.z;
  }
  if (placed.size >= 48) placed.clear();
  placed.set(key, { mesh: s.mesh, hull });
  return hull;
}

/** A rim round a thing: `power` is its brightness, less for the still edge calm players get in place of the glint. */
export function drawOutline(fb: Framebuffer3D, cam: Cam3D, s: UsableSpot, can: boolean, power = 0.72): void {
  const h = placedHull(s), [r, g, b] = (can ? PALE : SPENT).map(v => v * power);
  // No glow of its own: on an HDR screen that turns the rim to neon.
  unlit(fb, 0, () => {
    // Wound the other way round, so only the far side is drawn and the thing itself hides all but the rim.
    for (let i = 0; i < h.length; i += 9) {
      fb.drawTri(cam, h[i], h[i + 1], h[i + 2], h[i + 6], h[i + 7], h[i + 8], h[i + 3], h[i + 4], h[i + 5], r, g, b, false);
    }
  });
}

type MarkerFrame = Pick<FrameCtx, "rect" | "sim" | "toScreen2D">;

/** The pointer over the thing the button will use. */
function drawUseMarker(f: MarkerFrame, cam: Cam3D, s: UsableSpot, can: boolean): void {
  const at = f.toScreen2D(cam, s.x, s.y, s.z + shapeOf(s.mesh).top * s.scale + 4);
  if (!at) return;
  drawPointer(f, at, can ? "#e8f6ff" : "#8a8690");
}

/** A small arrow bobbing over a point of the picture. */
export function drawPointer(f: Pick<FrameCtx, "rect" | "sim">, at: { x: number; y: number }, color: string): void {
  const x = Math.round(at.x), y = Math.round(at.y + (f.sim.calm ? 0 : Math.sin(f.sim.animT * 0.1) * 1.5)) - 6;
  for (let i = 0; i < 6; i++) f.rect(x - 6 + i, y - 1 + i, 13 - i * 2, 2, "#1c1420");
  for (let i = 0; i < 4; i++) f.rect(x - 4 + i, y + i, 9 - i * 2, 1, color);
}

/** The marks in the world, over the things themselves. */
export function drawUsables(f: Pick<FrameCtx, "fb" | "sim">, cam: Cam3D, usable: readonly Usable[]): void {
  const { fb, sim: { animT, calm } } = f;
  for (const u of usable) {
    if (u.bare) continue;
    if (u.near) { drawOutline(fb, cam, u.spot, u.can); continue; }
    if (u.quiet) continue;
    const k = glintAt(animT, u.spot.x, u.spot.y);
    if (calm) drawOutline(fb, cam, u.spot, true, 0.4);
    else if (k !== null) drawGlint(fb, cam, u.spot, k);
  }
}

/** The pointer, on the picture once the world is drawn. */
export function drawUsePointer(f: MarkerFrame, cam: Cam3D, usable: readonly Usable[]): void {
  for (const u of usable) if (u.near && !u.named) drawUseMarker(f, cam, u.spot, u.can);
}
