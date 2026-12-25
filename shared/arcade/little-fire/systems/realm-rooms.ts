/**
 * A World Tree realm built of rooms: a journey north through authored rooms on
 * tile ground. This runs what every such realm shares: waking a room's foes as
 * the hero walks in, the gate that opens when it is quiet, bridges, cinders,
 * the boss and the keeper. Each realm's own rule is a subclass in `realms/`.
 */
import { clamp } from "../../pixel/kinds";
import { caveTileKey } from "../cave";
import { CAVE_STEP } from "../cave-relief";
import type { CaveBossProfile } from "../cave-boss";
import { FOES, type TitanBrain } from "../foes";
import { bySize, GROUP_BOSS_HP, GROUP_FOE_HP } from "../group";
import type { FoeBreed, FoeKind } from "../models";
import type { Enemy } from "../sim";
import type { TileStage } from "../stage";
import { buildStage, type StageMark, type StagePlan } from "../stage-plan";
import {
  CAVE_BOSS_DAMAGE, CAVE_BOSS_DAMAGE_PER_DAY, CAVE_BOSS_HP, CAVE_BOSS_HP_PER_DAY, caveDayDamage, caveDayHealth,
  CAVE_FOE_DAMAGE_MULT, CAVE_FOE_HP_MULT, emberLight, EMBER_MAX, REALM_FOE_DAMAGE, REALM_FOE_DAY_CAP, REALM_FOE_HP,
} from "../tuning";
import { Messenger } from "./messenger";
import type { RealmCtx, RealmState } from "./realm";

export interface FoeSpec { kind: FoeKind; breed?: FoeBreed; hp?: number; damage?: number }

export interface RoomPlan {
  name: string;
  /** See `stage-plan.ts` for the legend. Rooms are centred on each other, so give each an odd width. */
  rows: readonly string[];
  /** Foe letters that come as a second wave, once the first is down to its last. */
  later?: string;
  /** Raw rock under foot instead of the realm's dressed stone. */
  raw?: boolean;
  /** Treads its whole ground stands above the first room's. */
  rise?: number;
  /** Most cinders its foes leave (default `ROOM_CINDERS`). */
  cinders?: number;
  /** What Ratatoskr says of the next room once this one is won, a line each. Without it he stays away. */
  gossip?: readonly string[];
}

/**
 * A realm's rooms from the way in to the keeper. Besides the stage legend:
 *
 *   @  where the hero arrives     #  the way on, shut until the room is won
 *   R  a root that leads home     +  a side door a realm opens itself
 *   K  the realm's keeper         =  a bridge over a pool, up until a realm lowers it
 *   X  the boss                   ~  a pool or a drop: feet stop, shots don't
 */
export interface RealmPlan extends Pick<StagePlan, "props" | "style" | "sunk" | "wall"> {
  rooms: readonly RoomPlan[];
  foes: Readonly<Record<string, FoeSpec>>;
  /** What the keeper says once reached, and the button that ends the visit when it isn't the way home. */
  farewell: { name: string; lines: readonly string[]; go?: string };
}

export interface RealmGate {
  char: string;
  room: number;
  x: number; y: number; z: number;
  /** Half its width along x. */
  half: number;
  tiles: number[];
  open: boolean;
  /** 0 shut, 1 fully out of the way (only then can the hero pass). */
  lift: number;
}

/** What the contextual button offers here. */
export interface RealmPrompt { label: string; can: boolean; act: () => void; hint?: string }

/** Something in a room the hero can use now, and what the button does within `reach` of it. */
export interface RealmUse { at: StageMark; reach: number; prompt: () => RealmPrompt }

export interface Cinder { x: number; y: number; z: number; t: number }

/** A room's foes leave this many cinders at most, so farming one never pays. */
export const ROOM_CINDERS = 5;
export const CINDER_EMBER = 1;
const CINDER_LIFE = 60 * 25;
const ROOT_REACH = 26, KEEPER_REACH = 44;
/** The keeper speaks for this long before the way home is offered, so a tap meant for a foe cannot end the visit. */
export const FAREWELL_HOLD = 60;

