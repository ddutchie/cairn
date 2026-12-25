/**
 * Svartalfheim, the dwarf forges (Act III, day 7): the spending realm.
 *
 * Fuel is a currency here. Lighting a cold forge costs ember and powers its
 * room: the way on opens, bridges come down, the grates in the floor heat and
 * the drop hammers start. A husk's plate only softens over a hot grate or under
 * a hammer, and the Smith's unfinished giant only over a channel the hero pays
 * to fill, so what is spent on fighting is not carried home.
 */
import type { CaveBossProfile } from "../../cave-boss";
import type { HuskBrain } from "../../foes";
import { EMBER_DRAIN } from "../../tuning";
import type { StageMark } from "../../stage-plan";
import type { RealmCtx, RealmState } from "../realm";
import { type RealmPlan, type RealmUse, RoomRealm } from "../realm-rooms";

export interface ForgeSpec { char: string; name: string; cost: number; score: number; note?: string }

/** The four forges by mark. The last two stand in one room: either opens it. */
export const FORGES: readonly ForgeSpec[] = [
  { char: "F", name: "IRON HEARTH", cost: 3, score: 80 },
  { char: "B", name: "BELLOWS FORGE", cost: 3, score: 80 },
  { char: "M", name: "GATE FORGE", cost: 3, score: 80, note: "THE PLAIN WAY ON" },
  { char: "N", name: "RUNE FORGE", cost: 6, score: 140, note: "+10 FIRE AT HOME · IT WAKES MORE HUSKS" },
];
export const VAULT_COST = 4;
export const CHANNEL_COST = 2;
/** How long a filled channel runs, and how wide it is. */
export const CHANNEL_TICKS = 60 * 12;
export const CHANNEL_REACH = 34;
/** Drop hammers: the beat, the warning before each blow, and what is under one. */
export const HAMMER_PERIOD = 170;
export const HAMMER_WARN = 46;
export const HAMMER_REACH = 15;
/** Ticks plate stays soft once heated. */
const SOFT_TICKS = 150;
const FORGE_REACH = 34;

export const SVARTALFHEIM: RealmPlan = {
  farewell: { name: "THE MASTER SMITH", lines: ["YOU KEPT MY FORGES HOT.", "TAKE IRON HOME FOR YOUR FIRE."] },
  style: { floor: [62, 63, 74], wall: [72, 71, 84], trim: [186, 136, 74], prop: "relic" },
  foes: {
    i: { kind: "imp", breed: "forge", damage: 0.75 },
    h: { kind: "husk", damage: 0.75 },
    s: { kind: "spitter", breed: "forge", damage: 0.7 },
    b: { kind: "bat", breed: "spark", damage: 0.6 },
    j: { kind: "husk", damage: 0.75 },
  },
  props: {
    F: { foot: [3, 1], tall: true }, B: { foot: [3, 1], tall: true }, M: { foot: [3, 1], tall: true }, N: { foot: [3, 1], tall: true },
    K: {}, A: {}, Q: { foot: [1, 1] }, C: {}, L: { tall: true }, W: { foot: [3, 1], tall: true },
  },
  rooms: [
    { name: "THE ORE ROAD", raw: true, later: "h",
      gossip: ["THE HUSKS ARE THICK-SKINNED.", "HEAT FIXES THAT. SO DO HAMMERS."],
      rows: [
      "      ###      ",
      "   .........   ",
      "  .F.........  ",
      "  .........h.  ",
      "  ...HHH.....  ",
      "  ...HHH..Q..  ",
      "  .i.....i...  ",
      "  ..o........  ",
      "    .......    ",
      "     .i...     ",
      "     .....     ",
      "    Q......    ",
      "     .....     ",
      "    ..@....    ",
      "    ....R..    ",
      "     .....     ",
    ] },
    { name: "THE HALL OF IRON", later: "b",
      gossip: ["THERE IS A DROP AHEAD, AND A VAULT.", "THE SERPENT LIKES THE DROP."],
      rows: [
      "          ###          ",
      "   ....B............   ",
      "   33...........333.   ",
      "   3s...........3s3.   ",
      "   22...........222.   ",
      "   11...HHHHHHH.111.   ",
      "   .....HHHHHHH.....   ",
      "   ..P..HHHHHHH..P..   ",
      "   ...h....T....h...   ",
      "   .................   ",
      "   ..P..T.....T..P..   ",
      "   .....i.....i.....   ",
      "   .o.b.........b.o.   ",
      "        .......        ",
      "         .....         ",
    ] },
    { name: "THE BELLOWS SHAFT", later: "b",
      gossip: ["TWO FORGES, ONE LANTERN.", "THE EAGLE SAYS YOU WILL DITHER."],
      rows: [
      "              ###              ",
      "         ...........           ",
      "        ...j.....j...          ",
      "        ...HHHHHHH...          ",
      "        ~~~~~~===~~~~          ",
      "        ~~~~~~===~~~~          ",
      "        ~~~~~~===~~~~          ",
      " LCL    .............          ",
      " ...    .P.W.......P.          ",
      " ...+....b.........b.          ",
      " ...    ......i......          ",
      "        ...___...___.          ",
      "        .o.___.i.___.          ",
      "           .......             ",
      "            !!!!!              ",
      "            .....              ",
      "            .....              ",
    ] },
    { name: "THE TWIN FORGES", later: "s",
      gossip: ["THE NEXT ONE WAS NEVER FINISHED.", "LURE IT OVER THE HOT CHANNELS."],
      rows: [
      "          ###          ",
      "    ...............    ",
      "   .333.......P.....   ",
      "   .3N3.........M...   ",
      "   .333...HHH.......   ",
      "   .222...HHH....h..   ",
      "   .111.............   ",
      "   ..h......T.......   ",
      "   .s..P.......P..s.   ",
      "   ......HHHHH......   ",
      "   .......i.i.......   ",
      "   .o.....T........o   ",
      "        .......        ",
      "         .....         ",
    ] },
    { name: "THE FOUNDRY FLOOR",
      gossip: ["THE SMITH SAW ALL OF THAT.", "BE NICE ABOUT THE ANVIL."],
      rows: [
      "           ###           ",
      "      .............      ",
      "    .................    ",
      "   .....U.......U.....   ",
      "   ...................   ",
      "   ..P.............P..   ",
      "   .........X.........   ",
      "   ...................   ",
      "   ...................   ",
      "   ..P.............P..   ",
      "   .....U.......U.....   ",
      "   ...................   ",
      "    o...............o    ",
      "       ...........       ",
      "          .....          ",
    ] },
    { name: "THE MASTER SMITH", rows: [
      "     .......     ",
      "   A...K....Q    ",
      "   ..........    ",
      "   ..........    ",
      "     .......     ",
      "       ...       ",
    ] },
  ],
};

