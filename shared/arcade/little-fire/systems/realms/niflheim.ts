/**
 * Niflheim, the drowned ice (Act II, day 5): the realm that wants the hero to
 * stop moving, and drowns them when they do.
 *
 * The cold burns the lantern twice as fast. A hot spring feeds it instead, for
 * as long as that spring stays hot, but softens the ice around it. Thin ice cracks under whoever stands on
 * it, thralls included. Thralls are frozen until the lantern's warmth reaches
 * them, and brittle for a moment after. Under Hvergelmir's ice waits one of
 * Níðhöggr's brood, which strikes from three pools and can trap its own head.
 */
import { caveTileKey } from "../../cave";
import type { CaveBossProfile } from "../../cave-boss";
import type { Enemy } from "../../sim";
import type { StageMark } from "../../stage-plan";
import { EMBER_DRAIN, EMBER_MAX } from "../../tuning";
import type { RealmCtx, RealmState } from "../realm";
import { type RealmPlan, RoomRealm } from "../realm-rooms";

export const NIFLHEIM_DRAIN = EMBER_DRAIN * 2;
/** A spring's warmth: how far it reaches, how long it lasts, and what it gives the first time. */
export const SPRING_REACH = 30, SPRING_HEAT = 60 * 11;
const SPRING_GAIN = EMBER_DRAIN * 2, SPRING_EMBER = 2, SPRING_MEND = 0.22;
/** Ice this near a spring in use goes soft, and cracks this many times faster. */
const SOFT_REACH = 74, SOFT = 2.2;
/** Ticks of weight that break a slab, how fast an untouched one heals, and how long the water stays open. */
export const ICE_HOLDS = 105, ICE_OPEN = 60 * 8;
const ICE_HEALS = 1 / 700;
const PLUNGE_EMBER = 2, PLUNGE_DAMAGE = 13;
/** Thralls: how near warmth must be, how long it takes, and how long they stay brittle. */
export const THAW_REACH = 0.42, THAW_TICKS = 40, BRITTLE_TICKS = 100;
const FROZEN_GUARD = 0.18, BRITTLE_GUARD = 2.1, DROWN = 140;
/** Icicles: how near sets one off, its warning, and its size on the floor. */
const ICICLE_NEAR = 25;
export const ICICLE_WARN = 46, ICICLE_REACH = 17;
/** The squall: one gust every period, its last part blowing from the west. */
export const GUST_PERIOD = 330, GUST_BLOW = 110;
/** The brood's strike. */
export const BUBBLES = 66, RISE = 74, LOCK = 27, STRIKE = 9, TRAPPED = 160, STRIKE_HALF = 12;
const DOWN = 58, SINK = 22, STRIKE_FAR = 124;

