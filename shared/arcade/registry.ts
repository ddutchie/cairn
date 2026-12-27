/**
 * Single registry for all playable Cairn Arcade games (everything except The Workspace,
 * which subscribes to live store updates). Desktop, mobile, and the play
 * harness derive from this table so adding or wiring a game stays in one place.
 */

import { BreakoutRenderer } from "./breakout/render";
import { BreakoutSim } from "./breakout/sim";
import { InboxZeroRenderer } from "./inbox-zero/render";
import { InboxZeroSim } from "./inbox-zero/sim";
import { CARTRIDGES, type ArcadeGameId } from "./menu";
import type { ArcadeData } from "./pixel/arcade-data";
import type { InputMode, PixelHud } from "./pixel/hud";
import type { PixelBackend } from "./pixel/painter";
import { StackerRenderer } from "./stacker/render";
import { StackerSim } from "./stacker/sim";
import { buildTaskForceLevels } from "./task-force/models";
import { TaskForceRenderer } from "./task-force/render";
import { TaskForceSim } from "./task-force/sim";
import { WayfinderRenderer } from "./wayfinder/render";
import { WayfinderSim } from "./wayfinder/sim";

export type PlayableGameId = Exclude<ArcadeGameId, "office">;

export interface RegistrySim {
  readonly events: string[];
  readonly best: number;
  readonly state?: string;
  readonly runEnded?: boolean;
  readonly cleared?: readonly string[];
  calm: boolean;
  step(): void;
  down(x: number, y: number): void;
  move(x: number, y: number, dx?: number, dy?: number): void;
  up(): void;
  cancel(): void;
  setKey(code: string, down: boolean): boolean;
  resize(width: number, height: number, hud?: PixelHud): void;
}

export interface RegistryRenderer<Frame = unknown> {
  draw(alpha?: number): Frame;
  resize(width: number, height: number, hud?: PixelHud): void;
}

export interface GameCreateEnv {
  width: number;
  height: number;
  hud: PixelHud;
  inputMode: InputMode;
  best: number;
  data: ArcadeData;
}

export interface GameEntry {
  id: PlayableGameId;
  bestKey: string;
  create<Img, Frame>(backend: PixelBackend<Img, Frame>, env: GameCreateEnv): { sim: RegistrySim; renderer: RegistryRenderer<Frame> };
}

const bestKeyFor = (id: PlayableGameId): string => CARTRIDGES.find((c) => c.id === id)!.bestKey;

function standardEntry<
  S extends RegistrySim,
  // Each game types its own frame and backend; the registry erases them.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see above
  R extends RegistryRenderer<any>,
>(
  id: PlayableGameId,
  SimCtor: new (spec: { width: number; height: number; hud: PixelHud; inputMode: InputMode; best: number; projects: ArcadeData["projects"] }) => S,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see above
  RenCtor: new (backend: PixelBackend<any, any>, sim: S) => R,
): GameEntry {
  return {
    id,
    bestKey: bestKeyFor(id),
    create(backend, env) {
      const sim = new SimCtor({
        width: env.width,
        height: env.height,
        hud: env.hud,
        inputMode: env.inputMode,
        best: env.best,
        projects: env.data.projects,
      });
      const renderer = new RenCtor(backend, sim);
      return { sim, renderer };
    },
  };
}

export const GAME_REGISTRY: Record<PlayableGameId, GameEntry> = {
  "task-force": {
    id: "task-force",
    bestKey: bestKeyFor("task-force"),
    create(backend, env) {
      const sim = new TaskForceSim({
        width: env.width,
        height: env.height,
        hud: env.hud,
        inputMode: env.inputMode,
        best: env.best,
        levels: buildTaskForceLevels(env.data.projects),
      });
      return { sim, renderer: new TaskForceRenderer(backend, sim) };
    },
  },
  wayfinder: standardEntry("wayfinder", WayfinderSim, WayfinderRenderer),
  "inbox-zero": standardEntry("inbox-zero", InboxZeroSim, InboxZeroRenderer),
  stacker: {
    id: "stacker",
    bestKey: bestKeyFor("stacker"),
    create(backend, env) {
      const sim = new StackerSim({
        width: env.width,
        height: env.height,
        hud: env.hud,
        inputMode: env.inputMode,
        best: env.best,
        labels: env.data.labels,
        projects: env.data.projects,
      });
      return { sim, renderer: new StackerRenderer(backend, sim) };
    },
  },
  breakout: {
    id: "breakout",
    bestKey: bestKeyFor("breakout"),
    create(backend, env) {
      const sim = new BreakoutSim({
        width: env.width,
        height: env.height,
        hud: env.hud,
        inputMode: env.inputMode,
        best: env.best,
        labels: env.data.labels,
        projects: env.data.projects,
      });
      return { sim, renderer: new BreakoutRenderer(backend, sim) };
    },
  },
};

export function isPlayableGameId(id: string): id is PlayableGameId {
  return Object.prototype.hasOwnProperty.call(GAME_REGISTRY, id);
}
