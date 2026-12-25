/**
 * The village: a handful of cottages, named after workspace notes, out in one
 * seeded quadrant past the camps. It moves on with the run:
 *
 * - **Standing** (Act I): Bram trades from it.
 * - **Burning** (Act II): at dawn on the act's first day it has burned. Bram
 *   escaped and wanders the rim from then on, and the smouldering ruins are
 *   the act's.
 * - **Remnants** (Act III on): the ruins have gone cold and grass comes back.
 *   Beams nobody salvaged lie there still, safe to take.
 *
 * - Each cottage has smouldering beams: salvage, hit like a tree, that give a
 *   big load of wood but never grow back.
 * - Embers around the beams burn a hero who stands in them, so salvage takes
 *   care. They go cold once Act II is over.
 * - On Act II's nights, raiders favour the ruins' side of the valley.
 *
 * The village stays for the rest of the run, and a save keeps it whole (the
 * workspace's notes may have changed since).
 */
import { BEDS, TRAVEL, HOUSEHOLDS } from "./refuge";
import { mulberry32 } from "../../pixel/terrain";
import { actForDay } from "../acts";
import {
  BEAM_HP, BEAM_WOOD_MIN, BEAM_WOOD_SPREAD, EMBER_DAMAGE, EMBER_TICK, VILLAGE_ACT, VILLAGE_COTTAGES, VILLAGE_RAID_SHARE,
  WOOD_DROP_TTL, WORLD_R,
} from "../tuning";
import type { SimCtx } from "./ctx";

export interface Beam {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  wood: number;
  /** Ticks of shake after a hit, for the renderer. */
  shake: number;
}

export interface Cottage {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** A workspace note's title, shown over the ruin. */
  name: string;
  /** Which ruin shape to draw. */
  variant: number;
  beams: Beam[];
  /** Smouldering ground beside the beams: hurts while the village burns. */
  embers: { x: number; y: number; r: number };
}

export interface Village {
  layout: "longhouse";
  /** Bram moves away, but the market wreck stays where he traded. */
  stall?: { x: number; y: number; z: number };
  /** Burned at Act II's dawn; until then the cottages stand and Bram lives here. */
  burned: boolean;
  refuge?: number[];
  /** Where the raiders come from: the village's bearing from the fire. */
  bearing: number;
  x: number;
  y: number;
  cottages: Cottage[];
  /** The charred sign on the square has been read (Act III on; saved with the village). */
  noteRead?: boolean;
}

/** Close enough to read the charred sign. */
export const RUIN_SIGN_REACH = 22;

/** The charred sign on the village square, found once the ruins have gone cold. */
export function ruinSign(v: Village): { x: number; y: number } {
  return { x: v.x + 9, y: v.y - 7 };
}

/** What the sign says: the first cottage's name, and a line scratched under it. */
export function ruinSignLine(v: Village): string {
  const name = v.cottages[0]?.name ?? "THE VILLAGE";
  return `A CHARRED SIGN IN THE ASHES: ${name} · SCRATCHED UNDER IT: WE WILL COME BACK`;
}

export type VillageCtx = Pick<SimCtx,
  | "addScore" | "banner" | "burst" | "calm" | "canWalkTo" | "cycleTick" | "day" | "endRun" | "events" | "fire" | "hero" | "eachStanding" | "heroChopDamage"
  | "isWater" | "nextId" | "npcs" | "particles" | "phase" | "pops" | "projects" | "pushDrop" | "rand" | "rocks" | "seed" | "shake" | "state"
  | "riverCenterY" | "riverHalfWidth" | "riverSide" | "surfaceZ" | "t" | "trees" | "zoneAt" | "spawnAmbushPack">;

export type VillageStage = "standing" | "burning" | "remnants";

/** Close enough to salvage a beam. */
export const BEAM_REACH = 24;
/** Each cottage variant's half-width, half-depth and wall height. */
export const COTTAGE_SIZES: readonly { hx: number; hy: number; h: number }[] = [
  { hx: 18, hy: 14, h: 23 },
  { hx: 14, hy: 18, h: 22 },
  { hx: 20, hy: 13, h: 24 },
  { hx: 29, hy: 17, h: 28 }, // longhouse
  { hx: 19, hy: 15, h: 21 }, // smithy
  { hx: 17, hy: 14, h: 22 }, // timber yard
];
/** The trodden square around Bram's fire, and the width of its lanes. */
export const SQUARE_R = 40;
const LANE_HALF = 5;
/** Half the road's width from the camp (the valley's own roads are wider, 20). */
const ROAD_HALF = 10;
/** The woods round the camp keep their trees, road or not: they are the hero's first wood. */
const CAMP_WOODS = 200;
/** The village's distance from the fire: well out, past its quadrant's camp. */
const VILLAGE_DIST = 640;
/** The clearing felled around it, and the room it keeps from the wanderers' camps. */
export const CLEARING_R = 164;
const CAMP_ROOM = 230;
/** Cottage and beam ids, clear of `nextId`'s: the village is rebuilt the same from the seed. */
const VILLAGE_IDS = 900_000;

