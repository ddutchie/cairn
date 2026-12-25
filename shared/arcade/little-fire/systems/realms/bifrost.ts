/**
 * The Bifröst, keeping it lit (Act II, day 4): a bridge of light that is only
 * as bright as what burns on it.
 *
 * Seven stretches over the void: spans of light between stone piers. Rune posts
 * hold the ember while the hero stands by one, stay lit for the run, and
 * shelter from the gusts. Snuffers, fires that were fed until nothing was left,
 * go for the lantern or for a lit post. The Great Snuffer drinks the last
 * platform down to its middle: light both its posts at once and it burns open.
 */
import { caveTileKey } from "../../cave";
import type { CaveBossProfile } from "../../cave-boss";
import type { BatBrain } from "../../foes";
import type { Enemy } from "../../sim";
import type { StageMark } from "../../stage-plan";
import { EMBER_DRAIN } from "../../tuning";
import type { RealmCtx, RealmState } from "../realm";
import { type RealmPlan, type RealmUse, RoomRealm } from "../realm-rooms";

/** Rune posts along the bridge: the run remembers which are lit. */
export const POST_COUNT = 5;
/** Lighting a rune post costs this much of the ember. */
export const POST_COST = 2;
const POST_REACH = 30;
/** The warm ring of a lit post. */
export const POST_WARMTH = 44;
/** A missed step: the light catches the hero at the last pier, for this much ember. */
export const CATCH_COST = 4;
/** Void gusts: the warning, the fuel one tears off, and the gap between them. */
export const VOID_GUST_WARN = 120, VOID_GUST_COST = 3;
const VOID_GUST_GAP = 480;
/** The exposed lane: reach its far end within this for the ember. */
export const WIND_RUN_TICKS = 170, WIND_PRIZE = 3;
/** Snuffers: how close they latch, what they drink there, and how long one needs to put out a post. */
const SNUFFER_LATCH = 12, SNUFFER_SPEED = 1.05;
export const SNUFFER_DRAIN = 1 / 45, DOUSE_TICKS = 260;
/** The Great Snuffer: how long one of its posts burns, and how long it lies open to blows. */
export const DRINK_TICKS = 840, OPEN_TICKS = 270, RIM_WARN = 100;
/** Within this of the hero, the Great Snuffer drinks the lantern too. */
const DRINK_REACH = 56, LEASH = 84;
const CLOSED_GUARD = 0.3, OPEN_GUARD = 1.3, DIM = 0.62;
/** Sliding shards over the broken span: half their width and depth, how far they swing, and how fast. */
export const SHARD_HALF = 30, SHARD_DEEP = 18;
const SHARD_SWING = 34, SHARD_TURN = 0.0165;

