/**
 * The mountain as triangles, built once along the spiral so its edges fall
 * exactly where the sim says they do: shelf tops, the walls between turns, and
 * the ribs. Grouped into chunks with bounding spheres, so only what is in view
 * is drawn.
 */

import { clamp } from "../pixel/kinds";
import { fbm, hash2 } from "../pixel/terrain";
import {
  altZone,
  CENTER,
  H_SCALE,
  polarPoint,
  shelfHeight,
  SPUR_HALF,
  SPUR_RISE,
  spurSpan,
  TAU,
  TURNS,
  type AltZone,
  type Island,
} from "./terrain";

export interface Chunk {
  x: number;
  y: number;
  z: number;
  rad: number;
  /** Nine coordinates per triangle. */
  v: Float32Array;
  /** 0xRRGGBB per triangle. */
  col: Int32Array;
  /** The same ground in fewer triangles, for when it is far off. */
  far?: Chunk;
}

type P = [number, number, number];
type Rgb = [number, number, number];
type Ground = "ground" | "trail" | "talus" | "lip";

/** Ground colour by altitude (ledges): beach, dune grass, forest, meadow, slate, snow. */
const GROUND_STOPS: [number, number, number, number][] = [
  [0.0, 206, 188, 136],
  [0.3, 186, 180, 116],
  [0.62, 96, 150, 80],
  [1.0, 56, 124, 70],
  [1.38, 46, 106, 64],
  [1.6, 112, 140, 98],
  [2.0, 116, 126, 128],
  [2.3, 214, 226, 240],
  [3.3, 240, 246, 252],
];

function groundRgb(h: number): Rgb {
  for (let i = 1; i < GROUND_STOPS.length; i++) {
    const b = GROUND_STOPS[i];
    if (h <= b[0]) {
      const a = GROUND_STOPS[i - 1];
      const t = (h - a[0]) / (b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
    }
  }
  const l = GROUND_STOPS[GROUND_STOPS.length - 1];
  return [l[1], l[2], l[3]];
}

/** Bare rock by altitude: warm low down, slate up high. */
function rockRgb(zone: AltZone): Rgb {
  if (zone === "FOREST") return [128, 100, 78];
  if (zone === "SHORE") return [162, 134, 100];
  return zone === "ALPINE" ? [112, 112, 126] : [108, 118, 142];
}

/** Flat-shaded colour for a triangle facing wherever its corners say. */
function lit(a: P, b: P, c: P, rgb: Rgb): number {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  if (nz < 0) { nx = -nx; ny = -ny; nz = -nz; }
  const shade = 0.58 + clamp(-0.55 * nx - 0.4 * ny + 0.73 * nz, 0, 1) * 0.46;
  const k = (v: number): number => clamp(Math.round(v * shade), 0, 255);
  return (k(rgb[0]) << 16) | (k(rgb[1]) << 8) | k(rgb[2]);
}

function groundColour(a: P, b: P, c: P, kind: Ground): number {
  const cx = (a[0] + b[0] + c[0]) / 3, cy = (a[1] + b[1] + c[1]) / 3;
  const h = (a[2] + b[2] + c[2]) / 3 / H_SCALE;
  const zone = altZone(h);
  if (h < 0.1) {
    // Wet sand where the mountain meets the sea, with a line of surf at the edge.
    if (kind === "lip" || kind === "talus") return lit(a, b, c, kind === "lip" ? [226, 236, 236] : [168, 152, 112]);
    const damp = clamp(h / 0.1, 0, 1) * 18 + hash2(Math.floor(cx / 11), Math.floor(cy / 11), 5) * 7;
    return lit(a, b, c, [160 + damp, 146 + damp, 108 + damp]);
  }
  if (kind === "trail") {
    const j = 0.92 + hash2(Math.floor(cx / 9), Math.floor(cy / 9), 9) * 0.13;
    return lit(a, b, c, zone === "PEAK" ? [192 * j, 180 * j, 164 * j] : [218 * j, 194 * j, 150 * j]);
  }
  if (kind === "lip") {
    // Bare rock along the lip, so a drop reads from above it.
    const k = hash2(Math.floor(cx / 14), Math.floor(cy / 14), 41) > 0.5 ? 1 : 0.84;
    return lit(a, b, c, [150 * k, 112 * k, 82 * k]);
  }
  let [r, g, bl] = groundRgb(h);
  const patch = fbm(cx * 0.012, cy * 0.012, 17);
  const grain = zone === "PEAK" ? 1 : 0.94 + hash2(Math.floor(cx / 7), Math.floor(cy / 7), 3) * 0.1;
  const k = (zone === "PEAK" ? 0.95 + patch * 0.09 : 0.86 + patch * 0.26) * grain * (kind === "talus" ? 0.8 : 1);
  r *= k; g *= k; bl *= k;
  if (zone === "FOREST" || zone === "SHORE") {
    // Dry, sunlit patches drift toward gold.
    const dry = clamp((patch - 0.55) * 3, 0, 1) * 0.35;
    r += (196 - r) * dry;
    g += (176 - g) * dry;
    bl += (96 - bl) * dry;
  }
  return lit(a, b, c, [r, g, bl]);
}

class ChunkBuilder {
  private v: number[] = [];
  private col: number[] = [];

  tri(a: P, b: P, c: P, colour: number): void {
    this.v.push(...a, ...b, ...c);
    this.col.push(colour);
  }

  /** A quad given as two points on one side and the matching two on the other. */
  quad(a: P, b: P, c: P, d: P, colour: (p: P, q: P, r: P) => number): void {
    this.tri(a, b, c, colour(a, b, c));
    this.tri(a, c, d, colour(a, c, d));
  }

  done(out: Chunk[], far?: ChunkBuilder): void {
    if (!this.col.length) return;
    const coarse: Chunk[] = [];
    far?.done(coarse);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < this.v.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], this.v[i]);
      hi[i % 3] = Math.max(hi[i % 3], this.v[i]);
    }
    out.push({
      x: (lo[0] + hi[0]) / 2,
      y: (lo[1] + hi[1]) / 2,
      z: (lo[2] + hi[2]) / 2,
      rad: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 2,
      v: Float32Array.from(this.v),
      col: Int32Array.from(this.col),
      far: coarse[0],
    });
    this.v = [];
    this.col = [];
  }
}