export const UNFINISHED: CaveBossProfile = {
  index: 0, variant: 0, name: "The Unfinished", color: "#ff9440", move: "slam", look: "unfinished",
  reach: 56, recovery: 50, speed: 0.82, windup: 54,
};

/** What gets through its plate cold, and over a running channel. */
const COLD_PLATE = 0.3, SOFT_PLATE = 1.25;

export class Svartalfheim extends RoomRealm {
  /** Forges burning, by mark. */
  readonly lit = new Set<string>();
  /** Ticks each channel still runs, by its place in `at("U")`. */
  readonly channels: number[] = this.at("U").map(() => 0);
  vaultOpen = false;
  private soft = 0;
  private told = false;

  constructor(s: RealmCtx, r: RealmState) { super(s, r, SVARTALFHEIM); }

  override get accent(): string { return "#ffa85c"; }
  override get drain(): number { return this.warm ? 0 : EMBER_DRAIN; }
  override get warm(): boolean {
    return FORGES.some(f => this.lit.has(f.char) && this.near(this.at(f.char)[0], 40));
  }

  forgeIn(room: number): ForgeSpec | undefined {
    return FORGES.find(f => this.lit.has(f.char) && this.roomAt(this.at(f.char)[0].y) === room);
  }

  /** Whether a room's forge burns: its grates are hot and its hammers fall. */
  powered(room: number): boolean {
    // The shaft runs on the Hall's bellows once its winch has let the bridge down.
    return !!this.forgeIn(room) || (room === 2 && !!this.gateOf(2, "=")?.open);
  }

  protected override gateReady(room: number): boolean {
    return room >= 4 || this.powered(room);
  }

  protected override onEnter(room: number): void {
    if (room === 4) this.spawnBoss(UNFINISHED, 1.4);
  }

  /** Ticks until a hammer falls. They go one after another, so there is always a way through. */
  hammerIn(i: number, at: StageMark): number {
    if (!this.powered(this.roomAt(at.y))) return Infinity;
    return HAMMER_PERIOD - 1 - ((this.r.t + i * 57) % HAMMER_PERIOD);
  }

  onHotGrate(x: number, y: number): boolean {
    return this.at("H").some(at => Math.abs(at.x - x) <= 9 && Math.abs(at.y - y) <= 9 && this.powered(this.roomAt(at.y)));
  }

