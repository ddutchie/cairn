/**
 * Storm nights: gusts that sweep down the valley and tear fuel off the fire,
 * and the windbreak the hero can build at the fire to stop them.
 *
 * A gust is announced (wind lines across the valley and a rising howl) for
 * `GUST_WARN` ticks before it lands, so the hero has time to run back and
 * stoke. A gust alone never puts the fire out. The windbreak stands on the
 * windward side of the fire until dawn: it blocks every gust, brings the
 * storm's burn down to a squall's, and brutes go for it before the fire.
 */
import { FIRE_FEED_RANGE, GUST_FUEL_MIN, GUST_FUEL_SPREAD, GUST_GAP_MIN, GUST_GAP_SPREAD, GUST_WARN, WINDBREAK_COST, WINDBREAK_HP } from "../tuning";
import { isGusty } from "../weather";
import type { SimCtx } from "./ctx";
import { GRATE_DAMAGE_MULT } from "./realm";

/** A screen of stakes and branches on the windward side of the fire. Gone at dawn. */
export interface Windbreak {
  x: number;
  y: number;
  z: number;
  hp: number;
  maxHp: number;
  /** The day it was built on: it comes down when that night ends. */
  day: number;
  /** Ticks of shudder after a gust or a blow, for the renderer. */
  hurt: number;
}

/** Where the wind comes from: the rain and the wind lines lean the same way (towards -x). */
export const WINDWARD_X = 1;
/** How far upwind of the fire the windbreak stands (it curves round the fire at this radius). */
export const WINDBREAK_OFFSET = 16;

export type StormCtx = Pick<SimCtx,
  | "addScore" | "banner" | "burst" | "calm" | "day" | "events" | "fire" | "hasGrate" | "hasOath" | "hero" | "phase" | "pops" | "rand"
  | "shake" | "soundAt" | "state" | "surfaceZ" | "weather">;

export class StormSystem {
  windbreak: Windbreak | null = null;
  /** Ticks until the next gust is announced (counts only on storm nights). */
  gustCd = GUST_GAP_MIN;
  /** Ticks until an announced gust lands; 0 when none is coming. */
  gustWarn = 0;

  constructor(private readonly ctx: StormCtx) {}

  /** Clear the storm for a new run. */
  reset(): void {
    this.windbreak = null;
    this.gustCd = GUST_GAP_MIN;
    this.gustWarn = 0;
  }

  /** Put back a saved storm. */
  load(windbreak: Windbreak | null, gustCd: number, gustWarn: number): void {
    this.windbreak = windbreak;
    this.gustCd = gustCd;
    this.gustWarn = gustWarn;
  }

  /** Can the hero build a windbreak here and now? */
  get canBuildWindbreak(): boolean {
    const { hero, fire } = this.ctx;
    return this.ctx.state === "play" && isGusty(this.ctx.weather) && !this.windbreak && !this.ctx.hasOath("open-ground") &&
      hero.wood >= WINDBREAK_COST && Math.hypot(hero.x - fire.x, hero.y - fire.y) <= FIRE_FEED_RANGE;
  }

  buildWindbreak(): boolean {
    if (!this.canBuildWindbreak) return false;
    const { fire } = this.ctx;
    const x = fire.x + WINDWARD_X * WINDBREAK_OFFSET, y = fire.y;
    const z = this.ctx.surfaceZ(x, y);
    this.ctx.hero.wood -= WINDBREAK_COST;
    this.windbreak = { x, y, z, hp: WINDBREAK_HP, maxHp: WINDBREAK_HP, day: this.ctx.day, hurt: 0 };
    this.ctx.addScore(40);
    this.ctx.events.push("build");
    this.ctx.pops.push({ text: "WINDBREAK UP!", color: "#c9e6ff", x, y, z: z + 22, life: 60 });
    this.ctx.burst(x, y, z + 8, "#b9895a", 12);
    return true;
  }

  /**
   * A brute's blow on the fire lands on the windbreak instead while it stands.
   * True when the windbreak took it.
   */
  shieldFire(damage: number): boolean {
    const wb = this.windbreak;
    if (!wb) return false;
    wb.hp = Math.max(0, wb.hp - damage);
    wb.hurt = 14;
    this.ctx.soundAt("impact-wood", wb);
    this.ctx.pops.push({ text: `-${Math.round(damage)} WINDBREAK`, color: "#d9b38c", x: wb.x, y: wb.y, z: wb.z + 20, life: 40 });
    if (wb.hp <= 0) {
      this.ctx.burst(wb.x, wb.y, wb.z + 8, "#8a5a33", 18);
      this.ctx.banner("THE WINDBREAK IS DOWN", "#ff9e44");
      this.windbreak = null;
    }
    return true;
  }

  step(): void {
    const wb = this.windbreak;
    if (wb) {
      if (wb.hurt > 0) wb.hurt--;
      // Dawn has come since it went up.
      if (wb.day !== this.ctx.day) this.windbreak = null;
    }
    if (!isGusty(this.ctx.weather) || this.ctx.phase !== "night" || this.ctx.state !== "play") {
      this.gustWarn = 0;
      return;
    }
    if (this.gustWarn > 0) {
      if (--this.gustWarn === 0) this.landGust();
      return;
    }
    if (--this.gustCd <= 0) {
      this.gustWarn = GUST_WARN;
      this.gustCd = GUST_GAP_MIN + Math.floor(this.ctx.rand() * GUST_GAP_SPREAD);
      this.ctx.events.push("storm-gust-warn");
    }
  }

  private landGust(): void {
    const { fire } = this.ctx;
    this.ctx.events.push("storm-gust");
    if (this.windbreak) {
      this.windbreak.hurt = 20;
      this.ctx.pops.push({ text: "GUST BLOCKED", color: "#c9e6ff", x: this.windbreak.x, y: this.windbreak.y, z: this.windbreak.z + 24, life: 45 });
      return;
    }
    if (!fire.lit || fire.fuel <= 1) return;
    const raw = GUST_FUEL_MIN + Math.floor(this.ctx.rand() * GUST_FUEL_SPREAD);
    const scaled = this.ctx.hasGrate ? Math.max(1, Math.round(raw * GRATE_DAMAGE_MULT)) : raw;
    const loss = Math.min(fire.fuel - 1, scaled);
    fire.fuel -= loss;
    if (this.ctx.hasGrate) fire.hitNotice = 60;
    fire.level = fire.fuel >= 85 ? 3 : fire.fuel >= 45 ? 2 : 1;
    if (!this.ctx.calm) this.ctx.shake = Math.max(this.ctx.shake, 2.5);
    this.ctx.pops.push({ text: `-${loss} GUST`, color: "#8fb8ff", x: fire.x, y: fire.y, z: 22, life: 50 });
    this.ctx.burst(fire.x, fire.y, 10, "#ff9e44", 10);
  }
}
