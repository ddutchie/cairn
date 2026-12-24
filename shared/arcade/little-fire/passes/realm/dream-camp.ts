/**
 * The dream camp at the World Tree's roots, drawn: the reflected hearth, the
 * tent, the doorway back out, an arch to each realm, and the first branch with
 * the Bifröst going on from its end. The rules are in `systems/realm.ts`; the
 * layout in `dream-camp.ts`. It owns the frame from sky to HUD.
 */
import { textWidth } from "../../../pixel/font";
import { hudFrame } from "../../../pixel/hud";
import { clamp } from "../../../pixel/kinds";
import { LowPoly, type FaceStyle } from "../../../pixel/lowpoly";
import { makeModel } from "../../../pixel/models";
import { INK } from "../../../pixel/painter";
import { type Cam3D, makeCam3D, meshFromModel, type Mesh3D, type RigPointLight } from "../../../pixel/raster3d";
import { drawMovingRig } from "../../../pixel/rig";
import { hash2, mulberry32, rgb } from "../../../pixel/terrain";
import { drawVoxelFlame } from "../../../pixel/voxels";
import {
  BRANCH_FROM, BRANCH_HALF, branchSpot, centerX, DREAM, DREAM_DOOR, DREAM_TENT, heading, RATATOSKR, REALM_BRANCHES,
} from "../../dream-camp";
import { EMBER_MAX, EMBER_STEP, HEARTH_KEEP } from "../../systems/realm";
import type { FrameCtx } from "../frame";
import { drawHeroSkillWisps, evaluateHero } from "../hero";
import { drawActionButton, drawHudHealth } from "../hud/hud";
import { drawUsables, drawUsePointer, type Usable } from "../usable";
import { addTube } from "../world-tree";
import { budgetRealmLights, buildNoLod, drawBoundEmberHud, drawRealmFx, drawRealmOverlay, lanternFlicker } from "./shared";

import { getCoalKeepsakeMesh, getFrostKeepsakeMesh, getGrateKeepsakeMesh, getStoneKeepsakeMesh } from "./keepsakes";

type V3 = [number, number, number];

/** Deck pieces: this long along the bridge, each cut into six bands of colour across it. */
const PIECE = 12;
/** Half the bridge's width, and how far of it shows from the branch. */
const DECK_HALF = 15, BRIDGE_SEEN = 216;
export const BANDS = ["#ff5f6b", "#ffa24a", "#ffe066", "#72e08e", "#5ab4ff", "#b07cff"] as const;

const pieceMeshes = new Map<number, Mesh3D>();
let campMesh: Mesh3D | null = null;
let doorMesh: Mesh3D | null = null;
let doorLightMesh: Mesh3D | null = null;
let branchMesh: Mesh3D | null = null;
const branchArchMeshes = new Map<string, Mesh3D>();
let ratatoskrMesh: Mesh3D | null = null;
let stumpMesh: Mesh3D | null = null;
let shardMesh: Mesh3D | null = null;

const ROOT_BARK: FaceStyle = { c: "#54495c", top: "#687a52", topAt: 0.62, vary: 0.1 };
const DARK_ROOT: FaceStyle = { c: "#3a3242", top: "#4c5a3f", topAt: 0.68, vary: 0.09 };
const MOSS: FaceStyle = { c: "#435638", top: "#5c7547", topAt: 0.45, vary: 0.12 };
const STONE: FaceStyle = { c: "#464258", top: "#5b5670", topAt: 0.55, vary: 0.09 };
const KEEL: FaceStyle = { c: "#262044", vary: 0.06 };

/**
 * The dream camp's undulating mossy clearing, stone stepping path, dream
 * mushrooms, and cathedral-vault roots rising out of the edge.
 */
