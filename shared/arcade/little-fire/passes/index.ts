/**
 * The 3D passes in draw order, one entry per profiler phase. The framebuffer is
 * order-sensitive (glow paint, lights on and off, stipple), so the order within
 * and between them is part of the picture.
 */
import { drawEdgeEvent, drawNpcs, drawRimNomad } from "./npcs";
import { drawFirePit, drawTent, drawTorches, drawVillage, drawWindbreak } from "./camp";
import { drawFoes } from "./foes";
import type { FrameCtx } from "./frame";
import { drawAtmosphere, drawBlobShadows, drawHearingDebug, drawRainSplashes, drawSlamRings, drawVoxelFlames } from "./fx";
import { drawFriends, drawHero } from "./hero";
import { drawPenguins } from "./penguins";
import { drawWildlife } from "./wildlife";
import { drawParticles, drawProjectiles } from "./projectiles";
import { drawDecor, drawDrops, drawGrass, drawRocks, drawScatter, drawTrees, drawUndergrowth } from "./props";
import { DECOR_RADIUS } from "./shared";
import { drawBridge, drawCaveEntrances, drawFences, drawHorizonMountains, drawTerrainAndRiver } from "./terrain";
import { drawUsables } from "./usable";
import { valleyUsables } from "./usables";
import { drawWorldTree } from "./world-tree";

export interface Pass {
  readonly name: string;
  readonly draw: (f: FrameCtx) => void;
}

/** Ground, river, cave arches, horizon peaks, footprints, bridges and fences. */
function drawTerrain(f: FrameCtx): void {
  drawTerrainAndRiver(f);
  drawCaveEntrances(f);
  drawWorldTree(f);
  drawHorizonMountains(f);
  f.prints.draw(f.fb, f.cam, f.heightFn, f.cx, f.cy, DECOR_RADIUS * f.viewScale);
  for (const b of f.sim.bridges) drawBridge(f, f.cam, b);
  drawFences(f, f.cam, f.cx, f.cy, f.cz);
}

function drawCamp(f: FrameCtx): void {
  const prof = f.fb.prof;
  prof?.begin("camp-tent");
  drawTent(f);
  prof?.end("camp-tent");
  prof?.begin("camp-fire");
  drawFirePit(f);
  prof?.end("camp-fire");
  prof?.begin("camp-village");
  drawWindbreak(f);
  drawVillage(f);
  prof?.end("camp-village");
  prof?.begin("camp-npcs");
  drawNpcs(f);
  drawRimNomad(f);
  drawEdgeEvent(f);
  prof?.end("camp-npcs");
  prof?.begin("camp-torches");
  drawTorches(f);
  prof?.end("camp-torches");
}

function drawProps(f: FrameCtx): void {
  const prof = f.fb.prof;
  prof?.begin("props-rocks");
  drawRocks(f);
  prof?.end("props-rocks");
  prof?.begin("props-scatter");
  drawScatter(f);
  prof?.end("props-scatter");
  prof?.begin("props-grass");
  drawGrass(f);
  prof?.end("props-grass");
  prof?.begin("props-decor");
  drawDecor(f);
  drawUndergrowth(f);
  prof?.end("props-decor");
  prof?.begin("props-trees");
  drawTrees(f);
  prof?.end("props-trees");
  prof?.begin("props-drops");
  drawDrops(f);
  drawUsables(f, f.cam, valleyUsables(f));
  prof?.end("props-drops");
}

function drawActors(f: FrameCtx): void {
  const prof = f.fb.prof;
  prof?.begin("actors-foes");
  drawFoes(f);
  prof?.end("actors-foes");
  prof?.begin("actors-wildlife");
  drawPenguins(f);
  drawWildlife(f);
  prof?.end("actors-wildlife");
  prof?.begin("actors-fx");
  drawProjectiles(f);
  drawParticles(f);
  prof?.end("actors-fx");
  prof?.begin("actors-hero");
  drawHero(f);
  drawFriends(f);
  prof?.end("actors-hero");
}

/** Flames and grounding shadows in the framebuffer, slam rings, ground fog, then weather. */
function drawEffects(f: FrameCtx): void {
  drawVoxelFlames(f);
  drawBlobShadows(f);
  drawSlamRings(f, f.cam);
  drawHearingDebug(f, f.cam);
  drawRainSplashes(f);
  drawAtmosphere(f, f.cam, f.zone, ...f.horizon);
}

export const PASSES: readonly Pass[] = [
  { name: "terrain", draw: drawTerrain },
  { name: "camp", draw: drawCamp },
  { name: "props", draw: drawProps },
  { name: "actors", draw: drawActors },
  { name: "fx", draw: drawEffects },
];