export const BIFROST: RealmPlan = {
  farewell: { name: "HEIMDALL", lines: ["I SAW YOUR EMBER FROM AFAR.", "IT STILL BURNS. YOU MAY PASS."] },
  style: { floor: [92, 86, 122], wall: [44, 38, 74], trim: [214, 186, 112], prop: "stone", open: true },
  foes: {
    n: { kind: "bat", breed: "snuffer" },
    i: { kind: "imp", breed: "burnt" },
    h: { kind: "brute", breed: "burnt", hp: 0.75, damage: 0.8 },
    p: { kind: "spitter", breed: "burnt", damage: 0.8 },
  },
  props: { L: {}, U: {}, S: { tall: true }, K: { foot: [2, 1] } },
  rooms: [
    { name: "THE FIRST SPAN", raw: true, cinders: 1,
      gossip: ["THE PALE ONES DRINK FIRE.", "HIT THEM AND THEY LET GO."],
      rows: [
      "          ###          ",
      "         sssss         ",
      "         sssss         ",
      "         sssss         ",
      "          sssss        ",
      "           sssss       ",
      "           ss ss       ",
      "           sssss       ",
      "          sssss        ",
      "         .......       ",
      "        .........      ",
      "        .L..i....      ",
      "        .........      ",
      "         .......       ",
      "         sssss         ",
      "         ssnss         ",
      "         sssss         ",
      "        .......        ",
      "        ...@...        ",
      "        ...R...        ",
      "         .....         ",
    ] },
    { name: "THE WATCH PIER", raw: true, cinders: 4, later: "p", rise: 1,
      gossip: ["THE WINDY SIDE PAYS THE QUICK.", "THE OTHER SIDE IS FOR THE WISE."],
      rows: [
      "             ###             ",
      "         ...........         ",
      "       ...............       ",
      "      .S..p.......p..S.      ",
      "      .................      ",
      "     ...i...i...i...i...     ",
      "     ...................     ",
      "     ...L.......n.......     ",
      "     ...................     ",
      "      .....n.....h.....      ",
      "      .S.............S.      ",
      "       ...............       ",
      "         ...........         ",
      "            sssss            ",
      "            sssss            ",
      "            sssss            ",
    ] },
    { name: "THE WIND FORK", raw: true, cinders: 2, rise: 2,
      gossip: ["THEY PUT OUT POSTS AS WELL.", "SOMEONE SHOULD STOP THAT."],
      rows: [
      "              ###              ",
      "            .......            ",
      "            sssssss            ",
      "         sssss   sssss         ",
      "        ssss       sssss       ",
      "       sss          .....      ",
      "      sss          .......     ",
      "      sss          .i...L.     ",
      "      sss          .......     ",
      "      sss          ...i...     ",
      "      sss           .....      ",
      "       sss          sssss      ",
      "        ssss       sssss       ",
      "         sssss   sssss         ",
      "            ssnssss            ",
      "            .......            ",
      "             .....             ",
    ] },
    { name: "THE COLD PIER", raw: true, cinders: 4, later: "i", rise: 3,
      gossip: ["THE BRIDGE AHEAD IS IN PIECES.", "RIDE THEM. I ALWAYS DO."],
      rows: [
      "             ###             ",
      "         .S.......S.         ",
      "       ...............       ",
      "      ....h.......h....      ",
      "     ...................     ",
      "     ..i......n......i..     ",
      "     ...................     ",
      "     .......n...n.......     ",
      "     ..............L....     ",
      "      ....p.............     ",
      "      .................      ",
      "       ......i........       ",
      "         ...........         ",
      "            sssss            ",
      "            s  ss            ",
      "            sssss            ",
    ] },
    { name: "THE BROKEN SPAN", raw: true, cinders: 2, rise: 2,
      gossip: ["IT DRINKS THE LAST LIGHT.", "IT HATES TWO POSTS AT ONCE."],
      rows: [
      "              ###              ",
      "          ...........          ",
      "         .............         ",
      "         ..L...p......         ",
      "         .............         ",
      "          mmmmmmmmmmm          ",
      "          mmmmmmmmmmm          ",
      "          mmmmmmmmmmm          ",
      "          mmmmmmmmmmm          ",
      "          mmmmmmmmmmm          ",
      "          mmmmmmmmmmm          ",
      "          mmmmmmmmmmm          ",
      "          mmmmmmmmmmm          ",
      "          mmmmmmmmmmm          ",
      "         .............         ",
      "         ..n..i...n...         ",
      "          ...........          ",
      "             sssss             ",
    ] },
    { name: "THE LAST LIGHT", raw: true, rise: 1,
      gossip: ["HEIMDALL HEARD YOU COMING.", "HE HEARS GRASS GROW."],
      rows: [
      "              ###              ",
      "        rrrrrr...rrrrrr        ",
      "      rrrrrr.......rrrrrr      ",
      "     rrrr.............rrrr     ",
      "    rrrr..i....h....i..rrrr    ",
      "    rrr........X........rrr    ",
      "    rrr.................rrr    ",
      "    rrr..U...........U..rrr    ",
      "    rrr.................rrr    ",
      "    rrrr...............rrrr    ",
      "     rrrr.............rrrr     ",
      "      rrrrrr.......rrrrrr      ",
      "        rrrrrr...rrrrrr        ",
      "             sssss             ",
      "             sssss             ",
    ] },
    { name: "HEIMDALL'S GATE", raw: true, rise: 1, rows: [
      "      ...........      ",
      "     .............     ",
      "     ......K......     ",
      "     .............     ",
      "      ...........      ",
      "        .......        ",
      "         sssss         ",
      "         sssss         ",
      "         sssss         ",
      "         sssss         ",
      "         sssss         ",
      "         sssss         ",
      "         sssss         ",
      "         sssss         ",
      "         sssss         ",
    ] },
  ],
};

