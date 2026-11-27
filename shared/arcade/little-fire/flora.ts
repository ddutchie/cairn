/**
 * Procedural trees for A Little Fire (realism slice 19), after cinderwatch's
 * flora builders (`33-flora.js`): tiered pines with ragged skirts, branching
 * broadleaf with leaf clumps at the tips, and willows with hanging strands.
 * Built once from a fixed seed with the slice 18 `LowPoly` hooks: `deform`
 * raggeds the pine hems, `falloff` darkens toward the trunk (baked AO), and
 * `sway` weights let crowns and strands move while trunks stay rooted.
 *
 * Budget: about the old oak's ~95 tris each (the LOD keeps the largest third).
 * Mesh space: +Z up, the base on z = 0, flat (lit by the forward rig).
 */
import { LowPoly, type FaceStyle } from "../pixel/lowpoly";
import type { Mesh3D } from "../pixel/raster3d";
import { mulberry32 } from "../pixel/terrain";

export type TreeSpecies = "pine" | "broadleaf" | "willow" | "charred";

export interface FloraMeshes {
  pine: Mesh3D[];
  broadleaf: Mesh3D[];
  willow: Mesh3D[];
  charred: Mesh3D[];
}

const BARK: FaceStyle = { c: "#3b281a", vary: 0.05 };
const BARK_GREY: FaceStyle = { c: "#4a3f35", vary: 0.05 };

function pine(rand: () => number, flat: boolean): Mesh3D {
  const lp = new LowPoly(rand, flat);
  const r = (a: number, b: number) => a + rand() * (b - a);
  const h = r(40, 52);
  const lx = r(-1.5, 1.5), ly = r(-1.5, 1.5);
  lp.seg([0, 0, -1], [lx, ly, h * 0.9], 2.6, 0.8, 5, BARK, { cap: false });
  const tiers = 5;
  for (let k = 0; k < tiers; k++) {
    const u = k / (tiers - 1);
    const z = h * (0.2 + 0.62 * u), rad = h * (0.3 - 0.2 * u) * r(0.9, 1.08), th = h * (0.3 - 0.12 * u);
    const ph = rand() * 6.283;
    const tone = { c: u > 0.6 ? "#2f5a38" : "#24452c", top: "#3f7046", topAt: 0.55, vary: 0.08 };
    const cx = lx * (z / h), cy = ly * (z / h);
    lp.column(cx, cy, z, rad, 0, th, 7, tone, {
      // Ragged, drooping hem: rim vertices dip and bulge by angle.
      deform: (v) => {
        if (v[2] > z + 0.01) return;
        const a = Math.atan2(v[1] - cy, v[0] - cx);
        const j = 0.85 + 0.3 * (0.5 + 0.5 * Math.sin(a * 3 + ph)) * (0.5 + 0.5 * Math.cos(a * 5 - ph));
        v[0] = cx + (v[0] - cx) * j;
        v[1] = cy + (v[1] - cy) * j;
        v[2] -= th * 0.22 * (j - 0.85) * 3;
      },
      falloff: (v) => Math.min(1, Math.hypot(v[0] - cx, v[1] - cy) / rad + (v[2] - z) / th),
      sway: (v) => Math.min(1, (0.35 + 0.65 * Math.hypot(v[0] - cx, v[1] - cy) / rad) * (0.35 + 0.65 * u)),
    });
  }
  return lp.build();
}

function broadleaf(rand: () => number, autumn: boolean, flat: boolean): Mesh3D {
  const lp = new LowPoly(rand, flat);
  const r = (a: number, b: number) => a + rand() * (b - a);
  const h = r(22, 28);
  const top: [number, number, number] = [r(-3, 3), r(-3, 3), h];
  lp.seg([0, 0, -1], top, 3.4, 2, 5, BARK, { cap: false });
  const leaf: FaceStyle = autumn
    ? { c: "#6b4a22", top: "#a8742c", topAt: 0.45, vary: 0.1 }
    : { c: "#2b4630", top: "#4a6e45", topAt: 0.45, vary: 0.09 };
  const crownZ = h + 6;
  const clump = (x: number, y: number, z: number, s: number) =>
    lp.blob(x, y, z, s, s, s * 0.78, leaf, 1, 0.18, {
      falloff: (v) => Math.min(1, 0.3 + (v[2] - (z - s)) / (s * 1.6)),
      sway: (v) => Math.min(1, Math.max(0, (v[2] - h * 0.6) / (crownZ + 10 - h * 0.6))),
    });
  // Three limbs fork off the trunk top, each ending in a leaf clump.
  const spin = rand() * 6.283;
  for (let i = 0; i < 3; i++) {
    const a = spin + (i / 3) * 6.283 + r(-0.3, 0.3), reach = r(8, 11);
    const tip: [number, number, number] = [top[0] + Math.cos(a) * reach, top[1] + Math.sin(a) * reach, h + r(3, 7)];
    lp.seg([top[0] * 0.8, top[1] * 0.8, h * 0.8], tip, 1.4, 0.7, 4, BARK, { cap: false, sway: (v) => Math.max(0, (v[2] - h * 0.8) / 20) });
    clump(tip[0], tip[1], tip[2] + 2, r(7, 9));
  }
  clump(top[0], top[1], crownZ + 2, r(9, 11));
  return lp.build();
}

