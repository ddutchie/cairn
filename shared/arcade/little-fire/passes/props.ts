/**
 * Standing scenery: rocks and landmarks, camp scatter, GPU grass, set dressing,
 * trees and dropped firewood.
 */
import { LIGHTNING_BURN } from "../tuning";
import { getFlora, speciesFor } from "../../pixel/flora";
import { clamp } from "../../pixel/kinds";
import { propMesh } from "../../pixel/props";
import { FINISH, type Mesh3D, type PortStaticGeometry, type Tri3D } from "../../pixel/raster3d";
import { hash2, vnoise } from "../../pixel/terrain";
import { drawCaveRuin, ruinMeshes } from "../cave-ruin-models";
import { BAKE_R, bakeIndex } from "../ground";
import { getForestMeshes } from "../models";
import type { DecorProp } from "../decor";
import { CYCLE_FRAMES, WORLD_R, type LittleFireSim, type RockProp } from "../sim";
import { placeUndergrowth } from "../undergrowth";
import { charTint, drawMeshFlames, type MeshFlameOpts } from "./afterlife";
import type { FrameCtx } from "./frame";
import { DECOR_RADIUS, dropHop, treeWind } from "./shared";

export type PropsFrame = Pick<FrameCtx,
  | "bendOut" | "cam" | "cozyBlend" | "cx" | "cy" | "cz" | "dropBorn" | "fb" | "foregroundFade" | "gpuGrassBuf"
  | "gpuGrassCount" | "gpuGrassBalancedCount" | "gpuGrassKey" | "gpuGrassVer" | "ground" | "heightAt" | "liveDrop" | "logMesh" | "propR2"
  | "afterlife" | "scatterCache" | "scatterWorld" | "sim" | "treeMesh" | "viewScale" | "wake">;

/** Afterlife flames: a tree's crown burns; a landmark stone has a few flames on top. */
const TREE_FLAMES: MeshFlameOpts = { count: 6, size: 0.42, sway: true };
const STRUCK_FLAMES: MeshFlameOpts = { count: 9, size: 0.6, topFrac: 0.25, sway: true };
const STONE_FLAMES: MeshFlameOpts = { count: 3, size: 0.45, topFrac: 0.6 };

const SCENERY_CELL = 80;
const SCENERY_GRID = 160;
type SceneryPoint = { x: number; y: number };
interface SceneryWindow {
  x: number;
  y: number;
  radius: number;
  length: number;
  indices: number[];
}
interface SceneryGrid {
  length: number;
  cells: Map<number, number[]>;
}
const sceneryWindows = new WeakMap<readonly SceneryPoint[], SceneryWindow>();
const sceneryGrids = new WeakMap<readonly SceneryPoint[], SceneryGrid>();

function sceneryCellKey(gx: number, gy: number): number {
  return (gx + 4096) * 8192 + (gy + 4096);
}

function sceneryGridOf(list: readonly SceneryPoint[]): SceneryGrid {
  const cached = sceneryGrids.get(list);
  if (cached && cached.length === list.length) return cached;
  const cells = new Map<number, number[]>();
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const key = sceneryCellKey(Math.floor(p.x / SCENERY_GRID), Math.floor(p.y / SCENERY_GRID));
    let bucket = cells.get(key);
    if (!bucket) {
      bucket = [];
      cells.set(key, bucket);
    }
    bucket.push(i);
  }
  const grid = { length: list.length, cells };
  sceneryGrids.set(list, grid);
  return grid;
}

/** Reuse a candidate list until the focus leaves its coarse cell, backed by a one-time spatial grid. */
function nearbyScenery(list: readonly SceneryPoint[], cx: number, cy: number, radius: number): readonly number[] {
  // Callers still test the exact radius. Cache the candidate superset at coarse steps.
  radius = Math.ceil(radius / SCENERY_CELL) * SCENERY_CELL;
  const x = Math.floor(cx / SCENERY_CELL) * SCENERY_CELL;
  const y = Math.floor(cy / SCENERY_CELL) * SCENERY_CELL;
  const cached = sceneryWindows.get(list);
  if (cached?.x === x && cached.y === y && cached.radius === radius && cached.length === list.length) {
    return cached.indices;
  }
  // Include the full draw radius for every focus position in the cell.
  const x0 = x - radius, x1 = x + SCENERY_CELL + radius;
  const y0 = y - radius, y1 = y + SCENERY_CELL + radius;
  const indices: number[] = [];
  if (list.length < 96) {
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) indices.push(i);
    }
  } else {
    const { cells } = sceneryGridOf(list);
    const gx0 = Math.floor(x0 / SCENERY_GRID), gx1 = Math.floor(x1 / SCENERY_GRID);
    const gy0 = Math.floor(y0 / SCENERY_GRID), gy1 = Math.floor(y1 / SCENERY_GRID);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gy = gy0; gy <= gy1; gy++) {
        const bucket = cells.get(sceneryCellKey(gx, gy));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const idx = bucket[k];
          const p = list[idx];
          if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1) indices.push(idx);
        }
      }
    }
  }
  sceneryWindows.set(list, { x, y, radius, length: list.length, indices });
  return indices;
}