export class VillageSystem {
  village: Village | null = null;
  private emberCd = 0;

  constructor(private readonly ctx: VillageCtx) {}

  reset(): void {
    this.village = null;
    this.dressing = null;
    this.emberCd = 0;
  }

  load(village: Village | null): void {
    this.village = village;
    // Same layout as the seed's, so the same dressing (a load swaps in the saved copy).
    if (village && this.dressing) dressings.set(village, this.dressing);
  }

  get stage(): VillageStage {
    if (!this.village?.burned) return "standing";
    return (actForDay(this.ctx.day)?.number ?? 99) <= VILLAGE_ACT ? "burning" : "remnants";
  }

  /** The embers burn through Act II and go cold after it. */
  get smouldering(): boolean {
    return this.stage === "burning";
  }

  /** The village's fences, gardens and props (derived from its layout; `null` until there is one). */
  dressing: VillageDressing | null = null;

  /** Builds the village with the world (it is the seed's, like the camps). */
  build(): void {
    // The last world's cottages must not block this one's layout.
    this.village = null;
    this.dressing = null;
    const v = this.buildVillage();
    // Laid out as open ground: the gardens sit right against the walls.
    this.village = null;
    this.dressing = villageDressing(v, (x, y) => this.ctx.canWalkTo(x, y) && !this.ctx.isWater(x, y));
    this.village = v;
    this.emberCd = 0;
  }

  /** At Act II's dawn the village has burned. True the moment it does. */
  burnIfDue(): boolean {
    const v = this.village;
    if (!v || v.burned || (actForDay(this.ctx.day)?.number ?? 99) < VILLAGE_ACT) return false;
    v.burned = true;
    // Bandits still linger in the smoldering square during Act II.
    if (this.stage === "burning") this.ctx.spawnAmbushPack(v.x, v.y, ["thief", "imp"]);
    return true;
  }

  /** Where Bram keeps his fire while the village stands (Act I); null once it has burned. */
  get home(): { x: number; y: number } | null {
    const v = this.village;
    return v && !v.burned && actForDay(this.ctx.day)?.number === 1 ? { x: v.x, y: v.y } : null;
  }

  /** Standing cottages are solid; ruins can be walked through. */
  blocks(x: number, y: number): boolean {
    const v = this.village;
    if (!v || Math.abs(x - v.x) > CLEARING_R || Math.abs(y - v.y) > CLEARING_R) return false;
    // The well's stones stand through everything.
    const well = this.dressing?.props.find(p => p.kind === "well");
    if (well && Math.hypot(x - well.x, y - well.y) < WELL_R + 1) return true;
    if (v.burned) return false;
    return v.cottages.some(c => {
      const sz = cottageSize(c);
      return Math.abs(x - c.x) < sz.hx + 1.5 && Math.abs(y - c.y) < sz.hy + 1.5;
    });
  }

  /**
   * Trodden earth: the square round Bram's fire, a lane to each door, and the
   * road out toward the camp. The ground bake draws it as dirt path.
   */
  isGround(x: number, y: number): boolean {
    return villageGroundAt(this.village, this.ctx.fire.x, this.ctx.fire.y, x, y);
  }

  /** The road to a spot must keep to dry ground clear of crags and boulders. */
  private roadClear(x: number, y: number): boolean {
    const { fire } = this.ctx;
    const len = Math.hypot(x - fire.x, y - fire.y);
    for (let d = 60; d < len - SQUARE_R; d += 12) {
      const u = d / len;
      const px = fire.x + (x - fire.x) * u, py = fire.y + (y - fire.y) * u;
      if (this.ctx.isWater(px, py) || !this.ctx.canWalkTo(px, py)) return false;
    }
    return true;
  }

