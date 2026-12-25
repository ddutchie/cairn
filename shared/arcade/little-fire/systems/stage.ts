/**
 * Moving on tile ground (`TileStage`): what is solid, what blocks a shot, the
 * way round for the hero and every foe, and the traps underfoot. It reads the
 * stage the sim is on, a cavern or a World Tree realm. Which gates are shut is
 * the owner's business: it asks `closedGateTiles` and `gateStamp`.
 */
import { CAVE_TILE, caveBodyAt, caveCellKey, caveTileKey } from "../cave";
import { CaveFlow, clearOfLips, onCliffLip } from "../cave-nav";
import { CAVE_STEP } from "../cave-relief";
import { nearbyCaveScenery } from "../cave-scenery";
import { type CaveTrap, stepCaveTraps, TRAP_DAMAGE, type TrapWalker } from "../cave-traps";
import { FOES } from "../foes";
import type { Enemy } from "../sim";
import type { SimCtx } from "./ctx";

export type StageCtx = Pick<SimCtx,
  | "animT" | "burst" | "calm" | "canWalkTo" | "caveTrapDamageMult" | "closedGateTiles" | "damageEnemy" | "damageToHero"
  | "endRun" | "enemies" | "events" | "gateStamp" | "hero" | "knockHeroDown" | "moveTarget" | "pops" | "shake" | "soundAt"
  | "stage" | "state" | "t">;

export class StageSystem {
  constructor(private readonly ctx: StageCtx) {}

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

