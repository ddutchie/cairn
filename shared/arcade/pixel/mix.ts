/**
 * How the hosts mix the arcade's effects: one set of rules for desktop and
 * mobile, so a burst of hits sounds the same on both. Repeats of the same
 * effect from the same direction inside `REPEAT_MS` are dropped, at most
 * `MAX_VOICES` play at once (lowest priority goes first), and a loudness
 * budget turns down a pile-up instead of letting it clip. Pure TypeScript.
 */

import { cuePriority, isTactile } from "./sound";

/** The same effect from the same side again this soon is dropped. */
export const REPEAT_MS = 50;
/** Effects playing at once, on either host. */
export const MAX_VOICES = 16;

/** Weapon releases and chops are the player's own input: every one is heard. */
const EVERY_ONE = new Set(["chop", "fire-bow", "fire-blade", "fire-forge", "fire-magic"]);

/** Pan in five steps, so spatial copies share cached files and throttle by side. */
export function panStep(pan: number): number {
  return Math.round(Math.max(-1, Math.min(1, pan)) * 2) / 2;
}

export class CueGate {
  private readonly last = new Map<string, number>();

  /** True when `event` heard from `pan` may play at `now` (ms); records it when so. */
  allow(event: string, pan = 0, now = Date.now()): boolean {
    if (EVERY_ONE.has(event)) return true;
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
  private energy = 0;
  private at = 0;

  constructor(private readonly ceiling = 1.5, private readonly tau = 90) {}

  admit(gain: number, now = Date.now(), priority = 1): number {
    this.energy *= Math.exp(-Math.max(0, now - this.at) / this.tau);
    this.at = now;
    const scale = priority >= 2 ? 1 : Math.max(0.35, Math.min(1, this.ceiling / (this.energy + gain)));
    this.energy += gain * scale;
    return scale;
  }

  reset(): void {
    this.energy = 0;
    this.at = 0;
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
