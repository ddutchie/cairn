/**
 * The floating voice window (desktop): what the main window tells it while it is
 * minimised, and what it can ask for back. Also the pure rules for how its
 * messages fade.
 */
import type { PillMood } from "./pill";

export interface VoiceOverlayLine {
  id: number;
  from: "you" | "cairn";
  text: string;
}

export interface VoiceOverlayState {
  mood: PillMood;
  /** How loud it is right now, 0..1. */
  level: number;
  /** "Listening", "Speaking", or a problem worth showing. */
  status: string;
  /** The latest things said, oldest first. */
  lines: VoiceOverlayLine[];
  theme: "dark" | "light";
  /** The user's accent colour, so the window matches the app. */
  accent: string;
}

export type VoiceOverlayAction =
  /** Cut Cairn off. */
  | "interrupt"
  /** End the voice conversation. */
  | "end"
  /** Bring the main window back. */
  | "open"
  /** The pointer is over something clickable / has left it: the rest of the window lets clicks through. */
  | "pointer-in"
  | "pointer-out";

/** How many lines the window keeps. */
export const OVERLAY_LINES = 4;
/** How long a line stays before it has faded away. */
export const OVERLAY_LINE_MS = 12_000;

export function addOverlayLine(lines: VoiceOverlayLine[], line: VoiceOverlayLine): VoiceOverlayLine[] {
  return [...lines, line].slice(-OVERLAY_LINES);
}

/** How visible a line is: the newest is clear, each one above it is fainter, and old ones go. */
export function overlayLineOpacity(newer: number, ageMs: number): number {
  if (ageMs >= OVERLAY_LINE_MS) return 0;
  return [1, 0.7, 0.45, 0.25][newer] ?? 0;
}
