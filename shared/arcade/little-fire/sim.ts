import { ScrollView } from "../pixel/scroll-view";
import { SlowMotion } from "../pixel/slow-motion";
import { caveBossFor, type CaveBossAttack } from "./cave-boss";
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

import type { ChampionTrait } from "./champions";
import type { AcousticProbe, AcousticReflection } from "../pixel/acoustics";
import { DEMO_DATA, type ArcadeProject } from "../pixel/arcade-data";
import { arcadeFx } from "../pixel/fx-settings";
import { hudFrame, NO_HUD, type InputMode, type PixelHud } from "../pixel/hud";
import { clamp } from "../pixel/kinds";
import { fnv1a } from "../pixel/sim-kit";
import { mulberry32, seededRandom, type SeededRandom } from "../pixel/terrain";
import { inRect, tickerDuration } from "../pixel/ui";
import { decorRadius, type DecorProp } from "./decor";
import { CAVE_TILE, caveTileKey } from "./cave";
import { Fog, FOG_SIGHT } from "./fog";
import { checkSave, cloneSave, hasReachedValhalla, readMasteredClasses, SAVE_VERSION, type LittleFireSave, type SaveKind, type ValhallaRecord } from "./save";
import { caveSurfaceAt } from "./cave-nav";
import { ARMOR, WEAPONS, type ArmorId, type EquipmentId, type WeaponId } from "./equipment";
import { HERO_SPECS, type FoeKind, type HeroClass, type NpcRole } from "./models";
import { GLASS_HERO_DAMAGE, inValhalla, OATH_BY_ID, oathMultiplier, oathOffer, type OathId } from "./oaths";
import {
  BLAST_SPLASH, MAX_RELICS, type OwnedRelic, RELIC_BY_ID, relicFromLegacyReward, type RelicId, relicLevel, type RelicLevel,
  relicStats, type RelicStats, RUNE_AXE, STORMCALLER_JUMPS,
} from "./relics";
import { AXE_DAMAGE, AXE_RANGE, AXE_SPEED, BASH_STAGGER, EXPLOSIVE_SPLASH, ROPE_EVERY, actSkill, skillsFor, skillTier, type Skill, type SkillId } from "./skills";
import { FOES, foeIgnored, outOfBladeReach } from "./foes";
import { WARD_EVERY, WARD_RANGE } from "./foes/shaman";
import { SPIT_SPLASH, SPIT_WINDUP } from "./foes/spitter";
import type { SimCtx } from "./systems/ctx";
import { PenguinSystem, type Penguin } from "./systems/penguins";

export { MAX_PENGUINS, type Penguin, type PenguinState } from "./systems/penguins";
import { bridgeBounds, bridgeRailHit } from "./bridge-collision";
import { ParticleSystem } from "./systems/particles";
import { WoodlandSystem } from "./systems/woodland";
import { ClockSystem } from "./systems/clock";
import { FireSystem } from "./systems/fire";
import { WandererSystem } from "./systems/wanderers";
import { compassDir, RimSystem } from "./systems/rim";
import { CozySystem } from "./systems/cozy";
import { SoundSystem, type TracedHearing } from "./systems/soundscape";
import { ProjectileSystem } from "./systems/projectiles";
import { generateWorld } from "./world/generate";
import { Terrain } from "./world/terrain";
import { CaveMode } from "./systems/cave";
import { FoeSystem } from "./systems/foes";
import { StormSystem, type Windbreak } from "./systems/storm";
import { VillageSystem, type Beam } from "./systems/village";
import { actCard, actForDay, epilogueCard, FINAL_NIGHT, storySoFar, valhallaLine } from "./acts";
import {
  BOOTS_STRIDE, BURN_DAY, BURN_NIGHT, CAVE_BOSS_DAZE, CAVE_BOSS_HP, CAVE_FALL_FUEL, CAVE_FALL_HP, CAVE_SPEED_CAP,
  CYCLE_FRAMES, DUSK_FRAC, FIRE_FEED_RANGE, FIRE_MAX, FIRE_START, HERO_SPEED_CAP, MAX_TORCHES, MAX_WOOD_DROPS,
  NIGHT_FRAC, NPC_TOPUP_COST, NPC_TOPUP_GAIN, PARTICLE_CAP, TORCH_COST, TREE_RESPAWN_DAYS, TREE_RESPAWN_FRAMES,
  WAYSTONE_STRIDE, WOOD_DROP_TTL, WOOD_FUEL, WORLD_R,
  LIGHTNING_BURN, LIGHTNING_DAMAGE, LIGHTNING_GAP_MIN, LIGHTNING_GAP_SPREAD, LIGHTNING_HURT_R, LIGHTNING_REACH,
} from "./tuning";

export {
  BURN_DAY, BURN_NIGHT, CAVE_BOSS_DAZE, CAVE_BOSS_HP, CYCLE_FRAMES, DUSK_FRAC, FIRE_FEED_RANGE, FIRE_MAX,
  FIRE_START, MAX_TORCHES, MAX_WOOD_DROPS, NIGHT_FRAC, NPC_TOPUP_COST, NPC_TOPUP_GAIN, PARTICLE_CAP, TORCH_COST,
  TREE_RESPAWN_DAYS, TREE_RESPAWN_FRAMES, WOOD_DROP_TTL, WOOD_FUEL, WORLD_R,
};

export { SURVIVE_NIGHTS, CINDER_TRIAL_NIGHT, TITAN_SLAM_WINDUP, TITAN_SLAM_RECOVER } from "./night-waves";
export { type BridgeSpec, bridgeBounds } from "./bridge-collision";


/** Default wood carry capacity before Trail Pack upgrades. */
export const BASE_MAX_WOOD = 8;

export type LittleFireState = "title" | "play" | "over";

/**
 * A card that holds the world still until dismissed: after a cavern (why the
 * hero is back on the surface, and what it cost), or opening an act.
 */
export interface StoryCard {
  kind: "fell" | "left" | "act" | "lore";
  title: string;
  accent: string;
  lines: string[];
  costs: string[];
  /** An act card's new class skill. */
  skill?: { name: string; line: string };
}

/** Ticks a story card stays up before a tap or key can close it. */
const STORY_CARD_HOLD = 30;
/** A kill shot's slowest speed, and how long after one before another can play (ticks). */
const KILL_SHOT_FLOOR = 0.3;
const KILL_SHOT_COOLDOWN = 360;
/** How near the runestone the hero must stand to read it. */
const RUNESTONE_READ_RANGE = 26;
/** The runestone story's auto-scroll: one 9 px line about every two seconds. */
const STORY_SCROLL_SPEED = 9 / 120;
/** A finger that moves less than this on the story is a tap (it closes the card), not a drag. */
const STORY_TAP_SLOP = 4;
export type DayPhase = "day" | "dusk" | "night";
export type TerrainZone = "clearing" | "woods" | "cavern" | "crags" | "ruins" | "hollow";
export type WeatherKind = "clear" | "breeze" | "mist" | "ash" | "squall" | "storm" | "snow" | "blizzard";
/**
 * A cutaway: the world holds while the camera flies to something worth seeing
 * (a boss climbing out, the run's first meteor coming down) and back. `t`
 * counts real ticks up to `len`; a tap or Enter cuts it short.
 */
export interface Cutaway {
  kind: "boss" | "meteor" | "village" | "cavern" | "dawn";
  card?: StoryCard;
  foeId?: number;
  x: number;
  y: number;
  z: number;
  t: number;
  len: number;
}

/** Cutaway lengths in ticks, and where in a meteor's the rock lands (a share of its length). */
export const CUTAWAY_TICKS = { boss: 120, meteor: 196, village: 194, cavern: 134, dawn: 134 } as const;
export const METEOR_IMPACT_AT = 0.5;
export const METEOR_APPROACH = { x: 94, y: 32, z: 120 } as const;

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
  | "build"
  | `storm-${"gust" | "gust-warn"}`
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
  /** Ticks left burning after a lightning strike; it falls at 0. */
  burn?: number;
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

type CampId = "hearth" | "bram" | NpcRole;

interface CampSite {
  id: CampId;
  name: string;
  accent: string;
  x: number;
  y: number;
  known: boolean;
  wanderer?: WandererCamp;
  nomad?: RimNomad;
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
  /** Act III's cavern guardian, underground or climbed out (see `GuardianState`). */
  guardian?: boolean;
  /** The guardian's scripted escape from a visit (roar, run, burrow); no AI or damage meanwhile. */
  fleeing?: { phase: "roar" | "run" | "burrow"; t: number; dx: number; dy: number };
  /** The boss bar's name for a boss that is not a Titan. */
  title?: string;
  caveAttack?: CaveBossAttack;
  caveMoveCount?: number;
  /** Follow-ups thrown in the current phase-two chain. */
  caveCombo?: number;
  /** Ticks left reeling after a charge into rock; takes extra damage meanwhile. */
  caveDazed?: number;
  /** Ticks remaining to prioritize the hero after taking direct hero damage. */
  aggroTimer?: number;
  /** Per-kind state, made by the kind's `brain()` at spawn (see `foes/`). */
  brain?: unknown;
  steerDir?: 1 | -1;
  steerTimer?: number;
  stuckTicks?: number;
  /** Consecutive cave ticks outside the floor backstop. */
  belowFloorTicks?: number;
  /** Cavern ambush: ticks it holds still, unless the hero comes near or strikes it first. */
  dormant?: number;
  /** Cavern burrow: never moves, sends an imp every `timer` ticks while the hero is near. */
  nest?: { timer: number };
  /** The burrow that sent this imp. */
  parentId?: number;
  /** Strike tell: ticks left before the blow (or the spitter's glob) lands, from `windupMax`. */
  windup?: number;
  windupMax?: number;
  /** Visual only: ticks left of the follow-through after a wound-up blow landed (`STRIKE_TICKS`), and whether it was a shot. */
  struck?: number;
  struckShot?: boolean;
  /** Where a spitter's glob or a bat's dive is aimed (and whether at the fire). */
  aim?: { x: number; y: number; atFire: boolean };
  /** Hollow shaman's ward: ticks left of halved damage taken. */
  warded?: number;
  /** Cavern breed: pale and crystal-lit. */
  cave?: boolean;
  /** Act II's giant Titan, drawn a size up (champions too). */
  giant?: boolean;
  /** A named champion's trait (`champions.ts`). */
  champion?: ChampionTrait;
  /** Fire arrows: ticks left burning, and the damage of each burn. */
  burn?: { t: number; dmg: number };
  /** Rope arrows: ticks left pinned in place. */
  pinned?: number;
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

export { SPIT_SPLASH, SPIT_WINDUP };
export { WARD_EVERY, WARD_RANGE };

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
export interface SkyBolt {
  x0: number; y0: number; z0: number;
  x1: number; y1: number; z1: number;
  life: number; maxLife: number;
  color: string;
  seed: number;
}

export interface FoeDeath {
  id: number;
  kind: FoeKind;
  /** Unit direction the killing blow pushed it. */
  kx: number;
  ky: number;
  /** Bosses and the cavern guardian leave longer-lived wreckage on the ground. */
  boss?: boolean;
}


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
  /** Class skills (`skills.ts`): a fire arrow, a rope arrow, the Warden's thrown axe. */
  burn?: boolean;
  rope?: boolean;
  axe?: boolean;
  /** The axe is on its way back to the hand. */
  returning?: boolean;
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
  /** The host's stored run, unchecked: offered as CONTINUE on the title screen when it is a current save. */
  save?: unknown;
}

/** Ticks between the quiet daytime saves (30 s), so a run killed without warning loses little. */
const DAY_AUTOSAVE_TICKS = 1800;

/** A title-screen class card's height. */
const CLASS_CARD_H = 46;
/** NEW RUN's width when it shares the row with CONTINUE. */
const TITLE_NEW_RUN_W = 62;

export function seedFromProjects(projects: ArcadeProject[]): number {
  let h = 0x811c9dc5;
  for (const p of projects) {
    h = fnv1a(p.id, h);
    h = fnv1a(p.name, h);
    for (const t of p.tasks) h = fnv1a(t.title, h);
  }
  return (h >>> 0) || 1;
}

/**
 * What the renderer plugs into the sim, because only it has the geometry:
 * screen picking for tap-to-walk, and weapon reflections.
 */
export interface RendererPort {
  /** Screen point → ground point; set by the renderer. */
  raycast: ((sx: number, sy: number) => { x: number; y: number } | null) | null;
  pendingImpactProbe(): AcousticProbe | undefined;
  hearReflection(probe: AcousticProbe, reflection: AcousticReflection | undefined): void;
}

/** The overlay map (`passes/hud/map-overlay.ts`) is in development and hidden: while false, Tab and the MAP button open the full map as before. */
export const MAP_OVERLAY_ENABLED = false;

/** The hero sheet's tabs, in the order Tab moves through them. */
export const SHEET_TABS = ["hero", "equipment", "camp"] as const;
export type SheetTab = (typeof SHEET_TABS)[number];

/** The GEAR tab's slots: the weapon, the armor and the three relics, in the order the arrows move through them. */
export const GEAR_SLOTS = ["weapon", "armor", "relic0", "relic1", "relic2"] as const;
export type GearSlot = (typeof GEAR_SLOTS)[number];

export class LittleFireSim implements RendererPort {
  W: number;
  H: number;
  hud: PixelHud;
  readonly inputMode: InputMode;
  /** The projects the current world is built from: the live workspace, or a resumed run's own. */
  projects: ArcadeProject[];
  seed: number;
  rand: SeededRandom;
  /** The workspace as the host passed it in: new runs are built from it, and foes carry its tasks. */
  private readonly liveProjects: ArcadeProject[];

