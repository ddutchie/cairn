/** Constants and small helpers more than one render pass uses. */
import { drawRig, type ShatterStyle } from "../../pixel/rig";
import { foeTable } from "../foes";
import type { FoeKind } from "../models";
import type { WeatherKind } from "../sim";

/** Rig parts for heroes and foes (slice 21): torso is the root; legs hang from the hips. */
/** Shatter character per foe kind: rock slumps heavy and low, flesh tosses high, ember pieces scatter and burn out fast. */
export const DEATH_STYLE: Record<FoeKind, ShatterStyle> = foeTable((_t, look) => look.deathStyle);

/** Where each foe was last drawn, so a kill can shatter the posed rig. */
export interface LiveFoe { kind: FoeKind; cave: boolean; x: number; y: number; z: number; yaw: number; xf: ReturnType<typeof drawRig> }

/** Crown sway in world units at full gust for the day's weather (slice 16). Pure. */
export function treeWind(weather: WeatherKind): number {
  return weather === "squall" ? -3.2 : weather === "breeze" ? -2 : weather === "snow" ? -1.4 : -0.7;
}
