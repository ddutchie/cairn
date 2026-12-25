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
  branchSpot, DREAM, DREAM_DOOR, inDreamCamp, inDreamWay, ratatoskrAt, REALM_BRANCHES, type RealmBranch,
} from "../dream-camp";
import { inValhalla } from "../oaths";
import { BURN_DAY, CAVE_FALL_HP, EMBER_DRAIN, emberLight, EMBER_MAX, WORLD_R } from "../tuning";
import type { StoryCard } from "../sim";
import { FOES } from "../foes";
import { GROUP_PAUSE } from "../group";
import { GREYBOX, GREYBOX_FOES } from "../greybox";
import type { TileStage } from "../stage";
import { RUNESTONE } from "../world/landmarks";
import { TENT } from "./refuge";
import { buildStage, type StageMark, type StagePlan } from "../stage-plan";
import type { SimCtx } from "./ctx";
import type { RealmPrompt, RoomRealm } from "./realm-rooms";
import { Bifrost, POST_COUNT } from "./realms/bifrost";
import { Helheim } from "./realms/helheim";
import { Jotunheim } from "./realms/jotunheim";
import { Niflheim } from "./realms/niflheim";
import { Muspelheim } from "./realms/muspelheim";
import { Svartalfheim } from "./realms/svartalfheim";

export { EMBER_DRAIN, EMBER_MAX };

/** The day the World Tree's root opens: dawn of Act II. */
export const ROOT_DAY = 4;
/** Fuel each take at the reflected hearth moves into the lantern, and the most the lantern holds. */
export const EMBER_STEP = 10;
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
/** The day Niflheim's branch opens in Act II. */
export const NIFLHEIM_DAY = 5;
/** Rime resin lowers tonight's hearth burn rate by 25%. */
export const RIME_RESIN_BURN = 0.75;
/** The day Jötunheim's branch opens in Act III. */
export const JOTUNHEIM_DAY = 7;
/** What the Giant's Hearthstone adds to all the hearth can hold: none, once cleared, and cleared again. */
export const HEARTHSTONE_FUEL = [0, 15, 25] as const;
/** The day Svartalfheim's branch opens in Act III. */
export const SVARTALFHEIM_DAY = 7;
/** Damage multiplier for gusts and brute bites with the Dwarf-forged Grate: none, once cleared, and cleared again. */
export const GRATE_DAMAGE_MULT = [1, 0.7, 0.6] as const;
/** A lasting gift: not yet given, given, or raised by a second full clear. */
export type GiftLevel = 0 | 1 | 2;
const raised = (level: GiftLevel): GiftLevel => (level ? 2 : 1);
/** The day Muspelheim's branch opens in Act IV. */
export const MUSPELHEIM_DAY = 10;
/** The day Helheim opens from the cavern's deepest chamber (Act IV). */
export const HELHEIM_DAY = 10;
/** What the lantern takes from the hearth on the way down there. */
const HELHEIM_EMBER = 20;
/** Ember fuel traded to Hel for lost supplies at Hel's Hall. */
export const HEL_BARGAIN_COST = 8;
/** A rainbow shard: what it gives the hearth when it comes home. */
export const SHARD_FUEL = 36;
/** Heimdall's horn: the share of tonight's raiders who still come. */
export const HORN_RAIDERS = 0.67;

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
  /** What happens in those rooms (`realm-rooms.ts`). */
  rooms?: RoomRealm;
  /** The stage's marks by letter, as its plan names them. */
  marks?: ReadonlyMap<string, readonly StageMark[]>;
  /** Jötunheim: whether the lantern shutter is closed (dimmer glow, half drain, stealth). */
  shuttered?: boolean;
  /** Jötunheim: how many times a sleeping giant was woken this trip. */
  giantWakes?: number;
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
  /** Ticks since the climb began (the arrival fades in). */
  t: number;
  /** `t` when the hero stepped through an arch: its window still ripples behind them. */
  through?: number;
  /** Hel's Hall bargain choice prompt open. */
  helBargain?: boolean;
  /** In a group, who asked to end the visit: Hel bargains with them. How long she has waited. */
  leader?: number;
  helWait?: number;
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
  /** `back`: walked home by a root, with the lantern's fire and no gift. */
  outcome: "heimdall" | "fell" | "back";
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
  /** Which of those two gifts a second clear has raised. */
  hearthstoneRaised?: boolean;
  grateRaised?: boolean;
  muspelheimCleared?: boolean;
  muspelCoalUsed?: boolean;
  fewestFlares?: number;
  fewestWakes?: number;
  helheimCleared?: boolean;
  lastFallWood?: number;
}

