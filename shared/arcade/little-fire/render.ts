import { MAX_ECHO_MS, remainingEchoDelay, type AcousticProbe, type AcousticReflection } from "../pixel/acoustics";
import { drawCaveBurrow, drawCaveCascade, drawCaveGrowth } from "./cave-habitats";
import { CAVE_DRIP_LAND_TICK, caveDripCycle, nearbyCaveScenery } from "./cave-scenery";
import { drawCaveRuin, ruinMeshes } from "./cave-ruin-models";
import { drawCaveChest } from "./cave-chest-visual";
import { CharacterRigs } from "./character-rigs";
import type { CaveBossAttack } from "./cave-boss";
import { drawCaveBoss, drawCaveImpact, drawCaveTelegraph } from "./cave-boss-visual";
import { buildCaveBossRig } from "./cave-boss-models";
import { CAVE_TILE, caveCellKey, caveTileKey, CRYPT_FROM } from "./cave";
import { CAVE_STEP } from "./cave-relief";
import { CAVE_CHUNK, CaveChunkCache } from "./cave-chunks";
/**
 * A Little Fire — 3D renderer.
 *
 * Renders the low-poly faceted forest, sunken river with whitewater ripples,
 * arched plank bridges, split-rail fences, camp clearing with tent and fire pit,
 * scattered Wanderer NPC camps with their own little fires, distinct terrain
 * biomes (Gloomstone Cavern with crystals & arch, Amber Crags, Mossy Stone Ruins,
 * Peat Hollow), day-to-night lighting with warm multi-fire falloff, and particles.
 */

import { ADVANCE, textWidth, wrap } from "../pixel/font";
import { hudFrame, type HudRow, type PixelHud } from "../pixel/hud";
import { clamp } from "../pixel/kinds";
import { INK, PixelPainter, type PixelBackend } from "../pixel/painter";
import { arcadeFx, vignetteFor } from "../pixel/fx-settings";
import { PostFx } from "../pixel/post";
import { projectToScreen } from "../pixel/camera3d";
import { fireLightAtten, phaseGrade, rigSun, sunVisibility } from "../pixel/daycycle";
import { GroundDecals, castGroundShadow } from "../pixel/decals";
import { getFlora, speciesFor } from "../pixel/flora";
import { FxTicker } from "../pixel/scene3d";
import { LightFlashPool } from "../pixel/flashes";
import { FootprintTrail, type FootprintKind } from "../pixel/trails";
import { GroundFog, WakeField, type WakeClearing } from "../pixel/wake";
import { drawVoxelFlame } from "../pixel/voxels";
import { assemblyTicks, drawAssembly, splitMesh, type AsmPiece } from "../pixel/assemble";
import { bannerMesh, LowPoly } from "../pixel/lowpoly";
import { propMesh } from "../pixel/props";
import { ARMOR, WEAPONS } from "./equipment";
import { decorRadius } from "./decor";
import { BLADE_PIVOT, bladeSwing, BOULDER_FUSE, BOULDER_RADIUS, DART_FLIGHT, pointAlong, spikeRise, type CaveTrap } from "./cave-traps";
import { Debris, drawRig, hoverPose, HUMANOID_SLOTS, humanoidPose, QUAD_SLOTS, quadrupedPose, type RigKit, type RigPose, type ShatterStyle } from "../pixel/rig";
import { mulberry32 } from "../pixel/terrain";
import { WeatherFx, WorldFireflies, type WeatherLight, type WeatherType } from "../pixel/weather";
import { Framebuffer3D, ensureFB, makeCam3D, meshFromModel, raycastHeightfield, type Cam3D, type Mesh3D } from "../pixel/raster3d";
import { hash2, rgb } from "../pixel/terrain";
import { aoBilinear, BAKE_CELL, BAKE_N, BAKE_R, bakeGround, bakeIndex, type BakedGround } from "./ground";
import { easeSky, lookOf, skyTarget, type SkyState } from "./biomes";
import {
  buildBridgeMesh,
  buildFirePitMesh,
  buildTentMesh,
  getForestMeshes,
  getMountainRanges,
  HERO_SPECS,
  heroModel,
  LOG_MODEL,
  type FoeKind,
  type HeroClass,
} from "./models";
import { CYCLE_FRAMES, DUSK_FRAC, FOE_MASS, FIRE_MAX, NIGHT_FRAC, SPIT_SPLASH, STRIKE_REACH, TITAN_SLAM_RECOVER, TITAN_SLAM_WINDUP, WARD_EVERY, WORLD_R, bridgeBounds, type BridgeSpec, type Enemy, type LittleFireSim, type NpcUnlock, type WandererCamp, type WeatherKind } from "./sim";

/** Ground grid cell size in world units, inner 2× fine patch, and draw radius around the hero. */
const CELL = 20;
const FINE = 10;
const FINE_RX = 120;
const GROUND_RADIUS = 300;
const PROP_RADIUS = 325;
/** Set dressing is small: drawn only nearer than the trees (square test). */
const DECOR_RADIUS = 225;

export { fireLightAtten, phaseGrade, rigSun, sunVisibility, type RigSun } from "../pixel/daycycle";

/** Rig parts for heroes and foes (slice 21): torso is the root; legs hang from the hips. */
/** Shatter character per foe kind: rock slumps heavy and low, flesh tosses high, ember pieces scatter and burn out fast. */
const DEATH_STYLE: Record<FoeKind, ShatterStyle> = {
  titan: { spread: 0.75, up: 0.7, life: 1.4 },
  brute: { spread: 0.6, up: 0.55, life: 1.2 },
  stalker: { spread: 1.2, up: 1.3, life: 0.9 },
  bat: { spread: 1.5, up: 1.4, life: 0.7 },
  imp: { spread: 1.7, up: 1.1, life: 0.55 },
  spitter: { spread: 1.4, up: 1.5, life: 0.75 },
  crawler: { spread: 1.0, up: 0.7, life: 1.0 },
  shaman: { spread: 0.8, up: 1.7, life: 1.1 },
};

/** Where each foe was last drawn, so a kill can shatter the posed rig. */
interface LiveFoe { kind: FoeKind; cave: boolean; x: number; y: number; z: number; yaw: number; xf: ReturnType<typeof drawRig> }

/** How far a foe flattens when struck (lighter kinds give more). */
const HIT_SQUASH: Record<FoeKind, number> = {
  imp: 0.28, bat: 0.2, stalker: 0.22, spitter: 0.3, crawler: 0.18, shaman: 0.2, brute: 0.12, titan: 0.06,
};

/** Loot pop: height above the rest bob `age` ticks after a drop appears (three shrinking hops, then 0). */
export function dropHop(age: number): number {
  if (age < 0 || age >= 42) return 0;
  const hop = Math.floor(age / 14), u = (age % 14) / 14;
  return 14 * Math.pow(0.4, hop) * 4 * u * (1 - u);
}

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

/** Crown sway in world units at full gust for the day's weather (slice 16). Pure. */
export function treeWind(weather: WeatherKind): number {
  return weather === "squall" ? -3.2 : weather === "breeze" ? -2 : weather === "snow" ? -1.4 : -0.7;
}

/** Snow cover starts around here in the ground bake (`ground.ts` cover ramp 15..23). */
const SNOW_LINE = 19;

/** Weather type + intensity for the day's weather at the hero's zone and height. Pure. */
export function pickWeather(weather: WeatherKind, zone: string, height: number, daylight = 1): { type: WeatherType; intensity: number } {
  if (weather === "snow") return { type: "snow", intensity: 0.88 };
  if (weather === "squall") return height > SNOW_LINE ? { type: "snow", intensity: 0.8 } : { type: "rain", intensity: 0.9 };
  if (zone === "crags") return { type: "ash", intensity: weather === "breeze" ? 0.4 : 0.22 };
  if (weather === "clear" && daylight < 0.55 && (zone === "hollow" || zone === "woods")) return { type: "firefly", intensity: 0.45 };
  return { type: "none", intensity: 0 };
}

/** How long a cave boss's landed blow keeps rippling across the floor, animT ticks. */
const CAVE_IMPACT_TICKS = 24;
/**
 * The chest reveal's staging, relative to the chest: where the hero stands
 * (`heroBack` south of it), the camera eye and its target, the rig yaw that
 * faces the camera, and the held cube's height and colour.
 */
const CHEST_STAGE = {
  heroBack: 20, eyeBack: 150, eyeUp: 74, lookBack: 26, lookUp: 6, faceCamera: 0, cubeUp: 27, cube: [83, 216, 248], cubeTop: [205, 252, 255],
} as const;
/** Each cave route's light, shared by its wall lights and the cave map (see `CaveLamp`). */
const LAMP_FLAME = { amber: [255, 190, 96], violet: [214, 128, 255], blue: [168, 214, 255] } as const;
/** Cave map colours: each route matches its wall lights. */
const CAVE_MAP_COLORS = {
  floor: "#566078", ledge: "#7c87a3", pit: "#3a4054", water: "#2f7fc4", crypt: "#a39579",
  stair: "#e0a85a", tunnel: "#c27ae8", overpass: "#7fc4ff", deck: "#d8e8ff",
} as const;
const LAMP_LIGHT = {
  amber: { r: 1, g: 0.62, b: 0.3, intensity: 0.95 },
  violet: { r: 0.72, g: 0.36, b: 1, intensity: 0.9 },
  blue: { r: 0.5, g: 0.78, b: 1, intensity: 0.95 },
} as const;

export class LittleFireRenderer<Img = unknown, Frame = unknown> extends PixelPainter<Img, Frame> {
  private readonly sim: LittleFireSim;
  private fb: Framebuffer3D;
  private readonly post = new PostFx(4);
  private readonly weather = new WeatherFx(140, 7);
  private readonly fireflies = new WorldFireflies(28, 19);
  private prevWxCamX = 0;
  private prevWxCamY = 0;
  private prevWxCamZ = 0;
  private hasWxCam = false;
  private readonly flashes = new LightFlashPool(3);
  private readonly wake = new WakeField(20);
  private readonly fog = new GroundFog(28, 7);
  private readonly clearings: WakeClearing[] = [];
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
  private camZoom = 1;
  private cozyBlend = 0;
  private npcBlend = 0;
  private npcShot: {
    npc: WandererCamp;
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
  private readonly caveBossRigs = new Map<string, RigKit>();
  /** The cavern camera's eased floor level, and the cave it was last set in. */
  private caveCamLevel = 0;
  private caveCamRoom: object | null = null;
  /** Each cave boss's blow in flight last frame, to catch the moment it lands. */
  private caveBlows = new Map<number, CaveBossAttack>();
  /** Blows that just landed: the wave across the struck area, by animT. */
  private caveImpacts: { attack: CaveBossAttack; color: string; start: number }[] = [];
  private readonly caveChunks = new CaveChunkCache();
  private readonly debris = new Debris(48, mulberry32(21));
  private heroMove = 0;
  private lastWalk = 0;
  /** Foes drawn last frame (id → where and how), to shatter the ones that vanish at night. */
  private liveFoes = new Map<number, LiveFoe>();
  /** Tree id → its species mesh (slice 19), picked once from zone + river distance. */
  private readonly treeMesh = new Map<number, Mesh3D>();
  /** Ground wetness 0..1: soaks in through a squall, dries slowly after. */
  private wet = 0;
  private lastCam: Cam3D | null = null;
  private readonly heroMeshes = new Map<string, Mesh3D>();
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
  private gpuGrassBuf = new Float32Array(2048 * 6);
  private gpuGrassCount = 0;
  private gpuGrassKey = "";
  private gpuGrassVer = 0;
  /** Cached GPU static land terrain VBO records (rebuilt only when hero crosses a 20-unit cell or wetness/scorch changes). */
  private staticLandRecs: import("../pixel/raster3d").PortTri[] = [];
  private staticLandPool: import("../pixel/raster3d").PortTri[] = [];
  private staticWaterCells: { qx: number; qy: number; step: number; ry: number; hw: number; br: number; bg: number; bb: number }[] = [];
  private staticLandKey = "";
  private staticLandVer = 0;
  /** Eased sky state (lerps toward the hero's biome each frame). */
  private sky: SkyState | null = null;

  /** Ground height at the bake grid's vertices, filled lazily per world (NaN = not yet sampled). */
  private hgrid = new Float32Array((BAKE_N + 1) * (BAKE_N + 1)).fill(NaN);
  private hgridWorld = -1;

  /** `groundHeight` at a grid vertex (i, j), cached: the noise is the terrain pass's main cost. */
  private hv(i: number, j: number): number {
    const k = j * (BAKE_N + 1) + i;
    let h = this.hgrid[k];
    if (h !== h) h = this.hgrid[k] = this.sim.groundHeight(i * BAKE_CELL - BAKE_R, j * BAKE_CELL - BAKE_R);
    return h;
  }

  /**
   * Render-side ground height: exact (cached) at grid vertices, bilinear
   * between them, the sim's own function outside the baked square. Sim code
   * keeps calling `groundHeight` directly.
   */
  private heightAt(x: number, y: number): number {
    if (this.hgridWorld !== this.sim.worldVersion) {
      this.hgrid.fill(NaN);
      this.hgridWorld = this.sim.worldVersion;
    }
    const gx = (x + BAKE_R) / BAKE_CELL, gy = (y + BAKE_R) / BAKE_CELL;
    if (!(gx >= 0 && gy >= 0 && gx < BAKE_N && gy < BAKE_N)) return this.sim.groundHeight(x, y);
    const i = gx | 0, j = gy | 0, u = gx - i, v = gy - j;
    if (u === 0 && v === 0) return this.hv(i, j);
    const a = this.hv(i, j), b = this.hv(i + 1, j), c = this.hv(i, j + 1), d = this.hv(i + 1, j + 1);
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  }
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
        groundHeight: (x, y) => s.groundHeight(x, y),
        zoneAt: (x, y) => s.zoneAt(x, y),
        isDirtPath: (x, y) => s.isDirtPath(x, y),
        isWater: (x, y) => s.isWater(x, y),
        riverCenterY: (x) => s.riverCenterY(x),
        riverHalfWidth: (x) => s.riverHalfWidth(x),
        npcFires: s.npcs.map((n) => ({ x: n.fireX, y: n.fireY })),
        trees: s.trees.map((t) => ({ x: t.x, y: t.y, scale: t.scale })),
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
    this.sim = sim;
    this.fb = ensureFB(null, sim.W, sim.H, 48_000);
    this.fb.enableGlow(true);
    this.fb.dither = 1;
    sim.raycast = (sx, sy) => this.pickWorld(sx, sy);

    this.logMesh = meshFromModel(LOG_MODEL, 1.4, 1.4, true);
    this.pitUnlit = buildFirePitMesh(false);
    this.pitLit = buildFirePitMesh(true);
    this.torchMesh = buildTorchMesh();
    this.tentMesh = buildTentMesh("#d49b4b");
    this.bridgeMesh = buildBridgeMesh(16, 40, 10);
  }

  override resize(width: number, height: number, hud?: PixelHud): void {
    this.sim.resize(width, height, hud);
    super.resize(width, height);
    this.fb = ensureFB(this.fb, width, height, 48_000);
  }

  private getHeroMesh(cls: HeroClass, pose: 0 | 1 | 2): Mesh3D {
    const key = `${cls}:${pose}`;
    let m = this.heroMeshes.get(key);
    if (!m) {
      m = meshFromModel(heroModel(cls, pose), 1.35, 1.35, true);
      m.lod = undefined;
      this.heroMeshes.set(key, m);
    }
    return m;
  }

  /**
   * Detail focus for culling, lighting and weather: the title camp, the cozy
   * fire, the death focus when the run is over — otherwise the hero.
   */
  private detailFocus(): { x: number; y: number; z: number } {
    const s = this.sim;
    if (s.state === "title") return { x: 0, y: 8, z: 8 };
    if (this.npcShot && this.npcBlend > 0.05) return this.npcShot.target;
    if (this.cozyBlend > 0.05) return { x: s.fire.x, y: s.fire.y, z: this.heightAt(s.fire.x, s.fire.y) + 10 };
    if (s.state === "over" && s.overFocus === "fire") return { x: s.fire.x, y: s.fire.y, z: this.heightAt(s.fire.x, s.fire.y) + 10 };
    return { x: s.hero.x, y: s.hero.y, z: s.hero.z + 10 };
  }

  /** Elevated isometric-style 3D camera with double damping, subtle look-ahead & combat zoom (slice 34c). */
  private buildCam(alpha = 0): Cam3D {
    const s = this.sim;
    const isTitle = s.state === "title";
    const isOver = s.state === "over";
    const overFire = isOver && s.overFocus === "fire";
    const subDt = !isTitle && !s.calm ? alpha : 0;
    // Death cam tracks whatever ended the run: the fallen hero or the dead fire.
    const fx = overFire ? s.fire.x : s.hero.x;
    const fy = overFire ? s.fire.y : s.hero.y;
    const fz = overFire ? this.heightAt(s.fire.x, s.fire.y) : s.hero.z;
    let rx = isTitle ? 0 : fx + (overFire ? 0 : s.hero.vx * subDt);
    let ry = isTitle ? 8 : fy + (overFire ? 0 : s.hero.vy * subDt);
    const rz = isTitle ? 6 : fz + 8;

    let zt = 1;
    if (isOver) {
      // Death cam: push in for a true action shot of where the hero fell.
      zt = 1.3;
    } else if (!isTitle && !s.calm) {
      if (Math.abs(s.hero.vx) + Math.abs(s.hero.vy) > 0.15) {
        rx += Math.sin(s.hero.yaw) * 8;
        ry += Math.cos(s.hero.yaw) * 8;
      }
      let nearD2 = 140 * 140;
      let ex = 0, ey = 0, hasNear = false;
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
    }

    const camRes = this.camTick.tick(s.t, s.worldVersion);
    const cozyTargetBlend = s.cozyMode ? 1 : 0;
    const focusNpc = s.npcUnlock?.npc ?? s.npcTrade;
    const npcTargetBlend = focusNpc ? 1 : 0;
    if (camRes.reset || s.calm || isTitle) {
      this.camTick.reset(s.t, s.worldVersion);
      this.camFX = this.camSX = rx;
      this.camFY = this.camSY = ry;
      this.camFZ = this.camSZ = rz;
      this.camZoom = 1;
      this.cozyBlend = isTitle ? 0 : cozyTargetBlend;
      this.npcBlend = isTitle ? 0 : npcTargetBlend;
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
      }
    }

    const tx = this.camSX, ty = this.camSY, tz = this.camSZ;
    const shake = s.calm || s.cozyMode || focusNpc ? 0 : s.shake;
    const jx = Math.sin(s.t * 1.9) * shake * 1.5;
    const jz = Math.cos(s.t * 2.3) * shake * 1.1;

