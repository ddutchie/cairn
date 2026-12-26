import { rockRadius, rocksNear } from "./rock-collision";
import { TENT } from "./systems/refuge";
import type { AttractMode } from "./attract";
import type { Couch } from "./net/couch";
import type { Felag } from "./net/felag";
import { ScrollView } from "../pixel/scroll-view";
import { SlowMotion } from "../pixel/slow-motion";
import type { CaveBossAttack, CaveBossProfile } from "./cave-boss";
import { ELBOW_ROOM, FALLEN_TICKS, GIVE_WAY, GROUP_PAUSE, LIFT_HP, LIFT_REACH, LIFT_TICKS, PREY_SWITCH } from "./group";
import { BASE_MAX_WOOD, newHeroBody, Player, type HeroBody, type PlayerNews } from "./player";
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
import type { LittleFireCue } from "../pixel/sound";
import { inRect, tickerDuration } from "../pixel/ui";
import { decorRadius, type DecorProp } from "./decor";
import { caveTileKey } from "./cave";
import { Fog, FOG_SIGHT } from "./fog";
import { checkSave, cloneSave, hasReachedValhalla, readMasteredClasses, SAVE_VERSION, type LittleFireSave, type SaveKind, type ValhallaRecord } from "./save";
import type { FoeProgress } from "./foe-detour";
import { generateStandaloneWorld } from "./standalone-world";
import { caveSurfaceAt } from "./cave-nav";
import {
  ARMOR, ARMOR_IDS, type GearRoll, isWeapon, readGearRolls, TRAILCOAT_DAY,
  WEAPONS, WEAPON_IDS, type ArmorId, type EquipmentId, type WeaponId,
} from "./equipment";
import { HERO_SPECS, type FoeBreed, type FoeKind, type HeroClass, type NpcRole } from "./models";
import { GLASS_HERO_DAMAGE, inValhalla, OATH_BY_ID, oathMultiplier, oathOffer, type OathId } from "./oaths";
import {
  BLAST_SPLASH, MAX_RELICS, RELIC_BY_ID, relicFromLegacyReward, type RelicId, relicLevel, type RelicLevel,
  relicStats, type RelicStats, RUNE_AXE, STORMCALLER_JUMPS,
} from "./relics";
import { AXE_DAMAGE, AXE_RANGE, AXE_SPEED, BASH_STAGGER, EXPLOSIVE_SPLASH, ROPE_EVERY, skillsFor, skillTier, type Skill, type SkillId } from "./skills";
import { FOES, FOE_MASS, altitudeOf, foeIgnored, outOfBladeReach } from "./foes";
import { WARD_EVERY, WARD_RANGE } from "./foes/shaman";
import { SPIT_SPLASH, SPIT_WINDUP } from "./foes/spitter";
import type { SimCtx } from "./systems/ctx";
import { PenguinSystem, type Penguin } from "./systems/penguins";

export { MAX_PENGUINS, type Penguin, type PenguinState } from "./systems/penguins";
import { bridgeBounds, bridgeRailHit } from "./bridge-collision";
import { ParticleSystem } from "./systems/particles";
import { WoodlandSystem } from "./systems/woodland";
import { ClockSystem } from "./systems/clock";
import { FirstSteps } from "./systems/first-steps";
import { FireSystem } from "./systems/fire";
import { WandererSystem } from "./systems/wanderers";
import { RimSystem } from "./systems/rim";
import { CozySystem } from "./systems/cozy";
import { CutawaySystem, type Cutaway, type CutawayCtx } from "./systems/cutaway";
import { nextStep, placesOf, type NextStep, type Place } from "./systems/places";
import { SheetSystem, type GearSlot, type SheetCtx, type SheetTab } from "./systems/sheet";
import { SettingsSystem, type SettingsCtx } from "./systems/settings";
import { StorySystem, type StoryCtx } from "./systems/story";
export { CUTAWAY_TICKS, METEOR_APPROACH, METEOR_IMPACT_AT, type Cutaway } from "./systems/cutaway";
export { GEAR_SLOTS, SHEET_TABS, type GearSlot, type SheetTab } from "./systems/sheet";
import { CampMoments } from "./systems/camp-moments";
import { SoundSystem, type TracedHearing } from "./systems/soundscape";
import { ProjectileSystem } from "./systems/projectiles";
import { generateWorld } from "./world/generate";
import { Terrain } from "./world/terrain";
import { CaveMode } from "./systems/cave";
import { FoeSystem } from "./systems/foes";
import { StormSystem, type Windbreak } from "./systems/storm";
import { VillageSystem, type Beam } from "./systems/village";
import { EMBER_STEP, GRATE_DAMAGE_MULT, HEARTH_KEEP, HEARTHSTONE_FUEL, HELHEIM_DAY, RealmSystem, ROOT_DAY, type RealmCtx } from "./systems/realm";
import { StageSystem } from "./systems/stage";
import { TripSystem } from "./systems/trips";
import { tripAskLayout } from "./passes/hud/trip-ask";
import { CAVE_STEP } from "./cave-relief";
import { NO_TILES, type TileStage } from "./stage";
import { valhallaLine } from "./acts";
import {
  BOOTS_STRIDE, BURN_DAY, BURN_NIGHT, CAVE_BOSS_DAZE, CAVE_BOSS_HP, CAVE_FALL_DARK, CAVE_FALL_FUEL, CAVE_FALL_HP, CAVE_FALL_IN, CAVE_FALL_OUT, CAVE_SPEED_CAP, KNOCK_SLIDE,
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


export { BASE_MAX_WOOD };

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
/** The runestone story's auto-scroll: one 9 px line about every two seconds. */
const STORY_SCROLL_SPEED = 9 / 120;
/** A finger that moves less than this on the story is a tap (it closes the card), not a drag. */
const STORY_TAP_SLOP = 4;
/** A swipe dashes: this far across the screen, finger down to finger up within this many ticks. Longer is steering. */
const FLICK_REACH = 24;
const FLICK_TICKS = 13;
export type DayPhase = "day" | "dusk" | "night";
export type TerrainZone = "clearing" | "woods" | "cavern" | "crags" | "ruins" | "hollow";
export type WeatherKind = "clear" | "breeze" | "mist" | "ash" | "squall" | "storm" | "snow" | "blizzard";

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

/** Events the whole group hears as if at their own fire, whoever caused them. */
export const EVERYONES_EVENTS: ReadonlySet<string> = new Set(["foe-fell", "hearth-hit", "win", "over"]);

export type LittleFireEvent =
  | "world-fire-light" | "fire-sputter" | "lantern-flare" | "lantern-raise" | "tree-rise" | "torch-plant" | "rune-read"
  | "start"
  | "select"
  | "dash"
  | "chop"
  | "fell"
  | "pickup"
  | "feed"
  | "upgrade"
  | "world-heal"
  | `fire-${"blade" | "bow" | "forge" | "magic" | "impact"}`
  | `hit-${"bow" | "blade" | "maul" | "magic"}`
  | "kill"
  | "foe-fell"
  | "hurt"
  | "hearth-hit"
  | "hero-hurt"
  | "heartbeat"
  | "wave"
  | "phase"
  | `sting-${"dawn" | "dusk" | "night" | "wave" | "cleared" | "boss" | "cave" | "act" | "valhalla" | "oath" | "relic" | "level" | "victory" | "gameover"}`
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

export type NpcTradeAction = "upgrade" | "topup";

/** How near a hero in a group stands to a camp's keeper to be talking to them. */
const TALK_RANGE = 90;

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
  /** Signed lateral impulse in the rig's local frame at contact. */
  hitSide?: number;
  /** Visual impulse only. Travel and collisions use the actual knockback. */
  hitWeight?: number;
  attackCd: number;
  /** Associated workspace task title (clearing this foe clears the task). */
  taskTitle?: string;
  accent: string;
  isBoss?: boolean;
  caveBoss?: CaveBossProfile;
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
  /** In a group, the hero it hunts (`Player.id`). */
  prey?: number;
  /** Per-kind state, made by the kind's `brain()` at spawn (see `foes/`). */
  brain?: unknown;
  steerDir?: 1 | -1;
  steerTimer?: number;
  stuckTicks?: number;
  /** Whether it is still getting closer to where it is going, and its way round when it is not. */
  progress?: FoeProgress;
  /** Consecutive cave ticks outside the floor backstop. */
  belowFloorTicks?: number;
  /** Cavern ambush: ticks it holds still, unless the hero comes near or strikes it first. */
  dormant?: number;
  /** Has lost track of the hero: it does nothing of its own until its realm says otherwise. */
  lost?: boolean;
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
  /** Realm breed: its kind's body in the realm's colours. */
  breed?: FoeBreed;
  /** What share of a blow gets through its hide right now (a realm sets it: plates that must be softened first). */
  guard?: number;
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
  chilled?: number;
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
  /** The friend who loosed it (`Player.id`); left out for the player on this device and the camp. */
  by?: number;
  /** Fired by an orbiting Ember Wisp: targets enemies only, never chops trees. */
  fromWisp?: boolean;
  forged?: boolean;
  pierce?: boolean;
  bank?: boolean;
  bankBurst?: boolean;
  chill?: boolean;
  longshot?: boolean;
  legendary?: boolean;
  volleyHits?: Set<number>;
  originX?: number;
  originY?: number;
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
  /** Only particles rising from the hearth catch the camp wind. */
  hearth?: boolean;
  /** Downward acceleration for kicked-up snow and water. */
  gravity?: number;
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
  /** Standalone mode (macOS / Apple TV): procedurally generate game-specific worlds on each new run. */
  standalone?: boolean;
  /** The host leaves the game the whole screen, so the character sheet reaches its edges instead of floating as a card. */
  edgeToEdge?: boolean;
  /** The host has no settings of its own, so the menu offers sound and vibration even where the host picks the graphics. */
  soundSettings?: boolean;
  /** Active controller type (`"gamepad"` / `"remote"` / `"none"`, or boolean for gamepad). */
  controller?: boolean | ControllerMode;
}

export type ControllerMode = "none" | "gamepad" | "remote";

/** Ticks between the quiet daytime saves (30 s), so a run killed without warning loses little. */
const DAY_AUTOSAVE_TICKS = 1800;

/** How far from a compass picture's middle a tap still means it, and how long its name then shows (4 s). */
const COMPASS_TAP = 11;
const COMPASS_ASKED_TICKS = 240;

/** A title-screen class card's height. */
const CLASS_CARD_H = 46;
/** NEW GAME's width when it shares the row with CONTINUE. */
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

export class LittleFireSim implements RendererPort {
  W: number;
  H: number;
  hud: PixelHud;
  readonly inputMode: InputMode;
  private readonly standalone: boolean;
  private readonly edgeToEdge: boolean;
  private readonly soundSettings: boolean;
  /** A standalone run's world seed; unset, each run gets a fresh random world. Benches fix it. */
  standaloneSeed?: number;
  get isStandalone(): boolean { return this.standalone; }
  /** Active hardware controller mode (`"none"`, `"gamepad"`, or Apple TV `"remote"`). */
  controllerMode: ControllerMode = "none";
  /** True while a gamepad or Siri Remote is driving input. */
  get controllerConnected(): boolean { return this.controllerMode !== "none"; }
  /** Analog left-stick input from a game controller (`-1..1`, `y` up). */
  private stick = { x: 0, y: 0 };
  /** Discrete stick direction state used only for menu/title navigation (never touches movement keys). */
  private stickNav = { x: 0, y: 0 };
  /** In-game Graphics Settings modal (`G` or controller Options). */
  showSettings = false;
  settingsFocus = 0;
  /** Title-screen focus for D-pad / Stick / Siri Remote / Arrow-key navigation. */
  titleFocus: "class" | "valhalla" | "gfx" | "new-run" | "felag" = "class";
  /** The projects the current world is built from: the live workspace, or a resumed run's own. */
  projects: ArcadeProject[];
  seed: number;
  rand: SeededRandom;
  /** The workspace as the host passed it in (or freshly generated in standalone mode): new runs are built from it, and foes carry its tasks. */
  private liveProjects: ArcadeProject[];

  /** The run the title screen offers to continue. */
  savedRun: LittleFireSave | null = null;
  /** A one-off title note, such as a saved run that was too old to load. */
  saveNotice: string | null = null;
  /** A new run was asked for while a saved run exists: the next ask starts it. */
  confirmNewRun = false;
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

  /** Everyone in the run. A solo run has one. */
  players: Player[] = [new Player("magic", newHeroBody(0, 42, 0, 100))];
  /** The player on this device: the camera, sound, menus and input are theirs. */
  local = this.players[0];
  /** The player being worked on: the local one, except inside `asPlayer`. */
  private me = this.local;
  /** The body of the player being worked on. A field, since it is read thousands of times a frame. */
  hero: HeroBody = this.me.body;

  /** Run `work` as `player`: their hero, class, gear and target stand in for the local one's meanwhile. */
  asPlayer<T>(player: Player, work: () => T): T {
    const before = this.me;
    if (player === before) return work();
    this.turnTo(player);
    try { return work(); } finally { this.turnTo(before); }
  }

  /** Where `events` stood, and how hard the screen shook, when a friend's turn began. */
  private turnEvents = 0;
  private turnShake = 0;

  /** Work on `player` from here on, until turned to another. `asPlayer` where a function will do. */
  private turnTo(player: Player): void {
    if (player === this.me) return;
    if (this.me !== this.local) this.hearFriend();
    this.me = player;
    this.hero = player.body;
    this.turnEvents = this.events.length;
    this.turnShake = this.shake;
  }

  /** What a friend's turn did is heard from where they stand, and shakes only a screen close by. */
  private hearFriend(): void {
    const { body, heroClass } = this.me, mine = this.local.body;
    if (Math.hypot(body.x - mine.x, body.y - mine.y) > 160) this.shake = Math.min(this.shake, this.turnShake);
    if (this.events.length <= this.turnEvents) return;
    for (const event of this.events.splice(this.turnEvents)) {
      if (event.startsWith("sting-") || EVERYONES_EVENTS.has(event)) this.events.push(event);
      else this.hearFrom(event, heroClass, body);
    }
  }

  /** Something a friend of class `heroClass` did at `at`, heard from there. */
  private hearFrom(event: LittleFireEvent, heroClass: HeroClass, at: { x: number; y: number }): void {
    if (event === "hero-hurt") this.soundSystem.soundAt(`amb-pain-${heroClass}`, at, .78);
    // The hosts play any event's sound by name; a cue only adds where it comes from.
    else if (event !== "panel" && event !== "select") this.soundSystem.soundAt(event as LittleFireCue["event"], at);
  }

  /** True while several heroes are in the run: nothing one does holds the others' world still. */
  get shared(): boolean { return this.players.length > 1; }
  /** Whether anyone but this device's player is playing: a group of theirs with bots alone may stop for them. */
  private get peopled(): boolean { return this.players.some(p => p !== this.local && !p.mind); }
  /** Nobody is left standing. */
  get allDown(): boolean { return this.shared ? this.players.every(p => p.fallen) : this.hero.hp <= 0; }
  /** Whether the player being worked on is the one on this device. */
  get isLocal(): boolean { return this.me === this.local; }
  /** Whether the hero being worked on has fallen and waits for a friend. */
  get heroDown(): boolean { return this.me.fallen > 0; }

  /** Do `work` as each player still on their feet. */
  private eachStanding(work: () => void): void {
    if (!this.shared) { work(); return; }
    for (const player of this.players) if (!player.fallen) this.asPlayer(player, work);
  }

  /** The standing player nearest (x, y), preferring one with room for wood when `porter`. */
  private nearestPlayer(x: number, y: number, porter = false): Player {
    let best = this.local, bestD = Infinity;
    for (const player of this.players) {
      if (player.fallen) continue;
      const h = player.body;
      const d = Math.hypot(h.x - x, h.y - y) + (porter && h.wood >= h.maxWood ? 1e6 : 0);
      if (d < bestD) { best = player; bestD = d; }
    }
    return best;
  }

  /** In a group, turn to whoever stands nearest (x, y). End with `turnBack`. */
  private turnToNearest(x: number, y: number, porter?: boolean): void {
    if (this.shared) this.turnTo(this.nearestPlayer(x, y, porter));
  }

  /** Do `work` as whoever stands nearest (x, y). */
  private asNearest(x: number, y: number, work: () => void): void {
    if (this.shared) this.asPlayer(this.nearestPlayer(x, y), work);
    else work();
  }

  /**
   * Set everyone down at a spot: the hero being worked on right there, the others on open
   * ground beside them. The rest of `at` goes to each of them.
   */
  private placeHeroes(at: Partial<HeroBody> & { x: number; y: number }): void {
    const first = Object.assign(this.hero, at);
    if (!this.shared) return;
    const { z } = first, taken: HeroBody[] = [first];
    const open = (x: number, y: number) => (this.realm && !this.stage ? this.realmSystem.walkable(x, y)
      : this.canWalkTo(x, y, false, z) && this.stageSystem.lineIsClear(first.x, first.y, x, y));
    for (const player of this.players) {
      const { body } = player;
      if (body === first) continue;
      player.moveTarget = null;
      let spot = { x: first.x, y: first.y };
      search: for (const r of [16, 24, 34]) {
        for (const turn of [0, 4, 6, 2, 7, 5, 1, 3]) {
          const x = first.x + Math.cos(turn * Math.PI / 4) * r, y = first.y + Math.sin(turn * Math.PI / 4) * r;
          if (!open(x, y) || taken.some(b => Math.hypot(b.x - x, b.y - y) < 12)) continue;
          spot = { x, y };
          break search;
        }
      }
      Object.assign(body, at, spot, { z: this.surfaceZ(spot.x, spot.y, z) });
      taken.push(body);
    }
  }

  /** In a group, turn to the hero a foe hunts: the nearest, held until another is clearly nearer. */
  private turnToPrey(e: Enemy): void {
    if (!this.shared) return;
    const near = this.nearestPlayer(e.x, e.y);
    const held = this.players.find(p => p.id === e.prey && !p.fallen);
    const away = (p: Player) => Math.hypot(p.body.x - e.x, p.body.y - e.y);
    const prey = held && away(near) > away(held) * PREY_SWITCH ? held : near;
    e.prey = prey.id;
    this.turnTo(prey);
  }

  /** In a group, turn to the player with this id (undefined is the local one). */
  private turnToOwner(id: number | undefined): void {
    if (this.players.length > 1) this.turnTo(this.players.find(p => p.id === id) ?? this.local);
  }

  private turnBack(): void { this.turnTo(this.local); }

  /** The best level of a relic anyone carries: for those that help the fire and its wards. */
  private groupRelicLevel(id: RelicId): 0 | RelicLevel {
    if (!this.shared) return this.relicLevel(id);
    let best: 0 | RelicLevel = 0;
    for (const player of this.players) {
      const level = relicLevel(player.relics, id);
      if (level > best) best = level;
    }
    return best;
  }

  /** Adds a friend to the run, standing by the local hero. `mind` plays them. */
  addPlayer(heroClass: HeroClass, mind?: Player["mind"]): Player {
    const near = this.local.body, x = near.x + 16, y = near.y;
    const player = new Player(heroClass, newHeroBody(x, y, this.surfaceZ(x, y), LittleFireSim.BASE_HP[heroClass]), this.players.length);
    player.mind = mind;
    this.players.push(player);
    // The day-one save `startGame` took is of a solo run.
    this.dawnSave = null;
    this.pendingSave = undefined;
    this.asPlayer(player, () => this.syncHeroCaps());
    player.body.hp = player.body.maxHp;
    return player;
  }

  /** Do `work` as each player in turn. */
  private eachPlayer(work: () => void): void {
    for (const player of this.players) this.asPlayer(player, work);
  }

