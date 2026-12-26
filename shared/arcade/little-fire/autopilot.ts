import { outOfBladeReach, titanBrain } from "./foes";
import { caveTileKey } from "./cave";
import { caveSurfaceAt } from "./cave-nav";
import { CAVE_STEP } from "./cave-relief";
import { caveRoutes } from "./cave-routes";
import { trapHoldsWay } from "./cave-traps";
/**
 * Competent-player autopilot for A Little Fire (shared, deterministic).
 *
 * Drives a run through `LittleFireSim` the way a decent player would: chop
 * nearby trees by day, trade affordable NPC crafts, head home at dusk, guard
 * the campfire at night (kiting as ranged/magic, holding as melee), feed the
 * fire and claim free edge-event boons. Used by the headless difficulty lab
 * (`scripts/arcade-play/simulate.ts`) and by sim survival tests.
 *
 * Movement goes through `sim.moveTarget` (straight-line stepping with bridge
 * routing across the river); the sim's own auto-attack/auto-chop handles
 * firing, so the policy only decides where to stand and when to spend wood.
 */
import { FALLEN_TICKS, LIFT_REACH } from "./group";
import type { HeroBody } from "./player";
import { RoomBot } from "./realm-bot";
import { isSnowy, weatherForDay } from "./weather";
import { HERO_SPECS, type HeroClass } from "./models";
import { CYCLE_FRAMES, DUSK_FRAC, FIRE_FEED_RANGE, NIGHT_FRAC, WOOD_FUEL, WORLD_R, type EdgeEvent, type LittleFireSim, type NpcTradeAction, type WandererCamp } from "./sim";

export interface AutopilotOptions {
  /** Trade affordable NPC upgrades/top-ups when visiting camps (default true). */
  tradeUpgrades?: boolean;
  /** Plant up to 2 camp torches when wood allows (default true). */
  placeTorches?: boolean;
  /** Claim free daytime edge-event boons when in range (default true). */
  claimEvents?: boolean;
  /** Guard distance from the campfire at night (default 14 for archers and mages, 30 otherwise). */
  guardRadius?: number;
  /** Wood to keep in reserve instead of spending (default 2). */
  feedReserve?: number;
  /** Feed the fire while below this fraction of max fuel (default 0.78). */
  feedThreshold?: number;
}

// Projectile users need space to kite, but also enough wood to outlast a siege.
function rangedGuard(cls: HeroClass): boolean {
  return cls === "magic" || cls === "range";
}

/** How long a bot keeps by whoever called it, and how near it stands to them. */
const SUMMONED = 720, BY_SIDE = 34;

/** The nearest hero with a person behind them still on their feet. */
function playerOf(sim: LittleFireSim): LittleFireSim["players"][number] | undefined {
  const { x, y } = sim.hero, off = (p: { body: HeroBody }) => Math.hypot(p.body.x - x, p.body.y - y);
  return sim.players.filter(p => !p.mind && !p.fallen && p.body !== sim.hero).sort((a, b) => off(a) - off(b))[0];
}

export class Autopilot {
  private readonly tradeUpgrades: boolean;
  private readonly placeTorches: boolean;
  private readonly claimEvents: boolean;
  private readonly guardRadius?: number;
  private readonly feedReserve: number;
  private readonly feedThreshold: number;
  private day = 0;
  private excursion: WandererCamp | EdgeEvent | null = null;
  private ventured = false;
  private waypoint: { x: number; y: number } | null = null;
  private destination: { x: number; y: number } | null = null;
  private waypointDeadline = 0;
  private blockedWaypoint: { x: number; y: number } | null = null;
  private treeId: number | null = null;
  private summoned = 0;
  private readonly delver = new TripBot();

  constructor(opts: AutopilotOptions = {}) {
    this.tradeUpgrades = opts.tradeUpgrades ?? true;
    this.placeTorches = opts.placeTorches ?? true;
    this.claimEvents = opts.claimEvents ?? true;
    this.guardRadius = opts.guardRadius;
    this.feedReserve = opts.feedReserve ?? 2;
    this.feedThreshold = opts.feedThreshold ?? 0.78;
  }

  tick(sim: LittleFireSim): void {
    if (!sim.isLocal) {
      // Cards and oaths are for whoever plays on this device.
      if (sim.storyCard || sim.oathChoices || sim.state !== "play") return;
    } else if (sim.cutaway) {
      // A cutaway is only a look: the bot cuts it short and plays on.
      sim.skipCutaway();
      return;
    }
    if (sim.storyCard) {
      sim.dismissStoryCard();
      return;
    }
    // Oaths change the run's difficulty; the bot refuses them and plays on.
    if (sim.oathChoices) {
      sim.swearOath(-1);
      return;
    }
    if (sim.state !== "play") return;
    // Playing a friend, it has nothing to do with this device's panels.
    if (sim.isLocal && (sim.cozyMode || sim.npcUnlock || sim.npcTrade || sim.nomadTrade || sim.showMap || sim.showSheet)) return;
    if (sim.cave || sim.realm) { this.delver.step(sim); return; }
    if (sim.hasForgedWeapon && sim.weapon !== "forge") sim.equipItem("forge");
    if (sim.ownedEquipment.includes("trailcoat") && sim.armor === "clothes") {
      const armor = sim.heroClass === "melee" && sim.ownedEquipment.includes("hearthplate") ? "hearthplate" : "trailcoat";
      sim.equipItem(armor);
    }

    if (this.day !== sim.day) {
      this.day = sim.day;
      this.ventured = false;
      this.excursion = null;
      this.treeId = null;
    }
    if (this.liftFriend(sim) || this.comeWhenCalled(sim)) return;
    const fuelTarget = sim.phase === "night" ? sim.fire.maxFuel * this.feedThreshold : sim.fire.maxFuel - WOOD_FUEL / 2;
    // A storm is coming: put the windbreak up before stoking.
    if (sim.phase !== "day" && sim.canBuildWindbreak) sim.buildWindbreak();
    if (sim.canFeedFire && sim.fire.fuel < fuelTarget) sim.feedFire();

    if (sim.phase === "night") {
      if (sim.fire.fuel < sim.fire.maxFuel * 0.28 && sim.hero.wood > 0 && !sim.canFeedFire) {
        this.returnToFire(sim);
      } else if (!this.dodgeSlam(sim)) this.nightMove(sim);
    } else this.dayMove(sim);

    this.focusFire(sim);
  }

