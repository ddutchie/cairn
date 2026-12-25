/**
 * Campfire penguins: friendly visitors that waddle or swim up to the fire when
 * it burns warm, settle by it, and leave when danger comes near or they've
 * warmed up, sometimes with an ember the hero can chase down and reclaim.
 *
 * The first system extracted from `LittleFireSim` and the template for the
 * rest: it owns its state, reads and acts on the game only through the
 * `SimCtx` slice it declares, and the sim calls `step()` at the same point in
 * the tick the inline code ran.
 */
import { clamp } from "../../pixel/kinds";
import { BAKE_R as WORLD_R } from "../ground";
import { isSnowy } from "../weather";
import type { SimCtx } from "./ctx";

/** Max friendly penguins visiting the campfire at once. */
export const MAX_PENGUINS = 3;
/** Ticks before the first penguin may arrive in a run. */
const FIRST_SPAWN = 180;

export type PenguinState = "approach" | "cozy" | "leave";

/** Friendly campfire visitor that waddles in to warm up and sometimes leaves with a glowing ember. */
export interface Penguin {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  state: PenguinState;
  spotAngle: number;
  spotDist: number;
  cozyTimer: number;
  carryingEmber: boolean;
  /** In the water last tick (for the splash as it slips in); unset until first stepped. */
  wet?: boolean;
  waddlePhase: number;
  hopTimer: number;
  homeX: number;
  homeY: number;
}

export type PenguinCtx = Pick<SimCtx,
  | "hero" | "turnToNearest" | "turnBack" | "fire" | "tent" | "enemies" | "npcs" | "rimNomad" | "phase" | "weather" | "snowCover" | "calm" | "t"
  | "events" | "pops" | "particles"
  | "rand" | "soundRand" | "nextId" | "soundAt" | "burst" | "addScore"
  | "isWater" | "isEnemyBlocked" | "surfaceZ" | "riverCenterY">;

export class PenguinSystem {
  penguins: Penguin[] = [];
  private spawnCd = FIRST_SPAWN;

  constructor(private readonly ctx: PenguinCtx) {}

  /** A new run: no visitors yet. */
  reset(): void {
    this.penguins = [];
    this.spawnCd = FIRST_SPAWN;
  }

  /** Ticks until the next visitor may arrive, for a saved run. */
  get spawnCountdown(): number { return this.spawnCd; }

  /** Puts back a saved run's visitors and spawn timer. */
  load(penguins: Penguin[], spawnCd: number): void {
    this.penguins = penguins;
    this.spawnCd = spawnCd;
  }

  /** Spawn a friendly penguin from the river/woods to come cozy up by the campfire. */
  spawn(): Penguin {
    const ctx = this.ctx;
    // Prefer arriving from the riverbank side so they waddle/swim up to camp
    const useRiver = ctx.rand() < 0.7;
    let x: number, y: number;
    if (useRiver) {
      x = (ctx.rand() - 0.5) * 220;
      y = ctx.riverCenterY(x);
    } else {
      const a = ctx.rand() * Math.PI * 2;
      const r = 155 + ctx.rand() * 45;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
    }
    // Pick a cozy spot angle biased toward the penguin's arrival side and away from the tent & peers
    const arrivalAng = Math.atan2(y - ctx.fire.y, x - ctx.fire.x);
    let spotAngle = arrivalAng;
    for (let tries = 0; tries < 12; tries++) {
      const spread = tries < 6 ? 1.15 : Math.PI;
      const cand = arrivalAng + (ctx.rand() * 2 - 1) * spread;
      const sx = Math.cos(cand) * 28;
      const sy = Math.sin(cand) * 28;
      const nearTent = Math.hypot(sx - ctx.tent.x, sy - ctx.tent.y) < 26;
      const nearPeer = this.penguins.some((p) => Math.hypot(Math.cos(p.spotAngle) * p.spotDist - sx, Math.sin(p.spotAngle) * p.spotDist - sy) < 16);
      if (!nearTent && !nearPeer) { spotAngle = cand; break; }
    }
    const p: Penguin = {
      id: ctx.nextId(),
      x,
      y,
      z: ctx.surfaceZ(x, y),
      yaw: Math.atan2(-x, -y),
      state: "approach",
      spotAngle,
      spotDist: 24 + ctx.rand() * 9,
      cozyTimer: 480 + Math.floor(ctx.rand() * 360),
      carryingEmber: false,
      waddlePhase: ctx.rand() * Math.PI * 2,
      hopTimer: 0,
      homeX: x,
      homeY: y,
    };
    this.penguins.push(p);
    return p;
  }

