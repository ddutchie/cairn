/**
 * The short-lived things in the air and on the ground: sparks and embers, text
 * pops, scorch marks and shockwaves. The lists themselves stay on the sim (the
 * renderer draws them and a cave expedition swaps them out); this ages them and
 * throws new sparks.
 */
import { PARTICLE_CAP } from "../tuning";
import { treeWind } from "../weather";
import type { SimCtx } from "./ctx";

export type ParticleCtx = Pick<SimCtx,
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