  /** Asked to come: stay by whoever plays for a while. */
  summon(): void { this.summoned = SUMMONED; }

  private comeWhenCalled(sim: LittleFireSim): boolean {
    const at = this.summoned > 0 && playerOf(sim)?.body;
    if (!at) return false;
    this.summoned--;
    if (Math.hypot(at.x - sim.hero.x, at.y - sim.hero.y) > BY_SIDE) this.travelTo(sim, at.x, at.y);
    else if (sim.phase === "night") return false;
    else sim.moveTarget = null;
    return true;
  }

  /** Go and stand by a fallen friend, unless the fire can't spare it. True while on the way or lifting. */
  private liftFriend(sim: LittleFireSim): boolean {
    if (!sim.shared || (sim.fire.lit && sim.fire.fuel < sim.fire.maxFuel * 0.2)) return false;
    const h = sim.hero;
    const friend = sim.players.find(p => p.fallen > 0 && p.fallen < FALLEN_TICKS && Math.hypot(p.body.x - h.x, p.body.y - h.y) < 420);
    if (!friend) return false;
    if (Math.hypot(friend.body.x - h.x, friend.body.y - h.y) > LIFT_REACH - 6) this.travelTo(sim, friend.body.x, friend.body.y);
    else sim.moveTarget = null;
    this.focusFire(sim);
    return true;
  }

  /** Focus fire like a competent player: prefer the boss and anything chewing
   *  the fire, but never ignore what's closest — a soft bonus, not an override. */
  private focusFire(sim: LittleFireSim): void {
    const h = sim.hero;
    if (h.attackCd > 0 || h.knockdownTimer > 0) return;
    let bx = 0, by = 0, best = Infinity, found = false;
    for (const e of sim.enemies) {
      if (e.hp <= 0) continue;
      const d = Math.hypot(e.x - h.x, e.y - h.y);
      if (d > sim.heroAttackRange + 4) continue;
      if (sim.heroClass === "melee" && outOfBladeReach(e)) continue;
      const dFire = Math.hypot(e.x - sim.fire.x, e.y - sim.fire.y);
      const score = d - (dFire < 68 ? 43 : 0) - (e.isBoss ? 21 : 0) - (e.hp <= sim.heroAttackDamage ? 23 : 0);
      if (score < best) {
        best = score;
        bx = e.x;
        by = e.y;
        found = true;
      }
    }
    if (found) sim.performAction(bx, by);
  }

  /** Dodge an incoming Cinder Titan Ground Slam: sprint clear of the telegraph ring during windup. */
  private dodgeSlam(sim: LittleFireSim): boolean {
    const h = sim.hero;
    for (const e of sim.enemies) {
      const boss = titanBrain(e);
      if (!boss || e.hp <= 0 || boss.slamWindup <= 0) continue;
      const slamR = boss.slamRadius;
      const d = Math.hypot(h.x - e.x, h.y - e.y);
      if (d > slamR + 12) continue;
      const dx = h.x - e.x, dy = h.y - e.y;
      const l = Math.hypot(dx, dy) || 1;
      // Run just past the ring edge, staying walkable.
      const nx = e.x + (dx / l) * (slamR + 22);
      const ny = e.y + (dy / l) * (slamR + 22);
      this.routeTo(sim, nx, ny);
      return true;
    }
    return false;
  }

  private nightMove(sim: LittleFireSim): void {
    const h = sim.hero;
    const range = sim.heroAttackRange;
    let nearest: { x: number; y: number; d: number } | null = null;
    for (const e of sim.enemies) {
      if (e.hp <= 0) continue;
      const d = Math.hypot(e.x - h.x, e.y - h.y);
      if (!nearest || d < nearest.d) nearest = { x: e.x, y: e.y, d };
    }

    // Strafe around the fire rather than backing straight into trees or
    // another pack. Move in short steps so the policy can react to a lunge.
    const wantsFuel = h.wood > 0 && sim.fire.fuel < sim.fire.maxFuel * 0.48;
    const kiteRadius = sim.heroClass === "melee" ? 22 : 39;
    // Hold the hearth for splash damage while healthy. Slam avoidance still takes precedence.
    const hold = sim.heroClass === "melee" || sim.heroClass === "magic";
    if (nearest && nearest.d < kiteRadius && (!hold || h.hp < h.maxHp * 0.55)) {
      this.retreat(sim, nearest, wantsFuel);
      return;
    }
    if (wantsFuel && !sim.canFeedFire) {
      this.returnToFire(sim);
      return;
    }
    if (sim.heroClass === "melee" && nearest && nearest.d > range * 0.8 && nearest.d < 100 &&
        Math.hypot(nearest.x - sim.fire.x, nearest.y - sim.fire.y) <= 88) {
      this.routeTo(sim, nearest.x, nearest.y);
      return;
    }

    // Otherwise hold a guard spot near the fire (stand still so auto-attack fires).
    const fireD = Math.hypot(h.x - sim.fire.x, h.y - sim.fire.y);
    const radius = this.guardRadius ?? (rangedGuard(sim.heroClass) ? 14 : 30);
    if (fireD > radius + 12) {
      const gx = sim.fire.x + ((h.x - sim.fire.x) / (fireD || 1)) * radius;
      const gy = sim.fire.y + ((h.y - sim.fire.y) / (fireD || 1)) * radius;
      this.routeTo(sim, gx, gy);
    } else if (!nearest || nearest.d > range) {
      sim.moveTarget = null;
    }
  }

