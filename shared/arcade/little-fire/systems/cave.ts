/**
 * The cavern expedition as its own mode: going in and out, the chambers and
 * their guardians, traps and drips, the map and what the torch has revealed,
 * pathfinding through the rock, and the chest at the end. It owns `sim.cave`;
 * the surface is set aside by the sim while an expedition runs.
 */
import { hudFrame } from "../../pixel/hud";
import { clamp } from "../../pixel/kinds";
import { mulberry32 } from "../../pixel/terrain";
import { buildCave, caveSteps, finishCave, CAVE_TILE, caveBodyAt, caveCellKey, type CaveDrop, type CaveGate, type CaveSideZone, caveTileKey, onRegionStory } from "../cave";
import { caveAttackHits, type CaveBossAttack, caveBossFollowUp, caveBossFor, caveGroundBlow, planCaveBossAttack } from "../cave-boss";
import { type CaveFoePlan, PERCH_BANDS, planCaveEncounter, planSideEncounter } from "../cave-encounters";
import { prepareCaveEntryChunks } from "../cave-chunks";
import { CaveFlow, DECK_NODE, onCliffLip, prepareFlowGrid } from "../cave-nav";
import { CAVE_STEP } from "../cave-relief";
import { CAVE_DRIP_LAND_TICK, caveDripCycle, nearbyCaveScenery } from "../cave-scenery";
import { type CaveTrap, stepCaveTraps, TRAP_DAMAGE, type TrapWalker } from "../cave-traps";
import { type BatBrain, FOES, type TitanBrain } from "../foes";
import { gearBase, gearOffer, type GearRoll, RARITY_COLOR, RIMEWEAVE_DAY } from "../equipment";
import type { Enemy } from "../sim";
import {
  CAVE_BOSS_DAMAGE, CAVE_BOSS_DAMAGE_PER_DAY, CAVE_BOSS_DAZE, CAVE_BOSS_HP, CAVE_BOSS_HP_PER_DAY, CAVE_DEPTH_GROWTH,
  CAVE_DAY_DAMAGE_GROWTH, CAVE_FOE_DAMAGE_MULT, CAVE_FOE_HP_MULT, CAVE_LATE_HP_GROWTH, GUARDIAN_DAMAGE, GUARDIAN_HP, GUARDIAN_SCORE, GUARDIAN_VISIT_SHARE, WORLD_R,
} from "../tuning";
import { actForDay, GUARDIAN_NIGHT } from "../acts";
import { MAX_RELICS, type OwnedRelic, RELIC_BY_ID, relicLevel, type RelicId, relicOffer, takeRelic } from "../relics";
import type { SimCtx } from "./ctx";

/** Act III's cavern guardian: which one it is, and the wounds it carries between visits. */
export interface GuardianState {
  /** Picks its look and name (`caveBossFor`), fixed for the run. */
  seed: number;
  hp: number;
  maxHp: number;
  defeated: boolean;
  /** The day it fell, so the runestone tells each earlier dawn as it was (missing in older saves). */
  slainDay?: number;
}

/** The guardian's escape: its roar (and the blast on this tick), its run, and its burrow into the rock. */
const GUARDIAN_ROAR_TICKS = 42;
const GUARDIAN_ROAR_BLAST = 16;
const GUARDIAN_RUN_TICKS = 32;
const GUARDIAN_RUN_SPEED = 1.9;
const GUARDIAN_BURROW_TICKS = 45;
const GUARDIAN_BURROW_DEPTH = 34;
/** Ticks after the guardian has burrowed before the hero moves again: the camera's way back. */
const GUARDIAN_ESCAPE_SETTLE = 30;

/** How far the hero sees underground, in tiles: the reach of the torch, and what the cave map reveals. */
const CAVE_SIGHT_TILES = 8;
/** Allow climbers time to catch up to the floor after going up a ledge. */
const VOID_MARGIN = 2 * CAVE_STEP;
const VOID_GRACE_TICKS = 30;
/** A chamber's reinforcements: the waves still to come, and the next one's foes at their marks while they flare. */
interface PendingWaves {
  waves: CaveFoePlan[][];
  marked: { foe: CaveFoePlan; spot: { x: number; y: number; z: number } }[];
  timer: number;
}
/** Ticks a reinforcement wave's marks flare before it pours in. */
const WAVE_WARNING = 75;
const HERO_REACH_DX = [CAVE_TILE, -CAVE_TILE, 0, 0] as const;
const HERO_REACH_DY = [0, 0, CAVE_TILE, -CAVE_TILE] as const;

type CaveFloorCell = ReturnType<typeof buildCave>["world"]["floor"] extends Map<number, infer V> ? V : never;
type RegionFloorBuckets = { key: number; cell: CaveFloorCell }[][];
const regionFloorCache = new WeakMap<object, RegionFloorBuckets>();

/** Bucket floor tiles by region in exact `floor` iteration order so spawn/cache queries avoid full-map scans. */
function getRegionFloorBuckets(cave: Pick<ReturnType<typeof buildCave>, "world" | "regions">): RegionFloorBuckets {
  let buckets = regionFloorCache.get(cave.world.floor);
  if (!buckets) {
    const regions = cave.regions;
    buckets = Array.from({ length: regions.length }, () => []);
    for (const [key, cell] of cave.world.floor) {
      const cx = cell.x + CAVE_TILE / 2, cy = cell.y + CAVE_TILE / 2;
      for (let i = 0; i < regions.length; i++) {
        const r = regions[i];
        if (Math.abs(cx - r.x) < r.width - 14 && Math.abs(cy - r.origin) < r.depth - 18) {
          buckets[i].push({ key, cell });
        }
      }
    }
    regionFloorCache.set(cave.world.floor, buckets);
  }
  return buckets;
}

export type CaveCtx = Pick<SimCtx,
  | "H" | "W" | "addScore" | "animT" | "banner" | "burst" | "calm" | "canWalkTo" | "cancel" | "prepareCave" | "caveEntrance" | "caveEntrances"
  | "damageEnemy" | "damageToHero" | "day" | "endRun" | "enemies" | "events" | "groundHeight" | "hero"
  | "dust" | "healFxT" | "heroClass" | "hud" | "keys" | "knockHeroDown" | "moveTarget" | "phase" | "pops" | "rand" | "riverCenterY"
  | "riverHalfWidth" | "seed" | "shake" | "shockwaves" | "showMap" | "showSheet" | "soundAt" | "spawnBoss" | "spawnWaveEnemy"
  | "state" | "stepEnemies" | "stepEnemyCall" | "stepHero" | "stepParticles" | "stepProjectiles" | "stepSkyBolts"
  | "stepSoundscape" | "stepWarnings" | "surfaceZ" | "suspendSurface" | "syncUpgradeStats" | "t" | "trees" | "relics"
  | "startCutaway" | "afterlife" | "caveTrapDamageMult" | "caveSightBonus" | "gearClaimDay" | "claimCaveGear" | "ownedEquipment">;

export class CaveMode {
  constructor(private readonly ctx: CaveCtx) {
    ctx.prepareCave = () => this.prepareCave();
  }

  private preparation: {
    seed: number;
    quadrant: number;
    steps: ReturnType<typeof caveSteps>;
    ready?: ReturnType<typeof buildCave>;
    flowReady?: boolean;
    chunks?: ReturnType<typeof prepareCaveEntryChunks>;
  } | null = null;

  private quadrant(entrance: { x: number; y: number }): number {
    return (entrance.x > 0 ? 2 : 0) + (entrance.y > 0 ? 1 : 0);
  }

  private entryY(cave: ReturnType<typeof buildCave>): number {
    return -cave.rooms[0].halfLength + 24;
  }

  /** One bounded batch per surface tick. Keep the mutable layout private
   * until entry, then transfer ownership exactly once. */
  private prepareCave(): void {
    const entrance = this.ctx.caveEntrance;
    if (!entrance || this.caveAttempted || this.ctx.phase !== "day" || this.ctx.state !== "play") {
      this.preparation = null;
      return;
    }
    const dx = entrance.x - this.ctx.hero.x, dy = entrance.y - this.ctx.hero.y;
    const distance2 = dx * dx + dy * dy;
    // Start with enough walking time for ~150 batches. Allow some
    // backtracking at the boundary without starting from scratch.
    if (distance2 > 640 * 640) this.preparation = null;
    if (distance2 > 480 * 480) return;
    const seed = this.caveSeed, quadrant = this.quadrant(entrance);
    if (this.preparation?.seed !== seed || this.preparation.quadrant !== quadrant) {
      this.preparation = { seed, quadrant, steps: caveSteps(seed, quadrant) };
    }
    const job = this.preparation;
    if (!job.ready) {
      const result = job.steps.next();
      if (result.done) {
        job.ready = result.value;
        job.chunks = prepareCaveEntryChunks(job.ready, this.ctx.seed, this.entryY(job.ready));
      }
    } else if (!job.flowReady) {
      prepareFlowGrid(job.ready.world.floor, job.ready.world.decks);
      getRegionFloorBuckets(job.ready);
      job.flowReady = true;
    } else if (job.chunks?.next().done) {
      job.chunks = undefined;
    }
  }

  private takeLayout() {
    const job = this.preparation;
    this.preparation = null;
    const seed = this.caveSeed, quadrant = this.quadrant(this.ctx.caveEntrance!);
    if (job?.seed !== seed || job.quadrant !== quadrant) return buildCave(seed, quadrant);
    return job.ready ?? finishCave(job.steps);
  }

  cave: (ReturnType<typeof buildCave> & { index: number; cleared: boolean }) | null = null;

  /** The chest's relics this visit (`relics.ts`), drawn on entering. */
  chestOffer: RelicId[] = [];
  gearChoices: GearRoll[] = [];
  gearCache: CaveSideZone | null = null;
  private gearSoundPlayed = false;

  get gearZone(): CaveSideZone | null {
    return this.cave && this.ctx.gearClaimDay !== this.ctx.day ? this.gearCache : null;
  }
  /** A relic taken with three carried: waiting for the one to give up. */
  pendingRelic: RelicId | null = null;

  restoreSurface: (() => void) | null = null;

  caveAttempted = false;

  /** Cave floor tiles the hero has been within sight of: the cave map's fog of war. */
  caveSeen = new Set<number>();

  /** Side tunnels (`t<band>`) and overpasses (`o<band>`) the hero has glimpsed: the map shows the rest of their way faintly. */
  caveGlimpsed = new Set<string>();

  /** Which side route each tunnel or overpass tile belongs to. */
  private caveRouteTiles = new Map<number, string>();

  private caveSightKey = -1;
  private caveSightRadius = CAVE_SIGHT_TILES;

  /** How far the cave map is dragged north/east of the hero, in screen pixels. */
  caveMapPan = 0;
  caveMapPanX = 0;

  caveMapDrag: { x: number; y: number; panX: number; pan: number; moved: boolean } | null = null;

