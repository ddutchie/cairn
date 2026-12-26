import { CAVE_TILE, caveCellKey } from "./cave";
import { CaveFlow, caveNodeAt, DECK_NODE } from "./cave-nav";
import type { HeroBody } from "./player";
import type { LittleFireSim } from "./sim";

type Spot = { x: number; y: number };
/** A tile to walk to, and the level of it. */
type Goal = Spot & { z: number; node: number };

/** Ticks the hero may go without getting on before the route goes round whatever holds it. */
const STUCK = 45;
/** Ticks a route to a goal on the move is kept, and how far the goal may drift in them. */
const KEEP = 15, DRIFT = CAVE_TILE * 2;
/** How near a goal nobody can stand on (a lever, a ward stone, a flyer) is near enough. */
const BESIDE = 18;
const EVERYWHERE = 1e6;
/** A hero who can walk to no more tiles than this is shut in behind furniture, and has to squeeze past it. */
const POCKET = 60;

/**
 * A bot's way about a cavern. One flood from the hero says everywhere they can walk to, and holds until a
 * gate opens or the ground changes; a second runs from the goal, so the whole walk there needs no further search.
 */
class CaveRoutes {
  private readonly reach = new CaveFlow();
  private readonly way = new CaveFlow();
  private reachStamp = "";
  private wayStamp = "";
  private goal: Goal | null = null;
  private builtAt = 0;
  /** The least walk left so far, and when it last got shorter. */
  private best = Infinity;
  private since = 0;
  /** Tiles the hero stuck on (a solid body grazing the way), left out from then on. */
  private readonly avoid = new Set<number>();

  private foe: { hp: number } | null = null;
  private foeHp = 0;
  private foeSince = 0;
  private squeeze = false;
  private lastRoom: number;
  /** Which chambers can be walked to, as of the last survey. */
  private readonly rooms = new Map<number, boolean>();

  constructor(private readonly sim: LittleFireSim, private readonly cave: NonNullable<LittleFireSim["cave"]>) {
    this.lastRoom = cave.index;
  }

  /** The chamber the hero is in, or last was. A group has one chamber as its fight, and a friend's may be another. */
  get room(): number {
    if (!this.sim.shared) return this.cave.index;
    const here = this.sim.heroChamber;
    if (here >= 0) this.lastRoom = here;
    else if (!this.canReach(this.lastRoom)) {
      // Down a drop and not in a chamber yet: the nearest there is a way to.
      const { x, y } = this.sim.hero, { regions } = this.cave;
      const off = (i: number) => Math.hypot(regions[i].x - x, regions[i].origin - y);
      this.lastRoom = regions.map((_, i) => i).filter(i => this.canReach(i)).sort((a, b) => off(a) - off(b))[0] ?? this.lastRoom;
    }
    return this.lastRoom;
  }

  /** Whether there is a way to a chamber's own floor as the gates stand. */
  canReach(room: number): boolean {
    this.survey();
    let can = this.rooms.get(room);
    if (can === undefined) {
      const region = this.cave.regions[room];
      this.rooms.set(room, can = !!this.nearest({ x: region.x, y: region.origin }, region.level, 200));
    }
    return can;
  }


  serves(sim: LittleFireSim): boolean { return this.sim === sim && this.cave === sim.cave; }

  /** The hero stands still on purpose (a blade is swinging past). */
  wait(): void { this.since = this.sim.animT; }

  private get stamp(): string {
    return `${this.cave.sluice.drained}|${this.cave.collapses}|${this.sim.stageGates}`;
  }

  /** Where the hero stands in a field: on their own tile, or `beside` one of it when squeezed onto a tile it leaves out. */
  private stand(field: CaveFlow): { left: number; beside?: Spot } | null {
    const { floor, decks } = this.cave.world, { x, y, z } = this.sim.hero;
    const own = field.dist.get(caveNodeAt(floor, decks, x, y, z));
    if (own !== undefined) return { left: own };
    let best: { left: number; beside: Spot } | null = null;
    for (let dy = -CAVE_TILE; dy <= CAVE_TILE; dy += CAVE_TILE) {
      for (let dx = -CAVE_TILE; dx <= CAVE_TILE; dx += CAVE_TILE) {
        const node = caveNodeAt(floor, decks, x + dx, y + dy, z), cell = this.cellOf(node);
        const left = cell && Math.abs(cell.z - z) <= 9 ? field.dist.get(node) : undefined;
        if (left === undefined || (best && left >= best.left)) continue;
        best = { left, beside: { x: (Math.floor((x + dx) / CAVE_TILE) + 0.5) * CAVE_TILE, y: (Math.floor((y + dy) / CAVE_TILE) + 0.5) * CAVE_TILE } };
      }
    }
    return best;
  }

  private cellOf(node: number) {
    const { floor, decks } = this.cave.world;
    return node >= DECK_NODE ? decks.get(node - DECK_NODE) : floor.get(node);
  }

  /** Whether a tile lets the hero through; squeezing, also one a pillar or a ward stone stands partly on. */
  private readonly open = (column: number, row: number): boolean => this.sim.stageTileOpen(column, row)
    || (this.squeeze && this.sim.canWalkTo((column + 0.5) * CAVE_TILE, (row + 0.5) * CAVE_TILE));

  private survey(): void {
    const stamp = this.stamp;
    if (stamp === this.reachStamp && this.stand(this.reach)) return;
    this.reachStamp = stamp;
    this.rooms.clear();
    const { floor, decks } = this.cave.world, { x, y, z } = this.sim.hero;
    for (this.squeeze of [false, true]) {
      this.reach.build(floor, x, y, EVERYWHERE, this.open, decks, z);
      if (this.reach.dist.size > POCKET) return;
    }
  }

