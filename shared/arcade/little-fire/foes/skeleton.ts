/**
 * Bone Dancer: a cavern skeleton that rises with its troupe and fights to a
 * shared beat. Every dancer keeps the same four-beat phrase off the sim clock,
 * so a troupe moves as one: shuffle left, shuffle right, lunge, then a strike
 * all together (the shared wound-up strike, so its reach shows on the ground).
 * Learn the count and it can be dodged.
 *
 * A troupe comes with a hollow shaman, its caller. While the caller lives
 * within `RAISE_R`, a killing blow only drops a dancer into a pile of bones
 * that no blow can touch (the hero's aim passes it by), and the pile rises
 * again and again: kill the caller first. Without a caller, a dancer
 * collapses once, its pile falls to any blow, and left alone it rises a last time.
 */
import { posePart } from "../../pixel/rig";
import { bipedRig } from "./biped";
import { defineFoe } from "./types";

/** Ticks per beat, and the phrase: 0 and 1 shuffle, 2 lunges, 3 strikes. */
export const DANCE_BEAT = 22;
export const DANCE_PHRASE = 4;
/** Ticks a bone pile lies before it stands again. */
export const BONE_PILE_TICKS = 200;
/** The share of its health a dancer gets back when it rises. */
const RISE_HP = 0.6;
/** How near a living shaman must stand to keep a troupe's bones rising. */
export const RAISE_R = 220;
/** It starts the troupe's strike when the hero is this close at the strike beat. */
const STRIKE_FROM = 36;

export interface SkeletonBrain {
  /** Ticks left as a bone pile (0 when standing). */
  pile: number;
  /** Collapses left before a killing blow is final, without a caller. */
  rises: number;
  /** A living shaman is near enough to raise it (updated every tick). */
  guarded: boolean;
  /** This tick's beat in the phrase, and ticks into it (from the sim clock). */
  beat: number;
  inBeat: number;
}

/** The phrase's beat on tick `t`: every dancer agrees. */
export function danceBeat(t: number): { beat: number; inBeat: number } {
  return { beat: Math.floor(t / DANCE_BEAT) % DANCE_PHRASE, inBeat: t % DANCE_BEAT };
}

