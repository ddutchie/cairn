/**
 * Jötunheim, the giants' hills (Act III, day 7): the realm where the hero is
 * tiny.
 *
 * Sleeping giants are part of the ground. Open light and the noise of a fight
 * both stir them, and a shutter over the lantern hides the hero from them and
 * from the wargs, which hunt by light. A warg that has lost the light can be
 * caught off guard. The last giant always wakes, and chases the hero over the
 * causeway, breaking it as he comes.
 */
import { caveTileKey } from "../../cave";
import { CAVE_STEP } from "../../cave-relief";
import type { CaveBossProfile } from "../../cave-boss";
import type { Enemy } from "../../sim";
import type { StageMark } from "../../stage-plan";
import { EMBER_DRAIN } from "../../tuning";
import type { RealmCtx, RealmState } from "../realm";
import { type RealmPlan, type RealmPrompt, RoomRealm } from "../realm-rooms";

/** The shuttered lantern: how far it shows, and what it burns. */
export const SHUTTER_LIGHT = 36;
export const SHUTTER_DRAIN_MULT = 0.5;
/** A sleeper's body on the ground, half extents. He lies along x with his head to the west. */
export const SLEEPER_HALF = { x: 54, y: 18 };
/** How far from his body a shuttered hero, open light at most, and a blow stir him. */
const HUSHED_REACH = 7, LIT_REACH = 78, NOISE_REACH = 96;
/** What a tick of light, a blow and a crow's cry add to waking him (1 is awake), and what quiet takes away. */
/** An open lantern gutters in the hill wind and burns faster. */
const OPEN_DRAIN_MULT = 2;
const STIR_LIGHT = 1 / 130, STIR_BLOW = 0.12, STIR_CRY = 0.4, SETTLE = 1 / 480;
/** An awake giant slams this many times before he sleeps again. */
const SLAMS = 3;
export const SLAM_WARN = 74, SLAM_REACH = 34;
const SLAM_GAP = 40;
/** Wargs see an open lantern this many times its light away, and a dark hero only up close. */
const WARG_SIGHT = 1.7, WARG_NOSE = 44;
/** What a blow is worth on a warg that hasn't found the hero. */
const AMBUSH = 1.9;
/** A crow cries once it has watched the hero this long, unless struck first. */
export const CRY_TICKS = 210;
/** The stair's sleeper breathes in, then out: only the last part blows. */
export const BREATH_PERIOD = 330, BREATH_OUT = 120;
/** The chase: the hand's warning, half its size, and the rest between two. */
export const HAND_WARN = 58, HAND_HALF = { x: 20, y: 17 };
const HAND_REST = 40, HAND_REST_LEAST = 22;