  private retreat(sim: LittleFireSim, threat: { x: number; y: number }, wantsFuel: boolean): void {
    const h = sim.hero;
    const away = Math.atan2(h.y - threat.y, h.x - threat.x);
    let best = -Infinity;
    let target = { x: h.x, y: h.y };
    for (const turn of [0, -0.65, 0.65, -1.3, 1.3, -1.95, 1.95]) {
      const dx = Math.cos(away + turn), dy = Math.sin(away + turn);
      const x = h.x + dx * 24, y = h.y + dy * 24;
      if (!sim.canWalkTo(x, y) || !sim.canWalkTo(h.x + dx * 8, h.y + dy * 8) ||
          sim.crossesBridgeRail(h.x, h.y, x, y)) continue;
      let space = 90;
      for (const foe of sim.enemies) {
        if (foe.hp > 0) space = Math.min(space, Math.hypot(foe.x - x, foe.y - y));
      }
      const fireD = Math.hypot(x - sim.fire.x, y - sim.fire.y);
      const score = space - (wantsFuel ? 1.6 : 1.15) * Math.max(0, fireD - 40);
      if (score > best) {
        best = score;
        target = { x, y };
      }
    }
    this.routeTo(sim, target.x, target.y);
  }

  private dayMove(sim: LittleFireSim): void {
    const h = sim.hero;
    const f = sim.cycleTick / CYCLE_FRAMES;
    const fireD = sim.heroFireDist;
    const home = () => this.returnToFire(sim);
    const nightPrep = f >= NIGHT_FRAC - 0.07 || (sim.phase === "dusk" && fireD > 145);
    const lowFuel = sim.fire.fuel < Math.min(58, sim.fire.maxFuel * 0.6);
    if (sim.phase === "dusk" && !nightPrep && this.placeTorches && sim.torches.length < 2 && h.wood >= this.feedReserve + 4 && sim.fire.fuel > 62) {
      const side = sim.torches.some(t => t.x > sim.fire.x) ? -1 : 1;
      if (sim.canPlaceTorch && Math.sign(h.x - sim.fire.x) === side && fireD < 125 &&
          sim.torches.every(t => Math.hypot(t.x - h.x, t.y - h.y) > 76)) {
        sim.placeTorch();
      } else {
        this.travelTo(sim, sim.fire.x + side * 102, sim.fire.y - 15);
        return;
      }
    }

    if (nightPrep || (lowFuel && h.wood > 0)) {
      this.excursion = null;
      home();
      return;
    }

    if (!this.ventured && f < DUSK_FRAC - 0.19 && sim.fire.fuel > sim.fire.maxFuel * 0.72 && h.wood >= h.maxWood - 1) {
      const waitingForRimEvent = this.claimEvents && sim.day % 3 === 0 && sim.cycleTick < 650;
      if (!waitingForRimEvent) this.excursion ??= this.chooseExcursion(sim);
    }
    if (this.excursion) {
      const goal = this.excursion;
      const dx = goal.x - h.x, dy = goal.y - h.y;
      const travelTicks = (Math.hypot(dx, dy) + Math.hypot(goal.x, goal.y)) / (HERO_SPECS[sim.heroClass].speed * sim.heroSpeedMult);
      if (sim.cycleTick + travelTicks * 1.28 > CYCLE_FRAMES * (NIGHT_FRAC - 0.07)) {
        this.excursion = null;
        this.ventured = true;
      } else if ("fireX" in goal ? sim.nearbyNpc === goal : sim.nearbyEdgeEvent === goal) {
        if ("fireX" in goal) {
          const action = this.chooseCampAction(sim, goal);
          if (action) sim.tradeWithNpc(action, goal, { showUnlock: false });
        } else sim.claimEdgeEvent(goal);
        this.excursion = null;
        this.ventured = true;
      } else {
        this.travelTo(sim, goal.x, goal.y);
        return;
      }
    }

    if (h.wood >= h.maxWood) {
      if (sim.fire.fuel < sim.fire.maxFuel - WOOD_FUEL / 2) home();
      else sim.moveTarget = null;
      return;
    }

    // Collect loose logs before attacking a new tree, then favor stands that
    // leave time to get home before nightfall.
    const nearDrop = sim.drops.some(d => Math.hypot(d.x - h.x, d.y - h.y) < 32);
    if (nearDrop) {
      sim.moveTarget = null;
      return;
    }
    let tree = sim.trees.find(t => t.id === this.treeId && t.respawnTimer === 0);
    if (!tree) {
      let best = Infinity;
      for (const t of sim.trees) {
        if (t.respawnTimer > 0) continue;
        const distance = Math.hypot(t.x - h.x, t.y - h.y) + Math.hypot(t.x, t.y) * 0.7;
        if (distance < best) {
          best = distance;
          tree = t;
        }
      }
      this.treeId = tree?.id ?? null;
    }
    if (!tree) home();
    else if (Math.hypot(tree.x - h.x, tree.y - h.y) > 28) this.travelTo(sim, tree.x, tree.y);
    else sim.moveTarget = null;
  }

