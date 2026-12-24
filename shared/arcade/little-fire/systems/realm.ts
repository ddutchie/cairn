/**
 * The World Tree and its first realm, the Bifröst.
 *
 * The fire rule: the hearth never leaves the valley. Entering the tree is free:
 * the valley stands still while the hero is inside, as it does for a cavern trip
 * (`suspendSurface`), and the hero wakes in a dream of their own camp at the
 * tree's roots. There the hearth's reflection burns, fed by the real fire, and
 * the hero takes an ember from it into the lantern (`EMBER_STEP` at a time, up
 * to `EMBER_MAX`, never leaving the real hearth under `HEARTH_KEEP`). Out on the
 * Bifröst the ember is everything: its fuel is the time the hero has, and its
 * glow is how much of the bridge of light they can see. If it goes out, the
 * bridge goes with it and the hero wakes by the hearth, which has only lost
 * what was taken. Reaching Heimdall with fire left brings the rest home, with
 * his gifts. Walking back out through the camp's doorway returns the ember.
 * A trip into the tree can never put the hearth out.
 *
 * The tree's root opens on the rim from `ROOT_DAY` (Act II). Each day the hero
 * picks one expedition: the cavern or the bridge (they share `caveAttempted`,
 * spent on the first step onto the bridge, not at the door).
 */
import { mulberry32 } from "../../pixel/terrain";
import {
  bTrail, branchSpot, BRIDGE_LEN, bridgePoint, deckZ, DREAM, DREAM_DOOR, HEIMDALL_REACH, HEIMDALL_Y, holeAt, inDreamCamp,
  onBridge, POSTS, postAt, postSpot, RATATOSKR, REALM_BRANCHES, spanAt, type RealmBranch,
} from "../bifrost";
import {
  HVERGELMIR_REACH, HVERGELMIR_Y, hvergelmirSpot, inSpring, nCenterX, nFloorZ, NIFLHEIM_LEN, nStretchAt, onIce,
  nTrail, onNiflheim,
} from "../niflheim";
import { GIANTS, giantSpot, HALL_REACH, HALL_Y, hallSpot, jCenterX, jFloorZ, onJotunheim } from "../jotunheim";
import {
  FORGES, forgeSpot, GATES_Y, nearLitForge, onSvartalfheim, sTrail, sCenterX, SMITH_REACH, SMITH_Y, smithSpot,
} from "../svartalfheim";
import { mCenterX, mTrail, nearVent, onMuspelheim, SURTR_REACH, SURTR_Y, surtrSpot } from "../muspelheim";
import { hCenterX, hTrail, HEL_PACT_Y, HEL_REACH, HEL_Y, helSpot, onHelheim } from "../helheim";
import { inValhalla } from "../oaths";
import { BURN_DAY, CAVE_FALL_HP, WORLD_R } from "../tuning";
import type { Enemy, StoryCard } from "../sim";
import { FOES } from "../foes";
import { GREYBOX, GREYBOX_FOES } from "../greybox";
import type { TileStage } from "../stage";
import { buildStage, type StageMark, type StagePlan } from "../stage-plan";
import type { SimCtx } from "./ctx";

/** The day the World Tree's root opens: dawn of Act II. */
export const ROOT_DAY = 4;
/** Fuel each take at the reflected hearth moves into the lantern, and the most the lantern holds. */
export const EMBER_STEP = 10;
export const EMBER_MAX = 30;
/** The real hearth must keep at least this much after a take. */
export const HEARTH_KEEP = 35;
/** How close the hero must stand to the root to enter, to the reflected hearth to take, to the doorway to leave, or to Ratatoskr / a branch. */
const ROOT_REACH = 42;
const HEARTH_REACH = 44;
const DOOR_REACH = 36;
const RATATOSKR_REACH = 36;
const BRANCH_REACH = 34;

/** Ratatoskr's rotating gossip between the eagle at the top and the serpent at the roots. */
const RATATOSKR_GOSSIP: readonly string[] = [
  "RATATOSKR SAYS THE EAGLE THINKS YOUR FIRE IS SMALL. THE SERPENT THINKS IT IS SMALLER.",
  "THE EAGLE SENT WORD: WATCH THE GAPS. THE SERPENT HOPES YOU DO NOT.",
  "NIDHOGGR GNAWS AT THE ROOTS BELOW, BUT HE STILL FLINCHES FROM A BRIGHT LANTERN.",
  "THE EAGLE COUNTED THE SNUFFERS ON THE BRIDGE. HE LAUGHED BEFORE HE FINISHED.",
  "BRING BACK FIRE, NOT ASH. BOTH ENDS OF THE TREE ARE KEEPING SCORE.",
  "THE OLD KEEPER CLIMBED FURTHER THAN YOU HAVE. STILL, YOU MADE IT PAST THE DOOR.",
];
/** The ember's steady burn on the bridge, per tick (0.25 fuel a second). */
export const EMBER_DRAIN = 0.25 / 60;
/** Niflheim's cold drains the ember twice as fast as the Bifröst. */
export const NIFLHEIM_DRAIN = EMBER_DRAIN * 2;
/** The day Niflheim's branch opens in Act II. */
export const NIFLHEIM_DAY = 5;
/** Blizzard gusts in Niflheim's last stretch tear off more fuel than void gusts. */
export const BLIZZARD_GUST_COST = 4;
/** Rime resin lowers tonight's hearth burn rate by 25%. */
export const RIME_RESIN_BURN = 0.75;
/** The day Jötunheim's branch opens in Act III. */
export const JOTUNHEIM_DAY = 7;
/** Shuttered lantern glow radius and burn multiplier in Jötunheim. */
export const SHUTTER_LIGHT = 36;
export const SHUTTER_DRAIN_MULT = 0.5;
/** Sleeping giant slam telegraph ticks, radius, and ember cost on hit. */
export const GIANT_SLAM_WARN = 90;
export const GIANT_SLAM_RADIUS = 56;
export const GIANT_SLAM_COST = 5;
/** Permanent hearth capacity with the Giant's Hearthstone. */
export const HEARTHSTONE_MAX_FUEL = 115;
/** The day Svartalfheim's branch opens in Act III. */
export const SVARTALFHEIM_DAY = 7;
/** How close the hero must stand to light a cold dwarf forge. */
const FORGE_REACH = 42;
/** Damage multiplier for gusts and brute bites with the Dwarf-forged Grate (30% less). */
export const GRATE_DAMAGE_MULT = 0.7;
/** The day Muspelheim's branch opens in Act IV. */
export const MUSPELHEIM_DAY = 10;
/** Passive heat gained in Muspelheim per tick, extra near lava vents, and spark vent cost. */
export const MUSPEL_GAIN = 0.55 / 60;
export const VENT_GAIN = 3.2 / 60;
export const VENT_SPARK_COST = 6;
export const VENT_MIN = VENT_SPARK_COST + 4;
export const FLARE_LIMIT = 90;
/** The day Helheim opens from the cavern's deepest chamber (Act IV). */
export const HELHEIM_DAY = 10;
/** Ember fuel traded to Hel for lost supplies at Hel's Hall. */
export const HEL_BARGAIN_COST = 8;
/** Lighting a rune post costs this much of the ember. */
export const POST_COST = 2;
/** How close the hero must stand to light a post, and the warm ring of a lit one. */
const POST_REACH = 38;
const POST_WARMTH = 42;
/** A missed step through a hole: the light catches the hero at the last post, for this much ember. */
export const CATCH_COST = 4;
const CATCH_TICKS = 44;
/** Void gusts: the warning before one lands, the fuel it tears off, and the gap between them. */
export const VOID_GUST_WARN = 120;
export const WIND_RUN_TICKS = 115;
export const VOID_GUST_COST = 3;
const VOID_GUST_GAP = 300;
const VOID_GUST_SPREAD = 240;
/** Snuffers: how fast they drift, how close they latch, and what they drink while latched (1 fuel a second). */
const SNUFFER_SPEED = 0.95;
const SNUFFER_LATCH = 12;
export const SNUFFER_DRAIN = 1 / 60;
/** A rainbow shard: what it gives the hearth when it comes home. */
export const SHARD_FUEL = 36;
/** Heimdall's horn: the share of tonight's raiders who still come. */
export const HORN_RAIDERS = 0.67;

/** The ember's light on the bridge, from its fuel. */
export function emberLight(fuel: number): number {
  return fuel <= 0 ? 0 : 46 + fuel * 5.2;
}

/** Heimdall's judgement of an ember that arrives with `fuel`, with `lit` posts lit this run: 1 to 3. */
export function giftTier(fuel: number, lit: number): 1 | 2 | 3 {
  const base = fuel >= 12 ? 3 : fuel >= 6 ? 2 : 1;
  return Math.min(3, base + (lit >= 3 ? 1 : 0)) as 1 | 2 | 3;
}

/** A climb in progress. */
export interface RealmState {
  kind: "bifrost" | "niflheim" | "jotunheim" | "svartalfheim" | "muspelheim" | "helheim" | "greybox";
  /** Tile ground, for a realm built of rooms: it walks, fights and draws as a cavern does. */
  stage?: TileStage;
  /** The stage's marks by letter, as its plan names them. */
  marks?: ReadonlyMap<string, readonly StageMark[]>;
  /** Jötunheim: whether the lantern shutter is closed (dimmer glow, half drain, stealth). */
  shuttered?: boolean;
  /** Jötunheim: active slam warning countdowns keyed by giant id. */
  giantSlams?: Record<number, number>;
  /** Jötunheim: how many times a sleeping giant was woken this trip. */
  giantWakes?: number;
  /** Svartalfheim: which forges have been lit and which gates are open. */
  litForges?: boolean[];
  openGates?: boolean[];
  /** Muspelheim: active flare timer and count of flares this trip. */
  flareTicks?: number;
  flares?: number;
  ventAt?: number;
  /** Fuel in the lantern, and the most it has held this trip (the HUD's bar). */
  ember: number;
  emberMax: number;
  /** Fuel taken from the hearth this trip, and whether the hero has stepped onto the bridge yet. */
  taken: number;
  crossed: boolean;
  /** Where a missed step puts the hero back: the start, or the last post they stood at. */
  safeY: number;
  /** Spans whose snuffers have risen already. */
  risen: number[];
  /** Ticks to the next void gust, and the warning before it lands. */
  gustCd: number;
  gustWarn: number;
  windRun?: number;
  springGift?: boolean;
  /** A missed step being caught: ticks left, and the post it carries the hero to. */
  catchT: number;
  catchY: number;
  /** Ticks since the climb began (the arrival fades in). */
  t: number;
  /** Niflheim rime-ice glide velocity. */
  iceVx?: number;
  iceVy?: number;
  /** Niflheim frost-wraith chill slow ticks remaining. */
  chillTimer?: number;
  /** Svartalfheim gate vertical lift progress (0 = closed, 1 = raised into ceiling). */
  gateLift?: number[];
  /** Svartalfheim falling slag telegraphs in Halls 2 & 3. */
  slag?: { x: number; y: number; timer: number; max: number }[];
  slagCd?: number;
  /** Hel's Hall bargain choice prompt open. */
  helBargain?: boolean;
  pact?: "wood" | "fire";
}

/** What Heimdall gave today: it takes effect tonight. */
export interface RealmGift {
  day: number;
  tier: 1 | 2 | 3;
  /** Where tonight's raiders come from (radians, as the night's spawn bearing). */
  bearing: number;
}

/** Summary of the hero's most recent realm trip, for Ratatoskr to tease about. */
export interface LastTrip {
  destination?: RealmState["kind"];
  cause?: "cold" | "flare" | "empty" | "blow";
  gained?: number;
  gift?: string;
  outcome: "heimdall" | "fell";
  emberLeft: number;
  day: number;
}

