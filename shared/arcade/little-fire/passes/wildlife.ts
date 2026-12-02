/**
 * Birds, butterflies, moths, fish, frogs, dragonflies, falling leaves and the
 * rings they leave on the river: a handful of small triangles each. The
 * visual half of `wildlife.ts`.
 */
import type { Cam3D, Framebuffer3D } from "../../pixel/raster3d";
import { WATER_Z, type Bird, type Dragonfly, type Flutterer, type Frog, type Jump, type Leaf, type Ripple } from "../wildlife";
import type { FrameCtx } from "./frame";

export function drawWildlife(f: FrameCtx): void {
  const { sim: s, fb, cam } = f;
  if (s.state !== "play" || s.cave) return;
  const w = f.wildlife;
  const near = (x: number, y: number) => (x - f.cx) ** 2 + (y - f.cy) ** 2 <= f.propR2;
  const t = s.calm ? 0 : s.t;
  for (const fl of w.flocks) {
    if (!near(fl.x, fl.y) && !fl.flushed) continue;
    const sun = f.sunExposure(fl.x, fl.y, fl.birds[0]?.z ?? 0);
    for (const b of fl.birds) if (b.timer > 0 || !b.flying) if (near(b.x, b.y)) drawBird(fb, cam, b, t, sun);
  }
  for (const fu of w.flutterers) if (near(fu.x, fu.y)) drawFlutterer(fb, cam, fu, t);
  for (const j of w.jumps) if (near(j.x, j.y)) drawFish(fb, cam, j);
  for (const fr of w.frogs) if (near(fr.x, fr.y)) drawFrog(fb, cam, fr);
  for (const r of w.ripples) if (near(r.x, r.y)) drawRipple(fb, cam, r);
  for (const d of w.dragonflies) if (near(d.x, d.y)) drawDragonfly(fb, cam, d, t);
  for (const l of w.leaves) if (near(l.x, l.y)) drawLeaf(fb, cam, l);
}

function drawLeaf(fb: Framebuffer3D, cam: Cam3D, l: Leaf): void {
  // Tumbling while it falls; flat once it lands, and shrinking away at the end.
  const fade = l.state === "fall" ? 1 : Math.min(1, l.life / 60);
  const size = 1.4 * fade;
  if (size < 0.2) return;
  const a = l.phase, c = Math.cos(a) * size, s = Math.sin(a) * size;
  const tilt = l.state === "fall" ? Math.sin(l.phase * 1.3) * size * 0.8 : 0;
  const [r, g, b] = l.color;
  if (l.state === "fall") fb.beginMotion(l, l.x, l.y, l.z);
  fb.drawTri(cam, l.x + c, l.y + s, l.z + tilt, l.x - s * 0.55, l.y + c * 0.55, l.z, l.x - c, l.y - s, l.z - tilt, r, g, b, true);
  fb.drawTri(cam, l.x + c, l.y + s, l.z + tilt, l.x - c, l.y - s, l.z - tilt, l.x + s * 0.55, l.y - c * 0.55, l.z, (r * 0.85) | 0, (g * 0.85) | 0, (b * 0.85) | 0, true);
  if (l.state === "fall") fb.endMotion();
}

function drawDragonfly(fb: Framebuffer3D, cam: Cam3D, d: Dragonfly, t: number): void {
  const K = 1.5, fx = Math.cos(d.yaw) * K, fy = Math.sin(d.yaw) * K, sx = -fy, sy = fx;
  const [r, g, b] = d.color;
  fb.beginMotion(d, d.x, d.y, d.z);
  // A long thin body and two pairs of glassy wings that blur as they beat.
  const hx = d.x + fx * 2.6, hy = d.y + fy * 2.6, tx = d.x - fx * 3.4, ty = d.y - fy * 3.4;
  fb.drawTri(cam, hx, hy, d.z + 0.2, d.x + sx * 0.5, d.y + sy * 0.5, d.z, tx, ty, d.z, r, g, b, true, null, 0.35, 0.6, 30);
  fb.drawTri(cam, hx, hy, d.z + 0.2, tx, ty, d.z, d.x - sx * 0.5, d.y - sy * 0.5, d.z, r, g, b, true, null, 0.35, 0.6, 30);
  const beat = Math.sin(t * 2.3 + d.phase * 9) * 0.9;
  for (const side of [1, -1]) {
    for (const along of [0.9, -0.3]) {
      const bx = d.x + fx * along, by = d.y + fy * along;
      const wx = bx + sx * side * 3.6, wy = by + sy * side * 3.6;
      fb.drawTri(cam, bx + fx * 0.6, by + fy * 0.6, d.z + 0.3, bx - fx * 0.6, by - fy * 0.6, d.z + 0.3, wx, wy, d.z + 0.3 + beat, 168, 186, 196, true, null, 0, 0.8, 40);
    }
  }
  fb.endMotion();
}