  private chooseCampAction(sim: LittleFireSim, npc: WandererCamp): NpcTradeAction | null {
    const { upgrade, topup } = sim.npcTradeOptions(npc);
    const spareWood = sim.hero.wood - this.feedReserve;
    const canUpgrade = upgrade.enabled && upgrade.cost <= spareWood;
    const canTopUp = topup.enabled && topup.cost <= spareWood;
    const desiredTier = npc.id === "wayfarer" && rangedGuard(sim.heroClass) ? npc.maxLevel : npc.id === "keeper" ? 2 : 1;
    if (canTopUp && npc.stackFuel <= npc.stackMax * 0.62 && (npc.level >= desiredTier || !canUpgrade)) return "topup";
    if (canUpgrade && npc.level < desiredTier) return "upgrade";
    return null;
  }

  private chooseExcursion(sim: LittleFireSim): WandererCamp | EdgeEvent | null {
    if (this.claimEvents && sim.edgeEvent && sim.day % 3 === 0 && Math.hypot(sim.edgeEvent.x, sim.edgeEvent.y) < 930) return sim.edgeEvent;
    if (!this.tradeUpgrades) return null;
    let best: WandererCamp | null = null;
    let bestScore = -Infinity;
    for (const npc of sim.npcs) {
      const action = this.chooseCampAction(sim, npc);
      if (!action) continue;
      const priority = npc.id === "wayfarer" && rangedGuard(sim.heroClass) ? 4
        : npc.id === "keeper" ? 2 : npc.id === "mystic" && sim.day >= 2 ? 1.92 : npc.id === "wayfarer" ? 1.72 : 1.6;
      const upkeep = action === "topup" ? 0.24 + (1 - npc.stackFuel / npc.stackMax) * 0.18 : 0;
      const score = priority - npc.level * 0.42 + upkeep + (npc.discovered ? 0 : 0.22) - Math.hypot(npc.x, npc.y) / 1100;
      if (score > bestScore) {
        best = npc;
        bestScore = score;
      }
    }
    return best ?? (this.claimEvents ? sim.edgeEvent : null);
  }

  private returnToFire(sim: LittleFireSim): void {
    const h = sim.hero;
    if (sim.heroFireDist <= FIRE_FEED_RANGE) {
      sim.moveTarget = null;
      return;
    }
    // Aim for the near side of the fueling radius instead of forcing every
    // approach through one point in a seeded clearing.
    const heading = Math.round(Math.atan2(h.y - sim.fire.y, h.x - sim.fire.x) / (Math.PI / 4));
    for (const turn of [0, -1, 1, -2, 2, 3, -3, 4]) {
      const a = (heading + turn) * Math.PI / 4;
      const x = sim.fire.x + Math.cos(a) * (FIRE_FEED_RANGE - 9), y = sim.fire.y + Math.sin(a) * (FIRE_FEED_RANGE - 9);
      if (sim.canWalkTo(x, y)) {
        this.travelTo(sim, x, y);
        return;
      }
    }
  }

