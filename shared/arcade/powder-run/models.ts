/**
 * Powder Run voxel models — snowboarder, priority task gems, note scrolls,
 * alpine pines, kicker ramps, and boulders for the 3D halfpipe.
 */

import type { Priority } from "../../types/domain";
import { PRIORITY_PAL } from "../pixel/kinds";
import { LowPoly } from "../pixel/lowpoly";
import { makeModel, type Model } from "../pixel/models";
import type { Mesh3D } from "../pixel/raster3d";
import { mulberry32 } from "../pixel/terrain";

/** Snowboarder in dark helmet and trousers, bright jacket and board: nothing on them is snow-coloured. */
export const BOARDER_MODEL: Model = makeModel(7, 9, 11, (x, y, z) => {
  const dx = Math.abs(x - 3);
  if (z === 0) return dx <= 1 && y >= 0 && y <= 8 ? (y <= 1 || y >= 7 ? "#ffd23f" : "#c8246a") : null;
  if (z < 3) return dx >= 1 && dx <= 2 && Math.abs(y - 4) <= 1 ? "#141a2c" : null;
  // Jacket with arms held out for balance.
  if (z < 7) return Math.abs(y - 4) <= 1 && (dx <= 2 || (z === 5 && dx === 3)) ? (z === 3 ? "#7a1f22" : dx === 3 ? "#141a2c" : "#e8432f") : null;
  if (z < 10) {
    if (dx > 1 || Math.abs(y - 4) > 1) return null;
    if (y === 5 && z === 8) return "#7be3ff"; // ski goggles
    if (z === 7) return "#f0c8a0";
    return "#232a44";
  }
  return z === 10 && dx === 0 && y === 4 ? "#ffd23f" : null;
});

/** Glowing golden Note scroll tucked on the halfpipe lips. */
export const NOTE_MODEL: Model = makeModel(5, 5, 7, (x, y, z) => {
  const dx = Math.abs(x - 2), dy = Math.abs(y - 2);
  if (dx > 1 || dy > 1) return null;
  if (z === 0 || z === 6) return "#d9a23b";
  return (x + z) % 2 ? "#fff2a0" : "#ffe27a";
});

const taskCache = new Map<Priority, Model>();
export function taskGemModel(pr: Priority): Model {
  let m = taskCache.get(pr);
  if (m) return m;
  const pal = PRIORITY_PAL[pr];
  m = makeModel(5, 5, 7, (x, y, z) => {
    const dx = Math.abs(x - 2), dy = Math.abs(y - 2);
    const r = dx + dy;
    if (z === 0 || z === 6) return r === 0 ? pal.a : null;
    if (z === 1 || z === 5) return r <= 1 ? pal.h : null;
    return r <= 2 ? (z === 3 && r <= 1 ? "#ffffff" : pal.a) : null;
  });
  taskCache.set(pr, m);
  return m;
}

/** Snow-dusted alpine pine for the halfpipe rims. */
export const PINE_MODEL: Model = makeModel(7, 7, 13, (x, y, z) => {
  const dx = Math.abs(x - 3), dy = Math.abs(y - 3);
  if (z < 3) return dx <= 1 && dy <= 1 ? "#52301a" : null;
  const r = 4 - (z - 2) * 0.34;
  if (dx + dy > r) return null;
  return z >= 10 || (z % 3 === 0 && dx + dy >= r - 0.8) ? "#e8f2fc" : z % 2 ? "#1f5a3c" : "#2e7a4e";
});

/** Jagged alpine boulder hazard. */
export const BOULDER_MODEL: Model = makeModel(7, 7, 6, (x, y, z) => {
  const r = Math.hypot(x - 3, y - 3);
  if (r > 3.2 - z * 0.48) return null;
  return z >= 4 ? "#e6f0fa" : (x + y + z) % 2 ? "#5b657a" : "#3a4256";
});

