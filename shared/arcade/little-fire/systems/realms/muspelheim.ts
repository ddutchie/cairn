/**
 * Muspelheim, the realm of fire (Act IV, day 10): the rising realm.
 *
 * Here the lantern fills instead of emptying, and bursts if it stays full.
 * Venting sparks lets the heat out and is the best weapon in the realm, so the
 * hero wants to run hot, but not too hot. Lava comes and goes over the low
 * ground on a steady beat. Surtr does not fight to be beaten: he brings his
 * sword down until it sticks, and the hero must vent into it, three times over.
 */
import type { CaveBossProfile } from "../../cave-boss";
import type { StageMark } from "../../stage-plan";
import { EMBER_MAX } from "../../tuning";
import type { Enemy } from "../../sim";
import type { RealmCtx, RealmState } from "../realm";
import { type RealmPlan, type RealmPrompt, RoomRealm } from "../realm-rooms";

/** Heat gained a tick everywhere, and on top of it beside a vent. */
export const MUSPEL_GAIN = 0.55 / 60;
export const VENT_GAIN = 3.2 / 60;
export const VENT_SPARK_COST = 6;
export const VENT_MIN = VENT_SPARK_COST + 4;
/** How long a full lantern holds before it bursts. */
export const FLARE_LIMIT = 90;
/** How near a vent heats the lantern, and how far vented sparks reach. */
export const VENT_REACH = 32;
export const BLAST_REACH = 80;
const BLAST_DAMAGE = 58;
/** The lava's beat over low ground: a period, how long it stays up, and the warning before it comes. */
export const TIDE_PERIOD = 540;
export const TIDE_UP = 170;
export const TIDE_WARN = 70;
/** The causeway's slabs keep a quicker one, each half while the other is dry. */
export const SLAB_PERIOD = 340;
export const SLAB_UP = 130;
/** Surtr's test: the wait before each blow, its warning, and how long the blade then stays stuck. */
export const CUT_WARN = 82;
const CUT_REST = 80, CUT_STUCK = 300;
export const CUT_HALF = 14;
const CUTS_WANTED = 3;
/** A cinder brute goes off this long after it falls. */
const FUSE = 46, FUSE_REACH = 36;

export const MUSPELHEIM: RealmPlan = {
  farewell: { name: "SURTR", lines: ["YOU CARRIED THE HEAT AND HELD IT.", "FEW CROSS MY FIELD UNBURNT."] },
  style: { floor: [66, 74, 90], wall: [48, 42, 50], trim: [112, 126, 150], prop: "crystal" },
  sunk: { w: 1 },
  foes: {
    i: { kind: "imp", breed: "magma" },
    m: { kind: "crawler", breed: "magma" },
    h: { kind: "brute", breed: "cinder", hp: 0.8 },
    s: { kind: "spitter", breed: "magma" },
    b: { kind: "bat", breed: "magma" },
  },
  props: {
    V: {}, K: {}, C: {}, D: { foot: [3, 3] }, B: { foot: [1, 1] }, N: { foot: [1, 1], tall: true }, L: { foot: [1, 1] },
  },
  rooms: [
    { name: "THE ASH SHORE", raw: true, later: "m",
      gossip: ["YOUR LANTERN IS FILLING UP.", "VENT IT BEFORE IT VENTS YOU."],
      rows: [
      "         ###         ",
      "    .............    ",
      "   ...............   ",
      "  .m..V..........m.  ",
      "  ............N....  ",
      "  ..N...........N..  ",
      "   ......i.i......   ",
      "   .....B...B....    ",
      "    .............    ",
      "    ...i.......o     ",
      "   ...........       ",
      "   ..D.....N..       ",
      "    ..........       ",
      "      .......        ",
      "       ..@....       ",
      "        ...R..       ",
      "         ....        ",
    ] },
    { name: "THE VENT FIELD", raw: true, later: "m",
      gossip: ["THE LOW CRUST FLOODS.", "THE CRACKS GLOW FIRST."],
      rows: [
      "           ###           ",
      "      .............      ",
      "    .....N.......m...    ",
      "   ...V.........N..V..   ",
      "   ......h.....h......   ",
      "   ..N................   ",
      "   ........N..N.....m.   ",
      "   ....V.......V......   ",
      "   ...................   ",
      "   ..m...i.....i...N..   ",
      "    ....N.......N....    ",
      "    ........V........    ",
      "     .o...........o.     ",
      "        .........        ",
      "          .....          ",
    ] },
    { name: "THE GLASS TERRACES",
      gossip: ["HALF THE SLABS SINK AT A TIME.", "I RUN ON THE OTHER HALF."],
      rows: [
      "          ###              ",
      "    .............          ",
      "   ......h........wwww     ",
      "   .222.......wwwwwwwwww   ",
      "   .3s3..N..wwwwwww...ww   ",
      "   .333.....wwwwwww.C.ww   ",
      "   .222...wwwwwwwww...ww   ",
      "   .111..wwwwwmwwwwwwww    ",
      "   ......wwwwwwwwwwwww     ",
      "   ..N....wwwwwwwwww       ",
      "   .222.....wwwwww..       ",
      "   .3s3.......V......      ",
      "   .222........i....       ",
      "   .111...i....i....       ",
      "    ..o..........o.        ",
      "        .......            ",
      "         .....             ",
    ] },
    { name: "THE SINKING CAUSEWAY",
      gossip: ["YOU CANNOT KILL SURTR.", "WAIT FOR HIS BLADE TO STICK."],
      rows: [
      "          ###          ",
      "       .........       ",
      "       .s.....s.       ",
      "       .........       ",
      "  ~~~~~SSSSSSSSS~~~~~  ",
      "  ~~~~~SSSSSSSSS~~~~~  ",
      "  ~~~~~SSSSSSSSS~~~~~  ",
      "  ~~~~~SSSSSSSSS~~~~~  ",
      "  ~~~~~SSSSSSSSS~~~~~  ",
      "  ~~~~~.........~~~~~  ",
      "  ~~~~~.o..b..o.~~~~~  ",
      "  ~~~~~SSSSSSSSS~~~~~  ",
      "  ~~~~~SSSSSSSSS~~~~~  ",
      "  ~~~~~SSSSSSSSS~~~~~  ",
      "  ~~~~~SSSSSSSSS~~~~~  ",
      "       .b.....b.       ",
      "       .........       ",
      "         .....         ",
    ] },
    { name: "SURTR'S COURT", rows: [
      "  ~~~~~~~~~~~~~~~~~~~~~  ",
      "  ~~~~~~~~~~~~~~~~~~~~~  ",
      "  ~~~~~~~~~~~~~~~~~~~~~  ",
      "  ..........K..........  ",
      "  .....................  ",
      "  ..V...............V..  ",
      "  .....................  ",
      "  .....................  ",
      "  .....................  ",
      "  .....................  ",
      "  .....................  ",
      "  .....................  ",
      "   ..L...i.....i...L..   ",
      "     .o...........o.     ",
      "        .........        ",
      "          .....          ",
    ] },
  ],
};