export const GREAT_SNUFFER: CaveBossProfile = {
  index: 0, variant: 0, name: "The Great Snuffer", color: "#c8e6ff", move: "mark", look: "snuffer", reach: 120, recovery: 60, speed: 0.8, windup: 62,
};

interface Snuffer { latched: boolean; cool: number; phase: number; post: number }
export interface Shard { x: number; y: number; phase: number }

export class Bifrost extends RoomRealm {
  /** The rune posts south to north, as the run keeps them. */
  readonly posts: readonly StageMark[];
  /** Ticks a snuffer has sat on each post. */
  readonly doused: number[];
  /** Ticks each of the Great Snuffer's posts still burns. */
  readonly pyres: number[];
  /** Ticks it still lies burned open, and until the rim goes out. */
  open = 0;
  rimIn = RIM_WARN * 2;
  rimOut = false;
  gustIn = VOID_GUST_GAP;
  /** Ticks left on the exposed lane. Undefined before it is tried, 0 after. */
  windRun?: number;
  readonly shards: Shard[];
  private readonly snuffers = new WeakMap<Enemy, Snuffer>();
  /** The last firm ground under each hero, by player. */
  private readonly safe: StageMark[] = [];
  private readonly broken: { x: number; y0: number; y1: number };

  constructor(s: RealmCtx, r: RealmState, readonly lit: boolean[]) {
    super(s, r, BIFROST);
    this.posts = [...this.at("L")].sort((a, b) => a.y - b.y);
    this.doused = this.posts.map(() => 0);
    this.pyres = this.at("U").map(() => 0);
    const lane = this.at("m"), ys = lane.map(at => at.y);
    this.broken = { x: lane.reduce((sum, at) => sum + at.x, 0) / lane.length, y0: Math.min(...ys) - 6, y1: Math.max(...ys) + 6 };
    this.shards = [0, 1, 2].map(i => ({ x: this.broken.x, y: this.broken.y0 + SHARD_DEEP * (1 + 2 * i), phase: i * 2.1 }));
    // Nothing holds the shards up: what is under them is the void.
    this.stage.bare = new Set(lane.map(at => caveTileKey(at.x, at.y)));
    this.moor();
  }

  override get accent(): string { return "#c8b4ff"; }
  override get drain(): number {
    return (this.warm ? 0 : EMBER_DRAIN) + (this.drinking && this.anyNear(this.boss!, DRINK_REACH) ? SNUFFER_DRAIN / 2 : 0);
  }
  override get warm(): boolean { return this.sheltered; }

  private readonly byFire = (): boolean =>
    this.posts.some((at, i) => this.lit[i] && this.near(at, POST_WARMTH)) || this.at("U").some((at, i) => this.pyres[i] > 0 && this.near(at, POST_WARMTH));

  /** Someone stands beside a post that burns: it keeps the one ember they all carry. */
  get sheltered(): boolean {
    return this.any(this.byFire);
  }

  // ── Light ──────────────────────────────────────────────────────────────────

  /** The Great Snuffer is up and has the lantern's light in its mouth. */
  get drinking(): boolean { return !!this.boss && this.boss.hp > 0 && this.open <= 0; }

  override sight(light: number): number { return light * (this.drinking ? DIM : 1); }

  /** How brightly the bridge shows at a spot: 0 dark, 1 full. */
  glow(x: number, y: number): number {
    const by = (at: { x: number; y: number }, reach: number) => Math.min(1, Math.max(0, 1.6 - (Math.hypot(x - at.x, y - at.y) / reach) * 1.2));
    let k = 0;
    for (const { body } of this.s.players) k = Math.max(k, by(body, Math.max(30, this.shine)));
    this.posts.forEach((at, i) => { if (this.lit[i]) k = Math.max(k, by(at, 105)); });
    this.at("U").forEach((at, i) => { if (this.pyres[i] > 0) k = Math.max(k, by(at, 80)); });
    return Math.max(k, by(this.at("K")[0], 130), by(this.at("@")[0], 60));
  }

