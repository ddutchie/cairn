import { ArrivalCamera } from "./arrival-camera";
import { AttractMode } from "./attract";
import { type AcousticProbe, type AcousticReflection } from "../pixel/acoustics";
import { CharacterRigs } from "./character-rigs";
import { blocksSpeaker, CAVE_IMPACT_TICKS, DECOR_RADIUS, LiveFoe, PROP_RADIUS, treeWind } from "./passes/shared";
import { treeLook } from "./passes/props";
export { dropHop, treeWind } from "./passes/shared";
import type { FrameCtx } from "./passes/frame";
import { PASSES } from "./passes/index";
import type { CaveBossAttack } from "./cave-boss";
import { CaveChunkCache } from "./cave-chunks";
import { caveTileKey } from "./cave";
import { caveSurfaceAt } from "./cave-nav";
import { drawDebugOverlays, recordDebugLights } from "./passes/hud/debug";
/**
 * A Little Fire — 3D renderer.
 *
 * Renders the low-poly faceted forest, sunken river with whitewater ripples,
 * arched plank bridges, split-rail fences, camp clearing with tent and fire pit,
 * scattered Wanderer NPC camps with their own little fires, distinct terrain
 * biomes (Gloomstone Cavern with crystals & arch, Amber Crags, Mossy Stone Ruins,
 * Peat Hollow), day-to-night lighting with warm multi-fire falloff, and particles.
 */

import { hudFrame, type PixelHud } from "../pixel/hud";
import { clamp } from "../pixel/kinds";
import { PixelPainter, type PixelBackend } from "../pixel/painter";
import { arcadeFx, vignetteFor } from "../pixel/fx-settings";
import { PostFx } from "../pixel/post";
import { projectToScreen } from "../pixel/camera3d";
import { HERO_SPECS, getForestMeshes } from "./models";
import { fireLightAtten, phaseGrade, rigSun, sunVisibility } from "../pixel/daycycle";
import { GroundDecals } from "../pixel/decals";
import { FxTicker } from "../pixel/scene3d";
import { LightFlashPool } from "../pixel/flashes";
import { FootprintTrail, type FootprintKind } from "../pixel/trails";
import { GroundFog, WakeField, type WakeClearing } from "../pixel/wake";
import { type AsmPiece } from "../pixel/assemble";
import { LowPoly } from "../pixel/lowpoly";
import { decorRadius } from "./decor";
import { gustBuild, auroraTonight, isRainy, isSnowy, SNOW_LINE } from "./weather";
import { Wildlife, type WildlifeEnv } from "./wildlife";
import { Debris, type RigKit } from "../pixel/rig";
import { mulberry32 } from "../pixel/terrain";
import { WeatherFx, WorldFireflies, type WeatherLight, type WeatherType } from "../pixel/weather";
import { Framebuffer3D, ensureFB, makeCam3D, raycastHeightfield, type Cam3D, type LightRig, type Mesh3D, type PortRiverCell, type RigPointLight } from "../pixel/raster3d";
import { assignShadows, budgetLights, edgeFade } from "../pixel/light-budget";
import { rgb } from "../pixel/terrain";
import { createGroundCeiling, createRenderHeightSampler } from "./world/render-height";
import { aoBilinear, BAKE_CELL, BAKE_N, BAKE_R, bakeGround, bakeIndex, type BakedGround } from "./ground";
import type { LandCellCache } from "./passes/terrain";
import { hearthLight, easeSky, lookOf, skyTarget, type SkyState } from "./biomes";
import {
  buildBridgeMesh,
  buildFirePitMesh,
  buildTentMesh,
  buildLogMesh,
} from "./models";
import { halfHud, middleOf, zoomFor, type CouchView } from "./net/couch";
import { CYCLE_FRAMES, WORLD_R, type LittleFireSim, type WandererCamp, type WeatherKind } from "./sim";
import { forFires, drawParticleFx, drawWaterGlints } from "./passes/fx";
import { drawWorldOverlays, drawColliders } from "./passes/hud/overlays";
import { drawAutosaveBadge, drawHud } from "./passes/hud/hud";
import { drawFelag, drawGroupHud } from "./passes/hud/felag";
import { drawMapOverlay } from "./passes/hud/map-overlay";
import { drawCharacterSheet, drawGameOver, drawLogoHeader, drawTitle, edgeShade } from "./passes/hud/panels";
import { drawSettingsPanel } from "./passes/hud/settings-panel";
import { aimCave, drawCave, drawCaveHud, drawCaveLabels } from "./passes/cave/cave";
import { inDreamCamp } from "./dream-camp";
import { aimCamp, drawCampHud, drawCampLabels, drawDreamCamp } from "./passes/realm/dream-camp";
import { aimRealm, drawRealmHud, drawRealmLabels, drawStageRealm } from "./passes/realm/stage-realm";
import { friendNear, PULL_LOWER, PULL_MOST, TOGETHER, tripPull } from "./trip-camera";
import { appendSkyBoltLights, skyBoltFlash } from "./passes/projectiles";

export { fireLightAtten, phaseGrade, rigSun, sunVisibility, type RigSun } from "../pixel/daycycle";

/** Camp torch: a tapered post, a binding and a pitch-soaked head (LowPoly, flat-lit). */
function buildTorchMesh(): Mesh3D {
  const lp = new LowPoly(mulberry32(77), true);
  lp.seg([0, 0, 0], [0.3, 0.2, 9], 1.1, 0.8, 5, { c: "#6c4424", vary: 0.06 }, { cap: false });
  lp.column(0.3, 0.2, 7.2, 1.15, 1.15, 1.2, 6, { c: "#3a2a1c", vary: 0.04 });
  lp.blob(0.3, 0.2, 9.6, 1.4, 1.4, 1.1, { c: "#2a1d14", vary: 0.08 }, 0, 0.15);
  const mesh = lp.build();
  mesh.lod = undefined;
  return mesh;
}

/** Snow cover starts around here in the ground bake (`ground.ts` cover ramp 15..23). */
/** Height of the valley snow line is shared via `SNOW_LINE` in `weather.ts`. */

/** How strongly fires make the air above them swim (1 was the old strength). */
const HEAT_HAZE_GAIN = 0.55;
/** Cozy mode's share of that, with the camera close on the fire. */
const HEAT_HAZE_COZY = 0.4;

/** World units between the still marks a walking hero leaves in the mist. */
const TRAIL_GAP = 18;
/** The same for foes, whose trails are lighter and shorter. */
const FOE_TRAIL_GAP = 22;
/** Distance between the still marks a projectile leaves in the mist. */
const SHOT_TRAIL_GAP = 20;

/**
 * A misty day's look on the GPU's volumetric fog (High quality). The aim is a
 * budget: the fog changes the frame about 3× as much as on a clear day, at any
 * time of day, measured with the harness's pass audit.
 */
/** How much the fog thins at full daylight (0 = as thick as at night). */
const MIST_DAY_THIN = 0.45;
/** Extra fog density at full mist (on top of 1.35). */
const MIST_DAY_DENSITY = 0.35;
/** How far the fog's top lifts above the ground (world units; the per-surface mist lifts 22). */
const MIST_DAY_LIFT = 10;
/** The share of the misty-day boost the per-surface mist keeps where the volumetric fog runs. */
const MIST_DAY_SURFACE = 0.25;
/** How much the glow round the fire and torches dims at full mist. */
const MIST_DAY_GLOW = 0.45;

/** How far an ash day thickens the valley mist (a misty day is 1). */
const ASH_DAY_FOG = 0.5;

/** Cloud cover by the day's weather: a few fair-weather clouds when clear, overcast in storms. */
const SKY_COVER: Record<WeatherKind, number> = {
  clear: 0.3,
  breeze: 0.45,
  mist: 0.62,
  ash: 0.7,
  squall: 0.86,
  storm: 1,
  snow: 0.8,
  blizzard: 0.95,
};

/** Weather type + intensity for the day's weather at the hero's zone and height. Pure. */
export function pickWeather(weather: WeatherKind, zone: string, height: number, daylight = 1): { type: WeatherType; intensity: number } {
  if (weather === "snow") return { type: "snow", intensity: 0.88 };
  if (weather === "blizzard") return { type: "snow", intensity: 1 };
  // Act II's first day: ash from the burned village drifts over the whole valley.
  if (weather === "ash") return { type: "ash", intensity: 0.75 };
  if (weather === "squall" || weather === "storm") {
    if (height > SNOW_LINE) return { type: "snow", intensity: weather === "storm" ? 1 : 0.8 };
    return { type: "rain", intensity: weather === "storm" ? 0.7 : 0.45 };
  }
  if (zone === "crags") return { type: "ash", intensity: weather === "breeze" ? 0.4 : 0.22 };
  if (weather === "clear" && daylight < 0.55 && (zone === "hollow" || zone === "woods")) return { type: "firefly", intensity: 0.45 };
  return { type: "none", intensity: 0 };
}

export class LittleFireRenderer<Img = unknown, Frame = unknown> extends PixelPainter<Img, Frame> {
  private readonly host: LittleFireSim;
  private get sim(): LittleFireSim { return this.host.attract?.guest ?? this.host; }
  private fb: Framebuffer3D;
  private readonly post = new PostFx(4);
  private readonly weather = new WeatherFx(140, 7, 233 * 320);
  private readonly fireflies = new WorldFireflies(28, 19);
  private readonly wildlife = new Wildlife(41);
  private prevWxCamX = 0;
  private prevWxCamY = 0;
  private prevWxCamZ = 0;
  private hasWxCam = false;
  private readonly flashes = new LightFlashPool(3);
  private readonly wake = new WakeField(32);
  private trailX = -1e9;
  private heroPrevX = 0;
  /** Last seen position, derived velocity and last trail mark per foe. */
  private readonly foeTracks = new WeakMap<object, { x: number; y: number; vx: number; vy: number; tx: number; ty: number }>();
  /** Where each live projectile last left a still mark in the mist, by projectile id. */
  /** Shockwaves that have already blown their ring into the mist. */
  private readonly blownWaves = new WeakSet<object>();
  private readonly shotTrails = new Map<number, { x: number; y: number }>();
  private heroPrevY = 0;
  private heroVx = 0;
  private heroVy = 0;
  private trailY = -1e9;
  private readonly fog = new GroundFog(28, 7);
  private readonly clearings: WakeClearing[] = [];
  /** Whether the wakes were last stepped in a cavern. */
  private wakeUnderground = false;
  private readonly staticClearings: WakeClearing[] = [];
  private readonly bendOut = { bx: 0, by: 0, bz: 0 };
  private readonly wakeTick = new FxTicker();
  private lastWakeSteps = 1;
  private readonly prints = new FootprintTrail(48);
  private readonly wxLights: WeatherLight[] = [];
  private readonly decals = new GroundDecals(12);
  private readonly splatTick = new FxTicker();
  private camFX = 0;
  private camFY = 8;
  private camFZ = 6;
  private camSX = 0;
  private camSY = 8;
  private camSZ = 6;
  private readonly arrival = new ArrivalCamera();
  private camZoom = 1;
  /** The sim's `cameraCut` last seen: when it moves, the camera snaps to the hero. */
  private cameraCut = 0;
  /** How two players shared the screen last frame: a change is a cut too. */
  private couchView: CouchView | undefined;
  private cozyBlend = 0;
  private npcBlend = 0;
  /** The HERO close-up: how far the camera has come in on the hero. */
  private gearBlend = 0;
  /** 0 = the usual title, 1 = the lit fire in the dark while friends gather. */
  private gatherK = 0;