  /**
   * Lays the village out on a compass axis from the fire, a trip out as
   * Bram's rim camp is, in a clearing of its own at the end of its own road.
   */
  private buildVillage(): Village {
    const roll = mulberry32((this.ctx.seed ^ 0x56494c4c) >>> 0);
    // Straight out from the fire on a compass axis, with a road to it. The axis
    // away from the river comes first: the bridges and the near camps' roads
    // take the others.
    const away = Math.atan2(-this.ctx.riverSide, 0);
    const axes = [away, away + Math.PI / 2, away - Math.PI / 2];
    let cx = 0, cy = 0, best = -1, axis = away;
    // Near the axis if the axis itself is blocked; any road at all as a last resort.
    for (const needRoad of [true, false]) {
      for (const [rank, a0] of axes.entries()) {
        for (const turn of [0, 0.12, -0.12]) {
          const a = a0 + turn;
          for (const d of [VILLAGE_DIST, 700, 580, 760, 520]) {
            const x = this.ctx.fire.x + Math.cos(a) * d, y = this.ctx.fire.y + Math.sin(a) * d;
            if (needRoad && !this.roadClear(x, y)) continue;
            const zone = this.ctx.zoneAt(x, y);
            const open = this.openness(x, y) * (zone === "cavern" || zone === "crags" ? 0.6 : 1) * (rank ? 0.85 : 1) * (turn ? 0.9 : 1);
            if (open > best) { best = open; cx = x; cy = y; axis = a; }
          }
        }
        if (best >= 0.9) break;
      }
      if (best > 0) break;
    }
    // Names draw from their own stream, so the layout never depends on the notes.
    const names = this.noteNames(mulberry32((this.ctx.seed ^ 0x4e414d45) >>> 0));
    const cottages: Cottage[] = [];
    const base = axis;
    for (let i = 0; i < 180 && cottages.length < VILLAGE_COTTAGES; i++) {
      const a = base + (i * 2.399963) + roll() * 0.3;
      const r = 92 + (i % 4) * 8 + roll() * 9;
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      if (!this.clearFor(x, y, cottages, cx, cy)) continue;
      const yaw = roll() * Math.PI * 2;
      const beams: Beam[] = [];
      for (let b = 0; b < 2; b++) {
        const ba = yaw + (b ? 0.9 : -0.9);
        const bx = x + Math.cos(ba) * 9, by = y + Math.sin(ba) * 9;
        const wood = BEAM_WOOD_MIN + Math.floor(roll() * BEAM_WOOD_SPREAD);
        beams.push({ id: VILLAGE_IDS + cottages.length * 4 + b + 1, x: bx, y: by, z: this.ctx.surfaceZ(bx, by), yaw: yaw + b * 1.3, hp: BEAM_HP, maxHp: BEAM_HP, wood, shake: 0 });
      }
      cottages.push({
        id: VILLAGE_IDS + cottages.length * 4, x, y, z: this.ctx.surfaceZ(x, y), yaw, variant: cottages.length < 3 ? 3 + cottages.length : cottages.length % 3,
        name: names[cottages.length % names.length], beams,
        embers: { x: x + Math.cos(yaw) * 11, y: y + Math.sin(yaw) * 11, r: 11 },
      });
    }
    const village: Village = { layout: "longhouse", burned: false, bearing: Math.atan2(cy - this.ctx.fire.y, cx - this.ctx.fire.x), x: cx, y: cy, cottages };
    // The village stands in its own clearing: the trees were felled for it,
    // and the stones cleared off its square, lanes and road.
    // Cleared outright: a felled tree would grow back at dawn.
    const trees = this.ctx.trees;
    for (let i = trees.length - 1; i >= 0; i--) {
      const tree = trees[i];
      if (Math.hypot(tree.x - cx, tree.y - cy) < CLEARING_R || cottages.some(c => Math.hypot(tree.x - c.x, tree.y - c.y) < 40) ||
        // The road is cut through the woods, but the camp's own trees stay.
        (Math.hypot(tree.x - this.ctx.fire.x, tree.y - this.ctx.fire.y) > CAMP_WOODS &&
          onSegment(tree.x, tree.y, this.ctx.fire.x, this.ctx.fire.y, cx, cy, ROAD_HALF + 4))) trees.splice(i, 1);
    }
    this.village = village;
    const rocks = this.ctx.rocks;
    for (let i = rocks.length - 1; i >= 0; i--) {
      const r = rocks[i];
      if (r.kind !== "rock" && r.kind !== "flower") continue;
      // A boulder centred off the path can still cover a doorstep.
      const overhang = r.kind === "rock" && Math.hypot(r.x - cx, r.y - cy) < CLEARING_R &&
        cottages.some(c => {
          const d = doorOf(c, village);
          return onSegment(r.x, r.y, cx, cy, d.x + d.nx * 3, d.y + d.ny * 3, 9.5 * r.scale + 1);
        });
      if (overhang || this.isGround(r.x, r.y) || this.blocks(r.x, r.y)) rocks.splice(i, 1);
    }
    return village;
  }

  /** How much of a clearing fits around a spot, 0..1; -1 if it cannot hold a village at all. */
  private openness(x: number, y: number): number {
    const c = this.ctx;
    const edge = WORLD_R - CLEARING_R - 40;
    if (Math.abs(x) > edge || Math.abs(y) > edge || !c.canWalkTo(x, y)) return -1;
    if (c.npcs.some(n => Math.hypot(x - n.fireX, y - n.fireY) < CAMP_ROOM)) return -1;
    if (Math.abs(y - c.riverCenterY(x)) < c.riverHalfWidth(x) + CLEARING_R * 0.6) return -1;
    let dry = 0, n = 0;
    for (const r of [CLEARING_R * 0.4, CLEARING_R * 0.8]) {
      for (let k = 0; k < 12; k++, n++) {
        const px = x + Math.cos(k * 0.5236) * r, py = y + Math.sin(k * 0.5236) * r;
        if (c.canWalkTo(px, py) && !c.isWater(px, py)) dry++;
      }
    }
    return dry / n;
  }