function getCampMesh(): Mesh3D {
  if (campMesh) return campMesh;
  const m = new LowPoly(mulberry32(0x44524541), true);
  const roll = mulberry32(0x4d4f5353);

  // Multi-ring clearing ground (avoids long radial fan shading artifacts).
  const rings = 4;
  const segs = 20;
  const rMax = DREAM.r + 6;
  const ringPts: V3[][] = [];
  for (let ri = 1; ri <= rings; ri++) {
    const f = ri / rings;
    const r = rMax * f;
    const pts: V3[] = [];
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2;
      const hill = ri === rings ? -1.4 : Math.sin(a * 3 + ri) * 0.55 + (ri === 3 ? 0.6 : 0);
      pts.push([Math.cos(a) * r, Math.sin(a) * r, hill]);
    }
    ringPts.push(pts);
  }
  const groundStyle: FaceStyle = { c: "#343b30", top: "#424f38", topAt: 0.6, vary: 0.08 };
  const innerStyle: FaceStyle = { c: "#3a3f33", top: "#464e3b", topAt: 0.6, vary: 0.07 };
  const center: V3 = [0, 0, 0.25];
  for (let s = 0; s < segs; s++) {
    const k = (s + 1) % segs;
    m.tri(center, ringPts[0][s], ringPts[0][k], innerStyle, [0, 0, -4]);
  }
  for (let ri = 0; ri < rings - 1; ri++) {
    const a = ringPts[ri], b = ringPts[ri + 1];
    const st = ri < 1 ? innerStyle : groundStyle;
    for (let s = 0; s < segs; s++) {
      const k = (s + 1) % segs;
      m.tri(a[s], b[s], b[k], st, [0, 0, -6]);
      m.tri(a[s], b[k], a[k], st, [0, 0, -6]);
    }
  }
  // Underside earthen skirt so the clearing feels like a floating root-bound island.
  const outer = ringPts[rings - 1];
  const under: V3[] = outer.map(([x, y]) => [x * 0.86, y * 0.86, -18]);
  for (let s = 0; s < segs; s++) {
    const k = (s + 1) % segs;
    m.tri(outer[s], under[s], under[k], DARK_ROOT, [0, 0, -4]);
    m.tri(outer[s], under[k], outer[k], DARK_ROOT, [0, 0, -4]);
  }

  // Stepping stones leading from doorway → hearth → branch entrance.
  for (const [sx, sy, sz, yaw] of [
    [-70, -2, 0.1, 0.2], [-50, -3, 0.1, -0.15], [-32, -1, 0.1, 0.3],
    [0, 32, 0.1, 0.1], [2, 54, 0.1, -0.2], [4, 76, 0.0, 0.05],
    [22, -6, 0.1, 0.4], [38, -12, 0.1, -0.1],
  ] as const) {
    m.box(sx, sy, -0.6 + sz, 9 + roll() * 4, 7 + roll() * 3, 1.1, STONE, yaw);
  }

  // Organic moss mounds, edge boulders, ferns, and glowing dream mushrooms.
  for (let i = 0; i < 18; i++) {
    const a = roll() * Math.PI * 2;
    const r = 34 + roll() * (DREAM.r - 40);
    if (Math.abs(Math.sin(a) - 1) < 0.12 && r > 60) continue; // keep branch mouth clear
    const mx = Math.cos(a) * r, my = Math.sin(a) * r;
    if (roll() < 0.5) {
      m.blob(mx, my, -0.4, 5 + roll() * 6, 4 + roll() * 5, 1.6 + roll() * 1.4, MOSS, 0, 0.26);
    } else {
      m.blob(mx, my, 0.2, 3.5 + roll() * 3.5, 3 + roll() * 3, 2.2 + roll() * 2, STONE, 0, 0.25);
    }
    if (roll() < 0.55) {
      m.frond(mx + 2, my, 0.4, roll() * 6.28, 7 + roll() * 4, 2.2, 1.2, MOSS);
    }
  }
  // Tiny glowing spirit mushrooms clustered along the root wall.
  for (let i = 0; i < 9; i++) {
    const deg = -10 + i * 24;
    if (Math.abs(deg - 90) < 28 || Math.abs(deg - 180) < 22) continue;
    const a = deg * Math.PI / 180;
    const r = DREAM.r - 14 - roll() * 10;
    const mx = Math.cos(a) * r, my = Math.sin(a) * r;
    const cap: FaceStyle = { c: i % 2 === 0 ? "#b89bff" : "#7ee8c8", vary: 0.05 };
    m.seg([mx, my, 0], [mx, my, 4.2], 0.7, 0.5, 5, { c: "#c9c2d4", vary: 0.05 });
    m.blob(mx, my, 4.5, 2.4, 2.4, 1.3, cap, 0, 0.14);
  }

  // Sweeping Yggdrasil roots arching out of the edge and curving overhead like a vault.
  for (let deg = -18; deg <= 198; deg += 24) {
    if (Math.abs(deg - 90) < 30) continue; // branch mouth
    if (Math.abs(deg - 180) < 16) continue; // doorway back out
    const a = deg * Math.PI / 180;
    const ca = Math.cos(a), sa = Math.sin(a);
    const r0 = DREAM.r - 2;
    const h = 76 + roll() * 42;
    const lean = (roll() - 0.5) * 0.28;
    const a1 = a + lean * 0.5, a2 = a + lean;
    addTube(m, [
      [ca * (r0 - 2), sa * (r0 - 2), -6],
      [Math.cos(a1) * (r0 + 16), Math.sin(a1) * (r0 + 16), h * 0.3],
      [Math.cos(a2) * (r0 + 26), Math.sin(a2) * (r0 + 26), h * 0.65],
      [Math.cos(a2) * (r0 + 4), Math.sin(a2) * (r0 + 4), h * 0.96],
      [Math.cos(a2) * (r0 - 22), Math.sin(a2) * (r0 - 22), h + 8],
    ], [10.5, 8.6, 6.8, 4.8, 2.8], 6, ROOT_BARK, true, 0.1);
    // Grounding buttress claw reaching into the clearing.
    addTube(m, [
      [ca * (r0 - 2), sa * (r0 - 2), 6],
      [ca * (r0 - 16), sa * (r0 - 16), 1.5],
      [ca * (r0 - 30), sa * (r0 - 30), -2],
    ], [4.6, 2.8, 0.8], 5, DARK_ROOT);
  }

  // Twin carved runestone markers framing the mouth of the first branch.
  for (const side of [-1, 1]) {
    const px = side * (BRANCH_HALF + 8), py = DREAM.r - 8;
    m.box(px, py, -1, 7, 7, 2.6, STONE);
    m.seg([px, py, 1], [px, py, 16], 2.8, 2.0, 6, STONE);
    m.blob(px, py, 17, 2.6, 2.6, 2.0, { c: "#9a82f0", vary: 0.06 }, 0, 0.12);
  }

  campMesh = m.build();
  return campMesh;
}

/** The doorway back out: seamless twisting root arch on a stone threshold, built facing local −y. */
export function getDoorMesh(): Mesh3D {
  if (doorMesh) return doorMesh;
  const m = new LowPoly(mulberry32(0x444f4f52), true);
  m.box(0, 2, -1.5, 32, 16, 2.5, STONE);
  m.box(0, -4, -1.8, 22, 8, 2.0, STONE);
  for (const side of [-1, 1]) {
    addTube(m, [
      [side * 24, 5, -3],
      [side * 19, 3, 9],
      [side * 14, 2, 21],
      [side * 7, 3, 30],
      [0, 3.5, 33.5],
    ], [7.2, 6.0, 5.0, 4.2, 3.6], 7, ROOT_BARK, false, side * 0.12);
    addTube(m, [
      [side * 15, 2, -2],
      [side * 13, 2, 14],
      [side * 9, 2.5, 25],
      [0, 3, 29.5],
    ], [3.6, 3.0, 2.5, 2.2], 6, DARK_ROOT, false, -side * 0.1);
    m.blob(side * 18, 0, 0.8, 4.2, 3.6, 2.0, MOSS, 0, 0.25);
  }
  m.blob(0, 2.5, 34, 5.0, 3.8, 3.4, ROOT_BARK, 1, 0.18);
  m.blob(0, 1.5, 36.5, 3.6, 2.8, 1.5, MOSS, 0, 0.25);
  doorMesh = buildNoLod(m);
  return doorMesh;
}