  private npcShot: {
    /** A camp NPC or Bram: anyone with a fire of their own. */
    npc: Pick<WandererCamp, "x" | "y" | "z" | "fireX" | "fireY" | "fireZ">;
    eye: { x: number; y: number; z: number };
    target: { x: number; y: number; z: number };
  } | null = null;
  private lastCozyAng = Math.PI * 0.5;
  private readonly camTick = new FxTicker();
  private readonly flashTick = new FxTicker();
  private readonly weatherTick = new FxTicker();
  private readonly debrisTick = new FxTicker();
  private prevLit = false;
  private prevFuel = 0;
  private prevMagic = new Map<number, { x: number; y: number; z: number }>();
  /** Part rigs (slice 21): hero per class, foes per kind, plus kill debris. */
  private readonly characterRigs = new CharacterRigs();
  /** Backing store of `passFrame`. */
  private frame: FrameCtx | null = null;
  private readonly caveBossRigs = new Map<string, RigKit>();
  /** The cavern camera's eased floor level, and the cave it was last set in. */
  private caveCamLevel = 0;
  /** How far the cave camera has pulled back over a shaft's drop (0–1, eased). */
  private caveOverlook = 0;
  /** How far the cave camera has turned to follow the fleeing guardian (0–1, eased), and where it last saw it. */
  private caveEscape = 0;
  private caveEscapeAt = { x: 0, y: 0 };
  private caveCamRoom: object | null = null;
  /** Each cave boss's blow in flight last frame, to catch the moment it lands. */
  private caveBlows = new Map<number, CaveBossAttack>();
  /** Blows that just landed: the wave across the struck area, by animT. */
  private caveImpacts: { attack: CaveBossAttack; color: string; start: number }[] = [];
  private readonly caveChunks = new CaveChunkCache();
  private readonly debris = new Debris(80, mulberry32(21));
  private heroMove = 0;
  private lastWalk = 0;
  /** Foes drawn last frame (id → where and how), to shatter the ones that vanish at night. */
  private liveFoes = new Map<number, LiveFoe>();
  /** Render-only cloth tent bump & gust-shake state. */
  private readonly tentCloth = { jolt: 0, dirX: 0, dirY: 0, lastT: -1, shedCd: 0 };
  /** Tree id → its species mesh (slice 19), picked once from zone + river distance. */
  private readonly treeMesh = new Map<number, Mesh3D>();
  /** Ground wetness 0..1: soaks in through a squall, dries slowly after. */
  private wet = 0;
  /** Standing water 0..1: fills slower than the ground soaks and lingers long after it dries. */
  private puddleLevel = 0;
  /** Rain on the ground right now 0..1 (raindrop rings on puddles and the river), eased. */
  private rain = 0;
  /** Lightning flash 0..1 this frame (a bright strike, a dimmer second stroke). */
  private flash = 0;
  /** Rainbow strength 0..1: after rain, in daylight, while puddles still stand. */
  private rainbow = 0;
  /** Northern lights over a snowy night, eased in and out (0..1). */
  private aurora = 0;
  /** Ticks left of wet footprints after the hero walks through a puddle. */
  private wetFeet = 0;
  /** Eased cloud cover for the GPU sky and reflections (see SKY_COVER). */
  private skyCover = 0.3;
  private lastCam: Cam3D | null = null;
  private readonly logMesh: Mesh3D;
  private readonly pitUnlit: Mesh3D;
  private readonly pitLit: Mesh3D;
  /** Slice 23: build-in pieces (fire pit at run start, torches as placed) and crumbles. */
  private pitPieces: { lit: AsmPiece[]; unlit: AsmPiece[] } | null = null;
  private readonly torchMesh: Mesh3D;
  private torchPieces: AsmPiece[] | null = null;
  private runStartT = -1;
  private prevState = "";
  private torchBorn = new Map<number, number>();
  private crumbles: { x: number; y: number; z: number; t0: number }[] = [];
  private dropBorn = new Map<number, number>();
  private bakedWorld = -1;
  private torchAt = new Map<number, { x: number; y: number; z: number }>();
  private readonly liveTorch = new Set<number>();
  private readonly liveDrop = new Set<number>();
  private readonly liveShots = new Set<number>();
  private scatterWorld = -1;
  private scatterCache: { x: number; y: number; z: number; pebble: boolean; w: number; h: number }[] = [];
  private horizonWorld = -1;
  private horizonMeshes: Mesh3D[] | null = null;
  private horizonPeaks: { x: number; y: number; z: number; yaw: number; scale: number; variant: number }[] = [];
  private readonly tentMesh: Mesh3D;
  private readonly bridgeMesh: Mesh3D;
  /** Reused per-cell lighting scratch (no per-cell allocation on the hot path). */
  private readonly cellLit = { lr: 1, lg: 1, lb: 1, sr: 0, sg: 0, sb: 0, pr: 0, pg: 0, pb: 0 };
  private readonly sharedCellLit = { lr: 1, lg: 1, lb: 1, sr: 0, sg: 0, sb: 0, pr: 0, pg: 0, pb: 0 };
  /** Baked static ground (base colours, AO, water mask, grass mask), rebuilt when the seed changes. */
  private baked: BakedGround | null = null;
  /** Cached GPU-instanced meadow grass (rebuilt only when hero crosses a cell boundary or world changes). */
  private gpuGrassBuf = new Float32Array(12288 * 6);
  private gpuGrassCount = 0;
  private gpuGrassBalancedCount = 0;
  private gpuGrassKey = "";
  private gpuGrassVer = 0;
  /** GPU terrain coverage reuses cells while their material and stitch shape match. */
  private landCellCache: LandCellCache = { materialKey: "", snow: 0, heats: [], cells: new Map(), chunks: new Map() };
  private staticWaterCells: PortRiverCell[] = [];
  private staticLandKey = "";
  private staticLandVer = 0;
  /** Eased sky state (lerps toward the hero's biome each frame). */
  private sky: SkyState | null = null;

  private hgridWorld = -1;
  private sampleRenderHeight: (x: number, y: number) => number;

  /** The ground's drawn height, sampled afresh for each world. */
  private heights(): (x: number, y: number) => number {
    if (this.hgridWorld !== this.sim.worldVersion) {
      this.sampleRenderHeight = createRenderHeightSampler(this.sim.createGroundSampler());
      this.hgridWorld = this.sim.worldVersion;
    }
    return this.sampleRenderHeight;
  }
  private heightAt(x: number, y: number): number { return this.heights()(x, y); }
  private readonly heightFn = (x: number, y: number) => this.heightAt(x, y);

  /** Baked ground for the current seed, rebaked on seed change. */
  private ground(): BakedGround {
    const s = this.sim;
    if (!this.baked || this.baked.seed !== s.seed || this.bakedWorld !== s.worldVersion) {
      // The run's world is rebuilt at start (same seed, new layout): rebake
      // AO/colour and drop per-world caches, or the shade sits under the
      // title world's trees.
      this.bakedWorld = s.worldVersion;
      this.treeMesh.clear(); // tree ids are per world
      this.baked = bakeGround({
        seed: s.seed,
        groundHeight: s.createGroundSampler(),
        zoneAt: (x, y) => s.zoneAt(x, y),
        isDirtPath: (x, y) => s.isDirtPath(x, y),
        isWater: (x, y) => s.isWater(x, y),
        riverCenterY: (x) => s.riverCenterY(x),
        riverHalfWidth: (x) => s.riverHalfWidth(x),
        npcFires: s.npcs.map((n) => ({ x: n.fireX, y: n.fireY })),
        trees: (s.realmSystem.valleyTrees ?? s.trees).map((t) => ({ x: t.x, y: t.y, scale: t.scale })),
        rocks: s.rocks.map((r) => ({ x: r.x, y: r.y, scale: r.scale })),
        tent: { x: s.tent.x, y: s.tent.y },
        fire: { x: s.fire.x, y: s.fire.y },
        shade: s.decor.flatMap((d) => (decorRadius(d) > 0 ? [{ x: d.x, y: d.y, r: decorRadius(d) * 1.8 }] : [])),
      });
    }
    return this.baked;
  }

  constructor(backend: PixelBackend<Img, Frame>, sim: LittleFireSim) {
    super(backend, sim.W, sim.H);
    this.viewW = sim.W;
    this.host = sim;
    sim.attract ??= new AttractMode();
    this.sampleRenderHeight = createRenderHeightSampler(sim.createGroundSampler());
    this.fb = ensureFB(null, sim.W, sim.H, 48_000);
    this.fb.enableGlow(true);
    this.fb.dither = 1;
    sim.raycast = (sx, sy) => this.pickWorld(sx, sy);

    this.logMesh = buildLogMesh();
    this.pitUnlit = buildFirePitMesh(false);
    this.pitLit = buildFirePitMesh(true);
    this.torchMesh = buildTorchMesh();
    this.tentMesh = buildTentMesh("#d49b4b");
    this.bridgeMesh = buildBridgeMesh(16, 40, 10);
  }