export const NIFLHEIM: RealmPlan = {
  farewell: { name: "HVERGELMIR", lines: ["THE SPRING STEAMS AT YOUR LIGHT.", "ITS RESIN IS YOURS TO CARRY."] },
  style: { floor: [152, 172, 192], wall: [72, 102, 132], trim: [186, 206, 222], prop: "stone" },
  sunk: { "~": 5, Q: 2 },
  foes: {
    t: { kind: "brute", breed: "thrall", hp: 0.6, damage: 0.5 },
    l: { kind: "lurker", hp: 0.7, damage: 0.55 },
    w: { kind: "bat", breed: "wraith", damage: 0.6 },
  },
  props: {
    F: { foot: [3, 1], tall: true }, O: { foot: [3, 2] }, N: { foot: [2, 1], tall: true },
    h: { tall: true }, j: {}, C: {}, Q: { foot: [3, 3] }, K: { foot: [5, 3] },
  },
  rooms: [
    { name: "THE RIME SHORE", raw: true, rise: 6, later: "w",
      gossip: ["THIN ICE HOLDS FOR A MOMENT.", "DO NOT STAND ABOUT ON IT."],
      rows: [
      "           ###           ",
      "       ...........       ",
      "    ....t.......t....    ",
      "   .....iiiiiii.......   ",
      "   ....iiiiiiiii..l...   ",
      "  ....iiiiiiiiiii.....   ",
      "  ....iiiii.iiiii.....   ",
      "  .l...iiiiiiiii...S...  ",
      "  .......iiiii.........  ",
      "   .....w.......w......  ",
      "   ..O.......t......o.   ",
      "    ................     ",
      "      .....@.....        ",
      "        ...R...          ",
      "         .....           ",
    ] },
    { name: "THE FROZEN FALLS", raw: true, later: "w",
      gossip: ["THE FROZEN ONES ARE HEAVY.", "LEAD THEM OUT ONTO THE ICE."],
      rows: [
      "            ###            ",
      "      ..F.........F..      ",
      "     .................     ",
      "    ....iiiiiiiiiii....    ",
      "    .S.iiiiiiiiiiiii...    ",
      "    ...iiiiiwiiiiiii.t.    ",
      "    ....iiiiiiiiiii....    ",
      "     1111111l1111111       ",
      "      22222222222222       ",
      "      33w33333333w33       ",
      "      44444444444444       ",
      "      5555t55555o555       ",
      "       666666666666        ",
      "        6666666666         ",
      "         66666666          ",
    ] },
    { name: "THE OPEN LAKE", raw: true, later: "w",
      gossip: ["WARM UP AT THE SPRINGS.", "EACH ONE ONLY LASTS A WHILE."],
      rows: [
      "              ###              ",
      "          ...........          ",
      "      ...iiiiiiiiiiiii...      ",
      "    ..iiiiiiiiiiiiiiiiiii..    ",
      "   .iiiii~~iiii.w.iiiiiiiii.   ",
      "  .iiiii~~~~iiiiiiiiii....ii.  ",
      "  .iiiiii~~iiiiiiiiiii..l..ii  ",
      "  iiiiiiiiiiiiiiiiiiiii...iii  ",
      "  iihhhhhhhhhhhiiiiiiiiiiiiii  ",
      "  iih....t.D..hiiiiiiiiiiiii  ",
      "  iih.C.......hiiiiiiii~~~iii  ",
      "  iijjjjj..jjjjiiiiiii~~~~~ii  ",
      "  iiiiiiiiiiiiiiiiiiiii~~~iii  ",
      "  iiii.l.iiiiiiiiiiiiiiiiiii.  ",
      "  .iii...iiiiii.....iiiiiiii.  ",
      "   .iiiiiiiiiii..S...iiit..    ",
      "    ..iiiiiiiiii...iiiii...    ",
      "      ....iiiiiiiii.....       ",
      "         ...........           ",
    ] },
    { name: "THE BLUE CREVASSE", raw: true, later: "w",
      gossip: ["THE WIND AHEAD STEALS FIRE.", "STAND BEHIND A ROCK."],
      rows: [
      "           ###           ",
      "        .........        ",
      "       ..t....t...       ",
      "       ...........       ",
      "     ~~~~iiiiii~~~~      ",
      "     ~~~~iiiiii~~~~      ",
      "     ~~~~iiiiii~~~~      ",
      "    ...w...d........     ",
      "   ....d.............    ",
      "   ..S........d......    ",
      "    ......d..........    ",
      "     iiii~~~~~~~iiii     ",
      "     iiii~~~~~~~iiii     ",
      "     iiii~~~~~~~iiii     ",
      "    ....d.........w..    ",
      "    .............d...    ",
      "      ...........o       ",
      "        .......          ",
    ] },
    { name: "THE SQUALL", raw: true, later: "w",
      gossip: ["THE BROOD STRIKES IN A LINE.", "LET IT HIT SOUND ICE."],
      rows: [
      "            ###            ",
      "        ...........        ",
      "     ................~~    ",
      "    ...N.....w......~~~    ",
      "    ........N........~~    ",
      "   .l..............~~~~    ",
      "   ......N.....l...~~~     ",
      "   ................~~~     ",
      "   ..N.....S......~~~~     ",
      "   ...........N.....~~     ",
      "    .......t......~~~      ",
      "    ..N..........N.~~      ",
      "    .......w........~      ",
      "     ...N.......l..        ",
      "      .............        ",
      "         .......           ",
    ] },
    { name: "HVERGELMIR", raw: true, rows: [
      "         .......         ",
      "       .....K.....       ",
      "      .............      ",
      "      ......X......      ",
      "    ...iiiiiiiiiii...    ",
      "   ..iiiiiiiiiiiiiii..   ",
      "   .iiiiiiiiiiiiiiiii.   ",
      "   .iiQiiiiiiiiiiiQii.   ",
      "   .iiiiiiiiiiiiiiiii.   ",
      "   ..iiiiiiiiiiiiiii..   ",
      "   ..iiiiiiiQiiiiiii..   ",
      "    ..iiiiiiiiiiiii..    ",
      "     ...iiiiiiiii...     ",
      "      ...S.......o.      ",
      "       ...........       ",
      "         .......         ",
    ] },
  ],
};