  private lightPost(i: number): void {
    const at = this.posts[i];
    this.lit[i] = true;
    this.doused[i] = 0;
    this.kindled(at);
    this.s.addScore(60);
    this.pop(`RUNE POST LIT · -${POST_COST}`, at, "#ffd58c", 60);
  }

  private kindled(at: StageMark): void {
    this.s.burst(at.x, at.y, at.z + 22, "#ffd58c", 18);
    this.s.soundAt("rune-light", at);
  }

  // ── Snuffers ───────────────────────────────────────────────────────────────

  override spawn(...args: Parameters<RoomRealm["spawn"]>): Enemy {
    const e = super.spawn(...args);
    if (e.breed !== "snuffer") return e;
    // The realm moves it: it wants the fire, not the hero, and never draws blood.
    const post = e.id % 2 ? this.posts.findIndex(at => this.roomAt(at.y) === args[2]) : -1;
    this.snuffers.set(e, { latched: false, cool: 0, phase: e.id * 1.7, post });
    Object.assign(e, { lost: true, damage: 0, speed: SNUFFER_SPEED });
    // Low enough for a blade.
    (e.brain as BatBrain).altitude = 8;
    return e;
  }

  latched(e: Enemy): boolean { return !!this.snuffers.get(e)?.latched; }

  private stepSnuffers(): void {
    const lanternOf = (h: { x: number; y: number; z: number; yaw: number }) => ({ x: h.x + Math.cos(h.yaw) * 6, y: h.y - Math.sin(h.yaw) * 6, z: h.z + 10 });
    let lantern = lanternOf(this.s.hero);
    const on = this.posts.map(() => false);
    for (const e of this.s.enemies) {
      const b = this.snuffers.get(e);
      if (!b || e.hp <= 0 || e.dormant) continue;
      b.phase += 0.08;
      if (b.cool > 0) b.cool--;
      // A blow knocks it off for a moment. A rope arrow holds it where it is.
      if (e.hitFlash > 0 && b.latched || e.pinned) {
        b.latched = false;
        b.cool = 45;
      }
      if (e.pinned) continue;
      const post = b.post >= 0 && this.lit[b.post] ? this.posts[b.post] : null;
      if (this.s.shared) this.s.asNearest(e.x, e.y, () => { lantern = lanternOf(this.s.hero); });
      const goal = post ? { x: post.x, y: post.y, z: post.z + 28 } : lantern;
      const dx = goal.x - e.x, dy = goal.y - e.y, d = Math.hypot(dx, dy) || 1;
      if (b.latched || d <= SNUFFER_LATCH && !b.cool) {
        if (!b.latched) {
          b.latched = true;
          this.s.soundAt("fire-sputter", e);
          this.pop(post ? "IT DRINKS THE POST" : "A SNUFFER LATCHED ON", e, "#c8e6ff", 45);
        }
        Object.assign(e, { x: goal.x + Math.cos(b.phase) * 7, y: goal.y + Math.sin(b.phase) * 7, z: goal.z + 2 + Math.sin(b.phase * 1.7) * 2 });
        if (post) on[b.post] = true;
        else this.r.ember -= SNUFFER_DRAIN;
        continue;
      }
      const pace = e.speed * (e.chilled ? 0.55 : 1) * (b.cool ? -0.6 : 1);
      e.x += (dx / d) * pace;
      e.y += (dy / d) * pace;
      e.z += (goal.z + Math.sin(b.phase) * 4 - e.z) * 0.05;
      e.yaw = Math.atan2(dx, dy);
    }
    on.forEach((drinking, i) => {
      this.doused[i] = drinking ? this.doused[i] + 1 : Math.max(0, this.doused[i] - 2);
      if (this.doused[i] < DOUSE_TICKS || !this.lit[i]) return;
      this.lit[i] = false;
      this.doused[i] = 0;
      this.s.soundAt("fire-sputter", this.posts[i]);
      this.s.burst(this.posts[i].x, this.posts[i].y, this.posts[i].z + 28, "#c8e6ff", 14);
      this.s.banner("A POST WENT DARK", "#c8e6ff");
    });
  }

