/**
 * Little-fire biome look table (slice 7): every render-side mood parameter in
 * one place, keyed by terrain zone, with eased transitions as the hero walks
 * between biomes. Mesh palettes stay kind-based (baked at build); this table
 * drives sky, fog, light tint, water and foe readability.
 */

import type { PropKind } from "../pixel/props";
import type { TerrainZone } from "./sim";

export interface BiomeLook {
  /** Sky gradient top/horizon at noon, dusk and deep night. */
  skyTopNoon: string;
  skyHorNoon: string;
  skyTopDusk: string;
  skyHorDusk: string;
  skyTopNight: string;
  skyHorNight: string;
  /** Multipliers on the rig's sun and ambient colours (cool cavern, warm crags). */
  sunTint: [number, number, number];
  ambTint: [number, number, number];
  /** River water base colour in this zone (foam derives from it at draw). */
  water: [number, number, number];
  /** Enemy readability floor multiplier (dark biomes need more). */
  foeFloor: number;
}

export const BIOMES: Record<TerrainZone, BiomeLook> = {
  clearing: {
    skyTopNoon: "#4b7254", skyHorNoon: "#95ab7a",
    skyTopDusk: "#2c4230", skyHorDusk: "#c2894e",
    skyTopNight: "#0b131e", skyHorNight: "#152432",
    sunTint: [1, 1, 1],
    ambTint: [1, 1, 1],
    water: [74, 138, 158],
    foeFloor: 1,
  },
  woods: {
    skyTopNoon: "#4b7254", skyHorNoon: "#95ab7a",
    skyTopDusk: "#2c4230", skyHorDusk: "#c2894e",
    skyTopNight: "#0b131e", skyHorNight: "#152432",
    sunTint: [1, 1, 1],
    ambTint: [1, 1, 1],
    water: [74, 138, 158],
    foeFloor: 1,
  },
  cavern: {
    skyTopNoon: "#3a4350", skyHorNoon: "#7d8b99",
    skyTopDusk: "#232a36", skyHorDusk: "#7a6a72",
    skyTopNight: "#0a0f18", skyHorNight: "#101a28",
    sunTint: [0.85, 0.92, 1.06],
    ambTint: [0.9, 0.95, 1.08],
    water: [70, 110, 140],
    foeFloor: 1.35,
  },
  crags: {
    skyTopNoon: "#5a6b48", skyHorNoon: "#c2a05a",
    skyTopDusk: "#3a2f28", skyHorDusk: "#d08040",
    skyTopNight: "#10141c", skyHorNight: "#1a2030",
    sunTint: [1.06, 0.96, 0.86],
    ambTint: [1.04, 0.98, 0.92],
    water: [88, 130, 145],
    foeFloor: 1,
  },
  ruins: {
    skyTopNoon: "#4a5a52", skyHorNoon: "#9aa88f",
    skyTopDusk: "#2a332e", skyHorDusk: "#a0805a",
    skyTopNight: "#0b1218", skyHorNight: "#14202a",
    sunTint: [0.96, 1, 0.98],
    ambTint: [0.97, 1, 0.99],
    water: [80, 128, 138],
    foeFloor: 1.15,
  },
  hollow: {
    skyTopNoon: "#33482f", skyHorNoon: "#6f8a52",
    skyTopDusk: "#1e2b22", skyHorDusk: "#8a5f3a",
    skyTopNight: "#070d12", skyHorNight: "#0e1820",
    sunTint: [0.94, 1, 0.92],
    ambTint: [0.92, 1, 0.94],
    water: [58, 112, 118],
    foeFloor: 1.2,
  },
};

/** Soil triplets per zone (moved out of the renderer so bake + table agree). */
export const ZONE_SOIL: Record<TerrainZone, [string, string, string]> = {
  clearing: ["#6e4f30", "#63462a", "#6e4f30"],
  woods: ["#4b5d3b", "#566942", "#3f5032"],
  cavern: ["#38404f", "#2e3542", "#454f61"],
  crags: ["#856a42", "#725b39", "#5c6b42"],
  ruins: ["#5a6354", "#4b5945", "#6b7365"],
  hollow: ["#283d36", "#324a3e", "#1f302b"],
};

