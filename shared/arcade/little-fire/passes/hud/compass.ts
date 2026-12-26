/**
 * The compass: pictures round the edges of the play area, each where a line from
 * the hero to its place leaves the screen, so walking towards it is walking there.
 * A place already in sight needs none.
 */
import { textWidth } from "../../../pixel/font";
import { clamp } from "../../../pixel/kinds";
import { INK } from "../../../pixel/painter";
import type { CompassMarker } from "../../../pixel/ui";
import type { FrameCtx } from "../frame";

export type CompassFrame = Pick<FrameCtx, "rect" | "text">;
type Point = { x: number; y: number };
/** The play area's edges, for the middles of the pictures. */
export interface Edges {
  l: number; t: number; r: number; b: number;
  /** The top right corner is the system's (a clock, the signal) from this far across and down to here. */
  corner?: Point;
}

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
  /** The same place from frame to frame, so a tap can ask for its name. */
  id: string;
  /** The player tapped it to read its name. */
  asked?: boolean;
  icon: keyof typeof COMPASS_ICONS;
  /** What the player is being told to do now: over all but a warning. */
  goal?: boolean;
  /** Another player. */
  friend?: boolean;
}

const CARDINALS = [["N", 0, 1], ["E", 1, 0], ["S", 0, -1], ["W", -1, 0]] as const;
/** Pictures sharing an edge stand at least this far apart. */
const APART = 10;

const rank = (m: Bearing) => m.priority ? 4 : m.goal ? 3 : m.asked ? 2 : m.showLabel ? 1 : 0;

/** How far round the edges, clockwise from the top left, a line from `from` leaves them. */
export function edgeAt({ l, t, r, b }: Edges, from: Point, dx: number, dy: number): number {
  const w = r - l, h = b - t;
  const x = clamp(from.x, l, r), y = clamp(from.y, t, b);
  const kx = dx ? ((dx > 0 ? r : l) - x) / dx : Infinity, ky = dy ? ((dy > 0 ? b : t) - y) / dy : Infinity;
  if (ky <= kx) return dy < 0 ? x + dx * ky - l : w + h + r - (x + dx * ky);
  return dx > 0 ? w + y + dy * kx - t : w * 2 + h + b - (y + dy * kx);
}

export function pointAt({ l, t, r, b }: Edges, along: number): Point & { side: "top" | "right" | "bottom" | "left" } {
  const w = r - l, h = b - t, round = (w + h) * 2, k = ((along % round) + round) % round;
  if (k < w) return { x: Math.round(l + k), y: t, side: "top" };
  if (k < w + h) return { x: r, y: Math.round(t + k - w), side: "right" };
  if (k < w * 2 + h) return { x: Math.round(r - (k - w - h)), y: b, side: "bottom" };
  return { x: l, y: Math.round(b - (k - w * 2 - h)), side: "left" };
}

/** As `pointAt`, but by the nearer way out of a corner that is taken. */
export function clearPointAt(edges: Edges, along: number): ReturnType<typeof pointAt> {
  const { l, t, r, b, corner } = edges, w = r - l, round = (w + b - t) * 2, k = ((along % round) + round) % round;
  if (!corner) return pointAt(edges, k);
  const from = Math.min(w, corner.x - l) - 1, to = w + Math.max(0, corner.y - t);
  return pointAt(edges, k <= from || k >= to ? k : k - from < to - k ? from : to);
}

/** Where a picture stands this frame. */
export interface PlacedBearing extends Point { id: string }

