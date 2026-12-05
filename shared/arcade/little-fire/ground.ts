/**
 * Baked ground surfaces for A Little Fire (slice 8): the static terrain grid
 * (colours, flagstone, snow/dust cover, ambient occlusion) is computed once
 * per seed instead of every frame, so the frame loop becomes cache reads.
 *
 * Dynamic things stay out of the bake: water foam (animated), scorch decals
 * (TTL, applied at draw), torch contact (torches are player-planted).
 */

import { clamp } from "../pixel/kinds";
import { ROAD_SOIL, ZONE_SOIL, lookOf } from "./biomes";
import { hash2, rgb } from "../pixel/terrain";
import type { TerrainZone } from "./sim";

/** Bake resolution in world units; the world spans ±BAKE_R. */
export const BAKE_CELL = 10;
/**
 * How much bigger the world is than its original 760-unit layout (camps, zones,
 * river bends and forest rings all spread by this). The bake covers the
 * whole world, so it lives here and the sim takes `WORLD_R` from it.
 */
export const WORLD_SCALE = 1000 / 760;
export const BAKE_R = 1000;

/**
 * Snow on a road: the clean snow colour churned with the road's dirt, in
 * streaks (`streak`, 0..1) of darker slush where feet and carts have been.
 */
export function dirtySnow(snow: readonly number[], r: number, g: number, b: number, streak: number): [number, number, number] {
  const k = 0.42 + 0.24 * streak;
  return [snow[0] * (1 - k) + r * k, snow[1] * (1 - k) + g * k, snow[2] * (1 - k) + b * k];
}
export const BAKE_N = (BAKE_R * 2) / BAKE_CELL; // 200

/** Static world view the bake needs. LittleFireSim satisfies this structurally. */
export interface BakedGroundSource {
  seed: number;
  groundHeight(x: number, y: number): number;
  zoneAt(x: number, y: number): TerrainZone;
  isDirtPath(x: number, y: number): boolean;
  isWater(x: number, y: number): boolean;
  riverCenterY(x: number): number;
  riverHalfWidth(x: number): number;
  npcFires: { x: number; y: number }[];
  trees: { x: number; y: number; scale: number }[];
  rocks: { x: number; y: number; scale: number }[];
  tent: { x: number; y: number };
  fire: { x: number; y: number };
  /** Extra contact shade discs (large set dressing). */
  shade?: { x: number; y: number; r: number }[];
}

export interface BakedGround {
  seed: number;
  /** Per cell, 4 floats: base r/g/b (0..255, variation + flagstone + cover, pre-AO), ao (0..1). */
  data: Float32Array;
  /**
   * AO at cell corners, `(BAKE_N + 1)²`, each the mean of the cells that
   * share it. Terrain tris take the mean of their three corners and dynamics
   * sample it bilinearly, so shade fades across cells instead of stepping.
   */
  corner: Float32Array;
  /**
   * Per cell: 140..255 marks a hollow that collects a puddle in rain (higher = deeper), 1..120 is rain
   * shelter under a tree crown or the tent (higher = drier), 0 is open ground.
   */
  puddles: Uint8Array;
  /** Surface vegetation mask: 0 = dirt/road/stone/water/snow, 1 = meadow/hollow grass, 2 = riverbank reeds. */
  grass: Uint8Array;
}

/** AO at world (x, y), bilinear over the corner grid (1 outside the bake). */
export function aoBilinear(g: BakedGround, x: number, y: number): number {
  const fx = (x + BAKE_R) / BAKE_CELL, fy = (y + BAKE_R) / BAKE_CELL;
  if (fx < 0 || fy < 0 || fx >= BAKE_N || fy >= BAKE_N) return 1;
  const ix = Math.floor(fx), iy = Math.floor(fy), u = fx - ix, v = fy - iy, m = BAKE_N + 1, c = g.corner;
  const a = c[iy * m + ix], b = c[iy * m + ix + 1], d = c[(iy + 1) * m + ix], e = c[(iy + 1) * m + ix + 1];
  return (a * (1 - u) + b * u) * (1 - v) + (d * (1 - u) + e * u) * v;
}

