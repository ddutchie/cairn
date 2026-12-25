/**
 * Helheim, the ones you left (Act IV, day 10): a quiet place that knows what
 * the hero lost, entered from below through the cavern.
 *
 * The dead move only where no light falls. The lantern shows a short way, less
 * as its ember goes, and every few breaths it gutters: then they come. Corpse
 * candles never gutter. One of the dead wears the hero's own coat, carries
 * the pack they lost, and only watches. A ferry of nails crosses the river of blades, and Garmr
 * guards the door to the length of his chain.
 */
import { caveTileKey } from "../../cave";
import type { CaveBossProfile } from "../../cave-boss";
import type { SkeletonBrain } from "../../foes/skeleton";
import type { Enemy } from "../../sim";
import type { StageMark } from "../../stage-plan";
import { EMBER_DRAIN } from "../../tuning";
import type { RealmCtx, RealmState } from "../realm";
import { type RealmPlan, type RealmPrompt, type RealmUse, RoomRealm } from "../realm-rooms";

/** The share of the lantern's light that carries down here. */
const DARK = 0.46;
/** The lantern gutters once a period: a warning, then the dark. */
export const GUTTER_PERIOD = 430, GUTTER_WARN = 50, GUTTER = 150;
const GUTTER_LIGHT = 0.26;
export const CANDLE_REACH = 46;
/** Holding the lantern high: what it costs, how long it lasts and how it burns the dead. */
export const RAISE_COST = 2, RAISE_TICKS = 170;
const RAISE_LIGHT = 1.55, RAISE_BURN = 7, LIT_GUARD = 0.5, DARK_HASTE = 1.45;
/** The ferry: half its length, its pace, and how long it waits for a passenger to settle. */
export const FERRY_HALF = 18;
const FERRY_PACE = 0.62, FERRY_WAIT = 34, BELL_REACH = 26;
export const CHAIN = 104, GARMR_PRICE = 6;

export const HELHEIM: RealmPlan = {
  farewell: { name: "HEL", lines: ["NOBODY WALKS IN HERE WARM.", "SIT. I HAVE AN OFFER."], go: "HEAR HER OFFER" },
  style: { floor: [62, 58, 78], wall: [40, 36, 54], trim: [112, 104, 126], prop: "stone" },
  sunk: { "~": 4, f: 1 },
  foes: {
    d: { kind: "skeleton", breed: "draugr", hp: 1.7, damage: 1 },
    b: { kind: "brute", breed: "wight", hp: 0.8, damage: 0.8 },
    s: { kind: "bat", breed: "shade", hp: 1.4, damage: 0.8 },
  },
  props: {
    A: {}, L: {}, T: { foot: [2, 2], tall: true }, W: { foot: [3, 1] }, B: {}, H: { tall: true }, K: { foot: [3, 1] },
  },
  rooms: [
    { name: "THE ROOT STAIR", raw: true,
      gossip: ["THEY ONLY COME IN THE DARK.", "I DO NOT STAY LONG DOWN HERE."],
      rows: [
      "          ###          ",
      "        .......        ",
      "     .............     ",
      "    ..T..d...d...T.    ",
      "    ...............    ",
      "     ......L......     ",
      "      11111111111      ",
      "       222222222       ",
      "       222222222       ",
      "       333333333       ",
      "        4444444        ",
      "       555555555       ",
      "       555555555       ",
      "       666666666       ",
      "        666@666        ",
      "         66R66         ",
      "          666          ",
    ] },
    { name: "THE FIELD OF CAIRNS", raw: true, later: "s", rows: [
      "                 ###                 ",
      "            .............            ",
      "         ....A...d....A....          ",
      "        ....................         ",
      "        ..A.....W......d...L..       ",
      "  .......................A...        ",
      " ....A...d.....A..............       ",
      " ..z...........................      ",
      " ..A.......A........A......A...      ",
      "  .............b...........d..       ",
      "   ...........L..........A....       ",
      "         ..A.......s.......          ",
      "          ......A.......s..          ",
      "            ....d.......             ",
      "              .......                ",
    ] },
    { name: "THE RIVER OF BLADES", raw: true,
      gossip: ["THE DOG IS ON A CHAIN.", "COUNT THE LINKS."],
      rows: [
      "              ###              ",
      "          ...........          ",
      "       .....b.....b.....       ",
      "       .................       ",
      "       ..L.........B.L..       ",
      "  ~~~~~~~~~~~fffff~~~~~~~~~~~  ",
      "  ~~~~~~~~~~~fffff~~~~~~~~~~~  ",
      "  ~~~~~~~~~~~fffff~~~~~~~~~~~  ",
      "  ~~~~~~~~~~~fffff~~~~~~~~~~~  ",
      "  ~~~~~~~~~~~fffff~~~~~~~~~~~  ",
      "  ~~~~~~~~~~~fffff~~~~~~~~~~~  ",
      "  ~~~~~~~~~~~fffff~~~~~~~~~~~  ",
      "  ~~~~~~~~~~~fffff~~~~~~~~~~~  ",
      "  ~~~~~~~~~~~fffff~~~~~~~~~~~  ",
      "  ~~~~~~~~~~~fffff~~~~~~~~~~~  ",
      "       ............B..L.       ",
      "       ....W............       ",
      "       ..d....s.s....d..       ",
      "         .............         ",
      "           .........           ",
    ] },
    { name: "GARMR'S DOOR", raw: true, rows: [
      "           ###           ",
      "         .......         ",
      "      .............      ",
      "    .................    ",
      "    ........X........    ",
      "   ...................   ",
      "   ...................   ",
      "   ...................   ",
      "   ...................   ",
      "   ...................   ",
      "    .................    ",
      "    .................    ",
      "     ...............     ",
      "      ....L...L....      ",
      "        .........        ",
      "         .......         ",
    ] },
    { name: "HEL'S HALL", rows: [
      "      ...........      ",
      "     .............     ",
      "     .H....K....H.     ",
      "     .............     ",
      "     .............     ",
      "     .H.L.....L.H.     ",
      "     .............     ",
      "     .............     ",
      "     .H.........H.     ",
      "      ...........      ",
      "        .......        ",
    ] },
  ],
};