  /** Penguins swim freely through water, but stay outside fire pits, tent, and solid rocks. */
  private isBlocked(x: number, y: number): boolean {
    const ctx = this.ctx;
    if (Math.hypot(x - ctx.fire.x, y - ctx.fire.y) < 18) return true;
    for (const n of ctx.npcs) {
      if (Math.hypot(x - n.fireX, y - n.fireY) < 14) return true;
    }
    if (ctx.rimNomad && Math.hypot(x - ctx.rimNomad.fireX, y - ctx.rimNomad.fireY) < 14) return true;
    if (ctx.isWater(x, y)) return false;
    return ctx.isEnemyBlocked(x, y);
  }

  /** Advance a penguin toward (tx, ty), skirting cleanly around fire pits, rocks, and tent. */
  private moveToward(p: Penguin, tx: number, ty: number, spd: number): void {
    const ctx = this.ctx;
    const dx = tx - p.x, dy = ty - p.y;
    const dist = Math.hypot(dx, dy) || 1;
    const baseAng = Math.atan2(dy, dx);
    const nx = clamp(p.x + (dx / dist) * spd, -WORLD_R, WORLD_R);
    const ny = clamp(p.y + (dy / dist) * spd, -WORLD_R, WORLD_R);
    const look = Math.min(dist, Math.max(spd * 4, 8));
    const aheadX = clamp(p.x + Math.cos(baseAng) * look, -WORLD_R, WORLD_R);
    const aheadY = clamp(p.y + Math.sin(baseAng) * look, -WORLD_R, WORLD_R);
    if (!this.isBlocked(nx, ny) && !this.isBlocked(aheadX, aheadY)) {
      p.x = nx;
      p.y = ny;
      p.yaw = Math.atan2(dx, dy);
      return;
    }
    // Choose a consistent tangent side curving away from the fire pit / obstacle
    const cross = (ctx.fire.x - p.x) * dy - (ctx.fire.y - p.y) * dx;
    const pref: 1 | -1 = Math.abs(cross) > 1 ? (cross > 0 ? 1 : -1) : ((p.id & 1) === 0 ? 1 : -1);
    const offsets = [0.65 * pref, 1.05 * pref, 1.45 * pref, 1.85 * pref, -0.85 * pref, -1.45 * pref, 2.25 * pref, -2.25 * pref];
    for (const off of offsets) {
      const sx = clamp(p.x + Math.cos(baseAng + off) * spd, -WORLD_R, WORLD_R);
      const sy = clamp(p.y + Math.sin(baseAng + off) * spd, -WORLD_R, WORLD_R);
      if (!this.isBlocked(sx, sy)) {
        p.yaw = Math.atan2(sx - p.x, sy - p.y);
        p.x = sx;
        p.y = sy;
        return;
      }
    }
  }

