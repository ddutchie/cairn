/**
 * How the hosts mix the arcade's effects: one set of rules for desktop and
 * mobile, so a burst of hits sounds the same on both. Repeats of the same
 * effect inside `REPEAT_MS` are dropped, each host plays only so many at once,
 * and a loudness budget turns down a pile-up instead of letting it clip.
 */

import { mixCategory } from "./mastering";

/** The same effect again this soon is dropped. */
export const REPEAT_MS = 50;
/** Concurrent Web Audio effects. */
export const MAX_VOICES = 32;
/** Expo allocates a native player thread for each slot. */
export const EXPO_VOICES = 16;

export class CueGate {
  private readonly last = new Map<string, number>();

  /** True when `event` may play at `now` (ms); records it when so. */
  allow(event: string, now: number): boolean {
    if (now - (this.last.get(event) ?? -Infinity) < REPEAT_MS) return false;
    this.last.set(event, now);
    return true;
  }

  clear(): void {
    this.last.clear();
  }
}

/**
 * Recent loudness, decaying with a ~90 ms time constant. A cue that would push
 * its category over the ceiling is turned down, never below 35%. Each category
 * has its own budget, so a pile-up of hits doesn't turn down a pickup.
 */
export class LoudnessBudget {
  private readonly groups = new Map<string, { energy: number; at: number }>();

  constructor(private readonly ceiling = 1.5, private readonly tau = 90) {}

  /** The gain (0.35 to 1) to play `event` at. */
  admit(event: string, now: number): number {
    const group = mixCategory(event);
    let state = this.groups.get(group);
    if (!state) {
      state = { energy: 0, at: now };
      this.groups.set(group, state);
    }
    state.energy *= Math.exp(-Math.max(0, now - state.at) / this.tau);
    state.at = now;
    const scale = Math.max(0.35, Math.min(1, this.ceiling / (state.energy + 1)));
    state.energy += scale;
    return scale;
  }

  reset(): void {
    this.groups.clear();
  }
}