export const GARMR: CaveBossProfile = {
  index: 0, variant: 0, name: "Garmr", color: "#c4413e", move: "line", look: "garmr", reach: 112, recovery: 48, speed: 1.05, windup: 50,
};

export class Helheim extends RoomRealm {
  /** The dead who wears the hero's coat, and whether the pack is back. */
  bearer: Enemy | null = null;
  pack = false;
  /** Ticks the lantern is still held high. */
  raised = 0;
  /** Garmr has been fed, and lies down. */
  fed = false;
  readonly ferry: { x: number; y: number; to: number; aboard: number; carried: boolean; north: number; south: number };
  private warned = false;

  constructor(s: RealmCtx, r: RealmState) {
    super(s, r, HELHEIM);
    const lane = this.at("f"), ys = lane.map(at => at.y);
    const north = Math.max(...ys) - 12, south = Math.min(...ys) + 12;
    this.ferry = { x: lane.reduce((sum, at) => sum + at.x, 0) / lane.length, y: north, to: north, aboard: 0, carried: false, north, south };
    this.moor();
  }

  override get accent(): string { return "#9b8ac4"; }
  override get drain(): number { return EMBER_DRAIN * 0.8; }

  // ── Light ──────────────────────────────────────────────────────────────────

  get time(): number { return this.r.t; }
  /** Ticks until the lantern gutters. Negative while it does. */
  get gutterIn(): number { return GUTTER_PERIOD - GUTTER - this.r.t % GUTTER_PERIOD; }

  /** 1 while the lantern burns steady, less as it gutters. */
  get steady(): number {
    if (this.raised > 0) return RAISE_LIGHT;
    const into = -this.gutterIn;
    if (into <= 0) return 1;
    return 1 - (1 - GUTTER_LIGHT) * Math.min(1, into / 14, (GUTTER - into) / 14);
  }

  override sight(light: number): number { return Math.max(17, light * DARK * this.steady); }