  step(): void {
    const ctx = this.ctx;
    // Periodically invite cozy campfire penguins when the fire is warm (snow draws them in faster!)
    if (ctx.fire.lit && ctx.fire.fuel >= 20 && this.penguins.length < MAX_PENGUINS) {
      if (--this.spawnCd <= 0) {
        const nightSlow = ctx.phase === "night" ? 1.8 : 1;
        const snowBoost = isSnowy(ctx.weather) || ctx.snowCover > 0.25 ? 0.65 : 1;
        this.spawn();
        this.spawnCd = Math.round((420 + ctx.rand() * 360) * nightSlow * snowBoost);
      }
    }

    for (let i = this.penguins.length - 1; i >= 0; i--) {
      const p = this.penguins[i];
      const waddleBefore = p.waddlePhase;
      if (p.hopTimer > 0) p.hopTimer--;

      ctx.turnToNearest(p.x, p.y);
      const dHero = Math.hypot(ctx.hero.x - p.x, ctx.hero.y - p.y);
      const nearDanger = ctx.enemies.some((e) => e.hp > 0 && Math.hypot(e.x - p.x, e.y - p.y) < 44);

      if (p.state === "approach") {
        if (!ctx.fire.lit || ctx.fire.fuel < 14 || nearDanger) {
          p.state = "leave";
          continue;
        }
        const tx = ctx.fire.x + Math.cos(p.spotAngle) * p.spotDist;
        const ty = ctx.fire.y + Math.sin(p.spotAngle) * p.spotDist;
        const dx = tx - p.x, dy = ty - p.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= 5) {
          p.state = "cozy";
          p.hopTimer = 18;
          ctx.soundAt("penguin-chirp", p);
          p.yaw = Math.atan2(ctx.fire.x - p.x, ctx.fire.y - p.y);
        } else {
          const inWater = ctx.isWater(p.x, p.y);
          const spd = inWater ? 1.05 : 0.78;
          this.moveToward(p, tx, ty, spd);
          p.waddlePhase += inWater ? 0.16 : 0.24;
        }
      } else if (p.state === "cozy") {
        // Face the hearth and warm flippers
        p.yaw = Math.atan2(ctx.fire.x - p.x, ctx.fire.y - p.y);
        p.cozyTimer--;
        if (dHero < 22 && p.hopTimer === 0 && (ctx.t & 31) === 0) {
          p.hopTimer = 18;
          ctx.soundAt(ctx.soundRand() < 0.5 ? "penguin-chirp" : "penguin-flap", p);
        } else if (p.hopTimer === 0 && ctx.rand() < 0.004) {
          p.hopTimer = 16;
          ctx.soundAt("penguin-chirp", p);
        }
        if (nearDanger || !ctx.fire.lit || ctx.fire.fuel < 15) {
          p.state = "leave";
          p.hopTimer = 16;
          ctx.soundAt("penguin-noot", p);
          ctx.pops.push({ text: "NOOT!", color: "#c7e4ff", x: p.x, y: p.y, z: p.z + 18, life: 36 });
        } else if (p.cozyTimer <= 0) {
          p.state = "leave";
          // Sometimes snatch a tiny glowing ember on the way out (never extinguishes a low fire)
          if (ctx.fire.fuel >= 28 && ctx.rand() < 0.45) {
            p.carryingEmber = true;
            p.hopTimer = 20;
            ctx.fire.fuel = Math.max(20, ctx.fire.fuel - 3);
            ctx.soundAt("penguin-snicker", p);
            ctx.pops.push({ text: "EMBER THIEF!", color: "#ffb347", x: p.x, y: p.y, z: p.z + 20, life: 52 });
            ctx.burst(p.x, p.y, p.z + 10, "#ffb347", 6);
          }
        }
      } else {
        // Leaving camp back toward the river/woods
        if (p.carryingEmber) {
          // Hero can playfully shoo/intercept an ember-carrying penguin to reclaim the ember
          if (dHero < 20) {
            p.carryingEmber = false;
            p.hopTimer = 22;
            ctx.fire.fuel = Math.min(ctx.fire.maxFuel, ctx.fire.fuel + 3);
            ctx.addScore(25);
            ctx.events.push("ember-reclaim");
            ctx.soundAt("penguin-noot", p);
            ctx.pops.push({ text: "NOOT! +3 FIRE", color: "#fff2a0", x: p.x, y: p.y, z: p.z + 20, life: 50 });
            ctx.burst(p.x, p.y, p.z + 10, "#fff2a0", 8);
          } else if (!ctx.calm && (ctx.t & 7) === 0) {
            // Trailing sparks from the ember in its beak
            ctx.particles.push({
              x: p.x + Math.sin(p.yaw) * 6,
              y: p.y + Math.cos(p.yaw) * 6,
              z: p.z + 10,
              vx: (ctx.rand() - 0.5) * 0.25,
              vy: (ctx.rand() - 0.5) * 0.25,
              vz: 0.45 + ctx.rand() * 0.3,
              size: 2,
              color: ctx.rand() < 0.5 ? "#ffb347" : "#fff2a0",
              life: 20,
              maxLife: 20,
              kind: "ember",
            });
          }
        }

        const dx = p.homeX - p.x, dy = p.homeY - p.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= 12 || Math.hypot(p.x, p.y) > 280) {
          this.penguins.splice(i, 1);
          continue;
        }
        const inWater = ctx.isWater(p.x, p.y);
        const spd = (p.carryingEmber ? 0.92 : 0.84) * (inWater ? 1.25 : 1);
        this.moveToward(p, p.homeX, p.homeY, spd);
        p.waddlePhase += inWater ? 0.18 : 0.28;
      }

      const wet = ctx.isWater(p.x, p.y);
      p.z = wet ? -2.2 : ctx.surfaceZ(p.x, p.y);
      if (wet && p.wet === false) ctx.soundAt("penguin-splash", p);
      p.wet = wet;
      // Little flipper-feet pats for penguins waddling close by.
      if (!wet && p.state !== "cozy" && dHero < 70 && Math.floor(p.waddlePhase / Math.PI) !== Math.floor(waddleBefore / Math.PI)) {
        ctx.soundAt("penguin-pat", p);
      }
    }
    ctx.turnBack();
  }
}