export type RealmCtx = Pick<SimCtx,
  | "addScore" | "banner" | "burst" | "calm" | "canWalkTo" | "caveAttempted" | "caveEntrances" | "day" | "enemies" | "events"
  | "fire" | "groundHeight" | "hasOath" | "hero" | "nextId" | "particles" | "phase" | "pops" | "rand" | "riverCenterY" | "riverSide" | "startCutaway" | "riverHalfWidth"
  | "rocks" | "seed" | "shake" | "soundAt" | "state" | "suspendSurface" | "surfaceZ" | "syncUpgradeStats" | "tellStory" | "trees" | "village"
  | "me" | "tell" | "isLocal" | "heroDown" | "shared" | "players" | "asPlayer" | "asNearest" | "eachPlayer" | "eachStanding" | "allDown" | "placeHeroes" | "together"
  | "damageEnemy" | "knockHeroDown" | "resetRoutes" | "shockwaves" | "spawnBoss" | "spawnWaveEnemy" | "strikeHero" | "stepEnemies" | "stepTraps" | "t" | "stepProjectiles" | "stepParticles"> & {
  /** Moves the hero on the bridge (input, dash, auto-attack), as `stepHero` does on the surface. */
  readonly stepRealmHero: () => void;
  readonly openStoryCard: (card: StoryCard) => void;
  /** Clears held keys, drags and a walk target, so nothing carries across a scene change. */
  readonly clearMovementInput: () => void;
  /** Set out a gear cache at a spot in a realm (null takes it away). It is the cavern's cache: one claim a day. */
  readonly offerVault: (at: { x: number; y: number; z: number } | null) => void;
};

/** What the camps say to a hero who came home from a realm with its gift. */
const HOME_TALK: Readonly<Record<string, readonly string[]>> = {
  bifrost: ["YOU CROSSED THE RAINBOW! DID HEIMDALL SMILE?", "THERE IS COLOUR ON YOUR BOOTS STILL.", "WE SAW THE BRIDGE BURN BRIGHT LAST NIGHT."],
  niflheim: ["YOUR CLOAK IS STILL WHITE FROM NIFLHEIM.", "YOU WARMED THE GREAT SPRING? SIT, THAW.", "I CAN HEAR THE FROST CRACKING OFF YOU."],
  jotunheim: ["YOU WALKED PAST SLEEPING GIANTS? HUSH!", "THE HILLS SNORED ALL NIGHT. YOUR DOING?", "JOTUNHEIM, AND NOT ONE FOOTPRINT ON YOU."],
  svartalfheim: ["YOU SMELL OF DWARF FORGES. GOOD IRON DOWN THERE?", "THE DWARVES LET YOU LEAVE? THEY LIKE YOU.", "I FELT THE HAMMERS THROUGH THE GROUND."],
  muspelheim: ["YOUR EYEBROWS WILL GROW BACK, FRIEND.", "YOU CARRIED FIRE OUT OF MUSPELHEIM? BOLD.", "THE SKY WAS RED IN THE SOUTH. WAS THAT YOU?"],
  helheim: ["YOU CAME BACK FROM HEL. FEW CAN SAY SO.", "DID YOU SEE ANYONE WE KNEW DOWN THERE?", "YOU LOOK PALE. STAY BY THE FIRE A WHILE."],
};

export class RealmSystem {
  /** The World Tree's root on the rim: placed with the world, open from `ROOT_DAY`. */
  root: { x: number; y: number; z: number } | null = null;
  /** The climb in progress, if any. */
  realm: RealmState | null = null;
  /** Rune posts lit this run (they stay lit, so later crossings are brighter). */
  litPosts: boolean[] = Array<boolean>(POST_COUNT).fill(false);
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
  hearthstoneLevel: GiftLevel = 0;
  /** Whether the hero has visited the Master Smith this run (camp keepsake). */
  svartalfheimCleared = false;
  /** Dwarf-forged Grate permanent relic: gusts & brute bites take 30% less fuel. */
  grateLevel: GiftLevel = 0;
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
  /** The root is about to break the ground: it waits for Act II's card to close (`revealRoot`). */
  revealing = false;
  /** The valley's trees while the hero is in the tree (they are put away with the surface), for the camp's reflection. */
  valleyTrees: RealmCtx["trees"] | null = null;
  /** What of the valley round the hearth stands in the dream camp too, in valley coordinates. */
  reflection: { trees: RealmCtx["trees"]; rocks: RealmCtx["rocks"] } = { trees: [], rocks: [] };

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
    this.revealing = false;
    this.valleyTrees = null;
    this.litPosts = Array<boolean>(POST_COUNT).fill(false);
    this.climbs = 0;
    this.gift = null;
    this.lastTrip = null;
    this.ratatoskrTalked = 0;
    this.rimeResinDay = null;
    this.niflheimCleared = false;
    this.jotunheimCleared = false;
    this.hearthstoneLevel = 0;
    this.svartalfheimCleared = false;
    this.grateLevel = 0;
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