/** Sunlit valley glimpse tucked cleanly inside the doorway arch (same local frame as `getDoorMesh`). */
function getDoorLightMesh(): Mesh3D {
  if (doorLightMesh) return doorLightMesh;
  const m = new LowPoly(mulberry32(0x444c4954), true);
  m.box(0, 1.4, 1.2, 22, 2.2, 22, { c: "#9be8b4", vary: 0.03 });
  m.box(0, 1.4, 22.8, 13, 2.2, 6.0, { c: "#d4ffd6", vary: 0.03 });
  doorLightMesh = buildNoLod(m);
  return doorLightMesh;
}

/** The first branch: an organic curved bark bridge from the clearing out to the Bifröst landing. */
function getBranchMesh(): Mesh3D {
  if (branchMesh) return branchMesh;
  const m = new LowPoly(mulberry32(0x4252414e), true);
  const y0 = BRANCH_FROM - 6, y1 = 10;
  const steps = 10;
  for (let i = 0; i < steps; i++) {
    const ya = y0 + (y1 - y0) * (i / steps);
    const yb = y0 + (y1 - y0) * ((i + 1) / steps);
    const xa = centerX(ya), xb = centerX(yb);
    const hw = BRANCH_HALF + (i === 0 ? 4 : i === steps - 1 ? 2 : 0);
    // Flat walkable upper bark deck
    const p00: V3 = [xa - hw, ya, -0.3], p10: V3 = [xa + hw, ya, -0.3];
    const p01: V3 = [xb - hw, yb, -0.3], p11: V3 = [xb + hw, yb, -0.3];
    // Tapered organic underside keel
    const k00: V3 = [xa - hw * 0.72, ya, -8.5], k10: V3 = [xa + hw * 0.72, ya, -8.5];
    const k01: V3 = [xb - hw * 0.72, yb, -8.5], k11: V3 = [xb + hw * 0.72, yb, -8.5];
    m.tri(p00, p10, p11, ROOT_BARK, [xa, ya, -4]);
    m.tri(p00, p11, p01, ROOT_BARK, [xa, ya, -4]);
    m.tri(p00, k00, k01, DARK_ROOT, [xa, ya, -4]);
    m.tri(p00, k01, p01, DARK_ROOT, [xa, ya, -4]);
    m.tri(p10, p11, k11, DARK_ROOT, [xa, ya, -4]);
    m.tri(p10, k11, k10, DARK_ROOT, [xa, ya, -4]);
    m.tri(k00, k10, k11, DARK_ROOT, [xa, ya, -4]);
    m.tri(k00, k11, k01, DARK_ROOT, [xa, ya, -4]);
  }
  // Raised gnarled root-rails curving along both edges of the branch.
  for (const side of [-1, 1]) {
    const rail: V3[] = [];
    const radii: number[] = [];
    for (let i = 0; i <= 6; i++) {
      const y = y0 + (y1 - y0) * (i / 6);
      rail.push([centerX(y) + side * (BRANCH_HALF + 1.5), y, 0.9 + Math.sin(i * 1.1) * 0.9]);
      radii.push(i === 0 || i === 6 ? 2.4 : 1.9);
    }
    addTube(m, rail, radii, 5, DARK_ROOT);
  }
  branchMesh = m.build();
  return branchMesh;
}

/** One piece of deck, from `i * PIECE` along the bridge, centred on its own middle. */
function getPiece(i: number): Mesh3D {
  const hit = pieceMeshes.get(i);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(0x42494652 + i), true);
  const y0 = i * PIECE, y1 = y0 + PIECE, mid = y0 + PIECE / 2;
  const cxm = centerX(mid), t0 = heading(y0), t1 = heading(y1);
  // The two ends of the piece at `u` across the bridge, from its own middle.
  const near = (u: number, z: number): V3 => [centerX(y0) - cxm + Math.cos(t0) * u, -PIECE / 2 - Math.sin(t0) * u, z];
  const far = (u: number, z: number): V3 => [centerX(y1) - cxm + Math.cos(t1) * u, PIECE / 2 - Math.sin(t1) * u, z];
  const w = (DECK_HALF * 2) / BANDS.length;
  BANDS.forEach((c, b) => {
    const lo = -DECK_HALF + b * w + 0.14, hi = lo + w - 0.28, st: FaceStyle = { c, vary: 0.04 }, inside: V3 = [(lo + hi) / 2, 0, -1.1];
    const [ta, tb, tc, td] = [near(lo, 0), near(hi, 0), far(hi, 0), far(lo, 0)];
    const [ba, bb, bc, bd] = [near(lo, -2.2), near(hi, -2.2), far(hi, -2.2), far(lo, -2.2)];
    m.tri(ta, tb, tc, st, inside);
    m.tri(ta, tc, td, st, inside);
    for (const [p, q, r, t] of [[ba, bd, bc, bb], [ta, ba, bd, td], [tb, tc, bc, bb]]) {
      m.tri(p, q, r, KEEL, inside);
      m.tri(p, r, t, KEEL, inside);
    }
  });
  const mesh = m.build();
  pieceMeshes.set(i, mesh);
  return mesh;
}

