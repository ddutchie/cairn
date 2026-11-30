import { type Label } from "../pixel/kinds";

/** An overdue slab slides faster, and a perfect drop pays extra. */
export const OVERDUE_SPEED = 1.15;

export const OVERDUE_BONUS = 2;

export interface StoneSpec {
  id: number;
  w0: number;
  kind: Label["kind"];
  label: string;
  /** Slides faster; landing it perfectly pays a bonus. */
  overdue?: boolean;
  seed: number;
}

export interface Stone {
  sprite: StoneSpec;
  sx: number;
  w: number;
  x: number;
  lvl: number;
  cut: "left" | "right" | null;
}

export interface Mover extends Stone {
  dir: number;
}

export interface Debris {
  sprite: StoneSpec;
  sx: number;
  w: number;
  cut: "left" | "right" | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  a: number;
  va: number;
}

export type StoneSpriteSpec = StoneSpec;