  /** The root can be climbed today; `rootNew` until the hero first goes in. */
  get rootCalls(): boolean {
    return this.rootOpen && !this.revealing && !this.realm && this.ctx.phase === "day" && !this.ctx.caveAttempted;
  }

  get rootNew(): boolean {
    return this.rootCalls && this.climbs === 0;
  }

  /** Fly the camera to the root as it breaks the ground, once, after Act II's card. True when it holds the world. */
  revealRoot(): boolean {
    if (!this.revealing) return false;
    this.revealing = false;
    const root = this.root;
    if (!root) return false;
    this.ctx.banner(`THE WORLD TREE'S ROOT RISES TO THE ${compass(Math.atan2(root.y - this.ctx.fire.y, root.x - this.ctx.fire.x))}`, "#c8b4ff");
    return this.ctx.startCutaway("tree", root.x, root.y + 10, root.z + 26);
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
    this.reflectCamp();
    this.restoreSurface = this.ctx.suspendSurface((this.ctx.seed ^ Math.imul(this.climbs, 0x2c1b3c6d) ^ 0x42494652) >>> 0);
    this.realm = {
      kind: "bifrost", ember: 0, emberMax: 0, taken: 0, crossed: false, t: 0,
    };
    this.ctx.placeHeroes({
      x: DREAM_DOOR.x + 24, y: DREAM_DOOR.y, z: 0, yaw: Math.PI / 2, vx: 0, vy: 0,
      dashTimer: 0, knockdownTimer: 0, knockVx: 0, knockVy: 0, hurtTimer: 0,
    });
    this.ctx.clearMovementInput();
    this.ctx.events.push("sting-cave");
    this.ctx.banner("THE ROOTS OF THE WORLD TREE", "#c8b4ff");
    return true;
  }

  // ── In the dream camp ─────────────────────────────────────────────────────

  /** Keep what stands round the hearth, for the dream to show in the same places; only the arches' own spots are cleared. */
  private reflectCamp(): void {
    const stands = (p: { x: number; y: number }) => Math.hypot(p.x, p.y) < DREAM.r - 8 && !inDreamWay(p.x + DREAM.x, p.y + DREAM.y);
    this.valleyTrees = this.ctx.trees;
    const rocks = this.ctx.rocks.filter(r => r.kind !== "runestone" && stands(r));
    // Where the river lies over its spot the valley has no runestone; the dream always does.
    rocks.push({ ...RUNESTONE, y: RUNESTONE.y * this.ctx.riverSide, z: 0, kind: "runestone", variant: 0, scale: 1 });
    this.reflection = { trees: this.ctx.trees.filter(t => t.respawnTimer <= 0 && stands(t)), rocks };
  }

  /** The hearth, tent, trunks and stones of the dream camp stop the hero as the valley's do. */
  private dreamBlocked(x: number, y: number): boolean {
    const vx = x - DREAM.x, vy = y - DREAM.y;
    if (Math.hypot(vx, vy) < 13 || Math.hypot(vx - TENT.x, vy - TENT.y) < 20) return true;
    return this.reflection.trees.some(t => Math.hypot(vx - t.x, vy - t.y) < 7.5) ||
      this.reflection.rocks.some(r => r.kind !== "flower" && Math.hypot(vx - r.x, vy - r.y) < (r.kind === "crag" ? 14 : 9.5) * r.scale);
  }

  /** Whether the hero is in the dream camp (not yet in a realm). */
  get inCamp(): boolean {
    return !!this.realm && this.realm.kind === "bifrost" && !this.realm.rooms;
  }

  /** `z` is the walker's height: on tile ground it picks a deck or the floor under it. */
  walkable(x: number, y: number, z?: number): boolean {
    if (this.realm?.stage) return this.ctx.canWalkTo(x, y, false, z);
    if (!inDreamCamp(x, y)) return false;
    // Whoever is already against something may still walk off it.
    return !this.dreamBlocked(x, y) || this.dreamBlocked(this.ctx.hero.x, this.ctx.hero.y);
  }