  /** Regions the hero has entered / cleared during this expedition (supports non-linear 2D exploration). */
  visitedRegions = new Set<number>();
  clearedRegions = new Set<number>();
  /** Cross-room keys collected by clearing key-holding chambers during this expedition. */
  collectedKeys = new Set<string>();
  /** Active parabolic hop off a one-way overlook drop ledge. */
  dropHop: {
    fromX: number; fromY: number; fromZ: number;
    toX: number; toY: number; toZ: number;
    t: number; dur: number; toRegion: number;
  } | null = null;
  /**
   * Each fought chamber's reinforcements still to come, by region: they gather at their marks once the
   * room is empty, then pour in. Kept per room, so stepping into a side wing doesn't drop the hub's.
   */
  private pendingWaves = new Map<number, PendingWaves>();
  /** Side ambush zones (grottoes, wardstone pockets) already woken this expedition. */
  triggeredSideZones = new Set<string>();

  caveRun = -1;

  /** Act III's guardian, once it has woken; null before Act III. */
  guardian: GuardianState | null = null;
  /** The guardian in this visit's last chamber, and the health at which it flees deeper. */
  private guardianFoe: Enemy | null = null;
  /** Ticks the hero is still held after the guardian has burrowed away, while the camera eases back. */
  private escapeSettle = 0;
  private guardianFloor = 0;

  private get caveSeed(): number {
    return this.ctx.seed ^ Math.imul(this.caveRun, 0x9e3779b9) ^ Math.imul(this.ctx.day, 0x85ebca6b);
  }

  /** Tread routes in the cavern: toward the tapped point, and from every tile toward the hero. */
  private readonly heroFlow = new CaveFlow();

  private readonly foeFlow = new CaveFlow();

  /** Crawlers scale cliffs, so they route over every height. */
  private readonly climbFlow = new CaveFlow(Infinity);

  private heroFlowStamp = "";
  private heroFlowTick = -Infinity;
  private heroFlowGoal = { x: 0, y: 0 };

  private foeFlowStamp = "";

  private foeFlowTick = -Infinity;
  private foeFlowOriginX = 0;
  private foeFlowOriginY = 0;

  private climbFlowStamp = "";

  private climbFlowTick = -Infinity;
  private climbFlowOriginX = 0;
  private climbFlowOriginY = 0;

  /** Last tick on which any CaveFlow rebuilt, so hero/foe/climb floods don't stack on one frame. */
  private lastFlowBuildTick = -Infinity;

  /** Cached set of tile keys currently blocked by closed gates (invalidated when gate state changes). */
  private closedGateTiles = new Set<number>();
  private closedGateStamp = "";

  private lastGateSound = -1;

  private chestSoundPlayed = false;

  get canDrainCaveLake(): boolean {
    const sluice = this.cave?.sluice;
    return !!sluice && !sluice.drained && Math.hypot(this.ctx.hero.x - sluice.x, this.ctx.hero.y - sluice.y) < 23;
  }

  drainCaveLake(): void {
    const cave = this.cave!;
    cave.sluice.drained = true;
    cave.sluice.drainProgress = 0;
    this.ctx.soundAt("world-sluice", cave.sluice);
    for (const step of cave.sluice.stairs) {
      const cell = cave.world.floor.get(caveTileKey(step.x, step.y));
      if (cell) cell.z = step.z;
    }
    this.ctx.banner("WATER LOWERED · CROSS THE STEPS", "#8fffe0");
    this.ctx.events.push("select");
  }

  get nearbyCrackedWall() {
    return this.caveRoom?.secrets.find(wall => wall.hits > 0 &&
      Math.abs(this.ctx.hero.y - wall.y) < 19 && Math.hypot(this.ctx.hero.x - wall.x, this.ctx.hero.y - wall.y) <= 34);
  }

  /** Whether (hx, hy) is on the far (`toRegion`) side of a directional gate. */
  private onGateFarSide(g: CaveGate, hx: number, hy: number): boolean {
    if (g.dir === "N") return hy > g.y + 4;
    if (g.dir === "S") return hy < g.y - 4;
    if (g.dir === "E") return hx > g.x + 4;
    if (g.dir === "W") return hx < g.x - 4;
    return false;
  }

  get nearbyGateLever(): CaveGate | null {
    const cave = this.cave;
    if (!cave) return null;
    const h = this.ctx.hero;
    return cave.gates.find(g => {
      if (!g.openFromFar || g.unbarred) return false;
      if (g.lever && Math.hypot(h.x - g.lever.x, h.y - g.lever.y) < 26 && Math.abs(h.z - g.lever.z) <= CAVE_STEP * 2) {
        return true;
      }
      // Also allow unbarring directly from the far (`toRegion`) side of the gate itself!
      return this.onGateFarSide(g, h.x, h.y)
        && Math.hypot(h.x - g.x, h.y - g.y) < 34
        && Math.abs(h.z - g.z) <= CAVE_STEP * 3;
    }) ?? null;
  }

  pullGateLever(gate = this.nearbyGateLever): boolean {
    if (!gate || !gate.openFromFar || gate.unbarred) return false;
    gate.unbarred = true;
    this.resetRoutes();
    this.ctx.soundAt("world-gate", gate.lever ?? gate);
    if (gate.lever) this.ctx.burst(gate.lever.x, gate.lever.y, gate.lever.z + 8, "#ffd36b", 12);
    this.ctx.events.push("select");
    this.ctx.banner("BARRED GATE UNLOCKED", "#8fffe0");
    return true;
  }

  get nearbyBarredGate(): CaveGate | null {
    const cave = this.cave;
    if (!cave) return null;
    const h = this.ctx.hero;
    return cave.gates.find(g =>
      g.openFromFar && !g.unbarred
      && !this.onGateFarSide(g, h.x, h.y)
      && Math.hypot(h.x - g.x, h.y - g.y) < 28
      && Math.abs(h.z - g.z) <= CAVE_STEP * 2,
    ) ?? null;
  }

  get nearbyKeyLockedGate(): CaveGate | null {
    const cave = this.cave;
    if (!cave) return null;
    const h = this.ctx.hero;
    return cave.gates.find(g =>
      g.lock && !g.openFromFar && !this.collectedKeys.has(g.lock)
      && Math.hypot(h.x - g.x, h.y - g.y) < 28
      && Math.abs(h.z - g.z) <= CAVE_STEP * 2,
    ) ?? null;
  }

  get nearbyCaveDrop(): CaveDrop | null {
    const cave = this.cave;
    if (!cave || this.dropHop) return null;
    const h = this.ctx.hero;
    return cave.drops.find(d => {
      if (Math.hypot(h.x - d.lipX, h.y - d.lipY) >= 20) return false;
      // Must be on the upper lip height (strictly within CAVE_STEP, never the >=12-unit lower floor)
      // AND on the upper side of the cliff seam so landing never re-offers DROP.
      if (Math.abs(h.z - d.lipZ) > CAVE_STEP) return false;
      if (d.dir === "N") return h.y <= d.lipY + CAVE_TILE / 2;
      if (d.dir === "S") return h.y >= d.lipY - CAVE_TILE / 2;
      if (d.dir === "E") return h.x <= d.lipX + CAVE_TILE / 2;
      return h.x >= d.lipX - CAVE_TILE / 2;
    }) ?? null;
  }

  performCaveDrop(drop = this.nearbyCaveDrop): boolean {
    if (!drop || this.dropHop) return false;
    const h = this.ctx.hero;
    this.ctx.moveTarget = null;
    this.ctx.cancel();
    h.yaw = Math.atan2(drop.landX - h.x, drop.landY - h.y);
    this.dropHop = {
      fromX: h.x, fromY: h.y, fromZ: h.z,
      toX: drop.landX, toY: drop.landY, toZ: drop.landZ,
      t: 0, dur: 28, toRegion: drop.toRegion,
    };
    this.ctx.soundAt("world-gate", { x: drop.lipX, y: drop.lipY });
    this.ctx.dust(h.x, h.y, h.z + 2, "#b49a86", 6);
    this.ctx.events.push("select");
    return true;
  }

  breakCavePot(pot: { x: number; y: number; healing: number; broken: boolean }): void {
    pot.broken = true;
    // The pot no longer blocks its tile, so every route is rebuilt round the opening.
    this.resetRoutes();
    this.ctx.soundAt("world-pot-break", pot);
    this.ctx.burst(pot.x, pot.y, 5, "#c98d64", 11);
    this.ctx.dust(pot.x, pot.y, this.ctx.surfaceZ(pot.x, pot.y) + 2, "#b49a86", 6);
    if (pot.healing > 0 && this.ctx.hero.hp < this.ctx.hero.maxHp) {
      const healed = Math.min(pot.healing, this.ctx.hero.maxHp - this.ctx.hero.hp);
      this.ctx.hero.hp += healed;
      this.ctx.healFxT = this.ctx.animT;
      this.ctx.soundAt("world-heal", this.ctx.hero);
      this.ctx.events.push("world-heal");
      this.ctx.burst(this.ctx.hero.x, this.ctx.hero.y, 10, "#8ff0a4", 14);
      this.ctx.pops.push({ text: `+${healed} HP`, color: "#a8edb3", x: this.ctx.hero.x, y: this.ctx.hero.y, z: this.ctx.hero.z + 22, life: 45 });
    }
  }