  // What the player being worked on carries (`player.ts`).
  /** Character class picker on the title screen, and active hero in play. */
  get heroClass(): HeroClass { return this.me.heroClass; }
  set heroClass(v) { this.me.heroClass = v; }
  get weapon(): WeaponId { return this.me.weapon; }
  set weapon(v) { this.me.weapon = v; }
  get armor(): ArmorId { return this.me.armor; }
  set armor(v) { this.me.armor = v; }
  get hasForgedWeapon() { return this.me.hasForgedWeapon; }
  set hasForgedWeapon(v) { this.me.hasForgedWeapon = v; }
  get gearRolls() { return this.me.gearRolls; }
  set gearRolls(v) { this.me.gearRolls = v; }
  get gearClaimDay() { return this.me.gearClaimDay; }
  set gearClaimDay(v) { this.me.gearClaimDay = v; }
  private get legacyArmor() { return this.me.legacyArmor; }
  private set legacyArmor(v) { this.me.legacyArmor = v; }
  get relics() { return this.me.relics; }
  set relics(v) { this.me.relics = v; }
  get selectedItem(): EquipmentId { return this.me.selectedItem; }
  set selectedItem(v) { this.me.selectedItem = v; }
  get gearSlot(): GearSlot { return this.me.gearSlot; }
  set gearSlot(v) { this.me.gearSlot = v; }
  get skillsSeen() { return this.me.skillsSeen; }
  set skillsSeen(v) { this.me.skillsSeen = v; }
  get weaponSeen() { return this.me.weaponSeen; }
  set weaponSeen(v) { this.me.weaponSeen = v; }
  private get skillShots() { return this.me.skillShots; }
  private set skillShots(v) { this.me.skillShots = v; }
  get chill() { return this.me.chill; }
  set chill(v) { this.me.chill = v; }
  get currentZone(): TerrainZone { return this.me.currentZone; }
  set currentZone(v) { this.me.currentZone = v; }
  get healFxT() { return this.me.healFxT; }
  set healFxT(v) { this.me.healFxT = v; }
  get moveTarget() { return this.me.moveTarget; }
  set moveTarget(v) { this.me.moveTarget = v; }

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
    lowFuel: false, hitNotice: 0,
    hurtTimer: 0,
  };

  tent = { ...TENT };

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
  weather: WeatherKind = "clear";
  /** Dynamic snow blanket depth across the valley (`0..1`), built up during snowfalls and melted by sun, rain, and fires. */
  snowCover = 0;
  /** True when the unified menu is open on the MAP tab (surface or cave). */
  get showMap(): boolean { return this.showSheet && this.sheetTab === "world"; }
  /** True while the cave exit confirmation menu is open. */
  caveExitConfirm = false;
  /** Focused option in the cave exit confirmation menu (`"stay"` by default to prevent accidental exit). */
  caveExitFocus: "stay" | "exit" = "stay";
  set showMap(v: boolean) {
    if (v) {
      if (!this.showSheet) this.toggleSheet("world");
      else {
        this.sheetTab = "world";
        this.sheetSystem.tabFocus = false;
      }
    } else if (this.showSheet && this.sheetTab === "world") {
      this.showSheet = false;
    }
  }
  /** The see-through map over the world while play goes on (Tab, or the MAP button's first press). */
  mapOverlay = false;
  /** The overlay map's zoom: 0 near, 1 far (`OVERLAY_ZOOMS`). */
  mapZoom = 0;
  /** What of the valley the overlay map shows: revealed as the hero walks, kept in the save. */
  fog = new Fog();
  showSheet = false;
  private placeId = "hearth";
  sheetTab: SheetTab = "hero";
  /** The skill slot (1–3) tagged NEW while the sheet is open, or 0. */
  sheetFresh = 0;
  /** Shot/strike count used to prime every-4th-hit class skills (Rope Arrows, Tempest Nova). */
  get skillCharge(): number { return this.skillShots; }
  private caveGearSave: LittleFireSave | null = null;
  private chargedPatches: { x: number; y: number; z: number; damage: number; life: number; hit: Set<number> }[] = [];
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
  /** The chest card a controller or keyboard has focused (Up/Down), and whether a fresh press may take it. */
  caveRewardFocus = 0;
  private caveRewardArmed = false;
  /** Tick the chest's cards came up (-1 while closed): a short beat later they take presses anyway. */
  private caveRewardOpenedT = -1;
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
  tradeFocus: "primary" | "secondary" | "close" = "primary";
  /** Bram's trade panel, open with the camera on him. */
  nomadTrade: RimNomad | null = null;
  /** Debug freeze: pauses the clock, AI, fire and particles for inspection (KeyP or tap the phase label). */
  attract?: AttractMode;
  /** The screens for playing with friends, in the apps that can. */
  felag?: Felag;
  /** Two players share this screen (`net/couch.ts`), and this is one of their two copies of the game. */
  couch: Couch | null = null;
  /** A second controller is there, whose player may join from the title with this button. */
  couchWaiting?: "A" | "OK";
  /** One camera shows both players of a shared screen. */
  get joined(): boolean { return this.couch?.view === "joined"; }
  /** How far (x, y) is from whoever this picture is for: the player here, or the nearer of two under one camera. */
  distFromView(x: number, y: number): number {
    const from = ({ body }: Player) => Math.hypot(x - body.x, y - body.y);
    return this.joined ? Math.min(...this.players.map(from)) : from(this.local);
  }
  private wakeKey?: string;
  private wakeTouch = false;
  private wakeStick = false;
  private centerPending = false;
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
  /** Bumped when the camera should cut to the hero instead of easing there (waking by the fire after a fall). */
  cameraCut = 0;
  /** The hero's fall in the cavern or a realm while its fade plays (`beginHeroFall`). */
  private heroFall: { t: number; card: StoryCard | null } | null = null;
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
  /** Active event cutaway (camera fly-out), owned by `cutawaySystem`. */
  get cutaway(): Cutaway | null { return this.cutawaySystem.active; }
  set cutaway(c: Cutaway | null) { this.cutawaySystem.active = c; }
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

  /** What a new player is told to do next. */
  firstSteps = new FirstSteps(false);
  /** Nothing is stored on this device but, at most, a first day. */
  private readonly newPlayer: boolean;
  bannerText = "";
  bannerColor = "#fff2a0";
  bannerTimer = 0;
  bannerDuration = 160;
  /** Frames left to show the bottom-left autosave icon after a successful persist. */
  saveToastTimer = 0;
  /** The story's line of the day: its own ticker under the banner, which event banners never replace. */
  storyText = "";
  storyTimer = 0;
  storyDuration = 160;
  /** The runestone's circle on screen, set by the renderer each frame; null when it is not drawn. */
  runestoneHit: { x: number; y: number; r: number } | null = null;
  /** Where the compass's pictures stand on screen this frame, set by the renderer. */
  compassSpots: readonly { id: string; x: number; y: number }[] = [];
  private asked: { id: string; until: number } | null = null;
  /** The place on the compass whose picture was just tapped: its name shows for a while. */
  get compassAsked(): string | null { return this.asked && this.t < this.asked.until ? this.asked.id : null; }

  private askCompass({ x, y }: { x: number; y: number }): boolean {
    if (this.cave || this.realm) return false;
    const reach = (p: { x: number; y: number }) => Math.hypot(p.x - x, p.y - y);
    const spot = this.compassSpots.reduce<{ id: string; x: number; y: number } | null>((a, b) => a && reach(a) <= reach(b) ? a : b, null);
    if (!spot || reach(spot) > COMPASS_TAP) return false;
    this.asked = { id: spot.id, until: this.t + COMPASS_ASKED_TICKS };
    this.events.push("select");
    return true;
  }

  /** How many of the story's lines the player has read off the runestone; the stone glows while more are waiting. */
  storyLinesRead = 0;
  /** The runestone card's story: scrolls itself slowly, and a drag or stick/D-pad scrolls it by hand. */
  readonly storyScroll = new ScrollView({ autoSpeed: STORY_SCROLL_SPEED, startHold: 90, resumeAfter: 180 });
  private storyStickY = 0;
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
  /** Tick the finger went down on the world. */
  private dragAt = 0;
  raycast: ((sx: number, sy: number) => { x: number; y: number } | null) | null = null;

  constructor(spec: LittleFireSpec) {
    this.W = spec.width;
    this.H = spec.height;
    this.hud = spec.hud ?? NO_HUD;
    this.inputMode = spec.inputMode ?? "touch";
    this.standalone = Boolean(spec.standalone);
    this.edgeToEdge = Boolean(spec.edgeToEdge);
    this.soundSettings = Boolean(spec.soundSettings);
    this.setControllerConnected(spec.controller ?? false);
    this.best = spec.best ?? 0;
    this.liveProjects = spec.projects?.length
      ? spec.projects
      : this.standalone ? generateStandaloneWorld() : DEMO_DATA.projects;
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
    this.newPlayer = this.best === 0 && (check.status === "ok" ? check.save.day === 1 : spec.save == null);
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
    if (this.stage) return null;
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
    if (this.stage) return null;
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
    const room = this.stage?.world;
    return room ? caveSurfaceAt(room.floor, room.decks, caveTileKey(x, y), z)?.base ?? 0 : 0;
  }

  /** Walkable surface Z (bridge deck or ground). In the cavern, `z` picks the deck or the floor under it. */
  surfaceZ(x: number, y: number, z?: number): number {
    const room = this.stage?.world;
    if (room) return caveSurfaceAt(room.floor, room.decks, caveTileKey(x, y), z)?.z ?? 0;
    if (this.realm) return 0;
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
    return !this.stage && this.terrain.waterAt(x, y);
  }

  /** A swept step hits either rail even when both endpoints sit outside the deck. */
  crossesBridgeRail(px: number, py: number, nx: number, ny: number): boolean {
    return !this.stage && this.terrain.crossesBridgeRail(px, py, nx, ny);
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
    if (this.village && this.rimNomad) {
      const { x, y, z } = this.rimNomad;
      if (Math.hypot(x - this.village.x, y - this.village.y) < 40) this.village.stall = { x, y, z };
    }
    // Last, from its own roll: the World Tree's root on the rim (it opens in Act II).
    this.realmSystem.placeRoot();
  }

  /** What a new world never carries over. Draws nothing from `rand` and reads nothing. */
  private resetRunState(): void {
    this.slow.reset();
    this.cutaway = null;
    this.heroFall = null;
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
    this.wandererSystem.moments = new CampMoments();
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
  availableClasses(): HeroClass[] {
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
    const y0 = Math.round(this.titleRowY - 6 - CLASS_CARD_H);
    return classes.map((id, i) => ({
      id,
      x: x0 + i * (cardW + gap),
      y: y0,
      w: cardW,
      h: CLASS_CARD_H,
    }));
  }

  /** The start button; with a saved run waiting it shrinks to NEW GAME, left of CONTINUE on the same row. */
  startButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    const y = this.titleRowY;
    if (this.savedRun) {
      const row = this.titleRow();
      return { x: row.x, y, w: TITLE_NEW_RUN_W, h: 20 };
    }
    if (this.felagBeside) {
      const row = this.titleRow();
      return { x: row.x, y, w: row.w - this.felagBeside - 6, h: 20 };
    }
    const w = this.titleWide;
    return { x: Math.round(f.content.cx - w / 2), y, w, h: 20 };
  }
  /** A title button's width when it has a row to itself: edge to edge, as wide as the cards above. */
  private get titleWide(): number {
    const { content } = hudFrame(this.hud, this.W, this.H);
    return this.edgeToEdge ? this.titleRow().w : Math.min(148, content.rx - content.lx - 24);
  }

  /** CONTINUE on the title screen, beside NEW GAME under the class cards, when a saved run is waiting. */
  continueButtonRect(): { x: number; y: number; w: number; h: number } | null {
    if (!this.savedRun) return null;
    const row = this.titleRow();
    const x = row.x + TITLE_NEW_RUN_W + 6;
    return { x, y: this.titleRowY, w: row.x + row.w - x - (this.felagBeside && this.felagBeside + 6), h: 20 };
  }

  /** The title's way to a game with friends: at the end of the solo run's row, or under it on a narrow screen. */
  felagButtonRect(): { x: number; y: number; w: number; h: number } | null {
    if (!this.felag) return null;
    const { content, bottom } = hudFrame(this.hud, this.W, this.H), row = this.titleRow(), w = this.felagBeside;
    if (w) return { x: row.x + row.w - w, y: this.titleRowY, w, h: 20 };
    const width = this.titleWide;
    return { x: Math.round(content.cx - width / 2), y: bottom.y - 28, w: width, h: 20 };
  }
  private get felagBelow(): boolean { return !!this.felag && this.W < this.H; }
  /** How much of the title's row it takes: room for its whole name, or for FRIENDS alone where CONTINUE is there too. */
  private get felagBeside(): number { return !this.felag || this.felagBelow ? 0 : this.savedRun ? 50 : 84; }
  /** Where the title's solo buttons lie, over the one for playing with friends when it is below. */
  private get titleRowY(): number { return hudFrame(this.hud, this.W, this.H).bottom.y - (this.felagBelow ? 54 : 28); }

  /** The title's Valhalla toggle, once Valhalla has been reached: right of the note line above the cards. */
  valhallaToggleRect(): { x: number; y: number; w: number; h: number } | null {
    if (!this.valhallaReached || this.saveNotice || (this.savedRun && this.confirmNewRun)) return null;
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
    // With friends, the way out lies beside it.
    const w = Math.min(this.felag?.screen === "again" ? 152 : 132, f.content.rx - f.content.lx - 24);
    const h = 18;
    // Panel is h=80 docked at bottom.y-h-14; button sits 10px above panel bottom.
    const y = f.bottom.y - 14 - 10 - h;
    return { x: Math.round(f.content.cx - w / 2), y, w, h };
  }

  /** Bottom-left MAP button (opens the unified menu on the MAP tab, or the cave map underground). */
  mapButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    const w = this.controllerMode === "gamepad" ? 44 : this.inputMode === "pointer" ? 36 : 32;
    return { x: f.bottom.lx, y: f.bottom.y - 17, w, h: 17 };
  }

  /** Top-right Graphics Settings pill on the title screen. */
  settingsButtonRect(): { x: number; y: number; w: number; h: number } {
    const f = hudFrame(this.hud, this.W, this.H);
    const w = this.controllerConnected ? 52 : this.inputMode === "pointer" ? 40 : 28;
    return { x: f.top.rx - w, y: f.top.y, w, h: 15 };
  }

  /** HERO character sheet button above MAP (pauses the clock while open). */
  sheetButtonRect(): { x: number; y: number; w: number; h: number } {
    const mb = this.mapButtonRect();
    return { ...mb, y: mb.y - mb.h - 2 };
  }

  /** The same button up the World Tree, where no map sits under it. */
  realmSheetButtonRect(): { x: number; y: number; w: number; h: number } {
    const mb = this.mapButtonRect();
    return this.controllerMode === "remote" ? { ...mb, w: 48 } : mb;
  }

  caveExitButtonRect(): { x: number; y: number; w: number; h: number } {
    const hero = this.sheetButtonRect();
    const w = Math.max(hero.w, this.inputMode === "pointer" ? 44 : 32);
    return { ...hero, y: hero.y - hero.h - 2, w };
  }

  /** Layout for the cave exit confirmation modal. */
  caveExitConfirmLayout(): {
    panel: { x: number; y: number; w: number; h: number };
    stay: { x: number; y: number; w: number; h: number };
    exit: { x: number; y: number; w: number; h: number };
  } {
    const f = hudFrame(this.hud, this.W, this.H);
    const w = Math.min(200, f.content.rx - f.content.lx - 16);
    const h = 78;
    const x = Math.round(f.content.cx - w / 2);
    const y = Math.round(this.H / 2 - h / 2);
    const gap = 8;
    const btnW = Math.floor((w - 20 - gap) / 2);
    const btnH = 18;
    const btnY = y + 34;
    return {
      panel: { x, y, w, h },
      stay: { x: x + 10, y: btnY, w: btnW, h: btnH },
      exit: { x: x + 10 + btnW + gap, y: btnY, w: btnW, h: btnH },
    };
  }

  /** On-screen action dome for touch/HUD (Attack/Chop). */
  private isActionButtonHit(x: number, y: number): boolean {
    const button = this.actionButtonRect();
    return x >= button.x - 6 && x <= button.x + button.w + 6 &&
      y >= button.y - 6 && y <= button.y + button.h + 6;
  }

  private isDashButtonHit(x: number, y: number): boolean {
    const button = this.dashButtonRect();
    return x >= button.x - 6 && x <= button.x + button.w + 6 &&
      y >= button.y - 6 && y <= button.y + button.h + 6;
  }

  /** Claim an action or dash touch independently of the finger driving the drag. */
  pressActionButton(x: number, y: number): boolean {
    if (this.state !== "play" || this.showMap || this.showSheet || this.showSettings || this.npcUnlock || this.storyCard || this.oathChoices ||
      this.npcTrade || this.nomadTrade || this.cozyMode || this.caveRewardOpen || this.caveExitConfirm || this.felag?.calling) return false;
    if (this.isActionButtonHit(x, y)) {
      this.performAction();
      // The button owns this touch even if the attack is still on cooldown.
      return true;
    }
    if (!this.cutaway && this.controllerMode !== "remote" && this.isDashButtonHit(x, y)) {
      this.dashHero();
      return true;
    }
    return false;
  }

  dashButtonRect(): { x: number; y: number; w: number; h: number } {
    const ab = this.actionButtonRect();
    return { x: ab.x - 32, y: ab.y + 8, w: 28, h: 28 };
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
    const right = this.controllerMode === "remote" ? ab.x - 12 : this.dashButtonRect().x - 6;
    const w = Math.min(this.controllerConnected && this.W >= 480 ? 200 : 154, Math.max(0, right - left));
    const x = Math.max(left, Math.min(Math.round(f.content.cx - w / 2 - 16), right - w));
    return { x, y: f.bottom.y - 24, w, h: 20 };
  }

  returnShareRect() {
    const button = this.feedButtonRect();
    return { ...button, y: button.y - 25 };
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
    return [
      ...WEAPON_IDS.filter(id => id === "standard" || (id === "forge" && this.hasForgedWeapon) || this.gearRolls[id]),
      ...ARMOR_IDS.filter(id => id === "clothes" || (id === "trailcoat" && this.day >= TRAILCOAT_DAY)
        || this.legacyArmor.includes(id) || this.gearRolls[id]),
    ];
  }

  equipItem(item: EquipmentId): boolean {
    if (this.state !== "play" || !this.ownedEquipment.includes(item) || item === this.weapon || item === this.armor) return false;
    if (isWeapon(item)) {
      this.weapon = item;
      if (item === "forge") this.weaponSeen = true;
    } else this.armor = item;
    this.events.push("select");
    this.persistCaveGear();
    return true;
  }

  private claimCaveGear(roll?: GearRoll): void {
    if (roll) {
      this.gearRolls[roll.id] = roll;
      this.selectedItem = roll.id;
      this.gearSlot = isWeapon(roll.id) ? "weapon" : "armor";
    }
    this.gearClaimDay = this.day;
    this.persistCaveGear();
  }

  /** Save gear against the surface checkpoint so resuming underground never awards another roll. */
  private persistCaveGear(): void {
    if (this.caveGearSave) this.pendingSave = {
      ...this.caveGearSave,
      gearRolls: Object.values(this.gearRolls),
      gearClaimDay: this.gearClaimDay,
      weapon: this.weapon,
      armor: this.armor,
      selectedItem: this.selectedItem,
    };
  }

  guardFor(armor: ArmorId, roll = this.gearRolls[armor]): number {
    return ARMOR[armor].guard + ((roll?.power ?? 0) + (roll?.affix === "guard" ? 3 : 0)) / 100;
  }

  private get legendaryOutfit(): boolean { return this.gearRolls[this.armor]?.rarity === "legendary"; }

  get caveSightBonus(): number { return this.armor === "lamplighter" ? (this.legendaryOutfit ? 5 : 3) : 0; }

  get caveTrapDamageMult(): number {
    return this.armor === "delver" ? (this.legendaryOutfit ? 0.5 : 0.65) : 1;
  }

  sheetLayout() { return this.sheetSystem.sheetLayout(); }
  worldLayout() { return this.sheetSystem.worldLayout(); }
  /** The place chosen on the menu's WORLD page. */
  get chosenPlace(): Place { return this.sheetSystem.place; }
  get gearOpen(): boolean { return this.sheetSystem.gearOpen; }
  betterGear(slot: "weapon" | "armor"): EquipmentId | null { return this.sheetSystem.betterGear(slot); }
  /** What the menu says to do next; underground and up the World Tree the HUD says it. */
  get nextStep(): NextStep | null {
    return this.cave || this.realm ? null : nextStep(this, this.betterGear("weapon") ?? this.betterGear("armor"));
  }
  get gearChoices(): EquipmentId[] { return this.sheetSystem.gearChoices; }
  get gearChoice(): EquipmentId { return this.sheetSystem.gearChoice; }
  get gearPreview(): EquipmentId | null { return this.isLocal ? this.sheetSystem.gearPreview : null; }
  selectGearSlot(slot: GearSlot): void { this.sheetSystem.selectGearSlot(slot); }

  /** Reveals the fog around the hero; a new run knows only the fire's clearing (an older save also its found camps). */
  private stepFog(): void {
    const fog = this.fog;
    if (!fog.seeded) {
      fog.seeded = true;
      fog.reveal(this.fire.x, this.fire.y, FOG_SIGHT * 1.5);
      for (const n of this.npcs) if (n.discovered) fog.reveal(n.fireX, n.fireY, FOG_SIGHT);
    }
    if (this.t % 6 === 0) for (const { body } of this.players) fog.reveal(body.x, body.y, FOG_SIGHT);
  }

  private cycleMap(): void {
    if (!MAP_OVERLAY_ENABLED) {
      if (this.showSheet && this.sheetTab === "world") this.toggleSheet();
      else if (this.showSheet) {
        this.sheetTab = "world";
        this.sheetSystem.tabFocus = false;
        this.events.push("select");
      } else {
        this.toggleSheet("world");
      }
      return;
    }
    if (this.showMap) this.toggleSheet();
    else if (this.mapOverlay && this.mapZoom === 0) this.mapZoom = 1;
    else if (this.mapOverlay) { this.mapOverlay = false; this.toggleSheet("world"); }
    else { this.mapOverlay = true; this.mapZoom = 0; this.events.push("panel"); }
  }

  get sheetTabFocus() { return this.sheetSystem.tabFocus; }
  private toggleSheet(initialTab?: SheetTab): void { this.sheetSystem.toggle(initialTab); }
  private onSheetDown(x: number, y: number): void { this.sheetSystem.onDown(x, y); }
  private onSheetKey(code: string, isDown: boolean): boolean { return this.sheetSystem.onKey(code, isDown); }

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
    const weapon = WEAPONS[this.heroClass][this.weapon];
    const reach = (this.gearRolls[this.weapon]?.affix === "reach" ? 12 : 0)
      + (this.beaconLit ? 18 : 0);
    return (HERO_SPECS[this.heroClass].range + (weapon.cleave ?? 0) + (weapon.reach ?? 0) + reach) * this.relicStats.reach;
  }

  private get beaconLit(): boolean {
    return this.heroClass === "keeper" && this.weapon === "deep" && !this.cave && this.isWarmAt(this.hero.x, this.hero.y);
  }

  attackDelayFor(weapon: WeaponId): number {
    return HERO_SPECS[this.heroClass].cooldown + WEAPONS[this.heroClass][weapon].cooldown
      - (this.gearRolls[weapon]?.affix === "quick" ? 2 : 0);
  }

  private get weaponCooldownBonus(): number {
    return this.attackDelayFor(this.weapon) - HERO_SPECS[this.heroClass].cooldown;
  }

  private get legendaryWeapon(): boolean { return this.gearRolls[this.weapon]?.rarity === "legendary"; }

  /** The smith's work arms the whole group. */
  private unlockForgedWeapon(): boolean {
    let any = false;
    this.eachPlayer(() => {
      if (this.hasForgedWeapon) return;
      this.hasForgedWeapon = any = true;
      this.selectedItem = "forge";
    });
    return any;
  }

  private static readonly BASE_HP: Record<HeroClass, number> = { range: 100, magic: 100, melee: 120, keeper: 145 };

  /** Recompute upgrade tiers and derived caps from active NPC craft levels and edge-event boons. */
  syncUpgradeStats(): void {
    const byId = (id: NpcRole) => this.npcs.find((n) => n.id === id)?.level ?? 0;
    this.upgrades.power = byId("smith");
    this.upgrades.boots = byId("wayfarer");
    this.upgrades.hearth = byId("keeper");
    this.upgrades.wisp = byId("mystic");

    this.eachPlayer(() => this.syncHeroCaps());
    this.fire.maxFuel = FIRE_MAX + this.upgrades.hearth * 25 + this.boons.heartwood * 15 + HEARTHSTONE_FUEL[this.realmSystem.hearthstoneLevel];
    this.fire.fuel = Math.min(this.fire.fuel, this.fire.maxFuel);
  }

  /** The hero's health and wood caps, from their class, level and relics and the group's upgrades. */
  private syncHeroCaps(): void {
    const baseHp = LittleFireSim.BASE_HP[this.heroClass];
    const prevMaxHp = this.hero.maxHp;
    this.hero.maxHp = this.hasOath("glass-hero") ? 1
      : baseHp + (this.heroLevel - 1) * 10 + this.upgrades.boots * 25 + this.boons.waystone * 10 + this.relicStats.health;
    if (this.heroDown) this.hero.hp = 0;
    else if (this.hero.maxHp > prevMaxHp) {
      this.hero.hp = Math.min(this.hero.maxHp, this.hero.hp + (this.hero.maxHp - prevMaxHp));
    } else {
      this.hero.hp = Math.min(this.hero.hp, this.hero.maxHp);
    }
    this.hero.maxWood = BASE_MAX_WOOD + this.upgrades.boots * 4 + this.boons.waystone * 2;
  }

  /** Current scaled attack damage (single source of truth for combat and HUD/sheet). */
  get heroAttackDamage(): number {
    return this.attackDamageFor(this.weapon);
  }

  attackDamageFor(weapon: WeaponId, roll = this.gearRolls[weapon]): number {
    const spec = HERO_SPECS[this.heroClass];
    const growth = 1 + (this.heroLevel - 1) * 0.06 + this.upgrades.power * 0.22 + this.boons.meteor * 0.12;
    const glass = this.hasOath("glass-hero") ? GLASS_HERO_DAMAGE : 1;
    return Math.round(spec.damage * growth * WEAPONS[this.heroClass][weapon].damage * (1 + (roll?.power ?? 0) / 100) * this.relicStats.power * glass);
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

  speedFor(armor: ArmorId, roll = this.gearRolls[armor]): number {
    let boots = 0;
    for (let tier = 0; tier < this.upgrades.boots; tier++) boots += BOOTS_STRIDE[Math.min(tier, BOOTS_STRIDE.length - 1)];
    const stride = roll?.affix === "stride" ? 0.04 : 0;
    const raw = (1 + boots + this.boons.waystone * WAYSTONE_STRIDE) * (ARMOR[armor].speed + stride) * this.relicStats.speed;
    return Math.min(raw, this.stage ? CAVE_SPEED_CAP : HERO_SPEED_CAP);
  }

  /** Start a new run with the chosen hero class, in a world built from the workspace (or freshly generated in standalone mode). */
  startGame(cls: HeroClass = this.heroClass): void {
    if (this.standalone) {
      this.liveProjects = generateStandaloneWorld(this.standaloneSeed);
      this.buildTaskPool();
    }
    this.beginRun(cls, this.liveProjects);
    this.checkpointRun();
  }

  /** A fresh run of `cls` in the world `projects` build. */
  private beginRun(cls: HeroClass, projects: ArcadeProject[]): void {
    this.projects = projects;
    this.seed = seedFromProjects(projects);
    this.resetProgressForNewRun(cls);
    this.buildWorld();
    this.discoverCave(false);

    this.soundCues.length = 0;
    this.soundSystem.resetRun();
    this.impactProbe = undefined;
    this.impactEcho = undefined;
    this.hero = this.me.body = newHeroBody(0, 38, this.groundHeight(0, 38), LittleFireSim.BASE_HP[cls]);
    this.fire = this.createInitialFire();
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.events.push("start");
    this.banner("KEEP THE LITTLE FIRE ALIVE", "#ffb347");
  }

  private resetProgressForNewRun(cls: HeroClass): void {
    this.savedRun = null;
    this.saveNotice = null;
    this.confirmNewRun = false;
    this.firstSteps = new FirstSteps(this.newPlayer && this.best === 0);
    this.caveExitConfirm = false;
    this.caveExitFocus = "stay";
    this.valhallaRun = this.valhallaReached && this.valhallaMode;
    this.caveMode.restoreSurface?.();
    this.caveMode.restoreSurface = null;
    this.cave = null;
    this.realmSystem.abandon();
    this.caveEntrance = null;
    this.caveEntrances = [];
    this.fog = new Fog();
    this.caveMode.caveAttempted = false;
    this.caveMode.caveRun++;
    this.caveMode.resetGuardian();
    // Everything a hero carries starts over with a new player; the body follows once the ground is built.
    this.players = [this.local = this.me = new Player(cls, this.hero)];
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
    this.weather = "clear";
    this.stormSystem.reset();
    this.snowCover = 0;
    this.showMap = false;
    this.showSheet = false;
    this.sheetTab = "hero";
    this.caveGearSave = null;
    this.chargedPatches = [];
    this.foeSystem.taskCursor = 0;
    this.spawnTimer = 0;
    this.waveBudget = 0;
    this.upgrades = { power: 0, boots: 0, hearth: 0, wisp: 0 };
    this.boons = { meteor: 0, waystone: 0, heartwood: 0, lantern: 0 };
    this.wandererSystem.wispCd = 0;
    this.edgeEventsClaimed = 0;
    this.rimSystem.lastEdgeKind = null;
    this.rimSystem.prevNomadQuad = -1;
  }

  private createInitialFire(): typeof this.fire {
    return { x: 0, y: 0, lit: true, fuel: FIRE_START, maxFuel: FIRE_MAX, level: 2, stoked: 15, lowFuel: false, hitNotice: 0, hurtTimer: 0 };
  }

  /** Sound's own randomness, so the soundscape never shifts the seeded gameplay. */
  private soundRand = mulberry32(0x50da);
  /** What the extracted systems (`systems/`) may touch. Getters, so they follow the sim replacing arrays on a new run. */
  private readonly ctx: SimCtx = ((sim: LittleFireSim): SimCtx => ({
    get seed() { return sim.seed; },
    stepHero: () => { if (sim.heroDown) sim.stepFallen(); else sim.stepHero(); },
    get listener() { return sim.local.body; },
    earAt: (x, y) => sim.couch ? sim.nearestPlayer(x, y).body : sim.local.body,
    get shared() { return sim.shared; },
    get isLocal() { return sim.isLocal; },
    tell: (news) => sim.tell(news),
    get heroDown() { return sim.heroDown; },
    get players() { return sim.players; },
    get me() { return sim.me; },
    asPlayer: (player, work) => sim.asPlayer(player, work),
    asNearest: (x, y, work) => sim.asNearest(x, y, work),
    get allDown() { return sim.allDown; },
    placeHeroes: (at) => sim.placeHeroes(at),
    together: (...args) => sim.trips.together(...args),
    eachPlayer: (work) => sim.eachPlayer(work),
    eachStanding: (work) => sim.eachStanding(work),
    turnToNearest: (...args) => sim.turnToNearest(...args),
    turnToPrey: (e) => sim.turnToPrey(e),
    turnToOwner: (id) => sim.turnToOwner(id),
    turnBack: () => sim.turnBack(),
    groupRelicLevel: (id) => sim.groupRelicLevel(id),
    wakeFallen: () => sim.wakeFallen(),
    stepProjectiles: () => sim.stepProjectiles(),
    gearBurst: (...args) => sim.gearBurst(...args),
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
    get stage() { return sim.stage; },
    lineIsClear: (...args) => sim.stageSystem.lineIsClear(...args),
    solidAt: (...args) => sim.stageSystem.solidAt(...args),
    stepTraps: () => sim.stageSystem.stepTraps(),
    resetRoutes: () => sim.stageSystem.resetRoutes(),
    foeWaypoint: (...args) => sim.stageSystem.foeWaypoint(...args),
    closedGateTiles: () => sim.cave ? sim.caveMode.closedGates() : sim.realm?.rooms?.closed ?? NO_TILES,
    gateStamp: () => sim.cave ? sim.caveMode.gateStamp() : sim.realm?.rooms?.gateStamp ?? "",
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
    get armorGuard() { return sim.guardFor(sim.armor); },
    get caveSightBonus() { return sim.caveSightBonus; },
    get caveTrapDamageMult() { return sim.caveTrapDamageMult; },
    get gearClaimDay() { return sim.gearClaimDay; },
    get ownedEquipment() { return sim.ownedEquipment; },
    get afterlife() { return sim.afterlife; },
    claimCaveGear: (roll) => sim.claimCaveGear(roll),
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
    get helheimAltarSpot() { return sim.helheimAltarSpot; },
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
    get weapon() { return sim.weapon; },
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
    get gustWarn() { return sim.gustWarn; },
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
    soundAt: (...args) => sim.soundSystem.soundAt(...args),
    burst: (x, y, z, color, count) => sim.particleSystem.spawnBurst(x, y, z, color, count),
    dust: (...args) => sim.particleSystem.spawnDust(...args),
    hearthEmber: (...args) => sim.particleSystem.hearthEmber(...args),
    hearthSmoke: (...args) => sim.particleSystem.hearthSmoke(...args),
    campSmoke: (...args) => sim.particleSystem.campSmoke(...args),
    campEmber: (...args) => sim.particleSystem.campEmber(...args),
    torchEmber: (...args) => sim.particleSystem.torchEmber(...args),
    drift: (...args) => sim.particleSystem.drift(...args),
    shotSpark: (...args) => sim.particleSystem.shotSpark(...args),
    leap: (...args) => sim.particleSystem.leap(...args),
    addScore: (points) => sim.addScore(points),
    isWater: (x, y) => sim.isWater(x, y),
    // Named arguments on the calls each foe makes every tick: gathering and spreading a list costs more than some of them do.
    isEnemyBlocked: (x, y, climber, z) => sim.isEnemyBlocked(x, y, climber, z),
    surfaceZ: (x, y, z) => sim.surfaceZ(x, y, z),
    riverCenterY: (x) => sim.riverCenterY(x),
    addScorch: (...args) => sim.addScorch(...args),
    bridgeWaypoint: (px, py, tx, ty, enemy) => sim.bridgeWaypoint(px, py, tx, ty, enemy),
    get cleared() { return sim.cleared; },
    crossesBridgeRail: (px, py, nx, ny) => sim.crossesBridgeRail(px, py, nx, ny),
    damageToFire: (...args) => sim.fireSystem.damageToFire(...args),
    get deaths() { return sim.deaths; },
    get foesSlain() { return sim.foesSlain; },
    set foesSlain(v) { sim.foesSlain = v; },
    get hitstop() { return sim.hitstop; },
    set hitstop(v) { sim.hitstop = v; },
    isCaveEntranceBlocked: (x, y) => sim.isCaveEntranceBlocked(x, y),
    launchFoeShot: (...args) => sim.projectileSystem.launchFoeShot(...args),
    pushDrop: (...args) => sim.pushDrop(...args),
    get projects() { return sim.projects; },
    get zoneCenters() { return sim.zoneCenters; },
    get village() { return sim.village; },
    get villageDressing() { return sim.villageDressing; },
    get villageHome() { return sim.villageSystem.home; },
    get villageStage() { return sim.villageStage; },
    // Heimdall's word names where tonight's raiders come from; otherwise half come from the burned village.
    villageRaidBearing: () => sim.realmSystem.raidBearing() ?? sim.villageSystem.raidBearing(),
    campTalk: who => sim.realmSystem.campTalk(who),
    get lastTrip() { return sim.realmSystem.lastTrip; },
    get realm() { return sim.realmSystem.realm; },
    get hornTonight() { return sim.realmSystem.hornTonight; },
    get rimeResinTonight() { return sim.realmSystem.rimeResinTonight; },
    get grateMult() { return GRATE_DAMAGE_MULT[sim.realmSystem.grateLevel]; },
    duskWord: () => sim.realmSystem.duskWord(),
    dawnGossip: () => sim.realmSystem.dawnGossip(),
    killShot: (...args) => sim.killShot(...args),
    startCutaway: (...args) => sim.startCutaway(...args),
    get meteorShown() { return sim.meteorShown; },
    set meteorShown(v) { sim.meteorShown = v; },
    slowMotion: (...args) => { if (!sim.shared) sim.slow.start(...args); },
    get slowActive() { return sim.slow.active; },
    stepCaveBoss: (...args) => sim.caveMode.stepCaveBoss(...args),
    stepFoeShots: (...args) => sim.projectileSystem.stepFoeShots(...args),
    get taskPool() { return sim.taskPool; },
  }))(this);

  /** The question a group answers before it goes anywhere. */
  readonly trips = new TripSystem(this.ctx);
  private readonly penguinSystem = new PenguinSystem(this.ctx);
  private readonly caveMode = new CaveMode(this.ctx);
  private readonly stageSystem = new StageSystem(this.ctx);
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
  private readonly cutawaySystem = new CutawaySystem(this.makeCutawayCtx());
  private readonly sheetSystem = new SheetSystem(this.makeSheetCtx());
  private readonly settingsSystem = new SettingsSystem(this.makeSettingsCtx());
  private readonly storySystem = new StorySystem(this.makeStoryCtx());
  /** The World Tree's root and its realms (the Bifröst). Read by the renderer and the HUD. */
  readonly realmSystem = new RealmSystem(this.makeRealmCtx());
  private makeRealmCtx(): RealmCtx {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const sim = this;
    // The shared ctx's getters and setters, plus what only a climb needs.
    return Object.assign(Object.create(this.ctx) as RealmCtx, {
      stepRealmHero: () => sim.stepRealmHero(),
      openStoryCard: (card: StoryCard) => sim.openStoryCard(card),
      clearMovementInput: () => sim.clearMovementInput(),
      offerVault: (at: { x: number; y: number; z: number } | null) => sim.caveMode.offerVault(at),
    });
  }
  private makeSettingsCtx(): SettingsCtx {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const sim = this;
    return {
      get W() { return sim.W; },
      get H() { return sim.H; },
      get hud() { return sim.hud; },
      get events() { return sim.events; },
      get showSettings() { return sim.showSettings; }, set showSettings(v) { sim.showSettings = v; },
      get showSheet() { return sim.showSheet; }, set showSheet(v) { sim.showSheet = v; },
      get showMap() { return sim.showMap; }, set showMap(v) { sim.showMap = v; },
      get settingsFocus() { return sim.settingsFocus; }, set settingsFocus(v) { sim.settingsFocus = v; },
      clearMovementInput: () => sim.clearMovementInput(),
      cancel: () => sim.cancel(),
    };
  }
  /** Embedded Expo iOS builds expose JS-side settings, so hide the in-game GFX pill, modal, and tab. */
  get hideGraphicsMenu(): boolean {
    return (globalThis as { nativeHideGraphicsMenu?: boolean }).nativeHideGraphicsMenu === true;
  }
  settingsLayout() { return this.settingsSystem.layout(); }
  toggleSettings(): void {
    if (this.hideGraphicsMenu) return;
    this.settingsSystem.toggle();
  }
  private makeSheetCtx(): SheetCtx {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const sim = this;
    return {
      get W() { return sim.W; },
      get H() { return sim.H; },
      get hud() { return sim.hud; },
      // Half a screen is no wider than a phone.
      get edgeToEdge() { return sim.edgeToEdge || sim.couch?.view === "split"; },
      get joined() { return sim.joined; },
      get controllerConnected() { return sim.controllerConnected; },
      get bumperHints() { return sim.controllerConnected && sim.controllerMode !== "remote"; },
      get hideGraphicsMenu() { return sim.hideGraphicsMenu; },
      get soundSettings() { return sim.soundSettings; },
      get day() { return sim.day; },
      get cave() { return sim.cave; },
      get realm() { return sim.realm; },
      get places() { return placesOf(sim); },
      get nextStep() { return sim.nextStep; },
      get ownedEquipment() { return sim.ownedEquipment; },
      get weapon() { return sim.weapon; },
      get armor() { return sim.armor; },
      get hasForgedWeapon() { return sim.hasForgedWeapon; },
      get newSkill() { return sim.newSkill; },
      get newWeapon() { return sim.newWeapon; },
      get events() { return sim.events; },
      get keys() { return sim.keys; },
      get showSheet() { return sim.showSheet; }, set showSheet(v) { sim.showSheet = v; },
      get showMap() { return sim.showMap; }, set showMap(v) { sim.showMap = v; },
      get sheetTab() { return sim.sheetTab; }, set sheetTab(v) { sim.sheetTab = v; },
      get sheetFresh() { return sim.sheetFresh; }, set sheetFresh(v) { sim.sheetFresh = v; },
      get skillsSeen() { return sim.skillsSeen; }, set skillsSeen(v) { sim.skillsSeen = v; },
      get weaponSeen() { return sim.weaponSeen; }, set weaponSeen(v) { sim.weaponSeen = v; },
      get gearSlot() { return sim.gearSlot; }, set gearSlot(v) { sim.gearSlot = v; },
      get selectedItem() { return sim.selectedItem; }, set selectedItem(v) { sim.selectedItem = v; },
      get placeId() { return sim.placeId; }, set placeId(v) { sim.placeId = v; },
      get settingsFocus() { return sim.settingsFocus; }, set settingsFocus(v) { sim.settingsFocus = v; },
      get caveMapPan() { return sim.caveMapPan; }, set caveMapPan(v) { sim.caveMapPan = v; },
      get caveMapPanX() { return sim.caveMapPanX; }, set caveMapPanX(v) { sim.caveMapPanX = v; },
      get moveTarget() { return sim.moveTarget; }, set moveTarget(v) { sim.moveTarget = v; },
      equipItem: (id) => sim.equipItem(id),
      stepSetting: (row, dir) => sim.settingsSystem.step(row, dir),
      cancel: () => sim.cancel(),
      clearMovementInput: () => sim.clearMovementInput(),
      startCaveMapDrag: (x, y) => { sim.caveMode.caveMapDrag = { x, y, panX: sim.caveMapPanX, pan: sim.caveMapPan, moved: false }; },
      gearWorth: id => isWeapon(id) ? sim.attackDamageFor(id) / sim.attackDelayFor(id) : sim.guardFor(id),
      retreatFromCave: () => sim.retreatFromCave(),
    };
  }
  private makeStoryCtx(): StoryCtx {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const sim = this;
    return {
      get W() { return sim.W; },
      get t() { return sim.t; },
      get day() { return sim.day; },
      get state() { return sim.state; },
      get cave() { return sim.cave; },
      get hero() { return sim.hero; },
      get heroClass() { return sim.heroClass; },
      get fire() { return sim.fire; },
      get rocks() { return sim.rocks; },
      get guardian() { return sim.guardian; },
      get village() { return sim.village; },
      get villageStage() { return sim.villageStage; },
      get caveEntrance() { return sim.caveEntrance; },
      get valhallaRun() { return sim.valhallaRun; },
      get oathDay() { return sim.oathDay; },
      get treesChopped() { return sim.treesChopped; },
      get foesSlain() { return sim.foesSlain; },
      get tradesMade() { return sim.tradesMade; },
      get storyScroll() { return sim.storyScroll; },
      get keys() { return sim.keys; },
      get events() { return sim.events; },
      get storyText() { return sim.storyText; }, set storyText(v) { sim.storyText = v; },
      get storyDuration() { return sim.storyDuration; }, set storyDuration(v) { sim.storyDuration = v; },
      get storyTimer() { return sim.storyTimer; }, set storyTimer(v) { sim.storyTimer = v; },
      get storyCard() { return sim.storyCard; }, set storyCard(v) { sim.storyCard = v; },
      get storyScrollHit() { return sim.storyScrollHit; }, set storyScrollHit(v) { sim.storyScrollHit = v; },
      get storyCardAt() { return sim.storyCardAt; }, set storyCardAt(v) { sim.storyCardAt = v; },
      get storyLinesRead() { return sim.storyLinesRead; }, set storyLinesRead(v) { sim.storyLinesRead = v; },
      get bannerTimer() { return sim.bannerTimer; }, set bannerTimer(v) { sim.bannerTimer = v; },
      get valhallaReached() { return sim.valhallaReached; }, set valhallaReached(v) { sim.valhallaReached = v; },
      get valhallaAfterCard() { return sim.valhallaAfterCard; }, set valhallaAfterCard(v) { sim.valhallaAfterCard = v; },
      get oathsAfterCard() { return sim.oathsAfterCard; }, set oathsAfterCard(v) { sim.oathsAfterCard = v; },
      get moveTarget() { return sim.moveTarget; }, set moveTarget(v) { sim.moveTarget = v; },
      guardianName: () => sim.caveMode.guardianName(),
      surfaceZ: (x, y) => sim.surfaceZ(x, y),
      startCutaway: (kind, x, y, z, details) => sim.startCutaway(kind, x, y, z, details),
      offerOaths: () => sim.offerOaths(),
      cancel: () => sim.cancel(),
    };
  }
  private makeCutawayCtx(): CutawayCtx {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const sim = this;
    return {
      get calm() { return sim.calm; },
      get state() { return sim.state; },
      get storyCard() { return sim.storyCard; },
      get oathChoices() { return sim.oathChoices; },
      get npcUnlock() { return sim.npcUnlock; },
      get rand() { return sim.rand; },
      get events() { return sim.events; },
      get shake() { return sim.shake; },
      set shake(v: number) { sim.shake = v; },
      get flash() { return sim.flash; },
      set flash(v: number) { sim.flash = v; },
      addScorch: (x, y, r, life) => sim.addScorch(x, y, r, life),
      burst: (x, y, z, color, count) => sim.particleSystem.spawnBurst(x, y, z, color, count),
      dust: (x, y, z, color, count, scale) => sim.particleSystem.spawnDust(x, y, z, color, count, scale),
      openStoryCard: (card) => sim.openStoryCard(card),
      stepStoryScroll: () => sim.storyScroll.step(true),
    };
  }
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
  /** At critical fuel, leave the first log for the fire. Keep the prompt and input in sync. */
  get promptWindbreak(): boolean {
    return this.canBuildWindbreak && !(this.fire.lowFuel && this.canFeedFire);
  }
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
  get chestTaken() { return this.caveMode.chestTaken; }
  get pendingRelic() { return this.caveMode.pendingRelic; }
  get caveSeen() { return this.caveMode.caveSeen; }
  set caveSeen(v) { this.caveMode.caveSeen = v; }
  get caveGlimpsed() { return this.caveMode.caveGlimpsed; }
  set caveGlimpsed(v) { this.caveMode.caveGlimpsed = v; }
  get caveMapPan() { return this.caveMode.caveMapPan; }
  set caveMapPan(v) { this.caveMode.caveMapPan = v; }
  get caveMapPanX() { return this.caveMode.caveMapPanX; }
  set caveMapPanX(v) { this.caveMode.caveMapPanX = v; }
  isCaveGateOpen(gate: NonNullable<LittleFireSim["cave"]>["gates"][number]): boolean { return this.caveMode.isCaveGateOpen(gate); }
  get canDrainCaveLake() { return this.caveMode.canDrainCaveLake; }
  get nearbyCrackedWall() { return this.caveMode.nearbyCrackedWall; }
  get nearbyGateLever() { return this.caveMode.nearbyGateLever; }
  get nearbyBarredGate() { return this.caveMode.nearbyBarredGate; }
  get nearbyKeyLockedGate() { return this.caveMode.nearbyKeyLockedGate; }
  get nearbyCaveDrop() { return this.caveMode.nearbyCaveDrop; }
  /** The cavern's rooms this visit has been in, and those it has won. */
  get caveRooms(): { been: ReadonlySet<number>; won: ReadonlySet<number> } {
    return { been: this.caveMode.visitedRegions, won: this.caveMode.clearedRegions };
  }

  hasCaveKey(keyId: string): boolean { return this.caveMode.collectedKeys.has(keyId); }
  discoverCave(...args: Parameters<CaveMode["discoverCave"]>) { return this.caveMode.discoverCave(...args); }
  get hasAttemptedCave() { return this.caveMode.hasAttemptedCave; }
  get canEnterCave() { return !this.heroDown && this.caveMode.canEnterCave; }
  /** A trip inside the World Tree in progress (its dream camp and the Bifröst), or null. */
  get realm() { return this.realmSystem.realm; }
  /** The hero stands at the World Tree's open root by day; `canClimb` when today's expedition is still free. */
  get nearRoot() { return this.realmSystem.nearRoot; }
  get canClimb() { return !this.heroDown && this.realmSystem.canClimb; }
  climbWorldTree(): boolean {
    if (!this.canClimb) return false;
    return this.trips.together({ what: "CLIMB THE WORLD TREE", cost: "THE DREAM CAMP IS FREE" }, () => this.canClimb, () => {
      this.gather();
      return this.realmSystem.climb();
    });
  }
  /** Everyone comes to the door the hero being worked on stands at. */
  private gather(): void {
    const { x, y } = this.hero;
    if (this.shared) this.placeHeroes({ x, y, vx: 0, vy: 0, dashTimer: 0, knockdownTimer: 0, knockVx: 0, knockVy: 0 });
  }
  /** In Act IV, a pale bone altar beside the deepest cavern chamber's chest opens the way down to Helheim. */
  get helheimAltarSpot(): { x: number; y: number; z: number } | null {
    const cave = this.cave;
    if (!cave || this.day < HELHEIM_DAY || cave.index !== cave.regions.length - 1 || !this.fire.lit || this.fire.fuel < HEARTH_KEEP + EMBER_STEP) return null;
    const cx = cave.chest.x, cy = cave.chest.y;
    for (const [ox, oy] of [[24, -8], [-24, -8], [0, -24], [18, -18]] as const) {
      const ax = cx + ox, ay = cy + oy;
      if (this.canWalkTo(ax, ay, true)) return { x: ax, y: ay, z: this.surfaceZ(ax, ay) };
    }
    return { x: cx + 22, y: cy - 10, z: this.surfaceZ(cx, cy) };
  }
  get canEnterHelheimFromCave(): boolean {
    const spot = this.helheimAltarSpot;
    if (!spot || this.caveRewardOpen || this.caveExitConfirm || this.state !== "play") return false;
    const reach = Math.hypot(this.hero.x - spot.x, this.hero.y - spot.y);
    const { chest } = this.cave!;
    // Beside the spent chest, whichever stands nearer: the way down or the way home.
    return reach <= 28 && !(this.caveMode.atChest && Math.hypot(this.hero.x - chest.x, this.hero.y - chest.y) < reach);
  }
  /** At the spent chest, with the way down to Helheim left alone: climb home. */
  get canClimbOut(): boolean {
    return this.state === "play" && !this.caveExitConfirm && this.caveMode.chestTaken && this.caveMode.atChest && !this.canEnterHelheimFromCave;
  }
  /** Take the way out the hero stands at in the last chamber. */
  private takeLastWay(): boolean {
    if (this.canEnterHelheimFromCave) return this.enterHelheimFromCave();
    if (!this.canClimbOut) return false;
    return this.trips.together({ what: "CLIMB OUT", cost: "THE CAVERN SEALS UNTIL DAWN" }, () => this.canClimbOut, () => {
      this.leaveCave();
      return true;
    });
  }
  /** The way down was announced this trip. */
  private helheimTold = false;
  private tellHelheim(): void {
    if (!this.helheimAltarSpot) { this.helheimTold = false; return; }
    if (this.helheimTold || this.bannerTimer > 0 || this.caveRewardOpen) return;
    this.helheimTold = true;
    this.events.push("sting-valhalla");
    this.banner("A WAY DOWN TO HELHEIM · BESIDE THE CHEST", "#c9b8ff");
  }
  enterHelheimFromCave(): boolean {
    if (!this.canEnterHelheimFromCave) return false;
    const plan = { what: "GO DOWN TO HELHEIM", cost: `TAKES ${this.realmSystem.helheimToll} FROM THE FIRE` };
    return this.trips.together(plan, () => this.canEnterHelheimFromCave, () => {
      this.leaveCave();
      return this.realmSystem.enterHelheim();
    });
  }
  /** Layout rects for the 3-choice bargain modal at Hel's Hall. */
  helBargainRects(): { x: number; y: number; w: number; h: number }[] {
    const hud = hudFrame(this.hud, this.W, this.H);
    const w = Math.min(200, Math.max(132, hud.content.rx - hud.content.lx - 16));
    const x = Math.round(hud.content.cx - w / 2);
    const y0 = Math.min(hud.bottom.y - 94, Math.round(this.H * 0.61));
    return [0, 1, 2].map(i => ({ x, y: y0 + i * 28, w, h: 24 }));
  }
  /** Act III's cavern guardian, once woken (owned by `systems/cave.ts`). */
  get guardian() { return this.caveMode.guardian; }
  enterCave(): boolean {
    if (!this.canEnterCave) return false;
    return this.trips.together({ what: "ENTER THE CAVERN", cost: "USES TODAY'S TRIP" }, () => this.canEnterCave, () => {
      this.gather();
      return this.caveMode.enterCave();
    });
  }
  /** The tile ground underfoot: the cavern's, or a realm's that is built of tiles. */
  get stage(): TileStage | null { return this.cave ?? this.realm?.stage ?? null; }
  get caveRoom() { return this.caveMode.caveRoom; }
  private startCaveEncounter(...args: Parameters<CaveMode["startCaveEncounter"]>) { return this.caveMode.startCaveEncounter(...args); }
  caveRewardRects(...args: Parameters<CaveMode["caveRewardRects"]>) { return this.caveMode.caveRewardRects(...args); }
  get cavePathOpen(): CaveMode["cavePathOpen"] { return this.caveMode.cavePathOpen; }
  get caveChestOpen() { return this.caveMode.caveChestOpen; }
  private get caveRewardOpen(): boolean { return this.caveMode.caveRewardOpen; }
  get caveGearOpen() { return this.caveMode.caveGearOpen; }
  get caveGearOffer() { return this.caveMode.gearChoices; }
  get caveGearZone() { return this.caveMode.gearZone; }
  get caveGearChest() { return this.cave ? this.caveMode.gearCache : null; }
  /** Fixtures and the bench: allow another cavern visit today. */
  allowCaveVisit(): void { this.caveMode.caveAttempted = false; }
  chooseCaveReward(...args: Parameters<CaveMode["chooseCaveReward"]>) { return this.caveMode.chooseCaveReward(...args); }
  leaveCave(...args: Parameters<CaveMode["leaveCave"]>) {
    this.caveExitConfirm = false;
    this.caveExitFocus = "stay";
    this.hero.dashTimer = 0;
    this.hero.dashVx = 0;
    this.hero.dashVy = 0;
    return this.caveMode.leaveCave(...args);
  }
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
  /** Debug: the stage's routes as they stand (see StageSystem.debugRoutes); null off tile ground. */
  debugRoutes() { return this.stageSystem.debugRoutes(); }
  /** Debug: sounds played lately, for the sound-cue overlay. */
  audioStats?: string[];
  get cueStats() { return this.soundSystem.cueStats; }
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
  get music() { return this.soundSystem.music; }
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
    this.clearMovementInput();
    this.tradeFocus = this.nomadTradeReady(nomad) ? "primary" : "secondary";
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
  /** Whether whoever plays on this device is near enough to be the one spoken to. Alone, everyone is. */
  hears(at: { x: number; y: number }): boolean {
    const { body } = this.local;
    return !this.shared || Math.hypot(body.x - at.x, body.y - at.y) < TALK_RANGE;
  }
  /** A group's world runs on behind a camp's panel or card, so walking off closes them. */
  private leaveTalk(): void {
    if (this.npcTrade && !this.hears(this.npcTrade)) this.npcTrade = null;
    if (this.npcUnlock && !this.hears(this.npcUnlock.npc)) this.npcUnlock = null;
    if (this.nomadTrade && !this.hears(this.nomadTrade)) this.nomadTrade = null;
  }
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
    this.clearMovementInput();
    const { upgrade, topup } = this.npcTradeOptions(npc);
    this.tradeFocus = upgrade.enabled ? "primary" : topup.enabled ? "secondary" : "close";
    this.wandererSystem.openNpcTrade(npc);
  }
  private setNpcSay(...args: Parameters<WandererSystem["setNpcSay"]>) { return this.wandererSystem.setNpcSay(...args); }
  tradeWithNpc(...args: Parameters<WandererSystem["tradeWithNpc"]>) {
    const ok = this.wandererSystem.tradeWithNpc(...args);
    if (ok && this.npcTrade) {
      const { upgrade, topup } = this.npcTradeOptions(this.npcTrade);
      this.tradeFocus = topup.enabled ? "secondary" : upgrade.enabled ? "primary" : "close";
    }
    return ok;
  }
  get hearthWard() { return this.fireSystem.hearthWard; }
  get heroFireDist() { return this.fireSystem.heroFireDist; }
  // A realm's rooms stand at the valley's own coordinates, so its fire and ground are out of reach up there.
  get canFeedFire() { return !this.realm && this.fireSystem.canFeedFire; }
  get canPlaceTorch() { return !this.realm && this.fireSystem.canPlaceTorch; }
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
    this.eachStanding(() => this.shockHero(tr));
  }

  /** Lightning at `tr` hurts a hero standing too close. */
  private shockHero(tr: TreeNode): void {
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
      const recovery = this.armor === "rimeweave" && this.legendaryOutfit ? 1.75 : 1;
      this.chill = Math.max(0, this.chill - recovery / 90);
      return;
    }
    const insulation = this.armor === "rimeweave" ? 0.55 : 1;
    this.chill = Math.min(1, this.chill + insulation / (this.weather === "blizzard" ? 480 : 720));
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

  /** Finding friends: the title's fire is lit, with the dark all round it. */
  get gathering(): boolean { return this.state === "title" && !!this.felag?.open; }

  /** Ambient daylight factor: 1 at noon, 0.55 at dusk, 0.14 at deep night. */
  get daylight(): number {
    if (this.gathering) return 0.04;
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
    if (this.state === "title") return this.valhallaReached && this.valhallaMode;
    return this.valhallaRun || inValhalla(this.day);
  }

  /** The score multiplier from Valhalla's oaths. */
  get scoreMult(): number { return oathMultiplier(this.oaths); }

  hasOath(id: OathId): boolean { return this.oaths.includes(id); }


  /** The carried relics' numbers, combined. */
  get relicStats(): RelicStats { return relicStats(this.relics); }

  /** The level a relic is carried at, or 0. */
  relicLevel(id: RelicId): 0 | RelicLevel { return relicLevel(this.relics, id); }

  private addScore(pts: number): void {
    this.score += Math.round(pts * this.scoreMult);
    if (this.score > this.best) this.best = this.score;
  }

  /** Shows a line of the run's story on its own row, under the banner. */
  tellStory(text: string): void { this.storySystem.tellStory(text); }

  /**
   * A tough foe has fallen at (x, y, z): time slows to `KILL_SHOT_FLOOR` and
   * eases back over `ticks`, and the camera pushes in on the spot. None under
   * Reduce Motion, and none within `KILL_SHOT_COOLDOWN` of the last.
   */
  killShot(x: number, y: number, z: number, ticks: number): boolean {
    if (this.shared || this.calm || ticks <= 0 || this.t - this.killShotAt < KILL_SHOT_COOLDOWN) return false;
    this.killShotAt = this.t;
    this.slow.start(ticks, KILL_SHOT_FLOOR, 0.35, { x, y, z });
    return true;
  }

  /** Fly the camera to (x, y, z) and back, holding the world. */
  startCutaway(kind: Cutaway["kind"], x: number, y: number, z: number, details?: Pick<Cutaway, "card" | "foeId">): boolean {
    // It would hold the world for everyone; a group gets the card or banner alone, as under Reduce Motion.
    return !this.shared && this.cutawaySystem.start(kind, x, y, z, details);
  }
  get cutawayBlend(): number { return this.cutawaySystem.blend; }
  /** Who waits at the end of today's cavern: its family (Ash, Rime, Hollow), colour, and whether it is the guardian. */
  get caveBossAhead() { return this.caveMode.caveBossAhead; }
  /** The fleeing guardian, while its escape plays: the cave camera follows it (`passes/cave/cave.ts`). */
  get guardianEscape() { return this.caveMode.guardianEscape; }
  meteorFall(): { x: number; y: number; z: number; u: number } | null { return this.cutawaySystem.meteorFall(); }
  /** How far the World Tree's root has risen from the ground, 0..1. */
  get treeRisen(): number { return this.realmSystem.revealing ? 0 : this.cutawaySystem.treeRisen; }
  skipCutaway(): void { this.cutawaySystem.skip(); }

  get nearbyRunestone(): RockProp | null { return this.storySystem.nearbyRunestone; }
  get runestoneUnread(): boolean { return this.storySystem.runestoneUnread; }
  readRunestone(fromTap = false): boolean { return this.storySystem.readRunestone(fromTap); }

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
    const leverGate = this.nearbyGateLever;
    if (leverGate?.lever && aimX === undefined && aimY === undefined) {
      this.caveMode.pullGateLever(leverGate);
      return true;
    }
    const dropLedge = this.nearbyCaveDrop;
    if (dropLedge && aimX === undefined && aimY === undefined) {
      this.caveMode.performCaveDrop(dropLedge);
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
    const pot = this.stage?.world.pots.find(pot => !pot.broken &&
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
    this.soundSystem.exert();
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
    if (this.heroClass === "melee" && this.hasSkill("throwing-axe") && !this.projectiles.some(p => p.axe && (p.by ?? this.local.id) === this.me.id)) {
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
      this.performKeeperAttack({ aimEnemy, nearEnemy, pot, aimX, aimY, tx, ty, ux, uy, range, scaledDamage, forged, cooldown: this.weaponCooldownBonus });
      return true;
    }

    if (this.heroClass === "melee") {
      this.performMeleeAttack({ ux, uy, range, scaledDamage, weapon, nearTree });
      return true;
    }

    this.performRangedAttack({ ux, uy, dist, range, scaledDamage, forged, weapon, spec, aimEnemy });
    return true;
  }

  private performMeleeAttack(a: {
    ux: number; uy: number; range: number; scaledDamage: number;
    weapon: (typeof WEAPONS)[HeroClass][WeaponId];
    nearTree: { tr: TreeNode; d: number } | undefined;
  }): void {
    this.hero.attackCd += this.weaponCooldownBonus;
    const cleaveR = a.range + 4;
    const bash = this.hasSkill("shield-bash");
    let hitAny = false;
    const hooking = this.weapon === "cave", maul = this.weapon === "deep";
    const arc = hooking ? 0.55 : maul ? 0.3 : a.weapon.cleave ? -0.45 : -0.15;
    const targets = hooking ? [...this.enemies].sort((l, r) =>
      Math.hypot(l.x - this.hero.x, l.y - this.hero.y) - Math.hypot(r.x - this.hero.x, r.y - this.hero.y)) : this.enemies;
    for (const e of targets) {
      if (e.hp <= 0 || foeIgnored(e) || outOfBladeReach(e)) continue;
      const ex = e.x - this.hero.x, ey = e.y - this.hero.y;
      const ed = Math.hypot(ex, ey);
      if (ed <= cleaveR) {
        // Wide forward cleave arc (~195°) plus point-blank ring so enemies right on top always connect
        const dot = ed > 0.01 ? (ex * a.ux + ey * a.uy) / ed : 1;
        if ((ed <= 18 || dot >= arc) && this.hasClearAttackLine(e.x, e.y)) {
          const push = maul ? (this.legendaryWeapon ? 3.1 : 2.4) : hooking && !e.isBoss && !e.caveBoss && !e.nest
            && !FOES[e.kind].flies && FOE_MASS[e.kind] <= 1.5 ? (ed > 18 ? -2.4 : 0) : 1;
          this.damageEnemy(e, a.scaledDamage, push * ex / (ed || 1), push * ey / (ed || 1), true, false);
          if (!hitAny && this.legendaryWeapon && !maul && (!hooking || push < 0)) this.gearBurst(e, a.scaledDamage);
          if (bash && e.hp > 0) this.shieldBash(e);
          hitAny = true;
          if (hooking) break;
        }
      }
    }
    for (const pot of this.stage?.world.pots ?? []) {
      if (pot.broken) continue;
      const px = pot.x - this.hero.x, py = pot.y - this.hero.y;
      const distance = Math.hypot(px, py);
      if (distance <= cleaveR && (distance <= 18 || px * a.ux + py * a.uy > -distance * 0.15) &&
        this.hasClearAttackLine(pot.x, pot.y)) {
        this.caveMode.breakCavePot(pot);
      }
    }
    if (!hitAny && a.nearTree && a.nearTree.d <= cleaveR + 8) {
      this.hero.forgedSwing = false;
      this.woodlandSystem.chopTree(a.nearTree.tr);
    }
    this.particleSystem.spawnBurst(this.hero.x + a.ux * 20, this.hero.y + a.uy * 20, this.hero.z + 10, "#ff9e44", 7);
  }

  private performRangedAttack(a: {
    ux: number; uy: number; dist: number; range: number; scaledDamage: number; forged: boolean;
    weapon: (typeof WEAPONS)[HeroClass][WeaponId];
    spec: (typeof HERO_SPECS)[HeroClass];
    aimEnemy: Enemy | null;
  }): void {
    this.hero.attackCd += this.weaponCooldownBonus;
    // Mystic bolts are quickened to land reliably on swooping bats and lunging stalkers.
    const speed = this.heroClass === "range" ? 6.2 : this.heroClass === "magic" ? 5.4 : 4.8;
    const startZ = this.hero.z + 11;
    const targetZ = a.aimEnemy ? a.aimEnemy.z + (FOES[a.aimEnemy.kind].flies ? 5 : 8) : startZ;
    const travelTicks = Math.max(4, a.dist / speed);
    const vz = a.aimEnemy ? clamp((targetZ - startZ) / travelTicks, -2.2, 2.2) : 0;
    const startX = this.hero.x + a.ux * 10, startY = this.hero.y + a.uy * 10;
    if (!this.hasClearAttackLine(startX, startY)) return;
    const ranger = this.heroClass === "range";
    const rope = ranger && this.hasSkill("rope-arrows") && ++this.skillShots % ROPE_EVERY === 0;
    const volley = ranger && this.weapon === "cave" ? new Set<number>() : undefined;
    for (const angle of volley ? [0.22, -0.22, 0] : [0]) {
      const vx = (a.ux * Math.cos(angle) - a.uy * Math.sin(angle)) * speed;
      const vy = (a.uy * Math.cos(angle) + a.ux * Math.sin(angle)) * speed;
      this.projectiles.push({
        id: this.nextId++,
        cls: this.heroClass,
        by: this.isLocal ? undefined : this.me.id,
        x: startX, y: startY, z: startZ,
        vx, vy, vz,
        volleyHits: volley,
        longshot: ranger && this.weapon === "deep",
        originX: this.hero.x, originY: this.hero.y,
        chill: !ranger && this.weapon === "cave",
        bank: !ranger && this.weapon === "deep",
        bankBurst: !ranger && this.weapon === "deep" && this.legendaryWeapon,
        legendary: this.legendaryWeapon && angle === 0 && (ranger || this.weapon !== "deep"),
        damage: a.scaledDamage,
        splash: this.heroClass === "magic" ? 34 + this.upgrades.power * 5 + (a.weapon.splash ?? 0)
          : ranger && this.hasSkill("explosive-tips") ? EXPLOSIVE_SPLASH * BLAST_SPLASH[this.relicLevel("blast-powder")] : 0,
        forged: a.forged,
        pierce: a.weapon.pierce,
        burn: ranger && this.hasSkill("fire-arrows") ? true : undefined,
        rope: (rope && angle === 0) || undefined,
        life: Math.ceil(a.range / speed) + 8,
        color: a.weapon.color ?? a.spec.accent,
      });
    }
    if (this.heroClass === "magic") {
      this.particleSystem.spawnBurst(this.hero.x + a.ux * 12, this.hero.y + a.uy * 12, this.hero.z + 10, a.forged ? "#ffad58" : "#2ee6c8", 12);
    }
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
    h.attackCd += this.weaponCooldownBonus;
    const startZ = h.z + 11;
    const vz = clamp((e.z + (FOES[e.kind].flies ? 5 : 8) - startZ) / Math.max(4, dist / AXE_SPEED), -2.2, 2.2);
    this.projectiles.push({
      id: this.nextId++, cls: "melee", by: this.isLocal ? undefined : this.me.id,
      x: h.x + ux * 8, y: h.y + uy * 8, z: startZ, vx: ux * AXE_SPEED, vy: uy * AXE_SPEED, vz,
      damage: Math.round(this.heroAttackDamage * AXE_DAMAGE * RUNE_AXE[this.relicLevel("rune-axe")]), splash: 0,
      life: Math.ceil(AXE_RANGE / AXE_SPEED) + 6, color: "#d8dde6", axe: true, legendary: this.legendaryWeapon,
    });
    this.events.push("fire-blade");
  }

  /** Shield bash: a Warden's blow breaks a foe's wind-up, and it reels. */
  /** Hearth Keeper sky-bolt attack: primary smite, forged twin bolt, Tempest Nova, cave pot smite, or ground spark. */
  private performKeeperAttack(a: {
    aimEnemy: Enemy | null;
    nearEnemy: { e: Enemy; d: number } | undefined;
    pot: { x: number; y: number; broken: boolean } | undefined;
    aimX: number | undefined; aimY: number | undefined;
    tx: number; ty: number; ux: number; uy: number;
    range: number; scaledDamage: number; forged: boolean; cooldown: number;
  }): void {
    this.hero.attackCd += a.cooldown;
    const aimed = a.aimEnemy && Math.hypot(a.aimEnemy.x - this.hero.x, a.aimEnemy.y - this.hero.y) <= a.range ? a.aimEnemy : null;
    const target = aimed ?? (a.nearEnemy && a.nearEnemy.d <= a.range && this.hasClearAttackLine(a.nearEnemy.e.x, a.nearEnemy.e.y) ? a.nearEnemy.e : null);
    const hit = new Set<number>();
    const extraChains = STORMCALLER_JUMPS[this.relicLevel("stormcaller-coil")];
    const chains = (this.hasSkill("skyfire") ? 2 : 0) + extraChains;
    if (target) {
      if (this.weapon === "cave") {
        const z = this.surfaceZ(target.x, target.y, target.z - (altitudeOf(target) ?? 0));
        this.chargeGround(target.x, target.y, z, a.scaledDamage, hit);
      }
      this.smiteWithSkyBolt(target, a.scaledDamage, chains, hit);
      if (this.legendaryWeapon && this.weapon !== "cave" && this.weapon !== "deep") this.gearBurst(target, a.scaledDamage);
      if (this.beaconLit && target.hp > 0) this.smiteWithSkyBolt(target, Math.round(a.scaledDamage * (this.legendaryWeapon ? 0.64 : 0.43)), 0, hit);
      if (a.forged) {
        // Sunbreaker: twin sky bolt + wider solar shockwave ring
        const second = this.enemies
          .filter(e => e.hp > 0 && !hit.has(e.id) && !foeIgnored(e)
            && Math.hypot(e.x - this.hero.x, e.y - this.hero.y) <= a.range + 24
            && this.hasClearAttackLine(e.x, e.y))
          .sort((x, y) => Math.hypot(x.x - target.x, x.y - target.y) - Math.hypot(y.x - target.x, y.y - target.y))[0];
        if (second) this.smiteWithSkyBolt(second, Math.round(a.scaledDamage * 0.85), Math.max(1, chains - 1), hit);
        this.shockwaves.push({ x: target.x, y: target.y, z: target.z + 4, r: 8, maxR: 48, life: 16, maxLife: 16, color: "#ffe066" });
      }
      if (this.hasSkill("tempest-nova") && ++this.skillShots % 4 === 0) {
        this.shockwaves.push({ x: this.hero.x, y: this.hero.y, z: this.hero.z + 6, r: 10, maxR: 68, life: 18, maxLife: 18, color: "#fff2a0" });
        for (const e of this.enemies) {
          if (e.hp <= 0 || foeIgnored(e) || !this.hasClearAttackLine(e.x, e.y)) continue;
          const dx = e.x - this.hero.x, dy = e.y - this.hero.y, d = Math.hypot(dx, dy);
          if (d <= 68) this.damageEnemy(e, Math.round(a.scaledDamage * 0.65), dx / (d || 1), dy / (d || 1), true, false);
        }
        for (let k = 0; k < 3; k++) {
          const liveExtra = this.enemies.filter(e => e.hp > 0 && !foeIgnored(e)
            && Math.hypot(e.x - this.hero.x, e.y - this.hero.y) <= 210
            && this.hasClearAttackLine(e.x, e.y));
          if (liveExtra.length === 0) break;
          const pick = liveExtra[(k + this.t) % liveExtra.length];
          this.smiteWithSkyBolt(pick, Math.round(a.scaledDamage * 0.8), 1, new Set<number>());
        }
        this.pops.push({ text: "TEMPEST NOVA!", color: "#ffe066", x: this.hero.x, y: this.hero.y, z: this.hero.z + 24, life: 45 });
      }
      return;
    }
    const hitPot = (a.aimX !== undefined && a.aimY !== undefined
      ? this.stage?.world.pots.find(p => !p.broken && Math.hypot(p.x - a.tx, p.y - a.ty) < 12
          && Math.hypot(p.x - this.hero.x, p.y - this.hero.y) <= a.range
          && this.hasClearAttackLine(p.x, p.y))
      : a.pot) ?? null;
    if (hitPot) {
      const pz = this.surfaceZ(hitPot.x, hitPot.y);
      this.skyBolts.push({ x0: hitPot.x, y0: hitPot.y, z0: pz + 52, x1: hitPot.x, y1: hitPot.y, z1: pz + 4, life: 12, maxLife: 12, color: "#ffe066", seed: this.nextId++ });
      this.caveMode.breakCavePot(hitPot as TileStage["world"]["pots"][number]);
    } else {
      // Strike the ground ahead with a golden spark even when swinging into open air.
      const sx = this.hero.x + a.ux * 42, sy = this.hero.y + a.uy * 42, sz = this.surfaceZ(sx, sy, this.hero.z);
      this.skyBolts.push({ x0: sx, y0: sy, z0: sz + 88, x1: sx, y1: sy, z1: sz + 4, life: 12, maxLife: 12, color: "#ffe066", seed: this.nextId++ });
      this.particleSystem.spawnBurst(sx, sy, sz + 6, "#ffe066", 8);
      if (this.weapon === "cave" && this.hasClearAttackLine(sx, sy)) this.chargeGround(sx, sy, sz, a.scaledDamage, hit);
    }
  }

  private chargeGround(x: number, y: number, z: number, damage: number, hit: Set<number>): void {
    const life = this.legendaryWeapon ? 144 : 90;
    this.chargedPatches.push({ x, y, z, damage: Math.max(1, Math.round(damage * 0.55)), life, hit });
    this.shockwaves.push({ x, y, z: z + 2, r: 32, maxR: 32, life, maxLife: life, color: "#79e6e1" });
  }

  private stepProjectiles(): void {
    this.projectileSystem.stepProjectiles();
    for (let i = this.chargedPatches.length - 1; i >= 0; i--) {
      const patch = this.chargedPatches[i];
      if (--patch.life <= 0) {
        this.chargedPatches.splice(i, 1);
        continue;
      }
      for (const e of this.enemies) {
        if (e.hp <= 0 || foeIgnored(e) || patch.hit.has(e.id) || Math.abs(e.z - patch.z) > 9
          || Math.hypot(e.x - patch.x, e.y - patch.y) > 32
          || !this.stageSystem.lineIsClear(patch.x, patch.y, e.x, e.y)) continue;
        patch.hit.add(e.id);
        this.smiteWithSkyBolt(e, patch.damage, 0, patch.hit);
      }
    }
  }

  private gearBurst(target: Enemy, damage: number, excluded?: ReadonlySet<number>): void {
    this.shockwaves.push({ x: target.x, y: target.y, z: target.z + 4, r: 5, maxR: 30, life: 14, maxLife: 14, color: "#ffbe62" });
    for (const e of this.enemies) {
      if (e === target || e.hp <= 0 || foeIgnored(e) || excluded?.has(e.id) || Math.abs(e.z - target.z) > 16
        || Math.hypot(e.x - target.x, e.y - target.y) > 30
        || !this.stageSystem.lineIsClear(target.x, target.y, e.x, e.y)) continue;
      this.damageEnemy(e, Math.max(1, Math.round(damage * 0.29)), 0, 0);
    }
  }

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
          && this.stageSystem.lineIsClear(prev.x, prev.y, e.x, e.y))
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
    this.wakeTouch = !!this.attract?.wake();
    if (this.wakeTouch) return;
    if (this.felag?.down(x, y)) return;
    if (this.showSettings) {
      this.settingsSystem.onDown(x, y);
      return;
    }
    if (this.state === "title") { this.onTitleDown(x, y); return; }
    if (this.state === "over") {
      // Bottom-docked retry: only the button (generous padding) advances to
      // character selection, so taps admiring the death shot don't skip it.
      const rb = this.retryButtonRect();
      if (x >= rb.x - 8 && x <= rb.x + rb.w + 8 && y >= rb.y - 8 && y <= rb.y + rb.h + 8) {
        this.leaveCave();
        this.state = "title";
        this.titleFocus = "class";
        this.events.push("select");
      }
      return;
    }
    if (this.cutaway && !this.storyCard) { this.skipCutaway(); return; }
    if (this.storyCard) {
      // A finger on a story that scrolls grabs it; lifting without a drag still closes the card.
      const hit = this.storyScrollHit;
      if (hit && this.storyScroll.scrollable && inRect(hit, x, y)) this.storyScroll.grab(y);
      else this.dismissStoryCard();
      return;
    }
    if (this.oathChoices) { this.onOathDown(x, y); return; }
    if (this.trips.ask) {
      const { panel, yes, no } = tripAskLayout(this.hud, this.W, this.H);
      if (inRect(yes, x, y)) this.trips.answer(true);
      else if (inRect(no, x, y)) this.trips.answer(false);
      if (inRect(panel, x, y)) return;
    }
    if (this.showSheet) {
      // The HUD's MAP button still turns the menu to the map, where the menu leaves it in sight.
      const { full, panel } = this.sheetLayout(), covered = full || inRect(panel, x, y);
      if (!covered && !this.cave && !this.realm && inRect(this.mapButtonRect(), x, y)) this.cycleMap();
      else this.onSheetDown(x, y);
      return;
    }
    if (this.cave) { this.onCaveDown(x, y); return; }
    if (this.realm) { this.onRealmDown(x, y); return; }
    if (this.npcUnlock) { this.dismissNpcUnlock(); return; }
    if (this.cozyMode) { this.exitCozyMode(); return; }
    if (this.nomadTrade || this.npcTrade) { this.onTradeDown(x, y); return; }

    if (inRect(this.sheetButtonRect(), x, y)) { this.toggleSheet(); return; }
    if (inRect(this.mapButtonRect(), x, y)) { this.cycleMap(); return; }
    if (this.controllerMode !== "remote" && inRect(this.dashButtonRect(), x, y)) { this.dashHero(); return; }
    if (this.showMap) {
      const layout = this.sheetLayout();
      if (inRect(layout.close, x, y) || !inRect(layout.panel, x, y)) {
        this.showMap = false;
        this.events.push("panel");
      }
      return;
    }

    // Debug: phase label freezes, cycle bar jumps phase while frozen
    const pr = this.phaseRect();
    if (!this.shared && x >= pr.x && x <= pr.x + pr.w && y >= pr.y && y <= pr.y + pr.h) {
      this.frozen = !this.frozen;
      this.events.push("panel");
      return;
    }
    const cb = this.cycleBarRect();
    if (this.frozen && x >= cb.x && x <= cb.x + cb.w && y >= cb.y - 2 && y <= cb.y + cb.h + 2) {
      this.cyclePhase();
      return;
    }

    if (this.canEnterCave && inRect(this.feedButtonRect(), x, y)) { this.enterCave(); return; }
    if (this.canClimb && inRect(this.feedButtonRect(), x, y)) { this.climbWorldTree(); return; }
    if (this.hasNearbyInteract()) {
      const fb = this.feedButtonRect();
      if (x >= fb.x - 6 && x <= fb.x + fb.w + 6 && y >= fb.y - 6 && y <= fb.y + fb.h + 6) {
        this.triggerNearbyInteract();
        return;
      }
    }
    if (this.isActionButtonHit(x, y)) { this.performAction(); return; }

    // A tap on the runestone itself reads the story, from wherever the hero stands.
    const rs = this.runestoneHit;
    if (rs && Math.hypot(x - rs.x, y - rs.y) <= rs.r && this.readRunestone(true)) return;

    this.grab(x, y);
  }

  /** A finger on the world: a tap, the start of a drag, or a swipe, told apart as it moves and lifts. */
  private grab(x: number, y: number): void {
    this.dragOrigin = { x, y };
    this.dragCurrent = { x, y };
    this.dragMoved = false;
    this.dragAt = this.t;
  }

  /** Dash the way a quick swipe went, now the finger is up. */
  private flick(): void {
    const from = this.dragOrigin, to = this.dragCurrent;
    if (!from || !to || this.dismissingTrade || this.t - this.dragAt > FLICK_TICKS) return;
    const dx = to.x - from.x, dy = from.y - to.y;
    if (Math.hypot(dx, dy) >= FLICK_REACH) this.dashHero(dx, dy);
  }

  private onTitleDown(x: number, y: number): void {
    if (!this.hideGraphicsMenu && inRect(this.settingsButtonRect(), x, y)) {
      this.toggleSettings();
      return;
    }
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
    const fb = this.felagButtonRect();
    if (fb && inRect(fb, x, y, 2)) { this.felag!.show(); return; }
    const sb = this.startButtonRect();
    if (x >= sb.x - 8 && x <= sb.x + sb.w + 8 && y >= sb.y - 8 && y <= sb.y + sb.h + 8) {
      this.requestNewRun();
      return;
    }
    const cb = this.continueButtonRect();
    if (cb && inRect(cb, x, y)) this.continueRun();
    const vt = this.valhallaToggleRect();
    if (vt && inRect(vt, x, y)) this.toggleValhallaMode();
  }

  private onOathDown(x: number, y: number): void {
    const layout = this.oathLayout();
    const index = layout.cards.findIndex(rect => inRect(rect, x, y));
    // Tap twice: the first tap raises the card, the second (or the SWEAR strip) swears it.
    if (index >= 0) {
      if (this.oathFocus === index) this.swearOath(index);
      else this.focusOath(index);
    } else if (this.oathFocus >= 0 && inRect(layout.detail, x, y)) this.swearOath(this.oathFocus);
    else if (inRect(layout.refuse, x, y)) this.swearOath(-1);
  }

  private onCaveDown(x: number, y: number): void {
    if (this.caveRewardOpen) {
      const index = this.caveRewardRects().findIndex(rect => inRect(rect, x, y));
      this.chooseCaveReward(index);
    } else if (this.caveExitConfirm) {
      const layout = this.caveExitConfirmLayout();
      if (inRect(layout.exit, x, y)) {
        this.caveExitConfirm = false;
        this.retreatFromCave();
      } else if (inRect(layout.stay, x, y) || !inRect(layout.panel, x, y)) {
        this.caveExitConfirm = false;
        this.events.push("select");
      }
    } else if (inRect(this.mapButtonRect(), x, y)) {
      this.caveMode.toggleCaveMap();
    } else if (inRect(this.sheetButtonRect(), x, y)) {
      this.toggleSheet();
    } else if (this.showMap) {
      this.caveMode.caveMapDrag = { x, y, panX: this.caveMapPanX, pan: this.caveMapPan, moved: false };
    } else if (inRect(this.caveExitButtonRect(), x, y)) {
      this.openCaveExitConfirm();
    } else if ((this.canEnterHelheimFromCave || this.canClimbOut) && inRect(this.feedButtonRect(), x, y)) {
      this.takeLastWay();
    } else if ((this.canDrainCaveLake || this.nearbyGateLever || this.nearbyCaveDrop || this.nearbyCrackedWall) && inRect(this.feedButtonRect(), x, y)) {
      this.performAction();
    } else if (this.controllerMode !== "remote" && inRect(this.dashButtonRect(), x, y)) {
      this.dashHero();
    } else if (this.isActionButtonHit(x, y)) {
      this.performAction();
    } else {
      this.grab(x, y);
      this.moveTarget = null;
    }
  }

  private onTradeDown(x: number, y: number): void {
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
    }
  }

  private hasNearbyInteract(): boolean {
    return !this.realm && Boolean(
      this.canFeedFire || this.nearbyEdgeEvent || this.nearbyRimNomad || this.nearbyNpc ||
      this.canPlaceTorch || this.nearbyCozyPenguin || this.canBuildWindbreak || this.nearbyRunestone,
    );
  }

  /** Trigger the highest-priority nearby world interaction (shared by the prompt button and E/F). */
  private triggerNearbyInteract(): boolean {
    if (this.realm) return false;
    if (this.nearbyEdgeEvent) { this.claimEdgeEvent(this.nearbyEdgeEvent); return true; }
    if (this.nearbyRimNomad) { this.openNomadTrade(this.nearbyRimNomad); return true; }
    if (this.nearbyNpc) { this.openNpcTrade(this.nearbyNpc); return true; }
    if (this.promptWindbreak && this.buildWindbreak()) return true;
    if (this.canFeedFire) { this.feedFire(); return true; }
    if (this.readRunestone()) return true;
    if (this.nearbyBeam) { this.performAction(); return true; }
    if (this.canPlaceTorch) { this.placeTorch(); return true; }
    if (this.nearbyCozyPenguin) { this.enterCozyMode(this.nearbyCozyPenguin); return true; }
    return false;
  }

  move(x: number, y: number): void {
    if (this.wakeTouch || this.attract?.wake()) return;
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
      if (Math.hypot(x - this.caveMode.caveMapDrag.x, y - this.caveMode.caveMapDrag.y) >= 4) this.caveMode.caveMapDrag.moved = true;
      if (this.caveMode.caveMapDrag.moved) {
        this.caveMapPanX = this.caveMode.caveMapDrag.panX - (x - this.caveMode.caveMapDrag.x);
        this.caveMapPan = this.caveMode.caveMapDrag.pan + y - this.caveMode.caveMapDrag.y;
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
    if (this.dragMoved) this.flick();
    if (this.wakeTouch) { this.wakeTouch = false; return; }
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
    if (this.state === "play" && this.dragOrigin && !this.dragMoved && !this.dismissingTrade && !this.caveRewardOpen) {
      if (this.askCompass(this.dragOrigin)) { this.cancel(); return; }
      const w = this.raycast?.(this.dragOrigin.x, this.dragOrigin.y) ?? null;
      if (!w) {
        // In a cave, raycast returning null means the tap hit off-floor solid rock — ignore it so
        // tapping rock far from a drop lip or lever cannot accidentally trigger an un-aimed action.
        if ((!this.cave && !this.realm) || !this.raycast) this.performAction();
      } else if (this.cave) this.onCaveTap(w);
      else if (this.realm) this.onRealmTap(w);
      else this.onSurfaceTap(w);
    }
    this.cancel();
  }

  /** A press inside the World Tree: the HUD's buttons, or the start of a drag or tap in the camp or on the bridge. */
  private onRealmDown(x: number, y: number): void {
    if (this.caveRewardOpen) {
      this.chooseCaveReward(this.caveRewardRects().findIndex(rect => inRect(rect, x, y)));
      return;
    }
    if (this.realmSystem.helBargainOpen) {
      const rects = this.helBargainRects();
      const choices: ("wood" | "fire" | "keep")[] = ["wood", "fire", "keep"];
      for (let i = 0; i < rects.length; i++) {
        if (inRect(rects[i], x, y)) {
          this.realmSystem.chooseHelBargain(choices[i]);
          return;
        }
      }
      return;
    }
    if (this.realmSystem.canReturnShare && inRect(this.returnShareRect(), x, y)) {
      this.realmSystem.returnShare();
      return;
    }
    if (inRect(this.realmSheetButtonRect(), x, y)) { this.toggleSheet(); return; }
    if ((this.realmSystem.canInteract || this.realmSystem.prompt) && inRect(this.feedButtonRect(), x, y)) {
      this.realmSystem.interact();
      return;
    }
    if (this.controllerMode !== "remote" && inRect(this.dashButtonRect(), x, y)) { this.dashHero(); return; }
    if (this.isActionButtonHit(x, y)) { this.performAction(); return; }
    this.grab(x, y);
  }

  /** A tap on the bridge: strike a snuffer in reach, or walk there. */
  private onRealmTap(w: { x: number; y: number }): void {
    const foe = this.enemies.find(e => e.hp > 0 && Math.hypot(e.x - w.x, e.y - w.y) < 22 && this.hasClearAttackLine(e.x, e.y));
    if (foe && Math.hypot(foe.x - this.hero.x, foe.y - this.hero.y) <= this.heroAttackRange + 12) {
      this.performAction(foe.x, foe.y);
    } else if (this.realmSystem.walkable(w.x, w.y)) {
      this.moveTarget = w;
    }
  }

  private onCaveTap(w: { x: number; y: number }): void {
    const foe = this.enemies.find(e => e.hp > 0 && Math.hypot(e.x - w.x, e.y - w.y) < 18 && this.hasClearAttackLine(e.x, e.y));
    if (foe && Math.hypot(foe.x - this.hero.x, foe.y - this.hero.y) <= this.heroAttackRange) {
      this.performAction(foe.x, foe.y);
    } else if (this.canDrainCaveLake && Math.hypot(this.cave!.sluice.x - w.x, this.cave!.sluice.y - w.y) < 18) {
      this.performAction(this.cave!.sluice.x, this.cave!.sluice.y);
    } else if (this.nearbyGateLever && (
      (this.nearbyGateLever.lever && Math.hypot(this.nearbyGateLever.lever.x - w.x, this.nearbyGateLever.lever.y - w.y) < 22)
      || Math.hypot(this.nearbyGateLever.x - w.x, this.nearbyGateLever.y - w.y) < 26
    )) {
      this.caveMode.pullGateLever(this.nearbyGateLever);
    } else if (this.nearbyCaveDrop && Math.hypot(this.nearbyCaveDrop.lipX - w.x, this.nearbyCaveDrop.lipY - w.y) < 22) {
      this.caveMode.performCaveDrop(this.nearbyCaveDrop);
    } else if (this.nearbyCrackedWall && Math.hypot(this.nearbyCrackedWall.x - w.x, this.nearbyCrackedWall.y - w.y) < 16) {
      this.performAction(this.nearbyCrackedWall.x, this.nearbyCrackedWall.y);
    } else {
      const pot = this.stage?.world.pots.find(p => !p.broken && Math.hypot(p.x - w.x, p.y - w.y) < 16 &&
        Math.hypot(p.x - this.hero.x, p.y - this.hero.y) <= this.heroAttackRange && this.hasClearAttackLine(p.x, p.y));
      if (pot) this.performAction(pot.x, pot.y);
      else if (this.canWalkTo(w.x, w.y, false, this.surfaceZ(w.x, w.y, this.hero.z))) this.moveTarget = w;
    }
  }

  private onSurfaceTap(w: { x: number; y: number }): void {
    const tappedEv = this.edgeEvent && !this.edgeEvent.claimed && Math.hypot(w.x - this.edgeEvent.x, w.y - this.edgeEvent.y) < 34 ? this.edgeEvent : null;
    const nm = this.rimNomad;
    const tappedNomad = nm && (Math.hypot(w.x - nm.x, w.y - nm.y) < 32 || Math.hypot(w.x - nm.fireX, w.y - nm.fireY) < 28) ? nm : null;
    const tappedNpc = this.npcs.find((n) => Math.hypot(w.x - n.x, w.y - n.y) < 32 || Math.hypot(w.x - n.fireX, w.y - n.fireY) < 28);
    const tappedPenguin = this.fire.lit
      ? this.penguins.find((p) => Math.hypot(p.x - this.fire.x, p.y - this.fire.y) <= 64 && Math.hypot(w.x - p.x, w.y - p.y) < 28)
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
        this.moveTarget = { x: clamp(w.x, -WORLD_R, WORLD_R), y: clamp(w.y, -WORLD_R, WORLD_R) };
      }
    }
  }

  cancel(): void {
    this.wakeTouch = false;
    this.storyScroll.cancel();
    this.caveMode.caveMapDrag = null;
    this.dismissingTrade = false;
    this.dragOrigin = null;
    this.dragCurrent = null;
    this.dragMoved = false;
  }

  /** True while any modal or overlay panel owns input (blocks background movement). */
  private get hasModalOpen(): boolean {
    return Boolean(
      this.showSettings || this.showSheet || this.showMap ||
      this.storyCard || this.oathChoices || this.npcUnlock ||
      this.npcTrade || this.nomadTrade || this.caveRewardOpen || this.caveExitConfirm || this.felag?.calling,
    );
  }

  /** Clear held directional keys, analog stick, and tap target (called when opening any menu/modal). */
  clearMovementInput(): void {
    this.keys.clear();
    // Latch current stick direction into stickNav so holding the stick while opening a menu
    // doesn't immediately fire a navigation tap until the player releases or tilts a new way.
    this.stickNav.x = this.stick.x > 0.35 ? 1 : this.stick.x < -0.35 ? -1 : 0;
    this.stickNav.y = this.stick.y > 0.35 ? 1 : this.stick.y < -0.35 ? -1 : 0;
    this.stick.x = 0;
    this.stick.y = 0;
    this.moveTarget = null;
  }

  /** Update active hardware controller mode (boolean for gamepad on/off, or `"none" | "gamepad" | "remote"`). */
  setControllerConnected(connected: boolean | ControllerMode): void {
    if (connected !== "remote") this.centerPending = false;
    if (connected === "remote" || connected === "gamepad" || connected === "none") {
      this.controllerMode = connected;
    } else {
      this.controllerMode = connected ? "gamepad" : "none";
    }
  }

  /**
   * A stick flick in a menu is a key tap: pressed and released at once, so a key that closes the
   * menu and starts walking (a trade panel) isn't left held after the stick lets go.
   */
  private tapKey(code: string): void {
    this.setKey(code, true);
    this.setKey(code, false);
  }

  /** Set analog movement vector from a game controller's left thumbstick (`-1..1`, positive `y` = up). */
  setStick(x: number, y: number): void {
    const magnitude = Math.max(Math.abs(x), Math.abs(y));
    if (magnitude > 0.35) this.centerPending = false;
    if (this.state === "title" && this.attract) {
      if (Math.hypot(x, y) > 0.35) {
        if (this.attract.wake()) this.wakeStick = true;
        if (this.wakeStick) return;
      } else this.wakeStick = false;
    }
    if (this.storyCard) {
      this.stick.x = 0;
      this.stick.y = 0;
      this.stickNav.x = this.stickNav.y = 0;
      this.storyStickY = Math.abs(y) > 0.14 ? y : 0;
      return;
    }
    this.storyStickY = 0;
    if (this.state === "title" || this.hasModalOpen || this.felag?.screen === "again") {
      this.stick.x = 0;
      this.stick.y = 0;
      // One direction per deflection, even when a thumb lands diagonally.
      if (magnitude < 0.35) {
        this.stickNav.x = this.stickNav.y = 0;
      } else if (magnitude > 0.62 && !this.stickNav.x && !this.stickNav.y) {
        const horizontal = Math.abs(x) >= Math.abs(y);
        this.stickNav.x = horizontal ? Math.sign(x) : 0;
        this.stickNav.y = horizontal ? 0 : Math.sign(y);
        this.tapKey(horizontal ? (x < 0 ? "ArrowLeft" : "ArrowRight") : (y > 0 ? "ArrowUp" : "ArrowDown"));
      }
      return;
    }
    this.stickNav.x = 0;
    this.stickNav.y = 0;
    const mag = Math.hypot(x, y);
    if (mag < 0.14) {
      this.stick.x = 0;
      this.stick.y = 0;
      return;
    }
    const scale = Math.min(1, (mag - 0.14) / 0.86) / mag;
    this.stick.x = x * scale;
    this.stick.y = y * scale;
    if (this.state === "play") {
      this.moveTarget = null;
      if (this.cozyMode) this.exitCozyMode();
    }
  }

  private static isMoveKey(code: string): boolean {
    return /^(Arrow(Up|Down|Left|Right)|Key[WASD])$/.test(code);
  }

  /** Y or N on a keyboard, the shoulders on a controller, PLAY or BACK on the remote. True when it was an answer. */
  private answerTrip(code: string): boolean {
    const remote = this.controllerMode === "remote";
    if (code === "KeyY" || (this.controllerMode === "gamepad" && code === "Tab") || (remote && code === "KeyC")) return this.trips.waiting && this.trips.answer(true);
    return (code === "KeyN" || (this.controllerMode === "gamepad" && code === "TabPrev") || (remote && code === "Escape")) && this.trips.answer(false);
  }

  setKey(code: string, isDown: boolean): boolean {
    if (code === "RemoteClick") {
      if (isDown) {
        if (this.attract?.wake() || this.wakeStick) return true;
        // Gameplay responds on press. In menus a direction can cancel OK until release.
        if (this.state === "play" && !this.hasModalOpen && !this.cutaway) this.tapKey("Space");
        else this.centerPending = !this.stickNav.x && !this.stickNav.y;
      } else if (this.centerPending) {
        this.centerPending = false;
        this.tapKey("Space");
      }
      return true;
    }
    if (this.wakeKey === code) {
      if (!isDown) this.wakeKey = undefined;
      return true;
    }
    if (isDown && this.attract?.wake()) {
      this.wakeKey = code;
      return true;
    }
    // Always release held movement keys on key-up, even while a modal/menu owns input.
    if (!isDown) this.keys.delete(code);

    // Collision overlay toggle works in every state (D strafes, so this lives on Backquote).
    if (isDown && code === "Backquote") {
      this.keyboardColliders = !this.keyboardColliders;
      this.events.push("panel");
      return true;
    }
    if (this.felag?.key(code, isDown)) return true;
    if (this.showSettings) return this.settingsSystem.onKey(code, isDown);
    if (isDown && code === "KeyG" && !this.hideGraphicsMenu && (this.state === "title" || (this.state === "play" && (!this.hasModalOpen || this.showSheet)))) {
      if (this.state === "play" && !this.showSheet) {
        this.toggleSheet("settings");
      } else if (this.state === "play" && this.showSheet) {
        return this.onSheetKey(code, isDown);
      } else {
        this.toggleSettings();
      }
      return true;
    }
    if (this.state === "title") return this.onTitleKey(code, isDown);
    if (this.state === "over") {
      if (isDown && (code === "Space" || code === "Enter")) {
        this.leaveCave();
        this.state = "title";
        this.titleFocus = "class";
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
      if (code === "ArrowUp" || code === "ArrowDown" || code === "KeyW" || code === "KeyS") {
        if (isDown) this.keys.add(code);
        else this.keys.delete(code);
        return true;
      }
      if (isDown && (code === "Space" || code === "Enter" || code === "Escape")) this.dismissStoryCard();
      return true;
    }
    if (this.oathChoices) return this.onOathKey(code, isDown);
    if (this.trips.ask && isDown && this.answerTrip(code)) return true;
    if (this.showSheet) return this.onSheetKey(code, isDown);
    if (isDown && this.felag?.callable && this.felag.opens(code)) { this.felag.callOut(); return true; }

    const moveKey = LittleFireSim.isMoveKey(code);
    if ((this.cave || this.caveRewardOpen) && !this.onCaveKey(code, isDown, moveKey)) return true;
    // Inside the World Tree: E takes an ember, lights a post or walks back out; the valley's map and clock keys rest.
    if (this.realm) {
      if (this.realmSystem.helBargainOpen) {
        if (isDown) {
          if (code === "Digit1" || code === "KeyE" || (code === "KeyC" && this.controllerMode === "remote")) this.realmSystem.chooseHelBargain("wood");
          else if (code === "Digit2" || code === "Space" || code === "Enter") this.realmSystem.chooseHelBargain("fire");
          else if (code === "Digit3" || code === "Escape") this.realmSystem.chooseHelBargain("keep");
        }
        return true;
      }
      if (isDown && (code === "KeyR" || (code === "KeyC" && this.controllerConnected)) && this.realmSystem.returnShare()) return true;
      if (isDown && code === "Space" && this.controllerMode === "remote" && this.realmSystem.canInteract) {
        this.realmSystem.interact();
        return true;
      }
      if (isDown && (code === "KeyE" || code === "KeyF")) { this.realmSystem.interact(); return true; }
      if (code === "KeyC") {
        if (isDown) this.toggleSheet();
        return true;
      }
      if (code === "KeyM" || code === "Tab" || code === "TabPrev" || code === "KeyN" || code === "KeyP") return true;
    }

    if (this.npcUnlock) {
      if (isDown && (code === "Escape" || code === "Space" || code === "Enter")) this.dismissNpcUnlock(code !== "Escape");
      return true;
    }
    if (this.cozyMode) {
      if (isDown && (code === "Escape" || code === "Space" || code === "Enter" || code === "KeyE" || code === "KeyF" || moveKey)) {
        this.exitCozyMode();
        return true;
      }
      return false;
    }
    if (this.nomadTrade || this.npcTrade) {
      if (this.onTradeKey(code, isDown, moveKey)) return true;
    }

    if (isDown && (code === "Tab" || code === "TabPrev") && MAP_OVERLAY_ENABLED) {
      // Tab: off, near, far, off.
      this.showMap = false;
      if (!this.mapOverlay) { this.mapOverlay = true; this.mapZoom = 0; }
      else if (this.mapZoom === 0) this.mapZoom = 1;
      else this.mapOverlay = false;
      this.events.push("panel");
      return true;
    }
    if (isDown && (code === "KeyM" || code === "Tab" || code === "TabPrev")) {
      this.toggleSheet("world");
      return true;
    }
    if (isDown && code === "KeyC") { this.toggleSheet(); return true; }
    // Inspection keys: they would hold or jump the clock for friends too.
    if (this.shared && (code === "KeyP" || code === "KeyN")) return true;
    if (isDown && code === "KeyP") { this.frozen = !this.frozen; this.events.push("panel"); return true; }
    if (isDown && code === "KeyN") { this.cyclePhase(); return true; }
    if (this.showMap || this.showSheet) {
      if (isDown && (code === "Escape" || code === "Space" || code === "Enter")) {
        this.showMap = false;
        this.showSheet = false;
        this.events.push("panel");
        return true;
      }
      return false;
    }

    if (isDown && (code === "KeyE" || code === "KeyF")) {
      if (this.enterCave() || this.climbWorldTree() || this.triggerNearbyInteract()) return true;
    }
    if (isDown && (code === "Space" || code === "Enter" || code === "KeyJ")) {
      // A can also open a trade or tend the hearth. Keep portable torch spending on X.
      if (this.controllerMode === "gamepad" && code === "Space" &&
          (this.nearbyNpc || this.nearbyRimNomad || this.canFeedFire || this.promptWindbreak) &&
          this.triggerNearbyInteract()) return true;
      if (this.controllerMode === "remote" && (this.enterCave() || this.climbWorldTree() || this.triggerNearbyInteract())) return true;
      this.performAction();
      return true;
    }
    if (isDown && (code === "ShiftLeft" || code === "ShiftRight" || (code === "Escape" && this.controllerMode === "gamepad"))) {
      this.dashHero();
      return true;
    }
    if (moveKey) {
      if (isDown) { this.keys.add(code); this.moveTarget = null; }
      else this.keys.delete(code);
      return true;
    }
    return false;
  }

  private onTitleKey(code: string, isDown: boolean): boolean {
    if (!isDown) return false;
    if (!this.hideGraphicsMenu && (code === "KeyM" || code === "KeyC")) {
      this.toggleSettings();
      return true;
    }
    if (code === "Escape") {
      let changed = false;
      if (this.confirmNewRun) { this.confirmNewRun = false; changed = true; }
      if (this.titleFocus !== "class") { this.titleFocus = "class"; changed = true; }
      if (changed) this.events.push("select");
      return changed;
    }
    if (code === "ArrowUp" || code === "KeyW") {
      const topTarget = this.hideGraphicsMenu ? (this.valhallaReached ? "valhalla" : "class") : "gfx";
      const next = this.titleFocus === "felag" ? (this.savedRun ? "new-run" : "class")
        : this.titleFocus === "new-run" ? "class"
        : this.titleFocus === "class" ? (this.valhallaReached ? "valhalla" : topTarget)
        : topTarget;
      if (next !== this.titleFocus) {
        this.titleFocus = next;
        this.events.push("select");
      }
      return true;
    }
    if (code === "ArrowDown" || code === "KeyS") {
      const next = this.titleFocus === "gfx" ? (this.valhallaReached ? "valhalla" : "class")
        : this.titleFocus === "valhalla" ? "class"
        : this.titleFocus === "class" && this.savedRun ? "new-run"
        : this.felag ? "felag"
        : this.titleFocus;
      if (next !== this.titleFocus) {
        this.titleFocus = next;
        this.events.push("select");
      }
      return true;
    }
    const classes = this.availableClasses();
    const curIdx = Math.max(0, classes.indexOf(this.heroClass));
    if (code === "ArrowLeft" || code === "KeyA") {
      const idx = (curIdx + classes.length - 1) % classes.length;
      this.heroClass = classes[idx];
      this.titleFocus = "class";
      this.events.push("select");
      return true;
    }
    if (code === "ArrowRight" || code === "KeyD") {
      const idx = (curIdx + 1) % classes.length;
      this.heroClass = classes[idx];
      this.titleFocus = "class";
      this.events.push("select");
      return true;
    }
    if (code === "Digit1") { this.heroClass = "range"; this.titleFocus = "class"; this.events.push("select"); return true; }
    if (code === "Digit2") { this.heroClass = "magic"; this.titleFocus = "class"; this.events.push("select"); return true; }
    if (code === "Digit3") { this.heroClass = "melee"; this.titleFocus = "class"; this.events.push("select"); return true; }
    if (code === "Digit4" && classes.includes("keeper")) { this.heroClass = "keeper"; this.titleFocus = "class"; this.events.push("select"); return true; }
    if (code === "KeyV" && this.valhallaReached) { this.toggleValhallaMode(); return true; }
    if (code === "Space" || code === "Enter") {
      if (this.titleFocus === "gfx") {
        this.toggleSettings();
        return true;
      }
      if (this.titleFocus === "felag") {
        this.felag!.show();
        return true;
      }
      if (this.titleFocus === "valhalla" && this.valhallaReached) {
        this.toggleValhallaMode();
        return true;
      }
      if (this.titleFocus === "new-run") {
        this.requestNewRun();
        return true;
      }
    }
    // With a saved run: on controller, A (Space) continues and X (KeyE) starts a new run;
    // on keyboard, Enter continues and Space asks for a new run.
    if (this.savedRun && (code === "Enter" || (this.controllerConnected && code === "Space"))) {
      this.continueRun();
      return true;
    }
    if (this.savedRun && this.controllerConnected && code === "KeyE") {
      this.requestNewRun();
      return true;
    }
    if (code === "Space" || code === "Enter") {
      this.requestNewRun();
      return true;
    }
    return false;
  }

  private onOathKey(code: string, isDown: boolean): boolean {
    if (isDown && this.oathChoices) {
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

  private openCaveExitConfirm(): void {
    // In a group the question to everyone is the confirmation.
    if (this.shared) {
      this.trips.together({ what: "TURN BACK", cost: "THE CAVERN SEALS UNTIL DAWN" }, () => !!this.cave, () => {
        this.retreatFromCave();
        return true;
      });
      return;
    }
    this.caveExitConfirm = true;
    this.caveExitFocus = "stay";
    this.clearMovementInput();
    this.cancel();
    this.events.push("select");
  }

  /** Handles cave-mode keys; returns true only when a movement key should fall through to `keys`. */
  private onCaveKey(code: string, isDown: boolean, moveKey: boolean): boolean {
    if (this.caveRewardOpen) {
      // The press that opened the chest (or an attack held through it) must come up before A / Space takes a card.
      if (!isDown) { this.caveRewardArmed = true; return false; }
      const n = this.caveRewardRects().length;
      this.caveRewardFocus = Math.min(this.caveRewardFocus, n - 1);
      if (code === "ArrowUp" || code === "KeyW" || code === "ArrowLeft" || code === "KeyA") {
        this.caveRewardFocus = (this.caveRewardFocus + n - 1) % n;
        this.events.push("select");
      } else if (code === "ArrowDown" || code === "KeyS" || code === "ArrowRight" || code === "KeyD") {
        this.caveRewardFocus = (this.caveRewardFocus + 1) % n;
        this.events.push("select");
      } else if ((code === "Enter" || code === "Space") && this.caveRewardArmed) {
        const index = this.caveRewardFocus;
        this.caveRewardFocus = 0;
        this.caveRewardArmed = false;
        this.chooseCaveReward(index);
      } else {
        const digit = ["Digit1", "Digit2", "Digit3", "Digit4"].indexOf(code);
        if (digit >= 0 || (code === "Escape" && (this.pendingRelic || this.caveGearOpen))) {
          this.caveRewardFocus = 0;
          this.chooseCaveReward(code === "Escape" ? n - 1 : digit);
        }
      }
      return false;
    }
    if (this.caveExitConfirm) {
      if (!isDown) return false;
      if (code === "ArrowLeft" || code === "KeyA" || code === "ArrowRight" || code === "KeyD"
        || code === "ArrowUp" || code === "KeyW" || code === "ArrowDown" || code === "KeyS") {
        this.caveExitFocus = this.caveExitFocus === "stay" ? "exit" : "stay";
        this.events.push("select");
      } else if (code === "Enter" || code === "Space") {
        const confirmed = this.caveExitFocus === "exit";
        this.caveExitConfirm = false;
        this.caveExitFocus = "stay";
        if (confirmed) this.retreatFromCave();
        else this.events.push("select");
      } else if (code === "Escape" || code === "KeyG") {
        this.caveExitConfirm = false;
        this.caveExitFocus = "stay";
        this.events.push("select");
      }
      return false;
    }
    if (isDown && code === "KeyC") { this.toggleSheet(); return false; }
    if (isDown && (code === "KeyM" || code === "Tab" || code === "TabPrev")) {
      this.caveMode.toggleCaveMap();
      if (this.showMap) this.clearMovementInput();
      return false;
    }
    if (this.showMap) {
      if (isDown && (code === "Escape" || code === "Space" || code === "Enter")) this.caveMode.toggleCaveMap();
      else if (isDown && (code === "ArrowUp" || code === "KeyW")) this.caveMapPan += 24;
      else if (isDown && (code === "ArrowDown" || code === "KeyS")) this.caveMapPan -= 24;
      else if (isDown && (code === "ArrowRight" || code === "KeyD")) this.caveMapPanX += 24;
      else if (isDown && (code === "ArrowLeft" || code === "KeyA")) this.caveMapPanX -= 24;
      return false;
    }
    if (isDown && code === "KeyG") { this.openCaveExitConfirm(); return false; }
    if (isDown && (code === "Escape" || code === "ShiftLeft" || code === "ShiftRight")) {
      this.dashHero();
      return false;
    }
    if (code === "Escape") return false;
    if (isDown && (code === "KeyE" || code === "KeyF")) {
      if (this.takeLastWay()) return false;
      if (this.canDrainCaveLake || this.nearbyGateLever || this.nearbyCaveDrop || this.nearbyCrackedWall) this.performAction();
      return false;
    }
    if (code === "Space") {
      // The remote has one button for both.
      if (isDown && !(this.controllerMode === "remote" && this.takeLastWay())) this.performAction();
      return false;
    }
    return moveKey;
  }

  private onTradeKey(code: string, isDown: boolean, moveKey: boolean): boolean {
    if (!isDown) return true;
    const confirm = code === "Enter" || code === "Space";
    const pad = this.controllerConnected;
    const options = this.npcTrade && this.npcTradeOptions(this.npcTrade);
    const primary = this.nomadTrade ? this.nomadTradeReady(this.nomadTrade) : options?.upgrade.enabled;
    const secondary = this.nomadTrade || options?.topup.enabled;
    if (pad && moveKey) {
      const previous = this.tradeFocus;
      if (code === "ArrowDown" || code === "KeyS") this.tradeFocus = "close";
      else if ((code === "ArrowRight" || code === "KeyD") && secondary) this.tradeFocus = "secondary";
      else if (primary) this.tradeFocus = "primary";
      else if (secondary) this.tradeFocus = "secondary";
      if (previous !== this.tradeFocus) this.events.push("select");
      return true;
    }
    if (moveKey || code === "Escape" || (pad && confirm && this.tradeFocus === "close")) {
      this.npcTrade = this.nomadTrade = null;
      return !moveKey;
    }
    const alternate = code === "Digit2" || code === "KeyE" || (this.controllerMode === "remote" && code === "KeyC")
      || (pad && confirm && this.tradeFocus === "secondary");
    if (alternate && secondary) {
      if (this.nomadTrade) this.rimSystem.askNomadNews();
      else this.tradeWithNpc("topup", this.npcTrade);
    } else if (!alternate && primary && (confirm || code === "Digit1")) {
      if (this.nomadTrade) this.rimSystem.confirmNomadTrade();
      else this.tradeWithNpc("upgrade", this.npcTrade);
    }
    return true;
  }

  /**
   * The hero falls underground. The screen fades to black on them lying where they fell,
   * then up again on them lying by the little fire; they get up, and the card tells what
   * the fall cost. Under Reduce Motion it all happens at once.
   */
  private beginHeroFall(): void {
    if (this.heroFall) return;
    if (this.calm) {
      this.openStoryCard(this.fallHome());
      return;
    }
    this.heroFall = { t: 0, card: null };
    // Down where they fell; the pose stays flat through the fade.
    this.eachPlayer(() => {
      Object.assign(this.hero, { knockdownTimer: CAVE_FALL_OUT + 30, knockdownFrom: CAVE_FALL_OUT + 30, vx: 0, vy: 0, knockVx: 0, knockVy: 0 });
      this.moveTarget = null;
    });
    this.keys.clear();
    this.cancel();
    this.events.push("hero-hurt");
  }

  /** The fall's fade: out where they fell, a beat of black, then in on the hero by the fire, who gets up. */
  private stepHeroFall(): void {
    const fall = this.heroFall!;
    fall.t++;
    this.animT++;
    const h = this.hero;
    if (fall.t === CAVE_FALL_OUT) {
      fall.card = this.fallHome();
      // Lying by the fire through the black and the fade-in, then a beat more before getting up.
      const lie = CAVE_FALL_DARK + CAVE_FALL_IN + 24;
      for (const { body } of this.players) Object.assign(body, { knockdownTimer: lie, knockdownFrom: lie + 8 });
      // The camera cuts to the fire rather than flying there from wherever it last was on the surface.
      this.cameraCut++;
    }
    if (fall.t > CAVE_FALL_OUT) this.stepAmbientFx();
    if (fall.t > CAVE_FALL_OUT + CAVE_FALL_DARK && h.knockdownTimer > 0) {
      for (const { body } of this.players) body.knockdownTimer = Math.max(0, body.knockdownTimer - 1);
    }
    if (fall.t > CAVE_FALL_OUT && h.knockdownTimer === 0) {
      this.heroFall = null;
      for (const { body } of this.players) body.knockdownFrom = 45;
      if (fall.card) this.openStoryCard(fall.card);
    }
  }

  /** How black the screen is in the fall's fade (0 clear, 1 black). */
  get fallFade(): number {
    const fall = this.heroFall;
    if (!fall) return 0;
    if (fall.t < CAVE_FALL_OUT) return fall.t / CAVE_FALL_OUT;
    if (fall.t < CAVE_FALL_OUT + CAVE_FALL_DARK) return 1;
    return Math.max(0, 1 - (fall.t - CAVE_FALL_OUT - CAVE_FALL_DARK) / CAVE_FALL_IN);
  }

  /** True from the hero's fall in the cavern or a realm until they are back on their feet by the fire. */
  get heroFalling(): boolean {
    return !!this.heroFall;
  }

  /** Bring the fallen hero back to the fire. Returns the card that says what it cost. */
  private fallHome(): StoryCard {
    return this.realm ? this.realmSystem.fallInRealm() : this.fallInCave();
  }

  /**
   * The hero wakes by the little fire, without the wood they carried, hurt, and the
   * fire burned low while they lay. Returns the card that tells them so.
   */
  private fallInCave(): StoryCard {
    const chamber = this.cave ? this.cave.regions[this.cave.index]?.name : undefined;
    this.leaveCave();
    const spot = [[0, 30], [0, -30], [30, 0], [-30, 0]].find(([dx, dy]) => this.canWalkTo(this.fire.x + dx, this.fire.y + dy));
    const [dx, dy] = spot ?? [0, 30];
    this.placeHeroes({
      x: this.fire.x + dx, y: this.fire.y + dy, yaw: Math.atan2(-dx, -dy),
      vx: 0, vy: 0, knockdownTimer: 0, knockdownFrom: 45, knockVx: 0, knockVy: 0, hurtTimer: 0,
    });
    this.hero.z = this.surfaceZ(this.hero.x, this.hero.y);
    let lostWood = 0;
    for (const { body } of this.players) {
      lostWood += body.wood;
      body.wood = 0;
      body.hp = Math.ceil(body.maxHp * CAVE_FALL_HP);
    }
    this.realmSystem.recordCaveFall(lostWood);
    // Never let the fall itself put the fire out: it keeps at least a sliver.
    const before = this.fire.fuel;
    this.fire.fuel = Math.max(Math.min(before, this.fire.maxFuel * 0.15), before - CAVE_FALL_FUEL);
    const burned = Math.round(before - this.fire.fuel);
    this.bannerTimer = 0;
    this.events.push("hero-hurt");
    return {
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
    };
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
      this.placeHeroes({ x: mouth.x, y: mouth.y - 24, yaw: Math.PI });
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
    this.clearMovementInput();
    this.storySystem.openStoryCard(outcome);
  }
  private openActCard(): void {
    this.storySystem.openActCard();
    // Shown once the act's card closes.
    if (this.day === ROOT_DAY) this.realmSystem.revealing = !!this.realmSystem.root && this.realmSystem.climbs === 0;
  }
  private openValhallaDawn(showCutaway = true): void { this.storySystem.openValhallaDawn(showCutaway); }
  private openValhallaCard(): void { this.storySystem.openValhallaCard(); }

  private offerOaths(): void {
    const choices = oathOffer(this.seed, this.day, this.oaths);
    if (!choices.length) return;
    this.oathChoices = choices;
    this.oathFocus = -1;
    this.oathOfferAt = this.t;
    this.clearMovementInput();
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

  /** While a dawn card or the oaths hold a group's world: who has closed the card, or which oath each wants (-1 for none). */
  readonly votes = new Map<number, number>();

  /** Who the group still waits for, once this player has voted; empty before that. */
  get awaited(): string {
    if (!this.votes.has(this.local.id)) return "";
    return this.players.filter(p => !p.mind && !this.votes.has(p.id)).map(p => p.name).join(" AND ");
  }

  /** The vote of the player being worked on. True once everyone has voted; heroes nobody holds don't. */
  private vote(choice: number): boolean {
    this.votes.set(this.me.id, choice);
    this.events.push("select");
    // Side by side, whoever has read it may turn the page for both; an oath is still each player's own.
    return (!!this.couch && !this.oathChoices) || this.players.every(p => p.mind || this.votes.has(p.id));
  }

  /** Swears the offered oath at `index`, or refuses them all (-1). A group's most wanted is sworn. */
  swearOath(index: number): void {
    const choices = this.oathChoices;
    if (!choices) return;
    if (!this.shared) { this.takeOath(index); return; }
    if (index >= -1 && index < choices.length && this.vote(index)) this.takeOath(this.wantedOath());
  }

  /** The choice most of the group made; the day's seed breaks a tie. */
  private wantedOath(): number {
    const votes = [...this.votes.values()], most = Math.max(...votes.map(v => votes.filter(o => o === v).length));
    const tied = [...new Set(votes)].filter(v => votes.filter(o => o === v).length === most).sort((a, b) => a - b);
    return tied[(this.seed + this.day) % tied.length] ?? -1;
  }

  private takeOath(index: number): void {
    const choices = this.oathChoices;
    if (!choices) return;
    this.votes.clear();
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
    this.events.push("sting-oath");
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
    // What holds everyone's world closes once everyone has read it.
    if (this.shared && this.storyCard?.kind !== "lore" && !this.vote(0)) return true;
    this.closeStoryCard();
    return true;
  }

  private closeStoryCard(): void {
    this.votes.clear();
    this.storyCard = null;
    this.storyStickY = 0;
    if (this.cutaway?.kind === "village") this.cutaway.t = Math.ceil(this.cutaway.len * 0.8);
    this.events.push("select");
    if (this.valhallaAfterCard) {
      this.valhallaAfterCard = false;
      this.openValhallaCard();
    } else if (this.oathsAfterCard) {
      this.oathsAfterCard = false;
      this.offerOaths();
    }
  }

  // ── Saved runs ─────────────────────────────────────────────────────────────

  /** Whether the run is somewhere a daytime save can be taken: on the surface, by day, with no card open. */
  private get canSaveNow(): boolean {
    // A group's run is not the player's own to save over their solo one.
    return this.players.length === 1 && this.state === "play" && !this.cave && !this.realm && this.phase !== "night" && !this.cozyMode && !this.npcUnlock &&
      !this.npcTrade && !this.nomadTrade && !this.cutaway && !this.storyCard && !this.oathChoices && !this.showSheet && !this.showMap && !this.showSettings && !this.frozen;
  }

  /** The dawn checkpoint: taken as each day begins, when every foe is gone. */
  private checkpointRun(): void {
    if (this.players.length > 1) return;
    this.dawnSave = this.snapshotRun("dawn");
    this.pendingSave = this.dawnSave;
  }

  /**
   * The host is leaving (or the quiet autosave is due): save the run where it
   * stands if it is day on the surface. At night or underground the last save
   * stands, so the night or the cave trip is played again from before it.
   */
  suspend(): void {
    this.attract?.wake();
    this.wakeKey = undefined;
    this.wakeStick = false;
    this.centerPending = false;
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
    if (write(this.pendingSave)) {
      if (this.pendingSave !== null && this.state === "play") this.saveToastTimer = 110;
      this.pendingSave = undefined;
    } else this.saveRetry = 120;
  }

  /** The player's own run, to set aside for a game with friends: the one on the title, or the one being played as last safe to save. */
  get ownRun(): LittleFireSave | null {
    if (this.state !== "play" || this.shared) return this.savedRun;
    return this.canSaveNow ? this.snapshotRun("day") : this.dawnSave;
  }

  /** Out of a game with friends, with the solo run that waited on the title waiting there again. */
  backToTitle(savedRun: LittleFireSave | null): void {
    this.beginRun(this.heroClass, this.liveProjects);
    this.pendingSave = undefined;
    this.dawnSave = null;
    this.events.length = 0;
    this.bannerTimer = 0;
    this.storyCard = null;
    this.state = "title";
    this.titleFocus = "class";
    this.savedRun = savedRun;
  }

  /** CONTINUE on the title screen: picks up the saved run it offers. */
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
      gearRolls: Object.values(this.gearRolls),
      gearClaimDay: this.gearClaimDay,
      legacyArmor: this.legacyArmor,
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
      realm: this.realmSystem.save(),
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
    this.gearRolls = readGearRolls(save.gearRolls);
    this.gearClaimDay = typeof save.gearClaimDay === "number" && Number.isInteger(save.gearClaimDay)
      ? Math.min(save.day, Math.max(0, save.gearClaimDay)) : 0;
    this.legacyArmor = save.legacyArmor?.filter(id => ARMOR_IDS.includes(id))
      ?? (save.gearRolls === undefined && save.nightsSurvived >= 1 ? ["trailcoat", "hearthplate"] : []);
    if (!WEAPON_IDS.includes(this.weapon) || !this.ownedEquipment.includes(this.weapon)) this.weapon = "standard";
    if (!ARMOR_IDS.includes(this.armor) || !this.ownedEquipment.includes(this.armor)) this.armor = "clothes";
    Object.assign(this.hero, save.hero);
    // A resumed run has seen its skills and forged weapon.
    this.skillsSeen = skillTier(save.day);
    this.weaponSeen = !!save.hasForgedWeapon;
    this.rand.state = save.rand;
    this.caveMode.caveRun = save.caveRun;
    this.caveMode.caveAttempted = save.caveAttempted;
    this.caveMode.guardian = save.guardian ?? null;
    // Re-link the deserialized caveEntrance to the matching object in `this.caveEntrances`
    // so identity checks and entrance glows stay in sync after resuming a save.
    if (this.caveEntrance) {
      const saved = this.caveEntrance;
      this.caveEntrance = this.caveEntrances.find(e => Math.hypot(e.x - saved.x, e.y - saved.y) < 1) ?? saved;
    }
    if (save.village) this.villageSystem.load(save.village);
    this.realmSystem.load(save.realm);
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
    // So does the hearth's cap with the hearthstone, which older saves could lose.
    if (this.oaths.includes("glass-hero") || this.realmSystem.hearthstoneLevel) this.syncUpgradeStats();
    this.dawnSave = stored;
    this.events.push("start");
    this.banner(`WELCOME BACK · DAY ${save.day}`, "#ffb347");
  }

  // ── Simulation Step ────────────────────────────────────────────────────────

  step(): void {
    this.attract?.step(this);
    // A story card still counts down its hold while frozen, so it can close; the world stays paused under it.
    if (this.frozen && !this.npcUnlock && !this.storyCard && !this.cave) return;
    this.t++;
    this.stepScreen();
    // Speakers keep talking through the trade and upgrade close-ups, which hold the world still.
    if (this.state === "play") this.wandererSystem.stepBabble();

    if (this.state !== "play") return;
    // A group's world runs on behind one player's panels; only the cards at dawn hold it, and not for ever.
    const { shared, peopled } = this;
    if (peopled) this.endGroupPause();
    else if (this.showMap || this.showSheet || this.showSettings || this.npcTrade || this.nomadTrade || this.caveExitConfirm) return;
    if (this.heroFall) {
      this.stepHeroFall();
      return;
    }
    if (this.cutaway) {
      this.cutawaySystem.step();
      this.animT++;
      this.stepAmbientFx();
      return;
    }
    if (this.storyCard) this.stepStoryScroll();
    if (peopled ? this.oathChoices || (this.storyCard && this.storyCard.kind !== "lore") : this.npcUnlock || this.storyCard || this.oathChoices) {
      this.animT++;
      this.stepAmbientFx();
      return;
    }
    if (this.cozyMode) {
      this.animT++;
      this.cozySystem.stepCozyAmbient();
      this.stepAmbientFx();
      return;
    }
    if (shared) this.hitstop = 0;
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
      if (!this.cave && !shared) this.setPhase("night");
    }
    this.animT++;

    if (shared && this.trips.step()) return;
    if (shared && (this.cave || this.realm)) {
      this.stepMinds();
      // A friend's last choice can end the trip; the valley goes on from the next tick.
      if (!this.cave && !this.realm) return;
    }
    if (this.cave) {
      this.caveMode.stepCave();
      this.tellHelheim();
      return;
    }
    if (this.realm) {
      if (this.caveRewardOpen) {
        this.caveMode.soundCaveChest();
        if (!shared) return;
      }
      const foot = Math.floor(this.hero.walkPhase / Math.PI);
      this.realmSystem.step();
      // A killing blow lands mid-step, so the fall waits for the realm to finish its tick.
      if (this.allDown) {
        if (this.realm) { this.beginHeroFall(); return; }
        // The same tick brought them home: the fire keeps them.
        this.hero.hp = 1;
      }
      if (this.realm) {
        if (Math.floor(this.hero.walkPhase / Math.PI) > foot) this.soundSystem.stepSound();
        this.soundSystem.stepEnemyCall();
        this.soundSystem.stepWarnings();
        this.stepSkyBolts();
      }
      return;
    }
    if (this.realmSystem.revealRoot()) return;
    const dayBefore = this.day;
    this.clockSystem.stepClock();
    if (this.cutaway) return;
    this.stormSystem.step();
    this.stepLightning();
    this.stepFog();
    this.villageSystem.step();
    if (this.day !== dayBefore && this.state === "play" && this.handleDawnTransition()) return;
    if (shared) this.stepMinds();
    this.eachPlayer(this.stepValleyHero);
    if (this.state !== "play") return;
    this.wandererSystem.stepNpcsAndWisps();
    this.penguinSystem.step();
    this.woodlandSystem.stepTreesAndDrops();
    this.stepProjectiles();
    this.stepEnemies();
    this.soundSystem.stepEnemyCall();
    this.soundSystem.stepSoundscape();
    this.soundSystem.stepWarnings();
    this.stepAmbientFx();
    if (this.t % DAY_AUTOSAVE_TICKS === 0) this.suspend();
  }

  /** What only this screen shows, a tick on: its tickers, its shake and the chest cards it holds open. */
  private stepScreen(): void {
    if (!this.caveRewardOpen) { this.caveRewardOpenedT = -1; this.caveRewardArmed = false; }
    else if (this.caveRewardOpenedT < 0) this.caveRewardOpenedT = this.t;
    else if (this.t - this.caveRewardOpenedT > 24) this.caveRewardArmed = true;
    if (this.bannerTimer > 0) this.bannerTimer--;
    if (this.saveToastTimer > 0) this.saveToastTimer--;
    this.firstSteps.step(this);
    if (this.storyTimer > 0 && !this.storyCard) this.storyTimer--;
    if (this.shake > 0) this.shake = Math.max(0, this.shake - 0.35);
    if (this.flash > 0) this.flash = Math.max(0, this.flash - 0.5);
  }

  /** Up, down or the stick scrolls the open story card. */
  private stepStoryScroll(): void {
    const keyDir = (this.keys.has("ArrowDown") || this.keys.has("KeyS") ? 1 : 0)
      - (this.keys.has("ArrowUp") || this.keys.has("KeyW") ? 1 : 0);
    const scrollInput = keyDir !== 0 ? keyDir : -this.storyStickY;
    if (scrollInput !== 0 && this.storyScroll.scrollable) this.storyScroll.scrollBy(scrollInput * 1.8);
    this.storyScroll.step(!this.calm);
  }

  /** A group waits at most `GROUP_PAUSE` on a dawn card or oath; then it closes, on the votes that are in. */
  private endGroupPause(): void {
    if (this.storyCard && this.storyCard.kind !== "lore" && this.t - this.storyCardAt >= GROUP_PAUSE) this.closeStoryCard();
    else if (this.oathChoices && this.t - this.oathOfferAt >= GROUP_PAUSE) this.takeOath(this.wantedOath());
  }

  /** The heroes nobody is holding decide what to do, and those held far away do what their players sent. */
  private stepMinds(): void {
    for (const player of this.players) {
      const { mind, remote } = player;
      if (mind && !player.fallen) this.asPlayer(player, () => mind.tick(this));
      else if (remote) this.asPlayer(player, remote.tick);
    }
  }

  /** Advance particles and sky bolts together (used on active play and held-world frames). */
  private stepAmbientFx(): void {
    if (this.shared) this.leaveTalk();
    this.particleSystem.stepParticles();
    this.stepSkyBolts();
  }

  /** Run dawn-of-day story/checkpoint triggers; returns true when a modal or cutaway holds the world. */
  private handleDawnTransition(): boolean {
    this.villageSystem.burnIfDue();
    this.checkpointRun();
    this.openActCard();
    this.openValhallaDawn();
    return Boolean(this.cutaway || this.storyCard || this.oathChoices);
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
    // A group's trip never touches the player's own saved run.
    this.caveGearSave = this.shared ? null : this.snapshotRun("day");
    const surfacePatches = this.chargedPatches;
    this.chargedPatches = [];
    const surfaceBodies = this.players.map(({ body }) => ({ body, was: { ...body } }));
    const { enemies, projectiles, foeShots, particles, pops, shockwaves, scorches, skyBolts, drops, deaths, trees, rand } = this;
    const { t, animT, nextId, hitstop, shake, flash, furthestDist, killShotAt } = this;
    const restore = () => {
      this.caveGearSave = null;
      this.chargedPatches = surfacePatches;
      Object.assign(this, { t, animT, nextId, hitstop, shake, flash, furthestDist, killShotAt });
      Object.assign(this, { enemies, projectiles, foeShots, particles, pops, shockwaves, scorches, skyBolts, drops, deaths, trees, rand });
      for (const { body, was } of surfaceBodies) Object.assign(body, was, { hp: body.hp, maxHp: body.maxHp });
      // The trip is over for those who lay fallen too.
      for (const player of this.players) if (player.fallen) {
        player.fallen = player.lift = 0;
        player.body.hp = Math.max(1, Math.round(player.body.maxHp * LIFT_HP));
      }
      this.trips.drop();
      this.slow.reset();
      // `animT` went back: sounds timed against the trip's clock would hold their tongue for as long as it took.
      this.soundSystem.resetRun();
    };
    Object.assign(this, { enemies: [], projectiles: [], foeShots: [], particles: [], pops: [], shockwaves: [],
      scorches: [], skyBolts: [], drops: [], deaths: [], trees: [], rand: seededRandom(seed) });
    this.hitstop = this.shake = this.flash = 0;
    this.slow.reset();
    return restore;
  }

  static readonly DASH_TICKS = 10;
  static readonly DASH_COOLDOWN = 90; // 1.5s at 60Hz
  static readonly DASH_SPEED = 6.2;

  /** Burst forward in the current move direction (or facing yaw) with a 1.5s cooldown. */
  dashHero(towardX = 0, towardY = 0): boolean {
    const h = this.hero;
    if (
      this.state !== "play" || (this.isLocal && this.hasModalOpen) || this.cutaway || this.cozyMode ||
      this.heroFall || (this.cave && this.caveMode.heroHeld) ||
      h.knockdownTimer > 0 || h.dashTimer > 0 || h.dashCd > 0
    ) return false;
    const { mx, my } = towardX || towardY ? { mx: towardX, my: towardY } : this.resolveHeroMoveInput();
    const mag = Math.hypot(mx, my);
    const dx = mag > 0.05 ? mx / mag : Math.sin(h.yaw);
    const dy = mag > 0.05 ? my / mag : Math.cos(h.yaw);
    h.yaw = Math.atan2(dx, dy);
    h.dashTimer = LittleFireSim.DASH_TICKS;
    h.dashCd = LittleFireSim.DASH_COOLDOWN;
    h.dashVx = dx * LittleFireSim.DASH_SPEED;
    h.dashVy = dy * LittleFireSim.DASH_SPEED;
    this.moveTarget = null;
    this.particleSystem.spawnBurst(h.x, h.y, h.z + 2, this.cave ? "#a8d7ff" : "#fff2a0", 8);
    this.events.push("dash");
    return true;
  }

  /** One player's hero in the valley. A field, so stepping the list makes no closure. */
  private readonly stepValleyHero = (): void => {
    if (this.heroDown) { this.stepFallen(); return; }
    this.stepHero();
    this.stepChill();
  };

  /** The hero being worked on goes down and waits for a friend. False when that leaves nobody standing. */
  private fallInGroup(): boolean {
    const { body } = this.me;
    this.me.fallen = 1;
    this.me.lift = 0;
    // Flat on their back until lifted: the knockdown's pose, held.
    Object.assign(body, { hp: 0, vx: 0, vy: 0, knockVx: 0, knockVy: 0, dashTimer: 0, swingTimer: 0, knockdownTimer: 100, knockdownFrom: 200 });
    this.moveTarget = null;
    if (this.isLocal) {
      this.showSheet = this.showSettings = false;
      this.npcTrade = this.nomadTrade = this.npcUnlock = null;
      this.clearMovementInput();
      this.cancel();
    }
    if (this.players.every(p => p.fallen)) return false;
    this.soundSystem.soundAt("body-fall", body);
    this.banner(`${this.me.name} HAS FALLEN · STAND CLOSE TO LIFT THEM`, "#ff4d6d");
    return true;
  }

  /** A fallen hero: a friend standing close lifts them, until they have lain too long. */
  private stepFallen(): void {
    const me = this.me, { body } = me;
    body.hurtTimer = 0;
    // On a trip there is no dawn to wake at: they can be lifted for as long as it lasts.
    const near = (!!this.cave || !!this.realm || me.fallen < FALLEN_TICKS) && this.players.some(p => !p.fallen && p.body.knockdownTimer <= 0 &&
      Math.hypot(p.body.x - body.x, p.body.y - body.y) <= LIFT_REACH && (!this.stage || Math.abs(p.body.z - body.z) <= CAVE_STEP * 2));
    if (!near) {
      me.lift = Math.max(0, me.lift - 2);
      if (me.fallen < FALLEN_TICKS) me.fallen++;
      return;
    }
    if (++me.lift >= LIFT_TICKS) this.standUp("UP AGAIN!");
  }

  private standUp(text: string): void {
    const me = this.me, { body } = me;
    me.fallen = me.lift = 0;
    Object.assign(body, { hp: Math.max(1, Math.round(body.maxHp * LIFT_HP)), knockdownTimer: 0, knockdownFrom: 45, knockGrace: 150, hurtTimer: 60 });
    me.healFxT = this.animT;
    this.events.push("world-heal");
    this.pops.push({ text, color: "#8dff9a", x: body.x, y: body.y, z: body.z + 26, life: 60 });
  }

  /** Dawn: whoever still lies fallen wakes by the fire, without the wood they carried. */
  private wakeFallen(): void {
    this.eachPlayer(() => {
      if (!this.heroDown) return;
      const h = this.hero;
      const spot = [0, 1, 2, 3, 4, 5, 6, 7].map(i => ({ x: Math.cos(i * Math.PI / 4) * 34, y: Math.sin(i * Math.PI / 4) * 34 }))
        .find(p => this.canWalkTo(p.x, p.y)) ?? { x: 0, y: 38 };
      Object.assign(h, spot, { z: this.surfaceZ(spot.x, spot.y), wood: 0 });
      this.standUp("AWAKE");
      if (this.isLocal) this.cameraCut++;
    });
  }

  /** A tick off everything the hero is waiting out. */
  private coolDown(h: HeroBody): void {
    if (h.attackCd > 0) h.attackCd--;
    if (h.blinkCd > 0) h.blinkCd--;
    if (h.dashCd > 0) h.dashCd--;
    if (h.swingTimer > 0) h.swingTimer--;
    if (h.hurtTimer > 0) h.hurtTimer--;
    if (h.knockGrace > 0) h.knockGrace--;
  }

  private stepHero(): void {
    const h = this.hero;
    this.coolDown(h);

    if (h.knockdownTimer > 0) { this.stepHeroKnockdown(); return; }
    // The guardian's escape plays to its end before the hero moves or strikes again.
    if (this.cave && this.caveMode.heroHeld) {
      h.vx = h.vy = 0;
      h.z = this.surfaceZ(h.x, h.y, h.z);
      return;
    }
    if (h.dashTimer > 0) {
      h.dashTimer--;
      const nx = this.cave ? h.x + h.dashVx : clamp(h.x + h.dashVx, -WORLD_R, WORLD_R);
      const ny = this.cave ? h.y + h.dashVy : clamp(h.y + h.dashVy, -WORLD_R, WORLD_R);
      this.trySlideHero(nx, ny, !this.cave);
      h.z = this.surfaceZ(h.x, h.y, h.z);
      if (!this.calm && (h.dashTimer & 1) === 0) {
        this.particleSystem.spawnBurst(h.x, h.y, h.z + 2, this.cave ? "#a8d7ff" : "#fff2a0", 2);
      }
      const distFromFire = Math.hypot(h.x, h.y);
      if (distFromFire > this.furthestDist) this.furthestDist = distFromFire;
      this.updateHeroZone();
      return;
    }

    const { mx, my, dragging } = this.resolveHeroMoveInput();
    const previousWalkPhase = h.walkPhase;
    if (mx !== 0 || my !== 0) this.moveHeroStep(mx, my, dragging);
    this.giveWay();

    h.z = this.surfaceZ(h.x, h.y, h.z);
    // The rig's feet reach their lowest pose at each sine zero crossing.
    if (Math.floor(previousWalkPhase / Math.PI) < Math.floor(h.walkPhase / Math.PI)) {
      const spray = this.soundSystem.stepSound();
      if (spray) this.particleSystem.footSpray(h, spray);
    }
    const distFromFire = Math.hypot(h.x, h.y);
    if (distFromFire > this.furthestDist) this.furthestDist = distFromFire;

    this.updateHeroZone();
    if (h.attackCd === 0) this.tryHeroAutoAttack(mx === 0 && my === 0);
  }

  /** Flat on back after a boss ground slam: slide out initial knockback, lock move/actions for ~1s. */
  private stepHeroKnockdown(): void {
    const h = this.hero;
    h.knockdownTimer--;
    const nx = this.cave ? h.x + h.knockVx : clamp(h.x + h.knockVx, -WORLD_R, WORLD_R);
    const ny = this.cave ? h.y + h.knockVy : clamp(h.y + h.knockVy, -WORLD_R, WORLD_R);
    this.trySlideHero(nx, ny, false);
    h.knockVx *= KNOCK_SLIDE;
    h.knockVy *= KNOCK_SLIDE;
    h.z = this.surfaceZ(h.x, h.y, h.z);
  }

  /**
   * The hero on the Bifröst: the same input, dash and auto-attack as on the
   * surface, but walking the bridge of light (its sides are walls, its holes
   * are not: `RealmSystem` catches a step into one).
   */
  private stepRealmHero(): void {
    if (this.heroDown) { this.stepFallen(); return; }
    const h = this.hero;
    this.coolDown(h);
    if (h.knockdownTimer > 0) {
      h.knockdownTimer--;
      this.slideOnBridge(h.x + h.knockVx, h.y + h.knockVy);
      h.knockVx *= KNOCK_SLIDE;
      h.knockVy *= KNOCK_SLIDE;
      h.z = this.surfaceZ(h.x, h.y, h.z);
      return;
    }
    if (h.dashTimer > 0) {
      h.dashTimer--;
      this.slideOnBridge(h.x + h.dashVx, h.y + h.dashVy);
      h.z = this.surfaceZ(h.x, h.y, h.z);
      if (!this.calm && (h.dashTimer & 1) === 0) this.particleSystem.spawnBurst(h.x, h.y, h.z + 2, "#c8b4ff", 2);
      return;
    }
    const { mx, my } = this.resolveHeroMoveInput();
    if (mx !== 0 || my !== 0) {
      const spd = HERO_SPECS[this.heroClass].speed * this.heroSpeedMult;
      const l = Math.hypot(mx, my);
      const ux = l > 1 ? mx / l : mx, uy = l > 1 ? my / l : my;
      const startX = h.x, startY = h.y;
      if (!this.slideOnBridge(h.x + ux * spd, h.y + uy * spd)) this.moveTarget = null;
      h.yaw = Math.atan2(ux, uy);
      h.walkPhase += 0.28 * Math.min(1, Math.hypot(h.x - startX, h.y - startY) / spd);
    }
    this.giveWay();
    h.z = this.surfaceZ(h.x, h.y, h.z);
    if (h.attackCd === 0) this.tryHeroAutoAttack(mx === 0 && my === 0);
  }

  /** Two heroes don't stand in one spot: each eases off the other. Not off a fallen one, who is lifted from close by. */
  private giveWay(): void {
    const { hero: h, me, realm, stage } = this;
    for (const other of this.players) {
      const { body } = other;
      if (other === me || other.fallen || Math.abs(body.z - h.z) > ELBOW_ROOM) continue;
      let dx = h.x - body.x, dy = h.y - body.y, d = Math.hypot(dx, dy);
      if (d >= ELBOW_ROOM) continue;
      // Where a friend already stands is near enough to where a tap sent this one.
      if (this.moveTarget && Math.hypot(this.moveTarget.x - body.x, this.moveTarget.y - body.y) < ELBOW_ROOM) this.moveTarget = null;
      if (d < 0.5) { dx = me.id < other.id ? -1 : 1; dy = 0; d = 1; }
      const push = Math.min(GIVE_WAY, (ELBOW_ROOM - Math.hypot(h.x - body.x, h.y - body.y)) / 2);
      const nx = h.x + (dx / d) * push, ny = h.y + (dy / d) * push;
      const free = (x: number, y: number) => realm && !stage ? this.realmSystem.walkable(x, y, h.z)
        : this.canWalkTo(x, y, false, h.z) && !this.crossesBridgeRail(h.x, h.y, x, y) && (!!stage || !this.realmSystem.blocksHero(x, y));
      if (free(nx, ny)) { h.x = nx; h.y = ny; }
      else if (free(nx, h.y)) h.x = nx;
      else if (free(h.x, ny)) h.y = ny;
    }
  }

  /** Step the hero to `(nx, ny)` on the bridge, sliding along its side when the full step would leave it. */
  private slideOnBridge(nx: number, ny: number): boolean {
    const h = this.hero;
    const rs = this.realmSystem;
    if (rs.walkable(nx, ny, h.z)) { h.x = nx; h.y = ny; return true; }
    if (rs.walkable(nx, h.y, h.z)) { h.x = nx; return true; }
    if (rs.walkable(h.x, ny, h.z)) { h.y = ny; return true; }
    return this.slipRound(nx, ny, (x, y) => rs.walkable(x, y, h.z));
  }

  /** This device's keys, stick or drag, or null when none of them is steering. */
  private deviceMoveInput(): { mx: number; my: number; dragging: boolean } | null {
    let mx = 0, my = 0;
    if (this.keys.has("ArrowLeft") || this.keys.has("KeyA")) mx -= 1;
    if (this.keys.has("ArrowRight") || this.keys.has("KeyD")) mx += 1;
    if (this.keys.has("ArrowUp") || this.keys.has("KeyW")) my += 1;
    if (this.keys.has("ArrowDown") || this.keys.has("KeyS")) my -= 1;
    if (mx !== 0 || my !== 0) return { mx, my, dragging: false };

    // A controller stick moves like a drag: analog speed, no snapping to eight directions.
    if (this.stick.x !== 0 || this.stick.y !== 0) return { mx: this.stick.x, my: this.stick.y, dragging: true };
    if (!this.dragOrigin || !this.dragCurrent || !this.dragMoved) return null;
    const dx = this.dragCurrent.x - this.dragOrigin.x;
    const dy = -(this.dragCurrent.y - this.dragOrigin.y);
    const l = Math.hypot(dx, dy);
    if (l <= 4) return { mx: 0, my: 0, dragging: false };
    const k = Math.min(1, l / 28);
    return { mx: (dx / l) * k, my: (dy / l) * k, dragging: true };
  }

  /** Resolve hero movement vector from keyboard, drag joystick, or tap-to-move waypoint. */
  private resolveHeroMoveInput(): { mx: number; my: number; dragging: boolean } {
    const h = this.hero;
    let mx = 0, my = 0;
    if (!this.isLocal) {
      const { steer } = this.me;
      if (steer.x !== 0 || steer.y !== 0) return { mx: steer.x, my: steer.y, dragging: steer.drag };
    } else if (this.players.length > 1 && this.hasModalOpen) {
      // The world goes on behind an open panel; the keys and stick are the panel's.
      return { mx: 0, my: 0, dragging: false };
    } else {
      const own = this.deviceMoveInput();
      if (own) return own;
    }
    if (this.moveTarget) {
      const routed = this.stage
        ? this.stageSystem.heroWaypoint(this.moveTarget.x, this.moveTarget.y)
        : this.realm ? this.moveTarget
        : this.bridgeWaypoint(h.x, h.y, this.moveTarget.x, this.moveTarget.y, false) || this.moveTarget;
      const dx = routed.x - h.x;
      const dy = routed.y - h.y;
      const d = Math.hypot(dx, dy);
      if (d < (!this.stage && routed === this.moveTarget ? 6 : 2)) {
        // A route waypoint on tiles is a step on the way, not the destination.
        if (!this.stage || Math.hypot(this.moveTarget.x - h.x, this.moveTarget.y - h.y) < 2) this.moveTarget = null;
      } else {
        mx = dx / d;
        my = dy / d;
      }
    }
    return { mx, my, dragging: false };
  }

  private moveHeroStep(mx: number, my: number, dragging: boolean): void {
    const h = this.hero;
    const spec = HERO_SPECS[this.heroClass];
    const startX = h.x, startY = h.y;
    const l = Math.hypot(mx, my) || 1;
    if (l > 1) { mx /= l; my /= l; }
    const chillSlow = this.cave ? 1 : 1 - this.chill * 0.22;
    const roadBonus = this.armor === "trailcoat" && this.legendaryOutfit ? 1.2 : 1.12;
    const spd = spec.speed * this.heroSpeedMult * chillSlow * (this.isDirtPath(h.x, h.y) ? roadBonus : 1);
    const nx = this.cave ? h.x + mx * spd : clamp(h.x + mx * spd, -WORLD_R, WORLD_R);
    const ny = this.cave ? h.y + my * spd : clamp(h.y + my * spd, -WORLD_R, WORLD_R);
    if (!this.trySlideHero(nx, ny, dragging && !this.cave)) this.moveTarget = null;
    h.yaw = Math.atan2(mx, my);
    h.walkPhase += 0.28 * Math.min(1, Math.hypot(h.x - startX, h.y - startY) / spd);
  }

  /** Attempt to move hero to `(nx, ny)`, sliding along bridge mouths or single axes on collision. */
  private trySlideHero(nx: number, ny: number, allowBridgeSlide: boolean): boolean {
    const h = this.hero;
    // The World Tree's root stands on the rim from Act II: walk round it, or in at its door.
    if (!this.cave && this.realmSystem.blocksHero(nx, ny) && !this.realmSystem.blocksHero(h.x, h.y)) {
      if (!this.realmSystem.blocksHero(nx, h.y) && this.canWalkTo(nx, h.y, false, h.z)) { h.x = nx; return true; }
      if (!this.realmSystem.blocksHero(h.x, ny) && this.canWalkTo(h.x, ny, false, h.z)) { h.y = ny; return true; }
      return false;
    }
    if (this.canWalkTo(nx, ny, false, h.z) && !this.crossesBridgeRail(h.x, h.y, nx, ny)) {
      h.x = nx; h.y = ny; return true;
    }
    if (allowBridgeSlide) {
      const aroundMouth = this.slideAroundBridgeMouth(h.x, h.y, nx - h.x, ny - h.y);
      if (aroundMouth) { h.x = aroundMouth.x; h.y = aroundMouth.y; return true; }
    }
    if (this.canWalkTo(nx, h.y, false, h.z) && !this.crossesBridgeRail(h.x, h.y, nx, h.y)) {
      h.x = nx; return true;
    }
    if (this.canWalkTo(h.x, ny, false, h.z) && !this.crossesBridgeRail(h.x, h.y, h.x, ny)) {
      h.y = ny; return true;
    }
    return !!this.stage && this.slipRound(nx, ny, (x, y) => this.canWalkTo(x, y, false, h.z));
  }

  /**
   * Against something round neither axis is free, and a tapped walk would stop there. Turn it along
   * the edge instead, never so far that it stops gaining on where it was going.
   */
  private slipRound(nx: number, ny: number, open: (x: number, y: number) => boolean): boolean {
    if (!this.moveTarget) return false;
    const h = this.hero, dx = nx - h.x, dy = ny - h.y;
    for (const turn of [0.7, -0.7, 1.05, -1.05, 1.35, -1.35]) {
      const c = Math.cos(turn), n = Math.sin(turn), x = h.x + dx * c - dy * n, y = h.y + dx * n + dy * c;
      if (open(x, y)) { h.x = x; h.y = y; return true; }
    }
    return false;
  }

  private updateHeroZone(): void {
    const zone = this.cave ? this.currentZone : this.zoneAt(this.hero.x, this.hero.y);
    if (zone === this.currentZone) return;
    this.currentZone = zone;
    if (this.me === this.local && zone !== "clearing" && zone !== "woods") {
      const npc = this.npcs.find((n) => n.zone === zone);
      if (npc) this.banner(`ENTERED ${npc.zoneLabel} · ${npc.name}'S FIRE AHEAD`, npc.accent);
    }
  }

  /** What only one player is told: shown here, or sent to a friend's own screen. A hero nobody holds needs no telling. */
  private tell(news: PlayerNews): void {
    if (!this.isLocal) { this.me.remote?.tell(news); return; }
    if ("card" in news) this.openStoryCard(news.card);
    else {
      const npc = this.npcs.find(n => n.id === news.unlock);
      if (npc) this.npcUnlock = { npc, reward: news.reward };
      this.keys.clear();
      this.moveTarget = null;
      this.cancel();
    }
  }

  private tryHeroAutoAttack(idle: boolean): void {
    const h = this.hero;
    const nearEnemy = this.enemies.find(
      (e) =>
        e.hp > 0 &&
        !(this.heroClass === "melee" && outOfBladeReach(e)) &&
        Math.hypot(e.x - h.x, e.y - h.y) <= this.heroAttackRange * 0.92 &&
        this.hasClearAttackLine(e.x, e.y),
    );
    if (nearEnemy) {
      this.performAction(nearEnemy.x, nearEnemy.y);
    } else if (idle) {
      const nearTree = this.trees.find((tr) => tr.respawnTimer === 0 && Math.hypot(tr.x - h.x, tr.y - h.y) <= 34);
      if (nearTree) this.performAction(nearTree.x, nearTree.y);
    }
  }

  /** Spawn a friendly penguin from the river/woods to come cozy up by the campfire. */
  spawnPenguin(): Penguin {
    return this.penguinSystem.spawn();
  }

  private hasClearAttackLine(x: number, y: number): boolean {
    return this.stageSystem.lineIsClear(this.hero.x, this.hero.y, x, y);
  }

  /** Whether a cave or realm tile lets a walker through: no solid body, pit, shut gate or flood on it. */
  stageTileOpen(column: number, row: number): boolean { return this.stageSystem.tileOpen(column, row); }
  /** The cavern chamber the hero stands in; -1 on the way between two. */
  get heroChamber(): number { return this.caveMode.chamber; }
  /** Changes whenever a gate of the cavern does. */
  get stageGates(): string { return this.caveMode.gateStamp(); }

  /** `z` is the walker's height in the cavern: it decides whether a bridge deck or the passage under it is underfoot. */
  canWalkTo(x: number, y: number, climber = false, z?: number): boolean {
    const stage = this.stage;
    if (stage) {
      const { sluice } = stage;
      if (!sluice.drained && sluice.crossingTiles.has(caveTileKey(x, y))) return false;
      return !this.stageSystem.solidAt(x, y, true, !climber, true, z);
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
    for (const r of rocksNear(this.rocks, x, y)) if (Math.hypot(x - r.x, y - r.y) < rockRadius(r)) return false;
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
  private knockHeroDown(x: number, y: number): void {
    const quickRecovery = (this.cave && this.armor === "delver") || (this.armor === "hearthplate" && this.legendaryOutfit);
    const duration = quickRecovery ? 30 : 45;
    this.foeSystem.knockHeroDown(x, y, duration);
  }
  private stepEnemies(): void { this.foeSystem.stepEnemies(); }
  /** A foe's blow lands on the hero. True when it ends the run. */
  private strikeHero(damage: number, shake = 2.5): boolean { return this.foeSystem.strikeHero(damage, shake); }

  private endRun(reason: string, focus: "hero" | "fire"): void {
    if (this.shared && focus === "hero") {
      if (this.fallInGroup()) return;
      reason = "THE FELLOWSHIP HAS FALLEN";
    }
    if (this.cave) {
      this.beginHeroFall();
      return;
    }
    // Up the World Tree the run goes on too; the step that called this ends in a fall.
    if (this.realm && focus === "hero") return;
    this.state = "over";
    // Losing ends the saved run too, before the death screen shows.
    this.dawnSave = null;
    const mastered = this.masteredClasses.size ? Array.from(this.masteredClasses) : undefined;
    // Losing with friends leaves the player's own saved run alone.
    if (this.players.length === 1) this.pendingSave = this.valhallaReached || mastered
      ? { v: SAVE_VERSION, kind: "record", ...(this.valhallaReached ? { valhalla: true as const } : {}), ...(mastered ? { mastered } : {}) }
      : null;
    this.bannerText = reason;
    this.bannerColor = "#ff4d6d";
    this.overFocus = focus;
    this.overAt = this.t;
    this.events.push("over", "sting-gameover");
  }
}