/** A wall from a lip down to the ground below, in two bands of strata. */
function wall(out: ChunkBuilder, a: P, b: P, aLow: number, bLow: number): void {
  if (a[2] - aLow < 3 && b[2] - bLow < 3) return;
  const zone = altZone((a[2] + b[2]) / 2 / H_SCALE);
  const [r, g, bl] = rockRgb(zone);
  const band = 0.88 + hash2(Math.floor(a[0] / 18), Math.floor(a[1] / 18), 31) * 0.24;
  const mid = (p: P, low: number): P => [p[0], p[1], low + (p[2] - low) * 0.6];
  const am = mid(a, aLow), bm = mid(b, bLow);
  out.quad(a, b, bm, am, (p, q, s) => lit(p, q, s, [r * band * 1.14, g * band * 1.12, bl * band * 1.08]));
  out.quad(am, bm, [b[0], b[1], bLow], [a[0], a[1], aLow], (p, q, s) => lit(p, q, s, [r * band * 0.86, g * band * 0.86, bl * band * 0.9]));
}

/** Angular steps per turn of the shelf, and round the summit. */
const STEPS = 140;
const SUMMIT_STEPS = 96;
const RINGS = [0, 0.14, 0.29, 0.44, 0.59, 0.74, 0.88, 1];

function buildSummit(island: Island, out: Chunk[]): void {
  const chunk = new ChunkBuilder();
  for (let i = 0; i < SUMMIT_STEPS; i++) {
    const ends = [i, i + 1].map((k) => {
      const th = (k / SUMMIT_STEPS) * TAU;
      const edge = island.edgeRadius(th);
      const pts = RINGS.map((f): P => {
        const p = polarPoint(th, edge * f);
        return [p.x, p.y, shelfHeight(-1, th - TAU, edge * f, edge, p.x, p.y) * H_SCALE];
      });
      const below = polarPoint(th, edge);
      return { th, pts, below: shelfHeight(0, th, edge, island.edgeRadius(th + TAU), below.x, below.y) * H_SCALE };
    });
    const [a, b] = ends;
    for (let j = 0; j + 1 < RINGS.length; j++) {
      const drops = a.pts[RINGS.length - 1][2] - a.below > 10;
      const mx = (a.pts[j][0] + b.pts[j + 1][0]) / 2, my = (a.pts[j][1] + b.pts[j + 1][1]) / 2;
      const kind: Ground = j === RINGS.length - 2 && drops ? "lip" : island.trailDist(mx, my) < 14 ? "trail" : "ground";
      chunk.quad(a.pts[j], a.pts[j + 1], b.pts[j + 1], b.pts[j], (p, q, r) => groundColour(p, q, r, kind));
    }
    wall(chunk, a.pts[RINGS.length - 1], b.pts[RINGS.length - 1], a.below, b.below);
    if (i % 6 === 5) chunk.done(out);
  }
  chunk.done(out);
}

/** Offsets from the inner edge at each cross-section: talus, ground, trail, ground, lip. */
function crossSection(island: Island, n: number, turns: number, width: number): number[] {
  const tc = clamp(island.trailAcross(turns) * width, 28, width - 28);
  const outerMid = (tc + 11 + width - 15) / 2;
  // The beach needs a vertex where it starts to shelve.
  return [0, 15, (15 + tc - 11) / 2, tc - 11, tc + 11, n === TURNS - 1 ? Math.max(tc + 12, width - 46) : outerMid, width - 15, width];
}

