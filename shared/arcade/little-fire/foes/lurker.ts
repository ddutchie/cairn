/**
 * Snow Lurker: Act IV's ambush. It travels under the snow as a low drift with
 * a puff of powder off its back, the only tell, and bursts out in a leap when
 * the hero comes close or strikes the drift. Once out it is a heavy, white
 * clawed brawler.
 */
import { bipedRig } from "./biped";
import { defineFoe } from "./types";

/** It bursts out when the hero comes this close. */
export const LURKER_BURST_R = 42;
/** Ticks of the leap after it bursts out. */
const LEAP_TICKS = 22;
/** How far under the snow its body rides while buried (mesh units). */
const BURIED_SINK = 11;

export interface LurkerBrain {
  buried: boolean;
  /** Ticks left of the leap. */
  leap: number;
}

export const lurker = defineFoe<LurkerBrain>({
  kind: "lurker",
  ambientCall: "foe-ambient-lurker",
  tuning: { hp: [40, 4], speed: 1.0, damage: 12, windup: 14, recovery: 7, reach: 24, mass: 1.3, score: 70, deathCue: "foe-death-small" },
  look: {
    rigScale: 1.4, hitSquash: 0.16, deathStyle: { spin: 0.64, bounce: 0.17, spread: 1.2, up: 0.8, life: 0.9 },
    decal: { r: 10, color: [210, 225, 240] },
  },
  rig: bipedRig(5, 4, 10, 4, [5, 9], { kneeZ: 2, elbowZ: 7 }),
  carriesTask: false,
  accent: "#d6ecff",

  brain: () => ({ buried: true, leap: 0 }),
  tick: (b) => { if (b.leap > 0) b.leap--; },
  react: (e, b, ctx) => {
    if (!b.buried) return false;
    e.attackCd = Math.max(e.attackCd, 2);
    const dHero = Math.hypot(ctx.hero.x - e.x, ctx.hero.y - e.y);
    if (dHero < LURKER_BURST_R || e.hitFlash > 0) {
      b.buried = false;
      b.leap = LEAP_TICKS;
      e.attackCd = 10;
      ctx.burst(e.x, e.y, e.z + 4, "#eef6ff", 18);
      ctx.shake(2);
      ctx.soundAt("foe-melee-tell", e);
      ctx.pop({ text: "FROM THE SNOW!", color: "#d6ecff", x: e.x, y: e.y, z: e.z + 22, life: 50 });
      return false;
    }
    // A puff of powder off the drift every few ticks.
    if (!ctx.calm && (ctx.t + e.id) % 7 === 0) {
      ctx.particle({
        x: e.x + Math.sin(ctx.t * 0.7) * 3, y: e.y, z: e.z + 2, vx: 0, vy: 0, vz: 0.35,
        size: 2, color: "#eef6ff", life: 22, maxLife: 22, kind: "box",
      });
    }
    return false;
  },
  target: (_e, _b, _ctx, dHero) => dHero < 260,
  speed: (_e, b, speed) => (b.buried ? speed * 0.75 : b.leap > 0 ? speed * 2.6 : speed),
  armor: (_e, b, damage) => (b.buried ? Math.ceil(damage * 0.5) : damage),
  busy: (b) => b.buried,
  shadowRadius: (_e, b) => (b.buried ? 0 : 7),
  onDeath: (e, ctx) => ctx.burst(e.x, e.y, e.z + 8, "#eef6ff", 16),

  showcaseRest: (b) => { b.buried = false; },
  showcase: [
    { name: "BURROWED", ticks: 50, moving: true, at: (_e, b) => { b.buried = true; } },
    { name: "BURST", ticks: LEAP_TICKS + 10, at: (_e, b, u) => { b.buried = false; b.leap = Math.max(0, LEAP_TICKS - Math.floor(u * (LEAP_TICKS + 10))); } },
  ],

  anim: {
    planted: (b) => b.buried,
    // Only the ridge of its back shows above the snow; it sinks in and bursts out.
    state: (_e, b) => (b.buried ? { key: "buried", apply: (pose) => { pose.lift = -BURIED_SINK; } } : null),
    action: (_e, b, pose) => {
      if (b.leap > 0) pose.lift += 4 * Math.sin((b.leap / LEAP_TICKS) * Math.PI);
    },
  },
});
