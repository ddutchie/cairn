/**
 * Build-in and crumble for static meshes (realism slice 23), after
 * cinderwatch's keep `rise` / `crumble` phases (`62-game.js`): a mesh is cut
 * into a handful of pieces that drop into place one after another with an
 * eased fall, or fall away with spin. Pure timing plus a draw helper, so the
 * sim stays untouched (callers keep the clock).
 *
 * Pure TypeScript, no DOM.
 */
import type { Cam3D, Framebuffer3D, Mesh3D, Tri3D } from "./raster3d";

export interface AsmPiece {
  /** Tris re-centred on the piece's own centre. */
  mesh: Mesh3D;
  /** Rest position of the piece centre (mesh space). */
  cx: number; cy: number; cz: number;
  /** Ticks after the start before this piece moves. */
  delay: number;
  /** Spin axis weights for the fall. */
  sp: number; sr: number; sy: number;
}

export interface AsmState {
  dz: number;
  pitch: number; roll: number; yaw: number;
  visible: boolean;
  /** At rest (rise) or gone (crumble). */
  done: boolean;
}

/** Ticks one piece takes to drop into place. */
export const RISE_TICKS = 18;
/** Ticks one piece takes to fall away. */
export const CRUMBLE_TICKS = 26;

function boundOf(tris: Tri3D[]): Mesh3D {
  let rad = 0;
  for (const t of tris) rad = Math.max(rad, Math.hypot(t.ax, t.ay, t.az), Math.hypot(t.bx, t.by, t.bz), Math.hypot(t.cx, t.cy, t.cz));
  return { tris, cz: 0, rad };
}

/**
 * Cut a mesh into pieces: tris grouped by angle sector around the Z axis and
 * by lower/upper half, so pieces stack bottom-up. `stagger` ticks between
 * pieces (bottom band first). Deterministic.
 */
export function splitMesh(mesh: Mesh3D, sectors = 4, stagger = 4): AsmPiece[] {
  let zMin = Infinity, zMax = -Infinity;
  for (const t of mesh.tris) {
    const z = (t.az + t.bz + t.cz) / 3;
    zMin = Math.min(zMin, z);
    zMax = Math.max(zMax, z);
  }
  const zMid = (zMin + zMax) / 2;
  const groups = new Map<number, Tri3D[]>();
  for (const t of mesh.tris) {
    const x = (t.ax + t.bx + t.cx) / 3, y = (t.ay + t.by + t.cy) / 3, z = (t.az + t.bz + t.cz) / 3;
    const a = Math.atan2(y, x) + Math.PI;
    const k = (z > zMid ? sectors : 0) + Math.min(sectors - 1, Math.floor((a / (Math.PI * 2)) * sectors));
    let g = groups.get(k);
    if (!g) groups.set(k, (g = []));
    g.push(t);
  }
  const keys = [...groups.keys()].sort((a, b) => a - b);
  return keys.map((k, i) => {
    const tris = groups.get(k)!;
    let sx = 0, sy = 0, sz = 0;
    for (const t of tris) {
      sx += t.ax + t.bx + t.cx;
      sy += t.ay + t.by + t.cy;
      sz += t.az + t.bz + t.cz;
    }
    const n = tris.length * 3, cx = sx / n, cy = sy / n, cz = sz / n;
    const local = tris.map((t) => ({
      ...t,
      ax: t.ax - cx, ay: t.ay - cy, az: t.az - cz,
      bx: t.bx - cx, by: t.by - cy, bz: t.bz - cz,
      cx: t.cx - cx, cy: t.cy - cy, cz: t.cz - cz,
    }));
    // Hashed spin so neighbours tumble differently.
    const h = Math.sin(k * 12.9898 + 4.1) * 43758.5453;
    const f = h - Math.floor(h);
    return { mesh: boundOf(local), cx, cy, cz, delay: i * stagger, sp: f - 0.5, sr: 0.5 - ((f * 7) % 1), sy: ((f * 13) % 1) - 0.5 };
  });
}

const easeOut = (u: number) => 1 - (1 - u) * (1 - u);

/** A piece `t` ticks into the rise: hidden, then dropping from above, then at rest. */
export function riseAt(p: AsmPiece, t: number, drop = 16): AsmState {
  const u = (t - p.delay) / RISE_TICKS;
  if (u < 0) return { dz: drop, pitch: 0, roll: 0, yaw: 0, visible: false, done: false };
  if (u >= 1) return { dz: 0, pitch: 0, roll: 0, yaw: 0, visible: true, done: true };
  const k = 1 - easeOut(u);
  return { dz: drop * (1 - u * u), pitch: p.sp * k * 0.9, roll: p.sr * k * 0.9, yaw: p.sy * k * 0.6, visible: true, done: false };
}

/** A piece `t` ticks into the crumble: a short tremble, then a falling tumble into the ground. */
export function crumbleAt(p: AsmPiece, t: number): AsmState {
  const u = (t - p.delay) / CRUMBLE_TICKS;
  if (u < 0) return { dz: 0, pitch: 0, roll: 0, yaw: 0, visible: true, done: false };
  if (u >= 1) return { dz: 0, pitch: 0, roll: 0, yaw: 0, visible: false, done: true };
  return { dz: -14 * u * u - 2 * u, pitch: p.sp * u * 1.4, roll: p.sr * u * 1.4, yaw: p.sy * u * 0.8, visible: true, done: false };
}

/** Ticks until every piece settles. */
export function assemblyTicks(pieces: AsmPiece[], crumble = false): number {
  let d = 0;
  for (const p of pieces) d = Math.max(d, p.delay);
  return d + (crumble ? CRUMBLE_TICKS : RISE_TICKS);
}

/**
 * Draw the pieces at world (x, y, z) turned by `yaw`, `t` ticks into a rise
 * (or crumble). Calls `onLand(wx, wy, wz)` for each piece landing on this
 * exact tick (rise only), for dust and a little shake.
 */
export function drawAssembly(
  fb: Framebuffer3D, cam: Cam3D, pieces: AsmPiece[], t: number,
  x: number, y: number, z: number, yaw: number, scale = 1, crumble = false,
  onLand?: (wx: number, wy: number, wz: number) => void,
): void {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  for (const p of pieces) {
    const st = crumble ? crumbleAt(p, t) : riseAt(p, t);
    if (!st.visible) continue;
    const px = p.cx * scale, py = p.cy * scale;
    const wx = x + px * c - py * s, wy = y + px * s + py * c, wz = z + p.cz * scale + st.dz;
    fb.drawMeshPose(cam, p.mesh, wx, wy, wz, yaw + st.yaw, st.pitch, st.roll, scale);
    if (onLand && !crumble && t - p.delay === RISE_TICKS) onLand(wx, wy, z + p.cz * scale);
  }
}
