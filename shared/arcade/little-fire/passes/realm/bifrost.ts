/**
 * Inside the World Tree, drawn: the dream camp at its roots (the reflected
 * hearth, the tent, the doorway back out and the first branch), then the
 * Bifröst, a bridge of light over the void that only shows (and only holds)
 * where the ember's glow reaches, with the rune posts, Heimdall's gate, the
 * snuffers, and the HUD. The rules are in `systems/realm.ts`; the layout in
 * `bifrost.ts`.
 *
 * Built like the cavern's pass: it owns the frame from sky to HUD.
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
  BRANCH_FROM, BRANCH_HALF, branchSpot, BRIDGE_LEN, centerX, deckZ, DREAM, DREAM_DOOR, DREAM_TENT, GATE_FROM,
  halfWidth, heading, HEIMDALL_Y, HOLES, POSTS, postSpot, progressAt, RATATOSKR, REALM_BRANCHES, spanAt,
} from "../../bifrost";
import { inValhalla } from "../../oaths";
import { EMBER_MAX, EMBER_STEP, giftTier, HEARTH_KEEP, POST_COST, VOID_GUST_WARN } from "../../systems/realm";
import type { FrameCtx } from "../frame";
import { drawHeroSkillWisps, evaluateHero } from "../hero";
import { drawActionButton, drawHudHealth } from "../hud/hud";
import { addTube } from "../world-tree";
import { budgetRealmLights, buildNoLod, drawBoundEmberHud, drawWarmMotes, flushRealmDeaths, lanternFlicker } from "./shared";

type V3 = [number, number, number];

/** Deck pieces: this long along the bridge, each cut into six bands of colour across it. */
const PIECE = 12;
const BANDS = ["#ff5f6b", "#ffa24a", "#ffe066", "#72e08e", "#5ab4ff", "#b07cff"] as const;
/** How far a lit post's own glow shows the deck round it. */
const POST_GLOW = 95;

const pieceMeshes = new Map<number, Mesh3D>();
let postMesh: Mesh3D | null = null;
let gateMesh: Mesh3D | null = null;
let heimdallMesh: Mesh3D | null = null;
let campMesh: Mesh3D | null = null;
let doorMesh: Mesh3D | null = null;
let doorLightMesh: Mesh3D | null = null;
let branchMesh: Mesh3D | null = null;
const branchArchMeshes = new Map<string, Mesh3D>();
let ratatoskrMesh: Mesh3D | null = null;
let stumpMesh: Mesh3D | null = null;
let shardMesh: Mesh3D | null = null;
let frostKeepsakeMesh: Mesh3D | null = null;
let stoneKeepsakeMesh: Mesh3D | null = null;
let grateKeepsakeMesh: Mesh3D | null = null;
let coalKeepsakeMesh: Mesh3D | null = null;
let snufferMesh: Mesh3D | null = null;
let snufferHitMesh: Mesh3D | null = null;

const ROOT_BARK: FaceStyle = { c: "#54495c", top: "#687a52", topAt: 0.62, vary: 0.1 };
const DARK_ROOT: FaceStyle = { c: "#3a3242", top: "#4c5a3f", topAt: 0.68, vary: 0.09 };
const MOSS: FaceStyle = { c: "#435638", top: "#5c7547", topAt: 0.45, vary: 0.12 };
const STONE: FaceStyle = { c: "#464258", top: "#5b5670", topAt: 0.55, vary: 0.09 };
const GOLD: FaceStyle = { c: "#c9ae68", top: "#f0dfa0", topAt: 0.55, vary: 0.07 };
const DARK_GOLD: FaceStyle = { c: "#8f7538", top: "#b89a52", topAt: 0.6, vary: 0.06 };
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
function getDoorMesh(): Mesh3D {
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
  const cx0 = centerX(y0), cx1 = centerX(y1), cxm = centerX(mid);
  const z0 = deckZ(y0), z1 = deckZ(y1), zm = deckZ(mid);
  const t0 = heading(y0), t1 = heading(y1);
  const rx0 = Math.cos(t0), ry0 = -Math.sin(t0);
  const rx1 = Math.cos(t1), ry1 = -Math.sin(t1);
  const half = halfWidth(mid);
  const platform = half > 20;

  // Helper converting (world-relative spline pos) to local piece coords.
  const lp = (wx: number, wy: number, wz: number): V3 => [wx - cxm, wy - mid, wz - zm];

  if (platform) {
    const theta = heading(mid);
    const rx = Math.cos(theta), ry = -Math.sin(theta);
    // Stepped Asgardian stone pier with tapered dark-crystal underside.
    m.box(0, 0, -2.6, half * 2, PIECE + 0.5, 2.6, STONE, -theta);
    m.box(0, 0, -6.2, half * 2 - 4, PIECE + 0.3, 3.6, KEEL, -theta);
    // Luminous rainbow edge trims & subtle stone cross-rib inlay.
    for (const side of [-1, 1]) {
      m.box(rx * side * (half - 1.6), ry * side * (half - 1.6), -0.5, 3.2, PIECE + 0.5, 1.3,
        { c: side < 0 ? BANDS[0] : BANDS[5], vary: 0.02 }, -theta);
      m.box(rx * side * (half - 4.4), ry * side * (half - 4.4), -0.35, 1.4, PIECE + 0.5, 0.55,
        { c: side < 0 ? BANDS[1] : BANDS[4], vary: 0.02 }, -theta);
    }
    if (i % 2 === 0) {
      m.box(0, 0, -0.3, half * 2 - 7, 1.2, 0.45, DARK_GOLD, -theta);
    }
  } else {
    // Smooth spline-matched rainbow ribbon bands: zero stair-step gaps or overlaps!
    const w = (half * 2) / BANDS.length;
    for (let b = 0; b < BANDS.length; b++) {
      const lo = -half + b * w + 0.14;
      const hi = -half + (b + 1) * w - 0.14;
      const broken = HOLES.some(h => h.y1 > y0 && h.y0 < y1 && h.hi > lo && h.lo < hi);
      if (broken) continue;
      const lip = HOLES.find(h => h.y0 >= y1 && h.y0 < y1 + PIECE && h.hi > lo && h.lo < hi);
      if (lip) {
        const u = (lo + hi) / 2;
        m.box(cx1 - cxm + rx1 * u, PIECE / 2 + ry1 * u - 1, z1 - zm - 1, w - 0.5, 2, 1.7, DARK_GOLD, -t1);
      }
      const st: FaceStyle = { c: BANDS[b], vary: 0.04 };
      const topA: V3 = lp(cx0 + rx0 * lo, y0 + ry0 * lo, z0);
      const topB: V3 = lp(cx0 + rx0 * hi, y0 + ry0 * hi, z0);
      const topC: V3 = lp(cx1 + rx1 * hi, y1 + ry1 * hi, z1);
      const topD: V3 = lp(cx1 + rx1 * lo, y1 + ry1 * lo, z1);
      const botA: V3 = lp(cx0 + rx0 * lo, y0 + ry0 * lo, z0 - 2.2);
      const botB: V3 = lp(cx0 + rx0 * hi, y0 + ry0 * hi, z0 - 2.2);
      const botC: V3 = lp(cx1 + rx1 * hi, y1 + ry1 * hi, z1 - 2.2);
      const botD: V3 = lp(cx1 + rx1 * lo, y1 + ry1 * lo, z1 - 2.2);
      const midIn = lp(cxm + ((lo + hi) * 0.5), mid, zm - 1.1);
      m.tri(topA, topB, topC, st, midIn);
      m.tri(topA, topC, topD, st, midIn);
      m.tri(botA, botC, botB, KEEL, midIn);
      m.tri(botA, botD, botC, KEEL, midIn);
      m.tri(topA, botA, botD, KEEL, midIn);
      m.tri(topA, botD, topD, KEEL, midIn);
      m.tri(topB, topC, botC, KEEL, midIn);
      m.tri(topB, botC, botB, KEEL, midIn);
      // Cap exposed ends adjacent to a broken hole so holes read crisply.
      const prevHole = HOLES.some(h => h.y1 > y0 - PIECE && h.y0 < y0 && h.hi > lo && h.lo < hi);
      if (prevHole) {
        m.tri(topA, topB, botB, st, midIn);
        m.tri(topA, botB, botA, st, midIn);
      }
      const nextHole = HOLES.some(h => h.y1 > y1 && h.y0 < y1 + PIECE && h.hi > lo && h.lo < hi);
      if (nextHole) {
        m.tri(topD, botC, topC, st, midIn);
        m.tri(topD, botD, botC, st, midIn);
      }
    }
    // Luminous side energy keel beneath the rainbow outer edges.
    for (const side of [-1, 1]) {
      const ex = side * (half + 0.5);
      const e0: V3 = lp(cx0 + rx0 * ex, y0 + ry0 * ex, z0 - 1.0);
      const e1: V3 = lp(cx1 + rx1 * ex, y1 + ry1 * ex, z1 - 1.0);
      const k0: V3 = lp(cx0 + rx0 * (side * (half - 2)), y0 + ry0 * (side * (half - 2)), z0 - 4.0);
      const k1: V3 = lp(cx1 + rx1 * (side * (half - 2)), y1 + ry1 * (side * (half - 2)), z1 - 4.0);
      m.tri(e0, e1, k1, KEEL, lp(cxm, mid, zm - 1), true);
      m.tri(e0, k1, k0, KEEL, lp(cxm, mid, zm - 1), true);
    }
  }
  const mesh = m.build();
  pieceMeshes.set(i, mesh);
  return mesh;
}