/** Ratatoskr: a chunky voxel squirrel carrying gossip between the eagle and the serpent. */
export function getRatatoskrMesh(): Mesh3D {
  if (ratatoskrMesh) return ratatoskrMesh;
  const m = makeModel(9, 11, 12, (x, y, z) => {
    const dx = x - 4, dy = y - 5;
    const adx = Math.abs(dx);
    // Fluffy curled russet tail arching high behind (+y)
    if (dy === 2 && z >= 2 && z <= 6 && adx <= 1) return z >= 5 ? "#d96c2c" : "#b85020";
    if (dy === 3 && z >= 4 && z <= 9 && adx <= 1) return z >= 8 ? "#f09048" : "#c85d24";
    if (dy === 2 && z >= 9 && z <= 11 && adx === 0) return "#f5a45c";
    if (dy === 1 && z === 10 && adx === 0) return "#f5b068";
    // Feet resting on the stump (z = 0)
    if (z === 0 && adx === 1 && dy >= -2 && dy <= 0) return "#7a3818";
    // Plump body: russet back, cream belly facing −y
    if (z >= 1 && z <= 5 && adx <= 2 && dy >= -2 && dy <= 1) {
      if (adx === 2 && (dy === -2 || dy === 1)) return null;
      if (dy === -2 && adx <= 1 && z >= 2 && z <= 4) return "#f2dfbe";
      return (x + z) % 2 === 0 ? "#c85d24" : "#d96c2c";
    }
    // Tiny golden acorn / message scroll held in front paws
    if (z === 3 && dy === -3 && adx === 0) return "#f0c450";
    if (z === 4 && dy === -3 && adx === 0) return "#8a5a2c";
    // Head, snout, bright eyes & tufted ears (z = 6..10)
    if (z >= 6 && z <= 8 && adx <= 2 && dy >= -3 && dy <= 1) {
      if (dy === -3 && (adx > 0 || z > 7)) return null;
      if (dy === -3 && z === 6 && dx === 0) return "#221614"; // nose
      if (dy === -2 && z === 7 && adx === 1) return "#181010"; // eye
      if (dy === -2 && z === 8 && adx === 1) return "#f5c898"; // brow glint
      if (adx === 2 && dy === 1) return null;
      return dy === -2 && z <= 6 ? "#ebd2aa" : "#d96c2c";
    }
    if ((z === 9 || z === 10) && adx === 2 && dy === -1) return z === 10 ? "#a03c18" : "#c85d24"; // ears
    return null;
  });
  ratatoskrMesh = meshFromModel(m, 0.95, 0.95, true, false);
  return ratatoskrMesh;
}

/** Mossy root stump where Ratatoskr perches in the dream camp. */
function getStumpMesh(): Mesh3D {
  if (stumpMesh) return stumpMesh;
  const m = new LowPoly(mulberry32(0x52415453), true);
  m.column(0, 0, -1, 7.6, 6.2, 6.5, 7, DARK_ROOT);
  m.blob(0, 0, 5.4, 5.8, 5.6, 1.4, MOSS, 0, 0.22);
  stumpMesh = buildNoLod(m);
  return stumpMesh;
}

/** Distinct sculpted mini-archway per northern realm branch so each reads by silhouette & colour. */
export function getBranchArchMesh(id: string): Mesh3D {
  const hit = branchArchMeshes.get(id);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(0x41524348 + id.charCodeAt(0) * 31), true);
  for (const side of [-1, 1]) {
    m.blob(side * 10, 0, 0, 6, 7, 2.8, ROOT_BARK, 0, 0.2);
    m.column(side * 9, -2, -1, 2.2, 0.7, 9, 5, DARK_ROOT, { lean: [side * 3, 1] });
  }
  if (id === "niflheim") {
    const iceStone: FaceStyle = { c: "#4d6682", top: "#c6dae8", topAt: 0.58, vary: 0.08 };
    const ice: FaceStyle = { c: "#72b8e0", top: "#bce6ff", topAt: 0.5, vary: 0.06, finish: "ice" };
    for (const side of [-1, 1]) {
      m.column(side * 9.5, 0, -1, 3.6, 2.6, 19, 6, iceStone, { jitter: 0.1 });
      m.column(side * 12.2, -1, 0, 2.2, 0.4, 11, 5, ice, { lean: [side * 1.5, -0.5] });
    }
    m.box(0, 0, 17.5, 24, 5.5, 4.2, iceStone);
    m.column(0, -0.5, 21.5, 3.2, 0.3, 8.5, 5, ice);
  } else if (id === "jotunheim") {
    const crag: FaceStyle = { c: "#4c4852", top: "#6f6a76", topAt: 0.6, vary: 0.09 };
    const timber: FaceStyle = { c: "#5a3d2a", vary: 0.07 };
    for (const side of [-1, 1]) {
      m.column(side * 10, 0, -1, 4.4, 3.6, 19, 6, crag, { jitter: 0.14 });
      m.blob(side * 10.5, -1, 19.5, 4.2, 3.6, 2.2, MOSS, 0, 0.22);
    }
    m.box(0, 0, 18.5, 27, 6.2, 4.8, timber);
    m.blob(0, 0, 23.2, 5.5, 4.0, 2.4, crag, 0, 0.2);
  } else if (id === "svartalfheim") {
    const basalt: FaceStyle = { c: "#2f2a2d", top: "#463d3a", topAt: 0.6, vary: 0.07 };
    const bronze: FaceStyle = { c: "#9c703c", top: "#c89858", topAt: 0.58, vary: 0.06, finish: "metal" };
    const iron: FaceStyle = { c: "#4e4c54", vary: 0.05, finish: "metal" };
    for (const side of [-1, 1]) {
      m.box(side * 9.5, 0, -1, 6.5, 6.5, 19, basalt);
      m.box(side * 9.5, -1.5, 17, 7.6, 7.4, 3.2, bronze);
    }
    m.box(0, 0, 18.5, 26, 6.4, 4.6, iron);
    m.box(0, -1.6, 22.8, 16, 4.6, 2.4, bronze);
  } else {
    // Muspelheim: jagged obsidian arch with molten cracks
    const obs: FaceStyle = { c: "#261c1c", top: "#3a2824", topAt: 0.6, vary: 0.08, finish: "gloss" };
    const lava: FaceStyle = { c: "#ff5a24", vary: 0.05 };
    for (const side of [-1, 1]) {
      m.column(side * 9.5, 0, -1, 4.2, 2.6, 20, 5, obs, { lean: [-side * 1.6, 0], jitter: 0.14 });
      m.column(side * 12.5, -0.5, 0, 2.4, 0.3, 12, 5, obs, { lean: [side * 2.2, 0] });
    }
    m.box(0, 0, 18.5, 24, 5.6, 4.5, obs);
    m.box(0, -1.2, 22.6, 15, 3.6, 2.2, lava);
  }
  const built = buildNoLod(m);
  branchArchMeshes.set(id, built);
  return built;
}

