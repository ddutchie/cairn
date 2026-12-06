/**
 * A foe's moves as a timeline the model viewer plays: the shared ones (idle,
 * walk, wind-up, strike), the kind's own `showcase`, then a flinch. Lives
 * beside the foe definitions so their tests can check each move against the
 * brain it drives.
 */
import type { FoeKind } from "../models";
import type { Enemy } from "../sim";
import { FOES } from "./index";
import { STRIKE_TICKS, type FoeMove } from "./types";

/** The moves a kind's preview plays, in order; death follows them. */
export function foeMoves(kind: FoeKind): FoeMove<unknown>[] {
  const def = FOES[kind];
  const windup = def.tuning.windup;
  const moves: FoeMove<unknown>[] = [
    { name: "IDLE", ticks: 50, at: () => {} },
    { name: "WALK", ticks: 80, moving: true, at: () => {} },
  ];
  if (windup > 0) {
    // Slowed so the tell reads; the strike that follows plays at game speed.
    const ticks = Math.max(30, windup * 2);
    moves.push({ name: "WIND-UP", ticks, at: (e, _b, u) => {
      e.windupMax = ticks;
      e.windup = Math.max(1, Math.round(ticks * (1 - u)));
      if (def.anim?.shoots) e.aim = { x: 0, y: 60, atFire: false };
    } });
  }
  moves.push((def.showcaseStrike as FoeMove<unknown> | undefined) ?? { name: def.anim?.shoots ? "SHOOT" : "STRIKE", ticks: STRIKE_TICKS + 14, at: (e, _b, u) => {
    e.struck = Math.max(0, STRIKE_TICKS - Math.floor(u * (STRIKE_TICKS + 14)));
    e.struckShot = !!def.anim?.shoots;
  } });
  moves.push(...(def.showcase ?? []) as FoeMove<unknown>[]);
  moves.push({ name: "FLINCH", ticks: 30, at: (e, _b, u) => { e.hitFlash = Math.max(0, 8 - (Math.floor(u * 30) % 15)); } });
  return moves;
}

/** A foe standing at the origin, for the viewer to pose. */
export function showcaseFoe(kind: FoeKind): Enemy {
  return { id: 1, kind, x: 0, y: 0, z: 0, yaw: 0, hp: 1, hitFlash: 0, attackCd: 0 } as Enemy;
}

/** Reset the foe to its resting state, then set it `tick` ticks into `move` (null for death). */
export function stageMove(foe: Enemy, move: FoeMove<unknown> | null, tick: number): void {
  const def = FOES[foe.kind];
  Object.assign(foe, { brain: def.brain?.(1), hitFlash: 0, attackCd: 0, windup: 0, windupMax: 0, aim: undefined, struck: 0, struckShot: false });
  if (foe.brain) def.showcaseRest?.(foe.brain as never);
  move?.at(foe, foe.brain, tick / (move.ticks - 1 || 1));
}
