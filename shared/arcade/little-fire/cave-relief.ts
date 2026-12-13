/**
 * Chamber relief: the height features that give each cavern room its shape
 * (sunken basins, raised terraces, a chasm with a land bridge, wall balconies,
 * a crater field). Pure and seeded. A feature only touches the chamber
 * interior, so the two-tile ring along the walls, the neck mouths, the side
 * spurs and the galleries all stay at floor level and every route still
 * connects. Steps of more than `CAVE_STEP` become cliffs; each raised or
 * sunken feature gets ramp lanes cut into it in 3-unit treads.
 */

export const CAVE_STEP = 6;

export type ChamberKind = "hall" | "terraces" | "sunken" | "chasm" | "balconies" | "craters";

export const CHAMBER_NAMES: Record<ChamberKind, readonly string[]> = {
  hall: ["PILLAR HALL", "RUINED COURT", "THE LOWER VAULT"],
  terraces: ["MOSS TERRACES", "STEPPED GALLERY", "HANGING GARDENS"],
  sunken: ["SUNKEN BASIN", "BLACKWATER HALL", "THE DEEP BOWL"],
  chasm: ["DROWNED ARCHES", "THE SPLIT", "CHASM BRIDGE"],
  balconies: ["WATCHERS' GALLERY", "HIGH LEDGES", "THE BALCONIES"],
  craters: ["CRYSTAL FIELDS", "PITTED FLOOR", "BROKEN GROUND"],
};

/** Every relief shape: the combat rooms plus the boss's sanctum, which keeps its own name. */
export type ReliefKind = ChamberKind | "sanctum";

/** Combat-room kinds the shuffle draws from (the entry, sanctuaries and sanctum stay flat). */
export const COMBAT_CHAMBERS: readonly ChamberKind[] = ["terraces", "sunken", "chasm", "balconies", "craters", "hall"];

interface Feature {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** Height at the rim and on the top/floor. */
  from: number;
  to: number;
  /** Unit vectors of the ramp lanes, pointing from the feature centre out to where each lane meets the rim. */
  ramps: { x: number; y: number }[];
  /** A north-south lane at this x that keeps the rim height (a land bridge). */
  bridgeX?: number;
  /** Natural ground (crater dips and mounds) stays round; everything else is cut as a chamfered block. */
  round?: boolean;
  /** Stepped concentric topographic contour rings (3-unit treads all the way down, walkable from every angle). */
  contour?: boolean;
  contourPhase?: number;
}

/** Lane half-width: two tiles wide. */
const LANE = 12;
/** Fraction of the radius the ramp spends descending/climbing. */
const RAMP_SPAN = 0.62;

/**
 * Heights for one chamber in room-local coordinates, keyed by the caller's
 * tile key. `interior(x, y)` says whether a tile may be reshaped.
 */
export function chamberRelief(
  kind: ReliefKind, width: number, depth: number, roll: () => number,
  tiles: ReadonlyMap<number, { x: number; y: number }>, stride: number,
  interior: (x: number, y: number) => boolean,
): Map<string, number> {
  const features = chamberFeatures(kind, width, depth, roll);
  const result = new Map<string, number>();
  if (!features.length) return result;
  const heights = new Map<number, number>();
  for (const [key, { x, y }] of tiles) {
    if (!interior(x, y)) continue;
    const px = x + 6, py = y + 6;
    let z = 0;
    for (const feature of features) {
      const h = featureHeight(feature, px, py, z);
      if (h !== null) z = h;
    }
    if (z !== 0) heights.set(key, z);
  }
  settleStranded(heights, tiles, stride);
  // Keep the room's public coordinate keys and their insertion order.
  for (const [key, z] of heights) {
    const { x, y } = tiles.get(key)!;
    result.set(`${x},${y}`, z);
  }
  return result;
}

/**
 * Safety net: a feature clipped by the wall ring can leave a ledge whose
 * stair was cut off. Walk out from the floor-level tiles over treads and grade
 * any stranded tile toward the reachable neighbour it touches, one tread at a
 * time, so it becomes a slope instead of an island.
 */