  /** The tile the hero can reach nearest `to`, within `within` of it and (given `z`) on its level; null when there is none. */
  nearest(to: Spot, z?: number, within = BESIDE): Goal | null {
    this.survey();
    const { floor, decks } = this.cave.world;
    const rings = Math.ceil(within / CAVE_TILE), column = Math.floor(to.x / CAVE_TILE), row = Math.floor(to.y / CAVE_TILE);
    let best: Goal | null = null, bestD = within;
    for (let ring = 0; ring <= rings; ring++) {
      // Nothing on this ring or past it is nearer than what is found.
      if (best && (ring - 1) * CAVE_TILE > bestD) break;
      for (let dr = -ring; dr <= ring; dr++) {
        for (let dc = -ring; dc <= ring; dc += Math.abs(dr) === ring ? 1 : Math.max(1, ring * 2)) {
          const key = caveCellKey(column + dc, row + dr);
          const x = (column + dc + 0.5) * CAVE_TILE, y = (row + dr + 0.5) * CAVE_TILE;
          const d = ring ? Math.hypot(x - to.x, y - to.y) : 0;
          if (d > bestD || (best && d === bestD)) continue;
          for (const [node, cell] of [[key + DECK_NODE, decks.get(key)], [key, floor.get(key)]] as const) {
            if (!cell || (z !== undefined && Math.abs(cell.z - z) > 9) || !this.reach.dist.has(node)) continue;
            best = { x, y, z: cell.z, node };
            bestD = d;
            break;
          }
        }
      }
    }
    return best;
  }

  /** Where to head next for `to`, or null when there is no way there. */
  next(to: Spot, z?: number, within = BESIDE): Spot | null {
    const { sim } = this, { hero } = sim;
    const goal = this.nearest(to, z, within);
    if (!goal) return null;
    const stamp = this.stamp, now = sim.animT;
    const moved = this.goal ? Math.max(Math.abs(goal.x - this.goal.x), Math.abs(goal.y - this.goal.y)) : Infinity;
    if (stamp !== this.wayStamp || moved > DRIFT) {
      this.avoid.clear();
      this.lay(goal, stamp);
    } else if (goal.node !== this.goal!.node && (now - this.builtAt >= KEEP || (this.stand(this.way)?.left ?? 0) <= 3)) this.lay(goal, stamp);
    let at = this.stand(this.way);
    if (!at) {
      this.lay(goal, stamp);
      at = this.stand(this.way);
    }
    if (!at) return null;
    const { left } = at;
    // All but there: straight on, sliding round whatever stands on it.
    if (now - this.since < STUCK && Math.hypot(to.x - hero.x, to.y - hero.y) <= BESIDE + 6 && Math.abs(goal.z - hero.z) <= 9) return to;
    const point = this.ahead(at) ?? (left <= 1 ? to : goal);
    // Steps left, less how far along the present one: jittering on the spot is no progress.
    const walk = left * CAVE_TILE + Math.hypot(point.x - hero.x, point.y - hero.y) / 4;
    if (walk < this.best - 1) {
      this.best = walk;
      this.since = now;
    } else if (left > 1 && now - this.since >= STUCK) {
      this.avoid.add(caveCellKey(Math.floor(point.x / CAVE_TILE), Math.floor(point.y / CAVE_TILE)));
      this.lay(goal, stamp);
      return this.ahead(this.stand(this.way)) ?? goal;
    }
    return point;
  }

  private ahead(at: { beside?: Spot } | null): Spot | null {
    const { floor, decks } = this.cave.world, { x, y, z } = this.sim.hero;
    return at?.beside ?? this.way.next(floor, x, y, 2, decks, z);
  }

  /** Whether a fight with `foe` has gone nowhere for two seconds: something the shots hit first, or a ledge between. */
  stalemate(foe: { hp: number }): boolean {
    const now = this.sim.animT;
    if (this.foe !== foe || this.foeHp !== foe.hp) {
      this.foe = foe;
      this.foeHp = foe.hp;
      this.foeSince = now;
    }
    return now - this.foeSince >= 120;
  }

  /** Flood outward from the goal to the hero: round the traps when there is a way round, and over them when not. */
  private lay(goal: Goal, stamp: string): void {
    const { cave, sim, avoid } = this, { floor, decks } = cave.world, { hero } = sim;
    this.goal = goal;
    this.wayStamp = stamp;
    this.builtAt = this.since = sim.animT;
    this.best = Infinity;
    const from = { x: hero.x, y: hero.y, z: hero.z, slack: 10 };
    for (const clear of [
      (key: number) => !cave.trapAvoid.has(key) && !avoid.has(key),
      (key: number) => !avoid.has(key),
      () => true,
    ]) {
      this.way.build(floor, goal.x, goal.y, EVERYWHERE, (c, r) => this.open(c, r) && clear(caveCellKey(c, r)), decks, goal.z, from);
      if (this.stand(this.way)) return;
    }
  }
}

const routes = new WeakMap<HeroBody, CaveRoutes>();

/** The routes of the hero being worked on, for the cavern they are in. */
export function caveRoutes(sim: LittleFireSim): CaveRoutes {
  let own = routes.get(sim.hero);
  if (!own?.serves(sim)) routes.set(sim.hero, own = new CaveRoutes(sim, sim.cave!));
  return own;
}