export function drawRocks(f: PropsFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2, cx: focusX, cy: focusY, cz: focusZ } = f;
  const forest = getForestMeshes();
  const bake = getRockBake(s, forest);
  const lit = fb.lights !== null;
  const viewR = Math.sqrt(propR2);
  const draw = fb.drawResidentMesh;
  for (const index of nearbyScenery(bake.cells, cx, cy, viewR + bake.maxRadius + 1)) {
    const cell = bake.cells[index];
    const dx = cell.x - cx, dy = cell.y - cy;
    if (dx * dx + dy * dy > propR2 + cell.r * cell.r + 2 * viewR * cell.r) continue;
    if (!draw) {
      const fade = f.foregroundFade(cam, focusX, focusY, focusZ, cell.x, cell.y, cell.top, cell.r);
      if (fade === "hide") continue;
      for (const r of cell.rocks) {
        if (r.kind === "flower" || r.kind === "runestone" || (r.kind === "ruin" && r.variant === 1)) continue;
        drawRockSingle(f, forest, r);
      }
      continue;
    }
    for (const g of cell.groups) {
      const gx = g.cx - cx, gy = g.cy - cy;
      if (gx * gx + gy * gy > propR2 + g.r * g.r + 2 * viewR * g.r) continue;
      const fade = f.foregroundFade(cam, focusX, focusY, focusZ, g.cx, g.cy, g.z1, g.r);
      if (fade === "hide") continue;
      if (fade !== "none") {
        for (const r of g.rocks) drawRockSingle(f, forest, r);
        continue;
      }
      if (fb.sphereHidden(cam, g.cx, g.cy, g.cz, g.r)) {
        if (fb.gpuOnly && lit && fb.inShadowZone(cam, g.cx, g.cy, g.cz, g.r)) {
          draw(g.mesh, ROCK_IDENT, 1, g.emit, 1, lit, 0, 0, 0, 0, g.spec, g.shin);
        }
        continue;
      }
      if (!draw(g.mesh, ROCK_IDENT, 1, g.emit, 1, lit, 0, 0, 0, 0, g.spec, g.shin)) {
        for (const r of g.rocks) drawRockSingle(f, forest, r);
      }
    }
  }
  // Flowers sway, runestones glow, ruin fountains flow, afterlife flames flicker: still live.
  for (const index of nearbyScenery(s.rocks, cx, cy, viewR)) {
    const r = s.rocks[index];
    if (r.kind !== "flower" && r.kind !== "runestone" && !(r.kind === "ruin" && r.variant === 1)) continue;
    drawRockSingle(f, forest, r);
  }
  if (f.afterlife > 0.05) {
    for (const index of nearbyScenery(s.rocks, cx, cy, viewR)) {
      const r = s.rocks[index];
      const mesh = rockFlameMesh(r, forest);
      if (!mesh) continue;
      if ((r.x - cx) * (r.x - cx) + (r.y - cy) * (r.y - cy) > propR2) continue;
      const fade = f.foregroundFade(cam, focusX, focusY, focusZ, r.x, r.y, r.z + mesh.cz * r.scale, mesh.rad * r.scale);
      if (fade !== "none") continue;
      drawMeshFlames(fb, cam, s, mesh, r.x, r.y, r.z, r.yaw, r.scale, f.afterlife, STONE_FLAMES);
    }
  }
}

/** Static rock geometry per coarse cell: at most two material buckets (plain + emissive crystal). */
interface RockBakeGroup {
  mesh: Mesh3D;
  emit: number; spec: number; shin: number;
  x0: number; y0: number; z0: number; x1: number; y1: number; z1: number;
  cx: number; cy: number; cz: number; r: number;
  rocks: RockProp[];
}
interface RockBakeCell {
  x: number; y: number; cz: number; top: number; r: number;
  groups: RockBakeGroup[];
  rocks: RockProp[];
}
interface RockBake { version: number; cells: RockBakeCell[]; maxRadius: number; }
const rockBakes = new WeakMap<readonly RockProp[], RockBake>();
/** World-space identity for baked rock instances (verts are already placed). */
const ROCK_IDENT = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]);

/** Mesh + instance params for one rock, exactly as drawRockSingle submits it. Null when live. */
export function rockStaticMesh(r: RockProp, forest: ReturnType<typeof getForestMeshes>): { mesh: Mesh3D; emit: number; spec: number; shin: number } | null {
  if (r.kind === "flower" || r.kind === "runestone") return null;
  if (r.kind === "cavern-arch") return { mesh: forest.cavernArch, emit: 0, spec: 0, shin: 0 };
  if (r.kind === "crystal") return { mesh: forest.crystalCluster, emit: 0.55, spec: 1.0, shin: 42 };
  if (r.kind === "crag") return { mesh: forest.amberCrag, emit: 0, spec: 0, shin: 0 };
  if (r.kind === "ruin") {
    if (r.variant === 1) return null; // fountain draws live via drawCaveRuin
    return { mesh: r.variant === 4 ? ruinMeshes.arch : r.variant % 2 ? ruinMeshes.column : forest.ruinPillar, emit: 0, spec: 0, shin: 0 };
  }
  return { mesh: forest.rocks[r.variant % forest.rocks.length], emit: 0, spec: 0, shin: 0 };
}

/** Mesh for a burning rock's afterlife flames (null when the rock draws live). */
function rockFlameMesh(r: RockProp, forest: ReturnType<typeof getForestMeshes>): Mesh3D | null {
  const sm = rockStaticMesh(r, forest);
  return r.kind === "crag" || r.kind === "cavern-arch" || (r.kind === "ruin" && sm) ? sm!.mesh : null;
}

export function bakeRockTris(mesh: Mesh3D, x: number, y: number, z: number, yaw: number, scale: number, out: Tri3D[]): void {
  const c = Math.cos(yaw), s = Math.sin(yaw);
  for (const t of mesh.tris) {
    out.push({
      ax: (t.ax * c - t.ay * s) * scale + x, ay: (t.ax * s + t.ay * c) * scale + y, az: t.az * scale + z,
      bx: (t.bx * c - t.by * s) * scale + x, by: (t.bx * s + t.by * c) * scale + y, bz: t.bz * scale + z,
      cx: (t.cx * c - t.cy * s) * scale + x, cy: (t.cx * s + t.cy * c) * scale + y, cz: t.cz * scale + z,
      r: t.r, g: t.g, b: t.b, finish: t.finish,
    });
  }
}

