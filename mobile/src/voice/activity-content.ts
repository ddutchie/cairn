/**
 * What the voice session's Live Activity shows on the lock screen and in the
 * Dynamic Island: a short status, the current step of the task, and whether
 * the microphone is muted. Kept pure so the wording is testable; the widget
 * itself only lays these strings out.
 */
import { PILL_ROWS, pillDots, pillMood, type PillMood } from "@cairn/shared/voice/pill";
import type { VoicePhase } from "@cairn/shared/voice/session-machine";

export interface VoiceActivityProps {
  /** "Listening", "Working", "Speaking", "Muted", "Paused". */
  status: string;
  /** One line under the status: the current step, or what to do next. */
  detail: string;
  muted: boolean;
  /** The session has ended; the activity shows no Mute or End. */
  ended: boolean;
  /** Which shape the waveform takes. */
  mood: PillMood;
}

/** Columns of dots in the Live Activity's waveform. */
export const WAVE_COLS = 31;

/**
 * One still frame of the voice pill, a digit (brightness 0 to 9) per dot, column
 * by column. A Live Activity can't run an animation, so each mood gets the
 * moment of it that reads best.
 */
export function waveFrame(mood: PillMood, cols = WAVE_COLS): string {
  // The sweep is mid-pill at 1 s; the voices are near a peak at 1.3 s.
  const time = mood === "thinking" ? 1 : 1.3;
  const level = mood === "you" || mood === "cairn" ? 0.85 : 0.15;
  const dots = pillDots(mood, time, level, cols, new Float32Array(cols * PILL_ROWS));
  return Array.from(dots, (bright) => String(Math.round(bright * 9))).join("");
}

export type ActivityPause = "ended" | "call" | "away";

export interface ActivityInput {
  phase: VoicePhase;
  muted: boolean;
  turnRunning: boolean;
  /** Steps finished in the running task (model rounds that ran tools). */
  steps: number;
  /** The latest step in words ("Searched notes for invoices"). */
  stepLine: string | null;
  /** Why the session is paused, if it is. */
  pause?: ActivityPause | null;
  /** Voice ended mid-task and the task is still finishing its step in the background. */
  finishing?: boolean;
}

const MAX_DETAIL = 70;

function clip(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= MAX_DETAIL) return line;
  const cut = line.lastIndexOf(" ", MAX_DETAIL - 1);
  return `${line.slice(0, cut > 20 ? cut : MAX_DETAIL - 1)}…`;
}

/** "Paused at step 3. Open Cairn to continue." (no step count before the first step). */
export function pausedLine(steps: number): string {
  return steps > 0 ? `Paused at step ${steps}. Open Cairn to continue.` : "Paused. Open Cairn to continue.";
}

/** "Finishing step 4." while the task carries on after voice ended. */
export function finishingLine(steps: number): string {
  return `Finishing step ${steps + 1}.`;
}

export function activityProps(input: ActivityInput): VoiceActivityProps {
  const { phase, muted, turnRunning, steps, stepLine, pause } = input;
  if (pause === "call") {
    return { status: "Paused by your call", detail: turnRunning ? pausedLine(steps) : "Open Cairn to talk again.", muted, ended: false, mood: "quiet" };
  }
  if (pause === "ended" && turnRunning && input.finishing) {
    return { status: "Voice ended", detail: finishingLine(steps), muted, ended: true, mood: "quiet" };
  }
  if (pause === "ended" || pause === "away") {
    return {
      status: turnRunning ? "Paused" : "Voice ended",
      detail: turnRunning ? pausedLine(steps) : "Open Cairn to talk again.",
      muted,
      ended: true,
      mood: "quiet",
    };
  }
  const status = muted
    ? "Muted"
    : phase === "hearing" || phase === "transcribing"
      ? "Hearing you"
      : phase === "speaking"
        ? "Speaking"
        : phase === "thinking"
          ? "Working"
          : "Listening";
  const detail = turnRunning
    ? stepLine
      ? clip(steps > 0 ? `Step ${steps + 1}. ${stepLine}` : stepLine)
      : "Working on it"
    : muted
      ? "Tap Mute again to talk."
      : "Say what you need.";
  return { status, detail, muted, ended: false, mood: pillMood(phase, muted) };
}