export const skeleton = defineFoe<SkeletonBrain>({
  kind: "skeleton",
  ambientCall: "foe-ambient-skeleton",
  tuning: { hp: [20, 3], speed: 0.95, damage: 8, windup: DANCE_BEAT, reach: 26, mass: 0.6, score: 45, deathCue: "foe-death-skeleton" },
  look: {
    rigScale: 1.35, hitSquash: 0.22, deathStyle: { spin: 1.14, bounce: 0.58, spread: 1.5, up: 0.9, life: 0.9 },
  },
  rig: bipedRig(4, 5, 11, 3, [5, 10], { kneeZ: 2, elbowZ: 8 }),
  carriesTask: false,
  accent: "#e8e0c8",
  woodChance: 0,

  brain: () => ({ pile: 0, rises: 1, guarded: false, beat: 0, inBeat: 0 }),
  react: (e, b, ctx) => {
    const { beat, inBeat } = danceBeat(ctx.t);
    b.beat = beat;
    b.inBeat = inBeat;
    // The troupe strikes on its own count, never the shared one.
    e.attackCd = Math.max(e.attackCd, 2);
    const caller = ctx.enemies.find(o => o.kind === "shaman" && o.hp > 0 && Math.hypot(o.x - e.x, o.y - e.y) < RAISE_R);
    b.guarded = !!caller;
    if (b.pile > 0) {
      // The caller's call: violet motes drifting up off the guarded bones.
      if (caller && !ctx.calm && (ctx.t + e.id) % 9 === 0) {
        ctx.particle({ x: e.x + ((e.id * 7 + ctx.t) % 9) - 4, y: e.y, z: e.z + 2, vx: 0, vy: 0, vz: 0.5, size: 2, color: "#c9a6ff", life: 26, maxLife: 26, kind: "spark" });
      }
      if (--b.pile === 0) {
        e.hp = Math.max(1, Math.ceil(e.maxHp * RISE_HP));
        ctx.burst(e.x, e.y, e.z + 6, caller ? "#c9a6ff" : "#e8e0c8", 10);
        if (caller) ctx.burst(caller.x, caller.y, caller.z + 16, "#c9a6ff", 8);
        ctx.soundAt("foe-melee-tell", e);
        ctx.pop({ text: "IT RISES", color: "#e8e0c8", x: e.x, y: e.y, z: e.z + 22, life: 40 });
      }
      return true;
    }
    if (beat === 3 && inBeat === 0) {
      const dHero = Math.hypot(ctx.hero.x - e.x, ctx.hero.y - e.y);
      if (dHero < STRIKE_FROM && ctx.hero.hurtTimer <= 0) {
        e.aim = undefined;
        e.windup = e.windupMax = DANCE_BEAT;
        ctx.soundAt("foe-melee-tell", e);
        return true;
      }
    }
    return beat === 3;
  },
  target: () => true,
  speed: (_e, b, speed) => (b.pile > 0 || b.beat === 3 ? 0 : b.beat === 2 ? speed * 2.4 : speed * 0.55),
  heading: (_e, b, angle, waypoint) => (waypoint || b.beat >= 2 ? angle : angle + (b.beat === 0 ? 0.95 : -0.95)),
  telling: (b) => b.beat === 3 && b.pile === 0,
  busy: (b) => b.pile > 0,

  armor: (e, b, damage) => {
    if (b.pile > 0) return b.guarded ? 0 : Math.max(damage, e.hp);
    if (damage >= e.hp && (b.guarded || b.rises > 0)) {
      if (!b.guarded) b.rises--;
      b.pile = BONE_PILE_TICKS;
      e.windup = 0;
      return e.hp - 1;
    }
    return damage;
  },
  unstoppable: (_e, b) => b.pile > 0,
  ignored: (b) => b.pile > 0 && b.guarded,
  braced: (b) => b.pile > 0,
  wounded: (e, b, ctx) => {
    if (b.pile !== BONE_PILE_TICKS || e.hp <= 0) return;
    ctx.burst(e.x, e.y, e.z + 8, "#e8e0c8", 14);
    ctx.soundAt("body-fall", e);
    ctx.pop({ text: "COLLAPSED", color: "#c9bfa3", x: e.x, y: e.y, z: e.z + 20, life: 40 });
  },
  onDeath: (e, ctx) => ctx.burst(e.x, e.y, e.z + 6, "#e8e0c8", 16),

  // Its strike is the phrase's fourth beat, not the shared follow-through.
  showcaseStrike: { name: "STRIKE", ticks: DANCE_BEAT * 2, at: (_e, b, u) => Object.assign(b, { beat: 3, inBeat: Math.floor(u * (DANCE_BEAT - 1)) }) },
  showcase: [
    { name: "DANCE", ticks: DANCE_BEAT * DANCE_PHRASE, at: (_e, b, u) => Object.assign(b, danceBeat(Math.floor(u * DANCE_BEAT * DANCE_PHRASE))) },
    { name: "COLLAPSE", ticks: 50, at: (_e, b) => { b.pile = BONE_PILE_TICKS; } },
    { name: "RISE", ticks: 60, at: (_e, b, u) => { b.pile = Math.max(0, Math.round(50 * (1 - u)) - 6); } },
  ],

  anim: {
    ownStrike: true,
    planted: (b) => b.pile > 0 || b.beat === 3,
    glow: (_e, b) => (b.pile > 0 ? (b.guarded ? 1.2 : 0.6) : 1),
    // A heap: everything folded flat, the skull on top, twitching as it nears rising. It falls into it and climbs out of it.
    state: (_e, b) => (b.pile > 0 ? {
      key: "pile",
      blend: 8,
      apply: (pose, kit) => {
        const twitch = b.pile < 50 && (b.pile & 4) ? 0.25 : 0;
        const torso = posePart(kit, pose, "torso"), head = posePart(kit, pose, "head");
        const armL = posePart(kit, pose, "armL"), armR = posePart(kit, pose, "armR");
        if (torso) torso.pitch = 1.45;
        if (head) { head.pitch = -0.6; head.roll = 0.5 + twitch; }
        for (const leg of [posePart(kit, pose, "legL"), posePart(kit, pose, "legR")]) if (leg) leg.pitch = -1.5;
        if (armL) armL.roll = -1.3 + twitch;
        if (armR) armR.roll = 1.3;
        pose.lift = -6;
      },
    } : null),
    // The dance, over the shared wind-up (its strike beat is the troupe's own).
    action: (_e, b, pose, kit) => {
      if (b.pile > 0) return;
      const torso = posePart(kit, pose, "torso"), head = posePart(kit, pose, "head");
      const armL = posePart(kit, pose, "armL"), armR = posePart(kit, pose, "armR");
      const u = b.inBeat / DANCE_BEAT;
      const hop = Math.sin(u * Math.PI);
      if (b.beat <= 1) {
        // Shuffle: one claw up, the other low, hips and skull swaying the way it steps.
        const side = b.beat === 0 ? 1 : -1;
        if (armL) armL.pitch = side > 0 ? -1.5 : 0.3;
        if (armR) armR.pitch = side > 0 ? 0.3 : -1.5;
        if (torso) torso.roll = 0.18 * side;
        if (head) head.roll = -0.3 * side;
        pose.lift += 1.2 * hop;
      } else if (b.beat === 2) {
        // Lunge: low and forward, claws out.
        if (torso) torso.pitch = 0.35;
        if (armL) armL.pitch = -1.1;
        if (armR) armR.pitch = -1.1;
        pose.lift += 0.6 * hop;
      } else {
        // Strike: claws high together, then down on the count.
        const up = u < 0.75 ? u / 0.75 : 1 - (u - 0.75) / 0.25;
        if (armL) armL.pitch = -2.5 * up;
        if (armR) armR.pitch = -2.5 * up;
        if (head) head.pitch = -0.3 * up;
        pose.lift += 1.5 * up;
      }
    },
  },
});