export const JOTUNHEIM: RealmPlan = {
  farewell: { name: "THE GIANTESS", lines: ["SMALL FEET. BIG FIRE.", "WARM YOURSELF, THEN TAKE A STONE."] },
  style: { floor: [92, 96, 84], wall: [66, 64, 78], trim: [140, 134, 116], prop: "stone" },
  sunk: { "~": 9, F: 1 },
  foes: {
    g: { kind: "stalker", breed: "warg", damage: 0.52 },
    c: { kind: "bat", breed: "crow", damage: 0.4 },
    l: { kind: "crawler", breed: "louse", hp: 0.8, damage: 0.8 },
  },
  props: {
    C: {}, H: { foot: [3, 3] },
    G: { foot: [9, 3] }, B: { foot: [3, 3], tall: true }, L: { foot: [1, 1] }, N: { foot: [2, 1], tall: true },
    T: { foot: [3, 3], tall: true }, U: { foot: [3, 3] }, E: { foot: [1, 1] }, J: { foot: [3, 1] },
  },
  rooms: [
    { name: "THE FOOTPRINT VALLEY", raw: true, later: "c", cinders: 2,
      gossip: ["THEY ARE ASLEEP. MOSTLY.", "SHUT YOUR LANTERN NEAR THEM."],
      rows: [
      "           ###           ",
      "      .............      ",
      "    .....c.....c.....    ",
      "   ...g...F..F...o....   ",
      "   ......FF.FF.FF.....   ",
      "  .N.....FFFFFFFFF.....  ",
      "  ......FFFFFFFFFF...N.  ",
      "  ......FFFFFFFFF......  ",
      "   ......FFFcFFF.....    ",
      "   .......FFFFF...g..    ",
      "   .E.....FFFFF......    ",
      "    ......FFFFF.....     ",
      "     ......FFF.....      ",
      "      ...........        ",
      "       ....@....         ",
      "        ...R...          ",
      "         .....           ",
    ] },
    { name: "THE SLEEPER'S CAMP", raw: true, later: "c", cinders: 2,
      gossip: ["WARGS FOLLOW LIGHT.", "IN THE DARK THEY ARE EASY."],
      rows: [
      "           ###           ",
      "      .............      ",
      "    ....c.......o.c..    ",
      "   ......g......g.....   ",
      "  .....................  ",
      "  .........111111111111  ",
      "  ....G....222222A22222  ",
      "  .........111111111111  ",
      "  .....................  ",
      "  ...................B.  ",
      "   ...g....L.....g....   ",
      "   ....o..........c..    ",
      "      ............       ",
      "         .......         ",
    ] },
    { name: "UNDER THE TABLE", later: "g", cinders: 2,
      gossip: ["CROWS TELL ON PEOPLE.", "I WOULD NEVER."],
      rows: [
      "            ###            ",
      "     .................     ",
      "   .....l.........c.l...   ",
      "  .......g.......g.......  ",
      "  .........33321......T..  ",
      "  ....G....3C321...l.....  ",
      "  .........33321.........  ",
      "  .......................  ",
      "  ............W......l...  ",
      "  ..T..l.................  ",
      "  ...........l......U....  ",
      "  ...o...................  ",
      "   ......E.........l...    ",
      "     ....l...........      ",
      "         .......           ",
    ] },
    { name: "THE CLIFF STAIR", raw: true, later: "c", cinders: 2,
      gossip: ["THE LAST ONE ALWAYS WAKES.", "WHEN HE DOES, RUN."],
      rows: [
      "           ###           ",
      "     999g99999999g99     ",
      "    99999999999999999    ",
      "    9999999G999999999    ",
      "    99999999999999999    ",
      "     999999999999999     ",
      "      888888888888       ",
      "      777777777777       ",
      "      6666666N6666       ",
      "      66c6666666c6       ",
      "      555555555555       ",
      "      44N4444444g4       ",
      "      444444444444       ",
      "      o3333333333o       ",
      "      22222222N222       ",
      "      222g2222g222       ",
      "      111111111111       ",
      "       ..........        ",
      "        ........         ",
    ] },
    { name: "THE LONG CAUSEWAY", rise: 9, cinders: 2,
      gossip: ["HE MISSED YOU. HE IS SULKING.", "THE EAGLE OWES ME A NUT."],
      rows: [
      "           ###           ",
      "        .........        ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.g.....g.~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~...c.....~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~..N....N.~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.....l...~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~....~~~..~~~~~~  ",
      "  ~~~~~~....~~~..~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.N.......~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.....c...~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~..~~~....~~~~~~  ",
      "  ~~~~~~..~~~....~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~...l.l...~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.....N...~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.c.......~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "  ~~~~~~.........~~~~~~  ",
      "       o.........o       ",
      "        .........        ",
    ] },
    { name: "THE GIANTESS'S HALL", rise: 9, rows: [
      "    .............    ",
      "   ......K........   ",
      "   ...............   ",
      "   ...............   ",
      "   .......H.......   ",
      "   ...............   ",
      "   ..J.........J..   ",
      "    .............    ",
      "       .......       ",
    ] },
  ],
};

/** How the last giant is drawn: he wades in the mist beside the causeway. */
export const JOTUN: CaveBossProfile = {
  index: 0, variant: 0, name: "The Waking Giant", color: "#ffb44a", move: "slam", look: "jotun", reach: 60, recovery: 60, speed: 0, windup: HAND_WARN,
};

