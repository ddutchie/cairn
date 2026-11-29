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
import { HERO_SPECS, type HeroClass } from "./models";
import { CYCLE_FRAMES, DUSK_FRAC, NIGHT_FRAC, type LittleFireSim } from "./sim";
import { WORLD_R } from "./sim";

export interface AutopilotOptions {
  /** Trade affordable NPC upgrades/top-ups when visiting camps (default true). */
  tradeUpgrades?: boolean;
  /** Plant up to 2 camp torches when wood allows (default true). */
  placeTorches?: boolean;
  /** Claim free daytime edge-event boons when in range (default true). */
  claimEvents?: boolean;
  /** Guard distance from the campfire at night (default 30). */
  guardRadius?: number;
  /** Wood to keep in reserve instead of spending (default 2). */
  feedReserve?: number;
  /** Feed the fire while below this fraction of max fuel (default 0.55). */
  feedThreshold?: number;
}

export class Autopilot {
  private readonly tradeUpgrades: boolean;
  private readonly placeTorches: boolean;
  private readonly claimEvents: boolean;
  private readonly guardRadius: number;
  private readonly feedReserve: number;
  private readonly feedThreshold: number;
  private lastX = 0;
  private lastY = 0;
  private stuckTicks = 0;
  private treeId: number | null = null;

  constructor(opts: AutopilotOptions = {}) {
    this.tradeUpgrades = opts.tradeUpgrades ?? true;
    this.placeTorches = opts.placeTorches ?? true;
    this.claimEvents = opts.claimEvents ?? true;
    this.guardRadius = opts.guardRadius ?? 30;
    this.feedReserve = opts.feedReserve ?? 2;
    this.feedThreshold = opts.feedThreshold ?? 0.55;
  }

  tick(sim: LittleFireSim): void {
    if (sim.state !== "play" || sim.cozyMode || sim.npcUnlock || sim.showMap || sim.showSheet) return;
    const h = sim.hero;

    // Stuck detection: barely moved while holding a move order.
    if (sim.moveTarget) {
      if (Math.hypot(h.x - this.lastX, h.y - this.lastY) < 0.6) this.stuckTicks++;
      else this.stuckTicks = 0;
      if (this.stuckTicks > 70) {
        this.stuckTicks = 0;
        this.treeId = null;
        sim.moveTarget = null;
      }
    } else {
      this.stuckTicks = 0;
    }
    this.lastX = h.x;
    this.lastY = h.y;

    // Feed the fire before it gets scary (keep a wood reserve for later).
    if (sim.canFeedFire && sim.fire.fuel < sim.fire.maxFuel * this.feedThreshold && h.wood > this.feedReserve) {
      sim.feedFire();
    }

    // Free daytime boon.
    if (this.claimEvents && sim.nearbyEdgeEvent) {
      sim.claimEdgeEvent();
    }

    // Trade an affordable craft when standing at a camp.
    if (this.tradeUpgrades) {
      const npc = sim.nearbyNpc;
      if (npc) {
        const action = sim.npcActionState(npc);
        if (action.mode !== "full" && action.mode !== "need" && h.wood > action.cost + this.feedReserve) {
          sim.tradeWithNpc(npc, { showUnlock: false });
        }
      }
    }

    // Plant a torch or two while wood is plentiful (light wards for the night).
    if (this.placeTorches && sim.torches.length < 2 && sim.canPlaceTorch && h.wood >= 6) {
      sim.placeTorch();
    }

    if (sim.phase === "night") {
      if (!this.dodgeSlam(sim)) this.nightMove(sim);
    } else this.dayMove(sim);

    this.focusFire(sim);
  }