    const sway = isTitle ? Math.sin(s.t * 0.01) * 18 : 0;
    const eye = {
      x: tx + sway + jx,
      y: ty - (isTitle ? 178 : 192 / this.camZoom),
      z: tz + (isTitle ? 160 : 178 / this.camZoom) + jz,
    };
    const target = {
      x: tx,
      y: ty + 14,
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
      const distance = 96 + Math.max(0, Math.hypot(hx, hy) - 36) * 0.6;
      const ex = x + Math.cos(angle) * distance;
      const ey = y + Math.sin(angle) * distance;
      this.npcShot = {
        npc,
        eye: { x: ex, y: ey, z: Math.max(z + 40, this.heightAt(ex, ey) + 24) },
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

    const farPlane = this.cozyBlend > 0.05 ? 2200 : this.fb.gpuOnly ? 2000 : 2000;
    if (isOver) {
      // Slow cinematic orbit around whatever ended the run. Phase starts at
      // death (overAt) so the camera glides in without snapping: one full
      // turn every 12 seconds (60 ticks/sec).
      const orbit = ((s.t - s.overAt) * Math.PI * 2) / 720;
      const c = Math.cos(orbit), n = Math.sin(orbit);
      const ox = eye.x - target.x, oy = eye.y - target.y;
      eye.x = target.x + ox * c - oy * n;
      eye.y = target.y + ox * n + oy * c;
    }
    return makeCam3D(eye, target, this.fb.w, this.fb.h, 50, 8, farPlane);
  }

  /**
   * Check whether a foreground prop/tree/rock/tent sits in front of the camera sightline:
   * - "hide": physically colliding with the near-camera lens in Cozy Mode (prevents giant near-plane ribbons).
   * - "stipple": standing between the camera and focus point (dither-faded cleanly on CPU & GPU).
   */
  /**
   * Debug collision overlay (Backquote): bridge deck rects in blue with the
   * post-matched rail spans in pink, the river band, and blocker radii for the
   * tent, fires, NPCs, rocks, trees and set dressing — so rail seals and bridge
   * mouths can be verified against what is drawn.
   */
  private drawColliders(cam: Cam3D): void {
    const s = this.sim;
    if (!s.showColliders) return;
    const pt = (x: number, y: number, z: number) => this.toScreen2D(cam, x, y, z);
    const spot = (x: number, y: number, z: number, r: number, color: string) => {
      const p0 = pt(x, y, z);
      if (!p0) return;
      const p1 = pt(x + r, y, z);
      const pr = p1 ? Math.max(2, Math.hypot(p1.x - p0.x, p1.y - p0.y)) : 3;
      this.circle(p0.x, p0.y, pr, color, 0.85, true);
    };

    // River band edges.
    let pT: { x: number; y: number } | null = null;
    let pB: { x: number; y: number } | null = null;
    for (let wx = -260; wx <= 260; wx += 20) {
      const ry = s.riverCenterY(wx), hw = s.riverHalfWidth(wx);
      const z = this.heightAt(wx, ry) + 3;
      const a = pt(wx, ry - hw, z), b = pt(wx, ry + hw, z);
      if (a && pT) this.line(pT.x, pT.y, a.x, a.y, "#4a8a9e");
      if (b && pB) this.line(pB.x, pB.y, b.x, b.y, "#4a8a9e");
      pT = a;
      pB = b;
    }

    // Blue marks the open mouths, pink traces the swept rails along the arch.
    for (const b of s.bridges) {
      const c = Math.cos(b.yaw), sn = Math.sin(b.yaw);
      const { halfW, halfLen, railLen } = bridgeBounds(b);
      const point = (lx: number, ly: number) => {
        const x = b.x + lx * c - ly * sn, y = b.y + lx * sn + ly * c;
        return pt(x, y, s.surfaceZ(x, y) + 0.5);
      };
      for (const side of [-1, 1]) {
        const mouthL = point(-halfW, side * halfLen), mouthR = point(halfW, side * halfLen);
        if (mouthL && mouthR) this.line(mouthL.x, mouthL.y, mouthR.x, mouthR.y, "#8fb8ff");
        const x = side * halfW;
        let prev = point(x, -railLen);
        for (let step = 1; step <= 8; step++) {
          const next = point(x, railLen * (step / 4 - 1));
          if (prev && next) this.line(prev.x, prev.y, next.x, next.y, "#ff5e8a");
          prev = next;
        }
      }
    }

    const gz = (x: number, y: number) => this.heightAt(x, y) + 3;
    // Camp blockers.
    spot(s.tent.x, s.tent.y, gz(s.tent.x, s.tent.y), 20, "#ff9e44");
    spot(s.fire.x, s.fire.y, gz(s.fire.x, s.fire.y), 13, "#ffb347");
    for (const n of s.npcs) {
      spot(n.fireX, n.fireY, gz(n.fireX, n.fireY), 11, "#ff8a5c");
      spot(n.x, n.y, gz(n.x, n.y), 9, "#ff8a5c");
    }
    if (s.rimNomad) {
      const nm = s.rimNomad;
      spot(nm.fireX, nm.fireY, gz(nm.fireX, nm.fireY), 11, "#c88aff");
      spot(nm.x, nm.y, gz(nm.x, nm.y), 9, "#c88aff");
    }
    // Rocks mirror the sim's solid radii.
    for (const r of s.rocks) {
      if (r.kind === "flower") continue;
      if (Math.abs(r.x) > 700 && Math.abs(r.y) > 700) continue;
      const rad =
        r.kind === "cavern-arch" ? 24 * r.scale
        : r.kind === "crag" ? 14 * r.scale
        : r.kind === "ruin" ? (r.variant === 1 ? 13 : (r.variant === 4 ? 12 : 8.5) * r.scale)
        : r.kind === "crystal" ? 7.5 * r.scale
        : 9.5 * r.scale;
      spot(r.x, r.y, gz(r.x, r.y), rad, "#ff4d6d");
    }
    for (const d of s.decorBlockers) spot(d.x, d.y, gz(d.x, d.y), decorRadius(d), "#c8a24a");
    for (const entrance of s.caveEntrances) {
      if (Math.hypot(entrance.x - s.hero.x, entrance.y - s.hero.y) > 300) continue;
      for (const side of [-1, 1]) {
        const px = entrance.x + side * 22;
        spot(px, entrance.y, gz(px, entrance.y), 13, "#7fc4ff");
      }
      const z = gz(entrance.x, entrance.y + 12);
      const corners = [
        pt(entrance.x - 24, entrance.y + 2.5, z),
        pt(entrance.x + 24, entrance.y + 2.5, z),
        pt(entrance.x + 24, entrance.y + 22, z),
        pt(entrance.x - 24, entrance.y + 22, z),
      ];
      for (let i = 0; i < 4; i++) {
        const a = corners[i], b = corners[(i + 1) % 4];
        if (a && b) this.line(a.x, a.y, b.x, b.y, "#7fc4ff");
      }
    }
    // Tree trunks (brown = regrowing stump, still walkable).
    for (const tr of s.trees) {
      const p = pt(tr.x, tr.y, gz(tr.x, tr.y));
      if (p) this.px(p.x, p.y, tr.respawnTimer > 0 ? "#7a5230" : "#7cc46a", 2);
    }
    // Hero marker.
    const hp = pt(s.hero.x, s.hero.y, s.hero.z + 6);
    if (hp) this.circle(hp.x, hp.y, 3, "#ffffff");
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
    if (this.sim.state !== "play" && this.sim.state !== "over") return "none";
    const close = this.cozyBlend > 0.05 || this.npcBlend > 0.05;
    const dx = ox - cam.ex, dy = oy - cam.ey;
    const eyeDist = Math.hypot(dx, dy);
    if (close && eyeDist < oRad + 26 && ozTop > cam.ez - 30) return "hide";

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
  private sunExposure(wx: number, wy: number, wz: number): number {
    const L = this.fb.lights;
    if (!L) return 1;
    return sunVisibility(this.sim.groundHeight.bind(this.sim), L.sunDirX, L.sunDirY, L.sunDirZ, wx, wy, wz);
  }

  /** Baked ambient occlusion under a world point (canopy shade, creases). */
  private aoAt(wx: number, wy: number): number {
    return this.baked ? aoBilinear(this.baked, wx, wy) : 1;
  }

  /** Raycast from screen coordinates onto the terrain plane for tap-to-walk / tap-to-chop. */
  pickWorld(sx: number, sy: number): { x: number; y: number } | null {
    const cam = this.lastCam ?? this.buildCam();
    const hit = raycastHeightfield(cam, sx, sy, this.W, this.H, (x, y) => this.sim.surfaceZ(x, y), { start: 20, maxDist: 420, step: 10, refine: 4 });
    return hit && this.sim.cave ? { x: hit.x, y: hit.y } : hit ? { x: clamp(hit.x, -WORLD_R, WORLD_R), y: clamp(hit.y, -WORLD_R, WORLD_R) } : null;
  }

  private toScreen2D(cam: Cam3D, wx: number, wy: number, wz: number) {
    return projectToScreen(cam, this.fb.w, this.fb.h, this.W, this.H, wx, wy, wz);
  }

  /**
   * Build the forward light rig for this frame (slice 5): dim blue-ish
   * ambient + warm sun by day, moonlight by night, plus up to 8 point
   * lights — the main campfire, nearby NPC fires, nearby torches and the
   * hero's readability aura. Falloff matches the old `lightAt` curve so
   * the night pools keep their hot cores.
   */
  private updateRig(): void {
    const s = this.sim;
    const day = s.daylight;
    const f = s.cycleTick / CYCLE_FRAMES;
    const flicker = 1 + Math.sin(s.t * 0.22) * 0.04 + Math.sin(s.t * 0.53 + 1.3) * 0.03;
    const df = this.detailFocus();
    const cx = df.x;
    const cy = df.y;
    const pts: { x: number; y: number; z: number; r: number; g: number; b: number; intensity: number; range: number }[] = [];
    const fa = fireLightAtten(day);
    if (s.fire.lit && s.fire.fuel > 0) {
      pts.push({ x: s.fire.x, y: s.fire.y, z: this.heightAt(s.fire.x, s.fire.y) + 10, r: 1, g: 0.64, b: 0.27, intensity: 1.4 * flicker * fa.fire, range: s.fireLightRadius * fa.range });
    }
    if (fa.aura > 0.01) {
      pts.push({ x: s.hero.x, y: s.hero.y, z: s.hero.z + 12, r: 0.55, g: 0.75, b: 0.85, intensity: 0.5 * fa.aura, range: 75 });
    }
    if (s.rimNomad && (s.rimNomad.fireX - cx) ** 2 + (s.rimNomad.fireY - cy) ** 2 < 260 * 260) {
      const nm = s.rimNomad;
      pts.push({ x: nm.fireX, y: nm.fireY, z: nm.fireZ + 10, r: 0.92, g: 0.66, b: 1, intensity: 0.95 * flicker * fa.fire, range: nm.fireRadius * fa.range });
    }
    const nearNpcs = [...s.npcs].sort((a, b) => ((a.fireX - cx) ** 2 + (a.fireY - cy) ** 2 - ((b.fireX - cx) ** 2 + (b.fireY - cy) ** 2))).slice(0, 3);
    for (const n of nearNpcs) {
      const dim = n.level > 0 && n.stackFuel < 32 ? 0.68 : 1;
      pts.push({ x: n.fireX, y: n.fireY, z: n.fireZ + 10, r: 1, g: 0.64, b: 0.27, intensity: 1.0 * dim * flicker * fa.fire, range: n.fireRadius * fa.range });
    }
    const nearTorches = [...s.torches].sort((a, b) => ((a.x - cx) ** 2 + (a.y - cy) ** 2 - ((b.x - cx) ** 2 + (b.y - cy) ** 2))).slice(0, 2);
    for (const tc of nearTorches) {
      pts.push({ x: tc.x, y: tc.y, z: tc.z + 10, r: 1, g: 0.64, b: 0.27, intensity: 0.85 * flicker * fa.fire, range: 90 * fa.range });
    }
    if (s.edgeEvent && !s.edgeEvent.claimed && (s.edgeEvent.x - cx) ** 2 + (s.edgeEvent.y - cy) ** 2 < 240 * 240) {
      const [er, eg, eb] = rgb(s.edgeEvent.accent);
      pts.push({ x: s.edgeEvent.x, y: s.edgeEvent.y, z: s.edgeEvent.z + 14, r: er / 255, g: eg / 255, b: eb / 255, intensity: 0.95 * flicker, range: 135 });
    }
    // Nearest crystal cluster throws a dim teal pool, so the glow reads as emitted light.
    const propR2 = PROP_RADIUS * PROP_RADIUS;
    let bestC: { x: number; y: number; z: number; d2: number } | null = null;
    for (const r of s.rocks) {
      if (r.kind !== "crystal") continue;
      const dx = r.x - cx, dy = r.y - cy, d2 = dx * dx + dy * dy;
      if (d2 > propR2) continue;
      if (!bestC || d2 < bestC.d2) bestC = { x: r.x, y: r.y, z: r.z + 12, d2 };
    }
    if (bestC) pts.push({ x: bestC.x, y: bestC.y, z: bestC.z, r: 0.35, g: 0.9, b: 0.8, intensity: 0.55 * fa.crystal, range: 130 });
    this.flashes.appendTo(pts, 8);
    // Stark range: full ambient by day, crushed floor at night so the dark
    // between fires goes near-black while cores stay hot. The hero's biome
    // tints the light (cool cavern, warm crags).
    const ambK = 0.42 + 0.13 * day;
    const sun = rigSun(day, f);
    const lt = lookOf(s.zoneAt(cx, cy));
    // Ambient picks up a warm kiss at dusk, peaking mid-transition.
    const duskK = clamp(1 - Math.abs(day - 0.5) / 0.35, 0, 1);
    const ambR = ((0.11 + day * 0.89) * ambK + 0.07 * duskK) * lt.ambTint[0];
    const ambG = ((0.13 + day * 0.87) * ambK + 0.02 * duskK) * lt.ambTint[1];
    const ambB = ((0.22 + day * 0.78) * ambK - 0.04 * duskK) * lt.ambTint[2];
    const fdx = -sun.dirX * 0.8, fdy = 0.55, fdz = 0.35;
    const fl = Math.hypot(fdx, fdy, fdz) || 1;
    const fillK = 0.05 + 0.04 * day;
    this.fb.setLights({
      ambientR: ambR,
      ambientG: ambG,
      ambientB: ambB,
      groundR: ambR * 0.56 + 0.03 * duskK,
      groundG: ambG * 0.5,
      groundB: ambB * 0.42,
      sunDirX: sun.dirX,
      sunDirY: sun.dirY,
      sunDirZ: sun.dirZ,
      sunR: sun.r * lt.sunTint[0],
      sunG: sun.g * lt.sunTint[1],
      sunB: sun.b * lt.sunTint[2],
      fillDirX: fdx / fl,
      fillDirY: fdy / fl,
      fillDirZ: fdz / fl,
      fillR: fillK * 0.72 * lt.ambTint[0],
      fillG: fillK * 0.84 * lt.ambTint[1],
      fillB: fillK * 1.05 * lt.ambTint[2],
      points: pts.slice(0, this.fb.gpuOnly ? 16 : 8),
    });
  }

  private drawTerrainAndRiver(cam: Cam3D): void {
    const s = this.sim;
    const fb = this.fb;
    const cozy = this.cozyBlend > 0.05;
    const df = this.detailFocus();
    const cx = df.x;
    const cy = df.y;
    const groundR = cozy ? (fb.gpuOnly ? 860 : 700) : (fb.gpuOnly ? 560 : GROUND_RADIUS);
    const fineRx = fb.gpuOnly ? 260 : FINE_RX;
    const fineYBack = cozy ? (fb.gpuOnly ? 260 : 140) : (fb.gpuOnly ? 160 : 80);
    const fineYFwd = cozy ? (fb.gpuOnly ? 260 : 160) : (fb.gpuOnly ? 320 : 160);
    const fineWaterR2 = fb.gpuOnly ? 220 * 220 : 95 * 95;

    const x0 = Math.floor((cx - groundR) / CELL) * CELL;
    const x1 = Math.ceil((cx + groundR) / CELL) * CELL;
    const y0 = Math.floor((cy - groundR + 20) / CELL) * CELL;
    const y1 = Math.ceil((cy + groundR + 40) / CELL) * CELL;
    const fx0 = Math.floor((cx - fineRx) / CELL) * CELL;
    const fx1 = Math.ceil((cx + fineRx) / CELL) * CELL;
    const fy0 = Math.floor((cy - fineYBack) / CELL) * CELL;
    const fy1 = Math.ceil((cy + fineYFwd) / CELL) * CELL;
    const baked = this.ground();
    const maxR2 = (groundR + CELL) * (groundR + CELL);
    const L = this.cellLit;
    const SL = this.sharedCellLit;
    const hasLights = fb.lights !== null;
    const wetK = 1 - 0.22 * this.wet;
    const scorches = s.scorches;
    const horSky = this.sky ? this.sky.hor : [149, 171, 122];
    const hSkyR = horSky[0], hSkyG = horSky[1], hSkyB = horSky[2];
    const wt = s.calm ? 0 : s.t * 0.08;
    const bakeData = baked.data, bakeCorner = baked.corner, bakePuddles = baked.puddles;
    const salt = (s.seed >>> 0) % 9973;
    const snowCov = s.snowCover;
    const heats: { x: number; y: number; r: number; r2: number }[] = [];
    if (snowCov > 0.01) {
      const mainR = s.fireMeltRadius;
      if (mainR > 0) heats.push({ x: s.fire.x, y: s.fire.y, r: mainR, r2: mainR * mainR });
      for (const n of s.npcs) {
        const nr = n.level > 0 && n.stackFuel < 32 ? 34 : 46;
        heats.push({ x: n.fireX, y: n.fireY, r: nr, r2: nr * nr });
      }
      if (s.rimNomad) heats.push({ x: s.rimNomad.fireX, y: s.rimNomad.fireY, r: 42, r2: 42 * 42 });
      for (const tc of s.torches) heats.push({ x: tc.x, y: tc.y, r: 28, r2: 28 * 28 });
    }
    const cellCol = { r: 75, g: 93, b: 59, ao: 1, snow: 0 };
    const sampleCell = (mx: number, my: number, bi: number, z00: number, z10: number, z01: number, z11: number, step: number): void => {
      if (bi >= 0) {
        const o = bi * 4;
        cellCol.r = bakeData[o];
        cellCol.g = bakeData[o + 1];
        cellCol.b = bakeData[o + 2];
        cellCol.ao = bakeData[o + 3];
      } else {
        // Outside ±BAKE_R: clamp to the exact rim cell (eliminating the stark green seam) and
        // blend seamlessly into faceted alpine snow & mountain rock as the outer peaks rise.
        const cmx = clamp(mx, -BAKE_R + 1, BAKE_R - 1);
        const cmy = clamp(my, -BAKE_R + 1, BAKE_R - 1);
        const cbi = bakeIndex(cmx, cmy);
        let br = 204, bg = 213, bb = 204, ao = 1;
        if (cbi >= 0) {
          const o = cbi * 4;
          br = bakeData[o]; bg = bakeData[o + 1]; bb = bakeData[o + 2]; ao = bakeData[o + 3];
        }
        const zMean = (z00 + z10 + z01 + z11) * 0.25;
        const slope = (Math.abs(z10 - z00) + Math.abs(z01 - z00)) / (2 * step);
        const outU = clamp((Math.max(Math.abs(mx), Math.abs(my)) - BAKE_R) / 180, 0, 1);
        const snowK = clamp((zMean - 14) / 12, 0, 1);
        const rockK = clamp((slope - 0.28) / 0.35, 0, 0.85);
        // Target alpine palette: cool mountain snow on ridges, weathered slate on steep canyon walls
        let tr = 124 + (214 - 124) * snowK;
        let tg = 132 + (222 - 132) * snowK;
        let tb = 128 + (228 - 128) * snowK;
        tr = tr + (98 - tr) * rockK;
        tg = tg + (104 - tg) * rockK;
        tb = tb + (112 - tb) * rockK;
        const grain = 0.94 + hash2(Math.floor(mx / BAKE_CELL), Math.floor(my / BAKE_CELL), 17 + salt) * 0.12;
        cellCol.r = br + (tr * grain - br) * outU;
        cellCol.g = bg + (tg * grain - bg) * outU;
        cellCol.b = bb + (tb * grain - bb) * outU;
        cellCol.ao = ao + (1 - ao) * outU;
      }

      cellCol.snow = 0;
      if (snowCov > 0.01) {
        const hCell = hash2(Math.floor(mx / BAKE_CELL), Math.floor(my / BAKE_CELL), 53 + salt);
        let melt = 0;
        for (let hi = 0; hi < heats.length; hi++) {
          const h = heats[hi];
          const hx = mx - h.x, hy = my - h.y;
          const d2 = hx * hx + hy * hy;
          const rr = h.r + (hCell - 0.5) * 8;
          if (d2 < rr * rr) {
            const d = Math.sqrt(d2);
            const m = clamp((rr - d) / (rr * 0.45), 0, 1);
            if (m > melt) melt = m;
          }
        }
        const localSnow = clamp(snowCov * (1 - melt) * (0.86 + 0.24 * hCell), 0, 1);
        cellCol.snow = localSnow;
        // Warm damp earth halo right along the melt edge around fires & torches
        if (melt > 0.1 && melt < 0.92) {
          const damp = 1 - 0.16 * melt * (1 - melt) * 4 * snowCov;
          cellCol.r *= damp;
          cellCol.g *= damp;
          cellCol.b *= damp;
        }
        if (localSnow > 0.01) {
          const sg = 0.95 + hCell * 0.08;
          cellCol.r += (220 * sg - cellCol.r) * localSnow;
          cellCol.g += (229 * sg - cellCol.g) * localSnow;
          cellCol.b += (238 * sg - cellCol.b) * localSnow;
        }
      }
    };

    const drawWaterCell = (
      qx: number, qy: number, step: number, ry: number, hw: number,
      br: number, bg: number, bb: number,
    ): void => {
      const wz = -1.5;
      const cmx = qx + step * 0.5, cmy = qy + step * 0.5;
      if (!fb.gpuOnly && hasLights) {
        const rnx = Math.sin(wt + cmx * 0.055 + cmy * 0.03) * 0.13 + Math.cos(wt * 1.4 - cmx * 0.09 + cmy * 0.07) * 0.07;
        const rny = Math.cos(wt * 0.9 + cmy * 0.06 - cmx * 0.035) * 0.13 + Math.sin(wt * 1.3 + cmx * 0.08 + cmy * 0.05) * 0.06;
        const rnz = 1 - 0.5 * (rnx * rnx + rny * rny);
        fb.litAt(cam, rnx, rny, rnz, cmx, cmy, wz, L, 8, 1.15, 10);
      } else { L.lr = 1; L.lg = 1; L.lb = 1; L.sr = L.sg = L.sb = 0; }
      const vdx = cam.ex - cmx, vdy = cam.ey - cmy, vdz = cam.ez - wz;
      const vz = clamp(vdz / (Math.sqrt(vdx * vdx + vdy * vdy + vdz * vdz) || 1), 0, 1);
      const fres = 1 - vz;
      const fkBase = 0.08 + 0.34 * fres * fres;
      const fkFoam = fkBase * 0.2;
      const fR0 = br + (255 - br) * 0.78, fG0 = bg + (255 - bg) * 0.78, fB0 = bb + (255 - bb) * 0.78;
      const foamR = Math.round(fR0 + (hSkyR - fR0) * fkFoam);
      const foamG = Math.round(fG0 + (hSkyG - fG0) * fkFoam);
      const foamB = Math.round(fB0 + (hSkyB - fB0) * fkFoam);
      const watR = Math.round(br + (hSkyR - br) * fkBase);
      const watG = Math.round(bg + (hSkyG - bg) * fkBase);
      const watB = Math.round(bb + (hSkyB - bb) * fkBase);
      const fineWater = step === FINE && (cmx - cx) ** 2 + (cmy - cy) ** 2 < fineWaterR2;
      if (!fineWater) {
        const wave = Math.sin(s.t * 0.08 + cmx * 0.05 + cmy * 0.08);
        const foam = Math.abs(Math.abs(cmy - ry) - hw * 0.45) < 4.5 || wave > 0.72;
        const r = foam ? foamR : watR, g = foam ? foamG : watG, b = foam ? foamB : watB;
        fb.drawTri(cam, qx, qy, wz, qx + step, qy, wz, qx + step, qy + step, wz, r, g, b, false, L, 0, 1.15, 14);
        fb.drawTri(cam, qx, qy, wz, qx + step, qy + step, wz, qx, qy + step, wz, (r * 0.94) | 0, (g * 0.96) | 0, b, false, L, 0, 1.15, 14);
        return;
      }
      const sub = step * 0.5;
      for (let sy = 0; sy < 2; sy++) {
        const y = qy + sy * sub, smy = y + sub * 0.5;
        const edgeFoam = Math.abs(Math.abs(smy - ry) - hw * 0.8) < 2.6;
        for (let sx = 0; sx < 2; sx++) {
          const x = qx + sx * sub, smx = x + sub * 0.5;
          const wave = Math.sin(wt * 1.15 + smx * 0.11 + smy * 0.14);
          let r: number, g: number, b: number;
          if (edgeFoam || wave > 0.72) {
            r = foamR; g = foamG; b = foamB;
          } else {
            const sh = (wave * 7) | 0;
            r = clamp(watR + (sh >> 1), 0, 255);
            g = clamp(watG + sh, 0, 255);
            b = clamp(watB + sh, 0, 255);
          }
          fb.drawTri(cam, x, y, wz, x + sub, y, wz, x + sub, y + sub, wz, r, g, b, false, L, 0, 1.15, 14);
          fb.drawTri(cam, x, y, wz, x + sub, y + sub, wz, x, y + sub, wz, (r * 0.94) | 0, (g * 0.96) | 0, b, false, L, 0, 1.15, 14);
        }
      }
    };

    // On GPU, keep all land & riverbank skirt triangles resident in a static VBO (`fb.gpuStatic`)
    // rebuilt only when the hero crosses a 20-unit cell boundary, wetness shifts, or a scorch appears.
    if (fb.gpuOnly) {
      const cellX = Math.floor(cx / CELL);
      const cellY = Math.floor(cy / CELL);
      const wetStep = Math.round(this.wet * 10);
      const snowStep = Math.round(snowCov * 12);
      const meltStep = snowCov > 0.01 ? `${Math.round(s.fireMeltRadius / 6)}:${s.torches.length}` : "0";
      const scSig = scorches.length > 0 ? `${scorches.length}:${Math.round(scorches[0].x)}:${ scorches[0].ttl >> 5}` : "0";
      const lKey = `${s.worldVersion}:${cellX}:${cellY}:${groundR}:${wetStep}:${snowStep}:${meltStep}:${scSig}`;
      if (lKey !== this.staticLandKey) {
        this.staticLandKey = lKey;
        this.staticLandVer++;
        const recs = this.staticLandRecs;
        const pool = this.staticLandPool;
        const waterCells = this.staticWaterCells;
        recs.length = 0;
        waterCells.length = 0;

        const pushLandTri = (
          ax: number, ay: number, az: number,
          bx: number, by: number, bz: number,
          tx: number, ty: number, tz: number,
          r: number, g: number, b: number,
          spec: number, shin: number,
        ): void => {
          const idx = recs.length;
          let t = pool[idx];
          if (!t) {
            t = {
              ax, ay, az, bx, by, bz, cx: tx, cy: ty, cz: tz,
              r, g, b, lights: fb.lights, pre: null,
              emit: 0, spec, shin, sunMul: 1, maxPoints: 16,
              mist: 0, mistR: 0, mistG: 0, mistB: 0, stipple: false,
            };
            pool[idx] = t;
          } else {
            t.ax = ax; t.ay = ay; t.az = az;
            t.bx = bx; t.by = by; t.bz = bz;
            t.cx = tx; t.cy = ty; t.cz = tz;
            t.r = r; t.g = g; t.b = b;
            t.lights = fb.lights;
            t.spec = spec; t.shin = shin;
          }
          recs.push(t);
        };

        const buildStaticQuad = (
          qx: number, qy: number, step: number,
          z00: number, z10: number, z01: number, z11: number,
          ry: number, hw: number, stitchMask: number,
        ): void => {
          const mx = qx + step * 0.5, my = qy + step * 0.5;
          const rd = Math.abs(my - ry);
          const bi = bakeIndex(mx, my);
          sampleCell(mx, my, bi, z00, z10, z01, z11, step);
          const br = cellCol.r, bg = cellCol.g, bb = cellCol.b, ao = cellCol.ao;
          if (rd < hw) {
            waterCells.push({
              qx, qy, step, ry, hw,
              br: bi < 0 ? 74 : br, bg: bi < 0 ? 138 : bg, bb: bi < 0 ? 158 : bb,
            });
            const wz = -1.5;
            const x2 = qx + step, y2 = qy + step;
            if (z01 > wz + 0.25 || z11 > wz + 0.25) {
              const za = Math.max(wz, z01), zb = Math.max(wz, z11);
              pushLandTri(qx, y2, wz, x2, y2, wz, x2, y2, zb, 70, 66, 52, 0.2, 10);
              pushLandTri(qx, y2, wz, x2, y2, zb, qx, y2, za, 70, 66, 52, 0.2, 10);
            }
            if (z10 > wz + 0.25 || z11 > wz + 0.25) {
              const za = Math.max(wz, z10), zb = Math.max(wz, z11);
              pushLandTri(x2, qy, wz, x2, y2, wz, x2, y2, zb, 66, 62, 48, 0.2, 10);
              pushLandTri(x2, qy, wz, x2, y2, zb, x2, qy, za, 66, 62, 48, 0.2, 10);
            }
            if (z00 > wz + 0.25 || z01 > wz + 0.25) {
              const za = Math.max(wz, z00), zb = Math.max(wz, z01);
              pushLandTri(qx, qy, wz, qx, y2, wz, qx, y2, zb, 66, 62, 48, 0.2, 10);
              pushLandTri(qx, qy, wz, qx, y2, zb, qx, qy, za, 66, 62, 48, 0.2, 10);
            }
            if (z00 > wz + 0.25 || z10 > wz + 0.25) {
              const za = Math.max(wz, z00), zb = Math.max(wz, z10);
              pushLandTri(qx, qy, wz, x2, qy, wz, x2, qy, zb, 64, 60, 46, 0.2, 10);
              pushLandTri(qx, qy, wz, x2, qy, zb, qx, qy, za, 64, 60, 46, 0.2, 10);
            }
            return;
          }
          let sc = 1;
          for (let i = 0; i < scorches.length; i++) {
            const dz = scorches[i];
            const sx = mx - dz.x, sy = my - dz.y, ds2 = sx * sx + sy * sy;
            if (ds2 < dz.r * dz.r) {
              const u = 1 - Math.sqrt(ds2) / dz.r;
              sc *= 1 - 0.62 * u * Math.min(1, dz.ttl / 300);
            }
          }
          let aoA = ao, aoB = ao;
          if (bi >= 0) {
            const m = BAKE_N + 1;
            const cx0 = Math.round((qx + BAKE_R) / BAKE_CELL), cy0 = Math.round((qy + BAKE_R) / BAKE_CELL);
            const span = Math.max(1, Math.round(step / BAKE_CELL));
            if (cx0 >= 0 && cy0 >= 0 && cx0 + span <= BAKE_N && cy0 + span <= BAKE_N) {
              const c00 = bakeCorner[cy0 * m + cx0], c10 = bakeCorner[cy0 * m + cx0 + span];
              const c01 = bakeCorner[(cy0 + span) * m + cx0], c11 = bakeCorner[(cy0 + span) * m + cx0 + span];
              aoA = (c00 + c10 + c11) / 3;
              aoB = (c00 + c11 + c01) / 3;
            }
          }
          const puddle = bi >= 0 && this.wet > 0.12 ? (bakePuddles[bi] / 255) * this.wet : 0;
          const wk = sc * wetK * (1 - 0.16 * puddle);
          const vA = aoA * wk, vB = aoB * wk * 0.95;
          let rA = clamp(Math.round(br * vA), 0, 255), gA = clamp(Math.round(bg * vA), 0, 255), bA = clamp(Math.round(bb * vA), 0, 255);
          let rB = clamp(Math.round(br * vB), 0, 255), gB = clamp(Math.round(bg * vB), 0, 255), bB = clamp(Math.round(bb * vB), 0, 255);
          if (puddle > 0) {
            const pk = 0.22 * puddle;
            rA = Math.round(rA + (hSkyR - rA) * pk); gA = Math.round(gA + (hSkyG - gA) * pk); bA = Math.round(bA + (hSkyB - bA) * pk);
            rB = Math.round(rB + (hSkyR - rB) * pk); gB = Math.round(gB + (hSkyG - gB) * pk); bB = Math.round(bB + (hSkyB - bB) * pk);
          }
          const landSpec = 0.35 * this.wet + 0.65 * puddle + 0.28 * cellCol.snow;
          const landShin = puddle > 0 ? 14 : 10;
          if (stitchMask === 0) {
            pushLandTri(qx, qy, z00, qx + step, qy, z10, qx + step, qy + step, z11, rA, gA, bA, landSpec, landShin);
            pushLandTri(qx, qy, z00, qx + step, qy + step, z11, qx, qy + step, z01, rB, gB, bB, landSpec, landShin);
          } else {
            const zc = this.heightAt(mx, my);
            const x2 = qx + step, y2 = qy + step;
            if (stitchMask & 1) {
              const zm = this.heightAt(mx, qy);
              pushLandTri(mx, my, zc, qx, qy, z00, mx, qy, zm, rA, gA, bA, landSpec, landShin);
              pushLandTri(mx, my, zc, mx, qy, zm, x2, qy, z10, rA, gA, bA, landSpec, landShin);
            } else pushLandTri(mx, my, zc, qx, qy, z00, x2, qy, z10, rA, gA, bA, landSpec, landShin);
            if (stitchMask & 2) {
              const zm = this.heightAt(x2, my);
              pushLandTri(mx, my, zc, x2, qy, z10, x2, my, zm, rA, gA, bA, landSpec, landShin);
              pushLandTri(mx, my, zc, x2, my, zm, x2, y2, z11, rB, gB, bB, landSpec, landShin);
            } else pushLandTri(mx, my, zc, x2, qy, z10, x2, y2, z11, rA, gA, bA, landSpec, landShin);
            if (stitchMask & 4) {
              const zm = this.heightAt(mx, y2);
              pushLandTri(mx, my, zc, x2, y2, z11, mx, y2, zm, rB, gB, bB, landSpec, landShin);
              pushLandTri(mx, my, zc, mx, y2, zm, qx, y2, z01, rB, gB, bB, landSpec, landShin);
            } else pushLandTri(mx, my, zc, x2, y2, z11, qx, y2, z01, rB, gB, bB, landSpec, landShin);
            if (stitchMask & 8) {
              const zm = this.heightAt(qx, my);
              pushLandTri(mx, my, zc, qx, y2, z01, qx, my, zm, rB, gB, bB, landSpec, landShin);
              pushLandTri(mx, my, zc, qx, my, zm, qx, qy, z00, rA, gA, bA, landSpec, landShin);
            } else pushLandTri(mx, my, zc, qx, y2, z01, qx, qy, z00, rB, gB, bB, landSpec, landShin);
          }
        };

        for (let x = x0; x < x1; x += CELL) {
          const mx = x + CELL * 0.5;
          const dx = mx - cx, dx2 = dx * dx;
          const inFineX = x >= fx0 && x < fx1;
          const ryM = s.riverCenterY(mx), hwM = s.riverHalfWidth(mx);
          const ryL = inFineX ? s.riverCenterY(x + FINE * 0.5) : ryM;
          const hwL = inFineX ? s.riverHalfWidth(x + FINE * 0.5) : hwM;
          const ryR = inFineX ? s.riverCenterY(x + FINE * 1.5) : ryM;
          const hwR = inFineX ? s.riverHalfWidth(x + FINE * 1.5) : hwM;
          for (let y = y0; y < y1; y += CELL) {
            const my = y + CELL * 0.5;
            const dy = my - cy;
            if (dx2 + dy * dy > maxR2) continue;
            const inFineY = y >= fy0 && y < fy1;
            if (inFineX && inFineY) {
              const z00 = this.heightAt(x, y), z10 = this.heightAt(x + FINE, y), z20 = this.heightAt(x + CELL, y);
              const z01 = this.heightAt(x, y + FINE), z11 = this.heightAt(mx, my), z21 = this.heightAt(x + CELL, y + FINE);
              const z02 = this.heightAt(x, y + CELL), z12 = this.heightAt(x + FINE, y + CELL), z22 = this.heightAt(x + CELL, y + CELL);
              buildStaticQuad(x, y, FINE, z00, z10, z01, z11, ryL, hwL, 0);
              buildStaticQuad(x + FINE, y, FINE, z10, z20, z11, z21, ryR, hwR, 0);
              buildStaticQuad(x, y + FINE, FINE, z01, z11, z02, z12, ryL, hwL, 0);
              buildStaticQuad(x + FINE, y + FINE, FINE, z11, z21, z12, z22, ryR, hwR, 0);
            } else {
              let mask = 0;
              if (inFineX) {
                if (y + CELL === fy0) mask |= 4;
                else if (y === fy1) mask |= 1;
              }
              if (inFineY) {
                if (x + CELL === fx0) mask |= 2;
                else if (x === fx1) mask |= 8;
              }
              const z00 = this.heightAt(x, y), z20 = this.heightAt(x + CELL, y);
              const z02 = this.heightAt(x, y + CELL), z22 = this.heightAt(x + CELL, y + CELL);
              buildStaticQuad(x, y, CELL, z00, z20, z02, z22, ryM, hwM, mask);
            }
          }
        }
      }
      // Keep static land rig pointer current for the active frame's light rig.
      const recs = this.staticLandRecs;
      for (let i = 0; i < recs.length; i++) recs[i].lights = fb.lights;
      fb.gpuStatic = { key: "lf-land", version: this.staticLandVer, records: recs };
      // Stream only the animated river water cells each frame.
      const waterCells = this.staticWaterCells;
      for (let i = 0; i < waterCells.length; i++) {
        const w = waterCells[i];
        drawWaterCell(w.qx, w.qy, w.step, w.ry, w.hw, w.br, w.bg, w.bb);
      }
      return;
    }

    const drawQuad = (
      qx: number, qy: number, step: number,
      z00: number, z10: number, z01: number, z11: number,
      ry: number, hw: number, stitchMask: number, sharedLit: typeof L | null,
      i00 = -1, i10 = 0, i01 = 0, i11 = 0,
    ): void => {
      const mx = qx + step * 0.5, my = qy + step * 0.5;
      const rd = Math.abs(my - ry);
      const bi = bakeIndex(mx, my);
      sampleCell(mx, my, bi, z00, z10, z01, z11, step);
      const br = cellCol.r, bg = cellCol.g, bb = cellCol.b, ao = cellCol.ao;

      if (rd < hw) {
        drawWaterCell(qx, qy, step, ry, hw, bi < 0 ? 74 : br, bi < 0 ? 138 : bg, bi < 0 ? 158 : bb);
        // Seal riverbank vertical seams on GPU: where a water cell meets a higher
        // north/east/west bank quad, drop a wet earthen bank skirt down to water level.
        if (fb.gpuOnly) {
          const wz = -1.5;
          const x2 = qx + step, y2 = qy + step;
          if (z01 > wz + 0.25 || z11 > wz + 0.25) {
            const za = Math.max(wz, z01), zb = Math.max(wz, z11);
            fb.drawTri(cam, qx, y2, wz, x2, y2, wz, x2, y2, zb, 70, 66, 52, true, L);
            fb.drawTri(cam, qx, y2, wz, x2, y2, zb, qx, y2, za, 70, 66, 52, true, L);
          }
          if (z10 > wz + 0.25 || z11 > wz + 0.25) {
            const za = Math.max(wz, z10), zb = Math.max(wz, z11);
            fb.drawTri(cam, x2, qy, wz, x2, y2, wz, x2, y2, zb, 66, 62, 48, true, L);
            fb.drawTri(cam, x2, qy, wz, x2, y2, zb, x2, qy, za, 66, 62, 48, true, L);
          }
          if (z00 > wz + 0.25 || z01 > wz + 0.25) {
            const za = Math.max(wz, z00), zb = Math.max(wz, z01);
            fb.drawTri(cam, qx, qy, wz, qx, y2, wz, qx, y2, zb, 66, 62, 48, true, L);
            fb.drawTri(cam, qx, qy, wz, qx, y2, zb, qx, qy, za, 66, 62, 48, true, L);
          }
          if (z00 > wz + 0.25 || z10 > wz + 0.25) {
            const za = Math.max(wz, z00), zb = Math.max(wz, z10);
            fb.drawTri(cam, qx, qy, wz, x2, qy, wz, x2, qy, zb, 64, 60, 46, true, L);
            fb.drawTri(cam, qx, qy, wz, x2, qy, zb, qx, qy, za, 64, 60, 46, true, L);
          }
        }
        return;
      }

      let sc = 1;
      for (let i = 0; i < scorches.length; i++) {
        const dz = scorches[i];
        const sx = mx - dz.x, sy = my - dz.y, ds2 = sx * sx + sy * sy;
        if (ds2 < dz.r * dz.r) {
          const u = 1 - Math.sqrt(ds2) / dz.r;
          sc *= 1 - 0.62 * u * Math.min(1, dz.ttl / 300);
        }
      }
      let aoA = ao, aoB = ao;
      if (bi >= 0) {
        const m = BAKE_N + 1;
        const cx0 = Math.round((qx + BAKE_R) / BAKE_CELL), cy0 = Math.round((qy + BAKE_R) / BAKE_CELL);
        const span = Math.max(1, Math.round(step / BAKE_CELL));
        if (cx0 >= 0 && cy0 >= 0 && cx0 + span <= BAKE_N && cy0 + span <= BAKE_N) {
          const c00 = bakeCorner[cy0 * m + cx0], c10 = bakeCorner[cy0 * m + cx0 + span];
          const c01 = bakeCorner[(cy0 + span) * m + cx0], c11 = bakeCorner[(cy0 + span) * m + cx0 + span];
          aoA = (c00 + c10 + c11) / 3;
          aoB = (c00 + c11 + c01) / 3;
        }
      }
      const puddle = bi >= 0 && this.wet > 0.12 ? (bakePuddles[bi] / 255) * this.wet : 0;
      const wk = sc * wetK * (1 - 0.16 * puddle);
      const vA = aoA * wk, vB = aoB * wk * 0.95;
      let rA = clamp(Math.round(br * vA), 0, 255), gA = clamp(Math.round(bg * vA), 0, 255), bA = clamp(Math.round(bb * vA), 0, 255);
      let rB = clamp(Math.round(br * vB), 0, 255), gB = clamp(Math.round(bg * vB), 0, 255), bB = clamp(Math.round(bb * vB), 0, 255);
      if (puddle > 0) {
        const pk = 0.22 * puddle;
        rA = Math.round(rA + (hSkyR - rA) * pk); gA = Math.round(gA + (hSkyG - gA) * pk); bA = Math.round(bA + (hSkyB - bA) * pk);
        rB = Math.round(rB + (hSkyR - rB) * pk); gB = Math.round(gB + (hSkyG - gB) * pk); bB = Math.round(bB + (hSkyB - bB) * pk);
      }

      let useLit = L;
      if (hasLights) {
        if (sharedLit && puddle === 0) {
          useLit = sharedLit;
        } else {
          const dzdx = ((z10 + z11) - (z00 + z01)) / (2 * step);
          const dzdy = ((z01 + z11) - (z00 + z10)) / (2 * step);
          const nl = Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
          const landSpec = 0.35 * this.wet + 0.65 * puddle + 0.28 * cellCol.snow;
          const landShin = puddle > 0 ? 14 : 10;
          fb.litAt(cam, -dzdx / nl, -dzdy / nl, 1 / nl, mx, my, (z00 + z10 + z01 + z11) * 0.25, L, 8, landSpec, landShin);
        }
      } else { L.lr = 1; L.lg = 1; L.lb = 1; L.sr = L.sg = L.sb = 0; }

      if (i00 >= 0) {
        const zAvg = (z00 + z10 + z01 + z11) * 0.25;
        fb.drawGridTri(i00, i10, i11, rA, gA, bA, useLit, mx, my, zAvg);
        fb.drawGridTri(i00, i11, i01, rB, gB, bB, useLit, mx, my, zAvg);
      } else if (stitchMask === 0) {
        fb.drawTri(cam, qx, qy, z00, qx + step, qy, z10, qx + step, qy + step, z11, rA, gA, bA, false, useLit);
        fb.drawTri(cam, qx, qy, z00, qx + step, qy + step, z11, qx, qy + step, z01, rB, gB, bB, false, useLit);
      } else {
        const zc = this.heightAt(mx, my);
        const x2 = qx + step, y2 = qy + step;
        if (stitchMask & 1) {
          const zm = this.heightAt(mx, qy);
          fb.drawTri(cam, mx, my, zc, qx, qy, z00, mx, qy, zm, rA, gA, bA, false, useLit);
          fb.drawTri(cam, mx, my, zc, mx, qy, zm, x2, qy, z10, rA, gA, bA, false, useLit);
        } else fb.drawTri(cam, mx, my, zc, qx, qy, z00, x2, qy, z10, rA, gA, bA, false, useLit);
        if (stitchMask & 2) {
          const zm = this.heightAt(x2, my);
          fb.drawTri(cam, mx, my, zc, x2, qy, z10, x2, my, zm, rA, gA, bA, false, useLit);
          fb.drawTri(cam, mx, my, zc, x2, my, zm, x2, y2, z11, rB, gB, bB, false, useLit);
        } else fb.drawTri(cam, mx, my, zc, x2, qy, z10, x2, y2, z11, rA, gA, bA, false, useLit);
        if (stitchMask & 4) {
          const zm = this.heightAt(mx, y2);
          fb.drawTri(cam, mx, my, zc, x2, y2, z11, mx, y2, zm, rB, gB, bB, false, useLit);
          fb.drawTri(cam, mx, my, zc, mx, y2, zm, qx, y2, z01, rB, gB, bB, false, useLit);
        } else fb.drawTri(cam, mx, my, zc, x2, y2, z11, qx, y2, z01, rB, gB, bB, false, useLit);
        if (stitchMask & 8) {
          const zm = this.heightAt(qx, my);
          fb.drawTri(cam, mx, my, zc, qx, y2, z01, qx, my, zm, rB, gB, bB, false, useLit);
          fb.drawTri(cam, mx, my, zc, qx, my, zm, qx, qy, z00, rA, gA, bA, false, useLit);
        } else fb.drawTri(cam, mx, my, zc, qx, y2, z01, qx, qy, z00, rB, gB, bB, false, useLit);
      }
    };

    for (let x = x0; x < x1; x += CELL) {
      const mx = x + CELL * 0.5;
      const dx = mx - cx, dx2 = dx * dx;
      const inFineX = x >= fx0 && x < fx1;
      const ryM = s.riverCenterY(mx), hwM = s.riverHalfWidth(mx);
      const ryL = inFineX ? s.riverCenterY(x + FINE * 0.5) : ryM;
      const hwL = inFineX ? s.riverHalfWidth(x + FINE * 0.5) : hwM;
      const ryR = inFineX ? s.riverCenterY(x + FINE * 1.5) : ryM;
      const hwR = inFineX ? s.riverHalfWidth(x + FINE * 1.5) : hwM;
      for (let y = y0; y < y1; y += CELL) {
        const my = y + CELL * 0.5;
        const dy = my - cy;
        if (dx2 + dy * dy > maxR2) continue;
        const z11 = this.heightAt(mx, my);
        if (fb.sphereHidden(cam, mx, my, z11, CELL * 1.45)) continue;
        const inFineY = y >= fy0 && y < fy1;
        if (inFineX && inFineY) {
          // Reuse 9 shared grid heights & 1 block land `litAt` across the 4 fine 10×10 sub-cells.
          const z00 = this.heightAt(x, y), z10 = this.heightAt(x + FINE, y), z20 = this.heightAt(x + CELL, y);
          const z01 = this.heightAt(x, y + FINE), z21 = this.heightAt(x + CELL, y + FINE);
          const z02 = this.heightAt(x, y + CELL), z12 = this.heightAt(x + FINE, y + CELL), z22 = this.heightAt(x + CELL, y + CELL);
          if (hasLights) {
            const dzdx = ((z20 + z22) - (z00 + z02)) / (2 * CELL);
            const dzdy = ((z02 + z22) - (z00 + z20)) / (2 * CELL);
            const nl = Math.sqrt(dzdx * dzdx + dzdy * dzdy + 1);
            fb.litAt(cam, -dzdx / nl, -dzdy / nl, 1 / nl, mx, my, z11, SL, 8, 0.35 * this.wet, 10);
          }
          const subLit = hasLights ? SL : null;
          const gState = fb.projectGrid3x3(cam, x, y, FINE, z00, z10, z20, z01, z11, z21, z02, z12, z22);
          if (gState === -1) continue;
          if (gState === 1) {
            drawQuad(x, y, FINE, z00, z10, z01, z11, ryL, hwL, 0, subLit, 0, 1, 3, 4);
            drawQuad(x + FINE, y, FINE, z10, z20, z11, z21, ryR, hwR, 0, subLit, 1, 2, 4, 5);
            drawQuad(x, y + FINE, FINE, z01, z11, z02, z12, ryL, hwL, 0, subLit, 3, 4, 6, 7);
            drawQuad(x + FINE, y + FINE, FINE, z11, z21, z12, z22, ryR, hwR, 0, subLit, 4, 5, 7, 8);
          } else {
            drawQuad(x, y, FINE, z00, z10, z01, z11, ryL, hwL, 0, subLit);
            drawQuad(x + FINE, y, FINE, z10, z20, z11, z21, ryR, hwR, 0, subLit);
            drawQuad(x, y + FINE, FINE, z01, z11, z02, z12, ryL, hwL, 0, subLit);
            drawQuad(x + FINE, y + FINE, FINE, z11, z21, z12, z22, ryR, hwR, 0, subLit);
          }
        } else {
          let mask = 0;
          if (inFineX) {
            if (y + CELL === fy0) mask |= 4;
            else if (y === fy1) mask |= 1;
          }
          if (inFineY) {
            if (x + CELL === fx0) mask |= 2;
            else if (x === fx1) mask |= 8;
          }
          const z00 = this.heightAt(x, y), z20 = this.heightAt(x + CELL, y);
          const z02 = this.heightAt(x, y + CELL), z22 = this.heightAt(x + CELL, y + CELL);
          drawQuad(x, y, CELL, z00, z20, z02, z22, ryM, hwM, mask, null);
        }
      }
    }
  }

  /** Draw the arched wooden plank bridges. */
  private drawBridge(cam: Cam3D, b: BridgeSpec): void {
    const fb = this.fb;
    fb.drawMesh(cam, this.bridgeMesh, b.x, b.y, 0.5, b.yaw, 1, 1);
  }

  /** Draw 3D split-rail wooden fences along the dirt road (screenshot 2). */
  /** Anchor a fire pit ring slightly proud of local slope so uphill stones never sink. */
  private pitBaseZ(x: number, y: number): number {
    const c = this.heightAt(x, y);
    const hi = Math.max(c, this.heightAt(x + 10, y), this.heightAt(x - 10, y), this.heightAt(x, y + 10), this.heightAt(x, y - 10));
    return hi > c + 0.4 ? hi - 0.8 : c + 0.6;
  }

  private drawFences(cam: Cam3D, fx: number, fy: number, fz: number): void {
    const s = this.sim;
    const fb = this.fb;
    const cozy = this.cozyBlend > 0.05;
    const df = this.detailFocus();
    const cx = df.x;
    const cy = df.y;
    const propR = cozy ? (fb.gpuOnly ? 820 : 540) : (fb.gpuOnly ? 500 : PROP_RADIUS);
    const propR2 = propR * propR;

    for (const f of s.fences) {
      const fdx = f.ax - cx, fdy = f.ay - cy;
      if (fdx * fdx + fdy * fdy > propR2) continue;
      const za = this.heightAt(f.ax, f.ay);
      const zb = this.heightAt(f.bx, f.by);
      const mx = (f.ax + f.bx) * 0.5, my = (f.ay + f.by) * 0.5, mz = (za + zb) * 0.5;
      const rad = Math.hypot(f.bx - f.ax, f.by - f.ay, zb - za) * 0.5 + 10;
      if (fb.sphereHidden(cam, mx, my, mz + 5, rad)) continue;
      const fade = this.foregroundFade(cam, fx, fy, fz, mx, my, mz + 9, rad * 0.7);
      if (fade === "hide") continue;
      fb.stipple = fade === "stipple";
      const r = 132, g = 92, b = 52;
      // Posts
      fb.drawBox(cam, f.ax - 1.3, f.ay - 1.3, za, f.ax + 1.3, f.ay + 1.3, za + 8.5, r, g, b, true);
      fb.drawBox(cam, f.bx - 1.3, f.by - 1.3, zb, f.bx + 1.3, f.by + 1.3, zb + 8.5, r, g, b, true);
      // Two solid horizontal rail beams (drawn as series of thick boxes so they never break into dotted lines)
      for (const h of [3.4, 6.6]) {
        for (let k = 0; k < 4; k++) {
          const u = (k + 0.5) / 4;
          const rx = f.ax + (f.bx - f.ax) * u;
          const ry = f.ay + (f.by - f.ay) * u;
          const rz = za + (zb - za) * u + h;
          fb.drawBox(cam, rx - 1.6, ry - 2.6, rz - 0.8, rx + 1.6, ry + 2.6, rz + 0.8, r, g, b, true);
        }
      }
      fb.stipple = false;
    }
  }

  /** 3D faceted alpine ranges ringing the outer valley horizon (visible from Cozy Mode & outer woods). */
  private drawHorizonMountains(cam: Cam3D): void {
    const s = this.sim;
    const fb = this.fb;
    if (this.cozyBlend <= 0.05 && !fb.gpuOnly && Math.hypot(s.hero.x, s.hero.y) < 480) return;

    if (!this.horizonMeshes) {
      this.horizonMeshes = getMountainRanges();
    }

    if (this.horizonWorld !== s.worldVersion) {
      this.horizonWorld = s.worldVersion;
      this.horizonPeaks = [];
      const rand = mulberry32((s.seed ^ 0x2c1b3c6d) >>> 0);
      const count = 12;
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.12;
        // Square-ring placement: the playspace is a ±WORLD_R square, so a circular
        // ring still lands inside the corners. Tangential yaw runs each ridgeline
        // along the rim so neighbouring ranges overlap into a near-continuous wall.
        const R = 1170 + rand() * 110;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const k = R / Math.max(Math.abs(ca), Math.abs(sa));
        const px = ca * k;
        const py = sa * k;
        // Part the mountain range around the river canyon exits
        if (Math.abs(py - s.riverCenterY(px)) < 95) continue;
        this.horizonPeaks.push({
          x: px,
          y: py,
          z: -4,
          yaw: ang + Math.PI / 2 + (rand() - 0.5) * 0.15,
          scale: 0.95 + rand() * 0.25,
          variant: Math.floor(rand() * 3),
        });
      }
    }

    const prevFogStart = fb.fogStart;
    const prevFogEnd = fb.fogEnd;
    // Soft aerial perspective so distant snow-capped peaks stay readable above the treetops
    fb.fogStart = 700;
    fb.fogEnd = 2600;
    for (const pk of this.horizonPeaks) {
      const mesh = this.horizonMeshes[pk.variant];
      if (fb.sphereHidden(cam, pk.x, pk.y, pk.z + mesh.cz * pk.scale, mesh.rad * pk.scale)) continue;
      fb.drawMesh(cam, mesh, pk.x, pk.y, pk.z, pk.yaw, pk.scale, 1);
    }
    fb.fogStart = prevFogStart;
    fb.fogEnd = prevFogEnd;
  }

  draw(alpha = 0): Frame {
    const s = this.sim;
    const fb = this.fb;
    if (s.state === "play" && this.prevState !== "play") this.runStartT = s.t;
    this.prevState = s.state;
    if (s.cave) return this.drawCave();
    const day = s.daylight;

    // Sky follows the hero's biome with an eased transition (no pops crossing borders).
    const dfSky = this.detailFocus();
    const zHero = s.zoneAt(dfSky.x, dfSky.y);
    const skyT = skyTarget(zHero, day);
    if (!this.sky) {
      this.sky = { top: [...skyT.top] as [number, number, number], hor: [...skyT.hor] as [number, number, number] };
    } else {
      easeSky(this.sky, skyT);
    }
    const tr = Math.round(this.sky.top[0]), tg = Math.round(this.sky.top[1]), tb = Math.round(this.sky.top[2]);
    const hr = Math.round(this.sky.hor[0]), hg = Math.round(this.sky.hor[1]), hb = Math.round(this.sky.hor[2]);

    fb.fogR = hr;
    fb.fogG = hg;
    fb.fogB = hb;
    this.configurePost(hr, hg, hb);
    fb.clearSky(tr, tg, tb, hr, hg, hb, 0.35);

    const prof = this.fb.prof;
    prof?.begin("setup");
    const cam = this.buildCam(alpha);
    const cozy = s.cozyMode || this.cozyBlend > 0.05;
    fb.fogStart = cozy
      ? (fb.gpuOnly ? 380 + day * 140 : 280 + day * 110)
      : (fb.gpuOnly ? 320 + day * 120 : 250 + day * 100);
    fb.fogEnd = cozy
      ? (fb.gpuOnly ? 980 + day * 180 : 660 + day * 120)
      : (fb.gpuOnly ? 800 + day * 180 : 560 + day * 100);
    const dfCam = this.detailFocus();
    const focusX = dfCam.x;
    const focusY = dfCam.y;
    const focusZ = dfCam.z;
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
    this.stepFlashes();
    this.stepWakeAndPrints();
    this.lastCam = cam;
    this.updateRig();
    prof?.end("setup");

    // 1. 3D Terrain, Distant Alpine Horizon Peaks, Sunken River, Arched Bridges & Split-Rail Fences
    prof?.begin("terrain");
    this.drawTerrainAndRiver(cam);
    const arch = getForestMeshes().cavernArch;
    for (const entrance of s.caveEntrances) {
      if (Math.hypot(entrance.x - s.hero.x, entrance.y - s.hero.y) >= 280) continue;
      const open = entrance === s.caveEntrance && s.phase === "day" && !s.hasAttemptedCave;
      const { x, y, z } = entrance;
      fb.drawMesh(cam, arch, x, y, z, 0, 1.4, open ? 1.2 : 0.8);
      if (!open) fb.drawBox(cam, x - 9, y + 2, z, x + 9, y + 10, z + 20, 66, 63, 68);
      else {
        const lights = fb.lights;
        const glow = fb.glowPaint;
        fb.setLights(null);
        fb.glowPaint = 230;
        for (const side of [-1, 1]) {
          const bx = x + side * 12;
          fb.drawBox(cam, bx - 2, y - 9, z + 7, bx + 2, y - 5, z + 19, 83, 216, 248);
          fb.drawBox(cam, bx - 1, y - 10, z + 12, bx + 1, y - 9, z + 17, 205, 252, 255);
        }
        fb.glowPaint = glow;
        fb.setLights(lights);
      }
    }
    this.drawHorizonMountains(cam);
    this.prints.draw(fb, cam, this.heightFn, focusX, focusY, DECOR_RADIUS);
    for (const b of s.bridges) this.drawBridge(cam, b);
    this.drawFences(cam, focusX, focusY, focusZ);
    prof?.end("terrain");

    const forest = getForestMeshes();
    const cx = focusX;
    const cy = focusY;

    const propR = this.cozyBlend > 0.05 ? (fb.gpuOnly ? 820 : 540) : (fb.gpuOnly ? 500 : PROP_RADIUS);
    const propR2 = propR * propR;
    const tentR2 = (propR + 30) * (propR + 30);
    prof?.begin("camp");
    // 2. Main Camp Tent & Mastery Banners (gated on tent pos) + Campfire Pit (+ Orbiting Ember Wisps if unlocked)
    if ((s.tent.x - cx) ** 2 + (s.tent.y - cy) ** 2 <= tentR2) {
      const tentZ = this.heightAt(s.tent.x, s.tent.y);
      const tentFade = this.foregroundFade(cam, focusX, focusY, focusZ, s.tent.x, s.tent.y, tentZ + 22, 22);
      if (tentFade !== "hide") {
        fb.stipple = tentFade === "stipple";
        fb.drawMesh(cam, this.tentMesh, s.tent.x, s.tent.y, tentZ, s.tent.yaw, 1, 1);

        // Class Mastery Trophy Pennants beside the tent
        let flagIdx = 0;
        for (const cls of ["range", "magic", "melee"] as const) {
          if (!s.masteredClasses.has(cls)) continue;
          const fx = s.tent.x + 20 + flagIdx * 8;
          const fy = s.tent.y + 4;
          const fz = this.heightAt(fx, fy);
          const [cr, cg, cb] = rgb(HERO_SPECS[cls].accent);
          fb.drawBox(cam, fx - 0.8, fy - 0.8, fz, fx + 0.8, fy + 0.8, fz + 22, 96, 62, 34, true);
          fb.drawBox(cam, fx + 0.8, fy - 0.5, fz + 15, fx + 8.5, fy + 0.5, fz + 21, cr, cg, cb, true);
          flagIdx++;
        }
        fb.stipple = false;
      }
    }

    if ((s.fire.x - cx) ** 2 + (s.fire.y - cy) ** 2 <= propR2) {
      const pit = s.fire.lit ? this.pitLit : this.pitUnlit;
      const pitZ = this.pitBaseZ(s.fire.x, s.fire.y);
      const sinceStart = s.t - this.runStartT;
      if (this.runStartT >= 0 && !s.calm && sinceStart < 60) {
        // The camp's stones drop into place as the run begins.
        this.pitPieces ??= { lit: splitMesh(this.pitLit, 4, 3), unlit: splitMesh(this.pitUnlit, 4, 3) };
        const pieces = s.fire.lit ? this.pitPieces.lit : this.pitPieces.unlit;
        if (sinceStart < assemblyTicks(pieces)) drawAssembly(fb, cam, pieces, sinceStart, s.fire.x, s.fire.y, pitZ, 0);
        else fb.drawMesh(cam, pit, s.fire.x, s.fire.y, pitZ, 0, 1, 1);
      } else {
        fb.drawMesh(cam, pit, s.fire.x, s.fire.y, pitZ, 0, 1, 1);
      }

      if (s.fire.lit && s.fire.fuel > 0) {
        // The flame itself is a screen-space billboard (drawn after the blit);
        // orbiting Ember Wisps stay in 3D.
        for (let w = 0; w < s.upgrades.wisp; w++) {
          const a = s.t * 0.06 + (w * Math.PI * 2) / s.upgrades.wisp;
          const wx = s.fire.x + Math.cos(a) * 26;
          const wy = s.fire.y + Math.sin(a) * 26;
          const wz = 12 + Math.sin(s.t * 0.15 + w) * 3;
          const rig = fb.lights;
          fb.setLights(null);
          fb.glowPaint = 140;
          fb.drawBox(cam, wx - 2.5, wy - 2.5, wz - 2.5, wx + 2.5, wy + 2.5, wz + 2.5, 46, 230, 200);
          fb.glowPaint = 230;
          fb.drawBox(cam, wx - 1.2, wy - 1.2, wz - 1.2, wx + 1.2, wy + 1.2, wz + 1.2, 200, 255, 245);
          fb.glowPaint = 0;
          fb.setLights(rig);
        }
      }
    }

    // 2b. Scattered Wanderer NPCs & Their Own Little Fires
    for (const n of s.npcs) {
      if ((n.fireX - cx) ** 2 + (n.fireY - cy) ** 2 > propR2) continue;
      // NPC's little fire pit (scaled down 0.78× so it reads as a cozy traveler's fire)
      const npz = Math.max(n.fireZ, this.pitBaseZ(n.fireX, n.fireY));
      fb.drawMesh(cam, this.pitLit, n.fireX, n.fireY, npz, 0.5, 0.78, 1);
      // Its flame is a screen-space billboard (drawn after the blit).

      // Log seat + stack of firewood beside the NPC's fire scaled by remaining stackFuel
      fb.drawMesh(cam, this.logMesh, n.fireX - (n.x - n.fireX) * 0.6, n.fireY + 12, n.fireZ + 1, 0.8, 1.35, 1);
      if (n.level > 0) {
        const logs = Math.max(1, Math.ceil((n.stackFuel / Math.max(1, n.stackMax)) * 4));
        const sx = n.fireX + (n.fireX - n.x) * 0.55, sy = n.fireY - 8, sz = this.heightAt(sx, sy);
        for (let k = 0; k < logs; k++) {
          const row = k >> 1, col = k & 1;
          const ox = sx + (col - 0.5) * 3.4, oy = sy + row * 0.4, oz = sz + row * 2.2;
          fb.drawBox(cam, ox - 2.4, oy - 1.3, oz, ox + 2.4, oy + 1.3, oz + 2.0, n.stackFuel < 32 ? 124 : 158, 96, 62, true);
        }
      }

      // The Wanderer NPC (facing their fire or the hero), jointed with greeting wave nearby.
      const npcKit = this.characterRigs.getNpcRig(n.id, n.accent);
      const nearHero = (n.x - s.hero.x) ** 2 + (n.y - s.hero.y) ** 2 < 95 * 95;
      const npcPose = humanoidPose(npcKit.parts.length, HUMANOID_SLOTS, s.t * 0.06 + n.x, 0, -1, 0);
      if (nearHero && !s.calm) {
        npcPose.parts[4].pitch = -1.15 + Math.sin(s.t * 0.16 + n.x) * 0.35;
        npcPose.parts[4].roll = -0.35;
        npcPose.parts[3].yaw = Math.sin(s.t * 0.09 + n.x) * 0.22;
      } else {
        npcPose.parts[0].pitch = Math.sin(s.t * 0.05 + n.x) * 0.04;
      }
      drawRig(fb, cam, npcKit, npcPose, n.x, n.y, n.z, -n.yaw + Math.PI, 1.1);

      // Camp banner in the wanderer's colours (slice 20), snapping in the wind.
      const bx = n.fireX - 20, by = n.fireY + 10; // back-left of the fire, clear of the name label
      if (!s.calm) {
        const sw = treeWind(s.weather) * 1.4 * (0.7 + 0.3 * Math.sin(s.t * 0.27 + n.fireX * 0.07));
        fb.swayX = sw;
        fb.swayY = sw * 0.5 * Math.sin(s.t * 0.19 + n.fireY * 0.05);
      }
      fb.drawMesh(cam, bannerMesh(n.accent), bx, by, this.heightAt(bx, by), Math.atan2(-(cam.ex - bx), cam.ey - by) + 0.45, 1.15, 1);
      fb.swayX = fb.swayY = 0;
    }

    // 2b-nomad. Bram the Rim Peddler (outer woods, zero firewood-stack upkeep)
    if (s.rimNomad && (s.rimNomad.fireX - cx) ** 2 + (s.rimNomad.fireY - cy) ** 2 <= propR2) {
      const nm = s.rimNomad;
      const npz = Math.max(nm.fireZ, this.pitBaseZ(nm.fireX, nm.fireY));
      fb.drawMesh(cam, this.pitLit, nm.fireX, nm.fireY, npz, 0.3, 0.72, 1);
      fb.drawMesh(cam, this.logMesh, nm.fireX - (nm.x - nm.fireX) * 0.6, nm.fireY + 12, nm.fireZ + 1, 0.8, 1.3, 1);
      const rigKit = this.characterRigs.getNpcRig("peddler", nm.accent);
      const nearHero = (nm.x - s.hero.x) ** 2 + (nm.y - s.hero.y) ** 2 < 95 * 95;
      const pose = humanoidPose(rigKit.parts.length, HUMANOID_SLOTS, s.t * 0.06 + nm.x, 0, -1, 0);
      if (nearHero && !s.calm) {
        pose.parts[4].pitch = -1.15 + Math.sin(s.t * 0.16 + nm.x) * 0.35;
        pose.parts[4].roll = -0.35;
        pose.parts[3].yaw = Math.sin(s.t * 0.09 + nm.x) * 0.22;
      } else {
        pose.parts[0].pitch = Math.sin(s.t * 0.05 + nm.x) * 0.04;
      }
      drawRig(fb, cam, rigKit, pose, nm.x, nm.y, nm.z, -nm.yaw + Math.PI, 1.12);
      const bx = nm.fireX - 20, by = nm.fireY + 10;
      if (!s.calm) {
        const sw = treeWind(s.weather) * 1.4 * (0.7 + 0.3 * Math.sin(s.t * 0.27 + nm.fireX * 0.07));
        fb.swayX = sw;
        fb.swayY = sw * 0.5 * Math.sin(s.t * 0.19 + nm.fireY * 0.05);
      }
      fb.drawMesh(cam, bannerMesh(nm.accent), bx, by, this.heightAt(bx, by), Math.atan2(-(cam.ex - bx), cam.ey - by) + 0.45, 1.18, 1);
      fb.swayX = fb.swayY = 0;
    }

    // 2b-bis. Daytime map-edge anomaly (Meteor / Waystone / Heartwood / Lantern)
    if (s.edgeEvent && !s.edgeEvent.claimed && (s.edgeEvent.x - cx) ** 2 + (s.edgeEvent.y - cy) ** 2 <= propR2) {
      const ev = s.edgeEvent;
      const [er, eg, eb] = rgb(ev.accent);
      const bob = s.calm ? 0 : Math.sin(s.t * 0.08) * 1.8;
      fb.drawBox(cam, ev.x - 8, ev.y - 8, ev.z, ev.x + 8, ev.y + 8, ev.z + 3, 74, 78, 92, true);
      fb.drawBox(cam, ev.x - 5, ev.y - 5, ev.z + 3, ev.x + 5, ev.y + 5, ev.z + 6, 94, 98, 114, true);
      const rig = fb.lights;
      fb.setLights(null);
      fb.glowPaint = 210;
      fb.drawBox(cam, ev.x - 3.6, ev.y - 3.6, ev.z + 9 + bob, ev.x + 3.6, ev.y + 3.6, ev.z + 18 + bob, er, eg, eb, true);
      fb.drawBox(cam, ev.x - 1.8, ev.y - 1.8, ev.z + 11 + bob, ev.x + 1.8, ev.y + 1.8, ev.z + 16 + bob, 255, 248, 220, true);
      fb.glowPaint = 0;
      fb.setLights(rig);
    }

    // 2c. Portable Camp Torches planted along forest trails (flames are screen-space billboards)
    // Slice 23: a new torch drops together piece by piece; a spent one crumbles.
    this.torchPieces ??= splitMesh(this.torchMesh, 2, 3);
    const rise = assemblyTicks(this.torchPieces), fall = assemblyTicks(this.torchPieces, true);
    const liveTorch = this.liveTorch;
    liveTorch.clear();
    for (const tc of s.torches) {
      liveTorch.add(tc.id);
      if (!this.torchBorn.has(tc.id)) this.torchBorn.set(tc.id, s.state === "play" ? s.t : -1e9);
      if ((tc.x - cx) ** 2 + (tc.y - cy) ** 2 > propR2) continue;
      const age = s.t - this.torchBorn.get(tc.id)!;
      if (age < rise && !s.calm) drawAssembly(fb, cam, this.torchPieces, age, tc.x, tc.y, tc.z, 0);
      else fb.drawMesh(cam, this.torchMesh, tc.x, tc.y, tc.z, 0, 1, 1);
    }
    for (const [id] of this.torchBorn) {
      if (liveTorch.has(id)) continue;
      const tc = this.torchAt.get(id);
      if (tc && !s.calm && s.state === "play") this.crumbles.push({ ...tc, t0: s.t });
      this.torchBorn.delete(id);
    }
    this.torchAt.clear();
    for (const tc of s.torches) this.torchAt.set(tc.id, { x: tc.x, y: tc.y, z: tc.z });
    this.crumbles = this.crumbles.filter((c) => s.t - c.t0 < fall);
    for (const c of this.crumbles) drawAssembly(fb, cam, this.torchPieces, s.t - c.t0, c.x, c.y, c.z, 0, 1, true);

    // 3. Low-Poly Landmarks, Cavern Arches, Crystals, Amber Crags, Ruin Pillars, Boulders & Flowers
    prof?.end("camp");
    prof?.begin("props");
    for (const r of s.rocks) {
      if ((r.x - cx) ** 2 + (r.y - cy) ** 2 > propR2) continue;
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
          continue;
        }
        mesh = r.variant === 4 ? ruinMeshes.arch : r.variant % 2 ? ruinMeshes.column : forest.ruinPillar;
      } else if (r.kind === "runestone") {
        mesh = forest.runestone;
      } else if (r.kind === "flower") {
        mesh = forest.flowers[r.variant % forest.flowers.length];
        if (!s.calm) {
          const w = treeWind(s.weather) * 0.45 * (0.6 + 0.4 * Math.sin(s.t * 0.08 + r.x * 0.04));
          fb.swayX = w;
          fb.swayY = w * 0.35;
        }
        this.wake.bendAt(r.x, r.y, s.calm, this.bendOut);
        fb.swayX += this.bendOut.bx * 0.7;
        fb.swayY += this.bendOut.by * 0.7;
        fb.swayZ = this.bendOut.bz * 0.8;
        fb.swayH = (mesh.cz + mesh.rad) * r.scale;
      } else {
        mesh = forest.rocks[r.variant % forest.rocks.length];
      }
      const rockFade = r.kind === "flower"
        ? "none"
        : this.foregroundFade(cam, focusX, focusY, focusZ, r.x, r.y, r.z + (mesh.cz + mesh.rad) * r.scale, mesh.rad * r.scale);
      if (rockFade === "hide") { fb.swayX = fb.swayY = fb.swayZ = 0; continue; }
      fb.stipple = rockFade === "stipple";
      fb.drawMesh(cam, mesh, r.x, r.y, r.z, r.yaw, r.scale, tint, emit, spec, shin);
      fb.stipple = false;
      fb.swayX = fb.swayY = fb.swayZ = 0;
    }