/** Sculpted Norse rune-brazier obelisk with stepped base, fluted shaft, and crowned fire basket. */
export function getPostMesh(): Mesh3D {
  if (postMesh) return postMesh;
  const m = new LowPoly(mulberry32(0x504f5354), true);
  const darkIron: FaceStyle = { c: "#34303e", vary: 0.06 };
  // Stepped octagonal base pedestal with corner fins.
  m.column(0, 0, -2, 6.8, 6.2, 3.2, 8, STONE, { spin: Math.PI / 8 });
  m.column(0, 0, 1.2, 5.2, 4.4, 3.0, 8, STONE, { spin: Math.PI / 8 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    m.box(Math.cos(a) * 4.5, Math.sin(a) * 4.5, -1, 2.2, 2.2, 6.5, darkIron, a);
  }
  // Tapered fluted shaft with gold neck ring.
  m.column(0, 0, 4.2, 3.5, 2.7, 20.5, 6, STONE);
  m.column(0, 0, 23.8, 3.4, 3.6, 1.8, 6, DARK_GOLD);
  // Flared iron-and-stone brazier basket with four corner horns.
  m.column(0, 0, 25.6, 3.3, 5.6, 4.2, 8, darkIron, { spin: Math.PI / 8 });
  m.column(0, 0, 29.0, 4.8, 4.8, 1.0, 8, { c: "#3a241a", vary: 0.08 });
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const ca = Math.cos(a), sa = Math.sin(a);
    addTube(m, [
      [ca * 4.2, sa * 4.2, 27.5],
      [ca * 5.8, sa * 5.8, 31.5],
      [ca * 4.8, sa * 4.8, 34.5],
    ], [1.1, 0.9, 0.3], 4, DARK_GOLD);
  }
  postMesh = buildNoLod(m);
  return postMesh;
}

