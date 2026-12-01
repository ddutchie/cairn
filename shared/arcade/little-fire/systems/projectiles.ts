/**
 * Things in flight: the hero's and the camp's shots, and the spitters' lobbed
 * globs. The lists stay on the sim.
 */
import { clamp } from "../../pixel/kinds";
import { SPIT_SPLASH } from "../foes/spitter";
import type { Enemy } from "../sim";
import type { SimCtx } from "./ctx";

export type ProjectileCtx = Pick<SimCtx,
  | "breakCavePot" | "burst" | "cave" | "caveLineIsClear" | "caveRoom" | "damageEnemy" | "enemies" | "fire"
  | "foeShots" | "hero" | "particles" | "projectiles" | "rand" | "soundAt" | "strikeFire" | "strikeHero"
  | "surfaceZ" | "t">;

export class ProjectileSystem {
  constructor(private readonly ctx: ProjectileCtx) {}

  stepProjectiles(): void {
    for (let i = this.ctx.projectiles.length - 1; i >= 0; i--) {
      const p = this.ctx.projectiles[i];
      if (!this.ctx.caveLineIsClear(p.x, p.y, p.x + p.vx, p.y + p.vy)) {
        this.ctx.soundAt(p.cls === "magic" ? "impact-magic" : "impact-stone", p);
        this.ctx.projectiles.splice(i, 1);
        continue;
      }
      p.x += p.vx;
      p.y += p.vy;
      p.z += p.vz;
      p.life--;

      if (p.cls === "magic" && (this.ctx.t & 1) === 0) {
        this.ctx.particles.push({
          x: p.x + (this.ctx.rand() - 0.5) * 4,
          y: p.y + (this.ctx.rand() - 0.5) * 4,
          z: p.z,
          vx: (this.ctx.rand() - 0.5) * 0.4,
          vy: (this.ctx.rand() - 0.5) * 0.4,
          vz: 0.3,
          size: 2,
          color: p.forged ? "#ffad58" : "#2ee6c8",
          life: 14,
          maxLife: 14,
          kind: "spark",
        });
      }

      const room = this.ctx.caveRoom;
      const pot = room?.pots.find(pot => !pot.broken && Math.hypot(p.x - pot.x, p.y - pot.y) < 7 &&
        this.ctx.caveLineIsClear(p.x, p.y, pot.x, pot.y));
      if (pot) {
        this.ctx.breakCavePot(pot);
        this.ctx.projectiles.splice(i, 1);
        continue;
      }
      let hit = false;
      const fromHero = !p.fromWisp;
      const fromTurret = Boolean(p.fromWisp);
      for (const e of this.ctx.enemies) {
        if (e.hp <= 0 || p.piercedFoe === e.id) continue;
        if (Math.hypot(e.x - p.x, e.y - p.y) <= 16 && this.ctx.caveLineIsClear(p.x, p.y, e.x, e.y)) {
          hit = true;
          if (p.splash > 0 && !p.fromWisp) this.ctx.soundAt("impact-magic", p);
          const l = Math.hypot(p.vx, p.vy) || 1;
          this.ctx.damageEnemy(e, p.damage, p.vx / l, p.vy / l, fromHero, fromTurret);
          if (p.splash > 0) {
            for (const other of this.ctx.enemies) {
              if (other === e || other.hp <= 0) continue;
              if (Math.hypot(other.x - p.x, other.y - p.y) <= p.splash &&
                this.ctx.caveLineIsClear(p.x, p.y, other.x, other.y)) {
                this.ctx.damageEnemy(other, Math.round(p.damage * 0.65), p.vx / l, p.vy / l, fromHero, fromTurret);
              }
            }
          }
          if (p.pierce && p.piercedFoe === undefined) {
            p.piercedFoe = e.id;
            p.damage = Math.round(p.damage * 0.75);
            hit = false;
          }
          break;
        }
      }

      if (hit || p.life <= 0) {
        this.ctx.projectiles.splice(i, 1);
      }
    }
  }

  /** A spitter looses its glob at the spot it marked when it began to wind up. */
  launchFoeShot(e: Enemy, aim: { x: number; y: number; atFire: boolean }): void {
    this.ctx.soundAt("foe-spit-release", e);
    const d = Math.hypot(aim.x - e.x, aim.y - e.y);
    this.ctx.foeShots.push({
      x0: e.x, y0: e.y, z0: e.z + 9, tx: aim.x, ty: aim.y, tz: this.ctx.surfaceZ(aim.x, aim.y),
      x: e.x, y: e.y, z: e.z + 9, age: 0, life: Math.round(clamp(d / 2.4, 24, 46)),
      damage: aim.atFire ? Math.max(1, Math.round(e.damage * 0.6)) : e.damage, atFire: aim.atFire, cave: !!e.cave,
    });
    this.ctx.burst(e.x, e.y, e.z + 9, e.cave ? "#9ff1ff" : "#ffb347", 4);
  }

  /** Globs arc to their mark and splash; step out of the marked ring to dodge. */
  stepFoeShots(): void {
    for (let i = this.ctx.foeShots.length - 1; i >= 0; i--) {
      const shot = this.ctx.foeShots[i];
      const u = ++shot.age / shot.life;
      shot.x = shot.x0 + (shot.tx - shot.x0) * u;
      shot.y = shot.y0 + (shot.ty - shot.y0) * u;
      shot.z = shot.z0 + (shot.tz - shot.z0) * u + Math.sin(Math.PI * u) * 34;
      if (u < 1) continue;
      this.ctx.foeShots.splice(i, 1);
      this.ctx.soundAt("foe-spit-splash", { x: shot.tx, y: shot.ty });
      this.ctx.burst(shot.tx, shot.ty, shot.tz + 3, shot.cave ? "#9ff1ff" : "#ff9a3d", 9);
      if (shot.atFire && !this.ctx.cave) {
        if (Math.hypot(shot.tx - this.ctx.fire.x, shot.ty - this.ctx.fire.y) <= 24 && this.ctx.fire.hurtTimer === 0) {
          this.ctx.fire.hurtTimer = 18;
          if (this.ctx.strikeFire(shot.damage)) return;
        }
      } else if (Math.hypot(shot.tx - this.ctx.hero.x, shot.ty - this.ctx.hero.y) <= SPIT_SPLASH && this.ctx.hero.hurtTimer <= 0) {
        if (this.ctx.strikeHero(shot.damage)) return;
      }
    }
  }
}