function getRockBake(s: LittleFireSim, forest: ReturnType<typeof getForestMeshes>): RockBake {
  let bake = rockBakes.get(s.rocks);
  if (!bake || bake.version !== s.worldVersion) {
    const cells = new Map<string, RockBakeCell>();
    for (const r of s.rocks) {
      const key = `${Math.floor(r.x / SCENERY_CELL)}:${Math.floor(r.y / SCENERY_CELL)}`;
      let cell = cells.get(key);
      if (!cell) {
        const gx = Math.floor(r.x / SCENERY_CELL) * SCENERY_CELL + SCENERY_CELL / 2;
        const gy = Math.floor(r.y / SCENERY_CELL) * SCENERY_CELL + SCENERY_CELL / 2;
        cell = { x: gx, y: gy, cz: 0, top: -Infinity, r: SCENERY_CELL, groups: [], rocks: [] };
        cells.set(key, cell);
      }
      cell.rocks.push(r);
      const sm = rockStaticMesh(r, forest);
      if (!sm) continue;
      let g = cell.groups.find((h) => h.emit === sm.emit && h.spec === sm.spec && h.shin === sm.shin);
      if (!g) {
        g = { mesh: { tris: [], cz: 0, rad: 0 }, emit: sm.emit, spec: sm.spec, shin: sm.shin, x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity, cx: 0, cy: 0, cz: 0, r: 0, rocks: [] };
        cell.groups.push(g);
      }
      g.rocks.push(r);
      const before = g.mesh.tris.length;
      bakeRockTris(sm.mesh, r.x, r.y, r.z, r.yaw, r.scale, g.mesh.tris);
      for (let i = before; i < g.mesh.tris.length; i++) {
        const t = g.mesh.tris[i];
        if (t.ax < g.x0) g.x0 = t.ax; if (t.bx < g.x0) g.x0 = t.bx; if (t.cx < g.x0) g.x0 = t.cx;
        if (t.ay < g.y0) g.y0 = t.ay; if (t.by < g.y0) g.y0 = t.by; if (t.cy < g.y0) g.y0 = t.cy;
        if (t.az < g.z0) g.z0 = t.az; if (t.bz < g.z0) g.z0 = t.bz; if (t.cz < g.z0) g.z0 = t.cz;
        if (t.ax > g.x1) g.x1 = t.ax; if (t.bx > g.x1) g.x1 = t.bx; if (t.cx > g.x1) g.x1 = t.cx;
        if (t.ay > g.y1) g.y1 = t.ay; if (t.by > g.y1) g.y1 = t.by; if (t.cy > g.y1) g.y1 = t.cy;
        if (t.az > g.z1) g.z1 = t.az; if (t.bz > g.z1) g.z1 = t.bz; if (t.cz > g.z1) g.z1 = t.cz;
      }
    }
    const staticCells: RockBakeCell[] = [];
    let maxRadius = 0;
    for (const cell of cells.values()) {
      if (!cell.groups.length) continue;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      for (const g of cell.groups) {
        g.cx = (g.x0 + g.x1) / 2;
        g.cy = (g.y0 + g.y1) / 2;
        g.cz = (g.z0 + g.z1) / 2;
        g.r = Math.sqrt((g.x1 - g.x0) ** 2 + (g.y1 - g.y0) ** 2 + (g.z1 - g.z0) ** 2) * 0.5;
        g.mesh.cz = g.cz;
        g.mesh.rad = g.r;
        if (g.x0 < x0) x0 = g.x0; if (g.y0 < y0) y0 = g.y0; if (g.z0 < z0) z0 = g.z0;
        if (g.x1 > x1) x1 = g.x1; if (g.y1 > y1) y1 = g.y1; if (g.z1 > z1) z1 = g.z1;
      }
      cell.x = (x0 + x1) / 2;
      cell.y = (y0 + y1) / 2;
      cell.cz = (z0 + z1) / 2;
      cell.top = z1;
      cell.r = Math.sqrt((x1 - x0) ** 2 + (y1 - y0) ** 2 + (z1 - z0) ** 2) * 0.5;
      maxRadius = Math.max(maxRadius, cell.r);
      staticCells.push(cell);
    }
    bake = { version: s.worldVersion, cells: staticCells, maxRadius };
    rockBakes.set(s.rocks, bake);
  }
  return bake;
}