  /** What going down to Helheim takes from the fire. */
  get helheimToll(): number { return Math.max(0, Math.round(Math.min(HELHEIM_EMBER, this.ctx.fire.fuel - HEARTH_KEEP))); }

  /** Enter Helheim from below (the cavern's deepest chamber, Act IV). Never revives a dead hearth. */
  enterHelheim(emberStart = HELHEIM_EMBER): boolean {
    if (this.realm || this.ctx.day < HELHEIM_DAY || !this.ctx.fire.lit || this.ctx.fire.fuel <= 0) return false;
    const take = Math.min(emberStart, this.ctx.fire.fuel - HEARTH_KEEP);
    // Less than one ember would go out within sight of the way in.
    if (take < EMBER_STEP) return false;
    this.climbs++;
    this.ctx.fire.fuel -= take;
    this.setLevel();
    this.restoreSurface = this.ctx.suspendSurface((this.ctx.seed ^ Math.imul(this.climbs, 0x2c1b3c6d) ^ 0x48454c48) >>> 0);
    this.realm = {
      kind: "helheim", ember: take, emberMax: take, taken: take, crossed: true, t: 0,
    };
    this.enterRooms(this.realm, this.roomsOf(this.realm));
    this.ctx.banner("HELHEIM · ONLY YOUR LANTERN REACHES HERE", "#9b8ac4");
    return true;
  }

  /** The hero stands before the rainbow window in the dream camp. */
  get atBifrostPortal(): boolean {
    return this.nearBranch?.id === "bifrost";
  }

  get bifrostBlocked(): "used" | "ember" | null {
    if (this.ctx.caveAttempted) return "used";
    return (this.realm?.ember ?? 0) <= 0 ? "ember" : null;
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
    this.ctx.caveAttempted = true;
    this.enterRooms(r, this.roomsOf(r));
    r.emberMax = EMBER_MAX;
    this.ctx.banner("MUSPELHEIM · VENT SPARKS BEFORE THE LANTERN FILLS", "#ff7248");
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
    this.ctx.placeHeroes({ ...r.marks!.get("@")![0], yaw: 0, vx: 0, vy: 0, dashTimer: 0 });
    this.ctx.clearMovementInput();
  }

  private roomsOf(r: RealmState): RoomRealm {
    switch (r.kind) {
      case "svartalfheim": return new Svartalfheim(this.ctx, r);
      case "muspelheim": return new Muspelheim(this.ctx, r);
      case "jotunheim": return new Jotunheim(this.ctx, r);
      case "niflheim": return new Niflheim(this.ctx, r);
      case "helheim": return new Helheim(this.ctx, r);
      default: return new Bifrost(this.ctx, r, this.litPosts);
    }
  }

  /** Go where the device running the game says the group is: the dream camp, or a realm's rooms. */
  follow(kind: RealmState["kind"], rooms: boolean): void {
    if (!this.realm) {
      this.reflectCamp();
      this.restoreSurface = this.ctx.suspendSurface(this.ctx.seed);
      this.realm = { kind, ember: 0, emberMax: 0, taken: 0, crossed: false, t: 0 };
    }
    this.realm.kind = kind;
    if (rooms) this.enterRooms(this.realm, this.roomsOf(this.realm));
  }

  /** The valley as it was left. */
  stepOut(): void {
    this.realm = null;
    this.ctx.offerVault(null);
    this.restoreSurface?.();
    this.restoreSurface = null;
    this.ctx.clearMovementInput();
  }

  /** Set out into a realm built of rooms. */
  private enterRooms(r: RealmState, rooms: RoomRealm): void {
    Object.assign(r, { rooms, stage: rooms.stage, marks: rooms.marks, emberMax: Math.max(r.emberMax, r.ember), through: r.t });
    this.ctx.resetRoutes();
    this.ctx.enemies.length = 0;
    this.ctx.placeHeroes({ ...rooms.at("@")[0], yaw: 0, vx: 0, vy: 0, dashTimer: 0 });
    this.ctx.clearMovementInput();
    if (r.kind !== "greybox") this.ctx.soundAt(`arch-${r.kind}`, this.ctx.hero);
  }

