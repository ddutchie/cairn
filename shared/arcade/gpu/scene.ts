/**
 * GPU spike scene (Phase 1, `docs/plans/gpu-rendering.md`): one static
 * little-fire camp — tent, lit fire pit, three trees, terrain patch — built
 * from the real game meshes so the look comparison is honest.
 *
 * Pure TypeScript, no DOM/WebGL: `bake.ts` turns this into a triangle soup,
 * `scripts/arcade-play/gpu-spike.ts` draws it with raw WebGL2.
 */

import { getFlora } from "../pixel/flora";
import { LowPoly } from "../pixel/lowpoly";
import { mulberry32 } from "../pixel/terrain";
import type { Cam3D, LightRig, Mesh3D } from "../pixel/raster3d";
import { makeCam3D, meshFromModel } from "../pixel/raster3d";
import { buildFirePitMesh, buildTentMesh, heroModel } from "../little-fire/models";

export interface Placement {
  mesh: Mesh3D;
  tx: number; ty: number; tz: number;
  yaw?: number;
  scale?: number;
  tint?: number;
}

export interface SpikeScene {
  W: number; H: number;
  cam: Cam3D;
  rig: LightRig;
  fogStart: number; fogEnd: number;
  fogR: number; fogG: number; fogB: number;
  placements: Placement[];
}

export const SPIKE_W = 240;
export const SPIKE_H = 320;

/** Night camp rig: crushed blue ambient, cool moon sun, warm fire + lantern points. */
export function spikeRig(fireX: number, fireY: number, tentX: number, tentY: number): LightRig {
  return {
    ambientR: 0.11, ambientG: 0.13, ambientB: 0.22,
    groundR: 0.05, groundG: 0.06, groundB: 0.1,
    sunDirX: -0.32, sunDirY: -0.45, sunDirZ: 0.83,
    sunR: 0.3, sunG: 0.36, sunB: 0.52,
    points: [
      { x: fireX, y: fireY, z: 8, r: 1, g: 0.52, b: 0.22, intensity: 2.4, range: 170 },
      { x: tentX, y: tentY - 14, z: 8, r: 1, g: 0.75, b: 0.45, intensity: 0.9, range: 80 },
    ],
  };
}

/** Gentle night-grass patch, flattened under the camp so props sit level. */
function buildGround(): Mesh3D {
  const rand = mulberry32(20261127);
  const lp = new LowPoly(rand, true);
  const grass = { c: "#3a5a34", top: "#4a7040", topAt: 0.5, vary: 0.06 };
  const grass2 = { c: "#33502f", top: "#426539", topAt: 0.5, vary: 0.06 };
  const cell = 20, nx = 19, ny = 18;
  const hAt = (x: number, y: number): number => {
    const d = Math.hypot(x, y);
    const hills = Math.sin(x * 0.021) * Math.cos(y * 0.017) * 4 + Math.sin(x * 0.05 + y * 0.043) * 1.5;
    const flat = Math.min(1, Math.max(0, (d - 55) / 60));
    return hills * flat + (rand() - 0.5) * 1.2 * flat;
  };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const x0 = (i - nx / 2) * cell, x1 = x0 + cell;
      const y0 = (j - ny / 2) * cell, y1 = y0 + cell;
      const st = (i + j) % 2 ? grass : grass2;
      const p00: [number, number, number] = [x0, y0, hAt(x0, y0)];
      const p10: [number, number, number] = [x1, y0, hAt(x1, y0)];
      const p01: [number, number, number] = [x0, y1, hAt(x0, y1)];
      const p11: [number, number, number] = [x1, y1, hAt(x1, y1)];
      // Winding matches the engine's screen-space keep rule (area < 0, y-down);
      // the spike draws double-sided anyway, so this is only for the CPU side.
      lp.tri(p00, p10, p11, st, [0, 0, -10]);
      lp.tri(p00, p11, p01, st, [0, 0, -10]);
    }
  }
  const mesh = lp.build();
  mesh.lod = undefined;
  return mesh;
}

export function buildSpikeScene(): SpikeScene {
  return buildSpikeSceneWH(SPIKE_W, SPIKE_H);
}

/**
 * Same camp, arbitrary framebuffer size. The world camera (eye/target) is
 * fixed; only the frustum aspect follows W/H — unfolding widens the view
 * like the games rather than zooming it.
 */
export function buildSpikeSceneWH(W: number, H: number): SpikeScene {
  const tentX = -30, tentY = 10;
  const fireX = 30, fireY = 20;
  const flora = getFlora(false);
  const cam = makeCam3D({ x: 0, y: -260, z: 115 }, { x: 0, y: 20, z: 10 }, W, H, 54, 6, 900);
  return {
    W, H, cam,
    rig: spikeRig(fireX, fireY, tentX, tentY),
    fogStart: 130, fogEnd: 420,
    fogR: 16, fogG: 22, fogB: 44,
    placements: [
      { mesh: buildGround(), tx: 0, ty: 10, tz: -0.5 },
      { mesh: buildTentMesh("#d49b4b"), tx: tentX, ty: tentY, tz: 0, yaw: 0.35 },
      { mesh: buildFirePitMesh(true), tx: fireX, ty: fireY, tz: 0 },
      { mesh: flora.pine[0], tx: -80, ty: -45, tz: 0 },
      { mesh: flora.broadleaf[1], tx: 68, ty: -55, tz: 0 },
      { mesh: flora.pine[2], tx: -125, ty: 45, tz: 0 },
    ],
  };
}

/** Circling mage: the dynamic spike. Rigid walk (pose swap + orbit), the
 * streaming-upload path Phase 2 needs for every rig. Deterministic in t. */
export interface WalkerPose {
  mesh: Mesh3D;
  tx: number; ty: number; tz: number;
  yaw: number;
}

const walkerCache: { meshes?: Mesh3D[] } = {};

function getWalkerMeshes(): Mesh3D[] {
  if (!walkerCache.meshes) {
    walkerCache.meshes = [0, 1, 2].map((p) => meshFromModel(heroModel("magic", p as 0 | 1 | 2)));
  }
  return walkerCache.meshes;
}

/** Mage orbits the fire pit (radius 55) on a 3-frame walk cycle. t = ticks. */
export function walkerPose(t: number): WalkerPose {
  const meshes = getWalkerMeshes();
  const a = t * 0.03;
  const fireX = 30, fireY = 20;
  return {
    mesh: meshes[Math.floor(t / 6) % 3],
    tx: fireX + Math.cos(a) * 55,
    ty: fireY + Math.sin(a) * 55,
    tz: 0,
    yaw: -a,
  };
}