function willow(rand: () => number, flat: boolean): Mesh3D {
  const lp = new LowPoly(rand, flat);
  const r = (a: number, b: number) => a + rand() * (b - a);
  // Bent trunk: three segments wandering upward.
  let p: [number, number, number] = [0, 0, -1];
  let rad = 3.6;
  for (let k = 0; k < 3; k++) {
    const q: [number, number, number] = [p[0] + r(-3, 3), p[1] + r(-3, 3), p[2] + r(8, 10)];
    lp.seg(p, q, rad, rad * 0.78, 5, BARK_GREY, { cap: false });
    p = q;
    rad *= 0.78;
  }
  const leaf: FaceStyle = { c: "#4f6b34", top: "#7d9a4a", topAt: 0.4, vary: 0.09 };
  const strand: FaceStyle = { c: "#5f7d3c", vary: 0.12 };
  const crowns: [number, number, number][] = [
    [p[0] + r(-4, 4), p[1] + r(-4, 4), p[2] + 4],
    [p[0] + r(-6, 6), p[1] + r(-6, 6), p[2] + 1],
  ];
  for (const [cx, cy, cz] of crowns) {
    const s = r(10, 12);
    lp.blob(cx, cy, cz, s, s, s * 0.45, leaf, 1, 0.15, {
      falloff: (v) => Math.min(1, 0.35 + (v[2] - (cz - s * 0.45)) / s),
      sway: () => 0.55,
    });
    // Strands hang from the canopy rim and sway the most.
    for (let i = 0; i < 5; i++) {
      const a = rand() * 6.283, rr = s * r(0.7, 0.95);
      const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr, z = cz - s * 0.2;
      lp.frond(x, y, z, a, r(2.5, 4), r(1, 1.6), r(12, 18), strand, { sway: (v) => Math.min(1, 0.5 + (z - v[2]) / 18) });
    }
  }
  return lp.build();
}

function charred(rand: () => number, flat: boolean): Mesh3D {
  const lp = new LowPoly(rand, flat);
  const r = (a: number, b: number) => a + rand() * (b - a);
  const darkBark: FaceStyle = { c: "#1d1614", vary: 0.05 };
  const emberTip: FaceStyle = { c: "#b84418", top: "#ff7a28", topAt: 0.4, vary: 0.08 };
  const h = r(24, 32);
  const top: [number, number, number] = [r(-3, 3), r(-3, 3), h * 0.65];
  lp.seg([0, 0, -1], top, 3.3, 1.9, 5, darkBark, { cap: false, sway: (v) => Math.min(1, Math.max(0, v[2] / h)) });
  const spin = rand() * 6.283;
  for (let i = 0; i < 4; i++) {
    const a = spin + (i / 4) * 6.283 + r(-0.35, 0.35);
    const reach = r(7, 12), midZ = h * 0.65 + r(5, 10);
    const mid: [number, number, number] = [top[0] + Math.cos(a) * reach * 0.65, top[1] + Math.sin(a) * reach * 0.65, midZ];
    lp.seg(top, mid, 1.5, 0.75, 4, darkBark, { cap: false, sway: (v) => Math.min(1, Math.max(0, v[2] / h)) });
    const tip: [number, number, number] = [mid[0] + Math.cos(a + r(-0.4, 0.4)) * 4.5, mid[1] + Math.sin(a + r(-0.4, 0.4)) * 4.5, midZ + r(3, 6)];
    lp.seg(mid, tip, 0.75, 0.15, 4, emberTip, { sway: (v) => Math.min(1, Math.max(0, v[2] / h)) });
  }
  return lp.build();
}

const cached = new Map<boolean, FloraMeshes>();

/**
 * The species variants, built once per process from a fixed seed. Default:
 * flat (lit by a forward rig). `baked` bakes the kit's fixed N·L shade in, for
 * games without a light rig (Tideglass).
 */
export function getFlora(baked = false): FloraMeshes {
  const hit = cached.get(baked);
  if (hit) return hit;
  const rand = mulberry32(4242), flat = !baked;
  const out = {
    pine: Array.from({ length: 4 }, () => pine(rand, flat)),
    broadleaf: [broadleaf(rand, false, flat), broadleaf(rand, false, flat), broadleaf(rand, false, flat), broadleaf(rand, true, flat)],
    willow: Array.from({ length: 3 }, () => willow(rand, flat)),
    charred: Array.from({ length: 3 }, () => charred(rand, flat)),
  };
  cached.set(baked, out);
  return out;
}

/**
 * Which species grows here: pines (and charred ember trees from birches) on the
 * crags, pines on the cavern rim, willows along the river and in the hollow,
 * broadleaf elsewhere (birches stay birches). Pure, for the renderer's per-tree cache and tests.
 */
export function speciesFor(kind: "oak" | "birch", zone: string, riverDist: number): TreeSpecies | "birch" {
  if (zone === "crags") return kind === "birch" ? "charred" : "pine";
  if (zone === "cavern") return "pine";
  if (zone === "hollow" || riverDist < 70) return kind === "birch" ? "birch" : "willow";
  return kind === "birch" ? "birch" : "broadleaf";
}
