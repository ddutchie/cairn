import { CAVE_STEP } from "./cave-relief";
import type { RealmBossLook } from "./realm-boss-looks";

export type CaveAttackShape = "slam" | "line" | "mark" | "ring" | "cross";

const archetypes = [
  { name: "Guardian", move: "slam", reach: 53, recovery: 47, speed: 0.88 },
  { name: "Breaker", move: "line", reach: 105, recovery: 38, speed: 1.14 },
  { name: "Hexer", move: "mark", reach: 116, recovery: 42, speed: 0.84 },
  { name: "Reaver", move: "ring", reach: 74, recovery: 43, speed: 1.02 },
  { name: "Sentinel", move: "cross", reach: 83, recovery: 45, speed: 0.96 },
] as const;

const variants = [
  { name: "Ash", color: ["#ed9562", "#d57163", "#df9b6b", "#f1bb77", "#c9895d"], windup: 52, bonus: 0 },
  { name: "Rime", color: ["#9cddff", "#72dbdf", "#9aa9ff", "#8adfc5", "#73baff"], windup: 61, bonus: 6 },
  { name: "Hollow", color: ["#c2a0ed", "#e390dd", "#a7cb7c", "#d7a3ff", "#dbc885"], windup: 47, bonus: 3 },
] as const;

export function caveBossFor(seed: number): CaveBossProfile {
  const index = (seed >>> 0) % 15;
  const type = index % archetypes.length;
  const variant = Math.floor(index / archetypes.length);
  const base = archetypes[type], style = variants[variant];
  return {
    index, variant, name: `${style.name} ${base.name}`, color: style.color[type],
    move: base.move, reach: base.reach + style.bonus,
    recovery: base.recovery, speed: base.speed, windup: style.windup,
  };
}

/** A boss's name, blow and pace. `look` swaps the stone body its move has for one of a realm's own. */
export interface CaveBossProfile {
  index: number;
  variant: number;
  name: string;
  color: string;
  move: CaveAttackShape;
  reach: number;
  recovery: number;
  speed: number;
  windup: number;
  look?: RealmBossLook;
}

export interface CaveBossAttack {
  shape: CaveAttackShape;
  x: number;
  y: number;
  dx: number;
  dy: number;
  reach: number;
  duration: number;
  remaining: number;
  /** Floor height the blow starts from; a ground blow can't climb or drop a ledge from it. */
  z?: number;
  /** A charge cut short by rock: the boss runs into it and staggers. */
  blocked?: boolean;
}

/** Slams, rings and charges travel along the floor; marks and crosses are cast, and reach any level. */
export function caveGroundBlow(shape: CaveAttackShape): boolean {
  return shape === "slam" || shape === "ring" || shape === "line";
}

/**
 * Whether a point is inside the blow. `floorZ`, the floor height at the
 * point, lets a raised ledge shelter whoever stands on it from a ground blow.
 */
export function caveAttackHits(attack: CaveBossAttack, x: number, y: number, floorZ?: number): boolean {
  if (floorZ !== undefined && attack.z !== undefined && caveGroundBlow(attack.shape) &&
    Math.abs(floorZ - attack.z) > CAVE_STEP) return false;
  const dx = x - attack.x, dy = y - attack.y;
  const distance = Math.hypot(dx, dy);
  const forward = dx * attack.dx + dy * attack.dy;
  const side = Math.abs(dy * attack.dx - dx * attack.dy);
  if (attack.shape === "line") return forward >= -5 && forward <= attack.reach && side <= 13;
  if (attack.shape === "cross") {
    return (Math.abs(forward) <= attack.reach && side <= 11) ||
      (Math.abs(forward) <= 11 && side <= attack.reach);
  }
  if (attack.shape === "ring") return distance >= attack.reach * 0.45 && distance <= attack.reach;
  return distance <= attack.reach;
}

export function planCaveBossAttack(
  boss: CaveBossProfile, count: number, x: number, y: number, targetX: number, targetY: number,
): CaveBossAttack {
  const shape = count % 2 && boss.variant === 1 ? (boss.move === "mark" ? "ring" : "mark") :
    count % 2 && boss.variant === 2 ? (boss.move === "cross" ? "line" : "cross") : boss.move;
  const distance = Math.hypot(targetX - x, targetY - y) || 1;
  const reach = shape === "mark" ? 27 : shape === "line" ? Math.max(85, boss.reach) : Math.min(83, boss.reach);
  return {
    shape, x: shape === "mark" ? targetX : x, y: shape === "mark" ? targetY : y,
    dx: (targetX - x) / distance, dy: (targetY - y) / distance,
    reach, duration: boss.windup, remaining: boss.windup,
  };
}

/**
 * Below half health a boss chains a quicker second blow when its first one
 * misses, shaped to catch the way the hero dodged: a slam's ring catches a
 * step back, a ring's slam a step in, a charge turns and comes back, a hex
 * lands twice more where the hero is, and a cross turns to the diagonals.
 * `step` counts the follow-ups already thrown in this chain; null ends it.
 */
export function caveBossFollowUp(
  boss: CaveBossProfile, previous: CaveBossAttack, step: number,
  x: number, y: number, targetX: number, targetY: number,
): CaveBossAttack | null {
  const chain = previous.shape === "mark" && boss.move === "mark" ? 2 : 1;
  if (step >= chain) return null;
  const windup = Math.round(boss.windup * 0.6);
  const distance = Math.hypot(targetX - x, targetY - y) || 1;
  const toward = { dx: (targetX - x) / distance, dy: (targetY - y) / distance };
  const base = { x, y, ...toward, duration: windup, remaining: windup };
  switch (previous.shape) {
    case "slam": return { ...base, shape: "ring", reach: Math.min(90, previous.reach + 32) };
    case "ring": return { ...base, shape: "slam", reach: Math.round(previous.reach * 0.5) };
    case "line": return { ...base, shape: "line", reach: Math.max(85, boss.reach) };
    case "mark": return { ...base, shape: "mark", x: targetX, y: targetY, reach: previous.reach };
    case "cross": {
      const c = Math.SQRT1_2;
      return { ...base, shape: "cross", reach: previous.reach,
        dx: previous.dx * c - previous.dy * c, dy: previous.dx * c + previous.dy * c };
    }
  }
}