/** Small glowing rainbow shard keepsake by the reflected hearth after a completed crossing. */
export function getShardMesh(): Mesh3D {
  if (shardMesh) return shardMesh;
  const m = new LowPoly(mulberry32(0x53485244), true);
  m.column(0, 0, 0, 2.6, 0.3, 8.2, 5, { c: "#c8b4ff", vary: 0.08, finish: "crystal" });
  m.column(2.8, 1.4, 0, 1.8, 0.2, 5.4, 5, { c: "#72e08e", vary: 0.08, finish: "crystal" });
  shardMesh = buildNoLod(m);
  return shardMesh;
}

export function drawDreamCamp(f: FrameCtx): void {
  const s = f.sim, fb = f.fb, hero = s.hero;
  const realm = s.realm!;
  const prof = fb.prof;
  prof?.begin("setup");
  const cam = makeCam3D(
    { x: centerX(hero.y - 100) * 0.35 + hero.x * 0.65, y: hero.y - 104, z: hero.z + 112 },
    { x: hero.x, y: hero.y + 30, z: hero.z + 4 },
    fb.w, fb.h, 50, 8, 860,
  );
  f.cam = cam;
  f.lastCam = cam;
  f.stepFlashes();
  fb.gpuGrassCount = 0;
  fb.heatHaze = null;
  fb.mist = null;
  fb.waterScale = 1;
  fb.overheadDeckCutaway = false;
  fb.fogR = 26; fb.fogG = 20; fb.fogB = 52;
  fb.fogStart = 300; fb.fogEnd = 720;
  fb.skyClouds = 0;
  fb.skyRainbow = 0;
  fb.skyAurora = s.calm ? 0.6 : 1;
  f.configurePost(fb.fogR, fb.fogG, fb.fogB);
  fb.clearSky(10, 8, 30, fb.fogR, fb.fogG, fb.fogB, 0.4);

  const fwdX = Math.sin(hero.yaw), fwdY = Math.cos(hero.yaw);
  const rightX = Math.cos(hero.yaw), rightY = -Math.sin(hero.yaw);
  const sway = s.calm ? 0 : Math.sin(s.animT * 0.1) * 0.35;
  const lanternX = hero.x + fwdX * 1.5 + rightX * (5.6 + sway);
  const lanternY = hero.y + fwdY * 1.5 + rightY * (5.6 + sway);
  const lanternZ = hero.z + 8.8 + (s.calm ? 0 : Math.sin(hero.walkPhase * 2) * 0.45);
  const light = s.realmSystem.light;
  const emberK = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);
  const heroLight: RigPointLight = {
    x: lanternX + rightX * 3.7, y: lanternY + rightY * 3.7, z: lanternZ + 2.2,
    r: 1, g: 0.72 + 0.1 * emberK, b: 0.45, intensity: (0.7 + 0.6 * emberK) * lanternFlicker(s.animT, s.calm), range: Math.max(30, light), shadow: 1, shadowHole: 3,
  };
  const extras: RigPointLight[] = [];
  // The reflected hearth burns as bright as the real one in the valley.
  const fire = s.fire;
  const fireK = fire.lit ? clamp(fire.fuel / 100, 0, 1) : 0;
  if (fireK > 0) {
    const flick = s.calm ? 1 : 0.92 + 0.08 * Math.sin(s.animT * 0.23);
    extras.push({ x: DREAM.x, y: DREAM.y, z: 14, r: 1, g: 0.66, b: 0.38, intensity: (0.9 + 0.8 * fireK) * flick, range: 90 + 110 * fireK, shadow: 1 });
  }
  extras.push({ x: DREAM_DOOR.x - 6, y: DREAM_DOOR.y, z: 14, r: 0.7, g: 0.9, b: 0.75, intensity: 0.7, range: 60 });
  const points = budgetRealmLights(heroLight, extras, hero.y, fb.gpuOnly);
  f.flashes.appendTo(points, fb.gpuOnly ? 16 : 8);
  fb.setLights({
    ambientR: 0.18, ambientG: 0.15, ambientB: 0.32,
    groundR: 0.1, groundG: 0.08, groundB: 0.2,
    sunDirX: 0.2, sunDirY: -0.4, sunDirZ: 0.9,
    sunR: 0.12, sunG: 0.1, sunB: 0.22,
    points,
  });
  prof?.end("setup");

  prof?.begin("terrain");
  drawVoid(f, cam, hero.y);
  drawCamp(f, cam, fireK);
  const usable = campUsables(f);
  drawUsables(f, cam, usable);
  // The Bifröst, as far as it can be made out from here.
  for (let i = 0; i < BRIDGE_SEEN / PIECE; i++) {
    const mid = i * PIECE + PIECE / 2, k = 1 - mid / BRIDGE_SEEN;
    fb.drawMesh(cam, getPiece(i), centerX(mid), mid, 0, 0, 1, 0.35 + 0.6 * k, 0.12 + 0.3 * k);
  }
  prof?.end("terrain");

  prof?.begin("actors");
  const look = evaluateHero(f);
  drawMovingRig(hero, fb, cam, look.kit, look.pose, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff, -hero.yaw + Math.PI, 1.3, 1, look.pitch);
  drawHeroSkillWisps(f, cam, hero.x + look.lungeX, hero.y + look.lungeY, hero.z + look.zOff);
  const hipX = hero.x + fwdX * 1.2 + rightX * 4.2, hipY = hero.y + fwdY * 1.2 + rightY * 4.2, hipZ = hero.z + 10.6 - 6 * look.down;
  fb.drawRibbon(cam, hipX, hipY, hipZ, lanternX, lanternY, lanternZ + 2, 0.45, 68, 56, 50, 255);
  fb.drawBox(cam, lanternX - 1.1, lanternY - 1.1, lanternZ - 1.5, lanternX + 1.1, lanternY + 1.1, lanternZ - 0.8, 58, 48, 44);
  fb.drawBox(cam, lanternX - 1.2, lanternY - 1.2, lanternZ + 1.6, lanternX + 1.2, lanternY + 1.2, lanternZ + 2.3, 58, 48, 44);
  if (realm.ember > 0) {
    drawVoxelFlame(fb, cam, { x: lanternX, y: lanternY, baseZ: lanternZ - 0.9, size: 0.14 + 0.16 * emberK, heat: 0.5 + 0.4 * emberK, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: false, smoke: false });
  }
  drawRealmFx(f, "#c8e6ff", [0.65, 0.86, 1.0]);
  prof?.end("actors");

  prof?.begin("post");
  if (f.tryGpuPost()) {
    prof?.end("post");
  } else {
    f.applyPost();
    prof?.end("post");
    prof?.begin("blit");
    f.blitFB(fb);
    prof?.end("blit");
  }

  prof?.begin("world-overlay");
  drawRealmOverlay(f);
  if (!s.showSheet && !s.showSettings) drawUsePointer(f, cam, usable);
  prof?.end("world-overlay");
  prof?.begin("hud");
  drawCampHud(f);
  prof?.end("hud");
}