function buildShelf(island: Island, out: Chunk[]): void {
  const total = TURNS * STEPS;
  const chunk = new ChunkBuilder(), coarse = new ChunkBuilder();
  for (let i = 0; i < total; i++) {
    const n = Math.floor(i / STEPS);
    const ends = [i, i + 1].map((k) => {
      const phi = (k / STEPS) * TAU;
      const inner = island.edgeRadius(phi), outer = island.edgeRadius(phi + TAU);
      const pts = crossSection(island, n, phi / TAU, outer - inner).map((off): P => {
        const p = polarPoint(phi, inner + off);
        return [p.x, p.y, shelfHeight(n, phi, inner + off, outer, p.x, p.y) * H_SCALE];
      });
      const edge = pts[pts.length - 1];
      // Below the lip: the next turn down, or the sea.
      const below = n === TURNS - 1 ? -4 : shelfHeight(n + 1, phi + TAU, outer, island.edgeRadius(phi + TAU * 2), edge[0], edge[1]) * H_SCALE;
      return { pts, below };
    });
    const [a, b] = ends;
    const drops = a.pts[7][2] - a.below > 10 || n === TURNS - 1;
    const kinds: Ground[] = ["talus", "ground", "ground", "trail", "ground", "ground", drops ? "lip" : "ground"];
    for (let j = 0; j < 7; j++) {
      chunk.quad(a.pts[j], a.pts[j + 1], b.pts[j + 1], b.pts[j], (p, q, r) => groundColour(p, q, r, kinds[j]));
    }
    wall(chunk, a.pts[7], b.pts[7], a.below, b.below);
    // Far off: just the ground either side of the trail, on the same corners so nothing gaps.
    for (const [from, to, kind] of [[0, 3, "ground"], [3, 4, "trail"], [4, 7, "ground"]] as const) {
      coarse.quad(a.pts[from], a.pts[to], b.pts[to], b.pts[from], (p, q, r) => groundColour(p, q, r, kind));
    }
    wall(coarse, a.pts[7], b.pts[7], a.below, b.below);
    if (i % 3 === 2) chunk.done(out, coarse);
  }
  chunk.done(out);
}

/** Jagged ridges of rock where the sim has ribs. */
function buildSpurs(island: Island, out: Chunk[]): void {
  const chunk = new ChunkBuilder();
  for (const spur of island.spurs) {
    const phi = spur.turns * TAU;
    const n = Math.floor(spur.turns);
    const inner = island.edgeRadius(phi), outer = island.edgeRadius(phi + TAU);
    const [lo, hi] = spurSpan(spur);
    const SEGS = 5;
    const section = (k: number): [P, P, P, P] => {
      const r = inner + (outer - inner) * (lo + ((hi - lo) * k) / SEGS);
      const half = SPUR_HALF / r;
      const rise = SPUR_RISE - 11 + hash2(k, Math.round(spur.turns * 100), 53) * 17;
      const at = (dphi: number, up: number): P => {
        const p = polarPoint(phi + dphi, r);
        return [p.x, p.y, shelfHeight(n, phi + dphi, r, outer, p.x, p.y) * H_SCALE + up];
      };
      return [at(-half, -2), at(-half * 0.55, rise), at(half * 0.55, rise - 3), at(half, -2)];
    };
    const zone = altZone(shelfHeight(n, phi, (inner + outer) / 2, outer, CENTER.x, CENTER.y));
    const [r, g, b] = rockRgb(zone);
    const cap: Rgb = zone === "PEAK" || zone === "ALPINE" ? [226, 234, 244] : [104, 138, 84];
    for (let k = 0; k < SEGS; k++) {
      const a = section(k), c = section(k + 1);
      const tone = 0.76 + hash2(k, Math.round(spur.turns * 100), 59) * 0.48;
      for (let face = 0; face < 3; face++) {
        // Every other block bare on top, so a rib reads as piled rock rather than a wall.
        const rgb: Rgb = face === 1 ? (k % 2 ? cap : [r * 1.25, g * 1.2, b * 1.15]) : [r * tone * 1.1, g * tone, b * tone];
        chunk.quad(a[face], a[face + 1], c[face + 1], c[face], (p, q, s) => lit(p, q, s, rgb));
      }
      if (k === 0) chunk.quad(a[0], a[1], a[2], a[3], (p, q, s) => lit(p, q, s, [r * 0.8, g * 0.8, b * 0.82]));
      if (k === SEGS - 1) chunk.quad(c[0], c[1], c[2], c[3], (p, q, s) => lit(p, q, s, [r * 0.8, g * 0.8, b * 0.82]));
    }
    chunk.done(out);
  }
}

const cache = new WeakMap<Island, Chunk[]>();

/** A mountain never changes while it is played, so each is built once. */
export function mountainChunks(island: Island): Chunk[] {
  let out = cache.get(island);
  if (!out) {
    out = [];
    buildSummit(island, out);
    buildShelf(island, out);
    buildSpurs(island, out);
    cache.set(island, out);
  }
  return out;
}