  private clearFor(x: number, y: number, placed: Cottage[], cx: number, cy: number): boolean {
    if (!this.ctx.canWalkTo(x, y)) return false;
    if (Math.hypot(x - this.ctx.fire.x, y - this.ctx.fire.y) < 90) return false;
    if (placed.some(c => Math.hypot(c.x - x, c.y - y) < 59)) return false;
    // Off the road in from the camp.
    if (onSegment(x, y, this.ctx.fire.x, this.ctx.fire.y, cx, cy, ROAD_HALF + 34)) return false;
    // Room in the middle for Bram's fire and the square.
    if (Math.hypot(x - cx, y - cy) < SQUARE_R + 16) return false;
    if (this.ctx.rocks.some(r => r.kind !== "flower" && r.kind !== "rock" && Math.hypot(r.x - x, r.y - y) < 24)) return false;
    // The house, its beams and embers must be on dry, open ground too.
    for (let a = 0; a < 8; a++) {
      if (!this.ctx.canWalkTo(x + Math.cos(a * 0.785) * 25, y + Math.sin(a * 0.785) * 25)) return false;
    }
    return true;
  }

  /** Note titles for the cottages, shuffled by the seed; plain names when the workspace has none. */
  private noteNames(roll: () => number): string[] {
    const titles = this.ctx.projects.flatMap(p => p.notes.map(n => n.title.trim())).filter(Boolean);
    const pool = titles.length ? titles : ["THE MILLER'S HOUSE", "THE OLD FORGE", "THE CHAPEL", "THE INN", "THE GRANARY"];
    for (let i = pool.length - 1; i > 0; i--) {
      const k = Math.floor(roll() * (i + 1));
      [pool[i], pool[k]] = [pool[k], pool[i]];
    }
    return [...new Set([...pool.map(t => t.toUpperCase().slice(0, 22)), "THE LONGHOUSE", "THE SMITHY",
      "THE WOODCUTTER", "THE WEAVER", "THE FISHER", "THE BAKER", "THE TANNER"])];
  }

  /** The beam nearest the hero within salvage reach, if any. */
  get nearbyBeam(): Beam | null {
    const v = this.village;
    if (!v?.burned) return null;
    const hero = this.ctx.hero;
    let best: Beam | null = null, bestD = BEAM_REACH;
    for (const c of v.cottages) {
      if (Math.hypot(c.x - hero.x, c.y - hero.y) > BEAM_REACH + 20) continue;
      for (const b of c.beams) {
        const d = Math.hypot(b.x - hero.x, b.y - hero.y);
        if (b.hp > 0 && d < bestD) { best = b; bestD = d; }
      }
    }
    return best;
  }

  /** One blow on a beam; the last one breaks it into a load of wood. */
  salvage(beam: Beam): void {
    const hero = this.ctx.hero;
    beam.hp = Math.max(0, beam.hp - this.ctx.heroChopDamage);
    beam.shake = 10;
    hero.yaw = Math.atan2(beam.x - hero.x, beam.y - hero.y);
    this.ctx.events.push("chop");
    this.ctx.burst(beam.x, beam.y, beam.z + 4, "#ff9e44", 8);
    if (beam.hp > 0) return;
    this.ctx.events.push("fell");
    this.ctx.addScore(40);
    this.ctx.pops.push({ text: `+${beam.wood} SALVAGE`, color: "#ffb347", x: beam.x, y: beam.y, z: beam.z + 20, life: 55 });
    for (let i = 0; i < beam.wood; i++) {
      const a = (i / beam.wood) * Math.PI * 2 + this.ctx.rand() * 0.8;
      this.ctx.pushDrop({
        id: this.ctx.nextId(), x: beam.x + Math.cos(a) * 5, y: beam.y + Math.sin(a) * 5, z: beam.z + 4,
        vx: Math.cos(a) * (1 + this.ctx.rand() * 0.7), vy: Math.sin(a) * (1 + this.ctx.rand() * 0.7),
        bob: this.ctx.rand() * Math.PI * 2, ttl: WOOD_DROP_TTL,
      });
    }
  }

  /** On Act II's nights, the share of raider packs that come from the ruins' side, and its bearing. */
  raidBearing(): number | null {
    if (!this.village?.burned || actForDay(this.ctx.day)?.number !== VILLAGE_ACT) return null;
    return this.ctx.rand() < VILLAGE_RAID_SHARE ? this.village.bearing + (this.ctx.rand() - 0.5) * 0.7 : null;
  }