function settleStranded(heights: Map<number, number>, cells: ReadonlyMap<number, unknown>, stride: number): void {
  if (!heights.size) return;
  const sides = [1, -1, stride, -stride];
  // Every flat tile starts reachable. Only non-flat tiles need queue entries.
  const pending = new Set(heights.keys());
  const queue: number[] = [];
  for (const [key, z] of heights) {
    if (Math.abs(z) > CAVE_STEP) continue;
    for (const offset of sides) {
      const from = key + offset;
      if (cells.has(from) && !heights.has(from)) {
        pending.delete(key);
        queue.push(key);
        break;
      }
    }
  }
  for (let guard = 0; guard < 64 && pending.size; guard++) {
    for (let i = 0; i < queue.length; i++) {
      const here = queue[i];
      for (const offset of sides) {
        const key = here + offset;
        if (!pending.has(key) || Math.abs(heights.get(key)! - (heights.get(here) ?? 0)) > CAVE_STEP) continue;
        pending.delete(key);
        queue.push(key);
      }
    }
    // Publish the entire ring together so newly graded tiles cannot
    // influence their neighbours until the next flood.
    queue.length = 0;
    for (const key of pending) {
      for (const offset of sides) {
        const from = key + offset;
        if (!cells.has(from) || pending.has(from)) continue;
        const base = heights.get(from) ?? 0;
        const level = base + Math.max(-CAVE_STEP, Math.min(CAVE_STEP, heights.get(key)! - base));
        if (level === 0) heights.delete(key);
        else heights.set(key, level);
        queue.push(key);
        break;
      }
    }
    if (!queue.length) break;
    for (const key of queue) pending.delete(key);
  }
}

function featureHeight(f: Feature, px: number, py: number, base: number): number | null {
  const dx = px - f.cx, dy = py - f.cy;
  // Built ledges read as cut stone: straight edges with chamfered corners, so
  // a terrace's rim runs along the tile grid instead of stepping round an ellipse.
  const ax = Math.abs(dx) / f.rx, ay = Math.abs(dy) / f.ry;
  let rho = f.round ? Math.hypot(ax, ay) : Math.max(ax, ay, (ax + ay) * 0.74);
  if (f.contour) {
    const angle = Math.atan2(dy, dx);
    const phase = f.contourPhase ?? 0;
    const wobble = 0.11 * Math.sin(angle * 3 + phase) + 0.06 * Math.cos(angle * 5 - phase * 1.4);
    rho += wobble;
  }
  if (rho >= 1) return null;
  if (base !== f.from && !f.contour) return null;
  if (f.bridgeX !== undefined && Math.abs(px - f.bridgeX) < LANE) return f.from;
  if (f.contour) {
    // Smooth concentric contour-line rings stepping in 3-unit treads from rim (rho=1) to deep pit floor (rho<=0.28).
    const t = Math.min(1, Math.max(0, (1 - rho) / 0.72));
    const z = f.from + snap3((f.to - f.from) * t);
    return f.to < f.from ? Math.min(base, z) : Math.max(base, z);
  }
  for (const lane of f.ramps) {
    const along = dx * lane.x + dy * lane.y;
    const across = Math.abs(dx * lane.y - dy * lane.x);
    if (along > 0 && across < LANE) {
      const t = Math.min(1, (1 - rho) / RAMP_SPAN);
      return f.from + snap3((f.to - f.from) * t);
    }
  }
  return f.to;
}

function snap3(v: number): number {
  return Math.round(v / 3) * 3;
}

