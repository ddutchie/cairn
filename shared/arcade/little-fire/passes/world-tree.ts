/**
 * The World Tree's root on the valley's rim: two great roots arching out of the
 * ground into a doorway, with the grey trunk rising behind them. From Act II
 * runes glow on the roots while the climb is open today. Drawn with the
 * terrain pass; the climb itself is `passes/realm/bifrost.ts`.
 */
import { LowPoly, type FaceStyle } from "../../pixel/lowpoly";
import { mulberry32 } from "../../pixel/terrain";
import type { Mesh3D } from "../../pixel/raster3d";
import { ROOT_DAY } from "../systems/realm";
import type { FrameCtx } from "./frame";

type RootFrame = Pick<FrameCtx, "sim" | "fb" | "cam" | "detailFocus">;
type V3 = [number, number, number];

const BARK: FaceStyle = { c: "#5a4f46", top: "#5c6f42", topAt: 0.56, vary: 0.1 };
const DARK_BARK: FaceStyle = { c: "#433b35", top: "#4c5c38", topAt: 0.62, vary: 0.09 };
const MOSS: FaceStyle = { c: "#4f6338", top: "#657c47", topAt: 0.45, vary: 0.12 };
const STONE: FaceStyle = { c: "#615d66", top: "#787380", topAt: 0.6, vary: 0.08 };
const DOOR: FaceStyle = { c: "#110d18", vary: 0 };

let rootMesh: Mesh3D | null = null;
let portalMesh: Mesh3D | null = null;

export function getPortalMesh(): Mesh3D {
  if (portalMesh) return portalMesh;
  const m = new LowPoly(mulberry32(0x504f5254), true);
  const veil: FaceStyle = { c: "#9a82f0", vary: 0.04 };
  m.box(0, 7.2, 1.5, 20, 1.2, 26, veil);
  m.box(0, 7.2, 26.5, 13, 1.2, 6, veil);
  portalMesh = m.build();
  portalMesh.lod = undefined;
  return portalMesh;
}

/** Smooth continuous tube through a polyline of points & radii, with no broken joints. */
export function addTube(
  m: LowPoly,
  pts: readonly V3[],
  radii: readonly number[],
  sides: number,
  style: FaceStyle,
  capEnd = true,
  twist = 0,
): void {
  if (pts.length < 2) return;
  const rings: V3[][] = [];
  let prevU: V3 | null = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    let ax = b[0] - a[0], ay = b[1] - a[1], az = b[2] - a[2];
    const al = Math.hypot(ax, ay, az) || 1;
    ax /= al; ay /= al; az /= al;
    let ux: number, uy: number, uz: number;
    if (!prevU) {
      const hx = Math.abs(az) < 0.9 ? 0 : 1, hz = Math.abs(az) < 0.9 ? 1 : 0;
      ux = ay * hz; uy = az * hx - ax * hz; uz = -ay * hx;
    } else {
      const dot = prevU[0] * ax + prevU[1] * ay + prevU[2] * az;
      ux = prevU[0] - ax * dot; uy = prevU[1] - ay * dot; uz = prevU[2] - az * dot;
    }
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul; uy /= ul; uz /= ul;
    prevU = [ux, uy, uz];
    const vx = ay * uz - az * uy, vy = az * ux - ax * uz, vz = ax * uy - ay * ux;
    const p = pts[i], r = radii[i];
    const ring: V3[] = [];
    const ang0 = twist * i;
    for (let s = 0; s < sides; s++) {
      const t = ang0 + (s / sides) * Math.PI * 2;
      const c = Math.cos(t) * r, sn = Math.sin(t) * r;
      ring.push([p[0] + ux * c + vx * sn, p[1] + uy * c + vy * sn, p[2] + uz * c + vz * sn]);
    }
    rings.push(ring);
  }
  for (let i = 0; i < rings.length - 1; i++) {
    const lo = rings[i], hi = rings[i + 1];
    const inside: V3 = [
      (pts[i][0] + pts[i + 1][0]) * 0.5,
      (pts[i][1] + pts[i + 1][1]) * 0.5,
      (pts[i][2] + pts[i + 1][2]) * 0.5,
    ];
    for (let s = 0; s < sides; s++) {
      const k = (s + 1) % sides;
      m.tri(lo[s], lo[k], hi[k], style, inside);
      m.tri(lo[s], hi[k], hi[s], style, inside);
    }
  }
  if (capEnd && radii[radii.length - 1] > 0.2) {
    const tip = pts[pts.length - 1], prev = pts[pts.length - 2];
    const hi = rings[rings.length - 1];
    for (let s = 0; s < sides; s++) m.tri(hi[s], hi[(s + 1) % sides], tip, style, prev);
  }
}

