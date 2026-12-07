/**
 * The contract between a desktop arcade game adapter and `PixelScreen`.
 * All game logic lives in @cairn/shared/arcade/*.
 */

import type { ArcadeGameId } from "@cairn/shared/arcade/menu";
import type { AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import type { MusicLevels } from "@cairn/shared/arcade/little-fire/systems/music";
import type { SpatialAudioSim } from "@cairn/shared/arcade/pixel/host-contract";
import type { ArcadeData } from "./data";

export type { ArcadeGameId };

export interface PixelGame {
  update(): void;
  render(alpha?: number): void;
  /** Pointer pressed / moved / released, in game pixels. */
  down(x: number, y: number): void;
  move(x: number, y: number, dx?: number, dy?: number): void;
  up(): void;
  cancel?(): void;
  /** A key went down or up; returns true when the game used it. */
  key(code: string, down: boolean): boolean;
  /** Optional analog thumbstick input (`-1..1`, positive `y` = up). */
  stick?(x: number, y: number): void;
  /** Optional toggle for controller vs keyboard HUD button prompts. */
  setController?(connected: boolean): void;
  /** Optional hook when the host canvas width changes mid-run. */
  resize?(width: number, height: number): void;
  /** Called when the host tears the game down (stop listening to the store, timers). */
  dispose?(): void;
  /** The running sim. The host sets `calm` (Reduce Motion) on it and reads `state` to know when it can pause. Its `events` are played as sounds,
   * and what it `cleared` fills the results card when a run ends. Its `ambience`, when present, sets the looping sound beds, and its
   * `music` the music tracks (A Little Fire); its
   * optional spatial-audio members (`SpatialAudioSim`) add positional cues and reflections. */
  readonly sim: { calm: boolean; state?: string; events?: unknown[]; cleared?: readonly string[]; ambience?: AmbienceLevels; music?: MusicLevels } & SpatialAudioSim;
  /** The game's renderer, watched by the performance overlay's hitch recorder. */
  readonly renderer?: object;
  /** Best score so far (the host persists it when it rises). */
  readonly best: number;
}

export interface GameEnv {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  data: ArcadeData;
  best: number;
}

export type GameFactory = (env: GameEnv) => PixelGame;
