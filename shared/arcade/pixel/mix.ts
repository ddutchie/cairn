/**
 * How the hosts mix the arcade's effects: one set of rules for desktop and
 * mobile, so a burst of hits sounds the same on both. Repeats of the same
 * effect from the same direction inside `REPEAT_MS` are dropped, at most
 * the host voice limit plays at once (lowest priority goes first), and a loudness
 * budget turns down a pile-up instead of letting it clip. Pure TypeScript.
 */

import { mixCategory } from "./mastering";
import { cuePriority, isTactile, PLAYER_ACTIONS } from "./sound";

/** The same effect from the same side again this soon is dropped. */
export const REPEAT_MS = 50;
/** Concurrent Web Audio effects. */
export const MAX_VOICES = 32;
/** Expo allocates a native player thread for each slot. */
export const EXPO_VOICES = 16;

/** Pan in five steps, so spatial copies share cached files and throttle by side. */
export function panStep(pan: number): number {
  return Math.round(Math.max(-1, Math.min(1, pan)) * 2) / 2;
}

export class CueGate {
  private readonly last = new Map<string, number>();

  /** True when `event` heard from `pan` may play at `now` (ms); records it when so. */
  allow(event: string, pan = 0, now = Date.now()): boolean {
    if (PLAYER_ACTIONS.has(event)) return true;
    const key = `${event}@${panStep(pan)}`;
    if (now - (this.last.get(key) ?? -Infinity) < REPEAT_MS) return false;
    this.last.set(key, now);
    return true;
  }

  clear(): void {
    this.last.clear();
  }
}

/**
 * Recent loudness, decaying with a ~90 ms time constant. A cue that would
 * push it over the ceiling is turned down (never below 35%); warnings and
 * hurts (priority 2+) always play at full level so the player hears danger.
 */
export class LoudnessBudget {
  // An impact pile-up should attenuate other impacts, not the next voice,
  // equipment rustle or footstep. The host limiter still covers the full mix.
  private readonly groups = new Map<string, { energy: number; at: number }>();

  constructor(private readonly ceiling = 1.5, private readonly tau = 90) {}

  admit(gain: number, now = Date.now(), priority = 1, event = ""): number {
    if (priority >= 2) return 1;
    const group = event.startsWith("amb-move-") ? "movement"
      : event.startsWith("amb-gear-") || event.startsWith("amb-kit-") ? "equipment"
      : event.startsWith("amb-effort-") || event.startsWith("amb-breath-") ? "voice"
      : mixCategory(event);
    let state = this.groups.get(group);
    if (!state) {
      state = { energy: 0, at: now };
      this.groups.set(group, state);
    }
    state.energy *= Math.exp(-Math.max(0, now - state.at) / this.tau);
    state.at = now;
    const scale = Math.max(0.35, Math.min(1, this.ceiling / (state.energy + gain)));
    state.energy += gain * scale;
    return scale;
  }

  reset(): void {
    this.groups.clear();
  }
}

export interface Voice {
  priority: number;
  started: number;
}

/**
 * Which playing voice to stop for a new one at `priority` when the pool is
 * full: the lowest priority, oldest first. Undefined means drop the new cue
 * (everything playing matters more).
 */
export function voiceToSteal<V extends Voice>(voices: Iterable<V>, priority: number): V | undefined {
  let victim: V | undefined;
  for (const v of voices) {
    if (!victim || v.priority < victim.priority || (v.priority === victim.priority && v.started < victim.started)) victim = v;
  }
  return victim && victim.priority <= priority ? victim : undefined;
}

/** How much of an effect reaches the room's reverb: world sounds fully, UI and fanfares not at all. */
export function reverbSend(event: string): number {
  return isTactile(event) ? 1 : 0;
}

export { cuePriority };
