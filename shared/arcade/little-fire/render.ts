/**
 * A Little Fire — 3D renderer.
 *
 * Renders the low-poly faceted forest, sunken river with whitewater ripples,
 * arched plank bridges, split-rail fences, camp clearing with tent and fire pit,
 * scattered Wanderer NPC camps with their own little fires, distinct terrain
 * biomes (Gloomstone Cavern with crystals & arch, Amber Crags, Mossy Stone Ruins,
 * Peat Hollow), day-to-night lighting with warm multi-fire falloff, and particles.
 */

import { textWidth } from "../pixel/font";
import { hudFrame, type PixelHud } from "../pixel/hud";
import { clamp } from "../pixel/kinds";
import { INK, PixelPainter, type PixelBackend } from "../pixel/painter";
import { arcadeFx, vignetteFor } from "../pixel/fx-settings";
import { PostFx, type PostGrade } from "../pixel/post";
import { getFlora, speciesFor } from "./flora";
import { LightFlashPool } from "../pixel/flashes";
import { FootprintTrail, type FootprintKind } from "../pixel/trails";
import { GroundFog, WakeField, type WakeClearing } from "../pixel/wake";
import { drawVoxelFlame } from "../pixel/voxels";
import { assemblyTicks, drawAssembly, splitMesh, type AsmPiece } from "../pixel/assemble";
import { bannerMesh, LowPoly } from "../pixel/lowpoly";
import { propMesh } from "../pixel/props";
import { decorRadius } from "./decor";
import { buildRig, Debris, drawRig, hoverPose, humanoidPose, quadrupedPose, type HumanoidSlots, type PartSpec, type QuadrupedSlots, type RigKit, type ShatterStyle } from "../pixel/rig";
import { mulberry32 } from "../pixel/terrain";
import { WeatherFx, WorldFireflies, type WeatherLight, type WeatherType } from "../pixel/weather";
import { Framebuffer3D, ensureFB, makeCam3D, meshFromModel, raycastHeightfield, worldToScreen, type Cam3D, type Mesh3D } from "../pixel/raster3d";
import { hash2, rgb } from "../pixel/terrain";
import { aoBilinear, BAKE_CELL, BAKE_N, BAKE_R, bakeGround, bakeIndex, WORLD_SCALE, type BakedGround } from "./ground";
import { easeSky, lookOf, skyTarget, type SkyState } from "./biomes";
import {
  buildBridgeMesh,
  buildFirePitMesh,
  buildTentMesh,
  foeModel,
  getForestMeshes,
  HERO_SPECS,
  heroModel,
  LOG_MODEL,
  npcModel,
  type FoeKind,
  type HeroClass,
  type NpcRole,
} from "./models";
import { CYCLE_FRAMES, DUSK_FRAC, FOE_MASS, FIRE_MAX, NIGHT_FRAC, WORLD_R, type BridgeSpec, type LittleFireSim } from "./sim";

/** Ground grid cell size in world units, inner 2× fine patch, and draw radius around the hero. */
const CELL = 20;
const FINE = 10;
const FINE_RX = 120;
const GROUND_RADIUS = 300;
const PROP_RADIUS = 325;
/** Set dressing is small: drawn only nearer than the trees (square test). */
const DECOR_RADIUS = 225;

export interface RigSun {
  dirX: number; dirY: number; dirZ: number;
  r: number; g: number; b: number;
  /** Elevation weight driving shadow stretch (high noon → long dusk). */
  elev: number;
}

/**
 * Sun-visibility march for dynamic entities (the poor-man's GI probe):
 * step a short ray toward the sun; terrain rising above the ray means the
 * point sits in canyon shadow. Returns 0.25 (shadowed) or 1 (open).
 * Static terrain bakes AO instead, so dynamics only need this + aoAt().
 */
export function sunVisibility(
  heightAt: (x: number, y: number) => number,
  dirX: number, dirY: number, dirZ: number,
  wx: number, wy: number, wz: number,
): number {
  if (dirZ <= 0.05) return 1;
  for (let t = 12; t <= 140; t += 16) {
    if (heightAt(wx + dirX * t, wy + dirY * t) > wz + dirZ * t + 1.5) return 0.25;
  }
  return 1;
}

