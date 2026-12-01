/**
 * Fighting from a distance: close in until in reach and in sight, back off when
 * crowded, and otherwise plant and act whenever ready.
 */
import type { Enemy } from "../sim";
import type { FoeCtx } from "./types";

export const SPIT_NEAR = 48, SPIT_FAR = 108;

/** `crowdFloor` is how close the target gets before it gives up backing off and stands. */
export function holdBand(
  e: Enemy, ctx: FoeCtx, tx: number, ty: number, crowdFloor: number, act: () => void,
): "plant" | { x: number; y: number } | undefined {
  const d = Math.hypot(tx - e.x, ty - e.y);
  const sighted = ctx.sighted(e.x, e.y, tx, ty);
  if (d < SPIT_NEAR - 6 && !(d < crowdFloor)) {
    return { x: e.x - (tx - e.x) / (d || 1) * 30, y: e.y - (ty - e.y) / (d || 1) * 30 };
  }
  if (d <= SPIT_FAR && sighted) {
    e.yaw = Math.atan2(tx - e.x, ty - e.y);
    if (e.attackCd === 0) act();
    return "plant";
  }
  return undefined;
}
