/**
 * Tile ground (`TileStage`) as a cavern and a World Tree realm draw it: the
 * baked rock around the view, then its pillars and pots.
 */
import { LowPoly } from "../../pixel/lowpoly";
import type { Cam3D, Mesh3D } from "../../pixel/raster3d";
import { mulberry32 } from "../../pixel/terrain";
import { CAVE_TILE, caveTileKey } from "../cave";
import { CAVE_CHUNK, type caveTerrain } from "../cave-chunks";
import { CAVE_STEP } from "../cave-relief";
import { nearbyCaveScenery } from "../cave-scenery";
import type { TileStage } from "../stage";
import type { FrameCtx } from "./frame";

type StageFrame = Pick<FrameCtx, "caveChunks" | "fb" | "sim">;
type Terrain = ReturnType<typeof caveTerrain>;
/** The camera's focus, and how far from it to draw. */
export interface StageView { x: number; y: number; halfX: number; halfY: number }

export function rgbHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Box-built props keep all faces at distance instead of dropping walls and necks in LowPoly's area LOD. */
export function buildNoLod(lp: LowPoly): Mesh3D {
  const m = lp.build();
  m.lod = undefined;
  return m;
}

const potIntactMesh: Mesh3D = (() => {
  const lp = new LowPoly(mulberry32(701), true);
  lp.box(0, 0, 0, 7, 7, 2, { c: rgbHex(118, 72, 53), vary: 0 });
  lp.box(0, 0, 2, 11, 10, 4, { c: rgbHex(160, 102, 74), vary: 0 });
  lp.box(0, 0, 6, 12, 11, 2, { c: rgbHex(128, 70, 50), vary: 0 });
  lp.box(0, 0, 8, 10, 9, 2, { c: rgbHex(168, 108, 78), vary: 0 });
  lp.box(0, 0, 10, 5, 5, 2, { c: rgbHex(150, 95, 69), vary: 0 });
  lp.box(0, 0, 12, 7, 7, 1, { c: rgbHex(190, 128, 86), vary: 0 });
  return buildNoLod(lp);
})();

const potBrokenMesh: Mesh3D = (() => {
  const lp = new LowPoly(mulberry32(702), true);
  lp.box(0, 0, 0, 7, 7, 2.5, { c: rgbHex(116, 70, 52), vary: 0 });
  lp.box(-5.25, -0.5, 0, 3.5, 3, 1, { c: rgbHex(140, 88, 66), vary: 0 });
  lp.box(5.25, 2.5, 0, 3.5, 3, 1.5, { c: rgbHex(158, 100, 74), vary: 0 });
  lp.box(0.5, 5.25, 0, 3, 2.5, 0.8, { c: rgbHex(150, 95, 70), vary: 0 });
  lp.box(2.5, -5.75, 0, 3, 2.5, 1, { c: rgbHex(132, 82, 62), vary: 0 });
  return buildNoLod(lp);
})();

const pillarMeshes = new Map<string, Mesh3D>();
function getPillarMesh(radius: number, wr: number, wg: number, wb: number): Mesh3D {
  const key = `${radius}|${wr}|${wg}|${wb}`;
  let mesh = pillarMeshes.get(key);
  if (!mesh) {
    const lp = new LowPoly(mulberry32(703), true);
    lp.box(0, 0, 0, radius * 2, radius * 2, 4, { c: rgbHex(wr + 7, wg + 7, wb + 7), vary: 0 });
    for (let z = 4; z < 28; z += 8) {
      const r = radius - 2 - Math.floor(z / 9);
      lp.box(0, 0, z, r * 2, r * 2, 8, { c: rgbHex(wr + z, wg + z, wb + z), vary: 0 });
    }
    mesh = buildNoLod(lp);
    if (pillarMeshes.size < 64) pillarMeshes.set(key, mesh);
  }
  return mesh;
}

/**
 * Draws the rock around `view`. Returns whether something at a height is hidden
 * by the bridge deck the hero is walking under. `cutaway` opens that deck.
 */
