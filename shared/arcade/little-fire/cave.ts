import type { CaveGrowth } from "./cave-habitats";
import type { TileStage } from "./stage";
import { bucketCaveScenery, nearbyCaveScenery } from "./cave-scenery";
import { collapseRuin } from "./cave-ruins";
import { CAVE_STEP, CHAMBER_NAMES, COMBAT_CHAMBERS, chamberRelief, type ChamberKind } from "./cave-relief";
import {
  type CardinalDir, type CaveArchetype, type CaveGraph, type GraphEdge, type RoomObjective, type RoomRole,
  type RoomShape, type SideWingReward, planCaveGraph,
} from "./cave-graph";
import { hash2, mulberry32 } from "../pixel/terrain";
import { rewriteSteps } from "./cave-graph-rewrite";
import { placeCaveTraps } from "./cave-traps";

export const CAVE_TILE = 12;
const NECK_HALF_WIDTH = 2 * CAVE_TILE;
const NECK_LENGTH = 5 * CAVE_TILE;
/** Macro grid spacing between room centres (56 tiles = 672 units: roomy stairs for traps & overpasses). */
export const CELL_SPACING = 672;
/** How far each chamber sits below the one before it: the cavern runs down into the earth. */
export const CAVE_DESCENT = 12;
/** A chamber's base floor level. */
export const caveLevel = (index: number) => -CAVE_DESCENT * index;
/** How far an overpass ledge rises above the chamber it climbs out of. */
export const OVERPASS_RISE = 18;
/**
 * How far the Great Shaft drops from its rim to its floor (when its ramp can
 * wind at least half way round; a quarter-turn ramp drops `SHAFT_DROP_SHORT`).
 * Everything deeper than the shaft sits this much lower too.
 */
export const SHAFT_DROP = 66;
const SHAFT_DROP_SHORT = 48;
/** Width in tiles of the ledge that rings the shaft and carries its ramp. */
const SHAFT_RING = 3;
/** Half the angle (radians) of the level landings at the shaft's doorways. */
const SHAFT_LANDING = 0.35;

/** The Great Shaft: a fight room sunk deep into the rock, ringed by a ledge that ramps down its walls. */
export interface CaveShaft {
  index: number;
  x: number;
  y: number;
  /** The rim: the ledge's level at its top, where the hero comes in. */
  top: number;
  /** The shaft's floor (also its region's `level`). */
  floor: number;
  halfWidth: number;
  halfDepth: number;
  /** Tile keys of the ring ledge (ramp, landings and balcony). */
  ring: Set<number>;
}

/**
 * Legacy threshold constant kept for HUD/map legend checks; in 2D graph caves,
 * individual rooms carry `region.crypt` directly.
 */
export const CRYPT_FROM = 4;

/** A wall light. No tint is an amber lantern; violet marks a side tunnel, blue a high road. */
export type CaveLamp = { x: number; y: number; z: number; tint?: "violet" | "blue" };

/** A sealable doorway between two cave areas (horizontal "ew" blocks N/S; vertical "ns" blocks E/W). */
export interface CaveGate {
  regionIndex: number;
  toRegion: number;
  /** Cardinal direction from `regionIndex` toward `toRegion`. */
  dir?: CardinalDir;
  axis: "ew" | "ns";
  x: number;
  y: number;
  z: number;
  halfSpan: number;
  tiles: Set<number>;
  crypt: boolean;
  /** Optional cross-room key id required to unlock this gate. */
  lock?: string;
  /** True if barred from `regionIndex` and permanently opened by pulling `lever` inside `toRegion`. */
  openFromFar?: boolean;
  /** Lever position on a guaranteed dry patch inside `toRegion` (for `openFromFar` gates). */
  lever?: { x: number; y: number; z: number };
  /** Runtime flag: true once unbarred via far-side lever. */
  unbarred?: boolean;
}

/** A high Figure-8 skybridge spanning orthogonally across `overRegion` in `decks` with zero stairs down. */
export interface CaveSkybridge {
  fromRegion: number;
  toRegion: number;
  overRegion: number;
  axis: "ew" | "ns";
  style: "span" | "catwalk";
  bridgeZ: number;
  /** World center point on top of the skybridge deck (over `overRegion`). */
  x: number;
  y: number;
  tiles: number[];
}

/** A deliberate one-way drop ledge from a higher overlook balcony (`fromRegion`) into a lower room (`toRegion`). */
export interface CaveDrop {
  fromRegion: number;
  toRegion: number;
  dir: CardinalDir;
  lipKey: number;
  landKey: number;
  lipX: number;
  lipY: number;
  lipZ: number;
  landX: number;
  landY: number;
  landZ: number;
  dz: number;
}

/** A natural-light ceiling opening above a double-volume chasm or sunken viaduct. */
export interface CaveSkylight {
  x: number;
  y: number;
  upperZ: number;
  lowerZ: number;
  radius: number;
  /** A shaft's opening is high and narrow: no daylight beam, only a dim warm pool on its floor. */
  kind: "chasm" | "viaduct" | "shaft";
  /** Organic double-volume rock/root/crystal columns rising from lowerZ past upperZ. */
  spires: { x: number; y: number; r: number; kind: "rock" | "crystal" | "root" }[];
}

/** A side encounter / reward zone (optional wing, grotto, wardstone pocket, or secret alcove). */
export interface CaveSideZone {
  id: string;
  kind: "side_wing" | "grotto" | "ward_pocket" | "secret";
  regionIndex: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  reward?: SideWingReward;
  /** Whether a shrine buff / cache reward in this zone has been claimed. */
  claimed: boolean;
}

/** Tile columns and rows stay well inside ±2048. */
export const KEY_SPAN = 4096;
// One tile is one column or one row in the packed key. Keep E/W/N/S
// order for the first missing wall used to position cave clutter.
const NEIGHBOR_KEYS = [1, -1, KEY_SPAN, -KEY_SPAN];
function touchesTile(tiles: ReadonlySet<number>, key: number): boolean {
  return tiles.has(key + 1) || tiles.has(key - 1) || tiles.has(key + KEY_SPAN) || tiles.has(key - KEY_SPAN);
}
export const KEY_BIAS = 2048;

/** Numeric tile key: no string allocation on the per-frame collision and render paths. */
export function caveTileKey(x: number, y: number): number {
  return caveCellKey(Math.floor(x / CAVE_TILE), Math.floor(y / CAVE_TILE));
}

export function caveCellKey(column: number, row: number): number {
  return (row + KEY_BIAS) * KEY_SPAN + column + KEY_BIAS;
}

/**
 * Whether height `z` is on a region's story: within three treads of its level, or for a shaft anywhere from its
 * floor up to its rim, so the shaft is entered (and its foes hold its gate) from the ledge as well as the floor.
 */
export function onRegionStory(region: { level: number; top?: number }, z: number): boolean {
  return z >= region.level - CAVE_STEP * 3 && z <= (region.top ?? region.level) + CAVE_STEP * 3;
}

export function caveHeight(room: { stairStart: number; stairSide: number }, x: number): number {
  const steps = Math.floor((x * room.stairSide - room.stairStart) / CAVE_TILE);
  return Math.max(0, Math.min(4, steps)) * 3;
}

export const CAVE_STYLES = [
  { name: "Frost Grotto", floor: [42, 60, 78], wall: [68, 91, 111], trim: [131, 192, 211], prop: "ice" },
  { name: "Ember Vault", floor: [62, 40, 38], wall: [87, 54, 51], trim: [231, 139, 70], prop: "brazier" },
  { name: "Moss Hollow", floor: [47, 61, 47], wall: [67, 84, 62], trim: [153, 202, 111], prop: "roots" },
  { name: "Buried Shrine", floor: [61, 51, 66], wall: [88, 72, 94], trim: [203, 160, 214], prop: "relic" },
] as const;

const OPPOSITE: Record<CardinalDir, CardinalDir> = { N: "S", S: "N", E: "W", W: "E" };

export function buildCave(seed: number, styleIndex?: number) {
  return finishCave(caveSteps(seed, styleIndex));
}

/** The synchronous path also resumes a partially prepared layout on early entry. */
export function finishCave(steps: ReturnType<typeof caveSteps>) {
  let result = steps.next();
  while (!result.done) result = steps.next();
  return result.value;
}