  /** One tick in a realm built of rooms, and its end. */
  private stepRooms(r: RealmState, rooms: RoomRealm): void {
    // Hel waits for an answer, and so does everything else.
    if (r.helBargain) {
      this.ctx.stepParticles();
      r.helWait = (r.helWait ?? 0) + 1;
      const leader = this.ctx.shared && r.helWait >= GROUP_PAUSE && this.ctx.players.find(p => p.id === r.leader);
      if (leader) this.ctx.asPlayer(leader, () => this.chooseHelBargain("keep"));
      return;
    }
    if (!this.stepStage(r)) return;
    rooms.step();
    if (this.ctx.allDown) return;
    if (!rooms.met) r.ember -= rooms.drain;
    if (r.ember <= 0 || rooms.ended === "out") this.emberOut();
    else if (rooms.ended === "home") {
      this.lastTrip = { destination: r.kind, outcome: "back", emberLeft: Math.round(r.ember), gained: Math.round(r.ember), day: this.ctx.day };
      this.leave("out");
    }
    else if (rooms.ended === "keeper") this.reachKeeper(r);
  }

  private reachKeeper(r: RealmState): void {
    switch (r.kind) {
      case "svartalfheim": this.reachMasterSmith(r); break;
      case "muspelheim": this.reachSurtr(r); break;
      case "jotunheim": this.reachGiantHall(r); break;
      case "niflheim": this.reachHvergelmir(r); break;
      case "helheim": this.reachHel(r); break;
      case "bifrost": this.reachHeimdall(r); break;
    }
  }

  /** What the contextual button offers in a realm built of rooms. */
  get prompt(): RealmPrompt | null {
    return this.realm?.rooms?.prompt ?? null;
  }

  /** One tick of moving and fighting on tiles. False when a blow or a trap ended the trip. */
  private stepStage(r: RealmState): boolean {
    r.t++;
    this.ctx.eachPlayer(this.ctx.stepRealmHero);
    this.ctx.stepProjectiles();
    this.ctx.stepEnemies();
    if (!this.ctx.allDown) this.ctx.stepTraps();
    this.ctx.stepParticles();
    return this.realm === r && !this.ctx.allDown;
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
    this.ctx.caveAttempted = true;
    this.enterRooms(r, this.roomsOf(r));
    this.ctx.banner("SVARTALFHEIM · LIGHT THE FORGES TO OPEN THE GATES", "#ffa85c");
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
    this.ctx.caveAttempted = true;
    this.enterRooms(r, this.roomsOf(r));
    this.ctx.banner("JOTUNHEIM · SHUTTER THE LANTERN TO SNEAK PAST", "#d4b47c");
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
    this.ctx.caveAttempted = true;
    this.enterRooms(r, this.roomsOf(r));
    this.ctx.banner("NIFLHEIM · COLD DRAINS THE EMBER TWICE AS FAST", "#9be0ff");
    return true;
  }

  /** The hero stands at the reflected hearth. */
  get atHearth(): boolean {
    const h = this.ctx.hero;
    return !!this.realm && Math.hypot(h.x - DREAM.x, h.y - DREAM.y) <= HEARTH_REACH;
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
    this.ctx.soundAt("ember-draw", h);
    this.ctx.pops.push({ text: `+${EMBER_STEP} EMBER · HEARTH ${Math.round(fire.fuel)}`, color: "#ffb35c", x: h.x, y: h.y, z: h.z + 30, life: 60 });
    return true;
  }

  /** The hero stands in the camp's doorway back out to the valley. */
  get atDoor(): boolean {
    const h = this.ctx.hero;
    return !!this.realm && Math.hypot(h.x - DREAM_DOOR.x, h.y - DREAM_DOOR.y) <= DOOR_REACH;
  }

  /** Ratatoskr's perch, on top of the dream's runestone. */
  get ratatoskr(): { x: number; y: number } {
    return ratatoskrAt(this.ctx.riverSide);
  }

  /** The hero stands beside Ratatoskr's runestone. */
  get atRatatoskr(): boolean {
    const h = this.ctx.hero;
    const at = this.ratatoskr;
    return !!this.realm && Math.hypot(h.x - at.x, h.y - at.y) <= RATATOSKR_REACH;
  }

  /** Overlapping arch ranges must select the same destination on screen and on input. */
  get nearBranch(): RealmBranch | null {
    if (!this.inCamp) return null;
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
    this.ctx.soundAt("ratatoskr", this.ratatoskr);
    this.ctx.tell({ card: this.ratatoskrCard() });
    return true;
  }

