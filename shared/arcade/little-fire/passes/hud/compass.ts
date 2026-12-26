/**
 * The compass: a ring seen flattened, across the top of the screen. The way the
 * camera faces is the middle of the top row, and what is behind is on the row
 * under it, as it is on the ground. Each place has its own picture.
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
const ROW = 8;
export const COMPASS_HEIGHT = ROW * 2 + 1;

/** Where a direction falls on the ring: along a row from -1 to 1, ahead or behind. */
export function onRing(cam: Cam3D, dx: number, dy: number): { along: number; behind: boolean } {
  const k = compassAngle(cam, dx, dy) / (Math.PI / 2), behind = Math.abs(k) > 1;
  return { along: behind ? Math.sign(k) * (2 - Math.abs(k)) : k, behind };
}

const rank = (m: Bearing) => m.priority ? 3 : m.goal ? 2 : m.hot ? 1 : 0;

export function drawBearings(
  f: CompassFrame, cam: Cam3D, markers: readonly Bearing[], from: { x: number; y: number },
  { y, lx, rx, minDist, pulse }: { y: number; lx: number; rx: number; minDist: number; pulse: boolean },
): void {
  if (rx - lx < 24) return;
  const mid = (lx + rx) / 2, half = (rx - lx) / 2 - 6;
  const at = (dx: number, dy: number) => {
    const { along, behind } = onRing(cam, dx, dy);
    return { x: Math.round(mid + along * half), top: y + (behind ? ROW : 0), behind };
  };
  f.rect(lx, y, rx - lx, COMPASS_HEIGHT, INK, 0.55);
  // The hero, between what is ahead and what is behind.
  f.rect(lx, y + ROW, rx - lx, 1, "#8b98bc", 0.35);
  f.rect(Math.round(mid) - 2, y + ROW, 5, 1, "#ffffff");
  f.rect(Math.round(mid), y + ROW - 1, 1, 1, "#ffffff");

  // Places from the most to the least pressing: the first keeps its words.
  const words: [number, number][] = [];
  const placed = markers
    .filter(m => m.priority || Math.hypot(m.x - from.x, m.y - from.y) >= minDist)
    .sort((a, b) => rank(b) - rank(a))
    .map(m => {
      const spot = at(m.x - from.x, m.y - from.y);
      const text = spot.behind ? `${m.label} BEHIND` : m.label;
      let label: number | null = null;
      if (m.priority || m.goal || m.showLabel || m.hot) {
        const w = textWidth(text) / 2, cx = clamp(spot.x, lx + w, rx - w);
        if (!words.some(([l, r]) => cx - w < r + 5 && cx + w > l - 5)) { words.push([cx - w, cx + w]); label = cx; }
      }
      return { m, ...spot, text, label };
    });

  for (const [name, dx, dy] of CARDINALS) {
    const { x, top } = at(dx, dy);
    if (!placed.some(p => p.top === top && Math.abs(p.x - x) < 7)) f.textC(name, x, top + 2, name === "N" ? "#ffffff" : "#8b98bc");
  }
  // The most pressing last, on top.
  for (const { m, x, top, text, label } of placed.reverse()) {
    const lit = !!(m.goal || m.hot) && pulse;
    f.rect(x - 3, top + 1, 7, 7, lit ? m.col : INK, lit ? 0.4 : 0.85);
    COMPASS_ICONS[m.icon].split(" ").forEach((row, j) => {
      for (const run of row.matchAll(/#+/g)) f.rect(x - 2 + run.index, top + 2 + j, run[0].length, 1, m.col);
    });
    if (label === null) continue;
    const below = y + COMPASS_HEIGHT + 1, w = textWidth(text);
    if (m.priority || m.goal) f.rect(Math.round(label - w / 2) - 2, below, w + 3, 8, INK, 0.85);
    f.textC(text, label, below + 1, m.col);
  }
}