/** The rooms as one stage, with where each begins and what stands in it. */
export function buildRealm(plan: RealmPlan) {
  const wide = Math.max(...plan.rooms.flatMap(room => room.rows.map(row => row.length)));
  const rows: string[] = [], raw: boolean[] = [], rise: number[] = [];
  for (const room of [...plan.rooms].reverse()) {
    const width = Math.max(...room.rows.map(row => row.length));
    room.rows.forEach((row, r) => {
      rows.push(" ".repeat((wide - width) >> 1) + row.padEnd(width));
      raw.push(!!room.raw);
      // A gate in the wall stands as high as the floor that leads to it.
      const way = row.indexOf("#");
      rise.push((room.rise ?? 0) + (way >= 0 && !row.trim().replace(/#/g, "") ? Number(room.rows[r + 1][way]) || 0 : 0));
    });
  }
  const built = buildStage({
    ...plan, rows, sunk: { "~": 1, "=": 1, ...plan.sunk }, built: r => !raw[r], rise: r => rise[r],
  });
  let y = 0;
  const rooms = plan.rooms.map(room => {
    const y0 = y;
    y += room.rows.length * 12;
    return { plan: room, name: room.name, y0, y1: y };
  });
  const roomAt = (at: number) => rooms.findIndex(room => at < room.y1);
  const gates: RealmGate[] = [];
  for (const char of "#+=") {
    for (const at of built.marks.get(char) ?? []) {
      const room = roomAt(at.y);
      let gate = gates.find(g => g.char === char && g.room === room && Math.abs(g.x - at.x) <= 60 && Math.abs(g.y - at.y) <= 90);
      if (!gate) gates.push(gate = { char, room, x: at.x, y: at.y, z: at.z, half: 0, tiles: [], open: false, lift: 0 });
      gate.tiles.push(caveTileKey(at.x, at.y));
      const west = Math.min(gate.x - gate.half + 6, at.x), east = Math.max(gate.x + gate.half - 6, at.x);
      gate.x = (west + east) / 2;
      gate.half = (east - west) / 2 + 6;
    }
  }
  return { ...built, rooms, roomAt, gates };
}

export abstract class RoomRealm {
  readonly stage: TileStage;
  readonly marks: ReadonlyMap<string, readonly StageMark[]>;
  readonly rooms: ReturnType<typeof buildRealm>["rooms"];
  readonly gates: RealmGate[];
  /** The farthest room the hero has reached, and which are won. */
  reached = -1;
  readonly won: boolean[];
  cinders: Cinder[] = [];
  boss: Enemy | null = null;
  /** The trip is over: the keeper was reached, a root was taken home, or the lantern failed. */
  ended: "keeper" | "home" | "out" | null = null;
  /** Ticks since the keeper was reached. From then on nothing burns or hurts, and the hero stays as long as they like. */
  metFor = -1;
  /** The ember then, and each hero's health. */
  private kept = { ember: 0, hp: [] as number[] };
  readonly messenger = new Messenger();
  readonly closed = new Set<number>();
  protected readonly pits: Set<number>;
  private readonly tall: ReadonlySet<number>;
  private readonly foes = new Map<Enemy, number>();
  private readonly left: number[];
  private stamp = 0;

  constructor(protected readonly s: RealmCtx, protected readonly r: RealmState, readonly plan: RealmPlan) {
    const built = buildRealm(plan);
    this.stage = built.stage;
    this.marks = built.marks;
    this.rooms = built.rooms;
    this.gates = built.gates;
    this.tall = built.tall;
    this.pits = new Set([...built.low, ...this.at("~").map(at => caveTileKey(at.x, at.y))]);
    this.stage.pits = this.pits;
    this.won = this.rooms.map(() => false);
    this.left = this.rooms.map(room => room.plan.cinders ?? ROOM_CINDERS);
    this.shutGates();
  }

  // ── What a realm adds ──────────────────────────────────────────────────────

  /** The realm's own rule, once a tick after everything has moved. */
  protected rule(): void {}
  /** Something to do on walking into room `i`, before its foes wake. */
  protected onEnter(_i: number): void {}
  /** Whether a won room's way on may open. */
  protected gateReady(_i: number): boolean { return true; }
  /** Whether a room with no foes left is won. */
  protected settled(_i: number): boolean { return true; }
  protected onKill(_e: Enemy): void {}
  /** What the lantern holds, in the HUD's words. */
  get fuelName(): string { return "EMBER"; }
  /** The realm's own button here, when it isn't the way home. */
  /** What can be used, near or far, first come first. The button and the marks on things both read this. */
  uses(): RealmUse[] { return []; }
  protected offer(): RealmPrompt | null { return this.useInReach?.prompt() ?? null; }
  /** Ember lost this tick. Negative is gained. */
  abstract get drain(): number;
  /** The lantern's reach, from what its ember gives. */
  sight(light: number): number { return light; }
  /** How far the lantern shows right now. */
  protected get shine(): number { return this.sight(emberLight(this.r.ember)); }
  /** Somewhere warm: the HUD says so. */
  get warm(): boolean { return false; }

  // ── Asking ─────────────────────────────────────────────────────────────────

  at(char: string): readonly StageMark[] { return this.marks.get(char) ?? []; }
  roomAt(y: number): number {
    const i = this.rooms.findIndex(room => y < room.y1);
    return i < 0 ? this.rooms.length - 1 : i;
  }
  get here(): number { return this.roomAt(this.s.hero.y); }
  get done(): boolean { return this.won[this.rooms.length - 1]; }
  get gateStamp(): string { return `realm${this.stamp}`; }

  near(at: { x: number; y: number }, reach: number): boolean {
    return Math.hypot(at.x - this.s.hero.x, at.y - this.s.hero.y) <= reach;
  }

  /** Whether any hero on their feet passes `test`. */
  protected any(test: () => boolean): boolean {
    if (!this.s.shared) return test();
    let found = false;
    this.s.eachStanding(() => { found ||= test(); });
    return found;
  }

  /** Whether a hero on their feet is within reach of a spot. */
  protected anyNear(at: { x: number; y: number }, reach: number): boolean {
    return this.any(() => this.near(at, reach));
  }

  /** The closest `char` within reach of the hero. */
  nearest(char: string, reach: number): StageMark | null {
    let best: StageMark | null = null;
    for (const at of this.at(char)) {
      const d = Math.hypot(at.x - this.s.hero.x, at.y - this.s.hero.y);
      if (d <= reach) { best = at; reach = d; }
    }
    return best;
  }

  /** Foes of room `i` still standing. */
  standing(i: number): number {
    let n = 0;
    for (const [e, room] of this.foes) if (room === i && e.hp > 0) n++;
    return n;
  }

  get met(): boolean { return this.metFor >= 0; }

  /** At the root that leads home, with nothing left to fight. */
  private get atRoot(): boolean { return !!this.nearest("R", ROOT_REACH) && !this.standing(this.here); }

  /** The thing the button is for, if it is for a thing. */
  get useInReach(): RealmUse | null {
    if (this.met || this.atRoot) return null;
    return this.uses().find(use => this.near(use.at, use.reach)) ?? null;
  }

  get prompt(): RealmPrompt | null {
    if (this.met) {
      if (this.metFor < FAREWELL_HOLD) return null;
      const home = `GO HOME · ${Math.floor(Math.max(0, this.r.ember))} FIRE`;
      return { label: this.plan.farewell.go ?? home, can: true, act: () => this.goHome("keeper", () => this.met) };
    }
    if (!this.atRoot) return this.offer();
    return { label: `GO HOME · ${Math.floor(Math.max(0, this.r.ember))} FIRE`, can: true, act: () => this.goHome("home", () => this.atRoot) };
  }

  /** End the visit, once the group agrees. */
  private goHome(how: "keeper" | "home", holds: () => boolean): void {
    this.s.together({ what: "GO HOME", cost: `${Math.floor(Math.max(0, this.r.ember))} FIRE GOES HOME` }, holds, () => {
      this.r.leader = this.s.me.id;
      this.ended = how;
      return true;
    });
  }

  // ── Doing ──────────────────────────────────────────────────────────────────

  pop(text: string, at: { x: number; y: number; z: number }, color = "#ffd58c", life = 50): void {
    this.s.pops.push({ text, color, x: at.x, y: at.y, z: at.z + 28, life });
  }

  /** Take ember, never the last of it: a price is not a way to die. */
  protected spend(cost: number): boolean {
    if (this.r.ember <= cost + 0.5) return false;
    this.r.ember -= cost;
    return true;
  }

  /** Rest by a fire: a share of their full health back for every hero on their feet. */
  protected mend(share: number): void {
    this.s.eachStanding(() => {
      const h = this.s.hero, was = h.hp;
      h.hp = Math.min(h.maxHp, Math.round(h.hp + h.maxHp * share));
      if (h.hp > was) this.s.pops.push({ text: `+${h.hp - was}`, color: "#9dfb63", x: h.x, y: h.y, z: h.z + 20, life: 50 });
    });
  }

  /** A button that costs ember. */
  protected price(name: string, cost: number, act: () => void, hint?: string): RealmPrompt {
    const can = this.r.ember > cost + 0.5;
    return { label: can ? `${name} · -${cost}` : "NOT ENOUGH EMBER", can, hint, act: () => { if (this.spend(cost)) act(); } };
  }

  /** The tiles changed: routes must be found again. */
  protected reroute(): void {
    this.stamp++;
    this.s.resetRoutes();
  }

  private shutGates(): void {
    this.closed.clear();
    for (const key of this.tall) this.closed.add(key);
    for (const gate of this.gates) {
      for (const key of gate.tiles) {
        if (gate.char === "=") {
          if (gate.lift < 1) this.pits.add(key);
          else this.pits.delete(key);
        } else if (gate.lift < 1) this.closed.add(key);
      }
    }
    this.reroute();
  }

  gateOf(room: number, char = "#"): RealmGate | undefined {
    return this.gates.find(g => g.room === room && g.char === char);
  }

  openGate(gate: RealmGate | undefined): void {
    if (!gate || gate.open) return;
    gate.open = true;
    this.s.soundAt("world-gate", gate);
  }

  private stepGates(): void {
    for (const gate of this.gates) {
      if (!gate.open || gate.lift >= 1) continue;
      gate.lift = Math.min(1, gate.lift + 0.032);
      if (gate.lift < 1) continue;
      this.s.soundAt("impact-stone", gate);
      if (gate.char === "=") {
        for (const key of gate.tiles) this.stage.world.floor.get(key)!.z += CAVE_STEP;
        // The ground's shape changed: it is baked again.
        this.stage.collapses++;
      }
      this.shutGates();
    }
  }

  spawn(char: string, at: StageMark, room: number, dormant = 0): Enemy {
    const spec = this.plan.foes[char];
    const e = this.s.spawnWaveEnemy(spec.kind);
    e.maxHp = e.hp = Math.round(e.maxHp * bySize(GROUP_FOE_HP, this.s.players.length) * REALM_FOE_HP * CAVE_FOE_HP_MULT * caveDayHealth(this.s.day) * (spec.hp ?? 1));
    e.damage = Math.round(e.damage * REALM_FOE_DAMAGE * CAVE_FOE_DAMAGE_MULT * caveDayDamage(Math.min(REALM_FOE_DAY_CAP, this.s.day)) * (spec.damage ?? 1));
    Object.assign(e, { x: at.x, y: at.y, z: at.z + (FOES[e.kind].flies ?? 0), yaw: Math.PI });
    e.breed = spec.breed;
    if (dormant > 0) e.dormant = dormant;
    this.foes.set(e, room);
    return e;
  }

  protected spawnBoss(profile: CaveBossProfile, share = 1): Enemy {
    const at = this.at("X")[0], days = clamp(this.s.day - 1, 0, REALM_FOE_DAY_CAP);
    const boss = this.s.spawnBoss();
    const hp = Math.round((CAVE_BOSS_HP + days * CAVE_BOSS_HP_PER_DAY) * share * bySize(GROUP_BOSS_HP, this.s.players.length));
    Object.assign(boss, {
      ...at, hp, maxHp: hp, damage: Math.round(REALM_FOE_DAMAGE * CAVE_BOSS_DAMAGE * (1 + days * CAVE_BOSS_DAMAGE_PER_DAY)),
      caveBoss: profile, speed: profile.speed, accent: profile.color, yaw: Math.PI,
    });
    (boss.brain as TitanBrain).chargeCd = 99999;
    this.foes.set(boss, this.roomAt(at.y));
    this.s.banner(profile.name.toUpperCase(), profile.color);
    return this.boss = boss;
  }

  /** Whatever still stands gives up: it falls to nobody, and leaves nothing. */
  protected forget(): void { this.foes.clear(); }
  /** Left behind for good: it still stands, but its room no longer waits for it. */
  protected leaveBehind(e: Enemy): void { this.foes.delete(e); }

  /** Wake the foes of room `i`: the near ones stir at once, the rest in turn. */
  private wake(i: number, later: boolean): void {
    const { y0, y1, plan } = this.rooms[i];
    const held = plan.later ?? "";
    let n = 0;
    for (const char of Object.keys(this.plan.foes)) {
      if (held.includes(char) !== later) continue;
      for (const at of this.at(char)) {
        if (at.y < y0 || at.y >= y1) continue;
        const e = this.spawn(char, at, i, later ? 1 : 30 + n++ * 70);
        if (later) {
          e.aggroTimer = 200;
          this.s.burst(at.x, at.y, at.z + 8, e.accent, 10);
        }
      }
    }
  }

  private stepRooms(): void {
    const i = this.reached + 1, h = this.s.hero;
    if (i < this.rooms.length && this.any(() => this.s.hero.y > this.rooms[i].y0 + (i ? 18 : -99))) {
      this.reached = i;
      this.onEnter(i);
      this.wake(i, false);
      if (i) this.s.banner(this.rooms[i].name, this.accent);
      this.waves[i] = this.rooms[i].plan.later ? 1 : 0;
    }
    for (let room = 0; room <= this.reached; room++) {
      if (this.won[room]) {
        const gate = this.gateOf(room);
        if (gate && !gate.open && this.gateReady(room)) this.openGate(gate);
        continue;
      }
      const left = this.standing(room);
      if (this.waves[room] && left <= 1) {
        this.waves[room] = 0;
        this.wake(room, true);
        this.s.soundAt("foe-melee-tell", h);
      } else if (!left && !this.waves[room] && this.settled(room)) this.won[room] = true;
    }
  }
  private readonly waves: number[] = [];
  get accent(): string { return "#ffd58c"; }

  private stepKills(): void {
    for (const [e, room] of this.foes) {
      if (e.hp > 0) continue;
      this.foes.delete(e);
      if (e === this.boss) this.s.events.push("sting-victory");
      this.onKill(e);
      for (let n = e === this.boss ? 4 : 1; n > 0 && this.left[room] > 0; n--) {
        this.left[room]--;
        const a = n * 1.7 + e.id;
        const x = e.x + Math.cos(a) * (n > 1 ? 12 : 0), y = e.y + Math.sin(a) * (n > 1 ? 12 : 0);
        this.cinders.push({ x, y, z: this.s.surfaceZ(x, y), t: 0 });
      }
    }
  }

  private stepCinders(): void {
    this.cinders = this.cinders.filter(c => {
      let lies = true;
      this.s.asNearest(c.x, c.y, () => { lies = this.drift(c); });
      return lies;
    });
  }

  /** A cinder's tick, by the hero nearest it. False once it is gone. */
  private drift(c: Cinder): boolean {
    const h = this.s.hero;
    const dx = h.x - c.x, dy = h.y - c.y, d = Math.hypot(dx, dy) || 1;
    // They drift to the lantern, over gaps too, so one never lies out of reach.
    if (++c.t > 20 && d < 90) {
      c.x += (dx / d) * Math.min(d, 2.6);
      c.y += (dy / d) * Math.min(d, 2.6);
      c.z += (h.z - c.z) * 0.1;
    }
    if (d > 12) return c.t < CINDER_LIFE;
    this.gain(CINDER_EMBER);
    this.s.soundAt("fire-sputter", h);
    this.pop(`+${CINDER_EMBER} ${this.fuelName}`, h, "#ffb35c", 34);
    return false;
  }

  /** The ground went from under the hero: set them on the nearest that didn't (and that suits). */
  protected toSafeGround(suits?: (x: number, y: number) => boolean): void {
    const h = this.s.hero;
    if (this.s.canWalkTo(h.x, h.y, false)) return;
    for (let r = 8; r <= 90; r += 8) for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2, x = h.x + Math.cos(a) * r, y = h.y + Math.sin(a) * r;
      if (!this.s.canWalkTo(x, y, false) || suits && !suits(x, y)) continue;
      Object.assign(h, { x, y, z: this.s.surfaceZ(x, y) });
      return;
    }
  }

  protected gain(ember: number): void {
    this.r.ember = Math.min(EMBER_MAX, this.r.ember + ember);
    this.r.emberMax = Math.max(this.r.emberMax, this.r.ember);
  }

  step(): void {
    this.stepGates();
    this.stepKills();
    this.stepRooms();
    this.stepCinders();
    this.s.asNearest(this.messenger.x, this.messenger.y, () => this.messenger.step(this, this.s.hero));
    if (this.s.allDown) return;
    this.rule();
    const keeper = this.at("K")[0];
    if (this.met) {
      this.metFor++;
      this.r.ember = this.kept.ember;
      for (const { body, id, fallen } of this.s.players) if (!fallen) body.hp = Math.max(body.hp, this.kept.hp[id]);
    } else if (this.done && keeper && !this.ended && this.anyNear(keeper, KEEPER_REACH)) {
      this.metFor = 0;
      this.kept = { ember: this.r.ember, hp: this.s.players.map(({ body }) => body.hp) };
      this.s.clearMovementInput();
    }
  }
}
