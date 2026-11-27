/**
 * A Little Fire — simulation.
 *
 * Day-to-night resource and wave-based survival game.
 * - Choose a hero class: Range (Ranger), Magic (Mystic), or Melee (Warden).
 * - Start beside an unlit fire pit and your tent in a forest clearing.
 * - By day: venture out along dirt paths, across the arched river bridges,
 *   and through varied terrain biomes (Gloomstone Cavern, Amber Crags,
 *   Mossy Stone Ruins, Peat Hollow) to chop down trees for firewood.
 * - Scattered Wanderer NPCs camp out in the forest by their own little fires.
 *   Find them on your journey to trade wood for weapon/magic upgrades, trail
 *   boots, hearth resin, or protective ember wisps.
 * - Trees take 3 full days to regrow (`TREE_RESPAWN_DAYS = 3`), forcing you
 *   to wander further from the fire each day and manage your return before dark.
 * - By night: feed the fire to keep it burning and protect it from waves of
 *   forest creatures (Imps, Stalkers, and Overdue Task Brutes).
 */

import { DEMO_DATA, type ArcadeProject } from "../pixel/arcade-data";
import { hudFrame, NO_HUD, type InputMode, type PixelHud } from "../pixel/hud";
import { clamp } from "../pixel/kinds";
import { fnv1a } from "../pixel/sim-kit";
import { fbm, mulberry32 } from "../pixel/terrain";
import { tickerDuration } from "../pixel/ui";
import type { AmbienceLevels } from "../pixel/ambience";
import { decorRadius, placeDecor, type DecorProp } from "./decor";
import { BAKE_R, WORLD_SCALE as WS } from "./ground";
import { HERO_SPECS, type FoeKind, type HeroClass, type NpcRole } from "./models";

/** World radius; the layout is spread by `WORLD_SCALE` (see ground.ts). */
export const WORLD_R = BAKE_R;
/** One full day-night cycle: 90 seconds at 60 Hz (58s day/dusk, 32s night). */
export const CYCLE_FRAMES = 5400;
export const DUSK_FRAC = 0.56;
export const NIGHT_FRAC = 0.66;
/** How many full cycles a chopped tree takes to regrow. */
export const TREE_RESPAWN_DAYS = 3;
export const TREE_RESPAWN_FRAMES = CYCLE_FRAMES * TREE_RESPAWN_DAYS;

export const FIRE_MAX = 100;
export const FIRE_START = 65;
export const WOOD_FUEL = 18;
export const BURN_DAY = 0.0085;
export const BURN_NIGHT = 0.022;
/** Default wood carry capacity before Trail Pack upgrades. */
export const BASE_MAX_WOOD = 8;
/** Wood drop cap and ground lifetime so late-night clearings never stay cluttered. */
export const MAX_WOOD_DROPS = 28;
export const WOOD_DROP_TTL = Math.round(CYCLE_FRAMES * 1.5);
/** Topping up an NPC's craft fire costs 1 wood and restores 45% of its stack. */
export const NPC_TOPUP_COST = 1;
export const NPC_TOPUP_GAIN = 45;
/** Portable camp torches: cost in wood and max active wards. */
export const TORCH_COST = 2;
export const MAX_TORCHES = 4;
/** Surviving 5 nights marks a full victory milestone (play continues for high score). */
export const SURVIVE_NIGHTS = 5;

export type LittleFireState = "title" | "play" | "over";
export type DayPhase = "day" | "dusk" | "night";
export type TerrainZone = "clearing" | "woods" | "cavern" | "crags" | "ruins" | "hollow";
export type WeatherKind = "clear" | "breeze" | "squall";
export type EdgeEventKind = "meteor" | "waystone" | "heartwood" | "lantern";

export interface EdgeEvent {
  id: number;
  kind: EdgeEventKind;
  title: string;
  rewardLabel: string;
  dirLabel: string;
  x: number;
  y: number;
  z: number;
  accent: string;
  claimed: boolean;
}
export type LittleFireEvent =
  | "start"
  | "select"
  | "chop"
  | "fell"
  | "pickup"
  | "feed"
  | "upgrade"
  | "attack"
  | "hit"
  | "kill"
  | "hurt"
  | "wave"
  | "phase"
  | "log"
  | "clear"
  | "win"
  | "over";

export interface TreeNode {
  id: number;
  x: number;
  y: number;
  z: number;
  kind: "oak" | "birch";
  variant: number;
  scale: number;
  yaw: number;
  hp: number;
  maxHp: number;
  wood: number;
  /** Ring distance tier (0 = inner clearing edge, 1 = mid woods, 2 = across river / deep woods). */
  ring: 0 | 1 | 2;
  /** Counts down from TREE_RESPAWN_FRAMES while chopped; 0 when standing. */
  respawnTimer: number;
  shake: number;
}

export interface RockProp {
  x: number;
  y: number;
  z: number;
  kind: "rock" | "flower" | "cavern-arch" | "crystal" | "crag" | "ruin";
  variant: number;
  scale: number;
  yaw: number;
}

export interface WandererCamp {
  id: NpcRole;
  name: string;
  title: string;
  zone: TerrainZone;
  zoneLabel: string;
  /** NPC standing position */
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** Their own little campfire position right in front of them */
  fireX: number;
  fireY: number;
  fireZ: number;
  fireRadius: number;
  accent: string;
  noteTitle: string;
  upgradeLabel: string;
  level: number;
  maxLevel: number;
  /** Wood stack fueling the active upgrade tier (`0..stackMax`); fades slowly while `level > 0`. */
  stackFuel: number;
  stackMax: number;
  baseCost: number;
  discovered: boolean;
  say: string;
  sayTimer: number;
  sayDuration: number;
}

export interface ScorchDecal {
  x: number;
  y: number;
  r: number;
  ttl: number;
}

export interface WoodDrop {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  bob: number;
  /** Remaining ticks before decaying back into the forest floor. */
  ttl?: number;
}

export interface Enemy {
  id: number;
  kind: FoeKind;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  yaw: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  hitFlash: number;
  attackCd: number;
  /** Associated workspace task title (clearing this foe clears the task). */
  taskTitle?: string;
  accent: string;
}

/** A foe killed this tick, for the renderer's shatter (drained by it). */
export interface FoeDeath {
  id: number;
  kind: FoeKind;
  /** Unit direction the killing blow pushed it. */
  kx: number;
  ky: number;
}

/** Heavier foes are pushed less (knockback ∝ 1/√mass, after cinderwatch's `hitMonster`). */
export const FOE_MASS: Record<FoeKind, number> = { brute: 3.2, stalker: 1, imp: 0.55 };

export interface Projectile {
  id: number;
  cls: HeroClass;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  damage: number;
  splash: number;
  life: number;
  color: string;
  /** Fired by an orbiting Ember Wisp: targets enemies only, never chops trees. */
  fromWisp?: boolean;
}

export type ParticleKind = "box" | "ember" | "smoke" | "spark" | "firefly" | "leaf";

export interface Particle3D {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  /** Render behavior; unset behaves like "box" (a tumbling 3D cube). */
  kind?: ParticleKind;
}

/** Hard cap on live 3D particles; oldest die first. */
export const PARTICLE_CAP = 160;

export interface PopText {
  text: string;
  color: string;
  x: number;
  y: number;
  z: number;
  life: number;
}

export interface BridgeSpec {
  id: string;
  x: number;
  y: number;
  yaw: number;
  halfLen: number;
  halfW: number;
  archH: number;
  projectName: string;
  accent: string;
}

export interface TorchWard {
  id: number;
  x: number;
  y: number;
  z: number;
  nightsLeft: number;
  cd: number;
}

export interface FencePost {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export interface LittleFireSpec {
  width: number;
  height: number;
  hud?: PixelHud;
  inputMode?: InputMode;
  best?: number;
  projects?: ArcadeProject[];
}

export function seedFromProjects(projects: ArcadeProject[]): number {
  let h = 0x811c9dc5;
  for (const p of projects) {
    h = fnv1a(p.id, h);
    h = fnv1a(p.name, h);
    for (const t of p.tasks) h = fnv1a(t.title, h);
  }
  return (h >>> 0) || 1;
}

export class LittleFireSim {
  W: number;
  H: number;
  hud: PixelHud;
  readonly inputMode: InputMode;
  readonly projects: ArcadeProject[];
  readonly seed: number;
  rand: () => number;

  state: LittleFireState = "title";
  calm = false;
  t = 0;
  best: number;
  score = 0;
  events: LittleFireEvent[] = [];
  cleared: string[] = [];

  /** Character class picker on the title screen, and active hero in play. */
  heroClass: HeroClass = "magic";
  hero = {
    x: 0,
    y: 42,
    z: 0,
    vx: 0,
    vy: 0,
    yaw: Math.PI,
    hp: 100,
    maxHp: 100,
    wood: 2,
    maxWood: BASE_MAX_WOOD,
    walkPhase: 0,
    attackCd: 0,
    swingTimer: 0,
    hurtTimer: 0,
  };

  /** Upgrades traded for wood at scattered NPC camps. */
  upgrades = {
    power: 0, // +32% attack & chop damage per tier (Smith in Gloomstone Cavern)
    boots: 0, // +18% move speed & +25 max HP per tier (Wayfarer in Amber Crags)
    hearth: 0, // +25 max fire fuel & -16% burn rate per tier (Hearthkeeper in Stone Ruins)
    wisp: 0, // Orbiting ember wisps around the campfire that zap foes (Mystic in Peat Hollow)
  };
  /** Daytime map-edge relic boons that permanently reinforce the hero & camp. */
  boons = {
    meteor: 0, // +18% attack & chop damage per stack
    waystone: 0, // +10% move speed, +2 carry capacity, +10 max HP per stack
    heartwood: 0, // +15 max fire fuel, -12% NPC wood-stack decay per stack
    lantern: 0, // +20% torch/wisp damage & faster wisp cadence
  };
  private wispCd = 0;

  /** Campfire in the central clearing at (0, 0). */
  fire = {
    x: 0,
    y: 0,
    lit: false,
    fuel: 0,
    maxFuel: FIRE_MAX,
    level: 1,
    stoked: 0,
  };

  tent = {
    x: -36,
    y: -30,
    yaw: 0.65,
  };

  day = 1;
  cycleTick = 0;
  phase: DayPhase = "day";
  nightsSurvived = 0;
  treesChopped = 0;
  foesSlain = 0;
  tradesMade = 0;
  furthestDist = 0;
  currentZone: TerrainZone = "clearing";
  weather: WeatherKind = "clear";
  showMap = false;
  showSheet = false;
  /** Debug freeze: pauses the clock, AI, fire and particles for inspection (KeyP or tap the phase label). */
  frozen = false;
  /** Classes that have survived 5 nights in this session, displayed as mastery banners by the tent. */
  masteredClasses = new Set<HeroClass>();
  /** Random daytime map-edge event granting upgrades/boons on the outer rim. */
  edgeEvent: EdgeEvent | null = null;
  edgeEventsClaimed = 0;
  private lastEdgeKind: EdgeEventKind | null = null;

  trees: TreeNode[] = [];
  rocks: RockProp[] = [];
  npcs: WandererCamp[] = [];
  bridges: BridgeSpec[] = [];
  torches: TorchWard[] = [];
  roads: [number, number, number, number][] = [];
  fences: FencePost[] = [];
  drops: WoodDrop[] = [];
  enemies: Enemy[] = [];
  projectiles: Projectile[] = [];
  particles: Particle3D[] = [];
  pops: PopText[] = [];
  /** Gameplay clock: stops during hitstop and on skipped slow-motion ticks, so rig poses and debris freeze with the action. */
  animT = 0;
  /** Bumped each time the world is (re)built: the title world and each run's world differ, so render caches key on it. */
  worldVersion = 0;
  /** Set dressing (graves, wells, tufts…), placed with the world. */
  decor: DecorProp[] = [];
  private decorBlockers: DecorProp[] = [];
  /** Kills since the renderer last drained them (capped). */
  deaths: FoeDeath[] = [];
  /** Hitstop: gameplay holds for this many ticks after a kill (0 under Calm). */
  hitstop = 0;
  /** Slow motion after the last foe of a night falls: every other tick runs. */
  slowmo = 0;
  /** Scorched-earth decals (arcane kills), fading over ~a day. Render-only TTL. */
  scorches: ScorchDecal[] = [];

  private riverBaseY = 165;
  private riverPhase1 = 0;
  private riverPhase2 = 0;
  private riverAmp1 = 46;
  private riverAmp2 = 20;
  private zoneCenters: Record<"cavern" | "crags" | "ruins" | "hollow", { x: number; y: number }> = {
    cavern: { x: -210, y: 310 },
    crags: { x: 225, y: 315 },
    ruins: { x: -215, y: -195 },
    hollow: { x: 210, y: -185 },
  };

  private nextId = 1;
  private taskPool: { title: string; overdue: boolean; priority: string; accent: string }[] = [];
  private taskCursor = 0;
  private spawnTimer = 0;
  private waveBudget = 0;

  bannerText = "";
  bannerColor = "#fff2a0";
  bannerTimer = 0;
  bannerDuration = 160;
  shake = 0;
  flash = 0;

  private keys = new Set<string>();
  dragOrigin: { x: number; y: number } | null = null;
  dragCurrent: { x: number; y: number } | null = null;
  private dragMoved = false;
  moveTarget: { x: number; y: number } | null = null;
  raycast: ((sx: number, sy: number) => { x: number; y: number } | null) | null = null;