  /** Focus fire like a competent player: prefer the boss and anything chewing
   *  the fire, but never ignore what's closest — a soft bonus, not an override. */
  private focusFire(sim: LittleFireSim): void {
    const h = sim.hero;
    if (h.attackCd > 0 || h.knockdownTimer > 0) return;
    const spec = HERO_SPECS[sim.heroClass];
    let bx = 0, by = 0, best = Infinity, found = false;
    for (const e of sim.enemies) {
      if (e.hp <= 0) continue;
      const d = Math.hypot(e.x - h.x, e.y - h.y);
      if (d > spec.range + 4) continue;
      if (sim.heroClass === "melee" && e.flying && (e.altitude ?? 0) > 14) continue;
      const dFire = Math.hypot(e.x - sim.fire.x, e.y - sim.fire.y);
      const score = d - (e.isBoss ? 45 : 0) - (dFire < 60 ? 30 : 0);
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
      if (e.kind !== "titan" || e.hp <= 0 || !e.slamWindup || e.slamWindup <= 0) continue;
      const slamR = e.slamRadius ?? 76;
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
    const spec = HERO_SPECS[sim.heroClass];
    let nearest: { x: number; y: number; d: number } | null = null;
    for (const e of sim.enemies) {
      if (e.hp <= 0) continue;
      const d = Math.hypot(e.x - h.x, e.y - h.y);
      if (!nearest || d < nearest.d) nearest = { x: e.x, y: e.y, d };
    }

    // Ranged heroes kite anything that closes in — but orbit the fire instead of
    // fleeing it, so turrets keep covering the pack and the fire stays defended.
    if (sim.heroClass !== "melee" && nearest && nearest.d < 30) {
      const dx = h.x - nearest.x, dy = h.y - nearest.y;
      const l = Math.hypot(dx, dy) || 1;
      const ax = dx / l, ay = dy / l;
      const fx = (sim.fire.x - h.x) / (Math.hypot(h.x - sim.fire.x, h.y - sim.fire.y) || 1);
      const fy = (sim.fire.y - h.y) / (Math.hypot(h.x - sim.fire.x, h.y - sim.fire.y) || 1);
      let mx = ax + fx * 0.8, my = ay + fy * 0.8;
      const ml = Math.hypot(mx, my) || 1;
      this.routeTo(sim, h.x + (mx / ml) * 46, h.y + (my / ml) * 46);
      return;
    }
    if (sim.heroClass === "melee" && nearest && nearest.d > spec.range * 0.8 && nearest.d < 110) {
      this.routeTo(sim, nearest.x, nearest.y);
      return;
    }

    // Otherwise hold a guard spot near the fire (stand still so auto-attack fires).
    const fireD = Math.hypot(h.x - sim.fire.x, h.y - sim.fire.y);
    if (fireD > this.guardRadius + 12) {
      const gx = sim.fire.x + ((h.x - sim.fire.x) / (fireD || 1)) * this.guardRadius;
      const gy = sim.fire.y + ((h.y - sim.fire.y) / (fireD || 1)) * this.guardRadius;
      this.routeTo(sim, gx, gy);
    } else if (!nearest || nearest.d > spec.range) {
      sim.moveTarget = null;
    }
  }

  private dayMove(sim: LittleFireSim): void {
    const h = sim.hero;
    // Head home as dusk settles so the night starts at the fire, fed and ready.
    const f = sim.cycleTick / 5400;
    if (f > 0.6) {
      const fireD = Math.hypot(h.x - sim.fire.x, h.y - sim.fire.y);
      if (fireD > this.guardRadius) {
        this.routeTo(sim, sim.fire.x + 24, sim.fire.y + 8);
      } else {
        sim.moveTarget = null;
      }
      return;
    }

    // Chop the nearest standing tree (prefer close ones so trips stay short).
    let tree = sim.trees.find((t) => t.id === this.treeId && t.respawnTimer === 0) ?? null;
    if (!tree) {
      let best = Infinity;
      for (const t of sim.trees) {
        if (t.respawnTimer > 0) continue;
        const d = Math.hypot(t.x - h.x, t.y - h.y);
        if (d < best) {
          best = d;
          tree = t;
        }
      }
      this.treeId = tree?.id ?? null;
    }
    if (tree) {
      const d = Math.hypot(tree.x - h.x, tree.y - h.y);
      if (d > 26) this.routeTo(sim, tree.x, tree.y);
      else sim.moveTarget = null; // in range: auto-chop takes over, drops magnet in
    } else if (Math.hypot(h.x - sim.fire.x, h.y - sim.fire.y) > this.guardRadius) {
      this.routeTo(sim, sim.fire.x + 24, sim.fire.y + 8);
    } else {
      sim.moveTarget = null;
    }
  }

  /** Straight-line order, detouring via the nearest bridge when the river is in the way. */
  private routeTo(sim: LittleFireSim, tx: number, ty: number): void {
    tx = Math.max(-WORLD_R, Math.min(WORLD_R, tx));
    ty = Math.max(-WORLD_R, Math.min(WORLD_R, ty));
    const h = sim.hero;
    const ryH = sim.riverCenterY(h.x);
    const ryT = sim.riverCenterY(tx);
    const across = (h.y > ryH + 10 && ty < ryT - 10) || (h.y < ryH - 10 && ty > ryT + 10);
    const onDeck = sim.bridgeDeckAt(h.x, h.y).onBridge;
    if (across || onDeck) {
      let near = sim.bridges[0];
      let bd = Infinity;
      for (const b of sim.bridges) {
        const d = Math.hypot(h.x - b.x, h.y - b.y);
        if (d < bd) {
          bd = d;
          near = b;
        }
      }
      if (near) {
        const crossDir = ty > ryT ? 1 : -1;
        const exitY = near.y + crossDir * (near.halfLen + 10);
        const entryY = near.y - crossDir * (near.halfLen + 6);
        const pastExit = (h.y - exitY) * crossDir >= 0;
        if (!pastExit && !onDeck) {
          const alignedX = Math.abs(h.x - near.x) <= near.halfW - 3;
          const beforeEntry = (h.y - entryY) * crossDir < 0;
          sim.moveTarget = { x: near.x, y: !alignedX && beforeEntry ? entryY : exitY };
          return;
        }
        if (onDeck) {
          sim.moveTarget = { x: near.x, y: exitY };
          return;
        }
      }
    }
    sim.moveTarget = { x: tx, y: ty };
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
  boss: "unseen" | "banished" | "slain";
  maxAttackers: number;
}

/**
 * Set up a night scenario the honest way: real NPC craft levels (so upkeep
 * decay applies), boons, pre-placed torches, then jump to dusk and let the
 * night play out live through the autopilot.
 */
export function setupNight(sim: LittleFireSim, cls: HeroClass, day: number, upgraded: boolean): void {
  sim.startGame(cls);
  sim.day = day;
  if (upgraded) {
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
  let minHp = sim.hero.hp;
  let minFuel = sim.fire.fuel;
  let slams = 0;
  let lastShockwaves = 0;
  let maxAttackers = 0;
  const bossIds = new Set<number>();
  const kills0 = sim.foesSlain;
  const maxTicks = Math.floor(CYCLE_FRAMES * (1 - (DUSK_FRAC + NIGHT_FRAC) / 2)) + 500;
  for (let i = 0; i < maxTicks && sim.state === "play" && sim.day === day; i++) {
    bot.tick(sim);
    sim.step();
    if (sim.hero.hp < minHp) minHp = sim.hero.hp;
    if (sim.fire.fuel < minFuel) minFuel = sim.fire.fuel;
    if (sim.shockwaves.length > lastShockwaves) slams += sim.shockwaves.length - lastShockwaves;
    lastShockwaves = sim.shockwaves.length;
    let attackers = 0;
    for (const e of sim.enemies) {
      if (e.hp <= 0) continue;
      if (e.kind === "titan") bossIds.add(e.id);
      if (Math.hypot(e.x - sim.fire.x, e.y - sim.fire.y) <= 26) attackers++;
    }
    if (attackers > maxAttackers) maxAttackers = attackers;
    if (sim.fire.fuel <= 0 || sim.hero.hp <= 0) break;
  }
  const survived = sim.state === "play" && sim.day === day + 1;
  const aliveBoss = sim.enemies.some((e) => e.isBoss && e.hp > 0);
  return {
    cls,
    day,
    survived,
    endState: sim.state === "play" ? (sim.day === day + 1 ? "dawn" : "stuck") : sim.bannerText,
    minHp: Math.round(minHp),
    maxHp: sim.hero.maxHp,
    minFuel: Math.round(minFuel),
    maxFuel: sim.fire.maxFuel,
    kills: sim.foesSlain - kills0,
    slams,
    boss: bossIds.size === 0 ? "unseen" : aliveBoss ? "banished" : "slain",
    maxAttackers,
  };
}
