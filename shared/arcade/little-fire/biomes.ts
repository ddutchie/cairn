/**
 * Little-fire biome look table (slice 7): every render-side mood parameter in
 * one place, keyed by terrain zone, with eased transitions as the hero walks
 * between biomes. Mesh palettes stay kind-based (baked at build); this table
 * drives sky, fog, light tint, water and foe readability.
 */

import { clamp } from "../pixel/kinds";
import type { PropKind } from "../pixel/props";
import { easeSky, skyBandTarget, type SkyState } from "../pixel/daycycle";
import type { TerrainZone, WeatherKind } from "./sim";

export { easeSky, type SkyState };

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
    skyTopDusk: "#3f405d", skyHorDusk: "#df9360",
    skyTopNight: "#0b131e", skyHorNight: "#152432",
    sunTint: [1, 1, 1],
    ambTint: [1, 1, 1],
    water: [74, 138, 158],
    foeFloor: 1,
  },
  woods: {
    skyTopNoon: "#4b7254", skyHorNoon: "#95ab7a",
    skyTopDusk: "#3f405d", skyHorDusk: "#df9360",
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

export function skyTarget(zone: TerrainZone, day: number, weather: WeatherKind = "clear"): SkyState {
  const L = lookOf(zone);
  // Daylight bottoms out at 0.16. Reach the actual night palette there.
  const t = clamp((day - 0.16) / (0.6 - 0.16), 0, 1);
  const band = day >= 0.6 ? day : 0.6 * t * t * (3 - 2 * t);
  const sky = skyBandTarget([L.skyTopNoon, L.skyHorNoon], [L.skyTopDusk, L.skyHorDusk], [L.skyTopNight, L.skyHorNight], band);
  // The upper sky cools before the last copper light leaves the horizon.
  const afterglow = 4 * t * (1 - t);
  sky.hor[0] += 18 * afterglow;
  sky.hor[2] += 12 * afterglow;
  // Clouds cool the horizon reflected in the river. Preserve the moonlit palette.
  const cloud = weather === "storm" || weather === "blizzard" ? 0.72
    : weather === "squall" || weather === "snow" ? 0.42 : 0;
  if (cloud) {
    const snow = weather === "snow" || weather === "blizzard";
    const grey = snow ? 164 : 100;
    const k = cloud * clamp((day - 0.16) / 0.84, 0, 1);
    for (let i = 0; i < 3; i++) {
      const channel = grey + i * 14;
      sky.top[i] += (channel * 0.58 - sky.top[i]) * k;
      sky.hor[i] += (channel - sky.hor[i]) * k;
    }
  }
  return sky;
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


/** Warm low coals, a brighter flame on a full hearth and a short flare after feeding. */
export function hearthLight(fuel: number, stoked: number, calm: boolean) {
  const heat = clamp(fuel / 85, 0, 1);
  const flare = calm ? 0 : clamp(stoked / 25, 0, 1) ** 2;
  return {
    r: 1, g: 0.46 + 0.14 * heat + 0.08 * flare, b: 0.17 + 0.07 * heat + 0.06 * flare,
    intensity: 1.05 + 0.54 * heat + 0.28 * flare,
  };
}
