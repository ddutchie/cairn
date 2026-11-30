import { CAVE_DRIP_LAND_TICK, caveDripCycle, nearbyCaveScenery } from "./cave-scenery";
import { CAVE_STEP } from "./cave-relief";
import { caveAttackHits, caveBossFollowUp, caveBossFor, caveGroundBlow, planCaveBossAttack, type CaveBossAttack } from "./cave-boss";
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
import { nextAmbientCall } from "./soundscape";
import { babblePlan, type BabbleStep, type Utterance, type VoiceName } from "../pixel/voices";
import { inRect, tickerDuration } from "../pixel/ui";
import type { LittleFireCue } from "../pixel/sound";
import { isReflectiveImpact, type AcousticEcho, type AcousticProbe, type AcousticReflection, type AcousticSpace } from "../pixel/acoustics";
import { arcadeFx } from "../pixel/fx-settings";
import type { AmbienceLevels } from "../pixel/ambience";
import { decorRadius, placeDecor, type DecorProp } from "./decor";
import { BAKE_R, WORLD_SCALE as WS } from "./ground";
import { buildCave, CAVE_TILE, caveBodyAt, caveCellKey, caveTileKey, CRYPT_FROM } from "./cave";
import { CaveFlow, caveSurfaceAt, onCliffLip } from "./cave-nav";
import { stepCaveTraps, TRAP_DAMAGE, type CaveTrap, type TrapWalker } from "./cave-traps";
import { PERCH_BANDS, planCaveEncounter } from "./cave-encounters";
import { ARMOR, WEAPONS, type ArmorId, type EquipmentId, type WeaponId } from "./equipment";
import { HERO_SPECS, type FoeKind, type HeroClass, type NpcRole } from "./models";
import { type BridgeSpec, bridgeBounds, bridgeRailHit } from "./bridge-collision";
import { SURVIVE_NIGHTS, CINDER_TRIAL_NIGHT, raidersForNight, hasTitan, TITAN_SLAM_RECOVER, TITAN_SLAM_WINDUP } from "./night-waves";

export { SURVIVE_NIGHTS, CINDER_TRIAL_NIGHT, TITAN_SLAM_WINDUP, TITAN_SLAM_RECOVER } from "./night-waves";
export { type BridgeSpec, bridgeBounds } from "./bridge-collision";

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
export const FIRE_FEED_RANGE = 56;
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
/** Max friendly penguins visiting the campfire at once. */
export const MAX_PENGUINS = 3;

export type LittleFireState = "title" | "play" | "over";
export type DayPhase = "day" | "dusk" | "night";
export type TerrainZone = "clearing" | "woods" | "cavern" | "crags" | "ruins" | "hollow";
export type WeatherKind = "clear" | "breeze" | "squall" | "snow";
export type EdgeEventKind = "meteor" | "waystone" | "heartwood" | "lantern";
export type RimOfferKind = "stoke-all" | "torches" | "relic" | "hearth-surge";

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

export interface RimNomad {
  name: string;
  title: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
  fireX: number;
  fireY: number;
  fireZ: number;
  fireRadius: number;
  accent: string;
  dirLabel: string;
  offerKind: RimOfferKind;
  offerLabel: string;
  offerCost: number;
  tradedToday: boolean;
  discovered: boolean;
  say: string;
  sayTimer: number;
  sayDuration: number;
}
/** Each kind of foe falls with its own sound. */
function foeDeathCue(e: { kind: FoeKind; isBoss?: boolean }): LittleFireCue["event"] {
  if (e.isBoss || e.kind === "titan") return "foe-death-titan";
  switch (e.kind) {
    case "bat": return "foe-death-bat";
    case "stalker": return "foe-death-stalker";
    case "spitter": return "foe-death-spitter";
    case "shaman": return "foe-death-shaman";
    case "brute": return "foe-death-brute";
    default: return "foe-death-small";
  }
}

export type LittleFireEvent =
  | "start"
  | "select"
  | "chop"
  | "fell"
  | "pickup"
  | "feed"
  | "upgrade"
  | `fire-${"blade" | "bow" | "forge" | "magic" | "impact"}`
  | `hit-${"bow" | "blade" | "magic"}`
  | "kill"
  | "foe-fell"
  | "hurt"
  | "hero-hurt"
  | "heartbeat"
  | "wave"
  | "phase"
  | `sting-${"dawn" | "dusk" | "night" | "wave" | "cleared" | "boss" | "cave"}`
  | "wood-pickup"
  | "ember-reclaim"
  | "trade"
  | "boon"
  | "panel"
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
  kind: "rock" | "flower" | "cavern-arch" | "crystal" | "crag" | "ruin" | "runestone";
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

export type NpcTradeAction = "upgrade" | "topup";

export interface NpcUnlock {
  npc: WandererCamp;
  reward: string;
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
  isBoss?: boolean;
  caveBoss?: ReturnType<typeof caveBossFor>;
  caveAttack?: CaveBossAttack;
  caveMoveCount?: number;
  /** Follow-ups thrown in the current phase-two chain. */
  caveCombo?: number;
  /** Ticks left reeling after a charge into rock; takes extra damage meanwhile. */
  caveDazed?: number;
  slamEcho?: "queued" | "released";
  slamCd?: number;
  slamWindup?: number;
  slamRecover?: number;
  slamRadius?: number;
  /** Boss Cinder Charge gap-closer when kited from afar + Phase 2 enrage (<50% HP). */
  chargeTimer?: number;
  chargeCd?: number;
  kitedTicks?: number;
  enraged?: boolean;
  /** Ticks remaining to prioritize the hero after taking direct hero damage. */
  aggroTimer?: number;
  /** Stalker hunter-lunge state. */
  lungeTimer?: number;
  lungeCd?: number;
  /** Imp flank offset sign so packs wrap around instead of single-file stacking. */
  flankSign?: 1 | -1;
  /** Flying enemy state (Dusk Bat): ignores river/rocks and swoops down to strike. */
  flying?: boolean;
  altitude?: number;
  swoopPhase?: "cruise" | "dive" | "climb";
  swoopTimer?: number;
  steerDir?: 1 | -1;
  steerTimer?: number;
  stuckTicks?: number;
  /** Cavern ambush: ticks it holds still, unless the hero comes near or strikes it first. */
  dormant?: number;
  /** Cavern burrow: never moves, sends an imp every `timer` ticks while the hero is near. */
  nest?: { timer: number };
  /** The burrow that sent this imp. */
  parentId?: number;
  /** Strike tell: ticks left before the blow (or the spitter's glob) lands, from `windupMax`. */
  windup?: number;
  windupMax?: number;
  /** Stalker crouch before it lunges. */
  lungeTell?: number;
  /** Where a spitter's glob or a bat's dive is aimed (and whether at the fire). */
  aim?: { x: number; y: number; atFire: boolean };
  /** Hollow shaman's ward: ticks left of halved damage taken. */
  warded?: number;
  /** Cavern breed: pale and crystal-lit. */
  cave?: boolean;
  /** Crawler: height still to climb this tick (pitches it up or down a wall). */
  climb?: number;
}

/** A spitter's lobbed glob: flies from (x0, y0, z0) to its mark over `life` ticks. */
export interface FoeShot {
  x0: number; y0: number; z0: number;
  tx: number; ty: number; tz: number;
  x: number; y: number; z: number;
  age: number;
  life: number;
  damage: number;
  atFire: boolean;
  cave: boolean;
}

/** Ticks of the visible wind-up before each kind's melee strike (0 = strikes at once). */
const STRIKE_WINDUP: Record<FoeKind, number> = {
  imp: 12, stalker: 14, brute: 24, bat: 0, titan: 0, spitter: 12, crawler: 14, shaman: 12,
};
/** How far a wound-up strike still reaches when it lands: step out of the ring to dodge. */
/** A cavern boss's health: enough that its phase-two combos and the dais play come into the fight. */
export const CAVE_BOSS_HP = 290;
/** Ticks a cavern boss reels after charging into rock. */
export const CAVE_BOSS_DAZE = 75;
export const STRIKE_REACH: Record<FoeKind, number> = {
  imp: 22, stalker: 24, brute: 27, bat: 22, titan: 30, spitter: 22, crawler: 24, shaman: 22,
};
/** Spitter glob: wind-up, splash radius, and the band it holds its target in. */
export const SPIT_WINDUP = 32;
export const SPIT_SPLASH = 15;
const SPIT_NEAR = 48, SPIT_FAR = 108;
/** Shaman: how far its ward reaches, how long it holds, how often it is cast. */
export const WARD_RANGE = 80;
const WARD_TICKS = 210;
/** How far the hero sees underground, in tiles: the reach of the torch, and what the cave map reveals. */
const CAVE_SIGHT_TILES = 8;
export const WARD_EVERY = 250;

export type PenguinState = "approach" | "cozy" | "leave";

/** Friendly campfire visitor that waddles in to warm up and sometimes leaves with a glowing ember. */
export interface Penguin {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  state: PenguinState;
  spotAngle: number;
  spotDist: number;
  cozyTimer: number;
  carryingEmber: boolean;
  /** In the water last tick (for the splash as it slips in); unset until first stepped. */
  wet?: boolean;
  waddlePhase: number;
  hopTimer: number;
  homeX: number;
  homeY: number;
}