/** Pure seeded layout work. Pause only between batches, never publish a partial cave. */
export function* caveSteps(seed: number, styleIndex = (seed >>> 0) % CAVE_STYLES.length) {
  const roll = mulberry32(seed ^ 0x526f636b);
  const mirrored = roll() < 0.5 ? -1 : 1;
  const graph: CaveGraph = planCaveGraph(seed, yield* rewriteSteps(seed));

  // Deal relief kinds to combat chambers from a shuffled deck.
  const reliefRoll = mulberry32(seed ^ 0x72656c66);
  const deck = [...COMBAT_CHAMBERS];
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(reliefRoll() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  let dealt = 0;
  let firstCombatSeen = false;
  const skybridgeOver = new Set<number>();
  for (const e of graph.edges) {
    if (e.kind === "skybridge" && e.over !== undefined) skybridgeOver.add(e.over);
  }
  const kinds = graph.rooms.map((gr, index): ChamberKind | null => {
    if (skybridgeOver.has(index) && !gr.sanctuary) return "sunken"; // Deep stepped contour-line crater beneath the skybridge!
    if (gr.forcedRelief) return gr.forcedRelief;
    if (gr.role === "entry" || gr.sanctuary || gr.role === "sanctum") return null;
    if (gr.role === "side_wing") {
      return (["craters", "hall", "sunken"] as const)[Math.floor(reliefRoll() * 3)];
    }
    if (!firstCombatSeen) {
      firstCombatSeen = true;
      const kind = (["craters", "hall", "terraces"] as const)[Math.floor(reliefRoll() * 3)];
      const idx = deck.indexOf(kind);
      if (idx >= 0) {
        deck.splice(idx, 1);
        deck.push(kind);
      }
      return kind;
    }
    return deck[dealt++ % deck.length];
  });

  // Assign evocative names to combat chambers based on their relief kind.
  const roomNames = graph.rooms.map((gr, index) => {
    if (gr.role === "combat" && kinds[index]) {
      const names = CHAMBER_NAMES[kinds[index]!];
      return names[Math.floor(reliefRoll() * names.length)];
    }
    return gr.name;
  });

  // Precompute which cardinal sides each room connects to via graph edges.
  const roomDirs: Set<CardinalDir>[] = graph.rooms.map(() => new Set<CardinalDir>());
  roomDirs[0].add("S"); // Entry south throat
  roomDirs[graph.sanctumIndex].add("N"); // Sanctum north chest alcove
  for (const e of graph.edges) {
    if (e.kind === "skybridge") {
      // Skybridge connects `from` and `to` orthogonally OVER `e.over`; `e.over` keeps its lower-axis walls!
      roomDirs[e.from].add(e.dir);
      roomDirs[e.to].add(OPPOSITE[e.dir]);
      continue;
    }
    const ga = graph.rooms[e.from], gb = graph.rooms[e.to];
    const isCardinal = Math.abs(gb.gx - ga.gx) + Math.abs(gb.gy - ga.gy) === 1;
    if (isCardinal) {
      roomDirs[e.from].add(e.dir);
      roomDirs[e.to].add(OPPOSITE[e.dir]);
    } else {
      // L-shaped multi-cell edge exits North from `from` and enters West/East into `to`.
      roomDirs[e.from].add(gb.gy >= ga.gy ? "N" : "S");
      roomDirs[e.to].add(gb.gx >= ga.gx ? "W" : "E");
    }
  }

  // A wardstone objective needs a free E/W side for its pocket; without one the room would open its gate as a plain clear.
  for (let i = 0; i < graph.rooms.length; i++) {
    const dirs = roomDirs[i];
    if (graph.rooms[i].objective === "wardstone" && dirs.has("E") && dirs.has("W")) graph.rooms[i].objective = "clear";
  }

  // ------------------------------------------------------------------ The Great Shaft (plan)
  // One critical-path fight room, entered from rooms one step shallower and left by a single way down, becomes a
  // deep open shaft. A ledge rings its walls: from the way in it ramps down round the shaft to the way out, and the
  // rest of the ring stays at the rim as a balcony over the exit. The fight is on the floor, seen from the rim
  // before the hero can reach it. Pick the room whose ramp winds furthest; ties go to the deeper room.
  const DIR_ANGLE: Record<CardinalDir, number> = { E: 0, N: Math.PI / 2, W: Math.PI, S: -Math.PI / 2 };
  const TAU = Math.PI * 2;
  const wrapAngle = (a: number) => ((a % TAU) + TAU) % TAU;
  const dropEndpoints = new Set<number>();
  for (const e of graph.edges) {
    if (e.oneWay || e.kind === "drop") {
      dropEndpoints.add(e.from);
      dropEndpoints.add(e.to);
    }
  }
  type ShaftPlan = { index: number; start: number; turn: 1 | -1; arc: number; entries: Set<CardinalDir>; score: number; below: Set<number> };
  let shaftPlan: ShaftPlan | null = null;
  const turnFirst: 1 | -1 = (seed >>> 3) & 1 ? 1 : -1;
  for (let i = graph.rooms.length - 2; i >= 2; i--) {
    const gr = graph.rooms[i];
    if (gr.role !== "combat" || gr.optional || i === graph.sluiceIndex || gr.forcedRelief === "balconies" || dropEndpoints.has(i) || skybridgeOver.has(i)) continue;
    // The Great Shaft must be a cut-vertex separating `entry` from `sanctum` across all walkable
    // (non-drop) edges so no loop or branch ever bridges a 66-unit vertical discontinuity.
    const above = new Set<number>([0]);
    const bfsQ = [0];
    for (let qi = 0; qi < bfsQ.length; qi++) {
      const u = bfsQ[qi];
      for (const e of graph.edges) {
        if (e.oneWay || e.kind === "drop") continue;
        const v = e.from === u ? e.to : e.to === u ? e.from : -1;
        if (v < 0 || v === i || above.has(v)) continue;
        above.add(v);
        bfsQ.push(v);
      }
    }
    if (above.has(graph.sanctumIndex)) continue;
    const below = new Set<number>();
    for (let r = 0; r < graph.rooms.length; r++) {
      if (r !== i && !above.has(r)) below.add(r);
    }
    // Also skip if a drop or skybridge edge crosses the shaft cut (would exceed climbable height delta).
    if (graph.edges.some(e => (e.oneWay || e.kind === "drop") && above.has(e.from) && below.has(e.to))) continue;
    if (graph.edges.some(e => e.kind === "skybridge" && ((above.has(e.from) && below.has(e.to)) || (below.has(e.from) && above.has(e.to)) || (e.over !== undefined && (above.has(e.from) !== above.has(e.over)))))) continue;

    const links: { dir: CardinalDir; isAbove: boolean }[] = [];
    let straight = true;
    for (const e of graph.edges) {
      if (e.oneWay || e.kind === "drop") continue;
      if (e.from !== i && e.to !== i) continue;
      const otherIdx = e.from === i ? e.to : e.from;
      const other = graph.rooms[otherIdx];
      if (Math.abs(other.gx - gr.gx) + Math.abs(other.gy - gr.gy) !== 1) straight = false;
      links.push({ dir: e.from === i ? e.dir : OPPOSITE[e.dir], isAbove: above.has(otherIdx) });
    }
    const up = links.filter(l => l.isAbove), down = links.filter(l => !l.isAbove);
    if (!straight || down.length !== 1 || !up.length) continue;
    const exit = DIR_ANGLE[down[0].dir];
    for (const entry of up) {
      for (const turn of [turnFirst, -turnFirst as 1 | -1]) {
        const start = DIR_ANGLE[entry.dir];
        const arc = wrapAngle((exit - start) * turn);
        // Every other way in must lie on the balcony, not across the ramp.
        if (up.some(o => o !== entry && wrapAngle((DIR_ANGLE[o.dir] - start) * turn) < arc)) continue;
        const score = arc;
        if (!shaftPlan || score > shaftPlan.score + 1e-6) {
          shaftPlan = { index: i, start, turn, arc, entries: new Set(up.map(u => u.dir)), score, below };
        }
      }
    }
  }
  const shaftIdx = shaftPlan?.index ?? -1;
  const shaftDrop = shaftPlan && shaftPlan.arc >= Math.PI - 1e-6 ? SHAFT_DROP : SHAFT_DROP_SHORT;
  const shaftDepth = shaftPlan ? graph.rooms[shaftIdx].depth : Infinity;
  const shaftBelow = shaftPlan?.below ?? new Set<number>();
  if (shaftPlan) {
    const gr = graph.rooms[shaftIdx];
    // A shaft is a plain hall: no ring island, no carved corner. Its wardstone, if it has one, stands on the balcony.
    gr.shape = gr.crypt ? "crypt" : "natural";
  }

  // The deep viaduct takes the first critical-path combat room after the chasm that isn't the shaft. Its stair
  // runs down into the south-west quarter, so the room is carved as a plain hall: a ring leaves its centre uncarved,
  // and an L-hall or fan can cut away the stair's foot. A wardstone room may host it: its pocket drops to the gorge
  // floor with the rest of the room's edge.
  const viaductHost = graph.rooms.find(gr => gr.index >= 2 && gr.index < graph.rooms.length - 1 && !gr.optional
    && !gr.sanctuary && gr.index !== graph.sluiceIndex && gr.index !== shaftIdx
    && gr.forcedRelief !== "balconies" && !dropEndpoints.has(gr.index) && !skybridgeOver.has(gr.index));
  if (viaductHost && viaductHost.shape !== "natural" && viaductHost.shape !== "crypt" && viaductHost.shape !== "colonnade") {
    viaductHost.shape = viaductHost.crypt ? "crypt" : "natural";
  }

  // Pick 2 rooms with a free E/W side for secret cracked-wall alcoves (skip Room 1, which is the stacked chamber).
  const secretRooms = new Set<number>();
  for (let pass = 0; pass < 2 && secretRooms.size < 2; pass++) {
    for (let i = 2; i < graph.rooms.length - 1 && secretRooms.size < 2; i++) {
      if (secretRooms.has(i) || graph.rooms[i].objective === "wardstone" || i === shaftIdx) continue;
      const dirs = roomDirs[i];
      if (!dirs.has("E") || !dirs.has("W")) {
        if (pass === 1 || (i + (seed >>> 0)) % 2 === 1) secretRooms.add(i);
      }
    }
  }

  // Build local floor geometry for each room according to its RoomShape and doorway necks.
  const makeRoom = (gr: CaveGraph["rooms"][number], index: number) => {
    const dirs = roomDirs[index];
    const springKind = gr.sanctuary
      ? (index === graph.sluiceIndex ? "lake" : "fountain")
      : (gr.role === "side_wing" && gr.reward === "spring" ? "fountain" : "seep");
    const chamberWidth = gr.width + Math.floor(roll() * 2) * CAVE_TILE;
    const chamberDepth = gr.depthSize + Math.floor(roll() * 2) * CAVE_TILE;
    const halfLength = chamberDepth + NECK_LENGTH;
    const halfWidthX = chamberWidth + NECK_LENGTH;

    // Pick a free E/W side for a wardstone pocket or secret alcove if needed.
    const freeEW: (-1 | 1)[] = [];
    if (!dirs.has("E")) freeEW.push(1);
    if (!dirs.has("W")) freeEW.push(-1);
    const preferredSide: -1 | 1 = index % 2 ? (-mirrored as -1 | 1) : (mirrored as -1 | 1);
    const side: -1 | 1 = freeEW.includes(preferredSide) ? preferredSide : (freeEW[0] ?? preferredSide);

    const hasWardPocket = gr.objective === "wardstone" && freeEW.length > 0 && index !== shaftIdx;
    const hasSecret = secretRooms.has(index) && freeEW.length > 0;
    const spurLength = 72 + Math.floor(roll() * 3) * CAVE_TILE;
    const spurY = (Math.floor(roll() * 3) - 1) * CAVE_TILE;
    const pocketX = chamberWidth + spurLength;
    const pocketY = spurY + (roll() < 0.5 ? -1 : 1) * (36 + Math.floor(roll() * 2) * CAVE_TILE);

    const floor = new Map<number, { x: number; y: number }>();
    const carve = (left: number, bottom: number, right: number, top: number) => {
      for (let y = bottom; y < top; y += CAVE_TILE) {
        for (let x = left; x < right; x += CAVE_TILE) floor.set(caveTileKey(x, y), { x, y });
      }
    };
    const carveSide = (left: number, bottom: number, right: number, top: number, s: -1 | 1 = side) => {
      if (s > 0) carve(left, bottom, right, top);
      else carve(-right, bottom, -left, top);
    };

    const crypt = gr.crypt;
    // Room 1 is the full two-story stacked chamber: keep its outer hull clean so its 6×6 atrium & stairs connect seamlessly.
    // Skybridge hosts cannot be "ring" (ring punches out the central floor and disables sunken contour-crater relief).
    const shape: RoomShape = index === 1 ? "crypt"
      : (skybridgeOver.has(index) && gr.shape === "ring") ? (crypt ? "crypt" : "natural")
      : gr.shape;
    const wobble = (y: number, wall: number) => {
      const phase = hash2(index, wall, seed ^ 0x6f726761) * Math.PI * 2;
      const wave = 1.25 * Math.sin(y / 47 + phase) + 0.85 * Math.sin(y / 19 + phase * 2.3) + 0.35;
      return Math.max(-1, Math.min(2, Math.round(wave))) * CAVE_TILE;
    };

    // Carve main chamber body based on RoomShape
    for (let y = -chamberDepth; y < chamberDepth; y += CAVE_TILE) {
      const edge = Math.abs(y + CAVE_TILE / 2) / chamberDepth;
      if (shape === "crypt" || shape === "colonnade" || crypt) {
        const inset = edge > 0.92 ? CAVE_TILE : 0;
        carve(-chamberWidth + inset, y, chamberWidth - inset, y + CAVE_TILE);
      } else if (shape === "fan") {
        // Narrower at the south entry, flaring wide to the north
        const t = (y + chamberDepth) / (2 * chamberDepth);
        const fanHalf = Math.max(2 * NECK_HALF_WIDTH, Math.floor((chamberWidth * (0.58 + 0.42 * t)) / CAVE_TILE) * CAVE_TILE);
        carve(-fanHalf, y, fanHalf, y + CAVE_TILE);
      } else {
        const round = chamberWidth * (1 - Math.pow(1 - Math.min(1, edge) ** 4, 0.25));
        const wander = edge < 0.7 ? 1 : 0;
        const halfAt = (wall: number) => Math.max(2 * NECK_HALF_WIDTH,
          Math.floor((chamberWidth - round - wander * wobble(y, wall)) / CAVE_TILE) * CAVE_TILE);
        carve(-halfAt(-1), y, halfAt(1), y + CAVE_TILE);
      }
    }

    // Ring / Donut shape: punch out a central solid rock island!
    if (shape === "ring" && chamberWidth >= 144 && chamberDepth >= 144) {
      for (let y = -36; y < 36; y += CAVE_TILE) {
        for (let x = -36; x < 36; x += CAVE_TILE) {
          floor.delete(caveTileKey(x, y));
        }
      }
    }

    // L-Hall shape: carve away one far corner quadrant that doesn't hold a doorway neck!
    if (shape === "l_hall" && chamberWidth >= 144 && chamberDepth >= 144) {
      const candidates: [number, number][] = [
        ...(dirs.has("E") || dirs.has("N") ? [] : [[1, 1] as [number, number]]),
        ...(dirs.has("W") || dirs.has("N") ? [] : [[-1, 1] as [number, number]]),
        ...(dirs.has("E") || dirs.has("S") ? [] : [[1, -1] as [number, number]]),
        ...(dirs.has("W") || dirs.has("S") ? [] : [[-1, -1] as [number, number]]),
      ];
      if (candidates.length > 0) {
        const [qx, qy] = candidates[Math.floor(roll() * candidates.length)];
        for (const [k, cell] of [...floor]) {
          if ((cell.x + 6) * qx > 36 && (cell.y + 6) * qy > 24) floor.delete(k);
        }
      }
    }

    // Carve directional necks ONLY where graph edges connect!
    // Reach inward to ±48 (clear of the ring island at ±36) so fan/L-hall walls always connect cleanly.
    const neckIn = shape === "ring" ? 36 : 24;
    if (dirs.has("S")) carve(-NECK_HALF_WIDTH, -halfLength, NECK_HALF_WIDTH, -neckIn);
    if (dirs.has("N")) carve(-NECK_HALF_WIDTH, neckIn, NECK_HALF_WIDTH, halfLength);
    if (dirs.has("E")) carve(neckIn, -NECK_HALF_WIDTH, halfWidthX, NECK_HALF_WIDTH);
    if (dirs.has("W")) carve(-halfWidthX, -NECK_HALF_WIDTH, -neckIn, NECK_HALF_WIDTH);

    const chamber = new Set(floor.keys());
    const isRuinRoom = crypt && gr.role !== "side_wing" && (index % 2 === 0 || gr.role === "sanctum");
    const plaza = isRuinRoom && shape !== "ring" ? { x: -side * 72, y: -84 } : null;

    const interior = (x: number, y: number) => {
      if (plaza && x + 6 > plaza.x - 78 && x + 6 < plaza.x + 78 && y + 6 > plaza.y - 30 && y + 6 < plaza.y + 102) return false;
      // Keep doorway mouths clear
      if (dirs.has("N") && Math.abs(x + 6) < 42 && y + 6 > chamberDepth - 54) return false;
      if (dirs.has("S") && Math.abs(x + 6) < 42 && y + 6 < -chamberDepth + 54) return false;
      if (dirs.has("E") && Math.abs(y + 6) < 42 && x + 6 > chamberWidth - 54) return false;
      if (dirs.has("W") && Math.abs(y + 6) < 42 && x + 6 < -chamberWidth + 54) return false;
      const center = caveTileKey(x, y);
      for (let row = center - 2 * KEY_SPAN; row <= center + 2 * KEY_SPAN; row += KEY_SPAN) {
        for (let key = row - 2; key <= row + 2; key++) if (!chamber.has(key)) return false;
      }
      return true;
    };

    const kind = kinds[index];
    const reliefKind = shape === "ring" || index === shaftIdx ? null : (kind ?? (gr.role === "sanctum" ? "sanctum" : null));
    const relief = reliefKind
      ? chamberRelief(reliefKind, chamberWidth, chamberDepth, reliefRoll, floor, KEY_SPAN, interior)
      : new Map<string, number>();

    // Optional wardstone raised pocket (at most 1 room per cave!)
    let pocket: { x: number; y: number } | null = null;
    if (hasWardPocket) {
      // Reach deep enough into the hall to connect cleanly even on pinched/L/fan walls
      carveSide(Math.min(chamberWidth - 48, 48), spurY - 12, pocketX + 12, spurY + 12, side);
      carveSide(pocketX - 12, Math.min(spurY, pocketY) - 12, pocketX + 12, Math.max(spurY, pocketY) + 12, side);
      carveSide(pocketX - 24, pocketY - 24, pocketX + 36, pocketY + 24, side);
      pocket = { x: pocketX * side, y: pocketY };
    }

    // Secret cracked-wall alcove on a free E/W wall
    const secrets: { x: number; y: number; direction: number; hits: number }[] = [];
    const secretSide: -1 | 1 = hasWardPocket ? (freeEW.find(s => s !== side) ?? side) : side;
    if (hasSecret && (!hasWardPocket || freeEW.length > 1)) {
      const sy = 0;
      carveSide(Math.min(chamberWidth - 36, 48), sy - 12, chamberWidth + 48, sy + 12, secretSide);
      carveSide(chamberWidth + 36, sy - 36, chamberWidth + 96, sy + 36, secretSide);
      secrets.push({ x: (chamberWidth + 18) * secretSide, y: sy, direction: secretSide, hits: 2 });
    }

    // Pillars tailored to RoomShape
    const pillar = (x: number, y: number, radius: number) => ({ x: x * mirrored, y, radius });
    let pillars: { x: number; y: number; radius: number }[];
    if (shape === "colonnade") {
      pillars = [
        pillar(-54, -48, 10), pillar(54, -48, 10),
        pillar(-54, 48, 10), pillar(54, 48, 10),
      ];
    } else if (shape === "ring" || index === shaftIdx) {
      pillars = [];
    } else if (index === 0) {
      pillars = [pillar(-38, 2, 10)];
    } else if (gr.role === "side_wing") {
      pillars = [pillar(-42, 0, 10)];
    } else {
      pillars = [pillar(-60, 12, 12), pillar(60, -12, 12)];
    }

    const levelAt = (x: number, y: number) => relief.get(`${Math.floor(x / CAVE_TILE) * CAVE_TILE},${Math.floor(y / CAVE_TILE) * CAVE_TILE}`) ?? 0;
    const standing = pillars.filter(({ x, y, radius }) => {
      for (let dy = -radius - 12; dy <= radius + 12; dy += CAVE_TILE / 2) {
        for (let dx = -radius - 12; dx <= radius + 12; dx += CAVE_TILE / 2) {
          if (!floor.has(caveTileKey(x + dx, y + dy)) || levelAt(x + dx, y + dy) !== 0) return false;
        }
      }
      return true;
    });

    const settle = (pot: { x: number; y: number }) => {
      const onFloor = (x: number, y: number) => [-6, 6].every(dx => [-6, 6].every(dy => floor.has(caveTileKey(x + dx, y + dy))));
      for (let step = 0; step < 12; step++) {
        const x = pot.x * (1 - step / 12), y = pot.y * (1 - step / 24);
        if (onFloor(x, y)) return { x: Math.round(x), y: Math.round(y) };
      }
      return pot;
    };

    const rawPots: { x: number; y: number; healing: number }[] = [
      { x: -chamberWidth + 48, y: -chamberDepth + 30, healing: 0 },
      { x: chamberWidth - 48, y: chamberDepth - 30, healing: gr.role === "side_wing" ? 16 : 0 },
    ];
    if (gr.role === "side_wing" && gr.reward === "cache") {
      rawPots.push(
        { x: -54, y: 42, healing: 20 },
        { x: 54, y: 42, healing: 20 },
        { x: 0, y: -54, healing: 12 },
      );
    }
    if (pocket) {
      rawPots.push(
        { x: (pocketX + 24) * side, y: pocketY - 16, healing: 8 },
        { x: (pocketX - 16) * side, y: pocketY - 16, healing: 0 },
      );
    }
    const onFloor = (x: number, y: number) => [-6, 6].every(dx => [-6, 6].every(dy => floor.has(caveTileKey(x + dx, y + dy))));
    // A shaft keeps its pots on its floor, clear of the ledge.
    const potScale = index === shaftIdx ? 0.55 : 1;
    const pots = rawPots.map(pot => ({ ...settle({ x: pot.x * potScale, y: pot.y * potScale }), healing: pot.healing, broken: false }))
      .filter(pot => onFloor(pot.x, pot.y));
    for (const sec of secrets) {
      pots.push({ x: sec.x + sec.direction * 48, y: sec.y, healing: 32, broken: false });
    }

    const decor = [
      ...(dirs.has("S") ? [{ x: -12, y: -chamberDepth - 18 }] : []),
      ...(dirs.has("N") && gr.role !== "sanctum" ? [{ x: 12, y: chamberDepth + 18 }] : []),
      // Braziers against the side walls would stand on a shaft's narrow ledge.
      ...(index === shaftIdx ? [] : [{ x: -chamberWidth + 14, y: -10 }, { x: chamberWidth - 14, y: 10 }]),
      ...(pocket ? [{ x: (pocketX + 24) * side, y: pocketY + 14 }] : []),
    ].filter(({ x, y }) => [-9, 9].every(dx => [-9, 9].every(dy => floor.has(caveTileKey(x + dx, y + dy)))));

    // Shallow wet ground
    const water = index === shaftIdx ? [] : [...floor.values()].filter(({ x, y }) => {
      const bank = 45 + Math.round(14 * Math.sin(y * 0.072 + seed + Math.sign(x) * 1.7));
      const sideDistance = Math.abs(x) - (chamberWidth - bank);
      return sideDistance > 0 && Math.abs(y) < chamberDepth - 24
        && Math.sin(x * 0.045 + seed) + Math.cos(y * 0.035 - seed) > 0.35
        && Math.hypot(x, y) > 65;
    });
    const plants = water.filter(({ x, y }) => hash2(x, y, seed + index) < 0.28 &&
      floor.has(caveTileKey(x + CAVE_TILE, y + CAVE_TILE)));
    const lake = new Set<number>();
    if (springKind === "lake") {
      for (const cell of floor.values()) {
        const dx = cell.x + CAVE_TILE / 2, dy = cell.y + CAVE_TILE / 2;
        const radius = (dx / 54) ** 2 + (dy / 42) ** 2;
        if (radius >= 1 + Math.sin(dx * 0.14 + seed) * 0.18) continue;
        water.push(cell);
        lake.add(caveTileKey(cell.x, cell.y));
        if (radius > 0.42 && hash2(cell.x, cell.y, seed + index) < 0.4) plants.push(cell);
      }
    }

    const halfWidth = Math.max(halfWidthX, hasWardPocket ? pocketX + 48 : 0, hasSecret ? chamberWidth + 108 : 0);
    return {
      chamberWidth, chamberDepth, halfWidthX,
      kind, shape, relief, springKind, lake, secrets,
      stairStart: chamberWidth + 12, stairSide: side,
      water, plants, decor, halfWidth, halfLength, floor,
      pillars: standing, pots, plaza,
      pocket: pocket ?? { x: 0, y: 0 },
      hasWardPocket,
      dirs,
    };
  };
  const rooms: ReturnType<typeof makeRoom>[] = [];
  for (const [index, room] of graph.rooms.entries()) {
    yield;
    rooms.push(makeRoom(room, index));
  }

  // ------------------------------------------------------------------ 2D placement
  const floor = new Map<number, { x: number; y: number; z: number; base: number }>();
  const mainPassage = new Set<number>();
  const tunnelTiles = new Set<number>();
  const overpassTiles = new Set<number>();
  const decks = new Map<number, { x: number; y: number; z: number; base: number }>();
  const lamps: CaveLamp[] = [];
  const wings: { x: number; y: number; z: number }[] = [];
  const sideZones: CaveSideZone[] = [];

  // Place each room on the 2D macro grid with slight organic jitter (snapped to CAVE_TILE).
  const centers = graph.rooms.map((gr, index) => {
    const jx = index === 0 ? 0 : (Math.floor(roll() * 5) - 2) * CAVE_TILE;
    const jy = index === 0 ? 0 : (Math.floor(roll() * 5) - 2) * CAVE_TILE;
    // Below the shaft, everything sits a shaft's drop deeper; the shaft's own level is its floor.
    return {
      x: gr.gx * CELL_SPACING + jx,
      y: gr.gy * CELL_SPACING + jy,
      level: caveLevel(gr.depth) - (shaftBelow.has(index) || index === shaftIdx ? shaftDrop : 0),
    };
  });
  const shaftTop = shaftPlan ? caveLevel(shaftDepth) : 0;
  const shaftRing = new Set<number>();

  /**
   * A shaft tile's height and wall base, from room-local tile coordinates. Doorway necks sit at the rim on the
   * ways in and at the floor on the way out. The ring ledge is level at the way in, ramps down in 3-unit treads
   * round the walls, lands level at the way out, and stays at the rim as a balcony the rest of the way round.
   * Ledge walls are based at the rim, so the shaft's walls stand their full height above the floor.
   */
  const shaftCell = (room: (typeof rooms)[number], tx: number, ty: number): { z: number; base: number; ring: boolean } => {
    const plan = shaftPlan!;
    const floorZ = shaftTop - shaftDrop;
    const cx = tx + CAVE_TILE / 2, cy = ty + CAVE_TILE / 2;
    if (Math.abs(cx) >= room.chamberWidth || Math.abs(cy) >= room.chamberDepth) {
      const dir: CardinalDir = Math.abs(cy) >= room.chamberDepth ? (cy > 0 ? "N" : "S") : (cx > 0 ? "E" : "W");
      const z = plan.entries.has(dir) ? shaftTop : floorZ;
      return { z, base: z, ring: false };
    }
    // Test the square's outer bounds once. Inside them only holes in the
    // packed floor map can put this tile on the ring.
    const pad = SHAFT_RING * CAVE_TILE;
    let ring = Math.abs(cx) + pad >= room.chamberWidth || Math.abs(cy) + pad >= room.chamberDepth;
    const center = caveTileKey(tx, ty);
    for (let dy = -SHAFT_RING; dy <= SHAFT_RING && !ring; dy++) {
      const row = center + dy * KEY_SPAN;
      for (let key = row - SHAFT_RING; key <= row + SHAFT_RING; key++) {
        if (!room.floor.has(key)) { ring = true; break; }
      }
    }
    if (!ring) return { z: floorZ, base: floorZ, ring: false };
    const u = wrapAngle((Math.atan2(cy, cx) - plan.start) * plan.turn);
    const rampFrom = SHAFT_LANDING, rampTo = plan.arc - SHAFT_LANDING;
    let z = shaftTop;
    if (u >= rampTo && u <= plan.arc + SHAFT_LANDING) z = floorZ;
    else if (u > rampFrom && u < rampTo) z = shaftTop - Math.round(shaftDrop * (u - rampFrom) / (rampTo - rampFrom) / 3) * 3;
    return { z, base: shaftTop, ring: true };
  };

  // Stamp every room's floor into the global tile map.
  const placeRoom = (gr: CaveGraph["rooms"][number], index: number) => {
    const room = rooms[index];
    const { x, y: origin, level } = centers[index];
    for (const tile of room.floor.values()) {
      const px = tile.x + x, py = tile.y + origin;
      if (index === shaftIdx) {
        const cell = shaftCell(room, tile.x, tile.y);
        floor.set(caveTileKey(px, py), { x: px, y: py, z: cell.z, base: cell.base });
        if (cell.ring) shaftRing.add(caveTileKey(px, py));
        continue;
      }
      const localKey = caveTileKey(tile.x, tile.y);
      const inLake = room.lake.has(localKey);
      const shore = !inLake && touchesTile(room.lake, localKey);
      const raised = room.relief.get(`${tile.x},${tile.y}`);
      const stairZ = room.hasWardPocket ? caveHeight(room, tile.x + CAVE_TILE / 2) : 0;
      floor.set(caveTileKey(px, py), {
        x: px, y: py,
        z: level + (inLake ? -8 : shore ? -3 : raised ?? stairZ),
        base: level,
      });
    }
    const gateY = origin + room.halfLength;
    return {
      x, origin, gateY,
      passage: [] as { x: number; y: number }[],
      level,
      /** A shaft's rim, above its `level` (its floor): the region spans both stories. */
      top: index === shaftIdx ? shaftTop : undefined as number | undefined,
      name: roomNames[index],
      width: room.chamberWidth,
      depth: room.chamberDepth,
      sanctuary: gr.sanctuary,
      crypt: gr.crypt,
      role: gr.role as RoomRole,
      shape: gr.shape as RoomShape,
      optional: gr.optional,
      objective: gr.objective as RoomObjective,
      reward: gr.reward as SideWingReward | undefined,
      keyId: gr.keyId,
      overlooks: gr.overlooks,
      kind: room.kind,
      pack: Math.floor(roll() * 3),
    };
  };
  const regions: ReturnType<typeof placeRoom>[] = [];
  for (const [index, room] of graph.rooms.entries()) {
    yield;
    regions.push(placeRoom(room, index));
  }

  // ------------------------------------------------------------------ directional passages
  const edgeTiles: { edge: GraphEdge; tiles: Set<number>; passage: { x: number; y: number }[]; axis: "ns" | "ew" }[] = [];
  const drops: CaveDrop[] = [];
  const skybridges: CaveSkybridge[] = [];
  const stairBands: { index: number; tiles: Set<number>; passage: { x: number; y: number }[] }[] = [];
  const galleryLinks: ({ x: number; start: { x: number; y: number }; end: { x: number; y: number } } | null)[] = regions.map(() => null);
  const tunnels: ({ x: number; index: number; start: { x: number; y: number }; end: { x: number; y: number }; tiles: number[] } | null)[] = regions.map(() => null);
  const overpasses: ({ x: number; index: number; start: { x: number; y: number }; end: { x: number; y: number }; bridgeY: number; top: number; tiles: number[] } | null)[] = regions.map(() => null);

  const stampPassageTile = (x: number, y: number, z: number, targetSet: Set<number>, isShortcut: boolean) => {
    const key = caveTileKey(x, y);
    if (!floor.has(key)) {
      floor.set(key, { x, y, z, base: z });
    }
    targetSet.add(key);
    if (isShortcut) tunnelTiles.add(key);
    else mainPassage.add(key);
  };

  /** The level a room's doorway toward `other` opens at: a shaft is entered at its rim and left from its floor. */
  const portLevel = (index: number, other: number) =>
    index === shaftIdx && !shaftBelow.has(other) ? shaftTop : regions[index].level;

  for (const edge of graph.edges) {
    yield;
    const a = regions[edge.from], b = regions[edge.to];
    const aRoom = rooms[edge.from], bRoom = rooms[edge.to];
    const aLevel = portLevel(edge.from, edge.to), bLevel = portLevel(edge.to, edge.from);
    const ga = graph.rooms[edge.from], gb = graph.rooms[edge.to];
    const tiles = new Set<number>();
    const pts: { x: number; y: number }[] = [];
    const tint = edge.shortcut ? "violet" as const : undefined;

    // True Figure-8 Skybridge Crossing: spans orthogonally OVER `edge.over` at `bridgeZ >= over.level + 27`
    // in `decks`, with zero stairs connecting the skybridge to `over`'s lower contour-crater floor.
    // ~50% of skybridges cut straight across the center ("span"); the other ~50% detour along the canyon
    // rim wall ("catwalk"), leaving the concentric contour-line crater & crystal pool unobstructed from above.
    if (edge.kind === "skybridge" && edge.over !== undefined) {
      const overRegion = regions[edge.over];
      const overRoom = rooms[edge.over];
      const bridgeZ = Math.round(Math.max(aLevel, bLevel, overRegion.level + 27) / 3) * 3;
      const isCatwalk = hash2(edge.from, edge.to, seed ^ 0x63617477) < 0.5;
      const catSide = hash2(edge.to, edge.from, seed ^ 0x73696465) < 0.5 ? 1 : -1;
      const style = isCatwalk ? "catwalk" as const : "span" as const;
      const bridgeTiles: number[] = [];
      const stampHigh = (x: number, y: number, z: number) => {
        const k = caveTileKey(x, y);
        const existing = floor.get(k);
        if (existing && z - existing.z >= 12) {
          decks.set(k, { x, y, z, base: z });
        } else if (!existing) {
          floor.set(k, { x, y, z, base: z });
        }
        overpassTiles.add(k);
        tiles.add(k);
        bridgeTiles.push(k);
      };
      if (edge.dir === "E" || edge.dir === "W") {
        const west = edge.dir === "E" ? a : b;
        const east = edge.dir === "E" ? b : a;
        const westRoom = edge.dir === "E" ? aRoom : bRoom;
        const eastRoom = edge.dir === "E" ? bRoom : aRoom;
        const westLevel = edge.dir === "E" ? aLevel : bLevel;
        const eastLevel = edge.dir === "E" ? bLevel : aLevel;
        const xStart = west.x + westRoom.halfWidthX;
        const xEnd = east.x - eastRoom.halfWidthX;
        const cLeft = overRegion.x - overRoom.chamberWidth;
        const cRight = overRegion.x + overRoom.chamberWidth;
        const yMid = Math.round(overRegion.origin / CAVE_TILE) * CAVE_TILE;
        // West approach: ramp westLevel -> bridgeZ and steer west.origin -> yMid
        const wCols = Math.max(2, Math.round((cLeft - xStart) / CAVE_TILE));
        let wy = west.origin;
        for (let col = 0; col < wCols; col++) {
          const x = xStart + col * CAVE_TILE;
          const before = wy;
          if (col === wCols - 1) wy = yMid;
          else if (col > 0 && wy !== yMid) wy += Math.sign(yMid - wy) * CAVE_TILE;
          const t = Math.min(1, col / Math.max(1, wCols - 2));
          const z = westLevel + Math.round((bridgeZ - westLevel) * t / 3) * 3;
          for (let ly = Math.min(before, wy) - CAVE_TILE; ly < Math.max(before, wy) + 2 * CAVE_TILE; ly += CAVE_TILE) {
            stampHigh(x, ly, z);
          }
          if (col % 6 === 2) lamps.push({ x: x + 6, y: Math.max(before, wy) + 2 * CAVE_TILE - 2, z: z + 15 });
        }
        // Skybridge deck across `overRegion` at `bridgeZ` (center span or perimeter rim catwalk)
        let midY = yMid;
        if (isCatwalk) {
          const catOffset = Math.max(4 * CAVE_TILE, overRoom.chamberDepth - 3 * CAVE_TILE);
          const yEdge = Math.round((overRegion.origin + catSide * catOffset) / CAVE_TILE) * CAVE_TILE;
          midY = yEdge;
          const yMin = Math.min(yMid, yEdge) - CAVE_TILE;
          const yMax = Math.max(yMid, yEdge) + CAVE_TILE;
          // West perimeter turn: yMid -> yEdge along inner West rim
          for (let y = yMin; y <= yMax; y += CAVE_TILE) {
            for (const dx of [0, CAVE_TILE, 2 * CAVE_TILE]) stampHigh(cLeft + dx, y, bridgeZ);
          }
          // North/South canyon-rim catwalk run
          for (let x = cLeft; x < cRight; x += CAVE_TILE) {
            for (const dy of [-CAVE_TILE, 0, CAVE_TILE]) stampHigh(x, yEdge + dy, bridgeZ);
            if (Math.round((x - cLeft) / CAVE_TILE) % 7 === 3) {
              lamps.push({ x: x + 6, y: yEdge + catSide * (CAVE_TILE + 4), z: bridgeZ + 14 });
            }
          }
          // East perimeter turn: yEdge -> yMid along inner East rim
          for (let y = yMin; y <= yMax; y += CAVE_TILE) {
            for (const dx of [-3 * CAVE_TILE, -2 * CAVE_TILE, -CAVE_TILE]) stampHigh(cRight + dx, y, bridgeZ);
          }
        } else {
          for (let x = cLeft; x < cRight; x += CAVE_TILE) {
            for (const dy of [-CAVE_TILE, 0, CAVE_TILE]) {
              stampHigh(x, yMid + dy, bridgeZ);
            }
            if (Math.round((x - cLeft) / CAVE_TILE) % 7 === 3) {
              lamps.push({ x: x + 6, y: yMid + 2 * CAVE_TILE - 2, z: bridgeZ + 14 });
            }
          }
        }
        // East departure: ramp bridgeZ -> eastLevel and steer yMid -> east.origin
        const eCols = Math.max(2, Math.round((xEnd - cRight) / CAVE_TILE));
        let ey = yMid;
        for (let col = 0; col <= eCols; col++) {
          const x = cRight + col * CAVE_TILE;
          const before = ey;
          if (col === eCols) ey = east.origin;
          else if (col > 0 && ey !== east.origin) ey += Math.sign(east.origin - ey) * CAVE_TILE;
          const t = Math.min(1, col / Math.max(1, eCols - 1));
          const z = bridgeZ + Math.round((eastLevel - bridgeZ) * t / 3) * 3;
          for (let ly = Math.min(before, ey) - CAVE_TILE; ly < Math.max(before, ey) + 2 * CAVE_TILE; ly += CAVE_TILE) {
            stampHigh(x, ly, z);
          }
          if (col % 6 === 2) lamps.push({ x: x + 6, y: Math.max(before, ey) + 2 * CAVE_TILE - 2, z: z + 15 });
        }
        overRoom.pillars.length = 0;
        skybridges.push({
          fromRegion: edge.from, toRegion: edge.to, overRegion: edge.over,
          axis: "ew", style, bridgeZ, x: overRegion.x, y: midY + CAVE_TILE / 2, tiles: bridgeTiles,
        });
      } else {
        const south = edge.dir === "N" ? a : b;
        const north = edge.dir === "N" ? b : a;
        const southRoom = edge.dir === "N" ? aRoom : bRoom;
        const northRoom = edge.dir === "N" ? bRoom : aRoom;
        const southLevel = edge.dir === "N" ? aLevel : bLevel;
        const northLevel = edge.dir === "N" ? bLevel : aLevel;
        const yStart = south.origin + southRoom.halfLength;
        const yEnd = north.origin - northRoom.halfLength;
        const cBot = overRegion.origin - overRoom.chamberDepth;
        const cTop = overRegion.origin + overRoom.chamberDepth;
        const xMid = Math.round(overRegion.x / CAVE_TILE) * CAVE_TILE;
        const sRows = Math.max(2, Math.round((cBot - yStart) / CAVE_TILE));
        let sx = south.x;
        for (let row = 0; row < sRows; row++) {
          const y = yStart + row * CAVE_TILE;
          const before = sx;
          if (row === sRows - 1) sx = xMid;
          else if (row > 0 && sx !== xMid) sx += Math.sign(xMid - sx) * CAVE_TILE;
          const t = Math.min(1, row / Math.max(1, sRows - 2));
          const z = southLevel + Math.round((bridgeZ - southLevel) * t / 3) * 3;
          for (let lx = Math.min(before, sx) - CAVE_TILE; lx < Math.max(before, sx) + 2 * CAVE_TILE; lx += CAVE_TILE) {
            stampHigh(lx, y, z);
          }
          if (row % 6 === 2) lamps.push({ x: Math.max(before, sx) + 2 * CAVE_TILE - 2, y: y + 6, z: z + 15 });
        }
        let midX = xMid;
        if (isCatwalk) {
          const catOffset = Math.max(4 * CAVE_TILE, overRoom.chamberWidth - 3 * CAVE_TILE);
          const xEdge = Math.round((overRegion.x + catSide * catOffset) / CAVE_TILE) * CAVE_TILE;
          midX = xEdge;
          const xMin = Math.min(xMid, xEdge) - CAVE_TILE;
          const xMax = Math.max(xMid, xEdge) + CAVE_TILE;
          // South perimeter turn: xMid -> xEdge along inner South rim
          for (let x = xMin; x <= xMax; x += CAVE_TILE) {
            for (const dy of [0, CAVE_TILE, 2 * CAVE_TILE]) stampHigh(x, cBot + dy, bridgeZ);
          }
          // East/West canyon-rim catwalk run
          for (let y = cBot; y < cTop; y += CAVE_TILE) {
            for (const dx of [-CAVE_TILE, 0, CAVE_TILE]) stampHigh(xEdge + dx, y, bridgeZ);
            if (Math.round((y - cBot) / CAVE_TILE) % 7 === 3) {
              lamps.push({ x: xEdge + catSide * (CAVE_TILE + 4), y: y + 6, z: bridgeZ + 14 });
            }
          }
          // North perimeter turn: xEdge -> xMid along inner North rim
          for (let x = xMin; x <= xMax; x += CAVE_TILE) {
            for (const dy of [-3 * CAVE_TILE, -2 * CAVE_TILE, -CAVE_TILE]) stampHigh(x, cTop + dy, bridgeZ);
          }
        } else {
          for (let y = cBot; y < cTop; y += CAVE_TILE) {
            for (const dx of [-CAVE_TILE, 0, CAVE_TILE]) {
              stampHigh(xMid + dx, y, bridgeZ);
            }
            if (Math.round((y - cBot) / CAVE_TILE) % 7 === 3) {
              lamps.push({ x: xMid + 2 * CAVE_TILE - 2, y: y + 6, z: bridgeZ + 14 });
            }
          }
        }
        const nRows = Math.max(2, Math.round((yEnd - cTop) / CAVE_TILE));
        let nx = xMid;
        for (let row = 0; row <= nRows; row++) {
          const y = cTop + row * CAVE_TILE;
          const before = nx;
          if (row === nRows) nx = north.x;
          else if (row > 0 && nx !== north.x) nx += Math.sign(north.x - nx) * CAVE_TILE;
          const t = Math.min(1, row / Math.max(1, nRows - 1));
          const z = bridgeZ + Math.round((northLevel - bridgeZ) * t / 3) * 3;
          for (let lx = Math.min(before, nx) - CAVE_TILE; lx < Math.max(before, nx) + 2 * CAVE_TILE; lx += CAVE_TILE) {
            stampHigh(lx, y, z);
          }
          if (row % 6 === 2) lamps.push({ x: Math.max(before, nx) + 2 * CAVE_TILE - 2, y: y + 6, z: z + 15 });
        }
        overRoom.pillars.length = 0;
        skybridges.push({
          fromRegion: edge.from, toRegion: edge.to, overRegion: edge.over,
          axis: "ns", style, bridgeZ, x: midX + CAVE_TILE / 2, y: overRegion.origin, tiles: bridgeTiles,
        });
      }
      continue;
    }

    const dgx = gb.gx - ga.gx, dgy = gb.gy - ga.gy;
    const isCardinalAdjacent = Math.abs(dgx) + Math.abs(dgy) === 1;

    // One-way overlook drop gallery (Option A): straight 4-tile-wide gallery with a sheer cliff seam
    // where `a` (higher balcony) drops into `b` (lower locked room). Symmetric cliff lips block both
    // stepping off accidentally and climbing back up; the player uses a scripted "Drop down" hop.
    const dropDz = aLevel - bLevel;
    if ((edge.oneWay || edge.kind === "drop") && isCardinalAdjacent && dropDz > CAVE_STEP && dropDz <= SHAFT_DROP) {
      const half = NECK_HALF_WIDTH;
      if (edge.dir === "N" || edge.dir === "S") {
        const s = edge.dir === "N" ? 1 : -1;
        const yStart = a.origin + s * aRoom.halfLength;
        const yEnd = b.origin - s * bRoom.halfLength;
        const dist = Math.max(2, Math.round(Math.abs(yEnd - yStart) / CAVE_TILE));
        const mid = Math.max(1, Math.floor(dist / 2));
        const xAlign = a.x;
        for (let step = 0; step <= dist; step++) {
          const y = yStart + s * step * CAVE_TILE;
          const isHigh = step < mid;
          const z = isHigh ? aLevel : bLevel;
          const cx = isHigh ? xAlign : b.x;
          for (let lx = cx - half; lx < cx + half; lx += CAVE_TILE) {
            stampPassageTile(lx, y, z, tiles, false);
          }
          // Keep the seam aligned if rooms have slight X jitter
          if (step === mid && b.x !== xAlign) {
            for (let lx = Math.min(xAlign, b.x) - half; lx < Math.max(xAlign, b.x) + half; lx += CAVE_TILE) {
              stampPassageTile(lx, y, bLevel, tiles, false);
            }
          }
        }
        const lipYTile = yStart + s * (mid - 1) * CAVE_TILE;
        const landYTile = yStart + s * mid * CAVE_TILE;
        // Guarantee a full 3×3 flat landing patch on the lower side of the cliff seam.
        for (const step of [0, 1, 2]) {
          for (const dx of [-CAVE_TILE, 0, CAVE_TILE]) {
            const px = xAlign + dx, py = landYTile + s * step * CAVE_TILE;
            const k = caveTileKey(px, py);
            floor.set(k, { x: px, y: py, z: bLevel, base: bLevel });
            tiles.add(k);
            mainPassage.add(k);
          }
        }
        const lipX = xAlign + CAVE_TILE / 2, lipY = lipYTile + CAVE_TILE / 2;
        const landX = xAlign + CAVE_TILE / 2, landY = landYTile + s * CAVE_TILE + CAVE_TILE / 2;
        lamps.push(
          { x: xAlign - half + 2, y: lipY, z: aLevel + 15 },
          { x: xAlign + half - 2, y: lipY, z: aLevel + 15 },
        );
        drops.push({
          fromRegion: edge.from, toRegion: edge.to, dir: edge.dir,
          lipKey: caveTileKey(lipX, lipY), landKey: caveTileKey(landX, landY),
          lipX, lipY, lipZ: aLevel, landX, landY, landZ: bLevel, dz: dropDz,
        });
        edgeTiles.push({ edge, tiles, passage: [{ x: lipX, y: lipY }, { x: landX, y: landY }], axis: "ns" });
      } else {
        const s = edge.dir === "E" ? 1 : -1;
        const xStart = a.x + s * aRoom.halfWidthX;
        const xEnd = b.x - s * bRoom.halfWidthX;
        const dist = Math.max(2, Math.round(Math.abs(xEnd - xStart) / CAVE_TILE));
        const mid = Math.max(1, Math.floor(dist / 2));
        const yAlign = a.origin;
        for (let step = 0; step <= dist; step++) {
          const x = xStart + s * step * CAVE_TILE;
          const isHigh = step < mid;
          const z = isHigh ? aLevel : bLevel;
          const cy = isHigh ? yAlign : b.origin;
          for (let ly = cy - half; ly < cy + half; ly += CAVE_TILE) {
            stampPassageTile(x, ly, z, tiles, false);
          }
          if (step === mid && b.origin !== yAlign) {
            for (let ly = Math.min(yAlign, b.origin) - half; ly < Math.max(yAlign, b.origin) + half; ly += CAVE_TILE) {
              stampPassageTile(x, ly, bLevel, tiles, false);
            }
          }
        }
        const lipXTile = xStart + s * (mid - 1) * CAVE_TILE;
        const landXTile = xStart + s * mid * CAVE_TILE;
        // Guarantee a full 3×3 flat landing patch on the lower side of the cliff seam.
        for (const step of [0, 1, 2]) {
          for (const dy of [-CAVE_TILE, 0, CAVE_TILE]) {
            const px = landXTile + s * step * CAVE_TILE, py = yAlign + dy;
            const k = caveTileKey(px, py);
            floor.set(k, { x: px, y: py, z: bLevel, base: bLevel });
            tiles.add(k);
            mainPassage.add(k);
          }
        }
        const lipX = lipXTile + CAVE_TILE / 2, lipY = yAlign + CAVE_TILE / 2;
        const landX = landXTile + s * CAVE_TILE + CAVE_TILE / 2, landY = yAlign + CAVE_TILE / 2;
        lamps.push(
          { x: lipX, y: yAlign + half - 2, z: aLevel + 15 },
          { x: lipX, y: yAlign - half + 2, z: aLevel + 15 },
        );
        drops.push({
          fromRegion: edge.from, toRegion: edge.to, dir: edge.dir,
          lipKey: caveTileKey(lipX, lipY), landKey: caveTileKey(landX, landY),
          lipX, lipY, lipZ: aLevel, landX, landY, landZ: bLevel, dz: dropDz,
        });
        edgeTiles.push({ edge, tiles, passage: [{ x: lipX, y: lipY }, { x: landX, y: landY }], axis: "ew" });
      }
      continue;
    }

    if (isCardinalAdjacent && (edge.dir === "N" || edge.dir === "S")) {
      // North-South meandering stair passage
      const south = edge.dir === "N" ? a : b;
      const north = edge.dir === "N" ? b : a;
      const southRoom = edge.dir === "N" ? aRoom : bRoom;
      const northRoom = edge.dir === "N" ? bRoom : aRoom;
      const southLevel = edge.dir === "N" ? aLevel : bLevel, northLevel = edge.dir === "N" ? bLevel : aLevel;
      const yStart = south.origin + southRoom.halfLength;
      const yEnd = north.origin - northRoom.halfLength;
      const rows = Math.max(2, Math.round((yEnd - yStart) / CAVE_TILE));
      let walkX = south.x;
      let lastTread = southLevel;
      const wingRow = edge.shortcut ? Math.floor(rows * 0.5) : -1;
      let wingX = walkX;

      pts.push({ x: south.x, y: yStart - 18 });
      for (let row = 0; row < rows; row++) {
        const y = yStart + row * CAVE_TILE;
        const before = walkX;
        if (row > 1 && row < rows - 1) {
          const toward = Math.sign(north.x - walkX);
          const required = Math.abs(north.x - walkX) / CAVE_TILE;
          const free = rows - row - 2;
          const dir = required >= free || roll() < 0.65 ? toward : (roll() < 0.5 ? -1 : 1);
          walkX += dir * CAVE_TILE;
        } else if (row === rows - 1) {
          walkX = north.x;
        }
        if (row === wingRow) wingX = walkX;
        const t = Math.max(0, Math.min(1, (row - 1) / Math.max(1, rows - 3)));
        const z = southLevel + Math.round((northLevel - southLevel) * t / 3) * 3;
        const mouth = row < 3 || row >= rows - 3;
        const stretch = hash2(row, edge.from * 17 + edge.to, seed ^ 0x77696465);
        const cryptStair = !edge.shortcut && (a.crypt || b.crypt);
        const half = edge.shortcut ? 12 : (mouth || z !== lastTread || cryptStair ? 24 : stretch < 0.28 ? 12 : stretch > 0.78 ? 36 : 24);
        for (let lx = Math.min(before, walkX) - half; lx < Math.max(before, walkX) + half; lx += CAVE_TILE) {
          stampPassageTile(lx, y, z, tiles, edge.shortcut);
        }
        if (z !== lastTread || (row % 5 === 2 && !mouth)) {
          const lSide = lamps.length % 2 ? 1 : -1;
          lamps.push({
            x: lSide < 0 ? Math.min(before, walkX) - half + 2 : Math.max(before, walkX) + half - 2,
            y: y + 6, z: z + 15, tint,
          });
          lastTread = z;
        }
        pts.push({ x: walkX, y: y + 6 });
      }
      // Ensure final connection into north mouth
      for (let lx = Math.min(walkX, north.x) - NECK_HALF_WIDTH; lx < Math.max(walkX, north.x) + NECK_HALF_WIDTH; lx += CAVE_TILE) {
        stampPassageTile(lx, yEnd, northLevel, tiles, edge.shortcut);
      }
      pts.push({ x: north.x, y: north.origin - 48 });

      // Carve a mid-tunnel grotto on shortcut tunnels
      if (edge.shortcut && wingRow > 2) {
        const wy = yStart + wingRow * CAVE_TILE;
        const wz = floor.get(caveTileKey(wingX, wy))?.z ?? southLevel;
        for (let gy = wy - 2 * CAVE_TILE; gy <= wy + 2 * CAVE_TILE; gy += CAVE_TILE) {
          for (let gx = wingX - 36; gx < wingX + 36; gx += CAVE_TILE) {
            stampPassageTile(gx, gy, wz, tiles, true);
          }
        }
        wings.push({ x: wingX, y: wy, z: wz });
        lamps.push(
          { x: wingX - 34, y: wy + 6, z: wz + 15, tint: "violet" },
          { x: wingX + 34, y: wy + 6, z: wz + 15, tint: "violet" },
        );
        tunnels[edge.from] = { x: south.x, index: edge.from, start: { x: south.x, y: yStart }, end: { x: north.x, y: yEnd }, tiles: [...tiles] };
      }

      if (!edge.shortcut && a.passage.length === 0) a.passage = pts;
      edgeTiles.push({ edge, tiles, passage: pts, axis: "ns" });
      if (!edge.shortcut && (a.crypt || b.crypt)) {
        stairBands.push({ index: edge.from, tiles, passage: pts });
      }
    } else if (isCardinalAdjacent && (edge.dir === "E" || edge.dir === "W")) {
      // East-West meandering corridor / stair
      const west = edge.dir === "E" ? a : b;
      const east = edge.dir === "E" ? b : a;
      const westRoom = edge.dir === "E" ? aRoom : bRoom;
      const eastRoom = edge.dir === "E" ? bRoom : aRoom;
      const westLevel = edge.dir === "E" ? aLevel : bLevel, eastLevel = edge.dir === "E" ? bLevel : aLevel;
      const xStart = west.x + westRoom.halfWidthX;
      const xEnd = east.x - eastRoom.halfWidthX;
      const cols = Math.max(2, Math.round((xEnd - xStart) / CAVE_TILE));
      let walkY = west.origin;
      let lastTread = westLevel;

      pts.push({ x: xStart - 18, y: west.origin });
      for (let col = 0; col < cols; col++) {
        const x = xStart + col * CAVE_TILE;
        const before = walkY;
        if (col > 1 && col < cols - 1) {
          const toward = Math.sign(east.origin - walkY);
          const required = Math.abs(east.origin - walkY) / CAVE_TILE;
          const free = cols - col - 2;
          const dir = required >= free || roll() < 0.65 ? toward : (roll() < 0.5 ? -1 : 1);
          walkY += dir * CAVE_TILE;
        } else if (col === cols - 1) {
          walkY = east.origin;
        }
        const t = Math.max(0, Math.min(1, (col - 1) / Math.max(1, cols - 3)));
        const z = westLevel + Math.round((eastLevel - westLevel) * t / 3) * 3;
        const mouth = col < 3 || col >= cols - 3;
        const stretch = hash2(col, edge.from * 29 + edge.to, seed ^ 0x65777061);
        const half = edge.shortcut ? 12 : (mouth || z !== lastTread ? 24 : stretch < 0.28 ? 12 : stretch > 0.78 ? 36 : 24);
        for (let ly = Math.min(before, walkY) - half; ly < Math.max(before, walkY) + half; ly += CAVE_TILE) {
          stampPassageTile(x, ly, z, tiles, edge.shortcut);
        }
        if (z !== lastTread || (col % 5 === 2 && !mouth)) {
          // Put lamps on the north wall of E/W corridors so they stay visible and never occlude the player!
          lamps.push({ x: x + 6, y: Math.max(before, walkY) + half - 2, z: z + 15, tint });
          lastTread = z;
        }
        pts.push({ x: x + 6, y: walkY });
      }
      for (let ly = Math.min(walkY, east.origin) - NECK_HALF_WIDTH; ly < Math.max(walkY, east.origin) + NECK_HALF_WIDTH; ly += CAVE_TILE) {
        stampPassageTile(xEnd, ly, eastLevel, tiles, edge.shortcut);
      }
      pts.push({ x: east.x - 48, y: east.origin });

      if (!edge.shortcut && a.passage.length === 0) a.passage = pts;
      edgeTiles.push({ edge, tiles, passage: pts, axis: "ew" });
    } else {
      // Multi-cell / L-shaped flanking tunnel (e.g. braided shortcut): walk N first along `a.x`, then E/W into `b`!
      const startX = a.x;
      const startY = a.origin + aRoom.halfLength;
      const cornerY = b.origin;
      const dirX = Math.sign(b.x - a.x) || 1;
      const endX = b.x - dirX * bRoom.halfWidthX;
      const vSteps = Math.max(1, Math.round(Math.abs(cornerY - startY) / CAVE_TILE));
      const hSteps = Math.max(1, Math.round(Math.abs(endX - startX) / CAVE_TILE));
      const totalSteps = vSteps + hSteps;
      const wingStep = Math.floor(vSteps * 0.55);
      let stepIdx = 0;

      // Vertical leg
      const stepY = Math.sign(cornerY - startY) || 1;
      for (let i = 0; i <= vSteps; i++, stepIdx++) {
        const y = startY + i * stepY * CAVE_TILE;
        const z = aLevel + Math.round((bLevel - aLevel) * (stepIdx / totalSteps) / 3) * 3;
        for (let lx = startX - 12; lx < startX + 12; lx += CAVE_TILE) {
          stampPassageTile(lx, y, z, tiles, edge.shortcut);
        }
        if (i % 5 === 2) lamps.push({ x: startX - 10, y: y + 6, z: z + 14, tint });
        if (edge.shortcut && i === wingStep) {
          for (let gy = y - 2 * CAVE_TILE; gy <= y + 2 * CAVE_TILE; gy += CAVE_TILE) {
            for (let gx = startX - 36; gx < startX + 36; gx += CAVE_TILE) {
              stampPassageTile(gx, gy, z, tiles, true);
            }
          }
          wings.push({ x: startX, y, z });
          lamps.push(
            { x: startX - 34, y: y + 6, z: z + 15, tint: "violet" },
            { x: startX + 34, y: y + 6, z: z + 15, tint: "violet" },
          );
        }
      }
      // Horizontal leg into `b`'s W/E neck
      for (let i = 0; i <= hSteps; i++, stepIdx++) {
        const x = startX + i * dirX * CAVE_TILE;
        const z = aLevel + Math.round((bLevel - aLevel) * (stepIdx / totalSteps) / 3) * 3;
        for (let ly = cornerY - 12; ly < cornerY + 12; ly += CAVE_TILE) {
          stampPassageTile(x, ly, z, tiles, edge.shortcut);
        }
        if (i % 5 === 2) lamps.push({ x: x + 6, y: cornerY + 10, z: z + 14, tint });
      }
      if (edge.shortcut) {
        tunnels[edge.from] = { x: startX, index: edge.from, start: { x: startX, y: startY }, end: { x: endX - dirX * CAVE_TILE, y: cornerY }, tiles: [...tiles] };
      }
      edgeTiles.push({ edge, tiles, passage: pts, axis: "ns" });
    }
  }

  yield;
  // ------------------------------------------------------------------ Open Sunken Chasm & Mezzanine (Chamber 1)
  // Instead of a closed "box under a room", Chamber 1 opens into a true double-volume
  // sunken canyon (~60% open air) 24 units deep:
  //   - Upper Story (`decks` at `upperZ`): perimeter cliff balconies + a central meandering
  //     stone bridge + staggered East/West cross-bridges, creating multiple organic openings.
  //   - Lower Story (`floor` at `lowerZ = upperZ - 24`): sunken mossy riverbed with cascading
  //     waterfalls, glowing crystals, healing pots, and patrolling foes visible from above.
  //   - Two visible, open-air cliffside staircases carved monotonically (3 units/tread,
  //     guaranteed clear landings) hugging the inner West and East canyon walls.
  const undercroftPots: { x: number; y: number; z?: number; healing: number; broken: boolean }[] = [];
  const undercroftCrystals: { x: number; y: number; z: number; scale: number; yaw: number }[] = [];
  const undercroftWater: { x: number; y: number }[] = [];
  const undercroftPlants: { x: number; y: number }[] = [];
  const undercroftFalls: { x: number; y: number; z?: number; width: number }[] = [];
  const skylights: CaveSkylight[] = [];

  /** Carve a guaranteed-walkable, open-air 2-tile-wide monotonic stair (3 units per tread) along X or Y. */
  const carveMonotonicStair = (
    startX: number,
    startY: number,
    dirX: -1 | 0 | 1,
    dirY: -1 | 0 | 1,
    fromZ: number,
    toZ: number,
  ) => {
    const TREAD_STEP = 3;
    const steps = Math.max(1, Math.round(Math.abs(toZ - fromZ) / TREAD_STEP));
    const dz = Math.sign(toZ - fromZ) * TREAD_STEP;
    const perp: [number, number][] = dirX !== 0 ? [[0, 0], [0, CAVE_TILE]] : [[0, 0], [CAVE_TILE, 0]];
    for (let r = 0; r <= steps; r++) {
      const bx0 = startX + r * dirX * CAVE_TILE;
      const by0 = startY + r * dirY * CAVE_TILE;
      const sz = r === steps ? toZ : fromZ + r * dz;
      for (const [px, py] of perp) {
        const sx = bx0 + px, sy = by0 + py;
        const k = caveTileKey(sx, sy);
        decks.delete(k);
        floor.set(k, { x: sx, y: sy, z: sz, base: sz });
      }
    }
    // Clear an open-air exit landing right past the bottom tread so no deck parapet overhangs it.
    for (const [px, py] of perp) {
      const sx = startX + (steps + 1) * dirX * CAVE_TILE + px;
      const sy = startY + (steps + 1) * dirY * CAVE_TILE + py;
      const k = caveTileKey(sx, sy);
      decks.delete(k);
      if (floor.has(k)) floor.set(k, { x: sx, y: sy, z: toZ, base: toZ });
    }
    // Ensure the top mouth connects flush to the upper bridge/terrace at `fromZ`.
    for (const [px, py] of perp) {
      const sx = startX - dirX * CAVE_TILE + px;
      const sy = startY - dirY * CAVE_TILE + py;
      const k = caveTileKey(sx, sy);
      if (!floor.has(k)) floor.set(k, { x: sx, y: sy, z: toZ, base: toZ });
      decks.set(k, { x: sx, y: sy, z: fromZ, base: fromZ });
    }
  };

  {
    const b = regions[1];
    const bRoom = rooms[1];
    const upperZ = b.level;
    const lowerZ = upperZ - 27; // Full 27-unit double-volume headroom so hero/boss heads never clip bridge decks above!
    const bx = Math.round(b.x / CAVE_TILE) * CAVE_TILE;
    const by = Math.round(b.origin / CAVE_TILE) * CAVE_TILE;
    const halfW = bRoom.chamberWidth - 2 * CAVE_TILE;
    const halfD = bRoom.chamberDepth - 2 * CAVE_TILE;

    // 1. Carve the full sunken chasm floor at `lowerZ` all the way to the natural curved walls,
    //    spanned ONLY by organic stone bridges connecting the chamber's real doorway directions
    //    plus a central stone terrace (no boxy 4-sided perimeter frame!).
    const chasmKeys: number[] = [];
    for (const tile of bRoom.floor.values()) {
      const wx = tile.x + b.x, wy = tile.y + b.origin;
      const lx = wx + 6 - bx, ly = wy + 6 - by;
      const k = caveTileKey(wx, wy);
      const inCore = Math.abs(lx) < halfW && Math.abs(ly) < halfD;
      if (!inCore) {
        // Keep doorway necks (and any secret/pocket wall) flush at `upperZ`;
        // let the rest of the outer chamber edge drop organically into the sunken chasm!
        const atDoorNeck = (bRoom.dirs.has("S") && ly <= -halfD && Math.abs(lx) <= 4 * CAVE_TILE)
          || (bRoom.dirs.has("N") && ly >= halfD)
          || (bRoom.dirs.has("W") && lx <= -halfW && Math.abs(ly) <= 4 * CAVE_TILE)
          || (bRoom.dirs.has("E") && lx >= halfW && Math.abs(ly) <= 4 * CAVE_TILE);
        floor.set(k, { x: wx, y: wy, z: atDoorNeck ? upperZ : lowerZ, base: atDoorNeck ? upperZ : lowerZ });
        continue;
      }
      chasmKeys.push(k);
      floor.set(k, { x: wx, y: wy, z: lowerZ, base: lowerZ });

      // Central organic stone platform + meandering causeways radiating only to active doorways!
      const onCenter = Math.hypot(lx, ly) <= 30 + Math.sin(Math.atan2(ly, lx) * 3 + seed) * 5;
      const nsBend = Math.abs(ly) >= halfD - 2 * CAVE_TILE ? 0 : Math.round(Math.sin(ly * 0.032 + seed) * 1.1) * CAVE_TILE;
      const ewBend = Math.abs(lx) >= halfW - 2 * CAVE_TILE ? 0 : Math.round(Math.sin(lx * 0.032 - seed) * 1.0) * CAVE_TILE;
      const onSouthSpan = bRoom.dirs.has("S") && ly <= 12 && Math.abs(lx - nsBend) <= 2 * CAVE_TILE;
      const onNorthSpan = bRoom.dirs.has("N") && ly >= -12 && Math.abs(lx - nsBend) <= 2 * CAVE_TILE;
      const onWestSpan = bRoom.dirs.has("W") && lx <= 12 && Math.abs(ly - ewBend) <= 2 * CAVE_TILE;
      const onEastSpan = bRoom.dirs.has("E") && lx >= -12 && Math.abs(ly - ewBend) <= 2 * CAVE_TILE;

      if (onCenter || onSouthSpan || onNorthSpan || onWestSpan || onEastSpan) {
        decks.set(k, { x: wx, y: wy, z: upperZ, base: upperZ });
      }
    }

    if (chasmKeys.length > 0) {
      // Ensure the central chasm floor is solid even if Chamber 1 rolled a ring footprint.
      for (let ay = by - 5 * CAVE_TILE; ay <= by + 5 * CAVE_TILE; ay += CAVE_TILE) {
        for (let ax = bx - 5 * CAVE_TILE; ax <= bx + 5 * CAVE_TILE; ax += CAVE_TILE) {
          const k = caveTileKey(ax, ay);
          if (!floor.has(k)) floor.set(k, { x: ax, y: ay, z: lowerZ, base: lowerZ });
        }
      }

      // 2. Carve two visible, open-air horizontal cliffside staircases in the SW & NE quadrants
      //    (strictly clear of the E/W and N/S bridge axes so no bridge is ever cut!).
      carveMonotonicStair(bx - 2 * CAVE_TILE, by - 5 * CAVE_TILE, -1, 0, upperZ, lowerZ);
      carveMonotonicStair(bx + 2 * CAVE_TILE, by + 4 * CAVE_TILE, 1, 0, upperZ, lowerZ);
      // Connect the NE stair's top mouth to the central platform if Chamber 1 has no North bridge
      if (!bRoom.dirs.has("N")) {
        for (let cy = by; cy <= by + 5 * CAVE_TILE; cy += CAVE_TILE) {
          for (const dx of [0, CAVE_TILE]) {
            const k = caveTileKey(bx + dx, cy);
            if (!floor.has(k)) floor.set(k, { x: bx + dx, y: cy, z: lowerZ, base: lowerZ });
            decks.set(k, { x: bx + dx, y: cy, z: upperZ, base: upperZ });
          }
        }
      }

      // 3. Winding sunken riverbed & mossy pools across the open chasm floor
      for (let py = by - 5 * CAVE_TILE; py <= by + 6 * CAVE_TILE; py += CAVE_TILE) {
        const riverCenter = bx + Math.round(Math.sin((py - by) * 0.045 + seed) * 3) * CAVE_TILE;
        for (let px = riverCenter - 2 * CAVE_TILE; px <= riverCenter + 2 * CAVE_TILE; px += CAVE_TILE) {
          const k = caveTileKey(px, py);
          if (floor.has(k) && floor.get(k)!.z === lowerZ) {
            undercroftWater.push({ x: px, y: py });
            if (hash2(px, py, seed + 17) < 0.32) undercroftPlants.push({ x: px, y: py });
          }
        }
      }

      // 4. Two cascading waterfalls pouring straight down the exposed North chasm cliff into sunlit pools!
      for (const [fx, fy, w] of [
        [bx - 4 * CAVE_TILE, by + 6 * CAVE_TILE, 1.05],
        [bx + 4 * CAVE_TILE, by + 6 * CAVE_TILE, 0.92],
      ] as const) {
        const k = caveTileKey(fx, fy);
        if (floor.has(k) && !decks.has(k)) {
          undercroftFalls.push({ x: fx, y: fy, z: lowerZ, width: w });
        }
      }

      // 5. Two natural ceiling skylights in the stair-free NW & SE open chasm quadrants!
      const clearSpot = (x: number, y: number) =>
        floor.has(caveTileKey(x, y)) && !decks.has(caveTileKey(x, y));
      const skyNW = { x: bx - 5 * CAVE_TILE, y: by + 5 * CAVE_TILE };
      const skySE = { x: bx + 5 * CAVE_TILE, y: by - 5 * CAVE_TILE };
      skylights.push(
        {
          x: skyNW.x, y: skyNW.y, upperZ, lowerZ, radius: 38, kind: "chasm",
          spires: [
            { x: bx - 7 * CAVE_TILE, y: by + 4 * CAVE_TILE, r: 5.2, kind: "rock" as const },
            { x: bx - 4 * CAVE_TILE, y: by + 4 * CAVE_TILE, r: 4.0, kind: "crystal" as const },
            { x: bx - 4 * CAVE_TILE, y: by + 7 * CAVE_TILE, r: 4.4, kind: "root" as const },
          ].filter(sp => clearSpot(sp.x, sp.y)),
        },
        {
          x: skySE.x, y: skySE.y, upperZ, lowerZ, radius: 38, kind: "chasm",
          spires: [
            { x: bx + 7 * CAVE_TILE, y: by - 4 * CAVE_TILE, r: 5.0, kind: "root" as const },
            { x: bx + 4 * CAVE_TILE, y: by - 4 * CAVE_TILE, r: 3.8, kind: "crystal" as const },
            { x: bx + 4 * CAVE_TILE, y: by - 7 * CAVE_TILE, r: 4.5, kind: "rock" as const },
          ].filter(sp => clearSpot(sp.x, sp.y)),
        },
      );

      // Move any secret alcove in Chamber 1 down to `lowerZ` so it stays flush with the sunken chasm walls!
      for (const sec of bRoom.secrets) {
        const sx = b.x + sec.x, sy = b.origin + sec.y;
        for (let dy = -3 * CAVE_TILE; dy <= 3 * CAVE_TILE; dy += CAVE_TILE) {
          for (let dx = -2 * CAVE_TILE; dx <= 8 * CAVE_TILE; dx += CAVE_TILE) {
            const k = caveTileKey(sx + dx * sec.direction, sy + dy);
            const c = floor.get(k);
            if (c && !decks.has(k)) floor.set(k, { x: c.x, y: c.y, z: lowerZ, base: lowerZ });
          }
        }
      }

      // Lower chasm crystals, glow-caps, and healing pots (all grounded at `lowerZ`)
      undercroftCrystals.push(
        { x: bx - 3 * CAVE_TILE, y: by - 2 * CAVE_TILE, z: lowerZ, scale: 0.95, yaw: 20 },
        { x: bx + 3 * CAVE_TILE, y: by + 2 * CAVE_TILE, z: lowerZ, scale: 0.88, yaw: 65 },
        { x: bx, y: by + 4 * CAVE_TILE, z: lowerZ, scale: 0.82, yaw: 40 },
      );
      for (const [px, py] of [[bx - 4 * CAVE_TILE, by - 4 * CAVE_TILE], [bx + 4 * CAVE_TILE, by + 4 * CAVE_TILE]] as const) {
        if (floor.has(caveTileKey(px, py))) undercroftPots.push({ x: px, y: py, z: lowerZ, healing: 16, broken: false });
      }
      // Clear flat room pillars from the chasm (organic double-volume spires replace them cleanly).
      bRoom.pillars.length = 0;
      sideZones.push({
        id: "stacked-lower-1", kind: "grotto", regionIndex: -1,
        x: bx, y: by, z: lowerZ, radius: 84, reward: "shrine", claimed: false,
      });
    }
  }

  yield;
  // ------------------------------------------------------------------ Interlocking Sunken Viaduct (Deep Chamber)
  // In the viaduct room (picked with the shaft, above),
  // and carve a sunken gorge underneath a high stone viaduct bridge with an open-air stair & skylight!
  const viaductIdx = viaductHost?.index ?? -1;
  if (viaductIdx >= 0) {
    const vr = regions[viaductIdx];
    const vRoom = rooms[viaductIdx];
    const vUpperZ = vr.level;
    const vLowerZ = vUpperZ - 27; // Full 27-unit headroom under the viaduct bridge (9 monotonic 3-unit treads)
    const vx = Math.round(vr.x / CAVE_TILE) * CAVE_TILE;
    const vy = Math.round(vr.origin / CAVE_TILE) * CAVE_TILE;
    const vHalfW = vRoom.chamberWidth - 2 * CAVE_TILE;
    const vHalfD = vRoom.chamberDepth - 2 * CAVE_TILE;

    for (const tile of vRoom.floor.values()) {
      const wx = tile.x + vr.x, wy = tile.y + vr.origin;
      const lx = wx + 6 - vx, ly = wy + 6 - vy;
      const k = caveTileKey(wx, wy);
      if (Math.abs(lx) >= vHalfW || Math.abs(ly) >= vHalfD) {
        const atDoor = (vRoom.dirs.has("S") && ly <= -vHalfD && Math.abs(lx) <= 4 * CAVE_TILE)
          || (vRoom.dirs.has("N") && ly >= vHalfD && Math.abs(lx) <= 4 * CAVE_TILE)
          || (vRoom.dirs.has("W") && lx <= -vHalfW && Math.abs(ly) <= 4 * CAVE_TILE)
          || (vRoom.dirs.has("E") && lx >= vHalfW && Math.abs(ly) <= 4 * CAVE_TILE);
        floor.set(k, { x: wx, y: wy, z: atDoor ? vUpperZ : vLowerZ, base: atDoor ? vUpperZ : vLowerZ });
        continue;
      }
      floor.set(k, { x: wx, y: wy, z: vLowerZ, base: vLowerZ });
      // High stone viaduct spanning ONLY the active doorway axes (no boxy 4-sided frame!)
      const onHub = Math.hypot(lx, ly) <= 40;
      const onViaductS = vRoom.dirs.has("S") && ly <= 12 && Math.abs(lx) <= 2.2 * CAVE_TILE;
      const onViaductN = vRoom.dirs.has("N") && ly >= -12 && Math.abs(lx) <= 2.2 * CAVE_TILE;
      const onViaductW = vRoom.dirs.has("W") && lx <= 12 && Math.abs(ly) <= 2.2 * CAVE_TILE;
      const onViaductE = vRoom.dirs.has("E") && lx >= -12 && Math.abs(ly) <= 2.2 * CAVE_TILE;
      if (onHub || onViaductS || onViaductN || onViaductW || onViaductE) {
        decks.set(k, { x: wx, y: wy, z: vUpperZ, base: vUpperZ });
      }
    }
    // Open-air 6-step horizontal stair in the SW quadrant (never crosses the W or S viaduct bridges!)
    carveMonotonicStair(vx - 2 * CAVE_TILE, vy - 5 * CAVE_TILE, -1, 0, vUpperZ, vLowerZ);
    if (!vRoom.dirs.has("S")) {
      for (let cy = vy - 5 * CAVE_TILE; cy <= vy; cy += CAVE_TILE) {
        for (const dx of [-CAVE_TILE, 0]) {
          const k = caveTileKey(vx + dx, cy);
          if (!floor.has(k)) floor.set(k, { x: vx + dx, y: cy, z: vLowerZ, base: vLowerZ });
          decks.set(k, { x: vx + dx, y: cy, z: vUpperZ, base: vUpperZ });
        }
      }
    }
    // Sunken gorge pool, waterfall, crystals, healing cache & natural skylight!
    for (let py = vy + 2 * CAVE_TILE; py <= vy + 5 * CAVE_TILE; py += CAVE_TILE) {
      for (let px = vx + 3 * CAVE_TILE; px <= vx + 6 * CAVE_TILE; px += CAVE_TILE) {
        const k = caveTileKey(px, py);
        if (floor.has(k) && floor.get(k)!.z === vLowerZ && !decks.has(k)) {
          undercroftWater.push({ x: px, y: py });
        }
      }
    }
    if (floor.has(caveTileKey(vx + 4 * CAVE_TILE, vy + 5 * CAVE_TILE))) {
      undercroftFalls.push({ x: vx + 4 * CAVE_TILE, y: vy + 5 * CAVE_TILE, z: vLowerZ, width: 0.9 });
    }
    undercroftCrystals.push({ x: vx + 4 * CAVE_TILE, y: vy + 3 * CAVE_TILE, z: vLowerZ, scale: 0.9, yaw: 30 });
    if (floor.has(caveTileKey(vx - 4 * CAVE_TILE, vy + 4 * CAVE_TILE))) {
      undercroftPots.push({ x: vx - 4 * CAVE_TILE, y: vy + 4 * CAVE_TILE, z: vLowerZ, healing: 20, broken: false });
    }
    for (const sec of vRoom.secrets) {
      const sx = vr.x + sec.x, sy = vr.origin + sec.y;
      for (let dy = -3 * CAVE_TILE; dy <= 3 * CAVE_TILE; dy += CAVE_TILE) {
        for (let dx = -2 * CAVE_TILE; dx <= 8 * CAVE_TILE; dx += CAVE_TILE) {
          const k = caveTileKey(sx + dx * sec.direction, sy + dy);
          const c = floor.get(k);
          if (c && !decks.has(k)) floor.set(k, { x: c.x, y: c.y, z: vLowerZ, base: vLowerZ });
        }
      }
    }
    vRoom.pillars.length = 0;
    skylights.push({
      x: vx + 4 * CAVE_TILE, y: vy + 3 * CAVE_TILE, upperZ: vUpperZ, lowerZ: vLowerZ, radius: 34, kind: "viaduct",
      spires: [
        { x: vx + 3 * CAVE_TILE, y: vy - 3 * CAVE_TILE, r: 4.8, kind: "rock" },
        { x: vx - 3 * CAVE_TILE, y: vy + 3 * CAVE_TILE, r: 4.2, kind: "crystal" },
      ],
    });
  }

  // Add flanking skylights & submerged crystal glow pools beneath every Figure-8 Skybridge!
  for (const sb of skybridges) {
    const overR = regions[sb.overRegion];
    const ox = Math.round(overR.x / CAVE_TILE) * CAVE_TILE;
    const oy = Math.round(overR.origin / CAVE_TILE) * CAVE_TILE;
    const lowerZ = floor.get(caveTileKey(ox, oy))?.z ?? overR.level;
    const offA = sb.axis === "ew" ? { x: ox, y: oy + 5 * CAVE_TILE } : { x: ox + 5 * CAVE_TILE, y: oy };
    const offB = sb.axis === "ew" ? { x: ox, y: oy - 5 * CAVE_TILE } : { x: ox - 5 * CAVE_TILE, y: oy };
    for (const sp of [offA, offB]) {
      if (!floor.has(caveTileKey(sp.x, sp.y))) continue;
      skylights.push({
        x: sp.x, y: sp.y, upperZ: sb.bridgeZ, lowerZ, radius: 34, kind: "viaduct",
        spires: [],
      });
    }
    // Glowing subterranean crystal pool sitting flush on the flat bottom of the stepped contour crater!
    let minPitZ = Infinity;
    for (let dy = -2 * CAVE_TILE; dy <= 2 * CAVE_TILE; dy += CAVE_TILE) {
      for (let dx = -2 * CAVE_TILE; dx <= 2 * CAVE_TILE; dx += CAVE_TILE) {
        const c = floor.get(caveTileKey(ox + dx, oy + dy));
        if (c && c.z < minPitZ) minPitZ = c.z;
      }
    }
    for (let dy = -2 * CAVE_TILE; dy <= 2 * CAVE_TILE; dy += CAVE_TILE) {
      for (let dx = -2 * CAVE_TILE; dx <= 2 * CAVE_TILE; dx += CAVE_TILE) {
        const px = ox + dx, py = oy + dy;
        const c = floor.get(caveTileKey(px, py));
        if (c && c.z === minPitZ && c.z <= overR.level - 12) {
          // Match `base` to `z` on the pit floor so cave-chunks draws water flush at `z + 0.2` (never floating at `overR.level - 4`).
          c.base = c.z;
          undercroftWater.push({ x: px, y: py });
        }
      }
    }
    undercroftCrystals.push(
      { x: ox - 2 * CAVE_TILE, y: oy + 2 * CAVE_TILE, z: lowerZ, scale: 0.95, yaw: 25 },
      { x: ox + 2 * CAVE_TILE, y: oy - 2 * CAVE_TILE, z: lowerZ, scale: 0.85, yaw: 70 },
    );
  }

  yield;
  // ------------------------------------------------------------------ The Great Shaft (dressing)
  // Lanterns down the ledge's wall, so the ramp reads as a lit spiral from the rim, and a skylight with a
  // hanging brazier over the middle of the drop.
  let shaft: CaveShaft | null = null;
  let shaftWard: { x: number; y: number } | null = null;
  if (shaftPlan) {
    const region = regions[shaftIdx], room = rooms[shaftIdx];
    const wallSide = [...shaftRing].flatMap(key => {
      const cell = floor.get(key)!;
      const out = [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]
        .find(([dx, dy]) => !floor.has(caveTileKey(cell.x + dx, cell.y + dy)));
      return out ? [{ cell, out, angle: Math.atan2(cell.y + 6 - region.origin, cell.x + 6 - region.x) }] : [];
    }).sort((p, q) => p.angle - q.angle);
    for (let i = 0; i < wallSide.length; i += 7) {
      const { cell, out } = wallSide[i];
      lamps.push({ x: cell.x + 6 + Math.sign(out[0]) * 4, y: cell.y + 6 + Math.sign(out[1]) * 4, z: cell.z + 15 });
    }
    // Lanterns on the foot of the cliff, round the floor: from the rim they ring the bottom, far below.
    const cliffFoot = [...floor.values()].flatMap(cell => {
      if (cell.z !== region.level || shaftRing.has(caveTileKey(cell.x, cell.y))) return [];
      if (Math.abs(cell.x + 6 - region.x) >= room.chamberWidth || Math.abs(cell.y + 6 - region.origin) >= room.chamberDepth) return [];
      const out = [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]].find(([dx, dy]) => {
        const k = caveTileKey(cell.x + dx, cell.y + dy);
        return shaftRing.has(k) && floor.get(k)!.z - cell.z > CAVE_STEP;
      });
      return out ? [{ cell, out, angle: Math.atan2(cell.y + 6 - region.origin, cell.x + 6 - region.x) }] : [];
    }).sort((p, q) => p.angle - q.angle);
    const footStep = Math.max(4, Math.round(cliffFoot.length / 8));
    for (let i = Math.floor(footStep / 2); i < cliffFoot.length; i += footStep) {
      const { cell, out } = cliffFoot[i];
      lamps.push({ x: cell.x + 6 + Math.sign(out[0]) * 5, y: cell.y + 6 + Math.sign(out[1]) * 5, z: cell.z + 13 });
    }
    skylights.push({
      x: region.x, y: region.origin, upperZ: shaftTop, lowerZ: region.level,
      radius: Math.min(room.chamberWidth, room.chamberDepth) - SHAFT_RING * CAVE_TILE - 12, kind: "shaft", spires: [],
    });
    // A wardstone stands at the middle of the balcony, the rim ledge past the way out: the hero walks out along
    // the rim to light it, then goes back round and down. Without room for it, the shaft is a plain clear.
    if (regions[shaftIdx].objective === "wardstone") {
      const plan = shaftPlan;
      const mid = plan.arc + (TAU - plan.arc) / 2;
      let best: { x: number; y: number } | null = null, bestD = Infinity;
      for (const key of shaftRing) {
        const c = floor.get(key)!;
        if (c.z !== shaftTop || ![[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]
          .every(([dx, dy]) => floor.get(caveTileKey(c.x + dx, c.y + dy))?.z === shaftTop)) continue;
        const u = wrapAngle((Math.atan2(c.y + 6 - region.origin, c.x + 6 - region.x) - plan.start) * plan.turn);
        if (u <= plan.arc + SHAFT_LANDING + 0.2 || u >= TAU - SHAFT_LANDING - 0.2) continue;
        if (Math.abs(u - mid) < bestD) {
          bestD = Math.abs(u - mid);
          best = { x: c.x + 6, y: c.y + 6 };
        }
      }
      shaftWard = best;
      if (!best) regions[shaftIdx].objective = graph.rooms[shaftIdx].objective = "clear";
    }
    shaft = {
      index: shaftIdx, x: region.x, y: region.origin, top: shaftTop, floor: region.level,
      halfWidth: room.chamberWidth, halfDepth: room.chamberDepth, ring: shaftRing,
    };
  }

  // ------------------------------------------------------------------ High overpasses on N/S main passages
  for (const et of edgeTiles) {
    yield;
    if (et.axis !== "ns" || et.edge.shortcut || et.edge.from === graph.sluiceIndex || et.edge.from === 0) continue;
    // A carved one-way drop is a deliberate cliff and must never receive a walkable overpass bridge.
    if (drops.some(d => d.fromRegion === et.edge.from && d.toRegion === et.edge.to)) continue;
    // The shaft's own ledge is its high road; an overpass would climb out of its floor or land on its rim.
    if (et.edge.from === shaftIdx || et.edge.to === shaftIdx) continue;
    // Leave at least one crypt stair unbridged so boulder/dart/blade traps always have room.
    if ((regions[et.edge.from].crypt || regions[et.edge.to].crypt) && stairBands.length <= 1) continue;
    const region = regions[et.edge.from], next = regions[et.edge.to];
    const room = rooms[et.edge.from], nextRoom = rooms[et.edge.to];
    if (next.origin <= region.origin) continue;
    const swing = Math.sign(next.x - region.x) || (roll() < 0.5 ? -1 : 1);
    const startX = region.x + swing * (room.chamberWidth - 48);
    const startY = region.origin + room.chamberDepth - 18;
    const endY = next.origin - nextRoom.chamberDepth + 18;
    const gapStart = region.origin + room.halfLength + CAVE_TILE;
    const gapEnd = next.origin - nextRoom.halfLength;
    const top = region.level + OVERPASS_RISE;
    const rows = Math.round((endY - gapStart) / CAVE_TILE);
    if (rows < 19) continue;
    const rowY = (r: number) => gapStart + r * CAVE_TILE;
    const inGap = (y: number) => y >= gapStart && y < gapEnd;

    const planOverpass = (sx: number, ex: number, bridgeRow: number) => {
      const carved = new Map<number, { x: number; y: number; z: number; base: number }>();
      const planned = new Map<number, { x: number; y: number; z: number; base: number }>();
      const add = (x: number, y: number, z: number, bridge = false) => {
        const key = caveTileKey(x, y);
        if (carved.has(key) || planned.has(key)) return true;
        const existing = floor.get(key);
        if (!existing) {
          carved.set(key, { x, y, z, base: z });
          return true;
        }
        if (!inGap(y)) return true;
        if (bridge && mainPassage.has(key) && z - existing.z >= OVERPASS_RISE) {
          planned.set(key, { x, y, z, base: z });
          return true;
        }
        return false;
      };
      const strip = (from: number, to: number, y: number, z: number, bridge = false) => {
        for (let x = Math.min(from, to) - 12; x < Math.max(from, to) + 12; x += CAVE_TILE) {
          if (!add(x, y, z, bridge)) return false;
        }
        return true;
      };
      for (let y = startY; y < gapStart; y += CAVE_TILE) if (!strip(sx, sx, y, region.level)) return null;
      for (let r = 0; r < bridgeRow; r++) {
        if (!strip(sx, sx, rowY(r), Math.min(top, region.level + 3 * (r + 1)))) return null;
      }
      for (let r = bridgeRow; r < bridgeRow + 2; r++) if (!strip(sx, ex, rowY(r), top, true)) return null;
      for (let r = bridgeRow + 2; r < rows; r++) {
        if (!strip(ex, ex, rowY(r), Math.max(next.level, top - 3 * (r - bridgeRow - 1)))) return null;
      }
      for (let y = rowY(rows); y <= endY; y += CAVE_TILE) if (!strip(ex, ex, y, next.level)) return null;
      if (!planned.size) return null;
      for (const cell of carved.values()) {
        for (let dy = -CAVE_TILE; dy <= CAVE_TILE; dy += CAVE_TILE) {
          for (let dx = -CAVE_TILE; dx <= CAVE_TILE; dx += CAVE_TILE) {
            const key = caveTileKey(cell.x + dx, cell.y + dy);
            const other = floor.get(key);
            if (!other || carved.has(key) || !inGap(other.y)) continue;
            if (!mainPassage.has(key)) return null;
            if ((dx === 0 || dy === 0) && Math.abs(other.z - cell.z) <= CAVE_STEP) return null;
          }
        }
      }
      // Verify BFS connectivity from start to end
      // Queue each reachable surface once. Negative node IDs denote
      // raised decks, so both levels can share the same tile key.
      const queue: number[] = [];
      const seen = new Set<number>();
      const enqueue = (key: number, z?: number) => {
        if (!seen.has(key)) {
          const cut = carved.get(key);
          const ground = cut ?? floor.get(key);
          if (ground && (cut || !inGap(ground.y)) && (z === undefined || Math.abs(ground.z - z) <= CAVE_STEP)) {
            seen.add(key);
            queue.push(key);
          }
        }
        const deck = planned.get(key);
        const upper = -key - 1;
        if (deck && !seen.has(upper) && (z === undefined || Math.abs(deck.z - z) <= CAVE_STEP)) {
          seen.add(upper);
          queue.push(upper);
        }
      };
      const goal = caveTileKey(ex, endY);
      enqueue(caveTileKey(sx, startY));
      for (let i = 0; i < queue.length; i++) {
        const node = queue[i];
        if (node === goal) return { carved, decks: planned };
        const key = node < 0 ? -node - 1 : node;
        const cell = node < 0 ? planned.get(key)! : (carved.get(key) ?? floor.get(key)!);
        for (const offset of NEIGHBOR_KEYS) enqueue(key + offset, cell.z);
      }
      return null;
    };

    let placed = false;
    for (const inset of [48, 84, 60]) {
      if (placed) break;
      const endX = next.x - swing * (nextRoom.chamberWidth - inset);
      if (swing * (startX - endX) < 48) continue;
      for (let bridgeRow = 6; bridgeRow + 12 <= rows; bridgeRow++) {
        yield;
        const plan = planOverpass(startX, endX, bridgeRow);
        if (!plan) continue;
        for (const [key, cell] of plan.carved) {
          floor.set(key, cell);
          overpassTiles.add(key);
        }
        for (const [key, deck] of plan.decks) decks.set(key, deck);
        const bridgeY = rowY(bridgeRow);
        const deckXs = [...plan.decks.values()].map(d => d.x);
        const west = Math.min(...deckXs) - CAVE_TILE / 2, east = Math.max(...deckXs) + CAVE_TILE * 1.5;
        lamps.push(
          { x: west, y: bridgeY + 2, z: top + 15, tint: "blue" },
          { x: east, y: bridgeY + 2, z: top + 15, tint: "blue" },
          { x: startX - swing * 10, y: rowY(5) + 6, z: top + 15, tint: "blue" },
          { x: endX + swing * 10, y: rowY(Math.min(rows - 2, bridgeRow + 4)) + 6, z: Math.max(next.level, top - 9) + 15, tint: "blue" },
        );
        overpasses[et.edge.from] = {
          x: startX, index: et.edge.from,
          start: { x: startX, y: startY }, end: { x: endX, y: endY },
          bridgeY, top, tiles: [...plan.carved.keys(), ...plan.decks.keys()],
        };
        placed = true;
        break;
      }
    }
  }

  yield;
  // ------------------------------------------------------------------ Built Crypt & Side Vaults
  const built = new Set<number>();
  const cellPots: { x: number; y: number; healing: number; broken: boolean }[] = [];
  const cryptCells: { door: { x: number; y: number }; x: number; y: number; z: number; index: number }[] = [];
  const cryptRoll = mulberry32(seed ^ 0x63727970);
  const vaultTiles = new Set<number>();

  for (const [index, region] of regions.entries()) {
    if (!region.crypt) continue;
    const room = rooms[index];
    for (const tile of room.floor.values()) {
      const inHall = Math.abs(tile.x + 6) < room.chamberWidth && Math.abs(tile.y + 6) < room.chamberDepth;
      const inNeckNS = Math.abs(tile.x + 6) < NECK_HALF_WIDTH;
      const inNeckEW = Math.abs(tile.y + 6) < NECK_HALF_WIDTH;
      const k = caveTileKey(tile.x + region.x, tile.y + region.origin);
      if ((inHall || inNeckNS || inNeckEW) && !tunnelTiles.has(k)) built.add(k);
    }
    // Crypt wall sconces
    const edge = room.chamberWidth - 4;
    const spots = [-0.5, 0, 0.5].flatMap(f => [-1, 1].map(s => ({ x: region.x + s * edge, y: region.origin + f * room.chamberDepth })));
    for (const spot of spots) {
      const cell = floor.get(caveTileKey(spot.x, spot.y));
      if (cell) lamps.push({ x: spot.x, y: spot.y, z: cell.z + 16 });
    }
  }
  for (const et of edgeTiles) {
    yield;
    if (et.edge.shortcut) continue;
    if (regions[et.edge.from].crypt || regions[et.edge.to].crypt) {
      for (const k of et.tiles) if (!tunnelTiles.has(k)) built.add(k);
    }
  }
  for (const band of stairBands) {
    yield;
    const rows = new Map<number, number[]>();
    for (const key of band.tiles) {
      const cell = floor.get(key)!;
      const xs = rows.get(cell.y) ?? [];
      xs.push(cell.x);
      rows.set(cell.y, xs);
    }
    const sortedYs = [...rows.keys()].sort((a, b) => a - b);
    const maxVaults = stairBands.length <= 1 ? 1 : 2;
    let cells = 0;
    for (let i = 4; i < sortedYs.length - 4 && cells < maxVaults; i++) {
      if (cryptRoll() > 0.45) continue;
      const y = sortedYs[i];
      const s = cryptRoll() < 0.5 ? -1 : 1;
      const xs = rows.get(y)!;
      const edgeX = s > 0 ? Math.max(...xs) : Math.min(...xs);
      const z = floor.get(caveTileKey(edgeX, y))!.z;
      const door = { x: edgeX + s * CAVE_TILE, y };
      const vault: { x: number; y: number }[] = [];
      for (let dx = 2; dx <= 4; dx++) for (const dy of [0, CAVE_TILE]) vault.push({ x: edgeX + s * dx * CAVE_TILE, y: y + dy });
      const mine = new Set([door, ...vault].map(c => caveTileKey(c.x, c.y)));
      const clear = [door, ...vault].every(cell => {
        for (let dy = -CAVE_TILE; dy <= CAVE_TILE; dy += CAVE_TILE) {
          for (let dx = -CAVE_TILE; dx <= CAVE_TILE; dx += CAVE_TILE) {
            const key = caveTileKey(cell.x + dx, cell.y + dy);
            if (mine.has(key) || !floor.has(key)) continue;
            if (cell === door && mainPassage.has(key) && floor.get(key)!.z === z && dy === 0) continue;
            if (cell === door && mainPassage.has(key) && dx !== 0 && dy !== 0) continue;
            return false;
          }
        }
        return true;
      });
      if (!clear) continue;
      for (const cell of [door, ...vault]) {
        const key = caveTileKey(cell.x, cell.y);
        floor.set(key, { ...cell, z, base: z });
        built.add(key);
        vaultTiles.add(key);
      }
      const far = edgeX + s * 4 * CAVE_TILE + 6;
      cellPots.push({ x: far, y: y + 12, healing: cells % 2 ? 0 : 12, broken: false });
      cryptCells.push({ door, x: far, y: y + 12, z, index: band.index });
      lamps.push({ x: far + s * 4, y: y + 18, z: z + 13 });
      cells++;
    }
  }
  // Collapses on crypt hall edges (never on stair passages, which hold crypt traps).
  let collapseBatch = 0;
  for (const key of [...built]) {
    if (++collapseBatch % 512 === 0) yield;
    if (vaultTiles.has(key) || mainPassage.has(key)) continue;
    const cell = floor.get(key)!;
    const blob = hash2(Math.floor(cell.x / 48), Math.floor(cell.y / 48), seed ^ 0x636f6c6c);
    if (blob < 0.82) continue;
    let nearWall = false;
    for (let dy = -2 * CAVE_TILE; dy <= 2 * CAVE_TILE && !nearWall; dy += CAVE_TILE) {
      for (let dx = -2 * CAVE_TILE; dx <= 2 * CAVE_TILE && !nearWall; dx += CAVE_TILE) {
        nearWall = !floor.has(caveTileKey(cell.x + dx, cell.y + dy));
      }
    }
    if (nearWall) built.delete(key);
  }

  yield;
  // ------------------------------------------------------------------ Ruined Courtyards
  const ruinRoll = mulberry32(seed ^ 0x7275696e);
  const plazaTiles = new Set<number>();
  const ruins = regions.flatMap((region, index) => {
    if (!region.crypt || region.role === "side_wing" || index === viaductIdx) return [];
    const room = rooms[index];
    const landmarks = [...room.pots, ...room.decor, ...room.pillars.map(p => ({ x: p.x, y: p.y })), room.pocket];
    const fits = (cx: number, cy: number) => {
      const left = cx - 60, right = cx + 60, bottom = cy - 12, top = cy + 84;
      let lv: number | undefined;
      for (let y = bottom; y <= top; y += CAVE_TILE) {
        for (let x = left; x <= right; x += CAVE_TILE) {
          const cell = floor.get(caveTileKey(x + region.x, y + region.origin));
          if (!cell || room.lake.has(caveTileKey(x, y))) return false;
          lv ??= cell.z;
          if (cell.z !== lv) return false;
        }
      }
      return landmarks.every(({ x, y }) => x < left - 10 || x > right + 10 || y < bottom - 10 || y > top + 10);
    };
    const sides = [-room.stairSide, room.stairSide];
    const spot = [...(room.plaza ? [room.plaza] : []),
      ...sides.flatMap(s => [84, 60].flatMap(x => [-75, -40, -5, 30, -96].map(y => ({ x: s * x, y }))))]
      .find(({ x, y }) => fits(x, y));
    if (!spot) return [];
    for (let y = spot.y - 12; y <= spot.y + 84; y += CAVE_TILE) {
      for (let x = spot.x - 60; x <= spot.x + 60; x += CAVE_TILE) plazaTiles.add(caveTileKey(x + region.x, y + region.origin));
    }
    return collapseRuin(spot.x + region.x, spot.y + region.origin, ruinRoll);
  });

  // ------------------------------------------------------------------ Standing water settle
  for (const [index, room] of rooms.entries()) {
    yield;
    const region = regions[index];
    const key = (x: number, y: number) => caveTileKey(x + region.x, y + region.origin);
    const zAt = (x: number, y: number) => floor.get(key(x, y))?.z;
    const settles = (cell: { x: number; y: number }) => {
      if (room.lake.has(caveTileKey(cell.x, cell.y))) return true;
      const z = zAt(cell.x, cell.y);
      if (z === undefined || z > region.level || plazaTiles.has(key(cell.x, cell.y))) return false;
      for (let dy = -CAVE_TILE; dy <= CAVE_TILE; dy += CAVE_TILE) {
        for (let dx = -CAVE_TILE; dx <= CAVE_TILE; dx += CAVE_TILE) if ((zAt(cell.x + dx, cell.y + dy) ?? z) < z) return false;
      }
      return true;
    };
    let wet = room.water.filter(settles);
    for (let pass = 0; pass < 8; pass++) {
      const pooled = new Set(wet.map(cell => caveTileKey(cell.x, cell.y)));
      const next = wet.filter(cell => room.lake.has(caveTileKey(cell.x, cell.y)) ||
        [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]].filter(([dx, dy]) => pooled.has(caveTileKey(cell.x + dx, cell.y + dy))).length >= 2);
      if (next.length === wet.length) break;
      wet = next;
    }
    const kept = new Set(wet.map(cell => caveTileKey(cell.x, cell.y)));
    room.water.splice(0, room.water.length, ...wet);
    const keptPlants = room.plants.filter(cell => kept.has(caveTileKey(cell.x, cell.y)));
    room.plants.splice(0, room.plants.length, ...keptPlants);
  }

  const place = <T extends { x: number; y: number }>(items: T[], index: number) =>
    items.map(item => {
      const px = item.x + regions[index].x, py = item.y + regions[index].origin;
      const deck = decks.get(caveTileKey(px, py));
      const z = deck && Math.abs(deck.z - regions[index].level) <= CAVE_STEP * 2 ? deck.z : undefined;
      return { ...item, x: px, y: py, z };
    });

  const lakeIndex = graph.sluiceIndex;
  const sanctumRegion = regions[graph.sanctumIndex];
  const sanctumRoom = rooms[graph.sanctumIndex];
  const world = {
    floor,
    decks,
    secrets: rooms.flatMap((room, index) => place(room.secrets, index)),
    pillars: rooms.flatMap((room, index) => place(room.pillars, index)),
    pots: [
      ...rooms.flatMap((room, index) => place(room.pots, index)),
      ...cellPots.map(p => ({ ...p, z: undefined as number | undefined })),
      ...undercroftPots,
      ...wings.flatMap((wing, i) => [
        { x: wing.x - 26, y: wing.y + 26, z: undefined as number | undefined, healing: i % 2 ? 0 : 16, broken: false },
        { x: wing.x + 26, y: wing.y + 26, z: undefined as number | undefined, healing: i % 2 ? 16 : 0, broken: false },
      ]),
    ],
    decor: rooms.flatMap((room, index) => place(room.decor, index)),
    water: [...rooms.flatMap((room, index) => place(room.water, index)), ...undercroftWater],
    plants: [...rooms.flatMap((room, index) => place(room.plants, index)), ...undercroftPlants],
    halfWidth: Math.max(...[...floor.values()].map(cell => Math.abs(cell.x) + CAVE_TILE)),
    halfLength: sanctumRegion.origin + sanctumRoom.halfLength,
  };

  // Springs (sanctuaries + spring side wings + ward pockets)
  yield;
  const springs = rooms.slice(0, -1).flatMap((room, index) => {
    const region = regions[index];
    if (region.sanctuary || (region.role === "side_wing" && region.reward === "spring")) {
      const sx = room.floor.has(caveTileKey(0, 0)) ? region.x : region.x + 60;
      return [{ x: sx, y: region.origin, kind: room.springKind, used: false }];
    }
    if (room.hasWardPocket) {
      return [{ x: region.x + room.pocket.x, y: region.origin + room.pocket.y, kind: "seep" as const, used: false }];
    }
    return [];
  });

  const falls: { x: number; y: number; z?: number; width: number }[] = [
    ...rooms.flatMap((room, index) => {
      const landmarks = [...room.pots, ...room.decor, ...room.pillars];
      const inlet = room.water.filter(cell => Math.abs(cell.x) > 60 && landmarks.every(prop =>
        Math.hypot(prop.x - cell.x - 6, prop.y - cell.y - 10) > 22))
        .reduce<(typeof room.water)[number] | undefined>(
        (best, cell) => !best || cell.y > best.y ? cell : best, undefined,
      );
      return inlet ? [{ x: inlet.x + 6 + regions[index].x, y: inlet.y + regions[index].origin + 10,
        width: 0.85 + 0.32 * hash2(inlet.x, inlet.y, seed + index) }] : [];
    }),
    ...undercroftFalls,
  ];
  // Guarantee every waterfall lands in a visible splash pool of water at its base (never dry stone!).
  const waterKeys = new Set(world.water.map(cell => caveTileKey(cell.x, cell.y)));
  for (const fall of falls) {
    const baseKey = caveTileKey(fall.x, fall.y);
    const baseCell = floor.get(baseKey);
    const targetZ = fall.z ?? baseCell?.z;
    if (targetZ === undefined) continue;
    const fx = Math.floor(fall.x / CAVE_TILE) * CAVE_TILE;
    const fy = Math.floor(fall.y / CAVE_TILE) * CAVE_TILE;
    for (const dy of [-2 * CAVE_TILE, -CAVE_TILE, 0]) {
      for (const dx of [-CAVE_TILE, 0, CAVE_TILE]) {
        const px = fx + dx, py = fy + dy;
        const k = caveTileKey(px, py);
        const c = floor.get(k);
        if (!c || c.z !== targetZ || waterKeys.has(k)) continue;
        waterKeys.add(k);
        world.water.push({ x: c.x, y: c.y });
      }
    }
  }

  // Wardstones: ONLY on rooms whose objective is "wardstone" (at most 1 per cave!)
  yield;
  const wards = regions.map((region, index) => {
    const room = rooms[index];
    if (index === shaftIdx && shaftWard) return { ...shaftWard, lit: false };
    if (region.objective !== "wardstone" || !room.hasWardPocket) return null;
    const { x, y } = room.pocket;
    return { x: region.x + x, y: region.origin + y + CAVE_TILE, lit: false };
  });

  // Sluice: floods the outgoing critical-path neck of the lake sanctuary (in N, E, or W!)
  const lake = regions[lakeIndex];
  const lakeRoom = rooms[lakeIndex];
  const lakeEdge = graph.edges.find(e => e.from === lakeIndex && !e.shortcut) ?? graph.edges.find(e => e.from === lakeIndex);
  const lakeDir: CardinalDir = lakeEdge?.dir ?? "N";
  const lakeCells = place(lakeRoom.water.filter(cell => lakeRoom.lake.has(caveTileKey(cell.x, cell.y))), lakeIndex);
  const drainedCells = new Set(lakeCells.map(cell => caveTileKey(cell.x, cell.y)));
  const flood = (x: number, y: number, bed: number) => {
    const key = caveTileKey(x, y);
    if (drainedCells.has(key)) return;
    const cell = floor.get(key);
    if (!cell) return;
    cell.z = bed;
    world.water.push(cell);
    drainedCells.add(key);
  };

  let sluiceX = lake.x - 34, sluiceY = lake.origin + lakeRoom.chamberDepth - 18, crossingY = lake.gateY - NECK_LENGTH;
  const stairs: { x: number; y: number; z: number }[] = [];
  if (lakeDir === "N" || lakeDir === "S") {
    const s = lakeDir === "N" ? 1 : -1;
    crossingY = lake.origin + s * lakeRoom.chamberDepth;
    sluiceX = lake.x - 34;
    sluiceY = crossingY - s * 18;
    for (let step = 0; step < lakeRoom.chamberDepth; step += CAVE_TILE) {
      const fy = lake.origin + s * step;
      flood(lake.x - CAVE_TILE, fy, lake.level - 6);
      flood(lake.x, fy, lake.level - 6);
    }
    [-4, -8, -12, -8, -4].forEach((dz, row) => {
      const sy = s > 0 ? crossingY + row * CAVE_TILE : crossingY - (row + 1) * CAVE_TILE;
      for (let col = 0; col < 2 * NECK_HALF_WIDTH / CAVE_TILE; col++) {
        stairs.push({ x: lake.x - NECK_HALF_WIDTH + col * CAVE_TILE, y: sy, z: lake.level + dz });
      }
    });
  } else {
    // East or West flooded neck!
    const s = lakeDir === "E" ? 1 : -1;
    const crossX = lake.x + s * lakeRoom.chamberWidth;
    sluiceX = crossX - s * 18;
    sluiceY = lake.origin - 34;
    crossingY = lake.origin;
    for (let step = 0; step < Math.abs(crossX - lake.x); step += CAVE_TILE) {
      const fx = lake.x + s * step;
      flood(fx, lake.origin - CAVE_TILE, lake.level - 6);
      flood(fx, lake.origin, lake.level - 6);
    }
    [-4, -8, -12, -8, -4].forEach((dz, col) => {
      const sx = s > 0 ? crossX + col * CAVE_TILE : crossX - (col + 1) * CAVE_TILE;
      for (let row = 0; row < 2 * NECK_HALF_WIDTH / CAVE_TILE; row++) {
        stairs.push({ x: sx, y: lake.origin - NECK_HALF_WIDTH + row * CAVE_TILE, z: lake.level + dz });
      }
    });
  }
  for (const step of stairs) flood(step.x, step.y, lake.level - 14);
  const crossingTiles = new Set(stairs.map(step => caveTileKey(step.x, step.y)));
  // Settle the sluice lever onto a guaranteed open, dry floor patch inside the chamber (never on a curved wall!).
  const sluiceClear = (sx: number, sy: number) => [-12, 0, 12].every(dx => [-12, 0, 12].every(dy => {
    const k = caveTileKey(sx + dx, sy + dy);
    const c = floor.get(k);
    return !!c && c.z === lake.level && !drainedCells.has(k);
  }));
  if (!sluiceClear(sluiceX, sluiceY)) {
    let found = false;
    const dx = lake.x - sluiceX, dy = lake.origin - sluiceY;
    for (let step = 1; step <= 14; step++) {
      const tx = Math.round(sluiceX + (dx * step) / 14);
      const ty = Math.round(sluiceY + (dy * step) / 14);
      if (sluiceClear(tx, ty)) {
        sluiceX = tx;
        sluiceY = ty;
        found = true;
        break;
      }
    }
    if (!found) {
      // Fallback: pick the closest dry, flat floor tile inside the sanctuary chamber.
      let bestDist = Infinity;
      for (const cell of lakeRoom.floor.values()) {
        const wx = cell.x + lake.x + 6, wy = cell.y + lake.origin + 6;
        const k = caveTileKey(wx, wy);
        const c = floor.get(k);
        if (!c || c.z !== lake.level || drainedCells.has(k)) continue;
        const d = Math.hypot(wx - sluiceX, wy - sluiceY) + (sluiceClear(wx, wy) ? 0 : 1000);
        if (d < bestDist) {
          bestDist = d;
          sluiceX = wx;
          sluiceY = wy;
        }
      }
    }
  }
  const lakeTiles = [...drainedCells]
    .map(k => floor.get(k))
    .filter((c): c is { x: number; y: number; z: number; base: number } => !!c)
    .map(c => ({ x: c.x, y: c.y, z: c.z }));
  const sluice = {
    index: lakeIndex, x: sluiceX, y: sluiceY, drained: false, drainProgress: 0, level: lake.level,
    lakeTiles, lakeCells: drainedCells, crossingTiles, crossingY, stairs,
  };
  // Trim any non-lake puddle tile that now borders a lower flooded channel tile, plus lone tiles.
  {
    let wet = world.water.filter(cell => {
      const k = caveTileKey(cell.x, cell.y);
      if (drainedCells.has(k)) return true;
      const z = floor.get(k)?.z;
      if (z === undefined) return false;
      return [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]].every(([dx, dy]) =>
        (floor.get(caveTileKey(cell.x + dx, cell.y + dy))?.z ?? z) >= z);
    });
    for (let pass = 0; pass < 4; pass++) {
      const set = new Set(wet.map(c => caveTileKey(c.x, c.y)));
      const next = wet.filter(c => drainedCells.has(caveTileKey(c.x, c.y)) ||
        [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]].some(([dx, dy]) => set.has(caveTileKey(c.x + dx, c.y + dy))));
      if (next.length === wet.length) break;
      wet = next;
    }
    world.water = wet;
  }

  // Populate sideZones for Phase 3 encounters & rewards
  regions.forEach((region, index) => {
    if (region.role === "side_wing") {
      sideZones.push({
        id: `wing-${index}`, kind: "side_wing", regionIndex: index,
        x: region.x, y: region.origin, z: region.level, radius: Math.min(region.width, region.depth) - 18,
        reward: region.reward, claimed: false,
      });
    }
    const w = wards[index];
    if (w) {
      sideZones.push({
        id: `ward-${index}`, kind: "ward_pocket", regionIndex: index,
        x: w.x, y: w.y - CAVE_TILE, z: floor.get(caveTileKey(w.x, w.y))?.z ?? region.level,
        radius: 36, claimed: false,
      });
    }
  });
  wings.forEach((wing, i) => {
    sideZones.push({
      id: `grotto-${i}`, kind: "grotto", regionIndex: -1,
      x: wing.x, y: wing.y, z: wing.z, radius: 42, reward: "cache", claimed: false,
    });
  });

  yield;
  // ------------------------------------------------------------------ Ambience, Crystals, Clutter, Traps
  const minnows = world.water.filter(({ x, y }) => Math.abs(x + 7 * y + seed) % 11 === 0)
    .map(({ x, y }) => ({ x: x + 6, y: y + 6, phase: hash2(x, y, seed) * Math.PI * 2 }));
  const wetTiles = new Set(world.water.map(({ x, y }) => caveTileKey(x, y)));
  const growth: { x: number; y: number; z: number; kind: CaveGrowth; variant: number; scale: number }[] = [];
  let batch = 0;
  for (const cell of world.floor.values()) {
    if (++batch % 512 === 0) yield;
    const { x, y, z } = cell;
    const key = caveTileKey(x, y);
    if (wetTiles.has(key) || plazaTiles.has(key) || !touchesTile(wetTiles, key)) continue;
    if (crossingTiles.has(key)) continue;
    const patch = hash2(Math.floor(x / 36), Math.floor(y / 36), seed ^ 0x6d6f7373);
    const detail = hash2(x, y, seed ^ 0x72656564);
    if (patch < 0.35 || detail < 0.26) continue;
    const kind: CaveGrowth = patch > 0.63 ? "fungi" : "reeds";
    growth.push({ x: x + 6, y: y + 6, z, kind, variant: Math.min(2, Math.floor(detail * 3)), scale: 0.75 + detail * 0.45 });
  }

  const isLevel = (cell: { x: number; y: number; z: number; base: number }) => [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]
    .every(([dx, dy]) => floor.get(caveTileKey(cell.x + dx, cell.y + dy))?.z === cell.z);
  const crystals: { x: number; y: number; z: number; scale: number; yaw: number }[] = [];
  for (const cell of floor.values()) {
    if (++batch % 512 === 0) yield;
    const r = hash2(cell.x, cell.y, seed ^ 0x63727973);
    const perch = cell.z - cell.base >= 12 || cell.z - cell.base <= -12;
    if (!(perch ? r < 0.07 : r < 0.004) || wetTiles.has(caveTileKey(cell.x, cell.y)) ||
      plazaTiles.has(caveTileKey(cell.x, cell.y)) || !isLevel(cell)) continue;
    const key = caveTileKey(cell.x, cell.y);
    if (tunnelTiles.has(key) || overpassTiles.has(key) || decks.has(key) || mainPassage.has(key) || shaftRing.has(key)) continue;
    const scale = 0.5 + r * 6;
    if ([...springs, ...wards].some(point => point && Math.hypot(cell.x + 6 - point.x, cell.y + 6 - point.y) < 42)) continue;
    if (scale >= CRYSTAL_SOLID && ![-1, 0, 1].every(dy => [-1, 0, 1].every(dx =>
      floor.has(caveTileKey(cell.x + dx * CAVE_TILE, cell.y + dy * CAVE_TILE))))) continue;
    crystals.push({ x: cell.x + 6, y: cell.y + 6, z: cell.z, scale, yaw: r * 90 });
  }
  for (const [i, wing] of wings.entries()) {
    crystals.push({ x: wing.x - 28, y: wing.y - 28, z: wing.z, scale: 0.85, yaw: i * 37 });
    crystals.push({ x: wing.x + 29, y: wing.y - 26, z: wing.z, scale: 0.65, yaw: i * 53 + 20 });
  }
  crystals.push(...undercroftCrystals);

  const drips = world.water.filter(({ x, y }) => hash2(x, y, seed ^ 0x64726970) < 0.05)
    .map(({ x, y }) => ({ x: x + 6, y: y + 6, phase: Math.floor(hash2(y, x, seed) * 240) }));

  const blocked = new Set<number>();
  const block = (x: number, y: number, radius: number) => {
    for (let dy = -radius; dy <= radius; dy += CAVE_TILE / 2) {
      for (let dx = -radius; dx <= radius; dx += CAVE_TILE / 2) {
        const key = caveTileKey(x + dx, y + dy);
        const cell = floor.get(key);
        if (cell && Math.hypot(cell.x + 6 - x, cell.y + 6 - y) < radius) blocked.add(key);
      }
    }
  };
  for (const pillar of world.pillars) block(pillar.x, pillar.y, pillar.radius + 2);
  for (const ruin of ruins) if (ruin.kind === "column" || ruin.kind === "fountain") block(ruin.x, ruin.y, ruin.kind === "column" ? 9 : 11);
  for (const spring of springs) if (spring.kind === "fountain") block(spring.x, spring.y, 11);
  for (const prop of world.decor) block(prop.x, prop.y, DECOR_HALF + 2);
  for (const ward of wards) if (ward) block(ward.x, ward.y, WARD_HALF + 2);
  block(sluice.x, sluice.y, WARD_HALF + 2);
  for (const crystal of crystals) if (crystal.scale >= CRYSTAL_SOLID) block(crystal.x, crystal.y, crystal.scale * CRYSTAL_RADIUS + 2);

  const potTiles = new Map<number, (typeof world.pots)[number]>();
  for (const pot of world.pots) {
    for (const [dx, dy] of [[-5, -5], [5, -5], [-5, 5], [5, 5]]) potTiles.set(caveTileKey(pot.x + dx, pot.y + dy), pot);
  }

  yield;
  const traps = placeCaveTraps({
    seed, from: CRYPT_FROM, key: caveTileKey, regions, floor, decks, mainPassage, built,
    occupied: key => blocked.has(key) || potTiles.has(key) || wetTiles.has(key) || plazaTiles.has(key),
    doors: cryptCells,
    halls: regions.flatMap((region, index) => region.crypt && index !== graph.sanctumIndex
      ? [{ index, x: region.x, y: region.origin, width: rooms[index].chamberWidth, depth: rooms[index].chamberDepth }] : []),
    stairBands,
  });

  const trapTiles = new Set(traps.flatMap(trap => [...trap.plates, ...trap.lane, ...trap.path, ...(trap.plate ? [trap.plate] : [])])
    .map(cell => caveTileKey(cell.x, cell.y)));
  const landmarks = [...springs, ...wards.filter(w => w !== null), sluice, ...world.decor, ...ruins, ...world.pots];
  for (const cell of world.floor.values()) {
    if (++batch % 512 === 0) yield;
    const { x, y, z } = cell;
    const key = caveTileKey(x, y);
    if (wetTiles.has(key) || plazaTiles.has(key) || tunnelTiles.has(key) || overpassTiles.has(key) || decks.has(key) ||
      mainPassage.has(key) || blocked.has(key) || potTiles.has(key) || trapTiles.has(key) || crossingTiles.has(key)) continue;
    if (y > world.halfLength - 72) continue;
    let wall = -1, steep = false;
    for (let i = 0; i < NEIGHBOR_KEYS.length; i++) {
      const neighbor = world.floor.get(key + NEIGHBOR_KEYS[i]);
      if (!neighbor) {
        if (wall < 0) wall = i;
      } else if (Math.abs(neighbor.z - z) > 4) {
        steep = true;
        break;
      }
    }
    if (steep) continue;
    const r = hash2(x, y, seed ^ 0x636c7574);
    const patch = hash2(Math.floor(x / 48), Math.floor(y / 48), seed ^ 0x72756262);
    if (wall < 0) {
      if (r > 0.05 * patch || landmarks.some(point => Math.hypot(x + 6 - point.x, y + 6 - point.y) < 18)) continue;
      growth.push({ x: x + 6, y: y + 6, z, kind: "scree", variant: Math.floor(r * 997) % 3, scale: 0.6 + patch * 0.4 });
      continue;
    }
    if (r > 0.22 + patch * 0.34) continue;
    if (landmarks.some(point => Math.hypot(x + 6 - point.x, y + 6 - point.y) < 18)) continue;
    const isCrypt = built.has(key);
    const pick = hash2(y, x, seed ^ 0x6b696e64);
    const kind: CaveGrowth = isCrypt ? (pick < 0.55 ? "bones" : "scree")
      : pick < 0.08 ? "bones" : pick < 0.55 ? "stalagmite" : "scree";
    const [dx, dy] = [[1, 0], [-1, 0], [0, 1], [0, -1]][wall];
    growth.push({
      x: x + 6 + dx * 2.5, y: y + 6 + dy * 2.5, z, kind,
      variant: Math.floor(r * 97) % 3, scale: kind === "stalagmite" ? 0.7 + patch * 0.5 : 0.8 + r * 1.5,
    });
  }

  yield;
  const scenery = {
    growth: bucketCaveScenery(growth),
    water: bucketCaveScenery(world.water),
    plants: bucketCaveScenery(world.plants),
    decor: bucketCaveScenery(world.decor),
    pillars: bucketCaveScenery(world.pillars),
    pots: bucketCaveScenery(world.pots),
    secrets: bucketCaveScenery(world.secrets),
    springs: bucketCaveScenery(springs),
    falls: bucketCaveScenery(falls),
    minnows: bucketCaveScenery(minnows),
    ruins: bucketCaveScenery(ruins),
    wards: bucketCaveScenery(wards.filter(w => w !== null)),
    crystals: bucketCaveScenery(crystals),
    drips: bucketCaveScenery(drips),
    lamps: bucketCaveScenery(lamps),
  };

  const chest = { x: sanctumRegion.x, y: world.halfLength - 18 };

  // Build directional CaveGate barriers ONLY for gated graph edges!
  // Open optional wings and flanking shortcuts remain unobstructed.
  const gates: CaveGate[] = [];
  const makeGate = (regionIndex: number, toRegion: number, axis: "ew" | "ns", x: number, y: number, halfSpan: number, crypt: boolean): CaveGate => {
    const tiles = new Set<number>();
    if (axis === "ew") {
      for (let gx = x - halfSpan; gx < x + halfSpan; gx += CAVE_TILE) {
        for (const gy of [y, y + CAVE_TILE]) {
          const k = caveTileKey(gx, gy);
          if (floor.has(k)) tiles.add(k);
        }
      }
    } else {
      for (let gy = y - halfSpan; gy < y + halfSpan; gy += CAVE_TILE) {
        for (const gx of [x, x + CAVE_TILE]) {
          const k = caveTileKey(gx, gy);
          if (floor.has(k)) tiles.add(k);
        }
      }
    }
    const z = floor.get(caveTileKey(x, y))?.z ?? regions[regionIndex].level;
    return { regionIndex, toRegion, axis, x, y, z, halfSpan, tiles, crypt };
  };

  for (const edge of graph.edges) {
    yield;
    if (edge.oneWay || edge.kind === "drop" || edge.kind === "skybridge") continue;
    if (!edge.gated && !edge.lock) continue;
    const fromRegion = regions[edge.from];
    const toRegion = regions[edge.to];
    const fromRoom = rooms[edge.from];
    const toRoom = rooms[edge.to];
    let gate: CaveGate;
    if (edge.dir === "N") {
      const gy = fromRegion.origin + fromRoom.halfLength - CAVE_TILE;
      gate = makeGate(edge.from, edge.to, "ew", fromRegion.x, gy, NECK_HALF_WIDTH, fromRegion.crypt && built.has(caveTileKey(fromRegion.x, gy - 3)));
    } else if (edge.dir === "S") {
      const gy = fromRegion.origin - fromRoom.halfLength;
      gate = makeGate(edge.from, edge.to, "ew", fromRegion.x, gy, NECK_HALF_WIDTH, fromRegion.crypt && built.has(caveTileKey(fromRegion.x, gy + 3)));
    } else if (edge.dir === "E") {
      const gx = fromRegion.x + fromRoom.halfWidthX - CAVE_TILE;
      gate = makeGate(edge.from, edge.to, "ns", gx, fromRegion.origin, NECK_HALF_WIDTH, fromRegion.crypt);
    } else {
      const gx = fromRegion.x - fromRoom.halfWidthX;
      gate = makeGate(edge.from, edge.to, "ns", gx, fromRegion.origin, NECK_HALF_WIDTH, fromRegion.crypt);
    }
    if (edge.lock) gate.lock = edge.lock;
    gate.dir = edge.dir;
    if (edge.openFromFar) {
      gate.openFromFar = true;
      gate.unbarred = false;
      // Place the unbar lever just inside `toRegion` near the incoming mouth, settled onto a 3×3 dry patch.
      const enterDir = OPPOSITE[edge.dir];
      let lx = toRegion.x;
      let ly = toRegion.origin;
      if (enterDir === "S") { lx = toRegion.x - 28; ly = toRegion.origin - toRoom.chamberDepth + 24; }
      else if (enterDir === "N") { lx = toRegion.x - 28; ly = toRegion.origin + toRoom.chamberDepth - 24; }
      else if (enterDir === "W") { lx = toRegion.x - toRoom.chamberWidth + 24; ly = toRegion.origin - 28; }
      else { lx = toRegion.x + toRoom.chamberWidth - 24; ly = toRegion.origin - 28; }
      const leverClear = (sx: number, sy: number) => [-12, 0, 12].every(dx => [-12, 0, 12].every(dy => {
        const k = caveTileKey(sx + dx, sy + dy);
        const c = floor.get(k);
        return !!c && Math.abs(c.z - toRegion.level) <= CAVE_STEP && !wetTiles.has(k) && !blocked.has(k);
      }));
      if (!leverClear(lx, ly)) {
        const dx = toRegion.x - lx, dy = toRegion.origin - ly;
        for (let step = 1; step <= 14; step++) {
          const tx = Math.round(lx + (dx * step) / 14);
          const ty = Math.round(ly + (dy * step) / 14);
          if (leverClear(tx, ty)) {
            lx = tx;
            ly = ty;
            break;
          }
        }
      }
      const lz = floor.get(caveTileKey(lx, ly))?.z ?? toRegion.level;
      gate.lever = { x: lx, y: ly, z: lz };
      block(lx, ly, WARD_HALF + 2);
    }
    gates.push(gate);
  }

  return {
    style: CAVE_STYLES[styleIndex] ?? CAVE_STYLES[0],
    archetype: graph.archetype as CaveArchetype,
    graph,
    edges: graph.edges,
    drops,
    skybridges,
    sideZones,
    skylights,
    shaft,
    rooms, regions, gates, galleryLinks, tunnels, wings, overpasses, mainPassage, tunnelTiles, overpassTiles, built, cryptCells, world, blocked, potTiles, springs, falls, minnows, ruins, wards, chest, sluice, scenery, traps,
    /** The crypt's north-south stair bands (tile keys and walk line), kept so tests can check each stair on its own. */
    stairBands,
    trapAvoid: new Set(traps.flatMap(trap => [...trap.plates, ...(trap.kind === "collapse" ? trap.lane : [])]
      .map(cell => caveTileKey(cell.x, cell.y)))),
    collapses: 0,
  };
}

