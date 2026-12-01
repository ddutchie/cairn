import { FINAL_NIGHT, GIANT_NIGHT, isBossNight } from "./acts";

/** Surviving to the end of Act II unlocks the Hearth Ward. */
export const SURVIVE_NIGHTS = GIANT_NIGHT;

/** The last night of Act IV: surviving it masters the class (play continues for high score). */
export const CINDER_TRIAL_NIGHT = FINAL_NIGHT;

export function raidersForNight(night: number): number {
  return Math.min(34, 9 + Math.floor(night * 1.6) + Math.max(0, night - CINDER_TRIAL_NIGHT));
}

export function hasTitan(night: number): boolean {
  return isBossNight(night);
}

/** Cinder Titan Ground Slam timing (shared by sim and renderer telegraph/pose). */
export const TITAN_SLAM_WINDUP = 44;

export const TITAN_SLAM_RECOVER = 28;