/** Kicker snow ramp. */
export const RAMP_MODEL: Model = makeModel(7, 7, 4, (x, y, z) => {
  if (x < 1 || x > 5) return null;
  const maxZ = Math.floor((y / 6) * 3.5);
  if (z > maxZ) return null;
  // Blue ice with an orange lip, so a kicker is not just more snow.
  if (z !== maxZ) return "#5b8dd6";
  return y === 6 || x === 1 || x === 5 ? "#ff8a2a" : "#a9cdf2";
});

// ── Faceted Low-Poly Scenery Meshes (`LowPoly`) ──────────────────────────

let prPineMesh: Mesh3D | null = null;
let prBoulderMesh: Mesh3D | null = null;
let prRampMesh: Mesh3D | null = null;

/** Snow-capped faceted low-poly alpine fir for the halfpipe rims. */
export function buildPowderPineMesh(): Mesh3D {
  if (prPineMesh) return prPineMesh;
  const lp = new LowPoly(mulberry32(4101));
  lp.column(0, 0, 0, 2.5, 1.8, 10, 5, { c: "#52301a", vary: 0.04 });
  const tier = { c: "#1f5a3c", top: "#eef5fc", topAt: 0.52, vary: 0.06 };
  lp.column(0, 0, 8, 11.5, 0, 14, 6, tier);
  lp.column(0, 0, 15, 9.0, 0, 12, 6, tier);
  lp.column(0, 0, 22, 6.2, 0, 10.5, 6, tier);
  prPineMesh = lp.build();
  return prPineMesh;
}

/** Faceted low-poly snow-dusted alpine boulder hazard. */
export function buildPowderBoulderMesh(): Mesh3D {
  if (prBoulderMesh) return prBoulderMesh;
  const lp = new LowPoly(mulberry32(4102));
  lp.blob(0, 0, 5.5, 8.5, 7.8, 6.5, { c: "#434c63", top: "#eaf2fc", topAt: 0.55, vary: 0.08 }, 1, 0.25);
  lp.blob(4.5, -2.5, 3.2, 4.5, 4.0, 3.6, { c: "#353d52", top: "#dce8f8", topAt: 0.55, vary: 0.08 }, 0, 0.22);
  prBoulderMesh = lp.build();
  return prBoulderMesh;
}

/** Smooth 3D low-poly blue-ice kicker ramp with high-visibility orange launch lip. */
export function buildPowderRampMesh(): Mesh3D {
  if (prRampMesh) return prRampMesh;
  const lp = new LowPoly(mulberry32(4103));
  const w = 6.5, y0 = -7, y1 = 7, yLip = 4.2, h = 8.2;
  const hLip = h * ((yLip - y0) / (y1 - y0));
  const ice = { c: "#5b8dd6", top: "#a9cdf2", topAt: 0.4, vary: 0.03 };
  const lip = { c: "#ff8a2a", top: "#ffb347", topAt: 0.4, vary: 0.02 };
  const inside: [number, number, number] = [0, 2, 2.5];

  // Ramp slope up to the orange lip, then the orange launch lip at the top
  lp.tri([-w, y0, 0], [w, y0, 0], [w, yLip, hLip], ice, inside);
  lp.tri([-w, y0, 0], [w, yLip, hLip], [-w, yLip, hLip], ice, inside);
  lp.tri([-w, yLip, hLip], [w, yLip, hLip], [w, y1, h], lip, inside);
  lp.tri([-w, yLip, hLip], [w, y1, h], [-w, y1, h], lip, inside);
  // Left & right side walls
  lp.tri([-w, y0, 0], [-w, y1, h], [-w, y1, 0], ice, inside);
  lp.tri([w, y0, 0], [w, y1, 0], [w, y1, h], ice, inside);
  // Back vertical wall
  lp.tri([-w, y1, 0], [-w, y1, h], [w, y1, h], lip, inside);
  lp.tri([-w, y1, 0], [w, y1, h], [w, y1, 0], lip, inside);

  prRampMesh = lp.build();
  prRampMesh.lod = undefined;
  return prRampMesh;
}