/** Monumental golden gate of Himinbjörg: stepped pillars, arched lintel, crown crest, and flanking braziers. */
export function getGateMesh(): Mesh3D {
  if (gateMesh) return gateMesh;
  const m = new LowPoly(mulberry32(0x47415445), true);
  for (const side of [-1, 1]) {
    const px = side * 38;
    // Stepped plinth base
    m.box(px, 0, -2, 16, 14, 5, STONE);
    m.box(px, 0, 3, 13, 11, 4, DARK_GOLD);
    // Fluted golden pillar
    m.column(px, 0, 7, 5.8, 4.8, 62, 8, GOLD, { spin: Math.PI / 8 });
    // Mid-shaft band & carved corbel capital
    m.box(px, 0, 36, 11.5, 11.5, 3, DARK_GOLD);
    m.box(px, 0, 68, 13.5, 12.5, 5, DARK_GOLD);
    m.box(px, 0, 73, 15.5, 13.5, 3.5, GOLD);
    // Side wing buttress fin
    m.box(px + side * 7.5, 0, 4, 3.5, 7, 34, DARK_GOLD);
    // Flanking gate brazier pedestals in front of the pillars
    const bx = side * 26, by = -14;
    m.column(bx, by, -2, 4.5, 3.4, 24, 6, GOLD);
    m.column(bx, by, 22, 3.2, 5.0, 3.6, 8, DARK_GOLD);
  }
  // Soaring twin-tier arched lintel with peaked Nordic crown.
  addTube(m, [
    [-40, 0, 74],
    [-24, 0, 82],
    [0, 0, 87],
    [24, 0, 82],
    [40, 0, 74],
  ], [5.8, 5.4, 6.2, 5.4, 5.8], 6, GOLD);
  m.box(0, 0, 76, 88, 10, 5.5, DARK_GOLD);
  // Peaked crest gable & hanging rainbow keystone crystal
  m.tri([-22, -4.8, 86], [22, -4.8, 86], [0, -4.8, 100], GOLD, [0, 0, 86], true);
  m.tri([-22, 4.8, 86], [22, 4.8, 86], [0, 4.8, 100], GOLD, [0, 0, 86], true);
  m.blob(0, -1, 72.5, 4.2, 3.0, 6.0, { c: "#c8b4ff", vary: 0.05 }, 0, 0.08);
  m.blob(0, -2, 89, 3.2, 2.2, 3.2, { c: "#ffe066", vary: 0.05 }, 0, 0.06);
  gateMesh = buildNoLod(m);
  return gateMesh;
}

/**
 * Heimdall, Watcher of the Bridge: a chunky voxel character matching the
 * proportions and craft of the valley's heroes and Wanderers (`models.ts`),
 * towering in ivory-and-gold armour with his winged horned helm, royal-blue
 * cloak, crystal-tipped spear Hofund, and curved Gjallarhorn at his hip.
 * Built facing local −y (toward the climbing hero).
 */