/** One rock, exactly as drawn before the static bake: cull, sway, mesh, flames. */
function drawRockSingle(f: PropsFrame, forest: ReturnType<typeof getForestMeshes>, r: RockProp): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2, cx: focusX, cy: focusY, cz: focusZ } = f;
  if ((r.x - cx) ** 2 + (r.y - cy) ** 2 > propR2) return;
    let mesh: Mesh3D;
    const tint = 1;
    let emit = 0, spec = 0, shin = 0;
    if (r.kind === "cavern-arch") {
      mesh = forest.cavernArch;
    } else if (r.kind === "crystal") {
      mesh = forest.crystalCluster;
      // Crystals are emissive (unlit teal glow) with a tight sun sparkle.
      emit = 0.55;
      spec = 1.0;
      shin = 42;
    } else if (r.kind === "crag") {
      mesh = forest.amberCrag;
    } else if (r.kind === "ruin") {
      if (r.variant === 1) {
        drawCaveRuin(fb, cam, { x: r.x, y: r.y, kind: "fountain" }, r.z, s.calm ? 0 : s.animT, false);
        return;
      }
      mesh = r.variant === 4 ? ruinMeshes.arch : r.variant % 2 ? ruinMeshes.column : forest.ruinPillar;
    } else if (r.kind === "runestone") {
      mesh = forest.runestone;
    } else if (r.kind === "flower") {
      mesh = forest.flowers[r.variant % forest.flowers.length];
      if (!s.calm) {
        const w = treeWind(s.weather, s.gustWarn) * 0.45 * (0.6 + 0.4 * Math.sin(s.t * 0.08 + r.x * 0.04));
        fb.swayX = w;
        fb.swayY = w * 0.35;
      }
      f.wake.bendAt(r.x, r.y, s.calm, f.bendOut);
      fb.swayX += f.bendOut.bx * 0.7;
      fb.swayY += f.bendOut.by * 0.7;
      fb.swayZ = f.bendOut.bz * 0.8;
      fb.swayH = (mesh.cz + mesh.rad) * r.scale;
    } else {
      mesh = forest.rocks[r.variant % forest.rocks.length];
    }
    const rockFade = r.kind === "flower"
      ? "none"
      : f.foregroundFade(cam, focusX, focusY, focusZ, r.x, r.y, r.z + (mesh.cz + mesh.rad) * r.scale, mesh.rad * r.scale);
    if (rockFade === "hide") { fb.swayX = fb.swayY = fb.swayZ = 0; return; }
    fb.stipple = rockFade === "stipple";
    if (r.kind === "runestone") {
      // A story line waits unread: the carvings light rune green and breathe (steady under Reduce Motion).
      const parts = forest.runestoneParts;
      fb.drawMesh(cam, parts.body, r.x, r.y, r.z, r.yaw, r.scale, tint);
      if (s.runestoneUnread) {
        const glow = s.calm ? 0.8 : 0.65 + 0.3 * Math.sin(s.t * 0.06);
        fb.drawMesh(cam, parts.runesLit, r.x, r.y, r.z, r.yaw, r.scale, 1, glow, 0.6, 24);
      } else {
        fb.drawMesh(cam, parts.runes, r.x, r.y, r.z, r.yaw, r.scale, tint);
      }
    } else {
      fb.drawMesh(cam, mesh, r.x, r.y, r.z, r.yaw, r.scale, tint, emit, spec, shin);
    }
    const burns = r.kind === "crag" || r.kind === "ruin" || r.kind === "runestone" || r.kind === "cavern-arch";
    if (burns && rockFade === "none") drawMeshFlames(fb, cam, s, mesh, r.x, r.y, r.z, r.yaw, r.scale, f.afterlife, STONE_FLAMES);
    fb.stipple = false;
    fb.swayX = fb.swayY = fb.swayZ = 0;
}

/** Camp scatter: pebbles and dry tufts seeded around the clearing to break the ground grid where it is barest. Render-only, deterministic, no sim state. */
export function drawScatter(f: PropsFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2 } = f;
  if (f.scatterWorld !== s.worldVersion) {
    f.scatterWorld = s.worldVersion;
    f.scatterCache = [];
    const ss = (s.seed >>> 0) % 9973;
    for (let k = 0; k < 24; k++) {
      const px = (hash2(k, 17, 5 + ss) - 0.5) * 150;
      const py = (hash2(k, 41, 6 + ss) - 0.5) * 150;
      if ((px - s.fire.x) ** 2 + (py - s.fire.y) ** 2 < 144) continue;
      if ((px - s.tent.x) ** 2 + (py - s.tent.y) ** 2 < 169) continue;
      if (s.isWater(px, py)) continue;
      const gz = f.heightAt(px, py);
      if (hash2(k, 77, 8 + ss) < 0.55) {
        f.scatterCache.push({ x: px, y: py, z: gz, pebble: true, w: 0.8 + hash2(k, 91, 9 + ss) * 1.2, h: 1 + hash2(k, 93, 10 + ss) * 1.2 });
      } else {
        f.scatterCache.push({ x: px, y: py, z: gz, pebble: false, w: 0.7, h: 2.5 + hash2(k, 95, 11 + ss) * 2 });
      }
    }
  }
  const wind = s.calm ? 0 : treeWind(s.weather, s.gustWarn);
  const bakedGrass = f.ground().grass;
  for (let si = 0; si < f.scatterCache.length; si++) {
    const sc = f.scatterCache[si];
    if ((sc.x - cx) * (sc.x - cx) + (sc.y - cy) * (sc.y - cy) > propR2) continue;
    if (sc.pebble) {
      fb.drawBox(cam, sc.x - sc.w, sc.y - sc.w * 0.7, sc.z, sc.x + sc.w, sc.y + sc.w * 0.7, sc.z + sc.h, 120, 108, 96, true);
    } else if (fb.gpuOnly) {
      const bi = bakeIndex(sc.x, sc.y);
      if (bi < 0 || bakedGrass[bi] === 0) continue;
      const mesh = propMesh("tuft", si & 3);
      const gScale = 1.45;
      if (wind) {
        const sw = wind * 2.1 * (0.6 + 0.4 * Math.sin(s.t * 0.09 + sc.x * 0.05 + sc.y * 0.03));
        fb.swayX = sw;
        fb.swayY = sw * 0.4;
      }
      f.wake.bendAt(sc.x, sc.y, s.calm, f.bendOut);
      fb.swayX += f.bendOut.bx * 1.9;
      fb.swayY += f.bendOut.by * 1.9;
      fb.swayZ = f.bendOut.bz * 1.6;
      fb.swayH = (mesh.cz + mesh.rad) * gScale;
      fb.drawMesh(cam, mesh, sc.x, sc.y, sc.z, (si * 1.7) % 6.28, gScale, 1);
      fb.swayX = fb.swayY = fb.swayZ = 0;
    } else {
      fb.drawBox(cam, sc.x - 0.7, sc.y - 0.7, sc.z, sc.x + 0.7, sc.y + 0.7, sc.z + sc.h, 74, 96, 52, true);
      fb.drawBox(cam, sc.x - 1.4, sc.y - 0.4, sc.z, sc.x + 1.4, sc.y + 0.4, sc.z + sc.h * 0.55, 86, 110, 60, true);
    }
  }
}

