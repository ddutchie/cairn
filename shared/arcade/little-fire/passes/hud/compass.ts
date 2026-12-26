/**
 * The compass: a strip a half-turn wide across the top of the screen, with the
 * way the camera faces in the middle. Each place has its own picture. Whatever
 * is behind the hero waits at the nearer end with an arrow.
 */
import { textWidth } from "../../../pixel/font";
import { clamp } from "../../../pixel/kinds";
import { INK } from "../../../pixel/painter";
import type { Cam3D } from "../../../pixel/raster3d";
import { compassAngle, type CompassMarker } from "../../../pixel/ui";
import type { FrameCtx } from "../frame";

export type CompassFrame = Pick<FrameCtx, "rect" | "text" | "textC">;

/** Five by five, a row of the picture to each word. */
export const COMPASS_ICONS = {
  fire: "..#.. .##.. .###. ##### .###.",
  tree: "..#.. .###. ##### ..#.. ..#..",
  wood: "..... ####. ##### ##### .###.",
  person: ".###. .###. ..#.. ##### .###.",
  cave: ".###. ##### ##.## #...# #...#",
  root: "#.#.# .###. ..#.. .###. #.#.#",
  event: "..#.. ..#.. ##### ..#.. ..#..",
  foe: "#...# ##### #.#.# ##### .#.#.",
  ruins: "#.... #.#.. ###.# ##### #####",
} as const;

export interface Bearing extends CompassMarker {
  icon: keyof typeof COMPASS_ICONS;
  /** What the player is being told to do now: over all but a warning. */
  goal?: boolean;
  /** Another player. */
  friend?: boolean;
}

const CARDINALS = [["N", 0, 1], ["E", 1, 0], ["S", 0, -1], ["W", -1, 0]] as const;
/** Pictures waiting at one end stand this far apart. */
const QUEUE = 8;
const HEIGHT = 9;

const rank = (m: Bearing) => m.priority ? 3 : m.goal ? 2 : m.hot ? 1 : 0;

export function drawBearings(
  f: CompassFrame, cam: Cam3D, markers: readonly Bearing[], from: { x: number; y: number },
  { y, lx, rx, minDist, pulse }: { y: number; lx: number; rx: number; minDist: number; pulse: boolean },
): void {
  if (rx - lx < 24) return;
  const mid = (lx + rx) / 2, half = (rx - lx) / 2 - 8;
  f.rect(lx, y, rx - lx, HEIGHT, INK, 0.55);
  f.rect(Math.round(mid), y - 1, 1, 2, "#ffffff", 0.9);
  f.rect(Math.round(mid), y + HEIGHT - 1, 1, 2, "#ffffff", 0.9);

  // Places from the most to the least pressing: the first keeps its spot and its words.
  const waiting = { "-1": 0, "1": 0 }, words: [number, number][] = [];
  const placed = markers
    .filter(m => m.priority || Math.hypot(m.x - from.x, m.y - from.y) >= minDist)
    .sort((a, b) => rank(b) - rank(a))
    .map(m => {
      const k = compassAngle(cam, m.x - from.x, m.y - from.y) / (Math.PI / 2);
      const side = Math.abs(k) <= 1 ? 0 : k < 0 ? -1 : 1;
      const x = Math.round(side ? mid + side * (half - 1 - QUEUE * waiting[side]++) : mid + k * (half - 6));
      let label: number | null = null;
      if (m.priority || m.goal || m.showLabel || m.hot) {
        const w = textWidth(m.label) / 2, at = clamp(x, lx + w, rx - w);
        if (!words.some(([l, r]) => at - w < r + 5 && at + w > l - 5)) { words.push([at - w, at + w]); label = at; }
      }
      return { m, x, side, label };
    });

  for (const [name, dx, dy] of CARDINALS) {
    const k = compassAngle(cam, dx, dy) / (Math.PI / 2), x = Math.round(mid + k * (half - 6));
    if (Math.abs(k) <= 1 && !placed.some(p => Math.abs(p.x - x) < 7)) f.textC(name, x, y + 2, name === "N" ? "#ffffff" : "#8b98bc");
  }
  // The most pressing last, on top.
  for (const { m, x, side, label } of placed.reverse()) {
    const lit = !!(m.goal || m.hot) && pulse;
    f.rect(x - 3, y + 1, 7, 7, lit ? m.col : INK, lit ? 0.4 : 0.85);
    COMPASS_ICONS[m.icon].split(" ").forEach((row, j) => {
      for (const run of row.matchAll(/#+/g)) f.rect(x - 2 + run.index, y + 2 + j, run[0].length, 1, m.col);
    });
    if (side && Math.abs(x - mid) >= half - 1) f.text(side < 0 ? "<" : ">", side < 0 ? lx - 1 : rx - 3, y + 2, m.col);
    if (label === null) continue;
    if (m.priority || m.goal) f.rect(Math.round(label - textWidth(m.label) / 2) - 2, y + HEIGHT + 1, textWidth(m.label) + 3, 8, INK, 0.85);
    f.textC(m.label, label, y + HEIGHT + 2, m.col);
  }
}
