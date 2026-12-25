/**
 * Cinder Titan: the night boss, with a telegraphed Ground Slam, a Cinder Charge
 * when poked from range, and an enrage below half health. `spawnBoss` sets its
 * stats, so the tuning here only covers what the shared tables read.
 *
 * Cavern bosses are titans too: they run `stepCaveBoss` in the sim and share
 * this brain.
 */
import { posePart, type RigKit, type RigPose } from "../../pixel/rig";
import { CINDER_TRIAL_NIGHT, TITAN_SLAM_RECOVER, TITAN_SLAM_WINDUP } from "../night-waves";
import type { Enemy } from "../sim";
import { bipedRig } from "./biped";
import { defineFoe } from "./types";

export interface TitanBrain {
  slamEcho?: "queued" | "released";
  slamCd: number;
  slamWindup: number;
  slamRecover: number;
  slamRadius: number;
  /** Cinder Charge: ticks left, ticks until the next, and how kited it feels. */
  chargeTimer: number;
  chargeCd: number;
  kitedTicks: number;
  /** Phase two, below half health. */
  enraged: boolean;
}

const SLAM_RADIUS = 76, ECHO_RADIUS = 98;

/** A titan's state; undefined for any other kind. */
export function titanBrain(e: Enemy): TitanBrain | undefined {
  return e.kind === "titan" ? (e.brain as TitanBrain) : undefined;
}

/** A titan's arms and torso held at a pitch, and its lift set when given. */
function titanArms(pose: RigPose, kit: RigKit, arms: number, torso: number, lift?: number): void {
  const t = posePart(kit, pose, "torso"), l = posePart(kit, pose, "armL"), r = posePart(kit, pose, "armR");
  if (l) l.pitch = arms;
  if (r) r.pitch = arms;
  if (t) t.pitch = torso;
  if (lift !== undefined) pose.lift = lift;
}

