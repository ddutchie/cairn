/** What a captain finds on an island: gold and one relic, decided by the note and its project. */

import { hudFrame, type PixelHud } from "../pixel/hud";
import { hash2 } from "../pixel/terrain";
import type { Rect } from "../pixel/ui";

/** Voyage buffs a relic grants (kept until the day ends). */
export type Relic = "KNOT CHARM" | "SPYGLASS" | "BLESSED HOLD" | "DEEP RELIC" | "STORM GLASS" | "KRAKEN TOOTH";
export const RELIC_INFO: Record<Relic, string> = {
  "KNOT CHARM": "FASTER SAILING",
  SPYGLASS: "SEE FURTHER IN FOG",
  "BLESSED HOLD": "+1 CARGO SLOT",
  "DEEP RELIC": "SPEED AND SIGHT",
  "STORM GLASS": "STORMS SLOW YOU LESS",
  "KRAKEN TOOTH": "KRAKEN SPARES A CRATE",
};

/** Sea-clock frames a stop costs. */
export const LANDING_TIME = 240;
/** Linked islands one stop puts on the chart. */
export const MAX_CHARTS = 3;

export interface Voyage {
  /** Fraction added to top speed. */
  speed: number;
  /** Pixels added to the fog-reveal radius. */
  fog: number;
  /** Extra cargo slots. */
  cargo: number;
  /** Speed kept inside a storm, on top of the usual 45%. */
  storm: number;
  /** Times the kraken will let a crate go. */
  kraken: number;
}

export const freshVoyage = (): Voyage => ({ speed: 0, fog: 0, cargo: 0, storm: 0, kraken: 0 });

export function applyRelic(v: Voyage, r: Relic): void {
  if (r === "KNOT CHARM" || r === "DEEP RELIC") v.speed = Math.min(0.32, v.speed + 0.08);
  if (r === "SPYGLASS" || r === "DEEP RELIC") v.fog = Math.min(48, v.fog + 12);
  if (r === "BLESSED HOLD") v.cargo = Math.min(2, v.cargo + 1);
  if (r === "STORM GLASS") v.storm = Math.min(0.4, v.storm + 0.2);
  if (r === "KRAKEN TOOTH") v.kraken = Math.min(2, v.kraken + 1);
}

export interface IslandNote {
  i: number;
  orphan: boolean;
  words: number;
  links: readonly number[];
}

/** The same island always gives the same relic. `stormy`: one of its project's overdue storms still blows at full strength. */
export function relicFor(note: IslandNote, stormy: boolean): Relic {
  if (note.orphan) return "DEEP RELIC";
  if (stormy) return "STORM GLASS";
  if (note.links.length >= 3) return "SPYGLASS";
  if (note.words >= 1200) return "BLESSED HOLD";
  return hash2(note.i, 5, 41) < 0.6 ? "KNOT CHARM" : "KRAKEN TOOTH";
}

/** Longer notes hold more, and finding a note nothing links to is worth double the landing bonus. */
export function goldFor(note: IslandNote): number {
  return Math.round(30 * (1 + Math.min(1, note.words / 1500))) + (note.orphan ? 60 : 30);
}

/** The "LAND AT …" prompt shown at sea next to an unexplored note island. */
export function landRect(W: number, H: number, hud: PixelHud, cargo: number): Rect {
  const F = hudFrame(hud, W, H), { lx, rx } = F.content;
  const w = Math.min(150, rx - lx), h = 20;
  return { x: Math.round((lx + rx - w) / 2), y: F.bottom.y - 6 - cargo * 8 - h - 8, w, h };
}