/** What the realm keeps between climbs, and saves. */
export interface RealmSave {
  litPosts?: number[];
  climbs?: number;
  gift?: RealmGift;
  lastTrip?: LastTrip;
  ratatoskrTalked?: number;
  rimeResinDay?: number;
  niflheimCleared?: boolean;
  jotunheimCleared?: boolean;
  hasHearthstone?: boolean;
  svartalfheimCleared?: boolean;
  hasGrate?: boolean;
  muspelheimCleared?: boolean;
  muspelCoalUsed?: boolean;
  fewestFlares?: number;
  fewestWakes?: number;
  helheimCleared?: boolean;
  lastFallWood?: number;
}

export type RealmCtx = Pick<SimCtx,
  | "addScore" | "banner" | "burst" | "calm" | "canWalkTo" | "caveAttempted" | "caveEntrances" | "day" | "enemies" | "events"
  | "fire" | "groundHeight" | "hasOath" | "hero" | "nextId" | "particles" | "phase" | "pops" | "rand" | "riverCenterY" | "riverHalfWidth"
  | "rocks" | "seed" | "shake" | "soundAt" | "state" | "suspendSurface" | "surfaceZ" | "tellStory" | "trees" | "village"
  | "resetRoutes" | "spawnWaveEnemy" | "stepEnemies" | "stepTraps" | "t" | "stepProjectiles" | "stepParticles"> & {
  /** Moves the hero on the bridge (input, dash, auto-attack), as `stepHero` does on the surface. */
  readonly stepRealmHero: () => void;
  readonly openStoryCard: (card: StoryCard) => void;
  /** Clears held keys, drags and a walk target, so nothing carries across a scene change. */
  readonly clearMovementInput: () => void;
};

export class RealmSystem {
  /** The World Tree's root on the rim: placed with the world, open from `ROOT_DAY`. */
  root: { x: number; y: number; z: number } | null = null;
  /** The climb in progress, if any. */
  realm: RealmState | null = null;
  /** Rune posts lit this run (they stay lit, so later crossings are brighter). */
  litPosts: boolean[] = POSTS.map(() => false);
  /** Climbs this run, and Heimdall's gift for tonight. */
  climbs = 0;
  gift: RealmGift | null = null;
  /** Most recent realm crossing outcome, for Ratatoskr's teasing lines. */
  lastTrip: LastTrip | null = null;
  /** Number of times the hero has spoken to Ratatoskr this run. */
  ratatoskrTalked = 0;
  /** Day on which Rime Resin was brought home from Niflheim (burns 25% slower that night). */
  rimeResinDay: number | null = null;
  /** Whether the hero has reached Hvergelmir at least once this run (camp keepsake). */
  niflheimCleared = false;
  /** Whether the hero has visited the Giant's Hall this run (camp keepsake). */
  jotunheimCleared = false;
  /** Giant's Hearthstone permanent relic: raises `fire.maxFuel` to 115. */
  hasHearthstone = false;
  /** Whether the hero has visited the Master Smith this run (camp keepsake). */
  svartalfheimCleared = false;
  /** Dwarf-forged Grate permanent relic: gusts & brute bites take 30% less fuel. */
  hasGrate = false;
  /** Whether the hero has reached Surtr's Gate this run (camp keepsake). */
  muspelheimCleared = false;
  /** Whether the once-per-run Muspel Coal has already filled the hearth. */
  muspelCoalUsed = false;
  coalAt = -Infinity;
  fewestFlares?: number;
  fewestWakes?: number;
  /** Whether the hero has bargained with Hel this run. */
  helheimCleared = false;
  /** Wood lost in the hero's most recent cavern fall, offered back by Hel. */
  lastFallWood = 0;
  private restoreSurface: (() => void) | null = null;

  /** Record wood lost during a cavern fall so Hel can offer to return it. */
  recordCaveFall(wood: number): void {
    if (wood > 0) this.lastFallWood = wood;
  }

  /** Whether Hel's bargain choice modal is open at Hel's Hall. */
  get helBargainOpen(): boolean {
    return this.realm?.kind === "helheim" && !!this.realm.helBargain;
  }

  constructor(private readonly ctx: RealmCtx) {}

  /** A new run while climbing: put the valley back first, then forget the climb. */
  abandon(): void {
    this.restoreSurface?.();
    this.reset();
  }

  /** A new run: no climb, no posts lit. The root is placed again with the world. */
  reset(): void {
    this.realm = null;
    this.restoreSurface = null;
    this.litPosts = POSTS.map(() => false);
    this.climbs = 0;
    this.gift = null;
    this.lastTrip = null;
    this.ratatoskrTalked = 0;
    this.rimeResinDay = null;
    this.niflheimCleared = false;
    this.jotunheimCleared = false;
    this.hasHearthstone = false;
    this.svartalfheimCleared = false;
    this.hasGrate = false;
    this.muspelheimCleared = false;
    this.muspelCoalUsed = false;
    this.coalAt = -Infinity;
    this.fewestFlares = this.fewestWakes = undefined;
    this.helheimCleared = false;
    this.lastFallWood = 0;
  }

  /**
   * Find the root a clear spot on the rim, on a compass axis away from the cave
   * mouths (which sit on the diagonals) and the village. It draws from its own
   * seeded roll and moves nothing, so the valley is laid out as before.
   */
  placeRoot(): void {
    const roll = mulberry32(this.ctx.seed ^ 0x59474452);
    const start = Math.floor(roll() * 4);
    const village = this.ctx.village;
    for (let tries = 0; tries < 48; tries++) {
      const axis = (start + tries) % 4;
      const a = axis * Math.PI / 2 + (roll() - 0.5) * 0.5;
      const r = WORLD_R * (0.7 + roll() * 0.16);
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      if (!this.clearAt(x, y)) continue;
      if (village && Math.hypot(x - village.x, y - village.y) < 260) continue;
      if (this.ctx.caveEntrances.some(c => Math.hypot(c.x - x, c.y - y) < 220)) continue;
      this.root = { x, y, z: this.ctx.groundHeight(x, y) };
      return;
    }
    this.root = null;
  }

  /** Walkable ground with room round it for the root's arch: no water, trunks or rocks. */
  private clearAt(x: number, y: number): boolean {
    if (Math.abs(y - this.ctx.riverCenterY(x)) < this.ctx.riverHalfWidth(x) + 40) return false;
    for (const [dx, dy] of [[0, 0], [0, -26], [22, 0], [-22, 0], [0, 22]]) {
      if (!this.ctx.canWalkTo(x + dx, y + dy)) return false;
    }
    if (this.ctx.trees.some(t => Math.hypot(t.x - x, t.y - y) < 38)) return false;
    return !this.ctx.rocks.some(r => r.kind !== "flower" && Math.hypot(r.x - x, r.y - y) < 34);
  }

  /**
   * The root's arch and trunk stop the hero (from Act II, when it breaks
   * through). Only the hero: foes and the valley's other walkers are untouched.
   */
  blocksHero(x: number, y: number): boolean {
    const root = this.root;
    if (!root || this.ctx.day < ROOT_DAY || Math.abs(x - root.x) > 90 || Math.abs(y - root.y) > 90) return false;
    // The doorway always faces south (local −y toward the camera).
    const lx = x - root.x;
    const ly = y - root.y;
    if (Math.hypot(lx - 2, ly - 52) < 36) return true;
    return Math.abs(lx) > 13 && Math.abs(lx) < 36 && ly > -2 && ly < 20;
  }

  /** The root is there and open today (from Act II), whether or not the hero can climb now. */
  get rootOpen(): boolean {
    return !!this.root && this.ctx.day >= ROOT_DAY && this.ctx.state === "play";
  }

  /** The hero stands at the open root by day. */
  get nearRoot(): boolean {
    const root = this.root;
    return this.rootOpen && !this.realm && this.ctx.phase === "day" && !!root &&
      Math.hypot(this.ctx.hero.x - root.x, this.ctx.hero.y - root.y) <= ROOT_REACH;
  }

  /** Why the hero at the root can't go in, or null when they can. */
  get climbBlocked(): "used" | null {
    return this.ctx.caveAttempted ? "used" : null;
  }

  get canClimb(): boolean {
    return this.nearRoot && this.climbBlocked === null;
  }

  /** Go into the tree: the valley stands still and the hero wakes in the dream camp. It costs no fire. */
  climb(): boolean {
    if (!this.canClimb) return false;
    this.climbs++;
    this.restoreSurface = this.ctx.suspendSurface((this.ctx.seed ^ Math.imul(this.climbs, 0x2c1b3c6d) ^ 0x42494652) >>> 0);
    this.realm = {
      kind: "bifrost", ember: 0, emberMax: 0, taken: 0, crossed: false, safeY: 30, risen: [],
      gustCd: VOID_GUST_GAP, gustWarn: 0, catchT: 0, catchY: 30, t: 0,
    };
    Object.assign(this.ctx.hero, {
      x: DREAM_DOOR.x + 24, y: DREAM_DOOR.y, z: 0, yaw: Math.PI / 2, vx: 0, vy: 0,
      dashTimer: 0, knockdownTimer: 0, knockVx: 0, knockVy: 0, hurtTimer: 0,
    });
    this.ctx.clearMovementInput();
    this.ctx.events.push("sting-cave");
    this.ctx.banner("THE ROOTS OF THE WORLD TREE", "#c8b4ff");
    return true;
  }

  // ── In the dream camp ─────────────────────────────────────────────────────

  /** Whether the hero is in the dream camp or on its branch (not yet out on the bridge or in another realm). */
  get inCamp(): boolean {
    return !!this.realm && this.realm.kind === "bifrost" && this.ctx.hero.y < 0;
  }

  /** Where the hero may walk inside the tree. */
  floorZ(y: number): number {
    switch (this.realm?.kind) {
      case "niflheim": return nFloorZ(y);
      case "jotunheim": return jFloorZ(y);
      case "bifrost": return deckZ(y);
      default: return 0;
    }
  }

  /** `z` is the walker's height: on tile ground it picks a deck or the floor under it. */
  walkable(x: number, y: number, z?: number): boolean {
    if (this.realm?.stage) return this.ctx.canWalkTo(x, y, false, z);
    if (this.realm?.kind === "niflheim") return onNiflheim(x, y);
    if (this.realm?.kind === "jotunheim") return onJotunheim(x, y);
    if (this.realm?.kind === "svartalfheim") return onSvartalfheim(x, y, this.realm.openGates ?? [], this.realm.gateLift);
    if (this.realm?.kind === "muspelheim") return onMuspelheim(x, y);
    if (this.realm?.kind === "helheim") return onHelheim(x, y);
    if (inDreamCamp(x, y)) return true;
    if (!onBridge(x, y)) return false;
    return y < 0 || (this.realm?.ember ?? 0) > 0;
  }

  /** Enter Helheim from below (the cavern's deepest chamber, Act IV). Never revives a dead hearth. */
  enterHelheim(emberStart = 20): boolean {
    if (this.realm || this.ctx.day < HELHEIM_DAY || !this.ctx.fire.lit || this.ctx.fire.fuel <= 0) return false;
    const take = Math.max(0, Math.min(emberStart, Math.max(0, this.ctx.fire.fuel - HEARTH_KEEP)));
    if (take <= 0) return false;
    this.climbs++;
    this.ctx.fire.fuel -= take;
    this.setLevel();
    this.restoreSurface = this.ctx.suspendSurface((this.ctx.seed ^ Math.imul(this.climbs, 0x2c1b3c6d) ^ 0x48454c48) >>> 0);
    this.realm = {
      kind: "helheim", ember: take, emberMax: take, taken: take, crossed: true, safeY: 0, risen: [],
      gustCd: 0, gustWarn: 0, catchT: 0, catchY: 0, t: 0,
    };
    this.ctx.enemies.length = 0;
    Object.assign(this.ctx.hero, { x: hCenterX(18), y: 18, z: 0, yaw: 0, vx: 0, vy: 0, dashTimer: 0 });
    this.ctx.clearMovementInput();
    this.ctx.banner("HELHEIM · ONLY YOUR LANTERN REACHES HERE", "#9b8ac4");
    return true;
  }

