import { HAPTICS, type HapticKind, type LittleFireCue } from "../pixel/sound";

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

// Events intentionally excluded from automatic HAPTICS fallback (empty swings, passive burn ticks, footsteps).
const MUTED_HAPTIC_EVENTS = new Set(["fire-blade", "fire-bow", "fire-forge", "fire-magic", "fire-impact"]);

const HAPTIC_FALLBACK: Record<HapticKind, Pulse> = {
  impactHeavy: pulse("impactHeavy", .82, .35, 100),
  impactMedium: pulse("impactMedium", .48, .5, 58),
  impact: pulse("impact", .42, .7, 42),
  rigid: pulse("rigid", .45, .85, 34),
  selection: pulse("selection", .22, .68, 25),
  soft: pulse("soft", .24, .25, 45),
  success: pulse("success", .52, .6, 65),
  warning: pulse("warning", .75, .5, 85),
  error: pulse("error", .85, .6, 95),
};

// Ordered by urgency; `placed` ones are also felt from a sound close by. No feedback for swinging at air, passive fire damage to foes or footsteps.
const patterns: { events: string[]; placed?: boolean; lock: number; pulses: Pulse[] }[] = [
  { events: ["hero-hurt", "hurt"], lock: 240, pulses: [pulse("impactHeavy", .92, .55, 115)] },
  { events: ["hearth-hit"], lock: 300, pulses: [pulse("impact", .48, .8, 45), pulse("impact", .48, .8, 45, 105)] },
  { events: ["foe-titan-slam", "blow-hammer", "blow-hand", "blow-ice", "blow-fire", "blow-burst"], placed: true, lock: 250, pulses: [pulse("impactHeavy", .78, .12, 165)] },
  // Lantern events are local. Spatial ignition and sputter cues elsewhere stay quiet.
  { events: ["world-fire-light", "lantern-flare"], lock: 150, pulses: [pulse("warning", .62, .8, 52), pulse("warning", .72, .8, 52, 85)] },
  { events: ["fire-sputter"], lock: 120, pulses: [pulse("soft", .36, .3, 64)] },
  { events: ["hit-maul", "sting-victory"], lock: 165, pulses: [pulse("impactHeavy", .75, .35, 85)] },
  { events: ["hit-blade", "hit-bow", "hit-magic"], lock: 115, pulses: [pulse("rigid", .42, .92, 32)] },
  { events: ["dash"], lock: 130, pulses: [pulse("rigid", .52, .72, 48)] },
  // A fire lit, a bell rung, a way gone through: only the hero does these.
  { events: ["rune-light", "forge-light", "channel-pour", "ferry-bell", "torch-plant", "lantern-raise", "ember-draw", "arch-bifrost", "arch-muspelheim",
    "arch-niflheim", "arch-jotunheim", "arch-svartalfheim", "arch-helheim"], placed: true, lock: 150, pulses: [pulse("impactMedium", .45, .45, 60)] },
  { events: ["fell", "feed", "upgrade", "start", "trade", "boon"], lock: 150, pulses: [pulse("impactMedium", .45, .45, 60)] },
  { events: ["wood-pickup", "pickup", "chop", "select", "panel", "page"], lock: 125, pulses: [pulse("selection", .22, .68, 25)] },
];

/** One pattern per frame. A danger cue can interrupt lower priority feedback. */
export class FeedbackGate {
  private until = 0;
  private rank = Infinity;

  take(events: readonly string[], cues: readonly LittleFireCue[], now: number): Pulse[] | undefined {
    const rank = patterns.findIndex(p => p.events.some(e => events.includes(e) ||
      (p.placed && cues.some(c => c.event === e && c.gain >= .55))));
    if (rank >= 0) {
      if (now < this.until && (rank >= this.rank || rank > 3)) return;
      const pattern = patterns[rank];
      this.rank = rank;
      this.until = now + pattern.lock;
      return pattern.pulses;
    }
    if (now < this.until) return;
    for (const e of events) {
      if (MUTED_HAPTIC_EVENTS.has(e) || e.startsWith("step-")) continue;
      const kind = HAPTICS[e];
      if (!kind) continue;
      this.rank = patterns.length;
      this.until = now + 125;
      return [HAPTIC_FALLBACK[kind]];
    }
    return;
  }
}