  // ── The void ───────────────────────────────────────────────────────────────

  private stepWind(): void {
    const h = this.s.hero, fork = this.rooms[2];
    if (!this.any(() => this.here === 2)) return;
    const lane = this.any(() => this.here === 2 && this.s.hero.x < this.gateOf(2)!.x - 54);
    if (this.windRun === undefined && lane) {
      this.windRun = WIND_RUN_TICKS;
      this.s.soundAt("amb-wind-gust", h);
      this.s.banner("OUTRUN THE WIND", "#ffe0a8");
    }
    if (this.windRun) {
      if (this.any(() => this.s.hero.y > fork.y1 - 62)) {
        this.windRun = 0;
        this.gain(WIND_PRIZE);
        this.s.events.push("boon");
        this.pop(`OUTRAN THE WIND · +${WIND_PRIZE}`, h, "#ffe0a8", 70);
      } else if (--this.windRun === 0) this.blow();
      return;
    }
    if (--this.gustIn === VOID_GUST_WARN) this.s.soundAt("amb-wind-gust", h);
    if (this.gustIn > 0) return;
    this.gustIn = VOID_GUST_GAP;
    if (this.sheltered) this.pop("THE POST SHELTERED YOU", h, "#c8b4ff");
    else this.blow();
  }

  private blow(): void {
    this.r.ember -= VOID_GUST_COST;
    this.s.events.push("storm-gust");
    if (!this.s.calm) this.s.shake = Math.max(this.s.shake, 3);
    this.pop(`THE WIND · -${VOID_GUST_COST} EMBER`, this.s.hero, "#ff9e44");
  }

  /** Only the tiles under a shard can be stood on. */
  private moor(): boolean {
    let changed = false;
    for (const at of this.at("m")) {
      const shard = this.shards[Math.min(2, Math.floor((at.y - this.broken.y0) / (2 * SHARD_DEEP)))];
      const key = caveTileKey(at.x, at.y), open = Math.abs(at.x - shard.x) < SHARD_HALF;
      if (open === !this.pits.has(key)) continue;
      changed = true;
      if (open) this.pits.delete(key);
      else this.pits.add(key);
    }
    if (changed) this.reroute();
    return changed;
  }

  shardUnder(x: number, y: number): Shard | undefined {
    return this.shards.find(at => Math.abs(y - at.y) <= SHARD_DEEP && Math.abs(x - at.x) <= SHARD_HALF + 6);
  }

  private stepShards(): void {
    if (!this.any(() => Math.abs(this.here - 4) <= 1)) return;
    const riders = this.s.players.map(({ body }) => {
      const under = this.shardUnder(body.x, body.y);
      return { body, under, was: under?.x ?? 0 };
    });
    for (const at of this.shards) at.x = this.broken.x + SHARD_SWING * Math.sin(this.r.t * SHARD_TURN + at.phase);
    for (const { body, under, was } of riders) if (under) body.x += under.x - was;
    this.moor();
  }

  /** The bridge went from under the hero: the light catches them at the last pier. */
  private readonly catchFall = (): void => {
    const h = this.s.hero, { id } = this.s.me;
    const key = caveTileKey(h.x, h.y);
    if (this.stage.world.floor.has(key) && !(this.looseKeys.has(key) && this.pits.has(key))) {
      // Piers are safe to come back to. Spans, shards and the rim are not.
      if (!this.loose(h.x, h.y)) this.safe[id] = { x: h.x, y: h.y, z: h.z };
      return;
    }
    // A shard's edge is judged by the shard, not by its tiles.
    const shard = this.shardUnder(h.x, h.y);
    if (shard) {
      h.x += Math.sign(shard.x - h.x) * Math.min(3, Math.abs(shard.x - h.x));
      return;
    }
    if (h.dashTimer > 0) return;
    this.r.ember -= CATCH_COST;
    this.s.burst(h.x, h.y, h.z + 6, "#c8b4ff", 14);
    this.s.events.push("hero-hurt");
    Object.assign(h, this.safe[id] ?? this.at("@")[0], { vx: 0, vy: 0, dashTimer: 0 });
    this.toSafeGround();
    this.s.banner(`THE LIGHT CAUGHT YOU · -${CATCH_COST} EMBER`, this.accent);
  };