  /** The hero stands beside Muspelheim's branch in the dream camp. */
  get atMuspelheimBranch(): boolean {
    return this.nearBranch?.id === "muspelheim";
  }

  get muspelheimBlocked(): "locked" | "used" | "ember" | null {
    if (this.ctx.day < MUSPELHEIM_DAY) return "locked";
    if (this.ctx.caveAttempted) return "used";
    if ((this.realm?.ember ?? 0) <= 0) return "ember";
    return null;
  }

  get canReturnShare(): boolean {
    return this.atMuspelheimBranch && !this.muspelheimBlocked && this.realm!.ember >= 2 * EMBER_STEP;
  }

  returnShare(): boolean {
    if (!this.canReturnShare) return false;
    const r = this.realm!;
    r.ember -= EMBER_STEP;
    r.taken -= EMBER_STEP;
    r.emberMax = r.ember;
    this.ctx.fire.fuel = Math.min(this.ctx.fire.maxFuel, this.ctx.fire.fuel + EMBER_STEP);
    this.setLevel();
    this.ctx.events.push("feed");
    return true;
  }

  /** Enter Muspelheim from the dream camp's ember branch (spends today's expedition). */
  enterMuspelheim(): boolean {
    const r = this.realm;
    if (!r || !this.inCamp || this.muspelheimBlocked !== null) return false;
    r.kind = "muspelheim";
    r.crossed = true;
    r.flareTicks = 0;
    r.flares = 0;
    r.emberMax = EMBER_MAX;
    this.ctx.caveAttempted = true;
    this.ctx.enemies.length = 0;
    Object.assign(this.ctx.hero, { x: mCenterX(18), y: 18, z: 0, yaw: 0, vx: 0, vy: 0, dashTimer: 0 });
    this.ctx.clearMovementInput();
    this.ctx.banner("MUSPELHEIM · VENT SPARKS TO STAY BELOW 30", "#ff7248");
    return true;
  }

  /** Spend sparks intentionally in Muspelheim to keep the lantern below its flare limit and knock back chasers. */
  ventSpark(): boolean {
    const r = this.realm;
    if (!r || r.kind !== "muspelheim") return false;
    if (r.ember < VENT_MIN) return false;
    const before = r.ember;
    r.ember -= VENT_SPARK_COST;
    r.ventAt = r.t;
    r.flareTicks = 0;
    const h = this.ctx.hero;
    this.ctx.burst(h.x, h.y, h.z + 12, "#ff7248", 18);
    this.ctx.events.push("fire-sputter");
    let knocked = 0;
    for (let i = this.ctx.enemies.length - 1; i >= 0; i--) {
      const e = this.ctx.enemies[i];
      const dx = e.x - h.x, dy = e.y - h.y, d = Math.hypot(dx, dy);
      if (d <= 80) {
        const nx = d > 0.1 ? dx / d : 0, ny = d > 0.1 ? dy / d : 1;
        e.x += nx * 36;
        e.y += ny * 36;
        e.hitFlash = 8;
        e.hp -= 12;
        if (e.hp <= 0) {
          this.ctx.burst(e.x, e.y, e.z + 10, "#ff7248", 14);
          this.ctx.enemies.splice(i, 1);
        }
        knocked++;
      }
    }
    this.ctx.pops.push({
      text: knocked > 0 ? `-${Math.round(before - r.ember)} HEAT · SPARK BLAST` : `-${Math.round(before - r.ember)} HEAT`,
      color: "#ffb347", x: h.x, y: h.y, z: h.z + 28, life: 45,
    });
    return true;
  }

  /** The hero stands beside Svartalfheim's branch in the dream camp. */
  get atSvartalfheimBranch(): boolean {
    return this.nearBranch?.id === "svartalfheim";
  }

  get svartalfheimBlocked(): "locked" | "used" | "ember" | null {
    if (this.ctx.day < SVARTALFHEIM_DAY) return "locked";
    if (this.ctx.caveAttempted) return "used";
    if ((this.realm?.ember ?? 0) <= 0) return "ember";
    return null;
  }

  // ── On tile ground ────────────────────────────────────────────────────────

  /** Swap the ground under the hero for a realm's rooms, at its `@`. */
  private enterStage(r: RealmState, plan: StagePlan): void {
    Object.assign(r, buildStage(plan));
    this.ctx.resetRoutes();
    this.ctx.enemies.length = 0;
    Object.assign(this.ctx.hero, r.marks!.get("@")![0], { yaw: 0, vx: 0, vy: 0, dashTimer: 0 });
    this.ctx.clearMovementInput();
  }

  /** One tick of moving and fighting on tiles. False when a blow or a trap ended the trip. */
  private stepStage(r: RealmState): boolean {
    r.t++;
    this.ctx.stepRealmHero();
    this.ctx.stepProjectiles();
    this.ctx.stepEnemies();
    if (this.ctx.hero.hp > 0) this.ctx.stepTraps();
    this.ctx.stepParticles();
    return this.realm === r && this.ctx.hero.hp > 0;
  }

  /** The grey-box room (see `greybox.ts`), from the dream camp. */
  enterGreybox(): boolean {
    const r = this.realm;
    if (!r || !this.inCamp || r.ember <= 0) return false;
    r.kind = "greybox";
    r.crossed = true;
    this.enterStage(r, GREYBOX);
    for (const [mark, kind] of Object.entries(GREYBOX_FOES)) {
      for (const at of r.marks!.get(mark) ?? []) {
        const foe = this.ctx.spawnWaveEnemy(kind);
        Object.assign(foe, at, { z: at.z + (FOES[kind].flies ?? 0) });
      }
    }
    return true;
  }

  private stepGreybox(r: RealmState): void {
    if (!this.stepStage(r)) return;
    r.ember -= EMBER_DRAIN;
    if (r.ember <= 0) { this.emberOut(); return; }
    const out = r.marks!.get("X")![0], h = this.ctx.hero;
    if (!this.ctx.enemies.some(e => e.hp > 0) && Math.hypot(h.x - out.x, h.y - out.y) < 18) this.leave("out");
  }

  /** Enter Svartalfheim from the dream camp's forge branch (spends today's expedition). */
  enterSvartalfheim(): boolean {
    const r = this.realm;
    if (!r || !this.inCamp || this.svartalfheimBlocked !== null) return false;
    r.kind = "svartalfheim";
    r.crossed = true;
    r.litForges = FORGES.map(() => false);
    r.openGates = GATES_Y.map(() => false);
    r.emberMax = Math.max(r.emberMax, r.ember);
    this.ctx.caveAttempted = true;
    this.ctx.enemies.length = 0;
    Object.assign(this.ctx.hero, { x: sCenterX(18), y: 18, z: 0, yaw: 0, vx: 0, vy: 0, dashTimer: 0 });
    this.ctx.clearMovementInput();
    this.ctx.banner("SVARTALFHEIM · LIGHT THE FORGES TO OPEN THE GATES", "#ffa85c");
    return true;
  }

  /** Nearby unlit dwarf forge id, or -1. */
  get forgeToLight(): number {
    const r = this.realm;
    if (!r || r.kind !== "svartalfheim") return -1;
    const h = this.ctx.hero;
    const lit = r.litForges ?? [];
    let nearest = -1, reach = FORGE_REACH;
    for (const f of FORGES) {
      if (lit[f.id] || r.openGates?.[f.opensGate]) continue;
      const p = forgeSpot(f);
      const d = Math.hypot(p.x - h.x, p.y - h.y);
      if (d < reach) { nearest = f.id; reach = d; }
    }
    return nearest;
  }

  get canLightForge(): boolean {
    const i = this.forgeToLight;
    if (i < 0) return false;
    return (this.realm?.ember ?? 0) > FORGES[i].cost + 0.5;
  }

  /** Spend ember fuel to light a cold dwarf forge and open its heavy iron gate. */
  lightForge(id: number): boolean {
    const r = this.realm;
    if (!r || r.kind !== "svartalfheim") return false;
    const f = FORGES.find(o => o.id === id);
    if (!f || id !== this.forgeToLight) return false;
    const lit = r.litForges ?? (r.litForges = FORGES.map(() => false));
    const gates = r.openGates ?? (r.openGates = GATES_Y.map(() => false));
    if (lit[f.id] || r.ember <= f.cost + 0.5) return false;
    r.ember -= f.cost;
    lit[f.id] = true;
    r.gateLift ??= GATES_Y.map(() => 0);
    gates[f.opensGate] = true;
    this.ctx.soundAt("world-gate", { x: sCenterX(GATES_Y[f.opensGate]), y: GATES_Y[f.opensGate] });
    const p = forgeSpot(f);
    this.ctx.burst(p.x, p.y, 18, "#ffa85c", 18);
    this.ctx.soundAt("world-fire-light", p);
    this.ctx.events.push("feed");
    this.ctx.events.push("sting-level");
    this.ctx.addScore(f.id === 3 ? 140 : 80);
    this.ctx.pops.push({ text: `${f.name} LIT · GATE RISING`, color: "#ffd58c", x: p.x, y: p.y, z: 32, life: 60 });
    return true;
  }

  /** The hero stands beside Jötunheim's branch in the dream camp. */
  get atJotunheimBranch(): boolean {
    return this.nearBranch?.id === "jotunheim";
  }

  get jotunheimBlocked(): "locked" | "used" | "ember" | null {
    if (this.ctx.day < JOTUNHEIM_DAY) return "locked";
    if (this.ctx.caveAttempted) return "used";
    if ((this.realm?.ember ?? 0) <= 0) return "ember";
    return null;
  }

  /** Enter Jötunheim from the dream camp's stone branch (spends today's expedition). */
  enterJotunheim(): boolean {
    const r = this.realm;
    if (!r || !this.inCamp || this.jotunheimBlocked !== null) return false;
    r.kind = "jotunheim";
    r.crossed = true;
    r.shuttered = false;
    r.giantSlams = {};
    r.giantWakes = 0;
    r.emberMax = Math.max(r.emberMax, r.ember);
    this.ctx.caveAttempted = true;
    this.ctx.enemies.length = 0;
    Object.assign(this.ctx.hero, { x: jCenterX(18), y: 18, z: jFloorZ(18), yaw: 0, vx: 0, vy: 0, dashTimer: 0 });
    this.ctx.clearMovementInput();
    this.ctx.banner("JOTUNHEIM · SHUTTER THE LANTERN TO SNEAK PAST", "#d4b47c");
    return true;
  }

  /** Toggle the lantern shutter in Jötunheim (dim glow + half drain + stealth). */
  toggleShutter(): boolean {
    const r = this.realm;
    if (!r || r.kind !== "jotunheim") return false;
    r.shuttered = !r.shuttered;
    this.ctx.soundAt("impact-wood", this.ctx.hero, 0.5);
    const h = this.ctx.hero;
    this.ctx.pops.push({
      text: r.shuttered ? "LANTERN SHUTTERED" : "LANTERN OPEN",
      color: r.shuttered ? "#a8b4c4" : "#ffd58c",
      x: h.x, y: h.y, z: h.z + 28, life: 40,
    });
    return true;
  }

  /** The hero stands beside Niflheim's branch in the dream camp. */
  get atNiflheimBranch(): boolean {
    return this.nearBranch?.id === "niflheim";
  }

  /** Why Niflheim can't be entered right now, or null when ready. */
  get niflheimBlocked(): "locked" | "used" | "ember" | null {
    if (this.ctx.day < NIFLHEIM_DAY) return "locked";
    if (this.ctx.caveAttempted) return "used";
    if ((this.realm?.ember ?? 0) <= 0) return "ember";
    return null;
  }