export interface Shockwave {
  x: number;
  y: number;
  z: number;
  r: number;
  maxR: number;
  life: number;
  maxLife: number;
  color: string;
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
export const FOE_MASS: Record<FoeKind, number> = {
  titan: 25, brute: 6.0, stalker: 1, imp: 0.55, bat: 0.45, spitter: 0.8, crawler: 0.9, shaman: 0.7,
};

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
  forged?: boolean;
  pierce?: boolean;
  piercedFoe?: number;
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
    forgedSwing: false,
    hurtTimer: 0,
    knockdownTimer: 0,
    knockVx: 0,
    knockVy: 0,
    knockGrace: 0,
  };

  /** Upgrades traded for wood at scattered NPC camps. */
  upgrades = {
    power: 0, // +22% attack & +28% chop damage per tier (Smith in Gloomstone Cavern)
    boots: 0, // +18% move speed & +25 max HP per tier (Wayfarer in Amber Crags)
    hearth: 0, // +25 max fire fuel & -16% burn rate per tier (Hearthkeeper in Stone Ruins)
    wisp: 0, // Orbiting ember wisps around the campfire that zap foes (Mystic in Peat Hollow)
  };
  /** Daytime map-edge relic boons that permanently reinforce the hero & camp. */
  boons = {
    meteor: 0, // +12% attack & chop damage per stack
    waystone: 0, // +10% move speed, +2 carry capacity, +10 max HP per stack
    heartwood: 0, // +15 max fire fuel, -12% NPC wood-stack decay per stack
    lantern: 0, // +15% torch/wisp damage & faster wisp cadence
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
    hurtTimer: 0,
  };

  tent = {
    x: -36,
    y: -30,
    yaw: 0.65,
  };

  day = 1;
  caveEntrances: { x: number; y: number; z: number }[] = [];
  caveEntrance: { x: number; y: number; z: number } | null = null;
  cave: (ReturnType<typeof buildCave> & { index: number; cleared: boolean }) | null = null;
  caveReward: ReturnType<typeof buildCave>["rewards"][number] | null = null;
  private restoreSurface: (() => void) | null = null;
  private caveAttempted = false;
  /** Cave floor tiles the hero has been within sight of: the cave map's fog of war. */
  caveSeen = new Set<number>();
  /** Side tunnels (`t<band>`) and overpasses (`o<band>`) the hero has glimpsed: the map shows the rest of their way faintly. */
  caveGlimpsed = new Set<string>();
  /** Which side route each tunnel or overpass tile belongs to. */
  private caveRouteTiles = new Map<number, string>();
  private caveSightKey = -1;
  /** How far the cave map is dragged north of the hero, in screen pixels. */
  caveMapPan = 0;
  private caveMapDrag: { y: number; pan: number; moved: boolean } | null = null;
  private caveRun = -1;

  private get caveSeed(): number {
    return this.seed ^ Math.imul(this.caveRun, 0x9e3779b9) ^ Math.imul(this.day, 0x85ebca6b);
  }
  cycleTick = 0;
  phase: DayPhase = "day";
  nightsSurvived = 0;
  treesChopped = 0;
  foesSlain = 0;
  tradesMade = 0;
  campTopUps = 0;
  furthestDist = 0;
  currentZone: TerrainZone = "clearing";
  weather: WeatherKind = "clear";
  /** Dynamic snow blanket depth across the valley (`0..1`), built up during snowfalls and melted by sun, rain, and fires. */
  snowCover = 0;
  showMap = false;
  showSheet = false;
  sheetTab: "hero" | "equipment" = "hero";
  selectedItem: EquipmentId = "standard";
  weapon: WeaponId = "standard";
  armor: ArmorId = "clothes";
  hasForgedWeapon = false;
  private keyboardColliders = false;

  /** Collision inspection follows the day-label freeze on touch. */
  get showColliders(): boolean {
    return this.keyboardColliders || (this.inputMode === "touch" && this.frozen);
  }
  /** Ambient fireside break: zoomed in on hero + penguin + campfire while gameplay pauses safely. */
  cozyMode = false;
  cozyPenguinId: number | null = null;
  npcUnlock: NpcUnlock | null = null;
  npcTrade: WandererCamp | null = null;
  private cozySavedHero: { x: number; y: number; z: number; yaw: number } | null = null;
  /** Debug freeze: pauses the clock, AI, fire and particles for inspection (KeyP or tap the phase label). */
  frozen = false;
  /** Classes that have survived 5 nights in this session, displayed as mastery banners by the tent. */
  masteredClasses = new Set<HeroClass>();
  /** Random daytime map-edge event granting upgrades/boons on the outer rim. */
  edgeEvent: EdgeEvent | null = null;
  edgeEventsClaimed = 0;
  private lastEdgeKind: EdgeEventKind | null = null;
  /** Nomadic zero-upkeep outer-rim peddler who relocates quadrants each dawn. */
  rimNomad: RimNomad | null = null;
  private prevNomadQuad = -1;

  trees: TreeNode[] = [];
  rocks: RockProp[] = [];
  npcs: WandererCamp[] = [];
  bridges: BridgeSpec[] = [];
  torches: TorchWard[] = [];
  roads: [number, number, number, number][] = [];
  fences: FencePost[] = [];
  drops: WoodDrop[] = [];
  enemies: Enemy[] = [];
  penguins: Penguin[] = [];
  shockwaves: Shockwave[] = [];
  projectiles: Projectile[] = [];
  particles: Particle3D[] = [];
  pops: PopText[] = [];
  private penguinSpawnCd = 180;
  /** Gameplay clock: stops during hitstop and on skipped slow-motion ticks, so rig poses and debris freeze with the action. */
  animT = 0;
  /** Bumped each time the world is (re)built: the title world and each run's world differ, so render caches key on it. */
  worldVersion = 0;
  /** Set dressing (graves, wells, tufts…), placed with the world. */
  decor: DecorProp[] = [];
  decorBlockers: DecorProp[] = [];
  /** Kills since the renderer last drained them (capped). */
  deaths: FoeDeath[] = [];
  /** Spitter globs in flight. */
  foeShots: FoeShot[] = [];
  /** Hitstop: gameplay holds for this many ticks after a kill (0 under Calm). */
  hitstop = 0;
  /** Slow motion after the last foe of a night falls: every other tick runs. */
  slowmo = 0;
  /** Scorched-earth decals (arcane kills), fading over ~a day. Render-only TTL. */
  scorches: ScorchDecal[] = [];
  private bossSpawnedTonight = false;
  /** The night's last raider has fallen: the "cleared" sting has played. */
  private waveClearedTonight = false;

  private terrainSalt = 3;
  private terrainOffX = 900;
  private terrainOffY = 900;
  private terrainRelief = 38;
  private campHills: { x: number; y: number; radius: number; height: number }[] = [];
  riverSide: 1 | -1 = 1;
  private riverBaseY = 165;
  private riverSlope = 0;
  private riverPhase1 = 0;
  private riverPhase2 = 0;
  private riverAmp1 = 46;
  private riverAmp2 = 20;
  biomeQuadrants: Record<"cavern" | "crags" | "ruins" | "hollow", "NW" | "NE" | "SW" | "SE"> = {
    cavern: "NW",
    crags: "NE",
    ruins: "SW",
    hollow: "SE",
  };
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
  /** What ended the run: orbit the fallen hero or the dead fire on the game-over shot. */
  overFocus: "hero" | "fire" = "hero";
  /** Sim tick when the run ended (orbit phase starts here so the camera never snaps). */
  overAt = 0;

  private keys = new Set<string>();
  private dismissingTrade = false;
  dragOrigin: { x: number; y: number } | null = null;
  dragCurrent: { x: number; y: number } | null = null;
  private dragMoved = false;
  moveTarget: { x: number; y: number } | null = null;
  /** Tread routes in the cavern: toward the tapped point, and from every tile toward the hero. */
  private readonly heroFlow = new CaveFlow();
  private readonly foeFlow = new CaveFlow();
  /** Crawlers scale cliffs, so they route over every height. */
  private readonly climbFlow = new CaveFlow(Infinity);
  private heroFlowStamp = "";
  private foeFlowStamp = "";
  private foeFlowTick = -Infinity;
  private climbFlowStamp = "";
  private climbFlowTick = -Infinity;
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
      x * this.riverSlope +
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
      const { halfW, halfLen } = bridgeBounds(b);
      if (Math.abs(lx) <= halfW && Math.abs(ly) <= halfLen) {
        const u = clamp(ly / b.halfLen, -1, 1);
        const arch = Math.max(0, 1 - u * u) * b.archH;
        return { onBridge: true, z: 2.5 + arch, bridge: b };
      }
    }
    return { onBridge: false, z: 0 };
  }

  /** True if (x, y) is in the water channel and NOT on a bridge. */
  isWater(x: number, y: number): boolean {
    if (this.cave) return false;
    const ry = this.riverCenterY(x);
    const hw = this.riverHalfWidth(x);
    if (Math.abs(y - ry) > hw) return false;
    return !this.bridgeDeckAt(x, y).onBridge;
  }

  /** A swept step hits either rail even when both endpoints sit outside the deck. */
  crossesBridgeRail(px: number, py: number, nx: number, ny: number): boolean {
    return !this.cave && this.bridges.some(b => bridgeRailHit(b, px, py, nx, ny));
  }

  /** A held drag into a bank-side rail can slide around the open end. */
  private slideAroundBridgeMouth(x: number, y: number, dx: number, dy: number): { x: number; y: number } | null {
    if (this.cave) return null;
    const stride = Math.hypot(dx, dy);
    for (const bridge of this.bridges) {
      const c = Math.cos(bridge.yaw), s = Math.sin(bridge.yaw);
      const lx = (x - bridge.x) * c + (y - bridge.y) * s;
      const ly = (y - bridge.y) * c - (x - bridge.x) * s;
      const { halfW, railLen } = bridgeBounds(bridge);
      if (Math.abs(lx) <= halfW || Math.abs(lx) > halfW + 8 ||
          Math.abs(ly) < railLen - 16 || Math.abs(ly) > railLen + 3) continue;
      const towardDeck = (dx * c + dy * s) * -Math.sign(lx);
      if (towardDeck <= stride * 0.2) continue;

      // Clear the last rail post first, then slide inward along the dry mouth.
      const endY = Math.sign(ly) * (railLen + 1.25);
      const along = Math.abs(ly) < Math.abs(endY);
      const sx = along ? lx : lx - Math.sign(lx) * towardDeck;
      const sy = along ? ly + clamp(endY - ly, -stride, stride) : ly;
      const nx = bridge.x + sx * c - sy * s;
      const ny = bridge.y + sx * s + sy * c;
      if (this.canWalkTo(nx, ny) && !bridgeRailHit(bridge, x, y, nx, ny)) return { x: nx, y: ny };
    }
    return null;
  }

  /** Nearest point to (x,y) within r that isn't blocked (spiral search); null if none. */
  private nearestOpen(x: number, y: number, r: number, blocked: (x: number, y: number) => boolean): { x: number; y: number } | null {
    if (!blocked(x, y)) return { x, y };
    for (let rad = 4; rad <= r; rad += 4) {
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const cx = x + Math.cos(a) * rad, cy = y + Math.sin(a) * rad;
        if (!blocked(cx, cy)) return { x: cx, y: cy };
      }
    }
    return null;
  }

  /** Route a ground mover through the bridge mouths before it turns toward its target. */
  private bridgeWaypoint(px: number, py: number, tx: number, ty: number, enemy: boolean): { x: number; y: number } | null {
    if (this.cave) return null;
    const sourceSide = Math.sign(py - this.riverCenterY(px));
    const targetSide = Math.sign(ty - this.riverCenterY(tx));
    const sourceDeck = this.bridgeDeckAt(px, py).bridge;
    const targetDeck = this.bridgeDeckAt(tx, ty).bridge;
    if (sourceDeck && sourceDeck === targetDeck) return null;

    const crossing = sourceSide !== targetSide;
    const railBridge = crossing || sourceDeck || targetDeck ? undefined
      : this.bridges.find(b => bridgeRailHit(b, px, py, tx, ty));
    if (!crossing && !sourceDeck && !targetDeck && !railBridge) return null;

    let bridge = sourceDeck ?? targetDeck ?? railBridge;
    if (!bridge) {
      let best = Infinity;
      for (const b of this.bridges) {
        const distance = Math.hypot(px - b.x, py - b.y) + Math.hypot(tx - b.x, ty - b.y);
        if (distance < best) {
          bridge = b;
          best = distance;
        }
      }
    }
    if (!bridge) return null;

    const { halfW, halfLen } = bridgeBounds(bridge);
    const c = Math.cos(bridge.yaw), s = Math.sin(bridge.yaw);
    const lx = (px - bridge.x) * c + (py - bridge.y) * s;
    const ly = (py - bridge.y) * c - (px - bridge.x) * s;
    const side = Math.sign(ly) || sourceSide || 1;
    const exitSide = Math.sign((ty - bridge.y) * c - (tx - bridge.x) * s) || targetSide || -side;
    const mouth = halfLen + 9;
    if (railBridge && Math.abs(ly) >= mouth - 2) return null;

    const align = !sourceDeck && Math.abs(lx) > halfW - 3;
    if (!align && targetDeck) return null;
    const bank = align || railBridge ? side : exitSide;
    const wx = bridge.x - s * mouth * bank;
    const wy = bridge.y + c * mouth * bank;
    const blocked = (x: number, y: number) => {
      // Keep a blocked-mouth adjustment on the same bank and clear of rails.
      const localX = (x - bridge.x) * c + (y - bridge.y) * s;
      const localY = (y - bridge.y) * c - (x - bridge.x) * s;
      return Math.abs(localX) > halfW - 3 || localY * bank < halfLen + 3 ||
        (enemy ? this.isEnemyBlocked(x, y) : !this.canWalkTo(x, y));
    };
    const point = this.nearestOpen(wx, wy, 24, blocked);
    return point && Math.hypot(px - point.x, py - point.y) > 2 ? point : null;
  }

  routeMoveTarget(px: number, py: number, tx: number, ty: number): { x: number; y: number } {
    return this.bridgeWaypoint(px, py, tx, ty, false) ?? { x: tx, y: ty };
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
    const n = fbm((x + this.terrainOffX) * 0.0045, (y + this.terrainOffY) * 0.0045, this.terrainSalt);
    let h = (2.5 + Math.max(0, n - 0.42) * this.terrainRelief) * clearingFlat;

    if (r < 410) {
      const bankBlend = clamp((rd - hw - 12) / 50, 0, 1);
      for (const hill of this.campHills) {
        const dx = x - hill.x, dy = y - hill.y;
        const slope = Math.max(0, 1 - (dx * dx + dy * dy) / (hill.radius * hill.radius));
        h += hill.height * slope * slope * bankBlend * clearingFlat;
      }
    }

    const zc = this.zoneCenters;
    const dCav = Math.hypot(x - zc.cavern.x, y - zc.cavern.y);
    if (dCav < 130 * WS) {
      if (dCav < 70 * WS) h = 1.5;
      else if (dCav < 105 * WS && (y - zc.cavern.y) * Math.sign(zc.cavern.y || 1) > 0) {
        h += 16 * (1 - Math.abs(dCav - 88 * WS) / (20 * WS));
      }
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

    // Organic perimeter mountain ridge framing the valley edges without choking the river gorge
    const edgeWave =
      (Math.sin((x + y) * 0.0085 + this.terrainSalt) + Math.cos((x - y) * 0.0115 + this.terrainSalt * 0.7)) * 28;
    const edge = Math.max(Math.abs(x), Math.abs(y)) + edgeWave;
    if (edge > 820) {
      const u = clamp((edge - 820) / 180, 0, 1);
      const riverAtten = clamp((rd - hw) / 48, 0, 1);
      h += u * u * (3 - 2 * u) * 18 * riverAtten;
      // Beyond the playable rim, keep climbing into alpine peaks that frame the horizon seamlessly
      if (edge > 980) {
        const outU = clamp((edge - 980) / 280, 0, 1);
        const peak = 0.55 + 0.45 * Math.sin(x * 0.013 + y * 0.011 + this.terrainSalt);
        h += outU * outU * (3 - 2 * outU) * (34 + peak * 28) * riverAtten;
      }
    }

    return h;
  }

  /**
   * The base level of the cavern floor under (x, y): its chamber's, or the
   * stair tread's. `z` is the walker's height, which picks a bridge deck over
   * the passage beneath it.
   */
  caveBaseAt(x: number, y: number, z?: number): number {
    const room = this.caveRoom;
    return room ? caveSurfaceAt(room.floor, room.decks, caveTileKey(x, y), z)?.base ?? 0 : 0;
  }

  /** Walkable surface Z (bridge deck or ground). In the cavern, `z` picks the deck or the floor under it. */
  surfaceZ(x: number, y: number, z?: number): number {
    const room = this.caveRoom;
    if (room) return caveSurfaceAt(room.floor, room.decks, caveTileKey(x, y), z)?.z ?? 0;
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
    this.penguins = [];
    this.penguinSpawnCd = 180;
    this.cozyMode = false;
    this.cozyPenguinId = null;
    this.npcUnlock = null;
    this.npcTrade = null;
    this.babbles = [];
    this.cozySavedHero = null;
    this.shockwaves = [];
    this.projectiles = [];
    this.particles = [];
    this.pops = [];
    this.scorches = [];
    this.edgeEvent = null;
    this.rimNomad = null;
    this.bossSpawnedTonight = false;

    // Seeded terrain parameters (deterministic without perturbing tree/camp rand stream)
    this.terrainSalt = (((this.seed ^ 0x5bd1e995) >>> 0) % 4096) + 3;
    this.terrainOffX = 900 + ((this.seed >>> 4) % 900);
    this.terrainOffY = 900 + ((this.seed >>> 13) % 900);
    this.terrainRelief = 32 + ((this.seed >>> 20) % 15);
    const hillAngle = this.terrainSalt * 2.39996;
    this.campHills = [
      { angle: hillAngle, reach: 153, radius: 100, height: 20 },
      { angle: hillAngle + 2.35, reach: 226, radius: 152, height: 32 },
      { angle: hillAngle + 4.4, reach: 171, radius: 112, height: 23 },
    ].map(({ angle, reach, radius, height }) => ({
      x: Math.cos(angle) * reach, y: Math.sin(angle) * reach, radius, height,
    }));

    // Seeded river geometry per workspace (north or south of camp, gently slanted + winding)
    this.riverSide = this.rand() < 0.5 ? 1 : -1;
    this.riverBaseY = this.riverSide * Math.round((162 + this.rand() * 26) * WS);
    this.riverSlope = (this.rand() - 0.5) * 0.14;
    this.riverPhase1 = (this.rand() - 0.5) * 2.2;
    this.riverPhase2 = (this.rand() - 0.5) * 2.2;
    this.riverAmp1 = (30 + this.rand() * 18) * WS;
    this.riverAmp2 = (12 + this.rand() * 10) * WS;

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

    // 2. Permuted Biome Quadrant Camps + Wanderer NPCs carrying workspace note lore
    const j = (mag: number) => Math.round((this.rand() * 2 - 1) * mag);
    type BiomeKey = "cavern" | "crags" | "ruins" | "hollow";
    type QuadSlot = { x: number; y: number; quad: "NW" | "NE" | "SW" | "SE"; side: "farW" | "farE" | "nearW" | "nearE" };
    const farSideY = (cx: number, baseMag: number) => {
      const rcy = this.riverCenterY(cx);
      const hw = this.riverHalfWidth(cx);
      return this.riverSide > 0
        ? Math.max(Math.round((baseMag + j(18)) * WS), Math.round(rcy + hw + 92 * WS))
        : Math.min(Math.round((-baseMag + j(18)) * WS), Math.round(rcy - hw - 92 * WS));
    };
    const nearSideY = (cx: number, baseMag: number) => {
      const rcy = this.riverCenterY(cx);
      const hw = this.riverHalfWidth(cx);
      return this.riverSide > 0
        ? Math.min(Math.round((-baseMag + j(20)) * WS), Math.round(rcy - hw - 96 * WS))
        : Math.max(Math.round((baseMag + j(20)) * WS), Math.round(rcy + hw + 96 * WS));
    };
    const farWX = Math.round((-210 + j(24)) * WS);
    const farEX = Math.round((220 + j(24)) * WS);
    const nearWX = Math.round((-215 + j(24)) * WS);
    const nearEX = Math.round((210 + j(24)) * WS);
    const quadSlots: QuadSlot[] = [
      { x: farWX, y: farSideY(farWX, 300), quad: this.riverSide > 0 ? "NW" : "SW", side: "farW" },
      { x: farEX, y: farSideY(farEX, 305), quad: this.riverSide > 0 ? "NE" : "SE", side: "farE" },
      { x: nearWX, y: nearSideY(nearWX, 185), quad: this.riverSide > 0 ? "SW" : "NW", side: "nearW" },
      { x: nearEX, y: nearSideY(nearEX, 180), quad: this.riverSide > 0 ? "SE" : "NE", side: "nearE" },
    ];
    const biomeOrder: BiomeKey[] = ["cavern", "crags", "ruins", "hollow"];
    for (let i = biomeOrder.length - 1; i > 0; i--) {
      const k = Math.floor(this.rand() * (i + 1));
      const tmp = biomeOrder[i];
      biomeOrder[i] = biomeOrder[k];
      biomeOrder[k] = tmp;
    }
    const slotByBiome = {} as Record<BiomeKey, QuadSlot>;
    biomeOrder.forEach((b, i) => {
      const sl = quadSlots[i];
      slotByBiome[b] = sl;
      this.zoneCenters[b] = { x: sl.x, y: sl.y + (b === "cavern" || b === "crags" ? Math.sign(sl.y || 1) * 12 : 0) };
      this.biomeQuadrants[b] = sl.quad;
    });

    const allNotes = this.projects.flatMap((p) => p.notes.map((n) => ({ title: n.title, accent: p.accent, projectId: p.id })));
    const campDefs: {
      id: NpcRole;
      name: string;
      title: string;
      zone: BiomeKey;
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
        fireX: slotByBiome.cavern.x,
        fireY: slotByBiome.cavern.y,
        dx: slotByBiome.cavern.x < 0 ? -16 : 16,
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
        fireX: slotByBiome.crags.x,
        fireY: slotByBiome.crags.y,
        dx: slotByBiome.crags.x < 0 ? -16 : 16,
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
        fireX: slotByBiome.ruins.x,
        fireY: slotByBiome.ruins.y,
        dx: slotByBiome.ruins.x < 0 ? -16 : 16,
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
        fireX: slotByBiome.hollow.x,
        fireY: slotByBiome.hollow.y,
        dx: slotByBiome.hollow.x < 0 ? -16 : 16,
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

    // Dynamic dirt roads linking clearing -> bridges -> far-bank camps, and clearing -> near-bank camps
    const westBridge = this.bridges[0];
    const eastBridge = this.bridges[this.bridges.length - 1];
    const farWSlot = quadSlots[0];
    const farESlot = quadSlots[1];
    const nearWSlot = quadSlots[2];
    const nearESlot = quadSlots[3];
    for (const br of this.bridges) {
      const nearY = br.y - this.riverSide * 62;
      const farY = br.y + this.riverSide * 62;
      this.roads.push([0, 0, br.x, nearY], [br.x, nearY, br.x, farY]);
    }
    this.roads.push(
      [westBridge.x, westBridge.y + this.riverSide * 62, farWSlot.x, farWSlot.y],
      [eastBridge.x, eastBridge.y + this.riverSide * 62, farESlot.x, farESlot.y],
      [0, 0, nearWSlot.x, nearWSlot.y],
      [0, 0, nearESlot.x, nearESlot.y],
    );

    // Split-rail fences lining the camp-to-bridge roads cleanly (outside clearing & river)
    for (const [bx, by] of [[westBridge.x, westBridge.y], [eastBridge.x, eastBridge.y]] as const) {
      const approachY = by - this.riverSide * 55;
      const len = Math.hypot(bx, approachY) || 1;
      const ux = bx / len, uy = approachY / len;
      const px = -uy * 24, py = ux * 24;
      for (const u of [0.42, 0.68]) {
        const ax = Math.round(bx * u + px), ay = Math.round(approachY * u + py);
        const fx = Math.round(ax + ux * 22), fy = Math.round(ay + uy * 22);
        if (!this.isWater(ax, ay) && !this.isWater(fx, fy)) {
          this.fences.push({ ax, ay, bx: fx, by: fy });
        }
      }
    }

    // 3. Landmark formations framing the central clearing flanks (clear of road approaches so enemies never jam)
    for (const [cx, baseY, sc, yaw] of [
      [-78, 66, 0.85, 0.2],
      [82, 62, 0.9, 1.1],
      [74, -56, 0.8, 2.4],
    ] as const) {
      const cy = baseY * this.riverSide;
      if (!this.isWater(cx, cy) && !this.isDirtPath(cx, cy)) {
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
    const wayY = 76 * this.riverSide;
    if (!this.isWater(4, wayY)) {
      this.rocks.push({
        x: 4,
        y: wayY,
        z: this.groundHeight(4, wayY),
        kind: "runestone",
        variant: 0,
        scale: 1.0,
        yaw: 0.12,
      });
    }

    // Gloomstone Cavern arch & crystals
    const zc = this.zoneCenters;
    const archDy = Math.sign(zc.cavern.y || 1) * 32 * WS;
    const archY = this.isWater(zc.cavern.x, zc.cavern.y + archDy) ? zc.cavern.y - archDy : zc.cavern.y + archDy;
    this.rocks.push({
      x: zc.cavern.x,
      y: archY,
      z: this.groundHeight(zc.cavern.x, archY),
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

    // Ancient Stone Ruins courtyard remnants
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
      let nearBiome: BiomeKey = "cavern";
      let bestBD = Infinity;
      for (const bk of biomeOrder) {
        const d = Math.hypot(x - zc[bk].x, y - zc[bk].y);
        if (d < bestBD) { bestBD = d; nearBiome = bk; }
      }
      const kind =
        nearBiome === "cavern"
          ? outPlaced % 2 ? "rock" : "crystal"
          : nearBiome === "crags"
            ? outPlaced % 2 ? "rock" : "crag"
            : nearBiome === "ruins"
              ? outPlaced % 2 ? "rock" : "ruin"
              : outPlaced % 2 ? "crag" : "crystal";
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
    // hashes seeded by this workspace's `seed`, not the world RNG.
    this.decor = placeDecor(this, WORLD_R);
    this.decorBlockers = this.decor.filter((d) => decorRadius(d) > 0);
    this.caveEntrances = [];
    this.placeCaveEntrances();
    // Place the nomadic zero-upkeep rim peddler in a deep outer quadrant.
    this.relocateRimNomad();
  }

  /** Class card rectangles on the title screen (bottom-docked so the death/action stays visible mid-screen). */
  classCardRects(): { id: HeroClass; x: number; y: number; w: number; h: number }[] {
    const f = hudFrame(this.hud, this.W, this.H);
    const availW = f.content.rx - f.content.lx - 12;
    const gap = 6;
    const cardW = Math.min(68, Math.floor((availW - gap * 2) / 3));
    const totalW = cardW * 3 + gap * 2;
    const x0 = Math.round(f.content.cx - totalW / 2);
    // Dock above the start button: button sits at bottom.y-28 (h 20),
    // cards sit 6px above it so the middle of the screen stays clear.
    const y0 = Math.round(f.bottom.y - 28 - 6 - 74);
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
    const y = f.bottom.y - 28;
    return { x: Math.round(f.content.cx - w / 2), y, w, h: 20 };
  }

  /** Retry button on the game-over panel (bottom-docked with the panel). */
  retryButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    const w = Math.min(132, f.content.rx - f.content.lx - 24);
    const h = 18;
    // Panel is h=80 docked at bottom.y-h-14; button sits 10px above panel bottom.
    const y = f.bottom.y - 14 - 10 - h;
    return { x: Math.round(f.content.cx - w / 2), y, w, h };
  }

  /** Bottom-left MAP button (pauses the clock while viewing the forest map). */
  mapButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    return { x: f.bottom.lx, y: f.bottom.y - 17, w: 32, h: 17 };
  }

  /** HERO character sheet button above MAP (pauses the clock while open). */
  sheetButtonRect(): { x: number; y: number; w: number; h: number } {
    const mb = this.mapButtonRect();
    return { ...mb, y: mb.y - mb.h - 2 };
  }

  /** On-screen action dome for touch/HUD (Attack/Chop). */
  private isActionButtonHit(x: number, y: number): boolean {
    const button = this.actionButtonRect();
    return x >= button.x - 6 && x <= button.x + button.w + 6 &&
      y >= button.y - 6 && y <= button.y + button.h + 6;
  }

  /** Claim an action touch independently of the finger driving the drag. */
  pressActionButton(x: number, y: number): boolean {
    if (this.state !== "play" || this.showMap || this.showSheet || this.npcUnlock ||
      this.npcTrade || this.cozyMode || this.caveChestOpen || !this.isActionButtonHit(x, y)) return false;
    this.performAction();
    // The button owns this touch even if the attack is still on cooldown.
    return true;
  }

  actionButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    return { x: f.bottom.rx - 40, y: f.bottom.y - 38, w: 38, h: 36 };
  }

  /** Center-bottom prompt button for feeding your fire, trading with an NPC, claiming an event, or planting a torch. */
  feedButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    const ab = this.actionButtonRect();
    const mb = this.mapButtonRect();
    // Leave room for the prompt's 6 px hit padding and the action button's padding.
    const left = mb.x + mb.w + 6;
    const right = ab.x - 12;
    const w = Math.min(154, Math.max(0, right - left));
    const x = Math.max(left, Math.min(Math.round(f.content.cx - w / 2 - 16), right - w));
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
    this.events.push(p === "night" ? "sting-night" : p === "dusk" ? "sting-dusk" : "sting-dawn");
  }

  /** Cycle day -> dusk -> night for inspection. */
  cyclePhase(): void {
    this.setPhase(this.phase === "day" ? "dusk" : this.phase === "dusk" ? "night" : "day");
  }

  get heroLevel(): number {
    return Math.min(6, 1 + Math.floor((this.nightsSurvived + 1) / 2));
  }

  get ownedEquipment(): EquipmentId[] {
    const weapons: WeaponId[] = this.hasForgedWeapon ? ["standard", "forge"] : ["standard"];
    const armor: ArmorId[] = this.nightsSurvived >= 1 ? ["clothes", "trailcoat", "hearthplate"] : ["clothes"];
    return [...weapons, ...armor];
  }

  equipItem(item: EquipmentId): boolean {
    if (this.state !== "play" || !this.ownedEquipment.includes(item) || item === this.weapon || item === this.armor) return false;
    if (item === "standard" || item === "forge") this.weapon = item;
    else this.armor = item;
    this.events.push("select");
    return true;
  }

  sheetLayout() {
    const f = hudFrame(this.hud, this.W, this.H);
    const w = Math.max(1, Math.min(220, f.content.rx - f.content.lx - 6));
    const h = Math.min(244, this.H - this.hud.top - this.hud.bottom - 24);
    const x = Math.round(f.content.cx - w / 2);
    const y = this.hud.top + Math.round((this.H - this.hud.top - this.hud.bottom - h) / 2);
    const panel = { x, y, w, h };
    const items = this.ownedEquipment.map((id, idx) => ({
      id, x: x + 8, y: y + 33 + idx * 23, w: w - 16, h: 21,
    }));
    return {
      panel, items,
      hero: { x: x + 8, y: y + 8, w: 48, h: 17 },
      equipment: { x: x + 60, y: y + 8, w: 60, h: 17 },
      close: { x: x + w - 43, y: y + 8, w: 35, h: 17 },
      equip: { x: x + 8, y: y + h - 31, w: w - 16, h: 20 },
    };
  }

  private toggleSheet(): void {
    this.showSheet = !this.showSheet;
    if (this.showSheet) {
      this.showMap = false;
      this.keys.clear();
      this.moveTarget = null;
      this.cancel();
    }
    this.events.push("panel");
  }

  private onSheetDown(x: number, y: number): void {
    const layout = this.sheetLayout();
    if (inRect(layout.close, x, y) || !inRect(layout.panel, x, y)) {
      this.toggleSheet();
    } else if (inRect(layout.hero, x, y)) {
      this.sheetTab = "hero";
    } else if (inRect(layout.equipment, x, y)) {
      this.sheetTab = "equipment";
    } else if (this.sheetTab === "equipment") {
      const item = layout.items.find(rect => inRect(rect, x, y));
      if (item) this.selectedItem = item.id;
      else if (inRect(layout.equip, x, y)) this.equipItem(this.selectedItem);
    }
  }

  get heroAttackRange(): number {
    return (HERO_SPECS[this.heroClass].range + WEAPONS[this.heroClass][this.weapon].cleave) * (this.caveReward?.reach ?? 1);
  }

  private unlockForgedWeapon(): boolean {
    if (this.hasForgedWeapon) return false;
    this.hasForgedWeapon = true;
    this.selectedItem = "forge";
    return true;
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
    this.hero.maxHp = baseHp + (this.heroLevel - 1) * 10 + this.upgrades.boots * 25 + this.boons.waystone * 10 + (this.caveReward?.health ?? 0);
    if (this.hero.maxHp > prevMaxHp) {
      this.hero.hp = Math.min(this.hero.maxHp, this.hero.hp + (this.hero.maxHp - prevMaxHp));
    } else {
      this.hero.hp = Math.min(this.hero.hp, this.hero.maxHp);
    }
    this.hero.maxWood = BASE_MAX_WOOD + this.upgrades.boots * 4 + this.boons.waystone * 2;
    this.fire.maxFuel = FIRE_MAX + this.upgrades.hearth * 25 + this.boons.heartwood * 15;
    this.fire.fuel = Math.min(this.fire.fuel, this.fire.maxFuel);
  }

  /** Current scaled attack damage (single source of truth for combat and HUD/sheet). */
  get heroAttackDamage(): number {
    return this.attackDamageFor(this.weapon);
  }

  attackDamageFor(weapon: WeaponId): number {
    const spec = HERO_SPECS[this.heroClass];
    const growth = 1 + (this.heroLevel - 1) * 0.06 + this.upgrades.power * 0.22 + this.boons.meteor * 0.12;
    return Math.round(spec.damage * growth * WEAPONS[this.heroClass][weapon].damage * (this.caveReward?.power ?? 1));
  }

  /** Current scaled tree-chop damage (single source of truth for chopping and HUD/sheet). */
  get heroChopDamage(): number {
    const spec = HERO_SPECS[this.heroClass];
    return Math.round(14 * spec.chopPower * (1 + this.upgrades.power * 0.28 + this.boons.meteor * 0.12));
  }

  /** Current movement speed multiplier before dirt-path bonus. */
  get heroSpeedMult(): number {
    return this.speedFor(this.armor);
  }

  speedFor(armor: ArmorId): number {
    return (1 + this.upgrades.boots * 0.18 + this.boons.waystone * 0.1) * ARMOR[armor].speed * (this.caveReward?.speed ?? 1);
  }

  get hearthWard(): number {
    return this.nightsSurvived >= SURVIVE_NIGHTS ? 0.20 : 0;
  }

  private damageToFire(damage: number): number {
    return Math.max(1, Math.round(damage * (1 - this.hearthWard)));
  }

  private damageToHero(damage: number, classMultiplier: number): number {
    return Math.max(1, Math.round(damage * classMultiplier * (1 - ARMOR[this.armor].guard) * (this.caveReward?.guard ?? 1)));
  }

  private pushDrop(d: WoodDrop): void {
    if (this.drops.length >= MAX_WOOD_DROPS) this.drops.shift();
    this.drops.push(d);
  }

  /** Start a new run with the chosen hero class. */
  startGame(cls: HeroClass = this.heroClass): void {
    this.restoreSurface?.();
    this.restoreSurface = null;
    this.cave = null;
    this.caveEntrance = null;
    this.caveEntrances = [];
    this.caveReward = null;
    this.caveAttempted = false;
    this.caveRun++;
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
    this.campTopUps = 0;
    this.furthestDist = 0;
    this.currentZone = "clearing";
    this.weather = "clear";
    this.snowCover = 0;
    this.showMap = false;
    this.showSheet = false;
    this.sheetTab = "hero";
    this.selectedItem = "standard";
    this.weapon = "standard";
    this.armor = "clothes";
    this.hasForgedWeapon = false;
    this.cozyMode = false;
    this.cozyPenguinId = null;
    this.npcUnlock = null;
    this.npcTrade = null;
    this.babbles = [];
    this.cozySavedHero = null;
    this.taskCursor = 0;
    this.spawnTimer = 0;
    this.waveBudget = 0;
    this.upgrades = { power: 0, boots: 0, hearth: 0, wisp: 0 };
    this.boons = { meteor: 0, waystone: 0, heartwood: 0, lantern: 0 };
    this.wispCd = 0;
    this.edgeEvent = null;
    this.edgeEventsClaimed = 0;
    this.lastEdgeKind = null;
    this.prevNomadQuad = -1;

    this.buildWorld();
    this.discoverCave(false);

    const maxHp = cls === "melee" ? 120 : 100;
    this.soundCues.length = 0;
    this.nextEnemyCall = 0;
    this.impactProbe = undefined;
    this.impactEcho = undefined;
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
      forgedSwing: false,
      hurtTimer: 0,
      knockdownTimer: 0,
      knockVx: 0,
      knockVy: 0,
      knockGrace: 0,
    };

    this.fire = {
      x: 0,
      y: 0,
      lit: true,
      fuel: FIRE_START,
      maxFuel: FIRE_MAX,
      level: 2,
      stoked: 15,
      hurtTimer: 0,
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
    return this.state === "play" && this.hero.wood > 0 && this.heroFireDist <= FIRE_FEED_RANGE;
  }

  readonly soundCues: LittleFireCue[] = [];
  /** Sound's own randomness, so the soundscape never shifts the seeded gameplay. */
  private soundRand = mulberry32(0x50da);
  private nextAmbientCallAt = 240;
  /** Who is babbling right now (one line per speaker), and what is left to say. */
  private babbles: { who: object; voice: VoiceName; at: { x: number; y: number }; plan: BabbleStep[]; next: number }[] = [];
  private nextEnemyCall = 0;
  private lastGateSound = -1;
  private chestSoundPlayed = false;

  private soundAt(event: LittleFireCue["event"], source: { x: number; y: number; z?: number }): void {
    const { x, y } = source;
    const distance = Math.hypot(x - this.hero.x, y - this.hero.y);
    if (distance >= 240 || this.soundCues.length >= 48) return;
    const blocked = this.soundObstructed(x, y);
    const warning = event.startsWith("foe-") && event.endsWith("-tell");
    const foe = event.startsWith("foe-");
    const falloff = 1 - distance / (foe ? 340 : 280);
    const gain = warning ? Math.max(0.44, falloff * (blocked ? 0.64 : 1))
      : falloff * (blocked ? 0.45 : 1);
    // Air takes the top end off far sounds; rock in the way takes more.
    const muffle = clamp(distance / 240 * 0.45 + (blocked ? 0.5 : 0), 0, 1);
    this.soundCues.push({ event, x, y, gain, pan: this.soundPan(x, y), muffle });
    if (isReflectiveImpact(event) && (arcadeFx().acoustics || arcadeFx().debug3d === "acoustics")) {
      this.impactProbe = {
        source: [x, y, (source.z ?? this.surfaceZ(x, y)) + 3],
        listener: [this.hero.x, this.hero.y, this.hero.z + 11],
        unitsPerMeter: 10,
        space: this.cave ?? this.hero,
        impact: { event, gain, at: Date.now() },
      };
    }
  }

  private soundPan(x: number, y: number): number {
    const dx = x - this.hero.x, dy = y - this.hero.y;
    return clamp(dx / Math.max(22, Math.hypot(dx, dy)), -0.85, 0.85);
  }

  private soundObstructed(x: number, y: number): boolean {
    const { x: fromX, y: fromY } = this.hero;
    const dx = x - fromX, dy = y - fromY;
    const cave = this.cave;
    if (cave) {
      const gateY = this.cavePathOpen ? Infinity : cave.regions[cave.index].gateY - CAVE_TILE;
      const steps = Math.ceil(Math.hypot(dx, dy) / (CAVE_TILE / 3));
      for (let i = 1; i < steps; i++) {
        const sy = fromY + dy * i / steps;
        if (sy >= gateY || !cave.world.floor.has(caveTileKey(fromX + dx * i / steps, sy))) return true;
      }
      return false;
    }
    const distance2 = dx * dx + dy * dy;
    if (distance2 < 256) return false;
    return this.rocks.some(rock => {
      if (rock.kind !== "crag" && rock.kind !== "ruin" && rock.kind !== "rock") return false;
      const t = ((rock.x - fromX) * dx + (rock.y - fromY) * dy) / distance2;
      if (t <= 0.1 || t >= 0.9) return false;
      const radius = (rock.kind === "crag" ? 14 : 9) * rock.scale;
      return Math.hypot(rock.x - fromX - dx * t, rock.y - fromY - dy * t) < radius;
    });
  }

  impactProbe?: AcousticProbe;
  impactEcho?: AcousticEcho;

  acousticSample?: { probe: AcousticProbe; reflection: AcousticReflection; at: number };

  get weaponReflection(): AcousticReflection | undefined {
    const sample = this.acousticSample;
    if (this.state !== "play" || !sample || sample.probe.space !== (this.cave ?? this.hero) || Date.now() - sample.at > 350) return undefined;
    const [x, y, z] = sample.probe.listener;
    if (Math.hypot(x - this.hero.x, y - this.hero.y, z - this.hero.z - 11) > 18) return undefined;
    return sample.reflection;
  }

  /**
   * Ambient beds follow nearby fires and water, weather and enemy pressure.
   * Underground, the cave floor and encounter gates soften blocked sources.
   */
  /** The space the hero hears through: reverb on every world effect. */
  get acousticSpace(): AcousticSpace {
    const cave = this.cave;
    if (cave) return cave.index === cave.regions.length - 1 ? "chamber" : cave.index >= CRYPT_FROM ? "crypt" : "cave";
    return this.zoneAt(this.hero.x, this.hero.y) === "ruins" ? "ruins" : "open";
  }

  get ambience(): AmbienceLevels {
    return { ...this.ambienceBeds, space: this.acousticSpace };
  }

  /**
   * How much danger is close: foes within reach weighted by how hard they hit,
   * more for a boss, and more when the hero is badly hurt. Drives the tension
   * drone and, past a point, the dread layer over it.
   */
  private get danger(): number {
    let d = 0;
    for (const e of this.enemies) {
      if (e.hp <= 0 || e.dormant || Math.hypot(e.x - this.hero.x, e.y - this.hero.y) >= 170) continue;
      d += e.isBoss ? 3 : e.kind === "titan" ? 3 : e.kind === "brute" ? 1.5 : 1;
    }
    if (d > 0 && this.hero.hp < this.hero.maxHp * 0.3) d += 1.5;
    return d;
  }

  /** Night insects, quiet in rain and gone in snow. */
  private get nightInsects(): number {
    const level = this.phase === "night" ? 0.8 : this.phase === "dusk" ? 0.35 : 0;
    return level * (this.weather === "squall" ? 0.25 : this.weather === "snow" ? 0 : 1);
  }

  private get ambienceBeds(): AmbienceLevels {
    if (this.state !== "play") return { wind: 0.25 };
    if (!this.cave && this.cozyMode) return { fire: 0.92, wind: 0.2, tension: 0, river: 0.22, night: this.nightInsects * 0.7 };
    if (!this.cave && this.npcUnlock) return { fire: 0.8, wind: 0.25, tension: 0, surf: 0 };
    const fire = { level: 0, pan: 0, weight: 0 };
    const surf = { level: 0, pan: 0, weight: 0 };
    const river = { level: 0, pan: 0, weight: 0 };
    const mix = (bed: typeof fire, x: number, y: number, reach: number, gain: number) => {
      const proximity = clamp(1 - Math.hypot(x - this.hero.x, y - this.hero.y) / reach, 0, 1);
      if (proximity <= 0) return;
      const level = proximity * gain * (this.soundObstructed(x, y) ? 0.22 : 1);
      bed.level = Math.max(bed.level, level);
      bed.pan += this.soundPan(x, y) * level;
      bed.weight += level;
    };
    const pan = (bed: typeof fire) => bed.weight ? bed.pan / bed.weight : 0;
    const danger = this.danger;
    const dread = clamp((danger - 2) * 0.18, 0, 0.85);
    const cave = this.cave;
    if (cave) {
      if (cave.style.prop === "brazier") {
        for (const brazier of nearbyCaveScenery(cave.scenery.decor, this.hero.y, 85)) mix(fire, brazier.x, brazier.y, 85, 0.5);
      }
      for (const spring of cave.springs) mix(surf, spring.x, spring.y, 95, 0.25);
      for (const fall of cave.falls) mix(surf, fall.x, fall.y, 150, 0.8);
      const space = this.acousticSpace;
      const boss = space === "chamber" && this.enemies.some(e => e.isBoss && e.hp > 0);
      return {
        cave: space === "cave" ? 0.72 : 0.3,
        crypt: space === "cave" ? 0 : 0.75,
        boss: boss ? 0.85 : 0,
        tension: clamp(danger * 0.14, 0, 0.7),
        dread: boss ? Math.max(dread, 0.45) : dread,
        fire: fire.level, firePan: pan(fire), surf: surf.level, surfPan: pan(surf),
      };
    }
    if (this.fire.lit) mix(fire, this.fire.x, this.fire.y, 170, 0.35 + 0.65 * clamp(this.fire.fuel / this.fire.maxFuel, 0, 1));
    for (const npc of this.npcs) {
      const warmth = npc.level > 0 ? 0.45 + 0.35 * clamp(npc.stackFuel / npc.stackMax, 0, 1) : 0.45;
      mix(fire, npc.fireX, npc.fireY, 125, warmth);
    }
    if (this.rimNomad) mix(fire, this.rimNomad.fireX, this.rimNomad.fireY, 115, 0.6);
    for (const torch of this.torches) mix(fire, torch.x, torch.y, 85, 0.42);
    for (const x of [this.hero.x - 36, this.hero.x, this.hero.x + 36]) mix(river, x, this.riverCenterY(x), 95, 0.65);
    const wind = this.weather === "squall" ? 0.9 : this.weather === "breeze" ? 0.55 : this.weather === "snow" ? 0.45 : 0.25;
    // At night the drone sits low on its own and climbs with each foe near; it falls back once they're gone.
    const tension = this.phase === "night" ? clamp(0.22 + danger * 0.14, 0, 1) : this.phase === "dusk" ? 0.12 : clamp(danger * 0.1, 0, 0.5);
    return {
      fire: fire.level, firePan: pan(fire), wind, tension, dread,
      river: river.level, riverPan: pan(river),
      rain: this.weather === "squall" ? 0.85 : 0,
      night: this.nightInsects,
    };
  }

  /** Radius around the main campfire where hearth heat melts snow (scales with fuel). */
  get fireMeltRadius(): number {
    if (!this.fire.lit || this.fire.fuel <= 0) return 0;
    return 32 + clamp(this.fire.fuel / FIRE_MAX, 0.15, 1.35) * 46;
  }

  /** Local ground snow depth (`0..1`) at `(x, y)` after accounting for warm melt rings around fires and torches. */
  snowDepthAt(x: number, y: number): number {
    if (this.snowCover <= 0.01) return 0;
    let melt = 0;
    const mainR = this.fireMeltRadius;
    if (mainR > 0) {
      const d = Math.hypot(x - this.fire.x, y - this.fire.y);
      if (d < mainR) melt = Math.max(melt, clamp((mainR - d) / (mainR * 0.45), 0, 1));
    }
    for (const n of this.npcs) {
      const nr = n.level > 0 && n.stackFuel < 32 ? 34 : 46;
      const d = Math.hypot(x - n.fireX, y - n.fireY);
      if (d < nr) melt = Math.max(melt, clamp((nr - d) / (nr * 0.45), 0, 1));
    }
    if (this.rimNomad) {
      const d = Math.hypot(x - this.rimNomad.fireX, y - this.rimNomad.fireY);
      if (d < 42) melt = Math.max(melt, clamp((42 - d) / 19, 0, 1));
    }
    for (const tc of this.torches) {
      const d = Math.hypot(x - tc.x, y - tc.y);
      if (d < 28) melt = Math.max(melt, clamp((28 - d) / 13, 0, 1));
    }
    return clamp(this.snowCover * (1 - melt), 0, 1);
  }

  /** Friendly penguin warming up near the campfire within reach of the hero. */
  get nearbyCozyPenguin(): Penguin | null {
    if (this.state !== "play" || !this.fire.lit || this.cozyMode) return null;
    let best: Penguin | null = null;
    let bestD = 44;
    for (const p of this.penguins) {
      if (Math.hypot(p.x - this.fire.x, p.y - this.fire.y) > 64) continue;
      const d = Math.hypot(p.x - this.hero.x, p.y - this.hero.y);
      if (d <= bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  /** Zoom into a calm, ambient fireside break beside the campfire and a penguin (pauses combat & clock). */
  enterCozyMode(p: Penguin): boolean {
    if (this.state !== "play" || !this.fire.lit || this.npcUnlock || this.npcTrade) return false;
    if (Math.hypot(p.x - this.fire.x, p.y - this.fire.y) > 68) return false;
    this.cozyMode = true;
    this.cozyPenguinId = p.id;
    this.soundAt("penguin-noot", p);
    this.showMap = false;
    this.showSheet = false;
    this.keys.clear();
    this.moveTarget = null;
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.dragMoved = false;

    this.cozySavedHero = { x: this.hero.x, y: this.hero.y, z: this.hero.z, yaw: this.hero.yaw };

    // Settle the penguin right at the hearth facing the flames
    const pDist = Math.hypot(p.x - this.fire.x, p.y - this.fire.y);
    if (pDist > 34 || pDist < 20) {
      const pa = Math.atan2(p.y - this.fire.y, p.x - this.fire.x);
      p.x = this.fire.x + Math.cos(pa) * 26;
      p.y = this.fire.y + Math.sin(pa) * 26;
      p.z = this.surfaceZ(p.x, p.y);
    }
    p.state = "cozy";
    p.yaw = Math.atan2(this.fire.x - p.x, this.fire.y - p.y);
    p.hopTimer = 22;

    // Place hero beside the penguin around the fire pit, facing the flames
    const pAng = Math.atan2(p.y - this.fire.y, p.x - this.fire.x);
    let hx = this.fire.x + Math.cos(pAng + 0.92) * 28;
    let hy = this.fire.y + Math.sin(pAng + 0.92) * 28;
    for (const off of [0.92, -0.92, 1.25, -1.25, 0.68, -0.68]) {
      const cx = this.fire.x + Math.cos(pAng + off) * 28;
      const cy = this.fire.y + Math.sin(pAng + off) * 28;
      if (this.canWalkTo(cx, cy)) {
        hx = cx;
        hy = cy;
        break;
      }
    }
    this.hero.x = hx;
    this.hero.y = hy;
    this.hero.z = this.surfaceZ(hx, hy);
    this.hero.vx = 0;
    this.hero.vy = 0;
    this.hero.swingTimer = 0;
    this.hero.yaw = Math.atan2(this.fire.x - hx, this.fire.y - hy);

    this.events.push("select");
    this.pops.push({ text: "COZY BY THE FIRE", color: "#fff2a0", x: p.x, y: p.y, z: p.z + 20, life: 70 });
    return true;
  }

  /** Leave Cozy Mode and return seamlessly to the active run. */
  exitCozyMode(): boolean {
    if (!this.cozyMode) return false;
    this.cozyMode = false;
    if (this.cozySavedHero) {
      this.hero.x = this.cozySavedHero.x;
      this.hero.y = this.cozySavedHero.y;
      this.hero.z = this.cozySavedHero.z;
      this.hero.yaw = this.cozySavedHero.yaw;
      this.cozySavedHero = null;
    }
    const p = this.penguins.find((q) => q.id === this.cozyPenguinId);
    if (p) p.hopTimer = 14;
    this.cozyPenguinId = null;
    this.events.push("panel");
    return true;
  }

  get canPlaceTorch(): boolean {
    return (
      this.state === "play" &&
      this.hero.wood >= TORCH_COST &&
      this.torches.length < MAX_TORCHES &&
      !this.nearbyNpc &&
      !this.nearbyRimNomad &&
      !this.nearbyEdgeEvent &&
      !this.canFeedFire &&
      this.heroFireDist > 92 &&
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
      ex = 0; ey = -this.riverSide * 440 * WS;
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
    this.events.push("boon");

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

  /** Nomadic outer-rim Peddler within interaction range (54 units of Bram or their lantern fire). */
  get nearbyRimNomad(): RimNomad | null {
    const nm = this.rimNomad;
    if (this.state !== "play" || !nm) return null;
    const d = Math.min(Math.hypot(this.hero.x - nm.x, this.hero.y - nm.y), Math.hypot(this.hero.x - nm.fireX, this.hero.y - nm.fireY));
    return d <= 54 ? nm : null;
  }

  private static readonly RIM_OFFERS: Record<RimOfferKind, { label: string; cost: number; pitch: string }> = {
    "stoke-all": { label: "STOKE ALL CAMPS", cost: 5, pitch: "SPARE A BUNDLE? I'LL BANK EVERY CAMP'S FIRE AT ONCE!" },
    relic: { label: "RARE RIM BOON", cost: 6, pitch: "DEEP-WOOD RELIC FOR 6 WOOD — NO UPKEEP NEEDED." },
    torches: { label: "RIM WARD + HEAL", cost: 4, pitch: "WARD YOUR TORCHES & MEND YOUR WOUNDS IN ONE BARGAIN." },
    "hearth-surge": { label: "HEARTH SURGE", cost: 4, pitch: "PRIME HEARTWOOD TO TOP YOUR MAIN FIRE & MEND YOU WHOLE." },
  };

  /** Relocate Bram the Rim Peddler to a walkable outer-rim camp (zero upkeep, one daily trade). */
  relocateRimNomad(forceOffer?: RimOfferKind): RimNomad {
    const quads: readonly [number, number][] = [[-1, 1], [1, 1], [-1, -1], [1, -1]];
    const quadPool = [0, 1, 2, 3].filter((i) => i !== this.prevNomadQuad);
    const qIdx = quadPool[Math.floor(this.rand() * quadPool.length) % quadPool.length];
    this.prevNomadQuad = qIdx;

    // Clear previous nomad before probing walkability so yesterday's spot doesn't self-block.
    this.rimNomad = null;
    const validSpot = (fx: number, fy: number): { fx: number; fy: number; nx: number; ny: number } | null => {
      if (Math.abs(fx) > WORLD_R - 64 || Math.abs(fy) > WORLD_R - 64) return null;
      if (this.isWater(fx, fy)) return null;
      if (Math.abs(fy - this.riverCenterY(fx)) < this.riverHalfWidth(fx) + 34) return null;
      if (this.bridges.some((b) => Math.hypot(fx - b.x, fy - b.y) < 56)) return null;
      if (this.npcs.some((n) => Math.hypot(fx - n.fireX, fy - n.fireY) < 100)) return null;
      if (this.trees.some((t) => Math.hypot(fx - t.x, fy - t.y) < 24)) return null;
      if (this.rocks.some((rk) => rk.kind !== "flower" && Math.hypot(fx - rk.x, fy - rk.y) < 26)) return null;
      if (this.decorBlockers.some((d) => Math.hypot(fx - d.x, fy - d.y) < 20)) return null;
      const nx = fx + (fx < 0 ? 16 : -16);
      const ny = fy + 14;
      if (Math.abs(ny - this.riverCenterY(nx)) < this.riverHalfWidth(nx) + 22) return null;
      if (!this.canWalkTo(fx, fy) || !this.canWalkTo(nx, ny)) return null;
      return { fx, fy, nx, ny };
    };

    let spot: { fx: number; fy: number; nx: number; ny: number } | null = null;
    const [sx, sy] = quads[qIdx];
    for (let tries = 0; tries < 40; tries++) {
      const a = Math.atan2(sy * (0.28 + this.rand() * 0.65), sx * (0.28 + this.rand() * 0.65));
      const r = 720 + this.rand() * 140;
      const candidate = validSpot(clamp(Math.round(Math.cos(a) * r), -WORLD_R + 68, WORLD_R - 68), clamp(Math.round(Math.sin(a) * r), -WORLD_R + 68, WORLD_R - 68));
      if (candidate) { spot = candidate; break; }
    }
    if (!spot) {
      outer: for (let qi = 0; qi < quads.length; qi++) {
        const [qx, qy] = quads[(qIdx + qi) % quads.length];
        for (let tries = 0; tries < 36; tries++) {
          const r = 680 + this.rand() * 180;
          const a = Math.atan2(qy * (0.25 + this.rand() * 0.7), qx * (0.25 + this.rand() * 0.7));
          const candidate = validSpot(clamp(Math.round(Math.cos(a) * r), -WORLD_R + 68, WORLD_R - 68), clamp(Math.round(Math.sin(a) * r), -WORLD_R + 68, WORLD_R - 68));
          if (candidate) { spot = candidate; this.prevNomadQuad = (qIdx + qi) % quads.length; break outer; }
        }
      }
    }
    const fx = spot ? spot.fx : sx * 760;
    const fy = spot ? spot.fy : sy * 760;
    const nx = spot ? spot.nx : fx + (fx < 0 ? 16 : -16);
    const ny = spot ? spot.ny : fy + 14;

    const eligible: RimOfferKind[] = ["torches", "hearth-surge"];
    if (this.npcs.some((n) => n.level > 0)) eligible.push("stoke-all");
    if ((Object.values(this.boons) as number[]).some((v) => v < 3)) eligible.push("relic");
    const offerKind = forceOffer ?? eligible[Math.floor(this.rand() * eligible.length) % eligible.length];
    const offerDef = LittleFireSim.RIM_OFFERS[offerKind];

    const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    const ang = (Math.atan2(fx, fy) + Math.PI * 2) % (Math.PI * 2);
    const dirLabel = dirs[Math.round(ang / (Math.PI / 4)) % 8];
    const say = `BRAM HERE! ${offerDef.pitch}`;
    const nomad: RimNomad = {
      name: "BRAM",
      title: "RIM PEDDLER",
      x: nx,
      y: ny,
      z: this.groundHeight(nx, ny),
      yaw: Math.atan2(fx - nx, fy - ny),
      fireX: fx,
      fireY: fy,
      fireZ: this.groundHeight(fx, fy),
      fireRadius: 105,
      accent: "#c98bff",
      dirLabel,
      offerKind,
      offerLabel: offerDef.label,
      offerCost: offerDef.cost,
      tradedToday: false,
      discovered: false,
      say,
      sayTimer: 0,
      sayDuration: tickerDuration(say, 120, 200),
    };
    this.rimNomad = nomad;
    return nomad;
  }

  private setRimNomadSay(nomad: RimNomad, text: string, minFrames = 190): void {
    nomad.say = text;
    nomad.sayDuration = tickerDuration(text, 120, minFrames);
    nomad.sayTimer = nomad.sayDuration;
    this.babble(nomad, "nomad", { x: nomad.x, y: nomad.y }, text);
  }

  /** A speaker voices a short utterance (a hum or a grunt) where they stand. */
  private voice(voice: VoiceName, at: { x: number; y: number }, u: Utterance): void {
    this.soundAt(`voice-${voice}-${u}`, at);
  }

  /** Start a speaker babbling `text` (replacing what they were saying); only within earshot. */
  private babble(who: object, voice: VoiceName, at: { x: number; y: number }, text: string, delay = 0): void {
    this.babbles = this.babbles.filter(b => b.who !== who);
    if (Math.hypot(at.x - this.hero.x, at.y - this.hero.y) > 150) return;
    this.babbles.push({ who, voice, at, plan: babblePlan(text), next: this.t + delay });
  }

  /** One syllable every 5–7 ticks, a longer gap between words. */
  private stepBabble(): void {
    for (let i = this.babbles.length - 1; i >= 0; i--) {
      const b = this.babbles[i];
      if (this.t < b.next) continue;
      const step = b.plan.shift();
      if (!step) {
        this.babbles.splice(i, 1);
        continue;
      }
      if (step === "pause") {
        b.next = this.t + 4;
        continue;
      }
      this.voice(b.voice, b.at, step);
      b.next = this.t + 5 + Math.floor(this.soundRand() * 3);
    }
  }

  /** Complete Bram's daily zero-upkeep outer-rim trade. */
  tradeWithRimNomad(nomad: RimNomad | null = this.nearbyRimNomad): boolean {
    if (this.state !== "play" || !nomad) return false;
    nomad.discovered = true;
    if (nomad.tradedToday) {
      this.setRimNomadSay(nomad, "ONE BARGAIN PER DAY — SEEK MY LANTERN AGAIN AT DAWN!", 180);
      this.pops.push({ text: "TRADED TODAY", color: "#c98bff", x: nomad.x, y: nomad.y, z: nomad.z + 22, life: 45 });
      return false;
    }
    if (this.hero.wood < nomad.offerCost) {
      this.setRimNomadSay(nomad, `BRING ${nomad.offerCost} WOOD FOR ${nomad.offerLabel} — NO UPKEEP, ONE CLEAN TRADE.`, 190);
      this.pops.push({ text: `NEED ${nomad.offerCost} WOOD`, color: "#ffb347", x: nomad.x, y: nomad.y, z: nomad.z + 22, life: 45 });
      return false;
    }

    this.hero.wood -= nomad.offerCost;
    nomad.tradedToday = true;
    this.tradesMade++;
    this.events.push("trade");

    if (nomad.offerKind === "stoke-all") {
      for (const n of this.npcs) {
        if (n.level > 0) n.stackFuel = n.stackMax;
      }
      this.fire.fuel = Math.min(this.fire.maxFuel, this.fire.fuel + 12);
      this.addScore(140);
      this.setRimNomadSay(nomad, "ALL CAMP STACKS BRIMMING & FRESH EMBERS SENT HOME!", 190);
    } else if (nomad.offerKind === "torches") {
      for (const tc of this.torches) tc.nightsLeft = Math.max(tc.nightsLeft, 3);
      if (this.torches.length < MAX_TORCHES + 1) {
        this.torches.push({ id: this.nextId++, x: nomad.fireX, y: nomad.fireY - 22, z: this.groundHeight(nomad.fireX, nomad.fireY - 22), nightsLeft: 3, cd: 0 });
      }
      this.hero.hp = this.hero.maxHp;
      this.addScore(130);
      this.setRimNomadSay(nomad, "RIM WARD LIT & TRAVEL PACK MENDED — SAFE TRAILS BACK!", 190);
    } else if (nomad.offerKind === "relic") {
      const keys = ["meteor", "waystone", "heartwood", "lantern"] as const;
      let pick: (typeof keys)[number] = keys[0];
      for (const k of keys) if (this.boons[k] < this.boons[pick]) pick = k;
      this.boons[pick] = Math.min(3, this.boons[pick] + 1);
      this.syncUpgradeStats();
      this.addScore(180);
      this.setRimNomadSay(nomad, `THIS ${pick.toUpperCase()} RELIC WILL OUTLAST ANY WINTER GALE.`, 190);
    } else {
      this.fire.fuel = this.fire.maxFuel;
      this.hero.hp = this.hero.maxHp;
      for (const n of this.npcs) {
        if (n.level > 0) n.stackFuel = Math.min(n.stackMax, n.stackFuel + 35);
      }
      this.addScore(130);
      this.setRimNomadSay(nomad, "YOUR MAIN HEARTH BLAZES AT PEAK HEAT — PACKS WARMED TOO!", 190);
    }

    this.pops.push({ text: `${nomad.offerLabel}!`, color: nomad.accent, x: nomad.x, y: nomad.y, z: nomad.z + 24, life: 65 });
    this.banner(`BRAM · ${nomad.offerLabel} COMPLETE`, nomad.accent);
    this.spawnBurst(nomad.fireX, nomad.fireY, nomad.fireZ + 10, nomad.accent, 16);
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

  npcTradeOptions(npc: WandererCamp) {
    const cost = this.npcUpgradeCost(npc);
    const canUpgrade = npc.level < npc.maxLevel;
    const canTopUp = npc.level > 0 && npc.stackFuel < npc.stackMax * 0.95;
    return {
      upgrade: { cost, available: canUpgrade, enabled: canUpgrade && this.hero.wood >= cost },
      topup: {
        cost: NPC_TOPUP_COST,
        gain: Math.min(NPC_TOPUP_GAIN, npc.stackMax - npc.stackFuel),
        available: canTopUp,
        enabled: canTopUp && this.hero.wood >= NPC_TOPUP_COST,
      },
    };
  }

  npcTradeLayout() {
    const { bottom } = hudFrame(this.hud, this.W, this.H);
    const w = Math.min(220, bottom.rx - bottom.lx);
    const h = 99;
    const x = Math.round(bottom.cx - w / 2), y = bottom.y - h - 3;
    const buttonW = Math.floor((w - 24) / 2);
    return {
      panel: { x, y, w, h },
      upgrade: { x: x + 9, y: y + 50, w: buttonW, h: 23 },
      topup: { x: x + w - 9 - buttonW, y: y + 50, w: buttonW, h: 23 },
      close: { x: x + 9, y: y + 79, w: w - 18, h: 14 },
    };
  }

  private openNpcTrade(npc: WandererCamp): void {
    this.npcTrade = npc;
    this.voice(npc.id, npc, "hum");
    this.keys.clear();
    this.moveTarget = null;
    this.cancel();
    this.events.push("panel");
  }

  private setNpcSay(npc: WandererCamp, text: string, minFrames = 180, delay = 0): void {
    npc.say = text;
    npc.sayDuration = tickerDuration(text, 120, minFrames);
    npc.sayTimer = npc.sayDuration;
    this.babble(npc, npc.id, { x: npc.x, y: npc.y }, text, delay);
  }

  /** Spend wood on the specified camp action. */
  tradeWithNpc(action: NpcTradeAction, npc: WandererCamp | null = this.nearbyNpc, { showUnlock = true } = {}): boolean {
    if (this.state !== "play" || !npc || this.npcUnlock || this.cozyMode) return false;
    const options = this.npcTradeOptions(npc);
    const offer = options[action];
    if (!offer.enabled) return false;
    npc.discovered = true;
    this.npcTrade = null;
    this.hero.wood -= offer.cost;

    if (action === "topup") {
      const { gain } = options.topup;
      npc.stackFuel += gain;
      this.campTopUps++;
      this.addScore(35);
      this.events.push("feed");
      this.voice(npc.id, npc, "huh");
      this.setNpcSay(npc, `GOOD TIMBER! THAT KEEPS LV${npc.level} BURNING BRIGHT.`, 180, 12);
      this.pops.push({
        text: `TOP UP +${Math.round(gain / npc.stackMax * 100)}%`,
        color: npc.accent,
        x: npc.x,
        y: npc.y,
        z: npc.z + 24,
        life: 55,
      });
      this.spawnBurst(npc.fireX, npc.fireY, npc.fireZ + 8, npc.accent, 10);
      return true;
    }

    npc.level++;
    npc.stackFuel = npc.stackMax;
    this.tradesMade++;
    this.addScore(80 * npc.level);
    this.events.push("trade");
    this.syncUpgradeStats();

    let reward: string;
    if (npc.id === "smith") {
      const forged = this.unlockForgedWeapon();
      this.setNpcSay(npc, forged ? "I FORGED YOU A NEW WEAPON. TRY IT FROM YOUR HERO SHEET." : `TIER ${npc.level} EDGE FORGED! KEEP MY HEARTH FED.`, 180);
      reward = forged ? `${WEAPONS[this.heroClass].forge.name.toUpperCase()} UNLOCKED` : `${this.heroAttackDamage} ATK · ${this.heroChopDamage} CHOP`;
    } else if (npc.id === "wayfarer") {
      this.hero.hp = this.hero.maxHp;
      this.setNpcSay(npc, "THESE BOOTS WILL CARRY YOU FARTHER. KEEP MY STACK FED!", 180);
      reward = `${this.hero.maxWood} WOOD CAPACITY · ${this.hero.maxHp} MAX HP`;
    } else if (npc.id === "keeper") {
      this.fire.fuel = Math.min(this.fire.maxFuel, this.fire.fuel + 30);
      this.setNpcSay(npc, "THIS RESIN WILL KEEP YOUR HEARTH BURNING LONGER.", 180);
      reward = `${this.fire.maxFuel} MAX FIRE FUEL`;
    } else {
      this.setNpcSay(npc, "ANOTHER SPARK TO WATCH OVER YOUR HEARTH.", 180);
      reward = `${this.upgrades.wisp} CAMPFIRE ${this.upgrades.wisp === 1 ? "WISP" : "WISPS"}`;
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
    if (showUnlock) {
      this.voice(npc.id, npc, "huh");
      this.npcUnlock = { npc, reward };
      this.keys.clear();
      this.moveTarget = null;
      this.cancel();
    }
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
    if (!wasLit) this.soundAt("world-fire-light", this.fire);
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
    const reach = maxRange ?? this.heroAttackRange;
    let bestEnemy: Enemy | null = null;
    let bestED = reach + 1;
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const d = Math.hypot(e.x - this.hero.x, e.y - this.hero.y);
      if (d <= bestED && this.hasClearAttackLine(e.x, e.y)) {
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

  get canDrainCaveLake(): boolean {
    const sluice = this.cave?.sluice;
    return !!sluice && !sluice.drained && Math.hypot(this.hero.x - sluice.x, this.hero.y - sluice.y) < 23;
  }

  private drainCaveLake(): void {
    const cave = this.cave!;
    cave.sluice.drained = true;
    this.soundAt("world-sluice", cave.sluice);
    for (const step of cave.sluice.stairs) {
      const cell = cave.world.floor.get(caveTileKey(step.x, step.y));
      if (cell) cell.z = step.z;
    }
    this.banner("WATER LOWERED · CROSS THE STEPS", "#8fffe0");
    this.events.push("select");
  }

  get nearbyCrackedWall() {
    return this.caveRoom?.secrets.find(wall => wall.hits > 0 &&
      Math.abs(this.hero.y - wall.y) < 19 && Math.hypot(this.hero.x - wall.x, this.hero.y - wall.y) <= 34);
  }

  /** Perform hero's attack (against enemies) or chop (against trees). */
  performAction(aimX?: number, aimY?: number): boolean {
    if (this.state !== "play" || this.hero.knockdownTimer > 0) return false;
    if (this.canDrainCaveLake && (aimX === undefined || aimY === undefined ||
      Math.hypot(this.cave!.sluice.x - aimX, this.cave!.sluice.y - aimY) < 18)) {
      this.drainCaveLake();
      return true;
    }
    if (this.hero.attackCd > 0) return false;
    const spec = HERO_SPECS[this.heroClass];
    const weapon = WEAPONS[this.heroClass][this.weapon];
    const range = this.heroAttackRange;
    const scaledDamage = this.heroAttackDamage;

    const target = this.findActionTarget();
    const wall = this.nearbyCrackedWall;
    const wallAim = wall && ((aimX === undefined || aimY === undefined)
      ? !target : Math.hypot(wall.x - aimX, wall.y - aimY) < 16);
    const pot = this.caveRoom?.pots.find(pot => !pot.broken &&
      Math.hypot(pot.x - this.hero.x, pot.y - this.hero.y) <= range && this.hasClearAttackLine(pot.x, pot.y));
    let tx = wallAim ? wall.x : aimX, ty = wallAim ? wall.y : aimY;
    let aimEnemy: Enemy | null = target?.kind === "enemy" ? target.enemy : null;
    if (tx === undefined || ty === undefined) {
      if (target?.kind === "enemy") {
        tx = target.enemy.x;
        ty = target.enemy.y;
      } else if (target?.kind === "tree") {
        tx = target.tree.x;
        ty = target.tree.y;
      } else if (pot) {
        tx = pot.x;
        ty = pot.y;
      } else {
        tx = this.hero.x + Math.sin(this.hero.yaw) * 40;
        ty = this.hero.y + Math.cos(this.hero.yaw) * 40;
      }
    } else {
      // Find an enemy near the explicit aim point so 3D projectiles track flying altitude
      let bestD = 26;
      aimEnemy = null;
      for (const e of this.enemies) {
        if (e.hp <= 0) continue;
        const d = Math.hypot(e.x - tx, e.y - ty);
        if (d < bestD && this.hasClearAttackLine(e.x, e.y)) { bestD = d; aimEnemy = e; }
      }
    }

    const dx = tx - this.hero.x, dy = ty - this.hero.y;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist, uy = dy / dist;
    this.hero.yaw = Math.atan2(dx, dy);
    this.hero.attackCd = spec.cooldown;
    this.hero.swingTimer = 12;
    this.hero.forgedSwing = false;

    if (wallAim) {
      wall.hits--;
      this.soundAt("impact-stone", wall);
      this.spawnBurst(wall.x, wall.y, this.surfaceZ(wall.x, wall.y) + 10, "#c0aa8b", wall.hits ? 6 : 15);
      if (!wall.hits) this.banner("HIDDEN ALCOVE", "#ffd58c");
      return true;
    }

    const nearTree = this.trees
      .filter((tr) => tr.respawnTimer === 0)
      .map((tr) => ({ tr, d: Math.hypot(tr.x - this.hero.x, tr.y - this.hero.y) }))
      .sort((a, b) => a.d - b.d)[0];
    const nearEnemy = this.enemies
      .filter((e) => e.hp > 0)
      .map((e) => ({ e, d: Math.hypot(e.x - this.hero.x, e.y - this.hero.y) }))
      .sort((a, b) => a.d - b.d)[0];

    if (nearTree && nearTree.d <= 46 && (!nearEnemy || nearEnemy.d > range)) {
      this.chopTree(nearTree.tr);
      return true;
    }

    const forged = this.weapon === "forge";
    const sound = this.heroClass === "melee" ? (forged ? "fire-forge" : "fire-blade")
      : this.heroClass === "magic" ? "fire-magic" : "fire-bow";
    this.events.push(sound);
    this.hero.forgedSwing = forged;
    if (this.heroClass === "melee") {
      this.hero.attackCd += weapon.cooldown;
      const cleaveR = range + 4;
      let hitAny = false;
      for (const e of this.enemies) {
        if (e.hp <= 0) continue;
        if (e.flying && (e.altitude ?? 0) > 14) continue;
        const ex = e.x - this.hero.x, ey = e.y - this.hero.y;
        const ed = Math.hypot(ex, ey);
        if (ed <= cleaveR) {
          // Wide forward cleave arc (~195°) plus point-blank ring so enemies right on top always connect
          const dot = ed > 0.01 ? (ex * ux + ey * uy) / ed : 1;
          if ((ed <= 18 || dot >= (weapon.cleave ? -0.45 : -0.15)) && this.hasClearAttackLine(e.x, e.y)) {
            this.damageEnemy(e, scaledDamage, ex / (ed || 1), ey / (ed || 1), true, false);
            hitAny = true;
          }
        }
      }
      for (const pot of this.caveRoom?.pots ?? []) {
        if (pot.broken) continue;
        const px = pot.x - this.hero.x, py = pot.y - this.hero.y;
        const distance = Math.hypot(px, py);
        if (distance <= cleaveR && (distance <= 18 || px * ux + py * uy > -distance * 0.15) &&
          this.hasClearAttackLine(pot.x, pot.y)) {
          this.breakCavePot(pot);
        }
      }
      if (!hitAny && nearTree && nearTree.d <= cleaveR + 8) {
        this.hero.forgedSwing = false;
        this.chopTree(nearTree.tr);
      }
      this.spawnBurst(this.hero.x + ux * 20, this.hero.y + uy * 20, this.hero.z + 10, "#ff9e44", 7);
      return true;
    }

    this.hero.attackCd += weapon.cooldown;
    // Mystic bolts are quickened to land reliably on swooping bats and lunging stalkers.
    const speed = this.heroClass === "range" ? 6.2 : this.heroClass === "magic" ? 5.4 : 4.8;
    const startZ = this.hero.z + 11;
    const targetZ = aimEnemy ? aimEnemy.z + (aimEnemy.flying ? 5 : 8) : startZ;
    const travelTicks = Math.max(4, dist / speed);
    const vz = aimEnemy ? clamp((targetZ - startZ) / travelTicks, -2.2, 2.2) : 0;
    const startX = this.hero.x + ux * 10, startY = this.hero.y + uy * 10;
    if (!this.hasClearAttackLine(startX, startY)) return true;
    this.projectiles.push({
      id: this.nextId++,
      cls: this.heroClass,
      x: startX,
      y: startY,
      z: startZ,
      vx: ux * speed,
      vy: uy * speed,
      vz,
      damage: scaledDamage,
      splash: this.heroClass === "magic" ? 34 + this.upgrades.power * 5 + weapon.splash : 0,
      forged,
      pierce: weapon.pierce,
      life: Math.ceil(range / speed) + 8,
      color: spec.accent,
    });

    if (this.heroClass === "magic") {
      this.spawnBurst(this.hero.x + ux * 12, this.hero.y + uy * 12, this.hero.z + 10, forged ? "#ffad58" : "#2ee6c8", 12);
    }
    return true;
  }

  private breakCavePot(pot: { x: number; y: number; healing: number; broken: boolean }): void {
    pot.broken = true;
    this.soundAt("world-pot-break", pot);
    this.spawnBurst(pot.x, pot.y, 5, "#c98d64", 11);
    if (pot.healing > 0 && this.hero.hp < this.hero.maxHp) {
      const healed = Math.min(pot.healing, this.hero.maxHp - this.hero.hp);
      this.hero.hp += healed;
      this.pops.push({ text: `+${healed} HP`, color: "#a8edb3", x: pot.x, y: pot.y, z: 16, life: 45 });
    }
  }

  private chopTree(tr: TreeNode): void {
    const dmg = this.heroChopDamage;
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

  private damageEnemy(e: Enemy, dmg: number, kx: number, ky: number, fromHero = true, fromTurret = false): void {
    let finalDmg = dmg;
    // Bosses resist passive camp turrets (wisps/torches) so the hero must fight them directly
    if (e.isBoss && fromTurret) finalDmg = Math.max(1, Math.round(finalDmg * 0.5));
    // Cinder Titan gains super-armor during Ground Slam windup so it completes its telegraph
    if (e.kind === "titan" && ((e.slamWindup ?? 0) > 0 || e.caveAttack)) finalDmg = Math.max(1, Math.round(finalDmg * 0.55));
    if (e.caveDazed && e.caveDazed > 0) finalDmg = Math.round(finalDmg * 1.5);
    // A shaman's ward halves every blow until it fades.
    if (e.warded && e.warded > 0) finalDmg = Math.max(1, Math.round(finalDmg * 0.5));

    e.hp -= finalDmg;
    e.hitFlash = 8;

    if (fromHero) {
      e.aggroTimer = 150;
      if (e.kind === "titan" && (e.slamWindup ?? 0) <= 0) {
        const dHero = Math.hypot(this.hero.x - e.x, this.hero.y - e.y);
        if (dHero > (e.slamRadius ?? 76)) {
          e.kitedTicks = (e.kitedTicks ?? 0) + 18;
        }
      }
    }

    // Unstoppable boss states ignore knockback; regular ground knockback respects solid blockers
    const unstoppable = !!e.nest ||
      (e.kind === "titan" && ((e.slamWindup ?? 0) > 0 || (e.chargeTimer ?? 0) > 0 || !!e.caveAttack));
    if (!unstoppable) {
      const kb = 5 / Math.sqrt(FOE_MASS[e.kind]);
      const nx = this.cave ? e.x + kx * kb : clamp(e.x + kx * kb, -WORLD_R, WORLD_R);
      const ny = this.cave ? e.y + ky * kb : clamp(e.y + ky * kb, -WORLD_R, WORLD_R);
      if (e.flying || (!this.isEnemyBlocked(nx, ny, false, e.z) && !this.crossesBridgeRail(e.x, e.y, nx, ny))) {
        e.x = nx;
        e.y = ny;
      } else if (!this.isEnemyBlocked(nx, e.y, false, e.z) && !this.crossesBridgeRail(e.x, e.y, nx, e.y)) {
        e.x = nx;
      } else if (!this.isEnemyBlocked(e.x, ny, false, e.z) && !this.crossesBridgeRail(e.x, e.y, e.x, ny)) {
        e.y = ny;
      }
    }

    this.events.push(!fromHero ? "fire-impact" : this.heroClass === "magic" ? "hit-magic" : this.heroClass === "melee" ? "hit-blade" : "hit-bow");
    this.spawnBurst(e.x, e.y, e.z + 10, this.heroClass === "magic" ? "#2ee6c8" : "#ffb347", 8);

    // Phase 2 Enrage at <=50% HP
    if (e.kind === "titan" && !e.enraged && e.hp > 0 && e.hp <= e.maxHp * 0.5) {
      e.enraged = true;
      e.slamCd = Math.min(e.slamCd ?? 0, 40);
      this.spawnBurst(e.x, e.y, e.z + 14, "#ff5a2a", 16);
      this.pops.push({ text: e.caveBoss ? "ENRAGED!" : "TITAN ENRAGED!", color: e.caveBoss?.color ?? "#ff5a2a", x: e.x, y: e.y, z: e.z + 44, life: 60 });
      if (!this.calm) this.shake = Math.max(this.shake, 3.0);
    }

    if (e.hp <= 0) {
      this.foesSlain++;
      const kl = Math.hypot(kx, ky) || 1;
      if (e.nest) this.spawnBurst(e.x, e.y, e.z + 4, "#8a6a52", 18);
      else this.deaths.push({ id: e.id, kind: e.kind, kx: kx / kl, ky: ky / kl });
      if (this.deaths.length > 16) this.deaths.shift();
      if (!this.calm) {
        this.hitstop = Math.max(this.hitstop, e.kind === "titan" ? 6 : e.kind === "brute" ? 4 : 2);
        if (e.kind === "titan") this.shake = Math.max(this.shake, 4.0);
        else if (e.kind === "brute") this.shake = Math.max(this.shake, 2.5);
        const others = this.enemies.some((o) => o !== e && o.hp > 0);
        if (this.phase === "night" && this.waveBudget <= 0 && !others) this.slowmo = 40;
      }
      // Death style per kind: molten basalt explosion, stone dust, violet burst, dark splat, or embers.
      if (e.kind === "titan") {
        this.spawnBurst(e.x, e.y, e.z + 10, "#ff7242", 22);
        this.spawnBurst(e.x, e.y, e.z + 6, "#8a8178", 12);
        this.addScorch(e.x, e.y, 30, 1400);
      } else if (e.kind === "brute") this.spawnBurst(e.x, e.y, e.z + 4, "#8a8178", 10);
      else if (e.kind === "bat") this.spawnBurst(e.x, e.y, e.z + 8, "#c86dff", 10);
      else if (e.kind === "imp") this.spawnBurst(e.x, e.y, e.z + 8, "#ff8a3d", 10);
      else if (e.kind === "spitter") {
        this.spawnBurst(e.x, e.y, e.z + 6, "#ff9a3d", 12);
        this.addScorch(e.x, e.y, 16, 900);
      } else if (e.kind === "crawler") this.spawnBurst(e.x, e.y, e.z + 4, "#cfc9b4", 12);
      else if (e.kind === "shaman") {
        this.spawnBurst(e.x, e.y, e.z + 14, "#c9a6ff", 14);
        for (const o of this.enemies) if (o.warded) o.warded = Math.min(o.warded, 20);
      } else this.addScorch(e.x, e.y, 14, 900);
      if (this.heroClass === "magic") this.addScorch(e.x, e.y, 24);
      if (this.heroClass === "melee" && this.hero.hp < this.hero.maxHp) {
        this.hero.hp = Math.min(this.hero.maxHp, this.hero.hp + 4);
      }
      const pts = e.kind === "titan" ? 350 : e.kind === "brute" ? 120 : e.kind === "shaman" ? 90
        : e.kind === "stalker" || e.kind === "spitter" ? 70 : e.kind === "crawler" ? 65 : e.kind === "bat" ? 55 : 40;
      this.addScore(pts);
      this.events.push("foe-fell");
      this.soundAt(foeDeathCue(e), e);
      if (e.kind === "titan" && !this.cave) {
        const forged = this.unlockForgedWeapon();
        this.banner(forged ? "TITAN SLAIN · WEAPON UNLOCKED IN HERO" : "CINDER TITAN SLAIN! (+350)", "#ffb347");
        this.pops.push({ text: "TITAN SLAIN +350!", color: "#fff2a0", x: e.x, y: e.y, z: e.z + 28, life: 75 });
      } else if (e.taskTitle) {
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
      if (e.kind === "titan") {
        for (let k = 0; k < 3; k++) {
          const da = (k / 3) * Math.PI * 2 + this.rand() * 0.6;
          this.pushDrop({
            id: this.nextId++,
            x: e.x + Math.cos(da) * 8,
            y: e.y + Math.sin(da) * 8,
            z: this.surfaceZ(e.x + Math.cos(da) * 8, e.y + Math.sin(da) * 8) + 4,
            vx: Math.cos(da) * 1.4,
            vy: Math.sin(da) * 1.4,
            bob: k,
            ttl: WOOD_DROP_TTL,
          });
        }
      } else if (e.kind === "brute" || this.rand() < (e.kind === "bat" ? 0.22 : 0.28)) {
        this.pushDrop({
          id: this.nextId++,
          x: e.x,
          y: e.y,
          z: this.surfaceZ(e.x, e.y) + 3,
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

  /**
   * The night's mix: imps from the first night, then brutes (more each night),
   * bats and stalkers from night 2, spitters from 3, shamans from 4. Crawlers
   * live only in the caverns.
   */
  private rollWaveKind(): FoeKind {
    const day = this.day;
    if (day < 2) return "imp";
    const weights: [FoeKind, number][] = [
      ["brute", Math.min(0.29, 0.12 + day * 0.015)],
      ["bat", 0.2],
      ["spitter", day >= 3 ? 0.12 : 0],
      ["shaman", day >= 4 ? 0.06 : 0],
    ];
    let roll = this.rand();
    for (const [kind, weight] of weights) {
      if (roll < weight) return kind;
      roll -= weight;
    }
    // What's left splits between stalkers and imps, imps keeping 28%.
    return roll < 0.72 - weights.reduce((sum, [, w]) => sum + w, 0) ? "stalker" : "imp";
  }

  spawnWaveEnemy(forcedKind?: FoeKind, angleHint?: number): Enemy {
    const kind: FoeKind = forcedKind ?? this.rollWaveKind();
    const flying = kind === "bat";

    let x = 0, y = 240;
    for (let tries = 0; tries < 12; tries++) {
      const a = angleHint !== undefined ? angleHint + (this.rand() - 0.5) * 0.65 : this.rand() * Math.PI * 2;
      const r = flying ? 225 + this.rand() * 65 : 210 + this.rand() * 80;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
      if (flying) break;
      if (this.isWater(x, y)) {
        y = this.riverCenterY(x) - this.riverSide * (this.riverHalfWidth(x) + 18);
      }
      if (!this.isEnemyBlocked(x, y)) break;
    }

    const threat = Math.min(this.day, CINDER_TRIAL_NIGHT + 5);
    const maxHp = kind === "brute" ? 70 + threat * 9 : kind === "stalker" ? 36 + threat * 5
      : kind === "crawler" ? 34 + threat * 4 : kind === "shaman" ? 30 + threat * 4 : kind === "spitter" ? 26 + threat * 3 : 22 + threat * 3;
    const lateSpd = Math.max(0, threat - 4) * 0.014;
    const speed = (kind === "bat" ? 1.48 : kind === "imp" ? 1.42 : kind === "crawler" ? 1.2 : kind === "stalker" ? 1.1
      : kind === "spitter" ? 0.95 : 0.8) + lateSpd;
    const dayDmgMult = 1 + (threat - 1) * 0.05;
    const baseDamage = kind === "brute" ? 14 : kind === "stalker" ? 10 : kind === "spitter" || kind === "crawler" ? 9
      : kind === "bat" ? 8 : kind === "shaman" ? 5 : 6;
    const damage = Math.round(baseDamage * dayDmgMult);

    const task = !this.cave && this.taskPool.length > 0 ? this.taskPool[this.taskCursor++ % this.taskPool.length] : undefined;
    const id = this.nextId++;
    const altitude = flying ? 18 : 0;
    const foe: Enemy = {
      id,
      kind,
      x,
      y,
      z: this.surfaceZ(x, y) + altitude,
      vx: 0,
      vy: 0,
      yaw: Math.atan2(-x, -y),
      hp: maxHp,
      maxHp,
      speed,
      damage,
      hitFlash: 0,
      taskTitle: kind !== "imp" && kind !== "crawler" ? task?.title : undefined,
      accent: kind === "bat" ? "#c86dff" : (task?.accent ?? "#ff4d6d"),
      flankSign: (id & 1) === 0 ? 1 : -1,
      flying,
      altitude,
      swoopPhase: flying ? "cruise" : undefined,
      swoopTimer: 0,
      lungeCd: kind === "stalker" ? 45 : 0,
      // Spitters and shamans hold their first act a moment after they arrive.
      attackCd: kind === "spitter" || kind === "shaman" ? 60 : 0,
      cave: this.cave ? true : undefined,
    };
    this.enemies.push(foe);
    return foe;
  }

  /** Spawn the bosslike Cinder Titan with telegraphed Ground Slam, Cinder Charge & knockdown. */
  spawnBoss(): Enemy {
    let x = 0, y = 250;
    for (let tries = 0; tries < 12; tries++) {
      const a = this.rand() * Math.PI * 2;
      const r = 235 + this.rand() * 45;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
      if (this.isWater(x, y)) {
        y = this.riverCenterY(x) - this.riverSide * (this.riverHalfWidth(x) + 22);
      }
      if (!this.isEnemyBlocked(x, y)) break;
    }
    const threat = Math.min(this.day, CINDER_TRIAL_NIGHT + 5);
    const maxHp = 230 + threat * 39;
    const speed = 0.82 + Math.max(0, threat - 4) * 0.018;
    const damage = Math.round(18 * (1 + (threat - 1) * 0.05));
    const task = !this.cave && this.taskPool.length > 0 ? this.taskPool[this.taskCursor++ % this.taskPool.length] : undefined;
    const boss: Enemy = {
      id: this.nextId++,
      kind: "titan",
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
      taskTitle: task?.title,
      accent: "#ff5a2a",
      isBoss: true,
      slamCd: 35,
      slamWindup: 0,
      slamRecover: 0,
      slamRadius: 76,
      chargeTimer: 0,
      chargeCd: 80,
      kitedTicks: 0,
      enraged: false,
    };
    this.enemies.push(boss);
    this.events.push("sting-boss");
    if (!this.calm) this.shake = Math.max(this.shake, 3.5);
    this.banner(
      task?.title ? `BOSS: CINDER TITAN · ${task.title.slice(0, 18).toUpperCase()}` : "BOSS: CINDER TITAN APPROACHES!",
      "#ff5a2a",
    );
    return boss;
  }

  // ── Input ──────────────────────────────────────────────────────────────────

  resize(width: number, height: number, hud?: PixelHud): void {
    if (this.W === width && this.H === height && !hud) return;
    this.W = width;
    this.H = height;
    if (hud) this.hud = hud;
    this.cancel();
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
      // Bottom-docked retry: only the button (generous padding) advances to
      // character selection, so taps admiring the death shot don't skip it.
      const rb = this.retryButtonRect();
      if (x >= rb.x - 8 && x <= rb.x + rb.w + 8 && y >= rb.y - 8 && y <= rb.y + rb.h + 8) {
        this.leaveCave();
        this.state = "title";
        this.events.push("select");
      }
      return;
    }

    if (this.cave) {
      if (this.caveChestOpen) {
        const index = this.caveRewardRects().findIndex(rect => inRect(rect, x, y));
        this.chooseCaveReward(index);
      } else if (inRect(this.mapButtonRect(), x, y)) {
        this.toggleCaveMap();
      } else if (this.showMap) {
        this.caveMapDrag = { y, pan: this.caveMapPan, moved: false };
      } else if (inRect(this.sheetButtonRect(), x, y)) {
        this.leaveCave();
      } else if (this.isActionButtonHit(x, y)) {
        this.performAction();
      } else {
        this.dragOrigin = this.dragCurrent = { x, y };
        this.dragMoved = false;
        this.moveTarget = null;
      }
      return;
    }
    if (this.npcUnlock) {
      this.npcUnlock = null;
      return;
    }
    if (this.cozyMode) {
      this.exitCozyMode();
      return;
    }

    if (this.npcTrade) {
      const layout = this.npcTradeLayout();
      if (inRect(layout.close, x, y)) this.npcTrade = null;
      else if (inRect(layout.upgrade, x, y)) this.tradeWithNpc("upgrade", this.npcTrade);
      else if (inRect(layout.topup, x, y)) this.tradeWithNpc("topup", this.npcTrade);
      else if (!inRect(layout.panel, x, y)) {
        this.npcTrade = null;
        this.dragOrigin = this.dragCurrent = { x, y };
        this.dragMoved = false;
        this.dismissingTrade = true;
      }
      return;
    }

    if (this.showSheet) {
      this.onSheetDown(x, y);
      return;
    }

    // Check HERO character sheet & MAP toggle buttons
    const sb2 = this.sheetButtonRect();
    if (inRect(sb2, x, y)) {
      this.toggleSheet();
      return;
    }
    const mb = this.mapButtonRect();
    if (inRect(mb, x, y)) {
      this.showMap = !this.showMap;
      if (this.showMap) this.showSheet = false;
      this.events.push("panel");
      return;
    }
    if (this.showMap || this.showSheet) {
      this.showMap = false;
      this.showSheet = false;
      this.events.push("panel");
      return;
    }

    if (this.canEnterCave && inRect(this.feedButtonRect(), x, y)) {
      this.enterCave();
      return;
    }

    // Debug: phase label freezes, cycle bar jumps phase while frozen
    const pr = this.phaseRect();
    if (x >= pr.x && x <= pr.x + pr.w && y >= pr.y && y <= pr.y + pr.h) {
      this.frozen = !this.frozen;
      this.events.push("panel");
      return;
    }
    const cb = this.cycleBarRect();
    if (this.frozen && x >= cb.x && x <= cb.x + cb.w && y >= cb.y - 2 && y <= cb.y + cb.h + 2) {
      this.cyclePhase();
      return;
    }

    // Check Feed Fire, Claim Edge Event, Trade Bram, Trade NPC, Place Torch, or Cozy Penguin prompt button
    const ev = this.nearbyEdgeEvent;
    const nomad = this.nearbyRimNomad;
    const npc = this.nearbyNpc;
    const torchOk = this.canPlaceTorch;
    const cozyPeng = this.nearbyCozyPenguin;
    if (this.canFeedFire || ev || nomad || npc || torchOk || cozyPeng) {
      const fb = this.feedButtonRect();
      if (x >= fb.x - 6 && x <= fb.x + fb.w + 6 && y >= fb.y - 6 && y <= fb.y + fb.h + 6) {
        if (ev) this.claimEdgeEvent(ev);
        else if (nomad) this.tradeWithRimNomad(nomad);
        else if (npc) this.openNpcTrade(npc);
        else if (this.canFeedFire) this.feedFire();
        else if (torchOk) this.placeTorch();
        else if (cozyPeng) this.enterCozyMode(cozyPeng);
        return;
      }
    }

    // Check on-screen Attack/Chop button
    if (this.isActionButtonHit(x, y)) {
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
    if (this.caveMapDrag) {
      if (Math.abs(y - this.caveMapDrag.y) >= 4) this.caveMapDrag.moved = true;
      if (this.caveMapDrag.moved) this.caveMapPan = this.caveMapDrag.pan + y - this.caveMapDrag.y;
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
    if (this.caveMapDrag) {
      // A tap on the cave map closes it; a drag only pans.
      if (!this.caveMapDrag.moved) this.toggleCaveMap();
      this.caveMapDrag = null;
      return;
    }
    if (this.state === "play" && this.dragOrigin && !this.dragMoved && !this.dismissingTrade && !this.caveChestOpen) {
      const w = this.raycast?.(this.dragOrigin.x, this.dragOrigin.y) ?? null;
      if (w) {
        if (this.cave) {
          const foe = this.enemies.find(e => e.hp > 0 && Math.hypot(e.x - w.x, e.y - w.y) < 18 &&
            this.hasClearAttackLine(e.x, e.y));
          if (foe && Math.hypot(foe.x - this.hero.x, foe.y - this.hero.y) <= this.heroAttackRange) {
            this.performAction(foe.x, foe.y);
          } else if (this.canDrainCaveLake && Math.hypot(this.cave.sluice.x - w.x, this.cave.sluice.y - w.y) < 18) {
            this.performAction(this.cave.sluice.x, this.cave.sluice.y);
          } else if (this.nearbyCrackedWall && Math.hypot(this.nearbyCrackedWall.x - w.x, this.nearbyCrackedWall.y - w.y) < 16) {
            this.performAction(this.nearbyCrackedWall.x, this.nearbyCrackedWall.y);
          } else {
            const pot = this.caveRoom?.pots.find(pot => !pot.broken && Math.hypot(pot.x - w.x, pot.y - w.y) < 12 &&
              Math.hypot(pot.x - this.hero.x, pot.y - this.hero.y) <= this.heroAttackRange &&
              this.hasClearAttackLine(pot.x, pot.y));
            if (pot) this.performAction(pot.x, pot.y);
            else if (this.canWalkTo(w.x, w.y)) this.moveTarget = w;
          }
          this.cancel();
          return;
        }
        const tappedEv = this.edgeEvent && !this.edgeEvent.claimed && Math.hypot(w.x - this.edgeEvent.x, w.y - this.edgeEvent.y) < 34 ? this.edgeEvent : null;
        const nm = this.rimNomad;
        const tappedNomad = nm && (Math.hypot(w.x - nm.x, w.y - nm.y) < 32 || Math.hypot(w.x - nm.fireX, w.y - nm.fireY) < 28) ? nm : null;
        const tappedNpc = this.npcs.find((n) => Math.hypot(w.x - n.x, w.y - n.y) < 32 || Math.hypot(w.x - n.fireX, w.y - n.fireY) < 28);
        const tappedPenguin = this.fire.lit
          ? this.penguins.find(
              (p) => Math.hypot(p.x - this.fire.x, p.y - this.fire.y) <= 64 && Math.hypot(w.x - p.x, w.y - p.y) < 28,
            )
          : undefined;
        if (tappedEv && Math.hypot(this.hero.x - tappedEv.x, this.hero.y - tappedEv.y) <= 58) {
          this.claimEdgeEvent(tappedEv);
        } else if (tappedNomad && Math.hypot(this.hero.x - tappedNomad.fireX, this.hero.y - tappedNomad.fireY) <= 58) {
          this.tradeWithRimNomad(tappedNomad);
        } else if (tappedNpc && Math.hypot(this.hero.x - tappedNpc.fireX, this.hero.y - tappedNpc.fireY) <= 58) {
          this.openNpcTrade(tappedNpc);
        } else if (tappedPenguin) {
          this.enterCozyMode(tappedPenguin);
        } else if (Math.hypot(w.x - this.fire.x, w.y - this.fire.y) < 30 && this.canFeedFire) {
          this.feedFire();
        } else {
          const tappedEnemy = this.enemies.find((e) => e.hp > 0 && Math.hypot(e.x - w.x, e.y - w.y) < 26);
          const tappedTree = this.trees.find((tr) => tr.respawnTimer === 0 && Math.hypot(tr.x - w.x, tr.y - w.y) < 24);
          if (tappedEnemy && Math.hypot(tappedEnemy.x - this.hero.x, tappedEnemy.y - this.hero.y) <= this.heroAttackRange + 12) {
            this.performAction(tappedEnemy.x, tappedEnemy.y);
          } else if (tappedTree && Math.hypot(tappedTree.x - this.hero.x, tappedTree.y - this.hero.y) <= 52) {
            this.performAction(tappedTree.x, tappedTree.y);
          } else {
            this.moveTarget = this.cave ? w : { x: clamp(w.x, -WORLD_R, WORLD_R), y: clamp(w.y, -WORLD_R, WORLD_R) };
          }
        }
      } else {
        this.performAction();
      }
    }
    this.cancel();
  }

  cancel(): void {
    this.caveMapDrag = null;
    this.dismissingTrade = false;
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.dragMoved = false;
  }

  setKey(code: string, isDown: boolean): boolean {
    // Collision overlay toggle works in every state (D strafes, so this lives on Backquote).
    if (isDown && code === "Backquote") {
      this.keyboardColliders = !this.keyboardColliders;
      this.events.push("panel");
      return true;
    }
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
        this.leaveCave();
        this.state = "title";
        this.events.push("select");
        return true;
      }
      return false;
    }

    if (this.cave) {
      if (isDown && this.caveChestOpen) {
        this.chooseCaveReward(["Digit1", "Digit2", "Digit3"].indexOf(code));
        return true;
      }
      if (isDown && (code === "KeyM" || code === "Tab")) {
        this.toggleCaveMap();
        return true;
      }
      if (this.showMap) {
        if (isDown && (code === "Escape" || code === "Space" || code === "Enter")) this.toggleCaveMap();
        else if (isDown && (code === "ArrowUp" || code === "KeyW")) this.caveMapPan += 24;
        else if (isDown && (code === "ArrowDown" || code === "KeyS")) this.caveMapPan -= 24;
        return true;
      }
      if (isDown && code === "Escape") { this.leaveCave(); return true; }
      if (code === "Space") {
        if (isDown) this.performAction();
        return true;
      }
      const movement = /^(Arrow(Up|Down|Left|Right)|Key[WASD])$/.test(code);
      if (!movement) return true;
    }

    if (this.npcUnlock) {
      if (isDown && (code === "Escape" || code === "Space" || code === "Enter")) {
        this.npcUnlock = null;
      }
      return true;
    }
    if (this.cozyMode) {
      if (
        isDown &&
        (code === "Escape" || code === "Space" || code === "Enter" || code === "KeyE" || code === "KeyF" ||
          code === "ArrowUp" || code === "ArrowDown" || code === "ArrowLeft" || code === "ArrowRight" ||
          code === "KeyW" || code === "KeyA" || code === "KeyS" || code === "KeyD")
      ) {
        this.exitCozyMode();
        return true;
      }
      return false;
    }

    const moveKey =
      code === "ArrowUp" || code === "ArrowDown" || code === "ArrowLeft" || code === "ArrowRight" ||
      code === "KeyW" || code === "KeyA" || code === "KeyS" || code === "KeyD";
    if (this.npcTrade && isDown && moveKey) this.npcTrade = null;
    if (this.npcTrade) {
      if (isDown && code === "Escape") this.npcTrade = null;
      else if (isDown && code === "Digit1") this.tradeWithNpc("upgrade", this.npcTrade);
      else if (isDown && code === "Digit2") this.tradeWithNpc("topup", this.npcTrade);
      return true;
    }

    if (isDown && this.showSheet && code === "Tab") {
      this.sheetTab = this.sheetTab === "hero" ? "equipment" : "hero";
      return true;
    }
    if (isDown && (code === "KeyM" || code === "Tab")) {
      this.showMap = !this.showMap;
      if (this.showMap) this.showSheet = false;
      this.events.push("panel");
      return true;
    }
    if (isDown && code === "KeyC") {
      this.toggleSheet();
      return true;
    }
    if (isDown && code === "KeyP") {
      this.frozen = !this.frozen;
      this.events.push("panel");
      return true;
    }
    if (isDown && code === "KeyN") {
      this.cyclePhase();
      return true;
    }
    if (isDown && code === "Escape" && (this.showMap || this.showSheet)) {
      this.showMap = false;
      this.showSheet = false;
      this.events.push("panel");
      return true;
    }
    if (this.showSheet && this.sheetTab === "equipment" && isDown) {
      if (code === "ArrowUp" || code === "ArrowDown") {
        const items = this.ownedEquipment;
        const next = items.indexOf(this.selectedItem) + (code === "ArrowUp" ? -1 : 1);
        this.selectedItem = items[(next + items.length) % items.length];
        return true;
      }
      if (code === "Enter" || code === "Space") {
        this.equipItem(this.selectedItem);
        return true;
      }
    }
    if (this.showMap || this.showSheet) {
      if (isDown && (code === "Space" || code === "Enter")) {
        this.showMap = false;
        this.showSheet = false;
        this.events.push("panel");
        return true;
      }
      return false;
    }

    if (isDown && (code === "KeyE" || code === "KeyF")) {
      if (this.enterCave()) return true;
      if (this.nearbyEdgeEvent) {
        this.claimEdgeEvent(this.nearbyEdgeEvent);
        return true;
      }
      if (this.nearbyRimNomad) {
        this.tradeWithRimNomad(this.nearbyRimNomad);
        return true;
      }
      if (this.nearbyNpc) {
        this.openNpcTrade(this.nearbyNpc);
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
      if (this.nearbyCozyPenguin) {
        this.enterCozyMode(this.nearbyCozyPenguin);
        return true;
      }
    }
    if (isDown && (code === "Space" || code === "Enter" || code === "KeyJ")) {
      this.performAction();
      return true;
    }

    if (moveKey) {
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
    if (this.frozen && !this.npcUnlock && !this.cave) return;
    this.t++;
    if (this.bannerTimer > 0) this.bannerTimer--;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - 0.35);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - 0.5);
    // Speakers keep talking through the trade and upgrade close-ups, which hold the world still.
    if (this.state === "play") this.stepBabble();

    if (this.state !== "play" || this.showMap || this.showSheet || this.npcTrade) return;
    if (this.npcUnlock) {
      this.animT++;
      this.stepParticles();
      return;
    }
    if (this.cozyMode) {
      this.animT++;
      this.stepCozyAmbient();
      this.stepParticles();
      return;
    }
    if (this.hitstop > 0) {
      this.hitstop--;
      return;
    }
    if (this.slowmo > 0 && --this.slowmo & 1) return;
    this.animT++;

    if (this.cave) {
      if (this.caveChestOpen) {
        this.soundCaveChest();
        return;
      }
      this.stepHero();
      this.revealCave();
      const ward = this.cave.wards[this.cave.index];
      if (ward && !ward.lit && Math.hypot(this.hero.x - ward.x, this.hero.y - ward.y) < 14) {
        ward.lit = true;
        this.soundAt("world-wardstone", ward);
        this.events.push("select");
        this.banner("WARDSTONE LIT", "#8fffe0");
      }
      for (const spring of nearbyCaveScenery(this.cave.scenery.springs, this.hero.y, 30)) {
        if (spring.used || this.hero.hp >= this.hero.maxHp || Math.hypot(this.hero.x - spring.x, this.hero.y - spring.y) > (spring.kind === "lake" ? 30 : 18)) continue;
        spring.used = true;
        this.hero.hp = Math.min(this.hero.maxHp, this.hero.hp + 24);
        this.events.push("select");
        this.banner("RESTORED AT THE SPRING", "#8fffe0");
      }
      this.stepProjectiles();
      this.stepEnemies();
      if (!this.cave || this.state !== "play") return;
      this.stepCaveTraps();
      if (!this.cave || this.state !== "play") return;
      this.stepCaveDrips();
      this.stepEnemyCall();
      this.stepSoundscape();
      this.stepWarnings();
      this.stepParticles();
      if (this.enemies.length === 0) this.cave.cleared = true;
      if (this.caveChestOpen) this.soundCaveChest();
      if (this.cavePathOpen && this.cave.index < this.cave.regions.length - 1 && this.lastGateSound !== this.cave.index) {
        const region = this.cave.regions[this.cave.index];
        this.lastGateSound = this.cave.index;
        this.soundAt("world-gate", { x: region.x, y: region.gateY });
      }
      const next = this.cave.regions[this.cave.index + 1];
      if (this.cavePathOpen && next && this.hero.y >= next.origin - 72 &&
        Math.abs(this.hero.x - next.x) < next.width) {
        this.cave.index++;
        this.startCaveEncounter();
      }
      return;
    }
    this.stepClock();
    this.stepHero();
    this.stepNpcsAndWisps();
    this.stepPenguins();
    this.stepTreesAndDrops();
    this.stepProjectiles();
    this.stepEnemies();
    this.stepEnemyCall();
    this.stepSoundscape();
    this.stepWarnings();
    this.stepParticles();
  }

  /** Ambient campfire embers, fireflies, and cozy penguin hops during Cozy Mode (clock & combat paused). */
  private stepCozyAmbient(): void {
    // The penguin beside you chirps and flaps now and then.
    const buddy = this.penguins.find(q => q.id === this.cozyPenguinId);
    if (buddy && this.soundRand() < 0.006) this.soundAt(this.soundRand() < 0.65 ? "penguin-chirp" : "penguin-flap", buddy);
    if (this.fire.lit && (this.t & 1) === 0) {
      this.particles.push({
        x: this.fire.x + (this.rand() - 0.5) * 7,
        y: this.fire.y + (this.rand() - 0.5) * 7,
        z: 4,
        vx: (this.rand() - 0.5) * 0.22,
        vy: (this.rand() - 0.5) * 0.22,
        vz: 0.6 + this.rand() * 0.5,
        size: this.fire.level >= 2 ? 3 : 2,
        color: this.rand() < 0.45 ? "#fff2a0" : this.rand() < 0.8 ? "#ff9e44" : "#ff5232",
        life: 26,
        maxLife: 26,
        kind: "ember",
      });
    }
    if (!this.calm && (this.t & 9) === 0) {
      const a = this.rand() * Math.PI * 2;
      const r = 22 + this.rand() * 88;
      const fx = this.fire.x + Math.cos(a) * r;
      const fy = this.fire.y + Math.sin(a) * r;
      this.particles.push({
        x: fx,
        y: fy,
        z: this.groundHeight(fx, fy) + 6 + this.rand() * 14,
        vx: (this.rand() - 0.5) * 0.25,
        vy: (this.rand() - 0.5) * 0.25,
        vz: (this.rand() - 0.5) * 0.16,
        size: 2,
        color: this.rand() < 0.5 ? "#ffe58a" : "#c8ff7a",
        life: 48,
        maxLife: 48,
        kind: "firefly",
      });
    }
    for (const p of this.penguins) {
      if (p.hopTimer > 0) p.hopTimer--;
      if (p.state === "cozy") {
        p.yaw = Math.atan2(this.fire.x - p.x, this.fire.y - p.y);
        if (p.hopTimer === 0 && this.rand() < 0.008) p.hopTimer = 18;
      }
    }
  }

  private placeCaveEntrances(): void {
    const roll = mulberry32(this.seed ^ 0x418ee707);
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (let i = 0; i < 100; i++) {
          const x = sx * WORLD_R * (0.62 + roll() * 0.23);
          const y = sy * WORLD_R * (0.62 + roll() * 0.23);
          if (!this.canWalkTo(x, y) || !this.canWalkTo(x, y - 24) ||
              Math.abs(y - this.riverCenterY(x)) < this.riverHalfWidth(x) + 32) continue;
          this.caveEntrances.push({ x, y, z: this.groundHeight(x, y) });
          break;
        }
      }
    }

    // Keep the arch and approach clear of crowns as well as trunks.
    this.trees = this.trees.filter(tree => !this.caveEntrances.some(entrance => {
      const approachY = clamp(tree.y, entrance.y - 28, entrance.y + 8);
      return Math.hypot(tree.x - entrance.x, tree.y - approachY) < 24 + 24 * tree.scale;
    }));
  }

  discoverCave(announce = true): void {
    if (this.cave || this.caveAttempted) return;
    if (this.caveEntrances.length === 0) this.placeCaveEntrances();
    if (this.caveEntrances.length === 0) return;
    const roll = mulberry32(this.caveSeed ^ 0x43415645);
    const entrance = this.caveEntrance ?? this.caveEntrances[Math.floor(roll() * this.caveEntrances.length)];
    this.caveEntrance = entrance;
    if (announce) this.banner(`CAVERN OPENED · ${entrance.y > 0 ? "N" : "S"}${entrance.x > 0 ? "E" : "W"}`, "#a8d7ff");
  }

  get hasAttemptedCave(): boolean { return this.caveAttempted; }

  get canEnterCave(): boolean {
    const entrance = this.caveEntrance;
    return this.state === "play" && this.phase === "day" && !this.caveAttempted && !!entrance &&
      Math.hypot(this.hero.x - entrance.x, this.hero.y - entrance.y) <= 42;
  }

  enterCave(): boolean {
    if (!this.canEnterCave) return false;
    const surfaceHero = { ...this.hero };
    const { enemies, projectiles, particles, pops, shockwaves, scorches, drops, deaths, trees, rand } = this;
    const { t, animT, nextId, hitstop, slowmo, shake, flash, furthestDist } = this;
    this.restoreSurface = () => {
      Object.assign(this, { t, animT, nextId, hitstop, slowmo, shake, flash, furthestDist });
      Object.assign(this, { enemies, projectiles, particles, pops, shockwaves, scorches, drops, deaths, trees, rand });
      const hp = this.hero.hp, maxHp = this.hero.maxHp;
      Object.assign(this.hero, surfaceHero, { hp, maxHp });
    };
    Object.assign(this, { enemies: [], projectiles: [], particles: [], pops: [], shockwaves: [],
      scorches: [], drops: [], deaths: [], trees: [], rand: mulberry32(this.caveSeed ^ 0xcafe) });
    this.hitstop = this.slowmo = this.shake = this.flash = 0;
    this.caveAttempted = true;
    const quadrant = (this.caveEntrance!.x > 0 ? 2 : 0) + (this.caveEntrance!.y > 0 ? 1 : 0);
    this.lastGateSound = -1;
    this.chestSoundPlayed = false;
    this.cave = { ...buildCave(this.caveSeed, quadrant), index: 0, cleared: false };
    Object.assign(this.hero, { x: 0, y: -this.cave.rooms[0].halfLength + 24, z: 0, yaw: 0 });
    this.caveSeen.clear();
    this.caveGlimpsed.clear();
    this.caveRouteTiles.clear();
    this.cave.tunnels.forEach((tunnel, band) => tunnel?.tiles.forEach(key => this.caveRouteTiles.set(key, `t${band}`)));
    this.cave.overpasses.forEach((overpass, band) => overpass?.tiles.forEach(key => this.caveRouteTiles.set(key, `o${band}`)));
    this.caveSightKey = -1;
    this.revealCave();
    this.cancel();
    this.moveTarget = null;
    this.keys.clear();
    this.startCaveEncounter();
    this.events.push("sting-cave");
    return true;
  }

  /** Opens or closes the cave map. The sim holds still while it is open, as on the surface. */
  private toggleCaveMap(): void {
    this.showMap = !this.showMap;
    this.caveMapPan = 0;
    this.caveMapDrag = null;
    this.moveTarget = null;
    this.keys.clear();
    this.cancel();
    this.events.push("panel");
  }

  /**
   * Marks the cave floor within sight of the hero as seen, once per tile
   * stepped onto. A glimpse of any part of a side tunnel or overpass marks
   * that whole route as glimpsed.
   */
  private revealCave(): void {
    const floor = this.cave!.world.floor;
    const column = Math.floor(this.hero.x / CAVE_TILE), row = Math.floor(this.hero.y / CAVE_TILE);
    const here = caveCellKey(column, row);
    if (here === this.caveSightKey) return;
    this.caveSightKey = here;
    for (let dr = -CAVE_SIGHT_TILES; dr <= CAVE_SIGHT_TILES; dr++) {
      for (let dc = -CAVE_SIGHT_TILES; dc <= CAVE_SIGHT_TILES; dc++) {
        if (dc * dc + dr * dr > CAVE_SIGHT_TILES * CAVE_SIGHT_TILES) continue;
        const key = caveCellKey(column + dc, row + dr);
        if (!floor.has(key)) continue;
        this.caveSeen.add(key);
        const route = this.caveRouteTiles.get(key);
        if (route) this.caveGlimpsed.add(route);
      }
    }
  }

  get caveRoom() {
    return this.cave?.world;
  }

  private startCaveEncounter(): void {
    const cave = this.cave!;
    const region = cave.regions[cave.index];
    const { origin } = region;
    cave.cleared = false;
    if (cave.index === cave.regions.length - 1) {
      const boss = this.spawnBoss();
      const caveBoss = caveBossFor(this.caveSeed);
      Object.assign(boss, {
        x: region.x, y: origin + 37, z: region.level, hp: CAVE_BOSS_HP, maxHp: CAVE_BOSS_HP, damage: 15, chargeCd: 99999,
        caveBoss, speed: caveBoss.speed, accent: caveBoss.color,
      });
      this.banner(caveBoss.name.toUpperCase(), caveBoss.color);
      return;
    }
    this.banner(region.name, "#a8d7ff");
    if (region.sanctuary) {
      cave.cleared = true;
      return;
    }
    const plan = planCaveEncounter(region.kind, cave.index, this.rand);
    // Candidate tiles inside the chamber, clear of the south entrance and props.
    const candidates = [...cave.world.floor.values()].filter(cell =>
      Math.abs(cell.x + 6 - region.x) < region.width - 18 && Math.abs(cell.y + 6 - origin) < region.depth - 18 &&
      cell.y + 6 > origin - region.depth + 54 && !cave.blocked.has(caveTileKey(cell.x, cell.y)) &&
      this.canWalkTo(cell.x + 6, cell.y + 6));
    const take = (low: number, high: number, northOnly = false) => {
      const pool = candidates.filter(cell => cell.z - cell.base >= low && cell.z - cell.base <= high && (!northOnly || cell.y > origin));
      if (!pool.length) return null;
      const cell = pool[Math.floor(this.rand() * pool.length)];
      // Spread the pack: nothing else lands within two tiles.
      for (let i = candidates.length - 1; i >= 0; i--) {
        if (Math.abs(candidates[i].x - cell.x) <= 24 && Math.abs(candidates[i].y - cell.y) <= 24) candidates.splice(i, 1);
      }
      return { x: cell.x + 6, y: cell.y + 6, z: cell.z };
    };
    for (const [index, foe] of plan.foes.entries()) {
      const [low, high] = PERCH_BANDS[foe.perch];
      const spot = take(low, high) ?? take(...PERCH_BANDS.floor)
        ?? { x: region.x + (index % 2 ? 22 : -22), y: origin + 30 + index * 18, z: region.level };
      const enemy = this.spawnWaveEnemy(foe.kind);
      const altitude = enemy.flying ? (foe.dormant ? 30 : 18) : 0;
      // Sleepers stir on their own after a while, so a hidden one never stalls the room.
      const dormant = foe.dormant ? 480 + Math.floor(this.rand() * 240) : undefined;
      Object.assign(enemy, { ...spot, z: spot.z + altitude, altitude: enemy.flying ? altitude : undefined, dormant });
    }
    if (plan.nest) {
      const spot = take(...PERCH_BANDS.floor, true);
      if (spot) {
        const hp = 50 + cave.index * 6;
        Object.assign(this.spawnWaveEnemy("brute"), {
          ...spot, hp, maxHp: hp, speed: 0, damage: 0, nest: { timer: 90 },
        });
        this.pops.push({ text: "A BURROW STIRS", color: "#ffb38a", x: spot.x, y: spot.y, z: spot.z + 20, life: 70 });
      }
    }
  }

  caveRewardRects() {
    const { bottom } = hudFrame(this.hud, this.W, this.H);
    const w = Math.min(164, bottom.rx - bottom.lx - 16);
    return [0, 1, 2].map(i => ({ x: bottom.cx - w / 2, y: bottom.y - 83 + i * 27, w, h: 23 }));
  }

  get cavePathOpen(): boolean {
    const cave = this.cave;
    if (!cave?.cleared) return false;
    const ward = cave.wards[cave.index];
    if (cave.index === cave.sluice.index && !cave.sluice.drained) return false;
    return !ward || ward.lit;
  }

  get caveChestOpen(): boolean {
    const cave = this.cave;
    return !!cave?.cleared && cave.index === cave.regions.length - 1
      && Math.abs(this.hero.x - cave.chest.x) < 22 && this.hero.y > cave.chest.y - 13;
  }

  private soundCaveChest(): void {
    if (!this.cave || this.chestSoundPlayed) return;
    this.chestSoundPlayed = true;
    this.soundAt("world-chest", this.cave.chest);
  }

  chooseCaveReward(index: number): boolean {
    const reward = this.cave?.rewards[index];
    if (this.state !== "play" || !this.caveChestOpen || !reward) return false;
    this.caveReward = reward;
    this.syncUpgradeStats();
    this.leaveCave();
    this.events.push("boon");
    this.banner(`FOUND ${reward.name.toUpperCase()}`, "#ffd58c");
    return true;
  }

  leaveCave(): void {
    if (!this.cave) return;
    this.restoreSurface?.();
    this.restoreSurface = null;
    this.cave = null;
    this.showMap = false;
    this.caveMapDrag = null;
    this.cancel();
    this.moveTarget = null;
    this.keys.clear();
    this.banner("BACK ON THE SURFACE", "#a8d7ff");
  }

  private stepClock(): void {
    this.cycleTick++;
    const f = this.cycleTick / CYCLE_FRAMES;
    const nextPhase: DayPhase = f < DUSK_FRAC ? "day" : f < NIGHT_FRAC ? "dusk" : "night";

    if (this.cycleTick === 300 && !this.caveAttempted) {
      this.discoverCave();
    }

    if (this.day >= 2 && this.cycleTick === 650 && !this.edgeEvent) {
      this.spawnEdgeEvent();
    }

    if (nextPhase !== this.phase) {
      this.phase = nextPhase;
      this.events.push(nextPhase === "night" ? "sting-night" : nextPhase === "dusk" ? "sting-dusk" : "sting-dawn");
      if (nextPhase === "dusk") {
        this.banner("DUSK FALLS · HEAD BACK & STOKE THE FIRE", "#ffb347");
      } else if (nextPhase === "night") {
        this.edgeEvent = null;
        this.bossSpawnedTonight = false;
        if (!this.fire.lit) {
          this.fire.lit = true;
          this.fire.fuel = 28;
        }
        this.waveBudget = raidersForNight(this.day);
        this.spawnTimer = 25;
        this.waveClearedTonight = false;
        this.banner(this.day === CINDER_TRIAL_NIGHT ? "NIGHT 10 · THE CINDER TRIAL" : `NIGHT ${this.day} · PROTECT THE LITTLE FIRE`, "#ff4d6d");
      }
    }

    // Accumulate snow during snowfall; rain washes it away quickly, sun melts it slowly
    if (this.weather === "snow") {
      this.snowCover = Math.min(1, this.snowCover + 1 / 900);
    } else if (this.weather === "squall") {
      this.snowCover = Math.max(0, this.snowCover - 1 / 420);
    } else if (this.snowCover > 0) {
      this.snowCover = Math.max(0, this.snowCover - (this.phase === "day" ? 1 / 1800 : 1 / 3600));
    }

    // Fire fuel burn (scales up each day as nights grow colder + weather squalls/snow; reduced by Hearthkeeper pitch resin)
    if (this.fire.lit) {
      const burnMult = Math.max(0.45, 1 - this.upgrades.hearth * 0.16);
      const dayChill = Math.min(2.15, 1 + (this.day - 1) * 0.10);
      const weatherMult = this.weather === "squall" ? 1.32 : this.weather === "snow" ? 1.22 : this.weather === "breeze" ? 1.12 : 1;
      const rate = (this.phase === "night" ? BURN_NIGHT : BURN_DAY) * dayChill * weatherMult * burnMult;
      this.fire.fuel = Math.max(0, this.fire.fuel - rate);
      this.fire.level = this.fire.fuel >= 85 ? 3 : this.fire.fuel >= 45 ? 2 : 1;
      if (this.fire.stoked > 0) this.fire.stoked--;
      if (this.fire.hurtTimer > 0) this.fire.hurtTimer--;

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

      // Steam when rain or snow hits the fire, smoke when it burns low
      const steamy = this.weather === "squall" || (this.weather === "snow" && (this.t & 15) === 0);
      if ((steamy || this.fire.fuel < 20) && (this.t & 7) === 0) {
        this.particles.push({
          x: this.fire.x + (this.rand() - 0.5) * 10,
          y: this.fire.y + (this.rand() - 0.5) * 10,
          z: 10,
          vx: (this.rand() - 0.5) * 0.2,
          vy: (this.rand() - 0.5) * 0.2,
          vz: 0.7 + this.rand() * 0.4,
          size: 3,
          color: steamy ? "#c8d8ea" : "#5a5a62",
          life: 60,
          maxLife: 60,
          kind: "smoke",
        });
      }

      if (this.fire.fuel <= 0) {
        this.endRun("THE LITTLE FIRE WENT OUT", "fire");
        return;
      }
    }

    if (this.phase === "night" && this.waveBudget > 0) {
      if (--this.spawnTimer <= 0) {
        const active = this.enemies.reduce((count, e) => count + Number(e.hp > 0 && !e.isBoss), 0);
        const capacity = 5 + Math.min(3, Math.floor(this.day / 3)) - active;
        if (capacity <= 0) {
          this.spawnTimer = 24;
        } else {
          const rolled = this.day <= 2 ? 1 + Number(this.rand() < 0.45) : 2 + Number(this.day >= 6 && this.rand() < 0.42);
          const pack = Math.min(this.waveBudget, rolled, capacity);
          const bearing = this.rand() * Math.PI * 2;
          if (this.waveBudget === raidersForNight(this.day)) this.events.push("sting-wave");
          for (let k = 0; k < pack; k++) this.spawnWaveEnemy(undefined, bearing);
          this.waveBudget -= pack;
          this.spawnTimer = Math.max(111, 168 - this.day * 5);
          if (!this.bossSpawnedTonight && hasTitan(this.day) && this.waveBudget <= Math.floor(raidersForNight(this.day) * 0.79)) {
            this.bossSpawnedTonight = true;
            const boss = this.spawnBoss();
            this.spawnWaveEnemy("imp", Math.atan2(boss.y, boss.x) + 0.45);
            this.spawnTimer += 145;
          }
        }
      }
    }

    if (this.phase === "night" && this.waveBudget <= 0 && !this.waveClearedTonight && !this.enemies.some(e => e.hp > 0)) {
      this.waveClearedTonight = true;
      this.events.push("sting-cleared");
    }

    if (this.cycleTick >= CYCLE_FRAMES) {
      this.cycleTick = 0;
      this.phase = "day";
      const oldLevel = this.heroLevel;
      this.nightsSurvived++;
      this.day++;
      this.caveEntrance = null;
      this.caveAttempted = false;
      this.discoverCave(false);
      if (this.heroLevel !== oldLevel) this.syncUpgradeStats();
      if (this.nightsSurvived === 1 && this.selectedItem === "standard") this.selectedItem = "trailcoat";
      this.addScore(150 * this.nightsSurvived + Math.round(this.fire.fuel));
      this.hero.hp = Math.min(this.hero.maxHp, this.hero.hp + 35 + (this.caveReward?.heal ?? 0));

      for (const e of this.enemies) {
        this.spawnBurst(e.x, e.y, e.z + 8, "#fff2a0", 6);
      }
      this.enemies = [];
      this.shockwaves = [];
      this.bossSpawnedTonight = false;
      // Age portable Camp Torches at dawn (each burns for 2 nights)
      for (let i = this.torches.length - 1; i >= 0; i--) {
        if (--this.torches[i].nightsLeft <= 0) this.torches.splice(i, 1);
      }

      // Roll daily weather (4-day cycle: clear -> breeze -> snow -> squall) & move Bram to a fresh outer quadrant
      const cycle: readonly WeatherKind[] = ["clear", "breeze", "snow", "squall"];
      this.weather = cycle[(this.day - 1) % cycle.length];
      this.relocateRimNomad();

      if (this.nightsSurvived === SURVIVE_NIGHTS) {
        this.masteredClasses.add(this.heroClass);
        this.events.push("win");
        this.banner("FIVE NIGHTS · HEARTH WARD UNLOCKED! (+500)", "#8dff9a");
        this.addScore(500);
      } else if (this.nightsSurvived === CINDER_TRIAL_NIGHT) {
        this.events.push("win");
        this.banner("TEN NIGHTS · THE CINDER TRIAL IS OVER! (+1000)", "#ffe49e");
        this.addScore(1000);
      } else if (this.nightsSurvived === 1) {
        this.events.push("sting-dawn");
        this.banner("LEVEL 2 · ARMOR UNLOCKED IN HERO", "#ffe49e");
      } else if (this.heroLevel !== oldLevel) {
        this.events.push("sting-dawn");
        this.banner(`DAWN · HERO LEVEL ${this.heroLevel}`, "#ffe49e");
      } else {
        this.events.push("sting-dawn");
        const wNote =
          this.weather === "squall"
            ? " · RAIN SQUALL (+BURN)"
            : this.weather === "snow"
              ? " · SNOWFALL (+CHILL)"
              : this.weather === "breeze"
                ? " · AUTUMN WIND"
                : "";
        const wCol = this.weather === "snow" ? "#d6ecff" : this.weather === "squall" ? "#8fb8ff" : "#a8f4e8";
        this.banner(`DAWN · DAY ${this.day}${wNote}`, wCol);
      }
    }
  }

  private stepHero(): void {
    const h = this.hero;
    const spec = HERO_SPECS[this.heroClass];
    if (h.attackCd > 0) h.attackCd--;
    if (h.swingTimer > 0) h.swingTimer--;
    if (h.hurtTimer > 0) h.hurtTimer--;
    if (h.knockGrace > 0) h.knockGrace--;

    // Flat on back after a boss ground slam: slide out initial knockback, lock move/actions for ~1s.
    if (h.knockdownTimer > 0) {
      h.knockdownTimer--;
      const nx = this.cave ? h.x + h.knockVx : clamp(h.x + h.knockVx, -WORLD_R, WORLD_R);
      const ny = this.cave ? h.y + h.knockVy : clamp(h.y + h.knockVy, -WORLD_R, WORLD_R);
      if (this.canWalkTo(nx, ny, false, h.z) && !this.crossesBridgeRail(h.x, h.y, nx, ny)) {
        h.x = nx;
        h.y = ny;
      } else if (this.canWalkTo(nx, h.y, false, h.z) && !this.crossesBridgeRail(h.x, h.y, nx, h.y)) {
        h.x = nx;
      } else if (this.canWalkTo(h.x, ny, false, h.z) && !this.crossesBridgeRail(h.x, h.y, h.x, ny)) {
        h.y = ny;
      }
      h.knockVx *= 0.84;
      h.knockVy *= 0.84;
      h.z = this.surfaceZ(h.x, h.y, h.z);
      return;
    }

    let mx = 0, my = 0;
    if (this.keys.has("ArrowLeft") || this.keys.has("KeyA")) mx -= 1;
    if (this.keys.has("ArrowRight") || this.keys.has("KeyD")) mx += 1;
    if (this.keys.has("ArrowUp") || this.keys.has("KeyW")) my += 1;
    if (this.keys.has("ArrowDown") || this.keys.has("KeyS")) my -= 1;

    let dragging = false;
    if (mx === 0 && my === 0 && this.dragOrigin && this.dragCurrent && this.dragMoved) {
      const dx = this.dragCurrent.x - this.dragOrigin.x;
      const dy = -(this.dragCurrent.y - this.dragOrigin.y);
      const l = Math.hypot(dx, dy);
      if (l > 4) {
        const k = Math.min(1, l / 28);
        mx = (dx / l) * k;
        my = (dy / l) * k;
        dragging = true;
      }
    } else if (mx === 0 && my === 0 && this.moveTarget) {
      const routed = this.cave
        ? this.caveHeroWaypoint(this.moveTarget.x, this.moveTarget.y)
        : this.bridgeWaypoint(h.x, h.y, this.moveTarget.x, this.moveTarget.y, false) || this.moveTarget;
      const dx = routed.x - h.x;
      const dy = routed.y - h.y;
      const d = Math.hypot(dx, dy);
      if (d < (!this.cave && routed === this.moveTarget ? 6 : 2)) {
        // A cave route waypoint is a step on the way, not the destination.
        if (!this.cave || Math.hypot(this.moveTarget.x - h.x, this.moveTarget.y - h.y) < 2) this.moveTarget = null;
      } else {
        mx = dx / d;
        my = dy / d;
      }
    }

    const previousWalkPhase = h.walkPhase;
    if (mx !== 0 || my !== 0) {
      const startX = h.x, startY = h.y;
      const l = Math.hypot(mx, my) || 1;
      if (l > 1) {
        mx /= l;
        my /= l;
      }
      const spd = spec.speed * this.heroSpeedMult * (this.isDirtPath(h.x, h.y) ? 1.12 : 1);
      const nx = this.cave ? h.x + mx * spd : clamp(h.x + mx * spd, -WORLD_R, WORLD_R);
      const ny = this.cave ? h.y + my * spd : clamp(h.y + my * spd, -WORLD_R, WORLD_R);

      if (this.canWalkTo(nx, ny, false, h.z) && !this.crossesBridgeRail(h.x, h.y, nx, ny)) {
        h.x = nx;
        h.y = ny;
      } else {
        const aroundMouth = dragging && !this.cave ? this.slideAroundBridgeMouth(h.x, h.y, nx - h.x, ny - h.y) : null;
        if (aroundMouth) {
          h.x = aroundMouth.x;
          h.y = aroundMouth.y;
        } else if (this.canWalkTo(nx, h.y, false, h.z) && !this.crossesBridgeRail(h.x, h.y, nx, h.y)) {
          h.x = nx;
        } else if (this.canWalkTo(h.x, ny, false, h.z) && !this.crossesBridgeRail(h.x, h.y, h.x, ny)) {
          h.y = ny;
        } else {
          this.moveTarget = null;
        }
      }

      h.yaw = Math.atan2(mx, my);
      h.walkPhase += 0.28 * Math.min(1, Math.hypot(h.x - startX, h.y - startY) / spd);
    }

    h.z = this.surfaceZ(h.x, h.y, h.z);
    // The rig's feet reach their lowest pose at each sine zero crossing.
    if (Math.floor(previousWalkPhase / Math.PI) < Math.floor(h.walkPhase / Math.PI)) this.stepSound();
    const distFromFire = Math.hypot(h.x, h.y);
    if (distFromFire > this.furthestDist) this.furthestDist = distFromFire;

    // Zone discovery banner
    const zone = this.cave ? this.currentZone : this.zoneAt(h.x, h.y);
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
      const nearEnemy = this.enemies.find(
        (e) =>
          e.hp > 0 &&
          !(this.heroClass === "melee" && e.flying && (e.altitude ?? 0) > 14) &&
          Math.hypot(e.x - h.x, e.y - h.y) <= this.heroAttackRange * 0.92 &&
          this.hasClearAttackLine(e.x, e.y),
      );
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
    const lanternDmgMult = 1 + this.boons.lantern * 0.15;
    for (const n of this.npcs) {
      if (n.sayTimer > 0) n.sayTimer--;
      const d = Math.hypot(this.hero.x - n.fireX, this.hero.y - n.fireY);
      if (n.level > 0) {
        const drain = (100 / (CYCLE_FRAMES * 2.8)) * (1 + (n.level - 1) * 0.28) * fadeMult;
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

    if (this.rimNomad) {
      const nm = this.rimNomad;
      if (nm.sayTimer > 0) nm.sayTimer--;
      const nd = Math.hypot(this.hero.x - nm.fireX, this.hero.y - nm.fireY);
      if (nd < 95 && !nm.discovered) {
        nm.discovered = true;
        this.setRimNomadSay(nm, nm.say, 220);
        this.addScore(60);
      }
      if (nd < 64) {
        nm.yaw = Math.atan2(this.hero.x - nm.x, this.hero.y - nm.y);
        if ((this.t & 15) === 0 && this.hero.hp < this.hero.maxHp) {
          this.hero.hp = Math.min(this.hero.maxHp, this.hero.hp + 1);
        }
      }
      if ((this.t & 7) === 0 && nd < 280) {
        this.particles.push({
          x: nm.fireX + (this.rand() - 0.5) * 5,
          y: nm.fireY + (this.rand() - 0.5) * 5,
          z: nm.fireZ + 3,
          vx: (this.rand() - 0.5) * 0.2,
          vy: (this.rand() - 0.5) * 0.2,
          vz: 0.55 + this.rand() * 0.45,
          size: 2,
          color: this.rand() < 0.5 ? nm.accent : "#ffe066",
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
          tc.cd = 54;
          const dx = foe.x - tc.x, dy = foe.y - tc.y;
          const dist = Math.hypot(dx, dy) || 1;
          const startZ = tc.z + 11;
          const targetZ = foe.z + (foe.flying ? 5 : 8);
          const vz = clamp((targetZ - startZ) / Math.max(4, dist / 5.0), -2.2, 2.2);
          this.projectiles.push({
            id: this.nextId++,
            cls: "magic",
            x: tc.x,
            y: tc.y,
            z: startZ,
            vx: (dx / dist) * 5.0,
            vy: (dy / dist) * 5.0,
            vz,
            damage: Math.round(11 * lanternDmgMult),
            splash: 0,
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
          this.wispCd = Math.max(22, 48 - this.upgrades.wisp * 6 - this.boons.lantern * 3);
          const a = this.t * 0.06;
          const wx = this.fire.x + Math.cos(a) * 28;
          const wy = this.fire.y + Math.sin(a) * 28;
          const dx = target.x - wx, dy = target.y - wy;
          const dist = Math.hypot(dx, dy) || 1;
          const targetZ = target.z + (target.flying ? 5 : 8);
          const vz = clamp((targetZ - 14) / Math.max(4, dist / 5.2), -2.2, 2.2);
          this.projectiles.push({
            id: this.nextId++,
            cls: "magic",
            x: wx,
            y: wy,
            z: 14,
            vx: (dx / dist) * 5.2,
            vy: (dy / dist) * 5.2,
            vz,
            damage: Math.round((10 + this.upgrades.wisp * 3) * lanternDmgMult),
            splash: 20,
            life: 36,
            color: "#2ee6c8",
            fromWisp: true,
          });
        }
      }
    }
  }

  /** Spawn a friendly penguin from the river/woods to come cozy up by the campfire. */
  spawnPenguin(): Penguin {
    // Prefer arriving from the riverbank side so they waddle/swim up to camp
    const useRiver = this.rand() < 0.7;
    let x: number, y: number;
    if (useRiver) {
      x = (this.rand() - 0.5) * 220;
      y = this.riverCenterY(x);
    } else {
      const a = this.rand() * Math.PI * 2;
      const r = 155 + this.rand() * 45;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
    }
    // Pick a cozy spot angle biased toward the penguin's arrival side and away from the tent & peers
    const arrivalAng = Math.atan2(y - this.fire.y, x - this.fire.x);
    let spotAngle = arrivalAng;
    for (let tries = 0; tries < 12; tries++) {
      const spread = tries < 6 ? 1.15 : Math.PI;
      const cand = arrivalAng + (this.rand() * 2 - 1) * spread;
      const sx = Math.cos(cand) * 28;
      const sy = Math.sin(cand) * 28;
      const nearTent = Math.hypot(sx - this.tent.x, sy - this.tent.y) < 26;
      const nearPeer = this.penguins.some((p) => Math.hypot(Math.cos(p.spotAngle) * p.spotDist - sx, Math.sin(p.spotAngle) * p.spotDist - sy) < 16);
      if (!nearTent && !nearPeer) { spotAngle = cand; break; }
    }
    const p: Penguin = {
      id: this.nextId++,
      x,
      y,
      z: this.surfaceZ(x, y),
      yaw: Math.atan2(-x, -y),
      state: "approach",
      spotAngle,
      spotDist: 24 + this.rand() * 9,
      cozyTimer: 480 + Math.floor(this.rand() * 360),
      carryingEmber: false,
      waddlePhase: this.rand() * Math.PI * 2,
      hopTimer: 0,
      homeX: x,
      homeY: y,
    };
    this.penguins.push(p);
    return p;
  }

  /** Penguins swim freely through water, but stay outside fire pits, tent, and solid rocks. */
  private isPenguinBlocked(x: number, y: number): boolean {
    if (Math.hypot(x - this.fire.x, y - this.fire.y) < 18) return true;
    for (const n of this.npcs) {
      if (Math.hypot(x - n.fireX, y - n.fireY) < 14) return true;
    }
    if (this.rimNomad && Math.hypot(x - this.rimNomad.fireX, y - this.rimNomad.fireY) < 14) return true;
    if (this.isWater(x, y)) return false;
    return this.isEnemyBlocked(x, y);
  }

  /** Advance a penguin toward (tx, ty), skirting cleanly around fire pits, rocks, and tent. */
  private movePenguinToward(p: Penguin, tx: number, ty: number, spd: number): void {
    const dx = tx - p.x, dy = ty - p.y;
    const dist = Math.hypot(dx, dy) || 1;
    const baseAng = Math.atan2(dy, dx);
    const nx = clamp(p.x + (dx / dist) * spd, -WORLD_R, WORLD_R);
    const ny = clamp(p.y + (dy / dist) * spd, -WORLD_R, WORLD_R);
    const look = Math.min(dist, Math.max(spd * 4, 8));
    const aheadX = clamp(p.x + Math.cos(baseAng) * look, -WORLD_R, WORLD_R);
    const aheadY = clamp(p.y + Math.sin(baseAng) * look, -WORLD_R, WORLD_R);
    if (!this.isPenguinBlocked(nx, ny) && !this.isPenguinBlocked(aheadX, aheadY)) {
      p.x = nx;
      p.y = ny;
      p.yaw = Math.atan2(dx, dy);
      return;
    }
    // Choose a consistent tangent side curving away from the fire pit / obstacle
    const cross = (this.fire.x - p.x) * dy - (this.fire.y - p.y) * dx;
    const pref: 1 | -1 = Math.abs(cross) > 1 ? (cross > 0 ? 1 : -1) : ((p.id & 1) === 0 ? 1 : -1);
    const offsets = [0.65 * pref, 1.05 * pref, 1.45 * pref, 1.85 * pref, -0.85 * pref, -1.45 * pref, 2.25 * pref, -2.25 * pref];
    for (const off of offsets) {
      const sx = clamp(p.x + Math.cos(baseAng + off) * spd, -WORLD_R, WORLD_R);
      const sy = clamp(p.y + Math.sin(baseAng + off) * spd, -WORLD_R, WORLD_R);
      if (!this.isPenguinBlocked(sx, sy)) {
        p.yaw = Math.atan2(sx - p.x, sy - p.y);
        p.x = sx;
        p.y = sy;
        return;
      }
    }
  }

  private stepPenguins(): void {
    // Periodically invite cozy campfire penguins when the fire is warm (snow draws them in faster!)
    if (this.fire.lit && this.fire.fuel >= 20 && this.penguins.length < MAX_PENGUINS) {
      if (--this.penguinSpawnCd <= 0) {
        const nightSlow = this.phase === "night" ? 1.8 : 1;
        const snowBoost = this.weather === "snow" || this.snowCover > 0.25 ? 0.65 : 1;
        this.spawnPenguin();
        this.penguinSpawnCd = Math.round((420 + this.rand() * 360) * nightSlow * snowBoost);
      }
    }

    for (let i = this.penguins.length - 1; i >= 0; i--) {
      const p = this.penguins[i];
      const waddleBefore = p.waddlePhase;
      if (p.hopTimer > 0) p.hopTimer--;

      const dHero = Math.hypot(this.hero.x - p.x, this.hero.y - p.y);
      const nearDanger = this.enemies.some((e) => e.hp > 0 && Math.hypot(e.x - p.x, e.y - p.y) < 44);

      if (p.state === "approach") {
        if (!this.fire.lit || this.fire.fuel < 14 || nearDanger) {
          p.state = "leave";
          continue;
        }
        const tx = this.fire.x + Math.cos(p.spotAngle) * p.spotDist;
        const ty = this.fire.y + Math.sin(p.spotAngle) * p.spotDist;
        const dx = tx - p.x, dy = ty - p.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= 5) {
          p.state = "cozy";
          p.hopTimer = 18;
          this.soundAt("penguin-chirp", p);
          p.yaw = Math.atan2(this.fire.x - p.x, this.fire.y - p.y);
        } else {
          const inWater = this.isWater(p.x, p.y);
          const spd = inWater ? 1.05 : 0.78;
          this.movePenguinToward(p, tx, ty, spd);
          p.waddlePhase += inWater ? 0.16 : 0.24;
        }
      } else if (p.state === "cozy") {
        // Face the hearth and warm flippers
        p.yaw = Math.atan2(this.fire.x - p.x, this.fire.y - p.y);
        p.cozyTimer--;
        if (dHero < 22 && p.hopTimer === 0 && (this.t & 31) === 0) {
          p.hopTimer = 18;
          this.soundAt(this.soundRand() < 0.5 ? "penguin-chirp" : "penguin-flap", p);
        } else if (p.hopTimer === 0 && this.rand() < 0.004) {
          p.hopTimer = 16;
          this.soundAt("penguin-chirp", p);
        }
        if (nearDanger || !this.fire.lit || this.fire.fuel < 15) {
          p.state = "leave";
          p.hopTimer = 16;
          this.soundAt("penguin-noot", p);
          this.pops.push({ text: "NOOT!", color: "#c7e4ff", x: p.x, y: p.y, z: p.z + 18, life: 36 });
        } else if (p.cozyTimer <= 0) {
          p.state = "leave";
          // Sometimes snatch a tiny glowing ember on the way out (never extinguishes a low fire)
          if (this.fire.fuel >= 28 && this.rand() < 0.45) {
            p.carryingEmber = true;
            p.hopTimer = 20;
            this.fire.fuel = Math.max(20, this.fire.fuel - 3);
            this.soundAt("penguin-snicker", p);
            this.pops.push({ text: "EMBER THIEF!", color: "#ffb347", x: p.x, y: p.y, z: p.z + 20, life: 52 });
            this.spawnBurst(p.x, p.y, p.z + 10, "#ffb347", 6);
          }
        }
      } else {
        // Leaving camp back toward the river/woods
        if (p.carryingEmber) {
          // Hero can playfully shoo/intercept an ember-carrying penguin to reclaim the ember
          if (dHero < 20) {
            p.carryingEmber = false;
            p.hopTimer = 22;
            this.fire.fuel = Math.min(this.fire.maxFuel, this.fire.fuel + 3);
            this.addScore(25);
            this.events.push("ember-reclaim");
            this.soundAt("penguin-noot", p);
            this.pops.push({ text: "NOOT! +3 FIRE", color: "#fff2a0", x: p.x, y: p.y, z: p.z + 20, life: 50 });
            this.spawnBurst(p.x, p.y, p.z + 10, "#fff2a0", 8);
          } else if (!this.calm && (this.t & 7) === 0) {
            // Trailing sparks from the ember in its beak
            this.particles.push({
              x: p.x + Math.sin(p.yaw) * 6,
              y: p.y + Math.cos(p.yaw) * 6,
              z: p.z + 10,
              vx: (this.rand() - 0.5) * 0.25,
              vy: (this.rand() - 0.5) * 0.25,
              vz: 0.45 + this.rand() * 0.3,
              size: 2,
              color: this.rand() < 0.5 ? "#ffb347" : "#fff2a0",
              life: 20,
              maxLife: 20,
              kind: "ember",
            });
          }
        }

        const dx = p.homeX - p.x, dy = p.homeY - p.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= 12 || Math.hypot(p.x, p.y) > 280) {
          this.penguins.splice(i, 1);
          continue;
        }
        const inWater = this.isWater(p.x, p.y);
        const spd = (p.carryingEmber ? 0.92 : 0.84) * (inWater ? 1.25 : 1);
        this.movePenguinToward(p, p.homeX, p.homeY, spd);
        p.waddlePhase += inWater ? 0.18 : 0.28;
      }

      const wet = this.isWater(p.x, p.y);
      p.z = wet ? -2.2 : this.surfaceZ(p.x, p.y);
      if (wet && p.wet === false) this.soundAt("penguin-splash", p);
      p.wet = wet;
      // Little flipper-feet pats for penguins waddling close by.
      if (!wet && p.state !== "cozy" && dHero < 70 && Math.floor(p.waddlePhase / Math.PI) !== Math.floor(waddleBefore / Math.PI)) {
        this.soundAt("penguin-pat", p);
      }
    }
  }

  private hasClearAttackLine(x: number, y: number): boolean {
    return this.caveLineIsClear(this.hero.x, this.hero.y, x, y);
  }

  private caveLineIsClear(fromX: number, fromY: number, toX: number, toY: number): boolean {
    const cave = this.cave;
    if (!cave) return true;
    const dx = toX - fromX, dy = toY - fromY;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 2));
    const closedGateY = this.cavePathOpen ? Infinity : cave.regions[cave.index].gateY - CAVE_TILE;
    for (let i = 1; i <= steps; i++) {
      if (this.caveSolidAt(fromX + dx * i / steps, fromY + dy * i / steps, closedGateY, false, false)) return false;
    }
    return true;
  }

  /**
   * Whether (x, y) is rock or a solid prop. `walking` adds cliff lips (a
   * climber goes over them); `bodies` adds the small furniture a walker bumps
   * into but a shot flies past: braziers, pots, ward stones, crystals, arch legs.
   */
  private caveSolidAt(x: number, y: number, closedGateY: number, walking = true, bodies = true, z?: number): boolean {
    const { world, scenery } = this.cave!;
    const key = caveTileKey(x, y);
    if (y >= closedGateY || !world.floor.has(key)) return true;
    if (walking && onCliffLip(world.floor, x, y, world.decks, z)) return true;
    // Up on a bridge deck, the props on the passage floor below are out of the way.
    const deck = world.decks.get(key);
    if (deck && z !== undefined && z >= deck.z - CAVE_STEP) return false;
    for (const wall of nearbyCaveScenery(scenery.secrets, y, 12)) {
      if (wall.hits > 0 && Math.abs(x - wall.x) < 5 && Math.abs(y - wall.y) <= 12) return true;
    }
    for (const pillar of nearbyCaveScenery(scenery.pillars, y, 14)) {
      if (Math.hypot(x - pillar.x, y - pillar.y) < pillar.radius) return true;
    }
    for (const spring of nearbyCaveScenery(scenery.springs, y, 9)) {
      if (spring.kind === "fountain" && Math.abs(x - spring.x) < 9 && Math.abs(y - spring.y) < 9) return true;
    }
    for (const ruin of nearbyCaveScenery(scenery.ruins, y, 9)) {
      const radius = ruin.kind === "column" ? 4 : ruin.kind === "fountain" ? 9 : 0;
      if (Math.abs(x - ruin.x) < radius && Math.abs(y - ruin.y) < radius) return true;
      // The arch's two legs; the way through stays open.
      if (bodies && ruin.kind === "arch" && Math.abs(Math.abs(x - ruin.x) - 8) < 3 && Math.abs(y - ruin.y) < 3.5) return true;
    }
    return bodies && caveBodyAt(this.cave!, x, y);
  }

  /** Cheap per-tile veto for cave routing: closed encounter gates and the flooded crossing. */
  private caveTileOpen(column: number, row: number): boolean {
    const cave = this.cave!;
    const key = caveCellKey(column, row);
    if (cave.blocked.has(key) || cave.potTiles.get(key)?.broken === false) return false;
    const y = row * CAVE_TILE + CAVE_TILE / 2;
    const { sluice } = cave;
    if (!sluice.drained && y >= sluice.crossingY && y < cave.regions[sluice.index].gateY) return false;
    return this.cavePathOpen || y < cave.regions[cave.index].gateY - CAVE_TILE;
  }

  /** `goalZ` picks the level at a goal under a bridge: the deck or the passage. */
  private caveRouteStamp(goalX: number, goalY: number, goalZ: number): string {
    const cave = this.cave!;
    const key = caveTileKey(goalX, goalY);
    const deck = cave.world.decks.get(key);
    const up = !!deck && goalZ >= deck.z - CAVE_STEP;
    return `${key}|${up}|${cave.index}|${this.cavePathOpen}|${cave.sluice.drained}|${cave.collapses}`;
  }

  /**
   * Where to head next toward (tx, ty) in the cavern: straight there when it's
   * near, otherwise along the tread route, so taps onto ledges and pits take
   * the ramp instead of grinding against the lip.
   */
  private caveHeroWaypoint(tx: number, ty: number): { x: number; y: number } {
    const cave = this.cave!;
    const { floor, decks } = cave.world;
    const hero = this.hero;
    // A tap on a bridge means the level the hero is on: the deck from up there, the passage from below.
    const stamp = this.caveRouteStamp(tx, ty, hero.z);
    if (stamp !== this.heroFlowStamp) {
      this.heroFlowStamp = stamp;
      // A tapped route steps round pressure plates and cracked flags; walking onto one is the player's own doing.
      const avoid = cave.trapAvoid;
      this.heroFlow.build(floor, tx, ty, 48, (c, r) => this.caveTileOpen(c, r) && !avoid.has(caveCellKey(c, r)), decks, hero.z);
    }
    return this.heroFlow.next(floor, hero.x, hero.y, 2, decks, hero.z) ?? { x: tx, y: ty };
  }

  /** Foes route toward the hero over treads; rebuilt as the hero changes tile. */
  private caveFoeWaypoint(x: number, y: number, climber = false, z?: number): { x: number; y: number } | null {
    const { floor, decks } = this.cave!.world;
    const hero = this.hero;
    const stamp = this.caveRouteStamp(hero.x, hero.y, hero.z);
    if (climber) {
      if (stamp !== this.climbFlowStamp && (this.t - this.climbFlowTick >= 10 || !this.climbFlow.dist.size)) {
        this.climbFlowStamp = stamp;
        this.climbFlowTick = this.t;
        this.climbFlow.build(floor, hero.x, hero.y, 64, (c, r) => this.caveTileOpen(c, r), decks, hero.z);
      }
      return this.climbFlow.next(floor, x, y, 2, decks, z);
    }
    // Long enough to walk a balcony's length to its stair and back; rebuilt at
    // most every 10 ticks while the hero moves.
    if (stamp !== this.foeFlowStamp && (this.t - this.foeFlowTick >= 10 || !this.foeFlow.dist.size)) {
      this.foeFlowStamp = stamp;
      this.foeFlowTick = this.t;
      this.foeFlow.build(floor, hero.x, hero.y, 64, (c, r) => this.caveTileOpen(c, r), decks, hero.z);
    }
    return this.foeFlow.next(floor, x, y, 2, decks, z);
  }

  /** `z` is the walker's height in the cavern: it decides whether a bridge deck or the passage under it is underfoot. */
  canWalkTo(x: number, y: number, climber = false, z?: number): boolean {
    const cave = this.cave;
    if (cave) {
      const { sluice } = cave;
      if (!sluice.drained && y >= sluice.crossingY && y < cave.regions[sluice.index].gateY) return false;
      const closedGateY = this.cavePathOpen ? Infinity : cave.regions[cave.index].gateY - CAVE_TILE;
      return !this.caveSolidAt(x, y, closedGateY, !climber, true, z);
    }
    if (this.isWater(x, y)) return false;
    if (Math.hypot(x - this.fire.x, y - this.fire.y) < 13) return false;
    if (Math.hypot(x - this.tent.x, y - this.tent.y) < 20) return false;
    for (const n of this.npcs) {
      if (Math.hypot(x - n.fireX, y - n.fireY) < 11) return false;
      if (Math.hypot(x - n.x, y - n.y) < 9) return false;
    }
    if (this.rimNomad) {
      if (Math.hypot(x - this.rimNomad.fireX, y - this.rimNomad.fireY) < 11) return false;
      if (Math.hypot(x - this.rimNomad.x, y - this.rimNomad.y) < 9) return false;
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
              ? (r.variant === 1 ? 13 : (r.variant === 4 ? 12 : 8.5) * r.scale)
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
    if (this.isCaveEntranceBlocked(x, y)) return false;
    return true;
  }

  /**
   * Overworld cave entrance arch collider: blocks the two stone pillars and the
   * dark cave hollow / back wall while leaving the front threshold (entrance.x, entrance.y)
   * walkable so the hero can step right into the portal mouth.
   */
  isCaveEntranceBlocked(x: number, y: number): boolean {
    for (const entrance of this.caveEntrances) {
      const dx = Math.abs(x - entrance.x);
      const dy = y - entrance.y;
      if (dx > 38 || Math.abs(dy) > 30) continue;
      // Left and right stone arch jambs (±22, radius 13)
      if (Math.hypot(dx - 22, dy) < 13) return true;
      // Rear rock wall / sealed cave hollow behind the threshold
      if (dy > 2.5 && dy < 22 && dx < 24) return true;
    }
    return false;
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
          this.events.push("wood-pickup");
          this.drops.splice(i, 1);
        }
      }
    }
  }

  /** Plates, dart walls, doorway spikes and the boulder: the hero and foes both set them off, and both get hurt. */
  private stepCaveTraps(): void {
    const cave = this.cave!;
    const hero = this.hero;
    const foes: (TrapWalker & { foe: Enemy })[] = [];
    for (const e of this.enemies) {
      if (e.hp > 0 && !e.flying && !e.nest && !e.isBoss) foes.push({ id: e.id, x: e.x, y: e.y, z: e.z, foe: e });
    }
    stepCaveTraps(cave.traps, this.animT, {
      hero: { id: -1, x: hero.x, y: hero.y, z: hero.z },
      foes,
      strike: (walker, trap, kx, ky) => this.trapStrike(walker as TrapWalker & { foe?: Enemy }, trap, kx, ky),
      collapse: trap => {
        // The flags drop: the floor itself lowers, so walking, routing and the baked chunks all follow.
        trap.lane.forEach((cell, i) => {
          const key = caveTileKey(cell.x, cell.y);
          const ground = cave.world.floor.get(key);
          if (ground) ground.z = cell.z - trap.drops[i];
          cave.trapAvoid.delete(key);
          this.spawnBurst(cell.x + 6, cell.y + 6, cell.z, "#8a7a6a", 5);
        });
        cave.collapses++;
        if (!this.calm) this.shake = Math.max(this.shake, 3.5);
      },
      cue: (event, at) => {
        this.soundAt(event, at);
        if (event === "trap-crash") {
          this.spawnBurst(at.x, at.y, at.z + 6, "#8a7a6a", 16);
          if (!this.calm) this.shake = Math.max(this.shake, 4);
        } else if (event === "trap-rumble" && !this.calm) this.shake = Math.max(this.shake, 2);
      },
    });
  }

  private trapStrike(walker: TrapWalker & { foe?: Enemy }, trap: CaveTrap, kx: number, ky: number): void {
    const damage = TRAP_DAMAGE[trap.kind];
    if (walker.foe) {
      this.damageEnemy(walker.foe, damage.foe, kx, ky, false);
      return;
    }
    const hero = this.hero;
    if (this.state !== "play" || hero.hurtTimer > 0) return;
    const taken = this.damageToHero(damage.hero, 1);
    hero.hp = Math.max(0, hero.hp - taken);
    hero.hurtTimer = 18;
    this.events.push("hero-hurt");
    if (!this.calm) this.shake = Math.max(this.shake, trap.kind === "boulder" ? 5 : 2.5);
    this.pops.push({ text: `-${taken} HP`, color: "#ff4d6d", x: hero.x, y: hero.y, z: hero.z + 22, life: 45 });
    if (hero.hp <= 0) {
      this.endRun("FALLEN IN THE CAVERN", "hero");
      return;
    }
    if (trap.kind === "boulder") this.knockHeroDown(hero.x - kx, hero.y - ky);
    else if (trap.kind === "collapse") this.pops.push({ text: "THE FLOOR GAVE WAY!", color: "#ffd36b", x: hero.x, y: hero.y, z: hero.z + 34, life: 55 });
  }

  private stepCaveDrips(): void {
    const cave = this.cave;
    if (!cave) return;
    for (const drip of nearbyCaveScenery(cave.scenery.drips, this.hero.y, 110)) {
      if (caveDripCycle(this.animT, drip.phase) !== CAVE_DRIP_LAND_TICK) continue;
      if (Math.hypot(drip.x - this.hero.x, drip.y - this.hero.y) > 110) continue;
      if (cave.sluice.drained && cave.sluice.lakeCells.has(caveTileKey(drip.x, drip.y))) continue;
      const variant = (this.animT + drip.phase) % 3;
      this.soundAt(variant === 0 ? "water-drop-deep" : "water-drop-light", drip);
    }
  }

  private stepEnemyCall(): void {
    if (this.state !== "play" || this.animT < this.nextEnemyCall) return;
    this.nextEnemyCall = this.animT + 24;
    let nearest: Enemy | undefined;
    let range = 175;
    for (const foe of this.enemies) {
      if (foe.hp <= 0 || foe.dormant || foe.nest || foe.windup || foe.lungeTell || foe.slamWindup || foe.caveAttack || foe.swoopPhase === "dive") continue;
      const distance = Math.hypot(foe.x - this.hero.x, foe.y - this.hero.y);
      if (distance >= range) continue;
      nearest = foe;
      range = distance;
    }
    if (!nearest) return;
    this.nextEnemyCall = this.animT + 105 + (this.animT + nearest.id * 17) % 83;
    this.soundAt(nearest.flying ? "foe-ambient-bat" : nearest.kind === "titan" || nearest.kind === "brute"
      ? "foe-ambient-heavy" : "foe-ambient-growl", nearest);
  }

  /** Now and then, a distant bird, owl, gust, thunderclap or settling rock somewhere around the hero. */
  private stepSoundscape(): void {
    if (this.state !== "play" || this.animT < this.nextAmbientCallAt) return;
    const zone = this.cave ? this.currentZone : this.zoneAt(this.hero.x, this.hero.y);
    const pick = nextAmbientCall({
      space: this.acousticSpace,
      phase: this.phase,
      weather: this.weather,
      wooded: zone === "woods" || zone === "hollow",
    }, this.soundRand);
    this.nextAmbientCallAt = this.animT + pick.wait;
    if (!pick.call) return;
    this.soundAt(pick.call, {
      x: this.hero.x + Math.cos(pick.angle) * pick.distance,
      y: this.hero.y + Math.sin(pick.angle) * pick.distance,
    });
  }

  private nextHeartbeatAt = 0;
  private nextSputterAt = 0;

  /**
   * Warnings you hear before you see: a heartbeat under 30% health that
   * quickens as it falls, and the campfire sputtering when it runs low.
   */
  private stepWarnings(): void {
    if (this.state !== "play" || this.cozyMode) return;
    const hero = this.hero;
    const health = hero.hp / hero.maxHp;
    if (hero.hp > 0 && health < 0.3 && this.animT >= this.nextHeartbeatAt) {
      this.events.push("heartbeat");
      this.nextHeartbeatAt = this.animT + Math.round(40 + 100 * health);
    }
    const fire = this.fire;
    if (!this.cave && fire.lit && fire.fuel > 0 && fire.fuel < fire.maxFuel * 0.2 && this.animT >= this.nextSputterAt) {
      this.soundAt("fire-sputter", fire);
      this.nextSputterAt = this.animT + 150 + Math.round(this.soundRand() * 110);
    }
  }

  private stepSound(): void {
    const h = this.hero;
    const cave = this.cave;
    if (cave) {
      const key = caveTileKey(h.x, h.y);
      const deck = cave.world.decks.get(key);
      const wet = (!deck || h.z < deck.z - 2) && !(cave.sluice.drained && cave.sluice.lakeCells.has(key)) &&
        Array.from(nearbyCaveScenery(cave.scenery.water, h.y, CAVE_TILE)).some(cell => caveTileKey(cell.x, cell.y) === key);
      this.soundAt(wet ? "step-water" : "step-stone", h);
    } else if (this.bridgeDeckAt(h.x, h.y).onBridge) {
      this.soundAt("step-wood", h);
    } else {
      const zone = this.zoneAt(h.x, h.y);
      this.soundAt(this.isWater(h.x, h.y) ? "step-water" : this.snowDepthAt(h.x, h.y) > 0.35 ? "step-snow"
        : zone === "ruins" ? "step-stone" : zone === "crags" ? "step-gravel"
        : zone === "woods" || zone === "hollow" ? "step-grass" : "step-dirt", h);
    }
  }

  private stepProjectiles(): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      if (!this.caveLineIsClear(p.x, p.y, p.x + p.vx, p.y + p.vy)) {
        this.soundAt(p.cls === "magic" ? "impact-magic" : "impact-stone", p);
        this.projectiles.splice(i, 1);
        continue;
      }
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
          color: p.forged ? "#ffad58" : "#2ee6c8",
          life: 14,
          maxLife: 14,
          kind: "spark",
        });
      }

      const room = this.caveRoom;
      const pot = room?.pots.find(pot => !pot.broken && Math.hypot(p.x - pot.x, p.y - pot.y) < 7 &&
        this.caveLineIsClear(p.x, p.y, pot.x, pot.y));
      if (pot) {
        this.breakCavePot(pot);
        this.projectiles.splice(i, 1);
        continue;
      }
      let hit = false;
      const fromHero = !p.fromWisp;
      const fromTurret = Boolean(p.fromWisp);
      for (const e of this.enemies) {
        if (e.hp <= 0 || p.piercedFoe === e.id) continue;
        if (Math.hypot(e.x - p.x, e.y - p.y) <= 16 && this.caveLineIsClear(p.x, p.y, e.x, e.y)) {
          hit = true;
          if (p.splash > 0 && !p.fromWisp) this.soundAt("impact-magic", p);
          const l = Math.hypot(p.vx, p.vy) || 1;
          this.damageEnemy(e, p.damage, p.vx / l, p.vy / l, fromHero, fromTurret);
          if (p.splash > 0) {
            for (const other of this.enemies) {
              if (other === e || other.hp <= 0) continue;
              if (Math.hypot(other.x - p.x, other.y - p.y) <= p.splash &&
                this.caveLineIsClear(p.x, p.y, other.x, other.y)) {
                this.damageEnemy(other, Math.round(p.damage * 0.65), p.vx / l, p.vy / l, fromHero, fromTurret);
              }
            }
          }
          if (p.pierce && p.piercedFoe === undefined) {
            p.piercedFoe = e.id;
            p.damage = Math.round(p.damage * 0.75);
            hit = false;
          }
          break;
        }
      }

      if (hit || p.life <= 0) {
        this.projectiles.splice(i, 1);
      }
    }
  }

  private isEnemyBlocked(x: number, y: number, climber = false, z?: number): boolean {
    if (this.cave) return !this.canWalkTo(x, y, climber, z);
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
              ? (r.variant === 1 ? 13 : (r.variant === 4 ? 12 : 8.5) * r.scale)
              : r.kind === "crystal"
                ? 7.5 * r.scale
                : 9.5 * r.scale;
      if (Math.hypot(x - r.x, y - r.y) < rad) return true;
    }
    if (this.isCaveEntranceBlocked(x, y)) return true;
    return false;
  }

  private knockHeroDown(x: number, y: number): void {
    const hero = this.hero;
    if (hero.knockGrace > 0) return;
    this.soundAt("body-fall", hero);
    const distance = Math.hypot(hero.x - x, hero.y - y);
    const dx = distance > 0.1 ? (hero.x - x) / distance : 0;
    const dy = distance > 0.1 ? (hero.y - y) / distance : -1;
    hero.knockdownTimer = 45;
    hero.knockGrace = 150;
    hero.knockVx = dx * 3.4;
    hero.knockVy = dy * 3.4;
    hero.yaw = Math.atan2(-dx, -dy);
    this.moveTarget = null;
    this.pops.push({ text: "KNOCKED DOWN!", color: "#ff7242", x: hero.x, y: hero.y, z: hero.z + 28, life: 55 });
  }

  private stepCaveBoss(e: Enemy, distance: number): boolean {
    const boss = e.caveBoss!;
    if (e.caveDazed && e.caveDazed > 0) e.caveDazed--;
    if (e.caveAttack) {
      const attack = e.caveAttack;
      if (--attack.remaining > 0) return true;
      e.caveAttack = undefined;
      this.soundAt("foe-titan-slam", attack);
      this.spawnBurst(attack.x, attack.y, 5, boss.color, 14);
      // A ring of force spreads from where the blow lands; a charge or a cross
      // only kicks one up where it starts, and the wave the renderer runs along
      // the struck area carries the rest.
      const spread = attack.shape === "line" || attack.shape === "cross" ? 26 : attack.reach;
      this.shockwaves.push({ x: attack.x, y: attack.y, z: this.surfaceZ(attack.x, attack.y), r: 4, maxR: spread, life: 20, maxLife: 20, color: boss.color });
      if (!this.calm) this.shake = Math.max(this.shake, attack.shape === "mark" ? 2.5 : 4);
      let stoppedByHero = false;
      if (attack.shape === "line") {
        for (let step = 6; step <= attack.reach; step += 6) {
          const x = attack.x + attack.dx * step, y = attack.y + attack.dy * step;
          if (Math.hypot(x - this.hero.x, y - this.hero.y) < 18) {
            stoppedByHero = true;
            break;
          }
          if (!this.canWalkTo(x, y)) break;
          e.x = x;
          e.y = y;
        }
      }
      const hit = caveAttackHits(attack, this.hero.x, this.hero.y, this.hero.z);
      if (hit) {
        const damage = this.damageToHero(e.damage, this.heroClass === "melee" ? 0.85 : 1);
        this.hero.hp = Math.max(0, this.hero.hp - damage);
        this.hero.hurtTimer = 18;
        this.events.push("hero-hurt");
        this.pops.push({ text: `-${damage} HP`, color: "#ff4d6d", x: this.hero.x, y: this.hero.y, z: 20, life: 45 });
        if (this.hero.hp <= 0) {
          this.endRun("FALLEN IN THE CAVERN", "hero");
          return true;
        }
        this.knockHeroDown(attack.x, attack.y);
      }
      // A charge that ran into rock leaves the boss reeling and open.
      if (attack.blocked && !stoppedByHero) {
        e.caveDazed = CAVE_BOSS_DAZE;
        e.caveCombo = 0;
        e.slamRecover = boss.recovery + CAVE_BOSS_DAZE;
        e.slamCd = e.enraged ? 55 : 125;
        this.spawnBurst(e.x + attack.dx * 8, e.y + attack.dy * 8, e.z + 14, "#8a7a6a", 12);
        this.pops.push({ text: "STAGGERED!", color: "#ffd36b", x: e.x, y: e.y, z: e.z + 46, life: 50 });
        if (!this.calm) this.shake = Math.max(this.shake, 5);
        return true;
      }
      // Phase two: a missed blow chains straight into one shaped to catch the dodge.
      const next = e.enraged && !hit
        ? caveBossFollowUp(boss, attack, e.caveCombo ?? 0, e.x, e.y, this.hero.x, this.hero.y)
        : null;
      if (next) {
        e.caveCombo = (e.caveCombo ?? 0) + 1;
        this.beginCaveAttack(e, next);
        return true;
      }
      e.caveCombo = 0;
      e.slamRecover = boss.recovery;
      e.slamCd = e.enraged ? 55 : 125;
      return true;
    }
    if ((e.slamRecover ?? 0) > 0) {
      e.slamRecover!--;
      return true;
    }
    e.slamCd = Math.max(0, (e.slamCd ?? 0) - 1);
    if (e.slamCd > 0 || distance > boss.reach + 15) return false;
    const count = e.caveMoveCount ?? 0;
    const attack = planCaveBossAttack(boss, count, e.x, e.y, this.hero.x, this.hero.y);
    // A ground blow can't reach a hero on another level: walk up to them instead.
    const heroLevel = this.hero.z, ownLevel = e.z;
    if (caveGroundBlow(attack.shape) && Math.abs(heroLevel - ownLevel) > CAVE_STEP) return false;
    e.caveMoveCount = count + 1;
    this.beginCaveAttack(e, attack);
    return true;
  }

  /** Face a blow, stamp the floor level it travels on, and cut a charge short at the first rock. */
  private beginCaveAttack(e: Enemy, attack: CaveBossAttack): void {
    e.yaw = Math.atan2(attack.dx, attack.dy);
    attack.z = this.surfaceZ(e.x, e.y);
    if (attack.shape === "line") {
      for (let step = 6; step <= attack.reach; step += 6) {
        if (!this.canWalkTo(e.x + attack.dx * step, e.y + attack.dy * step)) {
          attack.reach = step - 6;
          attack.blocked = true;
          break;
        }
      }
    }
    e.caveAttack = attack;
    this.soundAt("foe-titan-tell", e);
  }

  private stepEnemies(): void {
    this.stepFoeShots();
    if (this.state !== "play") return;
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.hp <= 0) {
        this.enemies.splice(i, 1);
        continue;
      }
      if (e.hitFlash > 0) e.hitFlash--;
      if (e.attackCd > 0) e.attackCd--;
      if (e.aggroTimer && e.aggroTimer > 0) e.aggroTimer--;
      if (e.lungeTimer && e.lungeTimer > 0) e.lungeTimer--;
      if (e.warded && e.warded > 0) e.warded--;
      if (e.lungeCd && e.lungeCd > 0) e.lungeCd--;
      if (e.chargeTimer && e.chargeTimer > 0) e.chargeTimer--;
      if (e.chargeCd && e.chargeCd > 0) e.chargeCd--;
      if (e.kitedTicks && e.kitedTicks > 0 && (this.t & 3) === 0) e.kitedTicks--;

      const dHero = Math.hypot(this.hero.x - e.x, this.hero.y - e.y);
      const dFire = this.cave ? Infinity : Math.hypot(this.fire.x - e.x, this.fire.y - e.y);

      if (e.nest) {
        // A burrow wakes when the hero comes into the room and keeps two imps out at most.
        if (dHero < 200 && --e.nest.timer <= 0) {
          e.nest.timer = 260;
          const brood = this.enemies.filter(o => o.parentId === e.id && o.hp > 0).length;
          if (brood < 2) {
            const imp = this.spawnWaveEnemy("imp");
            const a = this.rand() * Math.PI * 2;
            const x = e.x + Math.cos(a) * 10, y = e.y + Math.sin(a) * 10;
            Object.assign(imp, this.canWalkTo(x, y) ? { x, y } : { x: e.x, y: e.y }, { parentId: e.id, aggroTimer: 120 });
            imp.z = this.surfaceZ(imp.x, imp.y);
            this.spawnBurst(e.x, e.y, e.z + 6, "#c98a5a", 7);
          }
        }
        continue;
      }
      if (e.dormant) {
        if (--e.dormant > 0 && dHero > 84 && (e.aggroTimer ?? 0) <= 0) continue;
        e.dormant = 0;
        e.aggroTimer = 90;
        this.pops.push({ text: "!", color: "#ffd58c", x: e.x, y: e.y, z: e.z + 18, life: 30 });
      }

      // A wound-up strike plants the foe until it lands.
      if (e.windup) {
        e.yaw = Math.atan2((e.aim?.x ?? this.hero.x) - e.x, (e.aim?.y ?? this.hero.y) - e.y);
        if (--e.windup > 0) continue;
        e.windup = 0;
        if (e.aim) {
          this.launchFoeShot(e, e.aim);
          e.aim = undefined;
          e.attackCd = 120;
        } else {
          e.attackCd = 45;
          this.soundAt("foe-melee-strike", e);
          if (dHero <= STRIKE_REACH[e.kind] && this.hero.hurtTimer <= 0 && this.strikeHero(e.damage)) return;
        }
        continue;
      }
      // The stalker crouches, then springs.
      if (e.lungeTell) {
        e.yaw = Math.atan2(this.hero.x - e.x, this.hero.y - e.y);
        if (--e.lungeTell > 0) continue;
        e.lungeTell = 0;
        e.lungeTimer = 18;
        this.soundAt("foe-stalker-pounce", e);
        this.spawnBurst(e.x, e.y, e.z + 6, e.cave ? "#9ff1ff" : "#7cf5e6", 5);
      }

      // ── Flying Enemy (Dusk Bat): ignores river/rocks, cruises high & swoops down to strike ──
      if (e.flying) {
        const targetHero = dHero < 140 || (e.aggroTimer ?? 0) > 0;
        const tx = targetHero ? this.hero.x : this.fire.x;
        const ty = targetHero ? this.hero.y : this.fire.y;
        const dx = tx - e.x, dy = ty - e.y;
        const dist = Math.hypot(dx, dy) || 1;
        const phase = e.swoopPhase ?? "cruise";
        let alt = e.altitude ?? 18;
        let moveSpd = e.speed;
        let moveAng = Math.atan2(dy, dx);

        if (phase === "cruise") {
          alt += (18 - alt) * 0.12;
          moveAng += Math.sin(this.animT * 0.1 + e.id * 1.7) * 0.32;
          if (dist <= 64 && e.attackCd <= 10) {
            e.swoopPhase = "dive";
            this.soundAt("foe-bat-tell", e);
            e.swoopTimer = 48;
            // Marked on the ground for the length of the dive.
            e.aim = { x: tx, y: ty, atFire: !targetHero };
          }
        } else if (phase === "dive") {
          alt += (4 - alt) * 0.18;
          moveSpd *= 1.35;
          if (e.swoopTimer !== undefined && --e.swoopTimer <= 0) {
            e.swoopPhase = "climb";
            this.soundAt("foe-bat-strike", e);
            e.swoopTimer = 36;
            e.aim = undefined;
          }
        } else {
          // Climb & wheel tangentially out before setting up the next swoop
          alt += (18 - alt) * 0.14;
          moveSpd *= 1.15;
          moveAng += Math.PI * 0.65 * (e.flankSign ?? 1);
          if (e.swoopTimer !== undefined && --e.swoopTimer <= 0) {
            e.swoopPhase = "cruise";
          }
        }

        let nx = this.cave ? e.x + Math.cos(moveAng) * moveSpd : clamp(e.x + Math.cos(moveAng) * moveSpd, -WORLD_R, WORLD_R);
        let ny = this.cave ? e.y + Math.sin(moveAng) * moveSpd : clamp(e.y + Math.sin(moveAng) * moveSpd, -WORLD_R, WORLD_R);
        // Underground, bats wheel back at the rock instead of flying through it.
        if (this.cave && !this.cave.world.floor.has(caveTileKey(nx, ny))) {
          e.flankSign = e.flankSign === 1 ? -1 : 1;
          nx = e.x;
          ny = e.y;
        }
        e.vx = nx - e.x;
        e.vy = ny - e.y;
        e.x = nx;
        e.y = ny;
        e.yaw = Math.atan2(e.vx, e.vy);
        e.altitude = alt;
        e.z = this.surfaceZ(e.x, e.y) + alt;

        const dHeroNow = Math.hypot(this.hero.x - e.x, this.hero.y - e.y);
        const dFireNow = Math.hypot(this.fire.x - e.x, this.fire.y - e.y);
        if (alt <= 10 && e.attackCd === 0) {
          if (dHeroNow <= 22 && this.hero.hurtTimer <= 0) {
            e.attackCd = 48;
            e.swoopPhase = "climb";
            this.soundAt("foe-bat-strike", e);
            e.swoopTimer = 36;
            const taken = this.damageToHero(e.damage, this.heroClass === "melee" ? 0.75 : 1);
            this.hero.hp = Math.max(0, this.hero.hp - taken);
            this.hero.hurtTimer = 14;
            this.events.push("hero-hurt");
            if (!this.calm) this.shake = Math.max(this.shake, 2.0);
            this.pops.push({ text: `-${taken} HP`, color: "#ff4d6d", x: this.hero.x, y: this.hero.y, z: this.hero.z + 22, life: 40 });
            if (this.hero.hp <= 0) {
              this.endRun("FALLEN IN THE DARK WOODS", "hero");
              return;
            }
          } else if (dHeroNow > 22 && dFireNow <= 24 && this.fire.hurtTimer === 0) {
            this.fire.hurtTimer = 18;
            e.attackCd = 52;
            e.swoopPhase = "climb";
            this.soundAt("foe-bat-strike", e);
            e.swoopTimer = 36;
            const fireDamage = this.damageToFire(e.damage * 0.8);
            this.fire.fuel = Math.max(0, this.fire.fuel - fireDamage);
            this.events.push("hero-hurt");
            if (!this.calm) this.shake = Math.max(this.shake, 2.2);
            this.pops.push({ text: `-${fireDamage} FIRE`, color: "#ff4d6d", x: this.fire.x, y: this.fire.y, z: 20, life: 45 });
            if (this.fire.fuel <= 0) {
              this.endRun("THE LITTLE FIRE WAS EXTINGUISHED", "fire");
              return;
            }
          }
        }
        continue;
      }

      if (e.caveBoss && this.stepCaveBoss(e, dHero)) {
        if (!this.cave) return;
        continue;
      }

      // ── Boss Ground Slam & Cinder Charge (Cinder Titan) ──
      if (e.kind === "titan" && !e.caveBoss) {
        const slamRadius = e.slamRadius ?? 76;
        if (e.slamCd && e.slamCd > 0) e.slamCd--;
        if (e.slamWindup && e.slamWindup > 0) {
          const sx = dHero <= slamRadius + 30 ? this.hero.x : this.fire.x;
          const sy = dHero <= slamRadius + 30 ? this.hero.y : this.fire.y;
          e.yaw = Math.atan2(sx - e.x, sy - e.y);
          e.slamWindup--;
          if (!this.calm && (e.slamWindup & 3) === 0) {
            this.particles.push({
              x: e.x + (this.rand() - 0.5) * 14,
              y: e.y + (this.rand() - 0.5) * 14,
              z: e.z + 12,
              vx: (this.rand() - 0.5) * 0.4,
              vy: (this.rand() - 0.5) * 0.4,
              vz: 0.9 + this.rand() * 0.5,
              size: 2,
              color: "#ffb347",
              life: 16,
              maxLife: 16,
              kind: "ember",
            });
          }
          if (e.slamWindup === 0) {
            e.slamRecover = TITAN_SLAM_RECOVER;
            e.slamCd = e.enraged ? 130 : 185;
            if (this.day >= CINDER_TRIAL_NIGHT && e.enraged && !e.slamEcho) {
              e.slamEcho = "queued";
              e.slamCd = 42;
            }
            this.shockwaves.push({
              x: e.x,
              y: e.y,
              z: e.z,
              r: 10,
              maxR: slamRadius,
              life: 20,
              maxLife: 20,
              color: "#ff7242",
            });
            this.addScorch(e.x, e.y, 34, 1200);
            this.spawnBurst(e.x, e.y, e.z + 6, "#ff7242", 18);
            this.soundAt("foe-titan-slam", e);
            if (!this.calm) this.shake = Math.max(this.shake, 5.5);

            if (dHero <= slamRadius) {
              const slamDmg = this.damageToHero(e.damage, this.heroClass === "melee" ? 0.85 : 1.1);
              this.hero.hp = Math.max(0, this.hero.hp - slamDmg);
              this.hero.hurtTimer = 18;
              this.events.push("hero-hurt");
              this.pops.push({
                text: `-${slamDmg} HP`,
                color: "#ff4d6d",
                x: this.hero.x,
                y: this.hero.y,
                z: this.hero.z + 20,
                life: 45,
              });
              if (this.hero.hp <= 0) {
                this.endRun("CRUSHED BY THE CINDER TITAN", "hero");
                return;
              }
              this.knockHeroDown(e.x, e.y);
            }

            if (dFire <= 58) {
              const fireDamage = this.damageToFire(e.damage * (1 - dFire / 75) * 0.7);
              this.fire.fuel = Math.max(0, this.fire.fuel - fireDamage);
              this.pops.push({
                text: `-${fireDamage} FIRE`,
                color: "#ff4d6d",
                x: this.fire.x,
                y: this.fire.y,
                z: 20,
                life: 45,
              });
              if (this.fire.fuel <= 0) {
                this.endRun("THE LITTLE FIRE WAS EXTINGUISHED", "fire");
                return;
              }
            }
          }
          continue;
        }
        if (e.slamRecover && e.slamRecover > 0) {
          e.slamRecover--;
          continue;
        }
        const echo = e.slamEcho === "queued";
        if ((e.slamCd ?? 0) <= 0 && (echo || dHero <= 76 * 0.95 || dFire <= 76 * 0.82)) {
          e.slamRadius = echo ? 98 : 76;
          if (echo) e.slamEcho = "released";
          e.slamWindup = TITAN_SLAM_WINDUP;
          this.soundAt("foe-titan-tell", e);
          e.chargeTimer = 0;
          e.kitedTicks = 0;
          this.pops.push({ text: echo ? "CINDER ECHO!" : "GROUND SLAM!", color: "#ffb347", x: e.x, y: e.y, z: e.z + 46, life: 42 });
          continue;
        }
        // Cinder Charge gap-closer when poked from range outside slam radius
        if ((e.chargeCd ?? 0) <= 0 && (e.chargeTimer ?? 0) <= 0 && (e.kitedTicks ?? 0) >= 45 && dHero > slamRadius * 0.9) {
          e.chargeTimer = 40;
          e.chargeCd = 190;
          e.kitedTicks = 0;
          this.pops.push({ text: "CINDER CHARGE!", color: "#ff7242", x: e.x, y: e.y, z: e.z + 44, life: 42 });
          this.spawnBurst(e.x, e.y, e.z + 10, "#ff7242", 10);
        }
        if ((e.chargeTimer ?? 0) > 0 && !this.calm && (this.t & 3) === 0) {
          this.particles.push({
            x: e.x + (this.rand() - 0.5) * 10,
            y: e.y + (this.rand() - 0.5) * 10,
            z: e.z + 8,
            vx: (this.rand() - 0.5) * 0.4,
            vy: (this.rand() - 0.5) * 0.4,
            vz: 0.7 + this.rand() * 0.4,
            size: 2,
            color: "#ff7242",
            life: 16,
            maxLife: 16,
            kind: "ember",
          });
        }
      }

      // ── Archetype Target Selection ──
      let targetHero = false;
      if (e.kind === "brute") {
        // Siege tank: focuses the campfire unless the hero blocks right in front of it
        targetHero = dHero < 42;
      } else if (e.kind === "stalker") {
        // Hunter wolf: actively stalks the hero from far range & lunges to close the gap
        targetHero = dHero < 135 || (e.aggroTimer ?? 0) > 0;
        if (targetHero && dHero >= 42 && dHero <= 95 && (e.lungeCd ?? 0) <= 0 && (e.lungeTimer ?? 0) <= 0) {
          // A visible crouch first, so the pounce can be read and sidestepped.
          e.lungeTell = 16;
          this.soundAt("foe-stalker-tell", e);
          e.lungeCd = 110;
          continue;
        }
      } else if (e.kind === "titan") {
        targetHero = (e.chargeTimer ?? 0) > 0 || (dFire > 55 && (dHero < 125 || (e.aggroTimer ?? 0) > 0));
      } else if (e.kind === "spitter" || e.kind === "shaman") {
        // Ranged and support foes pick the hero once it is within their reach, else the fire.
        targetHero = dHero < 130 || (e.aggroTimer ?? 0) > 0;
      } else if (e.kind === "crawler") {
        targetHero = dHero < 150 || (e.aggroTimer ?? 0) > 0;
      } else {
        // Imp: skirmisher that retaliates when hit or close
        targetHero = (dHero < 72 && dHero < dFire + 15) || ((e.aggroTimer ?? 0) > 0 && dHero < 120);
      }

      targetHero ||= !!this.cave;
      let tx = targetHero ? this.hero.x : this.fire.x;
      let ty = targetHero ? this.hero.y : this.fire.y;

      // Spitters and shamans hold a band of range: close in, back off, or plant and act.
      let backOff = false;
      if (e.kind === "spitter" || e.kind === "shaman") {
        const d = Math.hypot(tx - e.x, ty - e.y);
        const sighted = !this.cave || this.caveLineIsClear(e.x, e.y, tx, ty);
        if (d < SPIT_NEAR - 6 && !(e.kind === "spitter" && d < 20)) {
          backOff = true;
          tx = e.x - (tx - e.x) / (d || 1) * 30;
          ty = e.y - (ty - e.y) / (d || 1) * 30;
        } else if (d <= SPIT_FAR && sighted) {
          e.yaw = Math.atan2(tx - e.x, ty - e.y);
          if (e.kind === "spitter" && e.attackCd === 0) {
            e.aim = { x: tx, y: ty, atFire: !targetHero };
            e.windup = e.windupMax = SPIT_WINDUP;
            this.soundAt("foe-spit-tell", e);
          } else if (e.kind === "shaman" && e.attackCd === 0) {
            this.castWard(e);
          }
          e.z = this.surfaceZ(e.x, e.y, e.z);
          continue;
        }
      }
      const climber = e.kind === "crawler" && !!this.cave;

      const waypoint = backOff ? null : this.cave
        ? (e.flying ? null : this.caveFoeWaypoint(e.x, e.y, climber, e.z))
        : this.bridgeWaypoint(e.x, e.y, tx, ty, true);
      if (waypoint) {
        tx = waypoint.x;
        ty = waypoint.y;
      }

      const dx = tx - e.x, dy = ty - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      e.yaw = Math.atan2(dx, dy);

      // Compute effective move speed for lunge / charge / enrage
      let moveSpeed = e.speed;
      if (e.kind === "stalker" && (e.lungeTimer ?? 0) > 0) moveSpeed *= 1.85;
      if (e.kind === "titan") {
        if (e.enraged) moveSpeed *= 1.2;
        if ((e.chargeTimer ?? 0) > 0) moveSpeed *= 1.7;
      }

      const blocked = (bx: number, by: number) => this.isEnemyBlocked(bx, by, climber, e.z);
      // Bridge mouths are transit points, so keep moving past melee range.
      if (dist > (waypoint ? 1 : 18)) {
        if (waypoint) moveSpeed = Math.min(moveSpeed, dist);
        const prevX = e.x, prevY = e.y;
        let baseAng = Math.atan2(dy, dx);
        // Imp flanking weave so packs wrap around the camp instead of lining up single-file
        if (e.kind === "imp" && !waypoint && dist > 52) {
          baseAng += (e.flankSign ?? 1) * 0.42;
        }
        const ux = Math.cos(baseAng), uy = Math.sin(baseAng);
        const nx = e.x + ux * moveSpeed;
        const ny = e.y + uy * moveSpeed;
        const lookDist = Math.min(dist - (waypoint ? 1 : 12), Math.max(moveSpeed * 2, 10));
        const directBlocked =
          blocked(nx, ny) ||
          (lookDist > moveSpeed && blocked(e.x + ux * lookDist, e.y + uy * lookDist));

        if (e.steerTimer && e.steerTimer > 0) {
          e.steerTimer--;
          if (!directBlocked && (waypoint || !blocked(e.x + ux * 16, e.y + uy * 16))) {
            e.steerTimer = 0;
          }
        }

        if (!directBlocked && !(e.steerTimer && e.steerTimer > 0) && !this.crossesBridgeRail(prevX, prevY, nx, ny)) {
          e.x = nx;
          e.y = ny;
        } else {
          // Pick a consistent skirt direction around rocks/tent so enemies never oscillate in pockets
          if (!e.steerDir || !(e.steerTimer && e.steerTimer > 0)) {
            const probe = 16;
            const leftOpen = !blocked(e.x + Math.cos(baseAng + 0.85) * probe, e.y + Math.sin(baseAng + 0.85) * probe);
            const rightOpen = !blocked(e.x + Math.cos(baseAng - 0.85) * probe, e.y + Math.sin(baseAng - 0.85) * probe);
            if (leftOpen !== rightOpen) e.steerDir = leftOpen ? 1 : -1;
            else e.steerDir = (e.id & 1) === 0 ? 1 : -1;
            e.steerTimer = 26;
          }
          const dir = e.steerDir;
          const angles = [0.55 * dir, 0.95 * dir, 1.35 * dir, 1.75 * dir, 2.15 * dir, -0.85 * dir, -1.55 * dir, -2.15 * dir];
          let stepped = false;
          for (const off of angles) {
            const sx = e.x + Math.cos(baseAng + off) * moveSpeed;
            const sy = e.y + Math.sin(baseAng + off) * moveSpeed;
            if (!blocked(sx, sy) && !this.crossesBridgeRail(e.x, e.y, sx, sy)) {
              e.x = sx;
              e.y = sy;
              e.yaw = Math.atan2(sx - prevX, sy - prevY);
              stepped = true;
              break;
            }
          }
          if (!stepped) {
            if (!blocked(nx, e.y) && !this.crossesBridgeRail(e.x, e.y, nx, e.y)) e.x = nx;
            else if (!blocked(e.x, ny) && !this.crossesBridgeRail(e.x, e.y, e.x, ny)) e.y = ny;
            else if (blocked(e.x, e.y)) {
              // If knocked into a stone/tent radius, gently nudge back out toward open ground
              for (let k = 0; k < 8; k++) {
                const a = (k / 8) * Math.PI * 2;
                const ex = e.x + Math.cos(a) * Math.max(2.5, moveSpeed * 2);
                const ey = e.y + Math.sin(a) * Math.max(2.5, moveSpeed * 2);
                if (!blocked(ex, ey) && !this.crossesBridgeRail(e.x, e.y, ex, ey)) { e.x = ex; e.y = ey; break; }
              }
            }
          }
        }

        const moved = Math.hypot(e.x - prevX, e.y - prevY);
        if (moved < moveSpeed * 0.25) {
          e.stuckTicks = (e.stuckTicks ?? 0) + 1;
          if (e.stuckTicks >= 16) {
            e.steerDir = e.steerDir === 1 ? -1 : 1;
            e.steerTimer = 34;
            e.stuckTicks = 0;
          }
        } else {
          e.stuckTicks = 0;
        }
      }
      if (climber) {
        // A crawler scales a wall rather than stepping it: ease up or down the face.
        const ground = this.surfaceZ(e.x, e.y, e.z);
        e.climb = ground - e.z;
        e.z += Math.abs(e.climb) < 0.4 ? e.climb : e.climb * 0.22;
      } else {
        e.z = this.surfaceZ(e.x, e.y, e.z);
      }

      if (dFire <= 22 && e.attackCd === 0 && this.fire.hurtTimer === 0) {
        e.attackCd = 54;
        this.fire.hurtTimer = 18;
        const fireDamage = this.damageToFire(e.damage * (e.kind === "brute" ? 0.88 : 0.78));
        this.fire.fuel = Math.max(0, this.fire.fuel - fireDamage);
        this.events.push("hero-hurt");
        if (!this.calm) this.shake = Math.max(this.shake, 3);
        this.pops.push({
          text: `-${fireDamage} FIRE`,
          color: "#ff4d6d",
          x: this.fire.x,
          y: this.fire.y,
          z: 20,
          life: 45,
        });
        if (this.fire.fuel <= 0) {
          this.endRun("THE LITTLE FIRE WAS EXTINGUISHED", "fire");
          return;
        }
      }

      if (dHero <= 20 && e.attackCd === 0 && this.hero.hurtTimer <= 0) {
        // Every melee foe winds up first (the renderer draws its reach on the ground).
        e.aim = undefined;
        e.windup = e.windupMax = STRIKE_WINDUP[e.kind];
        this.soundAt("foe-melee-tell", e);
        if (!e.windup) {
          e.attackCd = 45;
          if (this.strikeHero(e.damage)) return;
        }
      }
    }

    // Soft pairwise separation so ground foes spread into arcs instead of stacking on one pixel
    const len = this.enemies.length;
    for (let i = 0; i < len; i++) {
      const a = this.enemies[i];
      if (a.hp <= 0 || a.flying || (a.slamWindup ?? 0) > 0) continue;
      for (let j = i + 1; j < len; j++) {
        const b = this.enemies[j];
        if (b.hp <= 0 || b.flying || (b.slamWindup ?? 0) > 0) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const minSep = a.isBoss || b.isBoss ? 22 : 15;
        const d2 = dx * dx + dy * dy;
        if (d2 >= minSep * minSep) continue;
        const d = Math.sqrt(d2) || 0.01;
        const push = Math.min(1.1, (minSep - d) * 0.14);
        const ux = d > 0.05 ? dx / d : Math.cos(a.id + b.id);
        const uy = d > 0.05 ? dy / d : Math.sin(a.id + b.id);
        const ax = a.x - ux * push, ay = a.y - uy * push;
        const bx = b.x + ux * push, by = b.y + uy * push;
        // Burrows are rooted in the rock.
        if (!a.isBoss && !a.nest && !this.isEnemyBlocked(ax, ay) && !this.crossesBridgeRail(a.x, a.y, ax, ay)) { a.x = ax; a.y = ay; }
        if (!b.isBoss && !b.nest && !this.isEnemyBlocked(bx, by) && !this.crossesBridgeRail(b.x, b.y, bx, by)) { b.x = bx; b.y = by; }
      }
    }
  }

  /** A foe's blow lands on the hero. True when it ends the run. */
  private strikeHero(damage: number): boolean {
    const taken = this.damageToHero(damage, this.heroClass === "melee" ? 0.75 : 1);
    this.hero.hp = Math.max(0, this.hero.hp - taken);
    this.hero.hurtTimer = 14;
    this.events.push("hero-hurt");
    if (!this.calm) this.shake = Math.max(this.shake, 2.5);
    this.pops.push({ text: `-${taken} HP`, color: "#ff4d6d", x: this.hero.x, y: this.hero.y, z: this.hero.z + 22, life: 40 });
    if (this.hero.hp > 0) return false;
    this.endRun("FALLEN IN THE DARK WOODS", "hero");
    return true;
  }

  /** A spitter looses its glob at the spot it marked when it began to wind up. */
  private launchFoeShot(e: Enemy, aim: { x: number; y: number; atFire: boolean }): void {
    this.soundAt("foe-spit-release", e);
    const d = Math.hypot(aim.x - e.x, aim.y - e.y);
    this.foeShots.push({
      x0: e.x, y0: e.y, z0: e.z + 9, tx: aim.x, ty: aim.y, tz: this.surfaceZ(aim.x, aim.y),
      x: e.x, y: e.y, z: e.z + 9, age: 0, life: Math.round(clamp(d / 2.4, 24, 46)),
      damage: aim.atFire ? Math.max(1, Math.round(e.damage * 0.6)) : e.damage, atFire: aim.atFire, cave: !!e.cave,
    });
    this.spawnBurst(e.x, e.y, e.z + 9, e.cave ? "#9ff1ff" : "#ffb347", 4);
  }

  /** Globs arc to their mark and splash; step out of the marked ring to dodge. */
  private stepFoeShots(): void {
    for (let i = this.foeShots.length - 1; i >= 0; i--) {
      const shot = this.foeShots[i];
      const u = ++shot.age / shot.life;
      shot.x = shot.x0 + (shot.tx - shot.x0) * u;
      shot.y = shot.y0 + (shot.ty - shot.y0) * u;
      shot.z = shot.z0 + (shot.tz - shot.z0) * u + Math.sin(Math.PI * u) * 34;
      if (u < 1) continue;
      this.foeShots.splice(i, 1);
      this.soundAt("foe-spit-splash", { x: shot.tx, y: shot.ty });
      this.spawnBurst(shot.tx, shot.ty, shot.tz + 3, shot.cave ? "#9ff1ff" : "#ff9a3d", 9);
      if (shot.atFire && !this.cave) {
        if (Math.hypot(shot.tx - this.fire.x, shot.ty - this.fire.y) <= 24 && this.fire.hurtTimer === 0) {
          this.fire.hurtTimer = 18;
          const fireDamage = this.damageToFire(shot.damage);
          this.fire.fuel = Math.max(0, this.fire.fuel - fireDamage);
          this.events.push("hero-hurt");
          this.pops.push({ text: `-${fireDamage} FIRE`, color: "#ff4d6d", x: this.fire.x, y: this.fire.y, z: 20, life: 45 });
          if (this.fire.fuel <= 0) {
            this.endRun("THE LITTLE FIRE WAS EXTINGUISHED", "fire");
            return;
          }
        }
      } else if (Math.hypot(shot.tx - this.hero.x, shot.ty - this.hero.y) <= SPIT_SPLASH && this.hero.hurtTimer <= 0) {
        if (this.strikeHero(shot.damage)) return;
      }
    }
  }

  /** A shaman wards up to three nearby allies: they take half damage for a while. */
  private castWard(shaman: Enemy): void {
    const allies = this.enemies
      .filter(o => o !== shaman && o.hp > 0 && !o.nest && !o.isBoss && !(o.warded && o.warded > 30) && Math.hypot(o.x - shaman.x, o.y - shaman.y) <= WARD_RANGE)
      .sort((a, b) => Math.hypot(a.x - shaman.x, a.y - shaman.y) - Math.hypot(b.x - shaman.x, b.y - shaman.y))
      .slice(0, 3);
    shaman.attackCd = allies.length ? WARD_EVERY : 40;
    if (!allies.length) return;
    this.soundAt("foe-ward", shaman);
    for (const ally of allies) {
      ally.warded = WARD_TICKS;
      this.spawnBurst(ally.x, ally.y, ally.z + 10, "#c9a6ff", 5);
    }
    this.spawnBurst(shaman.x, shaman.y, shaman.z + 20, "#ffcf6b", 6);
    this.pops.push({ text: "WARDED", color: "#c9a6ff", x: shaman.x, y: shaman.y, z: shaman.z + 26, life: 34 });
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
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      if (--sw.life <= 0) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      sw.r = sw.maxR * (1 - sw.life / sw.maxLife);
    }
  }

  private endRun(reason: string, focus: "hero" | "fire"): void {
    if (this.cave) {
      const mouth = this.caveEntrance;
      this.leaveCave();
      if (mouth) {
        this.hero.x = mouth.x;
        this.hero.y = mouth.y - 24;
        this.hero.z = this.surfaceZ(this.hero.x, this.hero.y);
      }
      this.hero.wood = 0;
      this.hero.hp = Math.ceil(this.hero.maxHp * 0.35);
      this.banner("ESCAPED THE CAVERN · ALL WOOD LOST", "#ffab82");
      this.events.push("hero-hurt");
      return;
    }
    this.state = "over";
    this.bannerText = reason;
    this.bannerColor = "#ff4d6d";
    this.overFocus = focus;
    this.overAt = this.t;
    this.events.push("over");
  }
}