/** Birds are drawn a little larger than life so they read at the game's resolution. */
const BIRD_SCALE = 2.6;

function drawBird(fb: Framebuffer3D, cam: Cam3D, b: Bird, t: number, sun: number): void {
  const S = BIRD_SCALE * (b.crow ? 1.3 : 1);
  const fx = Math.cos(b.yaw) * S, fy = Math.sin(b.yaw) * S, sx = -fy, sy = fx;
  const [br, bg, bb] = b.crow ? [34, 33, 40] : b.dark ? [58, 56, 66] : [176, 132, 86];
  const [wr, wg, wb] = b.crow ? [24, 23, 30] : b.dark ? [36, 34, 42] : [112, 82, 56];
  fb.beginMotion(b, b.x, b.y, b.z);
  const z = b.z + (b.flying ? 0 : 0.6 * S);
  // Body: a flat diamond from beak to tail, a little raised in the middle.
  const nx = b.x + fx * 1.8, ny = b.y + fy * 1.8, tx = b.x - fx * 1.9, ty = b.y - fy * 1.9;
  const lx = b.x + sx * 0.75, ly = b.y + sy * 0.75, rx = b.x - sx * 0.75, ry = b.y - sy * 0.75;
  fb.drawTri(cam, nx, ny, z + 0.3 * S, lx, ly, z + 0.7 * S, tx, ty, z + 0.5 * S, br, bg, bb, true, null, 0, 0, 0, sun);
  fb.drawTri(cam, nx, ny, z + 0.3 * S, tx, ty, z + 0.5 * S, rx, ry, z + 0.7 * S, br, bg, bb, true, null, 0, 0, 0, sun);
  if (b.flying) {
    // Fast beats on the climb, then the odd glide.
    const glide = b.timer > 70 && Math.sin(b.timer * 0.05 + b.phase) > 0.4;
    const lift = glide ? 0.2 * S : Math.sin(t * 0.85 + b.phase) * 1.5 * S;
    for (const side of [1, -1]) {
      const rx0 = b.x + sx * side * 0.4, ry0 = b.y + sy * side * 0.4;
      const tipX = b.x + sx * side * 3.4 - fx * 0.6, tipY = b.y + sy * side * 3.4 - fy * 0.6;
      fb.drawTri(cam, rx0 + fx * 0.9, ry0 + fy * 0.9, z + 0.6 * S, rx0 - fx * 0.8, ry0 - fy * 0.8, z + 0.6 * S, tipX, tipY, z + 0.6 * S + lift, wr, wg, wb, true, null, 0, 0, 0, sun);
    }
  } else {
    // Folded wings and a head that bobs as it pecks.
    const peck = Math.max(0, Math.sin(t * 0.13 + b.phase * 7)) ** 6 * 0.8 * S;
    fb.drawTri(cam, lx, ly, z + 0.75 * S, rx, ry, z + 0.75 * S, tx - fx * 0.4, ty - fy * 0.4, z + 0.9 * S, wr, wg, wb, true, null, 0, 0, 0, sun);
    fb.drawBox(cam, nx - 0.55 * S - fx * 0.3, ny - 0.55 * S - fy * 0.3, z + 0.6 * S - peck, nx + 0.55 * S - fx * 0.3, ny + 0.55 * S - fy * 0.3, z + 1.6 * S - peck, br, bg, bb);
  }
  fb.endMotion();
}

function drawFlutterer(fb: Framebuffer3D, cam: Cam3D, f: Flutterer, t: number): void {
  const yaw = Math.atan2(f.y - f.prevY, f.x - f.prevX);
  const fx = Math.cos(yaw), fy = Math.sin(yaw), sx = -fy, sy = fx;
  const size = (f.moth ? 2 : 3) * f.fade;
  if (size < 0.2) return;
  const flap = Math.sin(t * (f.moth ? 1.4 : 0.7) + f.phase * 13) * 1.15;
  const [r, g, b] = f.color;
  fb.beginMotion(f, f.x, f.y, f.z);
  for (const side of [1, -1]) {
    const c = Math.cos(flap) * size * side, up = Math.abs(Math.sin(flap)) * size;
    const ox = sx * c, oy = sy * c;
    const front = [f.x + fx * size * 0.55, f.y + fy * size * 0.55, f.z] as const;
    const back = [f.x - fx * size * 0.45, f.y - fy * size * 0.45, f.z] as const;
    const tipF = [front[0] + ox, front[1] + oy, f.z + up] as const;
    const tipB = [back[0] + ox * 0.75, back[1] + oy * 0.75, f.z + up * 0.75] as const;
    fb.drawTri(cam, ...front, ...tipF, ...tipB, r, g, b, true, null, f.moth ? 0.15 : 0);
    fb.drawTri(cam, ...front, ...tipB, ...back, (r * 0.9) | 0, (g * 0.9) | 0, (b * 0.9) | 0, true, null, f.moth ? 0.15 : 0);
  }
  fb.endMotion();
}

