/**
 * What a Little Fire render pass gets each frame. The renderer fills one
 * `FrameCtx` after its setup phase (camera, sky, fog) and hands it to each
 * pass in turn; a pass draws into `fb` and never changes sim state. The one
 * exception is `sim.deaths`: the render side owns that queue, so `drawFoes`
 * and `drawCave` shatter each foe that died and then empty it.
 *
 * Passes live in `passes/`, one file per thing drawn (see `penguins.ts`).
 * When a pass needs renderer state that isn't here (a mesh cache, a pool),
 * add it to `FrameCtx` rather than passing the renderer itself.
 */
import type { Cam3D, Framebuffer3D } from "../../pixel/raster3d";
import type { CharacterRigs } from "../character-rigs";
import type { LittleFireSim, TerrainZone } from "../sim";
import type { LittleFireRenderer } from "../render";
import type { PixelPainter } from "../../pixel/painter";

/** Private members are named by indexed access, so the types follow the renderer. */
type Renderer = LittleFireRenderer<unknown, unknown>;
type Painter = PixelPainter<unknown, unknown>;

export interface FrameCtx {
  /** The world being drawn, the ground's height in it: plain fields, refreshed as each pass starts, as the passes read them thousands of times a frame. */
  sim: LittleFireSim;
  readonly fb: Framebuffer3D;
  cam: Cam3D;
  /** Centre of detail (the hero, or the cozy-mode focus) and the squared radius props and actors draw within. */
  cx: number;
  cy: number;
  /** Height of the detail centre. */
  cz: number;
  propR2: number;
  /** Draw radii widen by this on wide screens (Renderer.updateViewScale). */
  viewScale: number;
  /** How far Valhalla's afterlife look has come in (0 to 1, eased). */
  readonly afterlife: number;
  /** How far the bridges are alight for No Bridges (a Valhalla oath) at night (0 to 1, eased). */
  readonly bridgeFire: number;
  /** The hero's biome and the eased horizon colour, for fog and weather. */
  zone: TerrainZone;
  horizon: [number, number, number];
  readonly rigs: CharacterRigs;
  /** Sun reaching a point (0 in terrain shadow … 1 in full sun), for rig shading. */
  readonly sunExposure: (x: number, y: number, z: number) => number;
  readonly aoAt: Renderer["aoAt"];
  liveFoes: Renderer["liveFoes"];
  readonly debris: Renderer["debris"];
  readonly flashes: Renderer["flashes"];
  readonly decals: Renderer["decals"];
  readonly debrisTick: Renderer["debrisTick"];
  heightFn: Renderer["heightFn"];
  lastWalk: Renderer["lastWalk"];
  heroMove: Renderer["heroMove"];
  readonly toScreen2D: Renderer["toScreen2D"];
  readonly px: Painter["px"];
  readonly pitBaseZ: Renderer["pitBaseZ"];
  readonly pitLit: Renderer["pitLit"];
  readonly logMesh: Renderer["logMesh"];
  heightAt: Renderer["heightAt"];
  readonly propRadius: Renderer["propRadius"];
  readonly foregroundFade: Renderer["foregroundFade"];
  readonly mayFade: Renderer["mayFade"];
  readonly tentMesh: Renderer["tentMesh"];
  readonly tentCloth: Renderer["tentCloth"];
  readonly pitUnlit: Renderer["pitUnlit"];
  readonly runStartT: Renderer["runStartT"];
  pitPieces: Renderer["pitPieces"];
  torchPieces: Renderer["torchPieces"];
  readonly torchMesh: Renderer["torchMesh"];
  readonly liveTorch: Renderer["liveTorch"];
  readonly torchBorn: Renderer["torchBorn"];
  readonly torchAt: Renderer["torchAt"];
  crumbles: Renderer["crumbles"];
  readonly wake: Renderer["wake"];
  readonly bendOut: Renderer["bendOut"];
  scatterWorld: Renderer["scatterWorld"];
  scatterCache: Renderer["scatterCache"];
  readonly ground: Renderer["ground"];
  readonly cozyBlend: Renderer["cozyBlend"];
  gpuGrassKey: Renderer["gpuGrassKey"];
  readonly gpuGrassBuf: Renderer["gpuGrassBuf"];
  gpuGrassCount: Renderer["gpuGrassCount"];
  gpuGrassBalancedCount: Renderer["gpuGrassBalancedCount"];
  gpuGrassVer: Renderer["gpuGrassVer"];
  readonly liveDrop: Renderer["liveDrop"];
  readonly dropBorn: Renderer["dropBorn"];
  readonly treeMesh: Renderer["treeMesh"];
  readonly detailFocus: Renderer["detailFocus"];
  readonly splatTick: Renderer["splatTick"];
  readonly lastWakeSteps: Renderer["lastWakeSteps"];
  readonly fog: Renderer["fog"];
  readonly clearings: Renderer["clearings"];
  readonly wxLights: Renderer["wxLights"];
  readonly weather: Renderer["weather"];
  readonly fireflies: Renderer["fireflies"];
  readonly wildlife: Renderer["wildlife"];
  readonly line: Painter["line"];
  readonly circle: Painter["circle"];
  readonly rect: Painter["rect"];
  readonly cellLit: Renderer["cellLit"];
  readonly sharedCellLit: Renderer["sharedCellLit"];
  readonly wet: Renderer["wet"];
  readonly puddleLevel: Renderer["puddleLevel"];
  readonly rain: Renderer["rain"];
  readonly sky: Renderer["sky"];
  staticLandKey: Renderer["staticLandKey"];
  staticLandVer: Renderer["staticLandVer"];
  readonly landCellCache: Renderer["landCellCache"];
  readonly staticWaterCells: Renderer["staticWaterCells"];
  readonly bridgeMesh: Renderer["bridgeMesh"];
  horizonMeshes: Renderer["horizonMeshes"];
  horizonWorld: Renderer["horizonWorld"];
  horizonPeaks: Renderer["horizonPeaks"];
  readonly textC: Painter["textC"];
  readonly hudImage: Painter["hudImage"];
  readonly bevelPanel: Painter["bevelPanel"];
  readonly text: Painter["text"];
  readonly bevelButton: Painter["bevelButton"];
  readonly pill: Painter["pill"];
  readonly W: Painter["W"];
  /** How wide the picture `cam` takes is, in game pixels: `W`, or both halves of a screen two players share. */
  readonly viewW: Renderer["viewW"];
  /** In a cavern or a realm: what the camera follows, how far it is pulled back (1 is the usual distance), and how wide its picture is in the framebuffer's pixels. */
  readonly focus: Renderer["focus"];
  readonly pull: Renderer["pull"];
  readonly camW: Renderer["camW"];
  readonly speechBubble: Painter["speechBubble"];
  readonly H: Painter["H"];
  readonly band: Painter["band"];
  readonly bannerBar: Painter["bannerBar"];
  readonly strokeRect: Painter["strokeRect"];
  readonly tickerText: Painter["tickerText"];
  readonly clip: Painter["clip"];
  caveMapCache: Renderer["caveMapCache"];
  chestRevealTarget: Renderer["chestRevealTarget"];
  chestRevealStart: Renderer["chestRevealStart"];
  caveCamRoom: Renderer["caveCamRoom"];
  caveCamLevel: Renderer["caveCamLevel"];
  caveOverlook: Renderer["caveOverlook"];
  caveEscape: Renderer["caveEscape"];
  caveEscapeAt: Renderer["caveEscapeAt"];
  lastCam: Renderer["lastCam"];
  readonly stepFlashes: Renderer["stepFlashes"];
  readonly gearShot: Renderer["gearShot"];
  readonly stepCaveBlows: Renderer["stepCaveBlows"];
  readonly configurePost: Renderer["configurePost"];
  readonly caveChunks: Renderer["caveChunks"];
  readonly caveImpacts: Renderer["caveImpacts"];
  readonly caveBossRigs: Renderer["caveBossRigs"];
  readonly probeWeaponAcoustics: Renderer["probeWeaponAcoustics"];
  readonly tryGpuPost: Renderer["tryGpuPost"];
  readonly applyPost: Renderer["applyPost"];
  readonly blitFB: Painter["blitFB"];
  readonly prints: Renderer["prints"];
}