  /** How wide the picture the camera takes is, in game pixels, and where this copy's screen begins in it: two players under one camera each have a half (`net/couch.ts`). */
  viewW = 0;
  private viewX = 0;
  get camW(): number { return this.viewX ? this.fb.w * 2 : this.fb.w; }
  /** On a trip, what the camera follows and how far it is pulled back: for one player alone, always their hero from the usual distance. */
  focus: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 };
  pull = 1;
  private pullTick = -1;
  private pullShot = "";
  private friendNear = false;

  private aimTrip(): void {
    const s = this.sim;
    if (!s.shared) { this.focus = s.hero; this.pull = 1; this.pullTick = -1; return; }
    this.friendNear = friendNear(s, this.friendNear);
    const want = s.joined ? clamp(tripPull(s, this.camW / this.fb.h), 1 / TOGETHER, PULL_MOST) : this.friendNear ? 1 / TOGETHER : 1;
    const shot = `${s.couch?.view} ${s.cameraCut} ${s.cave?.index} ${s.realm?.kind} ${!!s.stage}`;
    if (this.pullTick < 0 || shot !== this.pullShot || s.calm) this.pull = want;
    // Out quicker than in, so nobody runs off the edge.
    else this.pull += (want - this.pull) * (1 - Math.exp((want > this.pull ? -0.14 : -0.05) * Math.max(0, s.t - this.pullTick)));
    this.pullTick = s.t;
    this.pullShot = shot;
    if (!s.joined) { this.focus = s.hero; return; }
    const { x, y, z } = middleOf(s);
    this.focus = { x, y: y - PULL_LOWER * this.pull, z };
  }

  /** The second copy leaves the world to the first: it draws only its own player's words and buttons. */
  get wordsOnly(): boolean { const { couch } = this.host; return couch?.side === 1 && couch.view !== "split"; }

  override resize(width: number, height: number, hud?: PixelHud): void {
    const { couch } = this.host, first = couch?.view === "joined" && !couch.side;
    this.viewW = couch?.view === "joined" && couch.side ? width * 2 : width;
    this.viewX = this.viewW - width;
    this.host.resize(first ? width >> 1 : width, height, couch && hud ? halfHud(hud, couch) : hud);
    this.host.attract?.guest?.resize(width, height, hud);
    super.resize(width, height);
    this.fb = ensureFB(this.fb, width, height, 48_000);
  }

  /**
   * Detail focus for culling, lighting and weather: the title camp, the cozy
   * fire, the death focus when the run is over — otherwise the hero.
   */
  private detailFocus(): { x: number; y: number; z: number } {
    const s = this.sim;
    if (s.state === "title") return { x: 0, y: 8, z: 8 };
    if (s.joined) return middleOf(s);
    if (this.npcShot && this.npcBlend > 0.05) return this.npcShot.target;
    if (this.cozyBlend > 0.05) return { x: s.fire.x, y: s.fire.y, z: this.heightAt(s.fire.x, s.fire.y) + 10 };
    if (s.state === "over" && s.overFocus === "fire") return { x: s.fire.x, y: s.fire.y, z: this.heightAt(s.fire.x, s.fire.y) + 10 };
    const c = s.cutaway, k = s.cutawayBlend;
    const { x, y, z } = s.hero;
    return c ? { x: x + (c.x - x) * k, y: y + (c.y - y) * k, z: z + 10 + (c.z - z - 10) * k }
      : { x, y, z: z + 10 };
  }

  /** Elevated isometric-style 3D camera with double damping, subtle look-ahead & combat zoom (slice 34c). */
  private buildCam(alpha = 0): Cam3D {
    const s = this.sim;
    const isTitle = s.state === "title";
    const isOver = s.state === "over";
    const overFire = isOver && s.overFocus === "fire";
    // The card after a cavern holds the world still: push in on the hero, as the death cam does.
    const { joined } = s, both = joined ? middleOf(s) : null;
    const outcome = !isOver && !joined && !!s.storyCard;
    const subDt = !isTitle && !s.calm ? alpha : 0;
    // Death cam tracks whatever ended the run: the fallen hero or the dead fire.
    const fx = overFire ? s.fire.x : s.hero.x;
    const fy = overFire ? s.fire.y : s.hero.y;
    const fz = overFire ? this.heightAt(s.fire.x, s.fire.y) : s.hero.z;
    let rx = isTitle ? 0 : fx + (overFire ? 0 : s.hero.vx * subDt);
    let ry = isTitle ? 8 : fy + (overFire ? 0 : s.hero.vy * subDt);
    let rz = isTitle ? 6 : fz + 8;
    if (both) {
      rx = both.x + both.vx * subDt;
      // A little nearer the viewer, which lifts the two clear of the buttons.
      ry = both.y + both.vy * subDt - 24 / this.camZoom;
      rz = both.z + 8;
    }

    let hasNear = false;
    let zt = 1;
    if (isOver) {
      // Death cam: push in for a true action shot of where the hero fell.
      zt = 1.3;
    } else if (outcome) {
      zt = 1.45;
    } else if (joined) {
      // Eased back a little further than it must be, so nobody walks along the very edge.
      zt = Math.min(TOGETHER, zoomFor(s, this.camW / this.fb.h));
    } else if (!isTitle && !s.calm) {
      if (Math.abs(s.hero.vx) + Math.abs(s.hero.vy) > 0.15) {
        rx += Math.sin(s.hero.yaw) * 8;
        ry += Math.cos(s.hero.yaw) * 8;
      }
      let nearD2 = 140 * 140;
      let ex = 0, ey = 0;
      for (const e of s.enemies) {
        if (e.hp <= 0) continue;
        const dx = e.x - s.hero.x, dy = e.y - s.hero.y, d2 = dx * dx + dy * dy;
        if (d2 < nearD2) { nearD2 = d2; ex = dx; ey = dy; hasNear = true; }
      }
      if (hasNear) {
        zt = 1.06;
        const d = Math.sqrt(nearD2) || 1;
        if (d < 120) {
          rx += clamp((ex / d) * 10, -10, 10);
          ry += clamp((ey / d) * 10, -10, 10);
        }
      }
      // A kill shot: lean toward where the foe fell and push in, easing back out as time picks up.
      const shot = s.slow.focus;
      if (shot) {
        const k = s.slow.push;
        rx += (shot.x - rx) * 0.5 * k;
        ry += (shot.y - ry) * 0.5 * k;
        zt = Math.max(zt, 1 + 0.32 * k);
      }
    }

    this.friendNear = s.shared && friendNear(s, this.friendNear);
    const wide = this.friendNear && !joined && !isTitle && !isOver && !outcome && !s.calm ? TOGETHER : 1;
    zt *= wide;

    const camRes = this.camTick.tick(s.t, s.worldVersion);
    const cozyTargetBlend = s.cozyMode ? 1 : 0;
    // One camera for two leaves the close views out: the other player is still walking about.
    const focusNpc = joined ? null : s.npcUnlock?.npc ?? s.npcTrade ?? s.nomadTrade;
    const npcTargetBlend = focusNpc ? 1 : 0;
    const gearOpen = s.showSheet && s.sheetLayout().portrait && !s.cave && !s.realm && !isTitle;
    const gearTargetBlend = gearOpen ? 1 : 0;
    const view = s.couch?.view;
    const cameraCut = s.cameraCut !== this.cameraCut || view !== this.couchView;
    this.cameraCut = s.cameraCut;
    this.couchView = view;
    if (camRes.reset || s.calm || isTitle || cameraCut) {
      this.camTick.reset(s.t, s.worldVersion);
      this.camFX = this.camSX = rx;
      this.camFY = this.camSY = ry;
      this.camFZ = this.camSZ = rz;
      this.arrival.reset();
      this.camZoom = joined ? zt : wide;
      this.cozyBlend = isTitle ? 0 : cozyTargetBlend;
      this.npcBlend = isTitle ? 0 : npcTargetBlend;
      this.gearBlend = gearTargetBlend;
    } else {
      const dt = camRes.steps > 0 ? camRes.steps : (subDt > 0 ? 0.5 : 0);
      if (dt > 0) {
        const k1 = 1 - Math.exp(-0.22 * dt);
        const k2 = 1 - Math.exp(-0.26 * dt);
        const kz = 1 - Math.exp(-0.06 * dt);
        const kc = 1 - Math.exp(-0.08 * dt);
        this.camFX += (rx - this.camFX) * k1;
        this.camFY += (ry - this.camFY) * k1;
        this.camFZ += (rz - this.camFZ) * k1;
        this.camSX += (this.camFX - this.camSX) * k2;
        this.camSY += (this.camFY - this.camSY) * k2;
        this.camSZ += (this.camFZ - this.camSZ) * k2;
        this.camZoom += (zt - this.camZoom) * kz;
        this.cozyBlend += (cozyTargetBlend - this.cozyBlend) * kc;
        if (Math.abs(cozyTargetBlend - this.cozyBlend) < 0.002) this.cozyBlend = cozyTargetBlend;
        this.npcBlend += (npcTargetBlend - this.npcBlend) * kc;
        if (Math.abs(npcTargetBlend - this.npcBlend) < 0.002) this.npcBlend = npcTargetBlend;
        // The HERO close-up comes in quicker than a trade's: the sheet is open and waiting.
        this.gearBlend += (gearTargetBlend - this.gearBlend) * (1 - Math.exp(-0.16 * dt));
        if (Math.abs(gearTargetBlend - this.gearBlend) < 0.002) this.gearBlend = gearTargetBlend;
      }
    }

    const arrival = this.arrival;
    arrival.step(s, camRes.steps, hasNear);

    // A cutaway flies the camera from here to the moment and back (`sim.cutawayBlend`), a touch
    // wider for a meteor so the sky it falls from is in view.
    const cut = s.cutaway, ck = s.cutawayBlend;
    const tx = cut ? this.camSX + (cut.x - this.camSX) * ck : this.camSX;
    const ty = cut ? this.camSY + (cut.y - this.camSY) * ck : this.camSY;
    const tz = cut ? this.camSZ + (cut.z - this.camSZ) * ck : this.camSZ;
    const shotZoom = cut?.kind === "meteor" || cut?.kind === "dawn" || cut?.kind === "tree" ? 0.8 : cut?.kind === "village" ? 1 : 1.15;
    const zoomNow = this.camZoom + (shotZoom - this.camZoom) * ck + arrival.zoom * (1 - ck);
    const ax = tx + arrival.x * (1 - ck), ay = ty + arrival.y * (1 - ck);
    const shake = s.calm || s.cozyMode || focusNpc || outcome || gearOpen ? 0 : s.shake;
    const jx = Math.sin(s.t * 1.9) * shake * 1.5;
    const jz = Math.cos(s.t * 2.3) * shake * 1.1;

    const sway = isTitle ? Math.sin(s.t * 0.01) * 18 : 0;
    const eye = {
      x: ax + sway + jx,
      y: ay - (isTitle ? 178 : 192 / zoomNow),
      z: tz + (isTitle ? 160 : 178 / zoomNow) + jz + arrival.lift * (1 - ck),
    };
    const target = {
      x: ax,
      y: ay + 14,
      z: tz,
    };

    if (this.cozyBlend > 0.001) {
      const peng = s.penguins.find((p) => p.id === s.cozyPenguinId) ?? s.penguins[0];
      if (s.cozyMode && peng) {
        this.lastCozyAng = Math.atan2(s.hero.y + peng.y - 2 * s.fire.y, s.hero.x + peng.x - 2 * s.fire.x);
      }
      const fireZ = this.heightAt(s.fire.x, s.fire.y);
      const drift = s.calm ? 0 : Math.sin(s.t * 0.007) * 0.24;
      const camAng = this.lastCozyAng + Math.PI + drift;
      const cozyEyeX = s.fire.x + Math.cos(camAng) * 82;
      const cozyEyeY = s.fire.y + Math.sin(camAng) * 82;
      const cozyEyeZ = fireZ + 38;
      const cozyTx = s.fire.x + Math.cos(this.lastCozyAng) * 10;
      const cozyTy = s.fire.y + Math.sin(this.lastCozyAng) * 10;
      const cozyTz = fireZ + 12;
      const b = this.cozyBlend;
      const u = b * b * (3 - 2 * b);
      eye.x += (cozyEyeX - eye.x) * u;
      eye.y += (cozyEyeY - eye.y) * u;
      eye.z += (cozyEyeZ - eye.z) * u;
      target.x += (cozyTx - target.x) * u;
      target.y += (cozyTy - target.y) * u;
      target.z += (cozyTz - target.z) * u;
    }
    if (this.gatherK > 0.001) {
      // Low before the fire, which burns between the words and the buttons.
      const k = this.gatherK, { x, y } = s.fire, z = this.heightAt(x, y);
      const to = (p: { x: number; y: number; z: number }, tx: number, ty: number, tz: number) => {
        p.x += (tx - p.x) * k; p.y += (ty - p.y) * k; p.z += (tz - p.z) * k;
      };
      to(eye, x + (s.calm ? 0 : Math.sin(s.t * 0.006) * 10), y - 98, z + 44);
      to(target, x, y, z + (this.W < this.H ? 4 : -2));
    }
    if (focusNpc && this.npcShot?.npc !== focusNpc) {
      const npc = focusNpc;
      // Shoot across the hearth toward the NPC, with a side angle to separate
      // the silhouettes of the fire, speaker and hero.
      const a = Math.atan2(npc.fireY - npc.y, npc.fireX - npc.x);
      const hx = s.hero.x - npc.x, hy = s.hero.y - npc.y;
      const side = hx * -Math.sin(a) + hy * Math.cos(a);
      const angle = a + (side > 0 ? -0.5 : 0.5);
      const x = npc.x * 0.68 + npc.fireX * 0.22 + s.hero.x * 0.1;
      const y = npc.y * 0.68 + npc.fireY * 0.22 + s.hero.y * 0.1;
      const z = npc.z * 0.68 + npc.fireZ * 0.32;
      // Bram at home: pull back and up so the village stands round him.
      const v = s.village;
      const village = npc === s.nomadTrade && v && s.villageStage === "standing" && Math.hypot(npc.fireX - v.x, npc.fireY - v.y) < 40;
      const distance = (village ? 150 : 96) + Math.max(0, Math.hypot(hx, hy) - 36) * 0.6;
      const ex = x + Math.cos(angle) * distance;
      const ey = y + Math.sin(angle) * distance;
      this.npcShot = {
        npc,
        eye: { x: ex, y: ey, z: Math.max(z + (village ? 85 : 40), this.heightAt(ex, ey) + 24) },
        target: { x, y, z: z + 9 },
      };
    }
    if (this.npcBlend === 0 && !focusNpc) this.npcShot = null;
    if (this.npcShot && this.npcBlend > 0) {
      const b = this.npcBlend;
      const u = b * b * (3 - 2 * b);
      const shot = this.npcShot;
      eye.x += (shot.eye.x - eye.x) * u;
      eye.y += (shot.eye.y - eye.y) * u;
      eye.z += (shot.eye.z - eye.z) * u;
      target.x += (shot.target.x - target.x) * u;
      target.y += (shot.target.y - target.y) * u;
      target.z += (shot.target.z - target.z) * u;
    }

    if (this.gearBlend > 0) {
      const shot = this.gearShot();
      const b = this.gearBlend;
      const u = b * b * (3 - 2 * b);
      eye.x += (shot.eye.x - eye.x) * u;
      eye.y += (shot.eye.y - eye.y) * u;
      eye.z += (shot.eye.z - eye.z) * u;
      target.x += (shot.target.x - target.x) * u;
      target.y += (shot.target.y - target.y) * u;
      target.z += (shot.target.z - target.z) * u;
    }

    const farPlane = this.cozyBlend > 0.05 ? 2200 : this.fb.gpuOnly ? 2000 : 2000;
    // Climbing out holds the usual angle: an orbit would swing behind the cavern's arch.
    if (isOver || s.storyCard?.kind === "fell") {
      // Slow cinematic orbit around whatever ended the run, or the hero back
      // from the cavern. Phase starts when the shot opens so the camera glides
      // in without snapping: one full turn every 12 seconds (60 ticks/sec).
      const orbit = ((s.t - (isOver ? s.overAt : s.storyCardAt)) * Math.PI * 2) / 720;
      const c = Math.cos(orbit), n = Math.sin(orbit);
      const ox = eye.x - target.x, oy = eye.y - target.y;
      eye.x = target.x + ox * c - oy * n;
      eye.y = target.y + ox * n + oy * c;
    }
    if (outcome) {
      // Aim short of the hero, toward the eye, so the fire and hero sit cleanly above the bottom story card (especially on portrait).
      const dx = eye.x - target.x, dy = eye.y - target.y, d = Math.hypot(dx, dy) || 1;
      const shift = s.H > s.W ? 54 : 28;
      target.x += (dx / d) * shift;
      target.y += (dy / d) * shift;
    }
    return makeCam3D(eye, target, this.camW, this.fb.h, 50, 8, farPlane);
  }

  /**
   * The HERO close-up: the camera in front of the hero and a little to one
   * side, turning slowly about them, moved so the hero stands in the sheet's
   * window rather than at the middle of the screen.
   */
  gearShot(): { eye: { x: number; y: number; z: number }; target: { x: number; y: number; z: number } } {
    const s = this.sim;
    const h = s.hero;
    const swing = 0.12;
    // Underground and up the tree, walls stand close: a shorter reach, over the floor that is there.
    const inside = !!(s.cave || s.realm);
    // In front of the hero and a little aside, on whichever side keeps the tent out of the way.
    const clear = (a: number, dist: number) => {
      const t = s.tent;
      if (inside) {
        const x = Math.sin(a) * dist, y = Math.cos(a) * dist;
        return [0.4, 0.7, 1].every(k => s.canWalkTo(h.x + x * k, h.y + y * k, true, h.z));
      }
      if (!t) return true;
      for (const k of [-swing, 0, swing]) {
        const ex = h.x + Math.sin(a + k) * dist, ey = h.y + Math.cos(a + k) * dist;
        const dx = ex - h.x, dy = ey - h.y, len2 = dx * dx + dy * dy;
        const u = clamp(((t.x - h.x) * dx + (t.y - h.y) * dy) / len2, 0, 1);
        if (Math.hypot(h.x + dx * u - t.x, h.y + dy * u - t.y) < 34) return false;
      }
      return true;
    };
    const angles = [0.45, -0.45, 1.1, -1.1, 1.8, -1.8, Math.PI];
    let distance = inside ? 72 : 98;
    let side = angles.find(o => clear(h.yaw + o, distance));
    if (side === undefined && inside) {
      distance = 54;
      side = angles.find(o => clear(h.yaw + o, distance));
    }
    side ??= 0.45;
    const turn = s.calm ? 0 : Math.sin(s.t * 0.012) * swing;
    const a = h.yaw + side + turn;
    const ex = h.x + Math.sin(a) * distance;
    const ey = h.y + Math.cos(a) * distance;
    const groundZ = inside ? s.surfaceZ(ex, ey, h.z) : this.heightAt(ex, ey);
    const target = { x: h.x, y: h.y, z: h.z + 12 };
    const eye = {
      x: ex,
      y: ey,
      z: Math.max(h.z + (inside ? 20 : 26), groundZ + 10),
    };
    return this.centerSheetShot(eye, target, s.sheetLayout().window);
  }

  /** Shift the camera and its aim together to center the subject in the sheet window. */
  private centerSheetShot(
    eye: { x: number; y: number; z: number }, target: { x: number; y: number; z: number },
    win: { x: number; y: number; w: number; h: number },
  ) {
    const s = this.sim;
    const kx = this.fb.w / Math.max(1, s.W), ky = this.fb.h / Math.max(1, s.H);
    const ox = (win.x + win.w / 2) * kx - this.fb.w / 2;
    const oy = (win.y + win.h / 2) * ky - this.fb.h / 2;
    const cam = makeCam3D(eye, target, this.fb.w, this.fb.h, 50);
    const d = Math.hypot(target.x - eye.x, target.y - eye.y, target.z - eye.z);
    const right = -ox * d / cam.focal, up = oy * d / cam.focal;
    const px = cam.rx * right + cam.ux * up, py = cam.ry * right + cam.uy * up, pz = cam.rz * right + cam.uz * up;
    return {
      eye: { x: eye.x + px, y: eye.y + py, z: eye.z + pz },
      target: { x: target.x + px, y: target.y + py, z: target.z + pz },
    };
  }

  /**
   * Depth of field in the close-ups (GEAR, a trade, the cozy fire): the
   * subject stays sharp and what lies behind softens, coming in with the shot.
   */
  private setFocus(cam: Cam3D): void {
    const s = this.sim;
    const shots: [number, { x: number; y: number; z: number } | null][] = [
      [this.gearBlend, { x: s.hero.x, y: s.hero.y, z: s.hero.z + 12 }],
      [this.npcBlend, this.npcShot?.target ?? null],
      [this.cozyBlend, { x: s.fire.x, y: s.fire.y, z: this.heightAt(s.fire.x, s.fire.y) + 10 }],
    ];
    let k = 0, at: { x: number; y: number; z: number } | null = null;
    for (const [blend, p] of shots) if (p && blend > k) { k = blend; at = p; }
    if (!at || k < 0.02 || s.state !== "play") {
      this.fb.focus = null;
      return;
    }
    const dist = (at.x - cam.ex) * cam.fx + (at.y - cam.ey) * cam.fy + (at.z - cam.ez) * cam.fz;
    this.fb.focus = { dist: Math.max(10, dist), amount: k * k * (3 - 2 * k) };
  }

  /**
   * Whether anything within `r` of a spot could be in the camera's way. False means `foregroundFade` answers
   * "none" there; `r` must cover the thing itself and 26 units more, the furthest that test reaches.
   */
  private mayFade(cam: Cam3D, fx: number, fy: number, x: number, y: number, r: number): boolean {
    const { state } = this.sim;
    if (state !== "play" && state !== "over") return false;
    if (this.npcShot) return true;
    const sx = fx - cam.ex, sy = fy - cam.ey, dx = x - cam.ex, dy = y - cam.ey;
    const t = clamp((dx * sx + dy * sy) / (sx * sx + sy * sy || 1), -0.15, 0.96);
    const ox = dx - sx * t, oy = dy - sy * t;
    return ox * ox + oy * oy < r * r;
  }

  private foregroundFade(
    cam: Cam3D,
    fx: number,
    fy: number,
    fz: number,
    ox: number,
    oy: number,
    ozTop: number,
    oRad: number,
  ): "none" | "stipple" | "hide" {
    const { state } = this.sim;
    if (state !== "play" && state !== "over") return "none";
    // The midpoint can miss both faces. Keep background dressing solid throughout the blend.
    if (this.npcShot) {
      const blocked = blocksSpeaker(cam, this.sim.hero, ox, oy, ozTop, oRad) ||
        blocksSpeaker(cam, this.npcShot.npc, ox, oy, ozTop, oRad);
      return blocked ? "stipple" : "none";
    }
    const close = this.cozyBlend > 0.05 || this.gearBlend > 0.05;
    const dx = ox - cam.ex, dy = oy - cam.ey;
    if (close && Math.hypot(dx, dy) < oRad + 26 && ozTop > cam.ez - 30) return "hide";

    const sx = fx - cam.ex, sy = fy - cam.ey;
    const len2 = sx * sx + sy * sy || 1;
    const t = (dx * sx + dy * sy) / len2;
    if (t <= -0.15 || t >= 0.96) return "none";
    const perp = Math.abs(dx * sy - dy * sx) / Math.sqrt(len2);
    const sightZ = cam.ez + (fz - cam.ez) * clamp(t, 0, 1);
    const pad = close ? 16 : 8;
    if (perp < oRad * 0.9 + pad && ozTop > sightZ - 14) return "stipple";
    return "none";
  }

  /**
   * Fraction of sunlight reaching a dynamic entity (hero, enemies): march a
   * short ray toward the sun; terrain above the ray means canyon shadow.
   * The poor-man's GI probe — static terrain already bakes AO, so dynamics
   * only need visibility + the baked AO sample below.
   */
  private readonly groundHeightFn = (x: number, y: number) => this.sim.groundHeight(x, y);

  private groundCeiling?: (x: number, y: number) => number;
  private ceilingWorld = -1;

  private sunExposure(wx: number, wy: number, wz: number): number {
    const L = this.fb.lights;
    if (!L) return 1;
    if (this.ceilingWorld !== this.sim.worldVersion) {
      this.groundCeiling = createGroundCeiling(this.sim.createGroundSampler());
      this.ceilingWorld = this.sim.worldVersion;
      this.sunSeen.clear();
    }
    // A shadow edge moves slowly and few spots change between frames, so the answer for a spot (4 units
    // a side) is kept until the light has turned by about a quarter of a degree.
    if (Math.abs(L.sunDirX - this.sunSeenX) + Math.abs(L.sunDirY - this.sunSeenY) + Math.abs(L.sunDirZ - this.sunSeenZ) > 0.005 || this.sunSeen.size > 2000) {
      this.sunSeen.clear();
      this.sunSeenX = L.sunDirX;
      this.sunSeenY = L.sunDirY;
      this.sunSeenZ = L.sunDirZ;
    }
    const spot = ((wx >> 2) + 4096) * 8192 * 256 + ((wy >> 2) + 4096) * 256 + ((wz >> 2) & 255);
    let seen = this.sunSeen.get(spot);
    if (seen === undefined) this.sunSeen.set(spot, seen = this.sunAt(L, wx, wy, wz));
    return seen;
  }

  private readonly sunSeen = new Map<number, number>();
  private sunSeenX = 0;
  private sunSeenY = 0;
  private sunSeenZ = 0;

  private sunAt(L: LightRig, wx: number, wy: number, wz: number): number {
    return sunVisibility(this.groundHeightFn, L.sunDirX, L.sunDirY, L.sunDirZ, wx, wy, wz, this.groundCeiling);
  }

  /** Baked ambient occlusion under a world point (canopy shade, creases). */
  private aoAt(wx: number, wy: number): number {
    return this.baked ? aoBilinear(this.baked, wx, wy) : 1;
  }

  /**
   * Raycast from screen coordinates onto the terrain plane for tap-to-walk / tap-to-chop. The cave reaches
   * further: at a shaft's rim the overlook camera sees its floor up to its 600-unit far plane.
   */
  pickWorld(sx: number, sy: number): { x: number; y: number } | null {
    const cam = this.lastCam ?? this.buildCam();
    const room = this.sim.stage?.world;
    // Off-floor rock must return a deep sentinel (-9999), not 0: at deep cavern levels (z = -48..-126),
    // a z=0 rock plane sits far above the floor and intercepts click rays before they reach pots/tiles.
    if (this.sim.realm && !room) {
      const hit = raycastHeightfield(cam, sx, sy, this.W, this.H, () => 0, { start: 20, maxDist: 600, step: 8, refine: 4 });
      return hit && inDreamCamp(hit.x, hit.y) ? { x: hit.x, y: hit.y } : null;
    }
    const heightAt = room
      ? (x: number, y: number) => caveSurfaceAt(room.floor, room.decks, caveTileKey(x, y), this.sim.hero.z)?.z ?? -9999
      : (x: number, y: number) => this.sim.surfaceZ(x, y);
    const hit = raycastHeightfield(cam, sx, sy, this.W, this.H, heightAt, { start: 20, maxDist: room ? 600 : 420, step: 10, refine: 4 });
    return hit && room ? { x: hit.x, y: hit.y } : hit ? { x: clamp(hit.x, -WORLD_R, WORLD_R), y: clamp(hit.y, -WORLD_R, WORLD_R) } : null;
  }

  /** True when the baked puddle map holds a hollow deep enough to be filled at the current level. */
  private puddleAt(x: number, y: number): boolean {
    const g = this.baked;
    if (!g) return false;
    const ix = Math.floor((x + BAKE_R) / BAKE_CELL), iy = Math.floor((y + BAKE_R) / BAKE_CELL);
    if (ix < 0 || iy < 0 || ix >= BAKE_N || iy >= BAKE_N) return false;
    const m = g.puddles[iy * BAKE_N + ix] / 255;
    if (m < 0.5) return false;
    const depth = clamp((m - 0.55) / 0.45, 0, 1);
    return this.puddleLevel > 0.12 + (1 - depth) * 0.55;
  }

  /**
   * Heat shimmer over the nearest burning fires: per fire, its base on screen (0..1, y down),
   * the column's height there and a strength. Up to four, nearest the camera focus first.
   */
  private heatHaze(cam: Cam3D): Float32Array | null {
    const s = this.sim;
    // Gentler than it was, and gentler again in cozy mode, where the camera sits close and the column fills the screen.
    const gain = HEAT_HAZE_GAIN * (s.cozyMode ? HEAT_HAZE_COZY : 1);
    if (s.cave || !arcadeFx().weather) return null;
    const df = this.detailFocus();
    // Reused every frame: the fire list grows to the camp count once, then stays.
    const fires = this.heatFires;
    let n = 0;
    const put = (x: number, y: number, z: number, k: number) => {
      const f = fires[n] ?? (fires[n] = { x: 0, y: 0, z: 0, k: 0, d: 0 });
      f.x = x; f.y = y; f.z = z; f.k = k; f.d = Math.hypot(x - df.x, y - df.y);
      n++;
    };
    if (s.fire.lit && s.fire.fuel > 0) put(s.fire.x, s.fire.y, this.heightAt(s.fire.x, s.fire.y), clamp(s.fire.fuel / 40, 0.35, 1));
    for (const c of s.npcs) put(c.fireX, c.fireY, c.fireZ, 0.6);
    fires.length = n;
    fires.sort((a, b) => a.d - b.d);
    const out = this.heatOut;
    out.fill(0);
    let j = 0;
    for (const f of fires) {
      if (j >= 4 || f.d > 260) break;
      const a = this.toScreen2D(cam, f.x, f.y, f.z + 6), b = this.toScreen2D(cam, f.x, f.y, f.z + 42);
      if (!a || !b || a.y - b.y < 2) continue;
      const o = j * 4;
      out[o] = a.x / this.W; out[o + 1] = a.y / this.H; out[o + 2] = (a.y - b.y) / this.H; out[o + 3] = f.k * gain;
      j++;
    }
    return j ? out : null;
  }
  private readonly heatFires: { x: number; y: number; z: number; k: number; d: number }[] = [];
  private readonly heatOut = new Float32Array(16);

  /** Where the runestone sits on screen this frame, so a tap on it reads the story (`sim.runestoneHit`). */
  private publishRunestone(cam: Cam3D, cx: number, cy: number, propR2: number): void {
    const s = this.sim;
    const stone = s.state === "play" && !s.cave ? s.rocks.find(r => r.kind === "runestone") : undefined;
    // Past the props' draw radius the stone is culled: nothing to tap.
    if (!stone || (stone.x - cx) ** 2 + (stone.y - cy) ** 2 > propR2) { s.runestoneHit = null; return; }
    const mesh = getForestMeshes().runestone;
    const cz = stone.z + mesh.cz * stone.scale;
    const c = this.toScreen2D(cam, stone.x, stone.y, cz);
    const top = this.toScreen2D(cam, stone.x, stone.y, cz + mesh.rad * stone.scale);
    s.runestoneHit = c && top ? { x: c.x, y: c.y, r: Math.max(8, Math.abs(c.y - top.y)) } : null;
  }

  private toScreen2D(cam: Cam3D, wx: number, wy: number, wz: number) {
    if (!this.viewX) return projectToScreen(cam, this.fb.w, this.fb.h, this.viewW, this.H, wx, wy, wz);
    const at = projectToScreen(cam, this.fb.w * 2, this.fb.h, this.viewW, this.H, wx, wy, wz);
    return at && { ...at, x: at.x - this.viewX };
  }

  /**
   * Build the forward light rig for this frame (slice 5): dim blue-ish
   * ambient + warm sun by day, moonlight by night, plus point lights (up to
   * 16 on the GPU, 8 in software): the main campfire, nearby NPC fires,
   * torches, crystals and the hero's readability aura. Falloff matches the old `lightAt` curve so
   * the night pools keep their hot cores.
   */
  private updateRig(): void {
    const s = this.sim;
    const day = s.daylight;
    const f = s.cycleTick / CYCLE_FRAMES;
    const flicker = s.calm ? 1 : 1 + Math.sin(s.t * 0.22) * 0.04 + Math.sin(s.t * 0.53 + 1.3) * 0.03;
    const df = this.detailFocus();
    const cx = df.x;
    const cy = df.y;
    const pts: RigPointLight[] = [];
    const fa = fireLightAtten(day);
    const gpu = this.fb.gpuOnly;
    const fromFocus = (p: { x: number; y: number }) => Math.hypot(p.x - cx, p.y - cy);
    // Fires that can throw shadows: the camp's, the camps along the road, torches.
    const fires: RigPointLight[] = [];
    if (s.fire.lit && s.fire.fuel > 0) {
      const light = hearthLight(s.fire.fuel, s.fire.stoked, s.calm);
      fires.push({ x: s.fire.x, y: s.fire.y, z: this.heightAt(s.fire.x, s.fire.y) + 10, ...light, intensity: light.intensity * flicker * fa.fire, range: s.fireLightRadius * fa.range * (1 - 0.6 * this.gatherK) });
      pts.push(fires[0]);
    }
    // Lantern Bearer (a Valhalla oath): no torches, but a warm light goes with the hero.
    if (s.hasOath("lantern-bearer") && !s.cave) {
      for (const { body } of s.players) pts.push({ x: body.x, y: body.y, z: body.z + 16, r: 1, g: 0.72, b: 0.36, intensity: 0.9 * flicker * fa.fire, range: 120 * fa.range });
    }
    if (fa.aura > 0.01) {
      for (const { body } of s.players) pts.push({ x: body.x, y: body.y, z: body.z + 12, r: 0.55, g: 0.75, b: 0.85, intensity: 0.5 * fa.aura, range: 75 });
    }
    if (s.rimNomad) {
      const nm = s.rimNomad;
      const near = edgeFade(Math.hypot(nm.fireX - cx, nm.fireY - cy), 260, 60);
      if (near > 0) pts.push({ x: nm.fireX, y: nm.fireY, z: nm.fireZ + 10, r: 0.92, g: 0.66, b: 1, intensity: 0.95 * flicker * fa.fire * near, range: nm.fireRadius * fa.range });
    }
    // Camp and torch lights share their slots by distance, fading as they swap.
    const camps = budgetLights(s.npcs.map((n) => {
      const dim = n.level > 0 && n.stackFuel < 32 ? 0.68 : 1;
      return { x: n.fireX, y: n.fireY, z: n.fireZ + 10, r: 1, g: 0.64, b: 0.27, intensity: 1.0 * dim * flicker * fa.fire, range: n.fireRadius * fa.range };
    }), gpu ? 5 : 2, fromFocus, 60);
    const torches = budgetLights(s.torches.map((tc) => (
      { x: tc.x, y: tc.y, z: tc.z + 10, r: 1, g: 0.64, b: 0.27, intensity: 0.85 * flicker * fa.fire, range: 90 * fa.range }
    )), gpu ? 5 : 1, fromFocus, 60);
    pts.push(...camps, ...torches);
    fires.push(...camps, ...torches);
    // The first meteor lights the ground under it as it comes down.
    const fall = s.meteorFall();
    if (fall) {
      pts.push({ x: fall.x, y: fall.y, z: fall.z, r: 1, g: 0.62, b: 0.27, intensity: 1.4, range: 120 + 60 * fall.u });
      fires.push(pts[pts.length - 1]);
    } else if (s.edgeEvent && !s.edgeEvent.claimed) {
      const near = edgeFade(Math.hypot(s.edgeEvent.x - cx, s.edgeEvent.y - cy), 240, 60);
      if (near > 0) {
        const [er, eg, eb] = rgb(s.edgeEvent.accent);
        pts.push({ x: s.edgeEvent.x, y: s.edgeEvent.y, z: s.edgeEvent.z + 14, r: er / 255, g: eg / 255, b: eb / 255, intensity: 0.95 * flicker * near, range: 135 });
      }
    }
    const shot = s.cutaway;
    if (shot?.kind === "meteor" && !fall && s.flash > 0) {
      pts.unshift({ x: shot.x, y: shot.y, z: shot.z + 10, r: 1, g: 0.62, b: 0.25, intensity: s.flash * 0.65, range: 185 });
    }
    if (shot?.kind === "village" && s.village) {
      const { x, y } = s.village;
      pts.unshift({ x, y, z: this.heightAt(x, y) + 18, r: 1, g: 0.58, b: 0.22, intensity: 1.65 * flicker, range: 125 });
    }
    // Nearby crystal clusters throw a dim teal pool, so the glow reads as emitted light.
    const crystals: RigPointLight[] = [];
    for (const r of s.rocks) {
      if (r.kind !== "crystal") continue;
      crystals.push({ x: r.x, y: r.y, z: r.z + 12, r: 0.35, g: 0.9, b: 0.8, intensity: 0.55 * fa.crystal, range: 130 });
    }
    pts.push(...budgetLights(crystals, gpu ? 2 : 1, fromFocus, 60, PROP_RADIUS));
    this.flashes.appendTo(pts, gpu ? 16 : 8);
    appendSkyBoltLights(s, pts, gpu ? 16 : 8);
    // Stark range: full ambient by day, crushed floor at night so the dark
    // between fires goes near-black while cores stay hot. The hero's biome
    // tints the light (cool cavern, warm crags).
    // Shift part of the direct beam into cool diffuse fill as cloud rolls in.
    const overcast = clamp((this.skyCover - 0.62) / 0.38, 0, 1) * clamp((day - 0.16) / 0.84, 0, 1);
    const beam = 1 - 0.46 * overcast;
    const ambK = 0.42 + 0.13 * day;
    const sun = rigSun(day, f);
    const lt = lookOf(s.zoneAt(cx, cy));
    // Ambient picks up a warm kiss at dusk, peaking mid-transition.
    const dusk = clamp(1 - Math.abs(day - 0.56) / 0.4, 0, 1);
    const duskK = dusk * dusk * (3 - 2 * dusk);
    const ambR = ((0.11 + day * 0.89) * ambK + 0.09 * duskK) * lt.ambTint[0];
    const ambG = ((0.13 + day * 0.87) * ambK + 0.02 * duskK) * lt.ambTint[1];
    const ambB = ((0.22 + day * 0.78) * ambK + 0.012 * duskK) * lt.ambTint[2];
    const fdx = -sun.dirX * 0.8, fdy = 0.55, fdz = 0.35;
    const fl = Math.hypot(fdx, fdy, fdz) || 1;
    const fillK = 0.09 + 0.015 * duskK;
    // Lightning: a cold flash over everything, strongest from the sky; Keeper sky bolts add a warm golden flash.
    const fl2 = this.flash * 0.85;
    const bfl = skyBoltFlash(s) * 0.42;
    this.fb.setLights({
      ambientR: ambR + fl2 * 0.78 + bfl * 1.0,
      ambientG: ambG + 0.025 * overcast + fl2 * 0.84 + bfl * 0.92,
      ambientB: ambB + 0.075 * overcast + fl2 * 1.0 + bfl * 0.65,
      groundR: ambR * 0.56 + 0.03 * duskK,
      groundG: ambG * 0.5,
      groundB: ambB * 0.42,
      sunDirX: sun.dirX,
      sunDirY: sun.dirY,
      sunDirZ: sun.dirZ,
      sunR: sun.r * lt.sunTint[0] * beam,
      sunG: sun.g * lt.sunTint[1] * beam,
      sunB: sun.b * lt.sunTint[2] * beam,
      fillDirX: fdx / fl,
      fillDirY: fdy / fl,
      fillDirZ: fdz / fl,
      fillR: fillK * 0.72 * lt.ambTint[0],
      fillG: fillK * 0.84 * lt.ambTint[1],
      fillB: fillK * 1.05 * lt.ambTint[2],
      points: pts.slice(0, gpu ? 16 : 8),
    });
    // Shadows go to the nearest fires, fading in as each grows bright enough to cast one.
    assignShadows(pts, fires, this.fb.shadowSlots, fromFocus, 60);
    for (const p of fires) if (p.shadow) p.shadow *= clamp((p.intensity - 0.2) / 0.2, 0, 1);
    recordDebugLights(pts, gpu ? 16 : 8);
  }

  /** Draw 3D split-rail wooden fences along the dirt road (screenshot 2). */
  /** Anchor a fire pit ring slightly proud of local slope so uphill stones never sink. */
  private pitBaseZ(x: number, y: number): number {
    const c = this.heightAt(x, y);
    const hi = Math.max(c, this.heightAt(x + 10, y), this.heightAt(x - 10, y), this.heightAt(x, y + 10), this.heightAt(x, y - 10));
    return hi > c + 0.4 ? hi - 0.8 : c + 0.6;
  }

  /** What the passes in `passes/` may touch; `draw()` sets the camera and detail centre each frame. */
  private get passFrame(): FrameCtx {
    const f = (this.frame ??= this.buildFrame());
    f.sim = this.sim;
    f.heightFn = f.heightAt = this.heights();
    return f;
  }

  private buildFrame(): FrameCtx {
    // The getters below must read the renderer, not the object they are on.
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const r = this;
    return {
      get prints() { return r.prints; },
      get chestRevealTarget() { return r.chestRevealTarget; },
      set chestRevealTarget(v) { r.chestRevealTarget = v; },
      get chestRevealStart() { return r.chestRevealStart; },
      set chestRevealStart(v) { r.chestRevealStart = v; },
      get caveCamRoom() { return r.caveCamRoom; },
      set caveCamRoom(v) { r.caveCamRoom = v; },
      get caveCamLevel() { return r.caveCamLevel; },
      get caveOverlook() { return r.caveOverlook; },
      set caveOverlook(v) { r.caveOverlook = v; },
      get caveEscape() { return r.caveEscape; },
      set caveEscape(v) { r.caveEscape = v; },
      get caveEscapeAt() { return r.caveEscapeAt; },
      set caveCamLevel(v) { r.caveCamLevel = v; },
      get lastCam() { return r.lastCam; },
      set lastCam(v) { r.lastCam = v; },
      stepFlashes: (...a) => r.stepFlashes(...a),
      stepCaveBlows: (...a) => r.stepCaveBlows(...a),
      gearShot: () => r.gearShot(),
      configurePost: (...a) => r.configurePost(...a),
      get afterlife() { return r.hellK; },
      get bridgeFire() { return r.bridgeFireK; },
      get caveChunks() { return r.caveChunks; },
      get caveImpacts() { return r.caveImpacts; },
      get caveBossRigs() { return r.caveBossRigs; },
      probeWeaponAcoustics: (...a) => r.probeWeaponAcoustics(...a),
      tryGpuPost: (...a) => r.tryGpuPost(...a),
      applyPost: (...a) => r.applyPost(...a),
      blitFB: (...a) => r.blitFB(...a),
      clip: (...a) => r.clip(...a),
      get caveMapCache() { return r.caveMapCache; },
      set caveMapCache(v) { r.caveMapCache = v; },
      strokeRect: (...a) => r.strokeRect(...a),
      tickerText: (...a) => r.tickerText(...a),
      get H() { return r.H; },
      band: (...a) => r.band(...a),
      bannerBar: (...a) => r.bannerBar(...a),
      textC: (...a) => r.textC(...a),
      hudImage: (...a) => r.hudImage(...a),
      bevelPanel: (...a) => r.bevelPanel(...a),
      text: (...a) => r.text(...a),
      bevelButton: (...a) => r.bevelButton(...a),
      pill: (...a) => r.pill(...a),
      get W() { return r.W; },
      speechBubble: (...a) => r.speechBubble(...a),
      get cellLit() { return r.cellLit; },
      get sharedCellLit() { return r.sharedCellLit; },
      get wet() { return r.wet; },
      get puddleLevel() { return r.puddleLevel; },
      get rain() { return r.rain; },
      get sky() { return r.sky; },
      get staticLandKey() { return r.staticLandKey; },
      set staticLandKey(v) { r.staticLandKey = v; },
      get staticLandVer() { return r.staticLandVer; },
      set staticLandVer(v) { r.staticLandVer = v; },
      get landCellCache() { return r.landCellCache; },
      get staticWaterCells() { return r.staticWaterCells; },
      get bridgeMesh() { return r.bridgeMesh; },
      get horizonMeshes() { return r.horizonMeshes; },
      set horizonMeshes(v) { r.horizonMeshes = v; },
      get horizonWorld() { return r.horizonWorld; },
      set horizonWorld(v) { r.horizonWorld = v; },
      get horizonPeaks() { return r.horizonPeaks; },
      set horizonPeaks(v) { r.horizonPeaks = v; },
      detailFocus: (...a) => r.detailFocus(...a),
      get splatTick() { return r.splatTick; },
      get lastWakeSteps() { return r.lastWakeSteps; },
      get fog() { return r.fog; },
      get clearings() { return r.clearings; },
      get wxLights() { return r.wxLights; },
      get weather() { return r.weather; },
      get fireflies() { return r.fireflies; },
      get wildlife() { return r.wildlife; },
      line: (...a) => r.line(...a),
      circle: (...a) => r.circle(...a),
      rect: (...a) => r.rect(...a),
      get wake() { return r.wake; },
      get bendOut() { return r.bendOut; },
      get scatterWorld() { return r.scatterWorld; },
      set scatterWorld(v) { r.scatterWorld = v; },
      get scatterCache() { return r.scatterCache; },
      set scatterCache(v) { r.scatterCache = v; },
      ground: (...a) => r.ground(...a),
      get cozyBlend() { return r.cozyBlend; },
      get gpuGrassKey() { return r.gpuGrassKey; },
      set gpuGrassKey(v) { r.gpuGrassKey = v; },
      get gpuGrassBuf() { return r.gpuGrassBuf; },
      get gpuGrassCount() { return r.gpuGrassCount; },
      set gpuGrassCount(v) { r.gpuGrassCount = v; },
      get gpuGrassBalancedCount() { return r.gpuGrassBalancedCount; },
      set gpuGrassBalancedCount(v) { r.gpuGrassBalancedCount = v; },
      get gpuGrassVer() { return r.gpuGrassVer; },
      set gpuGrassVer(v) { r.gpuGrassVer = v; },
      get liveDrop() { return r.liveDrop; },
      get dropBorn() { return r.dropBorn; },
      get treeMesh() { return r.treeMesh; },
      propRadius: (...a) => r.propRadius(...a),
      mayFade: (cam, fx, fy, x, y, r2) => r.mayFade(cam, fx, fy, x, y, r2),
      foregroundFade: (cam, fx, fy, fz, ox, oy, oz, rad) => r.foregroundFade(cam, fx, fy, fz, ox, oy, oz, rad),
      get viewW() { return r.viewW; },
      get focus() { return r.focus; },
      get pull() { return r.pull; },
      get camW() { return r.camW; },
      get tentMesh() { return r.tentMesh; },
      get tentCloth() { return r.tentCloth; },
      get pitUnlit() { return r.pitUnlit; },
      get runStartT() { return r.runStartT; },
      get pitPieces() { return r.pitPieces; },
      set pitPieces(v) { r.pitPieces = v; },
      get torchPieces() { return r.torchPieces; },
      set torchPieces(v) { r.torchPieces = v; },
      get torchMesh() { return r.torchMesh; },
      get liveTorch() { return r.liveTorch; },
      get torchBorn() { return r.torchBorn; },
      get torchAt() { return r.torchAt; },
      get crumbles() { return r.crumbles; },
      set crumbles(v) { r.crumbles = v; },
      pitBaseZ: (x, y) => r.pitBaseZ(x, y),
      get pitLit() { return r.pitLit; },
      get logMesh() { return r.logMesh; },
      heightAt: (x, y) => r.heightAt(x, y),
      get lastWalk() { return r.lastWalk; },
      set lastWalk(v) { r.lastWalk = v; },
      get heroMove() { return r.heroMove; },
      set heroMove(v) { r.heroMove = v; },
      toScreen2D: (cam, wx, wy, wz) => r.toScreen2D(cam, wx, wy, wz),
      px: (...a) => r.px(...a),
      aoAt: (x, y) => r.aoAt(x, y),
      get liveFoes() { return r.liveFoes; },
      set liveFoes(v) { r.liveFoes = v; },
      get debris() { return r.debris; },
      get flashes() { return r.flashes; },
      get decals() { return r.decals; },
      get debrisTick() { return r.debrisTick; },
      heightFn: r.heightFn,
      sim: r.sim,
      get fb() { return r.fb; },
      get rigs() { return r.characterRigs; },
      sunExposure: (x, y, z) => r.sunExposure(x, y, z),
      // Set by draw() before any pass reads them.
      cam: undefined as unknown as Cam3D, cx: 0, cy: 0, cz: 0, propR2: 0, viewScale: 1, zone: "clearing", horizon: [0, 0, 0],
    };
  }

  /** How far props and actors are drawn from the detail centre: the base radius, widened to the view (`viewScale`). */
  private propRadius(): number {
    return this.basePropRadius() * this.viewScale;
  }

  private basePropRadius(): number {
    if (!this.fb.gpuOnly) return this.cozyBlend > 0.05 ? 540 : PROP_RADIUS;
    // Match the terrain glide so the distant village and woods don't enter on one frame.
    return 500 + 320 * clamp((this.cozyBlend - 0.05) / 0.70, 0, 1);
  }

  /**
   * Draw radii (props, decor, prints, decals, fire) were tuned for narrower screens; a wide one (16:9 TV)
   * shows ground past them at its sides and corners, where things popped in. The farthest screen corner
   * on the ground plane, plus a margin, against the base prop radius: at least 1, at most 1.75.
   */
  private viewScale = 1;
  private updateViewScale(cam: Cam3D, cx: number, cy: number, cz: number): void {
    let reach = 0;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        const dx = cam.fx * cam.focal + cam.rx * sx * cam.hw + cam.ux * sy * cam.hh;
        const dy = cam.fy * cam.focal + cam.ry * sx * cam.hw + cam.uy * sy * cam.hh;
        const dz = cam.fz * cam.focal + cam.rz * sx * cam.hw + cam.uz * sy * cam.hh;
        // A corner above the horizon never meets the ground: the widest the scale allows.
        const t = dz < -1e-6 ? (cz - cam.ez) / dz : Infinity;
        reach = Math.max(reach, Number.isFinite(t) ? Math.hypot(cam.ex + dx * t - cx, cam.ey + dy * t - cy) : Infinity);
      }
    }
    this.viewScale = clamp((reach + 30) / this.basePropRadius(), 1, 1.75);
  }

  /** Compare the actual view after camera easing, independently of framebuffer density. */
  captureState() {
    const c = this.lastCam;
    if (!c) throw new Error("Draw the scene before capturing its camera");
    return { tick: this.sim.t, seed: this.sim.seed, phase: this.sim.phase, weather: this.sim.weather,
      camera: [c.ex, c.ey, c.ez, c.rx, c.ry, c.rz, c.ux, c.uy, c.uz, c.fx, c.fy, c.fz, c.focal / c.hw, c.focal / c.hh, c.near, c.far] };
  }

  draw(alpha = 0, sceneOnly = false): Frame {
    const s = this.sim;
    if (this.wordsOnly) return this.drawWords(alpha);
    const fb = this.fb;
    // Frozen comparisons start after setup. Triggering the assembly here would
    // leave the pit stones suspended in mid-air for every captured frame.
    if (s.state === "play" && this.prevState !== "play") this.runStartT = sceneOnly ? -1 : s.t;
    this.prevState = s.state;
    if (s.realm) {
      // Up the World Tree: the camp at its roots, or a realm. Each owns the frame, sky to HUD.
      this.aimTrip();
      if (s.realm.stage) drawStageRealm(this.passFrame);
      else drawDreamCamp(this.passFrame);
      this.drawTripWords();
      this.drawFallFade();
      if (s.joined) this.W = s.W;
      if (!sceneOnly && s.showSheet && s.state === "play") drawCharacterSheet(this.passFrame);
      if (!sceneOnly && s.showSettings) drawSettingsPanel(this.passFrame);
      if (!sceneOnly) drawGroupHud(this.passFrame);
      this.W = this.viewW;
      return this.snapshot();
    }
    if (s.cave) {
      // The cavern's haze parts round the hero and foes as the valley mist does.
      this.stepWakeAndPrints(true);
      // No fire shimmer underground (the last overworld fire's would linger).
      fb.heatHaze = null;
      this.aimTrip();
      drawCave(this.passFrame);
      this.drawTripWords();
      this.drawFallFade();
      if (sceneOnly) return this.snapshot();
      if (s.joined) this.W = s.W;
      if (s.showSheet && s.state === "play") drawCharacterSheet(this.passFrame);
      if (s.saveToastTimer > 0 && s.state === "play") drawAutosaveBadge(this.passFrame);
      drawGroupHud(this.passFrame);
      this.W = this.viewW;
      return this.snapshot();
    }
    // Pre-build cavern foe rigs one per frame while walking up to a discovered cave mouth.
    const entrance = s.caveEntrance;
    if (entrance && s.phase === "day" && s.state === "play") {
      const dx = entrance.x - s.hero.x, dy = entrance.y - s.hero.y;
      if (dx * dx + dy * dy <= 480 * 480) this.characterRigs.warmNextCaveFoeRig();
    }
    const day = s.daylight;

    // Sky follows the hero's biome with an eased transition (no pops crossing borders).
    const dfSky = this.detailFocus();
    const zHero = s.zoneAt(dfSky.x, dfSky.y);
    const skyT = skyTarget(zHero, day, s.weather);
    if (!this.sky) {
      this.sky = { top: [...skyT.top] as [number, number, number], hor: [...skyT.hor] as [number, number, number] };
    } else {
      easeSky(this.sky, skyT);
    }
    // Valhalla's afterlife: the sky burns, ember red by day and blood dark by night.
    this.hellK += ((s.afterlife ? 1 : 0) - this.hellK) * 0.03;
    this.bridgeFireK += ((s.phase === "night" && s.hasOath("no-bridges") ? 1 : 0) - this.bridgeFireK) * 0.04;
    if (this.hellK < 0.002) this.hellK = 0;
    const k = this.hellK * 0.75;
    const top = [40 + 50 * day, 6 + 14 * day, 10 + 12 * day], hor = [110 + 110 * day, 28 + 46 * day, 18 + 22 * day];
    const mixC = (a: number, b: number) => Math.round(a + (b - a) * k);
    const tr = mixC(this.sky.top[0], top[0]), tg = mixC(this.sky.top[1], top[1]), tb = mixC(this.sky.top[2], top[2]);
    let hr = mixC(this.sky.hor[0], hor[0]), hg = mixC(this.sky.hor[1], hor[1]), hb = mixC(this.sky.hor[2], hor[2]);

    // Gathering friends, all but the fire's own glow is lost in the dark.
    const gk = this.gatherK += ((s.gathering ? 1 : 0) - this.gatherK) * (s.calm ? 1 : 0.06);
    const dim = (c: number, to: number) => Math.round(c + (to - c) * gk);
    hr = dim(hr, 4); hg = dim(hg, 5); hb = dim(hb, 10);

    // Lightning lights the whole sky (and the fog the world fades into), so water and puddles reflect it too.
    const fk = this.flash * 0.6;
    const bfk = skyBoltFlash(s) * 0.32;
    const strikeLit = (c: number, to: number, bTo: number) => {
      const a = c + (to - c) * fk;
      return Math.round(a + (bTo - a) * bfk);
    };
    fb.fogR = hr = strikeLit(hr, 200, 235);
    fb.fogG = hg = strikeLit(hg, 205, 220);
    fb.fogB = hb = strikeLit(hb, 225, 175);
    this.configurePost(hr, hg, hb);
    // Cloud cover follows the day's weather, eased so a squall rolls in.
    // Under the aurora the snow clouds break up so it shows.
    const coverTarget = (SKY_COVER[s.weather] ?? 0.3) * (1 - 0.6 * this.aurora);
    this.skyCover += (coverTarget - this.skyCover) * 0.01;
    fb.skyClouds = this.skyCover;
    fb.skyRainbow = this.rainbow;
    fb.skyAurora = this.aurora;
    fb.clearSky(strikeLit(dim(tr, 2), 175, 210), strikeLit(dim(tg, 3), 180, 195), strikeLit(dim(tb, 7), 210, 165), hr, hg, hb, 0.35);

    const prof = this.fb.prof;
    prof?.begin("setup");
    const cam = this.buildCam(alpha);
    fb.heatHaze = this.heatHaze(cam);
    this.setFocus(cam);
    const cozy = s.cozyMode || this.cozyBlend > 0.05;
    fb.fogStart = cozy
      ? (fb.gpuOnly ? 380 + day * 140 : 280 + day * 110)
      : (fb.gpuOnly ? 320 + day * 120 : 250 + day * 100);
    fb.fogEnd = cozy
      ? (fb.gpuOnly ? 980 + day * 180 : 660 + day * 120)
      : (fb.gpuOnly ? 800 + day * 180 : 560 + day * 100);
    if (s.shared) {
      // The haze stays as far off the heroes as it was when the camera pulls back from them.
      const back = 262 * (1 / Math.min(1, this.camZoom) - 1);
      fb.fogStart += back;
      fb.fogEnd += back;
    }
    fb.fogStart += (95 - fb.fogStart) * gk;
    fb.fogEnd += (180 - fb.fogEnd) * gk;
    const dfCam = this.detailFocus();
    const focusX = dfCam.x;
    const focusY = dfCam.y;
    const focusZ = dfCam.z;
    this.updateViewScale(cam, focusX, focusY, focusZ);
    const propR = this.propRadius();
    const frame = this.passFrame;
    frame.cam = cam;
    frame.cx = focusX;
    frame.cy = focusY;
    frame.cz = focusZ;
    frame.propR2 = propR * propR;
    frame.viewScale = this.viewScale;
    frame.zone = zHero;
    frame.horizon = [hr, hg, hb];
    // Sun by day, moon by night (+ stars): painted into the cleared sky on
    // the CPU path; the GPU sky shader computes the same bodies itself.
    const bodySun = rigSun(day, s.cycleTick / CYCLE_FRAMES);
    fb.paintSkyBodies(cam, {
      dirX: bodySun.dirX,
      dirY: bodySun.dirY,
      dirZ: bodySun.dirZ,
      r: bodySun.r,
      g: bodySun.g,
      b: bodySun.b,
      darkness: clamp((0.45 - day) / 0.35, 0, 1),
      time: s.t / 60,
      horFrac: 0.35,
    });
    this.stepWeather(cam);
    this.publishRunestone(cam, frame.cx, frame.cy, frame.propR2);
    this.stepFlashes();
    this.stepWakeAndPrints();
    this.lastCam = cam;
    this.updateRig();
    prof?.end("setup");

    for (const pass of PASSES) {
      prof?.begin(pass.name);
      pass.draw(frame);
      prof?.end(pass.name);
    }
    this.probeWeaponAcoustics();
    // Blit 3D framebuffer to full canvas (GPU post replaces applyPost on capable backends)
    prof?.begin("post");
    if (this.tryGpuPost()) {
      prof?.end("post");
    } else {
      this.applyPost();
      prof?.end("post");
      prof?.begin("blit");
      this.blitFB(fb);
      prof?.end("blit");
    }

    // On the GPU path, SSR handles river reflections and sparks/fireflies/leaves
    // already render inside the 3D framebuffer (depth, bloom, GI, SSR).
    if (!fb.gpuOnly) {
      drawWaterGlints(this.passFrame);
      drawParticleFx(this.passFrame);
    }

    if (sceneOnly) return this.snapshot();
    prof?.begin("world-overlay");
    // 10. Crisp 2D Overlays (Enemy & Tree health bars, NPC names & dialogue, bridge labels, HUD)
    // One player's open menu covers only their half of a shared picture.
    if (s === this.host && (s.joined || (!s.showSheet && !s.showMap && !s.showSettings))) drawWorldOverlays(this.passFrame);
    // 10b. Debug collision overlay (Backquote) — drawn over the world but under panels.
    drawColliders(this.passFrame);
    drawDebugOverlays(this.passFrame, this.passFrame.cam);
    prof?.end("world-overlay");

    prof?.begin("hud");
    // The camera is for both players, the first one's buttons for the left half.
    const across = this.W;
    if (s.joined) this.W = s.W;
    if (s !== this.host) this.drawAttract(s);
    else if (s.state === "title") {
      if (s.showSettings) drawSettingsPanel(this.passFrame);
      else if (s.felag?.open) drawFelag(this.passFrame, s.felag);
      else drawTitle(this.passFrame);
    } else if (s.state === "play") {
      if (s.mapOverlay && !s.showMap && !s.showSettings && !s.cave) drawMapOverlay(this.passFrame);
      if (s.joined || (!s.showSheet && !s.showMap && !s.showSettings)) drawHud(this.passFrame);
      if (s.showSheet) drawCharacterSheet(this.passFrame);
      if (s.showSettings) drawSettingsPanel(this.passFrame);
      if (s.saveToastTimer > 0) drawAutosaveBadge(this.passFrame);
      drawGroupHud(this.passFrame);
      this.W = across;
      this.drawFallFade();
    } else if (s.state === "over") {
      drawHud(this.passFrame);
      drawGameOver(this.passFrame);
    }
    this.W = across;
    this.drawAttractFade();
    prof?.end("hud");

    return this.snapshot();
  }

  /** The second player's half of a screen drawn by the first copy: a see-through picture of only what is theirs. */
  private drawWords(alpha: number): Frame {
    const s = this.sim, f = this.passFrame;
    // The first copy's fade to black is for the whole screen.
    if (!s.joined || s.state !== "play" || s.fallFade > 0) return this.snapshot();
    if (s.cave || s.realm) {
      this.aimTrip();
      f.cam = this.lastCam = s.cave ? aimCave(f).cam : s.realm!.stage ? aimRealm(f) : aimCamp(f);
      if (!s.showSheet && !s.showSettings) this.drawTripWords();
    } else {
      f.cam = this.lastCam = this.buildCam(alpha);
      ({ x: f.cx, y: f.cy, z: f.cz } = this.detailFocus());
      f.propR2 = this.propRadius() ** 2;
      if (s.mapOverlay && !s.showMap && !s.showSettings) drawMapOverlay(f);
      if (!s.showSheet && !s.showSettings) { drawWorldOverlays(f); drawHud(f); }
    }
    if (s.showSheet) drawCharacterSheet(f);
    if (s.showSettings) drawSettingsPanel(f);
    drawGroupHud(f);
    return this.snapshot();
  }

  /** What is written over a cavern or a realm: on what stands in it, then this player's own part of the screen. */
  private drawTripWords(): void {
    const s = this.sim, f = this.passFrame, across = this.W;
    if (s.showSheet && !s.joined) return;
    if (s.cave) drawCaveLabels(f); else if (s.realm!.stage) drawRealmLabels(f); else drawCampLabels(f);
    if (s !== this.host) {
      this.drawAttract(s);
      this.drawAttractFade();
      return;
    }
    if (s.joined) this.W = s.W;
    if (s.cave) drawCaveHud(f); else if (s.realm!.stage) drawRealmHud(f); else drawCampHud(f);
    this.W = across;
  }

  /** A fall in the cavern or a realm fades the whole frame to black, then back in by the fire. */
  private drawFallFade(): void {
    const fade = this.sim.fallFade;
    if (fade > 0) this.rect(0, 0, this.W, this.H, "#000000", fade);
  }

  private drawAttractFade(): void {
    const fade = this.host.attract?.fade;
    if (fade) this.rect(0, 0, this.W, this.H, "#000000", fade);
  }

  private drawAttract(guest: LittleFireSim): void {
    const { bottom, content } = hudFrame(this.host.hud, this.W, this.H);
    const scale = this.W >= 480 && this.H >= 240 ? 2 : 1;
    const prompt = this.host.controllerMode !== "none" ? "PRESS ANY BUTTON TO PLAY"
      : this.host.inputMode === "touch" ? "TAP TO PLAY" : "PRESS ANY KEY TO PLAY";
    drawLogoHeader(this.passFrame, this.host.hud, [[`${HERO_SPECS[guest.heroClass].name} · DEMO`, "#ede2cc"]], scale);
    const base = bottom.y - 13 * scale;
    edgeShade(this.passFrame, "bottom", this.H - base + 4 * scale);
    this.textC(prompt, content.cx, base, "#fff1cd", scale);
  }

  private chestRevealTarget: { x: number; y: number } | null = null;
  private chestRevealStart = 0;

  /**
   * Weather for the hero's spot (slice 15): rain in a squall, snow instead
   * above the snow line, drifting ash in the crags otherwise. Stepped once per
   * sim tick (catching up at most 4), so frame rate does not change its speed.
   */
  private stepWeather(cam: Cam3D): void {
    const s = this.sim;
    const wxRes = this.weatherTick.tick(s.t, s.worldVersion);
    if (wxRes.reset) {
      this.fireflies.clear();
      this.wildlife.clear();
      this.hasWxCam = false;
    }
    const playing = s.state === "play";
    const cx = playing ? s.hero.x : 0;
    const cy = playing ? s.hero.y : 8;
    const focus = s.cutaway ? this.detailFocus() : { x: this.camSX, y: this.camSY, z: this.camSZ };
    if (this.hasWxCam) {
      const pOld = projectToScreen(cam, this.fb.w, this.fb.h, this.fb.w, this.fb.h, this.prevWxCamX, this.prevWxCamY, this.prevWxCamZ);
      const pNew = projectToScreen(cam, this.fb.w, this.fb.h, this.fb.w, this.fb.h, focus.x, focus.y, focus.z);
      if (pOld && pNew) this.weather.pan(pOld.x - pNew.x, pOld.y - pNew.y);
    }
    this.prevWxCamX = focus.x;
    this.prevWxCamY = focus.y;
    this.prevWxCamZ = focus.z;
    this.hasWxCam = true;

    const steps = wxRes.reset ? 1 : wxRes.steps;
    const heroHeight = playing ? this.heightAt(s.hero.x, s.hero.y) : 0;
    const pick = pickWeather(s.weather, playing ? s.zoneAt(s.hero.x, s.hero.y) : "clearing", heroHeight, playing ? s.daylight : 1);
    // In the afterlife, embers and ash drift over everything, the title screen too.
    const hell = s.afterlife && !s.cave;
    const fxOn = !s.calm && (playing || hell) && arcadeFx().weather;
    const type: WeatherType = !fxOn ? "none" : hell && !isSnowy(s.weather) && !isRainy(s.weather) ? "ash" : pick.type;
    const screenType: WeatherType = type === "firefly" ? "none" : type;
    const blizzardLike = s.weather === "blizzard" || (s.weather === "storm" && heroHeight > SNOW_LINE);
    const gust = gustBuild(s.gustWarn);
    const wind = blizzardLike ? (s.gustWarn > 0 ? -1.4 - 0.5 * gust : -1.3)
      : s.weather === "storm" ? -1.1 - 0.5 * gust : s.weather === "squall" ? -0.9
      : s.weather === "breeze" ? -0.5 : s.weather === "snow" ? -0.35 : -0.15;
    for (let i = 0; i < steps; i++) {
      this.weather.step(screenType, screenType === "none" ? 0 : type === "ash" && s.cutaway?.kind === "village" ? 0.9 : hell && type === "ash" ? 0.8 : pick.intensity, wind, this.fb.w, this.fb.h, this.W * this.H);
      this.fireflies.step(type === "firefly", cx, cy, 195, 1);
      this.wet = isRainy(s.weather) ? Math.min(1, this.wet + 1 / 400) : Math.max(0, this.wet - 1 / 1200);
      this.puddleLevel = isRainy(s.weather) ? Math.min(1, this.puddleLevel + 1 / 520) : Math.max(0, this.puddleLevel - 1 / 3600);
      const rainTarget = isRainy(s.weather) && !s.cave ? (s.weather === "storm" ? 1 : 0.7) : 0;
      this.rain += (rainTarget - this.rain) * 0.02;
      const bowTarget = !s.cave && !isRainy(s.weather) && playing ? clamp((this.puddleLevel - 0.25) / 0.35, 0, 1) * clamp((s.daylight - 0.45) / 0.3, 0, 1) : 0;
      this.rainbow += (bowTarget - this.rainbow) * 0.008;
      // A snowy night clears enough for the northern lights.
      const auroraTarget = !s.cave && auroraTonight(s.seed, s.day, s.weather) ? clamp((0.4 - s.daylight) / 0.2, 0, 1) : 0;
      this.aurora += (auroraTarget - this.aurora) * 0.006;
      if (this.wetFeet > 0) this.wetFeet--;
    }
    // A strike: full flash, a dip, a second dimmer stroke, then a fade.
    const strike = s.lightning;
    const age = strike && !s.cave ? s.animT - strike.t : -1;
    this.flash = age < 0 || age > 30 ? 0 : (age < 3 ? 1 : age < 6 ? 0.2 : age < 9 ? 0.75 : 0.75 * Math.exp(-(age - 9) / 5));
    this.stepWildlife(steps);
  }

  /** Standing broadleaf trees near (x, y) that have been drawn, with the top of the canopy (leaves fall from these). */
  private leafyTrees(x: number, y: number): { x: number; y: number; top: number }[] {
    const s = this.sim, out: { x: number; y: number; top: number }[] = [];
    for (const tr of s.trees) {
      if (tr.respawnTimer > 0 || (tr.x - x) * (tr.x - x) + (tr.y - y) * (tr.y - y) > 170 * 170) continue;
      const m = this.treeMesh.get(tr.id);
      if (!m) continue;
      const look = treeLook(s, tr);
      if (look === "pine" || look === "charred") continue;
      out.push({ x: tr.x, y: tr.y, top: tr.z + (m.cz + m.rad) * tr.scale });
    }
    return out;
  }

  /** Birds, butterflies, moths, fish and frogs round the hero (look only; see `wildlife.ts`). */
  private stepWildlife(steps: number): void {
    const s = this.sim;
    if (s.state !== "play" || s.cave || s.afterlife) {
      this.wildlife.clear();
      return;
    }
    if (s.calm || steps <= 0 || !arcadeFx().weather) return;
    const hx = s.hero.x, hy = s.hero.y, R2 = 220 * 220;
    const close = (x: number, y: number) => (x - hx) * (x - hx) + (y - hy) * (y - hy) < R2;
    const fires: { x: number; y: number; z: number }[] = [];
    if (s.fire.lit && s.fire.fuel > 0 && close(s.fire.x, s.fire.y)) fires.push({ x: s.fire.x, y: s.fire.y, z: this.pitBaseZ(s.fire.x, s.fire.y) + 8 });
    for (const n of s.npcs) if (close(n.fireX, n.fireY)) fires.push({ x: n.fireX, y: n.fireY, z: n.fireZ + 8 });
    for (const tc of s.torches) if (close(tc.x, tc.y)) fires.push({ x: tc.x, y: tc.y, z: tc.z + 10 });
    const w = s.weather;
    const env: WildlifeEnv = {
      x: hx, y: hy, strideX: s.hero.vx || this.heroVx, strideY: s.hero.vy || this.heroVy,
      daylight: s.daylight,
      fair: w === "clear" ? 1 : w === "breeze" ? 0.75 : w === "mist" ? 0.55 : w === "ash" ? 0.35 : 0,
      isWater: (x, y) => s.isWater(x, y),
      isBare: (x, y) => {
        if (s.isDirtPath(x, y)) return true;
        const bi = bakeIndex(x, y);
        return !!this.baked && bi >= 0 && this.baked.grass[bi] === 0;
      },
      groundAt: (x, y) => this.heightAt(x, y),
      riverCenterY: (x) => s.riverCenterY(x),
      riverHalfWidth: (x) => s.riverHalfWidth(x),
      flowers: s.rocks.filter((r) => r.kind === "flower" && close(r.x, r.y)),
      fires,
      threats: s.enemies.filter((e) => e.hp > 0 && close(e.x, e.y)),
      wind: treeWind(s.weather, s.gustWarn),
      trees: this.leafyTrees(hx, hy),
      ruins: s.villageStage === "remnants" && s.village ? s.village.cottages : [],
    };
    for (let i = 0; i < Math.min(steps, 4); i++) this.wildlife.step(env);
  }

  private applyPost(): void {
    const fb = this.fb;
    this.post.apply(fb, this.postSettings());
  }

  /** The exact settings the CPU post stage uses; the GPU path mirrors them. */
  private postSettings(): { bloom: number; vignette: number; grain: number; seed: number } {
    const s = this.sim;
    const dark = s.cave ? 0.62 : s.realm ? 0.3 : 1 - s.daylight;
    const fx = arcadeFx();
    return { bloom: fx.bloom ? 0.38 + 0.34 * dark : 0, vignette: vignetteFor(s.calm ? 0.9 : 1.1), grain: s.calm || !fx.grain ? 0 : 180, seed: s.t >> 1 };
  }

  /**
   * GPU post (mobile Skia): blit the raw framebuffer, then let the backend do
   * bloom/vignette/grain. Any failure (or a backend without the hook) falls
   * back to the CPU path, which re-blits over the raw frame. The outcome is
   * latched per toggle so a broken backend costs one frame, not every frame.
   */
  private readonly acceptAcoustics = (probe: AcousticProbe, reflection: AcousticReflection | undefined) =>
    this.sim.hearReflection(probe, reflection);

  private probeWeaponAcoustics(): void {
    const s = this.sim, fx = arcadeFx();
    if (s.state !== "play" || (!fx.acoustics && fx.debug3d !== "acoustics")) return;
    const { x, y, z } = s.hero;
    const impact = s.pendingImpactProbe();
    this.fb.gpuAcoustics = {
      probe: impact ?? { source: [x, y, z + 11], listener: [x, y, z + 11], unitsPerMeter: 10, space: s.cave ?? s.hero },
      accept: this.acceptAcoustics,
    };
  }

  private gpuPostFailed = false;
  private tryGpuPost(): boolean {
    if (!this.backend.postProcess || this.gpuPostFailed) return false;
    try {
      this.blitFB(this.fb);
      const st = this.postSettings();
      const handled = this.backend.postProcess(this.surface, { bloom: st.bloom, vignette: st.vignette, grain: st.grain, seed: st.seed });
      if (!handled) this.gpuPostFailed = true;
      return handled;
    } catch {
      this.gpuPostFailed = true;
      return false;
    }
  }

  /** How far Valhalla's afterlife look has come in (0 to 1). */
  private hellK = 0;
  /** No Bridges at night: the bridges burn, so it reads that they can't be crossed. */
  private bridgeFireK = 0;

  /** How far a misty day's fog has rolled in (0 to 1). */
  private fogK = 0;
  /** Eased 0..1 toward an ash day: warms the mist toward smoke. */
  private ashK = 0;

  /** Per-tri grade + valley mist for this frame (before clearSky, which grades the sky too). */
  private configurePost(hr: number, hg: number, hb: number): void {
    const s = this.sim, fb = this.fb;
    if (s.cave) {
      // The chamber supplies its own mist and lights. Keep the surface weather
      // and time of entry out of the lantern bloom and shadow colours.
      fb.glowFloor = 330;
      fb.giGain = 2.45;
      fb.bloomWide = 0.48;
      this.post.setGrade(fb, {
        lift: [0.009, 0.019, 0.035], gamma: [0.98, 1, 1.02],
        gain: [1, 1.025, 1.055], sat: 0.98, filmic: 0.78,
      });
      return;
    }
    if (s.realm) {
      // Up the World Tree there is no valley sky: its weather, hour and mist stay below, whatever the day.
      fb.glowFloor = 430;
      fb.giGain = 2.2;
      fb.bloomWide = 0.35;
      this.post.setGrade(fb, phaseGrade(1, 0));
      const level = s.hero.z;
      fb.mist = {
        r: hr, g: hg, b: hb, top: level - 1, depth: 10, amount: 0.2, near: 195, patch: 0.4, lightGain: 0.8,
        volTop: level - 1, volAmount: 0.2, haze: 0.46, density: 1.1, shafts: 1, glow: 1.8,
      };
      return;
    }
    const dark = 1 - s.daylight;
    const sun = rigSun(s.daylight, s.cycleTick / CYCLE_FRAMES);
    const warm = clamp((sun.r - sun.b) * 1.6, 0, 1);
    const dfp = this.detailFocus();
    const ground = s.state === "title" ? 0 : this.heightAt(dfp.x, dfp.y);
    fb.glowFloor = 275 + Math.round(s.daylight * 155);
    // GPU passes: the fire's warm bounce on the ground and props, more of it as night falls,
    // and a soft halo round the fire and torches on top of the tight bloom.
    fb.giGain = 2.2 + 1.3 * dark;
    fb.bloomWide = 0.35 + 0.45 * dark;
    // Gathering friends, its light stays close about it.
    const near = 1 - 0.75 * this.gatherK;
    fb.giGain *= near;
    fb.bloomWide *= near;
    const grade = phaseGrade(s.daylight, warm);
    const hk = this.hellK;
    if (hk > 0) {
      // The afterlife grade: reds pushed, greens and blues pulled down.
      grade.gain = [grade.gain[0] * (1 + 0.22 * hk), grade.gain[1] * (1 - 0.3 * hk), grade.gain[2] * (1 - 0.4 * hk)];
      grade.lift = [grade.lift[0] + 0.03 * hk, grade.lift[1], grade.lift[2]];
      grade.sat *= 1 + 0.2 * hk;
    }
    this.post.setGrade(fb, grade);
    // A misty day thickens the valley mist and lifts it, eased in and out.
    // An ash day brings a thinner haze, warmed toward smoke.
    const outside = !s.cave && s.state !== "title";
    const fogTarget = outside ? (s.weather === "mist" ? 1 : s.weather === "ash" ? ASH_DAY_FOG : 0) : 0;
    this.fogK += (fogTarget - this.fogK) * 0.02;
    this.ashK += ((outside && s.weather === "ash" ? 1 : 0) - this.ashK) * 0.02;
    const k = this.fogK, grey = 150 + 60 * s.daylight;
    const smokeR = 16 * this.ashK, smokeB = -22 * this.ashK;
    // Where the volumetric fog runs (GPU, High), it carries the misty day: the
    // per-surface mist only takes a little of the boost, or the two stack.
    const volFog = fb.gpuOnly && arcadeFx().quality === "high";
    const ks = volFog ? MIST_DAY_SURFACE * k : k;
    const mistBase = 0.18 + 0.32 * dark + 0.2 * warm;
    // The fire and torches scatter less in thick mist, so they read as warm pools, not a white-out.
    fb.bloomWide *= 1 - 0.3 * k;
    fb.mist = {
      r: hr + (grey + smokeR - hr) * k * 0.6, g: hg + (grey + 4 - hg) * k * 0.6, b: hb + (grey + 10 + smokeB - hb) * k * 0.6,
      amount: Math.min(0.95, mistBase + 0.45 * ks), top: ground + 1 + 22 * ks, depth: 14 + 16 * ks, near: 195 - 95 * ks,
      windX: s.calm ? 0 : s.t * 0.008, windY: s.calm ? 0 : s.t * 0.0035, patch: 0.45, lightGain: 0.85,
      // The volumetric layer: the full misty-day amount, but its top lifts only to
      // about knee height, so it lies in the valley rather than over everyone's head.
      volAmount: Math.min(0.95, mistBase + 0.45 * k),
      volTop: ground + 1 + MIST_DAY_LIFT * k,
      // GPU volumetrics: a light haze by day so the sun shafts show under the trees,
      // thicker valley mist toward night, and a real glow round the fire and torches.
      haze: 0.3 + 1.2 * s.daylight,
      // A misty day thickens it, but less in full daylight: lit by the sun, the same
      // mist reads far heavier than at night. Overcast light makes softer shafts.
      density: (1.35 + MIST_DAY_DENSITY * k) * (1 - MIST_DAY_THIN * k * s.daylight),
      shafts: 1.5 * (1 - 0.4 * k * s.daylight),
      glow: 2.2 * near * (1 - MIST_DAY_GLOW * k),
      clearings: this.clearings,
    };
  }

  /** Stamp mover/attack/magic wakes, static fire clearings, and ground footprints (slices 36/37/39). */
  private stepWakeAndPrints(underground = false): void {
    const s = this.sim;
    const wakeRes = this.wakeTick.tick(s.t, s.worldVersion);
    // Caverns and the valley use different coordinates: start the wakes and debris over on the way in or out.
    if (underground !== this.wakeUnderground) {
      this.wakeUnderground = underground;
      this.wake.clear();
      this.debris.clear();
      this.liveFoes.clear();
      this.clearings.length = 0;
      this.trailX = this.trailY = -1e9;
    }
    if (wakeRes.reset) {
      this.wake.clear();
      this.debris.clear();
      this.liveFoes.clear();
      this.trailX = this.trailY = -1e9;
      this.fog.clear();
      this.prints.clear();
      this.lastWakeSteps = 1;
      return;
    }
    const steps = wakeRes.steps;
    this.lastWakeSteps = steps;
    if (steps > 0) {
      this.wake.step(steps);
      this.prints.step(steps);
    }
    if (s.state === "play") {
      const h = s.hero;
      // The sim moves the hero by position and leaves hero.vx/vy at 0, so take
      // the walking velocity from how far they went since the last wake step
      // (a jump of more than a few strides is a teleport, not a walk).
      if (steps > 0) {
        const mx = h.x - this.heroPrevX, my = h.y - this.heroPrevY;
        const per = Math.hypot(mx, my) / steps;
        this.heroVx = per < 6 ? mx / steps : 0;
        this.heroVy = per < 6 ? my / steps : 0;
        this.heroPrevX = h.x;
        this.heroPrevY = h.y;
      }
      const hvx = h.vx || this.heroVx, hvy = h.vy || this.heroVy;
      if (Math.abs(hvx) + Math.abs(hvy) > 0.15) {
        this.wake.stamp(h.x, h.y, hvx, hvy, 28, 1.0, 110, true);
        // Every few steps leave a still mark, so the mist stays parted along
        // the path and closes back in slowly behind the hero.
        const tdx = h.x - this.trailX, tdy = h.y - this.trailY;
        if (tdx * tdx + tdy * tdy > TRAIL_GAP * TRAIL_GAP) {
          this.wake.trail(h.x, h.y, 22, 0.7, 170);
          this.trailX = h.x;
          this.trailY = h.y;
        }
      } else {
        // Keep grass & fog gently parted right around the standing hero too.
        this.wake.stamp(h.x, h.y, 0, 0, 15, 0.75, 18, false);
      }
      if (!underground && !s.isWater(h.x, h.y)) {
        const hz = this.heightAt(h.x, h.y);
        const localSnow = s.snowDepthAt(h.x, h.y);
        const meltMud = s.snowCover > 0.25 && localSnow < 0.15;
        const pk: FootprintKind | null =
          localSnow > 0.22 || hz > SNOW_LINE ? "snow" : this.wet > 0.22 || meltMud || this.wetFeet > 0 ? "mud" : s.zoneAt(h.x, h.y) === "crags" ? "ash" : null;
        if (pk) this.prints.record("hero", h.x, h.y, pk, 340);
        // Stepping through standing water wets the hero's feet for a few seconds of prints.
        if (this.puddleLevel > 0.3 && this.puddleAt(h.x, h.y)) this.wetFeet = 180;
      }
      if (s.heroClass === "melee" && h.swingTimer > 0) {
        const fx = Math.sin(h.yaw), fy = Math.cos(h.yaw);
        this.wake.stamp(h.x + fx * 14, h.y + fy * 14, fx * 2.5, fy * 2.5, 26, 1.0, 65, true);
      }
      let stamped = 0;
      const r2 = DECOR_RADIUS * DECOR_RADIUS;
      for (let i = 0; i < s.enemies.length && stamped < 6; i++) {
        const e = s.enemies[i];
        if (e.hp <= 0) continue;
        const dx = e.x - h.x, dy = e.y - h.y;
        if (dx * dx + dy * dy > r2) continue;
        // Foes move by position too: velocity from the last wake step, and a
        // lighter, shorter trail than the hero's.
        let tr = this.foeTracks.get(e);
        if (!tr) {
          tr = { x: e.x, y: e.y, vx: 0, vy: 0, tx: e.x, ty: e.y };
          this.foeTracks.set(e, tr);
        } else if (steps > 0) {
          const mx = e.x - tr.x, my = e.y - tr.y;
          const ok = Math.hypot(mx, my) / steps < 6;
          tr.vx = ok ? mx / steps : 0;
          tr.vy = ok ? my / steps : 0;
          tr.x = e.x;
          tr.y = e.y;
        }
        this.wake.stamp(e.x, e.y, tr.vx, tr.vy, 18, 0.65, 65, true);
        const fdx = e.x - tr.tx, fdy = e.y - tr.ty;
        if (Math.abs(tr.vx) + Math.abs(tr.vy) > 0.15 && fdx * fdx + fdy * fdy > FOE_TRAIL_GAP * FOE_TRAIL_GAP) {
          this.wake.trail(e.x, e.y, 15, 0.5, 100);
          tr.tx = e.x;
          tr.ty = e.y;
        }
        stamped++;
      }
      // Every shot parts the mist as it flies (bolts widest, arrows narrowest) and leaves a
      // corridor of still marks behind it that slowly fills back in.
      const live = this.liveShots;
      live.clear();
      for (const p of s.projectiles) {
        const r = p.cls === "magic" ? 22 : p.cls === "melee" ? 17 : 13;
        const strength = p.cls === "magic" ? 0.85 : p.cls === "melee" ? 0.8 : 0.75;
        this.wake.stamp(p.x, p.y, p.vx * 0.4, p.vy * 0.4, r, strength, 55, true);
        live.add(p.id);
        const last = this.shotTrails.get(p.id);
        if (!last) {
          this.shotTrails.set(p.id, { x: p.x, y: p.y });
        } else {
          const dx = p.x - last.x, dy = p.y - last.y;
          if (dx * dx + dy * dy > SHOT_TRAIL_GAP * SHOT_TRAIL_GAP) {
            this.wake.trail(p.x, p.y, r * 0.75, strength * 0.7, 120);
            last.x = p.x;
            last.y = p.y;
          }
        }
      }
      for (const id of this.shotTrails.keys()) if (!live.has(id)) this.shotTrails.delete(id);
      // A slam or stomp blows the mist out in a ring from where it lands: a still clearing at
      // the centre that slowly fills back in, and four stamps pushed outward to swirl its rim.
      for (const w of s.shockwaves) {
        if (this.blownWaves.has(w)) continue;
        this.blownWaves.add(w);
        const reach = Math.max(30, w.maxR);
        this.wake.trail(w.x, w.y, reach * 0.55, 1, 150);
        for (let k = 0; k < 4; k++) {
          const a = k * Math.PI / 2 + 0.4, cx = Math.cos(a), cy = Math.sin(a);
          this.wake.stamp(w.x + cx * reach * 0.45, w.y + cy * reach * 0.45, cx * 4, cy * 4, reach * 0.4, 1, 70, true);
        }
      }
    }
    const stat = this.staticClearings;
    stat.length = 0;
    if (!underground) {
      forFires(this.passFrame, (fx, fy, _fz, size, heat) => {
        stat.push({ x: fx, y: fy, r: (36 + heat * 24) * size, strength: Math.min(1, 0.88 * heat) });
      });
    }
    this.wake.toClearings(this.clearings, stat);
    if (this.fb.mist) this.fb.mist.clearings = this.clearings;
  }

  /** Catch each cave boss blow as it lands: a flash of its colour and a wave across the struck area. */
  private stepCaveBlows(): void {
    const s = this.sim;
    const live = new Map<number, CaveBossAttack>();
    for (const e of s.enemies) {
      if (!e.caveBoss) continue;
      const before = this.caveBlows.get(e.id);
      if (e.caveAttack) live.set(e.id, e.caveAttack);
      else if (before && e.hp > 0 && s.state === "play") {
        const [r, g, b] = rgb(e.caveBoss.color);
        this.flashes.add(before.x, before.y, s.surfaceZ(before.x, before.y) + 14, r / 255, g / 255, b / 255, 2.2, 26, 170);
        if (!s.calm) this.caveImpacts.push({ attack: before, color: e.caveBoss.color, start: s.animT });
      }
    }
    this.caveBlows = live;
    this.caveImpacts = this.caveImpacts.filter(i => s.animT - i.start >= 0 && s.animT - i.start < CAVE_IMPACT_TICKS);
  }

  /** Advance transient flashes and pop bursts for magic impacts or stoked campfires. */
  private stepFlashes(): void {
    const s = this.sim;
    const flashRes = this.flashTick.tick(s.t, s.worldVersion);
    if (flashRes.reset) {
      this.flashes.clear();
      this.prevMagic.clear();
      this.prevLit = s.fire.lit;
      this.prevFuel = s.fire.fuel;
      return;
    }
    const steps = flashRes.steps;
    if (steps > 0) this.flashes.step(steps);
    if (!s.calm && s.state === "play") {
      if ((s.fire.lit && !this.prevLit) || (s.fire.lit && s.fire.fuel > this.prevFuel + 4)) {
        this.flashes.add(s.fire.x, s.fire.y, this.pitBaseZ(s.fire.x, s.fire.y) + 12, 1, 0.72, 0.28, 1.3, 22, 145);
      }
      const nextMagic = new Map<number, { x: number; y: number; z: number }>();
      for (const p of s.projectiles) {
        if (p.cls === "magic") nextMagic.set(p.id, { x: p.x, y: p.y, z: p.z });
      }
      for (const [id, pos] of this.prevMagic) {
        if (!nextMagic.has(id)) {
          this.flashes.add(pos.x, pos.y, pos.z, 0.28, 0.95, 0.88, 1.25, 16, 105);
        }
      }
      this.prevMagic = nextMagic;
    } else {
      this.prevMagic.clear();
    }
    this.prevLit = s.fire.lit;
    this.prevFuel = s.fire.fuel;
  }

  private caveMapCache: { cave: object; water: Set<number>; glimpsedKey: string; glimpsed: Set<number> } | null = null;

}