/** World units between grass tufts on the GPU (one tuft per cell, `TALL_PER_CELL` in tall patches). */
const GRASS_CELL = 10;
const GRASS_WINDOW_STEP = 40;
const TALL_PER_CELL = 4;
/** Tall-grass patches: meadow where this noise (features ~55 units across) passes the threshold. */
const TALL_SCALE = 0.018;
const TALL_AT = 0.64;
/** Tall grass stays this far from the camp fire (squared), so the camp stays readable. */
const TALL_CAMP_R2 = 70 * 70;
/** Radius round the hero where tall grass is trampled to ordinary height. */
const TALL_TRAMPLE_R = 20;
/** Scratch for the second half of the tuft list (see `drawGrass`). */
let grassRest = new Float32Array(0);
const GRASS_GRID_WIDTH = BAKE_R * 2 / GRASS_CELL + 1;

interface GrassPlacement {
  x: number;
  y: number;
  z: number;
  scale: number;
  yaw: number;
  reed: number;
  first: boolean;
  tall: number[] | null;
}
interface GrassWindow {
  world: number;
  grid: (GrassPlacement | null)[];
  land: PortStaticGeometry | null;
  anchorX: number;
  anchorY: number;
  cozyReach: number;
  settings: string;
}
const grassPlacements = new WeakMap<LittleFireSim, GrassWindow>();

function placeGrass(f: PropsFrame, baked: Uint8Array, gx: number, gy: number, seed: number): GrassPlacement | null {
  const ci = gx / GRASS_CELL, cj = gy / GRASS_CELL;
  const h0 = hash2(ci, cj, 31 + seed);
  if (h0 < 0.24) return null;
  const x = gx + (hash2(ci, cj, 47 + seed) - 0.5) * GRASS_CELL * 0.9;
  const y = gy + (hash2(ci, cj, 61 + seed) - 0.5) * GRASS_CELL * 0.9;
  const { tent, fire } = f.sim;
  if ((x - tent.x) ** 2 + (y - tent.y) ** 2 < 450) return null;
  const kind = baked[bakeIndex(x, y)];
  if (!kind) return null;
  const z = f.heightAt(x, y), yaw = hash2(ci, cj, 73 + seed) * 6.283;
  const reed = kind === 2 && h0 > 0.56 ? 1 : 0;
  const scale = reed ? 1.15 + (h0 - 0.56) * 0.8 : 1.05 + (h0 - 0.24) * 0.85;
  let tall: number[] | null = null;
  if (kind === 1 && vnoise(x * TALL_SCALE, y * TALL_SCALE, 211 + seed) > TALL_AT
      && (x - fire.x) ** 2 + (y - fire.y) ** 2 > TALL_CAMP_R2) {
    tall = [x, y, z, 0.95 + hash2(ci, cj, 97 + seed) * 0.35, yaw];
    for (let t = 1; t < TALL_PER_CELL; t++) {
      const qx = x + (hash2(ci, cj, 101 + seed + t * 13) - 0.5) * GRASS_CELL;
      const qy = y + (hash2(ci, cj, 103 + seed + t * 13) - 0.5) * GRASS_CELL;
      tall.push(qx, qy, f.heightAt(qx, qy), 0.85 + hash2(ci, cj, 107 + seed + t * 13) * 0.4, yaw + t * 2.1);
    }
  }
  return { x, y, z, scale, yaw, reed, first: hash2(ci, cj, 89 + seed) < 0.5, tall };
}