  step(): void {
    const v = this.village;
    if (!v) return;
    for (const c of v.cottages) for (const b of c.beams) if (b.shake > 0) b.shake--;
    if (this.ctx.state !== "play") return;
    const hero = this.ctx.hero;
    if (v.burned) {
      const daylight = this.ctx.phase === "day";
      const progress = v.refuge ??= [];
      const count = Math.min(BEDS.length, v.cottages.length, this.ctx.day - 3);
      if (daylight && progress.length < count) {
        progress.push(0);
        this.ctx.banner("Survivors on the road · Keep the fire at 35%", "#ffd27a");
      }
      const i = progress.findIndex(t => t < TRAVEL);
      const fire = this.ctx.fire;
      if (i >= 0 && (progress[i] > 0 || (daylight && this.ctx.cycleTick >= 300 && fire.lit && fire.fuel >= .35 * fire.maxFuel))) {
        if (++progress[i] === TRAVEL) {
          this.ctx.banner(HOUSEHOLDS[i].name + " has found shelter at your fire", HOUSEHOLDS[i].accent);
        }
      }
    }
    // Act III on: walking up to the charred sign on the square reads it, once.
    if (this.stage === "remnants" && !v.noteRead) {
      const sign = ruinSign(v);
      if (Math.hypot(sign.x - hero.x, sign.y - hero.y) < RUIN_SIGN_REACH) {
        v.noteRead = true;
        this.ctx.banner(ruinSignLine(v), "#ffd27a");
        this.ctx.addScore(50);
        this.ctx.events.push("select");
        this.ctx.pops.push({ text: "+50 FOUND", color: "#ffd27a", x: sign.x, y: sign.y, z: this.ctx.surfaceZ(sign.x, sign.y) + 20, life: 50 });
      }
    }
    this.smoke();
    if (this.stage === "standing" || !this.smouldering) return;
    if (this.emberCd > 0) {
      this.emberCd--;
      return;
    }
    this.ctx.eachStanding(() => this.burnHero(v));
  }

  /** Embers round the beams burn a hero standing in them. */
  /** Smoke from the chimneys while the village stands, and from its ruins after. */
  smoke(): void {
    const v = this.village, { hero } = this.ctx;
    if (!v) return;
    // While the village stands, a thread of smoke rises from each chimney.
    if (this.stage === "standing") {
      if (this.ctx.calm || (this.ctx.t % 18) !== 0) return;
      for (const c of v.cottages) {
        if (Math.hypot(c.x - hero.x, c.y - hero.y) > 220) continue;
        const ch = chimneyOf(c), sway = Math.sin(this.ctx.t * 0.013 + c.id);
        this.ctx.particles.push({
          x: ch.x, y: ch.y, z: ch.z + 1, vx: -0.12 + sway * 0.06, vy: sway * 0.04, vz: 0.32,
          size: 2.2, color: "#8f8780", life: 90, maxLife: 90, kind: "smoke",
        });
      }
      return;
    }
    if (!this.smouldering) return;
    // Smoke drifts up from the ruins and the smoldering pyre (only near the hero).
    if (!this.ctx.calm && (this.ctx.t & 7) === 0) {
      if (Math.hypot(v.x - hero.x, v.y - hero.y) <= 220) {
        const pz = this.ctx.surfaceZ(v.x, v.y);
        this.ctx.particles.push({
          x: v.x + (this.ctx.rand() - 0.5) * 8, y: v.y + (this.ctx.rand() - 0.5) * 8, z: pz + 8,
          vx: -0.22 + (this.ctx.rand() - 0.5) * 0.14, vy: (this.ctx.rand() - 0.5) * 0.14, vz: 0.55 + this.ctx.rand() * 0.3,
          size: 3.4, color: this.ctx.rand() < 0.35 ? "#635a53" : "#3a3633", life: 85, maxLife: 85, kind: "smoke",
        });
      }
      for (const c of v.cottages) {
        if (Math.hypot(c.x - hero.x, c.y - hero.y) > 220) continue;
        this.ctx.particles.push({
          x: c.embers.x + (this.ctx.rand() - 0.5) * 10, y: c.embers.y + (this.ctx.rand() - 0.5) * 10, z: c.z + 4,
          vx: -0.25 + (this.ctx.rand() - 0.5) * 0.15, vy: (this.ctx.rand() - 0.5) * 0.15, vz: 0.45 + this.ctx.rand() * 0.3,
          size: 3, color: this.ctx.rand() < 0.3 ? "#5a524c" : "#3a3633", life: 70, maxLife: 70, kind: "smoke",
        });
      }
    }
  }

  private burnHero(v: Village): void {
    const hero = this.ctx.hero;
    const burning = v.cottages.find(c => Math.hypot(c.embers.x - hero.x, c.embers.y - hero.y) < c.embers.r);
    if (!burning || hero.knockdownTimer > 0) return;
    this.emberCd = EMBER_TICK;
    hero.hp = Math.max(0, hero.hp - EMBER_DAMAGE);
    hero.hurtTimer = 10;
    this.ctx.events.push("hero-hurt");
    this.ctx.pops.push({ text: `-${EMBER_DAMAGE} BURN`, color: "#ff7242", x: hero.x, y: hero.y, z: hero.z + 22, life: 35 });
    this.ctx.burst(hero.x, hero.y, hero.z + 2, "#ff9e44", 5);
    if (hero.hp <= 0) this.ctx.endRun("BURNED IN THE RUINS", "hero");
  }
}

/** A cottage's footprint and wall height. */
export function cottageSize(c: Cottage): { hx: number; hy: number; h: number } {
  return COTTAGE_SIZES[c.variant % COTTAGE_SIZES.length];
}