  private readonly looseKeys = new Set(["m", "r", "s"].flatMap(char => this.at(char)).map(at => caveTileKey(at.x, at.y)));
  loose(x: number, y: number): boolean { return this.looseKeys.has(caveTileKey(x, y)); }

  // ── The Great Snuffer ──────────────────────────────────────────────────────

  protected override onEnter(room: number): void {
    if (room === 5) this.spawnBoss(GREAT_SNUFFER, 1.15);
  }

  protected override onKill(e: Enemy): void {
    if (e !== this.boss) return;
    this.pyres.fill(1e9);
    this.setRim(false);
  }

  private setRim(out: boolean): void {
    if (this.rimOut === out) return;
    this.rimOut = out;
    const rim = this.at("r").map(at => caveTileKey(at.x, at.y));
    for (const key of rim) {
      if (out) this.pits.add(key);
      else this.pits.delete(key);
    }
    this.stage.bare = new Set([...this.at("m").map(at => caveTileKey(at.x, at.y)), ...out ? rim : []]);
    this.stage.collapses++;
    this.reroute();
  }

  private stepGreatSnuffer(): void {
    const e = this.boss;
    if (!e || e.hp <= 0) return;
    // It never leaves its platform.
    const [home] = this.at("X"), dx = e.x - home.x, dy = e.y - home.y, d = Math.hypot(dx, dy);
    if (d > LEASH) Object.assign(e, { x: home.x + (dx / d) * LEASH, y: home.y + (dy / d) * LEASH });
    if (this.open > 0) {
      e.caveAttack = undefined;
      if (--this.open === 0) {
        this.pyres.fill(0);
        for (const at of this.at("U")) this.s.burst(at.x, at.y, at.z + 28, "#c8e6ff", 12);
        this.s.banner("IT DRANK THEM DARK AGAIN", "#c8e6ff");
      }
    } else {
      // It drinks its posts down, faster the closer it stands.
      this.at("U").forEach((at, i) => {
        if (this.pyres[i] > 0) this.pyres[i] = Math.max(0, this.pyres[i] - (Math.hypot(e.x - at.x, e.y - at.y) < 50 ? 3 : 1));
      });
    }
    e.guard = this.open > 0 ? OPEN_GUARD : CLOSED_GUARD;
    if (this.pyres.some(t => t > 0)) {
      this.rimIn = RIM_WARN;
      this.setRim(false);
    } else if (this.rimIn > 0 && --this.rimIn === 0) {
      this.setRim(true);
      this.s.events.push("storm-gust");
    }
  }

  private feedPyre(i: number): void {
    this.pyres[i] = DRINK_TICKS;
    this.kindled(this.at("U")[i]);
    if (!this.pyres.every(t => t > 0) || !this.boss) return;
    this.open = OPEN_TICKS;
    this.s.events.push("sting-victory");
    this.s.burst(this.boss.x, this.boss.y, this.boss.z + 24, "#ffd58c", 30);
    this.s.banner("IT BURNS OPEN · STRIKE NOW", "#ffd58c");
  }

  // ── The round ──────────────────────────────────────────────────────────────

  override uses(): RealmUse[] {
    const out: RealmUse[] = [];
    if (this.drinking) this.at("U").forEach((at, i) => {
      if (!this.pyres[i]) out.push({ at, reach: POST_REACH, prompt: () => this.price("RELIGHT IT", POST_COST, () => this.feedPyre(i)) });
    });
    this.posts.forEach((at, i) => {
      if (!this.lit[i]) out.push({ at, reach: POST_REACH, prompt: () => this.price("LIGHT THE POST", POST_COST, () => this.lightPost(i)) });
    });
    return out;
  }

  protected override rule(): void {
    this.stepSnuffers();
    this.stepWind();
    this.stepShards();
    this.stepGreatSnuffer();
    this.s.eachPlayer(this.catchFall);
  }

  /** How many posts burn: Heimdall counts them. */
  get litCount(): number { return this.lit.filter(Boolean).length; }
}