  private tripReport(trip: LastTrip): string {
    const place = trip.destination?.toUpperCase() ?? "THE ROOTS";
    if (trip.cause === "flare") return "MUSPELHEIM BURST YOUR LANTERN. VENT EARLIER.";
    if (trip.cause === "blow") return `${place} STRUCK YOU DOWN. THE FIRE CALLED YOU BACK.`;
    if (trip.outcome === "fell") return `YOUR LAST SPARK DIED IN ${place}.`;
    if (trip.outcome === "back") return `YOU TURNED BACK IN ${place}. WISE, FOR A WALKER.`;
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
        return b.id === "bifrost" ? `${b.name} · OPEN TODAY (${lit}/${POST_COUNT} POSTS LIT)` : `${b.name} · OPEN TODAY`;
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

  /** How high Ratatoskr is off his stone: three hops of welcome for a hero back from a realm. */
  get welcomeHop(): number {
    const t = (this.realm?.t ?? 0) - 24;
    if (this.ctx.calm || !this.lastTrip || !this.inCamp || t < 0 || t >= 66) return 0;
    return Math.sin((t % 22) / 22 * Math.PI) * (9 - Math.floor(t / 22) * 2);
  }

  /** What the camps make of the hero's last trip, today's or yesterday's: a line each, by who is asked. */
  campTalk(who: number): string | null {
    const trip = this.lastTrip;
    if (!trip?.destination || this.ctx.day - trip.day > 1) return null;
    const place = trip.destination.toUpperCase();
    const lines = trip.outcome === "fell"
      ? [`${place} THREW YOU BACK? REST BY MY FIRE.`, `I HEARD ${place} PUT YOUR LANTERN OUT.`, `NOBODY WINS ${place} THE FIRST TIME. EAT SOMETHING.`]
      : trip.outcome === "back"
        ? [`YOU SAW ${place} AND TURNED ROUND. GOOD SENSE.`, `${place} WILL STILL BE THERE TOMORROW.`, `HOME FROM ${place} IN ONE PIECE. THAT COUNTS.`]
        : HOME_TALK[trip.destination] ?? [`THEY SAY YOU WALKED ${place} AND CAME HOME.`];
    return lines[who % lines.length];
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

  /** The hero stands at an open arch with an empty lantern: nothing beyond will hold them yet. */
  get needsEmber(): boolean {
    const b = this.nearBranch;
    return !!b && this.ctx.day >= b.openDay && !this.ctx.caveAttempted && (this.realm?.ember ?? 0) <= 0;
  }

  private setLevel(): void {
    const fire = this.ctx.fire;
    fire.level = fire.fuel >= 85 ? 3 : fire.fuel >= 45 ? 2 : 1;
    fire.lowFuel = fire.fuel < 25;
  }

  /** The hero's light (radius) up here: the ember's glow, through whatever the realm does to it. */
  get light(): number {
    const r = this.realm;
    if (!r || r.ember <= 0) return 0;
    if (r.rooms) return r.rooms.sight(emberLight(r.ember));
    return emberLight(r.ember);
  }

  /** Whether a lit post, hot spring, or lit dwarf forge warms the hero. */
  get warm(): boolean {
    return !!this.realm?.rooms?.warm;
  }

  /** Whether the contextual button has something to do. */
  get canInteract(): boolean {
    if (this.realm?.kind === "greybox") return false;
    if (this.realm?.rooms) return !!this.prompt?.can;
    return this.canTakeEmber ||
      (this.atBifrostPortal && this.bifrostBlocked === null) ||
      (this.atNiflheimBranch && this.niflheimBlocked === null) ||
      (this.atJotunheimBranch && this.jotunheimBlocked === null) ||
      (this.atSvartalfheimBranch && this.svartalfheimBlocked === null) ||
      (this.atMuspelheimBranch && this.muspelheimBlocked === null) ||
      this.atRatatoskr || this.atDoor;
  }

  /** The contextual action inside the tree. */
  interact(): boolean {
    if (!this.realm || this.realm.kind === "greybox" || this.ctx.heroDown) return false;
    if (this.realm.rooms) {
      const prompt = this.prompt;
      if (!prompt?.can) return false;
      prompt.act();
      return true;
    }
    if (this.canTakeEmber) return this.takeEmber();
    if (this.atBifrostPortal && this.bifrostBlocked === null) return this.cross(() => this.enterBifrost());
    if (this.atNiflheimBranch && this.niflheimBlocked === null) return this.cross(() => this.enterNiflheim());
    if (this.atJotunheimBranch && this.jotunheimBlocked === null) return this.cross(() => this.enterJotunheim());
    if (this.atSvartalfheimBranch && this.svartalfheimBlocked === null) return this.cross(() => this.enterSvartalfheim());
    if (this.atMuspelheimBranch && this.muspelheimBlocked === null) return this.cross(() => this.enterMuspelheim());
    if (this.atRatatoskr) return this.talkToRatatoskr();
    if (this.atDoor) {
      return this.ctx.together({ what: "LEAVE THE ROOTS", cost: "THE EMBER GOES BACK TO THE HEARTH" }, () => this.inCamp && this.atDoor, () => {
        this.leave("out");
        return true;
      });
    }
    return false;
  }

  /** Go through the arch the hero stands at, once the group agrees. */
  private cross(enter: () => boolean): boolean {
    const arch = this.nearBranch!;
    return this.ctx.together({ what: `CROSS TO ${arch.name}`, cost: `USES TODAY'S TRIP AND ${Math.round(this.realm!.ember)} FIRE` },
      () => this.nearBranch === arch && (this.realm?.ember ?? 0) > 0, enter);
  }

  step(): void {
    const r = this.realm;
    if (!r) return;
    // Bound Ember oath (Valhalla): the real hearth keeps burning at day rate while inside the tree.
    if (this.ctx.hasOath("bound-ember") && !this.inCamp && !r.rooms?.met && this.ctx.fire.lit) {
      this.ctx.fire.fuel = Math.max(1, this.ctx.fire.fuel - BURN_DAY);
      this.setLevel();
    }
    if (r.rooms) {
      this.stepRooms(r, r.rooms);
      return;
    }
    if (r.kind === "greybox") {
      this.stepGreybox(r);
      return;
    }
    r.t++;
    this.ctx.eachPlayer(this.ctx.stepRealmHero);
    this.ctx.stepProjectiles();
    this.ctx.stepParticles();
    // In the camp nothing burns: the dream holds the lantern still. Going through an arch ends that.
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

  /** Whether the bargain is for the player being worked on to strike. */
  get helAsksHere(): boolean {
    return !this.ctx.shared || this.realm?.leader === this.ctx.me.id;
  }

  /** Resolve Hel's bargain choice: restore lost cavern wood (+small boon), trade for +24 hearth fire, or keep all ember. */
  chooseHelBargain(choice: "wood" | "fire" | "keep"): boolean {
    const r = this.realm;
    if (!r || !this.helBargainOpen || !this.helAsksHere) return false;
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
    if (giveCoal) this.muspelCoalUsed = true;
    this.fewestFlares = Math.min(this.fewestFlares ?? Infinity, r.flares ?? 0);
    this.ctx.addScore(r.flares ? 350 : 500);
    this.ctx.events.push("boon");
    this.leave("heimdall");
    // On the valley's clock, which only runs again now.
    if (giveCoal) this.coalAt = this.ctx.t;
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
    const bonusForge = (r.rooms as Svartalfheim).lit.has("N");
    this.svartalfheimCleared = true;
    const had = this.grateLevel;
    this.grateLevel = raised(had);
    const better = this.grateLevel !== had;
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
      emberLeft: fuelHome, gained, gift: better ? "grate" : undefined,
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
        better
          ? `DWARF-FORGED GRATE${had ? " II" : ""}: GUSTS & BRUTES TAKE ${Math.round((1 - GRATE_DAMAGE_MULT[this.grateLevel]) * 100)}% LESS FIRE`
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
    const had = this.hearthstoneLevel;
    this.hearthstoneLevel = raised(had);
    const better = this.hearthstoneLevel !== had;
    this.ctx.addScore(quiet ? 450 : 340);
    this.ctx.events.push("boon");
    this.leave("heimdall");
    const fire = this.ctx.fire;
    this.ctx.syncUpgradeStats();
    const before = fire.fuel;
    fire.fuel = Math.min(fire.maxFuel, fire.fuel + fuelHome);
    this.setLevel();
    fire.stoked = 22;
    const gained = Math.round(fire.fuel - before);
    this.lastTrip = {
      destination: r.kind, outcome: "heimdall", day: this.ctx.day,
      emberLeft: fuelHome, gained, gift: better ? "hearthstone" : undefined,
    };
    this.ctx.openStoryCard({
      kind: "left",
      title: "THE GIANT'S HALL",
      accent: "#d4b47c",
      lines: [
        quiet
          ? "SHE SMILES BY HER HEARTH. ONLY THE LAST OF THEM WOKE."
          : "SHE LAUGHS AT YOUR FOOTSTEPS AND SETS A STONE IN YOUR PACK.",
        "YOU WAKE BY YOUR FIRE WITH A DEEPER HEARTH.",
      ],
      costs: [
        better
          ? `GIANT'S HEARTHSTONE${had ? " II" : ""}: THE HEARTH NOW HOLDS ${fire.maxFuel}`
          : "THE HEARTHSTONE WARMS YOUR FIRE AGAIN",
        `GIANTS WOKEN ${r.giantWakes ?? 0} · BEST ${this.fewestWakes}${quiet ? " · +110 SCORE" : ""}`,
        `THE HEARTH GAINS ${gained} FIRE`,
      ],
    });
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
  enterBifrost(): boolean {
    const r = this.realm;
    if (!r || !this.inCamp || this.bifrostBlocked !== null) return false;
    r.crossed = true;
    this.ctx.caveAttempted = true;
    this.enterRooms(r, this.roomsOf(r));
    this.ctx.banner("THE BIFROST · KEEP THE EMBER ALIVE", "#c8b4ff");
    return true;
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
    for (const { body } of this.ctx.players) body.hp = Math.ceil(body.maxHp * CAVE_FALL_HP);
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
    this.stepOut();
    const h = this.ctx.hero;
    if (how === "out") {
      // The lantern's fire goes back the way it came, into the hearth, and the hero steps out of the root.
      const fire = this.ctx.fire;
      fire.fuel = Math.min(fire.maxFuel, fire.fuel + ember);
      this.setLevel();
      const root = this.root;
      if (root) {
        this.ctx.placeHeroes({ x: root.x, y: root.y - 30, yaw: Math.PI, vx: 0, vy: 0, dashTimer: 0 });
        h.z = this.ctx.surfaceZ(h.x, h.y);
      }
      this.ctx.soundAt("tree-out", h);
      this.ctx.banner(ember > 0 ? `BACK IN THE VALLEY · ${Math.round(ember)} FIRE BACK TO THE HEARTH` : "BACK IN THE VALLEY", "#c8b4ff");
      return;
    }
    const fire = this.ctx.fire;
    const spot = [[0, 30], [0, -30], [30, 0], [-30, 0]].find(([dx, dy]) => this.ctx.canWalkTo(fire.x + dx, fire.y + dy)) ?? [0, 30];
    this.ctx.placeHeroes({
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
      this.rimeResinDay === null && !this.niflheimCleared && !this.jotunheimCleared && !this.hearthstoneLevel &&
      !this.svartalfheimCleared && !this.grateLevel && !this.muspelheimCleared && !this.muspelCoalUsed &&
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
      hasHearthstone: this.hearthstoneLevel > 0 || undefined,
      hearthstoneRaised: this.hearthstoneLevel === 2 || undefined,
      svartalfheimCleared: this.svartalfheimCleared || undefined,
      hasGrate: this.grateLevel > 0 || undefined,
      grateRaised: this.grateLevel === 2 || undefined,
      muspelheimCleared: this.muspelheimCleared || undefined,
      muspelCoalUsed: this.muspelCoalUsed || undefined,
      fewestWakes: this.fewestWakes,
      fewestFlares: this.fewestFlares,
      helheimCleared: this.helheimCleared || undefined,
      lastFallWood: this.lastFallWood || undefined,
    };
  }

  load(save: RealmSave | undefined): void {
    this.litPosts = this.litPosts.map((_, i) => !!save?.litPosts?.includes(i));
    this.climbs = save?.climbs ?? 0;
    this.gift = save?.gift ? { ...save.gift } : null;
    this.lastTrip = save?.lastTrip ? { ...save.lastTrip } : null;
    this.ratatoskrTalked = save?.ratatoskrTalked ?? 0;
    this.rimeResinDay = save?.rimeResinDay ?? null;
    this.niflheimCleared = !!save?.niflheimCleared;
    this.jotunheimCleared = !!save?.jotunheimCleared;
    this.hearthstoneLevel = !save?.hasHearthstone ? 0 : save.hearthstoneRaised ? 2 : 1;
    this.svartalfheimCleared = !!save?.svartalfheimCleared;
    this.grateLevel = !save?.hasGrate ? 0 : save.grateRaised ? 2 : 1;
    this.muspelheimCleared = !!save?.muspelheimCleared;
    this.muspelCoalUsed = !!save?.muspelCoalUsed;
    this.coalAt = -Infinity;
    this.fewestWakes = save?.fewestWakes;
    this.fewestFlares = save?.fewestFlares;
    this.helheimCleared = !!save?.helheimCleared;
    this.lastFallWood = save?.lastFallWood ?? 0;
  }
}

/** A bearing as the compass point it comes from (the night spawns at `cos`, `sin` of it). */
export function compass(bearing: number): string {
  const names = ["E", "NE", "N", "NW", "W", "SW", "S", "SE"];
  const a = ((bearing % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  return names[Math.round(a / (Math.PI / 4)) % 8];
}