/** Built facing local −y (the doorway), centred on the doorway's foot. */
function getRootMesh(): Mesh3D {
  if (rootMesh) return rootMesh;
  const m = new LowPoly(mulberry32(0x59474452), true);

  // Carved stone threshold stepping into the arch.
  m.box(0, 2, -2, 34, 18, 3.2, STONE);
  m.box(0, -5, -2.2, 24, 9, 2.2, STONE);

  // Two great gnarled roots arching seamlessly over the doorway.
  for (const side of [-1, 1]) {
    addTube(m, [
      [side * 33, 18, -4],
      [side * 25, 10, 8],
      [side * 19, 6, 21],
      [side * 12, 5, 33],
      [side * 3, 6, 40],
      [side * -2, 7, 39],
    ], [9.5, 8.2, 7.0, 6.0, 5.2, 4.2], 7, BARK, false, side * 0.14);

    // Secondary twisting inner root frame hugging the doorway.
    addTube(m, [
      [side * 19, 4, -3],
      [side * 16, 4, 12],
      [side * 12, 4, 25],
      [side * 5, 5, 34],
      [0, 5, 36.5],
    ], [4.2, 3.6, 3.1, 2.8, 2.6], 6, DARK_BARK, false, -side * 0.1);

    // Spreading surface buttress roots gripping the rim.
    addTube(m, [
      [side * 24, 16, 4],
      [side * 38, 22, 1.5],
      [side * 54, 34, -2.5],
      [side * 66, 42, -5],
    ], [7.0, 4.8, 2.8, 0.8], 6, DARK_BARK);
    addTube(m, [
      [side * 16, 22, 5],
      [side * 26, 42, 2],
      [side * 38, 66, -3],
    ], [6.2, 3.8, 1.0], 6, DARK_BARK);
    addTube(m, [
      [side * 24, 4, 3],
      [side * 36, -10, 0.5],
      [side * 48, -22, -3.5],
    ], [4.8, 2.8, 0.7], 5, DARK_BARK);

    // Moss cushions and small flank stones grounding the arch.
    m.blob(side * 23, 2, 1, 5.5, 4.5, 2.4, MOSS, 0, 0.25);
    m.blob(side * 18, -3, 0.5, 3.6, 3.0, 2.2, STONE, 0, 0.2);
  }

  // Keystone carved knot crowning the arch apex.
  m.blob(0, 5, 40, 6.2, 4.8, 4.6, BARK, 1, 0.18);
  m.blob(0, 3.5, 43.5, 4.5, 3.6, 1.8, MOSS, 0, 0.25);

  // Deep recessed portal void tucked behind the arch pillars.
  m.box(0, 10, 0, 26, 5, 34, DOOR);
  m.box(0, 12, 28, 18, 4, 8, DOOR);

  // The ancient trunk rising behind the arch with buttress ribs and spreading limbs.
  addTube(m, [
    [0, 52, -8],
    [1, 53, 35],
    [3, 55, 110],
    [5, 58, 195],
    [2, 60, 275],
    [6, 63, 345],
  ], [37, 31, 27, 24, 21, 16], 10, BARK, true, 0.08);

  // Buttress bark ribs flaring out of the trunk base into the ground.
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.4;
    const ca = Math.cos(a), sa = Math.sin(a);
    addTube(m, [
      [ca * 26, 53 + sa * 26, 64],
      [ca * 33, 53 + sa * 33, 24],
      [ca * 46, 53 + sa * 46, -4],
    ], [7.5, 9.0, 4.5], 5, DARK_BARK);
  }

  // Great sweeping upper limbs.
  addTube(m, [[14, 58, 185], [46, 68, 232], [86, 86, 278], [116, 98, 304]], [11, 8, 4.5, 1.5], 6, BARK);
  addTube(m, [[-12, 56, 210], [-42, 46, 260], [-78, 36, 308], [-108, 28, 336]], [10.5, 7.5, 4.2, 1.4], 6, BARK);
  addTube(m, [[4, 62, 245], [14, 92, 295], [26, 128, 342]], [8.5, 5.5, 2.0], 6, BARK);
  addTube(m, [[2, 58, 268], [-22, 82, 320], [-44, 104, 362]], [7.5, 4.5, 1.6], 5, DARK_BARK);

  rootMesh = m.build();
  return rootMesh;
}

