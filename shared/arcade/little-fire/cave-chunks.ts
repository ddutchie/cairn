import type { Mesh3D, Tri3D } from "../pixel/raster3d";
import { hash2 } from "../pixel/terrain";
import { CAVE_TILE, caveCellKey, caveTileKey } from "./cave";
import { caveGrowthMesh, type CaveGrowth } from "./cave-habitats";
import { CAVE_STEP } from "./cave-relief";
import { nearbyCaveScenery } from "./cave-scenery";
import type { CaveLayout, TileStage } from "./stage";

/** Tiles per chunk side. 4 tiles = 48 units: small enough to cull, big enough to batch. */
export const CAVE_CHUNK_TILES = 4;
export const CAVE_CHUNK = CAVE_CHUNK_TILES * CAVE_TILE;

type Rgb = readonly [number, number, number];
/** `base` is the level of the chamber or stair tread the cell belongs to. */
type FloorCell = { x: number; y: number; z: number; base: number };

export interface CaveChunkInput {
  floor: ReadonlyMap<number, FloorCell>;
  /** Crypt tiles: dressed stone walls, flagstones and retaining walls instead of raw rock. */
  built: ReadonlySet<number>;
  /** Bridge decks over the passage: baked into their own layer, which the renderer drops while the hero is under one. */
  decks: ReadonlyMap<number, FloorCell>;
  /** World `halfLength`: the far wall of the last chamber is left open for the chest view. */
  halfLength: number;
  /** No walls round it, and the tiles left out of it (`TileStage`). */
  open?: boolean;
  bare?: ReadonlySet<number>;
  floorRgb: Rgb;
  wallRgb: Rgb;
  trimRgb: Rgb;
  /** Wall growth kind follows the cave style. */
  prop: string;
  /** Renderer seed for per-tile shade and crag rolls (unchanged from the per-tile renderer). */
  seed: number;
  /** Tiles behind a sealed secret wall stay out of the mesh until it breaks. */
  hidden: (x: number, y: number) => boolean;
  /** Lake cells emptied by the sluice lose their water and plants. */
  drained: (x: number, y: number) => boolean;
  surfaceZ: (x: number, y: number) => number;
  water: ReadonlyMap<number, { x: number; y: number }[]>;
  plants: ReadonlyMap<number, { x: number; y: number }[]>;
  growth: ReadonlyMap<number, { x: number; y: number; z: number; kind: CaveGrowth; variant: number; scale: number }[]>;
}

export interface CaveChunkLayer {
  mesh: Mesh3D;
  emit: number;
  spec: number;
  shin: number;
  /** A bridge deck: left out while the hero walks beneath it. */
  deck?: boolean;
}

export interface CaveChunk {
  /** Chunk centre: the mesh is built relative to it so its bounding sphere culls tightly. */
  x: number;
  y: number;
  /** Rock (matte), glowing fungi (emissive) and water (specular): one draw call each. */
  layers: CaveChunkLayer[];
}

/**
 * Static cavern terrain for one chunk: floor quads, step risers, wall slabs,
 * crags and their hanging growth, as one mesh. Built once and drawn through
 * the packed-mesh path, it replaces ~30 map lookups, ~14 `drawBox`/`drawTri`
 * calls and a closure per visible tile per frame. Mirrors the old per-tile
 * output: same colours, same hash rolls, same face shading as `drawBox`.
 */
/**
 * Heights of the flat overlays above a floor: each its own, so where two meet
 * (a nosing and a cliff lip at a corner) neither shares the other's plane.
 */
/** How thick a stage with open sides looks. */
const OPEN_EDGE = 15;
const JOINT = 0.03, NOSING = 0.05, LIP = 0.07, COPING = 0.09;

/** Shade of a cliff band whose top sits at `top` under a lip at `z`: full for the first 12 units, down to 55% 66 units down. */
function cliffDepthShade(z: number, top: number): number {
  return 1 - 0.45 * Math.min(1, Math.max(0, z - top - 12) / 54);
}

