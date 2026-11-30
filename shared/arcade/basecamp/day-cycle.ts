export const CYCLE_FRAMES = 7200; // two minutes at 60 Hz; night is the last 35%

export type ClockPhase = "dawn" | "noon" | "dusk" | "night";

export const NIGHT_F = 0.65;

export function phaseAt(cycleTick: number): ClockPhase {
  const f = (cycleTick % CYCLE_FRAMES) / CYCLE_FRAMES;
  if (f < 0.15) return "dawn";
  if (f < 0.45) return "noon";
  if (f < NIGHT_F) return "dusk";
  return "night";
}