  private travelTo(sim: LittleFireSim, tx: number, ty: number): void {
    const { x, y } = sim.hero;
    if (this.destination?.x !== tx || this.destination.y !== ty) {
      this.waypoint = null;
      this.blockedWaypoint = null;
      this.destination = { x: tx, y: ty };
    }
    if (this.waypoint && Math.hypot(this.waypoint.x - x, this.waypoint.y - y) > 8) {
      if (sim.moveTarget && sim.t < this.waypointDeadline) return;
      this.blockedWaypoint = this.waypoint;
    }
    this.waypoint = null;

    const next = sim.routeMoveTarget(x, y, tx, ty);
    const a = Math.atan2(next.y - y, next.x - x);
    const length = Math.min(38, Math.hypot(next.x - x, next.y - y));
    for (const turn of [0, -0.55, 0.55, -1.05, 1.05, -1.65, 1.65, Math.PI]) {
      const dx = Math.cos(a + turn), dy = Math.sin(a + turn);
      const endX = x + dx * length, endY = y + dy * length;
      if (this.blockedWaypoint && Math.hypot(endX - this.blockedWaypoint.x, endY - this.blockedWaypoint.y) < 13) continue;
      if (sim.crossesBridgeRail(x, y, endX, endY)) continue;
      const steps = Math.max(1, Math.ceil(length / 5));
      let clear = true;
      for (let step = 1; step <= steps; step++) {
        const d = length * step / steps;
        if (!sim.canWalkTo(x + dx * d, y + dy * d)) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      this.waypoint = { x: endX, y: endY };
      this.waypointDeadline = sim.t + 42;
      sim.moveTarget = this.waypoint;
      return;
    }
    this.routeTo(sim, tx, ty);
  }

  private routeTo(sim: LittleFireSim, x: number, y: number): void {
    sim.moveTarget = { x: Math.max(-WORLD_R, Math.min(WORLD_R, x)), y: Math.max(-WORLD_R, Math.min(WORLD_R, y)) };
  }

}

export interface NightReport {
  cls: string;
  day: number;
  survived: boolean;
  endState: string;
  minHp: number;
  maxHp: number;
  minFuel: number;
  maxFuel: number;
  kills: number;
  slams: number;
  boss: "unseen" | "banished" | "slain" | "alive";
  maxAttackers: number;
  nightfall: { wood: number; torches: number } | null;
  upgrades: number;
  topUps: number;
}

/**
 * Set up a night scenario the honest way: real NPC craft levels (so upkeep
 * decay applies), boons, pre-placed torches, then jump to dusk and let the
 * night play out live through the autopilot.
 */
export function setupNight(sim: LittleFireSim, cls: HeroClass, day: number, upgraded: boolean): void {
  sim.startGame(cls);
  sim.day = day;
  sim.weather = weatherForDay(day);
  sim.snowCover = isSnowy(sim.weather) ? 1 : 0;
  sim.nightsSurvived = day - 1;
  if (upgraded) {
    sim.hasForgedWeapon = true;
    for (const [id, level] of [["smith", 3], ["wayfarer", 2], ["keeper", 2], ["mystic", 3]] as const) {
      const npc = sim.npcs.find((n) => n.id === id)!;
      npc.level = level;
      npc.stackFuel = npc.stackMax;
    }
    sim.boons = { meteor: 2, waystone: 1, heartwood: 1, lantern: 1 };
    sim.syncUpgradeStats();
    sim.hero.wood = sim.hero.maxWood;
    // Torch line a player would have planted by now.
    sim.torches.push(
      { id: 9001, x: 95, y: 0, z: sim.surfaceZ(95, 0), nightsLeft: 2, cd: 0 },
      { id: 9002, x: -95, y: 0, z: sim.surfaceZ(-95, 0), nightsLeft: 2, cd: 0 },
    );
    sim.hero.x = 0;
    sim.hero.y = -40;
    sim.hero.z = sim.surfaceZ(0, -40);
  }
  sim.fire.fuel = sim.fire.maxFuel;
  sim.hero.hp = sim.hero.maxHp;
  sim.cycleTick = Math.floor(CYCLE_FRAMES * ((DUSK_FRAC + NIGHT_FRAC) / 2));
  sim.phase = "dusk";
}

/** Play one night (dusk -> next dawn) through the autopilot and report what happened. */
export function playNight(sim: LittleFireSim, cls: HeroClass, day: number, upgraded: boolean, bot: Autopilot = new Autopilot()): NightReport {
  setupNight(sim, cls, day, upgraded);
  return playDay(sim, bot);
}

/** A foe's story height: the walkable surface under it. A flyer's own z is its airborne height, not its story. */
function foeStoryZ(sim: LittleFireSim, e: { x: number; y: number; z: number }): number {
  // The deck only counts when the foe is at deck height, so a ground foe under a bridge stays on the floor.
  const cell = sim.cave ? caveSurfaceAt(sim.cave.world.floor, sim.cave.world.decks, caveTileKey(e.x, e.y), e.z) : undefined;
  return cell?.z ?? e.z;
}

/** Whether walking straight from the hero to `to` steps over a drop taller than a tread. */
function crossesDrop(sim: LittleFireSim, to: { x: number; y: number }): boolean {
  const steps = Math.ceil(Math.hypot(to.x - sim.hero.x, to.y - sim.hero.y) / 6);
  let z = sim.surfaceZ(sim.hero.x, sim.hero.y);
  for (let i = 1; i <= steps; i++) {
    const next = sim.surfaceZ(sim.hero.x + (to.x - sim.hero.x) * i / steps, sim.hero.y + (to.y - sim.hero.y) * i / steps);
    if (Math.abs(next - z) > CAVE_STEP) return true;
    z = next;
  }
  return false;
}

type Spot = { x: number; y: number };
type Foe = LittleFireSim["enemies"][number];

/** One frame of the cave bot's choices (before `sim.step()`): drain the lake, chase the nearest foe or travel on. */
export function caveBotStep(sim: LittleFireSim): void {
  if (sim.canDrainCaveLake || sim.nearbyGateLever || sim.nearbyCrackedWall) sim.performAction();
  // Prefer foes on the hero's current story so the bot doesn't stare through a bridge deck
  // at a lower-chasm enemy; if the only remaining foe is on another story, route via 3D stairs.
  const routes = caveRoutes(sim);
  const seen = (e: Foe) => (sim as unknown as { hasClearAttackLine(x: number, y: number): boolean }).hasClearAttackLine(e.x, e.y);
  const far = (e: Foe) => Math.hypot(e.x - sim.hero.x, e.y - sim.hero.y);
  const sameStory = (e: Foe) => Math.abs(foeStoryZ(sim, e) - sim.hero.z) <= 12;
  const awake = sim.enemies.filter(e => e.hp > 0)
    .map(e => ({ e, score: far(e) + (sameStory(e) ? 0 : 1200) })).sort((a, b) => a.score - b.score);
  // One behind a shut gate or up on a ledge with no way to it is only worth a shot from here.
  let foe = awake.find(({ e }) => routes.nearest(e, foeStoryZ(sim, e)) || (sameStory(e) && far(e) < sim.heroAttackRange && seen(e)))?.e;
  // A troupe's bones keep rising while its shaman lives (foes/skeleton.ts): go for the caller first, close enough
  // that shots find it whenever the bones are down.
  let caller: Foe | undefined;
  if (foe?.kind === "skeleton") {
    for (const e of sim.enemies) {
      if (e.kind === "shaman" && e.hp > 0 && routes.nearest(e, foeStoryZ(sim, e)) &&
        (!caller || Math.hypot(e.x - sim.hero.x, e.y - sim.hero.y) < Math.hypot(caller.x - sim.hero.x, caller.y - sim.hero.y))) caller = e;
    }
    if (caller) foe = caller;
  }
  // The room stays shut while any is left: wait as near to it as the floor goes.
  if (!foe && awake.length && !sim.cave!.cleared) {
    sim.moveTarget = routes.next(awake[0].e, undefined, 160);
  } else if (!foe) {
    sim.moveTarget = caveTravelTarget(sim);
  } else if (Math.abs(foeStoryZ(sim, foe) - sim.hero.z) > 12) {
    // Target is on another story: use 3D stair-aware routing to climb up or down to its level.
    sim.moveTarget = routes.next(foe, foeStoryZ(sim, foe));
  } else {
    const dx = foe.x - sim.hero.x;
    const dy = foe.y - sim.hero.y;
    const dist = Math.hypot(dx, dy) || 1;
    const minimum = titanBrain(foe)?.slamWindup ? 85 : sim.heroClass === "melee" ? 0 : 44;
    // Keep closing while rock blocks the shot, routing around corners with 3D BFS instead of walking into walls.
    const sighted = seen(foe) && !routes.stalemate(foe);
    // Out of sight it closes in even inside the kiting distance: backing off from a foe it can't hit stalls the fight.
    const direction = !sighted ? 1 : dist < minimum ? -1 : dist > (caller ? Math.min(52, sim.heroAttackRange * 0.88) : sim.heroAttackRange * 0.88) ? 1 : 0;
    // Shots carry over a ledge but feet don't: route round when the straight walk crosses a drop.
    sim.moveTarget = direction > 0
      ? (!sighted || crossesDrop(sim, foe) ? routes.next(foe, foeStoryZ(sim, foe)) : { x: foe.x, y: foe.y })
      : direction < 0 ? { x: sim.hero.x - 24 * dx / dist, y: sim.hero.y - 24 * dy / dist }
      : null;
  }
}

/** A foe this near a hero or the friend they keep with is a fight; a friend further off than `LEFT` is caught up with first. */
const FIGHT = 150, LEFT = 260;

/**
 * Plays one hero of a group in a cave or a realm: lifts the fallen, takes its own pick from a
 * chest, and fights. As a friend's helper it keeps by them and leaves the way, the levers and
 * when to come and go to them; as this device's own hero it goes on by itself.
 */
export class TripBot {
  private readonly rooms = new RoomBot();