function chamberFeatures(kind: ReliefKind, width: number, depth: number, roll: () => number): Feature[] {
  // Usable interior half-extents (the wall ring and neck mouths are excluded by the caller).
  const w = width - 30, d = depth - 36;
  const jitter = (span: number) => (roll() - 0.5) * span;
  const north = { x: 0, y: 1 }, south = { x: 0, y: -1 };
  const toward = (fx: number, fy: number, tx: number, ty: number) => {
    const l = Math.hypot(tx - fx, ty - fy) || 1;
    return { x: (tx - fx) / l, y: (ty - fy) / l };
  };
  switch (kind) {
    case "sunken": {
      // Deep stepped topographic contour amphitheater: concentric 3-unit stone rings descending into a basin.
      const rx = w * (0.72 + roll() * 0.18), ry = d * (0.7 + roll() * 0.18);
      const cx = jitter(w * 0.16), cy = jitter(d * 0.16);
      const deep = -15 - 3 * Math.floor(roll() * 2);
      return [{ cx, cy, rx, ry, from: 0, to: deep, ramps: [], round: true, contour: true, contourPhase: roll() * Math.PI * 2 }];
    }
    case "terraces": {
      // Two raised shelves on opposite quadrants; the larger carries a second tier.
      const side = roll() < 0.5 ? -1 : 1;
      const a = { cx: side * w * 0.48, cy: -d * (0.2 + roll() * 0.25), rx: w * 0.5, ry: d * 0.5 };
      const b = { cx: -side * w * 0.52, cy: d * (0.25 + roll() * 0.25), rx: w * 0.45, ry: d * 0.45 };
      const out: Feature[] = [
        { ...a, from: 0, to: 12, ramps: [toward(a.cx, a.cy, 0, 0)] },
        { ...b, from: 0, to: 12, ramps: [toward(b.cx, b.cy, 0, 0)] },
      ];
      const top = { cx: a.cx + side * a.rx * 0.18, cy: a.cy - a.ry * 0.12, rx: a.rx * 0.48, ry: a.ry * 0.5 };
      out.push({ ...top, from: 12, to: 24, ramps: [toward(top.cx, top.cy, a.cx, a.cy)] });
      return out;
    }
    case "chasm": {
      // A rift across the room with a land bridge; each half of the rift
      // floor has its own stair down from the far end.
      const cy = jitter(d * 0.3);
      return [{
        cx: 0, cy, rx: w * 1.05, ry: 16 + Math.floor(roll() * 2) * 6, from: 0, to: -24,
        ramps: [{ x: 1, y: 0 }, { x: -1, y: 0 }],
        bridgeX: (roll() < 0.5 ? -1 : 1) * w * roll() * 0.25,
      }];
    }
    case "balconies": {
      // Long shelves along both walls, climbed at their far ends.
      const ry = d * (0.72 + roll() * 0.18), rx = Math.max(24, w * 0.32);
      return [-1, 1].map(side => ({
        cx: side * (w - rx * 0.55), cy: jitter(d * 0.2), rx, ry, from: 0, to: 18,
        ramps: [roll() < 0.5 ? north : south],
      }));
    }
    case "craters": {
      // 1-2 deep stepped contour-line sinkhole craters flanked by smaller rim dips & mounds.
      const mainCount = roll() < 0.55 ? 2 : 1;
      const out: Feature[] = [];
      for (let i = 0; i < mainCount; i++) {
        const side = mainCount === 2 ? (i === 0 ? -1 : 1) : 0;
        const r = mainCount === 2 ? 48 + roll() * 18 : 66 + roll() * 20;
        out.push({
          cx: side * w * 0.34 + jitter(w * 0.18),
          cy: (mainCount === 2 ? -side * d * 0.22 : 0) + jitter(d * 0.22),
          rx: r * (0.9 + roll() * 0.25),
          ry: r * (0.9 + roll() * 0.2),
          from: 0,
          to: -15 - 3 * Math.floor(roll() * 2),
          ramps: [],
          round: true,
          contour: true,
          contourPhase: roll() * Math.PI * 2,
        });
      }
      const minorCount = 3 + Math.floor(roll() * 3);
      for (let i = 0; i < minorCount; i++) {
        const r = 20 + roll() * 18;
        out.push({
          cx: jitter(w * 1.5), cy: jitter(d * 1.5), rx: r * (0.8 + roll() * 0.4), ry: r,
          from: 0, to: roll() < 0.6 ? -6 : 6, ramps: [], round: true,
        });
      }
      return out;
    }
    case "sanctum": {
      // The boss's arena: an open lane down the middle where it fights, and a
      // raised dais on each flank, two treads high, so a slam, ring or charge
      // can't follow the hero up. Each dais is climbed from the centre.
      return [-1, 1].map(side => {
        const f = { cx: side * w * 0.64, cy: jitter(d * 0.3), rx: w * 0.34, ry: d * (0.3 + roll() * 0.08) };
        return { ...f, from: 0, to: 12, ramps: [toward(f.cx, f.cy, 0, f.cy)] };
      });
    }
    case "hall": {
      // A low dais in the middle; one tread up from every side.
      return [{ cx: jitter(w * 0.2), cy: jitter(d * 0.2), rx: w * 0.42, ry: d * 0.38, from: 0, to: 6, ramps: [] }];
    }
  }
}