export function getHeimdallMesh(): Mesh3D {
  if (heimdallMesh) return heimdallMesh;
  const m = makeModel(13, 13, 21, (x, y, z) => {
    const dx = x - 6, dy = y - 6;
    const adx = Math.abs(dx), ady = Math.abs(dy);

    // Hofund spear held on his left side (player's right, x = 10)
    if (x === 10 && y === 4 && z >= 0 && z <= 19) {
      if (z >= 17) return z === 19 ? "#ffffff" : "#b8e6ff";
      if (z === 16) return "#f0d060";
      if (z === 10) return "#d8b44c";
      return "#a8b4c4";
    }
    if ((x === 9 || x === 11) && y === 4 && z === 16) return "#f0d060"; // spear crossguard

    // Curved gilded Gjallarhorn slung at his right hip (player's left, x = 1..2)
    if (z === 6 && x === 2 && y === 4) return "#c8a038";
    if (z === 7 && (x === 1 || x === 2) && y === 3) return "#e8c860";
    if (z === 8 && x === 1 && (y === 2 || y === 3)) return "#f5dfa0";
    if (z === 9 && x === 1 && y === 2) return "#fff0b8";

    // Flowing royal-blue cloak with golden hem behind (dy = 3)
    if (dy === 3 && z >= 1 && z <= 10 && adx <= (z < 4 ? 3 : 2)) {
      return z === 1 ? "#d8b44c" : z % 2 === 0 ? "#244478" : "#2e5490";
    }

    // Boots & greaves (z = 0..4)
    if (z < 5) {
      if ((adx === 1 || adx === 2) && ady <= 1) {
        if (z < 2) return dy === -1 && z === 0 ? "#b8963e" : "#4a3828";
        return z === 4 ? "#c9a84c" : "#dcd4c0";
      }
      return null;
    }

    // Torso: white lamellar cuirass, gold trim, belt & broad pauldrons (z = 5..11)
    if (z <= 11) {
      if (adx > 3 || ady > 2 || (adx === 3 && ady === 2)) return null;
      // Broad golden pauldrons on shoulders
      if (z === 10 && adx === 3 && ady <= 1) return "#f0d060";
      if (z === 11 && adx === 3 && ady === 0) return "#fff0a8";
      // Sleeves & gauntlets
      if (adx === 3 && z >= 6 && z <= 9 && ady <= 1) {
        return z === 6 ? "#c9a84c" : "#d8d0bc";
      }
      // Belt & buckle
      if (z === 6) return dx === 0 && dy === -2 ? "#ffe066" : "#5e3c20";
      // Tunic hem
      if (z === 5) return (x + y) % 2 === 0 ? "#2e5490" : "#d8b44c";
      // Royal gold breastplate stripe & wool mantle collar
      if (z === 11 && adx <= 2 && ady <= 2) {
        if (dy === -2 && adx === 1) return "#ffe066";
        return "#e8d29c";
      }
      if (dy === -2 && dx === 0) return "#e8c85a";
      if (dy === 2 && adx <= 2 && z >= 7) return "#244478";
      return (x + z) % 2 === 0 ? "#f2ead6" : "#e2d8c0";
    }

    // Bearded face & golden helm (z = 12..15)
    if (z <= 15) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      // Beard hanging slightly forward
      if (z === 12 && dy === -2 && adx <= 1) return "#d8ccb6";
      // Watchful glowing eyes
      if (z === 13 && dy === -2 && adx === 1) return "#ffe896";
      // Warm skin on face
      if (dy <= -1 && z <= 14 && adx <= 1) return z === 14 ? "#ecc49c" : "#e4b88c";
      // Helm nasal guard
      if (z === 14 && dy === -2 && dx === 0) return "#e8c85a";
      // Golden helm dome & cheekguards
      return z === 15 ? "#f5d870" : "#d4b048";
    }

    // Helm crown + sweeping gilded horns (z = 16..18)
    if (z === 16) {
      if (adx <= 1 && ady <= 1) return "#f5d870";
      if (adx === 3 && ady === 0) return "#f0e6cc";
      return null;
    }
    if (z === 17 && adx === 4 && ady === 0) return "#f5ecd6";
    if (z === 18 && adx === 4 && ady === 0) return "#ffffff";
    return null;
  });
  heimdallMesh = meshFromModel(m, 1.95, 1.95, true, false);
  return heimdallMesh;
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
function getBranchArchMesh(id: string): Mesh3D {
  const hit = branchArchMeshes.get(id);
  if (hit) return hit;
  const m = new LowPoly(mulberry32(0x41524348 + id.charCodeAt(0) * 31), true);
  for (const side of [-1, 1]) {
    m.blob(side * 10, 0, 0, 6, 7, 2.8, ROOT_BARK, 0, 0.2);
    m.column(side * 9, -2, -1, 2.2, 0.7, 9, 5, DARK_ROOT, { lean: [side * 3, 1] });
  }
  if (id === "niflheim") {
    const iceStone: FaceStyle = { c: "#4d6682", top: "#c6dae8", topAt: 0.58, vary: 0.08 };
    const ice: FaceStyle = { c: "#72b8e0", top: "#bce6ff", topAt: 0.5, vary: 0.06 };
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
    const bronze: FaceStyle = { c: "#9c703c", top: "#c89858", topAt: 0.58, vary: 0.06 };
    const iron: FaceStyle = { c: "#4e4c54", vary: 0.05 };
    for (const side of [-1, 1]) {
      m.box(side * 9.5, 0, -1, 6.5, 6.5, 19, basalt);
      m.box(side * 9.5, -1.5, 17, 7.6, 7.4, 3.2, bronze);
    }
    m.box(0, 0, 18.5, 26, 6.4, 4.6, iron);
    m.box(0, -1.6, 22.8, 16, 4.6, 2.4, bronze);
  } else {
    // Muspelheim: jagged obsidian arch with molten cracks
    const obs: FaceStyle = { c: "#261c1c", top: "#3a2824", topAt: 0.6, vary: 0.08 };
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
function getShardMesh(): Mesh3D {
  if (shardMesh) return shardMesh;
  const m = new LowPoly(mulberry32(0x53485244), true);
  m.column(0, 0, 0, 2.6, 0.3, 8.2, 5, { c: "#c8b4ff", vary: 0.08 });
  m.column(2.8, 1.4, 0, 1.8, 0.2, 5.4, 5, { c: "#72e08e", vary: 0.08 });
  shardMesh = buildNoLod(m);
  return shardMesh;
}

function getFrostKeepsakeMesh(): Mesh3D {
  if (frostKeepsakeMesh) return frostKeepsakeMesh;
  const m = new LowPoly(mulberry32(0x46525354), true);
  m.column(0, 0, 0, 2.8, 0.2, 8.8, 5, { c: "#4de0d6", top: "#b8fff8", topAt: 0.45, vary: 0.06 });
  m.column(-2.4, 1.2, 0, 1.8, 0.2, 5.6, 5, { c: "#88d8ff", vary: 0.06 }, { lean: [-1.2, 0.6] });
  frostKeepsakeMesh = buildNoLod(m);
  return frostKeepsakeMesh;
}

function getStoneKeepsakeMesh(): Mesh3D {
  if (stoneKeepsakeMesh) return stoneKeepsakeMesh;
  const m = new LowPoly(mulberry32(0x4853544e), true);
  m.column(0, 0, 0, 4.6, 3.8, 3.2, 6, { c: "#9a8a74", top: "#d4b47c", topAt: 0.55, vary: 0.08 });
  m.blob(0, 0, 3.6, 3.4, 3.0, 1.6, { c: "#c8a870", vary: 0.06 }, 0, 0.16);
  stoneKeepsakeMesh = buildNoLod(m);
  return stoneKeepsakeMesh;
}

function getGrateKeepsakeMesh(): Mesh3D {
  if (grateKeepsakeMesh) return grateKeepsakeMesh;
  const m = new LowPoly(mulberry32(0x47524154), true);
  const iron: FaceStyle = { c: "#585662", vary: 0.05 };
  const bronze: FaceStyle = { c: "#b88446", vary: 0.05 };
  m.box(0, 0, 0, 8.5, 6.5, 1.2, bronze);
  for (let x = -3; x <= 3; x += 2) m.box(x, 0, 1.2, 0.9, 5.6, 2.4, iron);
  grateKeepsakeMesh = buildNoLod(m);
  return grateKeepsakeMesh;
}

function getCoalKeepsakeMesh(): Mesh3D {
  if (coalKeepsakeMesh) return coalKeepsakeMesh;
  const m = new LowPoly(mulberry32(0x434f414c), true);
  m.blob(0, 0, 2.2, 3.8, 3.4, 2.4, { c: "#2e1c1a", top: "#ff6820", topAt: 0.45, vary: 0.08 }, 0, 0.24);
  m.blob(1.4, -1.2, 2.8, 1.6, 1.4, 1.2, { c: "#ffb347", vary: 0.04 }, 0, 0.12);
  coalKeepsakeMesh = buildNoLod(m);
  return coalKeepsakeMesh;
}

/** Cold-flame wraith snuffer: a chunky voxel creature matching the hero & shadow imps. */
export function getSnufferMesh(hit: boolean): Mesh3D {
  if (hit && snufferHitMesh) return snufferHitMesh;
  if (!hit && snufferMesh) return snufferMesh;
  const m = makeModel(9, 9, 12, (x, y, z) => {
    const dx = x - 4, dy = y - 4;
    const adx = Math.abs(dx), ady = Math.abs(dy);
    const d = adx + ady;
    // Tapered charred ash tail
    if (z < 3) {
      if (d === 0 && z >= 1) return hit ? "#e6f6ff" : "#222e46";
      if (z === 2 && d === 1) return hit ? "#ffffff" : "#344668";
      return null;
    }
    // Rounded dark-ash body wrapped in pale cold-flame shell
    if (z <= 7) {
      if (adx > 2 || ady > 2 || (adx === 2 && ady === 2)) return null;
      // Bright hollow spectral eyes facing local −y
      if ((z === 5 || z === 6) && dy === -2 && adx === 1) return hit ? "#fff4b8" : "#ffffff";
      if (z === 4 && dy === -2 && dx === 0) return hit ? "#ffffff" : "#101828";
      // Glowing icy outer wisps
      if (adx === 2 || ady === 2) {
        return (x + y + z) % 2 === 0 ? (hit ? "#ffffff" : "#8ec8ff") : (hit ? "#e0f4ff" : "#c8e6ff");
      }
      return hit ? "#f2fbff" : "#2a3854";
    }
    // Curling pale-blue cold-flame crown tongues
    if (z === 8 && d <= 2 && (x + y) % 2 === 0) return hit ? "#ffffff" : "#a8d8ff";
    if (z === 9 && d <= 1) return hit ? "#ffffff" : "#d8eeff";
    if (z === 10 && ((dx === 0 && dy === 0) || (dx === 1 && dy === -1))) return hit ? "#ffffff" : "#e8f6ff";
    if (z === 11 && dx === 0 && dy === 0) return hit ? "#ffffff" : "#9ec8f8";
    return null;
  });
  const mesh = meshFromModel(m, 1.28, 1.28, true, false);
  if (hit) snufferHitMesh = mesh;
  else snufferMesh = mesh;
  return mesh;
}

type BifrostFrame = FrameCtx;

export function drawBifrost(f: BifrostFrame): void {
  const s = f.sim, fb = f.fb, hero = s.hero;
  const realm = s.realm!;
  const rs = s.realmSystem;
  const prof = fb.prof;
  prof?.begin("setup");
  const caught = realm.catchT > 0;
  // A missed step fades to the void and back while the light carries the hero to the last post.
  const fade = caught ? 1 - Math.abs(realm.catchT - 22) / 22 : 0;

  // Smoothly pull back & lower gaze slightly as the hero approaches Heimdall's Gate
  // so the full golden arch & Heimdall frame majestically beneath the HUD.
  const gateBlend = clamp((hero.y - (GATE_FROM - 180)) / 140, 0, 1);
  const camDist = 104 + gateBlend * 44;
  const camHeight = 112 - gateBlend * 22;
  const lookY = hero.y + 30 + gateBlend * 26;
  const lookZ = hero.z + 4 + gateBlend * 24;
  const cam = makeCam3D(
    { x: centerX(hero.y - camDist + 4) * 0.35 + hero.x * 0.65, y: hero.y - camDist, z: hero.z + camHeight },
    { x: hero.x, y: lookY, z: lookZ },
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

  // The ember lights the way; lit posts and Heimdall's gate light their own.
  const fwdX = Math.sin(hero.yaw), fwdY = Math.cos(hero.yaw);
  const rightX = Math.cos(hero.yaw), rightY = -Math.sin(hero.yaw);
  const sway = s.calm ? 0 : Math.sin(s.animT * 0.1) * 0.35;
  const lanternX = hero.x + fwdX * 1.5 + rightX * (5.6 + sway);
  const lanternY = hero.y + fwdY * 1.5 + rightY * (5.6 + sway);
  const lanternZ = hero.z + 8.8 + (s.calm ? 0 : Math.sin(hero.walkPhase * 2) * 0.45);
  const light = rs.light;
  const emberK = clamp(realm.ember / Math.max(1, realm.emberMax), 0, 1);
  const flickL = lanternFlicker(s.animT, s.calm);
  const heroLight: RigPointLight = {
    x: lanternX + rightX * 3.7, y: lanternY + rightY * 3.7, z: lanternZ + 2.2,
    r: 1, g: 0.72 + 0.1 * emberK, b: 0.45, intensity: (0.7 + 0.6 * emberK) * flickL, range: Math.max(30, light), shadow: 1, shadowHole: 3,
  };
  const extras: RigPointLight[] = [];
  POSTS.forEach((_, i) => {
    if (!rs.litPosts[i]) return;
    const p = postSpot(i);
    extras.push({ x: p.x, y: p.y, z: p.z + 34, r: 1, g: 0.78, b: 0.5, intensity: 1.2, range: 120 });
  });
  const gate = { x: centerX(HEIMDALL_Y), y: HEIMDALL_Y, z: deckZ(HEIMDALL_Y) };
  const valhalla = inValhalla(s.day);
  if (gate.y - hero.y < 620) {
    extras.push({
      x: gate.x, y: gate.y - 10, z: gate.z + 40,
      r: valhalla ? 1.0 : 0.85, g: valhalla ? 0.88 : 0.8, b: valhalla ? 0.45 : 1,
      intensity: valhalla ? 1.35 : 1.15, range: valhalla ? 210 : 170,
    });
  }
  // The reflected hearth burns as bright as the real one in the valley.
  const fire = s.fire;
  const fireK = fire.lit ? clamp(fire.fuel / 100, 0, 1) : 0;
  const nearCamp = hero.y < 420;
  if (nearCamp && fireK > 0) {
    const flick = s.calm ? 1 : 0.92 + 0.08 * Math.sin(s.animT * 0.23);
    extras.push({ x: DREAM.x, y: DREAM.y, z: 14, r: 1, g: 0.66, b: 0.38, intensity: (0.9 + 0.8 * fireK) * flick, range: 90 + 110 * fireK, shadow: 1 });
  }
  if (nearCamp) extras.push({ x: DREAM_DOOR.x - 6, y: DREAM_DOOR.y, z: 14, r: 0.7, g: 0.9, b: 0.75, intensity: 0.7, range: 60 });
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
  // Motes drifting in the void, above and below the bridge: the only sense of how far there is to fall.
  drawVoid(f, cam, hero.y);
  if (nearCamp) drawDreamCamp(f, cam, fireK);
  if (fade < 0.6) {
    // The deck shows only inside a glow: the ember's, a lit post's, or the landings at either end.
    const from = Math.max(0, Math.floor((hero.y - 150) / PIECE));
    const to = Math.min(Math.ceil((BRIDGE_LEN + 40) / PIECE), Math.floor((hero.y + 520) / PIECE));
    for (let i = from; i <= to; i++) {
      const mid = i * PIECE + PIECE / 2;
      const cx = centerX(mid), cz = deckZ(mid);
      let k = light > 0 ? 1 - clamp((Math.hypot(cx - hero.x, mid - hero.y) - light * 0.75) / (light * 0.35), 0, 1) : 0;
      if (mid < 70 || mid >= GATE_FROM - 20) k = Math.max(k, 0.8);
      POSTS.forEach((p, j) => {
        if (rs.litPosts[j]) k = Math.max(k, 1 - clamp((Math.abs(mid - p) - POST_GLOW * 0.6) / (POST_GLOW * 0.4), 0, 1));
      });
      if (k <= 0.02) continue;
      fb.drawMesh(cam, getPiece(i), cx, mid, cz, 0, 1, 0.6 + 0.4 * k, 0.15 + 0.3 * k);
    }
    // Subtle warning glints along the edges of broken-plank holes so they read early under a dim ember.
    if (!s.calm) {
      for (const h of HOLES) {
        if (h.y1 < hero.y - 60 || h.y0 > hero.y + 320) continue;
        const my = (h.y0 + h.y1) * 0.5;
        const dist = Math.hypot(centerX(my) - hero.x, my - hero.y);
        if (dist > Math.max(95, light * 1.15)) continue;
        const hz = deckZ(my);
        const mx = centerX(my) + (h.lo + h.hi) * 0.5;
        const pulse = 0.55 + 0.45 * Math.sin(s.animT * 0.14 + my * 0.1);
        glowBox(fb, cam, mx, h.y0 + 1, hz + 0.4, 1.4, 1.2, Math.round(255 * pulse), Math.round(160 * pulse), Math.round(110 * pulse));
      }
    }
  }
  prof?.end("terrain");

  prof?.begin("props");
  POSTS.forEach((_, i) => {
    const p = postSpot(i);
    if (p.y < hero.y - 160 || p.y > hero.y + 560) return;
    fb.drawMesh(cam, getPostMesh(), p.x, p.y, p.z, 0, 1, rs.litPosts[i] ? 1.15 : 0.78);
    if (rs.litPosts[i]) {
      drawVoxelFlame(fb, cam, { x: p.x, y: p.y, baseZ: p.z + 29.5, size: 0.65, heat: 0.95, glowK: 1, daylight: 0, t: s.t, calm: s.calm, emberBed: true, smoke: false });
      glowBox(fb, cam, p.x, p.y - 3.3, p.z + 14.5, 0.75, 7.5, 255, 200, 105);
    } else {
      // Dormant runes stir and brighten as the ember comes near.
      const near = clamp(1 - (Math.hypot(p.x - hero.x, p.y - hero.y) - 30) / 70, 0, 1);
      const pulse = s.calm ? 1 : 0.8 + 0.2 * Math.sin(s.animT * 0.08 + i);
      glowBox(fb, cam, p.x, p.y - 3.3, p.z + 14.5, 0.7, 6.2,
        Math.round((95 + 115 * near) * pulse), Math.round((80 + 85 * near) * pulse), 255);
    }
    // Floating rune shards orbiting beside post platforms for environmental storytelling.
    const shZ = p.z + 8 + (s.calm ? 0 : Math.sin(s.animT * 0.07 + i * 1.7) * 2.2);
    glowBox(fb, cam, p.x - 16, p.y + 6, shZ, 1.0, 3.2, 185, 160, 255);
    glowBox(fb, cam, p.x + 16, p.y - 5, shZ + 2, 0.9, 2.8, 128, 224, 240);
  });
  if (gate.y - hero.y < 680) {
    fb.drawMesh(cam, getGateMesh(), gate.x, gate.y + 14, gate.z, 0, 1, valhalla ? 1.32 : 1.18, valhalla ? 0.36 : 0.22);
    // Flanking white-gold flames atop the gate's brazier pedestals.
    for (const side of [-1, 1]) {
      drawVoxelFlame(fb, cam, {
        x: gate.x + side * 26, y: gate.y, baseZ: gate.z + 25.5,
        size: valhalla ? 0.75 : 0.58, heat: 1.0, glowK: 1.15, daylight: 0, t: s.t, calm: s.calm, emberBed: true, smoke: false,
      });
    }
    if (valhalla) {
      // Distinct golden-violet aurora flare crowning Heimdall's Gate in Valhalla.
      const ap = s.calm ? 1 : 0.8 + 0.2 * Math.sin(s.animT * 0.08);
      glowBox(fb, cam, gate.x, gate.y + 13, gate.z + 94, 18, 6, Math.round(255 * ap), Math.round(224 * ap), Math.round(108 * ap));
    }
    fb.drawMesh(cam, getHeimdallMesh(), gate.x, gate.y, gate.z, Math.atan2(hero.x - gate.x, gate.y - hero.y), 1.0, 1.18);
  }
  prof?.end("props");

  prof?.begin("actors");
  if (fade < 0.6) {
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
    if (rs.warm) drawWarmMotes(fb, cam, hero.x, hero.y, hero.z, s.animT, s.calm, 255, 206, 112);
  }
  // Snuffers: sculpted cold-flame wraiths drifting and leaning toward the lantern.
  for (const e of s.enemies) {
    if (e.hp <= 0) continue;
    const flick = s.calm ? 0 : Math.sin(s.animT * 0.14 + e.id) * 1.4;
    const hit = e.hitFlash > 0;
    const glow = fb.glowPaint;
    fb.glowPaint = hit ? 255 : 210;
    fb.drawMesh(cam, getSnufferMesh(hit), e.x, e.y, e.z + flick, -e.yaw + Math.PI, 1.05, hit ? 1.5 : 1.05, hit ? 0.8 : 0.4);
    fb.glowPaint = glow;
  }
  flushRealmDeaths(f, "#c8e6ff", [0.65, 0.86, 1.0]);
  for (const p of s.projectiles) {
    fb.drawRibbon(cam, p.x - p.vx * 2, p.y - p.vy * 2, p.z - p.vz * 2, p.x, p.y, p.z, 2, 130, 239, 223, 235);
  }
  for (const p of s.particles) {
    const [r, g, b] = rgb(p.color);
    const size = Math.max(0.6, p.size * 0.45);
    if (p.kind === "smoke") fb.stipple = true;
    fb.drawBox(cam, p.x - size, p.y - size, p.z - size, p.x + size, p.y + size, p.z + size, r, g, b);
    fb.stipple = false;
  }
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
  for (const p of s.pops) {
    const point = f.toScreen2D(cam, p.x, p.y, p.z);
    if (point) f.textC(p.text, point.x, point.y, p.color);
  }
  prof?.end("world-overlay");
  prof?.begin("hud");
  drawBifrostHud(f, fade);
  prof?.end("hud");
}

/** The dream camp: ground and roots, the reflected hearth, the tent, the doorway, and the branch out. */
function drawDreamCamp(f: BifrostFrame, cam: Cam3D, fireK: number): void {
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
  POSTS.forEach((_, i) => {
    const px = DREAM.x + (i - 2) * 8.5;
    const py = DREAM.y + 24;
    if (rs.litPosts[i]) {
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

/** A small self-lit box, unaffected by the scene's lights. */
function glowBox(fb: FrameCtx["fb"], cam: Cam3D, x: number, y: number, z: number, half: number, tall: number, r: number, g: number, b: number): void {
  const lights = fb.lights, glow = fb.glowPaint;
  if (!fb.gpuOnly) fb.setLights(null);
  fb.glowPaint = 220;
  fb.drawBox(cam, x - half, y - half, z - tall / 2, x + half, y + half, z + tall / 2, r, g, b, false, 1);
  fb.glowPaint = glow;
  if (!fb.gpuOnly) fb.setLights(lights);
}

/** Motes in the void round the bridge, fixed in space so they glide past. */
function drawVoid(f: BifrostFrame, cam: Cam3D, y: number): void {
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
      const mz = deckZ(my) - 160 + hash2(c, k, 14) * 320;
      const mx = centerX(my) + lat;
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

/** The climb's HUD: where on the bridge, the ember, health, and the post or the way down. */
function drawBifrostHud(f: BifrostFrame, fade: number): void {
  const s = f.sim, realm = s.realm!, rs = s.realmSystem;
  const hud = hudFrame(s.hud, f.W, f.H);
  const { lx, rx, y: top } = hud.top;
  const accent = "#c8b4ff";
  f.band(0, top + 30, 0.65);
  const span = spanAt(s.hero.y);
  const camp = rs.inCamp;
  const where = s.hero.y >= GATE_FROM ? "HEIMDALL'S GATE" : span ? `SPAN ${span.index}/6` : "THE FIRST BRANCH";
  f.circle(lx + 3, top + 3, 3, accent);
  f.text(camp ? "THE ROOTS OF THE WORLD TREE" : `THE BIFROST · ${where}`, lx + 9, top + 1, accent);
  drawHudHealth(f, rx, top + 10);
  drawBoundEmberHud(f, rx, top + 1);
  // The ember: what is left in the lantern (in the camp, out of what it holds), and whether a post's warmth holds it.
  const k = clamp(realm.ember / Math.max(1, camp ? EMBER_MAX : realm.emberMax), 0, 1);
  const label = camp ? `LANTERN ${Math.ceil(realm.ember)}/${EMBER_MAX} · HEARTH ${Math.round(s.fire.fuel)}`
    : rs.warm ? `EMBER ${Math.ceil(realm.ember)} · WARM` : `EMBER ${Math.ceil(realm.ember)}`;
  f.text(label, lx, top + 10, !camp && k < 0.25 ? "#ff6b4a" : "#ffb347");
  const bx = lx + textWidth(label) + 6, bw = Math.max(20, rx - 40 - bx);
  f.rect(bx, top + 11, bw, 4, "#1c1630");
  f.rect(bx, top + 11, Math.round(bw * k), 4, !camp && k < 0.25 ? "#ff6b4a" : "#ffb347");
  // How far along the bridge, with a tick per post.
  const pw = rx - lx;
  f.rect(lx, top + 21, pw, 2, "#1c1630");
  f.rect(lx, top + 21, Math.round(pw * progressAt(s.hero.y)), 2, accent);
  POSTS.forEach((p, i) => {
    const x = lx + Math.round(pw * progressAt(p));
    f.rect(x - 1, top + 19, 2, 6, rs.litPosts[i] ? "#ffd58c" : "#5b5478");
  });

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
      jotunheim: rs.hasHearthstone ? "SNEAK · QUIET BONUS" : "SNEAK · HEARTH CAP 115",
      svartalfheim: rs.hasGrate ? "RUNE FORGE · +10 FIRE" : "FORGE · GRATE GUARDS FIRE",
      bifrost: "CROSS · LEARN RAID BEARING",
    };
    const preview = s.day < branch.openDay ? `OPENS DAY ${branch.openDay}` :
      branch.id === "muspelheim" && realm.ember >= EMBER_MAX ? "FULL HEAT · FLARE ON ENTRY" : hints[branch.id];
    f.bannerBar(y, preview, branch.accent, 0.8, 38, hud.content.cx);
    y += 15;
  } else if (!camp && !realm.gustWarn && !s.bannerTimer) {
    const lit = rs.litPosts.filter(Boolean).length;
    const tier = giftTier(realm.ember, lit);
    const hint = tier === 3 ? "HORN · FEWER RAIDERS" : tier === 2 ? `SHARD · HORN AT ${lit >= 3 ? 6 : 12}` : "BEARING · SHARD AT 6";
    f.textC(hint, hud.content.cx, y, accent);
  }
  if (rs.needsEmber) {
    const text = "TAKE AN EMBER AT THE HEARTH TO CROSS";
    const w = textWidth(text) + 10;
    f.rect(Math.round(hud.content.cx - w / 2), y, w, 10, INK, 0.72);
    f.textC(text, hud.content.cx, y + 2, "#ffb347");
    y += 14;
  }
  if (realm.gustWarn > 0 && !camp) {
    const sheltered = POSTS.some((_, i) => Math.hypot(postSpot(i).x - s.hero.x, postSpot(i).y - s.hero.y) <= 42);
    const text = sheltered ? "GUST COMING · THE POST SHELTERS YOU" : "GUST COMING · GET TO A POST";
    const flash = !s.calm && ((s.t >> 3) & 1) === 1;
    const w = textWidth(text) + 10;
    f.rect(Math.round(hud.content.cx - w / 2), y, w, 10, INK, 0.72);
    f.textC(text, hud.content.cx, y + 2, flash ? "#ffffff" : sheltered ? accent : "#ff9e44");
    // Wind lines across the screen as it nears.
    if (!s.calm) {
      const kk = 1 - realm.gustWarn / VOID_GUST_WARN;
      for (let i = 0; i < 4 + Math.round(kk * 8); i++) {
        const ly = Math.round(y + 16 + ((i * 53) % Math.max(1, f.H - y - 60)));
        const len = 14 + ((i * 29) % 22);
        const lx2 = f.W - ((s.t * (5 + (i % 3) * 2) + i * 71) % (f.W + len));
        f.rect(lx2, ly, len, 1, "#b9a8e8", 0.35 + 0.4 * kk);
      }
    }
  }
  if (fade > 0) {
    f.rect(0, 0, f.W, f.H, "#120c24", clamp(fade, 0, 1));
    if (fade > 0.5) f.textC("THE LIGHT CATCHES YOU", f.W / 2, f.H / 2 - 4, accent);
    return;
  }
  if (s.showSheet || s.showSettings) return;
  const kbE = s.controllerMode === "remote" ? "OK" : s.controllerConnected ? "X" : s.inputMode === "pointer" ? "E" : null;
  if (branch && s.day >= branch.openDay) {
    f.textC("USES TODAY'S EXPEDITION", hud.content.cx, s.returnShareRect().y - 10, branch.accent);
  }
  if (rs.postToLight >= 0) {
    const can = rs.canLightPost;
    f.bevelButton(s.feedButtonRect(), can ? `LIGHT THE RUNE POST (-${POST_COST} EMBER)` : "TOO LITTLE EMBER TO LIGHT IT", {
      shape: "chamfer", bg: can ? "#5a3a1c" : "#2a2436", accent: can ? "#ffd58c" : "#6b6380", fg: can ? "#fff2a0" : "#9b93b0",
      keyBadge: can ? kbE : null, disabled: !can, pulse: can && !s.calm && ((s.t >> 4) & 1) === 1, depth: 3,
    });
  } else if (rs.atHearth) {
    const blocked = rs.takeBlocked;
    f.bevelButton(s.feedButtonRect(), blocked === "full" ? "THE LANTERN IS FULL"
      : blocked === "hearth" ? `THE HEARTH MUST KEEP ${HEARTH_KEEP}`
      : `TAKE AN EMBER · +${EMBER_STEP} TO THE LANTERN`, {
      shape: "chamfer", bg: blocked ? "#2a2436" : "#5a3a1c", accent: blocked ? "#6b6380" : "#ffb35c", fg: blocked ? "#9b93b0" : "#fff2a0",
      keyBadge: blocked ? null : kbE, disabled: !!blocked, depth: 3,
    });
  } else if (rs.atMuspelheimBranch) {
    const blocked = rs.muspelheimBlocked;
    if (!blocked) {
      if (rs.canReturnShare) f.bevelButton(s.returnShareRect(), `RETURN ${EMBER_STEP} FIRE`, {
        shape: "chamfer", bg: "#302420", accent: "#ffad74", fg: "#fff0db",
        keyBadge: s.inputMode === "pointer" ? "R" : null, depth: 2,
      });
    }
    const label = blocked === "locked" ? "MUSPELHEIM · OPENS IN ACT IV"
      : blocked === "used" ? "MUSPELHEIM · CLOSED UNTIL DAWN"
      : blocked === "ember" ? "MUSPELHEIM · TAKE AN EMBER FIRST"
      : "ENTER MUSPELHEIM";
    f.bevelButton(s.feedButtonRect(), label, {
      shape: "chamfer", bg: blocked ? "#2a1a18" : "#642616", accent: blocked ? "#785044" : "#ff7248",
      fg: blocked ? "#a88878" : "#ffe8d0", keyBadge: blocked ? null : kbE, disabled: !!blocked, depth: 3,
    });
  } else if (rs.atSvartalfheimBranch) {
    const blocked = rs.svartalfheimBlocked;
    const label = blocked === "locked" ? "SVARTALFHEIM · OPENS IN ACT III"
      : blocked === "used" ? "SVARTALFHEIM · CLOSED UNTIL DAWN"
      : blocked === "ember" ? "SVARTALFHEIM · TAKE AN EMBER FIRST"
      : "ENTER SVARTALFHEIM";
    f.bevelButton(s.feedButtonRect(), label, {
      shape: "chamfer", bg: blocked ? "#262020" : "#563218", accent: blocked ? "#6e5c50" : "#ffa85c",
      fg: blocked ? "#9e8e82" : "#fff0c8", keyBadge: blocked ? null : kbE, disabled: !!blocked, depth: 3,
    });
  } else if (rs.atJotunheimBranch) {
    const blocked = rs.jotunheimBlocked;
    const label = blocked === "locked" ? "JOTUNHEIM · OPENS IN ACT III"
      : blocked === "used" ? "JOTUNHEIM · CLOSED UNTIL DAWN"
      : blocked === "ember" ? "JOTUNHEIM · TAKE AN EMBER FIRST"
      : "ENTER JOTUNHEIM";
    f.bevelButton(s.feedButtonRect(), label, {
      shape: "chamfer", bg: blocked ? "#2a2630" : "#4f3c24", accent: blocked ? "#786e60" : "#d4b47c",
      fg: blocked ? "#a89e90" : "#fff0d0", keyBadge: blocked ? null : kbE, disabled: !!blocked, depth: 3,
    });
  } else if (rs.atNiflheimBranch) {
    const blocked = rs.niflheimBlocked;
    const label = blocked === "locked" ? "NIFLHEIM · OPENS DAY 5"
      : blocked === "used" ? "NIFLHEIM · CLOSED UNTIL DAWN"
      : blocked === "ember" ? "NIFLHEIM · TAKE AN EMBER FIRST"
      : "ENTER NIFLHEIM";
    f.bevelButton(s.feedButtonRect(), label, {
      shape: "chamfer", bg: blocked ? "#202836" : "#224658", accent: blocked ? "#5b6d80" : "#9be0ff",
      fg: blocked ? "#90a4b8" : "#e8f8ff", keyBadge: blocked ? null : kbE, disabled: !!blocked, depth: 3,
    });
  } else if (rs.atRatatoskr) {
    f.bevelButton(s.feedButtonRect(), "TALK TO RATATOSKR", {
      shape: "chamfer", bg: "#4a3320", accent: "#e8a860", fg: "#fff0d0", keyBadge: kbE, depth: 3,
    });

  } else if (rs.atDoor) {
    f.bevelButton(s.feedButtonRect(), realm.ember > 0 ? "GO BACK OUT · RETURN THE EMBER" : "GO BACK OUT TO THE VALLEY", {
      shape: "chamfer", bg: "#2b2a44", accent, fg: "#f4efff", keyBadge: kbE, depth: 3,
    });
  }
  if (s.controllerMode !== "remote") drawActionButton(f);
}