function drawFish(fb: Framebuffer3D, cam: Cam3D, j: Jump): void {
  const u = j.t / j.len;
  const x = j.x + j.dx * j.t, y = j.y + j.dy * j.t;
  const z = WATER_Z + Math.sin(u * Math.PI) * j.height;
  // Nose follows the arc: up on the way out, down on the way back in.
  const sp = Math.hypot(j.dx, j.dy) || 1, fx = j.dx / sp, fy = j.dy / sp;
  const dz = Math.cos(u * Math.PI) * j.height * Math.PI / j.len / sp;
  const n = Math.hypot(1, dz), hx = fx / n * 2.6, hy = fy / n * 2.6, hz = dz / n * 2.6;
  fb.beginMotion(j, x, y, z);
  fb.drawTri(cam, x + hx, y + hy, z + hz, x - hx, y - hy, z - hz + 0.9, x - hx * 0.1, y - hy * 0.1, z - hz * 0.1 + 1.0, 182, 194, 200, true, null, 0, 0.6, 24);
  fb.drawTri(cam, x + hx, y + hy, z + hz, x - hx * 0.1, y - hy * 0.1, z - hz * 0.1 - 0.8, x - hx, y - hy, z - hz, 150, 160, 168, true, null, 0, 0.6, 24);
  const tx = x - hx, ty = y - hy, tz = z - hz;
  fb.drawTri(cam, tx, ty, tz, tx - hx * 0.45, ty - hy * 0.45, tz - hz * 0.45 + 1.1, tx - hx * 0.45, ty - hy * 0.45, tz - hz * 0.45 - 1.1, 140, 150, 160, true);
  fb.endMotion();
}

function drawFrog(fb: Framebuffer3D, cam: Cam3D, f: Frog): void {
  const fx = Math.cos(f.yaw), fy = Math.sin(f.yaw);
  fb.beginMotion(f, f.x, f.y, f.z);
  const squat = f.hopT > 0 ? 0.4 : 0;
  fb.drawBox(cam, f.x - 2.2, f.y - 2.2, f.z, f.x + 2.2, f.y + 2.2, f.z + 2.3 - squat, 84, 120, 56);
  const hx = f.x + fx * 2.3, hy = f.y + fy * 2.3;
  fb.drawBox(cam, hx - 1.4, hy - 1.4, f.z + 0.8, hx + 1.4, hy + 1.4, f.z + 2.9 - squat, 108, 148, 66);
  fb.endMotion();
}

const RING_SEGS = 14;

function drawRipple(fb: Framebuffer3D, cam: Cam3D, r: Ripple): void {
  const u = r.t / r.life;
  const ease = 1 - (1 - u) * (1 - u);
  const rad = 1.2 + 8 * r.size * ease;
  const w = 0.2 + 0.7 * (1 - u);
  const z = WATER_Z + 0.06;
  const k = 1 - u * 0.6;
  const cr = (150 + 60 * k) | 0, cg = (186 + 44 * k) | 0, cb = (196 + 40 * k) | 0;
  for (let i = 0; i < RING_SEGS; i++) {
    const a0 = (i / RING_SEGS) * Math.PI * 2, a1 = ((i + 1) / RING_SEGS) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const ri = rad - w * 0.5, ro = rad + w * 0.5;
    fb.drawTri(cam, r.x + c0 * ri, r.y + s0 * ri, z, r.x + c0 * ro, r.y + s0 * ro, z, r.x + c1 * ro, r.y + s1 * ro, z, cr, cg, cb, true);
    fb.drawTri(cam, r.x + c0 * ri, r.y + s0 * ri, z, r.x + c1 * ro, r.y + s1 * ro, z, r.x + c1 * ri, r.y + s1 * ri, z, cr, cg, cb, true);
  }
}