  /** The run the title screen offers to continue. */
  savedRun: LittleFireSave | null = null;
  /** A one-off title note, such as a saved run that was too old to load. */
  saveNotice: string | null = null;
  /** A new run was asked for while a saved run exists: the next ask starts it. */
  confirmNewRun = false;
  /** CONTINUE was pressed once: the saved run stands behind the title, and a second press plays it. */
  previewingSave = false;
  /** The latest dawn checkpoint, kept to fall back on at night and underground. */
  private dawnSave: LittleFireSave | null = null;
  /** A save the host has not written yet: a save, null to clear the stored one, undefined for nothing. */
  private pendingSave: LittleFireSave | ValhallaRecord | null | undefined = undefined;
  private saveRetry = 0;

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
    /** Ember blink: ticks until the Mystic can blink again. */
    blinkCd: 0,
  };

  /** Upgrades traded for wood at scattered NPC camps. */
  upgrades = {
    power: 0, // +22% attack & +28% chop damage per tier (Smith in Gloomstone Cavern)
    boots: 0, // move speed (BOOTS_STRIDE, diminishing) & +25 max HP per tier (Wayfarer in Amber Crags)
    hearth: 0, // +25 max fire fuel & -16% burn rate per tier (Hearthkeeper in Stone Ruins)
    wisp: 0, // Orbiting ember wisps around the campfire that zap foes (Mystic in Peat Hollow)
  };
  /** Daytime map-edge relic boons that permanently reinforce the hero & camp. */
  boons = {
    meteor: 0, // +12% attack & chop damage per stack
    waystone: 0, // +4% move speed, +2 carry capacity, +10 max HP per stack
    heartwood: 0, // +15 max fire fuel, -12% NPC wood-stack decay per stack
    lantern: 0, // +15% torch/wisp damage & faster wisp cadence
  };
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
  /** Act IV / blizzard winter chill (0..1): builds far from fires, melts near hearth, camps, or torches. */
  chill = 0;
  showMap = false;
  /** The see-through map over the world while play goes on (Tab, or the MAP button's first press). */
  mapOverlay = false;
  /** The overlay map's zoom: 0 near, 1 far (`OVERLAY_ZOOMS`). */
  mapZoom = 0;
  /** What of the valley the overlay map shows: revealed as the hero walks, kept in the save. */
  fog = new Fog();
  showSheet = false;
  private campSelection: CampId = "hearth";
  sheetTab: SheetTab = "hero";
  /** The GEAR tab's selected slot. */
  gearSlot: GearSlot = "weapon";
  /** How many class skills the hero sheet has shown since they came; fewer than the act's marks the newest NEW. */
  skillsSeen = 1;
  /** Whether the hero sheet has shown the newly forged weapon. */
  weaponSeen = false;
  /** The skill slot (1–3) tagged NEW while the sheet is open, or 0. */
  sheetFresh = 0;
  selectedItem: EquipmentId = "standard";
  weapon: WeaponId = "standard";
  /** Arrows loosed this run, for the rope arrow (every `ROPE_EVERY`th). */
  private skillShots = 0;
  armor: ArmorId = "clothes";
  hasForgedWeapon = false;
  private keyboardColliders = false;

  /** Collision inspection follows the day-label freeze on touch. */
  get showColliders(): boolean {
    return this.keyboardColliders || arcadeFx().colliders || (this.inputMode === "touch" && this.frozen);
  }
  /** Ambient fireside break: zoomed in on hero + penguin + campfire while gameplay pauses safely. */
  cozyMode = false;
  cozyPenguinId: number | null = null;
  npcUnlock: NpcUnlock | null = null;
  /** The card after a cavern or opening an act: holds the world still until dismissed. */
  storyCard: StoryCard | null = null;
  /** Valhalla's oaths sworn this run (`oaths.ts`). */
  oaths: OathId[] = [];
  /** The oaths offered at this dawn, while the panel is open. */
  oathChoices: OathId[] | null = null;
  /** The Valhalla card is up; the oaths follow it. */
  private oathsAfterCard = false;
  /** The epilogue is up: the VALHALLA card opens when it closes. */
  private valhallaAfterCard = false;
  /** The oath card raised by a first tap (-1: none); a second tap swears it. */
  oathFocus = -1;
  /** When the oaths were offered: the cards rise in from it. */
  oathOfferAt = 0;
  /** The last day whose dawn oath was sworn or refused. */
  oathDay = 0;
  /** This player has reached Valhalla, in this run or an earlier one: the title offers Valhalla mode. */
  valhallaReached = false;
  /** The title's Valhalla toggle: the next new run offers oaths from its first dawn. */
  valhallaMode = false;
  /** This run was started in Valhalla mode. */
  valhallaRun = false;
  /** Sim tick the story card opened, so a held key or stray tap does not skip it at once. */
  storyCardAt = 0;
  npcTrade: WandererCamp | null = null;
  /** Bram's trade panel, open with the camera on him. */
  nomadTrade: RimNomad | null = null;
  /** Debug freeze: pauses the clock, AI, fire and particles for inspection (KeyP or tap the phase label). */
  frozen = false;
  /** Classes that have survived 5 nights in this session, displayed as mastery banners by the tent. */
  masteredClasses = new Set<HeroClass>();
  /** Random daytime map-edge event granting upgrades/boons on the outer rim. */
  edgeEvent: EdgeEvent | null = null;
  edgeEventsClaimed = 0;
  /** Nomadic zero-upkeep outer-rim peddler who relocates quadrants each dawn. */
  rimNomad: RimNomad | null = null;
  trees: TreeNode[] = [];
  rocks: RockProp[] = [];
  npcs: WandererCamp[] = [];
  torches: TorchWard[] = [];
  fences: FencePost[] = [];
  drops: WoodDrop[] = [];
  enemies: Enemy[] = [];
  shockwaves: Shockwave[] = [];
  projectiles: Projectile[] = [];
  particles: Particle3D[] = [];
  pops: PopText[] = [];
  /** The debug skip-to-night counter last acted on (see `ArcadeFx.skipNight`). */
  private seenSkipNight = arcadeFx().skipNight;
  /** `animT` when the hero last drank from a healing pot: the renderer plays the heal glow from it. */
  healFxT = -999;
  /** Gameplay clock: stops during hitstop and on skipped slow-motion ticks, so rig poses and debris freeze with the action. */
  animT = 0;
  /** How far between gameplay ticks slow motion has drifted (0..1); see `fxT`. */
  private animFrac = 0;
  /** `animT` with slow motion's fraction: effects step by it, so they drift smoothly rather than jump. */
  get fxT(): number {
    return this.animT + this.animFrac;
  }
  /** Bumped each time the world is (re)built: the title world and each run's world differ, so render caches key on it. */
  worldVersion = 0;
  /** Set dressing (graves, wells, tufts…), placed with the world. */
  decor: DecorProp[] = [];
  decorBlockers: DecorProp[] = [];
  /** Kills since the renderer last drained them (capped). */
  deaths: FoeDeath[] = [];
  /** Spitter globs in flight. */
  foeShots: FoeShot[] = [];
  /** Hearth Keeper sky-lightning and chain arcs (render-only transient beams). */
  skyBolts: SkyBolt[] = [];
  /** Hitstop: gameplay holds for this many ticks after a kill (0 under Calm). */
  hitstop = 0;
  /**
   * Slow motion: after a tough foe falls (a kill shot, `killShot`) and after the
   * last foe of a night. Off under Reduce Motion.
   */
  readonly slow = new SlowMotion();
  /** The camera's trip to a big moment, holding the world meanwhile (`startCutaway`). */
  cutaway: Cutaway | null = null;
  /** The run's first meteor gets a cutaway; later ones only their banner. */
  meteorShown = false;
  /** The tick the last kill shot began, so two big kills in a row don't chain them. */
  private killShotAt = -KILL_SHOT_COOLDOWN;
  /** Scorched-earth decals (arcane kills), fading over ~a day. Render-only TTL. */
  scorches: ScorchDecal[] = [];
  private bossSpawnedTonight = false;
  /** The night's last raider has fallen: the "cleared" sting has played. */
  private waveClearedTonight = false;

  /** The surface's seeded shape, replaced by every `buildWorld`. */
  private terrain = new Terrain(0);

  get riverSide() { return this.terrain.riverSide; }
  get bridges() { return this.terrain.bridges; }
  get roads() { return this.terrain.roads; }
  get biomeQuadrants() { return this.terrain.biomeQuadrants; }
  private get zoneCenters() { return this.terrain.zoneCenters; }

  private nextId = 1;
  private taskPool: { title: string; overdue: boolean; priority: string; accent: string }[] = [];
  private spawnTimer = 0;
  private waveBudget = 0;

  bannerText = "";
  bannerColor = "#fff2a0";
  bannerTimer = 0;
  bannerDuration = 160;
  /** The story's line of the day: its own ticker under the banner, which event banners never replace. */
  storyText = "";
  storyTimer = 0;
  storyDuration = 160;
  /** The runestone's circle on screen, set by the renderer each frame; null when it is not drawn. */
  runestoneHit: { x: number; y: number; r: number } | null = null;
  /** How many of the story's lines the player has read off the runestone; the stone glows while more are waiting. */
  storyLinesRead = 0;
  /** The runestone card's story: scrolls itself slowly, and a drag inside `storyScrollHit` scrolls it by hand. */
  readonly storyScroll = new ScrollView({ autoSpeed: STORY_SCROLL_SPEED, startHold: 90, resumeAfter: 180 });
  /** Where the story's scrolling window sits on screen this frame (set by the HUD), or null. */
  storyScrollHit: { x: number; y: number; w: number; h: number } | null = null;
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
  raycast: ((sx: number, sy: number) => { x: number; y: number } | null) | null = null;

  constructor(spec: LittleFireSpec) {
    this.W = spec.width;
    this.H = spec.height;
    this.hud = spec.hud ?? NO_HUD;
    this.inputMode = spec.inputMode ?? "touch";
    this.best = spec.best ?? 0;
    this.liveProjects = spec.projects?.length ? spec.projects : DEMO_DATA.projects;
    this.projects = this.liveProjects;
    this.seed = seedFromProjects(this.projects);
    this.rand = seededRandom(this.seed);
    this.buildTaskPool();
    this.valhallaReached = hasReachedValhalla(spec.save);
    for (const cls of readMasteredClasses(spec.save)) this.masteredClasses.add(cls);
    const check = checkSave(spec.save);
    if (check.status === "ok") {
      this.savedRun = check.save;
      this.heroClass = check.save.heroClass;
    } else if (check.status === "stale") {
      this.saveNotice = "YOUR SAVED RUN COULD NOT BE LOADED BY THIS VERSION";
      this.pendingSave = null;
    }
    this.buildWorld();
  }

  private buildTaskPool(): void {
    this.taskPool = [];
    for (const p of this.liveProjects) {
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

  riverCenterY(x: number): number { return this.terrain.riverCenterY(x); }
  riverHalfWidth(x: number): number { return this.terrain.riverHalfWidth(x); }
  zoneAt(x: number, y: number): TerrainZone { return this.terrain.zoneAt(x, y); }
  bridgeDeckAt(x: number, y: number) { return this.terrain.bridgeDeckAt(x, y); }
  isDirtPath(x: number, y: number): boolean { return this.terrain.isDirtPath(x, y) || this.villageSystem.isGround(x, y); }
  groundHeight(x: number, y: number): number { return this.terrain.groundHeight(x, y); }
  createGroundSampler(): (x: number, y: number) => number { return this.terrain.createGroundSampler(); }
  terrainShape(): import("./passes/terrain-work").TerrainShape {
    return { seed: this.seed, terrain: { ...this.terrain }, village: this.village, fireX: this.fire.x, fireY: this.fire.y };
  }

  /** True if (x, y) is in the water channel and NOT on a bridge. Never underground. */
  isWater(x: number, y: number): boolean {
    return !this.cave && this.terrain.waterAt(x, y);
  }

  /** A swept step hits either rail even when both endpoints sit outside the deck. */
  crossesBridgeRail(px: number, py: number, nx: number, ny: number): boolean {
    return !this.cave && this.terrain.crossesBridgeRail(px, py, nx, ny);
  }

  /**
   * Reseed, clear the run's moving parts, lay the world out again, then place
   * what draws from `rand` after the layout: cave mouths and the rim nomad.
   */
  private buildWorld(): void {
    this.worldVersion++;
    this.rand = seededRandom(this.seed);
    this.resetRunState();
    this.terrain = new Terrain(this.seed);
    const camp = { seed: this.seed, fire: this.fire, tent: this.tent };
    const world = generateWorld(this.terrain, this.projects, this.rand, camp);
    this.trees = world.trees;
    this.rocks = world.rocks;
    this.npcs = world.npcs;
    this.fences = world.fences;
    this.torches = world.torches;
    this.decor = world.decor;
    this.decorBlockers = world.decorBlockers;
    this.caveEntrances = [];
    this.caveMode.placeCaveEntrances();
    this.villageSystem.build();
    // Place the nomadic zero-upkeep rim peddler: in the village through Act I, then out on the rim.
    this.relocateRimNomad();
  }

  /** What a new world never carries over. Draws nothing from `rand` and reads nothing. */
  private resetRunState(): void {
    this.slow.reset();
    this.cutaway = null;
    this.meteorShown = false;
    this.killShotAt = -KILL_SHOT_COOLDOWN;
    this.animFrac = 0;
    this.drops = [];
    this.enemies = [];
    this.penguinSystem.reset();
    this.cozyMode = false;
    this.cozyPenguinId = null;
    this.npcUnlock = null;
    this.npcTrade = null;
    this.nomadTrade = null;
    this.storyCard = null;
    this.storyText = "";
    this.storyTimer = 0;
    this.storyLinesRead = 0;
    this.oaths = [];
    this.oathChoices = null;
    this.oathsAfterCard = false;
    this.valhallaAfterCard = false;
    this.oathDay = 0;
    this.wandererSystem.babbles = [];
    this.cozySystem.cozySavedHero = null;
    this.shockwaves = [];
    this.projectiles = [];
    this.skyBolts = [];
    this.particles = [];
    this.pops = [];
    this.scorches = [];
    this.edgeEvent = null;
    this.rimNomad = null;
    this.bossSpawnedTonight = false;
  }

  /** Classes selectable on the title screen (Hearth Keeper unlocks once Valhalla is reached). */
  private availableClasses(): HeroClass[] {
    return this.valhallaReached ? ["range", "magic", "melee", "keeper"] : ["range", "magic", "melee"];
  }

  /** Class card rectangles on the title screen: name, emblem and strength, nothing twice (bottom-docked so the death/action stays visible mid-screen). */
  classCardRects(): { id: HeroClass; x: number; y: number; w: number; h: number }[] {
    const f = hudFrame(this.hud, this.W, this.H);
    const classes = this.availableClasses();
    const count = classes.length;
    const availW = f.content.rx - f.content.lx - 12;
    const gap = count > 3 ? 4 : 6;
    const cardW = Math.min(68, Math.floor((availW - gap * (count - 1)) / count));
    const totalW = cardW * count + gap * (count - 1);
    const x0 = Math.round(f.content.cx - totalW / 2);
    // Dock above the start button: button sits at bottom.y-28 (h 20),
    // cards sit 6px above it so the middle of the screen stays clear.
    const y0 = Math.round(f.bottom.y - 28 - 6 - CLASS_CARD_H);
    return classes.map((id, i) => ({
      id,
      x: x0 + i * (cardW + gap),
      y: y0,
      w: cardW,
      h: CLASS_CARD_H,
    }));
  }

  /** The start button; with a saved run waiting it shrinks to NEW RUN, left of CONTINUE on the same row. */
  startButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    const y = f.bottom.y - 28;
    if (this.savedRun) {
      const row = this.titleRow();
      return { x: row.x, y, w: TITLE_NEW_RUN_W, h: 20 };
    }
    const w = Math.min(148, f.content.rx - f.content.lx - 24);
    return { x: Math.round(f.content.cx - w / 2), y, w, h: 20 };
  }

  /** CONTINUE on the title screen, beside NEW RUN under the class cards, when a saved run is waiting. */
  continueButtonRect(): { x: number; y: number; w: number; h: number } | null {
    if (!this.savedRun) return null;
    const f = hudFrame(this.hud, this.W, this.H);
    const row = this.titleRow();
    const x = row.x + TITLE_NEW_RUN_W + 6;
    return { x, y: f.bottom.y - 28, w: row.x + row.w - x, h: 20 };
  }

  /** The title's Valhalla toggle, once Valhalla has been reached: right of the note line above the cards. */
  valhallaToggleRect(): { x: number; y: number; w: number; h: number } | null {
    if (!this.valhallaReached) return null;
    const row = this.titleRow();
    const w = 84;
    return { x: row.x + row.w - w, y: this.classCardRects()[0].y - 19, w, h: 14 };
  }

  private toggleValhallaMode(): void {
    this.valhallaMode = !this.valhallaMode;
    this.events.push("select");
  }

  /** The bottom row of the title screen, as wide as the class cards. */
  private titleRow(): { x: number; w: number } {
    const cards = this.classCardRects();
    const last = cards[cards.length - 1];
    return { x: cards[0].x, w: last.x + last.w - cards[0].x };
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

  caveExitButtonRect(): { x: number; y: number; w: number; h: number } {
    const hero = this.sheetButtonRect();
    return { ...hero, y: hero.y - hero.h - 2 };
  }

  /** On-screen action dome for touch/HUD (Attack/Chop). */
  private isActionButtonHit(x: number, y: number): boolean {
    const button = this.actionButtonRect();
    return x >= button.x - 6 && x <= button.x + button.w + 6 &&
      y >= button.y - 6 && y <= button.y + button.h + 6;
  }

  /** Claim an action touch independently of the finger driving the drag. */
  pressActionButton(x: number, y: number): boolean {
    if (this.state !== "play" || this.showMap || this.showSheet || this.npcUnlock || this.storyCard || this.oathChoices ||
      this.npcTrade || this.nomadTrade || this.cozyMode || this.caveChestOpen || !this.isActionButtonHit(x, y)) return false;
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
    if (item === "standard" || item === "forge") {
      this.weapon = item;
      if (item === "forge") this.weaponSeen = true;
    } else this.armor = item;
    this.events.push("select");
    return true;
  }

  sheetLayout() {
    const f = hudFrame(this.hud, this.W, this.H);
    const available = f.content.rx - f.content.lx - 6;
    const wide = available >= 292;
    const w = Math.max(1, Math.min(wide ? 418 : 224, available));
    const h = Math.min(314, this.H - this.hud.top - this.hud.bottom - 16);
    const x = Math.round(f.content.cx - w / 2);
    const y = this.hud.top + Math.round((this.H - this.hud.top - this.hud.bottom - h) / 2);
    const panel = { x, y, w, h };
    // On the expanded display the portrait may meet the fold, while every button stays to its right.
    const controlsX = wide ? Math.max(x + Math.floor(w / 2), Math.ceil(this.W / 2)) + 8 : x + 8;
    const controlsW = x + w - 8 - controlsX;
    const tabGap = 3;
    const tabW = Math.floor((controlsW - tabGap * 3) / 4);
    const tab = (i: number) => ({ x: controlsX + i * (tabW + tabGap), y: y + 8, w: tabW, h: 21 });
    const rowH = h >= 274 ? 23 : h >= 222 ? 19 : 15;
    const gearHeight = 25 + 3 * (rowH + 3) + 5 + 36;
    const equipY = wide ? Math.min(y + h - 30, y + 54 + gearHeight) : y + h - 30;
    const equip = { x: controlsX, y: equipY, w: controlsW, h: 22 };
    const detailY = equipY - 36;
    const rowsY = detailY - 5 - 3 * (rowH + 3);
    const categoryY = equipY - gearHeight;
    const window = wide
      ? { x: x + 4, y: y + 26, w: controlsX - x - 12, h: h - 31 }
      : { x: x + 4, y: y + 35, w: w - 8, h: Math.max(0, categoryY - y - 40) };
    const categoryW = Math.floor((controlsW - 6) / 3);
    const slots = (["weapon", "armor", "relic0"] as const).map((id, i) => ({
      id, x: controlsX + i * (categoryW + 3), y: categoryY, w: categoryW, h: 21,
    }));
    const row = (i: number) => ({ x: controlsX, y: rowsY + i * (rowH + 3), w: controlsW, h: rowH });
    const items = this.gearChoices.map((id, i) => ({ id, ...row(i) }));
    const relicRows = (["relic0", "relic1", "relic2"] as const).map((id, i) => ({ id, ...row(i) }));
    return { panel, window, slots, items, relicRows, equip, detailY,
      hero: tab(0), equipment: tab(1), camp: tab(2), close: tab(3) };
  }

  get campSites(): CampSite[] {
    const sites: CampSite[] = [{ id: "hearth", name: "HEARTH", accent: "#ffb347",
      x: this.fire.x, y: this.fire.y, known: true }];
    for (const n of this.npcs) {
      sites.push({ id: n.id, name: n.name, accent: n.accent, x: n.fireX, y: n.fireY,
        known: n.discovered || this.fog.known(n.fireX, n.fireY), wanderer: n });
    }
    const n = this.rimNomad;
    if (n) sites.push({ id: "bram", name: n.name, accent: n.accent, x: n.fireX, y: n.fireY,
      known: n.discovered || this.fog.known(n.fireX, n.fireY), nomad: n });
    return sites;
  }

  get selectedCamp(): CampSite {
    const sites = this.campSites;
    return sites.find(site => site.id === this.campSelection) ?? sites[0];
  }

  campLayout() {
    const { panel, equip, slots, window } = this.sheetLayout();
    const stacked = equip.x === panel.x + 8;
    const extra = stacked && !this.cave ? clamp(panel.h - 260, 0, 40) : 0;
    const top = this.cave ? panel.y + 38 : slots[0].y + extra;
    const h = panel.h >= 244 ? 24 : 19;
    const w = Math.floor((equip.w - 4) / 2);
    const sites = this.campSites;
    const cards = sites.map((site, i) => ({
      site, x: equip.x + (i % 2) * (w + 4), y: top + Math.floor(i / 2) * (h + 3), w, h,
    }));
    return { cards, window: { ...window, h: window.h + extra }, x: equip.x, w: equip.w, detailY: top + Math.ceil(cards.length / 2) * (h + 3) + 5 };
  }

  /** What the selected gear slot can wear: the owned weapons or armor; a relic slot has no choices. */
  get gearChoices(): EquipmentId[] {
    const owned = this.ownedEquipment;
    if (this.gearSlot === "weapon") return owned.filter(id => id === "standard" || id === "forge");
    if (this.gearSlot === "armor") return owned.filter(id => id !== "standard" && id !== "forge");
    return [];
  }

  /** The focused item may be from an older save or a different slot. */
  get gearChoice(): EquipmentId {
    return this.gearChoices.includes(this.selectedItem) ? this.selectedItem
      : this.gearSlot === "armor" ? this.armor : this.weapon;
  }

  get gearPreview(): EquipmentId | null {
    if (!this.showSheet || this.sheetTab !== "equipment" || !this.gearChoices.length) return null;
    const choice = this.gearChoice;
    return choice === this.weapon || choice === this.armor ? null : choice;
  }

  /** Selects a GEAR slot; a worn slot's choice starts at what is worn. */
  selectGearSlot(slot: GearSlot): void {
    this.gearSlot = slot;
    if (slot === "weapon") this.selectedItem = this.weapon;
    else if (slot === "armor") this.selectedItem = this.armor;
    this.events.push("select");
  }

  /** The MAP button: off, the overlay near, the overlay far, the full map, then off (without the overlay: off and the full map). */
  /** Reveals the fog around the hero; a new run knows only the fire's clearing (an older save also its found camps). */
  private stepFog(): void {
    const fog = this.fog;
    if (!fog.seeded) {
      fog.seeded = true;
      fog.reveal(this.fire.x, this.fire.y, FOG_SIGHT * 1.5);
      for (const n of this.npcs) if (n.discovered) fog.reveal(n.fireX, n.fireY, FOG_SIGHT);
    }
    if (this.t % 6 === 0) fog.reveal(this.hero.x, this.hero.y, FOG_SIGHT);
  }

  private cycleMap(): void {
    if (!MAP_OVERLAY_ENABLED) {
      this.showMap = !this.showMap;
      if (this.showMap) this.showSheet = false;
      this.events.push("panel");
      return;
    }
    if (this.showMap) this.showMap = false;
    else if (this.mapOverlay && this.mapZoom === 0) this.mapZoom = 1;
    else if (this.mapOverlay) { this.mapOverlay = false; this.showMap = true; this.showSheet = false; }
    else { this.mapOverlay = true; this.mapZoom = 0; }
    this.events.push("panel");
  }

  private toggleSheet(): void {
    this.showSheet = !this.showSheet;
    if (this.showSheet) {
      this.campSelection = "hearth";
      // A skill come with the act opens the sheet on it, tagged NEW for this look.
      this.sheetFresh = this.newSkill ? skillTier(this.day) : 0;
      if (this.sheetFresh) {
        this.sheetTab = "hero";
        if (this.heroSkillCardFits(this.sheetFresh)) this.skillsSeen = this.sheetFresh;
      } else if (this.newWeapon) {
        this.sheetTab = "equipment";
        this.gearSlot = "weapon";
        this.selectedItem = "forge";
        this.weaponSeen = true;
      }
      this.showMap = false;
      this.keys.clear();
      this.moveTarget = null;
      this.cancel();
    }
    this.events.push("panel");
  }

  /** Whether the Hero sheet's skill card for `tier` (1..3) fits in the current panel height. */
  private heroSkillCardFits(tier: number): boolean {
    const { panel, window: win, equip, slots } = this.sheetLayout();
    const wide = equip.x > panel.x + 8;
    const bottomY = panel.y + panel.h - 8;
    const chipH = wide ? 17 : 15;
    const skillH = wide ? 24 : 21;
    let y = wide ? panel.y + 36 : slots[0].y;
    if (win.h < 38) y += 10;
    y += 10 + (chipH + 3) + (chipH + 6) + 9;
    return y + (tier - 1) * (skillH + 3) + skillH <= bottomY;
  }

  private onSheetDown(x: number, y: number): void {
    const layout = this.sheetLayout();
    if (inRect(layout.close, x, y) || !inRect(layout.panel, x, y)) {
      this.toggleSheet();
    } else if (inRect(layout.hero, x, y)) {
      this.sheetTab = "hero";
    } else if (inRect(layout.equipment, x, y)) {
      this.sheetTab = "equipment";
      if (this.hasForgedWeapon) this.weaponSeen = true;
    } else if (inRect(layout.camp, x, y)) {
      this.sheetTab = "camp";
    } else if (this.sheetTab === "camp") {
      const card = this.campLayout().cards.find(rect => inRect(rect, x, y));
      if (card && card.site.id !== this.campSelection) {
        this.campSelection = card.site.id;
        this.events.push("select");
      }
    } else if (this.sheetTab === "equipment") {
      const slot = layout.slots.find(rect => inRect(rect, x, y));
      if (slot) this.selectGearSlot(slot.id);
      else if (this.gearSlot.startsWith("relic")) {
        const relic = layout.relicRows.find(rect => inRect(rect, x, y));
        if (relic) this.selectGearSlot(relic.id);
      } else {
        const item = layout.items.find(rect => inRect(rect, x, y));
        if (item) this.selectedItem = item.id;
        else if (inRect(layout.equip, x, y) && this.gearPreview) this.equipItem(this.gearPreview);
      }
    }
  }

  private onSheetKey(code: string, isDown: boolean): boolean {
    if (!isDown) return true;
    if (code === "Escape" || code === "KeyC") {
      this.toggleSheet();
      return true;
    }
    if (code === "Tab") {
      this.sheetTab = SHEET_TABS[(SHEET_TABS.indexOf(this.sheetTab) + 1) % SHEET_TABS.length];
      if (this.sheetTab === "equipment" && this.hasForgedWeapon) this.weaponSeen = true;
      return true;
    }
    if (code === "KeyM") {
      this.toggleSheet();
      if (this.cave) this.caveMode.toggleCaveMap();
      else this.cycleMap();
      return true;
    }
    if (this.sheetTab === "camp" && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(code)) {
      const sites = this.campSites;
      const current = sites.findIndex(site => site.id === this.campSelection);
      const step = code === "ArrowLeft" ? -1 : code === "ArrowRight" ? 1 : code === "ArrowUp" ? -2 : 2;
      this.campSelection = sites[(Math.max(0, current) + step + sites.length) % sites.length].id;
      this.events.push("select");
      return true;
    }
    if (this.sheetTab === "equipment") {
      // Left and right move between the slots; up and down through a slot's choices.
      if (code === "ArrowLeft" || code === "ArrowRight") {
        const category = Math.min(2, GEAR_SLOTS.indexOf(this.gearSlot));
        const next = (category + (code === "ArrowLeft" ? 2 : 1)) % 3;
        this.selectGearSlot(GEAR_SLOTS[next]);
        return true;
      }
      if (code === "ArrowUp" || code === "ArrowDown") {
        const items = this.gearChoices;
        const direction = code === "ArrowUp" ? -1 : 1;
        if (items.length) {
          const next = items.indexOf(this.gearChoice) + direction;
          this.selectedItem = items[(next + items.length) % items.length];
        } else {
          const next = GEAR_SLOTS.indexOf(this.gearSlot) - 2 + direction;
          this.selectGearSlot(GEAR_SLOTS[2 + (next + 3) % 3]);
        }
        return true;
      }
      if (code === "Enter" || code === "Space") {
        if (this.gearPreview) this.equipItem(this.gearPreview);
        return true;
      }
    }
    if (code === "Enter" || code === "Space") this.toggleSheet();
    return true;
  }

  /** A class skill has come with the act that the hero sheet has not shown yet: HERO wears a dot, the skill a NEW tag. */
  get newSkill(): boolean {
    return this.state === "play" && skillTier(this.day) > this.skillsSeen;
  }

  /** A forged weapon has unlocked that the hero sheet has not shown yet: HERO wears a dot until viewed or equipped. */
  get newWeapon(): boolean {
    return this.state === "play" && this.hasForgedWeapon && !this.weaponSeen && this.weapon !== "forge";
  }

  /** The hero's class skills today (`skills.ts`): one per act begun. */
  get skills(): readonly Skill[] { return skillsFor(this.heroClass, this.day); }

  hasSkill(id: SkillId): boolean { return this.skills.some(k => k.id === id); }

  /** The Warden's hearth shield is up: they stand by the fire. */
  get hearthShieldUp(): boolean { return this.fireSystem.hearthShieldUp; }

  get heroAttackRange(): number {
    return (HERO_SPECS[this.heroClass].range + WEAPONS[this.heroClass][this.weapon].cleave) * this.relicStats.reach;
  }

  private unlockForgedWeapon(): boolean {
    if (this.hasForgedWeapon) return false;
    this.hasForgedWeapon = true;
    this.selectedItem = "forge";
    return true;
  }

  private static readonly BASE_HP: Record<HeroClass, number> = { range: 100, magic: 100, melee: 120, keeper: 145 };

  /** Recompute upgrade tiers and derived caps from active NPC craft levels and edge-event boons. */
  syncUpgradeStats(): void {
    const byId = (id: NpcRole) => this.npcs.find((n) => n.id === id)?.level ?? 0;
    this.upgrades.power = byId("smith");
    this.upgrades.boots = byId("wayfarer");
    this.upgrades.hearth = byId("keeper");
    this.upgrades.wisp = byId("mystic");

    const baseHp = LittleFireSim.BASE_HP[this.heroClass];
    const prevMaxHp = this.hero.maxHp;
    this.hero.maxHp = this.hasOath("glass-hero") ? 1
      : baseHp + (this.heroLevel - 1) * 10 + this.upgrades.boots * 25 + this.boons.waystone * 10 + this.relicStats.health;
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
    const glass = this.hasOath("glass-hero") ? GLASS_HERO_DAMAGE : 1;
    return Math.round(spec.damage * growth * WEAPONS[this.heroClass][weapon].damage * this.relicStats.power * glass);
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
    let boots = 0;
    for (let tier = 0; tier < this.upgrades.boots; tier++) boots += BOOTS_STRIDE[Math.min(tier, BOOTS_STRIDE.length - 1)];
    const raw = (1 + boots + this.boons.waystone * WAYSTONE_STRIDE) * ARMOR[armor].speed * this.relicStats.speed;
    return Math.min(raw, this.cave ? CAVE_SPEED_CAP : HERO_SPEED_CAP);
  }

  /** Start a new run with the chosen hero class, in a world built from the workspace as it is now. */
  startGame(cls: HeroClass = this.heroClass): void {
    this.beginRun(cls, this.liveProjects);
    this.checkpointRun();
  }

  /** A fresh run of `cls` in the world `projects` build. */
  private beginRun(cls: HeroClass, projects: ArcadeProject[]): void {
    this.projects = projects;
    this.seed = seedFromProjects(projects);
    this.savedRun = null;
    this.saveNotice = null;
    this.confirmNewRun = false;
    this.previewingSave = false;
    this.valhallaRun = this.valhallaReached && this.valhallaMode;
    this.caveMode.restoreSurface?.();
    this.caveMode.restoreSurface = null;
    this.cave = null;
    this.caveEntrance = null;
    this.caveEntrances = [];
    this.relics = [];
    this.fog = new Fog();
    this.caveMode.caveAttempted = false;
    this.caveMode.caveRun++;
    this.caveMode.resetGuardian();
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
    this.stormSystem.reset();
    this.snowCover = 0;
    this.chill = 0;
    this.showMap = false;
    this.showSheet = false;
    this.sheetTab = "hero";
    this.skillsSeen = 1;
    this.weaponSeen = false;
    this.selectedItem = "standard";
    this.weapon = "standard";
    this.armor = "clothes";
    this.hasForgedWeapon = false;
    this.foeSystem.taskCursor = 0;
    this.spawnTimer = 0;
    this.waveBudget = 0;
    this.upgrades = { power: 0, boots: 0, hearth: 0, wisp: 0 };
    this.boons = { meteor: 0, waystone: 0, heartwood: 0, lantern: 0 };
    this.wandererSystem.wispCd = 0;
    this.edgeEventsClaimed = 0;
    this.rimSystem.lastEdgeKind = null;
    this.rimSystem.prevNomadQuad = -1;

    this.buildWorld();
    this.discoverCave(false);

    const maxHp = LittleFireSim.BASE_HP[cls];
    this.soundCues.length = 0;
    this.soundSystem.nextEnemyCall = 0;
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
      blinkCd: 0,
    };
    this.skillShots = 0;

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

  /** Sound's own randomness, so the soundscape never shifts the seeded gameplay. */
  private soundRand = mulberry32(0x50da);
  /** What the extracted systems (`systems/`) may touch. Getters, so they follow the sim replacing arrays on a new run. */
  private readonly ctx: SimCtx = ((sim: LittleFireSim): SimCtx => ({
    get seed() { return sim.seed; },
    stepHero: (...args) => sim.stepHero(...args),
    stepProjectiles: (...args) => sim.projectileSystem.stepProjectiles(...args),
    stepEnemies: (...args) => sim.stepEnemies(...args),
    stepEnemyCall: (...args) => sim.soundSystem.stepEnemyCall(...args),
    stepSoundscape: (...args) => sim.soundSystem.stepSoundscape(...args),
    stepWarnings: (...args) => sim.soundSystem.stepWarnings(...args),
    stepParticles: (...args) => sim.particleSystem.stepParticles(...args),
    stepSkyBolts: () => sim.stepSkyBolts(),
    get caveEntrances() { return sim.caveEntrances; },
    suspendSurface: (...args) => sim.suspendSurface(...args),
    damageToHero: (...args) => sim.fireSystem.damageToHero(...args),
    knockHeroDown: (...args) => sim.knockHeroDown(...args),
    caveLineIsClear: (...args) => sim.caveMode.caveLineIsClear(...args),
    get caveRoom() { return sim.caveRoom; },
    breakCavePot: (...args) => sim.caveMode.breakCavePot(...args),
    damageEnemy: (...args) => sim.damageEnemy(...args),
    get foeShots() { return sim.foeShots; },
    strikeFire: (...args) => sim.fireSystem.strikeFire(...args),
    shieldFire: (damage) => sim.stormSystem.shieldFire(damage),
    climbingGuardian: () => sim.caveMode.climbingGuardian(),
    slayGuardian: () => sim.caveMode.slayGuardian(),
    get guardian() { return sim.caveMode.guardian; },
    get windbreak() { return sim.stormSystem.windbreak; },
    strikeHero: (...args) => sim.strikeHero(...args),
    hasOath: (id) => sim.hasOath(id),
    hasSkill: (id) => sim.hasSkill(id),
    get cave() { return sim.cave; },
    get cavePathOpen() { return sim.cavePathOpen; },
    zoneAt: (...args) => sim.zoneAt(...args),
    get animT() { return sim.animT; },
    get healFxT() { return sim.healFxT; },
    set healFxT(value) { sim.healFxT = value; },
    bridgeDeckAt: (...args) => sim.bridgeDeckAt(...args),
    snowDepthAt: (...args) => sim.snowDepthAt(...args),
    get penguins() { return sim.penguins; },
    get cozyPenguinId() { return sim.cozyPenguinId; },
    set cozyPenguinId(v) { sim.cozyPenguinId = v; },
    get showMap() { return sim.showMap; },
    set showMap(v) { sim.showMap = v; },
    get showSheet() { return sim.showSheet; },
    set showSheet(v) { sim.showSheet = v; },
    get dragOrigin() { return sim.dragOrigin; },
    set dragOrigin(v) { sim.dragOrigin = v; },
    get dragCurrent() { return sim.dragCurrent; },
    set dragCurrent(v) { sim.dragCurrent = v; },
    get dragMoved() { return sim.dragMoved; },
    set dragMoved(v) { sim.dragMoved = v; },
    riverHalfWidth: (...args) => sim.riverHalfWidth(...args),
    get bridges() { return sim.bridges; },
    get riverSide() { return sim.riverSide; },
    get edgeEventsClaimed() { return sim.edgeEventsClaimed; },
    set edgeEventsClaimed(v) { sim.edgeEventsClaimed = v; },
    get rocks() { return sim.rocks; },
    get decorBlockers() { return sim.decorBlockers; },
    babble: (...args) => sim.wandererSystem.babble(...args),
    get hud() { return sim.hud; },
    get W() { return sim.W; },
    get H() { return sim.H; },
    get npcTrade() { return sim.npcTrade; },
    set npcTrade(v) { sim.npcTrade = v; },
    get nomadTrade() { return sim.nomadTrade; },
    set nomadTrade(v) { sim.nomadTrade = v; },
    get keys() { return sim.keys; },
    get moveTarget() { return sim.moveTarget; },
    set moveTarget(v) { sim.moveTarget = v; },
    cancel: (...args) => sim.cancel(...args),
    get npcUnlock() { return sim.npcUnlock; },
    set npcUnlock(v) { sim.npcUnlock = v; },
    get cozyMode() { return sim.cozyMode; },
    set cozyMode(v) { sim.cozyMode = v; },
    get campTopUps() { return sim.campTopUps; },
    set campTopUps(v) { sim.campTopUps = v; },
    get tradesMade() { return sim.tradesMade; },
    set tradesMade(v) { sim.tradesMade = v; },
    unlockForgedWeapon: (...args) => sim.unlockForgedWeapon(...args),
    get heroAttackDamage() { return sim.heroAttackDamage; },
    get boons() { return sim.boons; },
    setRimNomadSay: (...args) => sim.rimSystem.setRimNomadSay(...args),
    get projectiles() { return sim.projectiles; },
    get currentZone() { return sim.currentZone; },
    groundHeight: (...args) => sim.groundHeight(...args),
    get armor() { return sim.armor; },
    get state() { return sim.state; },
    get nearbyNpc() { return sim.nearbyNpc; },
    get nearbyRimNomad() { return sim.nearbyRimNomad; },
    get nearbyEdgeEvent() { return sim.nearbyEdgeEvent; },
    canWalkTo: (...args) => sim.canWalkTo(...args),
    get shake() { return sim.shake; },
    set shake(v) { sim.shake = v; },
    get cycleTick() { return sim.cycleTick; },
    set cycleTick(v) { sim.cycleTick = v; },
    get caveAttempted() { return sim.caveMode.caveAttempted; },
    set caveAttempted(v) { sim.caveMode.caveAttempted = v; },
    discoverCave: (...args) => sim.discoverCave(...args),
    get day() { return sim.day; },
    set day(v) { sim.day = v; },
    get edgeEvent() { return sim.edgeEvent; },
    set edgeEvent(v) { sim.edgeEvent = v; },
    spawnEdgeEvent: (...args) => sim.spawnEdgeEvent(...args),
    banner: (...args) => sim.banner(...args),
    tellStory: (...args) => sim.tellStory(...args),
    get bossSpawnedTonight() { return sim.bossSpawnedTonight; },
    set bossSpawnedTonight(v) { sim.bossSpawnedTonight = v; },
    get waveBudget() { return sim.waveBudget; },
    set waveBudget(v) { sim.waveBudget = v; },
    get spawnTimer() { return sim.spawnTimer; },
    set spawnTimer(v) { sim.spawnTimer = v; },
    get waveClearedTonight() { return sim.waveClearedTonight; },
    set waveClearedTonight(v) { sim.waveClearedTonight = v; },
    get upgrades() { return sim.upgrades; },
    endRun: (...args) => sim.endRun(...args),
    spawnWaveEnemy: (...args) => sim.spawnWaveEnemy(...args),
    spawnAmbushPack: (...args) => sim.foeSystem.spawnAmbushPack(...args),
    spawnDuskInterceptor: () => sim.foeSystem.spawnDuskInterceptor(),
    spawnCampRaider: (...args) => sim.foeSystem.spawnCampRaider(...args),
    get fireLightRadius() { return sim.fireLightRadius; },
    spawnBoss: (...args) => sim.spawnBoss(...args),
    get heroLevel() { return sim.heroLevel; },
    get nightsSurvived() { return sim.nightsSurvived; },
    set nightsSurvived(v) { sim.nightsSurvived = v; },
    get caveEntrance() { return sim.caveEntrance; },
    set caveEntrance(v) { sim.caveEntrance = v; },
    syncUpgradeStats: (...args) => sim.syncUpgradeStats(...args),
    get selectedItem() { return sim.selectedItem; },
    set selectedItem(v) { sim.selectedItem = v; },
    get relics() { return sim.relics; },
    set relics(v) { sim.relics = v; },
    get relicStats() { return sim.relicStats; },
    relicLevel: (id) => sim.relicLevel(id),
    get torches() { return sim.torches; },
    relocateRimNomad: (...args) => sim.relocateRimNomad(...args),
    get masteredClasses() { return sim.masteredClasses; },
    get drops() { return sim.drops; },
    get heroChopDamage() { return sim.heroChopDamage; },
    get treesChopped() { return sim.treesChopped; },
    set treesChopped(v) { sim.treesChopped = v; },
    get trees() { return sim.trees; },
    set trees(v) { sim.trees = v; },
    get heroClass() { return sim.heroClass; },
    get scorches() { return sim.scorches; },
    get shockwaves() { return sim.shockwaves; },
    set shockwaves(v) { sim.shockwaves = v; },
    get hero() { return sim.hero; },
    get fire() { return sim.fire; },
    get tent() { return sim.tent; },
    get enemies() { return sim.enemies; },
    set enemies(v) { sim.enemies = v; },
    get npcs() { return sim.npcs; },
    get rimNomad() { return sim.rimNomad; },
    set rimNomad(v) { sim.rimNomad = v; },
    get phase() { return sim.phase; },
    set phase(v) { sim.phase = v; },
    get weather() { return sim.weather; },
    set weather(v) { sim.weather = v; },
    get snowCover() { return sim.snowCover; },
    set snowCover(v) { sim.snowCover = v; },
    get calm() { return sim.calm; },
    get t() { return sim.t; },
    get events() { return sim.events; },
    get pops() { return sim.pops; },
    get particles() { return sim.particles; },
    rand: () => sim.rand(),
    soundRand: () => sim.soundRand(),
    nextId: () => sim.nextId++,
    soundAt: (event, at) => sim.soundSystem.soundAt(event, at),
    burst: (x, y, z, color, count) => sim.particleSystem.spawnBurst(x, y, z, color, count),
    dust: (...args) => sim.particleSystem.spawnDust(...args),
    addScore: (points) => sim.addScore(points),
    isWater: (x, y) => sim.isWater(x, y),
    isEnemyBlocked: (...args) => sim.isEnemyBlocked(...args),
    surfaceZ: (...args) => sim.surfaceZ(...args),
    riverCenterY: (x) => sim.riverCenterY(x),
    addScorch: (...args) => sim.addScorch(...args),
    bridgeWaypoint: (...args) => sim.bridgeWaypoint(...args),
    caveFoeWaypoint: (...args) => sim.caveMode.caveFoeWaypoint(...args),
    get cleared() { return sim.cleared; },
    crossesBridgeRail: (...args) => sim.crossesBridgeRail(...args),
    damageToFire: (...args) => sim.fireSystem.damageToFire(...args),
    get deaths() { return sim.deaths; },
    get foesSlain() { return sim.foesSlain; },
    set foesSlain(v) { sim.foesSlain = v; },
    get hitstop() { return sim.hitstop; },
    set hitstop(v) { sim.hitstop = v; },
    isCaveEntranceBlocked: (...args) => sim.isCaveEntranceBlocked(...args),
    launchFoeShot: (...args) => sim.projectileSystem.launchFoeShot(...args),
    pushDrop: (...args) => sim.pushDrop(...args),
    get projects() { return sim.projects; },
    get zoneCenters() { return sim.zoneCenters; },
    get villageHome() { return sim.villageSystem.home; },
    villageRaidBearing: () => sim.villageSystem.raidBearing(),
    killShot: (...args) => sim.killShot(...args),
    startCutaway: (...args) => sim.startCutaway(...args),
    get meteorShown() { return sim.meteorShown; },
    set meteorShown(v) { sim.meteorShown = v; },
    slowMotion: (...args) => sim.slow.start(...args),
    get slowActive() { return sim.slow.active; },
    stepCaveBoss: (...args) => sim.caveMode.stepCaveBoss(...args),
    stepFoeShots: (...args) => sim.projectileSystem.stepFoeShots(...args),
    get taskPool() { return sim.taskPool; },
  }))(this);

  private readonly penguinSystem = new PenguinSystem(this.ctx);
  private readonly caveMode = new CaveMode(this.ctx);
  private readonly projectileSystem = new ProjectileSystem(this.ctx);
  private readonly soundSystem = new SoundSystem(this.ctx);
  private readonly cozySystem = new CozySystem(this.ctx);
  private readonly rimSystem = new RimSystem(this.ctx);
  private readonly wandererSystem = new WandererSystem(this.ctx);
  private readonly fireSystem = new FireSystem(this.ctx);
  private readonly clockSystem = new ClockSystem(this.ctx);
  private readonly woodlandSystem = new WoodlandSystem(this.ctx);
  private readonly particleSystem = new ParticleSystem(this.ctx);
  private readonly foeSystem = new FoeSystem(this.ctx);
  private readonly stormSystem = new StormSystem(this.ctx);
  private readonly villageSystem = new VillageSystem(this.ctx);

  /** The village (owned by `systems/village.ts`): standing in Act I, ruins in Act II, remnants after. */
  get village() { return this.villageSystem.village; }
  get villageStage() { return this.villageSystem.stage; }
  get villageDressing() { return this.villageSystem.dressing; }
  /** A burned village's beam within salvage reach. */
  get nearbyBeam(): Beam | null { return this.villageSystem.nearbyBeam; }

  /** The windbreak at the fire on a storm night (owned by `systems/storm.ts`). */
  get windbreak(): Windbreak | null { return this.stormSystem.windbreak; }
  /** Ticks until an announced storm gust lands at the fire; 0 when none is coming. */
  get gustWarn(): number { return this.stormSystem.gustWarn; }
  get canBuildWindbreak(): boolean { return this.stormSystem.canBuildWindbreak; }
  buildWindbreak(): boolean { return this.stormSystem.buildWindbreak(); }

  /** Campfire penguins (owned by `systems/penguins.ts`). */
  get penguins(): Penguin[] {
    return this.penguinSystem.penguins;
  }

  set penguins(list: Penguin[]) {
    this.penguinSystem.penguins = list;
  }

  // ── System delegates ──
  get cave(): CaveMode["cave"] { return this.caveMode.cave; }
  set cave(v) { this.caveMode.cave = v; }
  /** The chest's relics this cavern visit, and the one waiting for a relic to give up. */
  get chestOffer() { return this.caveMode.chestOffer; }
  get pendingRelic() { return this.caveMode.pendingRelic; }
  get caveSeen() { return this.caveMode.caveSeen; }
  set caveSeen(v) { this.caveMode.caveSeen = v; }
  get caveGlimpsed() { return this.caveMode.caveGlimpsed; }
  set caveGlimpsed(v) { this.caveMode.caveGlimpsed = v; }
  get caveMapPan() { return this.caveMode.caveMapPan; }
  set caveMapPan(v) { this.caveMode.caveMapPan = v; }
  get canDrainCaveLake() { return this.caveMode.canDrainCaveLake; }
  get nearbyCrackedWall() { return this.caveMode.nearbyCrackedWall; }
  discoverCave(...args: Parameters<CaveMode["discoverCave"]>) { return this.caveMode.discoverCave(...args); }
  get hasAttemptedCave() { return this.caveMode.hasAttemptedCave; }
  get canEnterCave() { return this.caveMode.canEnterCave; }
  /** Act III's cavern guardian, once woken (owned by `systems/cave.ts`). */
  get guardian() { return this.caveMode.guardian; }
  enterCave(...args: Parameters<CaveMode["enterCave"]>) { return this.caveMode.enterCave(...args); }
  get caveRoom() { return this.caveMode.caveRoom; }
  private startCaveEncounter(...args: Parameters<CaveMode["startCaveEncounter"]>) { return this.caveMode.startCaveEncounter(...args); }
  caveRewardRects(...args: Parameters<CaveMode["caveRewardRects"]>) { return this.caveMode.caveRewardRects(...args); }
  get cavePathOpen(): CaveMode["cavePathOpen"] { return this.caveMode.cavePathOpen; }
  get caveChestOpen() { return this.caveMode.caveChestOpen; }
  chooseCaveReward(...args: Parameters<CaveMode["chooseCaveReward"]>) { return this.caveMode.chooseCaveReward(...args); }
  leaveCave(...args: Parameters<CaveMode["leaveCave"]>) { return this.caveMode.leaveCave(...args); }
  private beginCaveAttack(...args: Parameters<CaveMode["beginCaveAttack"]>) { return this.caveMode.beginCaveAttack(...args); }
  get soundCues() { return this.soundSystem.soundCues; }
  get impactProbe() { return this.soundSystem.impactProbe; }
  set impactProbe(v) { this.soundSystem.impactProbe = v; }
  get impactEcho() { return this.soundSystem.impactEcho; }
  set impactEcho(v) { this.soundSystem.impactEcho = v; }
  get acousticDebug() { return this.soundSystem.acousticDebug; }
  pendingImpactProbe() { return this.soundSystem.pendingImpactProbe(); }
  hearReflection(...args: Parameters<SoundSystem["hearReflection"]>) { return this.soundSystem.hearReflection(...args); }
  get weaponReflection() { return this.soundSystem.weaponReflection; }
  /** Debug: the cave's routes as they stand (see CaveMode.debugRoutes); null above ground. */
  debugRoutes() { return this.caveMode.debugRoutes(); }
  /** Debug: sounds played lately, for the sound-cue overlay. */
  get debugSoundLog() { return this.soundSystem.debugLog; }
  /** A ray-tracing renderer's hearing map (muffling and reverb only); see TracedHearing. */
  setTracedHearing(h: TracedHearing | undefined) { this.soundSystem.traced = h; }
  /** The hearing map if it is fresh (under a second old), for the acoustics debug view. */
  get tracedHearing(): TracedHearing | undefined {
    const t = this.soundSystem.traced;
    return t && Date.now() - t.at < 1000 ? t : undefined;
  }
  /** The last lightning strike (animT and where), for the renderer's flash. */
  get lightning() { return this.soundSystem.lightning; }
  get acousticSpace() { return this.soundSystem.acousticSpace; }
  get ambience() { return this.soundSystem.ambience; }
  get nearbyCozyPenguin() { return this.cozySystem.nearbyCozyPenguin; }
  enterCozyMode(...args: Parameters<CozySystem["enterCozyMode"]>) { return this.cozySystem.enterCozyMode(...args); }
  exitCozyMode(...args: Parameters<CozySystem["exitCozyMode"]>) { return this.cozySystem.exitCozyMode(...args); }
  spawnEdgeEvent(...args: Parameters<RimSystem["spawnEdgeEvent"]>) { return this.rimSystem.spawnEdgeEvent(...args); }
  get nearbyEdgeEvent() { return this.rimSystem.nearbyEdgeEvent; }
  claimEdgeEvent(...args: Parameters<RimSystem["claimEdgeEvent"]>) { return this.rimSystem.claimEdgeEvent(...args); }
  get nearbyRimNomad() { return this.rimSystem.nearbyRimNomad; }
  relocateRimNomad(...args: Parameters<RimSystem["relocateRimNomad"]>) { return this.rimSystem.relocateRimNomad(...args); }
  tradeWithRimNomad(...args: Parameters<RimSystem["tradeWithRimNomad"]>) { return this.rimSystem.tradeWithRimNomad(...args); }
  nomadTradeLayout() { return this.rimSystem.nomadTradeLayout(); }
  nomadTradeReady(nomad: RimNomad) { return this.rimSystem.nomadTradeReady(nomad); }
  get nomadNews() { return this.rimSystem.nomadNews; }
  private openNomadTrade(nomad: RimNomad): void {
    if (this.refuseLoneRoad(nomad)) return;
    this.rimSystem.openNomadTrade(nomad);
  }

  /** The Lone Road oath: no camp will trade. True when it turned the hero away. */
  private refuseLoneRoad(at: { x: number; y: number; z: number }): boolean {
    if (!this.hasOath("lone-road")) return false;
    this.pops.push({ text: "YOU SWORE THE LONE ROAD", color: "#ffd58c", x: at.x, y: at.y, z: at.z + 30, life: 60 });
    this.events.push("select");
    return true;
  }
  get nearbyNpc() { return this.wandererSystem.nearbyNpc; }
  npcUpgradeCost(...args: Parameters<WandererSystem["npcUpgradeCost"]>) { return this.wandererSystem.npcUpgradeCost(...args); }
  npcTradeOptions(...args: Parameters<WandererSystem["npcTradeOptions"]>) { return this.wandererSystem.npcTradeOptions(...args); }
  npcTradeLayout(...args: Parameters<WandererSystem["npcTradeLayout"]>) { return this.wandererSystem.npcTradeLayout(...args); }
  /**
   * Close the upgrade card. If the camp can be upgraded again with the wood in hand, go
   * straight back to its trade panel (the close-up stays) instead of pulling away, so a
   * second upgrade is one tap. Escape always leaves.
   */
  private dismissNpcUnlock(stay = true): void {
    const npc = this.npcUnlock?.npc;
    this.npcUnlock = null;
    if (stay && npc && this.npcTradeOptions(npc).upgrade.enabled) this.openNpcTrade(npc);
  }
  private openNpcTrade(npc: WandererCamp): void {
    if (this.refuseLoneRoad(npc)) return;
    this.wandererSystem.openNpcTrade(npc);
  }
  private setNpcSay(...args: Parameters<WandererSystem["setNpcSay"]>) { return this.wandererSystem.setNpcSay(...args); }
  tradeWithNpc(...args: Parameters<WandererSystem["tradeWithNpc"]>) { return this.wandererSystem.tradeWithNpc(...args); }
  get hearthWard() { return this.fireSystem.hearthWard; }
  get heroFireDist() { return this.fireSystem.heroFireDist; }
  get canFeedFire() { return this.fireSystem.canFeedFire; }
  get canPlaceTorch() { return this.fireSystem.canPlaceTorch; }
  placeTorch(): boolean { return this.fireSystem.placeTorch(); }
  feedFire(): boolean { return this.fireSystem.feedFire(); }
  get fireLightRadius() { return this.fireSystem.fireLightRadius; }

  private strikeCd = LIGHTNING_GAP_MIN;

  /** Storm nights: now and then lightning strikes a tree near the hero, outside the fire's light. */
  private stepLightning(): void {
    if (this.weather !== "storm" || this.phase !== "night" || this.state !== "play") return;
    if (--this.strikeCd > 0) return;
    this.strikeCd = LIGHTNING_GAP_MIN + Math.floor(this.rand() * LIGHTNING_GAP_SPREAD);
    const ring = this.fireLightRadius + 24, h = this.hero;
    const pool = this.trees.filter(t => t.hp > 0 && t.respawnTimer === 0 && !t.burn &&
      Math.hypot(t.x - this.fire.x, t.y - this.fire.y) > ring && Math.hypot(t.x - h.x, t.y - h.y) < LIGHTNING_REACH);
    if (pool.length) this.strikeTree(pool[Math.floor(this.rand() * pool.length)]);
  }

  /** A strike: the tree catches fire (and falls as free logs when it burns through); too close, it hurts. */
  strikeTree(tr: TreeNode): void {
    tr.burn = LIGHTNING_BURN;
    tr.shake = 14;
    this.soundSystem.strike(tr.x, tr.y);
    this.particleSystem.spawnBurst(tr.x, tr.y, tr.z + 28, "#fff2c0", 16);
    if (!this.calm) this.shake = Math.max(this.shake, 3);
    this.pops.push({ text: "STRUCK!", color: "#fff2c0", x: tr.x, y: tr.y, z: tr.z + 34, life: 50 });
    const h = this.hero;
    if (Math.hypot(tr.x - h.x, tr.y - h.y) < LIGHTNING_HURT_R && h.knockdownTimer <= 0 && h.hp > 0) {
      h.hp = Math.max(0, h.hp - LIGHTNING_DAMAGE);
      h.hurtTimer = 12;
      this.events.push("hero-hurt");
      this.pops.push({ text: `-${LIGHTNING_DAMAGE} SHOCK`, color: "#c9e6ff", x: h.x, y: h.y, z: h.z + 22, life: 40 });
      if (h.hp <= 0) this.endRun("STRUCK BY LIGHTNING", "hero");
    }
  }
  setPhase(p: DayPhase): void { return this.clockSystem.setPhase(p); }
  cyclePhase(): void { return this.clockSystem.cyclePhase(); }
  private pushDrop(d: WoodDrop): void { return this.woodlandSystem.pushDrop(d); }

  /** Touch hosts send every new touch to `down()` (move with one finger, act with another). */
  readonly multiTouch = true;

  /** Radius around the main campfire where hearth heat melts snow (scales with fuel). */
  get fireMeltRadius(): number {
    if (!this.fire.lit || this.fire.fuel <= 0) return 0;
    return 32 + clamp(this.fire.fuel / FIRE_MAX, 0.15, 1.35) * 46;
  }

  /** Whether `(x, y)` lies inside the warmth of the hearth, a wanderer camp, Bram's fire, or a portable torch. */
  isWarmAt(x: number, y: number): boolean {
    if (this.fire.lit && this.fire.fuel > 0 && Math.hypot(x - this.fire.x, y - this.fire.y) <= this.fireLightRadius + 16) return true;
    for (const tc of this.torches) {
      if (Math.hypot(x - tc.x, y - tc.y) <= 78) return true;
    }
    for (const n of this.npcs) {
      if ((n.discovered || this.fog.known(n.fireX, n.fireY)) && Math.hypot(x - n.fireX, y - n.fireY) <= 72) return true;
    }
    if (this.rimNomad && Math.hypot(x - this.rimNomad.fireX, y - this.rimNomad.fireY) <= 72) return true;
    return false;
  }

  private stepChill(): void {
    const freezing = !this.cave && !this.cozyMode && this.state === "play" && (this.day >= 10 || this.weather === "blizzard");
    if (!freezing || this.isWarmAt(this.hero.x, this.hero.y)) {
      this.chill = Math.max(0, this.chill - 1 / 90);
      return;
    }
    this.chill = Math.min(1, this.chill + (this.weather === "blizzard" ? 1 / 480 : 1 / 720));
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

  /**
   * Valhalla's afterlife look (the sky burns red, flames lick the trees): a
   * Valhalla run or a run past the Cinder Trial, and the title while the
   * Valhalla toggle is on.
   */
  get afterlife(): boolean {
    if (this.state === "title" && !this.previewingSave) return this.valhallaReached && this.valhallaMode;
    return this.valhallaRun || inValhalla(this.day);
  }

  /** The score multiplier from Valhalla's oaths. */
  get scoreMult(): number { return oathMultiplier(this.oaths); }

  hasOath(id: OathId): boolean { return this.oaths.includes(id); }

  /** The cave relics carried (`relics.ts`), up to three. */
  relics: OwnedRelic[] = [];

  /** The carried relics' numbers, combined. */
  get relicStats(): RelicStats { return relicStats(this.relics); }

  /** The level a relic is carried at, or 0. */
  relicLevel(id: RelicId): 0 | RelicLevel { return relicLevel(this.relics, id); }

  private addScore(pts: number): void {
    this.score += Math.round(pts * this.scoreMult);
    if (this.score > this.best) this.best = this.score;
  }

  /** Shows a line of the run's story on its own row, under the banner. */
  tellStory(text: string): void {
    this.storyText = text;
    this.storyDuration = tickerDuration(text, Math.max(120, this.W - 16), 220);
    this.storyTimer = this.storyDuration;
  }

  /**
   * A tough foe has fallen at (x, y, z): time slows to `KILL_SHOT_FLOOR` and
   * eases back over `ticks`, and the camera pushes in on the spot. None under
   * Reduce Motion, and none within `KILL_SHOT_COOLDOWN` of the last.
   */
  killShot(x: number, y: number, z: number, ticks: number): boolean {
    if (this.calm || ticks <= 0 || this.t - this.killShotAt < KILL_SHOT_COOLDOWN) return false;
    this.killShotAt = this.t;
    this.slow.start(ticks, KILL_SHOT_FLOOR, 0.35, { x, y, z });
    return true;
  }

  /**
   * Fly the camera to (x, y, z) and back, holding the world. None under Reduce
   * Motion, or over a card or choice already up.
   */
  startCutaway(kind: Cutaway["kind"], x: number, y: number, z: number, details?: Pick<Cutaway, "card" | "foeId">): boolean {
    if (this.calm || this.state !== "play" || this.cutaway || this.storyCard || this.oathChoices || this.npcUnlock) return false;
    this.cutaway = { kind, x, y, z, t: 0, len: CUTAWAY_TICKS[kind], ...details };
    return true;
  }

  /**
   * How far the camera is out at the cutaway (0 at the hero, 1 there): it flies
   * out over the first fifth, holds, and flies back over the last fifth.
   */
  get cutawayBlend(): number {
    const c = this.cutaway;
    if (!c) return 0;
    const u = c.t / c.len;
    const k = u < 0.2 ? u / 0.2 : u > 0.8 ? (1 - u) / 0.2 : 1;
    return k * k * (3 - 2 * k);
  }

  /**
   * Where the run's first meteor is in its fall, while the cutaway shows it: it
   * comes in steep from up-sky and speeds up. `u` runs 0..1 to the impact; null
   * once it has landed (or with no meteor falling).
   */
  meteorFall(): { x: number; y: number; z: number; u: number } | null {
    const c = this.cutaway;
    if (!c || c.kind !== "meteor") return null;
    const impact = Math.round(c.len * METEOR_IMPACT_AT);
    if (c.t >= impact) return null;
    const u = c.t / impact, k = u * u;
    return {
      x: c.x + METEOR_APPROACH.x * (1 - k),
      y: c.y + METEOR_APPROACH.y * (1 - k),
      z: c.z + 6 + METEOR_APPROACH.z * (1 - k),
      u,
    };
  }

  /** Cut the trip short: the camera comes straight back. */
  skipCutaway(): void {
    const c = this.cutaway;
    if (!c) return;
    // A meteor cut short still lands, so its crater and scorch are there to find.
    if (c.kind === "meteor" && c.t < Math.round(c.len * METEOR_IMPACT_AT)) this.meteorLands(c);
    this.finishCutaway(c);
  }

  private finishCutaway(c: Cutaway): void {
    this.cutaway = null;
    if (c.card && !this.storyCard) this.openStoryCard(c.card);
  }

  private stepCutaway(c: Cutaway): void {
    if (this.calm) {
      this.skipCutaway();
      return;
    }
    if (this.storyCard) {
      this.storyScroll.step(true);
      return;
    }
    c.t++;
    if (c.kind === "village" && c.card && c.t >= 72) {
      this.openStoryCard(c.card);
      c.card = undefined;
    }
    if (c.kind === "meteor" && c.t === Math.round(c.len * METEOR_IMPACT_AT)) this.meteorLands(c);
    if ((c.kind === "cavern" || c.foeId !== undefined) && c.t === 28) {
      const randomState = this.rand.state;
      this.particleSystem.spawnDust(c.x, c.y, c.z - 6, "#a0907c", 20, 1.5);
      this.rand.state = randomState;
      this.shake = Math.max(this.shake, 3);
    }
    if (c.t >= c.len) this.finishCutaway(c);
  }

  private meteorLands(c: Cutaway): void {
    this.addScorch(c.x, c.y, 30, 2400);
    if (this.calm) return;
    this.shake = Math.max(this.shake, 5);
    this.flash = Math.max(this.flash, 6);
    const randomState = this.rand.state;
    this.particleSystem.spawnBurst(c.x, c.y, c.z + 6, "#ff9e44", 26);
    this.rand.state = randomState;
    this.events.push("sting-boss");
  }

  /** The runestone by camp, when the hero stands close enough to read it. */
  get nearbyRunestone(): RockProp | null {
    if (this.state !== "play" || this.cave) return null;
    const stone = this.rocks.find(r => r.kind === "runestone");
    if (!stone) return null;
    return Math.hypot(this.hero.x - stone.x, this.hero.y - stone.y) <= RUNESTONE_READ_RANGE ? stone : null;
  }

  private storyLines(): string[] {
    const g = this.guardian;
    return storySoFar(this.day, {
      // Older saves did not keep the day it fell: tell every dawn as after it, as they did.
      guardianSlainDay: g?.defeated ? g.slainDay ?? 0 : undefined,
      cottage: this.village?.cottages[0]?.name,
      valhallaRun: this.valhallaRun,
      oathDay: this.oathDay,
    });
  }

  /** Whether the runestone holds a line the player has not read yet (the renderer lights its carvings). */
  get runestoneUnread(): boolean {
    return this.state === "play" && !this.cave && this.storyLines().length > this.storyLinesRead;
  }

  /** Opens the story so far, read off the runestone; the world holds still until it closes. */
  readRunestone(fromTap = false): boolean {
    if (this.storyCard || this.state !== "play" || this.cave) return false;
    if (!fromTap && !this.nearbyRunestone) return false;
    const lines = this.storyLines();
    this.storyLinesRead = lines.length;
    this.openStoryCard({
      kind: "lore",
      title: "THE RUNESTONE · THE STORY SO FAR",
      accent: "#a8f4e8",
      lines: lines.length ? lines : ["THE STONE IS BLANK. YOUR STORY HAS ONLY BEGUN."],
      costs: [`DAY ${this.day}`],
    });
    return true;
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
    let bestED = reach;
    for (const e of this.enemies) {
      if (e.hp <= 0 || foeIgnored(e)) continue;
      // A bat flying over the blade can't be cut, so a swing shouldn't turn to face it.
      if (this.heroClass === "melee" && outOfBladeReach(e)) continue;
      const d = Math.hypot(e.x - this.hero.x, e.y - this.hero.y);
      if (d <= bestED && this.hasClearAttackLine(e.x, e.y)) {
        bestED = d;
        bestEnemy = e;
      }
    }
    if (bestEnemy) return { kind: "enemy", enemy: bestEnemy, dist: bestED };

    const chopReach = Math.max(48, spec.range * 0.55);
    let bestTree: TreeNode | null = null;
    let bestTD = chopReach;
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
    if (this.state !== "play" || this.hero.knockdownTimer > 0) return false;
    if (this.canDrainCaveLake && (aimX === undefined || aimY === undefined ||
      Math.hypot(this.cave!.sluice.x - aimX, this.cave!.sluice.y - aimY) < 18)) {
      this.caveMode.drainCaveLake();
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
        if (e.hp <= 0 || foeIgnored(e)) continue;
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
      this.soundSystem.soundAt("impact-stone", wall);
      this.particleSystem.spawnBurst(wall.x, wall.y, this.surfaceZ(wall.x, wall.y) + 10, "#c0aa8b", wall.hits ? 6 : 15);
      // Each blow shakes dust off the wall; the last brings it down in a cloud.
      this.particleSystem.spawnDust(wall.x, wall.y, this.surfaceZ(wall.x, wall.y) + 4, "#b0a291", wall.hits ? 4 : 16, wall.hits ? 0.6 : 1.4);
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

    // The Warden's throwing axe: a foe out of the blade's reach, and the axe in hand.
    if (this.heroClass === "melee" && this.hasSkill("throwing-axe") && !this.projectiles.some(p => p.axe)) {
      const throwAt = this.axeTarget(aimEnemy, range + 4);
      if (throwAt) {
        this.throwAxe(throwAt);
        return true;
      }
    }

    const beam = this.villageSystem.nearbyBeam;
    if (beam && (!nearEnemy || nearEnemy.d > range) && (!nearTree || nearTree.d > Math.hypot(beam.x - this.hero.x, beam.y - this.hero.y))) {
      this.villageSystem.salvage(beam);
      return true;
    }
    if (nearTree && nearTree.d <= 46 && (!nearEnemy || nearEnemy.d > range)) {
      this.woodlandSystem.chopTree(nearTree.tr);
      return true;
    }

    const forged = this.weapon === "forge";
    const sound = this.heroClass === "melee" ? (forged ? "fire-forge" : "fire-blade")
      : this.heroClass === "magic" ? "fire-magic" : "fire-bow";
    this.events.push(sound);
    this.hero.forgedSwing = forged;
    if (this.heroClass === "keeper") {
      this.hero.attackCd += weapon.cooldown;
      const target = aimEnemy ?? (nearEnemy && nearEnemy.d <= range && this.hasClearAttackLine(nearEnemy.e.x, nearEnemy.e.y) ? nearEnemy.e : null);
      const hit = new Set<number>();
      const extraChains = STORMCALLER_JUMPS[this.relicLevel("stormcaller-coil")];
      const chains = (this.hasSkill("skyfire") ? 2 : 0) + extraChains;
      if (target) {
        this.smiteWithSkyBolt(target, scaledDamage, chains, hit);
        if (forged) {
          // Sunbreaker: twin sky bolt + wider solar shockwave ring
          const second = this.enemies
            .filter(e => e.hp > 0 && !hit.has(e.id) && !foeIgnored(e)
              && Math.hypot(e.x - this.hero.x, e.y - this.hero.y) <= range + 24
              && this.hasClearAttackLine(e.x, e.y))
            .sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - Math.hypot(b.x - target.x, b.y - target.y))[0];
          if (second) this.smiteWithSkyBolt(second, Math.round(scaledDamage * 0.85), Math.max(1, chains - 1), hit);
          this.shockwaves.push({ x: target.x, y: target.y, z: target.z + 4, r: 8, maxR: 48, life: 16, maxLife: 16, color: "#ffe066" });
        }
        if (this.hasSkill("tempest-nova") && ++this.skillShots % 4 === 0) {
          this.shockwaves.push({ x: this.hero.x, y: this.hero.y, z: this.hero.z + 6, r: 10, maxR: 68, life: 18, maxLife: 18, color: "#fff2a0" });
          for (const e of this.enemies) {
            if (e.hp <= 0 || foeIgnored(e) || !this.hasClearAttackLine(e.x, e.y)) continue;
            const dx = e.x - this.hero.x, dy = e.y - this.hero.y, d = Math.hypot(dx, dy);
            if (d <= 68) this.damageEnemy(e, Math.round(scaledDamage * 0.65), dx / (d || 1), dy / (d || 1), true, false);
          }
          for (let k = 0; k < 3; k++) {
            const liveExtra = this.enemies.filter(e => e.hp > 0 && !foeIgnored(e)
              && Math.hypot(e.x - this.hero.x, e.y - this.hero.y) <= 210
              && this.hasClearAttackLine(e.x, e.y));
            if (liveExtra.length === 0) break;
            const pick = liveExtra[(k + this.t) % liveExtra.length];
            this.smiteWithSkyBolt(pick, Math.round(scaledDamage * 0.8), 1, new Set<number>());
          }
          this.pops.push({ text: "TEMPEST NOVA!", color: "#ffe066", x: this.hero.x, y: this.hero.y, z: this.hero.z + 24, life: 45 });
        }
      } else {
        const hitPot = (aimX !== undefined && aimY !== undefined
          ? this.caveRoom?.pots.find(p => !p.broken && Math.hypot(p.x - tx, p.y - ty) < 12
              && Math.hypot(p.x - this.hero.x, p.y - this.hero.y) <= range
              && this.hasClearAttackLine(p.x, p.y))
          : pot) ?? null;
        if (hitPot) {
          const pz = this.surfaceZ(hitPot.x, hitPot.y);
          this.skyBolts.push({ x0: hitPot.x, y0: hitPot.y, z0: pz + 52, x1: hitPot.x, y1: hitPot.y, z1: pz + 4, life: 12, maxLife: 12, color: "#ffe066", seed: this.nextId++ });
          this.caveMode.breakCavePot(hitPot);
        } else {
          // Strike the ground ahead with a golden spark even when swinging into open air.
          const sx = this.hero.x + ux * 42, sy = this.hero.y + uy * 42, sz = this.surfaceZ(sx, sy);
          this.skyBolts.push({ x0: sx, y0: sy, z0: sz + 88, x1: sx, y1: sy, z1: sz + 4, life: 12, maxLife: 12, color: "#ffe066", seed: this.nextId++ });
          this.particleSystem.spawnBurst(sx, sy, sz + 6, "#ffe066", 8);
        }
      }
      return true;
    }

    if (this.heroClass === "melee") {
      this.hero.attackCd += weapon.cooldown;
      const cleaveR = range + 4;
      const bash = this.hasSkill("shield-bash");
      let hitAny = false;
      for (const e of this.enemies) {
        if (e.hp <= 0 || foeIgnored(e)) continue;
        if (outOfBladeReach(e)) continue;
        const ex = e.x - this.hero.x, ey = e.y - this.hero.y;
        const ed = Math.hypot(ex, ey);
        if (ed <= cleaveR) {
          // Wide forward cleave arc (~195°) plus point-blank ring so enemies right on top always connect
          const dot = ed > 0.01 ? (ex * ux + ey * uy) / ed : 1;
          if ((ed <= 18 || dot >= (weapon.cleave ? -0.45 : -0.15)) && this.hasClearAttackLine(e.x, e.y)) {
            this.damageEnemy(e, scaledDamage, ex / (ed || 1), ey / (ed || 1), true, false);
            if (bash && e.hp > 0) this.shieldBash(e);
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
          this.caveMode.breakCavePot(pot);
        }
      }
      if (!hitAny && nearTree && nearTree.d <= cleaveR + 8) {
        this.hero.forgedSwing = false;
        this.woodlandSystem.chopTree(nearTree.tr);
      }
      this.particleSystem.spawnBurst(this.hero.x + ux * 20, this.hero.y + uy * 20, this.hero.z + 10, "#ff9e44", 7);
      return true;
    }

    this.hero.attackCd += weapon.cooldown;
    // Mystic bolts are quickened to land reliably on swooping bats and lunging stalkers.
    const speed = this.heroClass === "range" ? 6.2 : this.heroClass === "magic" ? 5.4 : 4.8;
    const startZ = this.hero.z + 11;
    const targetZ = aimEnemy ? aimEnemy.z + (FOES[aimEnemy.kind].flies ? 5 : 8) : startZ;
    const travelTicks = Math.max(4, dist / speed);
    const vz = aimEnemy ? clamp((targetZ - startZ) / travelTicks, -2.2, 2.2) : 0;
    const startX = this.hero.x + ux * 10, startY = this.hero.y + uy * 10;
    if (!this.hasClearAttackLine(startX, startY)) return true;
    const ranger = this.heroClass === "range";
    const rope = ranger && this.hasSkill("rope-arrows") && ++this.skillShots % ROPE_EVERY === 0;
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
      splash: this.heroClass === "magic" ? 34 + this.upgrades.power * 5 + weapon.splash
        : ranger && this.hasSkill("explosive-tips") ? EXPLOSIVE_SPLASH * BLAST_SPLASH[this.relicLevel("blast-powder")] : 0,
      forged,
      pierce: weapon.pierce,
      burn: ranger && this.hasSkill("fire-arrows") ? true : undefined,
      rope: rope || undefined,
      life: Math.ceil(range / speed) + 8,
      color: spec.accent,
    });

    if (this.heroClass === "magic") {
      this.particleSystem.spawnBurst(this.hero.x + ux * 12, this.hero.y + uy * 12, this.hero.z + 10, forged ? "#ffad58" : "#2ee6c8", 12);
    }
    return true;
  }

  /** The foe a thrown axe would fly at: the one aimed at, else the nearest past the blade's reach. */
  private axeTarget(aimed: Enemy | null, bladeReach: number): Enemy | null {
    const h = this.hero;
    let best: Enemy | null = null, bestD = AXE_RANGE;
    for (const e of this.enemies) {
      if (e.hp <= 0 || foeIgnored(e)) continue;
      const d = Math.hypot(e.x - h.x, e.y - h.y);
      // A foe the blade can reach gets the blade.
      if (d <= bladeReach && !outOfBladeReach(e)) return null;
      if (d <= bestD && this.hasClearAttackLine(e.x, e.y) && (!aimed || e === aimed)) { best = e; bestD = d; }
    }
    return best;
  }

  /** Throws the Warden's axe at `e`; it comes back to the hand (`ProjectileSystem`). */
  private throwAxe(e: Enemy): void {
    const h = this.hero;
    const dx = e.x - h.x, dy = e.y - h.y, dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist, uy = dy / dist;
    h.yaw = Math.atan2(dx, dy);
    h.attackCd += WEAPONS.melee[this.weapon].cooldown;
    const startZ = h.z + 11;
    const vz = clamp((e.z + (FOES[e.kind].flies ? 5 : 8) - startZ) / Math.max(4, dist / AXE_SPEED), -2.2, 2.2);
    this.projectiles.push({
      id: this.nextId++, cls: "melee",
      x: h.x + ux * 8, y: h.y + uy * 8, z: startZ, vx: ux * AXE_SPEED, vy: uy * AXE_SPEED, vz,
      damage: Math.round(this.heroAttackDamage * AXE_DAMAGE * RUNE_AXE[this.relicLevel("rune-axe")]), splash: 0,
      life: Math.ceil(AXE_RANGE / AXE_SPEED) + 6, color: "#d8dde6", axe: true,
    });
    this.events.push("fire-blade");
  }

  /** Shield bash: a Warden's blow breaks a foe's wind-up, and it reels. */
  /** Call a sky-lightning bolt onto `target`, then arc to nearby unhit foes. */
  private smiteWithSkyBolt(target: Enemy, damage: number, chainsLeft: number, hit: Set<number>): void {
    hit.add(target.id);
    const jx = (this.rand() - 0.5) * 18, jy = (this.rand() - 0.5) * 18;
    const tz = target.z + (FOES[target.kind].flies ? 6 : 10);
    this.skyBolts.push({
      x0: target.x + jx, y0: target.y + jy, z0: tz + (this.cave ? 52 : 95),
      x1: target.x, y1: target.y, z1: tz,
      life: 14, maxLife: 14, color: "#ffe066", seed: this.nextId++,
    });
    const dx = target.x - this.hero.x, dy = target.y - this.hero.y, d = Math.hypot(dx, dy) || 1;
    this.damageEnemy(target, damage, dx / d, dy / d, true, false);
    this.addScorch(target.x, target.y, 14, 360);
    this.particleSystem.spawnBurst(target.x, target.y, tz, "#ffe066", 7);
    if (!this.calm) this.shake = Math.max(this.shake, 1.2);

    let prev = target;
    let chainDmg = Math.round(damage * 0.65);
    for (let step = 0; step < chainsLeft; step++) {
      const next = this.enemies
        .filter(e => e.hp > 0 && !hit.has(e.id) && !foeIgnored(e)
          && Math.hypot(e.x - prev.x, e.y - prev.y) <= 95
          && this.caveMode.caveLineIsClear(prev.x, prev.y, e.x, e.y))
        .sort((a, b) => Math.hypot(a.x - prev.x, a.y - prev.y) - Math.hypot(b.x - prev.x, b.y - prev.y))[0];
      if (!next) break;
      hit.add(next.id);
      this.skyBolts.push({
        x0: prev.x, y0: prev.y, z0: prev.z + 10,
        x1: next.x, y1: next.y, z1: next.z + 10,
        life: 12, maxLife: 12, color: "#8beeff", seed: this.nextId++,
      });
      const cdx = next.x - prev.x, cdy = next.y - prev.y, cd = Math.hypot(cdx, cdy) || 1;
      this.damageEnemy(next, Math.max(4, chainDmg), cdx / cd, cdy / cd, true, false);
      this.particleSystem.spawnBurst(next.x, next.y, next.z + 8, "#8beeff", 4);
      prev = next;
      chainDmg = Math.round(chainDmg * 0.85);
    }
  }

  private shieldBash(e: Enemy): void {
    const broke = e.windup ? true : !!FOES[e.kind].interrupt?.(e, e.brain as never);
    if (!broke) return;
    e.windup = 0;
    e.aim = undefined;
    e.attackCd = Math.max(e.attackCd, BASH_STAGGER);
    this.soundSystem.soundAt("impact-stone", e);
    this.pops.push({ text: "BASHED!", color: "#ffd58c", x: e.x, y: e.y, z: e.z + (e.isBoss ? 46 : 22), life: 40 });
    if (!this.calm) this.shake = Math.max(this.shake, 2);
  }

  private damageEnemy(e: Enemy, dmg: number, kx: number, ky: number, fromHero = true, fromTurret = false): void {
    this.foeSystem.damageEnemy(e, dmg, kx, ky, fromHero, fromTurret);
  }

  /** Scorch the earth; oldest fades first when over the cap. */
  addScorch(x: number, y: number, r = 26, ttl = 1800): void {
    if (this.scorches.length >= 12) this.scorches.shift();
    this.scorches.push({ x, y, r, ttl });
  }

  spawnWaveEnemy(forcedKind?: FoeKind, angleHint?: number): Enemy { return this.foeSystem.spawnWaveEnemy(forcedKind, angleHint); }
  /** Spawn the bosslike Cinder Titan with telegraphed Ground Slam, Cinder Charge & knockdown. */
  spawnBoss(opts?: { allowGuardian?: boolean; preferAngle?: number }): Enemy { return this.foeSystem.spawnBoss(opts); }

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
          this.requestNewRun(c.id);
          return;
        }
      }
      const sb = this.startButtonRect();
      if (x >= sb.x - 8 && x <= sb.x + sb.w + 8 && y >= sb.y - 8 && y <= sb.y + sb.h + 8) {
        this.requestNewRun();
        return;
      }
      const cb = this.continueButtonRect();
      if (cb && inRect(cb, x, y)) this.pressContinue();
      const vt = this.valhallaToggleRect();
      if (vt && inRect(vt, x, y)) this.toggleValhallaMode();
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

    if (this.cutaway && !this.storyCard) {
      this.skipCutaway();
      return;
    }

    if (this.storyCard) {
      // A finger on a story that scrolls grabs it; lifting without a drag still closes the card.
      const hit = this.storyScrollHit;
      if (hit && this.storyScroll.scrollable && inRect(hit, x, y)) this.storyScroll.grab(y);
      else this.dismissStoryCard();
      return;
    }

    if (this.oathChoices) {
      const layout = this.oathLayout();
      const index = layout.cards.findIndex(rect => inRect(rect, x, y));
      // Tap twice: the first tap raises the card, the second (or the SWEAR strip) swears it.
      if (index >= 0) {
        if (this.oathFocus === index) this.swearOath(index);
        else this.focusOath(index);
      } else if (this.oathFocus >= 0 && inRect(layout.detail, x, y)) this.swearOath(this.oathFocus);
      else if (inRect(layout.refuse, x, y)) this.swearOath(-1);
      return;
    }

    if (this.showSheet) {
      this.onSheetDown(x, y);
      return;
    }

    if (this.cave) {
      if (this.caveChestOpen) {
        const index = this.caveRewardRects().findIndex(rect => inRect(rect, x, y));
        this.chooseCaveReward(index);
      } else if (inRect(this.mapButtonRect(), x, y)) {
        this.caveMode.toggleCaveMap();
      } else if (inRect(this.sheetButtonRect(), x, y)) {
        this.toggleSheet();
      } else if (this.showMap) {
        this.caveMode.caveMapDrag = { y, pan: this.caveMapPan, moved: false };
      } else if (inRect(this.caveExitButtonRect(), x, y)) {
        this.retreatFromCave();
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
      this.dismissNpcUnlock();
      return;
    }
    if (this.cozyMode) {
      this.exitCozyMode();
      return;
    }

    if (this.nomadTrade) {
      const layout = this.nomadTradeLayout();
      if (inRect(layout.close, x, y)) this.nomadTrade = null;
      else if (inRect(layout.trade, x, y)) this.rimSystem.confirmNomadTrade();
      else if (inRect(layout.news, x, y)) this.rimSystem.askNomadNews();
      else if (!inRect(layout.panel, x, y)) {
        this.nomadTrade = null;
        this.dragOrigin = this.dragCurrent = { x, y };
        this.dragMoved = false;
        this.dismissingTrade = true;
      }
      return;
    }

    if (this.npcTrade) {
      const layout = this.npcTradeLayout();
      if (inRect(layout.close, x, y)) this.npcTrade = null;
      else if (inRect(layout.upgrade, x, y)) this.tradeWithNpc("upgrade", this.npcTrade);
      else if (inRect(layout.topup, x, y)) this.tradeWithNpc("topup", this.npcTrade);
      else if (!inRect(layout.panel, x, y)) {
        this.npcTrade = null;
    this.nomadTrade = null;
        this.dragOrigin = this.dragCurrent = { x, y };
        this.dragMoved = false;
        this.dismissingTrade = true;
      }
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
      this.cycleMap();
      return;
    }
    if (this.showMap) {
      const layout = this.sheetLayout();
      if (inRect(layout.close, x, y) || !inRect(layout.panel, x, y)) {
        this.showMap = false;
        this.events.push("panel");
      }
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
    const windbreakOk = this.canBuildWindbreak;
    const stone = this.nearbyRunestone;
    if (this.canFeedFire || ev || nomad || npc || torchOk || cozyPeng || windbreakOk || stone) {
      const fb = this.feedButtonRect();
      if (x >= fb.x - 6 && x <= fb.x + fb.w + 6 && y >= fb.y - 6 && y <= fb.y + fb.h + 6) {
        if (ev) this.claimEdgeEvent(ev);
        else if (nomad) this.openNomadTrade(nomad);
        else if (npc) this.openNpcTrade(npc);
        else if (windbreakOk) this.buildWindbreak();
        else if (this.canFeedFire) this.feedFire();
        else if (stone) this.readRunestone();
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

    // A tap on the runestone itself reads the story, from wherever the hero stands.
    const rs = this.runestoneHit;
    if (rs && Math.hypot(x - rs.x, y - rs.y) <= rs.r && this.readRunestone(true)) return;

    this.dragOrigin = { x, y };
    this.dragCurrent = { x, y };
    this.dragMoved = false;
  }

  move(x: number, y: number): void {
    if (this.storyScroll.isDragging) {
      this.storyScroll.drag(y);
      return;
    }
    if (this.state === "title") {
      for (const c of this.classCardRects()) {
        if (x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h && this.heroClass !== c.id) {
          this.heroClass = c.id;
        }
      }
      return;
    }
    if (this.caveMode.caveMapDrag) {
      if (Math.abs(y - this.caveMode.caveMapDrag.y) >= 4) this.caveMode.caveMapDrag.moved = true;
      if (this.caveMode.caveMapDrag.moved) this.caveMapPan = this.caveMode.caveMapDrag.pan + y - this.caveMode.caveMapDrag.y;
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
    if (this.storyScroll.isDragging) {
      if (this.storyScroll.release() < STORY_TAP_SLOP) this.dismissStoryCard();
      return;
    }
    if (this.caveMode.caveMapDrag) {
      // A tap on the cave map closes it; a drag only pans.
      if (!this.caveMode.caveMapDrag.moved) this.caveMode.toggleCaveMap();
      this.caveMode.caveMapDrag = null;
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
          this.openNomadTrade(tappedNomad);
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
    this.storyScroll.cancel();
    this.caveMode.caveMapDrag = null;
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
      const classes = this.availableClasses();
      const curIdx = Math.max(0, classes.indexOf(this.heroClass));
      if (code === "ArrowLeft" || code === "KeyA") {
        const idx = (curIdx + classes.length - 1) % classes.length;
        this.heroClass = classes[idx];
        this.events.push("select");
        return true;
      }
      if (code === "ArrowRight" || code === "KeyD") {
        const idx = (curIdx + 1) % classes.length;
        this.heroClass = classes[idx];
        this.events.push("select");
        return true;
      }
      if (code === "Digit1") { this.heroClass = "range"; this.events.push("select"); return true; }
      if (code === "Digit2") { this.heroClass = "magic"; this.events.push("select"); return true; }
      if (code === "Digit3") { this.heroClass = "melee"; this.events.push("select"); return true; }
      if (code === "Digit4" && classes.includes("keeper")) { this.heroClass = "keeper"; this.events.push("select"); return true; }
      if (code === "KeyV" && this.valhallaReached) { this.toggleValhallaMode(); return true; }
      // With a saved run, Enter continues it and Space asks for a new one.
      if (code === "Enter" && this.savedRun) {
        this.pressContinue();
        return true;
      }
      if (code === "Space" || code === "Enter") {
        this.requestNewRun();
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

    if (this.cutaway && !this.storyCard) {
      if (!isDown) this.keys.delete(code);
      else if (code === "Space" || code === "Enter" || code === "Escape") this.skipCutaway();
      return true;
    }

    if (this.storyCard) {
      if (isDown && (code === "Space" || code === "Enter" || code === "Escape")) this.dismissStoryCard();
      return true;
    }

    if (this.oathChoices) {
      if (isDown) {
        const n = this.oathChoices.length;
        const index = ["Digit1", "Digit2", "Digit3"].indexOf(code);
        if (index >= 0 && index < n) this.swearOath(index);
        else if (code === "Escape" || code === "Digit0") this.swearOath(-1);
        else if (code === "ArrowLeft" || code === "KeyA") this.focusOath(this.oathFocus < 0 ? n - 1 : (this.oathFocus + n - 1) % n);
        else if (code === "ArrowRight" || code === "KeyD") this.focusOath(this.oathFocus < 0 ? 0 : (this.oathFocus + 1) % n);
        else if ((code === "Enter" || code === "Space") && this.oathFocus >= 0) this.swearOath(this.oathFocus);
      }
      return true;
    }

    if (this.showSheet) return this.onSheetKey(code, isDown);

    if (this.cave) {
      if (isDown && this.caveChestOpen) {
        this.chooseCaveReward(code === "Escape" && this.pendingRelic ? MAX_RELICS : ["Digit1", "Digit2", "Digit3", "Digit4"].indexOf(code));
        return true;
      }
      if (isDown && code === "KeyC") {
        this.toggleSheet();
        return true;
      }
      if (isDown && (code === "KeyM" || code === "Tab")) {
        this.caveMode.toggleCaveMap();
        return true;
      }
      if (this.showMap) {
        if (isDown && (code === "Escape" || code === "Space" || code === "Enter")) this.caveMode.toggleCaveMap();
        else if (isDown && (code === "ArrowUp" || code === "KeyW")) this.caveMapPan += 24;
        else if (isDown && (code === "ArrowDown" || code === "KeyS")) this.caveMapPan -= 24;
        return true;
      }
      if (isDown && code === "Escape") { this.retreatFromCave(); return true; }
      if (code === "Space") {
        if (isDown) this.performAction();
        return true;
      }
      const movement = /^(Arrow(Up|Down|Left|Right)|Key[WASD])$/.test(code);
      if (!movement) return true;
    }

    if (this.npcUnlock) {
      if (isDown && (code === "Escape" || code === "Space" || code === "Enter")) {
        this.dismissNpcUnlock(code !== "Escape");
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
    if (this.nomadTrade && isDown && moveKey) this.nomadTrade = null;
    if (this.nomadTrade) {
      if (isDown && code === "Escape") this.nomadTrade = null;
      else if (isDown && (code === "Digit1" || code === "Enter")) this.rimSystem.confirmNomadTrade();
      else if (isDown && code === "Digit2") this.rimSystem.askNomadNews();
      return true;
    }
    if (this.npcTrade && isDown && moveKey) this.npcTrade = null;
    if (this.npcTrade) {
      if (isDown && code === "Escape") this.npcTrade = null;
      else if (isDown && code === "Digit1") this.tradeWithNpc("upgrade", this.npcTrade);
      else if (isDown && code === "Digit2") this.tradeWithNpc("topup", this.npcTrade);
      return true;
    }

    if (isDown && code === "Tab" && MAP_OVERLAY_ENABLED) {
      // Tab: off, near, far, off.
      this.showMap = false;
      if (!this.mapOverlay) { this.mapOverlay = true; this.mapZoom = 0; }
      else if (this.mapZoom === 0) this.mapZoom = 1;
      else this.mapOverlay = false;
      this.events.push("panel");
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
        this.openNomadTrade(this.nearbyRimNomad);
        return true;
      }
      if (this.nearbyNpc) {
        this.openNpcTrade(this.nearbyNpc);
        return true;
      }
      if (this.buildWindbreak()) return true;
      if (this.canFeedFire) {
        this.feedFire();
        return true;
      }
      if (this.readRunestone()) return true;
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

  /**
   * The hero falls underground. The run goes on: they wake by the little fire,
   * without the wood they carried, hurt, and the fire has burned low while they lay.
   */
  private fallInCave(): void {
    const chamber = this.cave ? this.cave.regions[this.cave.index]?.name : undefined;
    this.leaveCave();
    const spot = [[0, 30], [0, -30], [30, 0], [-30, 0]].find(([dx, dy]) => this.canWalkTo(this.fire.x + dx, this.fire.y + dy));
    const [dx, dy] = spot ?? [0, 30];
    Object.assign(this.hero, {
      x: this.fire.x + dx, y: this.fire.y + dy, yaw: Math.atan2(-dx, -dy),
      vx: 0, vy: 0, knockdownTimer: 0, knockVx: 0, knockVy: 0, hurtTimer: 0,
    });
    this.hero.z = this.surfaceZ(this.hero.x, this.hero.y);
    const lostWood = this.hero.wood;
    this.hero.wood = 0;
    this.hero.hp = Math.ceil(this.hero.maxHp * CAVE_FALL_HP);
    // Never let the fall itself put the fire out: it keeps at least a sliver.
    const before = this.fire.fuel;
    this.fire.fuel = Math.max(Math.min(before, this.fire.maxFuel * 0.15), before - CAVE_FALL_FUEL);
    const burned = Math.round(before - this.fire.fuel);
    this.bannerTimer = 0;
    this.openStoryCard({
      kind: "fell",
      title: "YOU AWAKE BY YOUR FIRE",
      accent: "#ffab82",
      lines: [
        chamber ? `THE DARK TOOK YOU IN ${chamber}.` : "THE DARK TOOK YOU.",
        "SOMEHOW YOU CRAWLED BACK TO THE WARMTH.",
      ],
      costs: [
        lostWood > 0 ? `${lostWood} WOOD LOST` : "NOTHING IN YOUR PACK TO LOSE",
        `${this.hero.hp} / ${this.hero.maxHp} HP`,
        ...(burned > 0 ? [`THE FIRE BURNED ${burned} LOWER`] : []),
        "THE CAVERN SEALS UNTIL DAWN",
      ],
    });
    this.events.push("hero-hurt");
  }

  /** The hero turns back from the cavern and climbs out at its mouth. */
  retreatFromCave(): void {
    if (!this.cave) return;
    const cave = this.cave;
    const reached = cave.index + 1;
    this.leaveCave();
    // Step out from under the arch, so the hero is in plain view.
    const mouth = this.caveEntrance;
    if (mouth && this.canWalkTo(mouth.x, mouth.y - 24)) {
      Object.assign(this.hero, { x: mouth.x, y: mouth.y - 24, yaw: Math.PI });
      this.hero.z = this.surfaceZ(this.hero.x, this.hero.y);
    }
    this.bannerTimer = 0;
    this.openStoryCard({
      kind: "left",
      title: "BACK INTO THE DAYLIGHT",
      accent: "#a8d7ff",
      lines: [`YOU TURNED BACK AFTER ${reached} OF ${cave.regions.length} CHAMBERS.`],
      costs: [`${this.hero.hp} / ${this.hero.maxHp} HP`, "THE CAVERN SEALS UNTIL DAWN"],
    });
  }

  private openStoryCard(outcome: StoryCard): void {
    this.storyCard = outcome;
    this.storyScroll.reset();
    this.storyScrollHit = null;
    this.storyCardAt = this.t;
    this.keys.clear();
    this.moveTarget = null;
    this.cancel();
  }

  /** At dawn on an act's first day, its card opens the act; Act I's opens a new run from the title screen. */
  private openActCard(): void {
    const act = actForDay(this.day);
    if (!act || act.firstDay !== this.day) return;
    const v = this.village;
    const card = actCard(act, {
      guardian: act.number === 3 ? this.caveMode.guardianName() : undefined,
      villageDir: v ? compassDir(v.x - this.fire.x, v.y - this.fire.y) : undefined,
      skill: actSkill(this.heroClass, act.number) ?? undefined,
      guardianSlain: !!this.caveMode.guardian?.defeated,
    });
    if (!card) return;
    this.bannerTimer = 0;
    const entrance = this.caveEntrance;
    const filmed = act.number === 2 && v && this.villageStage === "burning"
      ? this.startCutaway("village", v.x, v.y - 22, this.surfaceZ(v.x, v.y) + 4, { card })
      : act.number === 3 && entrance && !this.caveMode.guardian?.defeated
        ? this.startCutaway("cavern", entrance.x, entrance.y, entrance.z + 9, { card })
        : false;
    if (!filmed) this.openStoryCard(card);
    this.events.push("sting-cave");
  }

  /** Dawn in Valhalla: the card on the first morning, then three oaths each dawn. */
  private openValhallaDawn(showCutaway = true): void {
    if (!inValhalla(this.day) && !this.valhallaRun) return;
    if (inValhalla(this.day)) this.valhallaReached = true;
    if (this.day === FINAL_NIGHT + 1) {
      // The run's ending first; the VALHALLA card follows when it closes.
      this.bannerTimer = 0;
      const card = epilogueCard({
        trees: this.treesChopped, foes: this.foesSlain, trades: this.tradesMade,
        guardianSlain: !!this.caveMode.guardian?.defeated,
      });
      if (!showCutaway || !this.startCutaway("dawn", this.fire.x, this.fire.y, this.surfaceZ(this.fire.x, this.fire.y) + 10, { card })) this.openStoryCard(card);
      this.events.push("sting-cave");
      this.valhallaAfterCard = true;
      return;
    }
    this.offerOaths();
  }

  /** The first morning in Valhalla, after the epilogue: the oaths follow it. */
  private openValhallaCard(): void {
    this.openStoryCard({
      kind: "act", title: "VALHALLA", accent: "#ffe49e",
      lines: ["THE LONG WINTER BREAKS. THE CINDER TRIAL IS WON, AND THE CLASS MASTERED. YOU ARE THE KEEPER NOW."],
      costs: ["THE FIRE BURNS ON, AND THE DARK KEEPS COMING", "EACH DAWN, SWEAR AN OATH FOR MORE SCORE", "A TITAN EVERY THIRD NIGHT"],
    });
    this.events.push("sting-cave");
    this.oathsAfterCard = true;
  }

  private offerOaths(): void {
    const choices = oathOffer(this.seed, this.day, this.oaths);
    if (!choices.length) return;
    this.oathChoices = choices;
    this.oathFocus = -1;
    this.oathOfferAt = this.t;
    this.keys.clear();
    this.moveTarget = null;
    this.cancel();
  }

  /** The oath panel: three oath cards and a refuse button, above the bottom bar. */
  /** The oath screen: three tall cards side by side, a strip under them for the raised card, and refuse. */
  oathLayout() {
    const { bottom } = hudFrame(this.hud, this.W, this.H);
    const w = Math.min(236, this.W - 10);
    const x = Math.round((this.W - w) / 2);
    const n = this.oathChoices?.length ?? 3;
    const gap = 4, cardsTop = 46, cardH = 106, detailH = 24;
    const cardW = Math.floor((w - 16 - gap * (n - 1)) / Math.max(1, n));
    const h = cardsTop + cardH + 6 + detailH + 6 + 16 + 8;
    const y = Math.max(4, bottom.y - h - 3);
    const left = x + Math.round((w - (cardW * n + gap * (n - 1))) / 2);
    const detailY = y + cardsTop + cardH + 6;
    return {
      panel: { x, y, w, h },
      cards: Array.from({ length: n }, (_, i) => ({ x: left + i * (cardW + gap), y: y + cardsTop, w: cardW, h: cardH })),
      detail: { x: x + 8, y: detailY, w: w - 16, h: detailH },
      refuse: { x: x + 8, y: y + h - 24, w: w - 16, h: 16 },
    };
  }

  private focusOath(index: number): void {
    if (!this.oathChoices || index < 0 || index >= this.oathChoices.length) return;
    this.oathFocus = index;
    this.events.push("select");
  }

  /** Swears the offered oath at `index`, or refuses them all (-1). */
  swearOath(index: number): void {
    const choices = this.oathChoices;
    if (!choices) return;
    this.oathChoices = null;
    this.oathDay = this.day;
    this.events.push("select");
    const id = choices[index];
    // Valhalla's dawns carry a line of story after the oath, as the acts' dawns do.
    const story = valhallaLine(this.day, this.village?.cottages[0]?.name);
    if (!id) {
      this.banner(`OATHS REFUSED · SCORE X${this.scoreMult.toFixed(2)}`, "#c7d4e6");
      this.tellStory(story);
      return;
    }
    this.oaths.push(id);
    if (id === "no-torches" || id === "lantern-bearer") this.torches.length = 0;
    if (id === "open-ground") this.stormSystem.windbreak = null;
    if (id === "glass-hero") this.syncUpgradeStats();
    this.banner(`OATH SWORN · ${OATH_BY_ID[id].name} · SCORE X${this.scoreMult.toFixed(2)}`, "#ffe49e");
    this.tellStory(story);
  }

  /** Whether the story card has been up long enough to close. */
  get storyCardReady(): boolean {
    return !!this.storyCard && this.t - this.storyCardAt >= STORY_CARD_HOLD;
  }

  /** Closes the story card, once it has been up long enough to read. */
  dismissStoryCard(): boolean {
    if (!this.storyCardReady) return false;
    this.storyCard = null;
    if (this.cutaway?.kind === "village") this.cutaway.t = Math.ceil(this.cutaway.len * 0.8);
    this.events.push("select");
    if (this.valhallaAfterCard) {
      this.valhallaAfterCard = false;
      this.openValhallaCard();
    } else if (this.oathsAfterCard) {
      this.oathsAfterCard = false;
      this.offerOaths();
    }
    return true;
  }

  // ── Saved runs ─────────────────────────────────────────────────────────────

  /** Whether the run is somewhere a daytime save can be taken: on the surface, by day, with no card open. */
  private get canSaveNow(): boolean {
    return this.state === "play" && !this.cave && this.phase !== "night" && !this.cozyMode && !this.npcUnlock &&
      !this.npcTrade && !this.nomadTrade && !this.cutaway && !this.storyCard && !this.oathChoices && !this.showSheet && !this.showMap && !this.frozen;
  }

  /** The dawn checkpoint: taken as each day begins, when every foe is gone. */
  private checkpointRun(): void {
    this.dawnSave = this.snapshotRun("dawn");
    this.pendingSave = this.dawnSave;
  }

  /**
   * The host is leaving (or the quiet autosave is due): save the run where it
   * stands if it is day on the surface. At night or underground the last save
   * stands, so the night or the cave trip is played again from before it.
   */
  suspend(): void {
    if (this.canSaveNow) this.pendingSave = this.snapshotRun("day");
  }

  /**
   * Call every frame with the host's writer (null clears the stored run).
   * A failed write keeps the save pending and tries again about every two seconds.
   */
  persist(write: (save: LittleFireSave | ValhallaRecord | null) => boolean): void {
    if (this.pendingSave === undefined) return;
    if (this.saveRetry > 0) {
      this.saveRetry--;
      return;
    }
    if (write(this.pendingSave)) this.pendingSave = undefined;
    else this.saveRetry = 120;
  }

  /**
   * CONTINUE on the title screen. The first press loads the saved run behind
   * the title, so its camp, weather and time of day show; the second plays it.
   */
  pressContinue(): boolean {
    if (this.state !== "title" || !this.savedRun) return false;
    if (this.previewingSave) return this.continueRun();
    const saved = this.savedRun;
    this.restoreRun(saved);
    // Back to the title, the save still on offer.
    this.state = "title";
    this.savedRun = saved;
    this.previewingSave = true;
    this.bannerTimer = 0;
    const start = this.events.lastIndexOf("start");
    if (start >= 0) this.events.splice(start, 1);
    this.events.push("select");
    return true;
  }

  /** Picks up the saved run offered on the title screen, restored afresh so nothing the preview did carries in. */
  continueRun(): boolean {
    if (this.state !== "title" || !this.savedRun) return false;
    this.restoreRun(this.savedRun);
    // Left at a Valhalla dawn before swearing or refusing: the offer (or the VALHALLA card first) comes back.
    if (this.oathDay < this.day) this.openValhallaDawn(false);
    return true;
  }

  /** A new run from the title. With a saved run waiting, the first ask only asks to confirm. */
  requestNewRun(cls: HeroClass = this.heroClass): void {
    this.heroClass = cls;
    if (this.savedRun && !this.confirmNewRun) {
      this.confirmNewRun = true;
      this.events.push("select");
      return;
    }
    this.startGame(cls);
    this.openActCard();
    // A Valhalla-mode run swears its first oath after the Act I card.
    if (this.valhallaRun) this.oathsAfterCard = true;
  }

  private snapshotRun(kind: SaveKind): LittleFireSave {
    return cloneSave<LittleFireSave>({
      v: SAVE_VERSION,
      kind,
      projects: this.projects,
      heroClass: this.heroClass,
      day: this.day,
      phase: this.phase === "dusk" ? "dusk" : "day",
      cycleTick: this.cycleTick,
      nightsSurvived: this.nightsSurvived,
      weather: this.weather,
      snowCover: this.snowCover,
      score: this.score,
      treesChopped: this.treesChopped,
      foesSlain: this.foesSlain,
      tradesMade: this.tradesMade,
      campTopUps: this.campTopUps,
      furthestDist: this.furthestDist,
      edgeEventsClaimed: this.edgeEventsClaimed,
      t: this.t,
      nextId: this.nextId,
      rand: this.rand.state,
      caveRun: this.caveMode.caveRun,
      caveAttempted: this.caveMode.caveAttempted,
      caveEntrance: this.caveEntrance,
      relics: this.relics.length ? this.relics.map(r => ({ ...r })) : undefined,
      weapon: this.weapon,
      armor: this.armor,
      selectedItem: this.selectedItem,
      hasForgedWeapon: this.hasForgedWeapon,
      taskCursor: this.foeSystem.taskCursor,
      wispCd: this.wandererSystem.wispCd,
      lastEdgeKind: this.rimSystem.lastEdgeKind,
      prevNomadQuad: this.rimSystem.prevNomadQuad,
      hero: this.hero,
      fire: this.fire,
      upgrades: this.upgrades,
      boons: this.boons,
      trees: this.trees.filter(tree => tree.hp !== tree.maxHp || tree.respawnTimer !== 0)
        .map(tree => [tree.id, tree.hp, tree.respawnTimer]),
      camps: this.npcs.map(npc => ({
        id: npc.id, level: npc.level, maxLevel: npc.maxLevel, stackFuel: npc.stackFuel, discovered: npc.discovered,
      })),
      torches: this.torches,
      drops: this.drops,
      penguins: this.penguins,
      penguinSpawnCd: this.penguinSystem.spawnCountdown,
      edgeEvent: this.edgeEvent,
      meteorShown: this.meteorShown,
      rimNomad: this.rimNomad,
      windbreak: this.stormSystem.windbreak,
      gustCd: this.stormSystem.gustCd,
      guardian: this.caveMode.guardian,
      village: this.villageSystem.village,
      fog: this.fog.encode(),
      oaths: this.oaths.length ? [...this.oaths] : undefined,
      valhallaRun: this.valhallaRun || undefined,
      oathDay: this.oathDay,
      valhalla: this.valhallaReached || undefined,
      mastered: this.masteredClasses.size ? Array.from(this.masteredClasses) : undefined,
    });
  }

  /** Rebuilds the saved run's world from its own projects, then puts back what the run changed. */
  private restoreRun(stored: LittleFireSave): void {
    const save = cloneSave(stored);
    this.beginRun(save.heroClass, save.projects);
    Object.assign(this, {
      day: save.day, phase: save.phase, cycleTick: save.cycleTick, nightsSurvived: save.nightsSurvived,
      weather: save.weather, snowCover: save.snowCover, score: save.score, treesChopped: save.treesChopped,
      foesSlain: save.foesSlain, tradesMade: save.tradesMade, campTopUps: save.campTopUps,
      furthestDist: save.furthestDist, edgeEventsClaimed: save.edgeEventsClaimed, t: save.t, nextId: save.nextId,
      caveEntrance: save.caveEntrance, weapon: save.weapon, armor: save.armor,
      selectedItem: save.selectedItem, hasForgedWeapon: save.hasForgedWeapon,
      // Laid over the new run's, so a field added since the save keeps its default.
      fire: { ...this.fire, ...save.fire }, upgrades: { ...this.upgrades, ...save.upgrades },
      boons: { ...this.boons, ...save.boons }, torches: save.torches, drops: save.drops,
      edgeEvent: save.edgeEvent, rimNomad: save.rimNomad,
    });
    // Older saves carried one chest reward: it comes back as the first relic.
    this.relics = save.relics
      ? save.relics.filter(r => r.id in RELIC_BY_ID).slice(0, MAX_RELICS)
      : relicFromLegacyReward(save.caveReward);
    Object.assign(this.hero, save.hero);
    // A resumed run has seen its skills and forged weapon.
    this.skillsSeen = skillTier(save.day);
    this.weaponSeen = !!save.hasForgedWeapon;
    this.rand.state = save.rand;
    this.caveMode.caveRun = save.caveRun;
    this.caveMode.caveAttempted = save.caveAttempted;
    this.caveMode.guardian = save.guardian ?? null;
    if (save.village) this.villageSystem.load(save.village);
    this.oaths = (save.oaths ?? []).filter(id => id in OATH_BY_ID);
    this.valhallaRun = !!save.valhallaRun;
    this.oathDay = save.oathDay ?? save.day;
    // A save from before the fog knows nothing: it is seeded fresh, with the found camps.
    this.fog = Fog.decode(save.fog);
    this.villageSystem.burnIfDue();
    this.foeSystem.taskCursor = save.taskCursor;
    this.wandererSystem.wispCd = save.wispCd;
    this.rimSystem.lastEdgeKind = save.lastEdgeKind;
    this.meteorShown = save.meteorShown ?? (save.edgeEvent?.kind === "meteor" || save.lastEdgeKind === "meteor");
    this.rimSystem.prevNomadQuad = save.prevNomadQuad;
    this.penguinSystem.load(save.penguins, save.penguinSpawnCd);
    if (save.gustCd !== undefined) this.stormSystem.load(save.windbreak ?? null, save.gustCd, 0);
    const trees = new Map(this.trees.map(tree => [tree.id, tree]));
    for (const [id, hp, respawnTimer] of save.trees) {
      const tree = trees.get(id);
      if (tree) Object.assign(tree, { hp, respawnTimer });
    }
    for (const camp of save.camps) {
      const npc = this.npcs.find(n => n.id === camp.id);
      if (npc) Object.assign(npc, camp, { id: npc.id });
    }
    // After the camps: Glass Hero's numbers come from their levels, and must not clamp the saved fuel first.
    if (this.oaths.includes("glass-hero")) this.syncUpgradeStats();
    this.dawnSave = stored;
    this.events.push("start");
    this.banner(`WELCOME BACK · DAY ${save.day}`, "#ffb347");
  }

  // ── Simulation Step ────────────────────────────────────────────────────────

  step(): void {
    // A story card still counts down its hold while frozen, so it can close; the world stays paused under it.
    if (this.frozen && !this.npcUnlock && !this.storyCard && !this.cave) return;
    this.t++;
    if (this.bannerTimer > 0) this.bannerTimer--;
    if (this.storyTimer > 0 && !this.storyCard) this.storyTimer--;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - 0.35);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - 0.5);
    // Speakers keep talking through the trade and upgrade close-ups, which hold the world still.
    if (this.state === "play") this.wandererSystem.stepBabble();

    if (this.state !== "play" || this.showMap || this.showSheet || this.npcTrade || this.nomadTrade) return;
    if (this.cutaway) {
      this.stepCutaway(this.cutaway);
      this.animT++;
      this.particleSystem.stepParticles();
    for (let i = this.skyBolts.length - 1; i >= 0; i--) {
      if (--this.skyBolts[i].life <= 0) this.skyBolts.splice(i, 1);
    }
      return;
    }
    if (this.npcUnlock || this.storyCard || this.oathChoices) {
      if (this.storyCard) this.storyScroll.step(!this.calm);
      this.animT++;
      this.particleSystem.stepParticles();
    for (let i = this.skyBolts.length - 1; i >= 0; i--) {
      if (--this.skyBolts[i].life <= 0) this.skyBolts.splice(i, 1);
    }
      return;
    }
    if (this.cozyMode) {
      this.animT++;
      this.cozySystem.stepCozyAmbient();
      this.particleSystem.stepParticles();
    for (let i = this.skyBolts.length - 1; i >= 0; i--) {
      if (--this.skyBolts[i].life <= 0) this.skyBolts.splice(i, 1);
    }
      return;
    }
    if (this.hitstop > 0) {
      this.hitstop--;
      return;
    }
    const timeScale = this.slow.scale;
    if (!this.slow.tick()) {
      // A slow-motion tick with no gameplay: effects still drift by the time scale (`fxT`).
      this.animFrac = Math.min(0.95, this.animFrac + timeScale);
      return;
    }
    this.animFrac = 0;
    // Debug controls: quarter speed, and a jump to night when the setting's counter moves.
    const fx = arcadeFx();
    if (fx.slowMotion && (this.t & 3)) return;
    if (fx.skipNight !== this.seenSkipNight) {
      this.seenSkipNight = fx.skipNight;
      if (!this.cave) this.setPhase("night");
    }
    this.animT++;

    if (this.cave) {
      this.caveMode.stepCave();
      return;
    }
    const dayBefore = this.day;
    this.clockSystem.stepClock();
    if (this.cutaway) return;
    this.stormSystem.step();
    this.stepLightning();
    this.stepFog();
    this.villageSystem.step();
    if (this.day !== dayBefore && this.state === "play") {
      this.villageSystem.burnIfDue();
      this.checkpointRun();
      this.openActCard();
      this.openValhallaDawn();
      if (this.cutaway || this.storyCard || this.oathChoices) return;
    }
    this.stepHero();
    this.stepChill();
    this.wandererSystem.stepNpcsAndWisps();
    this.penguinSystem.step();
    this.woodlandSystem.stepTreesAndDrops();
    this.projectileSystem.stepProjectiles();
    this.stepEnemies();
    this.soundSystem.stepEnemyCall();
    this.soundSystem.stepSoundscape();
    this.soundSystem.stepWarnings();
    this.particleSystem.stepParticles();
    this.stepSkyBolts();
    if (this.t % DAY_AUTOSAVE_TICKS === 0) this.suspend();
  }

  private stepSkyBolts(): void {
    for (let i = this.skyBolts.length - 1; i >= 0; i--) {
      if (--this.skyBolts[i].life <= 0) this.skyBolts.splice(i, 1);
    }
  }

  /**
   * Set the surface world aside for a cave expedition: the clock, the lists and
   * the RNG are blanked, and the returned function puts them all back.
   */
  private suspendSurface(seed: number): () => void {
    const surfaceHero = { ...this.hero };
    const { enemies, projectiles, foeShots, particles, pops, shockwaves, scorches, skyBolts, drops, deaths, trees, rand } = this;
    const { t, animT, nextId, hitstop, shake, flash, furthestDist, killShotAt } = this;
    const restore = () => {
      Object.assign(this, { t, animT, nextId, hitstop, shake, flash, furthestDist, killShotAt });
      Object.assign(this, { enemies, projectiles, foeShots, particles, pops, shockwaves, scorches, skyBolts, drops, deaths, trees, rand });
      const hp = this.hero.hp, maxHp = this.hero.maxHp;
      Object.assign(this.hero, surfaceHero, { hp, maxHp });
      this.slow.reset();
    };
    Object.assign(this, { enemies: [], projectiles: [], foeShots: [], particles: [], pops: [], shockwaves: [],
      scorches: [], skyBolts: [], drops: [], deaths: [], trees: [], rand: seededRandom(seed) });
    this.hitstop = this.shake = this.flash = 0;
    this.slow.reset();
    return restore;
  }

  private stepHero(): void {
    const h = this.hero;
    const spec = HERO_SPECS[this.heroClass];
    if (h.attackCd > 0) h.attackCd--;
    if (h.blinkCd > 0) h.blinkCd--;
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
        ? this.caveMode.caveHeroWaypoint(this.moveTarget.x, this.moveTarget.y)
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
      const chillSlow = this.cave ? 1 : 1 - this.chill * 0.22;
      const spd = spec.speed * this.heroSpeedMult * chillSlow * (this.isDirtPath(h.x, h.y) ? 1.12 : 1);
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
    if (Math.floor(previousWalkPhase / Math.PI) < Math.floor(h.walkPhase / Math.PI)) this.soundSystem.stepSound();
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
          !(this.heroClass === "melee" && outOfBladeReach(e)) &&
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

  /** Spawn a friendly penguin from the river/woods to come cozy up by the campfire. */
  spawnPenguin(): Penguin {
    return this.penguinSystem.spawn();
  }

  private hasClearAttackLine(x: number, y: number): boolean {
    return this.caveMode.caveLineIsClear(this.hero.x, this.hero.y, x, y);
  }

  /** `z` is the walker's height in the cavern: it decides whether a bridge deck or the passage under it is underfoot. */
  canWalkTo(x: number, y: number, climber = false, z?: number): boolean {
    const cave = this.cave;
    if (cave) {
      const { sluice } = cave;
      if (!sluice.drained && y >= sluice.crossingY && y < cave.regions[sluice.index].gateY) return false;
      const closedGateY = this.cavePathOpen ? Infinity : cave.regions[cave.index].gateY - CAVE_TILE;
      return !this.caveMode.caveSolidAt(x, y, closedGateY, !climber, true, z);
    }
    if (this.isWater(x, y)) return false;
    // No Bridges (a Valhalla oath): the decks are barred after dark.
    // Whoever is already on a deck when night falls may still walk off it.
    if (this.phase === "night" && this.hasOath("no-bridges") && this.bridgeDeckAt(x, y).onBridge
      && !this.bridgeDeckAt(this.hero.x, this.hero.y).onBridge) return false;
    if (Math.hypot(x - this.fire.x, y - this.fire.y) < 13) return false;
    if (this.villageSystem.blocks(x, y)) return false;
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

  private isEnemyBlocked(x: number, y: number, climber = false, z?: number): boolean {
    return this.foeSystem.isEnemyBlocked(x, y, climber, z);
  }
  private knockHeroDown(x: number, y: number): void { this.foeSystem.knockHeroDown(x, y); }
  private stepEnemies(): void { this.foeSystem.stepEnemies(); }
  /** A foe's blow lands on the hero. True when it ends the run. */
  private strikeHero(damage: number, shake = 2.5): boolean { return this.foeSystem.strikeHero(damage, shake); }

  private endRun(reason: string, focus: "hero" | "fire"): void {
    if (this.cave) {
      this.fallInCave();
      return;
    }
    this.state = "over";
    // Losing ends the saved run too, before the death screen shows.
    this.dawnSave = null;
    const mastered = this.masteredClasses.size ? Array.from(this.masteredClasses) : undefined;
    this.pendingSave = this.valhallaReached || mastered
      ? { v: SAVE_VERSION, kind: "record", ...(this.valhallaReached ? { valhalla: true as const } : {}), ...(mastered ? { mastered } : {}) }
      : null;
    this.bannerText = reason;
    this.bannerColor = "#ff4d6d";
    this.overFocus = focus;
    this.overAt = this.t;
    this.events.push("over");
  }
}