/** Dirt-road browns (kept distinct from crag ochre on purpose). */
export const ROAD_SOIL: [string, string] = ["#4a3321", "#593e28"];

export function lookOf(zone: TerrainZone): BiomeLook {
  return BIOMES[zone] ?? BIOMES.woods;
}

/** Numeric sky state the renderer eases toward the target each frame. */
export interface SkyState {
  top: [number, number, number];
  hor: [number, number, number];
}

export function skyTarget(zone: TerrainZone, day: number): SkyState {
  const L = lookOf(zone);
  const mix = (a: string, b: string, u: number): [number, number, number] => {
    const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
    return [
      ((pa >> 16) & 255) + ((((pb >> 16) & 255) - ((pa >> 16) & 255)) * u),
      ((pa >> 8) & 255) + ((((pb >> 8) & 255) - ((pa >> 8) & 255)) * u),
      (pa & 255) + (((pb & 255) - (pa & 255)) * u),
    ];
  };
  if (day > 0.6) {
    const u = (day - 0.6) / 0.4;
    return { top: mix(L.skyTopDusk, L.skyTopNoon, u), hor: mix(L.skyHorDusk, L.skyHorNoon, u) };
  }
  const u = day / 0.6;
  return { top: mix(L.skyTopNight, L.skyTopDusk, u), hor: mix(L.skyHorNight, L.skyHorDusk, u) };
}

/** Ease the current sky toward the target (frame-rate independent-ish lerp). */
export function easeSky(cur: SkyState, target: SkyState, k = 0.12): void {
  for (let i = 0; i < 3; i++) {
    cur.top[i] += (target.top[i] - cur.top[i]) * k;
    cur.hor[i] += (target.hor[i] - cur.hor[i]) * k;
  }
}

/**
 * Set dressing per zone (slice 24): the chance a scatter cell holds a prop,
 * and the weighted kinds. Hollow is the graveyard, crags keep cairns and old
 * statues, the clearing and woods are farmland and wild grass.
 */
export const ZONE_PROPS: Record<TerrainZone, { density: number; kinds: [PropKind, number][] }> = {
  clearing: { density: 0.16, kinds: [["tuft", 6], ["fence", 2], ["signpost", 1], ["cart", 1], ["well", 0.4]] },
  woods: { density: 0.15, kinds: [["tuft", 6], ["log", 1.2], ["bones", 1], ["web", 1], ["signpost", 0.5], ["cairn", 0.6]] },
  cavern: { density: 0.14, kinds: [["bones", 3], ["web", 3], ["shroom", 2.5], ["cairn", 2]] },
  crags: { density: 0.14, kinds: [["cairn", 4], ["basalt", 2.5], ["statue", 1], ["bones", 1], ["tuft", 1]] },
  ruins: { density: 0.16, kinds: [["statue", 3], ["grave", 1], ["cairn", 1], ["fence", 1], ["tuft", 2], ["well", 0.6]] },
  hollow: { density: 0.2, kinds: [["grave", 5], ["web", 3], ["shroom", 2.5], ["bones", 2], ["log", 1.0], ["tuft", 1]] },
};

/** Which prop (if any) a scatter cell holds, from two 0..1 hashes. Pure. */
export function propFor(zone: TerrainZone, h1: number, h2: number): PropKind | null {
  const t = ZONE_PROPS[zone];
  if (h1 >= t.density) return null;
  let sum = 0;
  for (const [, w] of t.kinds) sum += w;
  let pick = h2 * sum;
  for (const [k, w] of t.kinds) if ((pick -= w) < 0) return k;
  return t.kinds[t.kinds.length - 1][0];
}