/** Half-extents of the cavern furniture a walker bumps into (drawn in render.ts at these sizes). */
const DECOR_HALF = 7;
const WARD_HALF = 8;
/** Crystal clusters this large or larger are solid, out to this radius per unit of scale. */
const CRYSTAL_SOLID = 0.6;
const CRYSTAL_RADIUS = 3.5;

/**
 * Whether (x, y) falls inside a solid piece of cavern furniture: a brazier or
 * shrine, an unbroken pot, a ward stone, the sluice lever or a crystal cluster.
 * Shots fly past these; only walkers collide.
 */
export function caveBodyAt(cave: Pick<TileStage, "gates" | "scenery" | "sluice">, x: number, y: number): boolean {
  const { scenery, sluice } = cave;
  for (const prop of nearbyCaveScenery(scenery.decor, x, y, 10)) {
    if (Math.abs(x - prop.x) < DECOR_HALF && Math.abs(y - prop.y) < DECOR_HALF - 1) return true;
  }
  for (const ward of nearbyCaveScenery(scenery.wards, x, y, 10)) {
    if (Math.abs(x - ward.x) < WARD_HALF && Math.abs(y - ward.y) < WARD_HALF - 2) return true;
  }
  if (Math.abs(x - sluice.x) < WARD_HALF && Math.abs(y - sluice.y) < WARD_HALF - 2) return true;
  for (const gate of cave.gates) {
    if (gate.lever && Math.abs(x - gate.lever.x) < WARD_HALF && Math.abs(y - gate.lever.y) < WARD_HALF - 2) return true;
  }
  for (const pot of nearbyCaveScenery(scenery.pots, x, y, 10)) {
    if (!pot.broken && Math.hypot(x - pot.x, y - pot.y) < 5.5) return true;
  }
  for (const crystal of nearbyCaveScenery(scenery.crystals, x, y, 10)) {
    if (crystal.scale >= CRYSTAL_SOLID && Math.hypot(x - crystal.x, y - crystal.y) < crystal.scale * CRYSTAL_RADIUS) return true;
  }
  return false;
}
