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

export function caveBossFor(seed: number) {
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

export interface CaveBossAttack {
  shape: CaveAttackShape;
  x: number;
  y: number;
  dx: number;
  dy: number;
  reach: number;
  duration: number;
  remaining: number;
}

export function caveAttackHits(attack: CaveBossAttack, x: number, y: number): boolean {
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
  boss: ReturnType<typeof caveBossFor>, count: number, x: number, y: number, targetX: number, targetY: number,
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