  /** Enter Niflheim from the dream camp's frost branch (spends today's expedition). */
  enterNiflheim(): boolean {
    const r = this.realm;
    if (!r || !this.inCamp || this.niflheimBlocked !== null) return false;
    r.kind = "niflheim";
    r.crossed = true;
    r.risen = [];
    r.gustCd = VOID_GUST_GAP;
    r.gustWarn = 0;
    r.emberMax = Math.max(r.emberMax, r.ember);
    this.ctx.caveAttempted = true;
    this.ctx.enemies.length = 0;
    const sx = nCenterX(18), sz = nFloorZ(18);
    Object.assign(this.ctx.hero, { x: sx, y: 18, z: sz, yaw: 0, vx: 0, vy: 0, dashTimer: 0 });
    this.ctx.clearMovementInput();
    this.ctx.banner("NIFLHEIM · COLD DRAINS THE EMBER TWICE AS FAST", "#9be0ff");
    return true;
  }

  /** The hero stands at the reflected hearth. */
  get atHearth(): boolean {
    const h = this.ctx.hero;
    return !!this.realm && this.realm.catchT <= 0 && Math.hypot(h.x - DREAM.x, h.y - DREAM.y) <= HEARTH_REACH;
  }

  /** Why the hero at the reflected hearth can't take more ember, or null when they can. */
  get takeBlocked(): "full" | "hearth" | null {
    const r = this.realm;
    if (!r) return "full";
    if (r.ember + EMBER_STEP > EMBER_MAX + 0.01) return "full";
    const fire = this.ctx.fire;
    if (!fire.lit || fire.fuel - EMBER_STEP < HEARTH_KEEP) return "hearth";
    return null;
  }

  get canTakeEmber(): boolean {
    return this.atHearth && this.takeBlocked === null;
  }

  /** Take an ember from the reflected hearth: the real fire in the valley gives `EMBER_STEP` to the lantern. */
  takeEmber(): boolean {
    const r = this.realm;
    if (!r || !this.canTakeEmber) return false;
    const fire = this.ctx.fire;
    fire.fuel -= EMBER_STEP;
    this.setLevel();
    r.ember += EMBER_STEP;
    r.taken += EMBER_STEP;
    r.emberMax = Math.max(r.emberMax, r.ember);
    const h = this.ctx.hero;
    this.ctx.burst(h.x, h.y, h.z + 12, "#ffb35c", 12);
    this.ctx.soundAt("world-fire-light", h);
    this.ctx.events.push("feed");
    this.ctx.pops.push({ text: `+${EMBER_STEP} EMBER · HEARTH ${Math.round(fire.fuel)}`, color: "#ffb35c", x: h.x, y: h.y, z: h.z + 30, life: 60 });
    return true;
  }

  /** The hero stands in the camp's doorway back out to the valley. */
  get atDoor(): boolean {
    const h = this.ctx.hero;
    return !!this.realm && this.realm.catchT <= 0 && Math.hypot(h.x - DREAM_DOOR.x, h.y - DREAM_DOOR.y) <= DOOR_REACH;
  }

  /** The hero stands beside Ratatoskr's mossy root stump. */
  get atRatatoskr(): boolean {
    const h = this.ctx.hero;
    return !!this.realm && this.realm.catchT <= 0 && Math.hypot(h.x - RATATOSKR.x, h.y - RATATOSKR.y) <= RATATOSKR_REACH;
  }

  /** Overlapping arch ranges must select the same destination on screen and on input. */
  get nearBranch(): RealmBranch | null {
    if (!this.inCamp || this.realm!.catchT > 0) return null;
    const h = this.ctx.hero;
    let best: RealmBranch | null = null, reach = BRANCH_REACH;
    for (const b of REALM_BRANCHES) {
      const p = branchSpot(b);
      const d = Math.hypot(h.x - p.x, h.y - p.y);
      if (d <= reach) { best = b; reach = d; }
    }
    return best;
  }

  /** Opens Ratatoskr's talk card, naming open branches and teasing about the last trip. */
  talkToRatatoskr(): boolean {
    if (!this.atRatatoskr) return false;
    this.ratatoskrTalked++;
    this.ctx.openStoryCard(this.ratatoskrCard());
    return true;
  }

  private tripReport(trip: LastTrip): string {
    const place = trip.destination?.toUpperCase() ?? "THE ROOTS";
    if (trip.cause === "flare") return "MUSPELHEIM BURST YOUR LANTERN. VENT EARLIER.";
    if (trip.cause === "blow") return `${place} STRUCK YOU DOWN. THE FIRE CALLED YOU BACK.`;
    if (trip.outcome === "fell") return `YOUR LAST SPARK DIED IN ${place}.`;
    const gift = trip.gift ? ` · ${trip.gift.toUpperCase()}` : "";
    return `${place} · ${Math.round(trip.gained ?? trip.emberLeft)} FIRE HOME${gift}`;
  }

  /** Builds Ratatoskr's current card from the day's open branches and last trip. */
  ratatoskrCard(): StoryCard {
    const day = this.ctx.day;
    const lt = this.lastTrip;
    const opener = lt ? this.tripReport(lt)
      : "I RUN THE TRUNK BETWEEN THE EAGLE AND THE SERPENT. BOTH SAY YOUR FIRE IS SMALL.";
    const gossip = this.ctx.fire.fuel < 60 && day >= MUSPELHEIM_DAY && !this.muspelCoalUsed
      ? "YOUR FIRE IS LOW. SURTR HAS A COAL THAT CAN FILL IT."
      : day >= HELHEIM_DAY && this.lastFallWood > 0
        ? "I SAW YOUR LOST WOOD BELOW THE DEEPEST CAVERN."
        : RATATOSKR_GOSSIP[(this.ratatoskrTalked + Math.floor(this.ctx.seed % 17)) % RATATOSKR_GOSSIP.length];
    const lit = this.litPosts.filter(Boolean).length;
    const costs = REALM_BRANCHES.map(b => {
      if (b.built && day >= b.openDay) {
        if (this.ctx.caveAttempted) return `${b.name} · CLOSED UNTIL DAWN`;
        return b.id === "bifrost" ? `${b.name} · OPEN TODAY (${lit}/${POSTS.length} POSTS LIT)` : `${b.name} · OPEN TODAY`;
      }
      if (!b.built && day >= b.openDay) return `${b.name} · ROOT STILL GROWING`;
      return `${b.name} · OPENS IN ${b.actLabel} (DAY ${b.openDay})`;
    });
    return {
      kind: "lore",
      title: "RATATOSKR",
      accent: "#e8a860",
      lines: [opener, gossip],
      costs,
    };
  }

  /** Ratatoskr's line for the dawn ticker, from day 4 onward. */
  dawnGossip(): string | null {
    if (this.ctx.day < ROOT_DAY) return null;
    if (this.lastTrip && this.lastTrip.day === this.ctx.day - 1) {
      return this.tripReport(this.lastTrip);
    }
    const idx = Math.abs((this.ctx.seed ^ Math.imul(this.ctx.day, 0x9e3779b1)) >>> 0) % RATATOSKR_GOSSIP.length;
    return RATATOSKR_GOSSIP[idx];
  }

  /** The hero stands at the branch's end with an empty lantern: the bridge won't hold them yet. */
  get needsEmber(): boolean {
    const r = this.realm;
    return !!r && r.ember <= 0 && this.ctx.hero.y > -24 && this.ctx.hero.y < 0;
  }

  private setLevel(): void {
    const fire = this.ctx.fire;
    fire.level = fire.fuel >= 85 ? 3 : fire.fuel >= 45 ? 2 : 1;
    fire.lowFuel = fire.fuel < 25;
  }

  // ── On the bridge ─────────────────────────────────────────────────────────

  /** The unlit post the hero stands by, if the ember can pay for it. */
  get postToLight(): number {
    const r = this.realm;
    if (!r || r.catchT > 0) return -1;
    const h = this.ctx.hero;
    return POSTS.findIndex((_, i) => !this.litPosts[i] &&
      Math.hypot(postSpot(i).x - h.x, postSpot(i).y - h.y) <= POST_REACH);
  }

  get canLightPost(): boolean {
    const i = this.postToLight;
    return i >= 0 && (this.realm?.ember ?? 0) > POST_COST + 0.5;
  }

  /** The hero's light (radius) up here: the ember's glow, dimmed when shuttered in Jötunheim. */
  get light(): number {
    const r = this.realm;
    if (!r || r.ember <= 0) return 0;
    if (r.kind === "jotunheim" && r.shuttered) return SHUTTER_LIGHT;
    return emberLight(r.ember);
  }

  /** Whether a lit post, hot spring, or lit dwarf forge warms the hero. */
  get warm(): boolean {
    const h = this.ctx.hero;
    if (this.realm?.kind === "niflheim") return inSpring(h.x, h.y);
    if (this.realm?.kind === "jotunheim") return false;
    if (this.realm?.kind === "svartalfheim") return nearLitForge(h.x, h.y, this.realm.litForges ?? []);
    return POSTS.some((_, i) => this.litPosts[i] && Math.hypot(postSpot(i).x - h.x, postSpot(i).y - h.y) <= POST_WARMTH);
  }

  /** Whether the contextual button has something to do. */
  get canInteract(): boolean {
    if (this.realm?.kind === "greybox") return false;
    if (this.realm?.kind === "muspelheim") return this.realm.ember >= VENT_MIN;
    if (this.realm?.kind === "jotunheim") return true;
    if (this.realm?.kind === "svartalfheim") return this.canLightForge;
    return this.canLightPost || this.canTakeEmber ||
      (this.atNiflheimBranch && this.niflheimBlocked === null) ||
      (this.atJotunheimBranch && this.jotunheimBlocked === null) ||
      (this.atSvartalfheimBranch && this.svartalfheimBlocked === null) ||
      (this.atMuspelheimBranch && this.muspelheimBlocked === null) ||
      this.atRatatoskr || this.atDoor;
  }

  /** The contextual action inside the tree. */
  interact(): boolean {
    if (!this.realm || this.realm.catchT > 0 || this.realm.kind === "greybox") return false;
    if (this.realm.kind === "jotunheim") return this.toggleShutter();
    if (this.realm.kind === "muspelheim") return this.ventSpark();
    if (this.realm.kind === "svartalfheim") return this.canLightForge && this.lightForge(this.forgeToLight);
    if (this.canLightPost) return this.lightPost(this.postToLight);
    if (this.canTakeEmber) return this.takeEmber();
    if (this.atNiflheimBranch && this.niflheimBlocked === null) return this.enterNiflheim();
    if (this.atJotunheimBranch && this.jotunheimBlocked === null) return this.enterJotunheim();
    if (this.atSvartalfheimBranch && this.svartalfheimBlocked === null) return this.enterSvartalfheim();
    if (this.atMuspelheimBranch && this.muspelheimBlocked === null) return this.enterMuspelheim();
    if (this.atRatatoskr) return this.talkToRatatoskr();
    if (this.atDoor) {
      this.leave("out");
      return true;
    }
    return false;
  }

  lightPost(i: number): boolean {
    const r = this.realm;
    if (!r || i < 0 || this.litPosts[i] || r.ember <= POST_COST + 0.5) return false;
    r.ember -= POST_COST;
    this.litPosts[i] = true;
    const p = postSpot(i);
    this.ctx.burst(p.x, p.y, p.z + 22, "#ffd58c", 18);
    this.ctx.soundAt("world-fire-light", p);
    this.ctx.events.push("feed");
    this.ctx.addScore(60);
    this.ctx.pops.push({ text: `RUNE POST LIT · -${POST_COST} EMBER`, color: "#ffd58c", x: p.x, y: p.y, z: p.z + 34, life: 60 });
    return true;
  }