  lineIsClear(fromX: number, fromY: number, toX: number, toY: number): boolean {
    const stage = this.ctx.stage;
    if (!stage) return true;
    const dx = toX - fromX, dy = toY - fromY;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 2));
    for (let i = 1; i <= steps; i++) {
      if (this.solidAt(fromX + dx * i / steps, fromY + dy * i / steps, true, false, false)) return false;
    }
    return true;
  }

  /**
   * Whether (x, y) is rock or a solid prop. `checkGates` blocks closed doorway tiles;
   * `walking` adds cliff lips (a climber goes over them); `bodies` adds the small
   * furniture a walker bumps into but a shot flies past: braziers, pots, ward stones,
   * crystals, arch legs.
   */
  solidAt(x: number, y: number, checkGates = true, walking = true, bodies = true, z?: number): boolean {
    const { world, scenery } = this.ctx.stage!;
    const key = caveTileKey(x, y);
    if (!world.floor.has(key) || (checkGates && this.ctx.closedGateTiles().has(key))) return true;
    if (bodies && this.ctx.stage!.pits?.has(key)) return true;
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
    return bodies && caveBodyAt(this.ctx.stage!, x, y);
  }

  /** Cheap per-tile veto for cave routing: closed encounter gates and the flooded crossing. */
  private tileOpen(column: number, row: number): boolean {
    const stage = this.ctx.stage!;
    const key = caveCellKey(column, row);
    if (stage.blocked.has(key) || stage.pits?.has(key) || stage.potTiles.get(key)?.broken === false) return false;
    if (this.ctx.closedGateTiles().has(key)) return false;
    if (!stage.sluice.drained && stage.sluice.crossingTiles.has(key)) return false;
    return true;
  }

  /** `goalZ` picks the level at a goal under a bridge: the deck or the passage. */
  private routeStamp(goalX: number, goalY: number, goalZ: number): string {
    const stage = this.ctx.stage!;
    const key = caveTileKey(goalX, goalY);
    const deck = stage.world.decks.get(key);
    const up = !!deck && goalZ >= deck.z - CAVE_STEP;
    return `${key}|${up}|${stage.sluice.drained}|${stage.collapses}|${this.ctx.gateStamp()}`;
  }

  /**
   * Where to head next toward (tx, ty) on the tiles: straight there when it's
   * near, otherwise along the tread route, so taps onto ledges and pits take
   * the ramp instead of grinding against the lip.
   */
  heroWaypoint(tx: number, ty: number): { x: number; y: number } {
    const stage = this.ctx.stage!;
    const { floor, decks } = stage.world;
    const hero = this.ctx.hero;
    // A tap on a bridge means the level the hero is on: the deck from up there, the passage from below.
    const stamp = this.routeStamp(tx, ty, hero.z);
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
      const avoid = stage.trapAvoid;
      const closedGates = this.ctx.closedGateTiles();
      const { blocked, pits, potTiles } = stage;
      const crossing = stage.sluice.drained ? null : stage.sluice.crossingTiles;
      // Only as far as the hero plus some room: it keeps the field a quarter second and may drift back.
      this.heroFlow.build(floor, tx, ty, 72, (c, r) => {
        const k = caveCellKey(c, r);
        return !blocked.has(k) && !pits?.has(k) && potTiles.get(k)?.broken !== false && !closedGates.has(k) && !(crossing && crossing.has(k)) && !avoid.has(k);
      }, decks, hero.z,
        { x: hero.x, y: hero.y, slack: 8 });
    }
    const next = this.heroFlow.next(floor, hero.x, hero.y, 2, decks, hero.z);
    if (next) return next;
    // The field starts from open tiles only. A hero standing in a solid footprint (pressed against
    // the sluice lever to pull it) first steps out to the open neighbour nearest the goal.
    const column = Math.floor(hero.x / CAVE_TILE), row = Math.floor(hero.y / CAVE_TILE);
    if (!this.tileOpen(column, row)) {
      let best: { x: number; y: number } | null = null, bestD = Infinity;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if ((!dc && !dr) || !this.tileOpen(column + dc, row + dr)) continue;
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
    const stage = this.ctx.stage;
    if (!stage) return null;
    const { floor, decks } = stage.world;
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
    const avoid = stage.traps.flatMap(trap => [...trap.plates, ...(trap.kind === "collapse" ? trap.lane : [])])
      .map(cell => ({ x: cell.x + CAVE_TILE / 2, y: cell.y + CAVE_TILE / 2 }));
    return { hero: heroRoute, foes, avoid };
  }

  /** Forget every route field, so the next request builds a fresh one (a new stage, an opened tile). */
  resetRoutes(): void {
    this.heroFlowStamp = this.foeFlowStamp = this.climbFlowStamp = "";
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
  foeWaypoint(x: number, y: number, climber = false, z?: number): { x: number; y: number } | null {
    const stage = this.ctx.stage!;
    const { floor, decks } = stage.world;
    const hero = this.ctx.hero;
    const stamp = this.routeStamp(hero.x, hero.y, hero.z);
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
        const closedGates = this.ctx.closedGateTiles();
        const { blocked, pits, potTiles } = stage;
        const crossing = stage.sluice.drained ? null : stage.sluice.crossingTiles;
        this.climbFlow.build(floor, hero.x, hero.y, this.foeFlowRadius(true), (c, r) => {
          const k = caveCellKey(c, r);
          return !blocked.has(k) && !pits?.has(k) && potTiles.get(k)?.broken !== false && !closedGates.has(k) && !(crossing && crossing.has(k));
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
      const closedGates = this.ctx.closedGateTiles();
      const { blocked, pits, potTiles } = stage;
      const crossing = stage.sluice.drained ? null : stage.sluice.crossingTiles;
      this.foeFlow.build(floor, hero.x, hero.y, this.foeFlowRadius(false), (c, r) => {
        const k = caveCellKey(c, r);
        return !blocked.has(k) && !pits?.has(k) && potTiles.get(k)?.broken !== false && !closedGates.has(k) && !(crossing && crossing.has(k));
      }, decks, hero.z);
    }
    return this.foeFlow.next(floor, x, y, 2, decks, z);
  }

  /** Plates, dart walls, doorway spikes and the boulder: the hero and foes both set them off, and both get hurt. */
  stepTraps(): void {
    const stage = this.ctx.stage!;
    const hero = this.ctx.hero;
    const foes: (TrapWalker & { foe: Enemy })[] = [];
    for (const e of this.ctx.enemies) {
      if (e.hp > 0 && !FOES[e.kind].flies && !e.nest && !e.isBoss) foes.push({ id: e.id, x: e.x, y: e.y, z: e.z, foe: e });
    }
    stepCaveTraps(stage.traps, this.ctx.animT, {
      hero: { id: -1, x: hero.x, y: hero.y, z: hero.z },
      foes,
      // A fatal strike ends the expedition mid-dispatch; nothing after it may touch the restored surface.
      strike: (walker, trap, kx, ky) => {
        if (this.ctx.stage === stage) this.trapStrike(walker as TrapWalker & { foe?: Enemy }, trap, kx, ky);
      },
      collapse: trap => {
        if (this.ctx.stage !== stage) return;
        // The flags drop: the floor itself lowers, so walking, routing and the baked chunks all follow.
        trap.lane.forEach((cell, i) => {
          const key = caveTileKey(cell.x, cell.y);
          const ground = stage.world.floor.get(key);
          if (ground) {
            ground.z = cell.z - trap.drops[i];
            for (const { foe } of foes) {
              if (foe.hp > 0 && caveTileKey(foe.x, foe.y) === key) foe.z = ground.z;
            }
          }
          stage.trapAvoid.delete(key);
          this.ctx.burst(cell.x + 6, cell.y + 6, cell.z, "#8a7a6a", 5);
        });
        // Whoever stood by the new edge is now inside its lip, which is solid: they would never get out.
        for (const walker of [hero, ...foes.map(({ foe }) => foe)]) {
          if (onCliffLip(stage.world.floor, walker.x, walker.y, stage.world.decks)) Object.assign(walker, clearOfLips(walker.x, walker.y));
        }
        stage.collapses++;
        if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 3.5);
      },
      cue: (event, at) => {
        if (this.ctx.stage !== stage) return;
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
}
