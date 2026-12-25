/**
 * Things in flight: the hero's and the camp's shots, and the spitters' lobbed
 * globs. The lists stay on the sim.
 */
import { PITCH_BURN, STORM_GLASS_REACH, STORM_GLASS_SHARE } from "../relics";
import { clamp } from "../../pixel/kinds";
import { SPIT_SPLASH } from "../foes/spitter";
import { FOES } from "../foes";
import type { Enemy, Projectile } from "../sim";
import {
  BURN_SHARE, BURN_TICKS, CHAIN_RANGE, CHAIN_SHARE, ROPE_BOSS_TICKS, ROPE_TICKS,
} from "../skills";
import type { SimCtx } from "./ctx";

export type ProjectileCtx = Pick<SimCtx,
  | "breakCavePot" | "burst" | "lineIsClear" | "damageEnemy" | "enemies" | "fire" | "stage"
  | "foeShots" | "gearBurst" | "hasSkill" | "hero" | "turnToOwner" | "turnBack" | "eachStanding" | "relicLevel" | "particles" | "pops" | "projectiles" | "rand" | "soundAt" | "strikeFire"
  | "strikeHero" | "surfaceZ" | "t">;

/** The axe heads back to the hand, with this long to get there. */
function turnAxe(p: Projectile): void {
  if (p.returning) return;
  p.returning = true;
  p.life = 120;
}

export class ProjectileSystem {
  constructor(private readonly ctx: ProjectileCtx) {}

  stepProjectiles(): void {
    this.stepShots();
    this.ctx.turnBack();
  }

  /** Each shot flies as whoever loosed it: their skills ride on it. */
  private stepShots(): void {
    for (let i = this.ctx.projectiles.length - 1; i >= 0; i--) {
      const p = this.ctx.projectiles[i];
      this.ctx.turnToOwner(p.by);
      if (p.returning && this.stepReturningAxe(p)) {
        this.ctx.projectiles.splice(i, 1);
        continue;
      }
      if (!this.ctx.lineIsClear(p.x, p.y, p.x + p.vx, p.y + p.vy)) {
        if (p.axe && !p.returning) { turnAxe(p); continue; }
        if (p.bank) {
          const blockedX = !this.ctx.lineIsClear(p.x, p.y, p.x + p.vx, p.y);
          const blockedY = !this.ctx.lineIsClear(p.x, p.y, p.x, p.y + p.vy);
          if (blockedX || !blockedY) p.vx *= -1;
          if (blockedY || !blockedX) p.vy *= -1;
          this.ctx.soundAt("impact-magic", p);
          this.ctx.burst(p.x, p.y, p.z, p.color, 7);
          p.bank = false;
          p.legendary = p.bankBurst;
          p.life--;
          continue;
        }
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
          color: p.forged ? "#ffad58" : p.color,
          life: 14,
          maxLife: 14,
          kind: "spark",
        });
      }

      const room = this.ctx.stage?.world;
      const pot = room?.pots.find(pot => !pot.broken && Math.hypot(p.x - pot.x, p.y - pot.y) < 7 &&
        this.ctx.lineIsClear(p.x, p.y, pot.x, pot.y));
      if (pot) {
        this.ctx.breakCavePot(pot);
        if (p.axe) turnAxe(p);
        else this.ctx.projectiles.splice(i, 1);
        continue;
      }
      let hit = false;
      const fromHero = !p.fromWisp;
      const fromTurret = Boolean(p.fromWisp);
      for (const e of this.ctx.enemies) {
        if (e.hp <= 0 || p.piercedFoe === e.id || p.volleyHits?.has(e.id)) continue;
        if (Math.hypot(e.x - p.x, e.y - p.y) <= 16 && this.ctx.lineIsClear(p.x, p.y, e.x, e.y)) {
          hit = true;
          if (p.splash > 0 && !p.fromWisp) this.ctx.soundAt("impact-magic", p);
          const l = Math.hypot(p.vx, p.vy) || 1;
          const atDistance = p.longshot && Math.hypot(e.x - (p.originX ?? p.x), e.y - (p.originY ?? p.y)) >= 96;
          const damage = atDistance ? Math.round(p.damage * 1.36) : p.damage;
          const chilled = !!e.chilled;
          p.volleyHits?.add(e.id);
          this.ctx.damageEnemy(e, damage, p.vx / l, p.vy / l, fromHero, fromTurret);
          if (p.chill && e.hp > 0) e.chilled = e.isBoss || e.caveBoss ? 18 : 82;
          if (p.legendary && (!p.chill || chilled) && (!p.longshot || atDistance)) {
            this.ctx.gearBurst(e, damage, p.volleyHits);
            p.legendary = false;
          }
          if (p.splash > 0) {
            for (const other of this.ctx.enemies) {
              if (other === e || other.hp <= 0 || p.volleyHits?.has(other.id)) continue;
              if (Math.hypot(other.x - p.x, other.y - p.y) <= p.splash &&
                this.ctx.lineIsClear(p.x, p.y, other.x, other.y)) {
                p.volleyHits?.add(other.id);
                this.ctx.damageEnemy(other, Math.round(damage * 0.65), p.vx / l, p.vy / l, fromHero, fromTurret);
              }
            }
          }
          if (fromHero) this.skillHit(p, e);
          if (p.axe) {
            // The axe bites and turns for home; it never strikes the same foe twice running.
            p.piercedFoe = e.id;
            turnAxe(p);
            hit = false;
          } else if (p.pierce && p.piercedFoe === undefined) {
            p.piercedFoe = e.id;
            p.damage = Math.round(p.damage * 0.75);
            hit = false;
          }
          break;
        }
      }

