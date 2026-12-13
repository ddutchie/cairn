import type { HapticKind, LittleFireCue } from "../pixel/sound";

export interface Pulse {
  style: HapticKind;
  delayMs: number;
  intensity: number;
  sharpness: number;
  durationMs: number;
}

function pulse(style: HapticKind, intensity: number, sharpness: number, durationMs: number, delayMs = 0): Pulse {
  return { style, intensity, sharpness, durationMs, delayMs };
}

// Ordered by urgency. No feedback for swinging at air, passive fire damage to foes or footsteps.
const patterns = [
  { events: ["hero-hurt", "hurt"], lock: 240, pulses: [pulse("impactHeavy", .92, .55, 115)] },
  { events: ["hearth-hit"], lock: 300, pulses: [pulse("impact", .48, .8, 45), pulse("impact", .48, .8, 45, 105)] },
  { events: ["foe-titan-slam"], lock: 250, pulses: [pulse("impactHeavy", .78, .12, 165)] },
  { events: ["hit-maul", "sting-victory"], lock: 165, pulses: [pulse("impactHeavy", .75, .35, 85)] },
  { events: ["hit-blade", "hit-bow", "hit-magic"], lock: 115, pulses: [pulse("rigid", .42, .92, 32)] },
  { events: ["fell", "feed", "upgrade", "start", "trade", "boon"], lock: 150, pulses: [pulse("impactMedium", .45, .45, 60)] },
  { events: ["wood-pickup", "pickup", "chop", "select", "panel", "page"], lock: 125, pulses: [pulse("selection", .22, .68, 25)] },
];

/** One pattern per frame. A danger cue can interrupt lower priority feedback. */
export class FeedbackGate {
  private until = 0;
  private rank = Infinity;

  take(events: readonly string[], cues: readonly LittleFireCue[], now: number): Pulse[] | undefined {
    const rank = patterns.findIndex(p => p.events.some(e => events.includes(e) ||
      (e === "foe-titan-slam" && cues.some(c => c.event === e && c.gain >= .55))));
    if (rank < 0 || (now < this.until && (rank >= this.rank || rank > 2))) return;
    const pattern = patterns[rank];
    this.rank = rank;
    this.until = now + pattern.lock;
    return pattern.pulses;
  }
}