export interface Sleeper extends StageMark {
  room: number;
  /** 0 fast asleep, 1 awake. */
  stir: number;
  /** While awake: slams left, and where and when the next lands. */
  slams: number;
  t: number;
  at: { x: number; y: number };
}

export class Jotunheim extends RoomRealm {
  readonly sleepers: Sleeper[];
  /** How long each crow has watched. */
  private readonly watch = new Map<Enemy, number>();
  private readonly hurt = new Map<Enemy, number>();
  /** The chase: the hand coming down, and where its owner last saw the lantern. */
  readonly chase = { phase: "asleep" as "asleep" | "on" | "done", t: 0, hand: null as { x: number; y: number } | null, blows: 0, side: 1, seen: { x: 0, y: 0 }, y: 0, broken: 0 };

  constructor(s: RealmCtx, r: RealmState) {
    super(s, r, JOTUNHEIM);
    this.sleepers = this.at("G").map(at => ({ ...at, room: this.roomAt(at.y), stir: 0, slams: 0, t: 0, at: { x: at.x, y: at.y } }));
    r.shuttered = false;
    r.giantWakes = 0;
  }

  override get accent(): string { return "#d4b47c"; }
  get shut(): boolean { return !!this.r.shuttered; }
  override get drain(): number { return EMBER_DRAIN * (this.shut ? SHUTTER_DRAIN_MULT : OPEN_DRAIN_MULT); }
  override sight(light: number): number { return this.shut ? Math.min(light, SHUTTER_LIGHT) : light; }

  protected override offer(): RealmPrompt {
    return { label: this.shut ? "OPEN THE LANTERN" : "SHUT THE LANTERN", can: true, act: () => this.toggle() };
  }

  private toggle(): void {
    const r = this.r, h = this.s.hero;
    r.shuttered = !r.shuttered;
    this.s.soundAt(r.shuttered ? "lantern-shut" : "lantern-open", h);
    this.pop(r.shuttered ? "LANTERN SHUT" : "LANTERN OPEN", h, r.shuttered ? "#a8b4c4" : "#ffd58c", 40);
  }

  protected override onEnter(room: number): void {
    if (room === 2) this.s.offerVault(this.at("C")[0]);
  }

  // ── Sleepers ───────────────────────────────────────────────────────────────

  /** How far a spot is from a sleeper's body. */
  static fromBody(g: StageMark, x: number, y: number): number {
    return Math.hypot(Math.max(0, Math.abs(x - g.x) - SLEEPER_HALF.x), Math.max(0, Math.abs(y - g.y) - SLEEPER_HALF.y));
  }

  /** How near the hero can come before a sleeper stirs, by the light they carry. */
  get wakeReach(): number {
    return this.shut ? HUSHED_REACH : Math.min(LIT_REACH, this.shine * 0.6);
  }

  private stirBy(g: Sleeper, amount: number): void {
    if (g.slams) return;
    g.stir += amount;
    if (g.stir < 1) return;
    this.r.giantWakes = (this.r.giantWakes ?? 0) + 1;
    Object.assign(g, { stir: 1, slams: SLAMS, t: SLAM_WARN + 30, at: { x: this.s.hero.x, y: this.s.hero.y } });
    this.s.soundAt("amb-cave-groan", g);
    this.s.banner("A GIANT WAKES", "#ffb44a");
  }

  private stepSleepers(): void {
    const blows = this.countBlows();
    for (const g of this.sleepers) this.s.asNearest(g.x, g.y, () => {
      const h = this.s.hero;
      if (Math.abs(g.y - h.y) > 260) { g.stir = Math.max(0, g.stir - SETTLE); return; }
      if (g.slams) { this.stepSlam(g); return; }
      const d = Jotunheim.fromBody(g, h.x, h.y);
      const lit = d <= this.wakeReach;
      if (lit) this.stirBy(g, STIR_LIGHT * (this.shut ? 0.6 : 1));
      for (const e of blows) if (Jotunheim.fromBody(g, e.x, e.y) <= NOISE_REACH) this.stirBy(g, STIR_BLOW);
      if (!lit && !blows.length && !g.slams) g.stir = Math.max(0, g.stir - SETTLE);
    });
  }