  step(sim: LittleFireSim): void {
    const h = sim.hero;
    const fallen = sim.shared && sim.players.find(p => p.fallen && Math.hypot(p.body.x - h.x, p.body.y - h.y) < 420);
    if (fallen) {
      const { x, y, z } = fallen.body;
      const way = Math.hypot(x - h.x, y - h.y) <= LIFT_REACH - 6 ? null : sim.cave ? toFriend(sim, { x, y, z }) : { x, y };
      // With no way to them yet, the fight and the levers come first.
      if (way !== "none") {
        sim.moveTarget = way;
        return;
      }
    }
    if (!sim.isLocal && !sim.caveGearOpen && !sim.caveChestOpen && this.follow(sim)) return;
    if (sim.realm) {
      if (sim.realm.rooms) this.rooms.step(sim);
    } else if (sim.caveGearOpen || sim.caveChestOpen) sim.chooseCaveReward(0);
    else if (sim.chestTaken) sim.moveTarget = null;
    else caveBotStep(sim);
  }

  /** Keep by the player it helps, unless there is a fight to join. True when that is this tick's move. */
  private follow(sim: LittleFireSim): boolean {
    const lead = playerOf(sim);
    if (!lead) return false;
    const h = sim.hero, { x, y, z } = lead.body, away = Math.hypot(x - h.x, y - h.y);
    const fight = sim.enemies.some(e => e.hp > 0 && Math.min(Math.hypot(e.x - h.x, e.y - h.y), Math.hypot(e.x - x, e.y - y)) < FIGHT);
    if (fight && away < LEFT) return false;
    // Theirs is taken: the helper's own pick waits in the same chest.
    const chest = sim.cave && lead.finds.chestTaken && !sim.chestTaken ? caveRoutes(sim).next(sim.cave.chest) : null;
    if (!chest && away <= BY_SIDE) { sim.moveTarget = null; return true; }
    const way = chest ?? (sim.cave ? toFriend(sim, { x, y, z }) : { x, y });
    if (way === "none") return false;
    sim.moveTarget = sim.stage?.traps && trapHoldsWay(sim.stage.traps, sim.animT, h.x, h.y, way.x, way.y) ? null : way;
    return true;
  }
}

/**
 * Fight through the world's cavern from its mouth, then come back out. Travel
 * to the mouth is skipped so runs compare combat and loot alone. With
 * `retreat`, leaves as soon as the first room is cleared.
 */
export function playCaveFixture(sim: LittleFireSim, retreat: boolean): { result: string; frames: number } {
  sim.discoverCave();
  const mouth = sim.caveEntrance;
  if (!mouth) throw new Error("No walkable cavern entrance");
  const previous = { x: sim.hero.x, y: sim.hero.y, z: sim.hero.z };
  Object.assign(sim.hero, mouth);
  if (!sim.enterCave()) throw new Error("Could not enter the cavern");
  let frame = 0;
  let result = "timed out";
  for (; frame < 36000 && sim.cave && sim.state === "play"; frame++) {
    if (sim.caveGearOpen) { sim.chooseCaveReward(0); continue; }
    if (sim.caveChestOpen) {
      if (sim.chooseCaveReward(0)) result = sim.relics.at(-1)?.id ?? "relic";
      break;
    }
    if (retreat && sim.cave.cleared) {
      sim.leaveCave();
      result = "retreated";
      break;
    }
    caveBotStep(sim);
    sim.step();
    if (!sim.cave) result = "defeated";
  }
  if (sim.cave && result === "timed out") {
    const region = sim.cave.regions[sim.cave.index];
    result += ` in ${region.name}`;
  }
  if (sim.state === "play") {
    sim.leaveCave();
    sim.storyCard = null;
    Object.assign(sim.hero, previous);
  }
  return { result, frames: frame };
}

/** Run the rest of the current day against the real simulation. */
export function playDay(sim: LittleFireSim, bot: Autopilot): NightReport {
  const { day, heroClass: cls } = sim;
  let minHp = sim.hero.hp;
  let maxHpAtMin = sim.hero.maxHp;
  let minFuel = sim.fire.fuel;
  let maxFuelAtMin = sim.fire.maxFuel;
  let slams = 0;
  let lastShockwaves = 0;
  let maxAttackers = 0;
  let nightfall = sim.phase === "night" ? { wood: sim.hero.wood, torches: sim.torches.length } : null;
  // Dawn also emits shatter effects. Track the actual bosses through removal,
  // including both Titans on a Keeper night.
  const bosses = new Set(sim.enemies.filter(e => e.kind === "titan"));
  const kills0 = sim.foesSlain;
  const upgrades0 = sim.tradesMade;
  const topUps0 = sim.campTopUps;
  const maxTicks = CYCLE_FRAMES - sim.cycleTick + 1500;
  for (let i = 0; i < maxTicks && sim.state === "play" && sim.day === day; i++) {
    const phase = sim.phase;
    bot.tick(sim);
    sim.step();
    if (phase !== "night" && sim.phase === "night") {
      nightfall = { wood: sim.hero.wood, torches: sim.torches.length };
    }
    if (sim.hero.hp / sim.hero.maxHp < minHp / maxHpAtMin) {
      minHp = sim.hero.hp;
      maxHpAtMin = sim.hero.maxHp;
    }
    if (sim.fire.fuel / sim.fire.maxFuel < minFuel / maxFuelAtMin) {
      minFuel = sim.fire.fuel;
      maxFuelAtMin = sim.fire.maxFuel;
    }
    if (sim.shockwaves.length > lastShockwaves) slams += sim.shockwaves.length - lastShockwaves;
    lastShockwaves = sim.shockwaves.length;
    let attackers = 0;
    for (const e of sim.enemies) {
      if (e.kind === "titan") bosses.add(e);
      if (e.hp <= 0) continue;
      if (Math.hypot(e.x - sim.fire.x, e.y - sim.fire.y) <= 26) attackers++;
    }
    if (attackers > maxAttackers) maxAttackers = attackers;
    if (sim.fire.fuel <= 0 || sim.hero.hp <= 0) break;
  }
  const survived = sim.state === "play" && sim.day === day + 1;
  return {
    cls,
    day,
    survived,
    endState: sim.state === "play" ? (sim.day === day + 1 ? "dawn" : "stuck") : sim.bannerText,
    minHp: Math.round(minHp),
    maxHp: maxHpAtMin,
    minFuel: Math.round(minFuel),
    maxFuel: maxFuelAtMin,
    kills: sim.foesSlain - kills0,
    slams,
    boss: !bosses.size ? "unseen" : [...bosses].every(e => e.hp <= 0) ? "slain" : survived ? "banished" : "alive",
    maxAttackers,
    nightfall,
    upgrades: sim.tradesMade - upgrades0,
    topUps: sim.campTopUps - topUps0,
  };
}


/**
 * The region the bot walks toward after clearing `cave.index`: the main onward edge, else any onward edge, else
 * (a dead end) back along the incoming edge to its other endpoint. Null when the room has no non-shortcut edge.
 */
export function caveTravelRegion(cave: { index: number; edges: readonly { from: number; to: number; shortcut?: boolean }[]; regions: readonly { optional?: boolean }[] }): number | null {
  const onward = cave.edges.find(e => e.from === cave.index && !e.shortcut && !cave.regions[e.to].optional)
    ?? cave.edges.find(e => e.from === cave.index && !e.shortcut);
  if (onward) return onward.to;
  const incoming = cave.edges.find(e => e.to === cave.index && !e.shortcut);
  return incoming ? incoming.from : null;
}

/** How far off the last clear tile before something to touch may be: pots and pillars crowd some of them. */
const CRAMPED = 48;

type Step = { to: number; drop?: NonNullable<LittleFireSim["cave"]>["drops"][number] };

/**
 * The way to a room that will do: one the hero can walk to if there is any, else the first room and
 * the first one-way drop on the way there over the ways open now.
 */
function roomStep(sim: LittleFireSim, wanted: (room: number) => boolean): Step | null {
  const cave = sim.cave!, routes = caveRoutes(sim), here = routes.room;
  if (wanted(here)) return null;
  const near = cave.regions.findIndex((_, i) => wanted(i) && routes.canReach(i));
  if (near >= 0) return { to: near };
  const seen = new Set<number>([here]);
  const firstStep = new Map<number, Step>();
  const q = [here];
  for (let qi = 0; qi < q.length; qi++) {
    const u = q[qi];
    for (const e of cave.edges) {
      let v = -1;
      let drop: Step["drop"];
      if (e.oneWay || e.kind === "drop") {
        if (e.from !== u) continue;
        v = e.to;
        drop = cave.drops.find(d => d.fromRegion === e.from && d.toRegion === e.to);
        if (!drop) continue;
      } else if (e.from === u) {
        const gate = cave.gates.find(g => g.regionIndex === e.from && g.toRegion === e.to);
        const lockedByKey = !!gate?.lock && !gate.openFromFar && !sim.hasCaveKey(gate.lock);
        const barredFar = !!gate?.openFromFar && !gate.unbarred;
        if (lockedByKey || barredFar || (gate && u === here && !sim.isCaveGateOpen(gate))) continue;
        v = e.to;
      } else if (e.to === u) {
        const gate = cave.gates.find(g => g.regionIndex === e.from && g.toRegion === e.to);
        if (gate && !sim.isCaveGateOpen(gate)) continue;
        v = e.from;
      }
      // Open on the map, but a bridge end can still be shut off from this side.
      if (v < 0 || seen.has(v) || (u === here && !drop && !routes.canReach(v))) continue;
      seen.add(v);
      const before = u === here ? null : firstStep.get(u)!;
      const step = before ? { to: before.to, drop: before.drop ?? drop } : { to: v, drop };
      firstStep.set(v, step);
      if (wanted(v)) return step;
      q.push(v);
    }
  }
  return null;
}

/** Over the lip of a drop: walk to it, and go. */
function takeDrop(sim: LittleFireSim, drop: NonNullable<Step["drop"]>): Spot | null {
  const lip = { x: drop.lipX, y: drop.lipY }, near = sim.nearbyCaveDrop;
  if (near && Math.hypot(near.lipX - lip.x, near.lipY - lip.y) < 24) sim.performAction();
  return caveRoutes(sim).next(lip);
}

/** The way to a fallen friend, down a drop if need be; "none" while there is no way. */
function toFriend(sim: LittleFireSim, at: Spot & { z: number }): Spot | "none" {
  const way = caveRoutes(sim).next(at, at.z);
  if (way) return way;
  const { regions } = sim.cave!;
  const off = (r: { x: number; origin: number }) => Math.hypot(r.x - at.x, r.origin - at.y);
  const room = regions.reduce((best, r, i) => off(r) < off(regions[best]) ? i : best, 0);
  const step = roomStep(sim, idx => idx === room);
  return (step?.drop && takeDrop(sim, step.drop)) || "none";
}

/** Follow the 2D cavern graph toward the Sanctum chest once the active encounter is clear; null to stay put. */
export function caveTravelTarget(sim: LittleFireSim): Spot | null {
  const cave = sim.cave!, routes = caveRoutes(sim), here = routes.room;
  const { x, y } = sim.hero;
  const ward = cave.wards[here];
  if (cave.sluice.index === here && !cave.sluice.drained) return routes.next(cave.sluice, undefined, CRAMPED);
  if (ward && !ward.lit) return routes.next(ward, undefined, CRAMPED);
  // If we're on the far side of a barred gate, pull its lever first so shortcuts open.
  const leverHere = cave.gates.find(g => g.openFromFar && !g.unbarred && g.lever && g.toRegion === here);
  if (leverHere?.lever) return routes.next(leverHere.lever, leverHere.lever.z, CRAMPED);

  const sanctumIdx = cave.regions.length - 1;
  const atSanctum = here === sanctumIdx;
  let step = atSanctum ? null : roomStep(sim, idx => idx === sanctumIdx);
  if (!atSanctum && !step) {
    // Path to sanctum is locked — route to any reachable room holding a needed key or an unpulled lever!
    const neededKeys = new Set(
      cave.gates.filter(g => g.lock && !g.openFromFar && !sim.hasCaveKey(g.lock) && !sim.isCaveGateOpen(g)).map(g => g.lock!),
    );
    step = roomStep(sim, idx => {
      const k = cave.regions[idx].keyId;
      if (k && neededKeys.has(k)) return true;
      return cave.gates.some(g => g.openFromFar && !g.unbarred && g.toRegion === idx);
    });
  }
  // Neither: something left undone in a room behind (its foes, a lake, a ward stone) holds its gate.
  if (!atSanctum && !step) step = roomStep(sim, idx => cave.gates.some(g => g.regionIndex === idx && !g.openFromFar && (!g.lock || sim.hasCaveKey(g.lock)) && !sim.isCaveGateOpen(g)));
  const lip = step?.drop && takeDrop(sim, step.drop);
  if (lip) return lip;

  const targetIndex = step ? step.to : caveTravelRegion({ index: here, edges: cave.edges, regions: cave.regions });
  const room = atSanctum || targetIndex === null ? null : cave.regions[targetIndex];
  // A room's middle can be a pit, a pool or an island: the nearest floor to it that the hero can walk to does as well.
  const next = room ? routes.next({ x: room.x, y: room.origin }, room.level, 200) ?? routes.next({ x: room.x, y: room.origin }, undefined, 260)
    : routes.next(cave.chest);
  if (!next || !trapHoldsWay(cave.traps, sim.animT, x, y, next.x, next.y)) return next;
  routes.wait();
  return { x, y };
}
