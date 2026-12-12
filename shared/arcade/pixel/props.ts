/**
 * Prop kit (realism slice 24), after cinderwatch's prop builders
 * (`32-props.js`): small set-dressing meshes built from the `LowPoly`
 * primitives, each seeded so a variant is stable, flat-lit for the forward
 * rig, with the kit's by-area LOD. Grass blades and cobweb strands carry sway
 * weights so the wind moves them.
 *
 * Mesh space: +Z up, base on z = 0. Units match A Little Fire (hero ≈ 16 tall).
 * Pure TypeScript, no DOM.
 */
import { LowPoly, type FaceStyle } from "./lowpoly";
import type { Mesh3D } from "./raster3d";
import { mulberry32 } from "./terrain";

export type PropKind =
  | "grave" | "bones" | "web" | "fence" | "cart" | "well"
  | "signpost" | "cairn" | "statue" | "tuft"
  | "shroom" | "reeds" | "basalt" | "log"
  | "bush" | "fern" | "berry" | "mossrock" | "brokenfence";

export const PROP_KINDS: PropKind[] = [
  "grave", "bones", "web", "fence", "cart", "well", "signpost", "cairn", "statue", "tuft",
  "shroom", "reeds", "basalt", "log",
  // Appended, so the kinds above keep their variant seeds.
  "bush", "fern", "berry", "mossrock", "brokenfence",
];

const STONE: FaceStyle = { c: "#7a7670", top: "#5f7a4a", topAt: 0.75, vary: 0.08 };
const STONE_D: FaceStyle = { c: "#5a5752", vary: 0.07 };
const WOOD: FaceStyle = { c: "#6b4a2c", vary: 0.07 };
const WOOD_D: FaceStyle = { c: "#4a3220", vary: 0.06 };
const BONE: FaceStyle = { c: "#d8cfb8", vary: 0.06 };
const IRON: FaceStyle = { c: "#3c3b3a", vary: 0.04 };

type Builder = (lp: LowPoly, r: (a: number, b: number) => number) => void;