export function drawStageTerrain(f: StageFrame, cam: Cam3D, stage: TileStage, terrain: Terrain, view: StageView,
  cutaway = true): (z: number) => boolean {
  const { fb, sim: { hero } } = f;
  const left = Math.floor((view.x - view.halfX) / CAVE_CHUNK);
  const right = Math.floor((view.x + view.halfX) / CAVE_CHUNK);
  const near = Math.floor((view.y - view.halfY) / CAVE_CHUNK);
  const far = Math.floor((view.y + view.halfY) / CAVE_CHUNK);
  // Under a bridge (or just past one, where the steep camera still looks
  // through it), the nearby decks are left out so the hero stays in view.
  let underDeck = false;
  for (let dy = -2; dy <= 0 && !underDeck; dy++) {
    for (let dx = -1; dx <= 1 && !underDeck; dx++) {
      const deck = stage.world.decks.get(caveTileKey(hero.x + dx * CAVE_TILE, hero.y + dy * CAVE_TILE));
      underDeck = !!deck && deck.z > hero.z + CAVE_STEP;
    }
  }
  fb.overheadDeckCutaway = underDeck && cutaway;
  // Nearest chunks to the camera focus first (so boss cutaways load cleanly too).
  const focusColumn = Math.floor(view.x / CAVE_CHUNK), focusRow = Math.floor(view.y / CAVE_CHUNK);
  const order: [number, number, number][] = [];
  for (let row = near; row <= far; row++) {
    for (let column = left; column <= right; column++) {
      order.push([column, row, Math.max(Math.abs(column - focusColumn), Math.abs(row - focusRow))]);
    }
  }
  order.sort((a, b) => a[2] - b[2]);
  f.caveChunks.beginFrame();
  for (const [column, row, ring] of order) {
    {
      const chunk = f.caveChunks.get(stage.world, terrain.stamp, terrain.input, column, row, ring <= 1);
      if (!chunk) continue;
      // Where Metal's ray-traced camera cutaway shader (`nativeCutEdge`) is running, leave overhead bridge decks
      // intact so it fades a window around the hero without popping chunks. On WebGL (`gpuOnly`), stipple-fade
      // nearby overhead decks like overworld trees; on CPU, omit them.
      const nearDeck = !fb.shaderCutaway && underDeck && Math.abs(chunk.x - hero.x) < 76 && Math.abs(chunk.y - hero.y) < 76;
      for (const { mesh, emit, spec, shin, deck } of chunk.layers) {
        if (deck && nearDeck && !fb.gpuOnly) continue;
        const fadeDeck = deck && nearDeck && fb.gpuOnly;
        if (fadeDeck) fb.stipple = true;
        fb.drawMesh(cam, mesh, chunk.x, chunk.y, 0, 0, 1, 1, emit, spec, shin);
        if (fadeDeck) fb.stipple = false;
      }
    }
  }
  return z => !fb.shaderCutaway && underDeck && z > hero.z + CAVE_STEP;
}

/** The stone supports and pots standing on a stage. */
export function drawStageProps(f: StageFrame, cam: Cam3D, stage: TileStage, terrain: Terrain, view: StageView,
  hiddenOverhead: (z: number) => boolean): void {
  const { fb, sim: s } = f;
  const [wr, wg, wb] = stage.style.wall;
  const range = Math.max(240, view.halfX + 24);
  const inView = (x: number, y: number) =>
    Math.abs(x - view.x) <= view.halfX + 20 && Math.abs(y - view.y) <= view.halfY + 20;
  // Cracked stone supports break up the sight lines across each chamber.
  for (const { x, y, radius, z } of nearbyCaveScenery(stage.scenery.pillars, view.x, view.y, range)) {
    if (!inView(x, y)) continue;
    const base = z ?? s.surfaceZ(x, y);
    if (hiddenOverhead(base)) continue;
    fb.drawMesh(cam, getPillarMesh(radius, wr, wg, wb), x, y, base, 0, 1, 1);
  }
  for (const { x, y, z, broken } of nearbyCaveScenery(stage.scenery.pots, view.x, view.y, range)) {
    if (terrain.hidden(x, y) || !inView(x, y)) continue;
    const base = z ?? s.surfaceZ(x, y);
    if (hiddenOverhead(base)) continue;
    fb.drawMesh(cam, broken ? potBrokenMesh : potIntactMesh, x, y, base, 0, 1, 1);
  }
}