/** Cell index for world (x, y), or -1 outside the baked square. */
export function bakeIndex(x: number, y: number): number {
  const ix = Math.floor((x + BAKE_R) / BAKE_CELL), iy = Math.floor((y + BAKE_R) / BAKE_CELL);
  if (ix < 0 || iy < 0 || ix >= BAKE_N || iy >= BAKE_N) return -1;
  return iy * BAKE_N + ix;
}

const smooth = (a: number, b: number, x: number): number => {
  const u = clamp((x - a) / (b - a), 0, 1);
  return u * u * (3 - 2 * u);
};

const hash01 = (n: number): number => hash2(n, 7, 3);

/**
 * Flagstone recipe for ruins/cavern floors: a jittered lattice sampled per
 * cell gives large stone ids with dark mortar seams, matching the faceted look.
 */
function flagstone(mx: number, my: number, salt = 0): number {
  // Stones span ~3 cells so mortar seams cross cell borders visibly.
  const P = 64;
  const cx = Math.floor(mx / P), cy = Math.floor(my / P);
  let f1 = 1e9, f2 = 1e9, id = 0;
  for (let jy = cy - 1; jy <= cy + 1; jy++) {
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      const px = (ix + hash2(ix, jy, 1 + salt)) * P, py = (jy + hash2(jy, ix, 2 + salt)) * P;
      const d = Math.hypot(mx - px, my - py);
      const sid = (ix * 73856093) ^ (jy * 19349663) ^ salt;
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = sid;
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  const mortar = clamp((f2 - f1) / 4, 0, 1);
  const tone = 0.9 + 0.2 * hash01(id);
  return (0.7 + 0.3 * mortar) * tone;
}

const PALE: Record<string, [number, number, number]> = {
  cavern: rgb("#bcc7d8"),
  crags: rgb("#d9c69c"),
  default: rgb("#ccd5cc"),
};

const STRATA_TONE: Record<string, [number, number, number]> = {
  crags: [122, 92, 64],
  cavern: [76, 86, 102],
  default: [96, 98, 94],
};

const HOLLOW_RGB = [rgb("#283d36"), rgb("#324a3e"), rgb("#1f302b")] as const;
const BANK_RGB = [rgb("#5c6346"), rgb("#4e563b")] as const;
const MOSS_RGB = [rgb("#4b5d3b"), rgb("#566942"), rgb("#3f5032")] as const;
const CLEARING_RGB = [rgb(ZONE_SOIL.clearing[0]), rgb(ZONE_SOIL.clearing[1])] as const;
const ROAD_RGB = [rgb(ROAD_SOIL[0]), rgb(ROAD_SOIL[1])] as const;
const CAVERN_RGB = [rgb(ZONE_SOIL.cavern[0]), rgb(ZONE_SOIL.cavern[1]), rgb(ZONE_SOIL.cavern[2])] as const;
const CRAGS_RGB = [rgb(ZONE_SOIL.crags[0]), rgb(ZONE_SOIL.crags[1]), rgb(ZONE_SOIL.crags[2])] as const;
const RUINS_RGB = [rgb(ZONE_SOIL.ruins[0]), rgb(ZONE_SOIL.ruins[1]), rgb(ZONE_SOIL.ruins[2])] as const;

/** Bake every cell of the static grid. Deterministic per seed. */
export function bakeGround(src: BakedGroundSource): BakedGround {
  const n = BAKE_N;
  const salt = (src.seed >>> 0) % 9973;
  const data = new Float32Array(n * n * 4);
  const heights = new Float32Array(n * n);
  const puddles = new Uint8Array(n * n);
  const grass = new Uint8Array(n * n);
  const riverY = new Float32Array(n);
  const riverHW = new Float32Array(n);

  // Pass 1: heights & river column slices.
  for (let ix = 0; ix < n; ix++) {
    const mx = (ix + 0.5) * BAKE_CELL - BAKE_R;
    riverY[ix] = src.riverCenterY(mx);
    riverHW[ix] = src.riverHalfWidth(mx);
  }
  for (let iy = 0; iy < n; iy++) {
    const my = (iy + 0.5) * BAKE_CELL - BAKE_R;
    for (let ix = 0; ix < n; ix++) {
      const mx = (ix + 0.5) * BAKE_CELL - BAKE_R;
      heights[iy * n + ix] = src.groundHeight(mx, my);
    }
  }

  // Pass 2: water mask + base colours.
  for (let iy = 0; iy < n; iy++) {
    const my = (iy + 0.5) * BAKE_CELL - BAKE_R;
    const hy = iy - BAKE_R / BAKE_CELL;
    for (let ix = 0; ix < n; ix++) {
      const i = iy * n + ix;
      const o = i * 4;
      const mx = (ix + 0.5) * BAKE_CELL - BAKE_R;
      const h = heights[i];
      const rCamp = Math.hypot(mx, my);
      const onRoad = src.isDirtPath(mx, my);
      const zone = src.zoneAt(mx, my);
      const hw = riverHW[ix];
      const rd = Math.abs(my - riverY[ix]);
      if (src.isWater(mx, my)) {
        const w = lookOf(zone).water;
        data[o] = w[0];
        data[o + 1] = w[1];
        data[o + 2] = w[2];
        data[o + 3] = 1;
        continue;
      }
      const nearNpcFire = src.npcFires.some((np) => Math.hypot(mx - np.x, my - np.y) < 28);
      // Seeded per workspace so soil patches, flagstones and road puddles shift with the map.
      const hx = ix - BAKE_R / BAKE_CELL;
      const hh = hash2(hx, hy, 19 + salt);

      // Puddles gather where the ground dips and is nearly flat: concavity against the 8 neighbours,
      // with a bonus on rutted road and a little noise. The mark (140..255) is the hollow's depth, and
      // deeper hollows fill first in rain (see PUDDLE_GLSL). Never in camp, by fires or in the cavern.
      if (rCamp >= 52 && !nearNpcFire && zone !== "cavern" && ix > 0 && iy > 0 && ix < n - 1 && iy < n - 1) {
        let sum = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) sum += heights[(iy + dy) * n + ix + dx];
        const dip = sum / 8 - h;
        const gx = heights[i + 1] - heights[i - 1], gy = heights[i + n] - heights[i - n];
        const slope = Math.hypot(gx, gy) / (4 * BAKE_CELL);
        if (slope < 0.25) {
          const score = clamp(dip / 3, 0, 0.6) + (onRoad ? 0.22 : 0) + hash2(ix, iy, 31 + salt) * 0.25 - slope;
          if (score > 0.45) puddles[i] = Math.round(140 + Math.min(1, score) * 115);
        }
      }

      // Soil triplets come from pre-parsed biome tables (zero per-cell hex parsing).
      let base: readonly [number, number, number];
      let grassKind = 0;
      if (rCamp < 34 || nearNpcFire) {
        base = hh < 0.5 ? CLEARING_RGB[0] : CLEARING_RGB[1]; // warm camp earth
      } else if (onRoad) {
        base = hh < 0.45 ? ROAD_RGB[0] : ROAD_RGB[1]; // dark rich dirt path
      } else if (zone === "cavern") {
        base = hh < 0.35 ? CAVERN_RGB[0] : hh < 0.7 ? CAVERN_RGB[1] : CAVERN_RGB[2];
      } else if (zone === "crags") {
        base = hh < 0.4 ? CRAGS_RGB[0] : hh < 0.75 ? CRAGS_RGB[1] : CRAGS_RGB[2];
      } else if (zone === "ruins") {
        base = hh < 0.45 ? RUINS_RGB[0] : hh < 0.75 ? RUINS_RGB[1] : RUINS_RGB[2];
      } else if (zone === "hollow") {
        base = hh < 0.4 ? HOLLOW_RGB[0] : hh < 0.75 ? HOLLOW_RGB[1] : HOLLOW_RGB[2];
        grassKind = 1;
      } else if (rd < hw + 18) {
        base = hh < 0.5 ? BANK_RGB[0] : BANK_RGB[1]; // rocky riverbank
        grassKind = rd < hw + 12 ? 2 : 1;
      } else {
        base = hh < 0.33 ? MOSS_RGB[0] : hh < 0.66 ? MOSS_RGB[1] : MOSS_RGB[2];
        grassKind = 1;
      }

      // Soil variation + dark speckle (was per-frame, now baked), plus damp riverbank darkening.
      const hv = hash2(mx * 0.23 + 11, my * 0.23 + 7, 5 + salt) - 0.5;
      const speck = hash2(mx * 0.9 + 3, my * 0.9 + 1, 9 + salt) > 0.86 ? 0.9 : 1;
      const bankWet = rd < hw + 14 && rCamp >= 34 ? 0.84 : 1;
      let vm = (1 + hv * 0.18) * speck * bankWet;

      // Flagstone floors in the ruins + cavern.
      if (zone === "ruins" || zone === "cavern") vm *= flagstone(mx, my, salt);

      // Horizontal altitude rock strata bands on steep hillside cells.
      const hl = heights[iy * n + Math.max(0, ix - 1)], hr = heights[iy * n + Math.min(n - 1, ix + 1)];
      const hd = heights[Math.max(0, iy - 1) * n + ix], hu = heights[Math.min(n - 1, iy + 1) * n + ix];
      const slope = Math.hypot(hr - hl, hu - hd) / (2 * BAKE_CELL);
      let lr = base[0] * vm, lg = base[1] * vm, lb = base[2] * vm;
      if (slope > 0.3 && !onRoad && rCamp >= 34) {
        const sk = smooth(0.3, 0.58, slope) * 0.72;
        const band = 0.88 + 0.16 * Math.sin(h * 0.52 + (zone === "crags" ? 1 : 0));
        const st = STRATA_TONE[zone] ?? STRATA_TONE.default;
        lr = lr * (1 - sk) + st[0] * band * sk;
        lg = lg * (1 - sk) + st[1] * band * sk;
        lb = lb * (1 - sk) + st[2] * band * sk;
      }

      // Snow/dust cover on high cells, tinted per zone.
      const cover = smooth(15, 23, h + (hash2(mx * 0.5, my * 0.5, 9 + salt) - 0.5) * 7);
      if (grassKind > 0 && slope <= 0.38 && cover < 0.25) grass[i] = grassKind;
      let pale = PALE[zone] ?? PALE.default;
      let ck = cover * 0.85;
      if (onRoad && rCamp >= 34) {
        // Trodden, dirty snow on a road over high ground, so the way stays readable.
        const [sr, sg, sb] = dirtySnow(pale, lr, lg, lb, hash2(mx * 0.31, my * 0.31, 41 + salt));
        pale = [sr, sg, sb];
        ck = cover * 0.8;
      }
      data[o] = clamp(Math.round(lr * (1 - ck) + pale[0] * ck), 0, 255);
      data[o + 1] = clamp(Math.round(lg * (1 - ck) + pale[1] * ck), 0, 255);
      data[o + 2] = clamp(Math.round(lb * (1 - ck) + pale[2] * ck), 0, 255);
    }
  }

  // Pass 3: ambient occlusion — heightfield creases plus prop contact.
  // Creases come free from the baked height grid; contact darkening walks
  // each prop's bounding box (all static per seed; torches are
  // player-planted, so dynamic) instead of testing every prop per cell.
  for (let iy = 0; iy < n; iy++) {
    for (let ix = 0; ix < n; ix++) {
      const i = iy * n + ix;
      const h = heights[i];
      const hl = heights[iy * n + Math.max(0, ix - 1)], hr = heights[iy * n + Math.min(n - 1, ix + 1)];
      const hd = heights[Math.max(0, iy - 1) * n + ix], hu = heights[Math.min(n - 1, iy + 1) * n + ix];
      const lap = (hl + hr + hd + hu) * 0.25 - h;
      data[i * 4 + 3] = clamp(1 - Math.max(0, lap) * 0.2, 0.8, 1);
    }
  }
  const props: { x: number; y: number; r: number }[] = [
    // Trees shade their whole canopy footprint (crowns reach ~14–22 units),
    // not just the trunk: a trunk-sized disc was smaller than a bake cell and
    // usually missed every cell centre.
    ...src.trees.map((t) => ({ x: t.x, y: t.y, r: 16 + t.scale * 8 })),
    ...src.rocks.map((r) => ({ x: r.x, y: r.y, r: 6 + r.scale * 4 })),
    { x: src.tent.x, y: src.tent.y, r: 18 },
    { x: src.fire.x, y: src.fire.y, r: 13 },
    ...src.npcFires.map((f) => ({ x: f.x, y: f.y, r: 10 })),
    ...(src.shade ?? []),
  ];
  for (const p of props) {
    const ix0 = Math.max(0, Math.floor((p.x - p.r + BAKE_R) / BAKE_CELL));
    const ix1 = Math.min(n - 1, Math.floor((p.x + p.r + BAKE_R) / BAKE_CELL));
    const iy0 = Math.max(0, Math.floor((p.y - p.r + BAKE_R) / BAKE_CELL));
    const iy1 = Math.min(n - 1, Math.floor((p.y + p.r + BAKE_R) / BAKE_CELL));
    const r2 = p.r * p.r;
    for (let iy = iy0; iy <= iy1; iy++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const mx = (ix + 0.5) * BAKE_CELL - BAKE_R, my = (iy + 0.5) * BAKE_CELL - BAKE_R;
        const dx = mx - p.x, dy = my - p.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < r2) {
          const u = 1 - Math.sqrt(d2) / p.r;
          const o = (iy * n + ix) * 4;
          data[o + 3] *= 1 - 0.42 * u * (0.5 + 0.5 * u);
        }
      }
    }
  }
  for (let i = 0; i < n * n; i++) {
    const o = i * 4;
    if (data[o + 3] < 0.6) data[o + 3] = 0.6;
  }
  // Rain shelter under tree crowns and the tent, and the dry ring round each fire: 1..120 in the puddle map (no puddle there),
  // the ground staying drier the nearer the trunk (PUDDLE_GLSL landShelter).
  const covers = [
    ...src.trees.map((t) => ({ x: t.x, y: t.y, r: 12 + t.scale * 8 })),
    { x: src.tent.x, y: src.tent.y, r: 14 },
    // A fire's heat keeps the ground round it from soaking.
    { x: src.fire.x, y: src.fire.y, r: 34 },
    ...src.npcFires.map((f) => ({ x: f.x, y: f.y, r: 26 })),
  ];
  for (const p of covers) {
    const ix0 = Math.max(0, Math.floor((p.x - p.r + BAKE_R) / BAKE_CELL)), ix1 = Math.min(n - 1, Math.floor((p.x + p.r + BAKE_R) / BAKE_CELL));
    const iy0 = Math.max(0, Math.floor((p.y - p.r + BAKE_R) / BAKE_CELL)), iy1 = Math.min(n - 1, Math.floor((p.y + p.r + BAKE_R) / BAKE_CELL));
    for (let iy = iy0; iy <= iy1; iy++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const d = Math.hypot((ix + 0.5) * BAKE_CELL - BAKE_R - p.x, (iy + 0.5) * BAKE_CELL - BAKE_R - p.y);
        if (d >= p.r) continue;
        const i = iy * n + ix;
        const v = Math.round(1 + Math.min(1, (1 - d / p.r) * 1.6) * 119);
        puddles[i] = puddles[i] >= 140 ? v : Math.max(puddles[i], v);
      }
    }
  }

  const m = n + 1, corner = new Float32Array(m * m);
  for (let cy = 0; cy < m; cy++) {
    for (let cx = 0; cx < m; cx++) {
      let sum = 0, k = 0;
      for (let dy = -1; dy <= 0; dy++) {
        for (let dx = -1; dx <= 0; dx++) {
          const ix = cx + dx, iy = cy + dy;
          if (ix < 0 || iy < 0 || ix >= n || iy >= n) continue;
          sum += data[(iy * n + ix) * 4 + 3];
          k++;
        }
      }
      corner[cy * m + cx] = k ? sum / k : 1;
    }
  }

  return { seed: src.seed, data, corner, puddles, grass };
}