/** The middle of a cottage's door, on the wall that faces the square, and that wall's outward normal. */
export function doorOf(c: Cottage, v: { x: number; y: number }): { x: number; y: number; nx: number; ny: number } {
  const sz = cottageSize(c);
  const dx = v.x - c.x, dy = v.y - c.y;
  if (Math.abs(dx) > Math.abs(dy)) {
    const nx = Math.sign(dx) || 1;
    return { x: c.x + nx * sz.hx, y: c.y, nx, ny: 0 };
  }
  const ny = Math.sign(dy) || 1;
  return { x: c.x, y: c.y + ny * sz.hy, nx: 0, ny };
}

/** Centre of the work area opposite the lantern, shared by props and workers. */
export function yardOf(c: Cottage, v: Village) {
  const d = doorOf(c, v), sz = cottageSize(c);
  const side = (c.id & 1) ? -1 : 1;
  const offset = side * (d.nx ? sz.hy : sz.hx) * .65;
  const x = d.x + d.nx * 4 + Math.abs(d.ny) * offset;
  const y = d.y + d.ny * 4 + Math.abs(d.nx) * offset;
  return { x, y, door: d };
}

export function roofRise(c: Cottage): number { return c.variant === 3 ? 26 : 19; }

/** The top of a cottage's chimney, at one end of its roof ridge. */
export function chimneyOf(c: Cottage): { x: number; y: number; z: number } {
  const sz = cottageSize(c);
  return sz.hx >= sz.hy ? { x: c.x + sz.hx - 4, y: c.y, z: c.z + sz.h + roofRise(c) + 4 } : { x: c.x, y: c.y + sz.hy - 4, z: c.z + sz.h + roofRise(c) + 4 };
}

export function villageGroundAt(v: Village | null, fx: number, fy: number, x: number, y: number): boolean {
  if (!v) return false;
  // The road runs straight from the camp to the village square.
  const along = Math.hypot(x - fx, y - fy);
  if (onSegment(x, y, fx, fy, v.x, v.y, ROAD_HALF + Math.sin(along * 0.045) * 1.5)) return true;
  const dx = x - v.x, dy = y - v.y;
  if (Math.abs(dx) > CLEARING_R + 60 || Math.abs(dy) > CLEARING_R + 60) return false;
  // A ragged edge, so the square reads as worn ground rather than a disc.
  const a = Math.atan2(dy, dx);
  if (Math.hypot(dx, dy) < SQUARE_R + Math.sin(a * 5 + v.bearing) * 3) return true;
  for (const c of v.cottages) {
    const d = doorOf(c, v);
    if (onSegment(x, y, v.x, v.y, d.x + d.nx * 3, d.y + d.ny * 3, LANE_HALF)) return true;
  }
  return false;
}

/** Within `half` of the segment a–b. */
function onSegment(x: number, y: number, ax: number, ay: number, bx: number, by: number, half: number): boolean {
  const vx = bx - ax, vy = by - ay;
  const len2 = vx * vx + vy * vy || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / len2));
  return Math.hypot(x - ax - vx * t, y - ay - vy * t) < half;
}

/** A run of fence between two posts. */
export interface VillageFence { outer?: boolean; ax: number; ay: number; bx: number; by: number }
export interface VillageProp {
  kind: "well" | "woodpile" | "barrel" | "hay" | "cart" | "rack";
  x: number;
  y: number;
  /** Which way a woodpile or barrels run along a wall (radians). */
  yaw: number;
  /** The cottage a prop leans on, if any (it burns with it). */
  cottage: number | null;
}
export interface Garden { cottage: number; x0: number; y0: number; x1: number; y1: number; alongX: boolean }
export interface Paver { x: number; y: number; hx: number; hy: number }
export interface VillageDressing { jobs: (WorkRoute | null)[]; paving: Paver[]; fences: VillageFence[]; gardens: Garden[]; props: VillageProp[]; wellR: number }

export interface WorkRoute {
  points: { x: number; y: number }[];
  yaw: number;
  task: "garden" | "forge" | "wood" | "wool";
}

function workRoute(v: Village, index: number, garden: boolean, sign: number): WorkRoute {
  const c = v.cottages[index], yard = yardOf(c, v), d = yard.door;
  const { hx, hy } = cottageSize(c);
  const smith = c.variant === 4, wood = c.variant === 5;
  const tend = garden && index >= 3;
  const task = tend ? "garden" : smith ? "forge" : wood ? "wood" : "wool";
  const reach = wood ? 14 : smith ? 10 : 5;
  const target = { x: yard.x + d.nx * reach, y: yard.y + d.ny * reach };
  const points = [{ x: d.x + d.nx * 3, y: d.y + d.ny * 3 }];
  let yaw = Math.atan2(-d.nx, -d.ny);
  if (tend) {
    // Stop outside the garden fence.
    const tx = d.ny * sign, ty = d.nx * sign;
    const corner = { x: d.x + d.nx * 12, y: d.y + d.ny * 12 };
    points.push(corner, { x: corner.x + tx * (hx + 6), y: corner.y + ty * (hy + 6) });
    const edge = { x: c.x - d.nx * (hx + 8), y: c.y - d.ny * (hy + 8) };
    points.push({ x: edge.x + tx * (hx + 6), y: edge.y + ty * (hy + 6) });
    yaw = Math.atan2(-tx, -ty);
  } else {
    points.push({ x: d.x + d.nx * (reach + 4), y: d.y + d.ny * (reach + 4) }, target);
  }
  return { points, yaw, task };
}