  override uses(): RealmUse[] {
    const out: RealmUse[] = [];
    for (const f of FORGES) {
      const at = this.at(f.char)[0], room = this.roomAt(at.y);
      if (this.lit.has(f.char) || this.forgeIn(room)) continue;
      out.push({ at, reach: FORGE_REACH, prompt: () => this.price(f.name, f.cost, () => this.light(f, at), f.note) });
    }
    const winch = this.at("W")[0], bridge = this.gateOf(2, "=");
    if (bridge && !bridge.open) {
      out.push({ at: winch, reach: FORGE_REACH, prompt: () => this.price("LOWER THE BRIDGE", CHANNEL_COST, () => {
        this.openGate(bridge);
        this.pop("THE GRATES HEAT", winch);
      }) });
    }
    const vault = this.gateOf(2, "+");
    if (vault && !vault.open) {
      out.push({ at: vault, reach: 30, prompt: () => this.price("OPEN THE VAULT", VAULT_COST, () => {
        this.openGate(vault);
        this.vaultOpen = true;
        this.s.offerVault(this.at("C")[0]);
      }, "SEALED BY THE SMITH · GEAR INSIDE") });
    }
    if (this.boss && this.boss.hp > 0) this.at("U").forEach((at, i) => {
      if (this.channels[i]) return;
      out.push({ at, reach: 24, prompt: () => this.price("FILL THE CHANNEL", CHANNEL_COST, () => {
        this.channels[i] = CHANNEL_TICKS;
        this.s.soundAt("channel-pour", at);
        if (!this.told) this.s.banner("LURE IT OVER THE HOT IRON", this.accent);
        this.told = true;
      }) });
    });
    return out;
  }

  private light(f: ForgeSpec, at: StageMark): void {
    this.lit.add(f.char);
    this.s.burst(at.x, at.y - 8, at.z + 18, "#ffa85c", 18);
    this.s.soundAt("forge-light", at);
    this.s.addScore(f.score);
    // What the fire costs the lantern, it gives back as rest.
    this.mend(0.2);
    this.pop(`${f.name} LIT`, at, "#ffd58c", 60);
    if (f.char === "N") {
      const room = this.roomAt(at.y);
      for (const spot of this.at("H").filter(h => this.roomAt(h.y) === room).slice(0, 2)) {
        this.spawn("h", { ...spot, y: spot.y + 40 }, room).aggroTimer = 200;
      }
      this.s.banner("THE RUNE FORGE WAKES ITS GUARDS", this.accent);
    }
  }

  protected override rule(): void {
    const { enemies } = this.s;
    for (const e of enemies) {
      if (e.kind !== "husk" || e.hp <= 0) continue;
      const brain = e.brain as HuskBrain;
      if (!this.onHotGrate(e.x, e.y)) continue;
      if (!brain.soft) this.pop("PLATE SOFTENS", e, "#ffb066");
      brain.soft = SOFT_TICKS;
    }
    this.at("T").forEach((at, i) => {
      if (this.hammerIn(i, at) !== 0) return;
      const heard = this.near(at, 220);
      if (heard) this.s.soundAt("blow-hammer", at, 0.6);
      if (heard && !this.s.calm) this.s.shake = Math.max(this.s.shake, 1.6);
      this.s.burst(at.x, at.y, at.z + 3, "#ffb066", 8);
      for (const e of enemies) {
        if (e.hp <= 0 || Math.hypot(e.x - at.x, e.y - at.y) > HAMMER_REACH + 3) continue;
        if (e.kind === "husk") (e.brain as HuskBrain).soft = SOFT_TICKS;
        this.s.damageEnemy(e, 34, 0, 0);
      }
      this.s.eachStanding(() => { if (this.near(at, HAMMER_REACH) && this.s.hero.dashTimer <= 0) this.s.strikeHero(14, 4); });
    });
    this.channels.forEach((left, i) => {
      if (!left) return;
      this.channels[i]--;
      // The hero can't stand in what melts iron.
      if (this.channels[i] >= CHANNEL_TICKS - 70 || this.r.t % 40) return;
      this.s.eachStanding(() => { if (this.near(this.at("U")[i], CHANNEL_REACH - 6)) this.s.strikeHero(4, 1); });
    });
    const boss = this.boss;
    if (!boss || boss.hp <= 0) return;
    const over = this.at("U").some((at, i) => this.channels[i] > 0 && Math.hypot(boss.x - at.x, boss.y - at.y) <= CHANNEL_REACH);
    if (over) {
      if (!this.soft) this.pop("ITS PLATES SOFTEN", { ...boss, z: boss.z + 26 }, "#ffd36b");
      this.soft = SOFT_TICKS * 2;
    } else if (this.soft) this.soft--;
    boss.guard = this.soft ? SOFT_PLATE : COLD_PLATE;
  }

  /** Whether the giant's plates are glowing. */
  get bossSoft(): boolean { return this.soft > 0; }
}