/** GPU-instanced interactive grass: dense taller blades strictly contained to baked grass & riverbank reed surfaces (never on dirt paths, camp dirt, ruins, or snow). Rebuilt only when hero crosses a cell boundary; wind sway + WakeField movement-map bending run 100% in GRASS_VS in 1 single draw call. */
export function drawGrass(f: PropsFrame): void {
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy } = f;
  const wind = s.calm ? 0 : treeWind(s.weather, s.gustWarn);
  const bakedGrass = f.ground().grass;
  if (fb.gpuOnly) {
    const grassCell = GRASS_CELL;
    const aspect = f.cam.hw / f.cam.hh;
    const extra = Math.round(Math.min(100, Math.max(0, (aspect - 1) * 65)) / 10) * 10;
    const targetReach = Math.floor(clamp((f.cozyBlend - 0.08) / 0.72, 0, 1) * 10) * GRASS_CELL;
    let placements = grassPlacements.get(s);
    if (placements?.world !== s.worldVersion) {
      placements = {
        world: s.worldVersion, grid: new Array(GRASS_GRID_WIDTH ** 2), land: null,
        anchorX: cx, anchorY: cy, cozyReach: targetReach, settings: "",
      };
      grassPlacements.set(s, placements);
    }
    const landChanged = placements.land !== fb.gpuStatic;
    placements.land = fb.gpuStatic;
    // Fill the newly visible fringe in narrow bands on frames without a land rebuild.
    if (!landChanged) placements.cozyReach += clamp(targetReach - placements.cozyReach, -GRASS_CELL, GRASS_CELL);
    const fadeEnd = 300 + extra + placements.cozyReach;
    const grassR = fadeEnd + GRASS_WINDOW_STEP;
    const anchorX = Math.round(cx / GRASS_WINDOW_STEP) * GRASS_WINDOW_STEP;
    const anchorY = Math.round(cy / GRASS_WINDOW_STEP) * GRASS_WINDOW_STEP;
    const lod = fb.gpuGrassLod;
    lod[0] = cx; lod[1] = cy; lod[2] = fadeEnd - 70; lod[3] = fadeEnd;
    const gSnowStep = Math.round(s.snowCover * 8);
    const gMeltStep = s.snowCover > 0.05 ? `${Math.round(s.fireMeltRadius / 10)}:${s.torches.length}` : "0";
    const settings = `${grassR}:${gSnowStep}:${gMeltStep}`;
    const gKey = `${s.worldVersion}:${anchorX}:${anchorY}:${settings}`;
    // A tuft can extend another 8 units from its seed. If the old window
    // still covers the visible fade, let land and grass refresh on separate frames.
    const mayDefer = landChanged && settings === placements.settings &&
      Math.hypot(cx - placements.anchorX, cy - placements.anchorY) + fadeEnd + 8 < grassR;
    if (gKey !== f.gpuGrassKey && !mayDefer) {
      f.gpuGrassKey = gKey;
      placements.anchorX = anchorX;
      placements.anchorY = anchorY;
      placements.settings = settings;
      const gx0 = Math.max(-BAKE_R, anchorX - grassR);
      const gx1 = Math.min(BAKE_R, anchorX + grassR);
      const gy0 = Math.max(-BAKE_R, anchorY - grassR);
      const gy1 = Math.min(BAKE_R, anchorY + grassR);
      const ss = (s.seed >>> 0) % 7919;
      const r2Max = grassR * grassR;
      // A placement moves at most 0.45 cells on each axis. Skip grid points
      // that cannot reach the circular window, even with the full jitter.
      const maxSeedRadius = grassR + grassCell * 0.45 * Math.SQRT2;
      const maxSeedRadius2 = maxSeedRadius * maxSeedRadius;
      const { grid } = placements;
      // Balanced uses the stable first group (tall grass and a seeded subset).
      const out = f.gpuGrassBuf;
      const maxCap = (out.length / 6) | 0;
      if (grassRest.length < out.length) grassRest = new Float32Array(out.length);
      let count = 0, rest = 0;
      const put = (first: boolean, x: number, y: number, z: number, sc: number, yaw: number, kind: number): void => {
        if (count + rest >= maxCap) return;
        const buf = first ? out : grassRest;
        const o = (first ? count++ : rest++) * 6;
        buf[o] = x; buf[o + 1] = y; buf[o + 2] = z; buf[o + 3] = sc; buf[o + 4] = yaw; buf[o + 5] = kind;
      };
      for (let gx = gx0; gx <= gx1 && count + rest < maxCap; gx += grassCell) {
        const column = (gx + BAKE_R) / grassCell * GRASS_GRID_WIDTH;
        const seedDx2 = (gx - anchorX) ** 2;
        for (let gy = gy0; gy <= gy1 && count + rest < maxCap; gy += grassCell) {
          if (seedDx2 + (gy - anchorY) * (gy - anchorY) > maxSeedRadius2) continue;
          const index = column + (gy + BAKE_R) / grassCell;
          let placement = grid[index];
          if (placement === undefined) placement = grid[index] = placeGrass(f, bakedGrass, gx, gy, ss);
          if (!placement) continue;
          const { x, y, z, scale, yaw, reed, first, tall } = placement;
          if ((x - anchorX) * (x - anchorX) + (y - anchorY) * (y - anchorY) > r2Max) continue;
          const localSnow = s.snowCover > 0.05 ? s.snowDepthAt(x, y) : 0;
          if (tall && localSnow < 0.05) {
            for (let i = 0; i < tall.length; i += 5) {
              put(true, tall[i], tall[i + 1], tall[i + 2], tall[i + 3], tall[i + 4], 2);
            }
          } else {
            put(first, x, y, z, scale * (1 - localSnow * 0.55), yaw, reed);
          }
        }
      }
      out.set(grassRest.subarray(0, rest * 6), count * 6);
      f.gpuGrassBalancedCount = count;
      count += rest;
      f.gpuGrassCount = count;
      f.gpuGrassVer++;
    }
    fb.gpuGrass = f.gpuGrassBuf;
    fb.gpuGrassCount = f.gpuGrassCount;
    fb.gpuGrassBalancedCount = f.gpuGrassBalancedCount;
    fb.gpuGrassVersion = f.gpuGrassVer;
    fb.gpuGrassWind = wind * 2.4;
    fb.gpuGrassFocus = s.state === "play" ? [s.hero.x, s.hero.y, TALL_TRAMPLE_R] : null;
  } else {
    fb.gpuGrassCount = 0;
    fb.gpuGrassFocus = null;
  }
}

/** Set dressing (slice 24): graves, bones, webs, fences, carts, wells, signposts, cairns, statues and grass, by zone. Grass and webs sway. */
export function drawDecor(f: PropsFrame): void {
  const fb = f.fb;
  const decorR = (fb.gpuOnly ? 360 + 140 * clamp((f.cozyBlend - 0.05) / 0.70, 0, 1)
    : f.cozyBlend > 0.05 ? 320 : DECOR_RADIUS) * f.viewScale;
  drawDecorList(f, f.sim.decor, decorR);
}

/** Undergrowth per world, built when it first draws (see `undergrowth.ts`). */
const undergrowthCache = new WeakMap<LittleFireSim, { ver: number; list: DecorProp[] }>();

function undergrowthOf(s: LittleFireSim): DecorProp[] {
  const hit = undergrowthCache.get(s);
  if (hit && hit.ver === s.worldVersion) return hit.list;
  const v = s.village;
  const list = placeUndergrowth({
    seed: s.seed, fire: s.fire, tent: s.tent,
    trees: s.trees, rocks: s.rocks, npcs: s.npcs, decor: s.decor, fences: s.fences, roads: s.roads,
    keepOut: v ? [{ x: v.x, y: v.y, r: 120 }] : [],
    zoneAt: (x, y) => s.zoneAt(x, y),
    isWater: (x, y) => s.isWater(x, y),
    isDirtPath: (x, y) => s.isDirtPath(x, y),
    groundHeight: (x, y) => s.groundHeight(x, y),
  }, WORLD_R);
  undergrowthCache.set(s, { ver: s.worldVersion, list });
  return list;
}