  /** One tick underground, in place of the surface's. */
  stepCave(): void {
    if (!this.cave) return;
    if (this.caveRewardOpen) {
      this.soundCaveChest();
      return;
    }
    if (this.dropHop) {
      const hop = this.dropHop;
      hop.t++;
      const u = clamp(hop.t / hop.dur, 0, 1);
      const h = this.ctx.hero;
      h.x = hop.fromX + (hop.toX - hop.fromX) * u;
      h.y = hop.fromY + (hop.toY - hop.fromY) * u;
      h.z = hop.fromZ + (hop.toZ - hop.fromZ) * u + 14 * 4 * u * (1 - u);
      if (hop.t >= hop.dur) {
        h.x = hop.toX;
        h.y = hop.toY;
        h.z = this.ctx.surfaceZ(hop.toX, hop.toY, hop.toZ);
        const targetRegion = hop.toRegion;
        this.dropHop = null;
        this.resetRoutes();
        this.ctx.dust(h.x, h.y, h.z + 2, "#b49a86", 10);
        if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 1.5);
        // Transition active chamber immediately to the dropped-into room so routing, encounters,
        // and far-side lever logic recognize the hero has arrived on the lower level.
        if (this.cave && targetRegion !== this.cave.index) {
          this.cave.index = targetRegion;
          if (this.visitedRegions.has(targetRegion)) {
            this.cave.cleared = this.clearedRegions.has(targetRegion);
          } else {
            this.visitedRegions.add(targetRegion);
            this.startCaveEncounter();
          }
        }
      }
    } else {
      this.ctx.stepHero();
    }
    this.revealCave();
    // Smoothly animate the sluice water draining away over ~1.25s with subtle rumble & foam bursts.
    const sluice = this.cave.sluice;
    if (sluice.drained && sluice.drainProgress < 1) {
      sluice.drainProgress = Math.min(1, sluice.drainProgress + 1 / 75);
      if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 0.85 * (1 - sluice.drainProgress));
      if (Math.round(sluice.drainProgress * 75) % 8 === 0 && sluice.stairs.length > 0) {
        const s = sluice.stairs[Math.floor(this.ctx.rand() * sluice.stairs.length)];
        this.ctx.dust(s.x + 6, s.y + 6, sluice.level - 12 * sluice.drainProgress, "#9fe8e0", 5);
      }
    }
    for (const ward of this.cave.wards) {
      if (ward && !ward.lit && Math.hypot(this.ctx.hero.x - ward.x, this.ctx.hero.y - ward.y) < 16) {
        ward.lit = true;
        this.resetRoutes();
        this.ctx.soundAt("world-wardstone", ward);
        this.ctx.events.push("select");
        this.ctx.banner("WARDSTONE LIT", "#8fffe0");
      }
    }
    for (const spring of nearbyCaveScenery(this.cave.scenery.springs, this.ctx.hero.x, this.ctx.hero.y, 30)) {
      if (spring.used || this.ctx.hero.hp >= this.ctx.hero.maxHp || Math.hypot(this.ctx.hero.x - spring.x, this.ctx.hero.y - spring.y) > (spring.kind === "lake" ? 30 : 18)) continue;
      spring.used = true;
      this.ctx.hero.hp = Math.min(this.ctx.hero.maxHp, this.ctx.hero.hp + 24);
      this.ctx.events.push("select");
      this.ctx.banner("RESTORED AT THE SPRING", "#8fffe0");
    }
    this.removeFoesBelowFloor();
    this.ctx.stepProjectiles();
    this.ctx.stepEnemies();
    this.stepGuardian();
    if (!this.cave || this.ctx.state !== "play") return;
    this.stepCaveTraps();
    if (!this.cave || this.ctx.state !== "play") return;
    this.stepCaveDrips();
    this.ctx.stepEnemyCall();
    this.ctx.stepSoundscape();
    this.ctx.stepWarnings();
    this.ctx.stepParticles();
    this.ctx.stepSkyBolts();
    // Spawn side-zone ambushes before the blocker check so a new in-chamber foe holds this chamber's gate on the same tick.
    this.stepSideZones();
    const activeRegion = this.cave.regions[this.cave.index];
    // Only foes inside the current chamber on its active story (or bosses/nests) hold its gate;
    // lower-story foes or unkilled foes in earlier rooms never lock another chamber's gate.
    const blockingFoes = this.ctx.enemies.some(e =>
      e.hp > 0 && (e.isBoss || e.nest || (
        onRegionStory(activeRegion, e.z)
        && Math.abs(e.x - activeRegion.x) < activeRegion.width + 60
        && Math.abs(e.y - activeRegion.origin) < activeRegion.depth + 60
      )));
    if (!blockingFoes && this.stepWaves()) return;
    if (!blockingFoes) {
      this.cave.cleared = true;
      this.clearedRegions.add(this.cave.index);
      const keyId = activeRegion.keyId;
      if (keyId && !this.collectedKeys.has(keyId)) {
        this.collectedKeys.add(keyId);
        this.resetRoutes();
        this.ctx.events.push("select");
        this.ctx.banner("KEY CLAIMED · SEALED GATE UNLOCKED", "#ffd36b");
      }
    }
    if (this.caveRewardOpen) this.soundCaveChest();
    if (this.cavePathOpen && this.cave.index < this.cave.regions.length - 1 && this.lastGateSound !== this.cave.index) {
      const region = this.cave.regions[this.cave.index];
      const gate = this.cave.gates.find(g => g.regionIndex === this.cave!.index);
      this.lastGateSound = this.cave.index;
      this.ctx.soundAt("world-gate", gate ? { x: gate.x, y: gate.y } : { x: region.x, y: region.gateY });
    }
    // Enter any region whose 3D bounds (x, y, and story height z) the hero steps into.
    for (let i = 0; i < this.cave.regions.length; i++) {
      if (i === this.cave.index) continue;
      const r = this.cave.regions[i];
      const dx = Math.abs(this.ctx.hero.x - r.x);
      const dy = Math.abs(this.ctx.hero.y - r.origin);
      if (dx >= r.width - 6 || dy >= r.depth - 12 || !onRegionStory(r, this.ctx.hero.z)) continue;
      if (this.visitedRegions.has(i)) {
        // Backtracking into a visited chamber makes it the active region again, restoring its clearance
        // without re-spawning its encounter. Otherwise an uncleared side wing keeps the hub's gate logic.
        this.cave.index = i;
        this.cave.cleared = this.clearedRegions.has(i);
        break;
      }
      // Unvisited room: optional side wings can be entered anytime; critical-path rooms require current room clear/open.
      if (r.role === "side_wing" || this.cavePathOpen || this.clearedRegions.has(this.cave.index)) {
        this.cave.index = i;
        this.visitedRegions.add(i);
        this.startCaveEncounter();
        break;
      }
    }
  }

  /** An unreachable foe must never keep the encounter gate locked. */
  private removeFoesBelowFloor(): void {
    const floor = this.cave!.world.floor;
    const enemies = this.ctx.enemies;
    for (let i = enemies.length - 1; i >= 0; i--) {
      const foe = enemies[i];
      if (foe.fleeing) continue; // The guardian's scripted burrow ends on its own.
      const finite = Number.isFinite(foe.x) && Number.isFinite(foe.y) && Number.isFinite(foe.z);
      // The lowest tile at these coordinates is the floor, even under a deck.
      const tile = finite ? floor.get(caveTileKey(foe.x, foe.y)) : undefined;
      if (tile && foe.z >= tile.z - VOID_MARGIN) {
        if (foe.belowFloorTicks) foe.belowFloorTicks = 0;
        continue;
      }
      foe.belowFloorTicks = (foe.belowFloorTicks ?? 0) + 1;
      if (finite && foe.belowFloorTicks < VOID_GRACE_TICKS) continue;
      enemies.splice(i, 1);
      if (foe.guardian) this.slayGuardian();
    }
  }

  placeCaveEntrances(): void {
    const roll = mulberry32(this.ctx.seed ^ 0x418ee707);
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (let i = 0; i < 100; i++) {
          const x = sx * WORLD_R * (0.62 + roll() * 0.23);
          const y = sy * WORLD_R * (0.62 + roll() * 0.23);
          if (!this.ctx.canWalkTo(x, y) || !this.ctx.canWalkTo(x, y - 24) ||
              Math.abs(y - this.ctx.riverCenterY(x)) < this.ctx.riverHalfWidth(x) + 32) continue;
          this.ctx.caveEntrances.push({ x, y, z: this.ctx.groundHeight(x, y) });
          break;
        }
      }
    }

    // Keep the arch and approach clear of crowns as well as trunks.
    this.ctx.trees = this.ctx.trees.filter(tree => !this.ctx.caveEntrances.some(entrance => {
      const approachY = clamp(tree.y, entrance.y - 28, entrance.y + 8);
      return Math.hypot(tree.x - entrance.x, tree.y - approachY) < 24 + 24 * tree.scale;
    }));
  }

  resetGuardian(): void {
    this.guardian = null;
    this.guardianFoe = null;
  }

  /** The guardian, woken if it has not been yet. */
  private wakeGuardian(): GuardianState {
    this.guardian ??= {
      seed: (this.ctx.seed ^ Math.imul(this.caveRun + 1, 0x9e3779b9) ^ 0x47554152) >>> 0,
      hp: GUARDIAN_HP, maxHp: GUARDIAN_HP, defeated: false,
    };
    return this.guardian;
  }

  /** The guardian's name, waking it (the Act III card names it). */
  guardianName(): string {
    return caveBossFor(this.wakeGuardian().seed).name.toUpperCase();
  }

  /**
   * Who waits at the end of today's cavern, for the crown over its mouth: the guardian in
   * Act III, else the day's boss (`caveSeed` is the seed `startCaveEncounter` uses).
   */
  get caveBossAhead(): { variant: number; color: string; guardian: boolean } {
    const guardian = this.guardianAwaits;
    const boss = caveBossFor(guardian ? this.wakeGuardian().seed : this.caveSeed);
    return { variant: boss.variant, color: boss.color, guardian };
  }

  /** In Act III, with the guardian still alive, the cavern's last chamber holds it. */
  private get guardianAwaits(): boolean {
    return actForDay(this.ctx.day)?.number === 3 && !this.guardian?.defeated;
  }

  /** On night 9 a living guardian climbs out: its state, or null when it lies dead. */
  climbingGuardian(): GuardianState | null {
    if (this.ctx.day !== GUARDIAN_NIGHT || this.cave || this.guardian?.defeated) return null;
    return this.wakeGuardian();
  }

  /** The fleeing guardian, for the camera to follow while it gets away; null otherwise. */
  get guardianEscape(): { x: number; y: number; z: number } | null {
    const foe = this.guardianFoe;
    return foe?.fleeing ? { x: foe.x, y: foe.y, z: foe.z } : null;
  }

  /** True while the guardian's escape plays and the camera comes back: the hero takes no input meanwhile. */
  get heroHeld(): boolean {
    return !!this.guardianFoe?.fleeing || this.escapeSettle > 0;
  }

  /** The guardian has fallen, underground or on the surface: Act III is won. */
  slayGuardian(): void {
    const g = this.guardian;
    if (!g || g.defeated) return;
    g.defeated = true;
    g.slainDay = this.ctx.day;
    g.hp = 0;
    this.guardianFoe = null;
    this.ctx.addScore(GUARDIAN_SCORE);
    this.ctx.events.push("win", "sting-victory");
    this.ctx.banner(`THE GUARDIAN IS SLAIN · ACT III WON (+${GUARDIAN_SCORE})`, "#ffd58c");
  }

  /**
   * Keeps the guardian's wounds in step with the fight. Once this visit has
   * hurt it enough it escapes, as a short scripted scene: it roars and its
   * shockwave knocks the hero flat, it charges off away from the hero, and it
   * burrows down into the rock. It takes no damage and makes no attacks
   * meanwhile, and the chamber clears once it is gone.
   */
  private stepGuardian(): void {
    if (this.escapeSettle > 0) this.escapeSettle--;
    const foe = this.guardianFoe, g = this.guardian;
    if (!foe || !g || g.defeated) return;
    if (foe.fleeing) {
      this.stepGuardianEscape(foe, g);
      return;
    }
    if (foe.hp <= 0) return;
    if (foe.hp > this.guardianFloor) {
      g.hp = foe.hp;
      return;
    }
    g.hp = foe.hp = Math.max(1, this.guardianFloor);
    const hero = this.ctx.hero;
    const d = Math.hypot(foe.x - hero.x, foe.y - hero.y) || 1;
    foe.fleeing = { phase: "roar", t: 0, dx: (foe.x - hero.x) / d, dy: (foe.y - hero.y) / d };
    // The scene plays out to its end: the hero stops where they are until the guardian is gone.
    this.ctx.moveTarget = null;
    foe.caveAttack = undefined;
    foe.yaw = Math.atan2(hero.x - foe.x, hero.y - foe.y);
    this.ctx.events.push("sting-boss");
    this.ctx.banner(`THE ${foe.caveBoss?.name.toUpperCase() ?? "GUARDIAN"} ROARS`, foe.accent);
  }

  private stepGuardianEscape(foe: Enemy, g: GuardianState): void {
    const flee = foe.fleeing!;
    flee.t++;
    if (flee.phase === "roar") {
      if (flee.t === GUARDIAN_ROAR_BLAST) {
        const hero = this.ctx.hero;
        this.ctx.shockwaves.push({ x: foe.x, y: foe.y, z: foe.z, r: 4, maxR: 96, life: 24, maxLife: 24, color: foe.accent });
        this.ctx.soundAt("trap-crash", foe);
        if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 5);
        if (Math.hypot(hero.x - foe.x, hero.y - foe.y) < 110) {
          hero.knockGrace = 0;
          this.ctx.knockHeroDown(foe.x, foe.y);
        }
      }
      if (flee.t >= GUARDIAN_ROAR_TICKS) {
        Object.assign(flee, { phase: "run", t: 0 });
        foe.yaw = Math.atan2(flee.dx, flee.dy);
      }
      return;
    }
    if (flee.phase === "run") {
      const step = GUARDIAN_RUN_SPEED;
      const tryMove = (x: number, y: number) => !this.caveSolidAt(x, y, false, true, false, foe.z);
      const nx = foe.x + flee.dx * step, ny = foe.y + flee.dy * step;
      let moved = true;
      if (tryMove(nx, ny)) Object.assign(foe, { x: nx, y: ny });
      else if (tryMove(nx, foe.y)) foe.x = nx;
      else if (tryMove(foe.x, ny)) foe.y = ny;
      else moved = false;
      foe.z = this.ctx.surfaceZ(foe.x, foe.y, foe.z);
      if (flee.t % 6 === 0) this.ctx.burst(foe.x, foe.y, foe.z + 2, "#8a8178", 4);
      if (!moved || flee.t >= GUARDIAN_RUN_TICKS) {
        Object.assign(flee, { phase: "burrow", t: 0 });
        this.ctx.soundAt("trap-rumble", foe);
      }
      return;
    }
    // Burrowing: it sinks into the rock in a spray of stone.
    foe.z -= GUARDIAN_BURROW_DEPTH / GUARDIAN_BURROW_TICKS;
    if (flee.t % 5 === 0) this.ctx.burst(foe.x, foe.y, foe.z + GUARDIAN_BURROW_DEPTH * 0.5, "#8a8178", 10);
    if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 2);
    if (flee.t < GUARDIAN_BURROW_TICKS) return;
    const i = this.ctx.enemies.indexOf(foe);
    if (i >= 0) this.ctx.enemies.splice(i, 1);
    this.guardianFoe = null;
    this.ctx.burst(foe.x, foe.y, foe.z + GUARDIAN_BURROW_DEPTH, foe.accent, 24);
    this.ctx.events.push("sting-cleared");
    this.escapeSettle = this.ctx.calm ? 0 : GUARDIAN_ESCAPE_SETTLE;
    this.ctx.banner(`IT FLEES DEEPER · ${Math.ceil((g.hp / g.maxHp) * 100)}% LEFT`, foe.accent);
  }

  discoverCave(announce = true): void {
    if (this.cave || this.caveAttempted) return;
    if (this.ctx.caveEntrances.length === 0) this.placeCaveEntrances();
    if (this.ctx.caveEntrances.length === 0) return;
    const roll = mulberry32(this.caveSeed ^ 0x43415645);
    const entrance = this.ctx.caveEntrance ?? this.ctx.caveEntrances[Math.floor(roll() * this.ctx.caveEntrances.length)];
    this.ctx.caveEntrance = entrance;
    if (announce) this.ctx.banner(`CAVERN OPENED · ${entrance.y > 0 ? "N" : "S"}${entrance.x > 0 ? "E" : "W"}`, "#a8d7ff");
  }

  get hasAttemptedCave(): boolean { return this.caveAttempted; }

  get canEnterCave(): boolean {
    const entrance = this.ctx.caveEntrance;
    return this.ctx.state === "play" && this.ctx.phase === "day" && !this.caveAttempted && !!entrance &&
      Math.hypot(this.ctx.hero.x - entrance.x, this.ctx.hero.y - entrance.y) <= 42;
  }

  enterCave(): boolean {
    if (!this.canEnterCave) return false;
    this.restoreSurface = this.ctx.suspendSurface(this.caveSeed ^ 0xcafe);
    this.caveAttempted = true;
    this.resetRoutes();
    this.lastGateSound = -1;
    this.chestSoundPlayed = false;
    this.cave = { ...this.takeLayout(), index: 0, cleared: false };
    const owned = this.ctx.ownedEquipment;
    const wings = this.cave.sideZones.filter(zone => zone.kind === "side_wing");
    const coldShrine = this.ctx.day >= RIMEWEAVE_DAY && !owned.includes("rimeweave");
    const preferred = wings.filter(zone => zone.reward === (coldShrine ? "shrine" : "cache"));
    const candidates = preferred.length ? preferred : wings;
    const cacheRand = mulberry32(this.caveSeed ^ 0x47454152);
    const fallback = this.cave.regions.findIndex(region => region.role === "sanctuary");
    const regionIndex = fallback >= 0 ? fallback : 0;
    const region = this.cave.regions[regionIndex];
    this.gearCache = candidates[Math.floor(cacheRand() * candidates.length)] ?? {
      id: `gear-${regionIndex}`, kind: "side_wing", regionIndex, x: region.x, y: region.origin,
      z: region.level, radius: 28, claimed: false,
    };
    this.gearCache = this.placeGearCache(this.gearCache);
    this.gearChoices = gearOffer(this.caveSeed ^ Math.imul(this.gearCache.regionIndex + 1, 0x27d4eb2d),
      this.ctx.day, this.ctx.afterlife, owned.includes("hearthplate"), owned.includes("rimeweave"));
    this.gearSoundPlayed = false;
    this.visitedRegions.clear();
    this.clearedRegions.clear();
    this.collectedKeys.clear();
    this.dropHop = null;
    this.triggeredSideZones.clear();
    this.pendingWaves.clear();
    this.visitedRegions.add(0);
    // Act III's chest is the guardian's, with the cursed crown in it.
    this.chestOffer = relicOffer(this.caveSeed ^ 0x52454c43, this.ctx.heroClass, this.ctx.relics, actForDay(this.ctx.day)?.number === 3);
    this.pendingRelic = null;
    Object.assign(this.ctx.hero, { x: 0, y: this.entryY(this.cave), z: 0, yaw: 0 });
    this.caveSeen.clear();
    this.caveGlimpsed.clear();
    this.caveRouteTiles.clear();
    this.cave.tunnels.forEach((tunnel, band) => tunnel?.tiles.forEach(key => this.caveRouteTiles.set(key, `t${band}`)));
    this.cave.overpasses.forEach((overpass, band) => overpass?.tiles.forEach(key => this.caveRouteTiles.set(key, `o${band}`)));
    this.cave.skybridges.forEach((sb, idx) => sb.tiles.forEach(key => this.caveRouteTiles.set(key, `s${idx}`)));
    this.caveSightKey = -1;
    this.revealCave();
    this.ctx.cancel();
    this.ctx.moveTarget = null;
    this.ctx.keys.clear();
    this.startCaveEncounter();
    this.ctx.events.push("sting-cave");
    return true;
  }

  /** Give the chest a clear tile on the wing's active floor. */
  private placeGearCache(zone: CaveSideZone): CaveSideZone {
    const cave = this.cave!;
    const region = cave.regions[zone.regionIndex];
    const bucket = getRegionFloorBuckets(cave)[zone.regionIndex] ?? [];
    let tile: { x: number; y: number; z: number } | undefined;
    let best2 = Infinity;
    for (let i = 0; i < bucket.length; i++) {
      const { key, cell } = bucket[i];
      if (!onRegionStory(region, cell.z)) continue;
      const x = cell.x + CAVE_TILE / 2, y = cell.y + CAVE_TILE / 2;
      const dx = x - zone.x, dy = y - zone.y;
      const distance2 = dx * dx + dy * dy;
      if (distance2 >= best2 || cave.blocked.has(key)) continue;
      best2 = distance2;
      tile = { x, y, z: cell.z };
    }
    return tile ? { ...zone, ...tile } : zone;
  }

  /** Opens or closes the cave map. The sim holds still while it is open, as on the surface. */
  toggleCaveMap(): void {
    this.ctx.showMap = !this.ctx.showMap;
    this.caveMapPan = 0;
    this.caveMapPanX = 0;
    this.caveMapDrag = null;
    this.ctx.moveTarget = null;
    this.ctx.keys.clear();
    this.ctx.cancel();
    this.ctx.events.push("panel");
  }

  /**
   * Marks the cave floor within sight of the hero as seen, once per tile
   * stepped onto. A glimpse of any part of a side tunnel or overpass marks
   * that whole route as glimpsed.
   */
  private revealCave(): void {
    const floor = this.cave!.world.floor;
    const column = Math.floor(this.ctx.hero.x / CAVE_TILE), row = Math.floor(this.ctx.hero.y / CAVE_TILE);
    const here = caveCellKey(column, row);
    const sight = CAVE_SIGHT_TILES + this.ctx.caveSightBonus;
    if (here === this.caveSightKey && sight === this.caveSightRadius) return;
    this.caveSightKey = here;
    this.caveSightRadius = sight;
    for (let dr = -sight; dr <= sight; dr++) {
      for (let dc = -sight; dc <= sight; dc++) {
        if (dc * dc + dr * dr > sight * sight) continue;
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

  startCaveEncounter(): void {
    const cave = this.cave!;
    const region = cave.regions[cave.index];
    const { origin } = region;
    cave.cleared = false;
    // The cavern hardens with the days, so a late cave is as hard as the nights around it.
    const days = Math.max(0, this.ctx.day - 1);
    if (cave.index === cave.regions.length - 1 && this.guardianAwaits) {
      const g = this.wakeGuardian();
      const boss = this.ctx.spawnBoss();
      const caveBoss = caveBossFor(g.seed);
      Object.assign(boss, {
        x: region.x, y: origin + 37, z: region.level, hp: g.hp, maxHp: g.maxHp, damage: GUARDIAN_DAMAGE,
        caveBoss, speed: caveBoss.speed, accent: caveBoss.color, guardian: true,
      });
      (boss.brain as TitanBrain).chargeCd = 99999;
      this.guardianFoe = boss;
      // A visit can take at most this much before it flees; below that share, it fights to the death.
      this.guardianFloor = Math.max(0, g.hp - Math.ceil(GUARDIAN_VISIT_SHARE * g.maxHp));
      this.ctx.banner(`${caveBoss.name.toUpperCase()} · THE GUARDIAN`, caveBoss.color);
      this.ctx.startCutaway("boss", boss.x, boss.y, boss.z + 10);
      return;
    }
    if (cave.index === cave.regions.length - 1) {
      const boss = this.ctx.spawnBoss();
      const caveBoss = caveBossFor(this.caveSeed);
      const hp = CAVE_BOSS_HP + days * CAVE_BOSS_HP_PER_DAY;
      const damage = Math.round(CAVE_BOSS_DAMAGE * (1 + days * CAVE_BOSS_DAMAGE_PER_DAY));
      Object.assign(boss, {
        x: region.x, y: origin + 37, z: region.level, hp, maxHp: hp, damage,
        caveBoss, speed: caveBoss.speed, accent: caveBoss.color,
      });
      (boss.brain as TitanBrain).chargeCd = 99999;
      this.ctx.banner(caveBoss.name.toUpperCase(), caveBoss.color);
      this.ctx.startCutaway("boss", boss.x, boss.y, boss.z + 10);
      return;
    }
    this.ctx.banner(region.name, "#a8d7ff");
    if (region.sanctuary) {
      cave.cleared = true;
      this.clearedRegions.add(cave.index);
      return;
    }
    const plan = region.role === "side_wing"
      ? planSideEncounter("side_wing", cave.index, this.ctx.rand, this.ctx.day)
      : planCaveEncounter(region.kind, cave.index, this.ctx.rand, this.ctx.day, region.objective);
    if (region.objective === "keybearer") {
      this.ctx.banner(`${region.name} · SLAY THE KEYBEARER`, "#ffd36b");
    } else if (region.objective === "anchor") {
      this.ctx.banner(`${region.name} · SHATTER THE BURROW`, "#ffb38a");
    }
    const take = this.caveSpawnPicker(48);
    this.spawnCaveFoes(plan.foes, plan.foes.map(foe => take(...PERCH_BANDS[foe.perch]) ?? take(...PERCH_BANDS.floor)));
    if (plan.waves.length) this.pendingWaves.set(cave.index, { waves: plan.waves, marked: [], timer: 0 });
    if (plan.nest) {
      const spot = take(...PERCH_BANDS.floor, true);
      if (spot) {
        const hp = 50 + cave.index * 6 + days * 8;
        Object.assign(this.ctx.spawnWaveEnemy("brute"), {
          ...spot, hp, maxHp: hp, speed: 0, damage: 0, nest: { timer: 90 },
        });
        this.ctx.pops.push({ text: "A BURROW STIRS", color: "#ffb38a", x: spot.x, y: spot.y, z: spot.z + 20, life: 70 });
      }
    }
    // Pre-spawn visible lower-story foes in Stacked Chamber 1's sunlit atrium so
    // they can be spotted moving directly below through the floor opening.
    if (cave.index === 1 && cave.skylights.length > 0) {
      const lowerZone = cave.sideZones.find(z => z.id === "stacked-lower-1");
      if (lowerZone && !this.triggeredSideZones.has(lowerZone.id)) {
        this.triggeredSideZones.add(lowerZone.id);
        const sky = cave.skylights[0];
        const lowerPlan = planSideEncounter("grotto", 1, this.ctx.rand, this.ctx.day);
        const depth = 1 + cave.index * CAVE_DEPTH_GROWTH;
        for (const [idx, foe] of lowerPlan.foes.slice(0, 2).entries()) {
          const sx = sky.x + (idx === 0 ? -18 : 18);
          const sy = sky.y + (idx === 0 ? 12 : -12);
          const enemy = this.ctx.spawnWaveEnemy(foe.kind);
          enemy.maxHp = enemy.hp = Math.round(enemy.maxHp * CAVE_FOE_HP_MULT * depth * this.dayHealth);
          enemy.damage = Math.round(enemy.damage * CAVE_FOE_DAMAGE_MULT * depth * this.dayDamage);
          const cruise = FOES[enemy.kind].flies;
          Object.assign(enemy, { x: sx, y: sy, z: sky.lowerZ + (cruise ? Math.min(cruise, 12) : 0) });
          if (cruise) (enemy.brain as BatBrain).altitude = Math.min(cruise, 12);
        }
      }
    }
  }

  /** Cave foes hit harder each day, so a late cave keeps pace with the camp's upgrades. */
  private get dayDamage(): number {
    return 1 + Math.max(0, this.ctx.day - 1) * CAVE_DAY_DAMAGE_GROWTH;
  }

  /** And from day 5 they take longer to fell, once the forge and relics come online. */
  private get dayHealth(): number {
    return 1 + Math.min(4, Math.max(0, this.ctx.day - 4)) * CAVE_LATE_HP_GROWTH;
  }

  /**
   * Picks spawn spots in the active chamber, on its story and at least `clearance` from the
   * hero; each pick rules out the tiles near it, so a pack spreads out. Only tiles the hero can
   * walk to count, so no foe holds the gate from a perch a melee hero cannot reach.
   */
  private caveSpawnPicker(clearance: number): (low: number, high: number, nest?: boolean) => { x: number; y: number; z: number } | null {
    const cave = this.cave!;
    const region = cave.regions[cave.index];
    const { origin } = region;
    const maxDx = region.width - 18, maxDy = region.depth - 18;
    const clear2 = clearance * clearance;
    const hx = this.ctx.hero.x, hy = this.ctx.hero.y;
    const bucket = getRegionFloorBuckets(cave)[cave.index] ?? [];
    // Candidate tiles inside the chamber on its active story (checks decks first for stacked upper chambers!).
    const candidates: { key: number; deck: boolean; x: number; y: number; z: number; base: number }[] = [];
    for (let i = 0; i < bucket.length; i++) {
      const { key, cell: floorCell } = bucket[i];
      const cx = floorCell.x + 6, cy = floorCell.y + 6;
      if (Math.abs(cx - region.x) >= maxDx || Math.abs(cy - origin) >= maxDy) continue;
      const deckCell = cave.world.decks.get(key);
      const deck = !!deckCell && Math.abs(deckCell.z - region.level) <= CAVE_STEP * 2;
      const cell = deck ? deckCell : floorCell;
      if (Math.abs(cell.z - region.level) > CAVE_STEP * 3) continue;
      const dx = cx - hx, dy = cy - hy;
      if (dx * dx + dy * dy > clear2 && !cave.blocked.has(key) && this.ctx.canWalkTo(cx, cy, false, cell.z)) {
        candidates.push({ key, deck, x: cell.x, y: cell.y, z: cell.z, base: cell.base });
      }
    }
    const reach = this.heroReach(region);
    const reachable = candidates.filter(cell => reach.has(cell.deck ? cell.key + DECK_NODE : cell.key));
    // Should the walk find none (the hero outside the room's walls), keep every candidate rather than none.
    if (reachable.length) candidates.splice(0, candidates.length, ...reachable);
    return (low, high, nest = false) => {
      const pool = candidates.filter(cell => cell.z - cell.base >= low && cell.z - cell.base <= high &&
        (!nest || !cave.trapAvoid.has(cell.key)));
      if (!pool.length) return null;
      const cell = pool[Math.floor(this.ctx.rand() * pool.length)];
      for (let i = candidates.length - 1; i >= 0; i--) {
        if (Math.abs(candidates[i].x - cell.x) <= 24 && Math.abs(candidates[i].y - cell.y) <= 24) candidates.splice(i, 1);
      }
      return { x: cell.x + 6, y: cell.y + 6, z: cell.z };
    };
  }

  /**
   * The tiles (`key` for floor, `key + DECK_NODE` for deck) the hero can walk to within reach of a chamber:
   * steps of up to `CAVE_STEP`, floor or deck, never through rock, blocked tiles or a shut gate.
   */
  private heroReach(region: { x: number; origin: number; width: number; depth: number }): Set<number> {
    const { floor, decks } = this.cave!.world;
    const blocked = this.cave!.blocked;
    const hero = this.ctx.hero;
    const startKey = caveTileKey(hero.x, hero.y);
    const startDeck = decks.get(startKey);
    const isStartDeck = !!startDeck && Math.abs(startDeck.z - hero.z) <= CAVE_STEP;
    const start = isStartDeck ? startDeck : floor.get(startKey);
    const reach = new Set<number>();
    if (!start) return reach;
    const maxDx = region.width + 60, maxDy = region.depth + 60;
    const queue = [start];
    reach.add(isStartDeck ? startKey + DECK_NODE : startKey);
    for (let i = 0; i < queue.length; i++) {
      const cur = queue[i];
      for (let d = 0; d < 4; d++) {
        const x = cur.x + HERO_REACH_DX[d], y = cur.y + HERO_REACH_DY[d];
        if (Math.abs(x + 6 - region.x) > maxDx || Math.abs(y + 6 - region.origin) > maxDy) continue;
        const key = caveTileKey(x, y);
        if (blocked.has(key)) continue;
        const deckCell = decks.get(key);
        if (deckCell && Math.abs(deckCell.z - cur.z) <= CAVE_STEP) {
          const id = key + DECK_NODE;
          if (!reach.has(id) && this.ctx.canWalkTo(deckCell.x + 6, deckCell.y + 6, false, deckCell.z)) {
            reach.add(id);
            queue.push(deckCell);
          }
        }
        const floorCell = floor.get(key);
        if (floorCell && Math.abs(floorCell.z - cur.z) <= CAVE_STEP) {
          if (!reach.has(key) && this.ctx.canWalkTo(floorCell.x + 6, floorCell.y + 6, false, floorCell.z)) {
            reach.add(key);
            queue.push(floorCell);
          }
        }
      }
    }
    return reach;
  }

  /** Spawns a chamber's foes at their spots, hardened for the cave and its depth. */
  private spawnCaveFoes(foes: CaveFoePlan[], spots: ({ x: number; y: number; z: number } | null)[]): void {
    const cave = this.cave!;
    const region = cave.regions[cave.index];
    const depth = 1 + cave.index * CAVE_DEPTH_GROWTH;
    for (const [index, foe] of foes.entries()) {
      const spot = spots[index] ?? { x: region.x + (index % 2 ? 22 : -22), y: region.origin + 30 + index * 18, z: region.level };
      const enemy = this.ctx.spawnWaveEnemy(foe.kind);
      const champMult = foe.keybearer ? 1.35 : 1;
      enemy.maxHp = enemy.hp = Math.round(enemy.maxHp * CAVE_FOE_HP_MULT * depth * this.dayHealth * champMult);
      enemy.damage = Math.round(enemy.damage * CAVE_FOE_DAMAGE_MULT * depth * this.dayDamage);
      if (foe.keybearer) enemy.accent = "#ffd36b";
      const cruise = FOES[enemy.kind].flies;
      const altitude = cruise ? (foe.dormant ? 30 : cruise) : 0;
      const dormant = foe.dormant ? 480 + Math.floor(this.ctx.rand() * 240) : undefined;
      Object.assign(enemy, { ...spot, z: spot.z + altitude, dormant });
      if (cruise) (enemy.brain as BatBrain).altitude = altitude;
    }
  }

  /**
   * Holds an emptied chamber while it has reinforcements to send: the next wave's marks
   * flare for a moment, then the wave pours in. True while the chamber is not yet won.
   */
  private stepWaves(): boolean {
    const cave = this.cave!;
    const pending = this.pendingWaves.get(cave.index);
    if (!pending) return false;
    if (pending.timer === 0) {
      // Foes with no open tile 72 units clear of the hero stay out of this wave rather than land on the hero.
      const take = this.caveSpawnPicker(72);
      pending.marked = [];
      for (const foe of pending.waves[0]) {
        const spot = take(...PERCH_BANDS[foe.perch]) ?? take(...PERCH_BANDS.floor);
        if (spot) pending.marked.push({ foe, spot });
      }
      pending.timer = WAVE_WARNING;
      if (pending.marked.length) {
        this.ctx.banner(pending.waves.length === 1 ? "THE LAST WAVE" : "MORE ARE COMING", "#ff9a6b");
        this.ctx.events.push("sting-wave");
      }
    }
    pending.timer--;
    if (pending.timer % 10 === 0) {
      for (const { spot } of pending.marked) this.ctx.burst(spot.x, spot.y, spot.z + 2, "#ff9a6b", 3);
    }
    if (pending.timer > 0 && pending.marked.length) return true;
    pending.waves.shift();
    pending.timer = 0;
    this.spawnCaveFoes(pending.marked.map(m => m.foe), pending.marked.map(m => m.spot));
    for (const { spot } of pending.marked) this.ctx.burst(spot.x, spot.y, spot.z + 4, "#ffb38a", 14);
    pending.marked = [];
    if (!pending.waves.length) this.pendingWaves.delete(cave.index);
    return true;
  }


  /** Wakes grotto/wardstone-pocket ambushes on approach and awards optional side-wing clear rewards. */
  private stepSideZones(): void {
    const cave = this.cave;
    if (!cave) return;
    const hero = this.ctx.hero;
    for (const zone of cave.sideZones) {
      if ((zone.kind === "grotto" || zone.kind === "ward_pocket") && !this.triggeredSideZones.has(zone.id)) {
        if (Math.hypot(hero.x - zone.x, hero.y - zone.y) < 105 && Math.abs(hero.z - zone.z) <= CAVE_STEP * 2) {
          this.triggeredSideZones.add(zone.id);
          this.spawnSideZoneAmbush(zone);
        }
      } else if (zone.kind === "side_wing" && !zone.claimed && this.clearedRegions.has(zone.regionIndex)) {
        zone.claimed = true;
        if (zone.reward === "shrine") {
          const healed = Math.min(20, hero.maxHp - hero.hp);
          hero.hp += healed;
          this.ctx.healFxT = this.ctx.animT;
          this.ctx.addScore(100);
          this.ctx.soundAt("world-heal", hero);
          this.ctx.events.push("world-heal");
          this.ctx.burst(hero.x, hero.y, 12, "#ffd36b", 16);
          this.ctx.banner("EMBER SHRINE BLESSING · +20 HP & +100", "#ffd36b");
        } else if (zone.reward === "cache") {
          this.ctx.addScore(75);
          this.ctx.events.push("select");
          this.ctx.banner("CACHE PLUNDERED · +75 SCORE", "#8fffe0");
        } else {
          this.ctx.addScore(50);
          this.ctx.events.push("select");
        }
      }
    }
  }

  private spawnSideZoneAmbush(zone: CaveSideZone): void {
    const cave = this.cave!;
    const depth = 1 + Math.max(1, cave.index) * CAVE_DEPTH_GROWTH;
    const plan = planSideEncounter(zone.kind, Math.max(1, cave.index), this.ctx.rand, this.ctx.day);
    const candidates: { x: number; y: number; z: number }[] = [];
    for (const cell of cave.world.floor.values()) {
      const d = Math.hypot(cell.x + 6 - zone.x, cell.y + 6 - zone.y);
      if (d <= zone.radius && Math.hypot(cell.x + 6 - this.ctx.hero.x, cell.y + 6 - this.ctx.hero.y) > 26 &&
          !cave.blocked.has(caveTileKey(cell.x, cell.y))) {
        candidates.push(cell);
      }
    }
    for (const [idx, foe] of plan.foes.entries()) {
      const cell = candidates.length
        ? candidates.splice(Math.floor(this.ctx.rand() * candidates.length), 1)[0]
        : { x: zone.x + (idx % 2 ? 12 : -12), y: zone.y, z: zone.z };
      const enemy = this.ctx.spawnWaveEnemy(foe.kind);
      enemy.maxHp = enemy.hp = Math.round(enemy.maxHp * CAVE_FOE_HP_MULT * depth * this.dayHealth);
      enemy.damage = Math.round(enemy.damage * CAVE_FOE_DAMAGE_MULT * depth * this.dayDamage);
      const cruise = FOES[enemy.kind].flies;
      const altitude = cruise ? cruise : 0;
      Object.assign(enemy, { x: cell.x + 6, y: cell.y + 6, z: cell.z + altitude });
      if (cruise) (enemy.brain as BatBrain).altitude = altitude;
    }
    if (plan.foes.length > 0) {
      this.ctx.pops.push({
        text: zone.kind === "ward_pocket" ? "WARD GUARDIANS!" : "GROTTO AMBUSH!",
        color: "#ffb38a", x: zone.x, y: zone.y, z: zone.z + 22, life: 60,
      });
    }
  }

  /** The chest's cards: its relics, or, while one waits, the relics carried and a fourth to leave it. */
  caveRewardRects() {
    const { bottom } = hudFrame(this.ctx.hud, this.ctx.W, this.ctx.H);
    const w = Math.min(this.caveGearOpen ? 198 : 164, bottom.rx - bottom.lx - 16);
    const n = this.caveGearOpen ? this.gearChoices.length + 1 : this.pendingRelic ? MAX_RELICS + 1 : this.chestOffer.length;
    const h = this.caveGearOpen ? 38 : 23;
    const gap = this.caveGearOpen ? 18 : 6;
    return Array.from({ length: n }, (_, i) => ({ x: bottom.cx - w / 2, y: bottom.y - h - gap - (n - 1 - i) * (h + 4), w, h }));
  }

  get cavePathOpen(): boolean {
    const cave = this.cave;
    if (!cave?.cleared) return false;
    const ward = cave.wards[cave.index];
    if (cave.index === cave.sluice.index && !cave.sluice.drained) return false;
    return !ward || ward.lit;
  }

  get caveGearOpen(): boolean {
    const cache = this.gearZone, hero = this.ctx.hero;
    return !!cache && this.cave?.index === cache.regionIndex && this.cave.cleared
      && Math.hypot(hero.x - cache.x, hero.y - cache.y) <= 48 && Math.abs(hero.z - cache.z) <= 15;
  }

  get caveRewardOpen(): boolean { return this.caveGearOpen || this.caveChestOpen; }

  get caveChestOpen(): boolean {
    const cave = this.cave;
    return !!cave?.cleared && cave.index === cave.regions.length - 1
      && Math.abs(this.ctx.hero.x - cave.chest.x) < 22 && this.ctx.hero.y > cave.chest.y - 13;
  }

  private soundCaveChest(): void {
    if (this.caveGearOpen && this.gearZone) {
      if (!this.gearSoundPlayed) this.ctx.soundAt("world-chest", this.gearZone);
      this.gearSoundPlayed = true;
      return;
    }
    if (!this.cave || this.chestSoundPlayed) return;
    this.chestSoundPlayed = true;
    this.ctx.soundAt("world-chest", this.cave.chest);
  }

  /**
   * A card on the chest. Offered relics: take it, rising a carried one to
   * level II. With three carried and a new one taken, the cards become the
   * three to give up for it, and a fourth that leaves the new one in the chest.
   */
  chooseCaveReward(index: number): boolean {
    if (this.ctx.state !== "play" || !this.caveRewardOpen) return false;
    if (this.caveGearOpen) {
      if (!Number.isInteger(index) || index < 0 || index > this.gearChoices.length) return false;
      const roll = this.gearChoices[index];
      this.ctx.claimCaveGear(roll);
      this.ctx.cancel();
      this.ctx.moveTarget = null;
      this.ctx.keys.clear();
      if (roll) {
        this.ctx.events.push("boon", "sting-relic");
        this.ctx.banner(`FOUND ${gearBase(this.ctx.heroClass, roll.id).name.toUpperCase()} · ${roll.rarity.toUpperCase()}`, RARITY_COLOR[roll.rarity]);
      }
      return true;
    }
    let id: RelicId, taken: OwnedRelic[] | null;
    if (this.pendingRelic) {
      if (index < 0 || index > MAX_RELICS) return false;
      id = this.pendingRelic;
      this.pendingRelic = null;
      if (index === MAX_RELICS) {
        this.leaveCave();
        this.ctx.banner("YOU KEEP WHAT YOU CARRY", "#ffd58c");
        return true;
      }
      taken = takeRelic(this.ctx.relics, id, index);
    } else {
      const offered = this.chestOffer[index];
      if (!offered) return false;
      id = offered;
      taken = takeRelic(this.ctx.relics, id);
      if (!taken) {
        this.pendingRelic = id;
        this.ctx.events.push("select");
        return true;
      }
    }
    const level = relicLevel(taken!, id);
    this.ctx.relics = taken!;
    this.ctx.syncUpgradeStats();
    this.leaveCave();
    this.ctx.events.push("boon", "sting-relic");
    this.ctx.banner(`FOUND ${RELIC_BY_ID[id].name}${level === 2 ? " II" : ""}`, "#ffd58c");
    return true;
  }

  leaveCave(): void {
    if (!this.cave) return;
    this.restoreSurface?.();
    this.restoreSurface = null;
    this.guardianFoe = null;
    this.dropHop = null;
    this.collectedKeys.clear();
    this.cave = null;
    this.ctx.showMap = false;
    this.ctx.showSheet = false;
    this.caveMapDrag = null;
    this.ctx.cancel();
    this.ctx.moveTarget = null;
    this.ctx.keys.clear();
    this.ctx.banner("BACK ON THE SURFACE", "#a8d7ff");
  }

  isCaveGateOpen(gate: CaveGate): boolean {
    const cave = this.cave;
    if (!cave) return true;
    if (gate.openFromFar) return !!gate.unbarred;
    if (gate.lock && !this.collectedKeys.has(gate.lock)) return false;
    const i = gate.regionIndex;
    // Gate clearance comes from each region's own clearance, never from the active index (a side wing has a higher index).
    const cleared = this.clearedRegions.has(i) || (i === cave.index && cave.cleared);
    if (!cleared) return false;
    const ward = cave.wards[i];
    if (ward && !ward.lit) return false;
    if (i === cave.sluice.index && !cave.sluice.drained) return false;
    return true;
  }

  private getClosedGateTiles(): Set<number> {
    const cave = this.cave;
    if (!cave) return this.closedGateTiles;
    let unbarredMask = 0;
    for (let i = 0; i < cave.gates.length; i++) if (cave.gates[i].unbarred) unbarredMask |= (1 << (i & 30));
    const stamp = `${cave.index}|${this.cavePathOpen}|${this.collectedKeys.size}|${unbarredMask}|${cave.gates.length}`;
    if (stamp !== this.closedGateStamp) {
      this.closedGateStamp = stamp;
      this.closedGateTiles.clear();
      for (const gate of cave.gates) {
        if (!this.isCaveGateOpen(gate)) {
          for (const k of gate.tiles) this.closedGateTiles.add(k);
        }
      }
    }
    return this.closedGateTiles;
  }

  isCaveGateBlockedKey(key: number): boolean {
    if (!this.cave) return false;
    return this.getClosedGateTiles().has(key);
  }

  caveLineIsClear(fromX: number, fromY: number, toX: number, toY: number): boolean {
    const cave = this.cave;
    if (!cave) return true;
    const dx = toX - fromX, dy = toY - fromY;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 2));
    for (let i = 1; i <= steps; i++) {
      if (this.caveSolidAt(fromX + dx * i / steps, fromY + dy * i / steps, true, false, false)) return false;
    }
    return true;
  }

  /**
   * Whether (x, y) is rock or a solid prop. `checkGates` blocks closed doorway tiles;
   * `walking` adds cliff lips (a climber goes over them); `bodies` adds the small
   * furniture a walker bumps into but a shot flies past: braziers, pots, ward stones,
   * crystals, arch legs.
   */
  caveSolidAt(x: number, y: number, checkGates = true, walking = true, bodies = true, z?: number): boolean {
    const { world, scenery } = this.cave!;
    const key = caveTileKey(x, y);
    if (!world.floor.has(key) || (checkGates && this.isCaveGateBlockedKey(key))) return true;
    if (walking && onCliffLip(world.floor, x, y, world.decks, z)) return true;
    // Up on a bridge deck, the props on the passage floor below are out of the way.
    const deck = world.decks.get(key);
    if (deck && z !== undefined && z >= deck.z - CAVE_STEP) return false;
    for (const wall of nearbyCaveScenery(scenery.secrets, x, y, 12)) {
      if (wall.hits > 0 && Math.abs(x - wall.x) < 5 && Math.abs(y - wall.y) <= 12) return true;
    }
    for (const pillar of nearbyCaveScenery(scenery.pillars, x, y, 14)) {
      if (Math.hypot(x - pillar.x, y - pillar.y) < pillar.radius) return true;
    }
    for (const spring of nearbyCaveScenery(scenery.springs, x, y, 9)) {
      if (spring.kind === "fountain" && Math.abs(x - spring.x) < 9 && Math.abs(y - spring.y) < 9) return true;
    }
    for (const ruin of nearbyCaveScenery(scenery.ruins, x, y, 11)) {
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
    if (this.isCaveGateBlockedKey(key)) return false;
    if (!cave.sluice.drained && cave.sluice.crossingTiles.has(key)) return false;
    return true;
  }

  /** `goalZ` picks the level at a goal under a bridge: the deck or the passage. */
  private caveRouteStamp(goalX: number, goalY: number, goalZ: number): string {
    const cave = this.cave!;
    const key = caveTileKey(goalX, goalY);
    const deck = cave.world.decks.get(key);
    const up = !!deck && goalZ >= deck.z - CAVE_STEP;
    const unbarredCount = cave.gates.reduce((acc, g) => acc + (g.unbarred ? 1 : 0), 0);
    return `${key}|${up}|${cave.index}|${this.cavePathOpen}|${cave.sluice.drained}|${cave.collapses}|${this.collectedKeys.size}|${unbarredCount}`;
  }

  /**
   * Where to head next toward (tx, ty) in the cavern: straight there when it's
   * near, otherwise along the tread route, so taps onto ledges and pits take
   * the ramp instead of grinding against the lip.
   */
  caveHeroWaypoint(tx: number, ty: number): { x: number; y: number } {
    const cave = this.cave!;
    const { floor, decks } = cave.world;
    const hero = this.ctx.hero;
    // A tap on a bridge means the level the hero is on: the deck from up there, the passage from below.
    const stamp = this.caveRouteStamp(tx, ty, hero.z);
    // A goal that only drifts a tile or two (a foe the hero is chasing) keeps the field for a
    // quarter second: rebuilding it every step was most of the cave's sim time.
    const sameWorld = stamp.slice(stamp.indexOf("|")) === this.heroFlowStamp.slice(this.heroFlowStamp.indexOf("|"));
    const drift = Math.max(Math.abs(tx - this.heroFlowGoal.x), Math.abs(ty - this.heroFlowGoal.y));
    if (stamp !== this.heroFlowStamp &&
        (!sameWorld || drift > CAVE_TILE * 2 || this.ctx.t - this.heroFlowTick >= 15 || !this.heroFlow.dist.size ||
         // Near the old goal its field runs out and the hero would head straight for the new one, into a ledge.
         Math.max(Math.abs(hero.x - this.heroFlowGoal.x), Math.abs(hero.y - this.heroFlowGoal.y)) < CAVE_TILE * 3)) {
      this.heroFlowStamp = stamp;
      this.heroFlowTick = this.ctx.t;
      this.lastFlowBuildTick = this.ctx.t;
      this.heroFlowGoal = { x: tx, y: ty };
      // A tapped route steps round pressure plates and cracked flags; walking onto one is the player's own doing.
      const avoid = cave.trapAvoid;
      const closedGates = this.getClosedGateTiles();
      const blocked = cave.blocked, potTiles = cave.potTiles;
      const crossing = cave.sluice.drained ? null : cave.sluice.crossingTiles;
      // Only as far as the hero plus some room: it keeps the field a quarter second and may drift back.
      this.heroFlow.build(floor, tx, ty, 72, (c, r) => {
        const k = caveCellKey(c, r);
        return !blocked.has(k) && potTiles.get(k)?.broken !== false && !closedGates.has(k) && !(crossing && crossing.has(k)) && !avoid.has(k);
      }, decks, hero.z,
        { x: hero.x, y: hero.y, slack: 8 });
    }
    const next = this.heroFlow.next(floor, hero.x, hero.y, 2, decks, hero.z);
    if (next) return next;
    // The field starts from open tiles only. A hero standing in a solid footprint (pressed against
    // the sluice lever to pull it) first steps out to the open neighbour nearest the goal.
    const column = Math.floor(hero.x / CAVE_TILE), row = Math.floor(hero.y / CAVE_TILE);
    if (!this.caveTileOpen(column, row)) {
      let best: { x: number; y: number } | null = null, bestD = Infinity;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if ((!dc && !dr) || !this.caveTileOpen(column + dc, row + dr)) continue;
          const x = (column + dc) * CAVE_TILE + CAVE_TILE / 2, y = (row + dr) * CAVE_TILE + CAVE_TILE / 2;
          const cell = floor.get(caveCellKey(column + dc, row + dr));
          if (!cell || Math.abs(cell.z - hero.z) > CAVE_STEP || !this.ctx.canWalkTo(x, y, false, cell.z)) continue;
          const d = Math.hypot(x - tx, y - ty);
          if (d < bestD) { bestD = d; best = { x, y }; }
        }
      }
      if (best) return best;
    }
    return { x: tx, y: ty };
  }

  /**
   * Debug view of the routes as they stand: the hero's tapped route traced tile by tile
   * to its goal, each foe's next few tiles, and the tiles a tapped route steps round.
   * Reads the fields only; never builds one.
   */
  debugRoutes(): { hero: { x: number; y: number }[]; foes: { x: number; y: number }[][]; avoid: { x: number; y: number }[] } | null {
    const cave = this.cave;
    if (!cave) return null;
    const { floor, decks } = cave.world;
    const trace = (flow: CaveFlow, x: number, y: number, z: number, steps: number) => {
      const points = [{ x, y }];
      for (let i = 0; i < steps; i++) {
        const next = flow.next(floor, x, y, 1, decks, z);
        if (!next || (Math.abs(next.x - x) < 0.5 && Math.abs(next.y - y) < 0.5)) break;
        points.push(next);
        x = next.x; y = next.y;
      }
      return points;
    };
    const hero = this.ctx.hero, target = this.ctx.moveTarget;
    const heroRoute = target && this.heroFlow.dist.size ? [...trace(this.heroFlow, hero.x, hero.y, hero.z, 80), target] : [];
    const foes = this.foeFlow.dist.size
      ? this.ctx.enemies.filter(e => e.hp > 0 && !e.dormant && !FOES[e.kind].flies).map(e => trace(this.foeFlow, e.x, e.y, e.z, 10))
      : [];
    // The same tiles as `trapAvoid`: pressure plates, and cracked flags until they give way.
    const avoid = cave.traps.flatMap(trap => [...trap.plates, ...(trap.kind === "collapse" ? trap.lane : [])])
      .map(cell => ({ x: cell.x + CAVE_TILE / 2, y: cell.y + CAVE_TILE / 2 }));
    return { hero: heroRoute, foes, avoid };
  }

  /** Forget every route field, so the next request builds a fresh one (a new cavern, an opened tile). */
  private resetRoutes(): void {
    this.heroFlowStamp = this.foeFlowStamp = this.climbFlowStamp = this.closedGateStamp = "";
    this.foeFlowTick = this.climbFlowTick = this.heroFlowTick = -Infinity;
  }

  /** Radius needed to reach the farthest active foe in this movement class, plus room for a balcony stair detour. */
  private foeFlowRadius(climber: boolean): number {
    const hero = this.ctx.hero;
    let maxDist = 0;
    let diffLevel = false;
    for (const e of this.ctx.enemies) {
      if (e.hp <= 0 || e.nest || e.isBoss || Boolean(FOES[e.kind].climb) !== climber) continue;
      if (Math.abs(e.z - hero.z) > CAVE_STEP) diffLevel = true;
      const d = Math.abs(e.x - hero.x) + Math.abs(e.y - hero.y);
      if (d > maxDist) maxDist = d;
    }
    if (diffLevel) return 64;
    return Math.min(64, Math.max(32, Math.ceil(maxDist / CAVE_TILE) + 20));
  }

  /** Foes route toward the hero over treads; rebuilt as the hero changes tile. */
  caveFoeWaypoint(x: number, y: number, climber = false, z?: number): { x: number; y: number } | null {
    const cave = this.cave!;
    const { floor, decks } = cave.world;
    const hero = this.ctx.hero;
    const stamp = this.caveRouteStamp(hero.x, hero.y, hero.z);
    if (climber) {
      const empty = !this.climbFlow.dist.size;
      const sameWorld = stamp.slice(stamp.indexOf("|")) === this.climbFlowStamp.slice(this.climbFlowStamp.indexOf("|"));
      const drift = Math.max(Math.abs(hero.x - this.climbFlowOriginX), Math.abs(hero.y - this.climbFlowOriginY));
      const due = !sameWorld || this.ctx.t - this.climbFlowTick >= (drift >= CAVE_TILE * 2 ? 16 : 24);
      if (stamp !== this.climbFlowStamp && (empty || (due && this.lastFlowBuildTick !== this.ctx.t))) {
        this.climbFlowStamp = stamp;
        this.climbFlowTick = this.ctx.t;
        this.climbFlowOriginX = hero.x;
        this.climbFlowOriginY = hero.y;
        this.lastFlowBuildTick = this.ctx.t;
        const closedGates = this.getClosedGateTiles();
        const blocked = cave.blocked, potTiles = cave.potTiles;
        const crossing = cave.sluice.drained ? null : cave.sluice.crossingTiles;
        this.climbFlow.build(floor, hero.x, hero.y, this.foeFlowRadius(true), (c, r) => {
          const k = caveCellKey(c, r);
          return !blocked.has(k) && potTiles.get(k)?.broken !== false && !closedGates.has(k) && !(crossing && crossing.has(k));
        }, decks, hero.z);
      }
      return this.climbFlow.next(floor, x, y, 2, decks, z);
    }
    // Long enough to walk a balcony's length to its stair and back; rebuilt at
    // most every 16 ticks (24 ticks for small 1-tile shifts), staggered across ticks.
    const empty = !this.foeFlow.dist.size;
    const sameWorld = stamp.slice(stamp.indexOf("|")) === this.foeFlowStamp.slice(this.foeFlowStamp.indexOf("|"));
    const drift = Math.max(Math.abs(hero.x - this.foeFlowOriginX), Math.abs(hero.y - this.foeFlowOriginY));
    const due = !sameWorld || this.ctx.t - this.foeFlowTick >= (drift >= CAVE_TILE * 2 ? 16 : 24);
    if (stamp !== this.foeFlowStamp && (empty || (due && this.lastFlowBuildTick !== this.ctx.t))) {
      this.foeFlowStamp = stamp;
      this.foeFlowTick = this.ctx.t;
      this.foeFlowOriginX = hero.x;
      this.foeFlowOriginY = hero.y;
      this.lastFlowBuildTick = this.ctx.t;
      const closedGates = this.getClosedGateTiles();
      const blocked = cave.blocked, potTiles = cave.potTiles;
      const crossing = cave.sluice.drained ? null : cave.sluice.crossingTiles;
      this.foeFlow.build(floor, hero.x, hero.y, this.foeFlowRadius(false), (c, r) => {
        const k = caveCellKey(c, r);
        return !blocked.has(k) && potTiles.get(k)?.broken !== false && !closedGates.has(k) && !(crossing && crossing.has(k));
      }, decks, hero.z);
    }
    return this.foeFlow.next(floor, x, y, 2, decks, z);
  }

  /** Plates, dart walls, doorway spikes and the boulder: the hero and foes both set them off, and both get hurt. */
  private stepCaveTraps(): void {
    const cave = this.cave!;
    const hero = this.ctx.hero;
    const foes: (TrapWalker & { foe: Enemy })[] = [];
    for (const e of this.ctx.enemies) {
      if (e.hp > 0 && !FOES[e.kind].flies && !e.nest && !e.isBoss) foes.push({ id: e.id, x: e.x, y: e.y, z: e.z, foe: e });
    }
    stepCaveTraps(cave.traps, this.ctx.animT, {
      hero: { id: -1, x: hero.x, y: hero.y, z: hero.z },
      foes,
      // A fatal strike ends the expedition mid-dispatch; nothing after it may touch the restored surface.
      strike: (walker, trap, kx, ky) => {
        if (this.cave) this.trapStrike(walker as TrapWalker & { foe?: Enemy }, trap, kx, ky);
      },
      collapse: trap => {
        if (!this.cave) return;
        // The flags drop: the floor itself lowers, so walking, routing and the baked chunks all follow.
        trap.lane.forEach((cell, i) => {
          const key = caveTileKey(cell.x, cell.y);
          const ground = cave.world.floor.get(key);
          if (ground) {
            ground.z = cell.z - trap.drops[i];
            for (const { foe } of foes) {
              if (foe.hp > 0 && caveTileKey(foe.x, foe.y) === key) foe.z = ground.z;
            }
          }
          cave.trapAvoid.delete(key);
          this.ctx.burst(cell.x + 6, cell.y + 6, cell.z, "#8a7a6a", 5);
        });
        cave.collapses++;
        if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 3.5);
      },
      cue: (event, at) => {
        if (!this.cave) return;
        this.ctx.soundAt(event, at);
        if (event === "trap-crash") {
          this.ctx.burst(at.x, at.y, at.z + 6, "#8a7a6a", 16);
          if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 4);
        } else if (event === "trap-rumble" && !this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 2);
      },
    });
  }

  private trapStrike(walker: TrapWalker & { foe?: Enemy }, trap: CaveTrap, kx: number, ky: number): void {
    const damage = TRAP_DAMAGE[trap.kind];
    if (walker.foe) {
      this.ctx.damageEnemy(walker.foe, damage.foe, kx, ky, false);
      return;
    }
    const hero = this.ctx.hero;
    if (this.ctx.state !== "play" || hero.hurtTimer > 0) return;
    const taken = this.ctx.damageToHero(damage.hero, this.ctx.caveTrapDamageMult);
    hero.hp = Math.max(0, hero.hp - taken);
    hero.hurtTimer = 18;
    this.ctx.events.push("hero-hurt");
    if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, trap.kind === "boulder" ? 5 : 2.5);
    this.ctx.pops.push({ text: `-${taken} HP`, color: "#ff4d6d", x: hero.x, y: hero.y, z: hero.z + 22, life: 45 });
    if (hero.hp <= 0) {
      this.ctx.endRun("FALLEN IN THE CAVERN", "hero");
      return;
    }
    if (trap.kind === "boulder") this.ctx.knockHeroDown(hero.x - kx, hero.y - ky);
    else if (trap.kind === "collapse") this.ctx.pops.push({ text: "THE FLOOR GAVE WAY!", color: "#ffd36b", x: hero.x, y: hero.y, z: hero.z + 34, life: 55 });
  }

  private stepCaveDrips(): void {
    const cave = this.cave;
    if (!cave) return;
    for (const drip of nearbyCaveScenery(cave.scenery.drips, this.ctx.hero.x, this.ctx.hero.y, 110)) {
      if (caveDripCycle(this.ctx.animT, drip.phase) !== CAVE_DRIP_LAND_TICK) continue;
      if (Math.hypot(drip.x - this.ctx.hero.x, drip.y - this.ctx.hero.y) > 110) continue;
      if (cave.sluice.drained && cave.sluice.lakeCells.has(caveTileKey(drip.x, drip.y))) continue;
      const variant = (this.ctx.animT + drip.phase) % 3;
      this.ctx.soundAt(variant === 0 ? "water-drop-deep" : "water-drop-light", drip);
    }
  }

  stepCaveBoss(e: Enemy, distance: number): boolean {
    const boss = e.caveBoss!, brain = e.brain as TitanBrain;
    if (e.caveDazed && e.caveDazed > 0) e.caveDazed--;
    if (e.caveAttack) {
      const attack = e.caveAttack;
      if (--attack.remaining > 0) return true;
      e.caveAttack = undefined;
      this.ctx.soundAt("foe-titan-slam", attack);
      this.ctx.burst(attack.x, attack.y, 5, boss.color, 14);
      // A ring of force spreads from where the blow lands; a charge or a cross
      // only kicks one up where it starts, and the wave the renderer runs along
      // the struck area carries the rest.
      const spread = attack.shape === "line" || attack.shape === "cross" ? 26 : attack.reach;
      this.ctx.shockwaves.push({ x: attack.x, y: attack.y, z: this.ctx.surfaceZ(attack.x, attack.y), r: 4, maxR: spread, life: 20, maxLife: 20, color: boss.color });
      if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, attack.shape === "mark" ? 2.5 : 4);
      let stoppedByHero = false;
      if (attack.shape === "line") {
        for (let step = 6; step <= attack.reach; step += 6) {
          const x = attack.x + attack.dx * step, y = attack.y + attack.dy * step;
          if (Math.hypot(x - this.ctx.hero.x, y - this.ctx.hero.y) < 18) {
            stoppedByHero = true;
            break;
          }
          if (!this.ctx.canWalkTo(x, y)) break;
          e.x = x;
          e.y = y;
        }
      }
      const hit = caveAttackHits(attack, this.ctx.hero.x, this.ctx.hero.y, this.ctx.hero.z);
      if (hit) {
        const damage = this.ctx.damageToHero(e.damage, this.ctx.heroClass === "melee" ? 0.85 : 1);
        this.ctx.hero.hp = Math.max(0, this.ctx.hero.hp - damage);
        this.ctx.hero.hurtTimer = 18;
        this.ctx.events.push("hero-hurt");
        this.ctx.pops.push({ text: `-${damage} HP`, color: "#ff4d6d", x: this.ctx.hero.x, y: this.ctx.hero.y, z: 20, life: 45 });
        if (this.ctx.hero.hp <= 0) {
          this.ctx.endRun("FALLEN IN THE CAVERN", "hero");
          return true;
        }
        this.ctx.knockHeroDown(attack.x, attack.y);
      }
      // A charge that ran into rock leaves the boss reeling and open.
      if (attack.blocked && !stoppedByHero) {
        e.caveDazed = CAVE_BOSS_DAZE;
        e.caveCombo = 0;
        brain.slamRecover = boss.recovery + CAVE_BOSS_DAZE;
        brain.slamCd = brain.enraged ? 55 : 125;
        this.ctx.burst(e.x + attack.dx * 8, e.y + attack.dy * 8, e.z + 14, "#8a7a6a", 12);
        this.ctx.pops.push({ text: "STAGGERED!", color: "#ffd36b", x: e.x, y: e.y, z: e.z + 46, life: 50 });
        if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 5);
        return true;
      }
      // Phase two: a missed blow chains straight into one shaped to catch the dodge.
      const next = brain.enraged && !hit
        ? caveBossFollowUp(boss, attack, e.caveCombo ?? 0, e.x, e.y, this.ctx.hero.x, this.ctx.hero.y)
        : null;
      if (next) {
        e.caveCombo = (e.caveCombo ?? 0) + 1;
        this.beginCaveAttack(e, next);
        return true;
      }
      e.caveCombo = 0;
      brain.slamRecover = boss.recovery;
      brain.slamCd = brain.enraged ? 55 : 125;
      return true;
    }
    if (brain.slamRecover > 0) {
      brain.slamRecover--;
      return true;
    }
    brain.slamCd = Math.max(0, brain.slamCd - 1);
    if (brain.slamCd > 0 || distance > boss.reach + 15) return false;
    const count = e.caveMoveCount ?? 0;
    const attack = planCaveBossAttack(boss, count, e.x, e.y, this.ctx.hero.x, this.ctx.hero.y);
    // A ground blow can't reach a hero on another level: walk up to them instead.
    const heroLevel = this.ctx.hero.z, ownLevel = e.z;
    if (caveGroundBlow(attack.shape) && Math.abs(heroLevel - ownLevel) > CAVE_STEP) return false;
    e.caveMoveCount = count + 1;
    this.beginCaveAttack(e, attack);
    return true;
  }

  /** Face a blow, stamp the floor level it travels on, and cut a charge short at the first rock. */
  beginCaveAttack(e: Enemy, attack: CaveBossAttack): void {
    e.yaw = Math.atan2(attack.dx, attack.dy);
    attack.z = this.ctx.surfaceZ(e.x, e.y, e.z);
    if (attack.shape === "line") {
      for (let step = 6; step <= attack.reach; step += 6) {
        if (!this.ctx.canWalkTo(e.x + attack.dx * step, e.y + attack.dy * step)) {
          attack.reach = step - 6;
          attack.blocked = true;
          break;
        }
      }
    }
    e.caveAttack = attack;
    this.ctx.soundAt("foe-titan-tell", e);
  }
}