  /** Whether light the dead can't cross falls on a spot. */
  lit(x: number, y: number): boolean {
    return this.anyNear({ x, y }, this.shine)
      || this.at("L").some(at => Math.hypot(x - at.x, y - at.y) <= CANDLE_REACH);
  }

  private raise(): void {
    this.raised = RAISE_TICKS;
    this.s.events.push("lantern-raise");
    this.pop("LANTERN HIGH", this.s.hero, "#ffd58c", 40);
    for (const e of this.s.enemies) {
      if (e.hp > 0 && this.isDead(e) && this.lit(e.x, e.y)) this.s.damageEnemy(e, RAISE_BURN * 2, 0, 0);
    }
  }

  private stepLight(): void {
    if (this.raised > 0) this.raised--;
    if (this.gutterIn === GUTTER_WARN && !this.raised) {
      this.s.soundAt("fire-sputter", this.s.hero);
      if (!this.warned) this.s.banner("THE LANTERN GUTTERS · THEY MOVE IN THE DARK", this.accent);
      this.warned = true;
    }
    if (this.gutterIn === 0 && this.s.enemies.some(e => this.isDead(e))) this.s.soundAt("amb-cave-groan", this.s.hero, 0.6);
  }

  // ── The dead ───────────────────────────────────────────────────────────────

  /** Shades fly and Garmr lives: neither minds the light. */
  isDead(e: Enemy): boolean { return e.breed === "draugr" || e.breed === "wight"; }

  /** They make up in haste for what the light costs them. */
  override spawn(...args: Parameters<RoomRealm["spawn"]>): Enemy {
    const e = super.spawn(...args);
    if (this.isDead(e)) e.speed *= DARK_HASTE;
    return e;
  }

  /** It only stands and watches, until it is struck. */
  get bearerWatches(): boolean { return !!this.bearer && this.bearer.hp === this.bearer.maxHp; }

  private stepDead(): void {
    for (const e of this.s.enemies) {
      if (!this.isDead(e) || e.hp <= 0) continue;
      if (e === this.bearer && this.bearerWatches) {
        e.lost = true;
        this.s.asNearest(e.x, e.y, () => { e.yaw = Math.atan2(this.s.hero.x - e.x, this.s.hero.y - e.y); });
        continue;
      }
      const lit = this.lit(e.x, e.y), was = e.lost;
      e.lost = lit;
      e.guard = lit ? LIT_GUARD : undefined;
      if (lit) {
        e.windup = 0;
        if (this.raised && this.raised % 30 === 0) this.s.damageEnemy(e, RAISE_BURN, 0, 0);
      } else if (was) e.aggroTimer = 200;
      // Left in the dark they lie down for good: nothing calls them up twice.
      if (e.kind === "skeleton") (e.brain as SkeletonBrain).rises = 0;
    }
  }

  protected override onEnter(room: number): void {
    if (room === 1) {
      // Of no room, so the way on doesn't wait for it.
      this.bearer = this.spawn("d", this.at("z")[0], -1);
      this.bearer.hp = this.bearer.maxHp = Math.round(this.bearer.maxHp * 1.8);
    } else if (room === 3) this.spawnBoss(GARMR, 0.85);
    else if (room === 4) {
      this.r.pact = this.pack ? "wood" : "fire";
      this.s.banner(this.pack ? "YOU CARRY YOUR OLD PACK · HEL KNOWS IT" : "YOU COME WITH EMPTY HANDS · FIRE COSTS LESS", "#e6c8ff");
    }
  }

  protected override onKill(e: Enemy): void {
    if (e !== this.bearer) return;
    this.pack = true;
    this.s.events.push("boon");
    this.s.banner("YOUR LOST PACK · +4 WOOD AT HEL'S TABLE", "#e6b78c");
  }

  // ── The ferry ──────────────────────────────────────────────────────────────

  /** Only the water under the ferry can be stood on. */
  private moor(): void {
    let changed = false;
    for (const at of this.at("f")) {
      const key = caveTileKey(at.x, at.y), open = Math.abs(at.y - this.ferry.y) < FERRY_HALF + 1;
      if (open === !this.pits.has(key)) continue;
      changed = true;
      if (open) this.pits.delete(key);
      else this.pits.add(key);
    }
    if (changed) this.reroute();
  }