export const BROOD: CaveBossProfile = {
  index: 0, variant: 0, name: "Nidhogg's Brood", color: "#c8f25a", move: "ring", look: "brood", reach: 60, recovery: 60, speed: 0, windup: RISE,
};

export interface IceTile extends StageMark {
  /** 0 sound, 1 through. */
  crack: number;
  /** Ticks the water stays open. */
  open: number;
}
export interface Icicle extends StageMark {
  /** Null hanging, counting down as it shakes, 0 fallen. */
  t: number | null;
}

type Spot = { x: number; y: number };

export class Niflheim extends RoomRealm {
  readonly ice = new Map<number, IceTile>();
  readonly icicles: Icicle[];
  /** Heat left in each spring, and whether it has been used. */
  readonly springs: (StageMark & { heat: number; used: boolean })[];
  /** Ticks of warmth each thrall has had; brittle counts down once it is free. */
  private readonly thaw = new Map<Enemy, { warm: number; brittle: number }>();
  /** The serpent: which pool, what it is doing and where its strike lands. */
  readonly brood = { phase: "away" as "away" | "under" | "rise" | "strike" | "down" | "trapped" | "sink", t: 0, pool: 0, to: { x: 0, y: 0 }, head: { x: 0, y: 0, z: 0 }, strikes: 0, trapped: 0, called: false };
  /** Where each hero stood and how they fared last tick, and how the ice carries them, by player. */
  private readonly was: { x: number; y: number; hp: number; vx: number; vy: number }[] = [];

  constructor(s: RealmCtx, r: RealmState) {
    super(s, r, NIFLHEIM);
    for (const at of this.at("i")) this.ice.set(caveTileKey(at.x, at.y), { ...at, crack: 0, open: 0 });
    this.icicles = this.at("d").map(at => ({ ...at, t: null }));
    this.springs = this.at("S").map(at => ({ ...at, heat: SPRING_HEAT, used: false }));
  }

  override get accent(): string { return "#9be0ff"; }
  /** The spring warming the hero, while it has heat. */
  get spring() { return this.springs.find(at => at.heat > 0 && this.anyNear(at, SPRING_REACH)); }
  override get warm(): boolean { return !!this.spring; }
  override get drain(): number { return this.warm ? (this.r.ember < EMBER_MAX ? -SPRING_GAIN : 0) : NIFLHEIM_DRAIN; }

  protected override onEnter(room: number): void {
    if (room === 2) this.s.offerVault(this.at("C")[0]);
    if (room !== 5) return;
    const boss = this.spawnBoss(BROOD, 0.72);
    boss.lost = true;
    this.hide(boss);
    Object.assign(this.brood, { phase: "under", t: BUBBLES + 70, pool: 2 });
  }

  // ── Ice ────────────────────────────────────────────────────────────────────

  iceAt(x: number, y: number): IceTile | undefined { return this.ice.get(caveTileKey(x, y)); }

  private breakIce(at: IceTile): void {
    for (const [dx, dy] of [[0, 0], [12, 0], [-12, 0], [0, 12], [0, -12]]) {
      const key = caveTileKey(at.x + dx, at.y + dy), tile = this.ice.get(key);
      if (!tile || tile.open) continue;
      Object.assign(tile, { crack: 1, open: ICE_OPEN });
      this.pits.add(key);
    }
    this.reroute();
    this.s.soundAt("impact-stone", at, 1.2);
    this.s.burst(at.x, at.y, at.z + 3, "#e2f6ff", 16);
  }

  private stepIce(): void {
    let froze = false;
    for (const [key, tile] of this.ice) {
      if (tile.open) {
        // It skins over again, but never under someone.
        if (--tile.open <= 0) { tile.open = 0; tile.crack = 0; this.pits.delete(key); froze = true; }
      } else if (tile.crack) tile.crack = Math.max(0, tile.crack - ICE_HEALS);
    }
    if (froze) this.reroute();
    const warm = this.spring;
    const press = (at: Spot, weight: number): IceTile | null => {
      const tile = this.iceAt(at.x, at.y);
      if (!tile || tile.open) return null;
      const before = tile.crack;
      const soft = warm && Math.hypot(tile.x - warm.x, tile.y - warm.y) < SOFT_REACH ? SOFT : 1;
      tile.crack += weight * soft / ICE_HOLDS + ICE_HEALS;
      if (before < 0.5 && tile.crack >= 0.5) this.s.soundAt("impact-stone", at, 0.4);
      return tile.crack >= 1 ? tile : null;
    };
    for (const e of this.s.enemies) {
      if (e.breed !== "thrall" || e.lost || e.hp <= 0) continue;
      const through = press(e, 1.5);
      if (!through) continue;
      this.breakIce(through);
      this.pop("DOWN HE GOES!", e, "#9be0ff", 60);
      this.s.damageEnemy(e, DROWN, 0, 0);
    }
    this.s.eachStanding(() => {
      const h = this.s.hero;
      if (h.dashTimer > 0) return;
      const through = press(h, 1);
      if (through) this.breakIce(through);
      if (this.iceAt(h.x, h.y)?.open) this.plunge();
    });
  }