      if (p.axe && p.life <= 0 && !p.returning) {
        turnAxe(p);
        continue;
      }
      if (hit || (p.life <= 0 && !p.axe)) {
        this.ctx.projectiles.splice(i, 1);
      }
    }
  }

  /** The axe flies back to the hero's hand; true once it is caught (or lost). */
  private stepReturningAxe(p: Projectile): boolean {
    const h = this.ctx.hero;
    const dx = h.x - p.x, dy = h.y - p.y, dz = h.z + 11 - p.z;
    const d = Math.hypot(dx, dy);
    if (d < 9) return true;
    // A turn for home is quick but not instant, so the flight back is an arc.
    const speed = Math.hypot(p.vx, p.vy) || 5;
    p.vx += (dx / d * speed - p.vx) * 0.35;
    p.vy += (dy / d * speed - p.vy) * 0.35;
    p.vz = dz / Math.max(3, d / speed);
    // Lost if it can't find its way back (a wall in the cavern, say).
    return p.life <= 0;
  }

  /** Class skills that ride on a hero's shot (`skills.ts`). */
  private skillHit(p: Projectile, e: Enemy): void {
    if (p.burn && e.hp > 0) {
      e.burn = { t: Math.round(BURN_TICKS * PITCH_BURN[this.ctx.relicLevel("pitch-fletching")]), dmg: Math.max(1, Math.round(p.damage * BURN_SHARE)) };
    }
    if (p.rope && e.hp > 0 && !FOES[e.kind].flies) {
      e.pinned = e.isBoss ? ROPE_BOSS_TICKS : ROPE_TICKS;
      this.ctx.pops.push({ text: "PINNED!", color: "#e8d6a8", x: e.x, y: e.y, z: e.z + (e.isBoss ? 46 : 22), life: 36 });
    }
    if (p.cls === "magic" && !p.fromWisp && this.ctx.hasSkill("chain-burst")) this.chainBurst(p, e);
  }

  /** Chained bursts: the Mystic's burst leaps on to the nearest foe beyond its splash. */
  private chainBurst(p: Projectile, from: Enemy): void {
    const glass = this.ctx.relicLevel("storm-glass");
    let next: Enemy | null = null, bestD = CHAIN_RANGE * STORM_GLASS_REACH[glass];
    for (const o of this.ctx.enemies) {
      if (o === from || o.hp <= 0) continue;
      const d = Math.hypot(o.x - from.x, o.y - from.y);
      if (d > p.splash && d <= bestD && this.ctx.lineIsClear(from.x, from.y, o.x, o.y)) { next = o; bestD = d; }
    }
    if (!next) return;
    const dx = next.x - from.x, dy = next.y - from.y, l = Math.hypot(dx, dy) || 1;
    // A run of sparks along the leap.
    const steps = Math.max(3, Math.round(l / 8));
    for (let k = 1; k < steps; k++) {
      const u = k / steps;
      this.ctx.particles.push({
        x: from.x + dx * u, y: from.y + dy * u, z: from.z + 10 + (next.z - from.z) * u + Math.sin(u * Math.PI) * 6,
        vx: 0, vy: 0, vz: 0.2, size: 2, color: p.forged ? "#ffad58" : "#9ff7ea", life: 12, maxLife: 12, kind: "spark",
      });
    }
    this.ctx.damageEnemy(next, Math.max(1, Math.round(p.damage * Math.max(CHAIN_SHARE, STORM_GLASS_SHARE[glass]))), dx / l, dy / l, true, false);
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
      if (shot.atFire && !this.ctx.stage) {
        if (Math.hypot(shot.tx - this.ctx.fire.x, shot.ty - this.ctx.fire.y) <= 24 && this.ctx.fire.hurtTimer === 0) {
          this.ctx.fire.hurtTimer = 18;
          if (this.ctx.strikeFire(shot.damage)) return;
        }
      } else {
        let ended = false;
        this.ctx.eachStanding(() => {
          const { hero } = this.ctx;
          if (!ended && Math.hypot(shot.tx - hero.x, shot.ty - hero.y) <= SPIT_SPLASH && hero.hurtTimer <= 0) ended = this.ctx.strikeHero(shot.damage);
        });
        if (ended) return;
      }
    }
  }
}
