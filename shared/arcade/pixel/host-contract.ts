/**
 * Optional members a sim can expose so the hosts (desktop `PixelScreen`, the
 * mobile WebView runtime, the browser harness) give it richer audio and
 * touch handling. Hosts test for each member's presence, never for a game's
 * class, so any game can opt in by implementing them.
 */
import type { AcousticEcho, AcousticReflection } from "./acoustics";
import type { LittleFireCue } from "./sound";

/** A positioned one-shot: the cue, its gain (0–1), stereo pan (−1…1) and muffle (0 clear … 1 behind rock). */
export type PositionalCue = LittleFireCue;

export interface SpatialAudioSim {
  audioStats?: string[];
  /** Positional one-shots since the last drain. The host plays each, then empties the array. */
  readonly soundCues?: PositionalCue[];
  /** Reflection of the hero's weapon off nearby surfaces, applied to this tick's shot events. */
  readonly weaponReflection?: AcousticReflection;
  /** An impact echo resolved during the last draw. The host plays it, then clears it. */
  impactEcho?: AcousticEcho;
  /** Context for the acoustics debug log (Debug 3D → Acoustics). */
  readonly acousticDebug?: { space: string; tick: number };
}

export interface TouchSim {
  /** A touch on an on-screen action button. True when it was used, so it doesn't also start a drag. */
  pressActionButton?(x: number, y: number): boolean;
  /**
   * Every touch that lands together is offered to `pressActionButton()`, not
   * only the first. Only one touch drags at a time: `down()` runs just for the
   * touch that starts the drag, and other touches that miss a button are
   * ignored until it ends.
   */
  readonly multiTouch?: boolean;
}