  private plunge(): void {
    const h = this.s.hero;
    this.toSafeGround();
    Object.assign(this.before, { vx: 0, vy: 0 });
    this.s.soundAt("ice-plunge", h);
    this.s.banner("THROUGH THE ICE · KEEP MOVING", this.accent);
    this.chill(PLUNGE_EMBER);
    this.s.strikeHero(PLUNGE_DAMAGE, 4);
  }

  private chill(cost: number): void {
    if (this.spend(cost)) this.pop(`-${cost} EMBER`, this.s.hero, "#9be0ff");
  }

  /** The hero as they were last tick. */
  private get before() {
    const { me, hero } = this.s;
    return this.was[me.id] ??= { x: hero.x, y: hero.y, hp: hero.hp, vx: 0, vy: 0 };
  }

  /** Ice carries the hero on a little after they stop. */
  private slide(): void {
    const h = this.s.hero, was = this.before;
    const dx = h.x - was.x, dy = h.y - was.y;
    const on = !!this.iceAt(h.x, h.y) && h.dashTimer <= 0 && Math.hypot(dx, dy) < 6;
    was.vx = was.vx * 0.78 + (on ? dx * 0.2 : 0);
    was.vy = was.vy * 0.78 + (on ? dy * 0.2 : 0);
    if (!on || Math.hypot(was.vx, was.vy) < 0.08) return;
    this.push(was.vx, was.vy);
  }

  private push(dx: number, dy: number): void {
    const h = this.s.hero, x = h.x + dx, y = h.y + dy;
    if (this.s.canWalkTo(x, y, false, h.z)) Object.assign(h, { x, y, z: this.s.surfaceZ(x, y, h.z) });
  }

  // ── Warmth ─────────────────────────────────────────────────────────────────

  private stepSpring(): void {
    const spring = this.spring;
    if (!spring) return;
    if (!spring.used) {
      spring.used = true;
      this.gain(SPRING_EMBER);
      this.mend(SPRING_MEND);
      this.s.soundAt("spring-warm", spring);
      this.pop(`SPRING COALS · +${SPRING_EMBER} EMBER`, this.s.hero, "#98f2ef", 60);
    }
    if (--spring.heat > 0) return;
    this.s.soundAt("spring-cold", spring);
    this.pop("THE SPRING GOES COLD", spring, "#9be0ff", 80);
  }

  /** How far through the ice the lantern's warmth has got, 0 to 1. Null for anything but a thrall. */
  thawed(e: Enemy): number | null {
    const at = this.thaw.get(e);
    return at ? Math.min(1, at.warm / THAW_TICKS) : e.breed === "thrall" ? 0 : null;
  }

  get thawReach(): number { return Math.max(34, this.shine * THAW_REACH); }

  private stepThralls(): void {
    for (const e of this.s.enemies) {
      if (e.breed !== "thrall" || e.hp <= 0) continue;
      let at = this.thaw.get(e);
      if (!at) this.thaw.set(e, at = { warm: 0, brittle: 0 });
      if (at.warm < THAW_TICKS) {
        e.dormant = 0;
        e.lost = true;
        e.guard = FROZEN_GUARD;
        const near = this.anyNear(e, this.thawReach);
        at.warm = Math.max(0, at.warm + (near ? 1 : -0.5));
        if (at.warm < THAW_TICKS) continue;
        at.brittle = BRITTLE_TICKS;
        e.lost = false;
        e.aggroTimer = 200;
        e.guard = BRITTLE_GUARD;
        this.s.soundAt("impact-stone", e);
        this.s.burst(e.x, e.y, e.z + 12, "#cfeeff", 16);
        this.pop("BRITTLE", e, "#cfeeff", 50);
      } else if (at.brittle > 0 && --at.brittle <= 0) e.guard = undefined;
    }
  }

