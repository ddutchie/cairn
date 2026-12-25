/**
 * The short-lived things in the air and on the ground: sparks and embers, text
 * pops, scorch marks and shockwaves. The lists themselves stay on the sim (the
 * renderer draws them and a cave expedition swaps them out); this ages them and
 * throws new sparks.
 */
import { PARTICLE_CAP } from "../tuning";
import { isRainy, isSnowy, treeWind } from "../weather";
import type { Projectile } from "../sim";
import type { SimCtx } from "./ctx";

export type ParticleCtx = Pick<SimCtx,
  | "currentZone" | "fire" | "groundHeight" | "hero" | "phase" | "t"
  | "weather" | "gustWarn" | "windbreak" | "calm"
  | "heroClass" | "particles" | "pops" | "rand" | "scorches" | "shockwaves">;

export class ParticleSystem {
  constructor(private readonly ctx: ParticleCtx) {}

  spawnBurst(x: number, y: number, z: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = this.ctx.rand() * Math.PI * 2;
      const sp = 0.6 + this.ctx.rand() * 1.8;
      this.ctx.particles.push({
        x: x + (this.ctx.rand() - 0.5) * 6,
        y: y + (this.ctx.rand() - 0.5) * 6,
        z: z + (this.ctx.rand() - 0.5) * 4,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        vz: 0.5 + this.ctx.rand() * 1.4,
        size: this.ctx.heroClass === "magic" && color === "#2ee6c8" ? 3 : 2,
        color,
        life: 24 + Math.floor(this.ctx.rand() * 14),
        maxLife: 38,
        kind: "spark",
      });
    }
  }

  /** A slow puff of dust that spreads low and settles: stone or clay giving way. */
  spawnDust(x: number, y: number, z: number, color: string, count: number, spread = 1): void {
    for (let i = 0; i < count; i++) {
      const a = this.ctx.rand() * Math.PI * 2;
      const sp = (0.25 + this.ctx.rand() * 0.55) * spread;
      const life = 40 + Math.floor(this.ctx.rand() * 30);
      this.ctx.particles.push({
        x: x + Math.cos(a) * 2, y: y + Math.sin(a) * 2, z: z + this.ctx.rand() * 3,
        vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, vz: 0.05 + this.ctx.rand() * 0.12,
        size: 2 + this.ctx.rand() * 1.5, color, life, maxLife: life, kind: "smoke",
      });
    }
  }

  // ── What the valley gives off by itself ──────────────────────────────────

  /** A spark off the campfire. */
  hearthEmber(): void {
    this.ctx.particles.push({
      x: this.ctx.fire.x + (this.ctx.rand() - 0.5) * 7,
      y: this.ctx.fire.y + (this.ctx.rand() - 0.5) * 7,
      z: 4,
      vx: (this.ctx.rand() - 0.5) * 0.25,
      vy: (this.ctx.rand() - 0.5) * 0.25,
      vz: 0.65 + this.ctx.rand() * 0.55,
      size: this.ctx.fire.level >= 2 ? 3 : 2,
      color: this.ctx.rand() < 0.45 ? "#fff2a0" : this.ctx.rand() < 0.8 ? "#ff9e44" : "#ff5232",
      life: 22,
      maxLife: 22,
      kind: "ember", hearth: true,
    });
  }

  /** Now and then, steam off the campfire in the rain or snow; smoke when it burns low. */
  hearthSmoke(): void {
    const steamy = isRainy(this.ctx.weather) || (isSnowy(this.ctx.weather) && (this.ctx.t & 15) === 0);
    if ((!steamy && this.ctx.fire.fuel >= 20) || (this.ctx.t & 7) !== 0) return;
    this.ctx.particles.push({
      x: this.ctx.fire.x + (this.ctx.rand() - 0.5) * 10,
      y: this.ctx.fire.y + (this.ctx.rand() - 0.5) * 10,
      z: 10,
      vx: (this.ctx.rand() - 0.5) * 0.2,
      vy: (this.ctx.rand() - 0.5) * 0.2,
      vz: 0.7 + this.ctx.rand() * 0.4,
      size: 3,
      color: steamy ? "#c8d8ea" : "#5a5a62",
      life: 60,
      maxLife: 60,
      kind: "smoke", hearth: true,
    });
  }

  /** A wanderer's fire with its wood nearly spent. */
  campSmoke(at: { fireX: number; fireY: number; fireZ: number }): void {
    this.ctx.particles.push({
      x: at.fireX + (this.ctx.rand() - 0.5) * 4,
      y: at.fireY + (this.ctx.rand() - 0.5) * 4,
      z: at.fireZ + 8,
      vx: (this.ctx.rand() - 0.5) * 0.15,
      vy: (this.ctx.rand() - 0.5) * 0.15,
      vz: 0.55 + this.ctx.rand() * 0.25,
      size: 2,
      color: "#8b98bc",
      life: 32,
      maxLife: 32,
      kind: "smoke",
    });
  }

  campEmber(at: { fireX: number; fireY: number; fireZ: number; accent: string }): void {
    this.ctx.particles.push({
      x: at.fireX + (this.ctx.rand() - 0.5) * 5,
      y: at.fireY + (this.ctx.rand() - 0.5) * 5,
      z: at.fireZ + 3,
      vx: (this.ctx.rand() - 0.5) * 0.2,
      vy: (this.ctx.rand() - 0.5) * 0.2,
      vz: 0.55 + this.ctx.rand() * 0.45,
      size: 2,
      color: this.ctx.rand() < 0.5 ? at.accent : "#ffb347",
      life: 20,
      maxLife: 20,
      kind: "ember",
    });
  }

  torchEmber(at: { x: number; y: number; z: number }): void {
    this.ctx.particles.push({
      x: at.x + (this.ctx.rand() - 0.5) * 4,
      y: at.y + (this.ctx.rand() - 0.5) * 4,
      z: at.z + 9,
      vx: (this.ctx.rand() - 0.5) * 0.25,
      vy: (this.ctx.rand() - 0.5) * 0.25,
      vz: 0.65 + this.ctx.rand() * 0.45,
      size: 2,
      color: "#ffb347",
      life: 18,
      maxLife: 18,
      kind: "ember",
    });
  }

  /** Fireflies about the hero at dusk and night; leaves on the wind by day. */
  drift(): void {
    if (this.ctx.calm || (this.ctx.t & 7) !== 0) return;
    if (this.ctx.phase !== "day" || this.ctx.currentZone === "hollow") {
      const a = this.ctx.rand() * Math.PI * 2;
      const r = 20 + this.ctx.rand() * 110;
      const fx = this.ctx.hero.x + Math.cos(a) * r;
      const fy = this.ctx.hero.y + Math.sin(a) * r;
      this.ctx.particles.push({
        x: fx,
        y: fy,
        z: this.ctx.groundHeight(fx, fy) + 6 + this.ctx.rand() * 12,
        vx: (this.ctx.rand() - 0.5) * 0.35,
        vy: (this.ctx.rand() - 0.5) * 0.35,
        vz: (this.ctx.rand() - 0.5) * 0.2,
        size: 2,
        color: this.ctx.currentZone === "hollow" ? "#2ee6c8" : "#c8ff7a",
        life: 36,
        maxLife: 36,
        kind: "firefly",
      });
    } else if (this.ctx.weather !== "clear") {
      const lx = this.ctx.hero.x + (this.ctx.rand() - 0.5) * 160;
      const ly = this.ctx.hero.y + (this.ctx.rand() - 0.5) * 160;
      this.ctx.particles.push({
        x: lx,
        y: ly,
        z: this.ctx.groundHeight(lx, ly) + 28,
        vx: -0.6 - this.ctx.rand() * 0.5,
        vy: -0.3,
        vz: -0.55,
        size: 2,
        color: this.ctx.rand() < 0.5 ? "#d9823b" : "#c4512d",
        life: 38,
        maxLife: 38,
        kind: "leaf",
      });
    }
  }

  // ── What shots leave behind ──────────────────────────────────────────────

  /** The trail of a Mystic's shot. */
  shotSpark(p: Projectile): void {
    this.ctx.particles.push({
      x: p.x + (this.ctx.rand() - 0.5) * 4,
      y: p.y + (this.ctx.rand() - 0.5) * 4,
      z: p.z,
      vx: (this.ctx.rand() - 0.5) * 0.4,
      vy: (this.ctx.rand() - 0.5) * 0.4,
      vz: 0.3,
      size: 2,
      color: p.forged ? "#ffad58" : p.color,
      life: 14,
      maxLife: 14,
      kind: "spark",
    });
  }

  /** Sparks along a burst's leap from one foe to the next. */
  leap(from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }, color: string): void {
    const dx = to.x - from.x, dy = to.y - from.y, steps = Math.max(3, Math.round((Math.hypot(dx, dy) || 1) / 8));
    for (let k = 1; k < steps; k++) {
      const u = k / steps;
      this.ctx.particles.push({
        x: from.x + dx * u, y: from.y + dy * u, z: from.z + 10 + (to.z - from.z) * u + Math.sin(u * Math.PI) * 6,
        vx: 0, vy: 0, vz: 0.2, size: 2, color, life: 12, maxLife: 12, kind: "spark",
      });
    }
  }

  /** Alternate boots, throwing a small fan back along the stride without consuming gameplay RNG. */
  footSpray(h: { x: number; y: number; z: number; yaw: number; walkPhase: number }, surface: "snow" | "water"): void {
    if (this.ctx.calm || this.ctx.particles.length + 3 > PARTICLE_CAP) return;
    const side = Math.floor(h.walkPhase / Math.PI) % 2 ? -1 : 1;
    const dx = Math.sin(h.yaw), dy = Math.cos(h.yaw), snow = surface === "snow";
    for (let i = 0; i < 3; i++) {
      const out = side * (.12 + i * .21), back = .52 - .14 * i;
      const life = (snow ? 11 : 9) + i;
      const gravity = snow ? .052 : .105;
      this.ctx.particles.push({
        x: h.x + side * dy * 2, y: h.y - side * dx * 2, z: h.z + .65,
        vx: dy * out - dx * back, vy: -dx * out - dy * back, vz: gravity * (life - 1) / 2,
        gravity, size: (snow ? 1 : .82) - .13 * i, life, maxLife: life, kind: "box",
        color: snow ? "#e0effa" : i === 1 ? "#daffff" : "#85cce8",
      });
    }
  }

  stepParticles(): void {
    const wind = this.ctx.calm ? 0 : treeWind(this.ctx.weather, this.ctx.gustWarn);
    for (let i = this.ctx.particles.length - 1; i >= 0; i--) {
      const p = this.ctx.particles[i];
      if (p.hearth && wind) {
        // The stakes shelter low sparks. Smoke catches the breeze above them.
        const exposure = this.ctx.windbreak ? Math.min(1, 0.2 + Math.max(0, p.z - 12) / 14) : 1;
        p.vx += wind * (.85 + .3 * Math.sin((p.maxLife - p.life) * .21 + p.y * .09)) * exposure * (p.kind === "smoke" ? 0.014 : 0.009);
      }
      p.x += p.vx;
      p.y += p.vy;
      p.z += p.vz;
      if (p.gravity) {
        p.vz -= p.gravity;
        p.size *= .97;
      }
      p.vx *= 0.94;
      p.vy *= 0.94;
      if (--p.life <= 0) this.ctx.particles.splice(i, 1);
    }
    if (this.ctx.particles.length > PARTICLE_CAP) this.ctx.particles.splice(0, this.ctx.particles.length - PARTICLE_CAP);
    for (let i = this.ctx.pops.length - 1; i >= 0; i--) {
      const p = this.ctx.pops[i];
      p.z += 0.35;
      if (--p.life <= 0) this.ctx.pops.splice(i, 1);
    }
    for (let i = this.ctx.scorches.length - 1; i >= 0; i--) {
      if (--this.ctx.scorches[i].ttl <= 0) this.ctx.scorches.splice(i, 1);
    }
    for (let i = this.ctx.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.ctx.shockwaves[i];
      if (--sw.life <= 0) {
        this.ctx.shockwaves.splice(i, 1);
        continue;
      }
      sw.r = sw.maxR * (1 - sw.life / sw.maxLife);
    }
  }
}