export function bakeCaveChunk(input: CaveChunkInput, column: number, row: number): CaveChunk | null {
  const { floor, halfLength, seed, hidden } = input;
  const [fr, fg, fb] = input.floorRgb;
  const [wr, wg, wb] = input.wallRgb;
  const [tr, tg, tb] = input.trimRgb;
  const tile = CAVE_TILE;
  const ox = (column + 0.5) * CAVE_CHUNK, oy = (row + 0.5) * CAVE_CHUNK;
  const rock: Tri3D[] = [], glow: Tri3D[] = [], wet: Tri3D[] = [], span: Tri3D[] = [];
  let tris = rock;

  /** One triangle wound so its normal faces (nx, ny, nz), as the packed-mesh backface cull expects. */
  const tri = (ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number, r: number, g: number, b: number, nx: number, ny: number, nz: number) => {
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az, e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const facing = (e1y * e2z - e1z * e2y) * nx + (e1z * e2x - e1x * e2z) * ny + (e1x * e2y - e1y * e2x) * nz;
    if (facing === 0) return;
    const [px, py, pz, qx, qy, qz] = facing > 0 ? [bx, by, bz, cx, cy, cz] : [cx, cy, cz, bx, by, bz];
    tris.push({ ax: ax - ox, ay: ay - oy, az, bx: px - ox, by: py - oy, bz: pz, cx: qx - ox, cy: qy - oy, cz: qz,
      r: clamp8(r), g: clamp8(g), b: clamp8(b) });
  };
  /** Quad a→b→c→d (either winding) facing (nx, ny, nz). */
  const quad = (a: number[], b: number[], c: number[], d: number[], r: number, g: number, bl: number,
    nx: number, ny: number, nz: number) => {
    tri(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], r, g, bl, nx, ny, nz);
    tri(a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2], r, g, bl, nx, ny, nz);
  };
  /** `Framebuffer3D.drawBox` faces (top + four sides, no bottom) with its 0.84 / 0.72 side shading. */
  const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, g: number, b: number) => {
    if (z1 <= z0) return;
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], r, g, b, 0, 0, 1);
    const yr = Math.round(r * 0.84), yg = Math.round(g * 0.84), yb = Math.round(b * 0.84);
    quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], yr, yg, yb, 0, -1, 0);
    quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], yr, yg, yb, 0, 1, 0);
    const xr = Math.round(r * 0.72), xg = Math.round(g * 0.72), xb = Math.round(b * 0.72);
    quad([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], xr, xg, xb, -1, 0, 0);
    quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], xr, xg, xb, 1, 0, 0);
  };
  /** A growth mesh placed as `drawCaveGrowth` would; fungi go to the emissive layer. */
  const growth = (kind: CaveGrowth, x: number, y: number, z: number, variant: number, scale: number, yaw = 0, lod = false) => {
    const out = kind === "fungi" ? glow : rock;
    const mesh = caveGrowthMesh(kind, variant);
    const c = Math.cos(yaw) * scale, s = Math.sin(yaw) * scale;
    for (const t of (lod ? mesh.lod ?? mesh : mesh).tris) {
      out.push({
        ax: t.ax * c - t.ay * s + x - ox, ay: t.ax * s + t.ay * c + y - oy, az: t.az * scale + z,
        bx: t.bx * c - t.by * s + x - ox, by: t.bx * s + t.by * c + y - oy, bz: t.bz * scale + z,
        cx: t.cx * c - t.cy * s + x - ox, cy: t.cx * s + t.cy * c + y - oy, cz: t.cz * scale + z,
        r: t.r, g: t.g, b: t.b, finish: t.finish,
      });
    }
  };

  const { bare } = input;
  const cellAt = (x: number, y: number) => {
    const key = caveTileKey(x, y);
    return bare?.has(key) ? undefined : floor.get(key);
  };
  const open = (cell: FloorCell | undefined): cell is FloorCell => !!cell && !hidden(cell.x + 6, cell.y + 6);
  /** Whether the tile at (x, y) is baked with a far (north) wall along its north edge. */
  const farWallAt = (x: number, y: number) => {
    const cell = cellAt(x, y);
    return open(cell) && !cellAt(x, y + tile) && y + tile !== halfLength;
  };
  /** Whether the tile at (x, y) is baked with a side wall toward `side` (−1 west, 1 east). */
  const sideWallAt = (x: number, y: number, side: number) => open(cellAt(x, y)) && !cellAt(x + side * tile, y);
  // Walls rise in runs three tiles long with a little per-tile grain, so the
  // rock reads as solid masses rather than a row of random teeth.
  // Deeper halls are taller: the walls gain height as the cavern descends.
  // Crypt walls are dressed to one height, so their tops run level.
  const isBuilt = (x: number, y: number) => input.built.has(caveTileKey(x, y));
  const wallHeight = (x: number, y: number, base: number) => base + Math.min(14, -base / 8) + (isBuilt(x, y) ? 26 :
    17 + Math.floor(hash2(Math.floor(y / 36), Math.floor(x / 36), seed ^ 0x77616c6c) * 4) * 3 + hash2(y, x, seed) * 2);
  /** Dressed stone: the wall colour lifted toward the trim. */
  const [sr, sg, sb] = [wr * 0.8 + tr * 0.2 + 18, wg * 0.8 + tg * 0.2 + 18, wb * 0.8 + tb * 0.2 + 18];
  /** Flagstones: between the floor and the dressed stone. */
  const [pr, pg, pb] = [fr * 0.55 + sr * 0.45 + 6, fg * 0.55 + sg * 0.45 + 6, fb * 0.55 + sb * 0.45 + 6];
  /**
   * Side faces of neighbouring wall slabs are buried in each other up to the
   * shorter slab's height; only the part that sticks out is emitted.
   */
  const sideFace = (a: number[], b: number[], from: number, to: number, r: number, g: number, bl: number,
    nx: number, ny: number) => {
    if (to <= from) return;
    quad([a[0], a[1], from], [b[0], b[1], from], [b[0], b[1], to], [a[0], a[1], to], r, g, bl, nx, ny, 0);
  };
  /** A wall slab: top, the face toward the floor, and the two ends above their neighbours. */
  const slab = (x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, r: number, g: number, b: number,
    face: "x0" | "x1" | "y0", endLow: number, endHigh: number) => {
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], r, g, b, 0, 0, 1);
    const yr = Math.round(r * 0.84), yg = Math.round(g * 0.84), yb = Math.round(b * 0.84);
    const xr = Math.round(r * 0.72), xg = Math.round(g * 0.72), xb = Math.round(b * 0.72);
    if (face === "y0") {
      // Far wall: the front faces the camera; its ends meet the next slab along x.
      sideFace([x0, y0], [x1, y0], z0, z1, yr, yg, yb, 0, -1);
      sideFace([x0, y0], [x0, y1], Math.max(z0, endLow), z1, xr, xg, xb, -1, 0);
      sideFace([x1, y0], [x1, y1], Math.max(z0, endHigh), z1, xr, xg, xb, 1, 0);
    } else {
      // Side wall: the face toward the floor, ends meet the next slab along y.
      const fx = face === "x0" ? x0 : x1;
      sideFace([fx, y0], [fx, y1], z0, z1, xr, xg, xb, face === "x0" ? -1 : 1, 0);
      sideFace([x0, y0], [x1, y0], Math.max(z0, endLow), z1, yr, yg, yb, 0, -1);
      sideFace([x0, y1], [x1, y1], Math.max(z0, endHigh), z1, yr, yg, yb, 0, 1);
    }
  };

  // Water is opaque: the floor under it is never seen, so it is not filled twice.
  const wetKeys = new Set<number>();
  for (const { x, y } of nearbyCaveScenery(input.water, ox, oy, CAVE_CHUNK)) {
    if (!input.drained(x, y)) wetKeys.add(caveTileKey(x, y));
  }
  const dry = (cell: FloorCell) => !wetKeys.has(caveTileKey(cell.x, cell.y));
  /** Higher ground reads lighter, pits darker: the camera is steep, so tone carries the height. */
  const heightTone = (z: number) => Math.round(Math.max(-24, Math.min(24, z)) * 1.1);
  const cliffAbove = (cell: FloorCell) => [[tile, 0], [-tile, 0], [0, tile], [0, -tile]]
    .some(([dx, dy]) => (cellAt(cell.x + dx, cell.y + dy)?.z ?? cell.z) - cell.z > CAVE_STEP);
  const cliffBelow = (cell: FloorCell) => [[tile, 0], [-tile, 0], [0, tile], [0, -tile]]
    .some(([dx, dy]) => cell.z - (cellAt(cell.x + dx, cell.y + dy)?.z ?? cell.z) > CAVE_STEP);
  const atCliff = (cell: FloorCell) => cliffAbove(cell) || cliffBelow(cell);
  const baseColumn = column * CAVE_CHUNK_TILES, baseRow = row * CAVE_CHUNK_TILES;
  for (let r = 0; r < CAVE_CHUNK_TILES; r += 2) {
    for (let c = 0; c < CAVE_CHUNK_TILES; c += 2) {
      // Flat 2×2 patches share one quad: on screen a tile is ~8 px, so the
      // per-triangle cost, not the fill, is what the floor pays for.
      const block = [0, 1, 2, 3].map(i => {
        const key = caveCellKey(baseColumn + c + (i & 1), baseRow + r + (i >> 1));
        return bare?.has(key) ? undefined : floor.get(key);
      });
      const first = block[0];
      if (first && block.every(cell => open(cell) && cell.z === first.z && dry(cell) && !atCliff(cell))) {
        const { x, y, z } = first;
        const shade = Math.round(hash2(x, y, seed) * 14) - 7 + heightTone(z);
        if (block.every(cell => isBuilt(cell!.x, cell!.y))) {
          // One flagstone, its joint along the south and west edges.
          quad([x, y, z], [x + 2 * tile, y, z], [x + 2 * tile, y + 2 * tile, z], [x, y + 2 * tile, z],
            pr + shade, pg + shade, pb + shade, 0, 0, 1);
          flagJoints(x, y, z, 2 * tile);
        } else {
          quad([x, y, z], [x + 2 * tile, y, z], [x + 2 * tile, y + 2 * tile, z], [x, y + 2 * tile, z],
            fr + shade, fg + shade, fb + shade, 0, 0, 1);
        }
        for (const cell of block) bakeEdges(cell!, false);
      } else {
        for (const cell of block) if (open(cell)) bakeEdges(cell, true);
      }
    }
  }

  /** The mortar joint along a flagstone's south and west edges. */
  function flagJoints(x: number, y: number, z: number, size: number): void {
    const j = 0.8, k = 0.62;
    quad([x, y, z + JOINT], [x + size, y, z + JOINT], [x + size, y + j, z + JOINT], [x, y + j, z + JOINT], pr * k, pg * k, pb * k, 0, 0, 1);
    quad([x, y + j, z + JOINT], [x + j, y + j, z + JOINT], [x + j, y + size, z + JOINT], [x, y + size, z + JOINT], pr * k, pg * k, pb * k, 0, 0, 1);
  }

  /**
   * Dressing on a crypt wall's face, the run from (ax, ay) to (bx, by) with
   * the room toward (nx, ny): a dark plinth, a cornice under the top, a
   * pilaster every third tile and a lit niche every fourth.
   */
  function dress(ax: number, ay: number, bx: number, by: number, nx: number, ny: number, height: number, step: number,
    base: number): void {
    const beat = (n: number) => ((step % n) + n) % n;
    const lo = (a: number, b: number) => Math.min(a, b), hi = (a: number, b: number) => Math.max(a, b);
    const out = (d: number) => [nx * d, ny * d];
    const [ox1, oy1] = out(0.3), [ox2, oy2] = out(1.2);
    // Plinth: a darker course along the foot of the wall.
    // From the floor up, not below it (at a step down, an end face below the floor
    // would share the riser's plane), and just under a tread's height (3) on top.
    box(lo(ax, bx + ox1), lo(ay, by + oy1), base, hi(ax, bx + ox1), hi(ay, by + oy1), base + 2.8, sr * 0.7, sg * 0.7, sb * 0.7);
    // Cornice: a lit moulding standing out under the wall top.
    box(lo(ax, bx + ox2), lo(ay, by + oy2), height - 3, hi(ax, bx + ox2), hi(ay, by + oy2), height - 1.5,
      tr * 0.35 + sr * 0.7, tg * 0.35 + sg * 0.7, tb * 0.35 + sb * 0.7);
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    const tx = (bx - ax) / tile, ty = (by - ay) / tile;
    if (beat(3) === 0) {
      // Pilaster: a square pier proud of the wall, with a capital.
      const [px, py] = out(2.2);
      const x0 = lo(mx - tx * 2, mx - tx * 2 + px), x1 = hi(mx + tx * 2, mx + tx * 2 + px);
      const y0 = lo(my - ty * 2, my - ty * 2 + py), y1 = hi(my + ty * 2, my + ty * 2 + py);
      // Up to the capital's underside: a top at the capital's height would share its plane.
      box(lo(x0, x1), lo(y0, y1), base, hi(x0, x1), hi(y0, y1), height - 5, sr + 8, sg + 8, sb + 8);
      const [cx, cy] = out(3);
      box(lo(mx - tx * 2.6, mx + tx * 2.6 + cx), lo(my - ty * 2.6, my + ty * 2.6 + cy), height - 5,
        hi(mx - tx * 2.6, mx + tx * 2.6 + cx), hi(my - ty * 2.6, my + ty * 2.6 + cy), height - 3, sr + 14, sg + 14, sb + 14);
    } else if (beat(4) === 2) {
      // Niche: a dark recess with a candle burning on its sill.
      const [dx, dy] = out(0.15);
      const x0 = mx - tx * 2.5 + dx, x1 = mx + tx * 2.5 + dx, y0 = my - ty * 2.5 + dy, y1 = my + ty * 2.5 + dy;
      quad([x0, y0, base + 6], [x1, y1, base + 6], [x1, y1, base + 15], [x0, y0, base + 15], 22, 18, 20, nx, ny, 0);
      const [sx, sy] = out(1.2);
      box(lo(x0, x1 + sx), lo(y0, y1 + sy), base + 5, hi(x0, x1 + sx), hi(y0, y1 + sy), base + 6, sr + 10, sg + 10, sb + 10);
      tris = glow;
      const [gx, gy] = out(0.8);
      box(mx + gx - 0.6, my + gy - 0.6, base + 6, mx + gx + 0.6, my + gy + 0.6, base + 8.5, 255, 214, 140);
      tris = rock;
    }
  }

  function bakeEdges(cell: FloorCell, withFloor: boolean): void {
    const { x, y, z, base } = cell;
    /** The footing under the walls: a little below this cell's chamber floor. */
    const footing = Math.min(z, base) - (input.open ? OPEN_EDGE : 3);
    const south = cellAt(x, y - tile);
    const west = cellAt(x - tile, y);
    const east = cellAt(x + tile, y);
    const north = cellAt(x, y + tile);
    // Step risers face down-slope toward the lower neighbour.
    const dressed = isBuilt(x, y);
    const riser = (neighborZ: number, ax: number, ay: number, bx: number, by: number, nx: number, ny: number) => {
      if (neighborZ >= z) return;
      if (dressed && z - neighborZ > CAVE_STEP) {
        // A retaining wall: level courses of dressed stone under a lit coping.
        for (let course = neighborZ, i = 0; course < z; course += 4, i++) {
          const top = Math.min(z, course + 4);
          // Darker the further below the coping, like the cliff strata below.
          const k = ((i & 1) ? 0.8 : 0.9) * cliffDepthShade(z, top);
          quad([ax, ay, course], [bx, by, course], [bx, by, top], [ax, ay, top], sr * k, sg * k, sb * k, nx, ny, 0);
        }
        const inX = -nx * 2, inY = -ny * 2;
        quad([ax, ay, z + COPING], [bx, by, z + COPING], [bx + inX, by + inY, z + COPING], [ax + inX, ay + inY, z + COPING],
          tr * 0.45 + sr * 0.6, tg * 0.45 + sg * 0.6, tb * 0.45 + sb * 0.6, 0, 0, 1);
        return;
      }
      if (z - neighborZ <= CAVE_STEP) {
        // A tread: the step face takes the floor's colour, a shade darker.
        const k = 0.72;
        quad([ax, ay, neighborZ], [bx, by, neighborZ], [bx, by, z], [ax, ay, z],
          (fr + heightTone(z)) * k, (fg + heightTone(z)) * k, (fb + heightTone(z)) * k, nx, ny, 0);
        // A pale nosing along the edge, so a flight of steps reads from above.
        const inX = -nx * 1.5, inY = -ny * 1.5;
        quad([ax, ay, z + NOSING], [bx, by, z + NOSING], [bx + inX, by + inY, z + NOSING], [ax + inX, ay + inY, z + NOSING],
          tr * 0.3 + fr * 0.85, tg * 0.3 + fg * 0.85, tb * 0.3 + fb * 0.85, 0, 0, 1);
        return;
      }
      // A cliff face: banded strata, so a tall drop reads as rock, not a seam. Bands darken the further they sit
      // below the lip, so a deep drop (the Great Shaft's) falls away into shadow rather than reading as a wall.
      for (let base = neighborZ; base < z; base += 6) {
        const top = Math.min(z, base + 6);
        const band = ((Math.floor(base / 6) & 1) ? 0.78 : 0.95) * cliffDepthShade(z, top);
        const grit = hash2(ax + base, ay, seed ^ 0x5157) * 10 - 5;
        quad([ax, ay, base], [bx, by, base], [bx, by, top], [ax, ay, top],
          wr * band + grit, wg * band + grit, wb * band + grit, nx, ny, 0);
      }
      // The lit lip along the top edge of the drop.
      const inX = -nx * 2, inY = -ny * 2;
      quad([ax, ay, z + LIP], [bx, by, z + LIP], [bx + inX, by + inY, z + LIP], [ax + inX, ay + inY, z + LIP],
        tr * 0.55 + fr * 0.45, tg * 0.55 + fg * 0.45, tb * 0.55 + fb * 0.45, 0, 0, 1);
    };
    riser(south?.z ?? footing, x, y, x + tile, y, 0, -1);
    riser(west?.z ?? footing, x, y + tile, x, y, -1, 0);
    riser(east?.z ?? footing, x + tile, y, x + tile, y + tile, 1, 0);
    riser(north?.z ?? footing, x + tile, y + tile, x, y + tile, 0, 1);
    if (withFloor && dry(cell)) {
      // Floor at the foot of a cliff sits in its shadow.
      if (dressed) {
        // Flagstones span two tiles: shade by the stone, joints on its edges.
        const sx = Math.floor(x / (2 * tile)) * 2 * tile, sy = Math.floor(y / (2 * tile)) * 2 * tile;
        const shade = Math.round(hash2(sx, sy, seed) * 14) - 7 + heightTone(z) - (cliffAbove(cell) ? 16 : 0);
        quad([x, y, z], [x + tile, y, z], [x + tile, y + tile, z], [x, y + tile, z], pr + shade, pg + shade, pb + shade, 0, 0, 1);
        const j = 0.8, k = 0.62;
        if (y === sy) quad([x, y, z + JOINT], [x + tile, y, z + JOINT], [x + tile, y + j, z + JOINT], [x, y + j, z + JOINT], pr * k, pg * k, pb * k, 0, 0, 1);
        const jy = y === sy ? y + j : y;
        if (x === sx) quad([x, jy, z + JOINT], [x + j, jy, z + JOINT], [x + j, y + tile, z + JOINT], [x, y + tile, z + JOINT], pr * k, pg * k, pb * k, 0, 0, 1);
      } else {
        const shade = Math.round(hash2(x, y, seed) * 14) - 7 + heightTone(z) - (cliffAbove(cell) ? 16 : 0);
        quad([x, y, z], [x + tile, y, z], [x + tile, y + tile, z], [x, y + tile, z], fr + shade, fg + shade, fb + shade, 0, 0, 1);
      }
    }
    if (input.open) return;
    const height = wallHeight(x, y, base);
    // A neighbouring slab on the same wall run hides this slab's end up to its own height.
    const sideRun = (dy: number, side: number) => {
      const ny = y + dy;
      const next = cellAt(x, ny);
      return next && !cellAt(x + side, ny) ? wallHeight(x, ny, next.base) : -Infinity;
    };
    // Where two walls meet at an inner corner the far wall already fills the
    // corner, so a side wall starts past it and a south lip stops short of a
    // side wall: no two faces share a plane (which flickers, most of all in the
    // crypt, where every wall top is the same height).
    const westFrom = farWallAt(x - tile, y - tile) ? y + 6 : y;
    const eastFrom = farWallAt(x + tile, y - tile) ? y + 6 : y;
    const lipFrom = sideWallAt(x - tile, y - tile, 1) ? x + 6 : x;
    const lipTo = sideWallAt(x + tile, y - tile, -1) ? x + tile - 6 : x + tile;
    if (dressed) {
      if (!west) {
        slab(x - 6, westFrom, x, y + tile, footing, height, sr, sg, sb, "x1",
          westFrom > y ? Infinity : sideRun(-tile, -tile), sideRun(tile, -tile));
        dress(x, y, x, y + tile, 1, 0, height, Math.floor(y / tile), z);
      }
      if (!east) {
        slab(x + tile, eastFrom, x + tile + 6, y + tile, footing, height, sr, sg, sb, "x0",
          eastFrom > y ? Infinity : sideRun(-tile, tile), sideRun(tile, tile));
        dress(x + tile, y + tile, x + tile, y, -1, 0, height, Math.floor(y / tile), z);
      }
      if (!south) {
        box(lipFrom, y - 6, footing, lipTo, y, base + 7, sr - 14, sg - 14, sb - 14);
        box(lipFrom, y - 1.5, base + 7, lipTo, y + 0.5, base + 8, tr * 0.4 + sr * 0.6, tg * 0.4 + sg * 0.6, tb * 0.4 + sb * 0.6);
      }
      if (!north && y + tile !== halfLength) {
        const farRun = (dx: number) => {
          const side = cellAt(x + dx, y);
          return side && !cellAt(x + dx, y + tile) ? wallHeight(x + dx, y, side.base) : -Infinity;
        };
        slab(x, y + tile, x + tile, y + tile + 6, footing, height, sr + 6, sg + 6, sb + 6, "y0", farRun(-tile), farRun(tile));
        dress(x + tile, y + tile, x, y + tile, 0, -1, height, Math.floor(x / tile), z);
      }
      return;
    }
    if (!west) {
      slab(x - 6, westFrom, x, y + tile, footing, height, wr, wg, wb, "x1",
        westFrom > y ? Infinity : sideRun(-tile, -tile), sideRun(tile, -tile));
    }
    if (!east) {
      slab(x + tile, eastFrom, x + tile + 6, y + tile, footing, height, wr, wg, wb, "x0",
        eastFrom > y ? Infinity : sideRun(-tile, tile), sideRun(tile, tile));
    }
    if (!south) box(lipFrom, y - 6, footing, lipTo, y, base + 7, wr - 9, wg - 9, wb - 9);
    if (!north && y + tile !== halfLength) {
      const farRun = (dx: number) => {
        const side = cellAt(x + dx, y);
        return side && !cellAt(x + dx, y + tile) && y + tile !== halfLength ? wallHeight(x + dx, y, side.base) : -Infinity;
      };
      slab(x, y + tile, x + tile, y + tile + 6, footing, height, wr + 6, wg + 6, wb + 6, "y0", farRun(-tile), farRun(tile));
      // Broken rock teeth and hanging growth give the far wall depth.
      const crag = hash2(x, y, seed ^ 71);
      if (crag > 0.55) {
        const ridge = 8 + Math.floor(crag * 15);
        box(x + 2, y + tile - 2, height - 3, x + 9, y + tile + 4, height + ridge, wr + 3, wg + 3, wb + 3);
        const kind = input.prop === "roots" || (input.prop === "relic" && crag < 0.82) ? "roots" : "dripstone";
        growth(kind, x + 6, y + tile - 1, height + ridge - 3, Math.min(2, Math.floor(crag * 3)), 0.7 + crag * 0.55);
      }
      if (hash2(y, x, seed ^ 43) > 0.91) box(x + 4, y + tile - 1, height - 9, x + 7, y + tile + 2, height - 4, tr, tg, tb);
    }
  }

  // Bridge decks: a dressed stone span with a parapet along each open side.
  tris = span;
  for (let r = 0; r < CAVE_CHUNK_TILES; r++) {
    for (let c = 0; c < CAVE_CHUNK_TILES; c++) {
      const deck = input.decks.get(caveCellKey(baseColumn + c, baseRow + r));
      if (deck) bakeDeck(deck);
    }
  }
  tris = rock;

  function bakeDeck(deck: FloorCell): void {
    const { x, y, z } = deck;
    const under = z - 5;
    const shade = Math.round(hash2(x, y, seed ^ 0x62726467) * 10) - 5 + heightTone(z) + 10;
    // Flagstones laid across the span, alternate courses a shade apart.
    const course = (Math.floor(x / tile) & 1) ? 6 : 0;
    quad([x, y, z], [x + tile, y, z], [x + tile, y + tile, z], [x, y + tile, z],
      fr + shade + course, fg + shade + course, fb + shade + course, 0, 0, 1);
    const levelWith = (dx: number, dy: number) => {
      const key = caveTileKey(x + dx, y + dy);
      const other = input.decks.get(key) ?? floor.get(key);
      return !!other && Math.abs(other.z - z) <= CAVE_STEP;
    };
    const sides: [number, number, number[], number[], number, number][] = [
      [0, -tile, [x, y], [x + tile, y], 0, -1],
      [0, tile, [x + tile, y + tile], [x, y + tile], 0, 1],
      [-tile, 0, [x, y + tile], [x, y], -1, 0],
      [tile, 0, [x + tile, y], [x + tile, y + tile], 1, 0],
    ];
    for (const [dx, dy, a, b, nx, ny] of sides) {
      if (levelWith(dx, dy)) continue;
      // The span's face: dressed stone with a dark course along the soffit.
      const k = ny ? 0.84 : 0.72;
      quad([a[0], a[1], under + 2], [b[0], b[1], under + 2], [b[0], b[1], z], [a[0], a[1], z],
        (wr + 14) * k, (wg + 14) * k, (wb + 14) * k, nx, ny, 0);
      quad([a[0], a[1], under], [b[0], b[1], under], [b[0], b[1], under + 2], [a[0], a[1], under + 2],
        wr * 0.55, wg * 0.55, wb * 0.55, nx, ny, 0);
      // The parapet: a low wall set in from the edge, its cap lit like a tread nosing.
      const ix = -nx * 2, iy = -ny * 2;
      const x0 = Math.min(a[0], b[0], a[0] + ix), x1 = Math.max(a[0], b[0], a[0] + ix);
      const y0 = Math.min(a[1], b[1], a[1] + iy), y1 = Math.max(a[1], b[1], a[1] + iy);
      box(x0, y0, z, x1, y1, z + 3.5, tr * 0.25 + wr * 0.9, tg * 0.25 + wg * 0.9, tb * 0.25 + wb * 0.9);
    }
  }

  // Static dressing that used to be drawn item by item every frame.
  const inChunk = (x: number, y: number) => x >= ox - CAVE_CHUNK / 2 && x < ox + CAVE_CHUNK / 2
    && y >= oy - CAVE_CHUNK / 2 && y < oy + CAVE_CHUNK / 2;
  const nearby = <T extends { x: number; y: number }>(buckets: ReadonlyMap<number, T[]>) =>
    nearbyCaveScenery(buckets, ox, oy, CAVE_CHUNK);
  tris = wet;
  for (const { x, y } of nearby(input.water)) {
    if (!inChunk(x, y) || input.drained(x, y) || hidden(x + 6, y + 6)) continue;
    const surface = input.surfaceZ(x + 6, y + 6);
    const base = cellAt(x, y)?.base ?? 0;
    const level = surface < base - 3 ? base - 4 : surface + 0.2;
    tri(x, y, level, x + tile, y, level, x + tile, y + tile, level, 38, 91, 102, 0, 0, 1);
    tri(x, y, level, x + tile, y + tile, level, x, y + tile, level, 32, 76, 91, 0, 0, 1);
    if (hash2(x, y, seed) > 0.68) box(x + 2, y + 5, level + 0.2, x + 8, y + 6, level + 0.5, 104, 164, 164);
  }
  tris = rock;
  for (const { x, y } of nearby(input.plants)) {
    if (!inChunk(x, y) || input.drained(x, y) || hidden(x + 6, y + 6)) continue;
    const detail = hash2(x, y, seed ^ 96);
    const px = x + 4 + 4 * detail, py = y + 6;
    const kind = detail > 0.55 && input.prop !== "brazier" ? "fungi" : "reeds";
    const z = input.surfaceZ(px, py);
    const deep = z < (cellAt(px, py)?.base ?? 0) - 3;
    growth(kind, px, py, z, Math.min(2, Math.floor(detail * 3)), (deep ? 1.2 : 0.7) + detail * 0.35, detail * Math.PI * 2, true);
  }
  for (const item of nearby(input.growth)) {
    if (!inChunk(item.x, item.y) || hidden(item.x, item.y)) continue;
    growth(item.kind, item.x, item.y, item.z, item.variant, item.scale, 0, true);
  }

  const layers: CaveChunkLayer[] = [];
  if (rock.length) layers.push({ mesh: packMesh(rock), emit: 0, spec: 0, shin: 0 });
  if (glow.length) layers.push({ mesh: packMesh(glow), emit: 0.45, spec: 0, shin: 0 });
  if (wet.length) layers.push({ mesh: packMesh(wet), emit: 0, spec: 1.15, shin: 14 });
  if (span.length) layers.push({ mesh: packMesh(span), emit: 0, spec: 0, shin: 0, deck: true });
  return layers.length ? { x: ox, y: oy, layers } : null;
}