  /** A wraith's touch takes warmth as well as blood. */
  private stepTouch(): void {
    const h = this.s.hero;
    if (h.hp < this.before.hp && this.s.enemies.some(e => e.breed === "wraith" && e.hp > 0 && this.near(e, 26))) this.chill(1);
  }

  protected override onKill(e: Enemy): void {
    if (e.breed === "wraith") this.s.burst(e.x, e.y, e.z + 4, "#dff2ff", 14);
  }

  // ── What falls and what blows ──────────────────────────────────────────────

  private stepIcicles(): void {
    for (const at of this.icicles) {
      if (at.t === 0) continue;
      if (at.t === null) {
        if (!this.anyNear(at, ICICLE_NEAR)) continue;
        at.t = ICICLE_WARN;
        this.s.soundAt("impact-stone", at, 0.5);
      }
      if (--at.t > 0) continue;
      this.s.burst(at.x, at.y, at.z + 5, "#cfeeff", 18);
      this.s.soundAt("impact-stone", at, 1.3);
      for (const e of this.s.enemies) if (e.hp > 0 && Math.hypot(e.x - at.x, e.y - at.y) <= ICICLE_REACH + 4) this.s.damageEnemy(e, 70, 0, 0);
      this.s.eachStanding(() => { if (this.near(at, ICICLE_REACH)) this.s.strikeHero(17, 4); });
      if (this.s.allDown) return;
    }
  }

  get time(): number { return this.r.t; }

  /** 0 between gusts, up to 1 at the height of one. */
  get gust(): number {
    const t = this.r.t % GUST_PERIOD - (GUST_PERIOD - GUST_BLOW);
    return t <= 0 ? 0 : Math.sin((t / GUST_BLOW) * Math.PI);
  }

  /** In the lee of a rock to the west, or in a spring. */
  sheltered(x: number, y: number): boolean {
    return this.at("N").some(at => Math.abs(at.y - y) <= 15 && x > at.x && x - at.x < 44)
      || this.springs.some(at => at.heat > 0 && Math.hypot(at.x - x, at.y - y) <= SPRING_REACH);
  }

  private stepGust(): void {
    const h = this.s.hero, into = this.r.t % GUST_PERIOD;
    if (!this.any(() => this.here === 4)) return;
    if (into === GUST_PERIOD - GUST_BLOW - 50) {
      this.s.soundAt("amb-wind-gust", h);
      if (!this.gusted) this.s.banner("A GUST FROM THE WEST · GET BEHIND A ROCK", this.accent);
      this.gusted = true;
    }
    const blow = this.gust;
    if (!blow) return;
    let bare = false;
    this.s.eachStanding(() => {
      const { hero } = this.s;
      if (this.here !== 4 || this.sheltered(hero.x, hero.y)) return;
      bare = true;
      if (hero.dashTimer <= 0) this.push(blow * 1.35, 0);
    });
    // The one ember they carry gutters once, however many stand in the wind.
    if (bare) this.r.ember -= blow * 0.045;
  }
  private gusted = false;

  // ── Níðhöggr's brood ───────────────────────────────────────────────────────

  /** Under the ice nothing can find it. */
  private hide(boss: Enemy): void {
    const i = this.s.enemies.indexOf(boss);
    if (i >= 0) this.s.enemies.splice(i, 1);
  }

  get angry(): boolean { return !!this.boss && this.boss.hp < this.boss.maxHp / 2; }
  get pool(): StageMark { return this.at("Q")[this.brood.pool]; }

  /** Whether a spot lies under the strike being aimed or landing. */
  inStrike(x: number, y: number, pad = 0): boolean {
    const b = this.brood, from = this.pool;
    if (b.phase !== "strike" && !(b.phase === "rise" && b.t <= LOCK)) return false;
    const dx = b.to.x - from.x, dy = b.to.y - from.y, len = Math.hypot(dx, dy) || 1;
    const along = Math.max(0, Math.min(len + 6, ((x - from.x) * dx + (y - from.y) * dy) / len));
    return Math.hypot(x - from.x - (dx / len) * along, y - from.y - (dy / len) * along) <= STRIKE_HALF + pad;
  }

  private nextPool(): number {
    const pools = this.at("Q"), h = this.s.hero;
    const order = pools.map((at, i) => ({ i, d: Math.hypot(at.x - h.x, at.y - h.y) })).filter(p => p.i !== this.brood.pool).sort((a, b) => a.d - b.d);
    return order[this.s.rand() < 0.7 ? 0 : order.length - 1].i;
  }