  /** Foes struck since the last tick. */
  private countBlows(): Enemy[] {
    const out: Enemy[] = [];
    for (const e of this.s.enemies) {
      if (e.hp < (this.hurt.get(e) ?? e.maxHp)) out.push(e);
      this.hurt.set(e, e.hp);
    }
    return out;
  }

  private stepSlam(g: Sleeper): void {
    const h = this.s.hero;
    // The hand follows until it starts to fall.
    if (g.t > SLAM_WARN) Object.assign(g.at, { x: h.x, y: h.y });
    if (--g.t > 0) return;
    this.s.soundAt("blow-hand", g.at);
    this.s.burst(g.at.x, g.at.y, this.s.surfaceZ(g.at.x, g.at.y) + 5, "#d4b47c", 18);
    if (!this.s.calm) this.s.shake = Math.max(this.s.shake, 5);
    for (const e of this.s.enemies) {
      if (e.hp > 0 && Math.hypot(e.x - g.at.x, e.y - g.at.y) <= SLAM_REACH) this.s.damageEnemy(e, 60, 0, 0);
    }
    this.s.eachStanding(() => {
      if (!this.near(g.at, SLAM_REACH)) return;
      this.knockLoose(4);
      this.s.strikeHero(20, 6);
    });
    if (this.s.allDown) return;
    if (--g.slams > 0) g.t = SLAM_WARN + SLAM_GAP;
    else g.stir = 0.25;
  }

  /** A giant's blow shakes embers out of the lantern, never the last. */
  private knockLoose(cost: number): void {
    if (this.spend(cost)) this.pop(`-${cost} EMBER`, this.s.hero, "#ff9e44");
  }

  // ── What hunts by light ────────────────────────────────────────────────────

  private stepHunters(): void {
    const light = this.shine;
    for (const e of this.s.enemies) {
      if (e.hp <= 0) continue;
      let d = 0;
      this.s.asNearest(e.x, e.y, () => { d = Math.hypot(e.x - this.s.hero.x, e.y - this.s.hero.y); });
      if (e.breed === "warg") {
        const was = e.lost;
        e.lost = !(e.aggroTimer ?? 0) && !e.windup && d > (this.shut ? WARG_NOSE : light * WARG_SIGHT);
        e.guard = e.lost ? AMBUSH : undefined;
        if (e.lost) this.sniff(e);
        else if (was && !e.dormant) {
          this.s.soundAt("foe-stalker-tell", e);
          this.pop("!", e, "#7cf5e6", 30);
        }
      } else if (e.breed === "crow") {
        if (e.dormant || d > 150) continue;
        let seen = (this.watch.get(e) ?? 0) + 1;
        // One good blow, and it forgets what it was shouting about.
        if (e.hitFlash) seen = 0;
        if (seen >= CRY_TICKS) { seen = 0; this.cry(e); }
        this.watch.set(e, seen);
      }
    }
  }

  /** How close a crow is to crying out, 0 to 1. */
  watching(e: Enemy): number { return (this.watch.get(e) ?? 0) / CRY_TICKS; }

  private cry(e: Enemy): void {
    this.s.soundAt("foe-bat-tell", e, 1.4);
    this.pop("CAW! CAW!", e, "#ffb44a", 60);
    for (const g of this.sleepers) if (this.any(() => g.room === this.here)) this.s.asNearest(g.x, g.y, () => this.stirBy(g, STIR_CRY));
    for (const other of this.s.enemies) if (other.breed === "warg") other.aggroTimer = 240;
  }