    // Camp scatter: pebbles and dry tufts seeded around the clearing to break
    // the ground grid where it is barest. Render-only, deterministic, no sim state.
    if (this.scatterWorld !== s.worldVersion) {
      this.scatterWorld = s.worldVersion;
      this.scatterCache = [];
      const ss = (s.seed >>> 0) % 9973;
      for (let k = 0; k < 24; k++) {
        const px = (hash2(k, 17, 5 + ss) - 0.5) * 150;
        const py = (hash2(k, 41, 6 + ss) - 0.5) * 150;
        if ((px - s.fire.x) ** 2 + (py - s.fire.y) ** 2 < 144) continue;
        if ((px - s.tent.x) ** 2 + (py - s.tent.y) ** 2 < 169) continue;
        if (s.isWater(px, py)) continue;
        const gz = this.heightAt(px, py);
        if (hash2(k, 77, 8 + ss) < 0.55) {
          this.scatterCache.push({ x: px, y: py, z: gz, pebble: true, w: 0.8 + hash2(k, 91, 9 + ss) * 1.2, h: 1 + hash2(k, 93, 10 + ss) * 1.2 });
        } else {
          this.scatterCache.push({ x: px, y: py, z: gz, pebble: false, w: 0.7, h: 2.5 + hash2(k, 95, 11 + ss) * 2 });
        }
      }
    }
    const wind = s.calm ? 0 : treeWind(s.weather);
    const bakedGrass = this.ground().grass;
    for (let si = 0; si < this.scatterCache.length; si++) {
      const sc = this.scatterCache[si];
      if ((sc.x - cx) ** 2 + (sc.y - cy) ** 2 > propR2) continue;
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
        this.wake.bendAt(sc.x, sc.y, s.calm, this.bendOut);
        fb.swayX += this.bendOut.bx * 1.9;
        fb.swayY += this.bendOut.by * 1.9;
        fb.swayZ = this.bendOut.bz * 1.6;
        fb.swayH = (mesh.cz + mesh.rad) * gScale;
        fb.drawMesh(cam, mesh, sc.x, sc.y, sc.z, (si * 1.7) % 6.28, gScale, 1);
        fb.swayX = fb.swayY = fb.swayZ = 0;
      } else {
        fb.drawBox(cam, sc.x - 0.7, sc.y - 0.7, sc.z, sc.x + 0.7, sc.y + 0.7, sc.z + sc.h, 74, 96, 52, true);
        fb.drawBox(cam, sc.x - 1.4, sc.y - 0.4, sc.z, sc.x + 1.4, sc.y + 0.4, sc.z + sc.h * 0.55, 86, 110, 60, true);
      }
    }

    // GPU-instanced interactive grass: dense taller blades strictly contained to
    // baked grass & riverbank reed surfaces (never on dirt paths, camp dirt, ruins,
    // or snow). Rebuilt only when hero crosses a cell boundary; wind sway +
    // WakeField movement-map bending run 100% in GRASS_VS in 1 single draw call.
    if (fb.gpuOnly) {
      const grassCell = 14;
      const grassR = this.cozyBlend > 0.05 ? 360 : 250;
      const cellX = Math.floor(cx / grassCell);
      const cellY = Math.floor(cy / grassCell);
      const gSnowStep = Math.round(s.snowCover * 8);
      const gMeltStep = s.snowCover > 0.05 ? `${Math.round(s.fireMeltRadius / 10)}:${s.torches.length}` : "0";
      const gKey = `${s.worldVersion}:${cellX}:${cellY}:${grassR}:${gSnowStep}:${gMeltStep}`;
      if (gKey !== this.gpuGrassKey) {
        this.gpuGrassKey = gKey;
        const gx0 = Math.floor((cx - grassR) / grassCell) * grassCell;
        const gx1 = Math.ceil((cx + grassR) / grassCell) * grassCell;
        const gy0 = Math.floor((cy - grassR) / grassCell) * grassCell;
        const gy1 = Math.ceil((cy + grassR) / grassCell) * grassCell;
        const ss = (s.seed >>> 0) % 7919;
        const r2Max = grassR * grassR;
        const out = this.gpuGrassBuf;
        const maxCap = (out.length / 6) | 0;
        let count = 0;
        for (let gx = gx0; gx <= gx1 && count < maxCap; gx += grassCell) {
          for (let gy = gy0; gy <= gy1 && count < maxCap; gy += grassCell) {
            const ci = gx / grassCell, cj = gy / grassCell;
            const h0 = hash2(ci, cj, 31 + ss);
            if (h0 < 0.24) continue;
            const px = gx + (hash2(ci, cj, 47 + ss) - 0.5) * grassCell * 0.9;
            const py = gy + (hash2(ci, cj, 61 + ss) - 0.5) * grassCell * 0.9;
            if ((px - cx) ** 2 + (py - cy) ** 2 > r2Max) continue;
            if ((px - s.tent.x) ** 2 + (py - s.tent.y) ** 2 < 450) continue;
            const bi = bakeIndex(px, py);
            if (bi < 0) continue;
            const gKind = bakedGrass[bi];
            if (gKind === 0) continue;
            const pz = this.heightAt(px, py);
            const isReed = gKind === 2 && h0 > 0.56 ? 1 : 0;
            const localSnow = s.snowCover > 0.05 ? s.snowDepthAt(px, py) : 0;
            const sc = (isReed ? 1.15 + (h0 - 0.56) * 0.8 : 1.05 + (h0 - 0.24) * 0.85) * (1 - localSnow * 0.55);
            const yaw = hash2(ci, cj, 73 + ss) * 6.283;
            const o = count * 6;
            out[o] = px;
            out[o + 1] = py;
            out[o + 2] = pz;
            out[o + 3] = sc;
            out[o + 4] = yaw;
            out[o + 5] = isReed;
            count++;
          }
        }
        this.gpuGrassCount = count;
        this.gpuGrassVer++;
      }
      fb.gpuGrass = this.gpuGrassBuf;
      fb.gpuGrassCount = this.gpuGrassCount;
      fb.gpuGrassVersion = this.gpuGrassVer;
      fb.gpuGrassWind = wind * 2.4;
    } else {
      fb.gpuGrassCount = 0;
    }

    // 3b. Set dressing (slice 24): graves, bones, webs, fences, carts, wells,
    // signposts, cairns, statues and grass, by zone. Grass and webs sway.
    const decorR = this.cozyBlend > 0.05 ? (fb.gpuOnly ? 500 : 320) : (fb.gpuOnly ? 360 : DECOR_RADIUS);
    for (const d of s.decor) {
      if (Math.abs(d.x - cx) > decorR || Math.abs(d.y - cy) > decorR) continue;
      const mesh = propMesh(d.kind, d.v);
      if (fb.sphereHidden(cam, d.x, d.y, d.z + mesh.cz * d.s, mesh.rad * d.s + (mesh.sway ? 6 : 0))) continue;
      const dFade = this.foregroundFade(cam, focusX, focusY, focusZ, d.x, d.y, d.z + (mesh.cz + mesh.rad) * d.s, mesh.rad * d.s);
      if (dFade === "hide") continue;
      fb.stipple = dFade === "stipple";
      if (mesh.sway) {
        if (wind) {
          const sw = wind * 1.6 * (0.6 + 0.4 * Math.sin(s.t * 0.09 + d.x * 0.05 + d.y * 0.03));
          fb.swayX = sw;
          fb.swayY = sw * 0.4;
        }
        this.wake.bendAt(d.x, d.y, s.calm, this.bendOut);
        fb.swayX += this.bendOut.bx;
        fb.swayY += this.bendOut.by;
        fb.swayZ = this.bendOut.bz;
        fb.swayH = (mesh.cz + mesh.rad) * d.s;
      }
      fb.drawMesh(cam, mesh, d.x, d.y, d.z, d.yaw, d.s, 1, d.kind === "shroom" ? 0.55 : 0);
      fb.stipple = false;
      fb.swayX = fb.swayY = fb.swayZ = 0;
    }

    // 4. Low-Poly Faceted Trees (or Stumps / Regrowing Saplings)
    for (const tr of s.trees) {
      if ((tr.x - cx) ** 2 + (tr.y - cy) ** 2 > propR2) continue;
      if (tr.respawnTimer > 0) {
        const isSap = tr.respawnTimer < CYCLE_FRAMES;
        const mesh = isSap ? forest.sapling : forest.stump;
        const sFade = isSap
          ? this.foregroundFade(cam, focusX, focusY, focusZ, tr.x, tr.y, tr.z + (mesh.cz + mesh.rad) * tr.scale, mesh.rad * tr.scale)
          : "none";
        if (sFade === "hide") continue;
        fb.stipple = sFade === "stipple";
        if (isSap) {
          if (wind) {
            fb.swayX = wind * 0.5 * (0.6 + 0.4 * Math.sin(s.t * 0.08 + tr.x * 0.04));
            fb.swayY = fb.swayX * 0.35;
          }
          this.wake.bendAt(tr.x, tr.y, s.calm, this.bendOut);
          fb.swayX += this.bendOut.bx * 0.7;
          fb.swayY += this.bendOut.by * 0.7;
          fb.swayZ = this.bendOut.bz * 0.6;
          fb.swayH = (mesh.cz + mesh.rad) * tr.scale;
        }
        fb.drawMesh(cam, mesh, tr.x, tr.y, tr.z, tr.yaw, tr.scale, 1);
        fb.stipple = false;
        fb.swayX = fb.swayY = fb.swayZ = 0;
        continue;
      }

      const mesh = this.treeMeshFor(tr, forest.birchTrees);
      const shakeX = tr.shake > 0 ? Math.sin(tr.shake * 1.7) * 1.8 : 0;
      const trRad = mesh.rad * tr.scale;
      const trTop = tr.z + (mesh.cz + mesh.rad) * tr.scale;
      // On GPU, let drawMesh run the shadow-zone check so off-screen trees keep casting shadows.
      if (!fb.gpuOnly && fb.sphereHidden(cam, tr.x + shakeX, tr.y, tr.z + mesh.cz * tr.scale, trRad)) continue;

      const tFade = this.foregroundFade(cam, focusX, focusY, focusZ, tr.x, tr.y, trTop, trRad);
      if (tFade === "hide") continue;
      fb.stipple = tFade === "stipple";
      if (!s.calm) {
        const gust = 0.6 + 0.4 * Math.sin(s.t * 0.035 + tr.x * 0.012 + tr.y * 0.008);
        const sw = treeWind(s.weather) * (gust + 0.15 * Math.sin(s.t * 0.21 + tr.x));
        fb.swayX = sw;
        fb.swayY = sw * 0.35;
        fb.swayH = (mesh.cz + mesh.rad) * tr.scale;
      }
      fb.drawMesh(cam, mesh, tr.x + shakeX, tr.y, tr.z, tr.yaw, tr.scale, 1);
      fb.swayX = fb.swayY = 0;
      fb.stipple = false;
    }

    // 5. Dropped Firewood Logs
    // Fresh drops pop out and bounce before they settle into the hover bob (slice 23).
    const liveDrop = this.liveDrop;
    liveDrop.clear();
    for (const d of s.drops) {
      liveDrop.add(d.id);
      if (!this.dropBorn.has(d.id)) this.dropBorn.set(d.id, s.t);
      if ((d.x - cx) ** 2 + (d.y - cy) ** 2 > propR2) continue;
      const age = s.t - this.dropBorn.get(d.id)!;
      const hop = s.calm ? 0 : dropHop(age);
      const bob = Math.sin(d.bob) * 1.8 + 2;
      fb.drawMeshPose(cam, this.logMesh, d.x, d.y, d.z + bob + hop, d.bob * 0.4, hop * 0.08, 0, 1);
    }
    for (const id of this.dropBorn.keys()) if (!liveDrop.has(id)) this.dropBorn.delete(id);

    // 6. Night Enemies (foeModel faces -Y in mesh space, so rotate by -e.yaw + Math.PI)
    prof?.end("props");
    prof?.begin("actors");
    const seen = new Map<number, LiveFoe>();
    if (!s.cozyMode) for (const e of s.enemies) {
      if (e.hp <= 0 || (e.x - cx) ** 2 + (e.y - cy) ** 2 > propR2) continue;
      const bob = 0;
      // Readability floor scales with the foe's biome darkness; terrain
      // shadow and baked AO apply on top so foes sit in the world light.
      const fl = lookOf(s.zoneAt(e.x, e.y)).foeFloor;
      const chargeBoost = e.kind === "titan" && ((e.chargeTimer ?? 0) > 0 || e.enraged) ? 1.2 : 1;
      const tint = e.hitFlash > 0 ? 2.2 : 1.25 * fl * chargeBoost * this.aoAt(e.x, e.y); // flat floor; the rig darkens with distance
      // Part rig (slice 21): legs stride, arms swing, the body rocks back when hit.
      const fr = this.characterRigs.foeRig(e.kind);
      const strideRate = e.kind === "stalker" && (e.lungeTimer ?? 0) > 0 ? 0.36 : e.kind === "titan" && (e.chargeTimer ?? 0) > 0 ? 0.3 : 0.2;
      const ph = s.calm ? 0 : s.animT * strideRate + e.id;
      const mv = s.calm || (e.slamWindup ?? 0) > 0 || (e.slamRecover ?? 0) > 0 ? 0 : 1;
      const flinch = e.hitFlash > 0 ? e.hitFlash / 8 : 0;
      // Slice 25: the stalker trots on four legs, the imp hovers, the dusk bat flaps wings; brute and cinder titan walk.
      const { pose, pitch: worldPitch } = this.foePose(e, fr, ph, mv, flinch);
      if (e.kind === "titan") {
        if (e.slamWindup && e.slamWindup > 0) {
          const u = clamp(1 - e.slamWindup / TITAN_SLAM_WINDUP, 0, 1);
          pose.parts[4].pitch = -2.35 * u;
          pose.parts[5].pitch = -2.35 * u;
          pose.parts[0].pitch = -0.3 * u;
          pose.lift = 2.5 * u;
        } else if (e.slamRecover && e.slamRecover > 0) {
          const u = clamp(e.slamRecover / TITAN_SLAM_RECOVER, 0, 1);
          pose.parts[4].pitch = 1.25 * u;
          pose.parts[5].pitch = 1.25 * u;
          pose.parts[0].pitch = 0.32 * u;
          pose.lift = -1.5 * u;
        } else if ((e.chargeTimer ?? 0) > 0) {
          pose.parts[0].pitch = 0.26;
          pose.parts[4].pitch = -0.7;
          pose.parts[5].pitch = -0.7;
        }
      }
      const fyaw = -e.yaw + Math.PI;
      const xf = drawRig(fb, cam, fr.kit, pose, e.x, e.y, e.z + bob, fyaw, tint, this.sunExposure(e.x, e.y, e.z + bob + 8), worldPitch, 0, this.foeSquash(e));
      seen.set(e.id, { kind: e.kind, cave: false, x: e.x, y: e.y, z: e.z + bob, yaw: fyaw, xf });
    }
    // Foes killed this tick break into their parts, each kind in its own way.
    for (const d of s.deaths) {
      const f = this.liveFoes.get(d.id) ?? seen.get(d.id);
      if (!f?.xf) continue;
      const k = 1.4 / Math.sqrt(FOE_MASS[d.kind]);
      this.debris.shatter(this.characterRigs.foeRig(f.kind, f.cave).kit, f.xf, f.x, f.y, f.z, f.yaw, d.kx * k, d.ky * k, 1, DEATH_STYLE[d.kind]);
      if (!s.calm) {
        if (d.kind === "titan") this.flashes.add(f.x, f.y, f.z + 12, 1, 0.45, 0.18, 1.8, 34, 175);
        else if (d.kind === "imp") this.flashes.add(f.x, f.y, f.z + 10, 1, 0.55, 0.18, 1.35, 22, 115);
        else if (d.kind === "bat") this.flashes.add(f.x, f.y, f.z + 10, 0.85, 0.35, 1, 1.35, 22, 120);
        else if (d.kind === "brute") this.flashes.add(f.x, f.y, f.z + 10, 1, 0.72, 0.35, 1.45, 26, 130);
        else if (d.kind === "spitter") this.flashes.add(f.x, f.y, f.z + 8, 1, 0.6, 0.2, 1.5, 24, 125);
        else if (d.kind === "shaman") this.flashes.add(f.x, f.y, f.z + 14, 0.78, 0.6, 1, 1.4, 26, 125);
        else this.flashes.add(f.x, f.y, f.z + 10, 0.55, 0.8, 1.0, 1.1, 20, 105);
      }
      if (d.kind === "stalker" || d.kind === "brute" || d.kind === "titan" || d.kind === "crawler") {
        this.decals.add(
          f.x,
          f.y,
          d.kind === "titan" ? 16 : d.kind === "brute" ? 11 : 9,
          420,
          d.kind === "brute" || d.kind === "titan" ? [46, 38, 30] : [26, 16, 32],
        );
      }
    }
    s.deaths.length = 0;
    this.liveFoes = seen;
    {
      const { steps } = this.debrisTick.tick(s.animT, s.worldVersion);
      for (let i = 0; i < steps; i++) this.debris.step(this.heightFn);
      this.debris.draw(fb, cam);
    }

    // 6b. Friendly Campfire Penguins (cozy up to the hearth, sometimes waddle off carrying a glowing ember)
    if (s.penguins.length > 0) {
      const pKit = this.characterRigs.getPenguinRig();
      for (const p of s.penguins) {
        if ((p.x - cx) ** 2 + (p.y - cy) ** 2 > propR2) continue;
        const moving = p.state !== "cozy";
        const inWater = s.isWater(p.x, p.y);
        const waddle = s.calm ? 0 : moving ? Math.sin(p.waddlePhase) : Math.sin(s.t * 0.08 + p.id) * 0.3;
        const hopLift = p.hopTimer > 0 && !s.calm ? Math.sin((p.hopTimer / 20) * Math.PI) * 4.5 : 0;
        const flap = p.hopTimer > 0 && !s.calm ? 0.55 + Math.abs(Math.sin(p.hopTimer * 0.7)) * 0.5 : moving ? 0.2 + Math.abs(waddle) * 0.25 : 0.08;
        const pPose: RigPose = {
          parts: [
            { pitch: 0, roll: moving && !inWater ? waddle * 0.16 : waddle * 0.06, yaw: 0 },
            { pitch: moving ? waddle * 0.45 : 0, roll: 0, yaw: 0 },
            { pitch: moving ? -waddle * 0.45 : 0, roll: 0, yaw: 0 },
            { pitch: 0, roll: -flap, yaw: 0 },
            { pitch: 0, roll: flap, yaw: 0 },
          ],
          lift: hopLift,
        };
        const pyaw = -p.yaw + Math.PI;
        const swimPitch = inWater ? 0.85 : 0;
        drawRig(fb, cam, pKit, pPose, p.x, p.y, p.z, pyaw, 1.15, this.sunExposure(p.x, p.y, p.z + 8), swimPitch, 0);
        if (p.carryingEmber) {
          const ex = p.x + Math.sin(p.yaw) * 6.2;
          const ey = p.y + Math.cos(p.yaw) * 6.2;
          const ez = p.z + (inWater ? 5.5 : 10.5) + hopLift;
          const rig = fb.lights;
          fb.setLights(null);
          fb.glowPaint = 230;
          fb.drawBox(cam, ex - 1.5, ey - 1.5, ez - 1.5, ex + 1.5, ey + 1.5, ez + 1.5, 255, 185, 72);
          fb.glowPaint = 0;
          fb.setLights(rig);
        }
      }
    }

    // 7. Projectiles (Arrows & Teal Magic Bolts + jagged arc trails) — emissive, bypass the rig
    if (!s.cozyMode) {
      const rig = fb.lights;
      fb.setLights(null);
      for (const p of s.projectiles) {
        const cinderBolt = p.forged && p.cls === "magic";
        const [pr, pg, pb] = rgb(cinderBolt ? "#ffad58" : p.color);
        const sz = p.cls === "magic" ? 2.4 : 1.5;
        fb.glowPaint = p.cls === "magic" ? 220 : 0;
        fb.drawBox(cam, p.x - sz, p.y - sz, p.z - sz, p.x + sz, p.y + sz, p.z + sz, pr, pg, pb);
        if (p.cls === "range" && p.forged && !s.calm) {
          fb.drawRibbon(cam, p.x - p.vx * 2.5, p.y - p.vy * 2.5, p.z - p.vz * 2.5,
            p.x, p.y, p.z, 1.0, 206, 242, 131, 190);
        } else if (p.cls === "magic" && !s.calm) {
          const sp = Math.hypot(p.vx, p.vy, p.vz) || 1;
          const bx = -p.vx / sp, by = -p.vy / sp, bz = -p.vz / sp;
          let px = p.x, py = p.y, pz = p.z;
          for (let k = 1; k <= 3; k++) {
            const jx = Math.sin(s.t * 0.9 + k * 2.1 + p.id) * 2.4;
            const jy = Math.cos(s.t * 1.1 + k * 1.7 + p.id) * 2.4;
            const nx = p.x + bx * k * 5.5 + jx, ny = p.y + by * k * 5.5 + jy, nz = p.z + bz * k * 5.5;
            fb.drawRibbon(cam, px, py, pz, nx, ny, nz, 1.5 * (1 - k * 0.2),
              cinderBolt ? pr : 46, cinderBolt ? pg : 230, cinderBolt ? pb : 200, 160);
            fb.drawRibbon(cam, px, py, pz, nx, ny, nz, 0.7 * (1 - k * 0.2),
              cinderBolt ? 255 : 170, cinderBolt ? 234 : 255, cinderBolt ? 155 : 248, 230);
            px = nx; py = ny; pz = nz;
          }
        }
      }
      if (s.heroClass === "melee" && s.hero.swingTimer > 0 && !s.calm) {
        const k = s.hero.swingTimer / 12;
        const forged = s.hero.forgedSwing;
        const rad = forged ? 26 : 15;
        const segments = forged ? 7 : 4;
        const baseA = forged ? s.hero.yaw - 1.95 + (1 - k) * 0.8 : s.hero.yaw - 1;
        for (let i = 0; i < segments; i++) {
          const a0 = baseA + i * 0.5, a1 = a0 + 0.5;
          fb.drawRibbon(
            cam,
            s.hero.x + Math.sin(a0) * rad, s.hero.y + Math.cos(a0) * rad, s.hero.z + 10,
            s.hero.x + Math.sin(a1) * rad, s.hero.y + Math.cos(a1) * rad, s.hero.z + 10,
            (forged ? 2.4 : 1.4) * k, 255, forged ? 177 : 224, forged ? 83 : 155, Math.round(150 * k),
          );
        }
      }
      fb.glowPaint = 0;
      fb.setLights(rig);
    }

    // 8. 3D Particles (cubes, embers, and smoke draw in 3D inside fb; sparks/fireflies/leaves draw after blit)
    {
      const nightK = clamp(fireLightAtten(s.daylight).bloom / 0.58, 0, 1);
      let prevLights = fb.lights;
      let lightsOff = false;
      for (const p of s.particles) {
        const kind = p.kind ?? "box";
        if (kind === "box") {
          if (lightsOff) { fb.glowPaint = 0; fb.setLights(prevLights); lightsOff = false; }
          const [pr, pg, pb] = rgb(p.color);
          const hs = p.size * 0.75;
          fb.drawBox(cam, p.x - hs, p.y - hs, p.z - hs, p.x + hs, p.y + hs, p.z + hs, pr, pg, pb, true);
        } else if (kind === "ember") {
          if (!lightsOff) { prevLights = fb.lights; fb.setLights(null); lightsOff = true; }
          const age = 1 - p.life / Math.max(1, p.maxLife);
          const [pr, pg, pb] = rgb(p.color);
          const hs = Math.max(0.5, p.size * 0.42 * (1 - age * 0.45));
          fb.glowPaint = Math.round((24 + 160 * nightK) * (1 - age * 0.5));
          fb.drawBox(cam, p.x - hs, p.y - hs, p.z - hs, p.x + hs, p.y + hs, p.z + hs, pr, pg, pb);
        } else if (kind === "smoke") {
          if (!lightsOff) { prevLights = fb.lights; fb.setLights(null); lightsOff = true; }
          const age = 1 - p.life / Math.max(1, p.maxLife);
          let sr = 138, sg = 143, sb = 160;
          if (p.z < 50) {
            const d2Main = s.fire.lit && s.fire.fuel > 0 ? (p.x - s.fire.x) ** 2 + (p.y - s.fire.y) ** 2 : 1e9;
            let nearFire = d2Main < 130 * 130;
            if (!nearFire) {
              for (const n of s.npcs) {
                if ((p.x - n.fireX) ** 2 + (p.y - n.fireY) ** 2 < 110 * 110) { nearFire = true; break; }
              }
            }
            if (nearFire) { sr = 198; sg = 136; sb = 92; }
          }
          const hs = 0.9 + age * 1.15;
          fb.glowPaint = 0;
          fb.stipple = true;
          fb.drawBox(cam, p.x - hs, p.y - hs, p.z - hs, p.x + hs, p.y + hs, p.z + hs, sr, sg, sb);
          fb.stipple = false;
        } else if (fb.gpuOnly && kind === "spark") {
          if (!lightsOff) { prevLights = fb.lights; fb.setLights(null); lightsOff = true; }
          const [pr, pg, pb] = rgb(p.color);
          const tx = p.x - p.vx * 3, ty = p.y - p.vy * 3, tz = p.z - p.vz * 3;
          if (Math.hypot(p.vx, p.vy, p.vz) > 0.15) {
            fb.drawRibbon(cam, tx, ty, tz, p.x, p.y, p.z, 0.75, pr, pg, pb, 220);
          } else {
            fb.glowPaint = 220;
            fb.drawBox(cam, p.x - 0.8, p.y - 0.8, p.z - 0.8, p.x + 0.8, p.y + 0.8, p.z + 0.8, pr, pg, pb);
          }
        } else if (fb.gpuOnly && kind === "firefly") {
          const [pr, pg, pb] = rgb(p.color);
          const tw = 0.35 + 0.65 * Math.abs(Math.sin(s.t * 0.25 + p.x * 0.11 + p.y * 0.07));
          const rad = Math.max(1.3, p.size * 0.95 * tw);
          fb.gpuBillboards.push({ x: p.x, y: p.y, z: p.z, rx: rad, ry: rad, r: pr, g: pg, b: pb, a: 0.4 + 0.6 * tw, glow: 1.0 * tw });
        } else if (fb.gpuOnly && kind === "leaf") {
          if (lightsOff) { fb.glowPaint = 0; fb.setLights(prevLights); lightsOff = false; }
          const [pr, pg, pb] = rgb(p.color);
          const sway = s.calm ? 0 : Math.sin(s.t * 0.3 + p.x * 0.1 + p.y * 0.13) * 1.5;
          fb.drawBox(cam, p.x + sway - 0.85, p.y - 0.85, p.z - 0.3, p.x + sway + 0.85, p.y + 0.85, p.z + 0.3, pr, pg, pb, true);
        }
      }
      if (lightsOff) {
        fb.glowPaint = 0;
        fb.setLights(prevLights);
      }
    }

    // 9. Hero Character (including flat-on-back knockdown pose from Titan ground slam)
    {
      const h = s.hero;
      // Moving while the walk phase advances; eased so stops settle.
      // Hold the stride through hitstop rather than easing to a stand.
      if (s.hitstop <= 0) {
        const moving = Math.abs(h.walkPhase - this.lastWalk) > 1e-4 ? 1 : 0;
        this.lastWalk = h.walkPhase;
        this.heroMove += (moving - this.heroMove) * 0.25;
      }
      const bob = 0;
      const tint = h.hurtTimer > 0 && (s.t & 2) ? 2.2 : 1.1 * this.aoAt(h.x, h.y);
      const lungeX = h.swingTimer > 0 ? Math.sin(h.yaw) * 3.5 : 0;
      const lungeY = h.swingTimer > 0 ? Math.cos(h.yaw) * 3.5 : 0;
      const kit = this.characterRigs.heroRig(s.heroClass, s.armor, s.weapon);
      const forgedSwing = h.forgedSwing && h.swingTimer > 0 && !s.calm;
      const pose = humanoidPose(kit.parts.length, HUMANOID_SLOTS, h.walkPhase, s.calm ? 0 : this.heroMove,
        h.swingTimer > 0 && !forgedSwing ? 1 - h.swingTimer / 12 : -1, h.hurtTimer > 0 ? h.hurtTimer / 14 : 0);
      if (forgedSwing) {
        const release = h.swingTimer / 12;
        const armR = pose.parts[HUMANOID_SLOTS.armR];
        const armL = pose.parts[HUMANOID_SLOTS.armL];
        const torso = pose.parts[HUMANOID_SLOTS.torso];
        if (s.heroClass === "range") {
          armR.pitch -= 0.55 * release;
          armR.yaw -= 0.62 * release;
          armL.pitch -= 1.1 * release;
          torso.yaw -= 0.36 * release;
        } else if (s.heroClass === "magic") {
          armR.pitch -= 1.3 * release;
          armR.roll += 0.22 * release;
          armL.pitch -= 0.6 * release;
          torso.pitch += 0.22 * release;
        } else {
          armR.pitch -= 0.72 * release;
          armR.yaw += (1.5 - 2.65 * release) * release;
          armR.roll += 0.8 * release;
          torso.yaw += (1.35 - 2.3 * release) * release;
        }
      }
      const downK = this.knockdownPose(pose);
      const heroPitch = -Math.PI * 0.48 * downK;
      const heroZOff = -6.5 * downK;
      drawRig(fb, cam, kit, pose, h.x + lungeX, h.y + lungeY, h.z + bob + heroZOff, -h.yaw + Math.PI, tint, this.sunExposure(h.x + lungeX, h.y + lungeY, h.z + bob + 8), heroPitch);
    }

    // 3D voxel flames depth-tested inside fb so they glow cleanly without 2D halo rings.
    prof?.end("actors");
    prof?.begin("fx");
    this.drawVoxelFlames(cam);

    // Grounding shadows (3D fans in the framebuffer), boss slam rings, interactive ground fog, then weather & post before blit.
    this.drawBlobShadows(cam);
    this.drawSlamRings(cam);
    const fogDark = 1 - s.daylight;
    const fogZoneK = zHero === "hollow" ? 0.32 : zHero === "woods" ? 0.22 * (0.35 + 0.65 * fogDark) : 0;
    const fogDensity = Math.min(0.62, fogDark * 0.35 + fogZoneK);
    if (fogDensity > 0.02) {
      const wMul = s.weather === "squall" ? 0.85 : s.weather === "breeze" ? 0.42 : 0.16;
      for (let i = 0; i < this.lastWakeSteps; i++) {
        this.fog.step(cx, cy, 240, -wMul, wMul * 0.25, this.clearings, s.calm, 1);
      }
      this.fog.draw(
        fb,
        cam,
        this.heightFn,
        Math.round(hr * 0.85),
        Math.round(hg * 0.9),
        Math.min(255, Math.round(hb * 1.04)),
        fogDensity,
        fb.lights?.points,
      );
    }
    const wxLights = this.wxLights;
    wxLights.length = 0;
    const lk = fb.w / s.W;
    this.forFires((wx, wy, wz, size, heat) => {
      const sp = this.toScreen2D(cam, wx, wy, wz);
      if (!sp) return;
      wxLights.push({ x: sp.x * lk, y: sp.y * lk, rad: (26 + heat * 26) * size * lk, r: 1.2, g: 0.65, b: 0.25, strength: 1.1 * heat });
    });
    this.weather.draw(fb, 0.28 + 0.72 * s.daylight, wxLights);
    this.fireflies.draw(fb, cam, this.heightFn, zHero === "hollow" ? 96 : 190, 255, zHero === "hollow" ? 215 : 115);
    prof?.end("fx");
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
    }

    // On the GPU path, SSR handles river reflections and sparks/fireflies/leaves
    // already render inside the 3D framebuffer (depth, bloom, GI, SSR).
    if (!fb.gpuOnly) {
      this.drawWaterGlints(cam);
      this.drawParticleFx(cam);
    }

    // 10. Crisp 2D Overlays (Enemy & Tree health bars, NPC names & dialogue, bridge labels, HUD)
    this.drawWorldOverlays(cam);
    // 10b. Debug collision overlay (Backquote) — drawn over the world but under panels.
    this.drawColliders(cam);

    if (s.state === "title") {
      this.drawTitle();
    } else if (s.state === "play") {
      this.drawHud(cam);
      if (s.showMap) this.drawMap();
      if (s.showSheet) this.drawCharacterSheet();
    } else if (s.state === "over") {
      this.drawHud(cam);
      this.drawGameOver();
    }
    prof?.end("blit");

    return this.snapshot();
  }

  /**
   * Small motion that makes a cavern feel lived in: drops falling into still
   * water with a ripple, spores drifting up from glowing fungi, and a bat
   * colony wheeling under the roof of the current chamber. All derived from
   * `animT`, so it costs no sim state.
   */
  /**
   * A crypt doorway across a gate line at (x, y): dressed jambs on plinths
   * with capitals, and a lintel with a keystone in the cave's trim colour.
   */
  private drawCryptDoorway(cam: Cam3D, x: number, y: number, g: number, gap: number,
    style: { wall: readonly number[]; trim: readonly number[] }): void {
    const fb = this.fb;
    const [wr, wg, wb] = style.wall, [tr, tg, tb] = style.trim;
    const sr = wr * 0.8 + tr * 0.2 + 18, sg = wg * 0.8 + tg * 0.2 + 18, sb = wb * 0.8 + tb * 0.2 + 18;
    for (const side of [-1, 1]) {
      const inner = x + side * gap, outer = x + side * 30;
      const x0 = Math.min(inner, outer), x1 = Math.max(inner, outer);
      fb.drawBox(cam, x0 - 1, y - 1, g - 3, x1 + 1, y + 7, g + 3, sr * 0.7, sg * 0.7, sb * 0.7);
      fb.drawBox(cam, x0, y, g + 3, x1, y + 6, g + 26, sr, sg, sb);
      fb.drawBox(cam, x0 - 1, y - 1, g + 24, x1 + 1, y + 7, g + 27, sr + 14, sg + 14, sb + 14);
    }
    fb.drawBox(cam, x - gap - 6, y - 1, g + 27, x + gap + 6, y + 7, g + 33, sr + 6, sg + 6, sb + 6);
    fb.drawBox(cam, x - 3, y - 1.5, g + 26, x + 3, y + 7.5, g + 34, tr * 0.6 + sr * 0.5, tg * 0.6 + sg * 0.5, tb * 0.6 + sb * 0.5);
  }

  private drawCaveAmbience(cam: Cam3D, cave: NonNullable<LittleFireSim["cave"]>, drained: (x: number, y: number) => boolean): void {
    const s = this.sim, fb = this.fb, hero = s.hero, t = s.animT;
    for (const { x, y, phase } of nearbyCaveScenery(cave.scenery.drips, hero.y, 170)) {
      if (Math.abs(x - hero.x) > 160 || drained(x, y)) continue;
      const base = s.caveBaseAt(x, y);
      const level = s.surfaceZ(x, y) < base - 3 ? base - 4 : s.surfaceZ(x, y) + 0.2;
      const cycle = caveDripCycle(t, phase);
      if (cycle < CAVE_DRIP_LAND_TICK) {
        const k = cycle / CAVE_DRIP_LAND_TICK;
        const z = level + 70 * (1 - k * k);
        fb.glowPaint = 170;
        fb.drawBox(cam, x - 0.5, y - 0.5, z, x + 0.5, y + 0.5, z + 1.6, 170, 228, 226);
        fb.glowPaint = 0;
      } else if (cycle < 70) {
        const k = (cycle - CAVE_DRIP_LAND_TICK) / 40, r = 1.5 + k * 8, w = 0.6;
        const mix = (a: number, b: number) => Math.round(a + (b - a) * k);
        const cr = mix(150, 40), cg = mix(214, 96), cb = mix(208, 108), z = level + 0.3;
        fb.drawBox(cam, x - r, y - r, z, x + r, y - r + w, z + 0.1, cr, cg, cb, true);
        fb.drawBox(cam, x - r, y + r - w, z, x + r, y + r, z + 0.1, cr, cg, cb, true);
        fb.drawBox(cam, x - r, y - r, z, x - r + w, y + r, z + 0.1, cr, cg, cb, true);
        fb.drawBox(cam, x + r - w, y - r, z, x + r, y + r, z + 0.1, cr, cg, cb, true);
      }
    }
    let spores = 0;
    fb.glowPaint = 210;
    for (const item of nearbyCaveScenery(cave.scenery.growth, hero.y, 130)) {
      if (item.kind !== "fungi" || spores >= 10 || Math.hypot(item.x - hero.x, item.y - hero.y) > 130) continue;
      spores++;
      const seed = (item.x * 7 + item.y * 13) & 255;
      const life = (t * 0.6 + seed) % 160;
      const px = item.x + Math.sin(life * 0.06 + seed) * 3, py = item.y + Math.cos(life * 0.05 + seed) * 2;
      const pz = item.z + 5 + life * 0.22;
      const fade = 1 - life / 160;
      fb.drawBox(cam, px - 0.4, py - 0.4, pz, px + 0.4, py + 0.4, pz + 0.8,
        Math.round(80 + 90 * fade), Math.round(150 + 90 * fade), Math.round(140 + 80 * fade));
    }
    fb.glowPaint = 0;
    // The colony circles the chamber the hero is in, high above the fight.
    const region = cave.regions[cave.index];
    if (Math.abs(region.origin - hero.y) < 260) {
      for (let i = 0; i < 5; i++) {
        const a = t * (0.012 + i * 0.002) + i * 1.3;
        const r = 40 + ((i * 23) % 45);
        const bx = region.x + Math.cos(a) * r, by = region.origin + Math.sin(a) * r * 0.7, bz = 50 + (i % 3) * 6;
        const flap = Math.sin(t * 0.5 + i * 2) * 2.2;
        const hx = -Math.sin(a) * 2, hy = Math.cos(a) * 2;
        fb.drawBox(cam, bx - 0.8, by - 0.8, bz - 0.6, bx + 0.8, by + 0.8, bz + 0.6, 26, 21, 30);
        for (const side of [-1, 1]) {
          const wx = bx + hy * side * 2.6, wy = by - hx * side * 2.6;
          fb.drawTri(cam, bx + hx, by + hy, bz, bx - hx, by - hy, bz, wx, wy, bz + flap, 34, 27, 38, true);
        }
      }
    }
  }

  /** Slice 25 foe poses: the stalker trots on four legs, the imp hovers, the bat flaps; others walk. */
  private foePose(e: Enemy, fr: ReturnType<CharacterRigs["foeRig"]>, ph: number, mv: number, flinch: number): { pose: RigPose; pitch: number } {
    const s = this.sim;
    let pose: RigPose;
    let worldPitch = 0;
    if (fr.winged) {
      const flap = s.calm ? 0.2 : Math.sin(s.animT * 0.48 + e.id * 1.9) * 0.78;
      const divePitch = e.swoopPhase === "dive" ? 0.45 : e.swoopPhase === "climb" ? -0.25 : 0.1;
      pose = {
        parts: [
          { pitch: flinch * -0.35, roll: 0, yaw: 0 },
          { pitch: 0, roll: flap, yaw: 0 },
          { pitch: 0, roll: -flap, yaw: 0 },
        ],
        lift: s.calm ? 0 : Math.sin(s.animT * 0.24 + e.id) * 1.4,
      };
      worldPitch = divePitch;
    } else if (fr.quad) {
      pose = quadrupedPose(fr.kit.parts.length, QUAD_SLOTS, ph, mv, flinch);
      if ((e.lungeTimer ?? 0) > 0) {
        pose.parts[0].pitch = 0.28;
        pose.lift += 1.6;
      }
    } else if (e.kind === "imp") {
      pose = hoverPose(fr.kit.parts.length, fr.slots, s.calm ? 0 : s.animT * 0.05 + e.id, mv, flinch, s.calm ? 2 : 3);
    } else {
      pose = humanoidPose(fr.kit.parts.length, fr.slots, ph, mv, -1, flinch);
    }
    if (s.calm) return { pose, pitch: worldPitch };
    // Tells: every strike rears back before it lands, so it can be read and dodged.
    const windup = e.windup && e.windupMax ? 1 - e.windup / e.windupMax : 0;
    const body = pose.parts[0];
    if (windup > 0) {
      if (fr.quad) {
        body.pitch -= 0.32 * windup;
        pose.lift += 1.4 * windup;
      } else if (e.kind === "imp" || e.kind === "spitter") {
        body.pitch -= 0.5 * windup;
        pose.lift += (e.kind === "imp" ? 2.4 : 1.2) * windup;
      } else {
        body.pitch -= 0.3 * windup;
        if (pose.parts[4]) pose.parts[4].pitch = -2.3 * windup;
        if (pose.parts[5]) pose.parts[5].pitch = -2.3 * windup;
      }
    }
    if (e.lungeTell) {
      // The stalker drops low, head down, before it springs.
      const crouch = 1 - e.lungeTell / 16;
      body.pitch += 0.22 * crouch;
      pose.lift -= 1.9 * crouch;
    }
    if (e.kind === "shaman" && e.attackCd > WARD_EVERY - 26) {
      const cast = Math.sin(((WARD_EVERY - e.attackCd) / 26) * Math.PI);
      if (pose.parts[5]) pose.parts[5].pitch = -2.6 * cast;
      if (pose.parts[4]) pose.parts[4].pitch = -1.4 * cast;
      pose.lift += 1.5 * cast;
    }
    if (e.kind === "crawler" && e.climb) worldPitch = clamp(-e.climb * 0.14, -1.2, 1.2);
    return { pose, pitch: worldPitch };
  }

  /** Hit squash (lighter kinds give more); a spitter swells as it winds up its glob. */
  private foeSquash(e: Enemy): number {
    if (this.sim.calm) return 1;
    let squash = 1 - HIT_SQUASH[e.kind] * Math.min(1, e.hitFlash / 8);
    if (e.kind === "spitter" && e.windup && e.aim && e.windupMax) squash -= 0.16 * (1 - e.windup / e.windupMax);
    return squash;
  }

  /**
   * The hero at the opened chest: standing in front of it, facing the camera,
   * both arms raised to hold a glowing cube overhead. `lift` (0..1) raises the
   * arms and the cube as the lid opens.
   */
  private drawChestPresent(cam: Cam3D, x: number, y: number, z: number, lift: number): void {
    const s = this.sim, fb = this.fb;
    const kit = this.characterRigs.heroRig(s.heroClass, s.armor, s.weapon);
    const pose = humanoidPose(kit.parts.length, HUMANOID_SLOTS, 0, 0, -1, 0);
    const raise = -2.9 * lift;
    for (const [slot, roll] of [["armL", 0.32], ["armR", -0.32]] as const) {
      const part = pose.parts[HUMANOID_SLOTS[slot]];
      if (part) Object.assign(part, { pitch: raise, roll: roll * lift });
    }
    const head = pose.parts[HUMANOID_SLOTS.head];
    if (head) head.pitch = -0.25 * lift;
    drawRig(fb, cam, kit, pose, x, y, z, CHEST_STAGE.faceCamera, 1.3, 1);
    if (lift <= 0.05) return;
    // The cube: turning slowly, bobbing a little, and glowing.
    const spin = s.calm ? 0.6 : s.animT * 0.05;
    const bob = s.calm ? 0 : Math.sin(s.animT * 0.09) * 0.6;
    const cz = z + CHEST_STAGE.cubeUp * lift + bob, half = 3.2 * Math.min(1, lift * 1.4);
    const corners = [0, 1, 2, 3].map(i => {
      const a = spin + i * Math.PI / 2;
      return [x + Math.cos(a) * half * Math.SQRT2, y + Math.sin(a) * half * Math.SQRT2] as const;
    });
    // Unlit, like the portal stones: the cave's warm torchlight would turn it gold.
    const lights = fb.lights;
    fb.setLights(null);
    fb.glowPaint = 230;
    const [r, g, b] = CHEST_STAGE.cube;
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = corners[i], [bx, by] = corners[(i + 1) % 4];
      const shade = i % 2 ? 0.82 : 1;
      const [sr, sg, sb] = [r * shade, g * shade, b * shade];
      fb.drawTri(cam, ax, ay, cz - half, bx, by, cz - half, bx, by, cz + half, sr, sg, sb, true);
      fb.drawTri(cam, ax, ay, cz - half, bx, by, cz + half, ax, ay, cz + half, sr, sg, sb, true);
    }
    const [[ax, ay], [bx, by], [qx, qy], [dx, dy]] = corners;
    const [tr, tg, tb] = CHEST_STAGE.cubeTop;
    fb.drawTri(cam, ax, ay, cz + half, bx, by, cz + half, qx, qy, cz + half, tr, tg, tb, true);
    fb.drawTri(cam, ax, ay, cz + half, qx, qy, cz + half, dx, dy, cz + half, tr, tg, tb, true);
    fb.glowPaint = 0;
    fb.setLights(lights);
  }

  private chestRevealRoom: LittleFireSim["caveRoom"];
  private chestRevealStart = 0;

  private drawCave(): Frame {
    const s = this.sim, fb = this.fb, hero = s.hero;
    const room = s.caveRoom!;
    const cave = s.cave!;
    const { scenery, sluice } = cave;
    const prof = fb.prof;
    prof?.begin("setup");
    const nearby = <T extends { x: number; y: number }>(buckets: ReadonlyMap<number, T[]>) =>
      nearbyCaveScenery(buckets, hero.y);
    const drained = (x: number, y: number) => sluice.drained && sluice.lakeCells.has(caveTileKey(x, y));

    const revealing = s.caveChestOpen && s.state === "play";
    if (revealing && this.chestRevealRoom !== room) {
      this.chestRevealRoom = room;
      this.chestRevealStart = s.animT;
    }
    const { x: chestX, y: chestY } = cave.chest;
    const elapsed = s.animT - this.chestRevealStart;
    const ease = (t: number) => {
      const progress = clamp(t, 0, 1);
      return progress * progress * (3 - 2 * progress);
    };
    const zoom = revealing ? (s.calm ? 1 : ease(elapsed / 26)) : 0;
    const opening = revealing ? (s.calm ? 1 : ease((elapsed - 6) / 22)) : 0;
    const blend = (from: number, to: number) => from + (to - from) * zoom;
    // The camera rides the floor level down the cavern, eased so a stair or a
    // ledge glides rather than jolts.
    const floorLevel = s.caveBaseAt(hero.x, hero.y, hero.z);
    if (this.caveCamRoom !== room || s.calm) this.caveCamLevel = floorLevel;
    else this.caveCamLevel += (floorLevel - this.caveCamLevel) * 0.08;
    this.caveCamRoom = room;
    const level = this.caveCamLevel;
    const chestLevel = s.surfaceZ(chestX, chestY);
    // The reveal looks straight up the chest's alcove from the hall, over the
    // hero's shoulder height: off that axis, the alcove's side walls stand
    // between the camera and the chest.
    const cam = makeCam3D(
      { x: blend(hero.x, chestX), y: blend(hero.y - 105, chestY - CHEST_STAGE.eyeBack), z: blend(level + 155, chestLevel + CHEST_STAGE.eyeUp) },
      { x: blend(hero.x, chestX), y: blend(hero.y + 22, chestY - CHEST_STAGE.lookBack), z: blend(level, chestLevel + CHEST_STAGE.lookUp) },
      fb.w, fb.h, 50, 8, 440,
    );
    this.lastCam = cam;
    this.stepFlashes();
    this.stepCaveBlows();
    fb.gpuGrassCount = 0;
    const { style } = cave;
    const [fr, fg, fbBlue] = style.floor;
    const [wr, wg, wb] = style.wall;
    const [tr, tg, tb] = style.trim;
    fb.fogR = fr >> 2; fb.fogG = fg >> 2; fb.fogB = fbBlue >> 2;
    fb.fogStart = 235; fb.fogEnd = 440;
    const glows = [
      ...[...nearby(scenery.springs)].filter(spring => spring.kind !== "seep" && Math.hypot(spring.x - hero.x, spring.y - hero.y) < 145)
        .map(({ x, y, used }) => ({ x, y, z: s.surfaceZ(x, y) + 24, r: 0.35, g: 0.85, b: 0.75, intensity: used ? 0.75 : 1.55, range: 115 })),
      ...[...nearby(scenery.growth)].filter(item => item.kind === "fungi" &&
        item.variant === 2 && Math.hypot(item.x - hero.x, item.y - hero.y) < 85)
        .sort((a, b) => Math.hypot(a.x - hero.x, a.y - hero.y) - Math.hypot(b.x - hero.x, b.y - hero.y))
        .slice(0, 2).map(({ x, y, z }) => ({ x, y, z: z + 9, r: 0.28, g: 0.82, b: 0.72, intensity: 0.7, range: 54 })),
      // The nearest crystal clusters light their ledge or pit.
      ...[...nearby(scenery.crystals)].filter(c => Math.hypot(c.x - hero.x, c.y - hero.y) < 150)
        .sort((a, b) => Math.hypot(a.x - hero.x, a.y - hero.y) - Math.hypot(b.x - hero.x, b.y - hero.y))
        .slice(0, 2).map(({ x, y, z }) => ({ x, y, z: z + 10, r: 0.42, g: 0.8, b: 1, intensity: 1.05, range: 78 })),
      ...[...nearby(scenery.lamps)].filter(({ x, y }) => Math.hypot(x - hero.x, y - hero.y) < 150).map(({ x, y, z, tint }) => ({
        x, y, z, ...LAMP_LIGHT[tint ?? "amber"], range: 70,
      })),
      ...[...nearby(scenery.decor)].filter(({ x, y }) => Math.hypot(x - hero.x, y - hero.y) < 170).map(({ x, y }) => ({
        x, y, z: s.surfaceZ(x, y) + 22, r: tr / 255, g: tg / 255, b: tb / 255,
        intensity: 1.25, range: 105,
      })),
    ];
    // Every point light costs each lit triangle, so the cave keeps the hero's
    // torch plus the four nearest glows.
    const heroD2 = (p: { x: number; y: number }) => (p.x - hero.x) ** 2 + (p.y - hero.y) ** 2;
    const points = [
      { x: hero.x, y: hero.y, z: hero.z + 19, r: 1, g: 0.68, b: 0.38, intensity: 1.05, range: 118 },
      ...glows.sort((a, b) => heroD2(a) - heroD2(b)).slice(0, 4),
    ];
    // The cube the hero holds up at the chest lights the alcove.
    if (revealing && opening > 0.05) {
      const [cr, cg, cb] = CHEST_STAGE.cube;
      points.push({ x: chestX, y: chestY - CHEST_STAGE.heroBack, z: chestLevel + CHEST_STAGE.cubeUp, r: cr / 255, g: cg / 255, b: cb / 255,
        intensity: 1.6 * opening, range: 90 });
    }
    // A boss always lights its chamber, swelling as a blow gathers.
    for (const e of s.enemies) {
      if (!e.caveBoss || e.hp <= 0 || Math.abs(e.y - hero.y) > 260) continue;
      const [br, bg, bb] = rgb(e.caveBoss.color);
      const gather = e.caveAttack ? 1 - e.caveAttack.remaining / e.caveAttack.duration : 0;
      const pulse = s.calm ? 0 : Math.sin(s.animT * 0.09) * 0.12;
      points.push({ x: e.x, y: e.y, z: e.z + 30, r: br / 255, g: bg / 255, b: bb / 255, intensity: 1.1 + pulse + gather * 1.1, range: 150 + gather * 40 });
    }
    this.flashes.appendTo(points, 8);
    fb.setLights({
      ambientR: 0.20, ambientG: 0.22, ambientB: 0.28,
      groundR: 0.13, groundG: 0.15, groundB: 0.18,
      sunDirX: 0.3, sunDirY: 0.3, sunDirZ: 0.9,
      sunR: 0.09, sunG: 0.10, sunB: 0.14,
      points,
    });
    this.configurePost(fb.fogR, fb.fogG, fb.fogB);
    // configurePost sizes the valley mist from overworld terrain; underground it
    // pools as a low haze over the water and sunken floors instead.
    if (fb.mist) Object.assign(fb.mist, { top: level - 1, depth: 7, amount: 0.38, near: 120, clearings: undefined });
    fb.clearSky(fr >> 3, fg >> 3, fbBlue >> 3, fr >> 2, fg >> 2, fbBlue >> 2, 0.35);

    const sealed = [...nearby(scenery.secrets)].filter(wall => wall.hits && Math.abs(wall.y - hero.y) < 240);
    const hidden = (x: number, y: number) => sealed.some(wall => {
      const depth = (x - wall.x) * wall.direction;
      return depth > 4 && depth < 90 && Math.abs(y - wall.y) < 36;
    });
    prof?.end("setup");
    prof?.begin("terrain");
    const tile = CAVE_TILE;
    // Static terrain is baked per 4×4-tile chunk (see cave-chunks.ts); only
    // what reshapes it — sealed walls, the sluice and collapsed floors — invalidates the cache.
    const stamp = `${sealed.length}|${sluice.drained}|${cave.collapses}`;
    const chunkInput = () => ({
      floor: room.floor, decks: room.decks, built: cave.built, halfLength: room.halfLength, floorRgb: style.floor, wallRgb: style.wall,
      trimRgb: style.trim, prop: style.prop, seed: s.seed, hidden, drained,
      surfaceZ: (x: number, y: number) => s.surfaceZ(x, y),
      water: scenery.water, plants: scenery.plants, growth: scenery.growth,
    });
    const left = Math.floor((hero.x - 170) / CAVE_CHUNK);
    const right = Math.floor((hero.x + 170) / CAVE_CHUNK);
    const near = Math.floor((hero.y - 200) / CAVE_CHUNK);
    const far = Math.floor((hero.y + 200) / CAVE_CHUNK);
    // Under a bridge (or just past one, where the steep camera still looks
    // through it), the nearby decks are left out so the hero stays in view.
    let underDeck = false;
    for (let dy = -2; dy <= 0 && !underDeck; dy++) {
      for (let dx = -1; dx <= 1 && !underDeck; dx++) {
        const deck = room.decks.get(caveTileKey(hero.x + dx * tile, hero.y + dy * tile));
        underDeck = !!deck && deck.z > hero.z + CAVE_STEP;
      }
    }
    for (let row = near; row <= far; row++) {
      for (let column = left; column <= right; column++) {
        const chunk = this.caveChunks.get(room, stamp, chunkInput, column, row);
        if (!chunk) continue;
        const cutaway = underDeck && Math.abs(chunk.x - hero.x) < 72 && chunk.y - hero.y > -96 && chunk.y - hero.y < 48;
        for (const { mesh, emit, spec, shin, deck } of chunk.layers) {
          if (deck && cutaway) continue;
          fb.drawMesh(cam, mesh, chunk.x, chunk.y, 0, 0, 1, 1, emit, spec, shin);
        }
      }
    }
    prof?.end("terrain");
    prof?.begin("props");
    for (const { x, y, phase } of nearby(scenery.minnows)) {
      if (drained(x, y)) continue;
      if (Math.hypot(x - hero.x, y - hero.y) > 160) continue;
      const time = phase + (s.calm ? 0 : s.animT * 0.028);
      const px = x + 3 * Math.cos(time), py = y + 3 * Math.sin(time);
      const base = s.caveBaseAt(x, y);
      const level = s.surfaceZ(x, y) < base - 3 ? base - 4 : s.surfaceZ(x, y) + 0.2;
      fb.drawBox(cam, px - 1.5, py - 0.7, level + 0.1, px + 1.5, py + 0.7, level + 0.8, 93, 164, 141, false, 0.25);
    }
    for (const { x, y, width } of nearby(scenery.falls)) {
      if (Math.hypot(x - hero.x, y - hero.y) > 185) continue;
      drawCaveCascade(fb, cam, x, y, s.surfaceZ(x, y), width, s.calm ? 0 : s.animT);
    }
    for (const { x, y, used, kind } of nearby(scenery.springs)) {
      if (Math.hypot(x - hero.x, y - hero.y) > 185) continue;
      const z = s.surfaceZ(x, y);
      if (kind === "fountain") {
        drawCaveRuin(fb, cam, { x, y, kind }, z, s.calm ? 0 : s.animT, false);
      } else if (kind === "seep") {
        fb.drawBox(cam, x - 9, y - 8, z, x + 9, y + 8, z + 2, wr, wg, wb);
        fb.drawBox(cam, x - 6, y - 5, z + 2, x + 6, y + 5, z + 3, 53, 126, 116, false, used ? 0 : 0.65);
      }
      if (!used) {
        const sway = s.calm ? 0 : Math.sin(s.animT * 0.06) * 3;
        for (const side of [-1, 1]) {
          fb.drawBox(cam, x + side * 9 + sway, y - 2, z + 9, x + side * 9 + sway + 1.5, y, z + 11, 132, 235, 163, false, 1);
        }
      }
    }
    for (const { x, y } of nearby(scenery.decor)) {
      if (Math.hypot(x - hero.x, y - hero.y) > 220) continue;
      const baseZ = s.surfaceZ(x, y);
      const box = (dx: number, dy: number, z: number, width: number, depth: number, height: number,
        r: number, g: number, b: number) => {
        fb.drawBox(cam, x + dx, y + dy, baseZ + z, x + dx + width, y + dy + depth, baseZ + z + height, r, g, b);
      };
      if (style.prop === "ice") {
        fb.drawMesh(cam, getForestMeshes().crystalCluster, x, y, baseZ, 0.4, 0.82, 1.3);
        box(-8, -6, 0, 16, 13, 1, 80, 139, 173);
      } else if (style.prop === "brazier") {
        box(-4, -4, 0, 8, 8, 10, wr, wg, wb);
        box(-6, -6, 10, 12, 12, 4, 116, 76, 53);
        const flicker = s.calm ? 0 : ((s.t + Math.round(x)) >> 3) & 1;
        fb.glowPaint = 235;
        box(-3, -3, 14, 6, 6, 5 + flicker * 3, tr, tg, tb);
        box(-1, -2, 16, 3, 3, 5, 255, 217, 127);
        fb.glowPaint = 0;
      } else if (style.prop === "roots") {
        box(-7, -6, 0, 14, 12, 2, 69, 105, 57);
        box(-4, -3, 2, 8, 5, 9, 91, 70, 50);
        box(-6, -4, 10, 12, 7, 4, tr, tg, tb);
        box(4, 3, 1, 5, 5, 5, 122, 159, 82);
      } else {
        box(-8, -6, 0, 16, 12, 3, wr, wg, wb);
        box(-5, -4, 3, 10, 8, 13, wr + 24, wg + 24, wb + 24);
        box(-2, -5, 8, 4, 1, 5, tr, tg, tb);
        box(-7, -5, 16, 14, 10, 3, wr, wg, wb);
      }
    }
    // Stair lanterns: an iron bracket on the wall and a flame.
    // Wall lights: a lantern on an iron bracket, or in the side tunnels a
    // glow-cap (a pale stalk and a domed violet cap).
    for (const { x, y, z, tint } of nearby(scenery.lamps)) {
      if (Math.abs(x - hero.x) > 180 || Math.abs(y - hero.y) > 210) continue;
      const [fr, fg, fbl] = LAMP_FLAME[tint ?? "amber"];
      const flicker = s.calm ? 0 : ((s.t + Math.round(y)) >> 3) & 1;
      if (tint === "violet") {
        fb.drawBox(cam, x - 0.6, y - 0.6, z - 5, x + 0.6, y + 0.6, z - 1, 170, 150, 190);
        fb.glowPaint = 200;
        fb.drawBox(cam, x - 1.8, y - 1.8, z - 1, x + 1.8, y + 1.8, z + 0.5 + flicker * 0.5, fr, fg, fbl, false, 1);
        fb.glowPaint = 0;
        continue;
      }
      fb.drawBox(cam, x - 1.5, y - 1.5, z - 4, x + 1.5, y + 1.5, z - 1, 58, 48, 44);
      fb.glowPaint = 230;
      fb.drawBox(cam, x - 1, y - 1, z - 1, x + 1, y + 1, z + 1.5 + flicker, fr, fg, fbl, false, 1);
      fb.glowPaint = 0;
    }
    for (const { x, y, z, scale, yaw } of nearby(scenery.crystals)) {
      if (Math.abs(x - hero.x) > 180 || Math.abs(y - hero.y) > 210) continue;
      fb.drawMesh(cam, getForestMeshes().crystalCluster, x, y, z, yaw, scale, 1.3, 0.55);
    }
    // Cracked stone supports break up the sight lines across each chamber.
    for (const pillar of nearby(scenery.pillars)) {
      const { x, y, radius } = pillar;
      if (Math.hypot(x - hero.x, y - hero.y) > 220) continue;
      const base = s.surfaceZ(x, y);
      fb.drawBox(cam, x - radius, y - radius, base, x + radius, y + radius, base + 4, wr + 7, wg + 7, wb + 7);
      for (let z = 4; z < 28; z += 8) {
        const r = radius - 2 - Math.floor(z / 9);
        fb.drawBox(cam, x - r, y - r, base + z, x + r, y + r, base + z + 8, wr + z, wg + z, wb + z);
      }
    }
    for (const pot of nearby(scenery.pots)) {
      const { x, y } = pot;
      if (hidden(x, y)) continue;
      if (Math.hypot(x - hero.x, y - hero.y) > 220) continue;
      const potZ = s.surfaceZ(x, y);
      if (pot.broken) {
        fb.drawBox(cam, x - 5, y - 2, potZ, x - 1, y + 1, potZ + 1, 130, 82, 66);
        fb.drawBox(cam, x + 2, y + 1, potZ, x + 6, y + 4, potZ + 2, 155, 98, 73);
        continue;
      }
      fb.drawBox(cam, x - 4, y - 4, potZ, x + 4, y + 4, potZ + 3, 127, 78, 57);
      fb.drawBox(cam, x - 6, y - 5, potZ + 3, x + 6, y + 5, potZ + 10, 164, 105, 76);
      fb.drawBox(cam, x - 3, y - 3, potZ + 10, x + 3, y + 3, potZ + 13, 187, 124, 83);
    }
    for (const ruin of nearby(scenery.ruins)) {
      if (Math.hypot(ruin.x - hero.x, ruin.y - hero.y) > 185) continue;
      drawCaveRuin(fb, cam, ruin, s.surfaceZ(ruin.x, ruin.y), s.calm ? 0 : s.animT);
      if (ruin.edge && ruin.kind !== "arch" && hash2(ruin.x, ruin.y, s.seed) > 0.49) {
        const x = ruin.x - 8, y = ruin.y + 8;
        drawCaveGrowth(fb, cam, "reeds", x, y, s.surfaceZ(x, y) + 0.2, 1, 0.8);
      }
    }
    for (const wall of nearby(scenery.secrets)) {
      const { x, y, hits } = wall;
      if (Math.hypot(x - hero.x, y - hero.y) > 180) continue;
      const z = s.surfaceZ(x, y);
      if (hits) {
        fb.drawBox(cam, x - 4, y - 12, z, x + 4, y + 12, z + 25, wr + 9, wg + 8, wb + 7);
        const approachX = x - wall.direction * 7;
        fb.drawBox(cam, approachX - 2, y - 8, z, approachX + 2, y - 4, z + 4, wr + 12, wg + 9, wb + 7);
        fb.drawBox(cam, approachX - 4, y + 4, z, approachX, y + 8, z + 3, wr + 16, wg + 12, wb + 9);
        for (const face of [-1, 1]) {
          const edgeX = x + face * 4.1;
          fb.drawRibbon(cam, edgeX, y - 4, z + 22, edgeX, y + 3, z + 16, 2.4, 18, 15, 16, 255);
          fb.drawRibbon(cam, edgeX, y + 3, z + 16, edgeX, y - 2, z + 9, 2.4, 18, 15, 16, 255);
          fb.drawRibbon(cam, edgeX, y - 2, z + 9, edgeX, y + 4, z + 3, 2, 18, 15, 16, 255);
          fb.drawRibbon(cam, edgeX, y + 3, z + 16, edgeX, y + 9, z + 12, 1.5, 18, 15, 16, 255);
        }
      } else {
        fb.drawBox(cam, x - 5, y - 10, z, x + 2, y - 4, z + 3, wr, wg, wb);
        fb.drawBox(cam, x - 3, y + 4, z, x + 4, y + 9, z + 2, wr, wg, wb);
      }
    }
    for (const ward of nearby(scenery.wards)) {
      if (!ward || Math.hypot(ward.x - hero.x, ward.y - hero.y) > 180) continue;
      const { x, y } = ward;
      const z = s.surfaceZ(x, y);
      fb.drawBox(cam, x - 9, y - 7, z, x + 9, y + 7, z + 3, wr, wg, wb);
      fb.drawBox(cam, x - 4, y - 3, z + 3, x + 4, y + 3, z + 22, 98, 143, 132);
      fb.drawBox(cam, x - 2, y - 3.5, z + 11, x + 2, y - 3, z + 19,
        151, 237, 204, false, ward.lit ? 0.9 : 0.35);
    }
    if (Math.hypot(sluice.x - hero.x, sluice.y - hero.y) < 180) {
      const { x, y } = sluice;
      const z = s.surfaceZ(x, y);
      const handleY = y + (sluice.drained ? 6 : -6);
      fb.drawBox(cam, x - 8, y - 6, z, x + 8, y + 6, z + 4, wr, wg, wb);
      fb.drawRibbon(cam, x, y, z + 3, x, handleY, z + 14, 2, 148, 107, 62, 255);
      fb.drawBox(cam, x - 4, handleY - 1.5, z + 13, x + 4, handleY + 1.5, z + 16, 223, 177, 97);
      if (sluice.drained) {
        for (const step of sluice.stairs) {
          fb.drawBox(cam, step.x, step.y, step.z - 0.25, step.x + tile, step.y + tile, step.z + 0.15, 92, 103, 100);
        }
      }
    }
    this.drawCaveTraps(cam, cave);
    const open = s.cavePathOpen;
    for (const [index, region] of cave.regions.entries()) {
      const final = index === cave.regions.length - 1;
      const y = region.gateY - (final ? 0 : tile);
      if (Math.abs(y - hero.y) > 200) continue;
      const unlocked = index < cave.index || (index === cave.index && open);
      const gap = final ? 12 : 24;
      const link = cave.galleryLinks[index];
      const tunnel = cave.tunnels[index], overpass = cave.overpasses[index];
      const crypt = index >= CRYPT_FROM;
      for (const x of [region.x, ...[link, tunnel, overpass].flatMap(route => route ? [route.x] : [])]) {
        if (Math.abs(x - hero.x) > 180) continue;
        const g = s.surfaceZ(x, y - 3);
        // Side ways out of a crypt hall are still cut through raw rock.
        if (crypt && cave.built.has(caveTileKey(x, y - 3))) this.drawCryptDoorway(cam, x, y, g, gap, style);
        else {
          fb.drawBox(cam, x - 26, y, g - 3, x - gap, y + 6, g + 28, wr, wg, wb);
          fb.drawBox(cam, x + gap, y, g - 3, x + 26, y + 6, g + 28, wr, wg, wb);
          fb.drawBox(cam, x - gap, y, g + 24, x + gap, y + 6, g + 30, wr, wg, wb);
        }
        if (!unlocked) fb.drawBox(cam, x - gap, y, g, x + gap, y + 4, g + 24, wr - 15, wg - 15, wb - 15);
      }
      // Every crypt hall is entered through a doorway at its south mouth.
      const mouthY = region.origin - cave.rooms[index].chamberDepth - 6;
      if (crypt && Math.abs(mouthY - hero.y) < 200 && Math.abs(region.x - hero.x) < 180) {
        this.drawCryptDoorway(cam, region.x, mouthY, s.surfaceZ(region.x, mouthY + 9), 24, style);
      }
      if (unlocked && final) drawCaveChest(fb, cam, chestX, chestY, opening, chestLevel);
    }
    if (!s.calm) this.drawCaveAmbience(cam, cave, drained);
    prof?.end("props");
    prof?.begin("actors");
    const onFloor = (x: number, y: number) => room.floor.has(caveTileKey(x, y));
    const ground = (x: number, y: number) => s.surfaceZ(x, y);
    for (const e of s.enemies) {
      if (e.caveAttack && e.hp > 0) {
        drawCaveTelegraph(fb, cam, e.caveAttack, e.accent, onFloor, ground);
      }
    }
    for (const impact of this.caveImpacts) {
      drawCaveImpact(fb, cam, impact.attack, impact.color, (s.animT - impact.start) / CAVE_IMPACT_TICKS, onFloor, ground);
    }
    const caveSeen = new Map<number, LiveFoe>();
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      const phase = s.animT * 0.2 + e.id;
      if (e.caveBoss) {
        let rig = this.caveBossRigs.get(e.accent);
        if (!rig) {
          rig = buildCaveBossRig(e.caveBoss);
          this.caveBossRigs.set(e.accent, rig);
        }
        drawCaveBoss(fb, cam, rig, e.caveBoss, e.x, e.y, e.z, -e.yaw + Math.PI, phase, e.caveAttack, e.slamRecover ?? 0, e.hitFlash,
          { ground, time: s.animT, enraged: e.enraged, calm: s.calm, dazed: (e.caveDazed ?? 0) > 0 });
        continue;
      }
      if (e.nest) {
        const pulse = s.calm ? 0.5 : clamp(1 - e.nest.timer / 60, 0, 1);
        drawCaveBurrow(fb, cam, e.x, e.y, e.z, pulse, e.hitFlash);
        continue;
      }
      const rig = this.characterRigs.foeRig(e.kind, !!e.cave);
      // Sleepers hold still and sit darker until they stir.
      const asleep = (e.dormant ?? 0) > 0;
      const { pose, pitch } = this.foePose(e, rig, asleep || s.calm ? e.id : phase, asleep ? 0 : 1, e.hitFlash / 8);
      const yaw = -e.yaw + Math.PI;
      const xf = drawRig(fb, cam, rig.kit, pose, e.x, e.y, e.z, yaw, e.hitFlash ? 2 : asleep ? 0.75 : 1.2, 1, pitch, 0, this.foeSquash(e));
      caveSeen.set(e.id, { kind: e.kind, cave: !!e.cave, x: e.x, y: e.y, z: e.z, yaw, xf });
    }
    // Cavern kills shatter too, in the crystal breed's colours.
    for (const d of s.deaths) {
      const f = this.liveFoes.get(d.id) ?? caveSeen.get(d.id);
      if (!f?.xf) continue;
      const k = 1.4 / Math.sqrt(FOE_MASS[d.kind]);
      this.debris.shatter(this.characterRigs.foeRig(f.kind, f.cave).kit, f.xf, f.x, f.y, f.z, f.yaw, d.kx * k, d.ky * k, 1, DEATH_STYLE[d.kind]);
    }
    s.deaths.length = 0;
    this.liveFoes = caveSeen;
    {
      const { steps } = this.debrisTick.tick(s.animT, s.worldVersion);
      for (let i = 0; i < steps; i++) this.debris.step((x, y) => s.surfaceZ(x, y));
      this.debris.draw(fb, cam);
    }
    if (revealing) {
      this.drawChestPresent(cam, chestX, chestY - CHEST_STAGE.heroBack, chestLevel, opening);
    } else {
      const kit = this.characterRigs.heroRig(s.heroClass, s.armor, s.weapon);
      const swing = hero.swingTimer > 0 ? 1 - hero.swingTimer / 12 : -1;
      const pose = humanoidPose(kit.parts.length, HUMANOID_SLOTS, hero.walkPhase, 1, swing, hero.hurtTimer / 20);
      const downK = this.knockdownPose(pose);
      drawRig(fb, cam, kit, pose, hero.x, hero.y, hero.z - 6.5 * downK, -hero.yaw + Math.PI, 1.3, 1, -Math.PI * 0.48 * downK);
    }
    for (const p of s.projectiles) {
      fb.drawRibbon(cam, p.x - p.vx * 2, p.y - p.vy * 2, p.z - p.vz * 2,
        p.x, p.y, p.z, 2, 130, 239, 223, 235);
    }
    for (const p of s.particles) {
      const [r, g, b] = rgb(p.color);
      const size = Math.max(0.6, p.size * 0.45);
      fb.drawBox(cam, p.x - size, p.y - size, p.z - size, p.x + size, p.y + size, p.z + size, r, g, b);
    }
    this.drawSlamRings(cam);
    prof?.end("actors");
    this.probeWeaponAcoustics();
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
    for (const p of s.pops) {
      const point = this.toScreen2D(cam, p.x, p.y, p.z);
      if (point) this.textC(p.text, point.x, point.y, p.color);
    }
    this.drawEnemyHealthBars(cam);
    this.drawKnockdownStars(cam);
    const hud = hudFrame(s.hud, this.W, this.H);
    if (revealing) {
      this.drawCaveRewards(cave);
      return this.snapshot();
    }
    const { lx, rx, y: top } = hud.top;
    const accent = "#a8eaff";
    this.band(0, top + 24, 0.65);
    this.circle(lx + 3, top + 3, 3, accent);
    this.text(`${style.name.toUpperCase()} · ${cave.index + 1}/${cave.rooms.length}`, lx + 9, top + 1, accent);
    this.drawHudHealth(rx, top + 10);
    const ward = cave.wards[cave.index];
    const objective = cave.cleared && cave.index === sluice.index
      ? (open ? "CROSS THE STEPS" : "DRAIN THE FLOODED PASSAGE")
      : open ? "PATH OPEN" : cave.cleared && ward
      ? `FIND WARDSTONE ${ward.x < cave.regions[cave.index].x ? "<" : ">"}`
      : "CLEAR THE ENCOUNTER";
    this.text(objective, lx, top + 10, open ? "#8dff9a" : "#fff2a0");

    for (let i = 0; i < cave.rooms.length; i++) {
      const x = lx + Math.round(i * (rx - lx) / cave.rooms.length);
      const right = lx + Math.round((i + 1) * (rx - lx) / cave.rooms.length);
      const color = i < cave.index || (i === cave.index && open) ? "#8dff9a" : i === cave.index ? accent : "#151c2e";
      this.rect(x, top + 18, right - x - 2, 2, color);
    }
    this.drawBossBar(hud, top + 29, "CAVERN BOSS");
    if (s.state === "over") {
      this.drawGameOver();
    } else {
      this.pill(s.sheetButtonRect(), "EXIT", { fg: "#f4e9ff", border: "#b198c4" });
      this.drawActionButton();
      this.pill(s.mapButtonRect(), "MAP", { active: s.showMap, fg: "#c7e4ff", border: "#c7e4ff" });
      if (s.showMap) {
        this.drawCaveMap(cave);
        this.pill(s.mapButtonRect(), "MAP", { active: true, fg: "#c7e4ff", border: "#c7e4ff" });
        return this.snapshot();
      }

      if (open) {
        this.bannerBar(top + 29, cave.index === cave.regions.length - 1 ? "CHEST AHEAD" : "PATH AHEAD", "#ffd58c", 0.6, 38, hud.content.cx, {
          calm: s.calm, lx: hud.content.lx, rx: hud.content.rx,
        });
      }
    }
    return this.snapshot();
  }

  private drawCaveRewards(cave: NonNullable<LittleFireSim["cave"]>): void {
    const cards = this.sim.caveRewardRects();
    const { x, y, w } = cards[0];
    this.bevelPanel({ x: x - 8, y: y - 24, w: w + 16, h: 107 }, { bg: "#182136", border: "#d9b078" });
    this.textC("CHOOSE ONE REWARD", x + w / 2, y - 15, "#ffd58c");
    cards.forEach((rect, i) => {
      const reward = cave.rewards[i];
      this.bevelPanel(rect, { bg: "#2b354c", border: "#657495" });
      this.text(`${i + 1}  ${reward.name.toUpperCase()}`, rect.x + 5, rect.y + 4, "#ffeac3");
      this.text(reward.effect.toUpperCase(), rect.x + 5, rect.y + 13, "#c7d4e6");
    });
  }

  /**
   * 3D voxel-block flames (shared `drawVoxelFlame`) drawn inside `fb` with
   * `glowPaint` so they depth-test against rocks/logs and bloom organically.
   */
  private drawVoxelFlames(cam: Cam3D): void {
    const s = this.sim, fb = this.fb;
    const nightK = clamp(fireLightAtten(s.daylight).bloom / 0.58, 0, 1);
    const windX = s.weather === "squall" ? -2.8 : s.weather === "breeze" ? -1.5 : s.weather === "snow" ? -1.2 : -0.45;
    this.forFires((wx, wy, _wz, size, heat, baseZ) => {
      drawVoxelFlame(fb, cam, {
        x: wx,
        y: wy,
        baseZ,
        size,
        heat,
        glowK: nightK,
        daylight: s.daylight,
        windX,
        t: s.t,
        calm: s.calm,
      });
    });
  }

  private treeMeshFor(tr: { id: number; x: number; y: number; kind: "oak" | "birch"; variant: number }, birch: Mesh3D[]): Mesh3D {
    let m = this.treeMesh.get(tr.id);
    if (m) return m;
    const s = this.sim;
    const species = speciesFor(tr.kind, s.zoneAt(tr.x, tr.y), Math.abs(tr.y - s.riverCenterY(tr.x)));
    const conifer = species === "broadleaf" && hash2(tr.id, 13, s.seed) < 0.36;
    const sp = conifer ? "pine" : species;
    const list = sp === "birch" ? birch : getFlora()[sp];
    m = list[tr.variant % list.length];
    this.treeMesh.set(tr.id, m);
    return m;
  }

  /** Every visible flame (campfire, NPC fires, torches, active rim beacon) with its size, heat, and base Z. */
  private forFires(fn: (wx: number, wy: number, wz: number, size: number, heat: number, baseZ: number) => void): void {
    const s = this.sim;
    const cozy = this.cozyBlend > 0.05;
    const df = this.detailFocus();
    const cx = df.x;
    const cy = df.y;
    const fireR = cozy ? (this.fb.gpuOnly ? 820 : 540) : (this.fb.gpuOnly ? 500 : PROP_RADIUS);
    const propR2 = fireR * fireR;
    if (s.fire.lit && s.fire.fuel > 0 && (s.fire.x - cx) ** 2 + (s.fire.y - cy) ** 2 <= propR2) {
      const pz = this.pitBaseZ(s.fire.x, s.fire.y);
      fn(s.fire.x, s.fire.y, pz + 7.5, 1, clamp(s.fire.fuel / FIRE_MAX, 0.25, 1), pz + 2.4);
    }
    for (const n of s.npcs) {
      if ((n.fireX - cx) ** 2 + (n.fireY - cy) ** 2 > propR2) continue;
      const pz = Math.max(n.fireZ, this.pitBaseZ(n.fireX, n.fireY));
      fn(n.fireX, n.fireY, pz + 6.8, n.level > 0 && n.stackFuel < 32 ? 0.62 : 0.75, 0.8, pz + 2.0);
    }
    if (s.rimNomad && (s.rimNomad.fireX - cx) ** 2 + (s.rimNomad.fireY - cy) ** 2 <= propR2) {
      const nm = s.rimNomad;
      const pz = Math.max(nm.fireZ, this.pitBaseZ(nm.fireX, nm.fireY));
      fn(nm.fireX, nm.fireY, pz + 6.6, 0.72, 0.85, pz + 2.0);
    }
    for (const tc of s.torches) {
      if ((tc.x - cx) ** 2 + (tc.y - cy) ** 2 > propR2) continue;
      fn(tc.x + 0.3, tc.y + 0.2, tc.z + 11.2, 0.44, 0.75, tc.z + 10.0);
    }
    if (s.edgeEvent && !s.edgeEvent.claimed && (s.edgeEvent.x - cx) ** 2 + (s.edgeEvent.y - cy) ** 2 <= propR2) {
      const ev = s.edgeEvent;
      fn(ev.x, ev.y, ev.z + 20, 0.48, 0.9, ev.z + 16);
    }
  }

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
      this.hasWxCam = false;
    }
    const playing = s.state === "play";
    const cx = playing ? s.hero.x : 0;
    const cy = playing ? s.hero.y : 8;
    if (this.hasWxCam) {
      const pOld = projectToScreen(cam, this.fb.w, this.fb.h, this.fb.w, this.fb.h, this.prevWxCamX, this.prevWxCamY, this.prevWxCamZ);
      const pNew = projectToScreen(cam, this.fb.w, this.fb.h, this.fb.w, this.fb.h, this.camSX, this.camSY, this.camSZ);
      if (pOld && pNew) this.weather.pan(pOld.x - pNew.x, pOld.y - pNew.y);
    }
    this.prevWxCamX = this.camSX;
    this.prevWxCamY = this.camSY;
    this.prevWxCamZ = this.camSZ;
    this.hasWxCam = true;

    const steps = wxRes.reset ? 1 : wxRes.steps;
    const pick = pickWeather(s.weather, playing ? s.zoneAt(s.hero.x, s.hero.y) : "clearing", playing ? this.heightAt(s.hero.x, s.hero.y) : 0, playing ? s.daylight : 1);
    const fxOn = !s.calm && playing && arcadeFx().weather;
    const type: WeatherType = !fxOn ? "none" : pick.type;
    const screenType: WeatherType = type === "firefly" ? "none" : type;
    const wind = s.weather === "squall" ? -0.9 : s.weather === "breeze" ? -0.5 : s.weather === "snow" ? -0.35 : -0.15;
    for (let i = 0; i < steps; i++) {
      this.weather.step(screenType, screenType === "none" ? 0 : pick.intensity, wind, this.fb.w, this.fb.h);
      this.fireflies.step(type === "firefly", cx, cy, 195, 1);
      this.wet = s.weather === "squall" ? Math.min(1, this.wet + 1 / 400) : Math.max(0, this.wet - 1 / 1200);
    }
  }

  private applyPost(): void {
    const fb = this.fb;
    this.post.apply(fb, this.postSettings());
  }

  /** The exact settings the CPU post stage uses; the GPU path mirrors them. */
  private postSettings(): { bloom: number; vignette: number; grain: number; seed: number } {
    const s = this.sim;
    const dark = 1 - s.daylight;
    const fx = arcadeFx();
    return { bloom: fx.bloom ? 0.38 + 0.34 * dark : 0, vignette: vignetteFor(s.calm ? 0.9 : 1.1), grain: s.calm || !fx.grain ? 0 : 180, seed: s.t >> 1 };
  }

  /**
   * GPU post (mobile Skia): blit the raw framebuffer, then let the backend do
   * bloom/vignette/grain. Any failure (or a backend without the hook) falls
   * back to the CPU path, which re-blits over the raw frame. The outcome is
   * latched per toggle so a broken backend costs one frame, not every frame.
   */
  private readonly acceptAcoustics = (probe: AcousticProbe, reflection: AcousticReflection | undefined) => {
    if (probe.impact) {
      if (this.sim.impactProbe === probe) this.sim.impactProbe = undefined;
      if (reflection) {
        const echo = { ...probe.impact, reflection };
        if (remainingEchoDelay(echo) !== undefined) this.sim.impactEcho = echo;
      }
      return;
    }
    const previous = this.sim.weaponReflection;
    const at = Date.now();
    if (reflection) {
      const gain = previous ? previous.gain * 0.25 + reflection.gain * 0.75 : reflection.gain;
      this.sim.acousticSample = { probe, reflection: { ...reflection, gain }, at };
    } else if (previous && previous.gain > 0.028) {
      this.sim.acousticSample = { probe, reflection: { ...previous, gain: previous.gain * 0.45 }, at };
    } else {
      this.sim.acousticSample = undefined;
    }
  };

  private probeWeaponAcoustics(): void {
    const s = this.sim, fx = arcadeFx();
    if (s.state !== "play" || (!fx.acoustics && fx.debug3d !== "acoustics")) return;
    const { x, y, z } = s.hero;
    const impact = s.impactProbe;
    if (impact?.impact && (impact.space !== (s.cave ?? s.hero) || Date.now() - impact.impact.at > MAX_ECHO_MS)) {
      s.impactProbe = undefined;
    }
    this.fb.gpuAcoustics = {
      probe: s.impactProbe ?? { source: [x, y, z + 11], listener: [x, y, z + 11], unitsPerMeter: 10, space: s.cave ?? s.hero },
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

  /** Per-tri grade + valley mist for this frame (before clearSky, which grades the sky too). */
  private configurePost(hr: number, hg: number, hb: number): void {
    const s = this.sim, fb = this.fb;
    const dark = 1 - s.daylight;
    const sun = rigSun(s.daylight, s.cycleTick / CYCLE_FRAMES);
    const warm = clamp((sun.r - sun.b) * 1.6, 0, 1);
    const dfp = this.detailFocus();
    const ground = s.state === "title" ? 0 : this.heightAt(dfp.x, dfp.y);
    fb.glowFloor = 275 + Math.round(s.daylight * 155);
    this.post.setGrade(fb, phaseGrade(s.daylight, warm));
    fb.mist = {
      r: hr, g: hg, b: hb,
      amount: 0.18 + 0.32 * dark + 0.2 * warm, top: ground + 1, depth: 14, near: 195,
      windX: s.calm ? 0 : s.t * 0.008, windY: s.calm ? 0 : s.t * 0.0035, patch: 0.45, lightGain: 0.85,
      clearings: this.clearings,
    };
  }

  /** Stamp mover/attack/magic wakes, static fire clearings, and ground footprints (slices 36/37/39). */
  private stepWakeAndPrints(): void {
    const s = this.sim;
    const wakeRes = this.wakeTick.tick(s.t, s.worldVersion);
    if (wakeRes.reset) {
      this.wake.clear();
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
      if (Math.abs(h.vx) + Math.abs(h.vy) > 0.15) {
        this.wake.stamp(h.x, h.y, h.vx, h.vy, 28, 1.0, 110, true);
      } else {
        // Keep grass & fog gently parted right around the standing hero too.
        this.wake.stamp(h.x, h.y, 0, 0, 15, 0.75, 18, false);
      }
      if (!s.isWater(h.x, h.y)) {
        const hz = this.heightAt(h.x, h.y);
        const localSnow = s.snowDepthAt(h.x, h.y);
        const meltMud = s.snowCover > 0.25 && localSnow < 0.15;
        const pk: FootprintKind | null =
          localSnow > 0.22 || hz > SNOW_LINE ? "snow" : this.wet > 0.22 || meltMud ? "mud" : s.zoneAt(h.x, h.y) === "crags" ? "ash" : null;
        if (pk) this.prints.record("hero", h.x, h.y, pk, 340);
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
        this.wake.stamp(e.x, e.y, 0, 0, 18, 0.65, 65, true);
        stamped++;
      }
      for (const p of s.projectiles) {
        if (p.cls === "magic") this.wake.stamp(p.x, p.y, p.vx * 0.4, p.vy * 0.4, 22, 0.85, 55, true);
      }
    }
    const stat = this.staticClearings;
    stat.length = 0;
    this.forFires((fx, fy, _fz, size, heat) => {
      stat.push({ x: fx, y: fy, r: (36 + heat * 24) * size, strength: Math.min(1, 0.88 * heat) });
    });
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

  private drawParticleFx(cam: Cam3D): void {
    const s = this.sim;
    for (const p of s.particles) {
      const kind = p.kind ?? "box";
      if (kind === "box" || kind === "ember" || kind === "smoke") continue;
      const sp = this.toScreen2D(cam, p.x, p.y, p.z);
      if (!sp) continue;
      if (kind === "spark") {
        const tail = this.toScreen2D(cam, p.x - p.vx * 3, p.y - p.vy * 3, p.z - p.vz * 3);
        if (tail) this.line(tail.x, tail.y, sp.x, sp.y, p.color, 0.9);
        else this.px(sp.x, sp.y, p.color, 2);
      } else if (kind === "firefly") {
        const tw = 0.35 + 0.65 * Math.abs(Math.sin(s.t * 0.25 + p.x * 0.11 + p.y * 0.07));
        this.circle(sp.x, sp.y, Math.max(1, p.size * tw), p.color, 0.35 + 0.6 * tw);
      } else if (kind === "leaf") {
        const sway = s.calm ? 0 : Math.round(Math.sin(s.t * 0.3 + p.x * 0.1 + p.y * 0.13) * 2);
        this.rect(sp.x + sway - 1, sp.y - 1, 2, 2, p.color);
      }
    }
  }

  /**
   * Grounding shadows for everything that stands on the terrain, draped over
   * the ground itself so slopes and trunks occlude correctly. Dithered via
   * the stipple flag for softness. Offset down-sun by day, pushed radially
   * away from the nearest lit fire at night.
   */
  private drawBlobShadows(cam: Cam3D): void {
    const s = this.sim;
    const day = s.daylight;
    const fires = [{ x: s.fire.x, y: s.fire.y, r: s.fireLightRadius, on: s.fire.lit && s.fire.fuel > 0 }];
    for (const n of s.npcs) fires.push({ x: n.fireX, y: n.fireY, r: n.fireRadius, on: true });
    if (s.rimNomad) fires.push({ x: s.rimNomad.fireX, y: s.rimNomad.fireY, r: s.rimNomad.fireRadius, on: true });
    const df = this.detailFocus();
    const cx = df.x;
    const cy = df.y;
    // Shadows stretch as the sun drops and swing around it: short at noon,
    // long toward dawn/dusk, following the orbital sun (or moon at night).
    const sun = rigSun(day, s.cycleTick / CYCLE_FRAMES);
    const stretch = 1 + (1 - clamp(sun.elev, 0, 1)) * 2.5;
    const hl = Math.hypot(sun.dirX, sun.dirY) || 1;
    const shX = (-sun.dirX / hl) * 4 * stretch, shY = (-sun.dirY / hl) * 4 * stretch;
    const splatRes = this.splatTick.tick(s.t, s.worldVersion);
    if (splatRes.reset) this.decals.clear();
    else if (splatRes.steps > 0) this.decals.step(splatRes.steps);
    this.decals.draw(this.fb, cam, this.heightFn, cx, cy, this.fb.gpuOnly ? 460 : PROP_RADIUS);
    // Shadow fans are dark paint: bypass the rig so they never get lit.
    const rig = this.fb.lights;
    // Real shadow maps (sun by day, moon by night, campfire atlas) replace
    // the painted fans whenever the GPU ran them last frame; the CPU path
    // and pre-first-frame keep blobs as the only grounding.
    if (this.fb.gpuOnly && this.fb.shadowActive) return;
    this.fb.setLights(null);
    const fireShadowK = fireLightAtten(day).shadow;
    const cast = (wx: number, wy: number, rad: number) => {
      castGroundShadow(this.fb, cam, wx, wy, rad, this.heightFn, shX, shY, { fires, fireShadowK });
    };
    const propR2 = PROP_RADIUS * PROP_RADIUS;
    cast(s.fire.x, s.fire.y, 10);
    cast(s.tent.x, s.tent.y, 14);
    for (const n of s.npcs) {
      if ((n.x - cx) ** 2 + (n.y - cy) ** 2 > propR2) continue;
      cast(n.x, n.y, 6);
    }
    if (s.rimNomad && (s.rimNomad.x - cx) ** 2 + (s.rimNomad.y - cy) ** 2 <= propR2) {
      cast(s.rimNomad.x, s.rimNomad.y, 6);
    }
    if (!s.cozyMode) for (const e of s.enemies) {
      if (e.hp <= 0 || (e.x - cx) ** 2 + (e.y - cy) ** 2 > propR2) continue;
      const rad = e.kind === "titan" ? 12 : e.kind === "brute" ? 8 : e.kind === "bat" ? Math.max(3.5, 6.5 - (e.altitude ?? 18) * 0.14) : 6;
      cast(e.x, e.y, rad);
    }
    for (const p of s.penguins) {
      if ((p.x - cx) ** 2 + (p.y - cy) ** 2 > propR2 || s.isWater(p.x, p.y)) continue;
      cast(p.x, p.y, 4);
    }
    cast(s.hero.x, s.hero.y, 7);
    for (const tc of s.torches) {
      if ((tc.x - cx) ** 2 + (tc.y - cy) ** 2 > propR2) continue;
      cast(tc.x, tc.y, 3);
    }
    for (const tr of s.trees) {
      if (tr.respawnTimer > 0 || (tr.x - cx) ** 2 + (tr.y - cy) ** 2 > propR2) continue;
      cast(tr.x, tr.y, 5);
    }
    for (const r of s.rocks) {
      if ((r.x - cx) ** 2 + (r.y - cy) ** 2 > propR2) continue;
      cast(r.x, r.y, 3 + r.scale * 2);
    }
    this.fb.setLights(rig);
  }

  /** Draw ground-draped slam windup telegraph rings and impact shockwaves inside `fb`. */
  private drawSlamRings(cam: Cam3D): void {
    const s = this.sim;
    if (s.cozyMode) return;
    const fb = this.fb;
    const hasWindup = s.enemies.some((e) => e.hp > 0 && ((e.slamWindup ?? 0) > 0 || !!e.windup || !!e.lungeTell ||
      !!e.warded || !!e.flying));
    if (!hasWindup && s.shockwaves.length === 0 && s.foeShots.length === 0) return;

    const rig = fb.lights;
    fb.setLights(null);
    fb.glowPaint = 185;
    fb.stipple = true;

    const ringHeight = s.cave ? (x: number, y: number) => s.surfaceZ(x, y) : this.heightFn;
    const drawGroundRing = (wx: number, wy: number, rIn: number, rOut: number, rCol: number, gCol: number, bCol: number, segs = 18) => {
      if (rOut <= rIn) return;
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        const x0i = wx + Math.cos(a0) * rIn, y0i = wy + Math.sin(a0) * rIn;
        const x1i = wx + Math.cos(a1) * rIn, y1i = wy + Math.sin(a1) * rIn;
        const x0o = wx + Math.cos(a0) * rOut, y0o = wy + Math.sin(a0) * rOut;
        const x1o = wx + Math.cos(a1) * rOut, y1o = wy + Math.sin(a1) * rOut;
        const z0i = ringHeight(x0i, y0i) + 0.85;
        const z1i = ringHeight(x1i, y1i) + 0.85;
        const z0o = ringHeight(x0o, y0o) + 0.85;
        const z1o = ringHeight(x1o, y1o) + 0.85;
        fb.drawTri(cam, x0i, y0i, z0i, x0o, y0o, z0o, x1o, y1o, z1o, rCol, gCol, bCol, false, null);
        fb.drawTri(cam, x0i, y0i, z0i, x1o, y1o, z1o, x1i, y1i, z1i, rCol, gCol, bCol, false, null);
      }
    };

    for (const e of s.enemies) {
      if (e.hp <= 0 || !e.slamWindup || e.slamWindup <= 0) continue;
      const slamR = e.slamRadius ?? 76;
      const u = clamp(1 - e.slamWindup / TITAN_SLAM_WINDUP, 0, 1);
      drawGroundRing(e.x, e.y, slamR - 3.5, slamR, 255, 72, 68);
      const fillR = slamR * u;
      drawGroundRing(e.x, e.y, Math.max(2, fillR - 4.5), fillR, 255, 170, 56);
    }

    for (const sw of s.shockwaves) {
      const k = clamp(sw.life / Math.max(1, sw.maxLife), 0, 1);
      drawGroundRing(sw.x, sw.y, Math.max(2, sw.r - 7), sw.r, Math.round(255 * k), Math.round(150 * k), Math.round(58 * k));
    }

    // Foe tells: each kind marks where its blow will land before it lands.
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      if (e.windup && e.windupMax) {
        const u = clamp(1 - e.windup / e.windupMax, 0, 1);
        if (e.aim) {
          // A spitter's glob: the splash it will leave, filling as it swells.
          drawGroundRing(e.aim.x, e.aim.y, SPIT_SPLASH - 2.5, SPIT_SPLASH, 255, 120, 48, 14);
          drawGroundRing(e.aim.x, e.aim.y, Math.max(0.5, SPIT_SPLASH * u - 3), SPIT_SPLASH * u, 255, 196, 90, 14);
        } else {
          const reach = STRIKE_REACH[e.kind];
          drawGroundRing(e.x, e.y, reach - 2, reach, 255, 72, 68, 16);
          drawGroundRing(e.x, e.y, Math.max(0.5, reach * u - 3), reach * u, 255, 170, 56, 16);
        }
      }
      if (e.lungeTell) {
        // The pounce lane, from the crouching stalker toward the hero.
        const dx = s.hero.x - e.x, dy = s.hero.y - e.y, d = Math.hypot(dx, dy) || 1;
        const ux = dx / d, uy = dy / d, len = Math.min(d + 10, 96) * (1 - e.lungeTell / 16 * 0.6);
        const half = 5, px = -uy * half, py = ux * half;
        const ax = e.x + ux * 8, ay = e.y + uy * 8, bx = e.x + ux * len, by = e.y + uy * len;
        const [cr, cg, cb] = e.cave ? [150, 240, 255] : [124, 245, 230];
        fb.drawTri(cam, ax + px, ay + py, ringHeight(ax, ay) + 0.9, bx + px, by + py, ringHeight(bx, by) + 0.9, bx - px, by - py, ringHeight(bx, by) + 0.9, cr, cg, cb, false, null);
        fb.drawTri(cam, ax + px, ay + py, ringHeight(ax, ay) + 0.9, bx - px, by - py, ringHeight(bx, by) + 0.9, ax - px, ay - py, ringHeight(ax, ay) + 0.9, cr, cg, cb, false, null);
      }
      if (e.flying && e.swoopPhase === "dive" && e.aim) {
        const r = 8 + 8 * clamp((e.swoopTimer ?? 0) / 48, 0, 1);
        drawGroundRing(e.aim.x, e.aim.y, r - 2.5, r, 255, 77, 158, 14);
      }
      if (e.warded) {
        const pulse = 10 + Math.sin(s.animT * 0.2 + e.id) * 1.2;
        drawGroundRing(e.x, e.y, pulse - 1.6, pulse, 201, 166, 255, 14);
      }
    }
    for (const shot of s.foeShots) {
      const u = clamp(shot.age / shot.life, 0, 1);
      drawGroundRing(shot.tx, shot.ty, SPIT_SPLASH - 2.5, SPIT_SPLASH, 255, 120, 48, 14);
      drawGroundRing(shot.tx, shot.ty, Math.max(0.5, SPIT_SPLASH * u - 3), SPIT_SPLASH * u, 255, 210, 110, 14);
    }

    // The glob itself, and a dark spot under each flier so its height reads.
    fb.stipple = false;
    for (const shot of s.foeShots) {
      const [r, g, b] = shot.cave ? [159, 241, 255] : [255, 170, 70];
      fb.drawBox(cam, shot.x - 2.2, shot.y - 2.2, shot.z - 2.2, shot.x + 2.2, shot.y + 2.2, shot.z + 2.2, r, g, b, false, 1);
    }
    fb.glowPaint = 0;
    fb.stipple = true;
    for (const e of s.enemies) {
      if (e.hp <= 0 || !e.flying) continue;
      const r = 4 + 3 * clamp(1 - (e.altitude ?? 18) / 30, 0, 1);
      drawGroundRing(e.x, e.y, 0.4, r, 14, 10, 20, 10);
    }

    fb.stipple = false;
    fb.glowPaint = 0;
    fb.setLights(rig);
  }

  private drawWaterGlints(cam: Cam3D): void {
    const s = this.sim;
    if (!s.fire.lit) return;
    const glintK = fireLightAtten(s.daylight).glint;
    if (glintK <= 0.08) return;
    const spots = [
      { x: s.fire.x, y: s.fire.y, a: 0.16 },
      ...s.npcs.map((n) => ({ x: n.fireX, y: n.fireY, a: 0.12 })),
      ...(s.rimNomad ? [{ x: s.rimNomad.fireX, y: s.rimNomad.fireY, a: 0.12 }] : []),
      ...s.torches.map((tc) => ({ x: tc.x, y: tc.y, a: 0.1 })),
    ];
    const fl = s.calm ? 1 : 0.8 + 0.2 * Math.sin(s.t * 0.5);
    for (const g of spots) {
      const ry = s.riverCenterY(g.x);
      const hw = s.riverHalfWidth(g.x);
      // Only fires near the water throw a reflection.
      if (Math.abs(g.y - ry) > hw + 130) continue;
      const sp = this.toScreen2D(cam, g.x, ry, -1);
      if (!sp) continue;
      const w = 2.5 + hw * 0.03;
      this.rect(sp.x - w / 2, sp.y, w, 26 * fl, "#ffb347", g.a * fl * glintK);
      this.rect(sp.x - w / 4, sp.y, w / 2, 40 * fl, "#ffd9a0", g.a * 1.2 * fl * glintK);
    }
  }

  private knockdownPose(pose: RigPose): number {
    const remaining = this.sim.hero.knockdownTimer;
    if (remaining <= 0) return 0;
    const down = Math.min(clamp((45 - remaining) / 8, 0, 1), clamp(remaining / 18, 0, 1));
    pose.parts[1].pitch = -0.35 * down;
    pose.parts[2].pitch = -0.2 * down;
    pose.parts[4].pitch = -0.6 * down;
    pose.parts[5].pitch = -0.5 * down;
    pose.lift = 0;
    return down;
  }

  private drawKnockdownStars(cam: Cam3D): void {
    const s = this.sim;
    if (s.hero.knockdownTimer > 0) {
      const sp = this.toScreen2D(cam, s.hero.x, s.hero.y, s.hero.z + 12);
      if (sp) {
        for (let i = 0; i < 3; i++) {
          const a = s.t * 0.24 + (i * Math.PI * 2) / 3;
          const sx = sp.x + Math.cos(a) * 7;
          const sy = sp.y + Math.sin(a) * 3 - 4;
          this.px(sx, sy, i % 2 ? "#fff2a0" : "#ffb347", 2);
        }
      }
    }
  }

  private drawEnemyHealthBars(cam: Cam3D): void {
    const s = this.sim;
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      const sp = this.toScreen2D(cam, e.x, e.y, e.z + (e.kind === "titan" ? 34 : 24));
      if (!sp) continue;
      const w = e.kind === "titan" ? 32 : e.kind === "brute" ? 24 : 16;
      this.rect(sp.x - w / 2 - 1, sp.y - 1, w + 2, 4, INK, 0.85);
      this.rect(sp.x - w / 2, sp.y, Math.round((w * e.hp) / e.maxHp), 2, e.isBoss ? "#ff7242" : "#ff4d6d");
      if (e.isBoss) {
        this.textC(e.caveBoss?.name.toUpperCase() ?? "CINDER TITAN", sp.x, sp.y - 8, "#ffb347");
      } else if (e.taskTitle && Math.hypot(e.x - s.hero.x, e.y - s.hero.y) < 140) {
        this.textC(PixelPainter.clip(e.taskTitle, 14), sp.x, sp.y - 8, e.accent);
      }
    }
  }

  private drawWorldOverlays(cam: Cam3D): void {
    const s = this.sim;
    if (s.npcUnlock || s.npcTrade) return;
    if (s.cozyMode) {
      for (const p of s.pops) {
        const sp = this.toScreen2D(cam, p.x, p.y, p.z);
        if (sp) this.textC(p.text, sp.x, sp.y, p.color);
      }
      return;
    }

    const entrance = s.caveEntrance;
    if (entrance && s.phase === "day" && !s.hasAttemptedCave &&
        Math.hypot(entrance.x - s.hero.x, entrance.y - s.hero.y) < 125) {
      const point = this.toScreen2D(cam, entrance.x, entrance.y, entrance.z + 34);
      if (point) {
        const label = "OPEN CAVERN";
        const width = textWidth(label) + 10;
        const x = clamp(point.x, width / 2, this.W - width / 2);
        this.rect(x - width / 2, point.y - 3, width, 11, "#13283e", 0.92);
        this.textC(label, x, point.y, "#c3f5ff");
      }
    }

    // Damaged tree health bars
    for (const tr of s.trees) {
      if (tr.respawnTimer > 0 || tr.hp >= tr.maxHp) continue;
      const sp = this.toScreen2D(cam, tr.x, tr.y, tr.z + 28);
      if (!sp) continue;
      const w = 18;
      this.rect(sp.x - w / 2 - 1, sp.y - 1, w + 2, 4, INK, 0.85);
      this.rect(sp.x - w / 2, sp.y, Math.round((w * tr.hp) / tr.maxHp), 2, "#a8e05f");
    }

    // Wanderer NPC name tags, upgrade tier/stack badges & dialogue speech bubbles
    for (const n of s.npcs) {
      if (Math.hypot(n.x - s.hero.x, n.y - s.hero.y) > 210) continue;
      const sp = this.toScreen2D(cam, n.x, n.y, n.z + 24);
      if (!sp) continue;
      const stackTag = n.level > 0 ? ` (${Math.ceil(n.stackFuel)}%)` : "";
      const tag = n.level > 0 ? `${n.name} · LV${n.level}${stackTag}` : `${n.name} · ${n.title}`;
      this.textC(tag, sp.x, sp.y - 4, n.level > 0 && n.stackFuel < 32 ? "#ff9e44" : n.accent);

      if (n.sayTimer > 0 || Math.hypot(n.fireX - s.hero.x, n.fireY - s.hero.y) < 62) {
        this.speechBubble(sp.x, sp.y - 18, n.say, {
          border: n.accent,
          borderAlpha: 0.6,
          alpha: 0.88,
          elapsed: n.sayTimer > 0 ? Math.max(0, n.sayDuration - n.sayTimer) : s.t,
          loop: n.sayTimer === 0,
          calm: s.calm,
        });
      }
    }

    // Bram the Rim Peddler name tag & ticker bubble
    if (s.rimNomad && Math.hypot(s.rimNomad.x - s.hero.x, s.rimNomad.y - s.hero.y) <= 220) {
      const nm = s.rimNomad;
      const sp = this.toScreen2D(cam, nm.x, nm.y, nm.z + 24);
      if (sp) {
        const tag = `${nm.name} · ${nm.tradedToday ? "TRADED" : nm.offerLabel}`;
        this.textC(tag, sp.x, sp.y - 4, nm.accent);
        if (nm.sayTimer > 0 || Math.hypot(nm.fireX - s.hero.x, nm.fireY - s.hero.y) < 68) {
          this.speechBubble(sp.x, sp.y - 18, nm.say, {
            border: nm.accent,
            borderAlpha: 0.65,
            alpha: 0.88,
            elapsed: nm.sayTimer > 0 ? Math.max(0, nm.sayDuration - nm.sayTimer) : s.t,
            loop: nm.sayTimer === 0,
            calm: s.calm,
          });
        }
      }
    }

    // Active daytime map-edge anomaly floating label
    if (s.edgeEvent && !s.edgeEvent.claimed && Math.hypot(s.edgeEvent.x - s.hero.x, s.edgeEvent.y - s.hero.y) < 220) {
      const ev = s.edgeEvent;
      const sp = this.toScreen2D(cam, ev.x, ev.y, ev.z + 26);
      if (sp) this.textC(`${ev.title} (${ev.rewardLabel})`, sp.x, sp.y - 4, ev.accent);
    }

    this.drawEnemyHealthBars(cam);

    this.drawKnockdownStars(cam);

    // Bridge project sign labels when near a crossing
    for (const b of s.bridges) {
      if (Math.hypot(b.x - s.hero.x, b.y - s.hero.y) > 130) continue;
      const sp = this.toScreen2D(cam, b.x, b.y, 22);
      if (sp) {
        this.textC(PixelPainter.clip(b.projectName, 16), sp.x, sp.y - 4, b.accent);
      }
    }

    // Floating pop texts
    for (const p of s.pops) {
      const sp = this.toScreen2D(cam, p.x, p.y, p.z);
      if (sp) this.textC(p.text, sp.x, sp.y, p.color);
    }

  }

  private drawNpcUnlock({ npc, reward }: NpcUnlock, bottom: HudRow): void {
    const w = Math.min(236, bottom.rx - bottom.lx);
    const x = Math.round(bottom.cx - w / 2);
    const chars = Math.max(1, Math.floor((w - 20) / ADVANCE));
    const title = wrap(`${npc.name} · ${npc.title}`, chars);
    const speech = wrap(npc.say, chars);
    const upgrade = wrap(`${npc.upgradeLabel.split(" (")[0]} · TIER ${npc.level}`, chars);
    const stats = wrap(reward, chars);
    const hint = wrap(this.sim.inputMode === "touch" ? "TAP TO CONTINUE" : "CLICK OR ENTER TO CONTINUE", chars);
    const lineH = 9;
    const h = 25 + (title.length + speech.length + upgrade.length + stats.length + hint.length) * lineH;
    const y = bottom.y - h - 3;
    this.bevelPanel({ x, y, w, h }, { bg: "#171614", border: "#9c7954", accentBar: npc.accent, cut: 3 });
    let ty = y + 9;
    for (const line of title) { this.text(line, x + 10, ty, npc.accent); ty += lineH; }
    ty += 3;
    for (const line of speech) { this.text(line, x + 10, ty, "#fff0d3"); ty += lineH; }
    this.rect(x + 10, ty + 1, w - 20, 1, "#9c7954", 0.55);
    ty += 6;
    for (const line of upgrade) { this.text(line, x + 10, ty, "#ffd58c"); ty += lineH; }
    for (const line of stats) { this.text(line, x + 10, ty, "#fff0d3"); ty += lineH; }
    ty += 4;
    for (const line of hint) { this.textC(line, bottom.cx, ty, "#d5c1a4"); ty += lineH; }
  }

  private drawNpcTrade(npc: WandererCamp): void {
    const s = this.sim;
    const layout = s.npcTradeLayout();
    const { x, y, w } = layout.panel;
    const options = s.npcTradeOptions(npc);
    const keyHints = s.inputMode === "pointer";
    const upgrade = options.upgrade;
    const topup = options.topup;
    const stack = Math.ceil(npc.stackFuel / npc.stackMax * 100);
    this.bevelPanel(layout.panel, { bg: "#171614", border: "#9c7954", accentBar: npc.accent, cut: 3 });
    this.text(npc.name, x + 9, y + 9, npc.accent);
    const wood = `PACK ${s.hero.wood}W`;
    this.text(wood, x + w - 9 - textWidth(wood), y + 9, "#fff0d3");
    const craft = `${npc.upgradeLabel.split(" (")[0]} · TIER ${npc.level}/${npc.maxLevel}`;
    this.text(PixelPainter.clip(craft, Math.floor((w - 18) / ADVANCE)), x + 9, y + 21, "#fff0d3");
    const refill = Math.round(topup.gain / npc.stackMax * 100);
    const stackLabel = npc.level === 0 ? "UNLOCK A TIER TO START THE STACK"
      : topup.available ? `STACK ${stack}% · TOP UP +${refill}%` : `STACK ${stack}%`;
    this.text(stackLabel, x + 9, y + 33, "#d5c1a4");

    this.bevelButton(layout.upgrade, upgrade.available ? `UPGRADE ${upgrade.cost}W` : "TIER MAXED", {
      bg: "#4d3828", accent: "#efbd78", disabled: !upgrade.enabled, keyBadge: keyHints && upgrade.enabled ? "1" : null,
    });
    this.bevelButton(layout.topup, npc.level > 0 && !topup.available ? "STACK FULL" : `TOP UP ${topup.cost}W`, {
      bg: "#334a38", accent: "#9ecc8a", disabled: !topup.enabled, keyBadge: keyHints && topup.enabled ? "2" : null,
    });
    this.pill(layout.close, keyHints ? "CLOSE · ESC" : "CLOSE", { border: "#65584c", fg: "#d5c1a4" });
  }

  private drawHud(cam: Cam3D): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    if (s.npcUnlock) {
      this.drawNpcUnlock(s.npcUnlock, f.bottom);
      return;
    }

    if (s.npcTrade) {
      this.drawNpcTrade(s.npcTrade);
      return;
    }

    // Ambient Cozy Mode: hide all combat HUD clutter and leave only a subtle return caption
    if (s.cozyMode) {
      const hint = s.inputMode === "pointer" ? "COZY BY THE FIRE · CLICK OR ESC TO RETURN" : "COZY BY THE FIRE · TAP TO RETURN";
      const tw = textWidth(hint);
      const pw = Math.min(f.content.rx - f.content.lx, tw + 14);
      const px = Math.round(f.content.cx - pw / 2);
      const py = f.bottom.y - 16;
      this.rect(px, py, pw, 12, INK, 0.55);
      this.textC(hint, f.content.cx, py + 3, "#ffe8b0");
      return;
    }

    const lx = f.top.lx, rx = f.top.rx, ty = f.top.y;

    this.band(0, ty + 24, 0.65);

    const phaseCol = s.phase === "day" ? "#fff2a0" : s.phase === "dusk" ? "#ff9e44" : "#8fb8ff";
    const weatherTag = s.weather === "snow" ? " · SNOW" : s.weather === "squall" ? " · RAIN" : s.weather === "breeze" ? " · WIND" : "";
    const phaseLabel = `DAY ${s.day} · ${s.phase.toUpperCase()}${weatherTag}`;
    this.circle(lx + 3, ty + 3, 3, phaseCol);
    this.text(phaseLabel, lx + 9, ty + 1, phaseCol);
    if (s.frozen) {
      const hint = s.inputMode === "pointer" ? "FROZEN \u00b7 N = PHASE" : "FROZEN \u00b7 TAP BAR = PHASE";
      this.text(hint, lx + 9 + textWidth(phaseLabel) + 5, ty + 1, "#ff4d6d");
    }

    const sc = String(s.score).padStart(5, "0");
    this.text(sc, rx - textWidth(sc), ty + 1, "#fff2a0");

    // Second row: Fire Fuel Bar, Wood Count, Hero HP
    const fireBarW = 48;
    const fireCol = !s.fire.lit ? "#8b98bc" : s.fire.fuel < 25 ? "#ff4d6d" : "#ff9e44";
    this.text("FIRE", lx, ty + 10, fireCol);
    this.rect(lx + 19, ty + 11, fireBarW, 4, "#151c2e");
    const fuelW = s.fire.lit ? Math.round((fireBarW * clamp(s.fire.fuel, 0, s.fire.maxFuel)) / s.fire.maxFuel) : 0;
    this.rect(lx + 19, ty + 11, fuelW, 4, fireCol);

    const woodFull = s.hero.wood >= s.hero.maxWood;
    const woodStr = `WOOD ${s.hero.wood}/${s.hero.maxWood}`;
    this.text(woodStr, lx + 72, ty + 10, woodFull ? "#ffb347" : "#d9b078");

    this.drawHudHealth(rx, ty + 10);

    // Day-to-night cycle progress bar
    const frac = clamp(s.cycleTick / CYCLE_FRAMES, 0, 1);
    const barW = rx - lx;
    this.rect(lx, ty + 18, barW, 2, "#151c2e");
    this.rect(lx, ty + 18, Math.round(barW * frac), 2, phaseCol);
    this.rect(lx + Math.round(barW * DUSK_FRAC), ty + 17, 1, 4, "#ff9e44");
    this.rect(lx + Math.round(barW * NIGHT_FRAC), ty + 17, 1, 4, "#ff4d6d");

    // Compass Strip + HERO character sheet button + MAP button (hidden on the
    // death panel so the retry dock owns the bottom and taps can't mis-hit).
    if (s.state !== "over") {
      const sb2 = s.sheetButtonRect();
      const mb = s.mapButtonRect();
      this.drawCompassStrip(cam, lx, rx, ty + 23);
      this.pill(sb2, "HERO", { active: s.showSheet, fg: "#fff2a0", border: "#ffb347" });
      this.pill(mb, "MAP", { active: s.showMap, fg: "#c7e4ff", border: "#c7e4ff" });
    }

    const boss = this.drawBossBar(f, ty + 39, "CINDER TITAN");

    if (s.bannerTimer > 0) {
      this.bannerBar(boss ? ty + 55 : ty + 38, s.bannerText, s.bannerColor, 0.6, 38, f.content.cx, {
        elapsed: Math.max(0, s.bannerDuration - s.bannerTimer),
        calm: s.calm,
        lx: f.content.lx,
        rx: f.content.rx,
      });
    }

    // Death panel owns the bottom of the screen: no feed/prompt buttons or
    // action dome under the retry dock.
    if (s.state === "over") return;

    // Claim Edge Event, Trade Bram, Trade/Top-up NPC, Feed/Light Main Fire, OR Place Portable Torch button
    const ev = s.nearbyEdgeEvent;
    const nomad = s.nearbyRimNomad;
    const npc = s.nearbyNpc;
    const kbE = s.inputMode === "pointer" ? "E" : null;
    if (s.canEnterCave) {
      this.bevelButton(s.feedButtonRect(), "ENTER CAVERN", {
        bg: "#293e5b", accent: "#a8d7ff", fg: "#eff8ff", keyBadge: kbE, depth: 3,
      });
    } else if (ev) {
      const fb = s.feedButtonRect();
      this.bevelButton(fb, `CLAIM ${ev.rewardLabel}`, {
        shape: "chamfer",
        bg: "#265a7a",
        accent: ev.accent,
        fg: "#fff2a0",
        keyBadge: kbE,
        pulse: ((s.t >> 4) & 1) === 1,
        depth: 3,
      });
    } else if (nomad) {
      const fb = s.feedButtonRect();
      const canBuy = !nomad.tradedToday && s.hero.wood >= nomad.offerCost;
      const label = nomad.tradedToday ? "BRAM: TRADED TODAY" : `${nomad.offerLabel} (${nomad.offerCost}W)`;
      this.bevelButton(fb, label, {
        shape: "chamfer",
        bg: canBuy ? "#3e2758" : "#222a3d",
        accent: canBuy ? nomad.accent : "#5b6b82",
        fg: canBuy ? "#fff2a0" : "#8b98bc",
        keyBadge: canBuy ? kbE : null,
        disabled: !nomad.tradedToday && !canBuy,
        depth: 3,
      });
    } else if (npc) {
      const fb = s.feedButtonRect();
      this.bevelButton(fb, `TRADE WITH ${npc.name}`, {
        shape: "chamfer", bg: "#255372", accent: npc.accent, fg: "#fff2a0", keyBadge: kbE, depth: 3,
      });
    } else if (s.canFeedFire) {
      const fb = s.feedButtonRect();
      const label = !s.fire.lit
        ? s.inputMode === "pointer" ? "LIGHT FIRE" : "TAP: LIGHT FIRE"
        : s.inputMode === "pointer" ? "FEED FIRE +1W" : "TAP: FEED FIRE";
      this.bevelButton(fb, label, { shape: "chamfer", bg: "#7e401c", accent: "#ffb347", fg: "#fff2a0", keyBadge: kbE, depth: 3 });
    } else if (s.canPlaceTorch) {
      const fb = s.feedButtonRect();
      this.bevelButton(fb, "PLACE TORCH (2W)", { shape: "chamfer", bg: "#6c3f1c", accent: "#ffb347", fg: "#fff2a0", keyBadge: kbE, depth: 3 });
    } else if (s.nearbyCozyPenguin) {
      const fb = s.feedButtonRect();
      this.bevelButton(fb, "SIT WITH PENGUIN", { shape: "chamfer", bg: "#24465e", accent: "#c7e4ff", fg: "#fff2a0", keyBadge: kbE, depth: 3 });
    }

    this.drawActionButton();
  }

  private drawHudHealth(rx: number, y: number): void {
    const hp = this.sim.hero.hp;
    const label = `HP ${Math.ceil(hp)}`;
    this.text(label, rx - textWidth(label), y, hp < 35 ? "#ff4d6d" : "#8dff9a");
  }

  private drawBossBar(hud: ReturnType<typeof hudFrame>, y: number, name: string): boolean {
    const s = this.sim;
    const boss = s.enemies.find(e => e.isBoss && e.hp > 0);
    if (!boss) return false;
    const width = Math.min(168, hud.content.rx - hud.content.lx - 8);
    const x = Math.round(hud.content.cx - width / 2);
    const windup = (boss.slamWindup ?? 0) > 0;
    const charging = (boss.chargeTimer ?? 0) > 0;
    const hpColor = boss.caveBoss?.color ?? (windup && ((s.t >> 2) & 1) ? "#ffb347" : boss.enraged ? "#ff3b2f" : "#ff5a2a");
    const label = boss.caveBoss?.name.toUpperCase() ?? (name + (windup ? " · SLAM!" : charging ? " · CHARGE!" : boss.enraged ? " · ENRAGED" : ""));
    const hp = `${Math.ceil(boss.hp)}/${boss.maxHp}`;
    this.text(label, x, y, windup ? "#ffb347" : boss.enraged ? "#ff6b4a" : "#ff8d5c");
    this.text(hp, x + width - textWidth(hp), y, "#fff2a0");
    this.rect(x - 1, y + 7, width + 2, 5, INK, 0.9);
    this.rect(x, y + 8, Math.max(2, Math.round(width * clamp(boss.hp / boss.maxHp, 0, 1))), 3, hpColor);
    if (boss.caveAttack) this.textC(boss.caveAttack.shape.toUpperCase(), hud.content.cx, y + 15, hpColor);
    return true;
  }

  private drawActionButton(): void {
    const s = this.sim;
    const ab = s.actionButtonRect();
    const spec = HERO_SPECS[s.heroClass];
    const target = s.findActionTarget();
    const down = s.hero.knockdownTimer > 0;
    const actLabel = down ? "DOWN" : s.canDrainCaveLake ? "DRAIN" : target?.kind === "enemy" ? "ATK" : target?.kind === "tree" ? "CHOP" : s.nearbyCrackedWall ? "BREAK" : s.heroClass === "magic" ? "CAST" : s.heroClass === "range" ? "SHOT" : "AXE";
    this.bevelButton(ab, actLabel, {
      shape: "dome",
      bg: down ? "#38202a" : target?.kind === "enemy" ? "#8c2c3c" : "#245874",
      accent: down ? "#ff7242" : target?.kind === "enemy" ? "#ff7a8a" : spec.accent,
      fg: down ? "#ffb347" : "#ffffff",
      subLabel: down ? "---" : s.inputMode === "pointer" ? "SPC" : "TAP",
      subFg: down ? "#ff8d5c" : "#d8f2ff",
      disabled: down,
      active: !down && s.hero.swingTimer > 0,
      depth: 3,
    });
  }

  /**
   * Compass strip below the HUD: pins Home Camp, the 4 Wanderer NPC fires, and any active Edge Event
   * along the camera's ground-plane bearing.
   */
  private drawCompassStrip(cam: Cam3D, lx: number, rx: number, y: number): void {
    const s = this.sim;
    const markers = [
      {
        x: s.fire.x,
        y: s.fire.y,
        label: `CAMP ${Math.round(s.heroFireDist / 10)}M`,
        col: s.fire.fuel < 35 ? "#ff4d6d" : "#ffb347",
        hot: s.heroFireDist > 90 || s.phase !== "day" || s.fire.fuel < 40,
        showLabel: s.heroFireDist > 85,
      },
      ...s.npcs.map((n) => {
        const d = Math.hypot(n.fireX - s.hero.x, n.fireY - s.hero.y);
        const low = n.level > 0 && n.stackFuel < 32;
        return {
          x: n.fireX,
          y: n.fireY,
          label: `${n.name} ${Math.round(d / 10)}M`,
          col: low ? "#ff9e44" : n.accent,
          hot: low || (s.phase === "day" && s.hero.wood >= s.npcUpgradeCost(n) && n.level < n.maxLevel),
        };
      }),
    ];
    if (s.caveEntrance && !s.hasAttemptedCave && s.phase === "day") {
      markers.push({ ...s.caveEntrance, label: "OPEN CAVE", col: "#a8eaff", hot: true, showLabel: true });
    }
    if (s.edgeEvent && !s.edgeEvent.claimed) {
      const d = Math.hypot(s.edgeEvent.x - s.hero.x, s.edgeEvent.y - s.hero.y);
      markers.push({
        x: s.edgeEvent.x,
        y: s.edgeEvent.y,
        label: `${s.edgeEvent.dirLabel} ${Math.round(d / 10)}M`,
        col: s.edgeEvent.accent,
        hot: true,
        showLabel: true,
      });
    }
    if (s.rimNomad) {
      const nm = s.rimNomad;
      const d = Math.hypot(nm.fireX - s.hero.x, nm.fireY - s.hero.y);
      markers.push({
        x: nm.fireX,
        y: nm.fireY,
        label: `BRAM ${Math.round(d / 10)}M`,
        col: nm.accent,
        hot: !nm.tradedToday && s.hero.wood >= nm.offerCost,
        showLabel: !nm.tradedToday && d < 520,
      });
    }
    for (const e of s.enemies) {
      if (!e.isBoss || e.hp <= 0) continue;
      const d = Math.hypot(e.x - s.hero.x, e.y - s.hero.y);
      markers.push({
        x: e.x,
        y: e.y,
        label: `BOSS ${Math.round(d / 10)}M`,
        col: "#ff5a2a",
        hot: true,
        showLabel: true,
      });
    }
    this.drawCompass(y, lx, rx, cam, markers, s.hero.x, s.hero.y, s.calm, s.t, 22, 0.22);
  }

  /**
   * Top-down Forest Map (`M` or `MAP` button), pausing the clock while open:
   * - River & two project bridges (+ watchfire status)
   * - Standing trees (green dots) vs. chopped regrowing stumps (brown dots)
   * - Central campfire & its light ring
   * - Four Wanderer NPC fires, their upgrade levels & wood stacks
   * - Active daytime Edge Event beacon
   * - Hero position & active night enemies
   */
  /**
   * The cave map (`M` or the MAP button underground): the floor the hero has
   * seen, coloured by route in the same colours as each route's wall lights,
   * so loops and levels read as a system. Side tunnels and high roads the
   * hero has glimpsed are drawn faintly the rest of their way. North is up;
   * dragging or W/S scrolls it.
   */
  /**
   * The crypt's traps and their tells: a raised, cracked flag for a plate;
   * dart slots in the wall, a lane that glows red between the click and the
   * darts; a grate whose spike tips show before they shoot up; and the boulder.
   */
  private drawCaveTraps(cam: Cam3D, cave: NonNullable<LittleFireSim["cave"]>): void {
    const s = this.sim, fb = this.fb, hero = s.hero;
    const [fr, fg, fbl] = cave.style.floor;
    // Traps keep their rhythm in calm mode too: it is how they are read.
    const t = s.animT;
    const near = (x: number, y: number) => Math.abs(x - hero.x) < 190 && Math.abs(y - hero.y) < 220;
    for (const trap of cave.traps) {
      for (const { x, y, z } of trap.plates) {
        if (!near(x, y)) continue;
        const down = trap.state !== "armed";
        const lift = down ? 0.12 : 0.7;
        const shade = down ? -16 : 10;
        fb.drawBox(cam, x + 1.5, y + 1.5, z, x + 10.5, y + 10.5, z + lift, fr + shade, fg + shade, fbl + shade);
        // The cracks that give it away.
        fb.drawBox(cam, x + 3, y + 5.6, z + lift, x + 8.5, y + 6.4, z + lift + 0.05, fr - 30, fg - 30, fbl - 30);
        fb.drawBox(cam, x + 6.6, y + 3, z + lift, x + 7.4, y + 6, z + lift + 0.05, fr - 30, fg - 30, fbl - 30);
      }
      if (trap.kind === "darts" && trap.lane.length) {
        const first = trap.lane[0], last = trap.lane[trap.lane.length - 1];
        if (!near((first.x + last.x) / 2, first.y)) continue;
        const z = first.z;
        const wallX = trap.side > 0 ? last.x + CAVE_TILE : first.x;
        const farX = trap.side > 0 ? first.x : last.x + CAVE_TILE;
        // Three dark slots in the wall at waist height.
        for (const dy of [3, 6, 9]) {
          fb.drawBox(cam, wallX - 0.4, first.y + dy - 0.8, z + 6, wallX + 0.4, first.y + dy + 0.8, z + 7.6, 24, 20, 20);
        }
        if (trap.state === "fuse") {
          const pulse = s.calm ? 1 : 0.6 + 0.4 * Math.sin(t * 0.5);
          fb.glowPaint = Math.round(170 * pulse);
          fb.drawBox(cam, Math.min(wallX, farX), first.y + 4.5, z + 0.05, Math.max(wallX, farX), first.y + 7.5, z + 0.2,
            255, 90, 70, false, 0.5 * pulse);
          fb.glowPaint = 0;
        } else if (trap.state === "firing") {
          const u = 1 - trap.timer / DART_FLIGHT;
          const span = Math.abs(farX - wallX), dir = trap.side > 0 ? -1 : 1;
          const lo = Math.min(wallX, farX), hi = Math.max(wallX, farX);
          fb.drawBox(cam, lo, first.y + 4.5, z + 0.05, hi, first.y + 7.5, z + 0.2, 200, 70, 55);
          for (const [i, dy] of [2.5, 6, 9.5].entries()) {
            const along = Math.min(span, (u * 1.5 - i * 0.15) * span);
            if (along <= 0) continue;
            const tip = wallX + dir * along, tail = tip - dir * Math.min(along, 12);
            // A pale streak behind, the shaft, and a bright head.
            fb.glowPaint = 120;
            fb.drawBox(cam, Math.min(tail, tip), first.y + dy - 0.3, z + 6.7, Math.max(tail, tip), first.y + dy + 0.3, z + 7.3, 255, 236, 200, false, 0.4);
            fb.glowPaint = 0;
            fb.drawBox(cam, Math.min(tip, tip - dir * 6), first.y + dy - 0.7, z + 6.3, Math.max(tip, tip - dir * 6), first.y + dy + 0.7, z + 7.7, 92, 70, 52);
            fb.drawBox(cam, Math.min(tip, tip - dir * 2), first.y + dy - 0.9, z + 6.1, Math.max(tip, tip - dir * 2), first.y + dy + 0.9, z + 7.9, 225, 225, 235);
          }
        }
        continue;
      }
      if (trap.kind === "spikes") {
        const rise = spikeRise(trap, t);
        for (const { x, y, z } of trap.lane) {
          if (!near(x, y)) continue;
          fb.drawBox(cam, x + 1, y + 1, z, x + 11, y + 11, z + 0.25, 46, 42, 44);
          if (rise <= 0) continue;
          const h = rise * 12;
          for (let i = 0; i < 9; i++) {
            const px = x + 2.5 + (i % 3) * 3.5, py = y + 2.5 + Math.floor(i / 3) * 3.5;
            fb.drawBox(cam, px - 0.6, py - 0.6, z, px + 0.6, py + 0.6, z + h, 150, 150, 160);
            fb.drawBox(cam, px - 0.3, py - 0.3, z + h, px + 0.3, py + 0.3, z + h + 1.2, 205, 205, 215);
          }
        }
        continue;
      }
      if (trap.kind === "boulder") this.drawTrapBoulder(cam, trap);
      else if (trap.kind === "blade" && near(trap.lane[0].x + 12, trap.lane[0].y)) this.drawTrapBlade(cam, trap, t);
      else if (trap.kind === "collapse" && near(trap.lane[0].x + 18, trap.lane[0].y)) this.drawTrapCollapse(cam, trap, [fr, fg, fbl]);
    }
  }

  /** A beam across the stair, an iron arm, and a crescent blade at the end of it. */
  private drawTrapBlade(cam: Cam3D, trap: CaveTrap, t: number): void {
    const fb = this.fb;
    const first = trap.lane[0], last = trap.lane[trap.lane.length - 1];
    const swing = bladeSwing(trap, t);
    const top = first.z + BLADE_PIVOT;
    fb.drawBox(cam, first.x - 2, swing.y - 1.6, top, last.x + CAVE_TILE + 2, swing.y + 1.6, top + 3, 74, 56, 42);
    fb.drawRibbon(cam, swing.pivotX, swing.y, top, swing.x, swing.y, swing.z, 1.2, 70, 68, 72, 255);
    // Along the arm (d, away from the pivot) and across it (p), in the x–z plane.
    const dx = Math.sin(swing.angle), dz = -Math.cos(swing.angle);
    const px = Math.cos(swing.angle), pz = Math.sin(swing.angle);
    const at = (along: number, across: number): [number, number, number] =>
      [swing.x + dx * along + px * across, swing.y, swing.z + dz * along + pz * across];
    const tipA = at(-1.5, 6), tipB = at(-1.5, -6), belly = at(3.5, 0), inner = at(0.6, 0);
    fb.drawTri(cam, ...tipA, ...belly, ...inner, 196, 200, 210, true, null, 0, 0.8, 24);
    fb.drawTri(cam, ...inner, ...belly, ...tipB, 196, 200, 210, true, null, 0, 0.8, 24);
    // The edge catches the light.
    fb.drawRibbon(cam, ...tipA, ...belly, 0.5, 236, 240, 248, 255);
    fb.drawRibbon(cam, ...belly, ...tipB, 0.5, 236, 240, 248, 255);
  }

  /**
   * Cracked flags: a jagged break across the patch while it holds; the flags
   * shaking loose once trodden on; rubble in the pit after.
   */
  private drawTrapCollapse(cam: Cam3D, trap: CaveTrap, [fr, fg, fbl]: readonly number[]): void {
    const fb = this.fb, s = this.sim;
    const { x, y, z } = trap.lane[0];
    if (trap.state === "spent") {
      for (const [i, cell] of trap.lane.entries()) {
        const bottom = cell.z - trap.drops[i];
        const h = hash2(cell.x, cell.y, 0x72756262);
        fb.drawBox(cam, cell.x + 2 + h * 3, cell.y + 2, bottom, cell.x + 7 + h * 3, cell.y + 6, bottom + 2.2, fr - 8, fg - 8, fbl - 8);
        fb.drawBox(cam, cell.x + 6, cell.y + 6 + h * 2, bottom, cell.x + 10, cell.y + 10, bottom + 1.6, fr - 22, fg - 22, fbl - 22);
      }
      return;
    }
    const lift = 0.06;
    const dark: [number, number, number] = [Math.max(0, fr - 45), Math.max(0, fg - 45), Math.max(0, fbl - 45)];
    // One crack wandering the length of the patch, and a few branches off it.
    const crack = [[1, 9], [7, 12], [13, 10], [19, 13], [25, 11], [31, 14], [35, 12]] as const;
    for (let i = 0; i + 1 < crack.length; i++) {
      const [ax, ay] = crack[i], [bx, by] = crack[i + 1];
      fb.drawRibbon(cam, x + ax, y + ay, z + lift, x + bx, y + by, z + lift, 0.7, ...dark, 255);
    }
    for (const [ax, ay, bx, by] of [[7, 12, 5, 19], [19, 13, 22, 4], [25, 11, 29, 20], [13, 10, 11, 3]] as const) {
      fb.drawRibbon(cam, x + ax, y + ay, z + lift, x + bx, y + by, z + lift, 0.5, ...dark, 255);
    }
    if (trap.state !== "fuse") return;
    // Trodden on: the flags rattle loose before they go.
    const shake = s.calm ? 0 : (((s.animT >> 1) & 1) ? 0.4 : -0.4);
    for (const cell of trap.lane) {
      fb.drawBox(cam, cell.x + 0.6 + shake, cell.y + 0.6, cell.z, cell.x + 11.4 + shake, cell.y + 11.4, cell.z + 0.5, fr + 6, fg + 6, fbl + 6);
    }
  }

  /** The boulder: dropping from the roof in the fuse, rolling down the stair, rubble where it broke. */
  private drawTrapBoulder(cam: Cam3D, trap: CaveTrap): void {
    const hero = this.sim.hero, fb = this.fb;
    if (trap.state === "fuse") {
      const start = trap.path[0];
      if (Math.abs(start.y - hero.y) > 260) return;
      const fall = trap.timer / BOULDER_FUSE;
      this.drawBoulderBall(cam, start.x, start.y, start.z + BOULDER_RADIUS + fall * fall * 46, 0, 0.4);
      return;
    }
    const ball = trap.roll;
    if (!ball || Math.abs(ball.y - hero.y) > 260) return;
    if (trap.state === "spent") {
      for (const [dx, dy, size] of [[-5, -2, 3], [4, 1, 4], [0, 5, 2.5], [-2, -6, 2], [6, -4, 2.5]] as const) {
        fb.drawBox(cam, ball.x + dx - size, ball.y + dy - size, ball.z, ball.x + dx + size, ball.y + dy + size, ball.z + size * 1.2, 118, 108, 98);
      }
      return;
    }
    const ahead = pointAlong(trap.path, ball.along + 4);
    this.drawBoulderBall(cam, ball.x, ball.y, ball.z + BOULDER_RADIUS, Math.atan2(ahead.x - ball.x, ahead.y - ball.y), ball.spin);
  }

  /**
   * A faceted stone ball of `BOULDER_RADIUS` centred at (x, y, z), heading
   * `heading` (0 = +Y) and turned `spin` radians about its axle. Alternate
   * bands are darker, so the roll shows.
   */
  private drawBoulderBall(cam: Cam3D, x: number, y: number, z: number, heading: number, spin: number): void {
    const fb = this.fb, r = BOULDER_RADIUS;
    const rings = 5, segments = 8;
    const ch = Math.cos(heading), sh = Math.sin(heading), cs = Math.cos(spin), ss = Math.sin(spin);
    // Unit sphere point (ring, segment) about a local axle along x, rolled, then turned to the heading.
    const at = (ring: number, segment: number): [number, number, number] => {
      const a = (ring / rings) * Math.PI, b = (segment / segments) * Math.PI * 2;
      const lx = Math.cos(a), ly = Math.sin(a) * Math.cos(b), lz = Math.sin(a) * Math.sin(b);
      const ry = ly * cs - lz * ss, rz = ly * ss + lz * cs;
      return [x + (lx * ch + ry * sh) * r, y + (-lx * sh + ry * ch) * r, z + rz * r];
    };
    for (let ring = 0; ring < rings; ring++) {
      for (let segment = 0; segment < segments; segment++) {
        const shade = (segment + ring) % 2 ? 0 : -18;
        const [cr, cg, cb] = [124 + shade, 114 + shade, 104 + shade];
        const a = at(ring, segment), b = at(ring + 1, segment), c = at(ring + 1, segment + 1), d = at(ring, segment + 1);
        fb.drawTri(cam, ...a, ...b, ...c, cr, cg, cb, true);
        fb.drawTri(cam, ...a, ...c, ...d, cr, cg, cb, true);
      }
    }
  }

  private drawCaveMap(cave: NonNullable<LittleFireSim["cave"]>): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    this.rect(0, 0, this.W, this.H, INK, 0.92);
    const top = f.top.y + 30, bottom = f.bottom.y - 44;
    const left = f.content.lx + 2, right = f.content.rx - 16;
    const cell = 3, scale = cell / CAVE_TILE;
    const regions = cave.regions, last = regions[regions.length - 1];
    // Centre on the hero, scrolled by the drag, kept within the cave.
    const viewH = (bottom - top) / scale, viewW = (right - left) / scale;
    const southY = regions[0].origin - regions[0].depth, northY = last.origin + last.depth;
    const centreY = northY - southY <= viewH ? (northY + southY) / 2
      : clamp(s.hero.y + s.caveMapPan / scale, southY + viewH / 2, northY - viewH / 2);
    const westX = Math.min(...regions.map(region => region.x - region.width)) - 48;
    const eastX = Math.max(...regions.map(region => region.x + region.width)) + 48;
    const centreX = eastX - westX <= viewW ? (eastX + westX) / 2 : clamp(s.hero.x, westX + viewW / 2, eastX - viewW / 2);
    const cx = Math.round((left + right) / 2), cy = Math.round((top + bottom) / 2);
    const sx = (wx: number) => Math.round(cx + (wx - centreX) * scale);
    const sy = (wy: number) => Math.round(cy - (wy - centreY) * scale);
    const seenAt = (x: number, y: number) => s.caveSeen.has(caveTileKey(x, y));

    this.textC(`${cave.style.name.toUpperCase()} · MAP`, (left + right) / 2, f.top.y + 14, "#c7e4ff");
    const { floor, decks } = cave.world;
    const wet = this.caveMapWater(cave);
    this.clip(left, top, right - left, bottom - top, () => {
      const c0 = Math.floor((centreX - (cx - left) / scale) / CAVE_TILE) - 1;
      const c1 = Math.ceil((centreX + (right - cx) / scale) / CAVE_TILE) + 1;
      const r0 = Math.floor((centreY - (bottom - cy) / scale) / CAVE_TILE) - 1;
      const r1 = Math.ceil((centreY + (cy - top) / scale) / CAVE_TILE) + 1;
      const glimpsed = this.caveMapGlimpsed(cave, s.caveGlimpsed);
      for (let row = r0; row <= r1; row++) {
        const y = sy((row + 1) * CAVE_TILE);
        let runColor = "", runAlpha = 0, runStart = 0, runEnd = 0;
        const flush = () => {
          if (runColor) this.rect(runStart, y, runEnd - runStart, cell, runColor, runAlpha);
          runColor = "";
        };
        for (let column = c0; column <= c1; column++) {
          const key = caveCellKey(column, row);
          const tile = floor.get(key);
          let color = "", alpha = 1;
          if (tile) {
            const seen = s.caveSeen.has(key);
            if (seen || glimpsed.has(key)) {
              color = decks.has(key) ? CAVE_MAP_COLORS.deck
                : cave.tunnelTiles.has(key) ? CAVE_MAP_COLORS.tunnel
                : cave.overpassTiles.has(key) ? CAVE_MAP_COLORS.overpass
                : wet.has(key) ? CAVE_MAP_COLORS.water
                : cave.mainPassage.has(key) ? CAVE_MAP_COLORS.stair
                : cave.built.has(key) ? CAVE_MAP_COLORS.crypt
                : tile.z - tile.base >= CAVE_STEP ? CAVE_MAP_COLORS.ledge
                : tile.z - tile.base <= -CAVE_STEP ? CAVE_MAP_COLORS.pit : CAVE_MAP_COLORS.floor;
              if (!seen) alpha = 0.3;
            }
          }
          const x = sx(column * CAVE_TILE);
          if (color === runColor && alpha === runAlpha) {
            runEnd = x + cell;
            continue;
          }
          flush();
          if (color) {
            runColor = color;
            runAlpha = alpha;
            runStart = x;
            runEnd = x + cell;
          }
        }
        flush();
      }
      // The gate ahead, while it holds.
      const region = regions[cave.index];
      if (!s.cavePathOpen && regions[cave.index + 1]) {
        this.rect(sx(region.x - region.width), sy(region.gateY), Math.round(region.width * 2 * scale), 1, "#ff5a6e");
      }
      for (const bucket of cave.scenery.springs.values()) {
        for (const spring of bucket) {
          if (seenAt(spring.x, spring.y)) this.circle(sx(spring.x), sy(spring.y), 2, spring.used ? "#5f6b78" : "#8fffe0");
        }
      }
      for (const ward of cave.wards) {
        if (!ward || !seenAt(ward.x, ward.y)) continue;
        const wx = sx(ward.x), wy = sy(ward.y);
        const color = ward.lit ? "#8fffe0" : "#fff2a0";
        this.px(wx, wy - 2, color);
        this.rect(wx - 1, wy - 1, 3, 1, color);
        this.rect(wx - 2, wy, 5, 1, color);
        this.rect(wx - 1, wy + 1, 3, 1, color);
        this.px(wx, wy + 2, color);
      }
      if (seenAt(cave.sluice.x, cave.sluice.y)) {
        this.strokeRect(sx(cave.sluice.x) - 2, sy(cave.sluice.y) - 2, 5, 5, cave.sluice.drained ? "#5f6b78" : "#3fa9ff");
      }
      if (seenAt(cave.chest.x, cave.chest.y)) this.rect(sx(cave.chest.x) - 2, sy(cave.chest.y) - 2, 5, 4, "#ffcf5a");
      // Traps: a plate once it has gone off, spikes once seen, and where the boulder came to rest.
      for (const trap of cave.traps) {
        const at = trap.kind === "boulder" && trap.state === "spent" ? trap.roll! : (trap.plate ?? trap.lane[0]);
        if (!(trap.sprung || trap.kind === "spikes") || !seenAt(at.x, at.y)) continue;
        const tx = sx(at.x + (trap.kind === "boulder" ? 0 : 6)), ty = sy(at.y + (trap.kind === "boulder" ? 0 : 6));
        for (const d of [-1, 0, 1]) {
          this.px(tx + d, ty + d, "#ff7a5a");
          this.px(tx + d, ty - d, "#ff7a5a");
        }
      }
      // Chamber names, once the hero has reached them: beside the west wall, clear of the stairs.
      for (let i = 0; i <= cave.index; i++) {
        const r = regions[i], label = `${i + 1} ${r.name.toUpperCase()}`;
        const x = Math.max(left + 2, sx(r.x - r.width) - 4 - label.length * PixelPainter.advance());
        this.text(label, x, sy(r.origin) - 3, i === cave.index ? "#c7e4ff" : "#8b98bc");
      }
      const hx = sx(s.hero.x), hy = sy(s.hero.y);
      const pulse = !s.calm && ((s.t >> 4) & 1) ? 1 : 0;
      this.circle(hx, hy, 3 + pulse, "#ffffff");
      this.circle(hx, hy, 1.8, HERO_SPECS[s.heroClass].accent);
    });
    this.strokeRect(left - 1, top - 1, right - left + 2, bottom - top + 2, "#3a4660");

    // Depth gauge: one notch per chamber, south at the bottom, the hero's lit.
    const gx = right + 6, gh = bottom - top;
    for (let i = 0; i < regions.length; i++) {
      const y = Math.round(bottom - (i + 0.5) * gh / regions.length);
      const color = i === cave.index ? "#ffffff" : i < cave.index ? "#8b98bc" : "#2a3248";
      this.rect(gx, y - 1, 6, 3, color);
    }
    this.text(`${regions[cave.index].level}`, gx - 2, top - 10, "#8b98bc");

    // Legend in the routes' own light colours, then how to work it.
    const legend: [string, string][] = [
      ["STAIRS", CAVE_MAP_COLORS.stair], ["TUNNEL", CAVE_MAP_COLORS.tunnel], ["HIGH ROAD", CAVE_MAP_COLORS.overpass],
      ...(cave.index >= CRYPT_FROM - 1 ? [["CRYPT", CAVE_MAP_COLORS.crypt] as [string, string]] : []),
    ];
    const gap = 8;
    const widths = legend.map(([label]) => label.length * PixelPainter.advance());
    let lx = Math.round((left + right) / 2 - (widths.reduce((a, b) => a + b, 0) + gap * (legend.length - 1)) / 2);
    legend.forEach(([label, color], i) => {
      this.text(label, lx, bottom + 6, color);
      lx += widths[i] + gap;
    });
    if ((s.t >> 5) & 1 || s.calm) {
      this.textC(s.inputMode === "pointer" ? "M TO CLOSE · W/S OR DRAG TO SCROLL" : "DRAG TO SCROLL · TAP TO CLOSE",
        (left + right) / 2, bottom + 18, "#ffffff");
    }
  }

  private caveMapCache: { cave: object; water: Set<number>; glimpsedKey: string; glimpsed: Set<number> } | null = null;

  /** Water tiles of a cave, cached for the map. */
  private caveMapWater(cave: NonNullable<LittleFireSim["cave"]>): Set<number> {
    if (this.caveMapCache?.cave !== cave) {
      this.caveMapCache = {
        cave, water: new Set(cave.world.water.map(cell => caveTileKey(cell.x, cell.y))), glimpsedKey: "", glimpsed: new Set(),
      };
    }
    return this.caveMapCache.water;
  }

  /** Every tile of the side routes the hero has glimpsed, rebuilt only when that list grows. */
  private caveMapGlimpsed(cave: NonNullable<LittleFireSim["cave"]>, routes: ReadonlySet<string>): Set<number> {
    this.caveMapWater(cave);
    const cache = this.caveMapCache!;
    const key = [...routes].join();
    if (cache.glimpsedKey !== key) {
      cache.glimpsedKey = key;
      cache.glimpsed = new Set();
      for (const route of routes) {
        const band = Number(route.slice(1));
        const tiles = route[0] === "t" ? cave.tunnels[band]?.tiles : cave.overpasses[band]?.tiles;
        for (const tile of tiles ?? []) cache.glimpsed.add(tile);
      }
    }
    return cache.glimpsed;
  }

  private drawMap(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const cx = f.content.cx;
    this.rect(0, 0, this.W, this.H, INK, 0.9);

    const top = f.top.y + 28;
    const R = Math.floor(Math.max(48, Math.min((f.content.rx - f.content.lx) / 2 - 10, (f.bottom.y - top - 44) / 2)));
    const cy = top + 12 + R;
    const scale = R / WORLD_R;
    const at = (wx: number, wy: number): [number, number] => [
      Math.round(cx + wx * scale),
      Math.round(cy - wy * scale),
    ];

    this.textC("THE FOREST MAP", cx, top, "#fff2a0");
    this.rect(cx - R - 2, cy - R - 2, R * 2 + 4, R * 2 + 4, "#111b14");
    this.strokeRect(cx - R - 2, cy - R - 2, R * 2 + 4, R * 2 + 4, "#3a4e3d");

    // 0. Translucent biome discs showing permuted quadrant layout per workspace
    const zoneTint: Record<string, string> = {
      cavern: "#4d7098",
      crags: "#a87644",
      ruins: "#6d8a55",
      hollow: "#2b786a",
    };
    for (const n of s.npcs) {
      const [zx, zy] = at(n.fireX, n.fireY);
      const zr = clamp(Math.round(135 * scale), 6, R - 4);
      this.circle(zx, zy, zr, zoneTint[n.zone] ?? n.accent, 0.14);
    }

    // 1. Dirt roads connecting camp, bridges and wanderer fires
    for (const [ax, ay, bx, by] of s.roads) {
      const [x0, y0] = at(ax, ay), [x1, y1] = at(bx, by);
      this.line(x0, y0, x1, y1, "#593e28");
    }

    // 2. Winding river across the map
    for (let wx = -WORLD_R; wx < WORLD_R; wx += 25) {
      const nextX = Math.min(WORLD_R, wx + 25);
      const [x0, y0] = at(wx, s.riverCenterY(wx));
      const [x1, y1] = at(nextX, s.riverCenterY(nextX));
      this.line(x0, y0, x1, y1, "#4a8a9e");
      this.line(x0, y0 + 1, x1, y1 + 1, "#4a8a9e");
    }

    // 3. Arched bridges & portable camp torches
    for (const b of s.bridges) {
      const [bx, by] = at(b.x, b.y);
      this.rect(bx - 3, by - 4, 6, 8, "#a67140");
    }
    for (const tc of s.torches) {
      const [tx, ty] = at(tc.x, tc.y);
      this.circle(tx, ty, 2, "#ffb347");
    }

    // 4. Trees: green for standing, brown for chopped stumps regrowing
    let standing = 0, regrowing = 0;
    for (const tr of s.trees) {
      if (Math.abs(tr.x) > WORLD_R || Math.abs(tr.y) > WORLD_R) continue;
      const [tx, ty] = at(tr.x, tr.y);
      if (tr.respawnTimer > 0) {
        regrowing++;
        this.px(tx, ty, "#7a5230", 1);
      } else {
        standing++;
        this.px(tx, ty, tr.kind === "birch" ? "#7cc46a" : "#3d6e3a", 2);
      }
    }

    // 5. Campfire & light radius ring
    const [fx, fy] = at(s.fire.x, s.fire.y);
    if (s.fire.lit) {
      this.circle(fx, fy, Math.max(4, Math.round(s.fireLightRadius * scale)), "#ffb347", 0.5, true);
    }
    this.circle(fx, fy, 3, s.fire.lit ? "#ffb347" : "#8b98bc");

    // 6. Four Wanderer NPC Fires, their upgrade levels & wood stack status
    for (const n of s.npcs) {
      const [nx, ny] = at(n.fireX, n.fireY);
      this.circle(nx, ny, 2.5, n.accent);
      const tag = n.level > 0 ? `${n.name} L${n.level}` : n.name;
      this.textC(tag, clamp(nx, cx - R + 16, cx + R - 16), ny - 8, n.level > 0 && n.stackFuel < 32 ? "#ff9e44" : n.accent);
    }

    // 6b. Daytime edge event beacon & Bram the Rim Peddler
    for (const entrance of s.caveEntrances) {
      const [x, y] = at(entrance.x, entrance.y);
      const open = entrance === s.caveEntrance && s.phase === "day" && !s.hasAttemptedCave;
      this.rect(x - 2, y - 2, 5, 5, open ? "#a8d7ff" : "#666981");
      if (open) {
        this.strokeRect(x - 4, y - 4, 9, 9, "#a8eaff");
        this.textC("OPEN CAVE", clamp(x, cx - R + 20, cx + R - 20), y - 12, "#a8eaff");
      }
    }
    if (s.edgeEvent && !s.edgeEvent.claimed) {
      const [ex, ey] = at(s.edgeEvent.x, s.edgeEvent.y);
      const pulse = !s.calm && ((s.t >> 3) & 1) ? 1 : 0;
      this.rect(ex - 2 - pulse, ey - 2 - pulse, 5 + pulse * 2, 5 + pulse * 2, s.edgeEvent.accent);
      this.textC(s.edgeEvent.dirLabel, clamp(ex, cx - R + 10, cx + R - 10), ey - 9, s.edgeEvent.accent);
    }
    if (s.rimNomad) {
      const nm = s.rimNomad;
      const [nx, ny] = at(nm.fireX, nm.fireY);
      this.circle(nx, ny, 3, nm.accent);
      this.px(nx, ny, "#ffe066", 2);
      this.textC("BRAM", clamp(nx, cx - R + 14, cx + R - 14), ny - 9, nm.accent);
    }

    // 7. Night enemies (red dots; pulsing crimson/gold square for bosses)
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      const [ex, ey] = at(e.x, e.y);
      if (e.isBoss) {
        const bp = !s.calm && ((s.t >> 3) & 1) ? 1 : 0;
        this.rect(ex - 2 - bp, ey - 2 - bp, 4 + bp * 2, 4 + bp * 2, "#ff5a2a");
        this.px(ex, ey, "#fff2a0", 2);
      } else {
        this.px(ex, ey, "#ff4d6d", 2);
      }
    }

    // 8. Hero marker
    const [hx, hy] = at(s.hero.x, s.hero.y);
    const pulse = !s.calm && ((s.t >> 4) & 1) ? 1 : 0;
    this.circle(hx, hy, 3 + pulse, "#ffffff");
    this.circle(hx, hy, 1.8, HERO_SPECS[s.heroClass].accent);

    this.textC(`TREES: ${standing} STANDING · ${regrowing} REGROWING (3D)`, cx, cy + R + 8, "#a8e05f");
    const statusLine = s.edgeEvent
      ? `RIM EVENT (${s.edgeEvent.dirLabel}): ${s.edgeEvent.title}`
      : `UPGRADES: ATK L${s.upgrades.power} · BOOTS L${s.upgrades.boots} · RESIN L${s.upgrades.hearth} · WISP L${s.upgrades.wisp}`;
    this.textC(PixelPainter.clip(statusLine, 54), cx, cy + R + 18, s.edgeEvent ? s.edgeEvent.accent : "#c7e4ff");
    if ((s.t >> 5) & 1) {
      this.textC(s.inputMode === "pointer" ? "PRESS M OR CLICK TO CLOSE" : "TAP TO CLOSE MAP", cx, cy + R + 30, "#ffffff");
    }
  }

  /** Character sheet modal (`C` or `HERO` button): live hero stats, NPC craft stack bars, and rim boons. */
  private drawCharacterSheet(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const spec = HERO_SPECS[s.heroClass];
    const layout = s.sheetLayout();
    const { x: mx, y: my, w: mw, h: mh } = layout.panel;

    this.rect(0, 0, this.W, this.H, INK, 0.72);
    this.bevelPanel(layout.panel, { bg: "#11192c", border: spec.accent, accentBar: spec.accent });
    this.pill(layout.hero, "HERO", { active: s.sheetTab === "hero", border: spec.accent });
    this.pill(layout.equipment, "EQUIPMENT", { active: s.sheetTab === "equipment", border: spec.accent });
    this.pill(layout.close, "CLOSE", { border: "#657495" });
    if (s.sheetTab === "equipment") {
      this.drawEquipment(layout);
      return;
    }

    this.textC(`${spec.name} · LEVEL ${s.heroLevel}`, f.content.cx, my + 33, spec.accent);
    this.textC(`DAY ${s.day} · HP ${Math.ceil(s.hero.hp)}/${s.hero.maxHp} · PACK ${s.hero.wood}/${s.hero.maxWood}`, f.content.cx, my + 43, "#c7e4ff");

    const atkDmg = s.heroAttackDamage;
    const chopDmg = s.heroChopDamage;
    const spdPct = Math.round(s.heroSpeedMult * 100);
    this.textC(`ATK ${atkDmg} · CHOP ${chopDmg} · SPD ${spdPct}% · MAXFIRE ${s.fire.maxFuel}`, f.content.cx, my + 53, "#fff2a0");
    this.line(mx + 6, my + 62, mx + mw - 6, my + 62, "#273356");

    this.text("CAMP CRAFTS (STACK DECAY / TOP UP 1W)", mx + 8, my + 67, "#8b98bc");
    let y = my + 78;
    const barW = Math.min(62, Math.max(34, mw - 126));
    const barX = mx + mw - barW - 32;
    for (const n of s.npcs) {
      const pct = n.level > 0 ? Math.round((n.stackFuel / Math.max(1, n.stackMax)) * 100) : 0;
      const barCol = pct > 50 ? "#8dff9a" : pct > 25 ? "#ffb347" : "#ff4d6d";
      this.text(`${n.name} L${n.level}/${n.maxLevel}`, mx + 8, y, n.accent);
      this.rect(barX - 1, y, barW + 2, 5, INK);
      if (n.level > 0) {
        this.rect(barX, y + 1, Math.round((barW * clamp(n.stackFuel, 0, n.stackMax)) / Math.max(1, n.stackMax)), 3, barCol);
        this.text(`${pct}%`, barX + barW + 5, y, barCol);
      } else {
        this.text("IDLE", barX + barW + 5, y, "#646e84");
      }
      this.text(n.upgradeLabel.split(" (")[0], mx + 8, y + 8, "#8b98bc", 1, null);
      y += 17;
    }

    this.line(mx + 6, y + 2, mx + mw - 6, y + 2, "#273356");
    this.text("RIM BOONS", mx + 8, y + 7, "#8b98bc");
    this.textC(`METEOR ${s.boons.meteor} · WAY ${s.boons.waystone} · HEART ${s.boons.heartwood} · WISP ${s.boons.lantern}`, f.content.cx, y + 17, "#a8f4e8");
    const evLine = s.edgeEvent
      ? `ACTIVE EVENT: ${s.edgeEvent.title} (${s.edgeEvent.dirLabel})`
      : `DAYTIME RIM EVENTS CLAIMED: ${s.edgeEventsClaimed}`;
    this.textC(PixelPainter.clip(evLine, Math.floor((mw - 12) / 4)), f.content.cx, y + 28, s.edgeEvent ? s.edgeEvent.accent : "#c7d4e6");
    if (s.hearthWard > 0) {
      this.textC(`HEARTH WARD · ${Math.round(s.hearthWard * 100)}% LESS FIRE DAMAGE`, f.content.cx, my + mh - 15, "#ffd58c");
    }
    if (s.rimNomad && my + mh - (y + 39) >= 16) {
      const pedLine = `PEDDLER (${s.rimNomad.dirLabel}): ${s.rimNomad.tradedToday ? "TRADED TODAY" : `${s.rimNomad.offerLabel} ${s.rimNomad.offerCost}W`}`;
      this.textC(PixelPainter.clip(pedLine, Math.floor((mw - 12) / 4)), f.content.cx, y + 37, s.rimNomad.accent);
    }
  }

  private drawEquipment(layout: ReturnType<LittleFireSim["sheetLayout"]>): void {
    const s = this.sim;
    const spec = HERO_SPECS[s.heroClass];
    const { x, y, w, h } = layout.panel;
    for (const entry of layout.items) {
      const id = entry.id;
      const weapon = id === "standard" || id === "forge";
      const item = weapon ? WEAPONS[s.heroClass][id] : ARMOR[id];
      const equipped = id === s.weapon || id === s.armor;
      const selected = id === s.selectedItem;
      this.bevelPanel(entry, { bg: selected ? "#2b354c" : "#182136", border: selected ? spec.accent : "#36445e", shadow: false });
      this.text(item.name.toUpperCase(), x + 14, entry.y + 4, equipped ? "#fff2a0" : "#ecf2ff");
      const tag = equipped ? "EQUIPPED" : weapon ? "WEAPON" : "ARMOR";
      this.text(tag, x + w - 14 - textWidth(tag), entry.y + 4, equipped ? "#fff2a0" : "#a7b6d8");
      this.text(PixelPainter.clip(item.effect.toUpperCase(), Math.max(1, Math.floor((w - 28) / ADVANCE))), x + 14, entry.y + 12, "#c7d4e6");
    }

    const id = s.selectedItem;
    const isCurrent = id === s.weapon || id === s.armor;
    const comparison = id === "standard" || id === "forge"
      ? `ATK ${s.heroAttackDamage} > ${s.attackDamageFor(id)}`
      : `SPD ${Math.round(s.heroSpeedMult * 100)}% > ${Math.round(s.speedFor(id) * 100)}% · GUARD ${Math.round(ARMOR[s.armor].guard * 100)}% > ${Math.round(ARMOR[id].guard * 100)}%`;
    this.textC(comparison, x + w / 2, y + h - 44, "#fff0d3");
    if (isCurrent) this.pill(layout.equip, "EQUIPPED", { border: "#657495" });
    else this.bevelButton(layout.equip, "EQUIP", { bg: "#384660", accent: spec.accent, fg: "#fff2a0", depth: 2 });

    if (s.inputMode === "pointer") {
      this.textC("TAB TO SWITCH · ARROWS TO SELECT", x + w / 2, y + h - 8, "#a7b6d8");
    }
    if (s.caveReward) {
      this.textC(s.caveReward.name.toUpperCase(), x + w / 2, y + 153, "#ffd58c");
      this.textC(s.caveReward.effect.toUpperCase(), x + w / 2, y + 162, "#c7d4e6");
    } else if (s.nightsSurvived === 0) {
      this.textC("ARMOR UNLOCKS AFTER NIGHT 1", x + w / 2, y + 158, "#a7b6d8");
    } else if (!s.hasForgedWeapon) {
      this.textC("FORGE AT TORIN OR FELL A TITAN", x + w / 2, y + 158, "#a7b6d8");
    }
  }

  private drawTitle(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const cx = f.content.cx;
    const top = Math.max(f.top.y + 10, 14);

    this.band(top - 4, 42, 0.68);
    this.textC("A LITTLE FIRE", cx, top + 2, "#ffb347", 2);
    this.textC("CHOP BY DAY · DEFEND THE FLAME BY NIGHT", cx, top + 20, "#fff2a0");
    this.textC("KEEP CAMP STACKS LIT · SEEK RIM EVENTS BY DAY", cx, top + 29, "#a8e05f");

    const cards = s.classCardRects();
    // Dim only the bottom dock so the world action above stays visible.
    this.rect(0, cards[0].y - 8, this.W, this.H - (cards[0].y - 8), INK, 0.55);
    for (const c of cards) {
      const spec = HERO_SPECS[c.id];
      const sel = s.heroClass === c.id;
      this.bevelPanel(c, {
        bg: sel ? "#1b2838" : "#111829",
        border: sel ? spec.accent : "#3a465e",
        accentBar: sel ? spec.accent : undefined,
      });

      this.textC(spec.id.toUpperCase(), c.x + c.w / 2, c.y + 6, sel ? spec.accent : "#c7d4e6");
      this.textC(spec.name, c.x + c.w / 2, c.y + 16, "#ffffff");

      const ix = c.x + c.w / 2, iy = c.y + 36;
      this.circle(ix, iy, 10, spec.cloak, 0.7);
      if (c.id === "range") {
        this.line(ix - 3, iy - 6, ix + 3, iy, spec.accent);
        this.line(ix + 3, iy, ix - 3, iy + 6, spec.accent);
        this.line(ix - 5, iy, ix + 5, iy, "#fff2a0");
      } else if (c.id === "magic") {
        this.line(ix - 4, iy + 5, ix + 3, iy - 4, "#d9b078");
        this.rect(ix + 1, iy - 6, 4, 4, "#2ee6c8");
        this.px(ix - 4, iy - 3, "#2ee6c8", 2);
        this.px(ix + 5, iy + 2, "#a8fff0", 2);
      } else {
        this.line(ix - 4, iy + 5, ix + 3, iy - 5, "#d9b078");
        this.rect(ix, iy - 5, 5, 4, spec.accent);
      }

      const stat = c.id === "range" ? "LONG RANGE" : c.id === "magic" ? "AOE MAGIC" : "FAST CHOP";
      this.textC(stat, c.x + c.w / 2, c.y + 52, spec.accent);
      this.textC(spec.weapon, c.x + c.w / 2, c.y + 62, "#8b98bc");
    }

    const sb = s.startButtonRect();
    const pointer = s.inputMode === "pointer";
    this.bevelButton(sb, pointer ? "SPARK THE FIRE" : "TAP TO SPARK THE FIRE", {
      shape: "chamfer",
      bg: "#8c4418",
      accent: "#ffb347",
      fg: "#fff2a0",
      keyBadge: pointer ? "SPC" : null,
      pulse: ((s.t >> 4) & 1) === 1,
      depth: 3,
    });

    if (s.best > 0) {
      this.textC(`BEST ${s.best}`, cx, cards[0].y - 16, "#c7d4e6");
    }
  }

  private drawGameOver(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const w = Math.min(168, f.content.rx - f.content.lx - 12);
    const h = 80;
    const x = Math.round(f.content.cx - w / 2);
    // Bottom-docked so the death spot stays visible: panel hugs the bottom HUD.
    const y = Math.round(f.bottom.y - h - 14);

    this.bevelPanel({ x, y, w, h }, { bg: "#121829", border: "#ff4d6d", accentBar: "#ff4d6d", cut: 2 });

    this.textC("THE FIRE FADED", f.content.cx, y + 6, "#ff4d6d");
    this.tickerText(x + 8, y + 15, w - 16, s.bannerText, "#ffb347", s.t, { center: true, calm: s.calm, loop: true });
    this.textC(`NIGHTS: ${s.nightsSurvived} · TREES: ${s.treesChopped} · TRADES: ${s.tradesMade}`, f.content.cx, y + 24, "#c7e4ff");
    this.textC(`FOES: ${s.foesSlain} · TASKS: ${s.cleared.length} · RIM: ${s.edgeEventsClaimed}`, f.content.cx, y + 33, "#8dff9a");
    this.textC(`SCORE ${s.score} · BEST ${s.best}`, f.content.cx, y + 42, "#fff2a0");

    this.bevelButton(
      s.retryButtonRect(),
      s.inputMode === "pointer" ? "RETRY" : "TAP TO RETRY",
      { shape: "chamfer", bg: "#84263e", accent: "#ff5e8a", fg: "#ffffff", keyBadge: s.inputMode === "pointer" ? "SPC" : null, pulse: ((s.t >> 4) & 1) === 1, depth: 3 },
    );
  }
}
