/**
 * The World Tree's root on the valley's rim: two great roots arching out of the
 * ground into a doorway, with the grey trunk rising behind them. From Act II
 * runes glow on the roots while the climb is open today. Drawn with the
 * terrain pass; the climb itself is `passes/realm/bifrost.ts`.
 */
import { LowPoly } from "../../pixel/lowpoly";
import { mulberry32 } from "../../pixel/terrain";
import type { Mesh3D } from "../../pixel/raster3d";
import { ROOT_DAY } from "../systems/realm";
import type { FrameCtx } from "./frame";

type RootFrame = Pick<FrameCtx, "sim" | "fb" | "cam" | "detailFocus">;

const BARK = { c: "#5f554c", top: "#58683f", topAt: 0.62, vary: 0.1 };
const DARK_BARK = { c: "#4a423c", vary: 0.08 };
const DOOR = { c: "#17121d", vary: 0 };

let rootMesh: Mesh3D | null = null;

/** Built facing local −y (the doorway), centred on the doorway's foot. */
function getRootMesh(): Mesh3D {
  if (rootMesh) return rootMesh;
  const m = new LowPoly(mulberry32(0x59474452));
  // The arch: a root from each side, meeting over the doorway.
  for (const side of [-1, 1]) {
    m.seg([side * 30, 12, -3], [side * 17, 5, 24], 8, 6, 7, BARK);
    m.seg([side * 17, 5, 24], [side * 2, 7, 37], 6, 5, 7, BARK);
    // Roots spreading over the ground round it.
    m.seg([side * 18, 16, 1], [side * 52, 34, -3], 6, 2, 6, DARK_BARK);
    m.seg([side * 10, 22, 1], [side * 34, 62, -3], 5, 2, 6, DARK_BARK);
    m.seg([side * 24, -2, 1], [side * 46, -20, -3], 4, 1.5, 5, DARK_BARK);
  }
  // The dark of the doorway between the roots.
  m.box(0, 9, -1, 22, 4, 30, DOOR);
  // The trunk behind, rising out of the rim with a few great limbs.
  m.seg([0, 48, -6], [2, 54, 150], 34, 27, 9, BARK);
  m.seg([2, 54, 150], [4, 58, 300], 27, 20, 9, BARK);
  m.seg([3, 56, 200], [70, 84, 290], 11, 5, 7, BARK);
  m.seg([3, 56, 240], [-64, 40, 330], 10, 4, 7, BARK);
  m.seg([4, 58, 280], [20, 110, 360], 8, 3, 6, BARK);
  rootMesh = m.build();
  return rootMesh;
}

/** The root's turn, so its doorway faces the camp (shared with the sim's collision). */
export function facing(x: number, y: number): number {
  const d = Math.hypot(x, y) || 1;
  return Math.atan2(-x / d, y / d);
}

export function drawWorldTree(f: RootFrame): void {
  const { sim: s, fb, cam } = f;
  const root = s.realmSystem.root;
  if (!root || s.cave || s.realm) return;
  const focus = f.detailFocus();
  // The trunk stands tall, so it draws from farther out than the cave arches.
  if (Math.hypot(root.x - focus.x, root.y - focus.y) >= 900) return;
  // The root breaks through the ground at dawn of Act II.
  if (s.day < ROOT_DAY) return;
  const yaw = facing(root.x, root.y);
  fb.drawMesh(cam, getRootMesh(), root.x, root.y, root.z, yaw, 1, 1.05);
  if (s.phase !== "day" || s.hasAttemptedCave) return;
  // Runes along the arch while the climb is open today.
  const lights = fb.lights;
  const glow = fb.glowPaint;
  fb.setLights(null);
  fb.glowPaint = 230;
  const c = Math.cos(yaw), sn = Math.sin(yaw);
  const pulse = s.calm ? 1 : 0.8 + 0.2 * Math.sin(s.animT * 0.06);
  for (const [lx, ly, lz] of [[-19, 3, 14], [-15, 2, 24], [-7, 3, 32], [7, 3, 32], [15, 2, 24], [19, 3, 14]] as const) {
    const wx = root.x + lx * c - ly * sn, wy = root.y + lx * sn + ly * c, wz = root.z + lz;
    fb.drawBox(cam, wx - 1.4, wy - 1.4, wz - 1.6, wx + 1.4, wy + 1.4, wz + 1.6,
      Math.round(170 * pulse), Math.round(150 * pulse), 255, false, 1);
  }
  fb.glowPaint = glow;
  fb.setLights(lights);
}