  /** A warg with nothing to follow wanders, nose down. */
  private sniff(e: Enemy): void {
    const a = (Math.floor((this.r.t + e.id * 37) / 90) * 2.4 + e.id) % (Math.PI * 2);
    if ((this.r.t + e.id * 37) % 90 > 45) return;
    const x = e.x + Math.cos(a) * 0.35, y = e.y + Math.sin(a) * 0.35;
    if (!this.s.canWalkTo(x, y, false, e.z)) return;
    Object.assign(e, { x, y, z: this.s.surfaceZ(x, y, e.z), yaw: Math.atan2(Math.cos(a), Math.sin(a)) });
  }

  // ── The stair's breath ─────────────────────────────────────────────────────

  /** 0 while he breathes in, up to 1 at the height of the breath out. */
  get breath(): number {
    const t = this.r.t % BREATH_PERIOD - (BREATH_PERIOD - BREATH_OUT);
    return t <= 0 ? 0 : Math.sin((t / BREATH_OUT) * Math.PI);
  }

  /** A rock north of the hero, close by, breaks it. */
  sheltered(x: number, y: number): boolean {
    return this.at("N").some(at => Math.abs(at.x - x) <= 15 && at.y > y && at.y - y < 34);
  }

  private stepBreath(): void {
    const g = this.sleepers.find(it => it.room === 3)!, blow = this.breath;
    let bare = false;
    this.s.eachStanding(() => {
      const h = this.s.hero;
      if (this.here !== 3 || h.y > g.y - 24 || g.slams) return;
      if (this.r.t % BREATH_PERIOD === BREATH_PERIOD - BREATH_OUT) this.s.soundAt("amb-wind-gust", h);
      if (!blow || this.sheltered(h.x, h.y) || h.dashTimer > 0) return;
      bare = true;
      const y = h.y - blow * 1.5;
      if (this.s.canWalkTo(h.x, y, false, h.z)) { h.y = y; h.z = this.s.surfaceZ(h.x, y, h.z); }
    });
    if (bare && !this.shut) this.r.ember -= blow * 0.018;
  }

  // ── The chase ──────────────────────────────────────────────────────────────

  get causeway() { return this.rooms[4]; }
  protected override settled(room: number): boolean { return room !== 4 || this.chase.phase === "done"; }

  /** Run as the hero he is after: whoever wakes him, then whoever is nearest him. */
  private readonly stepChase = (): void => {
    const c = this.chase, h = this.s.hero, { y0, y1 } = this.causeway;
    if (this.reached < 4 || c.phase === "done") return;
    if (c.phase === "asleep") {
      if (h.y < y0 + 34) return;
      Object.assign(c, { phase: "on", t: 24, y: h.y, seen: { x: h.x, y: h.y } });
      this.s.soundAt("amb-cave-groan", h, 1.4);
      this.s.banner("THE LAST ONE WAKES · RUN", "#ffb44a");
      if (!this.s.calm) this.s.shake = Math.max(this.s.shake, 6);
      return;
    }
    c.y += (h.y - c.y) * 0.04;
    // He follows the light. In the dark he has to guess.
    if (!this.shut) Object.assign(c.seen, { x: h.x, y: h.y });
    if (this.any(() => this.s.hero.y > y1 - 34)) return this.endChase();
    if (--c.t > 0) return;
    if (!c.hand) {
      c.side = -c.side;
      const drift = this.shut ? (this.s.rand() - 0.5) * 84 : 0;
      // Ahead of a runner with an open lantern; in the dark, near where he last saw it.
      const ahead = this.shut ? 38 : 58;
      c.hand = {
        x: Math.max(-40, Math.min(40, c.seen.x + drift)),
        y: Math.max(y0 + 40, Math.min(y1 - 52, c.seen.y + ahead)),
      };
      if (this.shut) c.seen.y += (h.y - c.seen.y) * 0.5;
      c.t = HAND_WARN;
      this.s.soundAt("foe-titan-tell", c.hand);
      return;
    }
    const { x, y } = c.hand;
    c.hand = null;
    c.blows++;
    c.t = Math.max(HAND_REST_LEAST, HAND_REST - c.blows * 2);
    this.s.soundAt("blow-hand", { x, y });
    this.s.burst(x, y, h.z + 4, "#c8b89a", 22);
    if (!this.s.calm) this.s.shake = Math.max(this.s.shake, 7);
    const under = (at: { x: number; y: number }) => Math.abs(at.x - x) <= HAND_HALF.x && Math.abs(at.y - y) <= HAND_HALF.y;
    const hit = this.s.players.filter(({ body }) => under(body));
    this.breakAt(x, y);
    if (!hit.length) return;
    const way = this.crossing();
    for (const player of hit) this.s.asPlayer(player, () => {
      // The ground goes from under a fallen friend too, but he only strikes those on their feet.
      this.toSafeGround((sx, sy) => !!way && this.joined(way, sx, sy));
      if (player.fallen) return;
      this.knockLoose(4);
      this.s.strikeHero(26, 7);
    });
  };