/** The dream camp: ground and roots, the reflected hearth, the tent, the doorway, and the branch out. */
function drawCamp(f: FrameCtx, cam: Cam3D, fireK: number): void {
  const s = f.sim, fb = f.fb;
  fb.drawMesh(cam, getCampMesh(), DREAM.x, DREAM.y, 0, 0, 1, 0.95, 0.06);
  // The first branch: an organic curved Yggdrasil bough out to the bridge's start landing.
  fb.drawMesh(cam, getBranchMesh(), 0, 0, 0, 0, 1, 0.92, 0.05);
  // The tent, as it stands at home.
  fb.drawMesh(cam, f.tentMesh, DREAM_TENT.x, DREAM_TENT.y, 0, Math.PI / 2, 1, 0.9);
  // The reflected hearth: the camp's own fire pit, with the real fire's flame in it.
  fb.drawMesh(cam, s.fire.lit ? f.pitLit : f.pitUnlit, DREAM.x, DREAM.y, 0, 0, 1, 0.95);
  if (fireK > 0) {
    drawVoxelFlame(fb, cam, { x: DREAM.x, y: DREAM.y, baseZ: 3, size: 0.45 + 0.6 * fireK, heat: 0.55 + 0.45 * fireK, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: true, smoke: false });
  }
  // The doorway back out, facing the hearth, with the valley's sunlit gleam cleanly framed inside.
  fb.drawMesh(cam, getDoorMesh(), DREAM_DOOR.x, DREAM_DOOR.y, 0, Math.PI / 2, 1, 1);
  const pulse = s.calm ? 1 : 0.85 + 0.15 * Math.sin(s.animT * 0.05);
  const lights = fb.lights, glow = fb.glowPaint;
  if (!fb.gpuOnly) fb.setLights(null);
  fb.glowPaint = 220;
  fb.drawMesh(cam, getDoorLightMesh(), DREAM_DOOR.x, DREAM_DOOR.y, 0, Math.PI / 2, 1, 0.95 + 0.2 * pulse, 0.5 + 0.25 * pulse);
  fb.glowPaint = glow;
  if (!fb.gpuOnly) fb.setLights(lights);

  // Distinct sculpted mini-archways for each northern realm branch along the clearing rim.
  for (const b of REALM_BRANCHES) {
    if (b.id === "bifrost") continue;
    const p = branchSpot(b);
    const yaw = p.rad - Math.PI / 2;
    fb.drawMesh(cam, getBranchArchMesh(b.id), p.x, p.y, 0, yaw, 1, s.day >= b.openDay ? 1.08 : 0.78);
    const [cr, cg, cb] = rgb(b.accent);
    const bright = s.day >= b.openDay ? 1.0 : 0.35;
    const c = Math.cos(yaw), sn = Math.sin(yaw);
    const rx = p.x - 0.5 * sn, ry = p.y + 0.5 * c;
    glowBox(fb, cam, rx, ry, 10.5, 4.2, 11.5, Math.round(cr * bright), Math.round(cg * bright), Math.round(cb * bright));
  }

  // Ratatoskr perched on his mossy root stump, gently bobbing and turning toward the hero.
  fb.drawMesh(cam, getStumpMesh(), RATATOSKR.x, RATATOSKR.y, 0, 0, 1, 0.95);
  const rBob = s.calm ? 0 : Math.sin(s.animT * 0.09) * 0.45;
  const distHero = Math.hypot(s.hero.x - RATATOSKR.x, s.hero.y - RATATOSKR.y);
  const targetX = distHero < 95 ? s.hero.x : DREAM.x;
  const targetY = distHero < 95 ? s.hero.y : DREAM.y;
  const tailFlick = s.calm ? 0 : Math.sin(s.animT * 0.16) * 0.08;
  const rYaw = Math.atan2(targetX - RATATOSKR.x, RATATOSKR.y - targetY) + tailFlick;
  fb.drawMesh(cam, getRatatoskrMesh(), RATATOSKR.x, RATATOSKR.y, 6.2 + rBob, rYaw, 1, 1.15);

  // Keepsakes in the clearing: one glowing pip per lit Bifröst rune post, and sculpted keepsakes per cleared realm.
  const rs = s.realmSystem;
  rs.litPosts.forEach((lit, i) => {
    const px = DREAM.x + (i - 2) * 8.5;
    const py = DREAM.y + 24;
    if (lit) {
      glowBox(fb, cam, px, py, 2.2, 1.2, 2.4, 255, 208, 112);
    } else {
      fb.drawBox(cam, px - 1.1, py - 1.1, 0, px + 1.1, py + 1.1, 2.0, 58, 52, 74);
    }
  });
  if (rs.lastTrip?.outcome === "heimdall" && (rs.lastTrip.destination ?? "bifrost") === "bifrost") {
    const g = fb.glowPaint;
    fb.glowPaint = 210;
    fb.drawMesh(cam, getShardMesh(), DREAM.x + 22, DREAM.y + 18, 0, 0.4, 1, 1.15, 0.45);
    fb.glowPaint = g;
  }
  if (rs.niflheimCleared) {
    const g = fb.glowPaint;
    fb.glowPaint = 200;
    fb.drawMesh(cam, getFrostKeepsakeMesh(), DREAM.x - 24, DREAM.y + 16, 0, 0.3, 1, 1.15, 0.4);
    fb.glowPaint = g;
  }
  if (rs.jotunheimCleared) {
    fb.drawMesh(cam, getStoneKeepsakeMesh(), DREAM.x - 12, DREAM.y - 22, 0, 0.2, 1, 1.05);
  }
  if (rs.svartalfheimCleared) {
    fb.drawMesh(cam, getGrateKeepsakeMesh(), DREAM.x + 16, DREAM.y - 22, 0, -0.25, 1, 1.08);
  }
  if (rs.muspelCoalUsed) {
    const g = fb.glowPaint;
    fb.glowPaint = 210;
    fb.drawMesh(cam, getCoalKeepsakeMesh(), DREAM.x, DREAM.y - 28, 0, 0, 1, 1.2, 0.45);
    fb.glowPaint = g;
  }
}