const BUILD: Record<PropKind, Builder> = {
  grave(lp, r) {
    const tilt = r(-0.18, 0.18);
    lp.box(0, 0, -0.5, 4.6, 1.2, 6.5, STONE, r(-0.2, 0.2), tilt);
    lp.blob(0, -1.6 * Math.cos(tilt), 0, 2.6, 4, 0.7, { c: "#4a3a2a", vary: 0.08 }, 0, 0.25); // mound
  },
  bones(lp, r) {
    lp.blob(0, 0, 1.3, 1.5, 1.7, 1.3, BONE, 0, 0.12); // skull
    for (let i = 0; i < 3; i++) {
      const a = r(0, 6.283), l = r(3, 5), x = r(-2, 2), y = r(-2, 2);
      lp.seg([x, y, 0.4], [x + Math.cos(a) * l, y + Math.sin(a) * l, 0.4], 0.45, 0.4, 4, BONE);
    }
    for (let k = 0; k < 4; k++) lp.seg([3 + k * 0.9, -1.5, 0.2], [3 + k * 0.9, 1.5, 1.6], 0.25, 0.2, 3, BONE, { cap: false }); // ribs
  },
  web(lp, r) {
    // Two leaning stakes and a fan of strands between them that sways.
    const a: [number, number, number] = [-4, 0, 7], b: [number, number, number] = [4, 0, 6];
    lp.seg([-4.5, 0, 0], a, 0.55, 0.4, 4, WOOD_D);
    lp.seg([4.5, 0, 0], b, 0.55, 0.4, 4, WOOD_D);
    const hub: [number, number, number] = [r(-0.6, 0.6), 0, 4];
    const silk: FaceStyle = { c: "#e6e4dc", vary: 0.04 };
    for (let k = 0; k <= 4; k++) {
      const u = k / 4;
      const p: [number, number, number] = [a[0] + (b[0] - a[0]) * u, 0, a[2] + (b[2] - a[2]) * u];
      lp.seg(hub, p, 0.12, 0.12, 3, silk, { cap: false, sway: () => 0.6 });
    }
    lp.seg(hub, [-4.3, 0, 1.5], 0.12, 0.12, 3, silk, { cap: false, sway: () => 0.6 });
    lp.seg(hub, [4.3, 0, 1.2], 0.12, 0.12, 3, silk, { cap: false, sway: () => 0.6 });
  },
  fence(lp, r) {
    for (let i = 0; i < 3; i++) lp.box(-8 + i * 8, r(-0.4, 0.4), 0, 1.1, 1.1, r(6, 7.5), WOOD_D, r(-0.2, 0.2), r(-0.1, 0.1));
    lp.box(-4, 0, 2.2, 9, 0.6, 0.9, WOOD, 0, 0);
    lp.box(4, 0, 4.4, 9, 0.6, 0.9, WOOD, r(-0.08, 0.08), r(-0.15, 0.15));
  },
  cart(lp, r) {
    const tip = r(0.05, 0.2);
    lp.box(0, 0, 3.2, 10, 6, 1, WOOD, 0, tip);
    lp.box(0, 3, 4, 10, 0.6, 2.4, WOOD_D, 0, tip);
    lp.box(0, -3, 4, 10, 0.6, 2.4, WOOD_D, 0, tip);
    lp.column(-2, 3.6, 3.2, 3.2, 3.2, 0.7, 8, WOOD_D, { spin: 0.2 }); // wheel lying flat reads as broken
    lp.seg([0, -3.6, 3.2], [0, -3.6, 3.3], 3.2, 3.2, 8, WOOD_D);
    lp.seg([5, 0, 3.6], [11, 0, 0.5], 0.5, 0.45, 4, WOOD); // shaft on the ground
  },
  well(lp, r) {
    lp.column(0, 0, 0, 5.2, 5, 3.6, 9, STONE, { jitter: 0.25, spin: r(0, 1) });
    lp.column(0, 0, 3.4, 3.6, 3.6, 0.3, 9, { c: "#1d2a30", vary: 0.02 }); // dark water
    lp.box(-4.6, 0, 3.6, 0.8, 0.8, 7, WOOD_D);
    lp.box(4.6, 0, 3.6, 0.8, 0.8, 7, WOOD_D);
    lp.seg([-4.6, 0, 10.2], [4.6, 0, 10.2], 0.4, 0.4, 4, WOOD);
    lp.column(0, 0, 11, 6.5, 0.6, 3.4, 4, { c: "#5a3d26", vary: 0.06 }, { spin: Math.PI / 4 }); // roof
    lp.seg([1, 0, 10.2], [1, 0, 6], 0.08, 0.08, 3, IRON, { cap: false });
  },
  signpost(lp, r) {
    const lean = r(-0.12, 0.12);
    lp.seg([0, 0, 0], [lean * 10, 0, 11], 0.6, 0.5, 4, WOOD_D);
    lp.box(lean * 9 + 2.6, 0, 8.4, 5.5, 0.4, 1.6, WOOD, r(-0.15, 0.15), 0);
    lp.box(lean * 7 - 2.2, 0, 6, 4.6, 0.4, 1.4, WOOD, Math.PI + r(-0.2, 0.2), 0);
  },
  cairn(lp, r) {
    let z = 0, rad = r(2.8, 3.4);
    for (let k = 0; k < 4; k++) {
      lp.blob(r(-0.4, 0.4), r(-0.4, 0.4), z + rad * 0.45, rad, rad * 0.95, rad * 0.55, k & 1 ? STONE_D : STONE, 0, 0.2);
      z += rad * 0.85;
      rad *= 0.74;
    }
  },
  statue(lp, r) {
    lp.box(0, 0, 0, 7, 7, 3, STONE_D, 0, 0);
    lp.box(0, 0, 3, 5.6, 5.6, 1, STONE, 0, 0);
    // A weathered figure, the head broken away.
    lp.seg([0, 0, 4], [0, 0, 11], 1.9, 1.4, 6, STONE, { cap: true });
    lp.seg([0, 0, 10.5], [r(1.5, 2.5), -1, 13.5], 0.7, 0.6, 4, STONE);
    lp.seg([0, 0, 10.5], [-1.8, 0.5, 7.5], 0.7, 0.6, 4, STONE);
    lp.blob(r(2.5, 4), r(2, 3), 0.9, 1.3, 1.2, 1.1, STONE_D, 0, 0.2); // fallen head
  },
  tuft(lp, r) {
    const n = 3 + Math.floor(r(0, 3));
    const g: FaceStyle = { c: "#5d7a3c", top: "#86a052", topAt: 0.3, vary: 0.12 };
    for (let k = 0; k < n; k++) {
      const a = r(0, 6.283);
      // Negative droop: the blade's tip rises.
      lp.frond(Math.cos(a) * 0.6, Math.sin(a) * 0.6, 0, a, r(1.2, 2.2), r(0.5, 0.8), -r(3.5, 5.5), g, { sway: (v) => Math.min(1, v[2] / 4) });
    }
  },
  shroom(lp, r) {
    const cap: FaceStyle = r(0, 1) < 0.5 ? { c: "#3cd4b8", top: "#8cf7e0", topAt: 0.35, vary: 0.08 } : { c: "#58b6f2", top: "#a6e0ff", topAt: 0.35, vary: 0.08 };
    const stem: FaceStyle = { c: "#c4d0c4", vary: 0.05 };
    const n = 3 + Math.floor(r(0, 2));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 6.283 + r(-0.4, 0.4), d = k ? r(2.2, 3.8) : 0;
      const x = Math.cos(a) * d, y = Math.sin(a) * d, hh = r(2.4, 4.8), rad = hh * r(0.45, 0.65);
      lp.column(x, y, 0, rad * 0.28, rad * 0.22, hh, 4, stem, { cap: false });
      lp.blob(x, y, hh, rad, rad, rad * 0.6, cap, 0, 0.12);
    }
  },
  reeds(lp, r) {
    const stalk: FaceStyle = { c: "#5f7a3e", top: "#7f9c4e", topAt: 0.3, vary: 0.1 };
    const head: FaceStyle = { c: "#543822", vary: 0.06 };
    const n = 5 + Math.floor(r(0, 3));
    for (let k = 0; k < n; k++) {
      const x = r(-2.8, 2.8), y = r(-2.8, 2.8), hh = r(7, 12.5);
      const lx = r(-1.8, 1.8), ly = r(-1.8, 1.8);
      lp.seg([x, y, -0.5], [x + lx, y + ly, hh], 0.35, 0.16, 3, stalk, { sway: (v) => Math.min(1, Math.max(0, v[2] / 10)) });
      if (r(0, 1) < 0.55) {
        lp.seg([x + lx * 0.78, y + ly * 0.78, hh * 0.78], [x + lx * 0.96, y + ly * 0.96, hh * 0.96], 0.52, 0.45, 4, head, { sway: (v) => Math.min(1, Math.max(0, v[2] / 10)) });
      }
    }
  },
  basalt(lp, r) {
    const n = 4 + Math.floor(r(0, 3));
    const offsets: [number, number][] = [[0, 0], [3.6, 0], [-3.4, 0.8], [1.8, 3.2], [-1.8, -3.1], [3.2, -2.8]];
    for (let k = 0; k < n; k++) {
      const [ox, oy] = offsets[k];
      const hh = r(5, 14) * (k < 2 ? 1.15 : 0.85);
      lp.column(ox, oy, -0.5, 2.1, 1.95, hh, 6, k & 1 ? STONE : STONE_D, { spin: Math.PI / 6 });
    }
  },
  log(lp, r) {
    const len = r(12, 18), rad = r(1.5, 2.1);
    const mossy: FaceStyle = { c: "#4a3322", top: "#536e3b", topAt: 0.6, vary: 0.08 };
    const cut: FaceStyle = { c: "#c69e68", vary: 0.05 };
    lp.seg([-len * 0.5, 0, rad * 0.75], [len * 0.5, 0, rad * 0.82], rad, rad * 0.88, 6, mossy, { cap: false });
    lp.seg([len * 0.5 - 0.3, 0, rad * 0.82], [len * 0.5 + 0.1, 0, rad * 0.82], rad * 0.86, rad * 0.85, 6, cut);
    lp.seg([-len * 0.5 - 0.1, 0, rad * 0.75], [-len * 0.5 + 0.3, 0, rad * 0.75], rad * 0.95, rad * 0.94, 6, cut);
    lp.seg([0, 0, rad * 0.9], [r(-2, 2), r(-3, 3), rad * 2.5], rad * 0.4, rad * 0.2, 4, WOOD_D);
  },
  bush(lp, r) {
    const leaf: FaceStyle = { c: "#3f5f30", top: "#6b8a44", topAt: 0.45, vary: 0.12 };
    const n = 3 + Math.floor(r(0, 2));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 6.283 + r(-0.5, 0.5), d = k ? r(2.2, 3.6) : 0, rad = k ? r(2.6, 3.6) : r(3.6, 4.4);
      lp.blob(Math.cos(a) * d, Math.sin(a) * d, rad * 0.75, rad, rad * r(0.85, 1.1), rad * 0.8, leaf, 0, 0.25, { sway: (v) => Math.min(1, v[2] / 7) * 0.35 });
    }
  },
  fern(lp, r) {
    const g: FaceStyle = { c: "#3e6a34", top: "#6f9a4c", topAt: 0.25, vary: 0.12 };
    const n = 6 + Math.floor(r(0, 3));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 6.283 + r(-0.25, 0.25);
      // Arching fronds: a short stem up, then a blade whose tip droops back down.
      const h = r(2.6, 3.6), sx = Math.cos(a) * 1.4, sy = Math.sin(a) * 1.4;
      lp.frond(0, 0, 0, a, 1.5, 0.35, -h, g);
      lp.frond(sx, sy, h, a, r(5, 7), r(1.1, 1.5), h - r(0.3, 1), g, { sway: (v) => Math.min(1, Math.hypot(v[0], v[1]) / 6) });
    }
  },
  berry(lp, r) {
    const leaf: FaceStyle = { c: "#36552c", top: "#5a7d3e", topAt: 0.45, vary: 0.1 };
    const fruit: FaceStyle = r(0, 1) < 0.5 ? { c: "#b0283a", vary: 0.1 } : { c: "#3b3f8e", vary: 0.1 };
    const n = 3;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 6.283 + r(-0.4, 0.4), d = k ? r(1.8, 2.8) : 0, rad = k ? r(2.2, 2.8) : r(3, 3.6);
      lp.blob(Math.cos(a) * d, Math.sin(a) * d, rad * 0.75, rad, rad, rad * 0.8, leaf, 0, 0.22);
    }
    for (let k = 0; k < 7; k++) {
      const a = r(0, 6.283), d = r(1.5, 3.8), z = r(1.8, 4.4);
      lp.blob(Math.cos(a) * d, Math.sin(a) * d, z, 0.55, 0.55, 0.55, fruit, 0, 0.1);
    }
  },
  mossrock(lp, r) {
    const moss: FaceStyle = { c: "#6e6b65", top: "#557a3c", topAt: 0.5, vary: 0.1 };
    lp.blob(0, 0, 1.2, r(3.6, 4.8), r(3, 4), r(2.2, 3), moss, 0, 0.3);
    if (r(0, 1) < 0.6) lp.blob(r(3, 4.5), r(-2, 2), 0.6, r(1.6, 2.2), r(1.4, 2), r(1.1, 1.5), moss, 0, 0.3);
    const g: FaceStyle = { c: "#5d7a3c", top: "#86a052", topAt: 0.3, vary: 0.12 };
    for (let k = 0; k < 3; k++) {
      const a = r(0, 6.283);
      lp.frond(Math.cos(a) * 3.8, Math.sin(a) * 3.2, 0, a, r(1, 1.8), r(0.4, 0.7), -r(2.5, 4), g, { sway: (v) => Math.min(1, v[2] / 4) });
    }
  },
  brokenfence(lp, r) {
    // A weathered run beside a path: posts that lean, a rail come loose, and
    // pieces fallen in the grass. The variant picks how far gone it is.
    const posts = 3, gap = 9;
    const broken = r(0, 1);
    for (let i = 0; i < posts; i++) {
      const x = -gap + i * gap;
      if (broken > 0.55 && i === 2) {
        lp.box(x + 2.5, r(2, 3.5), 0.9, 7.5, 1.8, 1.8, WOOD_D, r(-0.3, 0.3), 0); // a post down in the grass
        continue;
      }
      lp.box(x, r(-0.3, 0.3), 0, 2, 2, r(7, 9), WOOD_D, r(-0.2, 0.2), r(-0.2, 0.2));
    }
    lp.box(-gap / 2, 0, r(5.2, 6), gap + 2, 1.1, 1.4, WOOD, 0, r(-0.05, 0.05));
    if (broken < 0.35) {
      lp.box(gap / 2, 0, 5.6, gap + 2, 1.1, 1.4, WOOD, 0, 0);
      lp.box(-gap / 2, 0, 2.6, gap + 2, 1.1, 1.4, WOOD, 0, 0);
    } else {
      // The second span's rail hangs from one post down to the ground.
      const drop = r(0.35, 0.6);
      lp.seg([0, 0, 5.6], [gap * drop * 1.6, r(-0.6, 0.6), 0.6], 0.7, 0.7, 4, WOOD);
      lp.box(r(-6, 6), r(3, 4.5), 0.4, r(6, 9), 1.1, 1.2, WOOD, r(-0.6, 0.6), 0); // a rail on the ground
    }
  },
};

// Four variants per lighting mode. Avoid formatting a key for every scenery candidate.
const cache: Partial<Record<PropKind, Mesh3D[]>> = Object.create(null);

/** Variant `v` (0..3) of a prop, built once per process. `baked` bakes a fixed N·L shade in (games without a light rig). */
export function propMesh(kind: PropKind, v = 0, baked = false): Mesh3D {
  const variants = cache[kind] ??= [];
  const key = (v & 3) + (baked ? 4 : 0);
  let m = variants[key];
  if (m) return m;
  const rand = mulberry32(0x9e37 + PROP_KINDS.indexOf(kind) * 131 + (v & 3) * 17);
  const lp = new LowPoly(rand, !baked);
  BUILD[kind](lp, (a, b) => a + rand() * (b - a));
  m = lp.build();
  variants[key] = m;
  return m;
}

/** Props big enough that they read as obstacles (the scatter keeps them off paths). */
export const LARGE_PROPS: ReadonlySet<PropKind> = new Set(["cart", "well", "statue"]);