/** Static water surface mesh for a draining sluice (centered on its tiles for tight culling). */
export function buildSluiceWaterMesh(
  sluice: { lakeTiles: readonly { x: number; y: number }[]; stairs: readonly { x: number; y: number }[] },
  tile = CAVE_TILE,
): { mesh: Mesh3D; ox: number; oy: number } | null {
  const cells = [...sluice.lakeTiles, ...sluice.stairs];
  if (!cells.length) return null;
  let sx = 0, sy = 0;
  for (const c of cells) { sx += c.x + tile / 2; sy += c.y + tile / 2; }
  const ox = sx / cells.length, oy = sy / cells.length;
  const tris: Tri3D[] = [];
  for (const c of cells) {
    const x0 = c.x - ox, y0 = c.y - oy, x1 = x0 + tile, y1 = y0 + tile;
    tris.push(
      { ax: x0, ay: y0, az: 0, bx: x1, by: y0, bz: 0, cx: x1, cy: y1, cz: 0, r: 38, g: 91, b: 102 },
      { ax: x0, ay: y0, az: 0, bx: x1, by: y1, bz: 0, cx: x0, cy: y1, cz: 0, r: 32, g: 76, b: 91 },
    );
  }
  return { mesh: packMesh(tris), ox, oy };
}

/** Bounding sphere about the Z axis, as `LowPoly.build` computes it. */
function packMesh(tris: Tri3D[]): Mesh3D {
  let z0 = Infinity, z1 = -Infinity;
  for (const t of tris) {
    z0 = Math.min(z0, t.az, t.bz, t.cz);
    z1 = Math.max(z1, t.az, t.bz, t.cz);
  }
  const cz = (z0 + z1) / 2;
  let rad = 0;
  for (const t of tris) {
    rad = Math.max(rad, Math.hypot(t.ax, t.ay, t.az - cz), Math.hypot(t.bx, t.by, t.bz - cz), Math.hypot(t.cx, t.cy, t.cz - cz));
  }
  return { tris, cz, rad };
}