  step(): void {
    const r = this.realm;
    if (!r) return;
    // Bound Ember oath (Valhalla): the real hearth keeps burning at day rate while inside the tree.
    if (this.ctx.hasOath("bound-ember") && !this.inCamp && this.ctx.fire.lit) {
      this.ctx.fire.fuel = Math.max(1, this.ctx.fire.fuel - BURN_DAY);
      this.setLevel();
    }
    if (r.kind === "greybox") {
      this.stepGreybox(r);
      return;
    }
    if (r.kind === "niflheim") {
      this.stepNiflheim(r);
      return;
    }
    if (r.kind === "jotunheim") {
      this.stepJotunheim(r);
      return;
    }
    if (r.kind === "svartalfheim") {
      this.stepSvartalfheim(r);
      return;
    }
    if (r.kind === "muspelheim") {
      this.stepMuspelheim(r);
      return;
    }
    if (r.kind === "helheim") {
      this.stepHelheim(r);
      return;
    }
    r.t++;
    if (r.catchT > 0) {
      this.stepCatch(r);
      this.ctx.stepParticles();
      return;
    }
    this.ctx.stepRealmHero();
    const h = this.ctx.hero;
    this.ctx.stepProjectiles();
    this.stepSnuffers(r);
    this.ctx.stepParticles();

    // In the camp nothing burns: the dream holds the lantern still.
    if (h.y < 0) return;
    if (!r.crossed) this.cross(r);

    // The ember burns down, unless a lit post's warmth holds it.
    if (!this.warm) r.ember -= EMBER_DRAIN;

    const post = postAt(h.y);
    if (post >= 0 && h.y > r.safeY) r.safeY = POSTS[post];

    const span = spanAt(h.y);
    if (span && span.snuffers > 0 && !r.risen.includes(span.index)) {
      r.risen.push(span.index);
      this.raiseSnuffers(span.snuffers, h.y);
    }
    // The exposed crossing rewards a committed sprint. Backtracking cannot farm it.
    if (r.windRun === undefined && h.y >= bTrail.start + 24 && bTrail.active(h.y)) {
      r.windRun = h.x < bTrail.center(h.y) ? WIND_RUN_TICKS : 0;
      if (r.windRun) this.ctx.soundAt("amb-wind-gust", h);
    }
    if (r.windRun) {
      if (h.y >= bTrail.end) {
        const before = r.ember;
        r.ember = Math.min(EMBER_MAX, before + 3);
        r.emberMax = Math.max(r.emberMax, r.ember);
        r.windRun = 0;
        this.ctx.banner(`OUTRAN THE WIND · +${Math.round(r.ember - before)} EMBER`, "#ffe0a8");
      } else if (--r.windRun === 0) {
        r.ember -= VOID_GUST_COST;
        this.ctx.events.push("storm-gust");
        this.ctx.banner(`THE WIND TOOK ${VOID_GUST_COST} EMBER`, "#ffe0a8");
      }
    }
    this.stepGusts(r, !!span?.gusts && !bTrail.active(h.y));

    if (r.ember <= 0) {
      this.emberOut();
      return;
    }
    if (holeAt(h.x, h.y) && h.dashTimer <= 0) {
      this.missStep(r);
      return;
    }
    if (h.y >= HEIMDALL_Y - HEIMDALL_REACH) this.reachHeimdall(r);
  }

  /** Step a Niflheim expedition: double cold drain, rime ice slide, frost wraiths, blizzard gusts, and Hvergelmir. */
  private stepNiflheim(r: RealmState): void {
    r.t++;
    const h = this.ctx.hero;
    const prevX = h.x, prevY = h.y;
    const wasWarm = this.warm;
    this.ctx.stepRealmHero();
    // Keep hero grounded along Niflheim's gentle undulating snow floor.
    h.z = nFloorZ(h.y);
    // Rime ice carries the hero with directional momentum decay so releasing movement glides smoothly.
    const dx = h.x - prevX, dy = h.y - prevY;
    if (onIce(h.x, h.y) && h.dashTimer <= 0) {
      r.iceVx = (r.iceVx ?? 0) * 0.78 + dx * 0.34;
      r.iceVy = (r.iceVy ?? 0) * 0.78 + dy * 0.34;
    } else {
      r.iceVx = (r.iceVx ?? 0) * 0.65;
      r.iceVy = (r.iceVy ?? 0) * 0.65;
    }
    if (Math.hypot(r.iceVx ?? 0, r.iceVy ?? 0) > 0.08 && h.dashTimer <= 0) {
      const slideX = h.x + (r.iceVx ?? 0);
      const slideY = h.y + (r.iceVy ?? 0);
      if (onNiflheim(slideX, slideY)) {
        h.x = slideX;
        h.y = slideY;
        h.z = nFloorZ(h.y);
      } else {
        r.iceVx = 0;
        r.iceVy = 0;
      }
    }
    if (this.warm) {
      if (!wasWarm) this.ctx.soundAt("step-water", h);
      if (nTrail.active(h.y) && !r.springGift) {
        r.springGift = true;
        const gain = Math.min(2, EMBER_MAX - r.ember);
        r.ember += gain;
        r.emberMax = Math.max(r.emberMax, r.ember);
        this.ctx.banner(`SPRING COALS · +${Math.round(gain)} EMBER`, "#98f2ef");
      }
      r.chillTimer = 0;
      r.iceVx = r.iceVy = 0;
    }
    // Frost-wraith chill debuff gently pulls back hero stride.
    if ((r.chillTimer ?? 0) > 0) {
      r.chillTimer!--;
      if (h.dashTimer <= 0) {
        const pullX = h.x - dx * 0.32;
        const pullY = h.y - dy * 0.32;
        if (onNiflheim(pullX, pullY)) {
          h.x = pullX;
          h.y = pullY;
          h.z = nFloorZ(h.y);
        }
      }
    }
    this.ctx.stepProjectiles();
    this.stepSnuffers(r);
    this.ctx.stepParticles();

    // Cold drains twice as fast unless warmed inside a hot spring.
    if (!this.warm) r.ember -= NIFLHEIM_DRAIN;

    const stretch = nStretchAt(h.y);
    if (stretch && stretch.wraiths > 0 && !r.risen.includes(stretch.index)) {
      r.risen.push(stretch.index);
      this.raiseWraiths(stretch.wraiths, h.y);
    }
    this.stepBlizzardGusts(r, !!stretch?.blizzard);

    if (r.ember <= 0) {
      this.emberOut();
      return;
    }
    const hv = hvergelmirSpot();
    if (Math.hypot(h.x - hv.x, h.y - hv.y) <= HVERGELMIR_REACH || h.y >= HVERGELMIR_Y - HVERGELMIR_REACH * 0.7) {
      this.reachHvergelmir(r);
    }
  }

  giantWakeRadius(g: typeof GIANTS[number]): number {
    const r = this.realm!;
    const reach = r.shuttered ? 24 : Math.min(115, this.light * 0.72);
    return reach + (g.turns ? Math.sin(r.t * 0.03 + g.id * 2) * 10 : 0);
  }

  /** Step Jötunheim: shutter stealth, waking sleeping giants, telegraphed slams, and the Giant's Hall. */
  private stepJotunheim(r: RealmState): void {
    r.t++;
    const h = this.ctx.hero;
    this.ctx.stepRealmHero();
    h.z = jFloorZ(h.y);
    this.ctx.stepProjectiles();
    this.ctx.stepParticles();

    r.ember -= EMBER_DRAIN * (r.shuttered ? SHUTTER_DRAIN_MULT : 1);

    const slams = r.giantSlams ?? (r.giantSlams = {});
    for (const g of GIANTS) {
      const p = giantSpot(g);
      const d = Math.hypot(h.x - p.x, h.y - p.y);
      if (slams[g.id] && slams[g.id] > 0) {
        slams[g.id]--;
        if (slams[g.id] === 0) {
          this.ctx.soundAt("foe-titan-slam", p);
          if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 4);
          this.ctx.burst(p.x, p.y, p.z + 6, "#d4b47c", 16);
          if (d <= GIANT_SLAM_RADIUS) {
            r.ember -= GIANT_SLAM_COST;
            this.ctx.pops.push({ text: `-${GIANT_SLAM_COST} EMBER`, color: "#ff9e44", x: h.x, y: h.y, z: h.z + 28, life: 50 });
          }
          delete slams[g.id];
        }
        continue;
      }
      // Giants that turn in their sleep nudge their wake reach slightly.
      if (d <= this.giantWakeRadius(g)) {
        this.ctx.soundAt("amb-cave-groan", p);
        slams[g.id] = GIANT_SLAM_WARN;
        r.giantWakes = (r.giantWakes ?? 0) + 1;
      }
    }

