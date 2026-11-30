export type TrickKind = "spin-l" | "spin-r" | "flip" | "grab";

export interface TrickDef {
  name: string;
  /** Frames to complete. Landing before the trick finishes is a bail. */
  frames: number;
  pts: number;
}

export const TRICK_DEFS: Record<TrickKind, TrickDef> = {
  "spin-l": { name: "360", frames: 30, pts: 40 },
  "spin-r": { name: "360", frames: 30, pts: 40 },
  flip: { name: "BACKFLIP", frames: 36, pts: 60 },
  grab: { name: "METHOD", frames: 16, pts: 25 },
};

/** Kept for the menu blurb and older callers. */
export const TRICKS = ["360", "720", "BACKFLIP", "METHOD", "SPIN FLIP"] as const;

export type Grade = "S" | "A" | "B" | "C";

export const GRADE_BONUS: Record<Grade, number> = { S: 3000, A: 1500, B: 700, C: 200 };

/** A run's grade: how much of the project you collected, and how cleanly. */
export function gradeRun(collected: number, total: number, bails: number): Grade {
  const share = total > 0 ? collected / total : 1;
  if (share >= 0.85 && bails === 0) return "S";
  if (share >= 0.7 && bails <= 1) return "A";
  if (share >= 0.45) return "B";
  return "C";
}
