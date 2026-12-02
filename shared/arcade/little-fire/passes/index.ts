/**
 * The 3D passes in draw order, one entry per profiler phase. The framebuffer is
 * order-sensitive (glow paint, lights on and off, stipple), so the order within
 * and between them is part of the picture.
 */
import { drawEdgeEvent, drawNpcs, drawRimNomad } from "./npcs";
import { drawFirePit, drawTent, drawTorches, drawVillage, drawWindbreak } from "./camp";
import { drawFoes } from "./foes";
import type { FrameCtx } from "./frame";
import { drawAtmosphere, drawBlobShadows, drawSlamRings, drawVoxelFlames } from "./fx";
import { drawHero } from "./hero";
import { drawPenguins } from "./penguins";
import { drawWildlife } from "./wildlife";
import { drawParticles, drawProjectiles } from "./projectiles";
import { drawDecor, drawDrops, drawGrass, drawRocks, drawScatter, drawTrees, drawUndergrowth } from "./props";
import { DECOR_RADIUS } from "./shared";
import { drawBridge, drawCaveEntrances, drawFences, drawHorizonMountains, drawTerrainAndRiver } from "./terrain";

export interface Pass {
  readonly name: string;
  readonly draw: (f: FrameCtx) => void;
}

/** Ground, river, cave arches, horizon peaks, footprints, bridges and fences. */
function drawTerrain(f: FrameCtx): void {
  drawTerrainAndRiver(f);
  drawCaveEntrances(f);
  drawHorizonMountains(f);
  f.prints.draw(f.fb, f.cam, f.heightFn, f.cx, f.cy, DECOR_RADIUS);
  for (const b of f.sim.bridges) drawBridge(f, f.cam, b);
  drawFences(f, f.cam, f.cx, f.cy, f.cz);
}

function drawCamp(f: FrameCtx): void {
  drawTent(f);
  drawFirePit(f);
  drawWindbreak(f);
  drawVillage(f);
  drawNpcs(f);
  drawRimNomad(f);
  drawEdgeEvent(f);
  drawTorches(f);
}

function drawProps(f: FrameCtx): void {
  drawRocks(f);
  drawScatter(f);
  drawGrass(f);
  drawDecor(f);
  drawUndergrowth(f);
  drawTrees(f);
  drawDrops(f);
}

function drawActors(f: FrameCtx): void {
  drawFoes(f);
  drawPenguins(f);
  drawWildlife(f);
  drawProjectiles(f);
  drawParticles(f);
  drawHero(f);
}

/** Flames and grounding shadows in the framebuffer, slam rings, ground fog, then weather. */
function drawEffects(f: FrameCtx): void {
  drawVoxelFlames(f);
  drawBlobShadows(f);
  drawSlamRings(f, f.cam);
  drawAtmosphere(f, f.cam, f.zone, ...f.horizon);
}

export const PASSES: readonly Pass[] = [
  { name: "terrain", draw: drawTerrain },
  { name: "camp", draw: drawCamp },
  { name: "props", draw: drawProps },
  { name: "actors", draw: drawActors },
  { name: "fx", draw: drawEffects },
];