/** Bushes, ferns, berry bushes, mossy rocks and the fences along the paths: a shorter reach than the decor, as they are small. */
export function drawUndergrowth(f: PropsFrame): void {
  const s = f.sim, fb = f.fb;
  if (s.cave || s.state === "title") return;
  const r = (f.cozyBlend > 0.05 ? (fb.gpuOnly ? 400 : 260) : (fb.gpuOnly ? 280 : DECOR_RADIUS * 0.8)) * f.viewScale;
  drawDecorList(f, undergrowthOf(s), r);
}

function drawDecorList(f: PropsFrame, list: readonly DecorProp[], decorR: number): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, cx: focusX, cy: focusY, cz: focusZ } = f;
  const wind = s.calm ? 0 : treeWind(s.weather, s.gustWarn);
  for (const index of nearbyScenery(list, cx, cy, decorR)) {
    const d = list[index];
    if (Math.abs(d.x - cx) > decorR || Math.abs(d.y - cy) > decorR) continue;
    const mesh = propMesh(d.kind, d.v);
    if (fb.sphereHidden(cam, d.x, d.y, d.z + mesh.cz * d.s, mesh.rad * d.s + (mesh.sway ? 6 : 0))) continue;
    const dFade = f.foregroundFade(cam, focusX, focusY, focusZ, d.x, d.y, d.z + (mesh.cz + mesh.rad) * d.s, mesh.rad * d.s);
    if (dFade === "hide") continue;
    fb.stipple = dFade === "stipple";
    if (mesh.sway) {
      if (wind) {
        const sw = wind * 1.6 * (0.6 + 0.4 * Math.sin(s.t * 0.09 + d.x * 0.05 + d.y * 0.03));
        fb.swayX = sw;
        fb.swayY = sw * 0.4;
      }
      f.wake.bendAt(d.x, d.y, s.calm, f.bendOut);
      fb.swayX += f.bendOut.bx;
      fb.swayY += f.bendOut.by;
      fb.swayZ = f.bendOut.bz;
      fb.swayH = (mesh.cz + mesh.rad) * d.s;
    }
    fb.drawMesh(cam, mesh, d.x, d.y, d.z, d.yaw, d.s, 1, d.kind === "shroom" ? 0.55 : 0);
    fb.stipple = false;
    fb.swayX = fb.swayY = fb.swayZ = 0;
  }
}

/** Low-Poly Faceted Trees (or Stumps / Regrowing Saplings) */
export function drawTrees(f: PropsFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2, cx: focusX, cy: focusY, cz: focusZ } = f;
  const forest = getForestMeshes();
  const wind = s.calm ? 0 : treeWind(s.weather, s.gustWarn);
  for (const index of nearbyScenery(s.trees, cx, cy, Math.sqrt(propR2))) {
    const tr = s.trees[index];
    if ((tr.x - cx) * (tr.x - cx) + (tr.y - cy) * (tr.y - cy) > propR2) continue;
    if (tr.respawnTimer > 0) {
      const isSap = tr.respawnTimer < CYCLE_FRAMES;
      const mesh = isSap ? forest.sapling : forest.stump;
      const sFade = isSap
        ? f.foregroundFade(cam, focusX, focusY, focusZ, tr.x, tr.y, tr.z + (mesh.cz + mesh.rad) * tr.scale, mesh.rad * tr.scale)
        : "none";
      if (sFade === "hide") continue;
      fb.stipple = sFade === "stipple";
      if (isSap) {
        if (wind) {
          fb.swayX = wind * 0.5 * (0.6 + 0.4 * Math.sin(s.t * 0.08 + tr.x * 0.04 + tr.y * 0.021));
          fb.swayY = fb.swayX * 0.35;
        }
        f.wake.bendAt(tr.x, tr.y, s.calm, f.bendOut);
        fb.swayX += f.bendOut.bx * 0.7;
        fb.swayY += f.bendOut.by * 0.7;
        fb.swayZ = f.bendOut.bz * 0.6;
        fb.swayH = (mesh.cz + mesh.rad) * tr.scale;
      }
      fb.drawMesh(cam, mesh, tr.x, tr.y, tr.z, tr.yaw, tr.scale, 1);
      fb.stipple = false;
      fb.swayX = fb.swayY = fb.swayZ = 0;
      continue;
    }

    const mesh = treeMeshFor(f, tr, forest.birchTrees);
    const shakeX = tr.shake > 0 ? Math.sin(tr.shake * 1.7) * 1.8 : 0;
    const trRad = mesh.rad * tr.scale;
    const trTop = tr.z + (mesh.cz + mesh.rad) * tr.scale;
    // On GPU, let drawMesh run the shadow-zone check so off-screen trees keep casting shadows.
    if (!fb.gpuOnly && fb.sphereHidden(cam, tr.x + shakeX, tr.y, tr.z + mesh.cz * tr.scale, trRad)) continue;

    const tFade = f.foregroundFade(cam, focusX, focusY, focusZ, tr.x, tr.y, trTop, trRad);
    if (tFade === "hide") continue;
    fb.stipple = tFade === "stipple";
    if (!s.calm) {
      const gust = 0.6 + 0.4 * Math.sin(s.t * 0.035 + tr.x * 0.012 + tr.y * 0.008);
      const sw = wind * (gust + 0.15 * Math.sin(s.t * 0.21 + tr.x));
      fb.swayX = sw;
      fb.swayY = sw * 0.35;
      fb.swayH = (mesh.cz + mesh.rad) * tr.scale;
    }
    // In the afterlife the trees are charred dark under their flames.
    // A tree struck by lightning burns too: flames that catch fast and gutter as it burns through.
    const struck = tr.burn ? Math.min(1, (LIGHTNING_BURN - tr.burn) / 12) * Math.min(1, tr.burn / 40) : 0;
    const burnK = Math.max(f.afterlife, struck);
    const treeSnow = s.snowCover > 0.08 && !tr.burn && f.afterlife < 0.2 ? s.snowDepthAt(tr.x, tr.y) : 0;
    const snowLevel = treeSnow > 0.7 ? 3 : treeSnow > 0.4 ? 2 : treeSnow > 0.16 ? 1 : 0;
    const drawnMesh = snowLevel !== 0 ? snowyTreeMesh(mesh, snowLevel) : mesh;
    if (snowLevel > 0 && tr.shake === 11 && !s.calm) {
      for (let k = 0; k < 4; k++) {
        s.particles.push({
          x: tr.x + (k - 1.5) * 5, y: tr.y + ((k & 1) ? 4 : -4), z: tr.z + mesh.cz * tr.scale * 1.15,
          vx: (k - 1.5) * 0.25, vy: ((k & 1) ? 0.25 : -0.25), vz: 0.4,
          size: 2.2, color: "#e8f2ff", life: 28, maxLife: 28, kind: "smoke",
        });
      }
    }
    fb.drawMesh(cam, drawnMesh, tr.x + shakeX, tr.y, tr.z, tr.yaw, tr.scale, charTint(Math.max(f.afterlife, tr.burn ? 0.8 : 0)));
    if (tFade === "none") drawMeshFlames(fb, cam, s, drawnMesh, tr.x + shakeX, tr.y, tr.z, tr.yaw, tr.scale, burnK, struck > f.afterlife ? STRUCK_FLAMES : TREE_FLAMES);
    fb.swayX = fb.swayY = 0;
    fb.stipple = false;
  }
}