  constructor(spec: LittleFireSpec) {
    this.W = spec.width;
    this.H = spec.height;
    this.hud = spec.hud ?? NO_HUD;
    this.inputMode = spec.inputMode ?? "touch";
    this.best = spec.best ?? 0;
    this.projects = spec.projects?.length ? spec.projects : DEMO_DATA.projects;
    this.seed = seedFromProjects(this.projects);
    this.rand = mulberry32(this.seed);
    this.buildTaskPool();
    this.buildWorld();
  }

  private buildTaskPool(): void {
    this.taskPool = [];
    for (const p of this.projects) {
      for (const t of p.tasks) {
        this.taskPool.push({
          title: t.title,
          overdue: Boolean(t.overdue),
          priority: t.priority,
          accent: p.accent,
        });
      }
    }
    this.taskPool.sort((a, b) => Number(b.overdue) - Number(a.overdue));
  }

  /** Seeded river centerline Y as a function of X. */
  riverCenterY(x: number): number {
    return (
      this.riverBaseY +
      Math.sin((x * 0.0085) / WS + this.riverPhase1) * this.riverAmp1 +
      Math.cos((x * 0.004) / WS + this.riverPhase2) * this.riverAmp2
    );
  }

  /** Half-width of the river channel. */
  riverHalfWidth(x: number): number {
    return 26 + Math.sin(x * 0.015 + 1.2 + this.riverPhase2) * 4;
  }

  /**
   * Distinct terrain zones around the forest:
   * `clearing` at center, plus the 4 seeded Wanderer biome quadrants (`cavern`, `crags`, `ruins`, `hollow`).
   */
  zoneAt(x: number, y: number): TerrainZone {
    if (Math.hypot(x, y) < 62) return "clearing";
    const z = this.zoneCenters;
    if (Math.hypot(x - z.cavern.x, y - z.cavern.y) < 125 * WS) return "cavern";
    if (Math.hypot(x - z.crags.x, y - z.crags.y) < 125 * WS) return "crags";
    if (Math.hypot(x - z.ruins.x, y - z.ruins.y) < 115 * WS) return "ruins";
    if (Math.hypot(x - z.hollow.x, y - z.hollow.y) < 115 * WS) return "hollow";
    return "woods";
  }

  /** Point on any arched wooden bridge, returning deck height above ground if on a bridge. */
  bridgeDeckAt(x: number, y: number): { onBridge: boolean; z: number; bridge?: BridgeSpec } {
    for (const b of this.bridges) {
      const dx = x - b.x, dy = y - b.y;
      const c = Math.cos(-b.yaw), s = Math.sin(-b.yaw);
      const lx = dx * c - dy * s;
      const ly = dx * s + dy * c;
      if (Math.abs(lx) <= b.halfW + 3 && Math.abs(ly) <= b.halfLen + 4) {
        const u = clamp(ly / b.halfLen, -1, 1);
        const arch = Math.max(0, 1 - u * u) * b.archH;
        return { onBridge: true, z: 2.5 + arch, bridge: b };
      }
    }
    return { onBridge: false, z: 0 };
  }

  /** True if (x, y) is in the water channel and NOT on a bridge. */
  isWater(x: number, y: number): boolean {
    const ry = this.riverCenterY(x);
    const hw = this.riverHalfWidth(x);
    if (Math.abs(y - ry) > hw) return false;
    return !this.bridgeDeckAt(x, y).onBridge;
  }

  /** True if (x, y) is along one of the dirt paths connecting the camp, bridges, and NPC fires. */
  isDirtPath(x: number, y: number): boolean {
    const r = Math.hypot(x, y);
    if (r < 52) return true;
    for (const [ax, ay, bx, by] of this.roads) {
      const sx = bx - ax, sy = by - ay;
      const l2 = sx * sx + sy * sy || 1;
      const u = clamp(((x - ax) * sx + (y - ay) * sy) / l2, 0, 1);
      const px = ax + sx * u;
      const py = ay + sy * u;
      if (Math.hypot(x - px, y - py) < 20) return true;
    }
    return false;
  }

  /** Terrain elevation in world units (+Z up), shaped by zone (sunken cavern/hollow, raised crag plateau). */
  groundHeight(x: number, y: number): number {
    const ry = this.riverCenterY(x);
    const rd = Math.abs(y - ry);
    const hw = this.riverHalfWidth(x);
    if (rd < hw) {
      const t = rd / hw;
      return -7 + t * t * 5;
    }
    const r = Math.hypot(x, y);
    const clearingFlat = clamp((r - 55) / 65, 0, 1);
    const n = fbm((x + 900) * 0.0045, (y + 900) * 0.0045, 3);
    let h = (2.5 + Math.max(0, n - 0.42) * 38) * clearingFlat;

    const zc = this.zoneCenters;
    const dCav = Math.hypot(x - zc.cavern.x, y - zc.cavern.y);
    if (dCav < 130 * WS) {
      if (dCav < 70 * WS) h = 1.5;
      else if (dCav < 105 * WS && y > zc.cavern.y) h += 16 * (1 - Math.abs(dCav - 88 * WS) / (20 * WS));
    }

    const dCrag = Math.hypot(x - zc.crags.x, y - zc.crags.y);
    if (dCrag < 120 * WS) {
      const k = clamp(1 - dCrag / (120 * WS), 0, 1);
      h += Math.round(k * 3) * 4.5;
    }

    const dHol = Math.hypot(x - zc.hollow.x, y - zc.hollow.y);
    if (dHol < 105 * WS) {
      const k = clamp(1 - dHol / (105 * WS), 0, 1);
      h = Math.max(0.5, h - k * 7);
    }

    // Gentle perimeter ridge framing the square map edges without choking the river channel
    const edge = Math.max(Math.abs(x), Math.abs(y));
    if (edge > 830) {
      const u = clamp((edge - 830) / 170, 0, 1);
      const riverAtten = clamp((rd - hw) / 48, 0, 1);
      h += u * u * (3 - 2 * u) * 18 * riverAtten;
    }

    return h;
  }

  /** Walkable surface Z (bridge deck or ground). */
  surfaceZ(x: number, y: number): number {
    const br = this.bridgeDeckAt(x, y);
    if (br.onBridge) return Math.max(this.groundHeight(x, y), br.z);
    return this.groundHeight(x, y);
  }

  private buildWorld(): void {
    this.worldVersion++;
    this.rand = mulberry32(this.seed);
    this.trees = [];
    this.rocks = [];
    this.npcs = [];
    this.bridges = [];
    this.torches = [];
    this.roads = [];
    this.fences = [];
    this.drops = [];
    this.enemies = [];
    this.projectiles = [];
    this.particles = [];
    this.pops = [];
    this.scorches = [];
    this.edgeEvent = null;

    // Seeded river geometry per workspace
    this.riverBaseY = Math.round((152 + this.rand() * 26) * WS);
    this.riverPhase1 = (this.rand() - 0.5) * 2.2;
    this.riverPhase2 = (this.rand() - 0.5) * 2.2;
    this.riverAmp1 = (34 + this.rand() * 18) * WS;
    this.riverAmp2 = (14 + this.rand() * 12) * WS;

    // 1. Arched wooden bridges driven by active projects (2..4 crossings)
    const bridgeCount = clamp(this.projects.length, 2, 4);
    const bridgeAnchors = (bridgeCount === 2 ? [-120, 120] : bridgeCount === 3 ? [-170, 0, 170] : [-210, -70, 70, 210]).map((v) => v * WS);
    bridgeAnchors.forEach((baseX, i) => {
      const bx = Math.round(baseX + (this.rand() - 0.5) * 30);
      const by = this.riverCenterY(bx);
      const proj = this.projects[i % this.projects.length];
      this.bridges.push({
        id: `bridge-${i}`,
        x: bx,
        y: by,
        yaw: 0,
        halfLen: 40,
        halfW: 16,
        archH: 10,
        projectName: proj?.name ?? `CROSSING ${i + 1}`,
        accent: proj?.accent ?? "#d49b4b",
      });
    });

    // 2. Seeded Biome Quadrant Camps + Wanderer NPCs carrying workspace note lore
    const j = (mag: number) => Math.round((this.rand() * 2 - 1) * mag);
    // Camp sites spread with the world (WS); the gap from the river stays walkable.
    const cavX = Math.round((-210 + j(24)) * WS);
    const cavY = Math.max(Math.round((300 + j(18)) * WS), Math.round(this.riverCenterY(cavX) + this.riverHalfWidth(cavX) + 92 * WS));
    const cragX = Math.round((220 + j(24)) * WS);
    const cragY = Math.max(Math.round((305 + j(18)) * WS), Math.round(this.riverCenterY(cragX) + this.riverHalfWidth(cragX) + 92 * WS));
    const ruinX = Math.round((-215 + j(24)) * WS);
    const ruinY = Math.min(Math.round((-185 + j(20)) * WS), Math.round(this.riverCenterY(ruinX) - this.riverHalfWidth(ruinX) - 96 * WS));
    const holX = Math.round((210 + j(24)) * WS);
    const holY = Math.min(Math.round((-180 + j(20)) * WS), Math.round(this.riverCenterY(holX) - this.riverHalfWidth(holX) - 96 * WS));

    this.zoneCenters = {
      cavern: { x: cavX, y: cavY + 12 },
      crags: { x: cragX, y: cragY + 12 },
      ruins: { x: ruinX, y: ruinY },
      hollow: { x: holX, y: holY },
    };

    const allNotes = this.projects.flatMap((p) => p.notes.map((n) => ({ title: n.title, accent: p.accent, projectId: p.id })));
    const campDefs: {
      id: NpcRole;
      name: string;
      title: string;
      zone: TerrainZone;
      zoneLabel: string;
      fireX: number;
      fireY: number;
      dx: number;
      dy: number;
      upgradeLabel: string;
      baseCost: number;
      maxLevel: number;
      defaultSay: string;
      fallbackAccent: string;
    }[] = [
      {
        id: "smith",
        name: "TORIN",
        title: "CAVERN SMITH",
        zone: "cavern",
        zoneLabel: "GLOOMSTONE CAVERN",
        fireX: cavX,
        fireY: cavY,
        dx: -16,
        dy: 14,
        upgradeLabel: "FORGE WEAPON (+ATK & CHOP)",
        baseCost: 3,
        maxLevel: 3,
        defaultSay: "SPARE TIMBER FOR MY FORGE FIRE? I'LL HONE YOUR EDGE.",
        fallbackAccent: "#ff9e44",
      },
      {
        id: "wayfarer",
        name: "LYRA",
        title: "CRAG WAYFARER",
        zone: "crags",
        zoneLabel: "AMBER CRAGS",
        fireX: cragX,
        fireY: cragY,
        dx: 16,
        dy: 14,
        upgradeLabel: "TRAIL BOOTS (+SPD & HEAL)",
        baseCost: 3,
        maxLevel: 3,
        defaultSay: "THE TREES GROW SCARCE NEAR CAMP. TAKE THESE BOOTS FOR WOOD.",
        fallbackAccent: "#a8e05f",
      },
      {
        id: "keeper",
        name: "ORIN",
        title: "RUIN KEEPER",
        zone: "ruins",
        zoneLabel: "ANCIENT RUINS",
        fireX: ruinX,
        fireY: ruinY,
        dx: -16,
        dy: 15,
        upgradeLabel: "PITCH RESIN (+MAX FIRE)",
        baseCost: 3,
        maxLevel: 3,
        defaultSay: "OLD RESIN MAKES A LITTLE FIRE BURN LONG THROUGH THE NIGHT.",
        fallbackAccent: "#ffb347",
      },
      {
        id: "mystic",
        name: "VELA",
        title: "HOLLOW MYSTIC",
        zone: "hollow",
        zoneLabel: "PEAT HOLLOW",
        fireX: holX,
        fireY: holY,
        dx: 16,
        dy: 15,
        upgradeLabel: "EMBER WISP (FIRE GUARD)",
        baseCost: 4,
        maxLevel: 3,
        defaultSay: "FEED MY LITTLE FLAME AND AN EMBER WISP WILL GUARD YOURS.",
        fallbackAccent: "#2ee6c8",
      },
    ];

    campDefs.forEach((c, idx) => {
      const proj = this.projects[idx % this.projects.length];
      const projNote = proj?.notes[0];
      const note = projNote ? { title: projNote.title, accent: proj.accent } : allNotes[idx % Math.max(1, allNotes.length)];
      const x = c.fireX + c.dx;
      const y = c.fireY + c.dy;
      this.npcs.push({
        id: c.id,
        name: c.name,
        title: c.title,
        zone: c.zone,
        zoneLabel: c.zoneLabel,
        x,
        y,
        z: this.groundHeight(x, y),
        yaw: Math.atan2(c.fireX - x, c.fireY - y),
        fireX: c.fireX,
        fireY: c.fireY,
        fireZ: this.groundHeight(c.fireX, c.fireY),
        fireRadius: 115,
        accent: proj?.accent ?? note?.accent ?? c.fallbackAccent,
        noteTitle: note?.title ?? c.zoneLabel,
        upgradeLabel: c.upgradeLabel,
        level: 0,
        maxLevel: c.maxLevel,
        stackFuel: 0,
        stackMax: 100,
        baseCost: c.baseCost,
        discovered: false,
        say: note?.title ? `${note.title}: ${c.defaultSay}` : c.defaultSay,
        sayTimer: 0,
        sayDuration: 180,
      });
    });

    // Dynamic dirt roads linking clearing -> bridges -> north camps, and clearing -> south camps
    const westBridge = this.bridges[0];
    const eastBridge = this.bridges[this.bridges.length - 1];
    for (const br of this.bridges) {
      const sy = br.y - 62;
      const ny = br.y + 62;
      this.roads.push([0, 0, br.x, sy], [br.x, sy, br.x, ny]);
    }
    this.roads.push(
      [westBridge.x, westBridge.y + 62, cavX, cavY],
      [eastBridge.x, eastBridge.y + 62, cragX, cragY],
      [0, 0, ruinX, ruinY],
      [0, 0, holX, holY],
    );

    // Split-rail fences lining the camp-to-bridge roads cleanly (outside clearing & river)
    for (const [bx, by] of [[westBridge.x, westBridge.y], [eastBridge.x, eastBridge.y]] as const) {
      const len = Math.hypot(bx, by - 55) || 1;
      const ux = bx / len, uy = (by - 55) / len;
      const px = -uy * 24, py = ux * 24;
      for (const u of [0.42, 0.68]) {
        const ax = Math.round(bx * u + px), ay = Math.round((by - 55) * u + py);
        const fx = Math.round(ax + ux * 22), fy = Math.round(ay + uy * 22);
        if (!this.isWater(ax, ay) && !this.isWater(fx, fy)) {
          this.fences.push({ ax, ay, bx: fx, by: fy });
        }
      }
    }

    // 3. Landmark formations around central clearing & seeded biomes
    for (const [cx, cy, sc, yaw] of [
      [-28, 72, 0.9, 0.2],
      [6, 78, 1.1, 1.1],
      [38, 70, 0.85, 2.4],
    ] as const) {
      if (!this.isWater(cx, cy)) {
        this.rocks.push({
          x: cx,
          y: cy,
          z: this.groundHeight(cx, cy),
          kind: "crag",
          variant: 0,
          scale: sc,
          yaw,
        });
      }
    }

    // Gloomstone Cavern arch & crystals
    const zc = this.zoneCenters;
    this.rocks.push({
      x: zc.cavern.x,
      y: zc.cavern.y + 32 * WS,
      z: this.groundHeight(zc.cavern.x, zc.cavern.y + 32 * WS),
      kind: "cavern-arch",
      variant: 0,
      scale: 1.35,
      yaw: 0,
    });
    for (const [ox, oy, sc] of [
      [-34, 18, 1.0],
      [32, 22, 1.1],
      [-42, -16, 0.85],
      [38, -12, 0.9],
    ] as const) {
      const rx = zc.cavern.x + ox * WS, ry = zc.cavern.y + oy * WS;
      this.rocks.push({
        x: rx,
        y: ry,
        z: this.groundHeight(rx, ry),
        kind: "crystal",
        variant: 0,
        scale: sc,
        yaw: this.rand() * 6.28,
      });
    }

    // Amber Crags cliff ring
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 1.35 - 0.3;
      const rx = Math.round(zc.crags.x + Math.cos(a) * 58 * WS);
      const ry = Math.round(zc.crags.y + Math.sin(a) * 52 * WS);
      this.rocks.push({
        x: rx,
        y: ry,
        z: this.groundHeight(rx, ry),
        kind: "crag",
        variant: i,
        scale: 0.95 + (i % 3) * 0.25,
        yaw: a,
      });
    }