/** What the camp's button can use: in reach, the same one it acts on. */
function campUsables(f: FrameCtx): Usable[] {
  const s = f.sim, rs = s.realmSystem, { nearBranch } = rs;
  if (!rs.inCamp) return [];
  const pit = s.fire.lit ? f.pitLit : f.pitUnlit;
  const out: Usable[] = [
    { spot: { mesh: pit, x: DREAM.x, y: DREAM.y, z: 0, yaw: 0, scale: 1 }, near: rs.atHearth, can: !rs.takeBlocked, bare: true },
  ];
  const blocked: Record<string, string | null> = {
    muspelheim: rs.muspelheimBlocked, svartalfheim: rs.svartalfheimBlocked, jotunheim: rs.jotunheimBlocked, niflheim: rs.niflheimBlocked,
  };
  for (const b of REALM_BRANCHES) {
    if (b.id === "bifrost") continue;
    const p = branchSpot(b), shut = !!blocked[b.id];
    out.push({
      spot: { mesh: getBranchArchMesh(b.id), x: p.x, y: p.y, z: 0, yaw: p.rad - Math.PI / 2, scale: 1 },
      near: !rs.atHearth && nearBranch === b, can: !shut, quiet: shut,
    });
  }
  const atArch = rs.atHearth || (!!nearBranch && nearBranch.id !== "bifrost");
  out.push({
    spot: { mesh: getRatatoskrMesh(), x: RATATOSKR.x, y: RATATOSKR.y, z: 6.2, yaw: 0, scale: 1 }, near: !atArch && rs.atRatatoskr, can: true, bare: true,
  }, {
    spot: { mesh: getDoorMesh(), x: DREAM_DOOR.x, y: DREAM_DOOR.y, z: 0, yaw: Math.PI / 2, scale: 1 },
    near: !atArch && !rs.atRatatoskr && rs.atDoor, can: true, quiet: true,
  });
  return out;
}

/** A small self-lit box, unaffected by the scene's lights. */
export function glowBox(fb: FrameCtx["fb"], cam: Cam3D, x: number, y: number, z: number, half: number, tall: number, r: number, g: number, b: number): void {
  const lights = fb.lights, glow = fb.glowPaint;
  if (!fb.gpuOnly) fb.setLights(null);
  fb.glowPaint = 220;
  fb.drawBox(cam, x - half, y - half, z - tall / 2, x + half, y + half, z + tall / 2, r, g, b, false, 1);
  fb.glowPaint = glow;
  if (!fb.gpuOnly) fb.setLights(lights);
}

/** Motes in the void round the bridge, fixed in space so they glide past. */
export function drawVoid(f: FrameCtx, cam: Cam3D, y: number, middle: (y: number) => number = centerX): void {
  const fb = f.fb;
  const lights = fb.lights, glow = fb.glowPaint;
  if (!fb.gpuOnly) fb.setLights(null);
  fb.glowPaint = 190;
  const first = Math.floor((y - 160) / 40), last = Math.floor((y + 580) / 40);
  for (let c = first; c <= last; c++) {
    for (let k = 0; k < 5; k++) {
      const side = hash2(c, k, 11) < 0.5 ? -1 : 1;
      const lat = side * (42 + hash2(c, k, 12) * 240);
      const my = c * 40 + hash2(c, k, 13) * 40;
      const mz = -160 + hash2(c, k, 14) * 320;
      const mx = middle(my) + lat;
      const tone = hash2(c, k, 15);
      const sz = 0.5 + tone * 1.1;
      const r = tone < 0.3 ? 195 : tone < 0.6 ? 135 : 255;
      const g = tone < 0.3 ? 165 : tone < 0.6 ? 215 : 210;
      fb.drawBox(cam, mx - sz, my - sz, mz - sz, mx + sz, my + sz, mz + sz, r, g, 255, false, 1);
    }
  }
  fb.glowPaint = glow;
  if (!fb.gpuOnly) fb.setLights(lights);
}

