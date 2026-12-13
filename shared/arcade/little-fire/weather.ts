/**
 * The day's weather: which kind each day brings, and what it does to the fire.
 * Pure, so the clock, the storm, the renderer and the soundscape agree.
 */
import type { WeatherKind } from "./sim";
import { actWeather } from "./acts";
import { GUST_WARN, SQUALL_BURN, STORM_BURN } from "./tuning";

/** Rise from the prevailing wind to the gust that hits the fire. */
export function gustBuild(remaining: number): number {
  return remaining > 0 ? 1 - Math.min(1, remaining / GUST_WARN) : 0;
}

/** Crown sway in world units at full gust for the day's weather (slice 16). Pure. */
export function treeWind(weather: WeatherKind, gustWarn = 0): number {
  const base = weather === "storm" || weather === "blizzard" ? -4.2 : weather === "squall" ? -3.2 : weather === "breeze" ? -2 : weather === "snow" ? -1.4 : -0.7;
  return base * (1 + 0.32 * gustBuild(gustWarn));
}

/** Each act sets the weather for its three days (see `acts.ts`). */
export function weatherForDay(day: number): WeatherKind {
  return actWeather(Math.max(1, day));
}

/** In mist, raiders appear this much closer to the fire. */
export const MIST_SPAWN = 0.72;

/** Ground height above which rain falls as snow (and a storm turns into a blizzard). */
export const SNOW_LINE = 19;

/** Snow falls: snow, or a blizzard. */
export function isSnowy(weather: WeatherKind): boolean {
  return weather === "snow" || weather === "blizzard";
}

/** Gusts sweep in at night and a windbreak helps: a storm, or a blizzard. */
export function isGusty(weather: WeatherKind): boolean {
  return weather === "storm" || weather === "blizzard";
}

/**
 * Whether the northern lights come out tonight: two snowy nights in three,
 * picked by the run's seed and the day, so the sim and the renderer agree.
 */
export function auroraTonight(seed: number, day: number, weather: WeatherKind): boolean {
  if (weather !== "snow") return false;
  return ((seed ^ Math.imul(day, 0x9e3779b1)) >>> 0) % 3 !== 0;
}

/** Rain falls: a squall or a storm. */
export function isRainy(weather: WeatherKind): boolean {
  return weather === "squall" || weather === "storm";
}

/** How much faster the fire burns in this weather. A windbreak brings a storm down to a squall. */
export function weatherBurn(weather: WeatherKind, sheltered: boolean): number {
  switch (weather) {
    case "storm": return sheltered ? SQUALL_BURN : STORM_BURN;
    case "squall": return SQUALL_BURN;
    case "snow": return 1.22;
    // A blizzard is snow with a storm's wind: a windbreak brings it down to snow.
    case "blizzard": return sheltered ? 1.22 : STORM_BURN;
    // Damp air: the fire burns a touch slower.
    case "mist": return 0.95;
    // Ash from the burned village: still, heavy air, so the fire burns a touch slower.
    case "ash": return 0.95;
    case "breeze": return 1.12;
    default: return 1;
  }
}