    if (r.ember <= 0) {
      this.emberOut();
      return;
    }
    const hall = hallSpot();
    if (Math.hypot(h.x - hall.x, h.y - hall.y) <= HALL_REACH || h.y >= HALL_Y - HALL_REACH * 0.7) {
      this.reachGiantHall(r);
    }
  }

  /** Step Svartalfheim: ember burns slowly outside lit forges, falling slag in Halls 2–3, animated gates, and the Master Smith. */
  private stepSvartalfheim(r: RealmState): void {
    r.t++;
    const h = this.ctx.hero;
    this.ctx.stepRealmHero();
    h.z = 0;
    this.ctx.stepProjectiles();
    this.ctx.stepParticles();
    // Smoothly slide open gates into the ceiling.
    const openGates = r.openGates ?? [];
    const lift = r.gateLift ?? (r.gateLift = GATES_Y.map((_, i) => openGates[i] ? 1 : 0));
    for (let i = 0; i < GATES_Y.length; i++) {
      if (openGates[i] && lift[i] < 1) {
        lift[i] = Math.min(1, lift[i] + 0.032);
        if (lift[i] === 1) this.ctx.soundAt("impact-stone", { x: sCenterX(GATES_Y[i]), y: GATES_Y[i] });
      }
    }
    // Falling molten slag hazard in Halls 2 & 3 (telegraphed orange ground ring).
    const slag = r.slag ?? (r.slag = []);
    for (let i = slag.length - 1; i >= 0; i--) {
      const s = slag[i];
      s.timer--;
      if (s.timer <= 0) {
        this.ctx.burst(s.x, s.y, 4, "#ff7248", 12);
        this.ctx.soundAt("fire-sputter", { x: s.x, y: s.y });
        if (Math.hypot(h.x - s.x, h.y - s.y) <= 18 && h.dashTimer <= 0) {
          r.ember -= 2.5;
          if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 2.5);
          this.ctx.pops.push({ text: "-2.5 SLAG!", color: "#ff6b4a", x: h.x, y: h.y, z: 24, life: 45 });
        }
        slag.splice(i, 1);
      }
    }
    if (h.y >= GATES_Y[0] + 40 && h.y < SMITH_Y - 120) {
      r.slagCd = (r.slagCd ?? 90) - 1;
      if (r.slagCd <= 0) {
        r.slagCd = 105 + Math.floor(this.ctx.rand() * 55);
        const sy = Math.min(SMITH_Y - 140, h.y + 28 + (this.ctx.rand() - 0.3) * 44);
        const sx = sTrail.active(sy)
          ? sTrail.mid(sy, h.x < sCenterX(h.y) ? -1 : 1) + (this.ctx.rand() - 0.5) * 26
          : sCenterX(sy) + (this.ctx.rand() - 0.5) * 64;
        this.ctx.soundAt("amb-cave-pebbles", { x: sx, y: sy });
        slag.push({ x: sx, y: sy, timer: 68, max: 68 });
      }
    }
    if (!this.warm) r.ember -= EMBER_DRAIN * 0.85;
    if (r.ember <= 0) {
      this.emberOut();
      return;
    }
    const sm = smithSpot();
    if (Math.hypot(h.x - sm.x, h.y - sm.y) <= SMITH_REACH || h.y >= SMITH_Y - SMITH_REACH * 0.7) {
      this.reachMasterSmith(r);
    }
  }

  /** Step Muspelheim: the lantern fills with heat, flares spawn fire chasers, and vents push heat higher. */
  private stepMuspelheim(r: RealmState): void {
    r.t++;
    const h = this.ctx.hero;
    this.ctx.stepRealmHero();
    h.z = 0;
    this.ctx.stepProjectiles();
    this.ctx.stepParticles();

    // Move any active Muspelheim fire chasers toward the hero.
    for (let i = this.ctx.enemies.length - 1; i >= 0; i--) {
      const e = this.ctx.enemies[i];
      if (e.hp <= 0) {
        this.ctx.burst(e.x, e.y, e.z + 10, "#ff7248", 14);
        this.ctx.enemies.splice(i, 1);
        continue;
      }
      if (e.hitFlash > 0) e.hitFlash--;
      const dx = h.x - e.x, dy = h.y - e.y, d = Math.hypot(dx, dy) || 1;
      e.x += (dx / d) * e.speed;
      e.y += (dy / d) * e.speed;
      e.yaw = Math.atan2(dx, dy);
      if (d <= 16) {
        r.ember = Math.min(EMBER_MAX, r.ember + 0.14);
      }
    }

    const vent = nearVent(h.x, h.y);
    r.ember += MUSPEL_GAIN + (vent ? VENT_GAIN : 0);
    if (r.ember >= EMBER_MAX) {
      r.ember = EMBER_MAX;
      r.flareTicks = (r.flareTicks ?? 0) + 1;
      if (r.flareTicks === 1) {
        r.flares = (r.flares ?? 0) + 1;
        this.ctx.events.push("world-fire-light");
        this.ctx.banner("LANTERN FLARING · VENT SPARKS!", "#ff4d4d");
        if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 3);
        if (this.ctx.enemies.length < 3) {
          const cy = Math.min(SURTR_Y - 100, h.y + 68);
          const spawnX = mTrail.active(cy) ? mTrail.mid(cy, h.x < mCenterX(h.y) ? -1 : 1) : mCenterX(cy);
          this.ctx.enemies.push({
            id: this.ctx.nextId(), kind: "imp", x: spawnX + (this.ctx.rand() - 0.5) * 24, y: cy, z: 0,
            vx: 0, vy: 0, yaw: Math.PI, hp: 18, maxHp: 18, speed: 1.35, damage: 0, hitFlash: 0, attackCd: 0, accent: "#ff6820",
            brain: { lunge: 0, cool: 0 },
          });
        }
      }
      if (r.flareTicks >= FLARE_LIMIT) {
        this.emberOut();
        return;
      }
    } else if ((r.flareTicks ?? 0) > 0) {
      r.flareTicks = 0;
    }
    const su = surtrSpot();
    if (Math.hypot(h.x - su.x, h.y - su.y) <= SURTR_REACH || h.y >= SURTR_Y - SURTR_REACH * 0.7) {
      this.reachSurtr(r);
    }
  }

  /** Step Helheim: pitch-dark descent where only the hero's lantern shines. */
  private stepHelheim(r: RealmState): void {
    r.t++;
    if (r.t % 301 === 91 && !r.helBargain) this.ctx.soundAt("amb-cave-drip", { x: this.ctx.hero.x - 32, y: this.ctx.hero.y + 64 });
    if (r.helBargain) {
      this.ctx.stepParticles();
      return;
    }
    const h = this.ctx.hero;
    this.ctx.stepRealmHero();
    h.z = 0;
    this.ctx.stepProjectiles();
    this.ctx.stepParticles();
    r.ember -= EMBER_DRAIN;
    if (r.ember <= 0) {
      this.emberOut();
      return;
    }
    if (!r.pact && h.y >= HEL_PACT_Y && hTrail.active(h.y)) {
      r.pact = h.x < hCenterX(h.y) ? "wood" : "fire";
      this.ctx.soundAt(r.pact === "wood" ? "impact-wood" : "world-fire-light", h);
      this.ctx.banner(r.pact === "wood" ? "SALVAGED TIMBER · TRADE WITH HEL" : "FIRE PACT · HEL TAKES ONLY 4", "#e6c8ff");
    }
    const hel = helSpot();
    if (Math.hypot(h.x - hel.x, h.y - hel.y) <= HEL_REACH || h.y >= HEL_Y - HEL_REACH * 0.7) {
      this.reachHel(r);
    }
  }

  /** Hel's Hall: Show all three choices, including why an offer is unavailable. */
  private reachHel(r: RealmState): void {
    r.helBargain = true;
    this.ctx.clearMovementInput();
  }

  helOffer(choice: "wood" | "fire" | "keep") {
    const ember = this.realm?.ember ?? 0;
    const { fire, hero } = this.ctx;
    const pact = this.realm?.pact;
    const cost = choice === "keep" ? 0 : choice === "fire" && pact === "fire" ? 4 : HEL_BARGAIN_COST;
    const wood = choice === "wood" ? this.lastFallWood + (pact === "wood" ? 4 : 0) : 0;
    const hp = wood ? Math.min(15, hero.maxHp - hero.hp) : 0;
    const gain = Math.min(fire.maxFuel - fire.fuel, ember - cost + (choice === "fire" ? 24 : 0));
    const reason = choice === "wood" && !wood ? "NO LOST PACK" : ember < cost ? "TOO LITTLE EMBER" : "";
    return { cost, wood, hp, gain: Math.max(0, gain), reason };
  }

  /** Resolve Hel's bargain choice: restore lost cavern wood (+small boon), trade for +24 hearth fire, or keep all ember. */
  chooseHelBargain(choice: "wood" | "fire" | "keep"): boolean {
    const r = this.realm;
    if (!r || !this.helBargainOpen) return false;
    const offer = this.helOffer(choice);
    if (offer.reason) return false;
    const fuelHome = Math.max(0, r.ember);
    const paid = choice !== "keep";
    const spent = offer.cost;
    this.helheimCleared = true;
    this.ctx.addScore(paid ? 420 : 280);
    this.ctx.events.push(paid ? "trade" : "boon");
    this.leave("heimdall");
    const fire = this.ctx.fire;
    const before = fire.fuel;
    fire.fuel += offer.gain;
    const extraLine = choice === "wood" ? `RECOVERED ${offer.wood} WOOD · +${offer.hp} HP` :
      choice === "fire" ? `TRADED ${spent} EMBER FOR HEARTH FIRE` : "";
    if (offer.wood) {
      this.ctx.hero.wood += offer.wood;
      this.ctx.hero.hp += offer.hp;
      this.lastFallWood = 0;
      this.ctx.soundAt("impact-wood", this.ctx.hero);
    }
    this.setLevel();
    const gained = Math.round(fire.fuel - before);
    this.lastTrip = {
      destination: r.kind, outcome: "heimdall", day: this.ctx.day,
      emberLeft: fuelHome - spent, gained, gift: paid ? choice : undefined,
    };
    this.ctx.openStoryCard({
      kind: "left",
      title: "HEL'S HALL",
      accent: "#9b8ac4",
      lines: [
        paid
          ? "HEL TAKES A SLIVER OF YOUR EMBER AND RETURNS WHAT WAS LOST."
          : "YOU KEEP YOUR EMBER. HEL NODS AND PARTS THE SHADOWS.",
        "A DEAD HEARTH STAYS DEAD, ALWAYS.",
      ],
      costs: [
        ...(extraLine ? [extraLine] : []),
        `THE HEARTH GAINS ${gained} FIRE`,
      ],
    });
    return true;
  }

  /** Reach Surtr's Gate: receive the Muspel Coal (fills the hearth to its limit once per run). */
  private reachSurtr(r: RealmState): void {
    const clean = (r.flareTicks ?? 0) === 0;
    const fuelHome = Math.max(0, r.ember);
    this.muspelheimCleared = true;
    const giveCoal = clean && !this.muspelCoalUsed;
    if (giveCoal) {
      this.muspelCoalUsed = true;
      this.coalAt = this.ctx.t;
    }
    this.fewestFlares = Math.min(this.fewestFlares ?? Infinity, r.flares ?? 0);
    this.ctx.addScore(r.flares ? 350 : 500);
    this.ctx.events.push("boon");
    this.leave("heimdall");
    const fire = this.ctx.fire;
    const before = fire.fuel;
    fire.fuel = giveCoal ? fire.maxFuel : Math.min(fire.maxFuel, fire.fuel + fuelHome);
    this.setLevel();
    fire.stoked = 30;
    const gained = Math.round(fire.fuel - before);
    this.lastTrip = {
      destination: r.kind, outcome: "heimdall", day: this.ctx.day,
      emberLeft: fuelHome, gained, gift: giveCoal ? "coal" : undefined,
    };
    this.ctx.openStoryCard({
      kind: "left",
      title: "SURTR'S GATE",
      accent: "#ff7248",
      lines: [
        "THIS IS WHERE THE KEEPER TOOK THE FIRST EMBER.",
        giveCoal
          ? "SURTR LETS YOU CARRY ONE MUSPEL COAL HOME."
          : "YOU CARRY THE HEAT YOU SAVED BACK THROUGH THE ROOTS.",
      ],
      costs: [
        ...(giveCoal ? ["MUSPEL COAL · HEARTH FILLED"] : []),
        `FLARES ${r.flares ?? 0} · BEST ${this.fewestFlares}${r.flares ? "" : " · +150 SCORE"}`,
        `THE HEARTH GAINS ${gained} FIRE`,
      ],
    });
  }

  /** Reach the Master Smith: receive the Dwarf-forged Grate (30% less gust/brute hearth loss). */
  private reachMasterSmith(r: RealmState): void {
    const fuelHome = Math.max(0, r.ember);
    const bonusForge = !!r.litForges?.[3];
    this.svartalfheimCleared = true;
    const firstTime = !this.hasGrate;
    this.hasGrate = true;
    this.ctx.addScore(bonusForge ? 460 : 340);
    this.ctx.events.push("boon");
    this.leave("heimdall");
    const fire = this.ctx.fire;
    const before = fire.fuel;
    fire.fuel = Math.min(fire.maxFuel, fire.fuel + fuelHome + (bonusForge ? 10 : 0));
    this.setLevel();
    fire.stoked = bonusForge ? 30 : 22;
    const gained = Math.round(fire.fuel - before);
    this.lastTrip = {
      destination: r.kind, outcome: "heimdall", day: this.ctx.day,
      emberLeft: fuelHome, gained, gift: firstTime ? "grate" : undefined,
    };
    this.ctx.openStoryCard({
      kind: "left",
      title: "THE MASTER SMITH",
      accent: "#ffa85c",
      lines: [
        bonusForge
          ? "HE ADMIRINGLY TAPS THE RUNE-HOT ANVIL AND HANDS YOU IRONWORK."
          : "HE SETS A HEAVY GRATE INTO YOUR PACK WITH A GRUNT OF APPROVAL.",
        "YOU WAKE BY YOUR HEARTH WITH IRON OVER ITS COALS.",
      ],
      costs: [
        firstTime
          ? "DWARF-FORGED GRATE: GUSTS & BRUTES TAKE 30% LESS FIRE"
          : "THE GRATE IS TEMPERED ANEW",
        ...(bonusForge ? ["RUNE FORGE BONUS: +10 EXTRA HEARTH FIRE"] : []),
        `THE HEARTH GAINS ${gained} FIRE`,
      ],
    });
  }

  /** Reach the friendly giantess's hall: receive the Giant's Hearthstone (`maxFuel = 115`). */
  private reachGiantHall(r: RealmState): void {
    const fuelHome = Math.max(0, r.ember);
    const quiet = (r.giantWakes ?? 0) === 0;
    this.fewestWakes = Math.min(this.fewestWakes ?? Infinity, r.giantWakes ?? 0);
    this.jotunheimCleared = true;
    const firstTime = !this.hasHearthstone;
    this.hasHearthstone = true;
    this.ctx.addScore(quiet ? 450 : 340);
    this.ctx.events.push("boon");
    this.leave("heimdall");
    const fire = this.ctx.fire;
    fire.maxFuel = Math.max(fire.maxFuel, HEARTHSTONE_MAX_FUEL);
    const before = fire.fuel;
    fire.fuel = Math.min(fire.maxFuel, fire.fuel + fuelHome);
    this.setLevel();
    fire.stoked = 22;
    const gained = Math.round(fire.fuel - before);
    this.lastTrip = {
      destination: r.kind, outcome: "heimdall", day: this.ctx.day,
      emberLeft: fuelHome, gained, gift: firstTime ? "hearthstone" : undefined,
    };
    this.ctx.openStoryCard({
      kind: "left",
      title: "THE GIANT'S HALL",
      accent: "#d4b47c",
      lines: [
        quiet
          ? "SHE SMILES BY HER HEARTH. NOT A SINGLE GIANT WOKE."
          : "SHE LAUGHS AT YOUR FOOTSTEPS AND SETS A STONE IN YOUR PACK.",
        "YOU WAKE BY YOUR FIRE WITH A DEEPER HEARTH.",
      ],
      costs: [
        firstTime
          ? `GIANT'S HEARTHSTONE: THE HEARTH NOW HOLDS ${HEARTHSTONE_MAX_FUEL}`
          : "THE HEARTHSTONE WARMS YOUR FIRE AGAIN",
        `GIANTS WOKEN ${r.giantWakes ?? 0} · BEST ${this.fewestWakes}${quiet ? " · +110 SCORE" : ""}`,
        `THE HEARTH GAINS ${gained} FIRE`,
      ],
    });
  }

  private raiseWraiths(count: number, y: number): void {
    const hp = 18 + this.ctx.day;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const wy = Math.min(NIFLHEIM_LEN - 160, y + 85 + i * 50 + this.ctx.rand() * 25);
      const wx = nCenterX(wy) + side * (28 + this.ctx.rand() * 20);
      this.ctx.enemies.push({
        id: this.ctx.nextId(), kind: "bat", x: wx, y: wy, z: nFloorZ(wy) + 10, vx: 0, vy: 0, yaw: 0,
        hp, maxHp: hp, speed: SNUFFER_SPEED * 1.05, damage: 0, hitFlash: 0, attackCd: 0, accent: "#9be0ff",
        brain: { altitude: 8, swoopPhase: "cruise", swoopTimer: 0, flankSign: side, snuffer: { latched: false, cool: 0, phase: this.ctx.rand() * 6.28 } },
      });
    }
    this.ctx.banner("FROST WRAITHS STIR IN THE MIST · STRIKE THEM", "#9be0ff");
  }

  private stepBlizzardGusts(r: RealmState, gusty: boolean): void {
    if (r.gustWarn > 0) {
      if (--r.gustWarn > 0) return;
      const h = this.ctx.hero;
      const sheltered = inSpring(h.x, h.y);
      this.ctx.events.push("storm-gust");
      if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 3);
      if (sheltered) {
        this.ctx.pops.push({ text: "THE SPRING SHELTERED YOU", color: "#9be0ff", x: h.x, y: h.y, z: h.z + 26, life: 50 });
      } else {
        r.ember -= BLIZZARD_GUST_COST;
        this.ctx.pops.push({ text: `-${BLIZZARD_GUST_COST} EMBER`, color: "#9be0ff", x: h.x, y: h.y, z: h.z + 26, life: 50 });
      }
      r.gustCd = VOID_GUST_GAP + Math.floor(this.ctx.rand() * VOID_GUST_SPREAD);
      return;
    }
    if (!gusty) return;
    if (--r.gustCd > 0) return;
    this.ctx.soundAt("amb-wind-gust", this.ctx.hero);
    r.gustWarn = VOID_GUST_WARN;
    this.ctx.banner("A BLIZZARD GUST · SHELTER IN A HOT SPRING", "#9be0ff");
  }

  /** Hvergelmir judges the warmth brought through the frost mists and grants Rime Resin for tonight. */
  private reachHvergelmir(r: RealmState): void {
    const fuelHome = Math.max(0, r.ember);
    this.rimeResinDay = this.ctx.day;
    this.niflheimCleared = true;
    this.ctx.addScore(320);
    this.ctx.events.push("boon");
    this.leave("heimdall");
    const fire = this.ctx.fire;
    const before = fire.fuel;
    fire.fuel = Math.min(fire.maxFuel, fire.fuel + fuelHome);
    this.setLevel();
    fire.stoked = 22;
    const gained = Math.round(fire.fuel - before);
    this.lastTrip = {
      destination: r.kind, outcome: "heimdall", day: this.ctx.day,
      emberLeft: fuelHome, gained, gift: "resin",
    };
    this.ctx.openStoryCard({
      kind: "left",
      title: "HVERGELMIR",
      accent: "#9be0ff",
      lines: [
        "THE GREAT SPRING STEAMED OPEN BEFORE YOUR LANTERN.",
        "YOU CARRIED ITS RESIN BACK THROUGH THE ROOTS.",
      ],
      costs: [
        "RIME RESIN: THE HEARTH BURNS 25% SLOWER TONIGHT",
        `THE HEARTH GAINS ${gained} FIRE`,
      ],
    });
  }

  /** The first step onto the bridge spends today's expedition. */
  private cross(r: RealmState): void {
    r.crossed = true;
    this.ctx.caveAttempted = true;
    r.emberMax = Math.max(r.emberMax, r.ember);
    this.ctx.banner("THE BIFROST · KEEP THE EMBER ALIVE", "#c8b4ff");
  }

  /** A step into a hole: the light catches the hero and carries them back to the last post. */
  private missStep(r: RealmState): void {
    r.catchT = CATCH_TICKS;
    r.catchY = r.safeY;
    r.ember -= CATCH_COST;
    const h = this.ctx.hero;
    h.vx = h.vy = 0;
    this.ctx.clearMovementInput();
    this.ctx.burst(h.x, h.y, h.z + 6, "#c8b4ff", 14);
    this.ctx.events.push("hero-hurt");
    if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 2);
    this.ctx.banner(`THE LIGHT CAUGHT YOU · -${CATCH_COST} EMBER`, "#c8b4ff");
  }

  private stepCatch(r: RealmState): void {
    r.catchT--;
    const h = this.ctx.hero;
    // Halfway through the fade, the hero is set down on the last post's platform.
    if (r.catchT === CATCH_TICKS >> 1) {
      const p = bridgePoint(r.catchY + 12);
      Object.assign(h, { x: p.x, y: p.y, z: p.z, yaw: 0, vx: 0, vy: 0, dashTimer: 0 });
      for (const e of this.ctx.enemies) if (this.snuffer(e)?.latched) this.snuffer(e)!.latched = false;
    }
    if (r.catchT <= 0 && r.ember <= 0) this.emberOut();
  }

  private stepGusts(r: RealmState, gusty: boolean): void {
    if (r.gustWarn > 0) {
      if (--r.gustWarn > 0) return;
      const h = this.ctx.hero;
      const sheltered = POSTS.some((_, i) => Math.hypot(postSpot(i).x - h.x, postSpot(i).y - h.y) <= POST_WARMTH);
      this.ctx.events.push("storm-gust");
      if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 3);
      if (sheltered) {
        this.ctx.pops.push({ text: "THE POST SHELTERED YOU", color: "#c8b4ff", x: h.x, y: h.y, z: h.z + 26, life: 50 });
      } else {
        r.ember -= VOID_GUST_COST;
        this.ctx.pops.push({ text: `-${VOID_GUST_COST} EMBER`, color: "#ff9e44", x: h.x, y: h.y, z: h.z + 26, life: 50 });
      }
      r.gustCd = VOID_GUST_GAP + Math.floor(this.ctx.rand() * VOID_GUST_SPREAD);
      return;
    }
    if (!gusty) return;
    if (--r.gustCd > 0) return;
    this.ctx.soundAt("amb-wind-gust", this.ctx.hero);
    r.gustWarn = VOID_GUST_WARN;
    this.ctx.banner("A GUST FROM THE VOID · SHELTER BY A POST", "#c8b4ff");
  }

  // ── Snuffers ───────────────────────────────────────────────────────────────
  //
  // Pale, burned-out flames: what a fire becomes when it is fed until nothing
  // is left, like the raiders below, only cold. They rise from the void, go for
  // the lantern and drink it until struck. They are foes the hero's attacks
  // already know how to hit (a bat's body and tuning), moved by the realm.

  private snuffer(e: Enemy): SnufferBrain | undefined {
    return (e.brain as { snuffer?: SnufferBrain } | undefined)?.snuffer;
  }

  private raiseSnuffers(count: number, y: number): void {
    const hp = 14 + this.ctx.day;
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const sy = y + 90 + i * 55 + this.ctx.rand() * 30;
      const lat = side * (60 + this.ctx.rand() * 50);
      const p = bridgePoint(Math.min(sy, BRIDGE_LEN));
      const id = this.ctx.nextId();
      this.ctx.enemies.push({
        id, kind: "bat", x: p.x + lat, y: p.y, z: p.z + 10, vx: 0, vy: 0, yaw: 0,
        hp, maxHp: hp, speed: SNUFFER_SPEED, damage: 0, hitFlash: 0, attackCd: 0, accent: "#c8e6ff",
        // A bat's brain shape (so the hero's blows judge its height), plus the snuffer's own.
        brain: { altitude: 8, swoopPhase: "cruise", swoopTimer: 0, flankSign: side, snuffer: { latched: false, cool: 0, phase: this.ctx.rand() * 6.28 } },
      });
    }
    this.ctx.banner("SNUFFERS RISE FROM THE VOID · STRIKE THEM", "#c8e6ff");
  }

  private stepSnuffers(r: RealmState): void {
    const h = this.ctx.hero;
    const enemies = this.ctx.enemies;
    for (let i = enemies.length - 1; i >= 0; i--) {
      const e = enemies[i];
      if (e.hp <= 0) {
        enemies.splice(i, 1);
        continue;
      }
      const b = this.snuffer(e);
      if (!b) continue;
      // A blow knocks it off the lantern for a moment.
      if (e.hitFlash > 0 && b.latched) {
        b.latched = false;
        b.cool = 40;
      }
      if (e.hitFlash > 0) e.hitFlash--;
      if (e.struck) e.struck--;
      if (b.cool > 0) b.cool--;
      if (e.chilled) e.chilled--;
      b.phase += 0.08;
      // A rope arrow pins it in the air.
      if (e.pinned && e.pinned > 0) {
        e.pinned--;
        b.latched = false;
        continue;
      }
      // The lantern hangs at the hero's right hip.
      const lx = h.x + Math.cos(h.yaw) * 6, ly = h.y - Math.sin(h.yaw) * 6, lz = h.z + 10;
      const dx = lx - e.x, dy = ly - e.y, d = Math.hypot(dx, dy);
      // The tree's dream shelters the hero: snuffers let go and hang back at the branch.
      if (h.y < 0) {
        b.latched = false;
        if (e.y > 30) {
          e.z += (lz + Math.sin(b.phase) * 4 - e.z) * 0.05;
          continue;
        }
        e.y += 0.6;
        continue;
      }
      if (b.latched || (d <= SNUFFER_LATCH && b.cool <= 0)) {
        if (!b.latched) {
          b.latched = true;
          this.ctx.soundAt("fire-sputter", e);
          const frost = r.kind === "niflheim";
          if (frost) r.chillTimer = Math.max(r.chillTimer ?? 0, 50);
          this.ctx.pops.push({
            text: frost ? "FROST CHILL!" : "A SNUFFER LATCHED ON",
            color: frost ? "#9be0ff" : "#c8e6ff",
            x: e.x, y: e.y, z: e.z + 20, life: 45,
          });
        }
        if (r.kind === "niflheim") r.chillTimer = Math.max(r.chillTimer ?? 0, 20);
        e.x = lx + Math.cos(b.phase) * 7;
        e.y = ly + Math.sin(b.phase) * 7;
        e.z = lz + 2 + Math.sin(b.phase * 1.7) * 2;
        r.ember -= SNUFFER_DRAIN;
        if ((r.t & 15) === 0) {
          this.ctx.particles.push({ x: e.x, y: e.y, z: e.z, vx: 0, vy: 0, vz: 0.5, size: 2, color: "#9fb8d8",
            life: 26, maxLife: 26, kind: "smoke" });
        }
        continue;
      }
      const speed = e.speed * (e.chilled ? 0.55 : 1);
      e.x += (dx / d) * speed;
      e.y += (dy / d) * speed;
      e.z += (lz + Math.sin(b.phase) * 4 - e.z) * 0.05;
      e.yaw = Math.atan2(dx, dy);
    }
  }

  // ── Leaving ────────────────────────────────────────────────────────────────

  /** Heimdall judges the ember: it still burns, so he lets the hero pass, and sends them home with his gifts. */
  private reachHeimdall(r: RealmState): void {
    const lit = this.litPosts.filter(Boolean).length;
    const tier = giftTier(r.ember, lit);
    const bearing = mulberry32((this.ctx.seed ^ Math.imul(this.ctx.day, 0x9e3779b1)) >>> 0)() * Math.PI * 2;
    this.gift = { day: this.ctx.day, tier, bearing };
    const fuelHome = Math.max(0, r.ember);
    const valhalla = inValhalla(this.ctx.day);
    this.ctx.addScore(250 + tier * 100 + (valhalla ? 150 : 0));
    this.ctx.events.push(valhalla ? "sting-valhalla" : "boon");
    this.leave("heimdall");
    const fire = this.ctx.fire;
    const before = fire.fuel;
    fire.fuel = Math.min(fire.maxFuel, fire.fuel + fuelHome + (tier >= 2 ? SHARD_FUEL : 0) + (valhalla ? 12 : 0));
    this.setLevel();
    fire.stoked = valhalla ? 32 : 25;
    const gained = Math.round(fire.fuel - before);
    this.lastTrip = {
      destination: r.kind, outcome: "heimdall", day: this.ctx.day,
      emberLeft: fuelHome, gained, gift: tier >= 3 ? "horn" : tier >= 2 ? "shard" : "bearing",
    };
    this.ctx.openStoryCard({
      kind: "left",
      title: valhalla ? "VALHALLA GATE" : "HEIMDALL'S GATE",
      accent: valhalla ? "#ffe066" : "#c8b4ff",
      lines: valhalla
        ? [
          "PAST THE CINDER TRIAL, HEIMDALL HOLDS ASGARD'S GATE OPEN.",
          "VALHALLA'S HALL STANDS BEFORE YOU; A FLASH SETS YOU BY YOUR FIRE.",
        ]
        : [
          "THE WATCHER OF THE BRIDGE LOOKS AT YOUR EMBER. IT STILL BURNS, SO HE LETS YOU PASS.",
          "A FLASH OF LIGHT SETS YOU DOWN BY YOUR FIRE.",
        ],
      costs: [
        `HIS WORD: TONIGHT THEY COME FROM THE ${compass(bearing)}`,
        ...(valhalla ? ["VALHALLA BLESSING: +12 HEARTH FIRE & +150 SCORE"] : []),
        ...(tier >= 2 ? [`A RAINBOW SHARD BURNS IN YOUR HEARTH (+${SHARD_FUEL})`] : []),
        ...(tier >= 3 ? ["GJALLARHORN SOUNDS: FEWER RAIDERS TONIGHT"] : []),
        `THE HEARTH GAINS ${gained} FIRE`,
      ],
    });
  }

  /** The ember went out: the bridge fades and the hero wakes by the hearth, which only lost the tithe. */
  private emberOut(): void {
    const taken = Math.round(this.realm?.taken ?? 0);
    const destination = this.realm!.kind;
    const flare = destination === "muspelheim";
    this.lastTrip = {
      destination, cause: flare ? "flare" : destination === "niflheim" ? "cold" : "empty",
      outcome: "fell", emberLeft: 0, gained: 0, day: this.ctx.day,
    };
    this.leave("fell");
    this.ctx.events.push("hero-hurt");
    this.ctx.openStoryCard({
      kind: "fell",
      title: flare ? "THE LANTERN BURST" : "THE EMBER WENT OUT",
      accent: "#c8b4ff",
      lines: [flare ? "VENT SPARKS BEFORE THE SHELL OPENS." : `YOUR LAST SPARK FADED IN ${destination.toUpperCase()}.`, "YOU WAKE BY YOUR FIRE. IT STILL BURNS."],
      costs: [`THE HEARTH GAVE ${taken} TO THE LANTERN`, "NEXT EXPEDITION AT DAWN"],
    });
  }

  /** Struck down in a realm: the hero wakes by the hearth, hurt, and the lantern's fire is lost. */
  fallInRealm(): StoryCard {
    const { kind, taken, ember } = this.realm!;
    this.lastTrip = { destination: kind, cause: "blow", outcome: "fell", emberLeft: Math.max(0, Math.round(ember)), gained: 0, day: this.ctx.day };
    this.leave("fell");
    const h = this.ctx.hero;
    h.hp = Math.ceil(h.maxHp * CAVE_FALL_HP);
    this.ctx.events.push("hero-hurt");
    return {
      kind: "fell",
      title: "YOU AWAKE BY YOUR FIRE",
      accent: "#c8b4ff",
      lines: [`${kind.toUpperCase()} STRUCK YOU DOWN.`, "THE FIRE CALLED YOU HOME. IT STILL BURNS."],
      costs: [`${h.hp} / ${h.maxHp} HP`, `THE HEARTH GAVE ${Math.round(taken)} TO THE LANTERN`, "NEXT EXPEDITION AT DAWN"],
    };
  }

  /** Back to the valley: by the hearth after Heimdall or a fall, at the root after walking out of the camp. */
  private leave(how: "heimdall" | "fell" | "out"): void {
    const r = this.realm;
    if (!r) return;
    const ember = Math.max(0, r.ember);
    this.realm = null;
    this.restoreSurface?.();
    this.restoreSurface = null;
    this.ctx.clearMovementInput();
    const h = this.ctx.hero;
    if (how === "out") {
      // The lantern's fire goes back the way it came, into the hearth, and the hero steps out of the root.
      const fire = this.ctx.fire;
      fire.fuel = Math.min(fire.maxFuel, fire.fuel + ember);
      this.setLevel();
      const root = this.root;
      if (root) {
        Object.assign(h, { x: root.x, y: root.y - 30, yaw: Math.PI, vx: 0, vy: 0, dashTimer: 0 });
        h.z = this.ctx.surfaceZ(h.x, h.y);
      }
      this.ctx.banner(ember > 0 ? `BACK IN THE VALLEY · ${Math.round(ember)} FIRE BACK TO THE HEARTH` : "BACK IN THE VALLEY", "#c8b4ff");
      return;
    }
    const fire = this.ctx.fire;
    const spot = [[0, 30], [0, -30], [30, 0], [-30, 0]].find(([dx, dy]) => this.ctx.canWalkTo(fire.x + dx, fire.y + dy)) ?? [0, 30];
    Object.assign(h, {
      x: fire.x + spot[0], y: fire.y + spot[1], yaw: Math.atan2(-spot[0], -spot[1]),
      vx: 0, vy: 0, dashTimer: 0, knockdownTimer: 0, knockVx: 0, knockVy: 0, hurtTimer: 0,
    });
    h.z = this.ctx.surfaceZ(h.x, h.y);
    this.ctx.burst(h.x, h.y, h.z + 10, "#c8b4ff", 16);
  }

  // ── Tonight ────────────────────────────────────────────────────────────────

  /** Tonight's raid bearing, when Heimdall told it. */
  raidBearing(): number | null {
    return this.gift && this.gift.day === this.ctx.day ? this.gift.bearing : null;
  }

  /** Whether Heimdall's horn thins tonight's raid. */
  get hornTonight(): boolean {
    return !!this.gift && this.gift.day === this.ctx.day && this.gift.tier >= 3;
  }

  /** Whether Niflheim's Rime Resin slows tonight's hearth burn by 25%. */
  get rimeResinTonight(): boolean {
    return this.rimeResinDay === this.ctx.day;
  }

  /** At dusk, the ticker repeats his word. */
  duskWord(): void {
    const bearing = this.raidBearing();
    if (this.rimeResinTonight) this.ctx.tellStory("RIME RESIN COOLS THE LOGS · 25% LESS BURN TONIGHT");
    if (bearing === null) return;
    if (this.hornTonight) this.ctx.events.push("boon");
    this.ctx.tellStory(`HEIMDALL'S WORD: TONIGHT THEY COME FROM THE ${compass(bearing)}`);
  }

  // ── Saves ──────────────────────────────────────────────────────────────────

  save(): RealmSave | undefined {
    const lit = this.litPosts.flatMap((on, i) => on ? [i] : []);
    if (!lit.length && !this.climbs && !this.gift && !this.lastTrip && !this.ratatoskrTalked &&
      this.rimeResinDay === null && !this.niflheimCleared && !this.jotunheimCleared && !this.hasHearthstone &&
      !this.svartalfheimCleared && !this.hasGrate && !this.muspelheimCleared && !this.muspelCoalUsed &&
      !this.helheimCleared && !this.lastFallWood) {
      return undefined;
    }
    return {
      litPosts: lit.length ? lit : undefined,
      climbs: this.climbs || undefined,
      gift: this.gift ?? undefined,
      lastTrip: this.lastTrip ?? undefined,
      ratatoskrTalked: this.ratatoskrTalked || undefined,
      rimeResinDay: this.rimeResinDay ?? undefined,
      niflheimCleared: this.niflheimCleared || undefined,
      jotunheimCleared: this.jotunheimCleared || undefined,
      hasHearthstone: this.hasHearthstone || undefined,
      svartalfheimCleared: this.svartalfheimCleared || undefined,
      hasGrate: this.hasGrate || undefined,
      muspelheimCleared: this.muspelheimCleared || undefined,
      muspelCoalUsed: this.muspelCoalUsed || undefined,
      fewestWakes: this.fewestWakes,
      fewestFlares: this.fewestFlares,
      helheimCleared: this.helheimCleared || undefined,
      lastFallWood: this.lastFallWood || undefined,
    };
  }

  load(save: RealmSave | undefined): void {
    this.litPosts = POSTS.map((_, i) => !!save?.litPosts?.includes(i));
    this.climbs = save?.climbs ?? 0;
    this.gift = save?.gift ? { ...save.gift } : null;
    this.lastTrip = save?.lastTrip ? { ...save.lastTrip } : null;
    this.ratatoskrTalked = save?.ratatoskrTalked ?? 0;
    this.rimeResinDay = save?.rimeResinDay ?? null;
    this.niflheimCleared = !!save?.niflheimCleared;
    this.jotunheimCleared = !!save?.jotunheimCleared;
    this.hasHearthstone = !!save?.hasHearthstone;
    this.svartalfheimCleared = !!save?.svartalfheimCleared;
    this.hasGrate = !!save?.hasGrate;
    this.muspelheimCleared = !!save?.muspelheimCleared;
    this.muspelCoalUsed = !!save?.muspelCoalUsed;
    this.coalAt = -Infinity;
    this.fewestWakes = save?.fewestWakes;
    this.fewestFlares = save?.fewestFlares;
    this.helheimCleared = !!save?.helheimCleared;
    this.lastFallWood = save?.lastFallWood ?? 0;
    if (this.hasHearthstone) this.ctx.fire.maxFuel = Math.max(this.ctx.fire.maxFuel, HEARTHSTONE_MAX_FUEL);
  }
}

interface SnufferBrain {
  latched: boolean;
  /** Ticks before it can latch again after a blow. */
  cool: number;
  phase: number;
}

/** A bearing as the compass point it comes from (the night spawns at `cos`, `sin` of it). */
export function compass(bearing: number): string {
  const names = ["E", "NE", "N", "NW", "W", "SW", "S", "SE"];
  const a = ((bearing % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  return names[Math.round(a / (Math.PI / 4)) % 8];
}