/** The camp's HUD: the lantern, health, and what the hero stands by. */
function drawCampHud(f: FrameCtx): void {
  const s = f.sim, realm = s.realm!, rs = s.realmSystem;
  const hud = hudFrame(s.hud, f.W, f.H);
  const { lx, rx, y: top } = hud.top;
  const accent = "#c8b4ff";
  f.band(0, top + 30, 0.65);
  f.circle(lx + 3, top + 3, 3, accent);
  f.text("THE ROOTS OF THE WORLD TREE", lx + 9, top + 1, accent);
  drawHudHealth(f, rx, top + 10);
  drawBoundEmberHud(f, rx, top + 1);
  const label = `LANTERN ${Math.ceil(realm.ember)}/${EMBER_MAX} · HEARTH ${Math.round(s.fire.fuel)}`;
  f.text(label, lx, top + 10, "#ffb347");
  const bx = lx + textWidth(label) + 6, bw = Math.max(20, rx - 40 - bx);
  f.rect(bx, top + 11, bw, 4, "#1c1630");
  f.rect(bx, top + 11, Math.round(bw * clamp(realm.ember / EMBER_MAX, 0, 1)), 4, "#ffb347");

  let y = top + 34;
  if (s.bannerTimer > 0) {
    f.bannerBar(y, s.bannerText, s.bannerColor, 0.6, 38, hud.content.cx, {
      elapsed: Math.max(0, s.bannerDuration - s.bannerTimer), calm: s.calm, lx: hud.content.lx, rx: hud.content.rx,
    });
    y += 16;
  }
  const branch = rs.nearBranch;
  if (branch) {
    const hints = {
      muspelheim: rs.muspelCoalUsed ? "HEAT RISES · BANK HEAT" : "HEAT RISES · COAL REFILLS FIRE",
      niflheim: "DOUBLE COLD · RESIN TONIGHT",
      jotunheim: ["SNEAK · HEARTH HOLDS +15", "SNEAK · HEARTHSTONE II", "SNEAK · QUIET BONUS"][rs.hearthstoneLevel],
      svartalfheim: ["FORGE · GRATE GUARDS FIRE", "FORGE · GRATE II", "RUNE FORGE · +10 FIRE"][rs.grateLevel],
      bifrost: "CROSS · LEARN RAID BEARING",
    };
    const preview = s.day < branch.openDay ? `${branch.name} · OPENS DAY ${branch.openDay}` :
      branch.id === "muspelheim" && realm.ember >= EMBER_MAX ? "FULL HEAT · FLARE ON ENTRY" : hints[branch.id];
    f.bannerBar(y, preview, branch.accent, 0.8, 38, hud.content.cx);
    y += 15;
  }
  if (rs.needsEmber) {
    const text = "TAKE AN EMBER AT THE HEARTH TO CROSS";
    const w = textWidth(text) + 10;
    f.rect(Math.round(hud.content.cx - w / 2), y, w, 10, INK, 0.72);
    f.textC(text, hud.content.cx, y + 2, "#ffb347");
    y += 14;
  }
  if (s.showSheet || s.showSettings) return;
  const kbE = s.controllerMode === "remote" ? "OK" : s.controllerConnected ? "X" : s.inputMode === "pointer" ? "E" : null;
  if (branch && s.day >= branch.openDay) {
    f.textC(`${branch.name} · ${s.hasAttemptedCave ? "CLOSED" : "USES TODAY'S TRIP"}`, hud.content.cx, s.returnShareRect().y - 10, branch.accent);
  }
  if (rs.atHearth) {
    const blocked = rs.takeBlocked;
    f.bevelButton(s.feedButtonRect(), blocked === "full" ? "LANTERN FULL"
      : blocked === "hearth" ? `KEEP ${HEARTH_KEEP}`
      : `TAKE +${EMBER_STEP}`, {
      shape: "chamfer", bg: blocked ? "#2a2436" : "#5a3a1c", accent: blocked ? "#6b6380" : "#ffb35c", fg: blocked ? "#9b93b0" : "#fff2a0",
      keyBadge: blocked ? null : kbE, disabled: !!blocked, depth: 3,
    });
  } else if (branch && branch.id !== "bifrost") {
    const blocked = {
      muspelheim: rs.muspelheimBlocked, svartalfheim: rs.svartalfheimBlocked,
      jotunheim: rs.jotunheimBlocked, niflheim: rs.niflheimBlocked,
    }[branch.id];
    if (rs.canReturnShare) f.bevelButton(s.returnShareRect(), `RETURN ${EMBER_STEP}`, {
      shape: "chamfer", bg: "#302420", accent: "#ffad74", fg: "#fff0db",
      keyBadge: s.controllerMode === "remote" ? "PLAY" : s.controllerConnected ? "Y" : s.inputMode === "pointer" ? "R" : null, depth: 2,
    });
    const label = blocked === "locked" ? `DAY ${branch.openDay}`
      : blocked === "used" ? "UNTIL DAWN"
      : blocked === "ember" ? "NEED EMBER"
      : "ENTER";
    f.bevelButton(s.feedButtonRect(), label, {
      shape: "chamfer", bg: blocked ? "#242032" : "#352c40", accent: branch.accent,
      fg: blocked ? "#a89e90" : "#fff0db", keyBadge: blocked ? null : kbE, disabled: !!blocked, depth: 3,
    });
  } else if (rs.atRatatoskr) {
    f.bevelButton(s.feedButtonRect(), "RATATOSKR", {
      shape: "chamfer", bg: "#4a3320", accent: "#e8a860", fg: "#fff0d0", keyBadge: kbE, depth: 3,
    });

  } else if (rs.atDoor) {
    f.bevelButton(s.feedButtonRect(), realm.ember > 0 ? "RETURN FIRE" : "GO HOME", {
      shape: "chamfer", bg: "#2b2a44", accent, fg: "#f4efff", keyBadge: kbE, depth: 3,
    });
  }
  if (s.controllerMode !== "remote") drawActionButton(f);
}