const dressings = new WeakMap<Village, VillageDressing>();
/** Fence runs are at most this long between posts. */
const FENCE_SPAN = 17;
const WELL_R = 6;

/**
 * Fences, gardens and props, laid out from the village itself, so a save
 * needs nothing more: a broken fence round the clearing with a gate where the
 * road leaves, a fenced garden behind each cottage that has room, a well on
 * the square, and woodpiles and barrels by the walls.
 */
export function villageDressing(v: Village, walkable: (x: number, y: number) => boolean): VillageDressing {
  const cached = dressings.get(v);
  if (cached) return cached;
  const fences: VillageFence[] = [], gardens: Garden[] = [], props: VillageProp[] = [];
  const run = (ax: number, ay: number, bx: number, by: number) => {
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / FENCE_SPAN));
    for (let k = 0; k < n; k++) {
      const u0 = k / n, u1 = (k + 1) / n;
      fences.push({ ax: ax + (bx - ax) * u0, ay: ay + (by - ay) * u0, bx: ax + (bx - ax) * u1, by: ay + (by - ay) * u1 });
    }
  };
  const inHouse = (x: number, y: number, pad: number, skip = -1) => v.cottages.some((c, i) => {
    if (i === skip) return false;
    const sz = cottageSize(c);
    return Math.abs(x - c.x) < sz.hx + pad && Math.abs(y - c.y) < sz.hy + pad;
  });
  const lanes = (x: number, y: number, half: number) => v.cottages.some(c => {
    const d = doorOf(c, v);
    return onSegment(x, y, v.x, v.y, d.x + d.nx * 3, d.y + d.ny * 3, half);
  }) || onSegment(x, y, v.x, v.y, v.x - Math.cos(v.bearing) * (CLEARING_R + 50), v.y - Math.sin(v.bearing) * (CLEARING_R + 50), half + ROAD_HALF - LANE_HALF);

  // Round the clearing: posts every few paces, a gap here and there where it fell, and a gate on the road.
  const ring = CLEARING_R - 12;
  const segs = Math.round((Math.PI * 2 * ring) / FENCE_SPAN);
  for (let k = 0; k < segs; k++) {
    const a0 = (k / segs) * Math.PI * 2, a1 = ((k + 1) / segs) * Math.PI * 2;
    const ax = v.x + Math.cos(a0) * ring, ay = v.y + Math.sin(a0) * ring;
    const bx = v.x + Math.cos(a1) * ring, by = v.y + Math.sin(a1) * ring;
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    if ((k * 7 + v.cottages.length) % 9 === 0) continue;
    if (lanes(mx, my, 9) || inHouse(mx, my, 6) || !walkable(ax, ay) || !walkable(bx, by)) continue;
    fences.push({ ax, ay, bx, by, outer: true });
  }

  v.cottages.forEach((c, i) => {
    const sz = cottageSize(c);
    const door = doorOf(c, v);
    // The garden runs off the back wall.
    const depth = 16;
    const bnx = -door.nx, bny = -door.ny;
    const alongX = bny !== 0;
    const half = alongX ? sz.hx : sz.hy;
    const wall = alongX ? c.y + bny * sz.hy : c.x + bnx * sz.hx;
    const far = wall + (alongX ? bny : bnx) * depth;
    const g: Garden = alongX
      ? { cottage: i, x0: c.x - half, x1: c.x + half, y0: Math.min(wall, far), y1: Math.max(wall, far), alongX }
      : { cottage: i, y0: c.y - half, y1: c.y + half, x0: Math.min(wall, far), x1: Math.max(wall, far), alongX };
    const corners = [[g.x0, g.y0], [g.x1, g.y0], [g.x0, g.y1], [g.x1, g.y1]];
    const fits = corners.every(([x, y]) => walkable(x, y) && !inHouse(x, y, 4, i) && !lanes(x, y, 5)) &&
      Math.hypot((g.x0 + g.x1) / 2 - v.x, (g.y0 + g.y1) / 2 - v.y) < CLEARING_R - 20;
    if (fits) {
      gardens.push(g);
      // Three sides; the cottage's wall is the fourth.
      if (alongX) {
        run(g.x0, wall, g.x0, far);
        run(g.x1, wall, g.x1, far);
        run(g.x0, far, g.x1, far);
      } else {
        run(wall, g.y0, far, g.y0);
        run(wall, g.y1, far, g.y1);
        run(far, g.y0, far, g.y1);
      }
    }
    // A woodpile along one side wall, barrels by the door.
    const sx = door.ny, sy = door.nx;
    const side = i % 2 ? 1 : -1;
    const wx = c.x + sx * side * (sz.hx + 3), wy = c.y + sy * side * (sz.hy + 3);
    if (walkable(wx, wy) && !lanes(wx, wy, 5)) props.push({ kind: "woodpile", x: wx, y: wy, yaw: sx ? Math.PI / 2 : 0, cottage: i });
    const along = door.nx ? sz.hy : sz.hx;
    const bx = door.x + door.nx * 4 + door.ny * along * 0.7 * -side, by = door.y + door.ny * 4 + door.nx * along * 0.7 * -side;
    if (walkable(bx, by) && !lanes(bx, by, LANE_HALF + 2)) props.push({ kind: "barrel", x: bx, y: by, yaw: 0, cottage: i });
  });

  // The well, on the square's far side from the road, clear of the lanes.
  for (let k = 0; k < 12; k++) {
    const a = v.bearing + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.5;
    const x = v.x + Math.cos(a) * (SQUARE_R - 6), y = v.y + Math.sin(a) * (SQUARE_R - 6);
    if (!lanes(x, y, WELL_R + 2) && walkable(x, y)) {
      props.push({ kind: "well", x, y, yaw: a, cottage: null });
      break;
    }
  }
  // A haystack by the gate.
  const ga = v.bearing + Math.PI + 0.22;
  const hx = v.x + Math.cos(ga) * (ring - 10), hy = v.y + Math.sin(ga) * (ring - 10);
  if (walkable(hx, hy) && !lanes(hx, hy, 6)) props.push({ kind: "hay", x: hx, y: hy, yaw: ga, cottage: null });

  // Park carts beside the gate road and hang the catch between cottage lanes.
  // Sample candidate sites in a fixed order so this never consumes world RNG.
  for (const [kind, radius, angle] of [["cart", 75, 2.75], ["cart", 58, -.75],
    ["rack", 61, 1.5], ["rack", 67, -1.55]] as const) {
    for (let i = 0; i < 48; i++) {
      const a = v.bearing + angle + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 24;
      const x = v.x + Math.cos(a) * radius, y = v.y + Math.sin(a) * radius;
      if (lanes(x, y, LANE_HALF + 12) || inHouse(x, y, 19) ||
          gardens.some(g => x > g.x0 - 12 && x < g.x1 + 12 && y > g.y0 - 12 && y < g.y1 + 12) ||
          props.some(p => Math.hypot(x - p.x, y - p.y) < 24)) continue;
      if (![0, -9, 9].every(dx => [0, -9, 9].every(dy => walkable(x + dx, y + dy)))) continue;
      props.push({ kind, x, y, yaw: kind === "cart" ? a + Math.PI / 2 : Math.sin(a) * .55, cottage: null });
      break;
    }
  }

  // Worn flagstones around the market and up to each doorstep.
  const paving: Paver[] = [];
  const pave = (x: number, y: number, i: number) => {
    if (paving.some(p => Math.abs(x - p.x) < 5 && Math.abs(y - p.y) < 5) ||
        props.some(p => p.kind === "well" && Math.hypot(x - p.x, y - p.y) < WELL_R + 2)) return;
    paving.push({ x, y, hx: 1.8 + (i % 4) * .42, hy: 1.7 + (i % 3) * .63 });
  };
  for (let i = 0; i < 30; i++) {
    const a = i * Math.PI / 15, r = 30 + Math.sin(i * 2) * 1.4;
    pave(v.x + Math.cos(a) * r, v.y + Math.sin(a) * r, i);
  }
  const path = (x: number, y: number, setback = 0) => {
    const dx = x - v.x, dy = y - v.y, length = Math.hypot(dx, dy);
    for (let i = 0, r = 36; r <= length - setback; i++, r += 6.4) {
      const drift = Math.sin(i * 2) * 1.4;
      pave(v.x + (dx * r - dy * drift) / length, v.y + (dy * r + dx * drift) / length, i);
    }
  };
  for (const c of v.cottages) {
    const d = doorOf(c, v);
    path(d.x + d.nx * 3, d.y + d.ny * 3, 5);
  }
  path(v.x - Math.cos(v.bearing) * ring, v.y - Math.sin(v.bearing) * ring);
  // Check the route once, while the village is still being laid out.
  const jobs = v.cottages.map((_, index) => {
    const garden = index >= 3 && gardens.some(g => g.cottage === index);
    const side = index % 2 ? -1 : 1;
    for (const sign of garden ? [side, -side] : [side]) {
      const route = workRoute(v, index, garden, sign);
      const clear = route.points.every((p, i) => {
        if (!i) return true;
        const prev = route.points[i - 1], dx = p.x - prev.x, dy = p.y - prev.y;
        const steps = Math.ceil(Math.hypot(dx, dy));
        for (let k = 0; k <= steps; k++) {
          const x = prev.x + dx * k / steps, y = prev.y + dy * k / steps;
          if (inHouse(x, y, 2) || !walkable(x, y)) return false;
        }
        return true;
      });
      if (clear) return route;
    }
    return null;
  });
  const out = { fences, gardens, props, paving, jobs, wellR: WELL_R };
  dressings.set(v, out);
  return out;
}