/** Dropped Firewood Logs Fresh drops pop out and bounce before they settle into the hover bob (slice 23). */
export function drawDrops(f: PropsFrame): void {
  const { cam } = f;
  const s = f.sim;
  const fb = f.fb;
  const { cx, cy, propR2 } = f;
  const liveDrop = f.liveDrop;
  liveDrop.clear();
  for (const d of s.drops) {
    liveDrop.add(d.id);
    if (!f.dropBorn.has(d.id)) f.dropBorn.set(d.id, s.t);
    if ((d.x - cx) * (d.x - cx) + (d.y - cy) * (d.y - cy) > propR2) continue;
    const age = s.t - f.dropBorn.get(d.id)!;
    const hop = s.calm ? 0 : dropHop(age);
    const bob = Math.sin(d.bob) * 1.8 + 2;
    fb.drawMeshPose(cam, f.logMesh, d.x, d.y, d.z + bob + hop, d.bob * 0.4, hop * 0.08, 0, 1);
  }
  for (const id of f.dropBorn.keys()) if (!liveDrop.has(id)) f.dropBorn.delete(id);
}

/** Which flora a tree is drawn as: some broadleaf spots get a conifer instead. */
export function treeLook(s: LittleFireSim, tr: { id: number; x: number; y: number; kind: "oak" | "birch" }): ReturnType<typeof speciesFor> | "pine" {
  const species = speciesFor(tr.kind, s.zoneAt(tr.x, tr.y), Math.abs(tr.y - s.riverCenterY(tr.x)));
  return species === "broadleaf" && hash2(tr.id, 13, s.seed) < 0.36 ? "pine" : species;
}

const SNOWY_MESH_CACHE = new WeakMap<Mesh3D, Mesh3D[]>();
const SNOW_LEVEL_AMOUNT = [0, 0.38, 0.68, 0.94] as const;

/** Returns a cached snow-dusted copy of a tree mesh (3 discrete levels, zero per-frame allocs). */
function snowyTreeMesh(mesh: Mesh3D, level: 1 | 2 | 3): Mesh3D {
  let slots = SNOWY_MESH_CACHE.get(mesh);
  if (!slots) {
    slots = [];
    SNOWY_MESH_CACHE.set(mesh, slots);
  }
  if (slots[level]) return slots[level];
  const amt = SNOW_LEVEL_AMOUNT[level];
  const minZ = mesh.cz * 0.45;
  const tris = mesh.tris.map((t) => {
    const ux = t.bx - t.ax, uy = t.by - t.ay, uz = t.bz - t.az;
    const vx = t.cx - t.ax, vy = t.cy - t.ay, vz = t.cz - t.az;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    const up = nz / len;
    const avgZ = (t.az + t.bz + t.cz) / 3;
    if (up <= 0.32 || avgZ <= minZ) return t;
    const k = clamp(((up - 0.32) / 0.55) * amt, 0, 0.92);
    return {
      ...t,
      r: Math.round(t.r * (1 - k) + 236 * k),
      g: Math.round(t.g * (1 - k) + 243 * k),
      b: Math.round(t.b * (1 - k) + 252 * k),
      finish: k > 0.3 ? FINISH.wax : t.finish,
    };
  });
  // Build a fresh Mesh3D without spreading `mesh`, so host-attached GPU batch handles (e.g. `mesh[BATCH]`) aren't copied.
  const out: Mesh3D = {
    tris,
    cz: mesh.cz,
    rad: mesh.rad,
    sway: mesh.sway,
    lod: mesh.lod ? snowyTreeMesh(mesh.lod, level) : undefined,
  };
  slots[level] = out;
  return out;
}

export function treeMeshFor(f: PropsFrame, tr: { id: number; x: number; y: number; kind: "oak" | "birch"; variant: number }, birch: Mesh3D[]): Mesh3D {
  let m = f.treeMesh.get(tr.id);
  if (m) return m;
  const sp = treeLook(f.sim, tr);
  const list = sp === "birch" ? birch : getFlora()[sp];
  m = list[tr.variant % list.length];
  f.treeMesh.set(tr.id, m);
  return m;
}
