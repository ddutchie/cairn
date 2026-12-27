/**
 * When a game can be paused: mid-run only. Title and result screens, the
 * office and the menu have nothing running against the player.
 */
const IDLE_STATES = new Set(["title", "over", "win", "log", "floor", "desk"]);

export function canPause(state: string | undefined): boolean {
  return state !== undefined && !IDLE_STATES.has(state);
}
