/** One slow day, no loop: dawn holds at ebb once the day is spent. */
export const CYCLE_FRAMES = 60 * 720; // 12-minute day
export const LOCK_F = 0.22; // Mira locks the sluice
export const MOVE_F = 0.45; // Crate is moved (or on first dock approach).
/** Once the move is due, how long it waits for the culprit to reach the dock before the crate goes unseen. */
export const MOVE_GRACE = 2400;

export const FLARE_F = 0.6; // Flare window 0.60–0.78.
export const FLARE_END_F = 0.78;

export const EBB_F = 0.8; // tide drops, causeway walkable

export type TideglassPhase = "calm" | "wind" | "squall" | "ebb";

export function phaseAt(cycleTick: number): TideglassPhase {
  // One-way day: dawn holds at ebb once the day is spent, no loop.
  const f = Math.min(cycleTick / CYCLE_FRAMES, 1);
  if (f < 0.3) return "calm";
  if (f < 0.55) return "wind";
  if (f < EBB_F) return "squall";
  return "ebb";
}

export function loopClock(cycleTick: number): string {
  // The day is one-way: once it's spent the clock holds at its end, never wraps to 0:00.
  const s = Math.floor(Math.min(Math.max(0, cycleTick), CYCLE_FRAMES) / 60);
  return `${String((s / 60) | 0).padStart(1, "0")}:${String(s % 60).padStart(2, "0")}`;
}