/** How Surtr is drawn: he never stands on the stage. */
export const SURTR: CaveBossProfile = {
  index: 0, variant: 0, name: "Surtr", color: "#ff5a1e", move: "slam", look: "surtr", reach: 60, recovery: 60, speed: 0, windup: CUT_WARN,
};

/** Ground one of his blows covers: half extents round a middle. */
export interface Cut { x: number; y: number; hx: number; hy: number }

export class Muspelheim extends RoomRealm {
  /** Brutes about to go off. */
  readonly fuses: { x: number; y: number; z: number; t: number }[] = [];
  readonly surtr = { phase: "rest" as "rest" | "wind" | "stuck" | "done", t: CUT_REST, passed: 0, /** Blows left before one sticks. */ swings: 0, x: 0, cuts: [] as Cut[] };
  private chase = 0;

  constructor(s: RealmCtx, r: RealmState) {
    super(s, r, MUSPELHEIM);
    r.flareTicks = r.flares = 0;
  }

  override get accent(): string { return "#ff8a4a"; }
  override get fuelName(): string { return "HEAT"; }
  /** Beside a vent, the lantern fills fast. */
  get byVent(): boolean { return this.any(() => !!this.nearest("V", VENT_REACH)); }
  override get drain(): number { return -(MUSPEL_GAIN + (this.byVent ? VENT_GAIN : 0)); }

  protected override onEnter(room: number): void {
    if (room === 2) this.s.offerVault(this.at("C")[0]);
  }

  // ── The lava's beat ────────────────────────────────────────────────────────

  /** Ticks until the lava covers a low tile. Zero while it does, Infinity on ground it never reaches. */
  tideIn(char: string, at: StageMark): number {
    if (char === "w") return Math.max(0, TIDE_PERIOD - TIDE_UP - (this.r.t % TIDE_PERIOD));
    if (char !== "S") return Infinity;
    const t = (this.r.t + (at.x < 0 ? 0 : SLAB_PERIOD / 2)) % SLAB_PERIOD;
    return Math.max(0, SLAB_PERIOD - SLAB_UP - t);
  }

  /** The low tile under a spot, if it is one, and how long it stays dry. */
  tideAt(x: number, y: number): number {
    for (const char of "wS") {
      for (const at of this.at(char)) if (Math.abs(at.x - x) <= 6 && Math.abs(at.y - y) <= 6) return this.tideIn(char, at);
    }
    return Infinity;
  }