  /** The slabs under the hand go, unless that would cut the way on, or leave the hero on an island. */
  private breakAt(x: number, y: number): void {
    const { floor } = this.stage.world, keys: number[] = [];
    for (const dx of [-12, 0, 12]) for (const dy of [-6, 6]) {
      const key = caveTileKey(x + dx, y + dy);
      if (floor.has(key) && !this.pits.has(key)) keys.push(key);
    }
    for (const key of keys) this.pits.add(key);
    const { y0, y1 } = this.causeway, way = this.crossing();
    const stranded = (h: { x: number; y: number }) => !this.pits.has(caveTileKey(h.x, h.y)) && !this.joined(way!, h.x, h.y);
    // Alone, wherever the hero is counts; friends still to come or already over are not on it.
    if (!way || this.s.players.some(({ body }) => (!this.s.shared || (body.y > y0 + 24 && body.y < y1 - 24)) && stranded(body))) {
      for (const key of keys) this.pits.delete(key);
      return;
    }
    for (const key of keys) floor.get(key)!.z -= 9 * CAVE_STEP;
    this.chase.broken += keys.length;
    this.stage.collapses++;
    this.reroute();
  }

  /** The part of the causeway wide enough for boots that joins one end to the other, or null if none does. */
  private crossing(): ReadonlySet<number> | null {
    const { y0, y1 } = this.causeway, open = (x: number, y: number) => {
      const key = caveTileKey(x, y);
      return this.stage.world.floor.has(key) && !this.pits.has(key) && !this.closed.has(key);
    };
    const wide = (x: number, y: number) => open(x, y) && open(x + 12, y);
    const queue: [number, number][] = [], seen = new Set<number>();
    const push = (x: number, y: number) => {
      const key = caveTileKey(x, y);
      if (y < y0 || seen.has(key) || !wide(x, y)) return;
      seen.add(key);
      queue.push([x, y]);
    };
    for (let x = -54; x <= 54; x += 12) push(x, y0 + 18);
    let through = false;
    for (const [x, y] of queue) {
      if (y > y1 - 24) { through = true; continue; }
      push(x + 12, y); push(x - 12, y); push(x, y + 12); push(x, y - 12);
    }
    return through ? seen : null;
  }

  /** Whether a spot is on that part: the set holds the west tile of each pair. */
  private joined(way: ReadonlySet<number>, x: number, y: number): boolean {
    return way.has(caveTileKey(x, y)) || way.has(caveTileKey(x - 12, y));
  }

  private endChase(): void {
    Object.assign(this.chase, { phase: "done", hand: null, t: 0 });
    // Nothing follows under her lintel.
    this.s.enemies.length = 0;
    this.forget();
    this.s.events.push("sting-victory");
    this.s.banner("HER DOOR OPENS · HE GIVES UP", "#ffd58c");
  }

  protected override rule(): void {
    this.stepSleepers();
    if (this.s.allDown) return;
    this.stepHunters();
    this.stepBreath();
    this.s.asNearest(0, this.chase.phase === "asleep" ? this.causeway.y1 : this.chase.y, this.stepChase);
  }
}
