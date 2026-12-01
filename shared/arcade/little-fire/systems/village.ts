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
  /** Burned at Act II's dawn; until then the cottages stand and Bram lives here. */
  burned: boolean;
  /** Where the raiders come from: the village's bearing from the fire. */
  bearing: number;
  x: number;
  y: number;
  cottages: Cottage[];
}

export type VillageCtx = Pick<SimCtx,
  | "addScore" | "banner" | "burst" | "calm" | "canWalkTo" | "day" | "endRun" | "events" | "fire" | "hero" | "heroChopDamage"
  | "isWater" | "nextId" | "npcs" | "particles" | "phase" | "pops" | "projects" | "pushDrop" | "rand" | "rocks" | "seed" | "shake" | "state"
  | "riverCenterY" | "riverHalfWidth" | "surfaceZ" | "t" | "trees" | "zoneCenters">;

export type VillageStage = "standing" | "burning" | "remnants";

/** Close enough to salvage a beam. */
export const BEAM_REACH = 24;
/** Each cottage variant's half-width, half-depth and wall height. */
export const COTTAGE_SIZES: readonly { hx: number; hy: number; h: number }[] = [
  { hx: 13, hy: 10, h: 17 },
  { hx: 10, hy: 13, h: 16 },
  { hx: 15, hy: 9, h: 19 },
];
/** The trodden square around Bram's fire, and the width of its lanes. */
export const SQUARE_R = 26;
const LANE_HALF = 3.5;
/** The village's distance from the fire: well out, past its quadrant's camp. */
const VILLAGE_DIST = 640;
/** The clearing felled around it, and the room it keeps from the wanderers' camps. */
const CLEARING_R = 104;
const CAMP_ROOM = 170;
/** Cottage and beam ids, clear of `nextId`'s: the village is rebuilt the same from the seed. */
const VILLAGE_IDS = 900_000;

export class VillageSystem {
  village: Village | null = null;
  private emberCd = 0;

  constructor(private readonly ctx: VillageCtx) {}

  reset(): void {
    this.village = null;
    this.emberCd = 0;
  }

  load(village: Village | null): void {
    this.village = village;
  }

  get stage(): VillageStage {
    if (!this.village?.burned) return "standing";
    return (actForDay(this.ctx.day)?.number ?? 99) <= VILLAGE_ACT ? "burning" : "remnants";
  }

  /** The embers burn through Act II and go cold after it. */
  get smouldering(): boolean {
    return this.stage === "burning";
  }

  /** Builds the village with the world (it is the seed's, like the camps). */
  build(): void {
    // The last world's cottages must not block this one's layout.
    this.village = null;
    this.village = this.buildVillage();
    this.emberCd = 0;
  }

  /** At Act II's dawn the village has burned. True the moment it does. */
  burnIfDue(): boolean {
    const v = this.village;
    if (!v || v.burned || (actForDay(this.ctx.day)?.number ?? 99) < VILLAGE_ACT) return false;
    v.burned = true;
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
    if (!v || v.burned || Math.abs(x - v.x) > CLEARING_R || Math.abs(y - v.y) > CLEARING_R) return false;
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
    const v = this.village;
    if (!v) return false;
    const dx = x - v.x, dy = y - v.y;
    if (Math.abs(dx) > CLEARING_R + 60 || Math.abs(dy) > CLEARING_R + 60) return false;
    // A ragged edge, so the square reads as worn ground rather than a disc.
    const a = Math.atan2(dy, dx);
    if (Math.hypot(dx, dy) < SQUARE_R + Math.sin(a * 5 + v.bearing) * 3) return true;
    for (const c of v.cottages) {
      const d = doorOf(c, v);
      if (onSegment(x, y, v.x, v.y, d.x + d.nx * 3, d.y + d.ny * 3, LANE_HALF)) return true;
    }
    // The road leaves toward the fire, narrowing and widening as it goes.
    const ex = v.x - Math.cos(v.bearing) * (CLEARING_R + 50), ey = v.y - Math.sin(v.bearing) * (CLEARING_R + 50);
    return onSegment(x, y, v.x, v.y, ex, ey, LANE_HALF + 1 + Math.sin(Math.hypot(dx, dy) * 0.06));
  }