  // ── Heat ───────────────────────────────────────────────────────────────────

  protected override offer(): RealmPrompt {
    const can = this.r.ember >= VENT_MIN;
    const blade = this.surtr.phase === "stuck" && this.byBlade;
    return {
      label: can ? `VENT SPARKS · -${VENT_SPARK_COST}` : `TOO COLD TO VENT · ${VENT_MIN}`, can, act: () => this.vent(),
      hint: blade ? "INTO THE BLADE!" : undefined,
    };
  }

  private vent(): void {
    const { hero, enemies } = this.s, r = this.r;
    r.ember -= VENT_SPARK_COST;
    r.ventAt = r.t;
    r.flareTicks = 0;
    this.s.burst(hero.x, hero.y, hero.z + 12, "#ff7248", 22);
    this.s.events.push("fire-sputter");
    if (!this.s.calm) this.s.shake = Math.max(this.s.shake, 2);
    for (const e of enemies) {
      const dx = e.x - hero.x, dy = e.y - hero.y, d = Math.hypot(dx, dy) || 1;
      if (e.hp > 0 && d <= BLAST_REACH) this.s.damageEnemy(e, BLAST_DAMAGE, (dx / d) * 3, (dy / d) * 3);
    }
    this.pop(`-${VENT_SPARK_COST} HEAT`, hero, "#ffb347", 45);
    if (this.surtr.phase === "stuck" && this.byBlade) this.coolBlade();
  }

  private stepHeat(): void {
    if (this.met) return;
    const r = this.r;
    r.ember = Math.min(EMBER_MAX, r.ember);
    if (r.ember < EMBER_MAX) { r.flareTicks = 0; return; }
    r.flareTicks = (r.flareTicks ?? 0) + 1;
    if (r.flareTicks === 1) {
      r.flares = (r.flares ?? 0) + 1;
      this.s.events.push("lantern-flare");
      this.s.banner("LANTERN FLARING · VENT SPARKS!", "#ff4d4d");
      if (!this.s.calm) this.s.shake = Math.max(this.s.shake, 3);
      // The flare draws something out of the lava.
      if (this.chase < 3) {
        this.chase++;
        const front = this.rooms[Math.max(0, this.reached)];
        this.s.asNearest(0, front.y0, () => {
          const h = this.s.hero, a = this.s.rand() * Math.PI * 2, x = h.x + Math.cos(a) * 54, y = h.y + Math.sin(a) * 54;
          if (this.s.canWalkTo(x, y, false)) this.spawn("i", { x, y, z: this.s.surfaceZ(x, y) }, Math.max(0, this.reached)).aggroTimer = 200;
        });
      }
    }
    if (r.flareTicks >= FLARE_LIMIT) this.ended = "out";
  }

  /** Ticks the full lantern has been flaring. */
  get flaring(): number { return this.r.flareTicks ?? 0; }

  // ── Fuses, and lava on the feet ────────────────────────────────────────────

  protected override onKill(e: Enemy): void {
    if (e.breed !== "cinder") return;
    this.fuses.push({ x: e.x, y: e.y, z: this.s.surfaceZ(e.x, e.y), t: FUSE });
    this.s.soundAt("foe-titan-tell", e, 0.7);
  }

  private stepFuses(): void {
    for (let i = this.fuses.length - 1; i >= 0; i--) {
      const fuse = this.fuses[i];
      if (--fuse.t > 0) continue;
      this.fuses.splice(i, 1);
      this.s.burst(fuse.x, fuse.y, fuse.z + 8, "#ffb03a", 26);
      this.s.soundAt("blow-burst", fuse);
      if (!this.s.calm) this.s.shake = Math.max(this.s.shake, 3);
      this.s.eachStanding(() => { if (this.near(fuse, FUSE_REACH)) this.s.strikeHero(18, 4); });
      for (const e of this.s.enemies) {
        if (e.hp > 0 && Math.hypot(e.x - fuse.x, e.y - fuse.y) <= FUSE_REACH + 6) this.s.damageEnemy(e, 90, 0, 0);
      }
    }
  }

  private stepLava(): void {
    const { enemies } = this.s;
    if (this.r.t % 24) return;
    this.s.eachStanding(() => {
      const { hero } = this.s;
      if (this.tideAt(hero.x, hero.y) !== 0) return;
      this.r.ember += 1.5;
      this.pop("LAVA!", hero, "#ff7a3a", 30);
      this.s.strikeHero(9, 2);
    });
    if (this.s.allDown) return;
    // What is born of it doesn't mind it. Brutes do.
    for (const e of enemies) if (e.hp > 0 && e.breed === "cinder" && this.tideAt(e.x, e.y) === 0) this.s.damageEnemy(e, 14, 0, 0);
  }