    // Ancient Stone Ruins pillars
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.4;
      const rx = Math.round(zc.ruins.x + Math.cos(a) * 44 * WS);
      const ry = Math.round(zc.ruins.y + Math.sin(a) * 44 * WS);
      this.rocks.push({
        x: rx,
        y: ry,
        z: this.groundHeight(rx, ry),
        kind: "ruin",
        variant: i,
        scale: 0.9 + (i % 2) * 0.25,
        yaw: a,
      });
    }

    // Peat Hollow crystal & mushroom ring
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const rx = Math.round(zc.hollow.x + Math.cos(a) * 42 * WS);
      const ry = Math.round(zc.hollow.y + Math.sin(a) * 42 * WS);
      this.rocks.push({
        x: rx,
        y: ry,
        z: this.groundHeight(rx, ry),
        kind: i % 2 === 0 ? "crystal" : "flower",
        variant: i,
        scale: 1.1,
        yaw: a,
      });
    }

    // 4. Scatter trees in three area-uniform rings, plus ancient perimeter/corner woods
    const specs: { count: number; rMin: number; rMax: number; ring: 0 | 1 | 2; minDist: number }[] = [
      { count: 16, rMin: 74, rMax: 170 * WS, ring: 0, minDist: 32 },
      { count: Math.round(42 * WS * WS), rMin: 172 * WS, rMax: 350 * WS, ring: 1, minDist: 32 },
      { count: Math.round(115 * WS * WS), rMin: 352 * WS, rMax: WORLD_R - 36, ring: 2, minDist: 30 },
    ];

    let treeId = 1;
    const tryPlaceTree = (x: number, y: number, ring: 0 | 1 | 2, minDist: number, minScale = 0.85, scaleSpan = 0.45): boolean => {
      if (this.isDirtPath(x, y)) return false;
      const ry = this.riverCenterY(x);
      const rd = Math.abs(y - ry);
      const hw = this.riverHalfWidth(x);
      if (rd < hw + 10) return false;
      if (this.bridges.some((b) => Math.hypot(x - b.x, y - b.y) < 52)) return false;
      if (this.npcs.some((n) => Math.hypot(x - n.fireX, y - n.fireY) < 52)) return false;
      if (this.rocks.some((rk) => Math.hypot(x - rk.x, y - rk.y) < 26)) return false;
      if (this.trees.some((t) => Math.hypot(x - t.x, y - t.y) < minDist)) return false;

      const nearRiver = rd < hw + 75;
      const kind: "oak" | "birch" = nearRiver && this.rand() < 0.55 ? "birch" : "oak";
      const scale = minScale + this.rand() * scaleSpan;
      const maxHp = ring === 0 ? 36 : ring === 1 ? 48 : 60;
      const wood = ring === 0 ? 1 : 2;
      this.trees.push({
        id: treeId++,
        x,
        y,
        z: this.groundHeight(x, y),
        kind,
        variant: Math.floor(this.rand() * 4),
        scale,
        yaw: this.rand() * Math.PI * 2,
        hp: maxHp,
        maxHp,
        wood,
        ring,
        respawnTimer: 0,
        shake: 0,
      });
      return true;
    };

    for (const sp of specs) {
      let placed = 0;
      const r02 = sp.rMin * sp.rMin;
      const rSpan2 = sp.rMax * sp.rMax - r02;
      for (let tries = 0; tries < sp.count * 18 && placed < sp.count; tries++) {
        const a = this.rand() * Math.PI * 2;
        const r = Math.sqrt(r02 + this.rand() * rSpan2);
        if (tryPlaceTree(Math.round(Math.cos(a) * r), Math.round(Math.sin(a) * r), sp.ring, sp.minDist)) placed++;
      }
    }

    // Perimeter & corner ancient woodland framing the square bounds
    for (let tries = 0, rimPlaced = 0; tries < 95 * 14 && rimPlaced < 95; tries++) {
      const span = WORLD_R - 24;
      const x = Math.round((this.rand() * 2 - 1) * span);
      const y = Math.round((this.rand() * 2 - 1) * span);
      if (Math.max(Math.abs(x), Math.abs(y)) < 760 && Math.hypot(x, y) < 840) continue;
      if (tryPlaceTree(x, y, 2, 26, 1.05, 0.5)) rimPlaced++;
    }
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      for (let tries = 0, cPlaced = 0; tries < 40 && cPlaced < 4; tries++) {
        const x = sx * Math.round(740 + this.rand() * (WORLD_R - 764));
        const y = sy * Math.round(740 + this.rand() * (WORLD_R - 764));
        if (tryPlaceTree(x, y, 2, 26, 1.05, 0.5)) cPlaced++;
      }
    }

    // 5. General square-uniform boulders, flower clumps & perimeter outcrops
    for (let i = 0; i < Math.round(135 * WS * WS); i++) {
      const span = WORLD_R - 28;
      const x = Math.round((this.rand() * 2 - 1) * span);
      const y = Math.round((this.rand() * 2 - 1) * span);
      if (Math.hypot(x, y) < 46) continue;
      const ry = this.riverCenterY(x);
      if (Math.abs(y - ry) < this.riverHalfWidth(x) + 4) continue;
      if (this.bridges.some((b) => Math.hypot(x - b.x, y - b.y) < 42)) continue;
      if (this.npcs.some((n) => Math.hypot(x - n.fireX, y - n.fireY) < 40)) continue;
      if (this.isDirtPath(x, y)) continue;
      const flowers = this.rand() < 0.48;
      this.rocks.push({
        x,
        y,
        z: this.groundHeight(x, y),
        kind: flowers ? "flower" : "rock",
        variant: Math.floor(this.rand() * 4),
        scale: flowers ? 0.9 + this.rand() * 0.35 : 0.75 + this.rand() * 0.75,
        yaw: this.rand() * Math.PI * 2,
      });
    }

    for (let tries = 0, outPlaced = 0; tries < 36 * 12 && outPlaced < 36; tries++) {
      const span = WORLD_R - 20;
      const x = Math.round((this.rand() * 2 - 1) * span);
      const y = Math.round((this.rand() * 2 - 1) * span);
      if (Math.max(Math.abs(x), Math.abs(y)) < 830) continue;
      const ry = this.riverCenterY(x);
      if (Math.abs(y - ry) < this.riverHalfWidth(x) + 8) continue;
      if (this.isDirtPath(x, y)) continue;
      if (this.trees.some((t) => Math.hypot(x - t.x, y - t.y) < 18)) continue;
      const kind = y > ry ? (x < 0 ? (outPlaced % 2 ? "rock" : "crystal") : (outPlaced % 2 ? "rock" : "crag")) : x < 0 ? (outPlaced % 2 ? "rock" : "ruin") : outPlaced % 2 ? "crag" : "crystal";
      this.rocks.push({
        x,
        y,
        z: this.groundHeight(x, y),
        kind,
        variant: outPlaced,
        scale: 1.05 + this.rand() * 0.5,
        yaw: this.rand() * Math.PI * 2,
      });
      outPlaced++;
    }
    // Set dressing last: it keeps clear of everything above and uses position
    // hashes, not the world RNG.
    this.decor = placeDecor(this, WORLD_R);
    this.decorBlockers = this.decor.filter((d) => decorRadius(d) > 0);
  }

  /** Class card rectangles on the title screen. */
  classCardRects(): { id: HeroClass; x: number; y: number; w: number; h: number }[] {
    const f = hudFrame(this.hud, this.W, this.H);
    const availW = f.content.rx - f.content.lx - 12;
    const gap = 6;
    const cardW = Math.min(68, Math.floor((availW - gap * 2) / 3));
    const totalW = cardW * 3 + gap * 2;
    const x0 = Math.round(f.content.cx - totalW / 2);
    const midY = (f.top.y + f.bottom.y) / 2;
    const y0 = Math.round(midY - 18);
    const classes: HeroClass[] = ["range", "magic", "melee"];
    return classes.map((id, i) => ({
      id,
      x: x0 + i * (cardW + gap),
      y: y0,
      w: cardW,
      h: 74,
    }));
  }

  startButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    const w = Math.min(148, f.content.rx - f.content.lx - 24);
    const cards = this.classCardRects();
    const y = Math.min(f.bottom.y - 28, cards[0].y + cards[0].h + 12);
    return { x: Math.round(f.content.cx - w / 2), y, w, h: 20 };
  }

  /** Top-right MAP button rectangle (pauses the clock while viewing the forest map). */
  mapButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    return { x: f.top.rx - 36, y: f.top.y + 22, w: 36, h: 11 };
  }

  /** Top-right HERO character sheet button left of MAP (pauses the clock while open). */
  sheetButtonRect(): { x: number; y: number; w: number; h: number } {
    const mb = this.mapButtonRect();
    return { x: mb.x - 40, y: mb.y, w: 36, h: mb.h };
  }

  /** On-screen action dome for touch/HUD (Attack/Chop). */
  actionButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    return { x: f.bottom.rx - 40, y: f.bottom.y - 38, w: 38, h: 36 };
  }

  /** Center-bottom prompt button for feeding your fire, trading with an NPC, claiming an event, or planting a torch. */
  feedButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    const ab = this.actionButtonRect();
    const w = Math.min(154, f.content.rx - f.content.lx - 58);
    const x = Math.max(f.content.lx, Math.min(Math.round(f.content.cx - w / 2 - 16), ab.x - w - 6));
    return { x, y: f.bottom.y - 24, w, h: 20 };
  }

  /** Debug: the phase label up top (tap to freeze) and the day-cycle bar below it (tap to jump phase while frozen). */
  phaseRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    return { x: f.top.lx, y: f.top.y, w: 110, h: 10 };
  }
  cycleBarRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    return { x: f.top.lx, y: f.top.y + 17, w: f.top.rx - f.top.lx, h: 5 };
  }

  /** Jump the clock to a phase (debug inspection). */
  setPhase(p: DayPhase): void {
    this.phase = p;
    this.cycleTick = p === "day" ? 0 : p === "dusk" ? Math.floor(CYCLE_FRAMES * (DUSK_FRAC + NIGHT_FRAC) / 2) : Math.floor(CYCLE_FRAMES * (NIGHT_FRAC + 0.94) / 2);
    this.events.push("phase");
  }

  /** Cycle day -> dusk -> night for inspection. */
  cyclePhase(): void {
    this.setPhase(this.phase === "day" ? "dusk" : this.phase === "dusk" ? "night" : "day");
  }

  /** Recompute upgrade tiers and derived caps from active NPC craft levels and edge-event boons. */
  syncUpgradeStats(): void {
    const byId = (id: NpcRole) => this.npcs.find((n) => n.id === id)?.level ?? 0;
    this.upgrades.power = byId("smith");
    this.upgrades.boots = byId("wayfarer");
    this.upgrades.hearth = byId("keeper");
    this.upgrades.wisp = byId("mystic");

    const baseHp = this.heroClass === "melee" ? 120 : 100;
    const prevMaxHp = this.hero.maxHp;
    this.hero.maxHp = baseHp + this.upgrades.boots * 25 + this.boons.waystone * 10;
    if (this.hero.maxHp > prevMaxHp) {
      this.hero.hp = Math.min(this.hero.maxHp, this.hero.hp + (this.hero.maxHp - prevMaxHp));
    } else {
      this.hero.hp = Math.min(this.hero.hp, this.hero.maxHp);
    }
    this.hero.maxWood = BASE_MAX_WOOD + this.upgrades.boots * 4 + this.boons.waystone * 2;
    this.fire.maxFuel = FIRE_MAX + this.upgrades.hearth * 25 + this.boons.heartwood * 15;
    this.fire.fuel = Math.min(this.fire.fuel, this.fire.maxFuel);
  }

  private pushDrop(d: WoodDrop): void {
    if (this.drops.length >= MAX_WOOD_DROPS) this.drops.shift();
    this.drops.push(d);
  }

  /** Start a new run with the chosen hero class. */
  startGame(cls: HeroClass = this.heroClass): void {
    this.heroClass = cls;
    this.state = "play";
    this.score = 0;
    this.cleared = [];
    this.day = 1;
    this.cycleTick = 0;
    this.phase = "day";
    this.nightsSurvived = 0;
    this.treesChopped = 0;
    this.foesSlain = 0;
    this.tradesMade = 0;
    this.furthestDist = 0;
    this.currentZone = "clearing";
    this.weather = "clear";
    this.showMap = false;
    this.showSheet = false;
    this.taskCursor = 0;
    this.spawnTimer = 0;
    this.waveBudget = 0;
    this.upgrades = { power: 0, boots: 0, hearth: 0, wisp: 0 };
    this.boons = { meteor: 0, waystone: 0, heartwood: 0, lantern: 0 };
    this.wispCd = 0;
    this.edgeEvent = null;
    this.edgeEventsClaimed = 0;
    this.lastEdgeKind = null;

    this.buildWorld();

    const maxHp = cls === "melee" ? 120 : 100;
    this.hero = {
      x: 0,
      y: 38,
      z: this.groundHeight(0, 38),
      vx: 0,
      vy: 0,
      yaw: Math.PI,
      hp: maxHp,
      maxHp,
      wood: 2,
      maxWood: BASE_MAX_WOOD,
      walkPhase: 0,
      attackCd: 0,
      swingTimer: 0,
      hurtTimer: 0,
    };

    this.fire = {
      x: 0,
      y: 0,
      lit: true,
      fuel: FIRE_START,
      maxFuel: FIRE_MAX,
      level: 2,
      stoked: 15,
    };

    this.moveTarget = null;
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.events.push("start");
    this.banner("KEEP THE LITTLE FIRE ALIVE · CHOP WOOD & SEEK CAMPS", "#ffb347");
  }

  /** Distance from hero to the main campfire. */
  get heroFireDist(): number {
    return Math.hypot(this.hero.x - this.fire.x, this.hero.y - this.fire.y);
  }

  /** Can the player stoke / light the main fire right now? */
  get canFeedFire(): boolean {
    return this.state === "play" && this.hero.wood > 0 && this.heroFireDist <= 56;
  }

  /**
   * Ambient bed levels (slice 26), read by the host each frame: the fire
   * crackles up close and with fuel, wind follows the day's weather, tension
   * rises at night and with foes about, and the river murmurs nearby.
   */
  get ambience(): AmbienceLevels {
    if (this.state !== "play") return { wind: 0.25 };
    const fire = this.fire.lit ? clamp(1 - this.heroFireDist / 170, 0, 1) * (0.35 + 0.65 * clamp(this.fire.fuel / FIRE_MAX, 0, 1)) : 0;
    const wind = this.weather === "squall" ? 0.9 : this.weather === "breeze" ? 0.55 : 0.25;
    const foes = this.enemies.reduce((n, e) => n + (e.hp > 0 && Math.hypot(e.x - this.hero.x, e.y - this.hero.y) < 160 ? 1 : 0), 0);
    const tension = this.phase === "night" ? clamp(0.35 + foes * 0.15, 0, 1) : this.phase === "dusk" ? 0.15 : 0;
    const surf = clamp(1 - Math.abs(this.hero.y - this.riverCenterY(this.hero.x)) / 90, 0, 1) * 0.6;
    return { fire, wind, tension, surf };
  }

  get canPlaceTorch(): boolean {
    return (
      this.state === "play" &&
      this.hero.wood >= TORCH_COST &&
      this.torches.length < MAX_TORCHES &&
      !this.nearbyNpc &&
      !this.nearbyEdgeEvent &&
      !this.canFeedFire &&
      this.heroFireDist > 72 &&
      this.canWalkTo(this.hero.x, this.hero.y)
    );
  }

  /** Plant a portable Camp Torch for 2 wood (illuminates dark woods & zaps nearby night foes for 2 nights). */
  placeTorch(): boolean {
    if (!this.canPlaceTorch) return false;
    const fx = clamp(this.hero.x + Math.sin(this.hero.yaw) * 10, -WORLD_R, WORLD_R);
    const fy = clamp(this.hero.y + Math.cos(this.hero.yaw) * 10, -WORLD_R, WORLD_R);
    const tx = this.canWalkTo(fx, fy) ? fx : this.hero.x;
    const ty = this.canWalkTo(fx, fy) ? fy : this.hero.y;
    const tz = this.surfaceZ(tx, ty);
    this.hero.wood -= TORCH_COST;
    this.torches.push({
      id: this.nextId++,
      x: tx,
      y: ty,
      z: tz,
      nightsLeft: 2,
      cd: 0,
    });
    this.addScore(45);
    this.events.push("feed");
    this.pops.push({
      text: "TORCH PLACED!",
      color: "#ffb347",
      x: tx,
      y: ty,
      z: tz + 20,
      life: 55,
    });
    this.spawnBurst(tx, ty, tz + 10, "#ffb347", 10);
    return true;
  }

  private static readonly EDGE_DEFS: Record<EdgeEventKind, { title: string; rewardLabel: string; accent: string }> = {
    meteor: { title: "FALLEN METEOR", rewardLabel: "FORGE BOON", accent: "#ff9e44" },
    waystone: { title: "MOSS WAYSTONE", rewardLabel: "STRIDE BOON", accent: "#a8e05f" },
    heartwood: { title: "HEARTWOOD SHRINE", rewardLabel: "HEARTH BOON", accent: "#ffb347" },
    lantern: { title: "GLOW LANTERN", rewardLabel: "WISP BOON", accent: "#2ee6c8" },
  };

  /** Spawn a random daytime event on the outer rim of the forest. */
  spawnEdgeEvent(kind?: EdgeEventKind): EdgeEvent | null {
    const kinds: EdgeEventKind[] = ["meteor", "waystone", "heartwood", "lantern"];
    let chosen = kind;
    if (!chosen) {
      const pool = this.lastEdgeKind ? kinds.filter((k) => k !== this.lastEdgeKind) : kinds;
      chosen = pool[Math.floor(this.rand() * pool.length) % pool.length];
    }
    this.lastEdgeKind = chosen;
    let ex = 0, ey = 460 * WS, found = false;
    for (let tries = 0; tries < 28; tries++) {
      const a = this.rand() * Math.PI * 2;
      const r = (410 + this.rand() * 105) * WS;
      const cx = clamp(Math.round(Math.cos(a) * r), -WORLD_R + 36, WORLD_R - 36);
      const cy = clamp(Math.round(Math.sin(a) * r), -WORLD_R + 36, WORLD_R - 36);
      if (Math.hypot(cx, cy) < 350 * WS) continue;
      if (this.isWater(cx, cy)) continue;
      if (Math.abs(cy - this.riverCenterY(cx)) < this.riverHalfWidth(cx) + 22) continue;
      if (this.bridges.some((b) => Math.hypot(cx - b.x, cy - b.y) < 42)) continue;
      if (this.npcs.some((n) => Math.hypot(cx - n.fireX, cy - n.fireY) < 48)) continue;
      if (!this.canWalkTo(cx, cy)) continue;
      ex = cx; ey = cy; found = true;
      break;
    }
    if (!found && !this.canWalkTo(ex, ey)) {
      ex = 0; ey = -440 * WS;
    }
    const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    const ang = (Math.atan2(ex, ey) + Math.PI * 2) % (Math.PI * 2);
    const dirLabel = dirs[Math.round(ang / (Math.PI / 4)) % 8];
    const def = LittleFireSim.EDGE_DEFS[chosen];
    const ev: EdgeEvent = {
      id: this.nextId++,
      kind: chosen,
      title: def.title,
      rewardLabel: def.rewardLabel,
      dirLabel,
      x: ex,
      y: ey,
      z: this.groundHeight(ex, ey),
      accent: def.accent,
      claimed: false,
    };
    this.edgeEvent = ev;
    this.banner(`${def.title} SPOTTED TO THE ${dirLabel}!`, def.accent);
    return ev;
  }

  /** Daytime map-edge event within interaction range. */
  get nearbyEdgeEvent(): EdgeEvent | null {
    const ev = this.edgeEvent;
    if (this.state !== "play" || !ev || ev.claimed) return null;
    return Math.hypot(this.hero.x - ev.x, this.hero.y - ev.y) <= 54 ? ev : null;
  }

  /** Claim a daytime edge event, unlocking a boon and advancing/overforging its paired craft. */
  claimEdgeEvent(ev: EdgeEvent | null = this.nearbyEdgeEvent): boolean {
    if (this.state !== "play" || !ev || ev.claimed) return false;
    ev.claimed = true;
    this.edgeEvent = null;
    this.edgeEventsClaimed++;
    this.addScore(180);
    this.events.push("upgrade");

    const roleMap: Record<EdgeEventKind, NpcRole> = {
      meteor: "smith",
      waystone: "wayfarer",
      heartwood: "keeper",
      lantern: "mystic",
    };
    if (ev.kind === "meteor") this.boons.meteor = Math.min(3, this.boons.meteor + 1);
    else if (ev.kind === "waystone") this.boons.waystone = Math.min(3, this.boons.waystone + 1);
    else if (ev.kind === "heartwood") this.boons.heartwood = Math.min(3, this.boons.heartwood + 1);
    else this.boons.lantern = Math.min(3, this.boons.lantern + 1);

    const npc = this.npcs.find((n) => n.id === roleMap[ev.kind]);
    if (npc) {
      if (npc.level >= npc.maxLevel && npc.maxLevel < 5) npc.maxLevel++;
      if (npc.level < npc.maxLevel) npc.level++;
      npc.stackFuel = npc.stackMax;
    }
    this.syncUpgradeStats();
    if (ev.kind === "waystone") this.hero.hp = Math.min(this.hero.maxHp, this.hero.hp + 20);
    if (ev.kind === "heartwood") this.fire.fuel = Math.min(this.fire.maxFuel, this.fire.fuel + 25);

    this.pops.push({ text: `${ev.rewardLabel}!`, color: ev.accent, x: ev.x, y: ev.y, z: ev.z + 24, life: 70 });
    this.banner(`${ev.title} CLAIMED · ${ev.rewardLabel} + ${npc?.name ?? "CAMP"} LV${npc?.level ?? 1}`, ev.accent);
    this.spawnBurst(ev.x, ev.y, ev.z + 10, ev.accent, 18);
    return true;
  }

  /** Nearest Wanderer NPC camp within interaction range (54 units of the NPC or their fire). */
  get nearbyNpc(): WandererCamp | null {
    if (this.state !== "play") return null;
    let best: WandererCamp | null = null;
    let bestD = 54;
    for (const n of this.npcs) {
      const d = Math.min(
        Math.hypot(this.hero.x - n.x, this.hero.y - n.y),
        Math.hypot(this.hero.x - n.fireX, this.hero.y - n.fireY),
      );
      if (d <= bestD) {
        bestD = d;
        best = n;
      }
    }
    return best;
  }

  /** Wood cost for the next upgrade level at an NPC camp. */
  npcUpgradeCost(npc: WandererCamp): number {
    return npc.baseCost + npc.level * 2;
  }

  /** Next available craft or wood-stack top-up action at an NPC camp. */
  npcActionState(npc: WandererCamp): { mode: "upgrade" | "topup" | "full" | "need"; cost: number } {
    const upCost = this.npcUpgradeCost(npc);
    if (npc.level < npc.maxLevel && this.hero.wood >= upCost) {
      return { mode: "upgrade", cost: upCost };
    }
    if (npc.level > 0 && npc.stackFuel < 95) {
      if (this.hero.wood >= NPC_TOPUP_COST) return { mode: "topup", cost: NPC_TOPUP_COST };
      return { mode: "need", cost: npc.level >= npc.maxLevel ? NPC_TOPUP_COST : upCost };
    }
    if (npc.level >= npc.maxLevel) return { mode: "full", cost: 0 };
    return { mode: "need", cost: upCost };
  }

  private setNpcSay(npc: WandererCamp, text: string, minFrames = 180): void {
    npc.say = text;
    npc.sayDuration = tickerDuration(text, 120, minFrames);
    npc.sayTimer = npc.sayDuration;
  }

  /** Trade wood with a Wanderer NPC to upgrade their craft or top up their fading wood stack. */
  tradeWithNpc(npc: WandererCamp | null = this.nearbyNpc): boolean {
    if (this.state !== "play" || !npc) return false;
    npc.discovered = true;

    const action = this.npcActionState(npc);
    if (action.mode === "full") {
      this.setNpcSay(npc, "MY STACK IS FULL AND MY CRAFT IS AT ITS PEAK!", 180);
      this.pops.push({ text: "STACK FULL", color: "#fff2a0", x: npc.x, y: npc.y, z: npc.z + 22, life: 45 });
      return false;
    }

    if (action.mode === "topup") {
      this.hero.wood -= NPC_TOPUP_COST;
      npc.stackFuel = Math.min(npc.stackMax, npc.stackFuel + NPC_TOPUP_GAIN);
      this.addScore(35);
      this.events.push("feed");
      this.setNpcSay(npc, `GOOD TIMBER! THAT KEEPS LV${npc.level} BURNING BRIGHT.`, 180);
      this.pops.push({
        text: `TOP UP +${NPC_TOPUP_GAIN}%`,
        color: npc.accent,
        x: npc.x,
        y: npc.y,
        z: npc.z + 24,
        life: 55,
      });
      this.spawnBurst(npc.fireX, npc.fireY, npc.fireZ + 8, npc.accent, 10);
      return true;
    }

    const cost = this.npcUpgradeCost(npc);
    if (action.mode === "need" || this.hero.wood < cost) {
      this.setNpcSay(npc, `BRING ${action.cost} WOOD TO ${npc.level >= npc.maxLevel ? "TOP UP MY STACK" : npc.upgradeLabel.split(" (")[0]}!`, 180);
      this.pops.push({
        text: `NEED ${action.cost} WOOD`,
        color: "#ffb347",
        x: npc.x,
        y: npc.y,
        z: npc.z + 22,
        life: 45,
      });
      return false;
    }

    this.hero.wood -= cost;
    npc.level++;
    npc.stackFuel = npc.stackMax;
    this.tradesMade++;
    this.addScore(80 * npc.level);
    this.events.push("upgrade");
    this.syncUpgradeStats();

    if (npc.id === "smith") {
      this.setNpcSay(npc, `TIER ${npc.level} EDGE FORGED! KEEP MY HEARTH FED.`, 180);
    } else if (npc.id === "wayfarer") {
      this.hero.hp = this.hero.maxHp;
      this.setNpcSay(npc, `TRAIL BOOTS & PACK TIER ${npc.level}! CARRY ${this.hero.maxWood} WOOD.`, 180);
    } else if (npc.id === "keeper") {
      this.fire.fuel = Math.min(this.fire.maxFuel, this.fire.fuel + 30);
      this.setNpcSay(npc, `PITCH RESIN TIER ${npc.level}! YOUR HEARTH BURNS DEEPER NOW.`, 180);
    } else if (npc.id === "mystic") {
      this.setNpcSay(npc, `EMBER WISP TIER ${npc.level} AWAKENED AT YOUR CAMPFIRE!`, 180);
    }

    this.pops.push({
      text: `${npc.upgradeLabel.split(" (")[0]} LV${npc.level}!`,
      color: npc.accent,
      x: npc.x,
      y: npc.y,
      z: npc.z + 24,
      life: 65,
    });
    this.spawnBurst(npc.fireX, npc.fireY, npc.fireZ + 8, npc.accent, 14);
    return true;
  }

  /** Light or feed the main fire with 1 wood. */
  feedFire(): boolean {
    if (this.state !== "play" || this.hero.wood <= 0 || this.heroFireDist > 64) return false;
    this.hero.wood--;
    const wasLit = this.fire.lit;
    this.fire.lit = true;
    this.fire.fuel = clamp((wasLit ? this.fire.fuel : FIRE_START - WOOD_FUEL) + WOOD_FUEL, 0, this.fire.maxFuel);
    this.fire.level = this.fire.fuel >= 85 ? 3 : this.fire.fuel >= 45 ? 2 : 1;
    this.fire.stoked = 25;
    this.addScore(wasLit ? 15 : 40);
    this.events.push("feed");
    this.pops.push({
      text: wasLit ? `+${WOOD_FUEL} FIRE` : "FIRE LIT!",
      color: "#ffb347",
      x: this.fire.x,
      y: this.fire.y,
      z: 18,
      life: 55,
    });
    for (let i = 0; i < 12; i++) {
      const a = this.rand() * Math.PI * 2;
      const sp = 0.4 + this.rand() * 1.2;
      this.particles.push({
        x: this.fire.x + (this.rand() - 0.5) * 8,
        y: this.fire.y + (this.rand() - 0.5) * 8,
        z: 6 + this.rand() * 6,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        vz: 1.0 + this.rand() * 1.4,
        size: 2,
        color: i % 2 ? "#ffb347" : "#fff2a0",
        life: 32,
        maxLife: 32,
        kind: "ember",
      });
    }
    return true;
  }

  /** Current light radius of the main campfire (scales with fuel and hearth upgrades). */
  get fireLightRadius(): number {
    if (!this.fire.lit || this.fire.fuel <= 0) return 48;
    const k = clamp(this.fire.fuel / FIRE_MAX, 0.15, 1.4);
    return 115 + k * 185;
  }

  /** Ambient daylight factor: 1 at noon, 0.55 at dusk, 0.14 at deep night. */
  get daylight(): number {
    const f = this.cycleTick / CYCLE_FRAMES;
    if (f < DUSK_FRAC) return 1;
    if (f < NIGHT_FRAC) {
      const u = (f - DUSK_FRAC) / (NIGHT_FRAC - DUSK_FRAC);
      return 1 - u * 0.65;
    }
    // Ease the nightfall over ~4% of the cycle so the light fails
    // dramatically instead of snapping 0.35 → 0.16 in one frame.
    if (f < NIGHT_FRAC + 0.04) {
      const u = (f - NIGHT_FRAC) / 0.04;
      return 0.35 + u * (0.16 - 0.35);
    }
    if (f > 0.94) {
      const u = (f - 0.94) / 0.06;
      return 0.16 + u * 0.84;
    }
    return 0.16;
  }

  private addScore(pts: number): void {
    this.score += pts;
    if (this.score > this.best) this.best = this.score;
  }

  private banner(text: string, color = "#fff2a0"): void {
    this.bannerText = text;
    this.bannerColor = color;
    this.bannerDuration = tickerDuration(text, Math.max(120, this.W - 16), 160);
    this.bannerTimer = this.bannerDuration;
  }

  /** Nearest living enemy within range, or nearest standing tree. */
  findActionTarget(maxRange?: number): { kind: "enemy"; enemy: Enemy; dist: number } | { kind: "tree"; tree: TreeNode; dist: number } | null {
    const spec = HERO_SPECS[this.heroClass];
    const reach = maxRange ?? spec.range;
    let bestEnemy: Enemy | null = null;
    let bestED = reach + 1;
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const d = Math.hypot(e.x - this.hero.x, e.y - this.hero.y);
      if (d <= bestED) {
        bestED = d;
        bestEnemy = e;
      }
    }
    if (bestEnemy) return { kind: "enemy", enemy: bestEnemy, dist: bestED };

    const chopReach = Math.max(48, spec.range * 0.55);
    let bestTree: TreeNode | null = null;
    let bestTD = chopReach + 1;
    for (const tr of this.trees) {
      if (tr.respawnTimer > 0) continue;
      const d = Math.hypot(tr.x - this.hero.x, tr.y - this.hero.y);
      if (d <= bestTD) {
        bestTD = d;
        bestTree = tr;
      }
    }
    if (bestTree) return { kind: "tree", tree: bestTree, dist: bestTD };
    return null;
  }

  /** Perform hero's attack (against enemies) or chop (against trees). */
  performAction(aimX?: number, aimY?: number): boolean {
    if (this.state !== "play" || this.hero.attackCd > 0) return false;
    const spec = HERO_SPECS[this.heroClass];
    const dmgMult = 1 + this.upgrades.power * 0.32 + this.boons.meteor * 0.18;
    const scaledDamage = Math.round(spec.damage * dmgMult);

    const target = this.findActionTarget();
    let tx = aimX, ty = aimY;
    if (tx === undefined || ty === undefined) {
      if (target?.kind === "enemy") {
        tx = target.enemy.x;
        ty = target.enemy.y;
      } else if (target?.kind === "tree") {
        tx = target.tree.x;
        ty = target.tree.y;
      } else {
        tx = this.hero.x + Math.sin(this.hero.yaw) * 40;
        ty = this.hero.y + Math.cos(this.hero.yaw) * 40;
      }
    }

    const dx = tx - this.hero.x, dy = ty - this.hero.y;
    const dist = Math.hypot(dx, dy) || 1;
    this.hero.yaw = Math.atan2(dx, dy);
    this.hero.attackCd = spec.cooldown;
    this.hero.swingTimer = 12;

    const nearTree = this.trees
      .filter((tr) => tr.respawnTimer === 0)
      .map((tr) => ({ tr, d: Math.hypot(tr.x - this.hero.x, tr.y - this.hero.y) }))
      .sort((a, b) => a.d - b.d)[0];
    const nearEnemy = this.enemies
      .filter((e) => e.hp > 0)
      .map((e) => ({ e, d: Math.hypot(e.x - this.hero.x, e.y - this.hero.y) }))
      .sort((a, b) => a.d - b.d)[0];

    if (nearTree && nearTree.d <= 46 && (!nearEnemy || nearEnemy.d > spec.range)) {
      this.chopTree(nearTree.tr);
      return true;
    }

    if (this.heroClass === "melee") {
      this.events.push("attack");
      const cleaveR = spec.range + 10;
      let hitAny = false;
      for (const e of this.enemies) {
        if (e.hp <= 0) continue;
        const ed = Math.hypot(e.x - this.hero.x, e.y - this.hero.y);
        if (ed <= cleaveR) {
          this.damageEnemy(e, scaledDamage, (e.x - this.hero.x) / (ed || 1), (e.y - this.hero.y) / (ed || 1));
          hitAny = true;
        }
      }
      if (!hitAny && nearTree && nearTree.d <= cleaveR + 8) {
        this.chopTree(nearTree.tr);
      }
      this.spawnBurst(this.hero.x + (dx / dist) * 20, this.hero.y + (dy / dist) * 20, this.hero.z + 10, "#ff9e44", 7);
      return true;
    }

    this.events.push("attack");
    const speed = this.heroClass === "range" ? 6.2 : 4.8;
    const ux = dx / dist, uy = dy / dist;
    this.projectiles.push({
      id: this.nextId++,
      cls: this.heroClass,
      x: this.hero.x + ux * 10,
      y: this.hero.y + uy * 10,
      z: this.hero.z + 11,
      vx: ux * speed,
      vy: uy * speed,
      vz: 0,
      damage: scaledDamage,
      splash: this.heroClass === "magic" ? 36 + this.upgrades.power * 6 : 0,
      life: Math.ceil(spec.range / speed) + 8,
      color: spec.accent,
    });

    if (this.heroClass === "magic") {
      this.spawnBurst(this.hero.x + ux * 12, this.hero.y + uy * 12, this.hero.z + 10, "#2ee6c8", 12);
    }
    return true;
  }

  private chopTree(tr: TreeNode): void {
    const spec = HERO_SPECS[this.heroClass];
    const dmg = Math.round(14 * spec.chopPower * (1 + this.upgrades.power * 0.35 + this.boons.meteor * 0.18));
    tr.hp -= dmg;
    tr.shake = 10;
    this.hero.yaw = Math.atan2(tr.x - this.hero.x, tr.y - this.hero.y);
    this.events.push("chop");

    const chipCol = this.heroClass === "magic" ? "#2ee6c8" : "#d9b078";
    this.spawnBurst(tr.x, tr.y, tr.z + 10, chipCol, 7);

    if (tr.hp <= 0) {
      tr.hp = 0;
      tr.respawnTimer = TREE_RESPAWN_FRAMES;
      this.treesChopped++;
      this.addScore(25 + tr.ring * 15);
      this.events.push("fell");
      this.pops.push({
        text: `+${tr.wood} WOOD`,
        color: "#d9b078",
        x: tr.x,
        y: tr.y,
        z: tr.z + 22,
        life: 55,
      });
      for (let i = 0; i < tr.wood; i++) {
        const a = (i / tr.wood) * Math.PI * 2 + this.rand() * 0.8;
        this.pushDrop({
          id: this.nextId++,
          x: tr.x + Math.cos(a) * 6,
          y: tr.y + Math.sin(a) * 6,
          z: tr.z + 4,
          vx: Math.cos(a) * (1.1 + this.rand() * 0.8),
          vy: Math.sin(a) * (1.1 + this.rand() * 0.8),
          bob: this.rand() * Math.PI * 2,
          ttl: WOOD_DROP_TTL,
        });
      }
    }
  }

  private damageEnemy(e: Enemy, dmg: number, kx: number, ky: number): void {
    e.hp -= dmg;
    e.hitFlash = 8;
    const kb = 5 / Math.sqrt(FOE_MASS[e.kind]);
    e.x += kx * kb;
    e.y += ky * kb;
    this.events.push("hit");
    this.spawnBurst(e.x, e.y, e.z + 10, this.heroClass === "magic" ? "#2ee6c8" : "#ffb347", 8);

    if (e.hp <= 0) {
      this.foesSlain++;
      const kl = Math.hypot(kx, ky) || 1;
      this.deaths.push({ id: e.id, kind: e.kind, kx: kx / kl, ky: ky / kl });
      if (this.deaths.length > 16) this.deaths.shift();
      if (!this.calm) {
        this.hitstop = Math.max(this.hitstop, e.kind === "brute" ? 4 : 2);
        if (e.kind === "brute") this.shake = Math.max(this.shake, 2.5);
        const others = this.enemies.some((o) => o !== e && o.hp > 0);
        if (this.phase === "night" && this.waveBudget <= 0 && !others) this.slowmo = 40;
      }
      // Death style per kind: stone dust, a dark splat, or a burst of embers.
      if (e.kind === "brute") this.spawnBurst(e.x, e.y, e.z + 4, "#8a8178", 10);
      else if (e.kind === "imp") this.spawnBurst(e.x, e.y, e.z + 8, "#ff8a3d", 10);
      else this.addScorch(e.x, e.y, 14, 900);
      if (this.heroClass === "magic") this.addScorch(e.x, e.y, 24);
      if (this.heroClass === "melee" && this.hero.hp < this.hero.maxHp) {
        this.hero.hp = Math.min(this.hero.maxHp, this.hero.hp + 4);
      }
      const pts = e.kind === "brute" ? 120 : e.kind === "stalker" ? 70 : 40;
      this.addScore(pts);
      this.events.push("kill");
      if (e.taskTitle) {
        this.cleared.push(e.taskTitle);
        this.pops.push({
          text: `CLEARED: ${e.taskTitle.slice(0, 14)}`,
          color: "#8dff9a",
          x: e.x,
          y: e.y,
          z: e.z + 24,
          life: 65,
        });
      } else {
        this.pops.push({
          text: `+${pts}`,
          color: "#fff2a0",
          x: e.x,
          y: e.y,
          z: e.z + 20,
          life: 45,
        });
      }
      if (e.kind === "brute" || this.rand() < 0.28) {
        this.pushDrop({
          id: this.nextId++,
          x: e.x,
          y: e.y,
          z: e.z + 3,
          vx: (this.rand() - 0.5) * 1.2,
          vy: (this.rand() - 0.5) * 1.2,
          bob: 0,
          ttl: WOOD_DROP_TTL,
        });
      }
    }
  }

  /** Scorch the earth; oldest fades first when over the cap. */
  addScorch(x: number, y: number, r = 26, ttl = 1800): void {
    if (this.scorches.length >= 12) this.scorches.shift();
    this.scorches.push({ x, y, r, ttl });
  }

  private spawnBurst(x: number, y: number, z: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = this.rand() * Math.PI * 2;
      const sp = 0.6 + this.rand() * 1.8;
      this.particles.push({
        x: x + (this.rand() - 0.5) * 6,
        y: y + (this.rand() - 0.5) * 6,
        z: z + (this.rand() - 0.5) * 4,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        vz: 0.5 + this.rand() * 1.4,
        size: this.heroClass === "magic" && color === "#2ee6c8" ? 3 : 2,
        color,
        life: 24 + Math.floor(this.rand() * 14),
        maxLife: 38,
        kind: "spark",
      });
    }
  }

  private spawnWaveEnemy(): void {
    const a = this.rand() * Math.PI * 2;
    const r = 210 + this.rand() * 80;
    const x = Math.cos(a) * r;
    let y = Math.sin(a) * r;
    if (this.isWater(x, y)) {
      y = this.riverCenterY(x) - this.riverHalfWidth(x) - 18;
    }
    const roll = this.rand();
    const kind: FoeKind =
      this.day >= 2 && roll < 0.22 + this.day * 0.05
        ? "brute"
        : roll < 0.55 + this.day * 0.06
          ? "stalker"
          : "imp";

    const maxHp = kind === "brute" ? 72 + this.day * 14 : kind === "stalker" ? 38 + this.day * 8 : 22 + this.day * 4;
    const lateSpd = Math.max(0, this.day - 4) * 0.03;
    const speed = (kind === "imp" ? 1.38 : kind === "stalker" ? 1.05 : 0.78) + lateSpd;
    const damage = kind === "brute" ? 16 : kind === "stalker" ? 10 : 6;

    const task = this.taskPool.length > 0 ? this.taskPool[this.taskCursor++ % this.taskPool.length] : undefined;
    this.enemies.push({
      id: this.nextId++,
      kind,
      x,
      y,
      z: this.surfaceZ(x, y),
      vx: 0,
      vy: 0,
      yaw: Math.atan2(-x, -y),
      hp: maxHp,
      maxHp,
      speed,
      damage,
      hitFlash: 0,
      attackCd: 0,
      taskTitle: kind === "brute" || kind === "stalker" ? task?.title : undefined,
      accent: task?.accent ?? "#ff4d6d",
    });
  }

  // ── Input ──────────────────────────────────────────────────────────────────

  resize(width: number, height: number, hud?: PixelHud): void {
    if (this.W === width && this.H === height && !hud) return;
    this.W = width;
    this.H = height;
    if (hud) this.hud = hud;
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.dragMoved = false;
  }

  down(x: number, y: number): void {
    if (this.state === "title") {
      for (const c of this.classCardRects()) {
        if (x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h) {
          if (this.heroClass !== c.id) {
            this.heroClass = c.id;
            this.events.push("select");
            return;
          }
          this.startGame(c.id);
          return;
        }
      }
      const sb = this.startButtonRect();
      if (x >= sb.x - 8 && x <= sb.x + sb.w + 8 && y >= sb.y - 8 && y <= sb.y + sb.h + 8) {
        this.startGame(this.heroClass);
        return;
      }
      return;
    }

    if (this.state === "over") {
      this.state = "title";
      this.events.push("select");
      return;
    }

    // Check HERO character sheet & MAP toggle buttons
    const sb2 = this.sheetButtonRect();
    if (x >= sb2.x - 4 && x <= sb2.x + sb2.w + 4 && y >= sb2.y - 4 && y <= sb2.y + sb2.h + 4) {
      this.showSheet = !this.showSheet;
      if (this.showSheet) this.showMap = false;
      this.events.push("log");
      return;
    }
    const mb = this.mapButtonRect();
    if (x >= mb.x - 4 && x <= mb.x + mb.w + 4 && y >= mb.y - 4 && y <= mb.y + mb.h + 4) {
      this.showMap = !this.showMap;
      if (this.showMap) this.showSheet = false;
      this.events.push("log");
      return;
    }
    if (this.showMap || this.showSheet) {
      this.showMap = false;
      this.showSheet = false;
      this.events.push("log");
      return;
    }

    // Debug: phase label freezes, cycle bar jumps phase while frozen
    const pr = this.phaseRect();
    if (x >= pr.x && x <= pr.x + pr.w && y >= pr.y && y <= pr.y + pr.h) {
      this.frozen = !this.frozen;
      this.events.push("log");
      return;
    }
    const cb = this.cycleBarRect();
    if (this.frozen && x >= cb.x && x <= cb.x + cb.w && y >= cb.y - 2 && y <= cb.y + cb.h + 2) {
      this.cyclePhase();
      return;
    }

    // Check Feed Fire, Claim Edge Event, Trade NPC, or Place Torch prompt button
    const ev = this.nearbyEdgeEvent;
    const npc = this.nearbyNpc;
    const torchOk = this.canPlaceTorch;
    if (this.canFeedFire || ev || npc || torchOk) {
      const fb = this.feedButtonRect();
      if (x >= fb.x - 6 && x <= fb.x + fb.w + 6 && y >= fb.y - 6 && y <= fb.y + fb.h + 6) {
        if (ev) this.claimEdgeEvent(ev);
        else if (npc) this.tradeWithNpc(npc);
        else if (this.canFeedFire) this.feedFire();
        else this.placeTorch();
        return;
      }
    }

    // Check on-screen Attack/Chop button
    const ab = this.actionButtonRect();
    if (x >= ab.x - 6 && x <= ab.x + ab.w + 6 && y >= ab.y - 6 && y <= ab.y + ab.h + 6) {
      this.performAction();
      return;
    }

    this.dragOrigin = { x, y };
    this.dragCurrent = { x, y };
    this.dragMoved = false;
  }

  move(x: number, y: number): void {
    if (this.state === "title") {
      for (const c of this.classCardRects()) {
        if (x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h && this.heroClass !== c.id) {
          this.heroClass = c.id;
        }
      }
      return;
    }
    if (this.state !== "play" || !this.dragOrigin) return;
    this.dragCurrent = { x, y };
    if (Math.hypot(x - this.dragOrigin.x, y - this.dragOrigin.y) >= 6) {
      this.dragMoved = true;
      this.moveTarget = null;
    }
  }

  up(): void {
    if (this.state === "play" && this.dragOrigin && !this.dragMoved) {
      const w = this.raycast?.(this.dragOrigin.x, this.dragOrigin.y) ?? null;
      if (w) {
        const tappedEv = this.edgeEvent && !this.edgeEvent.claimed && Math.hypot(w.x - this.edgeEvent.x, w.y - this.edgeEvent.y) < 34 ? this.edgeEvent : null;
        const tappedNpc = this.npcs.find((n) => Math.hypot(w.x - n.x, w.y - n.y) < 32 || Math.hypot(w.x - n.fireX, w.y - n.fireY) < 28);
        if (tappedEv && Math.hypot(this.hero.x - tappedEv.x, this.hero.y - tappedEv.y) <= 58) {
          this.claimEdgeEvent(tappedEv);
        } else if (tappedNpc && Math.hypot(this.hero.x - tappedNpc.fireX, this.hero.y - tappedNpc.fireY) <= 58) {
          this.tradeWithNpc(tappedNpc);
        } else if (Math.hypot(w.x - this.fire.x, w.y - this.fire.y) < 30 && this.canFeedFire) {
          this.feedFire();
        } else {
          const tappedEnemy = this.enemies.find((e) => e.hp > 0 && Math.hypot(e.x - w.x, e.y - w.y) < 26);
          const tappedTree = this.trees.find((tr) => tr.respawnTimer === 0 && Math.hypot(tr.x - w.x, tr.y - w.y) < 24);
          const spec = HERO_SPECS[this.heroClass];
          if (tappedEnemy && Math.hypot(tappedEnemy.x - this.hero.x, tappedEnemy.y - this.hero.y) <= spec.range + 12) {
            this.performAction(tappedEnemy.x, tappedEnemy.y);
          } else if (tappedTree && Math.hypot(tappedTree.x - this.hero.x, tappedTree.y - this.hero.y) <= 52) {
            this.performAction(tappedTree.x, tappedTree.y);
          } else {
            this.moveTarget = { x: clamp(w.x, -WORLD_R, WORLD_R), y: clamp(w.y, -WORLD_R, WORLD_R) };
          }
        }
      } else {
        this.performAction();
      }
    }
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.dragMoved = false;
  }

  cancel(): void {
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.dragMoved = false;
  }

  setKey(code: string, isDown: boolean): boolean {
    if (this.state === "title") {
      if (!isDown) return false;
      const classes: HeroClass[] = ["range", "magic", "melee"];
      if (code === "ArrowLeft" || code === "KeyA") {
        const idx = (classes.indexOf(this.heroClass) + 2) % 3;
        this.heroClass = classes[idx];
        this.events.push("select");
        return true;
      }
      if (code === "ArrowRight" || code === "KeyD") {
        const idx = (classes.indexOf(this.heroClass) + 1) % 3;
        this.heroClass = classes[idx];
        this.events.push("select");
        return true;
      }
      if (code === "Digit1") { this.heroClass = "range"; this.events.push("select"); return true; }
      if (code === "Digit2") { this.heroClass = "magic"; this.events.push("select"); return true; }
      if (code === "Digit3") { this.heroClass = "melee"; this.events.push("select"); return true; }
      if (code === "Space" || code === "Enter") {
        this.startGame(this.heroClass);
        return true;
      }
      return false;
    }

    if (this.state === "over") {
      if (isDown && (code === "Space" || code === "Enter")) {
        this.state = "title";
        this.events.push("select");
        return true;
      }
      return false;
    }

    if (isDown && (code === "KeyM" || code === "Tab")) {
      this.showMap = !this.showMap;
      if (this.showMap) this.showSheet = false;
      this.events.push("log");
      return true;
    }
    if (isDown && code === "KeyC") {
      this.showSheet = !this.showSheet;
      if (this.showSheet) this.showMap = false;
      this.events.push("log");
      return true;
    }
    if (isDown && code === "KeyP") {
      this.frozen = !this.frozen;
      this.events.push("log");
      return true;
    }
    if (isDown && code === "KeyN") {
      this.cyclePhase();
      return true;
    }
    if (isDown && code === "Escape" && (this.showMap || this.showSheet)) {
      this.showMap = false;
      this.showSheet = false;
      this.events.push("log");
      return true;
    }
    if (this.showMap || this.showSheet) {
      if (isDown && (code === "Space" || code === "Enter")) {
        this.showMap = false;
        this.showSheet = false;
        this.events.push("log");
        return true;
      }
      return false;
    }

    if (isDown && (code === "KeyE" || code === "KeyF")) {
      if (this.nearbyEdgeEvent) {
        this.claimEdgeEvent(this.nearbyEdgeEvent);
        return true;
      }
      if (this.nearbyNpc) {
        this.tradeWithNpc(this.nearbyNpc);
        return true;
      }
      if (this.canFeedFire) {
        this.feedFire();
        return true;
      }
      if (this.canPlaceTorch) {
        this.placeTorch();
        return true;
      }
    }
    if (isDown && (code === "Space" || code === "Enter" || code === "KeyJ")) {
      this.performAction();
      return true;
    }

    if (
      code === "ArrowUp" || code === "ArrowDown" || code === "ArrowLeft" || code === "ArrowRight" ||
      code === "KeyW" || code === "KeyA" || code === "KeyS" || code === "KeyD"
    ) {
      if (isDown) {
        this.keys.add(code);
        this.moveTarget = null;
      } else {
        this.keys.delete(code);
      }
      return true;
    }
    return false;
  }

  // ── Simulation Step ────────────────────────────────────────────────────────

  step(): void {
    if (this.frozen) return;
    this.t++;
    if (this.bannerTimer > 0) this.bannerTimer--;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - 0.35);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - 0.5);

    if (this.state !== "play" || this.showMap || this.showSheet) return;
    if (this.hitstop > 0) {
      this.hitstop--;
      return;
    }
    if (this.slowmo > 0 && --this.slowmo & 1) return;
    this.animT++;

    this.stepClock();
    this.stepHero();
    this.stepNpcsAndWisps();
    this.stepTreesAndDrops();
    this.stepProjectiles();
    this.stepEnemies();
    this.stepParticles();
  }

  private stepClock(): void {
    this.cycleTick++;
    const f = this.cycleTick / CYCLE_FRAMES;
    const nextPhase: DayPhase = f < DUSK_FRAC ? "day" : f < NIGHT_FRAC ? "dusk" : "night";

    if (this.cycleTick === 650 && !this.edgeEvent) {
      this.spawnEdgeEvent();
    }

    if (nextPhase !== this.phase) {
      this.phase = nextPhase;
      this.events.push("phase");
      if (nextPhase === "dusk") {
        this.banner("DUSK FALLS · HEAD BACK & STOKE THE FIRE", "#ffb347");
      } else if (nextPhase === "night") {
        this.edgeEvent = null;
        if (!this.fire.lit) {
          this.fire.lit = true;
          this.fire.fuel = 28;
        }
        this.waveBudget = 5 + this.day * 3 + Math.max(0, this.day - 4) * 2;
        this.spawnTimer = 25;
        this.events.push("wave");
        this.banner(`NIGHT ${this.day} · PROTECT THE LITTLE FIRE`, "#ff4d6d");
      }
    }

    // Fire fuel burn (scales up each day as nights grow colder + weather squalls; reduced by Hearthkeeper pitch resin)
    if (this.fire.lit) {
      const burnMult = Math.max(0.45, 1 - this.upgrades.hearth * 0.16);
      const dayChill = 1 + (this.day - 1) * 0.24;
      const weatherMult = this.weather === "squall" ? 1.32 : this.weather === "breeze" ? 1.12 : 1;
      const rate = (this.phase === "night" ? BURN_NIGHT : BURN_DAY) * dayChill * weatherMult * burnMult;
      this.fire.fuel = Math.max(0, this.fire.fuel - rate);
      this.fire.level = this.fire.fuel >= 85 ? 3 : this.fire.fuel >= 45 ? 2 : 1;
      if (this.fire.stoked > 0) this.fire.stoked--;

      if ((this.t & 1) === 0) {
        this.particles.push({
          x: this.fire.x + (this.rand() - 0.5) * 7,
          y: this.fire.y + (this.rand() - 0.5) * 7,
          z: 4,
          vx: (this.rand() - 0.5) * 0.25,
          vy: (this.rand() - 0.5) * 0.25,
          vz: 0.65 + this.rand() * 0.55,
          size: this.fire.level >= 2 ? 3 : 2,
          color: this.rand() < 0.45 ? "#fff2a0" : this.rand() < 0.8 ? "#ff9e44" : "#ff5232",
          life: 22,
          maxLife: 22,
          kind: "ember",
        });
      }

      // Steam when a squall soaks the fire, smoke when it burns low
      if ((this.weather === "squall" || this.fire.fuel < 20) && (this.t & 7) === 0) {
        this.particles.push({
          x: this.fire.x + (this.rand() - 0.5) * 10,
          y: this.fire.y + (this.rand() - 0.5) * 10,
          z: 10,
          vx: (this.rand() - 0.5) * 0.2,
          vy: (this.rand() - 0.5) * 0.2,
          vz: 0.7 + this.rand() * 0.4,
          size: 3,
          color: this.weather === "squall" ? "#aebfd4" : "#5a5a62",
          life: 60,
          maxLife: 60,
          kind: "smoke",
        });
      }

      if (this.fire.fuel <= 0) {
        this.endRun("THE LITTLE FIRE WENT OUT");
        return;
      }
    }

    if (this.phase === "night" && this.waveBudget > 0) {
      if (--this.spawnTimer <= 0) {
        this.waveBudget--;
        this.spawnWaveEnemy();
        this.spawnTimer = Math.max(34, 135 - this.day * 12);
      }
    }

    if (this.cycleTick >= CYCLE_FRAMES) {
      this.cycleTick = 0;
      this.phase = "day";
      this.nightsSurvived++;
      this.day++;
      this.addScore(150 * this.nightsSurvived + Math.round(this.fire.fuel));
      this.hero.hp = Math.min(this.hero.maxHp, this.hero.hp + 35);

      for (const e of this.enemies) {
        this.spawnBurst(e.x, e.y, e.z + 8, "#fff2a0", 6);
      }
      this.enemies = [];
      // Age portable Camp Torches at dawn (each burns for 2 nights)
      for (let i = this.torches.length - 1; i >= 0; i--) {
        if (--this.torches[i].nightsLeft <= 0) this.torches.splice(i, 1);
      }

      // Roll daily weather: Day 1 is clear; Days 2+ can bring an autumn breeze or rain squall
      this.weather =
        this.day % 3 === 0 ? "squall" : this.day % 2 === 0 ? "breeze" : "clear";

      if (this.nightsSurvived === SURVIVE_NIGHTS) {
        this.masteredClasses.add(this.heroClass);
        this.events.push("win");
        this.banner("DAWN 5 · THE LITTLE FIRE ENDURES! (+500)", "#8dff9a");
        this.addScore(500);
      } else {
        this.events.push("clear");
        const wNote = this.weather === "squall" ? " · RAIN SQUALL (+BURN)" : this.weather === "breeze" ? " · AUTUMN WIND" : "";
        this.banner(`DAWN · DAY ${this.day}${wNote}`, this.weather === "squall" ? "#8fb8ff" : "#a8f4e8");
      }
    }
  }

  private stepHero(): void {
    const h = this.hero;
    const spec = HERO_SPECS[this.heroClass];
    if (h.attackCd > 0) h.attackCd--;
    if (h.swingTimer > 0) h.swingTimer--;
    if (h.hurtTimer > 0) h.hurtTimer--;

    let mx = 0, my = 0;
    if (this.keys.has("ArrowLeft") || this.keys.has("KeyA")) mx -= 1;
    if (this.keys.has("ArrowRight") || this.keys.has("KeyD")) mx += 1;
    if (this.keys.has("ArrowUp") || this.keys.has("KeyW")) my += 1;
    if (this.keys.has("ArrowDown") || this.keys.has("KeyS")) my -= 1;

    if (mx === 0 && my === 0 && this.dragOrigin && this.dragCurrent && this.dragMoved) {
      const dx = this.dragCurrent.x - this.dragOrigin.x;
      const dy = -(this.dragCurrent.y - this.dragOrigin.y);
      const l = Math.hypot(dx, dy);
      if (l > 4) {
        const k = Math.min(1, l / 28);
        mx = (dx / l) * k;
        my = (dy / l) * k;
      }
    } else if (mx === 0 && my === 0 && this.moveTarget) {
      const dx = this.moveTarget.x - h.x;
      const dy = this.moveTarget.y - h.y;
      const d = Math.hypot(dx, dy);
      if (d < 6) {
        this.moveTarget = null;
      } else {
        mx = dx / d;
        my = dy / d;
      }
    }

    if (mx !== 0 || my !== 0) {
      const l = Math.hypot(mx, my) || 1;
      if (l > 1) {
        mx /= l;
        my /= l;
      }
      const bootMult = 1 + this.upgrades.boots * 0.18 + this.boons.waystone * 0.1;
      const spd = spec.speed * bootMult * (this.isDirtPath(h.x, h.y) ? 1.12 : 1);
      const nx = clamp(h.x + mx * spd, -WORLD_R, WORLD_R);
      const ny = clamp(h.y + my * spd, -WORLD_R, WORLD_R);

      if (this.canWalkTo(nx, ny)) {
        h.x = nx;
        h.y = ny;
      } else if (this.canWalkTo(nx, h.y)) {
        h.x = nx;
      } else if (this.canWalkTo(h.x, ny)) {
        h.y = ny;
      } else {
        this.moveTarget = null;
      }

      h.yaw = Math.atan2(mx, my);
      h.walkPhase += 0.28;
    }

    h.z = this.surfaceZ(h.x, h.y);
    const distFromFire = Math.hypot(h.x, h.y);
    if (distFromFire > this.furthestDist) this.furthestDist = distFromFire;

    // Zone discovery banner
    const zone = this.zoneAt(h.x, h.y);
    if (zone !== this.currentZone) {
      this.currentZone = zone;
      if (zone !== "clearing" && zone !== "woods") {
        const npc = this.npcs.find((n) => n.zone === zone);
        if (npc) {
          this.banner(`ENTERED ${npc.zoneLabel} · ${npc.name}'S FIRE AHEAD`, npc.accent);
        }
      }
    }

    if (h.attackCd === 0) {
      const nearEnemy = this.enemies.find((e) => e.hp > 0 && Math.hypot(e.x - h.x, e.y - h.y) <= spec.range * 0.92);
      if (nearEnemy) {
        this.performAction(nearEnemy.x, nearEnemy.y);
      } else if (mx === 0 && my === 0) {
        const nearTree = this.trees.find((tr) => tr.respawnTimer === 0 && Math.hypot(tr.x - h.x, tr.y - h.y) <= 34);
        if (nearTree) {
          this.performAction(nearTree.x, nearTree.y);
        }
      }
    }
  }

  private stepNpcsAndWisps(): void {
    const fadeMult = Math.max(0.55, 1 - this.boons.heartwood * 0.12);
    const lanternDmgMult = 1 + this.boons.lantern * 0.2;
    for (const n of this.npcs) {
      if (n.sayTimer > 0) n.sayTimer--;
      const d = Math.hypot(this.hero.x - n.fireX, this.hero.y - n.fireY);
      if (n.level > 0) {
        const drain = (100 / (CYCLE_FRAMES * 2.8)) * (1 + (n.level - 1) * 0.16) * fadeMult;
        n.stackFuel = Math.max(0, n.stackFuel - drain);
        if (n.stackFuel <= 0) {
          n.level = Math.max(0, n.level - 1);
          n.stackFuel = n.level > 0 ? 65 : 0;
          this.syncUpgradeStats();
          this.setNpcSay(
            n,
            n.level > 0 ? `WOOD STACK SPENT! CRAFT DROPPED TO LV${n.level}.` : "MY WOOD STACK RAN DRY! BRING WOOD TO REFORGE.",
            200,
          );
          this.banner(`${n.name}'S CRAFT FADED${n.level > 0 ? ` TO LV${n.level}` : "!"}`, "#ff9e44");
          this.pops.push({ text: n.level > 0 ? `FADED LV${n.level}` : "CRAFT FADED", color: "#ff9e44", x: n.x, y: n.y, z: n.z + 24, life: 60 });
        } else if (n.stackFuel < 32 && (this.t & 15) === 0 && d < 280) {
          this.particles.push({
            x: n.fireX + (this.rand() - 0.5) * 4,
            y: n.fireY + (this.rand() - 0.5) * 4,
            z: n.fireZ + 8,
            vx: (this.rand() - 0.5) * 0.15,
            vy: (this.rand() - 0.5) * 0.15,
            vz: 0.55 + this.rand() * 0.25,
            size: 2,
            color: "#8b98bc",
            life: 32,
            maxLife: 32,
            kind: "smoke",
          });
        }
      }
      if (d < 85 && !n.discovered) {
        n.discovered = true;
        const cost = this.npcUpgradeCost(n);
        if (n.noteTitle && n.noteTitle !== n.zoneLabel) {
          this.setNpcSay(n, `${n.noteTitle}: BRING ${cost} WOOD!`, 220);
        } else {
          this.setNpcSay(n, n.say, 220);
        }
        this.addScore(50);
      }
      if (d < 64) {
        // NPC turns to face the hero when you visit their camp
        n.yaw = Math.atan2(this.hero.x - n.x, this.hero.y - n.y);
        // Warm rest by a wanderer's fire slowly mends HP
        if ((this.t & 15) === 0 && this.hero.hp < this.hero.maxHp) {
          this.hero.hp = Math.min(this.hero.maxHp, this.hero.hp + 1);
        }
      }
      // Ambient flame sparks from the NPC's little fire
      if ((this.t & 7) === 0 && d < 280) {
        this.particles.push({
          x: n.fireX + (this.rand() - 0.5) * 5,
          y: n.fireY + (this.rand() - 0.5) * 5,
          z: n.fireZ + 3,
          vx: (this.rand() - 0.5) * 0.2,
          vy: (this.rand() - 0.5) * 0.2,
          vz: 0.55 + this.rand() * 0.45,
          size: 2,
          color: this.rand() < 0.5 ? n.accent : "#ffb347",
          life: 20,
          maxLife: 20,
          kind: "ember",
        });
      }
    }

    if (this.edgeEvent && !this.edgeEvent.claimed && !this.calm && (this.t & 7) === 0 && Math.hypot(this.hero.x - this.edgeEvent.x, this.hero.y - this.edgeEvent.y) < 300) {
      const ev = this.edgeEvent;
      this.particles.push({
        x: ev.x + (this.rand() - 0.5) * 8,
        y: ev.y + (this.rand() - 0.5) * 8,
        z: ev.z + 10,
        vx: (this.rand() - 0.5) * 0.25,
        vy: (this.rand() - 0.5) * 0.25,
        vz: 0.7 + this.rand() * 0.4,
        size: 2,
        color: ev.accent,
        life: 22,
        maxLife: 22,
        kind: "spark",
      });
    }

    // Portable Camp Torches burn brightly and zap approaching enemies within 85 units
    for (const tc of this.torches) {
      if (tc.cd > 0) tc.cd--;
      if ((this.t & 5) === 0 && Math.hypot(this.hero.x - tc.x, this.hero.y - tc.y) < 260) {
        this.particles.push({
          x: tc.x + (this.rand() - 0.5) * 4,
          y: tc.y + (this.rand() - 0.5) * 4,
          z: tc.z + 9,
          vx: (this.rand() - 0.5) * 0.25,
          vy: (this.rand() - 0.5) * 0.25,
          vz: 0.65 + this.rand() * 0.45,
          size: 2,
          color: "#ffb347",
          life: 18,
          maxLife: 18,
          kind: "ember",
        });
      }
      if (tc.cd === 0) {
        const foe = this.enemies.find((e) => e.hp > 0 && Math.hypot(e.x - tc.x, e.y - tc.y) <= 85);
        if (foe) {
          tc.cd = 42;
          const dx = foe.x - tc.x, dy = foe.y - tc.y;
          const dist = Math.hypot(dx, dy) || 1;
          this.projectiles.push({
            id: this.nextId++,
            cls: "magic",
            x: tc.x,
            y: tc.y,
            z: tc.z + 11,
            vx: (dx / dist) * 5.0,
            vy: (dy / dist) * 5.0,
            vz: 0,
            damage: Math.round(14 * lanternDmgMult),
            splash: 16,
            life: 24,
            color: "#ffb347",
            fromWisp: true,
          });
        }
      }
    }

    // Ambient forest fireflies (at dusk/night) & drifting autumn leaves (in breeze/squall)
    if (!this.calm && (this.t & 7) === 0) {
      if (this.phase !== "day" || this.currentZone === "hollow") {
        const a = this.rand() * Math.PI * 2;
        const r = 20 + this.rand() * 110;
        const fx = this.hero.x + Math.cos(a) * r;
        const fy = this.hero.y + Math.sin(a) * r;
        this.particles.push({
          x: fx,
          y: fy,
          z: this.groundHeight(fx, fy) + 6 + this.rand() * 12,
          vx: (this.rand() - 0.5) * 0.35,
          vy: (this.rand() - 0.5) * 0.35,
          vz: (this.rand() - 0.5) * 0.2,
          size: 2,
          color: this.currentZone === "hollow" ? "#2ee6c8" : "#c8ff7a",
          life: 36,
          maxLife: 36,
          kind: "firefly",
        });
      } else if (this.weather !== "clear") {
        const lx = this.hero.x + (this.rand() - 0.5) * 160;
        const ly = this.hero.y + (this.rand() - 0.5) * 160;
        this.particles.push({
          x: lx,
          y: ly,
          z: this.groundHeight(lx, ly) + 28,
          vx: -0.6 - this.rand() * 0.5,
          vy: -0.3,
          vz: -0.55,
          size: 2,
          color: this.rand() < 0.5 ? "#d9823b" : "#c4512d",
          life: 38,
          maxLife: 38,
          kind: "leaf",
        });
      }
    }

    // Orbiting Ember Wisps around the main campfire (traded from Vela the Hollow Mystic)
    if (this.upgrades.wisp > 0 && this.fire.lit) {
      if (this.wispCd > 0) this.wispCd--;
      if (this.wispCd === 0) {
        const target = this.enemies.find((e) => e.hp > 0 && Math.hypot(e.x - this.fire.x, e.y - this.fire.y) <= 145);
        if (target) {
          this.wispCd = Math.max(14, 46 - this.upgrades.wisp * 10 - this.boons.lantern * 4);
          const a = this.t * 0.06;
          const wx = this.fire.x + Math.cos(a) * 28;
          const wy = this.fire.y + Math.sin(a) * 28;
          const dx = target.x - wx, dy = target.y - wy;
          const dist = Math.hypot(dx, dy) || 1;
          this.projectiles.push({
            id: this.nextId++,
            cls: "magic",
            x: wx,
            y: wy,
            z: 14,
            vx: (dx / dist) * 5.2,
            vy: (dy / dist) * 5.2,
            vz: 0,
            damage: Math.round((12 + this.upgrades.wisp * 5) * lanternDmgMult),
            splash: 24,
            life: 36,
            color: "#2ee6c8",
            fromWisp: true,
          });
        }
      }
    }
  }

  private canWalkTo(x: number, y: number): boolean {
    if (this.isWater(x, y)) return false;
    if (Math.hypot(x - this.fire.x, y - this.fire.y) < 13) return false;
    if (Math.hypot(x - this.tent.x, y - this.tent.y) < 20) return false;
    for (const n of this.npcs) {
      if (Math.hypot(x - n.fireX, y - n.fireY) < 11) return false;
      if (Math.hypot(x - n.x, y - n.y) < 9) return false;
    }
    for (const d of this.decorBlockers) if (Math.hypot(x - d.x, y - d.y) < decorRadius(d)) return false;
    // Collide with solid rocks, crags, cavern mouth arch, crystals, and ruin pillars
    for (const r of this.rocks) {
      if (r.kind === "flower") continue;
      const rad =
        r.kind === "cavern-arch"
          ? 24 * r.scale
          : r.kind === "crag"
            ? 14 * r.scale
            : r.kind === "ruin"
              ? 8.5 * r.scale
              : r.kind === "crystal"
                ? 7.5 * r.scale
                : 9.5 * r.scale;
      if (Math.hypot(x - r.x, y - r.y) < rad) return false;
    }
    // Collide with standing tree trunks
    for (const tr of this.trees) {
      if (tr.respawnTimer > 0) continue;
      if (Math.hypot(x - tr.x, y - tr.y) < 7.5) return false;
    }
    return true;
  }

  private stepTreesAndDrops(): void {
    for (const tr of this.trees) {
      if (tr.shake > 0) tr.shake--;
      if (tr.respawnTimer > 0) {
        tr.respawnTimer--;
        if (tr.respawnTimer === 0) {
          tr.hp = tr.maxHp;
          this.spawnBurst(tr.x, tr.y, tr.z + 12, "#7cc46a", 6);
        }
      }
    }

    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      if (d.ttl !== undefined && --d.ttl <= 0) {
        this.drops.splice(i, 1);
        continue;
      }
      d.x += d.vx;
      d.y += d.vy;
      d.vx *= 0.84;
      d.vy *= 0.84;
      d.z = this.surfaceZ(d.x, d.y);
      d.bob += 0.1;

      const dist = Math.hypot(this.hero.x - d.x, this.hero.y - d.y);
      if (this.hero.wood < this.hero.maxWood) {
        if (dist < 36) {
          d.x += ((this.hero.x - d.x) / (dist || 1)) * 2.6;
          d.y += ((this.hero.y - d.y) / (dist || 1)) * 2.6;
        }
        if (dist < 15) {
          this.hero.wood++;
          this.addScore(10);
          this.events.push("pickup");
          this.drops.splice(i, 1);
        }
      }
    }
  }

  private stepProjectiles(): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.z += p.vz;
      p.life--;

      if (p.cls === "magic" && (this.t & 1) === 0) {
        this.particles.push({
          x: p.x + (this.rand() - 0.5) * 4,
          y: p.y + (this.rand() - 0.5) * 4,
          z: p.z,
          vx: (this.rand() - 0.5) * 0.4,
          vy: (this.rand() - 0.5) * 0.4,
          vz: 0.3,
          size: 2,
          color: "#2ee6c8",
          life: 14,
          maxLife: 14,
          kind: "spark",
        });
      }

      let hit = false;
      for (const e of this.enemies) {
        if (e.hp <= 0) continue;
        if (Math.hypot(e.x - p.x, e.y - p.y) <= 16) {
          hit = true;
          const l = Math.hypot(p.vx, p.vy) || 1;
          this.damageEnemy(e, p.damage, p.vx / l, p.vy / l);
          if (p.splash > 0) {
            for (const other of this.enemies) {
              if (other === e || other.hp <= 0) continue;
              if (Math.hypot(other.x - p.x, other.y - p.y) <= p.splash) {
                this.damageEnemy(other, Math.round(p.damage * 0.65), p.vx / l, p.vy / l);
              }
            }
          }
          break;
        }
      }

      if (hit || p.life <= 0) {
        this.projectiles.splice(i, 1);
      }
    }
  }

  private isEnemyBlocked(x: number, y: number): boolean {
    if (this.isWater(x, y)) return true;
    if (Math.hypot(x - this.tent.x, y - this.tent.y) < 19) return true;
    for (const r of this.rocks) {
      if (r.kind === "flower") continue;
      if (Math.abs(r.x - x) > 32 || Math.abs(r.y - y) > 32) continue;
      const rad =
        r.kind === "cavern-arch"
          ? 24 * r.scale
          : r.kind === "crag"
            ? 14 * r.scale
            : r.kind === "ruin"
              ? 8.5 * r.scale
              : r.kind === "crystal"
                ? 7.5 * r.scale
                : 9.5 * r.scale;
      if (Math.hypot(x - r.x, y - r.y) < rad) return true;
    }
    return false;
  }

  private stepEnemies(): void {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.hp <= 0) {
        this.enemies.splice(i, 1);
        continue;
      }
      if (e.hitFlash > 0) e.hitFlash--;
      if (e.attackCd > 0) e.attackCd--;

      const dHero = Math.hypot(this.hero.x - e.x, this.hero.y - e.y);
      const dFire = Math.hypot(this.fire.x - e.x, this.fire.y - e.y);
      const targetHero = dHero < 68 && dHero < dFire;
      let tx = targetHero ? this.hero.x : this.fire.x;
      let ty = targetHero ? this.hero.y : this.fire.y;

      const ry = this.riverCenterY(e.x);
      if ((e.y > ry + 10 && ty < ry - 10) || (e.y < ry - 10 && ty > ry + 10)) {
        let nearB = this.bridges[0];
        let bd = Infinity;
        for (const b of this.bridges) {
          const d = Math.hypot(e.x - b.x, e.y - b.y);
          if (d < bd) {
            bd = d;
            nearB = b;
          }
        }
        if (nearB && bd > 22) {
          tx = nearB.x;
          ty = nearB.y;
        }
      }

      const dx = tx - e.x, dy = ty - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      e.yaw = Math.atan2(dx, dy);

      if (dist > 18) {
        const ux = dx / dist, uy = dy / dist;
        const nx = e.x + ux * e.speed;
        const ny = e.y + uy * e.speed;
        if (!this.isEnemyBlocked(nx, ny)) {
          e.x = nx;
          e.y = ny;
        } else {
          const baseAng = Math.atan2(uy, ux);
          let stepped = false;
          for (const off of [0.78, -0.78, 1.48, -1.48]) {
            const sx = e.x + Math.cos(baseAng + off) * e.speed;
            const sy = e.y + Math.sin(baseAng + off) * e.speed;
            if (!this.isEnemyBlocked(sx, sy)) {
              e.x = sx;
              e.y = sy;
              stepped = true;
              break;
            }
          }
          if (!stepped) {
            if (!this.isEnemyBlocked(nx, e.y)) e.x = nx;
            else if (!this.isEnemyBlocked(e.x, ny)) e.y = ny;
          }
        }
      }
      e.z = this.surfaceZ(e.x, e.y);

      if (dFire <= 22 && e.attackCd === 0) {
        e.attackCd = 48;
        this.fire.fuel = Math.max(0, this.fire.fuel - e.damage);
        this.events.push("hurt");
        if (!this.calm) this.shake = Math.max(this.shake, 3);
        this.pops.push({
          text: `-${e.damage} FIRE`,
          color: "#ff4d6d",
          x: this.fire.x,
          y: this.fire.y,
          z: 20,
          life: 45,
        });
        if (this.fire.fuel <= 0) {
          this.endRun("THE LITTLE FIRE WAS EXTINGUISHED");
          return;
        }
      }

      if (dHero <= 20 && e.attackCd === 0) {
        e.attackCd = 45;
        const taken = this.heroClass === "melee" ? Math.max(1, Math.round(e.damage * 0.75)) : e.damage;
        this.hero.hp = Math.max(0, this.hero.hp - taken);
        this.hero.hurtTimer = 14;
        this.events.push("hurt");
        if (!this.calm) this.shake = Math.max(this.shake, 2.5);
        this.pops.push({
          text: `-${taken} HP`,
          color: "#ff4d6d",
          x: this.hero.x,
          y: this.hero.y,
          z: this.hero.z + 22,
          life: 40,
        });
        if (this.hero.hp <= 0) {
          this.endRun("FALLEN IN THE DARK WOODS");
          return;
        }
      }
    }
  }

  private stepParticles(): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.z += p.vz;
      p.vx *= 0.94;
      p.vy *= 0.94;
      if (--p.life <= 0) this.particles.splice(i, 1);
    }
    if (this.particles.length > PARTICLE_CAP) this.particles.splice(0, this.particles.length - PARTICLE_CAP);
    for (let i = this.pops.length - 1; i >= 0; i--) {
      const p = this.pops[i];
      p.z += 0.35;
      if (--p.life <= 0) this.pops.splice(i, 1);
    }
    for (let i = this.scorches.length - 1; i >= 0; i--) {
      if (--this.scorches[i].ttl <= 0) this.scorches.splice(i, 1);
    }
  }

  private endRun(reason: string): void {
    this.state = "over";
    this.bannerText = reason;
    this.bannerColor = "#ff4d6d";
    this.events.push("over");
  }
}