  /**
   * Lays the village out in a seeded quadrant, past that quadrant's camp: a
   * trip from the fire, as Bram's rim camp is, in a clearing of its own.
   */
  private buildVillage(): Village {
    const roll = mulberry32((this.ctx.seed ^ 0x56494c4c) >>> 0);
    const zones = Object.values(this.ctx.zoneCenters);
    const zone = zones[Math.floor(roll() * zones.length)];
    const zd = Math.hypot(zone.x, zone.y) || 1;
    let cx = 0, cy = 0, best = -1;
    // The open spot with the most dry ground around it, out past the camps.
    for (const extra of [0, 60, -60, 120, 180]) {
      for (const turn of [0, 0.2, -0.2, 0.4, -0.4, 0.6, -0.6]) {
        const a = Math.atan2(zone.y, zone.x) + turn;
        const d = Math.max(VILLAGE_DIST, zd + 200) + extra;
        const x = Math.cos(a) * d, y = Math.sin(a) * d;
        const open = this.openness(x, y);
        if (open > best) { best = open; cx = x; cy = y; }
      }
      if (best >= 1) break;
    }
    // Names draw from their own stream, so the layout never depends on the notes.
    const names = this.noteNames(mulberry32((this.ctx.seed ^ 0x4e414d45) >>> 0));
    const cottages: Cottage[] = [];
    const base = Math.atan2(zone.y, zone.x);
    for (let i = 0; i < 24 && cottages.length < VILLAGE_COTTAGES; i++) {
      const a = base + (i * 2.399963) + roll() * 0.3;
      const r = 48 + (i % 4) * 9 + roll() * 10;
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
        id: VILLAGE_IDS + cottages.length * 4, x, y, z: this.ctx.surfaceZ(x, y), yaw, variant: cottages.length % 3,
        name: names[cottages.length % names.length], beams,
        embers: { x: x + Math.cos(yaw) * 11, y: y + Math.sin(yaw) * 11, r: 11 },
      });
    }
    const village: Village = { burned: false, bearing: Math.atan2(cy - this.ctx.fire.y, cx - this.ctx.fire.x), x: cx, y: cy, cottages };
    // The village stands in its own clearing: the trees were felled for it,
    // and the stones cleared off its square, lanes and road.
    // Cleared outright: a felled tree would grow back at dawn.
    const trees = this.ctx.trees;
    for (let i = trees.length - 1; i >= 0; i--) {
      const tree = trees[i];
      if (Math.hypot(tree.x - cx, tree.y - cy) < CLEARING_R || cottages.some(c => Math.hypot(tree.x - c.x, tree.y - c.y) < 40)) trees.splice(i, 1);
    }
    this.village = village;
    const rocks = this.ctx.rocks;
    for (let i = rocks.length - 1; i >= 0; i--) {
      const r = rocks[i];
      if ((r.kind === "rock" || r.kind === "flower") && (this.isGround(r.x, r.y) || this.blocks(r.x, r.y))) rocks.splice(i, 1);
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
    if (placed.some(c => Math.hypot(c.x - x, c.y - y) < 40)) return false;
    // Room in the middle for Bram's fire and the square.
    if (Math.hypot(x - cx, y - cy) < SQUARE_R + 16) return false;
    if (this.ctx.rocks.some(r => r.kind !== "flower" && r.kind !== "rock" && Math.hypot(r.x - x, r.y - y) < 24)) return false;
    // The house, its beams and embers must be on dry, open ground too.
    for (let a = 0; a < 8; a++) {
      if (!this.ctx.canWalkTo(x + Math.cos(a * 0.785) * 16, y + Math.sin(a * 0.785) * 16)) return false;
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
    return pool.map(t => t.toUpperCase().slice(0, 22));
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
    // Smoke drifts up from the ruins (only near the hero: nobody sees it from across the valley).
    if (!this.ctx.calm && (this.ctx.t & 7) === 0) {
      for (const c of v.cottages) {
        if (Math.hypot(c.x - hero.x, c.y - hero.y) > 220) continue;
        this.ctx.particles.push({
          x: c.embers.x + (this.ctx.rand() - 0.5) * 10, y: c.embers.y + (this.ctx.rand() - 0.5) * 10, z: c.z + 4,
          vx: -0.25 + (this.ctx.rand() - 0.5) * 0.15, vy: (this.ctx.rand() - 0.5) * 0.15, vz: 0.45 + this.ctx.rand() * 0.3,
          size: 3, color: this.ctx.rand() < 0.3 ? "#5a524c" : "#3a3633", life: 70, maxLife: 70, kind: "smoke",
        });
      }
    }
    if (this.emberCd > 0) {
      this.emberCd--;
      return;
    }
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

/** The top of a cottage's chimney, at one end of its roof ridge. */
export function chimneyOf(c: Cottage): { x: number; y: number; z: number } {
  const sz = cottageSize(c);
  return sz.hx >= sz.hy ? { x: c.x + sz.hx - 4, y: c.y, z: c.z + sz.h + 15 } : { x: c.x, y: c.y + sz.hy - 4, z: c.z + sz.h + 15 };
}

/** Within `half` of the segment a–b. */
function onSegment(x: number, y: number, ax: number, ay: number, bx: number, by: number, half: number): boolean {
  const vx = bx - ax, vy = by - ay;
  const len2 = vx * vx + vy * vy || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / len2));
  return Math.hypot(x - ax - vx * t, y - ay - vy * t) < half;
}