  get aboard(): boolean {
    const h = this.s.hero, f = this.ferry;
    return Math.abs(h.y - f.y) <= FERRY_HALF && Math.abs(h.x - f.x) <= 31;
  }

  /** The bells that would call the ferry: those on a bank it is neither at nor bound for. */
  private get bells(): StageMark[] {
    const f = this.ferry;
    return this.at("B").filter(at => {
      const bank = at.y > f.north ? f.north : f.south;
      return f.y !== bank && f.to !== bank;
    });
  }

  private stepFerry(): void {
    // It waits for everyone on their feet.
    const f = this.ferry, on = !this.any(() => !this.aboard);
    // Over the river: whoever is still on the other bank stays there, and the way on doesn't wait for them.
    if (this.reached === 2 && !this.any(() => this.s.hero.y <= f.north + FERRY_HALF)) {
      for (const e of this.s.enemies) if (e.y < f.south) this.leaveBehind(e);
    }
    if (!on) { f.aboard = 0; f.carried = false; }
    if (f.y !== f.to) {
      const riders: { y: number }[] = [];
      this.s.eachPlayer(() => { if (this.aboard) riders.push(this.s.hero); });
      const dy = Math.max(-FERRY_PACE, Math.min(FERRY_PACE, f.to - f.y));
      f.y += dy;
      this.moor();
      // Whoever is on it is carried, a fallen friend too.
      riders.forEach(h => { h.y = Math.max(f.y - 13, Math.min(f.y + 13, h.y + dy)); });
      if (this.r.t % 60 === 0) this.s.soundAt("step-water", { x: f.x, y: f.y }, 0.7);
      if (f.y === f.to) { f.carried = on; this.s.soundAt("impact-wood", { x: f.x, y: f.y }); }
      return;
    }
    if (!on || f.carried || ++f.aboard < FERRY_WAIT) return;
    f.to = f.y === f.north ? f.south : f.north;
  }

  // ── Garmr ──────────────────────────────────────────────────────────────────

  private stepGarmr(): void {
    const e = this.boss, [post] = this.at("X");
    if (!e || e.hp <= 0 || this.fed) return;
    const dx = e.x - post.x, dy = e.y - post.y, d = Math.hypot(dx, dy);
    if (d <= CHAIN) return;
    Object.assign(e, { x: post.x + (dx / d) * CHAIN, y: post.y + (dy / d) * CHAIN });
    if (this.r.t % 40 === 0) this.s.soundAt("impact-stone", e, 0.6);
  }

  private feed(): void {
    const e = this.boss!;
    this.fed = true;
    this.s.enemies.splice(this.s.enemies.indexOf(e), 1);
    this.leaveBehind(e);
    this.s.events.push("trade");
    this.s.banner("GARMR TAKES THE EMBER AND LIES DOWN", "#ffd58c");
  }

  override uses(): RealmUse[] {
    return this.bells.map(at => ({ at, reach: BELL_REACH, prompt: () => ({ label: "RING FOR THE FERRY", can: true, act: () => {
      const f = this.ferry;
      f.to = this.s.hero.y > f.north ? f.north : f.south;
      this.s.soundAt("ferry-bell", this.s.hero);
      this.pop("THE FERRY COMES", this.s.hero, "#9b8ac4", 60);
    } }) }));
  }

  protected override offer(): RealmPrompt | null {
    const bell = super.offer();
    if (bell) return bell;
    if (this.here === 3 && this.boss && this.boss.hp > 0 && !this.fed) return this.price("GIVE HIM EMBER", GARMR_PRICE, () => this.feed());
    if (this.here === 4 || this.raised) return null;
    return this.price("RAISE LANTERN", RAISE_COST, () => this.raise());
  }

  protected override rule(): void {
    this.stepLight();
    this.stepDead();
    this.stepFerry();
    this.stepGarmr();
  }
}