/** The root always faces south (local −y toward the camera), so its doorway is unmistakable from every spawn spot. */
export function facing(_x: number, _y: number): number {
  return 0;
}

/** How far down the root starts when it breaks the ground. */
const ROOT_DEPTH = 170;

export function drawWorldTree(f: RootFrame): void {
  const { sim: s, fb, cam } = f;
  const root = s.realmSystem.root;
  if (!root || s.cave || s.realm) return;
  const focus = f.detailFocus();
  // The trunk stands tall, so it draws from farther out than the cave arches.
  if (Math.hypot(root.x - focus.x, root.y - focus.y) >= 900) return;
  // The root breaks through the ground at dawn of Act II.
  if (s.day < ROOT_DAY) return;
  const risen = s.treeRisen;
  if (risen <= 0) return;
  const yaw = facing(root.x, root.y);
  fb.drawMesh(cam, getRootMesh(), root.x, root.y, root.z - ROOT_DEPTH * (1 - risen), yaw, 1, 1.05);
  if (risen < 1 || s.phase !== "day" || s.hasAttemptedCave) return;
  // Shimmering portal inner glow + glowing Norse runes along the arch while the climb is open today.
  const lights = fb.lights;
  const glow = fb.glowPaint;
  fb.setLights(null);
  fb.glowPaint = 230;
  const c = Math.cos(yaw), sn = Math.sin(yaw);
  const pt = (lx: number, ly: number, lz: number): [number, number, number] => [
    root.x + lx * c - ly * sn,
    root.y + lx * sn + ly * c,
    root.z + lz,
  ];
  const pulse = s.calm ? 1 : 0.8 + 0.2 * Math.sin(s.animT * 0.06);
  const shimmer = s.calm ? 0.5 : 0.45 + 0.15 * Math.sin(s.animT * 0.045);

  // Subtle aurora veil sitting inside the doorway frame (rotated with the root arch).
  fb.stipple = true;
  fb.glowPaint = Math.round(170 * shimmer + 70);
  fb.drawMesh(cam, getPortalMesh(), root.x, root.y, root.z, yaw, 1, 0.72 + 0.28 * shimmer, 0.35 + 0.25 * shimmer);
  fb.stipple = false;
  fb.glowPaint = 230;

  // Carved glowing rune strokes up both arch legs and the keystone.
  const rR = Math.round(182 * pulse), rG = Math.round(158 * pulse), rB = 255;
  for (const side of [-1, 1]) {
    for (const [lx, ly, lz, tall] of [
      [side * 16.2, 1.4, 11, 2.2],
      [side * 13.8, 1.4, 20, 2.2],
      [side * 9.5, 1.5, 29, 2.0],
    ] as const) {
      const [wx, wy, wz] = pt(lx, ly, lz);
      fb.drawBox(cam, wx - 0.9, wy - 0.9, wz - tall, wx + 0.9, wy + 0.9, wz + tall, rR, rG, rB, false, 1);
    }
  }
  const [kx, ky, kz] = pt(0, 1.0, 39.5);
  fb.drawBox(cam, kx - 1.2, ky - 1.2, kz - 2.6, kx + 1.2, ky + 1.2, kz + 2.6, rR, rG, rB, false, 1);

  fb.glowPaint = glow;
  fb.setLights(lights);
}
