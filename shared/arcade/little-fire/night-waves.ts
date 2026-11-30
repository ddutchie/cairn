/** Surviving 5 nights marks a full victory milestone (play continues for high score). */
export const SURVIVE_NIGHTS = 5;

export const CINDER_TRIAL_NIGHT = 10;

export function raidersForNight(night: number): number {
  return Math.min(34, 9 + Math.floor(night * 1.6) + Math.max(0, night - CINDER_TRIAL_NIGHT));
}

export function hasTitan(night: number): boolean {
  return night === 3 || night === 5 || night === 8 || night === CINDER_TRIAL_NIGHT ||
    (night > CINDER_TRIAL_NIGHT && (night - CINDER_TRIAL_NIGHT) % 3 === 0);
}

/** Cinder Titan Ground Slam timing (shared by sim and renderer telegraph/pose). */
export const TITAN_SLAM_WINDUP = 44;

export const TITAN_SLAM_RECOVER = 28;
