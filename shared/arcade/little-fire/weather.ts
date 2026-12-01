/**
 * The day's weather: which kind each day brings, and what it does to the fire.
 * Pure, so the clock, the storm, the renderer and the soundscape agree.
 */
import type { WeatherKind } from "./sim";
import { actWeather } from "./acts";
import { SQUALL_BURN, STORM_BURN } from "./tuning";

/** Each act sets the weather for its three days (see `acts.ts`). */
export function weatherForDay(day: number): WeatherKind {
  return actWeather(Math.max(1, day));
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
    case "breeze": return 1.12;
    default: return 1;
  }
}