/** Rig parts for heroes and foes (slice 21): torso is the root; legs hang from the hips. */
/** Shatter character per foe kind: rock slumps heavy and low, flesh tosses high, ember pieces scatter and burn out fast. */
const DEATH_STYLE: Record<FoeKind, ShatterStyle> = {
  brute: { spread: 0.6, up: 0.55, life: 1.2 },
  stalker: { spread: 1.2, up: 1.3, life: 0.9 },
  imp: { spread: 1.7, up: 1.1, life: 0.55 },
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

/** Wolf parts: body root, four legs hanging from the body, head and tail off it. */
const QUAD_PARTS: PartSpec[] = [
  { name: "body", parent: -1, pivot: "bottom" },
  { name: "legFL", parent: 0, pivot: "top" },
  { name: "legFR", parent: 0, pivot: "top" },
  { name: "legBL", parent: 0, pivot: "top" },
  { name: "legBR", parent: 0, pivot: "top" },
  { name: "head", parent: 0, pivot: "bottom" },
  { name: "tail", parent: 0, pivot: "bottom" },
];
const QUAD_SLOTS: QuadrupedSlots = { body: 0, legFL: 1, legFR: 2, legBL: 3, legBR: 4, head: 5, tail: 6 };

const HERO_PARTS = [
  { name: "torso", parent: -1, pivot: "bottom" as const },
  { name: "legL", parent: -1, pivot: "top" as const },
  { name: "legR", parent: -1, pivot: "top" as const },
  { name: "head", parent: 0, pivot: "bottom" as const },
  { name: "armL", parent: 0, pivot: "top" as const },
  { name: "armR", parent: 0, pivot: { top: 13 } },
];
const HERO_SLOTS: Partial<HumanoidSlots> = { torso: 0, legL: 1, legR: 2, head: 3, armL: 4, armR: 5 };

/** Crown sway in world units at full gust for the day's weather (slice 16). Pure. */
export function treeWind(weather: "clear" | "breeze" | "squall"): number {
  return weather === "squall" ? -3.2 : weather === "breeze" ? -2 : -0.7;
}

/** Snow cover starts around here in the ground bake (`ground.ts` cover ramp 15..23). */
const SNOW_LINE = 19;

/** Weather type + intensity for the day's weather at the hero's zone and height. Pure. */
export function pickWeather(weather: "clear" | "breeze" | "squall", zone: string, height: number, daylight = 1): { type: WeatherType; intensity: number } {
  if (weather === "squall") return height > SNOW_LINE ? { type: "snow", intensity: 0.8 } : { type: "rain", intensity: 0.9 };
  if (zone === "crags") return { type: "ash", intensity: weather === "breeze" ? 0.4 : 0.22 };
  if (weather === "clear" && daylight < 0.55 && (zone === "hollow" || zone === "woods")) return { type: "firefly", intensity: 0.45 };
  return { type: "none", intensity: 0 };
}

/**
 * Colour grade per phase (slice 14): neutral noon, warm gain and a touch more
 * saturation at dusk/dawn (`warm` 0..1 from the rig sun), cool lifted blacks,
 * crushed mids and less saturation at night. Pure for unit tests.
 */
export function phaseGrade(day: number, warm: number): PostGrade {
  const n = 1 - day;
  return {
    lift: [0.01 * n, 0.015 * n, 0.04 * n],
    gamma: [1 - 0.12 * n + 0.04 * warm, 1 - 0.1 * n, 1 - 0.04 * n - 0.05 * warm],
    gain: [1 + 0.06 * warm, 1 + 0.01 * warm - 0.03 * n, 1 - 0.07 * warm + 0.03 * n],
    sat: 1.06 + 0.1 * warm - 0.22 * n,
    filmic: 0.78,
  };
}

/**
 * The sun and moon's daily paths for the forward rig: the sun rises east,
 * culminates high and near-white at noon, and sinks amber into the west;
 * the moon takes the night span on the same road, dim and blue. One
 * directional slot is handed from sun to moon across the dawn blend (and
 * back at nightfall, where both sit near-horizon and dim, so the swap is
 * invisible). Azimuth stays on the camera side all day, so visible faces
 * keep their modelling. Pure (of sim/render state) for unit tests.
 */
export function rigSun(day: number, f: number): RigSun {
  // Sun angle 0 (rise, east) → π (set, west), continuing below the horizon
  // through the night back to 2π ≡ 0, so the direction never jumps: the
  // unused night sun travels the nadir while the moon owns the slot.
  let st: number;
  if (f > 0.94) st = Math.PI * (((f - 0.94) / 0.06) * 0.05); // sunrise
  else if (f < 0.66) st = Math.PI * Math.min((f + 0.03) / 0.64, 1); // day → sunset
  else st = Math.PI * (1 + (f - 0.66) / 0.28); // night: below the horizon
  // Moonrise at nightfall → moonset at dawn; pinned set during the day.
  const mt = f >= 0.66 && f <= 1 ? Math.PI * Math.min((f - 0.66) / 0.32, 1) : Math.PI;
  const ts = st, tm = mt;
  const sunDir = (t: number): [number, number, number] => {
    const l = Math.hypot(Math.cos(t) * 0.8, -0.45, Math.sin(t) + 0.05);
    return [(Math.cos(t) * 0.8) / l, -0.45 / l, (Math.sin(t) + 0.05) / l];
  };
  const [sx, sy, sz] = sunDir(ts);
  const [mx, my, mz] = sunDir(tm);
  const intensity = 0.06 + day * 0.52;
  // Warmth ramps across the whole lit span: white noon → amber last light.
  const w = clamp((1 - day) / 0.65, 0, 1);
  const sunR = intensity, sunG = intensity * (1 - 0.35 * w), sunB = intensity * (1 - 0.55 * w);
  // Blend to moonlight across the dusk→night edge (day 0.3 → 0.15).
  const nightK = clamp((0.3 - day) / 0.15, 0, 1);
  const k = 1 - nightK;
  const dx = mx + (sx - mx) * k, dy = my + (sy - my) * k, dz = mz + (sz - mz) * k;
  const dl = Math.hypot(dx, dy, dz);
  return {
    dirX: dx / dl,
    dirY: dy / dl,
    dirZ: dz / dl,
    r: sunR + nightK * (0.07 - sunR),
    g: sunG + nightK * (0.08 - sunG),
    b: sunB + nightK * (0.12 - sunB),
    elev: dz / dl,
  };
}

/**
 * Scales fire & point-light contribution against ambient daylight so direct sun
 * dominates during the day while dusk smoothly hands control to firelight and
 * deep night (`day = 0.16`) retains full hearth intensity and radius.
 */
export function fireLightAtten(day: number): {
  fire: number;
  range: number;
  aura: number;
  crystal: number;
  bloom: number;
  bloomRange: number;
  glint: number;
  shadow: number;
} {
  const nightT = clamp((1 - day) / 0.84, 0, 1);
  return {
    fire: 0.08 + 0.84 * nightT * (0.35 + 0.65 * nightT),
    range: 0.38 + 0.62 * nightT,
    aura: 0.91 * nightT * nightT,
    crystal: 0.22 + 0.78 * nightT,
    bloom: 0.05 + 0.53 * nightT * nightT,
    bloomRange: 0.55 + 0.55 * nightT,
    glint: nightT,
    shadow: clamp((0.65 - day) / 0.4, 0, 1),
  };
}

export class LittleFireRenderer<Img = unknown, Frame = unknown> extends PixelPainter<Img, Frame> {
  private readonly sim: LittleFireSim;
  private fb: Framebuffer3D;
  private readonly post = new PostFx(4);
  private readonly weather = new WeatherFx(140, 7);
  private readonly fireflies = new WorldFireflies(28, 19);
  private weatherWorld = -1;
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
  private wakeT = -1;
  private wakeWorld = -1;
  private lastWakeSteps = 1;
  private readonly prints = new FootprintTrail(48);
  private readonly wxLights: WeatherLight[] = [];
  private splats: { x: number; y: number; r: number; ttl: number; maxTtl: number; col: [number, number, number] }[] = [];
  private splatWorld = -1;
  private splatT = -1;
  private camFX = 0;
  private camFY = 8;
  private camFZ = 6;
  private camSX = 0;
  private camSY = 8;
  private camSZ = 6;
  private camZoom = 1;
  private camInit = false;
  private camWorld = -1;
  private camT = -1;
  private flashT = -1;
  private flashWorld = -1;
  private prevLit = false;
  private prevFuel = 0;
  private prevMagic = new Map<number, { x: number; y: number; z: number }>();
  /** Part rigs (slice 21): hero per class, foes per kind, plus kill debris. */
  private readonly heroRigs = new Map<HeroClass, RigKit>();
  private readonly foeRigs = new Map<FoeKind, { kit: RigKit; slots: Partial<HumanoidSlots>; quad: boolean }>();
  private readonly debris = new Debris(48, mulberry32(21));
  private debrisT = -1;
  private heroMove = 0;
  private lastWalk = 0;
  /** Foes drawn last frame (id → where and how), to shatter the ones that vanish at night. */
  private liveFoes = new Map<number, { kind: FoeKind; x: number; y: number; z: number; yaw: number; xf: ReturnType<typeof drawRig> }>();
  /** Tree id → its species mesh (slice 19), picked once from zone + river distance. */
  private readonly treeMesh = new Map<number, Mesh3D>();
  /** Ground wetness 0..1: soaks in through a squall, dries slowly after. */
  private wet = 0;
  private weatherT = -1;
  private lastCam: Cam3D | null = null;
  private readonly heroMeshes = new Map<string, Mesh3D>();
  private readonly npcMeshes = new Map<string, Mesh3D>();
  private readonly foeMeshes = new Map<FoeKind, Mesh3D>();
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
  private readonly tentMesh: Mesh3D;
  private readonly bridgeMesh: Mesh3D;
  /** Reused per-cell lighting scratch (no per-cell allocation on the hot path). */
  private readonly cellLit = { lr: 1, lg: 1, lb: 1, sr: 0, sg: 0, sb: 0, pr: 0, pg: 0, pb: 0 };
  private readonly sharedCellLit = { lr: 1, lg: 1, lb: 1, sr: 0, sg: 0, sb: 0, pr: 0, pg: 0, pb: 0 };
  /** Baked static ground (base colours, AO, water mask), rebuilt when the seed changes. */
  private baked: BakedGround | null = null;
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

  private heroRig(cls: HeroClass): RigKit {
    let k = this.heroRigs.get(cls);
    if (!k) {
      // Voxel coords: 11×11×16 centred on x = 5; the weapon sits at x ≥ 8 (right hand).
      k = buildRig(heroModel(cls, 0), HERO_PARTS, (x, _y, z) => {
        if (x >= 8 && z >= 5) return 5;
        if (z < 4) return x < 5 ? 1 : 2;
        if (z >= 10) return 3;
        if (x <= 2 && z >= 5) return 4;
        return 0;
      }, 1.35);
      this.heroRigs.set(cls, k);
    }
    return k;
  }

  private foeRig(kind: FoeKind): { kit: RigKit; slots: Partial<HumanoidSlots>; quad: boolean } {
    let r = this.foeRigs.get(kind);
    if (!r) {
      const sc = kind === "brute" ? 1.55 : kind === "stalker" ? 1.35 : 1.25;
      if (kind === "stalker") {
        // Four-legged wolf (slice 25): legs by quarter, muzzle and ears the head, the tail behind.
        const kit = buildRig(foeModel(kind), QUAD_PARTS, (x, y, z) => {
          if (z < 4) return y < 8 ? (x < 4 ? 1 : 2) : x < 4 ? 3 : 4;
          if ((y <= 3 && z >= 5) || z >= 9) return 5;
          if (y >= 13) return 6;
          return 0;
        }, sc);
        r = { kit, slots: HERO_SLOTS, quad: true };
      } else {
        // Per kind: centre column, leg height, head height, arm column (|dx|), voxel models in models.ts.
        const [c, legZ, headZ, armDx] = kind === "brute" ? [6, 3, 11, 4] : [4, 2, 7, 0];
        const kit = buildRig(foeModel(kind), HERO_PARTS, (x, _y, z) => {
          if (z < legZ) return x < c ? 1 : 2;
          if (z >= headZ) return 3;
          if (armDx && Math.abs(x - c) >= armDx) return x < c ? 4 : 5;
          return 0;
        }, sc);
        r = { kit, slots: HERO_SLOTS, quad: false };
      }
      this.foeRigs.set(kind, r);
    }
    return r;
  }

  private getNpcMesh(role: NpcRole, accent: string): Mesh3D {
    const key = `${role}:${accent}`;
    let m = this.npcMeshes.get(key);
    if (!m) {
      m = meshFromModel(npcModel(role, accent), 1.35, 1.35, true);
      this.npcMeshes.set(key, m);
    }
    return m;
  }

  private getFoeMesh(kind: FoeKind): Mesh3D {
    let m = this.foeMeshes.get(kind);
    if (!m) {
      const sc = kind === "brute" ? 1.55 : kind === "stalker" ? 1.35 : 1.25;
      m = meshFromModel(foeModel(kind), sc, sc, true);
      this.foeMeshes.set(kind, m);
    }
    return m;
  }

  /** Elevated isometric-style 3D camera with double damping, subtle look-ahead & combat zoom (slice 34c). */
  private buildCam(): Cam3D {
    const s = this.sim;
    const isTitle = s.state === "title";
    let rx = isTitle ? 0 : s.hero.x;
    let ry = isTitle ? 8 : s.hero.y;
    const rz = isTitle ? 6 : s.hero.z + 8;

    let zt = 1;
    if (!isTitle && !s.calm) {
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

    if (!this.camInit || this.camWorld !== s.worldVersion || s.calm || isTitle) {
      this.camInit = true;
      this.camWorld = s.worldVersion;
      this.camT = s.t;
      this.camFX = this.camSX = rx;
      this.camFY = this.camSY = ry;
      this.camFZ = this.camSZ = rz;
      this.camZoom = 1;
    } else {
      const dt = Math.min(4, Math.max(0, s.t - this.camT));
      this.camT = s.t;
      if (dt > 0) {
        const k1 = 1 - Math.exp(-0.22 * dt);
        const k2 = 1 - Math.exp(-0.26 * dt);
        const kz = 1 - Math.exp(-0.06 * dt);
        this.camFX += (rx - this.camFX) * k1;
        this.camFY += (ry - this.camFY) * k1;
        this.camFZ += (rz - this.camFZ) * k1;
        this.camSX += (this.camFX - this.camSX) * k2;
        this.camSY += (this.camFY - this.camSY) * k2;
        this.camSZ += (this.camFZ - this.camSZ) * k2;
        this.camZoom += (zt - this.camZoom) * kz;
      }
    }

    const tx = this.camSX, ty = this.camSY, tz = this.camSZ;
    const jx = s.shake > 0 && !s.calm ? Math.sin(s.t * 1.9) * s.shake * 1.5 : 0;
    const jz = s.shake > 0 && !s.calm ? Math.cos(s.t * 2.3) * s.shake * 1.1 : 0;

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
    return makeCam3D(eye, target, this.fb.w, this.fb.h, 50, 8, 640);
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
    return hit ? { x: clamp(hit.x, -WORLD_R, WORLD_R), y: clamp(hit.y, -WORLD_R, WORLD_R) } : null;
  }

  private toScreen2D(cam: Cam3D, wx: number, wy: number, wz: number) {
    return worldToScreen(cam, wx, wy, wz, this.W, this.H, this.fb.w, this.fb.h);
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
    const cx = s.state === "title" ? 0 : s.hero.x;
    const cy = s.state === "title" ? 8 : s.hero.y;
    const pts: { x: number; y: number; z: number; r: number; g: number; b: number; intensity: number; range: number }[] = [];
    const fa = fireLightAtten(day);
    if (s.fire.lit && s.fire.fuel > 0) {
      pts.push({ x: s.fire.x, y: s.fire.y, z: this.heightAt(s.fire.x, s.fire.y) + 10, r: 1, g: 0.64, b: 0.27, intensity: 1.4 * flicker * fa.fire, range: s.fireLightRadius * fa.range });
    }
    if (fa.aura > 0.01) {
      pts.push({ x: s.hero.x, y: s.hero.y, z: s.hero.z + 12, r: 0.55, g: 0.75, b: 0.85, intensity: 0.5 * fa.aura, range: 75 });
    }
    const nearNpcs = [...s.npcs].sort((a, b) => ((a.fireX - cx) ** 2 + (a.fireY - cy) ** 2 - ((b.fireX - cx) ** 2 + (b.fireY - cy) ** 2))).slice(0, 3);
    for (const n of nearNpcs) {
      pts.push({ x: n.fireX, y: n.fireY, z: n.fireZ + 10, r: 1, g: 0.64, b: 0.27, intensity: 1.0 * flicker * fa.fire, range: n.fireRadius * fa.range });
    }
    const nearTorches = [...s.torches].sort((a, b) => ((a.x - cx) ** 2 + (a.y - cy) ** 2 - ((b.x - cx) ** 2 + (b.y - cy) ** 2))).slice(0, 2);
    for (const tc of nearTorches) {
      pts.push({ x: tc.x, y: tc.y, z: tc.z + 10, r: 1, g: 0.64, b: 0.27, intensity: 0.85 * flicker * fa.fire, range: 90 * fa.range });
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
      points: pts.slice(0, 8),
    });
  }

  private drawTerrainAndRiver(cam: Cam3D): void {
    const s = this.sim;
    const fb = this.fb;
    const cx = s.state === "title" ? 0 : s.hero.x;
    const cy = s.state === "title" ? 8 : s.hero.y;

    const x0 = Math.floor((cx - GROUND_RADIUS) / CELL) * CELL;
    const x1 = Math.ceil((cx + GROUND_RADIUS) / CELL) * CELL;
    const y0 = Math.floor((cy - GROUND_RADIUS + 20) / CELL) * CELL;
    const y1 = Math.ceil((cy + GROUND_RADIUS + 40) / CELL) * CELL;
    const fx0 = Math.floor((cx - FINE_RX) / CELL) * CELL;
    const fx1 = Math.ceil((cx + FINE_RX) / CELL) * CELL;
    const fy0 = Math.floor((cy - 80) / CELL) * CELL;
    const fy1 = Math.ceil((cy + 160) / CELL) * CELL;
    const baked = this.ground();
    const maxR2 = (GROUND_RADIUS + CELL) * (GROUND_RADIUS + CELL);
    const L = this.cellLit;
    const SL = this.sharedCellLit;
    const hasLights = fb.lights !== null;
    const wetK = 1 - 0.22 * this.wet;
    const scorches = s.scorches;
    const horSky = this.sky ? this.sky.hor : [149, 171, 122];
    const hSkyR = horSky[0], hSkyG = horSky[1], hSkyB = horSky[2];
    const wt = s.calm ? 0 : s.t * 0.08;
    const bakeData = baked.data, bakeCorner = baked.corner, bakePuddles = baked.puddles;

    const drawQuad = (
      qx: number, qy: number, step: number,
      z00: number, z10: number, z01: number, z11: number,
      ry: number, hw: number, stitchMask: number, sharedLit: typeof L | null,
      i00 = -1, i10 = 0, i01 = 0, i11 = 0,
    ): void => {
      const mx = qx + step * 0.5, my = qy + step * 0.5;
      const rd = Math.abs(my - ry);
      const bi = bakeIndex(mx, my);
      let br = 75, bg = 93, bb = 59, ao = 1;
      if (bi >= 0) {
        const o = bi * 4;
        br = bakeData[o]; bg = bakeData[o + 1]; bb = bakeData[o + 2]; ao = bakeData[o + 3];
      }

      if (rd < hw) {
        if (bi < 0) { br = 74; bg = 138; bb = 158; }
        const wz = -1.5;
        const wave = Math.sin(s.t * 0.08 + mx * 0.05 + my * 0.08);
        const foam = Math.abs(rd - hw * 0.45) < 4.5 || wave > 0.72;
        const fR = Math.round(br + (255 - br) * 0.78);
        const fG = Math.round(bg + (255 - bg) * 0.78);
        const fB = Math.round(bb + (255 - bb) * 0.78);
        const vdx = cam.ex - mx, vdy = cam.ey - my, vdz = cam.ez - wz;
        const vz = clamp(vdz / (Math.sqrt(vdx * vdx + vdy * vdy + vdz * vdz) || 1), 0, 1);
        const fres = 1 - vz;
        const fk = (0.08 + 0.34 * fres * fres) * (foam ? 0.2 : 1);
        const r0 = foam ? fR : br, g0 = foam ? fG : bg, b0 = foam ? fB : bb;
        const r = Math.round(r0 + (hSkyR - r0) * fk);
        const g = Math.round(g0 + (hSkyG - g0) * fk);
        const b = Math.round(b0 + (hSkyB - b0) * fk);
        if (hasLights) {
          const rnx = Math.sin(wt + mx * 0.055 + my * 0.03) * 0.13 + Math.cos(wt * 1.4 - mx * 0.09 + my * 0.07) * 0.07;
          const rny = Math.cos(wt * 0.9 + my * 0.06 - mx * 0.035) * 0.13 + Math.sin(wt * 1.3 + mx * 0.08 + my * 0.05) * 0.06;
          const rnz = 1 - 0.5 * (rnx * rnx + rny * rny);
          fb.litAt(cam, rnx, rny, rnz, mx, my, wz, L, 8, 1.15, 10);
        } else { L.lr = 1; L.lg = 1; L.lb = 1; L.sr = L.sg = L.sb = 0; }
        fb.drawTri(cam, qx, qy, wz, qx + step, qy, wz, qx + step, qy + step, wz, r, g, b, false, L);
        fb.drawTri(cam, qx, qy, wz, qx + step, qy + step, wz, qx, qy + step, wz, Math.round(r * 0.94), Math.round(g * 0.96), b, false, L);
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
          const landSpec = 0.35 * this.wet + 0.65 * puddle;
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

  private drawFences(cam: Cam3D): void {
    const s = this.sim;
    const fb = this.fb;
    const cx = s.state === "title" ? 0 : s.hero.x;
    const cy = s.state === "title" ? 8 : s.hero.y;
    const propR2 = PROP_RADIUS * PROP_RADIUS;

    for (const f of s.fences) {
      const fx = f.ax - cx, fy = f.ay - cy;
      if (fx * fx + fy * fy > propR2) continue;
      const za = this.heightAt(f.ax, f.ay);
      const zb = this.heightAt(f.bx, f.by);
      const rad = Math.hypot(f.bx - f.ax, f.by - f.ay, zb - za) * 0.5 + 10;
      if (fb.sphereHidden(cam, (f.ax + f.bx) * 0.5, (f.ay + f.by) * 0.5, (za + zb) * 0.5 + 5, rad)) continue;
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
    }
  }

  draw(): Frame {
    const s = this.sim;
    const fb = this.fb;
    if (s.state === "play" && this.prevState !== "play") this.runStartT = s.t;
    this.prevState = s.state;
    const day = s.daylight;

    // Sky follows the hero's biome with an eased transition (no pops crossing borders).
    const zHero = s.zoneAt(s.state === "title" ? 0 : s.hero.x, s.state === "title" ? 8 : s.hero.y);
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
    fb.fogStart = 250 + day * 100;
    fb.fogEnd = 560 + day * 100;
    this.configurePost(hr, hg, hb);
    fb.clearSky(tr, tg, tb, hr, hg, hb, 0.35);

    const cam = this.buildCam();
    this.stepWeather(cam);
    this.stepFlashes();
    this.stepWakeAndPrints();
    this.lastCam = cam;
    this.updateRig();

    // 1. 3D Terrain, Sunken River, Arched Bridges & Split-Rail Fences
    this.drawTerrainAndRiver(cam);
    this.prints.draw(fb, cam, this.heightFn, s.state === "title" ? 0 : s.hero.x, s.state === "title" ? 8 : s.hero.y, DECOR_RADIUS);
    for (const b of s.bridges) this.drawBridge(cam, b);
    this.drawFences(cam);

    const forest = getForestMeshes();
    const cx = s.state === "title" ? 0 : s.hero.x;
    const cy = s.state === "title" ? 8 : s.hero.y;

    const propR2 = PROP_RADIUS * PROP_RADIUS;
    const tentR2 = (PROP_RADIUS + 30) * (PROP_RADIUS + 30);
    // 2. Main Camp Tent & Mastery Banners (gated on tent pos) + Campfire Pit (+ Orbiting Ember Wisps if unlocked)
    if ((s.tent.x - cx) ** 2 + (s.tent.y - cy) ** 2 <= tentR2) {
      fb.drawMesh(cam, this.tentMesh, s.tent.x, s.tent.y, this.heightAt(s.tent.x, s.tent.y), s.tent.yaw, 1, 1);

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

      // Log seat / anvil / crate beside the NPC
      fb.drawMesh(cam, this.logMesh, n.fireX - (n.x - n.fireX) * 0.6, n.fireY + 12, n.fireZ + 1, 0.8, 1.35, 1);

      // The Wanderer NPC (facing their fire or the hero)
      const bob = Math.abs(Math.sin(s.t * 0.05 + n.x)) * 0.7;
      fb.drawMesh(cam, this.getNpcMesh(n.id, n.accent), n.x, n.y, n.z + bob, -n.yaw + Math.PI, 1, 1.1);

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
        mesh = forest.ruinPillar;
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
      fb.drawMesh(cam, mesh, r.x, r.y, r.z, r.yaw, r.scale, tint, emit, spec, shin);
      fb.swayX = fb.swayY = fb.swayZ = 0;
    }

    // Camp scatter: pebbles and dry tufts seeded around the clearing to break
    // the ground grid where it is barest. Render-only, deterministic, no sim state.
    if (this.scatterWorld !== s.worldVersion) {
      this.scatterWorld = s.worldVersion;
      this.scatterCache = [];
      for (let k = 0; k < 24; k++) {
        const px = (hash2(k, 17, 5) - 0.5) * 150;
        const py = (hash2(k, 41, 6) - 0.5) * 150;
        if ((px - s.fire.x) ** 2 + (py - s.fire.y) ** 2 < 144) continue;
        if ((px - s.tent.x) ** 2 + (py - s.tent.y) ** 2 < 169) continue;
        if (s.isWater(px, py)) continue;
        const gz = this.heightAt(px, py);
        if (hash2(k, 77, 8) < 0.55) {
          this.scatterCache.push({ x: px, y: py, z: gz, pebble: true, w: 0.8 + hash2(k, 91, 9) * 1.2, h: 1 + hash2(k, 93, 10) * 1.2 });
        } else {
          this.scatterCache.push({ x: px, y: py, z: gz, pebble: false, w: 0.7, h: 2.5 + hash2(k, 95, 11) * 2 });
        }
      }
    }
    for (const sc of this.scatterCache) {
      if ((sc.x - cx) ** 2 + (sc.y - cy) ** 2 > propR2) continue;
      if (sc.pebble) {
        fb.drawBox(cam, sc.x - sc.w, sc.y - sc.w * 0.7, sc.z, sc.x + sc.w, sc.y + sc.w * 0.7, sc.z + sc.h, 120, 108, 96, true);
      } else {
        fb.drawBox(cam, sc.x - 0.7, sc.y - 0.7, sc.z, sc.x + 0.7, sc.y + 0.7, sc.z + sc.h, 74, 96, 52, true);
        fb.drawBox(cam, sc.x - 1.4, sc.y - 0.4, sc.z, sc.x + 1.4, sc.y + 0.4, sc.z + sc.h * 0.55, 86, 110, 60, true);
      }
    }


    // 3b. Set dressing (slice 24): graves, bones, webs, fences, carts, wells,
    // signposts, cairns, statues and grass, by zone. Grass and webs sway.
    const wind = s.calm ? 0 : treeWind(s.weather);
    for (const d of s.decor) {
      if (Math.abs(d.x - cx) > DECOR_RADIUS || Math.abs(d.y - cy) > DECOR_RADIUS) continue;
      const mesh = propMesh(d.kind, d.v);
      if (fb.sphereHidden(cam, d.x, d.y, d.z + mesh.cz * d.s, mesh.rad * d.s + (mesh.sway ? 6 : 0))) continue;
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
      fb.swayX = fb.swayY = fb.swayZ = 0;
    }

    // 4. Low-Poly Faceted Trees (or Stumps / Regrowing Saplings)
    const sx = cx - cam.ex, sy = cy - cam.ey, len2 = sx * sx + sy * sy || 1;
    const invLen = 1 / Math.sqrt(len2);
    for (const tr of s.trees) {
      if ((tr.x - cx) ** 2 + (tr.y - cy) ** 2 > propR2) continue;
      if (tr.respawnTimer > 0) {
        const isSap = tr.respawnTimer < CYCLE_FRAMES;
        const mesh = isSap ? forest.sapling : forest.stump;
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
        fb.swayX = fb.swayY = fb.swayZ = 0;
        continue;
      }

      const mesh = this.treeMeshFor(tr, forest.birchTrees);
      const shakeX = tr.shake > 0 ? Math.sin(tr.shake * 1.7) * 1.8 : 0;
      if (fb.sphereHidden(cam, tr.x + shakeX, tr.y, tr.z + mesh.cz * tr.scale, mesh.rad * tr.scale)) continue;

      const t = ((tr.x - cam.ex) * sx + (tr.y - cam.ey) * sy) / len2;
      fb.stipple =
        s.state === "play" &&
        t > 0.15 &&
        t < 0.98 &&
        Math.abs((tr.x - cam.ex) * sy - (tr.y - cam.ey) * sx) * invLen < 18;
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
    const seen = new Map<number, { kind: FoeKind; x: number; y: number; z: number; yaw: number; xf: ReturnType<typeof drawRig> }>();
    for (const e of s.enemies) {
      if (e.hp <= 0 || (e.x - cx) ** 2 + (e.y - cy) ** 2 > propR2) continue;
      const bob = 0;
      // Readability floor scales with the foe's biome darkness; terrain
      // shadow and baked AO apply on top so foes sit in the world light.
      const fl = lookOf(s.zoneAt(e.x, e.y)).foeFloor;
      const tint = e.hitFlash > 0 ? 2.2 : 1.25 * fl * this.aoAt(e.x, e.y); // flat floor; the rig darkens with distance
      // Part rig (slice 21): legs stride, arms swing, the body rocks back when hit.
      const fr = this.foeRig(e.kind);
      const ph = s.calm ? 0 : s.animT * 0.2 + e.id, mv = s.calm ? 0 : 1, flinch = e.hitFlash > 0 ? e.hitFlash / 8 : 0;
      // Slice 25: the stalker trots on four legs, the imp hovers; the brute walks.
      const pose = fr.quad
        ? quadrupedPose(fr.kit.parts.length, QUAD_SLOTS, ph, mv, flinch)
        : e.kind === "imp"
          ? hoverPose(fr.kit.parts.length, fr.slots, s.calm ? 0 : s.animT * 0.05 + e.id, mv, flinch, s.calm ? 2 : 3)
          : humanoidPose(fr.kit.parts.length, fr.slots, ph, mv, -1, flinch);
      const fyaw = -e.yaw + Math.PI;
      const xf = drawRig(fb, cam, fr.kit, pose, e.x, e.y, e.z + bob, fyaw, tint, this.sunExposure(e.x, e.y, e.z + bob + 8));
      seen.set(e.id, { kind: e.kind, x: e.x, y: e.y, z: e.z + bob, yaw: fyaw, xf });
    }
    // Foes killed this tick break into their parts, each kind in its own way.
    for (const d of s.deaths) {
      const f = this.liveFoes.get(d.id) ?? seen.get(d.id);
      if (!f?.xf) continue;
      const k = 1.4 / Math.sqrt(FOE_MASS[d.kind]);
      this.debris.shatter(this.foeRig(f.kind).kit, f.xf, f.x, f.y, f.z, f.yaw, d.kx * k, d.ky * k, 1, DEATH_STYLE[d.kind]);
      if (!s.calm) {
        if (d.kind === "imp") this.flashes.add(f.x, f.y, f.z + 10, 1, 0.55, 0.18, 1.35, 22, 115);
        else if (d.kind === "brute") this.flashes.add(f.x, f.y, f.z + 10, 1, 0.72, 0.35, 1.45, 26, 130);
        else this.flashes.add(f.x, f.y, f.z + 10, 0.55, 0.8, 1.0, 1.1, 20, 105);
      }
      if (d.kind === "stalker" || d.kind === "brute") {
        if (this.splats.length >= 12) this.splats.shift();
        this.splats.push({
          x: f.x, y: f.y,
          r: d.kind === "brute" ? 11 : 9,
          ttl: 420, maxTtl: 420,
          col: d.kind === "brute" ? [46, 38, 30] : [26, 16, 32],
        });
      }
    }
    s.deaths.length = 0;
    this.liveFoes = seen;
    {
      const steps = this.debrisT < 0 ? 1 : Math.min(4, Math.max(0, s.animT - this.debrisT));
      this.debrisT = s.animT;
      for (let i = 0; i < steps; i++) this.debris.step(this.heightFn);
      this.debris.draw(fb, cam);
    }

    // 7. Projectiles (Arrows & Teal Magic Bolts + jagged arc trails) — emissive, bypass the rig
    {
      const rig = fb.lights;
      fb.setLights(null);
      for (const p of s.projectiles) {
        const [pr, pg, pb] = rgb(p.color);
        const sz = p.cls === "magic" ? 2.4 : 1.5;
        fb.glowPaint = p.cls === "magic" ? 220 : 0;
        fb.drawBox(cam, p.x - sz, p.y - sz, p.z - sz, p.x + sz, p.y + sz, p.z + sz, pr, pg, pb);
        if (p.cls === "magic" && !s.calm) {
          const sp = Math.hypot(p.vx, p.vy, p.vz) || 1;
          const bx = -p.vx / sp, by = -p.vy / sp, bz = -p.vz / sp;
          let px = p.x, py = p.y, pz = p.z;
          for (let k = 1; k <= 3; k++) {
            const jx = Math.sin(s.t * 0.9 + k * 2.1 + p.id) * 2.4;
            const jy = Math.cos(s.t * 1.1 + k * 1.7 + p.id) * 2.4;
            const nx = p.x + bx * k * 5.5 + jx, ny = p.y + by * k * 5.5 + jy, nz = p.z + bz * k * 5.5;
            fb.drawRibbon(cam, px, py, pz, nx, ny, nz, 1.5 * (1 - k * 0.2), 46, 230, 200, 160);
            fb.drawRibbon(cam, px, py, pz, nx, ny, nz, 0.7 * (1 - k * 0.2), 170, 255, 248, 230);
            px = nx; py = ny; pz = nz;
          }
        }
      }
      if (s.heroClass === "melee" && s.hero.swingTimer > 0 && !s.calm) {
        const k = s.hero.swingTimer / 12;
        const rad = 15, baseA = s.hero.yaw;
        for (let i = 0; i < 4; i++) {
          const a0 = baseA - 1.0 + i * 0.5, a1 = a0 + 0.5;
          fb.drawRibbon(
            cam,
            s.hero.x + Math.sin(a0) * rad, s.hero.y + Math.cos(a0) * rad, s.hero.z + 10,
            s.hero.x + Math.sin(a1) * rad, s.hero.y + Math.cos(a1) * rad, s.hero.z + 10,
            1.4 * k, 255, 224, 155, Math.round(150 * k),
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
        }
      }
      if (lightsOff) {
        fb.glowPaint = 0;
        fb.setLights(prevLights);
      }
    }

    // 9. Hero Character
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
      const kit = this.heroRig(s.heroClass);
      const pose = humanoidPose(kit.parts.length, HERO_SLOTS, h.walkPhase, s.calm ? 0 : this.heroMove, h.swingTimer > 0 ? 1 - h.swingTimer / 12 : -1, h.hurtTimer > 0 ? h.hurtTimer / 14 : 0);
      drawRig(fb, cam, kit, pose, h.x + lungeX, h.y + lungeY, h.z + bob, -h.yaw + Math.PI, tint, this.sunExposure(h.x + lungeX, h.y + lungeY, h.z + bob + 8));
    }

    // 3D voxel flames depth-tested inside fb so they glow cleanly without 2D halo rings.
    this.drawVoxelFlames(cam);

    // Grounding shadows (3D fans in the framebuffer), interactive ground fog, then weather & post before blit.
    this.drawBlobShadows(cam);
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
    this.applyPost();
    // Blit 3D Framebuffer to full canvas
    this.blitFB(fb);

    this.drawWaterGlints(cam);
    this.drawParticleFx(cam);

    // 10. Crisp 2D Overlays (Enemy & Tree health bars, NPC names & dialogue, bridge labels, HUD)
    this.drawWorldOverlays(cam);

    if (s.state === "title") {
      this.drawTitle();
    } else if (s.state === "play") {
      this.drawHud(cam);
      if (s.showMap) this.drawMap();
    } else if (s.state === "over") {
      this.drawHud(cam);
      this.drawGameOver();
    }

    return this.snapshot();
  }

  /**
   * 3D voxel-block flames (shared `drawVoxelFlame`) drawn inside `fb` with
   * `glowPaint` so they depth-test against rocks/logs and bloom organically.
   */
  private drawVoxelFlames(cam: Cam3D): void {
    const s = this.sim, fb = this.fb;
    const nightK = clamp(fireLightAtten(s.daylight).bloom / 0.58, 0, 1);
    const windX = s.weather === "squall" ? -2.8 : s.weather === "breeze" ? -1.5 : -0.45;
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
    const sp = speciesFor(tr.kind, s.zoneAt(tr.x, tr.y), Math.abs(tr.y - s.riverCenterY(tr.x)));
    const list = sp === "birch" ? birch : getFlora()[sp];
    m = list[tr.variant % list.length];
    this.treeMesh.set(tr.id, m);
    return m;
  }

  /** Every visible flame (campfire, NPC fires, torches) with its size, heat, and base Z. */
  private forFires(fn: (wx: number, wy: number, wz: number, size: number, heat: number, baseZ: number) => void): void {
    const s = this.sim;
    const cx = s.state === "title" ? 0 : s.hero.x;
    const cy = s.state === "title" ? 8 : s.hero.y;
    const propR2 = PROP_RADIUS * PROP_RADIUS;
    if (s.fire.lit && s.fire.fuel > 0 && (s.fire.x - cx) ** 2 + (s.fire.y - cy) ** 2 <= propR2) {
      const pz = this.pitBaseZ(s.fire.x, s.fire.y);
      fn(s.fire.x, s.fire.y, pz + 7.5, 1, clamp(s.fire.fuel / FIRE_MAX, 0.25, 1), pz + 2.4);
    }
    for (const n of s.npcs) {
      if ((n.fireX - cx) ** 2 + (n.fireY - cy) ** 2 > propR2) continue;
      const pz = Math.max(n.fireZ, this.pitBaseZ(n.fireX, n.fireY));
      fn(n.fireX, n.fireY, pz + 6.8, 0.75, 0.8, pz + 2.0);
    }
    for (const tc of s.torches) {
      if ((tc.x - cx) ** 2 + (tc.y - cy) ** 2 > propR2) continue;
      fn(tc.x + 0.3, tc.y + 0.2, tc.z + 11.2, 0.44, 0.75, tc.z + 10.0);
    }
  }

  /**
   * Weather for the hero's spot (slice 15): rain in a squall, snow instead
   * above the snow line, drifting ash in the crags otherwise. Stepped once per
   * sim tick (catching up at most 4), so frame rate does not change its speed.
   */
  private stepWeather(cam: Cam3D): void {
    const s = this.sim;
    if (this.weatherWorld !== s.worldVersion) {
      this.weatherWorld = s.worldVersion;
      this.fireflies.clear();
      this.hasWxCam = false;
    }
    const playing = s.state === "play";
    const cx = playing ? s.hero.x : 0;
    const cy = playing ? s.hero.y : 8;
    if (this.hasWxCam) {
      const pOld = worldToScreen(cam, this.prevWxCamX, this.prevWxCamY, this.prevWxCamZ, this.fb.w, this.fb.h, this.fb.w, this.fb.h);
      const pNew = worldToScreen(cam, this.camSX, this.camSY, this.camSZ, this.fb.w, this.fb.h, this.fb.w, this.fb.h);
      if (pOld && pNew) this.weather.pan(pOld.x - pNew.x, pOld.y - pNew.y);
    }
    this.prevWxCamX = this.camSX;
    this.prevWxCamY = this.camSY;
    this.prevWxCamZ = this.camSZ;
    this.hasWxCam = true;

    const steps = this.weatherT < 0 ? 1 : Math.min(4, Math.max(0, s.t - this.weatherT));
    this.weatherT = s.t;
    const pick = pickWeather(s.weather, playing ? s.zoneAt(s.hero.x, s.hero.y) : "clearing", playing ? this.heightAt(s.hero.x, s.hero.y) : 0, playing ? s.daylight : 1);
    const fxOn = !s.calm && playing && arcadeFx().weather;
    const type: WeatherType = !fxOn ? "none" : pick.type;
    const screenType: WeatherType = type === "firefly" ? "none" : type;
    const wind = s.weather === "squall" ? -0.9 : s.weather === "breeze" ? -0.5 : -0.15;
    for (let i = 0; i < steps; i++) {
      this.weather.step(screenType, screenType === "none" ? 0 : pick.intensity, wind, this.fb.w, this.fb.h);
      this.fireflies.step(type === "firefly", cx, cy, 195, 1);
      this.wet = s.weather === "squall" ? Math.min(1, this.wet + 1 / 400) : Math.max(0, this.wet - 1 / 1200);
    }
  }

  private applyPost(): void {
    const s = this.sim, fb = this.fb;
    const dark = 1 - s.daylight;
    const fx = arcadeFx();
    this.post.apply(fb, { bloom: fx.bloom ? 0.38 + 0.34 * dark : 0, vignette: vignetteFor(s.calm ? 0.9 : 1.1), grain: s.calm || !fx.grain ? 0 : 180, seed: s.t >> 1 });
  }

  /** Per-tri grade + valley mist for this frame (before clearSky, which grades the sky too). */
  private configurePost(hr: number, hg: number, hb: number): void {
    const s = this.sim, fb = this.fb;
    const dark = 1 - s.daylight;
    const sun = rigSun(s.daylight, s.cycleTick / CYCLE_FRAMES);
    const warm = clamp((sun.r - sun.b) * 1.6, 0, 1);
    const ground = s.state === "title" ? 0 : this.heightAt(s.hero.x, s.hero.y);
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
    if (this.wakeWorld !== s.worldVersion) {
      this.wakeWorld = s.worldVersion;
      this.wake.clear();
      this.fog.clear();
      this.prints.clear();
      this.wakeT = s.t;
      this.lastWakeSteps = 1;
      return;
    }
    const steps = this.wakeT < 0 ? 1 : Math.min(4, Math.max(0, s.t - this.wakeT));
    this.wakeT = s.t;
    this.lastWakeSteps = steps;
    if (steps > 0) {
      this.wake.step(steps);
      this.prints.step(steps);
    }
    if (s.state === "play") {
      const h = s.hero;
      if (Math.abs(h.vx) + Math.abs(h.vy) > 0.15) {
        this.wake.stamp(h.x, h.y, h.vx, h.vy, 24, 0.9, 95, true);
      }
      if (!s.isWater(h.x, h.y)) {
        const hz = this.heightAt(h.x, h.y);
        const pk: FootprintKind | null = hz > SNOW_LINE ? "snow" : this.wet > 0.22 ? "mud" : s.zoneAt(h.x, h.y) === "crags" ? "ash" : null;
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

  /** Advance transient flashes and pop bursts for magic impacts or stoked campfires. */
  private stepFlashes(): void {
    const s = this.sim;
    if (this.flashWorld !== s.worldVersion) {
      this.flashWorld = s.worldVersion;
      this.flashes.clear();
      this.prevMagic.clear();
      this.prevLit = s.fire.lit;
      this.prevFuel = s.fire.fuel;
      this.flashT = s.t;
      return;
    }
    const steps = this.flashT < 0 ? 1 : Math.min(4, Math.max(0, s.t - this.flashT));
    this.flashT = s.t;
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
    const cx = s.state === "title" ? 0 : s.hero.x;
    const cy = s.state === "title" ? 8 : s.hero.y;
    // Shadows stretch as the sun drops and swing around it: short at noon,
    // long toward dawn/dusk, following the orbital sun (or moon at night).
    const sun = rigSun(day, s.cycleTick / CYCLE_FRAMES);
    const stretch = 1 + (1 - clamp(sun.elev, 0, 1)) * 2.5;
    const hl = Math.hypot(sun.dirX, sun.dirY) || 1;
    const shX = (-sun.dirX / hl) * 4 * stretch, shY = (-sun.dirY / hl) * 4 * stretch;
    // Shadow fans and conforming kill splats are dark paint: bypass the rig so they never get lit.
    const rig = this.fb.lights;
    this.fb.setLights(null);
    if (this.splatWorld !== s.worldVersion) {
      this.splatWorld = s.worldVersion;
      this.splats.length = 0;
      this.splatT = s.t;
    }
    const sSteps = this.splatT < 0 ? 0 : Math.min(4, Math.max(0, s.t - this.splatT));
    this.splatT = s.t;
    if (this.splats.length > 0) {
      for (let i = this.splats.length - 1; i >= 0; i--) {
        const sp = this.splats[i];
        sp.ttl -= sSteps;
        if (sp.ttl <= 0) { this.splats.splice(i, 1); continue; }
        if ((sp.x - cx) ** 2 + (sp.y - cy) ** 2 > PROP_RADIUS * PROP_RADIUS) continue;
        this.fb.stipple = true;
        this.fb.drawGroundShadow(cam, sp.x, sp.y, this.heightFn, sp.r * Math.min(1, sp.ttl / 90 + 0.3), sp.col[0], sp.col[1], sp.col[2], 20);
        this.fb.stipple = false;
      }
    }
    const fireShadowK = fireLightAtten(day).shadow;
    const cast = (wx: number, wy: number, rad: number) => {
      let ox = shX, oy = shY;
      if (fireShadowK > 0) {
        let best = 0;
        for (const f of fires) {
          if (!f.on) continue;
          const d = Math.hypot(wx - f.x, wy - f.y);
          if (d < f.r && f.r - d > best) {
            best = f.r - d;
            const push = 2 + (6 * (f.r - d)) / f.r;
            const fx = ((wx - f.x) / (d || 1)) * push;
            const fy = ((wy - f.y) / (d || 1)) * push * 0.7 + 1;
            ox = shX + (fx - shX) * fireShadowK;
            oy = shY + (fy - shY) * fireShadowK;
          }
        }
      }
      this.fb.stipple = true;
      this.fb.drawGroundShadow(cam, wx + ox, wy + oy, this.heightFn, rad, 14, 18, 30, 20);
      this.fb.stipple = false;
    };
    const propR2 = PROP_RADIUS * PROP_RADIUS;
    cast(s.fire.x, s.fire.y, 10);
    cast(s.tent.x, s.tent.y, 14);
    for (const n of s.npcs) {
      if ((n.x - cx) ** 2 + (n.y - cy) ** 2 > propR2) continue;
      cast(n.x, n.y, 6);
    }
    for (const e of s.enemies) {
      if (e.hp <= 0 || (e.x - cx) ** 2 + (e.y - cy) ** 2 > propR2) continue;
      cast(e.x, e.y, e.kind === "brute" ? 8 : 6);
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

  private drawWaterGlints(cam: Cam3D): void {
    const s = this.sim;
    if (!s.fire.lit) return;
    const glintK = fireLightAtten(s.daylight).glint;
    if (glintK <= 0.08) return;
    const spots = [
      { x: s.fire.x, y: s.fire.y, a: 0.16 },
      ...s.npcs.map((n) => ({ x: n.fireX, y: n.fireY, a: 0.12 })),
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

  private drawWorldOverlays(cam: Cam3D): void {
    const s = this.sim;

    // Damaged tree health bars
    for (const tr of s.trees) {
      if (tr.respawnTimer > 0 || tr.hp >= tr.maxHp) continue;
      const sp = this.toScreen2D(cam, tr.x, tr.y, tr.z + 28);
      if (!sp) continue;
      const w = 18;
      this.rect(sp.x - w / 2 - 1, sp.y - 1, w + 2, 4, INK, 0.85);
      this.rect(sp.x - w / 2, sp.y, Math.round((w * tr.hp) / tr.maxHp), 2, "#a8e05f");
    }

    // Wanderer NPC name tags, upgrade tier badges & dialogue speech bubbles
    for (const n of s.npcs) {
      if (Math.hypot(n.x - s.hero.x, n.y - s.hero.y) > 210) continue;
      const sp = this.toScreen2D(cam, n.x, n.y, n.z + 24);
      if (!sp) continue;
      const tag = n.level > 0 ? `${n.name} · LV${n.level}` : `${n.name} · ${n.title}`;
      this.textC(tag, sp.x, sp.y - 4, n.accent);

      if (n.sayTimer > 0 || Math.hypot(n.fireX - s.hero.x, n.fireY - s.hero.y) < 62) {
        this.speechBubble(sp.x, sp.y - 18, n.say, { border: n.accent, borderAlpha: 0.6, alpha: 0.88 });
      }
    }

    // Enemy health bars & task labels
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      const sp = this.toScreen2D(cam, e.x, e.y, e.z + 24);
      if (!sp) continue;
      const w = e.kind === "brute" ? 24 : 16;
      this.rect(sp.x - w / 2 - 1, sp.y - 1, w + 2, 4, INK, 0.85);
      this.rect(sp.x - w / 2, sp.y, Math.round((w * e.hp) / e.maxHp), 2, "#ff4d6d");
      if (e.taskTitle && Math.hypot(e.x - s.hero.x, e.y - s.hero.y) < 140) {
        this.textC(PixelPainter.clip(e.taskTitle, 14), sp.x, sp.y - 8, e.accent);
      }
    }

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

  private drawHud(cam: Cam3D): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const lx = f.top.lx, rx = f.top.rx, ty = f.top.y;

    this.band(0, ty + 24, 0.65);

    const phaseCol = s.phase === "day" ? "#fff2a0" : s.phase === "dusk" ? "#ff9e44" : "#8fb8ff";
    const weatherTag = s.weather === "squall" ? " · RAIN" : s.weather === "breeze" ? " · WIND" : "";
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

    const hpStr = `HP ${Math.ceil(s.hero.hp)}`;
    this.text(hpStr, rx - textWidth(hpStr), ty + 10, s.hero.hp < 35 ? "#ff4d6d" : "#8dff9a");

    // Day-to-night cycle progress bar
    const frac = clamp(s.cycleTick / CYCLE_FRAMES, 0, 1);
    const barW = rx - lx;
    this.rect(lx, ty + 18, barW, 2, "#151c2e");
    this.rect(lx, ty + 18, Math.round(barW * frac), 2, phaseCol);
    this.rect(lx + Math.round(barW * DUSK_FRAC), ty + 17, 1, 4, "#ff9e44");
    this.rect(lx + Math.round(barW * NIGHT_FRAC), ty + 17, 1, 4, "#ff4d6d");

    // Compass Strip (showing bearings to Home Camp, Wanderer Fires, and Night Threats) + MAP button
    const mb = s.mapButtonRect();
    this.drawCompassStrip(cam, lx, mb.x - 6, ty + 23);
    this.pill(mb, "MAP", { active: s.showMap, fg: "#c7e4ff", border: "#c7e4ff" });

    if (s.bannerTimer > 0) {
      this.bannerBar(ty + 38, s.bannerText, s.bannerColor, 0.6, 38, f.content.cx);
    }

    // Trade with Wanderer NPC, Feed/Light Main Fire, OR Place Portable Torch button
    const npc = s.nearbyNpc;
    if (npc) {
      const fb = s.feedButtonRect();
      const cost = s.npcUpgradeCost(npc);
      const canAfford = s.hero.wood >= cost && npc.level < npc.maxLevel;
      this.rect(fb.x, fb.y, fb.w, fb.h, INK, 0.92);
      this.strokeRect(fb.x, fb.y, fb.w, fb.h, canAfford ? npc.accent : "#5b6b82");
      const shortUpgrade = npc.upgradeLabel.split(" (")[0];
      const label =
        npc.level >= npc.maxLevel
          ? `${npc.name}: MAXED`
          : `${shortUpgrade} (${cost}W)${s.inputMode === "pointer" ? " (E)" : ""}`;
      this.textC(PixelPainter.clip(label, Math.floor((fb.w - 6) / 4)), fb.x + fb.w / 2, fb.y + 6, canAfford ? "#fff2a0" : "#8b98bc");
    } else if (s.canFeedFire) {
      const fb = s.feedButtonRect();
      this.rect(fb.x, fb.y, fb.w, fb.h, INK, 0.9);
      this.strokeRect(fb.x, fb.y, fb.w, fb.h, "#ffb347");
      const label = !s.fire.lit
        ? s.inputMode === "pointer" ? "LIGHT FIRE (E)" : "TAP: LIGHT FIRE"
        : s.inputMode === "pointer" ? "FEED FIRE +1 WOOD (E)" : "TAP: FEED FIRE";
      this.textC(PixelPainter.clip(label, Math.floor((fb.w - 6) / 4)), fb.x + fb.w / 2, fb.y + 6, "#fff2a0");
    } else if (s.canPlaceTorch) {
      const fb = s.feedButtonRect();
      this.rect(fb.x, fb.y, fb.w, fb.h, INK, 0.92);
      this.strokeRect(fb.x, fb.y, fb.w, fb.h, "#ffb347");
      const label = s.inputMode === "pointer" ? "PLACE TORCH (2W) (E)" : "PLACE TORCH (2W)";
      this.textC(PixelPainter.clip(label, Math.floor((fb.w - 6) / 4)), fb.x + fb.w / 2, fb.y + 6, "#fff2a0");
    }

    // On-screen action button (Chop / Attack)
    const ab = s.actionButtonRect();
    const spec = HERO_SPECS[s.heroClass];
    const target = s.findActionTarget();
    const actLabel = target?.kind === "enemy" ? "ATK" : target?.kind === "tree" ? "CHOP" : s.heroClass === "magic" ? "CAST" : s.heroClass === "range" ? "SHOT" : "AXE";
    this.rect(ab.x, ab.y, ab.w, ab.h, INK, 0.85);
    this.strokeRect(ab.x, ab.y, ab.w, ab.h, spec.accent);
    this.textC(actLabel, ab.x + ab.w / 2, ab.y + 7, spec.accent);
    this.textC(s.inputMode === "pointer" ? "SPC" : "TAP", ab.x + ab.w / 2, ab.y + 16, "#c7e4ff");
  }

  /**
   * Compass strip below the HUD: pins Home Camp and the 4 Wanderer NPC fires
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
        return {
          x: n.fireX,
          y: n.fireY,
          label: `${n.name} ${Math.round(d / 10)}M`,
          col: n.accent,
          hot: s.phase === "day" && s.hero.wood >= s.npcUpgradeCost(n) && n.level < n.maxLevel,
        };
      }),
    ];
    this.drawCompass(y, lx, rx, cam, markers, s.hero.x, s.hero.y, s.calm, s.t, 22, 0.22);
  }

  /**
   * Top-down Forest Map (`M` or `MAP` button), pausing the clock while open:
   * - River & two project bridges (+ watchfire status)
   * - Standing trees (green dots) vs. chopped regrowing stumps (brown dots)
   * - Central campfire & its light ring
   * - Four Wanderer NPC fires, their biome names, and upgrade levels
   * - Hero position & active night enemies
   */
  private drawMap(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const cx = f.content.cx;
    this.rect(0, 0, this.W, this.H, INK, 0.9);

    const top = f.top.y + 28;
    const R = Math.floor(Math.max(48, Math.min((f.content.rx - f.content.lx) / 2 - 10, (f.bottom.y - top - 44) / 2)));
    const cy = top + 12 + R;
    const scale = R / (540 * WORLD_SCALE);
    const at = (wx: number, wy: number): [number, number] => [
      Math.round(cx + wx * scale),
      Math.round(cy - wy * scale),
    ];

    this.textC("THE FOREST MAP", cx, top, "#fff2a0");
    this.rect(cx - R - 2, cy - R - 2, R * 2 + 4, R * 2 + 4, "#111b14");
    this.strokeRect(cx - R - 2, cy - R - 2, R * 2 + 4, R * 2 + 4, "#3a4e3d");

    // 1. Dirt roads connecting camp, bridges and wanderer fires
    for (const [ax, ay, bx, by] of s.roads) {
      const [x0, y0] = at(ax, ay), [x1, y1] = at(bx, by);
      this.line(x0, y0, x1, y1, "#593e28");
    }

    // 2. Winding river across the map
    for (let wx = -500; wx < 500; wx += 20) {
      const [x0, y0] = at(wx, s.riverCenterY(wx));
      const [x1, y1] = at(wx + 20, s.riverCenterY(wx + 20));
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
      if (Math.abs(tr.x) > 520 || Math.abs(tr.y) > 520) continue;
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

    // 6. Four Wanderer NPC Fires & their upgrade levels
    for (const n of s.npcs) {
      const [nx, ny] = at(n.fireX, n.fireY);
      this.circle(nx, ny, 2.5, n.accent);
      const tag = `${n.name}${n.level > 0 ? ` L${n.level}` : ""}`;
      this.textC(tag, clamp(nx, cx - R + 16, cx + R - 16), ny - 8, n.accent);
    }

    // 7. Night enemies (red dots)
    for (const e of s.enemies) {
      if (e.hp <= 0) continue;
      const [ex, ey] = at(e.x, e.y);
      this.px(ex, ey, "#ff4d6d", 2);
    }

    // 8. Hero marker
    const [hx, hy] = at(s.hero.x, s.hero.y);
    const pulse = !s.calm && ((s.t >> 4) & 1) ? 1 : 0;
    this.circle(hx, hy, 3 + pulse, "#ffffff");
    this.circle(hx, hy, 1.8, HERO_SPECS[s.heroClass].accent);

    this.textC(`TREES: ${standing} STANDING · ${regrowing} REGROWING (3D)`, cx, cy + R + 8, "#a8e05f");
    this.textC(`UPGRADES: ATK L${s.upgrades.power} · BOOTS L${s.upgrades.boots} · RESIN L${s.upgrades.hearth} · WISP L${s.upgrades.wisp}`, cx, cy + R + 18, "#c7e4ff");
    if ((s.t >> 5) & 1) {
      this.textC(s.inputMode === "pointer" ? "PRESS M OR CLICK TO CLOSE" : "TAP TO CLOSE MAP", cx, cy + R + 30, "#ffffff");
    }
  }

  private drawTitle(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const cx = f.content.cx;
    const top = f.top.y + 10;

    this.band(top - 4, 42, 0.68);
    this.textC("A LITTLE FIRE", cx, top + 2, "#ffb347", 2);
    this.textC("CHOP BY DAY · DEFEND THE FLAME BY NIGHT", cx, top + 20, "#fff2a0");
    this.textC("SEEK WANDERER FIRES TO TRADE WOOD FOR UPGRADES", cx, top + 29, "#a8e05f");

    const cards = s.classCardRects();
    for (const c of cards) {
      const spec = HERO_SPECS[c.id];
      const sel = s.heroClass === c.id;
      this.rect(c.x, c.y, c.w, c.h, sel ? "#1b2838" : INK, 0.9);
      this.strokeRect(c.x, c.y, c.w, c.h, sel ? spec.accent : "#3a465e");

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
    this.rect(sb.x, sb.y, sb.w, sb.h, "#1b2838", 0.92);
    this.strokeRect(sb.x, sb.y, sb.w, sb.h, "#ffb347");
    const startText = s.inputMode === "pointer" ? "SPARK THE FIRE (SPACE)" : "TAP TO SPARK THE FIRE";
    this.textC(startText, sb.x + sb.w / 2, sb.y + 7, (s.t >> 4) & 1 ? "#fff2a0" : "#ffb347");

    if (s.best > 0) {
      this.textC(`BEST ${s.best}`, cx, f.bottom.y - 8, "#c7d4e6");
    }
  }

  private drawGameOver(): void {
    const s = this.sim;
    const f = hudFrame(s.hud, this.W, this.H);
    const w = Math.min(210, f.content.rx - f.content.lx - 12);
    const h = 104;
    const x = Math.round(f.content.cx - w / 2);
    const midY = (f.top.y + f.bottom.y) / 2;
    const y = Math.round(midY - h / 2);

    this.rect(x, y, w, h, INK, 0.94);
    this.strokeRect(x, y, w, h, "#ff4d6d");

    this.textC("THE FIRE FADED", f.content.cx, y + 10, "#ff4d6d", 2);
    this.textC(PixelPainter.clip(s.bannerText, 32), f.content.cx, y + 28, "#ffb347");
    this.textC(`NIGHTS: ${s.nightsSurvived} · TREES: ${s.treesChopped} · TRADES: ${s.tradesMade}`, f.content.cx, y + 42, "#c7e4ff");
    this.textC(`FOES SLAIN: ${s.foesSlain} · TASKS: ${s.cleared.length}`, f.content.cx, y + 54, "#8dff9a");
    this.textC(`SCORE ${s.score} · BEST ${s.best}`, f.content.cx, y + 68, "#fff2a0");

    if ((s.t >> 4) & 1) {
      this.textC(s.inputMode === "pointer" ? "SPACE OR CLICK TO TRY AGAIN" : "TAP TO TRY AGAIN", f.content.cx, y + 86, "#ffffff");
    }
  }
}