export const titan = defineFoe<TitanBrain>({
  kind: "titan",
  tuning: { hp: [22, 3], speed: 0.8, damage: 6, windup: 0, reach: 30, mass: 25, score: 350, deathCue: "foe-death-titan" },
  look: {
    rigScale: 1.85, hitSquash: 0.06, deathStyle: { spin: 0.25, bounce: 0.08, spread: 0.75, up: 0.7, life: 1.4 },
    deathFlash: { dz: 12, rgb: [1, 0.45, 0.18], power: 1.8, size: 34, radius: 175 },
    decal: { r: 16, color: [46, 38, 30] },
    bar: { z: 34, w: 32 },
  },
  rig: bipedRig(7, 4, 14, 4, undefined, { kneeZ: 2, elbowZ: 9 }),
  menace: 3,
  ambientCall: "foe-ambient-titan",
  killImpact: { hitstop: 6, shake: 4.0 },

  brain: () => ({
    slamCd: 35, slamWindup: 0, slamRecover: 0, slamRadius: SLAM_RADIUS,
    chargeTimer: 0, chargeCd: 80, kitedTicks: 0, enraged: false,
  }),
  tick: (b, t) => {
    if (b.chargeTimer > 0) b.chargeTimer--;
    if (b.chargeCd > 0) b.chargeCd--;
    if (b.kitedTicks > 0 && (t & 3) === 0) b.kitedTicks--;
  },
  act: (e, b, ctx, dHero, dFire) => {
    const { hero, fire } = ctx;
    const slamRadius = b.slamRadius;
    if (b.slamCd > 0) b.slamCd--;
    if (b.slamWindup > 0) {
      const sx = dHero <= slamRadius + 30 ? hero.x : fire.x;
      const sy = dHero <= slamRadius + 30 ? hero.y : fire.y;
      e.yaw = Math.atan2(sx - e.x, sy - e.y);
      b.slamWindup--;
      if (!ctx.calm && (b.slamWindup & 3) === 0) {
        ctx.particle({
          x: e.x + (ctx.rand() - 0.5) * 14,
          y: e.y + (ctx.rand() - 0.5) * 14,
          z: e.z + 12,
          vx: (ctx.rand() - 0.5) * 0.4,
          vy: (ctx.rand() - 0.5) * 0.4,
          vz: 0.9 + ctx.rand() * 0.5,
          size: 2,
          color: "#ffb347",
          life: 16,
          maxLife: 16,
          kind: "ember",
        });
      }
      if (b.slamWindup === 0) {
        b.slamRecover = TITAN_SLAM_RECOVER;
        b.slamCd = b.enraged ? 130 : 185;
        if (ctx.day >= CINDER_TRIAL_NIGHT && b.enraged && !b.slamEcho) {
          b.slamEcho = "queued";
          b.slamCd = 42;
        }
        ctx.shockwave({ x: e.x, y: e.y, z: e.z, r: 10, maxR: slamRadius, life: 20, maxLife: 20, color: "#ff7242" });
        ctx.addScorch(e.x, e.y, 34, 1200);
        ctx.burst(e.x, e.y, e.z + 6, "#ff7242", 18);
        ctx.soundAt("foe-titan-slam", e);
        ctx.shake(5.5);

        let ended = false;
        ctx.eachStanding(() => {
          const { hero } = ctx;
          if (ended || Math.hypot(hero.x - e.x, hero.y - e.y) > slamRadius) return;
          const slamDmg = ctx.damageToHero(e.damage, ctx.heroClass === "melee" ? 0.85 : 1.1);
          hero.hp = Math.max(0, hero.hp - slamDmg);
          hero.hurtTimer = 18;
          ctx.emit("hero-hurt");
          ctx.pop({ text: `-${slamDmg} HP`, color: "#ff4d6d", x: hero.x, y: hero.y, z: hero.z + 20, life: 45 });
          if (hero.hp <= 0) {
            ctx.endRun(`CRUSHED BY THE ${e.title ?? "CINDER TITAN"}`, "hero");
            ended = !ctx.heroDown;
            return;
          }
          ctx.knockHeroDown(e.x, e.y);
        });
        if (ended) return "end";

        if (dFire <= 58) {
          const fireDamage = ctx.damageToFire(e.damage * (1 - dFire / 75) * 0.7);
          fire.fuel = Math.max(0, fire.fuel - fireDamage);
          fire.hitNotice = 60;
          ctx.emit("hearth-hit");
          ctx.pop({ text: `-${fireDamage} FIRE`, color: "#ff4d6d", x: fire.x, y: fire.y, z: 20, life: 45 });
          if (fire.fuel <= 0) {
            ctx.endRun("THE LITTLE FIRE WAS EXTINGUISHED", "fire");
            return "end";
          }
        }
      }
      return "done";
    }
    if (b.slamRecover > 0) {
      b.slamRecover--;
      return "done";
    }
    const echo = b.slamEcho === "queued";
    if (b.slamCd <= 0 && (echo || dHero <= SLAM_RADIUS * 0.95 || dFire <= SLAM_RADIUS * 0.82)) {
      b.slamRadius = echo ? ECHO_RADIUS : SLAM_RADIUS;
      if (echo) b.slamEcho = "released";
      b.slamWindup = TITAN_SLAM_WINDUP;
      ctx.soundAt("foe-titan-tell", e);
      b.chargeTimer = 0;
      b.kitedTicks = 0;
      ctx.pop({ text: echo ? "CINDER ECHO!" : "GROUND SLAM!", color: "#ffb347", x: e.x, y: e.y, z: e.z + 46, life: 42 });
      return "done";
    }
    // Cinder Charge gap-closer when poked from range outside slam radius
    if (b.chargeCd <= 0 && b.chargeTimer <= 0 && b.kitedTicks >= 45 && dHero > slamRadius * 0.9) {
      b.chargeTimer = 40;
      b.chargeCd = 190;
      b.kitedTicks = 0;
      ctx.pop({ text: "CINDER CHARGE!", color: "#ff7242", x: e.x, y: e.y, z: e.z + 44, life: 42 });
      ctx.burst(e.x, e.y, e.z + 10, "#ff7242", 10);
    }
    if (b.chargeTimer > 0 && !ctx.calm && (ctx.t & 3) === 0) {
      ctx.particle({
        x: e.x + (ctx.rand() - 0.5) * 10,
        y: e.y + (ctx.rand() - 0.5) * 10,
        z: e.z + 8,
        vx: (ctx.rand() - 0.5) * 0.4,
        vy: (ctx.rand() - 0.5) * 0.4,
        vz: 0.7 + ctx.rand() * 0.4,
        size: 2,
        color: "#ff7242",
        life: 16,
        maxLife: 16,
        kind: "ember",
      });
    }
    return undefined;
  },
  target: (e, b, _ctx, dHero, dFire) => b.chargeTimer > 0 || (dFire > 55 && (dHero < 125 || (e.aggroTimer ?? 0) > 0)),
  speed: (_e, b, speed) => {
    let s = speed;
    if (b.enraged) s *= 1.2;
    if (b.chargeTimer > 0) s *= 1.7;
    return s;
  },
  busy: (b) => b.slamWindup > 0,
  interrupt: (_e, b) => {
    if (b.slamWindup <= 0) return false;
    b.slamWindup = 0;
    b.slamRecover = TITAN_SLAM_RECOVER;
    b.slamCd = b.enraged ? 130 : 185;
    if (b.slamEcho === "queued") b.slamEcho = "released";
    return true;
  },
  braced: (b) => b.slamWindup > 0,

  // Super-armor during the slam wind-up, so the telegraph always completes.
  armor: (e, b, damage) => (b.slamWindup > 0 || e.caveAttack ? Math.max(1, Math.round(damage * 0.55)) : damage),
  struck: (e, b, ctx) => {
    if (b.slamWindup > 0) return;
    if (Math.hypot(ctx.hero.x - e.x, ctx.hero.y - e.y) > b.slamRadius) b.kitedTicks += 18;
  },
  unstoppable: (e, b) => b.slamWindup > 0 || b.chargeTimer > 0 || !!e.caveAttack,
  wounded: (e, b, ctx) => {
    if (b.enraged || e.hp <= 0 || e.hp > e.maxHp * 0.5) return;
    b.enraged = true;
    b.slamCd = Math.min(b.slamCd, 40);
    ctx.burst(e.x, e.y, e.z + 14, "#ff5a2a", 16);
    ctx.pop({ text: e.caveBoss || e.title ? "ENRAGED!" : "TITAN ENRAGED!", color: e.caveBoss?.color ?? "#ff5a2a", x: e.x, y: e.y, z: e.z + 44, life: 60 });
    ctx.shake(3.0);
  },
  onDeath: (e, ctx) => {
    ctx.burst(e.x, e.y, e.z + 10, "#ff7242", 22);
    ctx.burst(e.x, e.y, e.z + 6, "#8a8178", 12);
    ctx.addScorch(e.x, e.y, 30, 1400);
  },
  slain: (e, ctx) => {
    // A cavern boss is announced like any other foe; its chest is the reward.
    if (ctx.inCave) return false;
    // A guardian that climbed out is announced as Act III won (`slayGuardian`).
    if (e.guardian) return true;
    const forged = ctx.unlockForgedWeapon();
    ctx.banner(forged ? "TITAN SLAIN · WEAPON UNLOCKED IN HERO" : "CINDER TITAN SLAIN! (+350)", "#ffb347");
    ctx.pop({ text: "TITAN SLAIN +350!", color: "#fff2a0", x: e.x, y: e.y, z: e.z + 28, life: 75 });
    return true;
  },
  loot: (e, ctx) => {
    for (let k = 0; k < 3; k++) {
      const da = (k / 3) * Math.PI * 2 + ctx.rand() * 0.6;
      ctx.dropWood({
        x: e.x + Math.cos(da) * 8,
        y: e.y + Math.sin(da) * 8,
        z: ctx.surfaceZ(e.x + Math.cos(da) * 8, e.y + Math.sin(da) * 8) + 4,
        vx: Math.cos(da) * 1.4,
        vy: Math.sin(da) * 1.4,
        bob: k,
      });
    }
  },

  drawWarning: (e, b, paint) => {
    if (b.slamWindup <= 0) return;
    const slamR = b.slamRadius;
    const u = Math.min(1, Math.max(0, 1 - b.slamWindup / TITAN_SLAM_WINDUP));
    paint.ring(e.x, e.y, slamR - 3.5, slamR, 255, 72, 68);
    const fillR = slamR * u;
    paint.ring(e.x, e.y, Math.max(2, fillR - 4.5), fillR, 255, 170, 56);
  },
  shadowRadius: () => 12,

  showcase: [
    { name: "CHARGE", ticks: 60, moving: true, at: (_e, b) => { b.chargeTimer = 1; } },
    { name: "SLAM", ticks: TITAN_SLAM_WINDUP, at: (_e, b, u) => { b.slamWindup = Math.max(1, Math.round(TITAN_SLAM_WINDUP * (1 - u))); } },
    { name: "RECOVER", ticks: TITAN_SLAM_RECOVER, at: (_e, b, u) => { b.slamRecover = Math.max(1, Math.round(TITAN_SLAM_RECOVER * (1 - u))); } },
  ],

  anim: {
    stride: (b) => (b.chargeTimer > 0 ? 0.3 : undefined),
    planted: (b) => b.slamWindup > 0 || b.slamRecover > 0,
    glow: (_e, b) => (b.chargeTimer > 0 || b.enraged ? 1.2 : 1),
    // The slam's wind-up snaps in (it is the tell, and players learn its timing); the rest cross-fade.
    state: (_e, b) => {
      if (b.slamWindup > 0) {
        const u = Math.min(1, Math.max(0, 1 - b.slamWindup / TITAN_SLAM_WINDUP));
        return { key: "slam", blend: 0, apply: (pose, kit) => titanArms(pose, kit, -2.35 * u, -0.3 * u, 2.5 * u) };
      }
      if (b.slamRecover > 0) {
        const u = Math.min(1, Math.max(0, b.slamRecover / TITAN_SLAM_RECOVER));
        return { key: "recover", blend: 0, apply: (pose, kit) => titanArms(pose, kit, 1.25 * u, 0.32 * u, -1.5 * u) };
      }
      if (b.chargeTimer > 0) return { key: "charge", apply: (pose, kit) => titanArms(pose, kit, -0.7, 0.26) };
      return null;
    },
  },
});