  // ── Surtr's test ───────────────────────────────────────────────────────────

  get court() { return this.rooms[this.rooms.length - 1]; }
  protected override settled(room: number): boolean {
    return room < this.rooms.length - 1 || this.surtr.phase === "done";
  }

  /** The hero stands within reach of the stuck blade. */
  get byBlade(): boolean {
    const h = this.s.hero;
    return this.surtr.cuts.slice(0, 1).some(cut => Math.abs(h.x - cut.x) <= cut.hx + 26 && Math.abs(h.y - cut.y) <= cut.hy + 20);
  }

  private aim(): Cut[] {
    const h = this.s.hero, { y0 } = this.court, south = y0 + 30, north = y0 + 156;
    const down = (x: number): Cut => ({ x: Math.max(-112, Math.min(112, x)), y: (south + north) / 2, hx: CUT_HALF, hy: (north - south) / 2 });
    const cuts = [down(h.x)];
    if (this.surtr.passed === 1) cuts.push(down(h.x + 58), down(h.x - 58));
    // The last one sweeps the whole court across, where the hero stands.
    if (this.surtr.passed === 2) cuts.push({ x: 0, y: h.y, hx: 126, hy: 15 });
    return cuts;
  }

  static within(cut: Cut, x: number, y: number, pad = 0): boolean {
    return Math.abs(x - cut.x) <= cut.hx + pad && Math.abs(y - cut.y) <= cut.hy + pad;
  }

  private readonly stepSurtr = (): void => {
    const su = this.surtr, last = this.rooms.length - 1, h = this.s.hero;
    // Only a hero on the court itself is tested.
    if (this.reached < last || su.phase === "done" || h.y < this.court.y0 + 26) return;
    su.t--;
    if (su.phase === "rest") {
      su.x += (h.x - su.x) * 0.03;
      if (su.t > 0) return;
      su.cuts = this.aim();
      Object.assign(su, { phase: "wind", t: CUT_WARN });
      this.s.soundAt("foe-titan-tell", { x: su.x, y: this.court.y1 });
      return;
    }
    if (su.phase === "wind") {
      su.x += (su.cuts[0].x - su.x) * 0.09;
      if (su.t > 0) return;
      const sticks = su.swings <= 0;
      Object.assign(su, sticks ? { phase: "stuck", t: CUT_STUCK } : { phase: "rest", t: 40, swings: su.swings - 1 });
      if (!this.s.calm) this.s.shake = Math.max(this.s.shake, 7);
      for (const cut of su.cuts) this.s.burst(cut.x, Math.min(cut.y, h.y + 20), 6, "#ff8a3a", 18);
      this.s.soundAt("blow-fire", { x: su.cuts[0].x, y: h.y });
      this.s.eachStanding(() => {
        const { hero } = this.s;
        if (!su.cuts.some(cut => Muspelheim.within(cut, hero.x, hero.y))) return;
        this.s.knockHeroDown(hero.x + 1, hero.y + 20);
        this.s.strikeHero(24, 7);
      });
      if (sticks) this.s.banner(su.passed ? "THE BLADE IS STUCK · VENT INTO IT" : "THE BLADE IS STUCK · STAND BY IT AND VENT", this.accent);
      return;
    }
    // Stuck: it glows until the hero cools it, or he pulls it free and tries again.
    if (su.t > 0) return;
    Object.assign(su, { phase: "rest", t: CUT_REST, swings: su.passed });
    this.r.ember += 3;
    this.s.banner("SURTR PULLS IT FREE", this.accent);
  };

  private coolBlade(): void {
    const su = this.surtr;
    su.passed++;
    this.s.burst(su.cuts[0].x, this.s.hero.y, 10, "#bfe4ff", 30);
    this.s.events.push(su.passed < CUTS_WANTED ? "boon" : "sting-victory");
    this.pop(`THE BLADE COOLS · ${su.passed}/${CUTS_WANTED}`, this.s.hero, "#bfe4ff", 80);
    if (su.passed >= CUTS_WANTED) {
      Object.assign(su, { phase: "done", t: 0 });
      this.s.banner("SURTR BOWS HIS HEAD · TAKE THE COAL", "#ffd58c");
      return;
    }
    Object.assign(su, { phase: "rest", t: CUT_REST + 50, swings: su.passed });
    for (const side of [-1, 1]) this.spawn(su.passed > 1 ? "m" : "i", { x: side * 90, y: this.court.y0 + 120, z: 0 }, this.rooms.length - 1).aggroTimer = 200;
  }

  protected override rule(): void {
    this.stepHeat();
    this.stepFuses();
    this.stepLava();
    // He tests whoever stands nearest him.
    this.s.asNearest(this.surtr.x, this.court.y1, this.stepSurtr);
  }
}
