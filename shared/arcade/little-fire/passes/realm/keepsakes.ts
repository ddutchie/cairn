import { LowPoly, type FaceStyle } from "../../../pixel/lowpoly";
import type { Mesh3D } from "../../../pixel/raster3d";
import { mulberry32 } from "../../../pixel/terrain";
import { buildNoLod } from "./shared";

let frostKeepsakeMesh: Mesh3D | null = null;
let stoneKeepsakeMesh: Mesh3D | null = null;
let grateKeepsakeMesh: Mesh3D | null = null;
let coalKeepsakeMesh: Mesh3D | null = null;

export function getFrostKeepsakeMesh(): Mesh3D {
  if (frostKeepsakeMesh) return frostKeepsakeMesh;
  const m = new LowPoly(mulberry32(0x46525354), true);
  m.column(0, 0, 0, 2.8, 0.2, 8.8, 5, { c: "#4de0d6", top: "#b8fff8", topAt: 0.45, vary: 0.06 });
  m.column(-2.4, 1.2, 0, 1.8, 0.2, 5.6, 5, { c: "#88d8ff", vary: 0.06 }, { lean: [-1.2, 0.6] });
  frostKeepsakeMesh = buildNoLod(m);
  return frostKeepsakeMesh;
}

export function getStoneKeepsakeMesh(): Mesh3D {
  if (stoneKeepsakeMesh) return stoneKeepsakeMesh;
  const m = new LowPoly(mulberry32(0x4853544e), true);
  m.column(0, 0, 0, 4.6, 3.8, 3.2, 6, { c: "#9a8a74", top: "#d4b47c", topAt: 0.55, vary: 0.08 });
  m.blob(0, 0, 3.6, 3.4, 3.0, 1.6, { c: "#c8a870", vary: 0.06 }, 0, 0.16);
  stoneKeepsakeMesh = buildNoLod(m);
  return stoneKeepsakeMesh;
}

export function getGrateKeepsakeMesh(): Mesh3D {
  if (grateKeepsakeMesh) return grateKeepsakeMesh;
  const m = new LowPoly(mulberry32(0x47524154), true);
  const iron: FaceStyle = { c: "#585662", vary: 0.05, finish: "brushed" };
  const bronze: FaceStyle = { c: "#b88446", vary: 0.05, finish: "metal" };
  m.box(0, 0, 0, 8.5, 6.5, 1.2, bronze);
  for (let x = -3; x <= 3; x += 2) m.box(x, 0, 1.2, 0.9, 5.6, 2.4, iron);
  grateKeepsakeMesh = buildNoLod(m);
  return grateKeepsakeMesh;
}

export function getCoalKeepsakeMesh(): Mesh3D {
  if (coalKeepsakeMesh) return coalKeepsakeMesh;
  const m = new LowPoly(mulberry32(0x434f414c), true);
  m.blob(0, 0, 2.2, 3.8, 3.4, 2.4, { c: "#2e1c1a", top: "#ff6820", topAt: 0.45, vary: 0.08 }, 0, 0.24);
  m.blob(1.4, -1.2, 2.8, 1.6, 1.4, 1.2, { c: "#ffb347", vary: 0.04 }, 0, 0.12);
  coalKeepsakeMesh = buildNoLod(m);
  return coalKeepsakeMesh;
}