function clamp8(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

export function caveTerrain(cave: Pick<TileStage, "bare" | "built" | "collapses" | "scenery" | "sluice" | "style" | "world">, seed: number) {
  const { world, scenery, style, sluice } = cave;
  // Keep every sealed wall in the stamp, including walls outside the view.
  const sealed = [...scenery.secrets.values()].flat().filter(wall => wall.hits);
  const hidden = (x: number, y: number) => sealed.some(wall => {
    const depth = (x - wall.x) * wall.direction;
    return depth > 4 && depth < 90 && Math.abs(y - wall.y) < 36;
  });
  const drained = (x: number, y: number) => sluice.drained && sluice.lakeCells.has(caveTileKey(x, y));
  const stamp = `${seed}|${sealed.length}|${sluice.drained}|${cave.collapses}`;
  const input = (): CaveChunkInput => ({
    floor: world.floor, decks: world.decks, built: cave.built, halfLength: world.halfLength,
    floorRgb: style.floor, wallRgb: style.wall, trimRgb: style.trim, prop: style.prop, seed, hidden, drained,
    surfaceZ: (x, y) => world.floor.get(caveTileKey(x, y))?.z ?? 0, open: style.open, bare: cave.bare,
    water: scenery.water, plants: scenery.plants, growth: scenery.growth,
  });
  return { hidden, drained, stamp, input };
}

// Keep pre-bakes with the layout so discarding an approach also frees its meshes.
const preparedChunks = new WeakMap<object, { stamp: string; chunks: Map<number, CaveChunk | null> }>();

export function* prepareCaveEntryChunks(cave: CaveLayout, seed: number, entryY: number) {
  const { stamp, input } = caveTerrain(cave, seed);
  const chunks = new Map<number, CaveChunk | null>();
  preparedChunks.set(cave.world, { stamp, chunks });
  const terrain = input();
  const focusRow = Math.floor(entryY / CAVE_CHUNK);
  // Cover the usual 16:9 entrance view, with the forced camera ring first.
  for (let ring = 0; ring <= 8; ring++) {
    for (let dy = -Math.min(ring, 5); dy <= Math.min(ring, 5); dy++) {
      for (let column = -ring; column <= ring; column++) {
        if (Math.max(Math.abs(column), Math.abs(dy)) !== ring) continue;
        const row = focusRow + dy;
        chunks.set(caveCellKey(column, row), bakeCaveChunk(terrain, column, row));
        yield;
      }
    }
  }
}

/**
 * Lazily baked chunks for the current cavern. Everything that reshapes the
 * static terrain (a secret wall breaking, the sluice lowering the steps, a new
 * cave) changes `stamp`, which drops the cache; chunks rebake as they come
 * into view.
 */
export class CaveChunkCache {
  private chunks = new Map<number, CaveChunk | null>();
  private stamp = "";
  private world: object | null = null;
  private prepared: Map<number, CaveChunk | null> | undefined;
  /** Chunks baked so far, read by the performance overlay's hitch recorder. */
  bakes = 0;
  /** Debug: every chunk in the cache, with when it was baked (ms) and whether it had any terrain. */
  readonly baked = new Map<number, { column: number; row: number; at: number; empty: boolean }>();

  /** Bake time spent in the current frame (ms), against `budgetMs`. */
  private spentMs = 0;
  /**
   * Per-frame bake budget. Entering a cavern used to bake ~72 chunks in one
   * frame (a 200–300 ms stall); now chunks past the budget wait a frame and
   * are skipped until then. Callers ask nearest-first, and `force` chunks
   * (around the hero) always bake, so only the outer ring arrives late.
   */
  budgetMs = 6;

  /** Call once per frame before the first `get`. */
  beginFrame(): void {
    this.spentMs = 0;
  }

  get(world: object, stamp: string, input: () => CaveChunkInput, column: number, row: number, force = true): CaveChunk | null {
    if (world !== this.world || stamp !== this.stamp) {
      this.world = world;
      this.stamp = stamp;
      const prepared = preparedChunks.get(world);
      this.prepared = prepared?.stamp === stamp ? prepared.chunks : undefined;
      this.chunks.clear();
      this.baked.clear();
    }
    const key = caveCellKey(column, row);
    let chunk = this.chunks.get(key);
    if (chunk === undefined) {
      chunk = this.prepared?.get(key);
      if (chunk === undefined) {
        if (!force && this.spentMs >= this.budgetMs) return null;
        const t0 = performance.now();
        chunk = bakeCaveChunk(input(), column, row);
        this.spentMs += performance.now() - t0;
        this.bakes++;
      }
      this.chunks.set(key, chunk);
      this.baked.set(key, { column, row, at: Date.now(), empty: !chunk });
    }
    return chunk;
  }
}