  private readonly stepBrood = (): void => {
    const b = this.brood, boss = this.boss, h = this.s.hero;
    if (!boss || b.phase === "away") return;
    if (boss.hp <= 0) { b.phase = "away"; return; }
    const from = this.pool;
    b.t--;
    switch (b.phase) {
      case "under":
        if (b.t === (this.angry ? BUBBLES - 22 : BUBBLES)) this.s.soundAt("water-boil", from);
        if (b.t > 0) return;
        Object.assign(b, { phase: "rise", t: this.angry ? RISE - 14 : RISE, head: { x: from.x, y: from.y, z: 0 } });
        this.s.enemies.push(boss);
        this.s.soundAt("foe-titan-tell", from);
        this.s.burst(from.x, from.y, from.z + 8, "#cfeeff", 22);
        break;
      case "rise": {
        b.head.z = Math.min(46, b.head.z + 2.4);
        if (b.t > LOCK) {
          const dx = h.x - from.x, dy = h.y - from.y, d = Math.hypot(dx, dy) || 1, far = Math.max(38, Math.min(STRIKE_FAR, d));
          b.to = { x: from.x + (dx / d) * far, y: from.y + (dy / d) * far };
        }
        if (b.t <= 0) Object.assign(b, { phase: "strike", t: STRIKE });
        break;
      }
      case "strike": {
        const u = 1 - b.t / STRIKE;
        b.head = { x: from.x + (b.to.x - from.x) * u, y: from.y + (b.to.y - from.y) * u, z: 46 * (1 - u * u) };
        if (b.t <= 0) this.land(boss);
        break;
      }
      case "down": case "trapped":
        if (b.t > 0) break;
        boss.guard = undefined;
        Object.assign(b, { phase: "sink", t: SINK });
        break;
      case "sink": {
        const u = b.t / SINK;
        b.head.x += (from.x - b.head.x) * 0.16;
        b.head.y += (from.y - b.head.y) * 0.16;
        b.head.z = 26 * Math.sin(u * Math.PI);
        if (b.t > 0) break;
        this.hide(boss);
        const pool = this.nextPool();
        Object.assign(b, { phase: "under", t: this.angry ? BUBBLES - 12 : BUBBLES + 34, pool });
        return;
      }
    }
    Object.assign(boss, { x: b.head.x, y: b.head.y, z: b.head.z, yaw: Math.atan2(b.to.x - from.x, b.to.y - from.y), lost: true });
  };

  private land(boss: Enemy): void {
    const b = this.brood, tile = this.iceAt(b.to.x, b.to.y);
    // Judged now: the strike is over by the time it lands on anyone.
    const hit = new Set<object>();
    this.s.eachStanding(() => { if (this.inStrike(this.s.hero.x, this.s.hero.y)) hit.add(this.s.hero); });
    const caught = !!tile && !tile.open;
    b.strikes++;
    this.s.soundAt("blow-ice", b.to);
    this.s.burst(b.to.x, b.to.y, 6, "#e2f6ff", 24);
    if (!this.s.calm) this.s.shake = Math.max(this.s.shake, 7);
    if (caught) {
      this.breakIce(tile);
      b.trapped++;
      boss.guard = 1.5;
      this.s.banner("ITS HEAD IS STUCK · STRIKE IT", "#ffd58c");
    }
    Object.assign(b, { phase: caught ? "trapped" : "down", t: caught ? TRAPPED : DOWN });
    b.head.z = 0;
    if (this.angry && !b.called) {
      b.called = true;
      for (const side of [-1, 1]) this.spawn("w", { x: side * 70, y: this.rooms[5].y0 + 120, z: 0 }, 5).aggroTimer = 200;
    }
    this.s.eachStanding(() => {
      if (!hit.has(this.s.hero)) return;
      this.chill(3);
      this.s.strikeHero(24, 7);
    });
  }

  protected override rule(): void {
    this.s.eachStanding(() => {
      this.slide();
      this.stepTouch();
    });
    this.stepSpring();
    this.stepThralls();
    for (const step of [() => this.stepIce(), () => this.stepIcicles(), () => this.s.asNearest(this.pool.x, this.pool.y, this.stepBrood)]) {
      step();
      if (this.s.allDown) return;
    }
    this.stepGust();
    this.s.eachPlayer(() => {
      const { x, y, hp } = this.s.hero;
      Object.assign(this.before, { x, y, hp });
    });
  }
}