/** Draws the pictures, with words only for those that `rank`, and says where each one went. */
export function drawBearings(
  f: CompassFrame, markers: readonly Bearing[], from: Point,
  { edges, minDist, pulse, project }: {
    edges: Edges; minDist: number; pulse: boolean;
    /** Where a spot on the ground is on the screen; null behind the camera. */
    project: (x: number, y: number) => Point | null;
  },
): PlacedBearing[] {
  const hero = project(from.x, from.y);
  if (!hero || edges.r - edges.l < 40 || edges.b - edges.t < 40) return [];
  // A step that way, since the place itself may be behind the camera.
  const toward = (dx: number, dy: number): number | null => {
    const d = Math.hypot(dx, dy) || 1, step = project(from.x + (dx / d) * 12, from.y + (dy / d) * 12);
    return step && edgeAt(edges, hero, step.x - hero.x, step.y - hero.y);
  };
  const inSight = (m: Point) => {
    const p = project(m.x, m.y);
    return !!p && p.x > edges.l && p.x < edges.r && p.y > edges.t && p.y < edges.b;
  };

  // Places from the most to the least pressing: the first keeps its spot and its words.
  const boxes: { l: number; t: number; r: number; b: number }[] = [];
  const free = (l: number, t: number, r: number, b: number) => !boxes.some(it => l < it.r && r > it.l && t < it.b && b > it.t);
  const spots: Point[] = [];
  const clear = (p: Point) => spots.every(it => Math.abs(it.x - p.x) >= APART || Math.abs(it.y - p.y) >= APART);
  const placed = markers
    .filter(m => m.priority || (Math.hypot(m.x - from.x, m.y - from.y) >= minDist && !inSight(m)))
    .sort((a, b) => rank(b) - rank(a))
    .flatMap(m => {
      const along = toward(m.x - from.x, m.y - from.y);
      if (along === null) return [];
      let spot = clearPointAt(edges, along);
      for (let i = 1; !clear(spot) && i <= 12; i++) spot = clearPointAt(edges, along + Math.ceil(i / 2) * APART * (i % 2 ? 1 : -1));
      spots.push(spot);
      boxes.push({ l: spot.x - 4, t: spot.y - 4, r: spot.x + 5, b: spot.y + 5 });
      return [{ m, spot }];
    });
  const words = placed.map(({ m, spot: { x, y, side } }) => {
    if (!rank(m)) return null;
    const w = textWidth(m.label);
    const at = side === "left" ? { x: x + 8, y: y - 2 } : side === "right" ? { x: x - 7 - w, y: y - 2 }
      : { x: Math.round(clamp(x - w / 2, edges.l - 2, edges.r + 2 - w)), y: side === "top" ? y + 7 : y - 11 };
    const box = [at.x - 2, at.y - 2, at.x + w + 1, at.y + 7] as const;
    if (!free(...box)) return null;
    boxes.push({ l: box[0], t: box[1], r: box[2], b: box[3] });
    return { ...at, w };
  });

  for (const [name, dx, dy] of CARDINALS) {
    const along = toward(dx, dy), p = along === null ? null : clearPointAt(edges, along);
    if (!p || !free(p.x - 3, p.y - 4, p.x + 4, p.y + 5)) continue;
    f.rect(p.x - 3, p.y - 4, 7, 9, INK, 0.45);
    f.text(name, p.x - 1, p.y - 2, name === "N" ? "#ffffff" : "#aab6d6");
  }
  // The most pressing last, on top.
  for (const [i, { m, spot: { x, y } }] of [...placed.entries()].reverse()) {
    const lit = !!(m.goal || m.hot) && pulse, word = words[i];
    f.rect(x - 4, y - 4, 9, 9, INK, 0.8);
    if (lit) f.rect(x - 4, y - 4, 9, 9, m.col, 0.4);
    COMPASS_ICONS[m.icon].split(" ").forEach((row, j) => {
      for (const run of row.matchAll(/#+/g)) f.rect(x - 2 + run.index, y - 2 + j, run[0].length, 1, m.col);
    });
    if (!word) continue;
    f.rect(word.x - 2, word.y - 2, word.w + 3, 9, INK, m.priority || m.goal ? 0.85 : 0.55);
    f.text(m.label, word.x, word.y, m.col);
  }
  return placed.map(({ m, spot }) => ({ id: m.id, x: spot.x, y: spot.y }));
}
