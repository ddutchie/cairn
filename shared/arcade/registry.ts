/**
 * Single registry for all playable Cairn Arcade games (everything except The Workspace,
 * which subscribes to live store updates). Desktop, mobile, and the play/bench
 * harness derive from this table so adding or wiring a game stays in one place.
 */

import { AnglerRenderer } from "./angler/render";
import { AnglerSim, type AnglerSave } from "./angler/sim";
import { AstroMinerRenderer } from "./astro-miner/render";
import { AstroMinerSim } from "./astro-miner/sim";
import { BasecampRenderer } from "./basecamp/render";
import { BasecampSim } from "./basecamp/sim";
import { BreakoutRenderer } from "./breakout/render";
import { BreakoutSim } from "./breakout/sim";
import { InboxZeroRenderer } from "./inbox-zero/render";
import { InboxZeroSim } from "./inbox-zero/sim";
import { LittleFireRenderer } from "./little-fire/render";
import { LittleFireSim } from "./little-fire/sim";
import { CARTRIDGES, type ArcadeGameId } from "./menu";
import type { AmbienceLevels } from "./pixel/ambience";
import type { ArcadeData } from "./pixel/arcade-data";
import type { InputMode, PixelHud } from "./pixel/hud";
import type { SpatialAudioSim, TouchSim } from "./pixel/host-contract";
import type { PixelBackend } from "./pixel/painter";
import { PowderRunRenderer } from "./powder-run/render";
import { PowderRunSim } from "./powder-run/sim";
import { StackerRenderer } from "./stacker/render";
import { StackerSim } from "./stacker/sim";
import { buildTaskForceLevels } from "./task-force/models";
import { TaskForceRenderer } from "./task-force/render";
import { TaskForceSim } from "./task-force/sim";
import { TideglassRenderer } from "./tideglass/render";
import { TideglassSim } from "./tideglass/sim";
import { WayfinderRenderer } from "./wayfinder/render";
import { WayfinderSim } from "./wayfinder/sim";

export type PlayableGameId = Exclude<ArcadeGameId, "office">;

export interface RegistrySim extends SpatialAudioSim, TouchSim {
  readonly events: string[];
  readonly best: number;
  readonly state?: string;
  readonly runEnded?: boolean;
  readonly cleared?: readonly string[];
  /** Ambient sound bed levels (slice 26), when the game has them. */
  readonly ambience?: AmbienceLevels;
  calm: boolean;
  step(): void;
  down(x: number, y: number, handleButtons?: boolean): void;
  move(x: number, y: number, dx?: number, dy?: number): void;
  up(releaseButton?: boolean): void;
  cancel(): void;
  setKey(code: string, down: boolean): boolean;
  resize(width: number, height: number, hud?: PixelHud): void;
  /**
   * Games that keep something between visits (Angler's tank, a Little Fire run): call every
   * frame with the host's writer. Each game checks the shape of what it gets back in `env.save`.
   * A null save clears the stored one.
   */
  persist?(write: (save: unknown) => boolean): void;
  /** The host is closing or going to the background: save now if the game can. */
  suspend?(): void;
  pressButton?(x: number, y: number): boolean;
  releaseHop?(): void;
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
  /** What the game last persisted (unchecked), for games with a `saveKey`. */
  save?: unknown;
}

export interface GameEntry {
  id: PlayableGameId;
  bestKey: string;
  /** Where a host stores what the game persists; absent for games that keep nothing. */
  saveKey?: string;
  /** "workspace": hosts keep one save per workspace (suffix the key with its id). Default: one per device. */
  saveScope?: "device" | "workspace";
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
  basecamp: standardEntry("basecamp", BasecampSim, BasecampRenderer),
  tideglass: standardEntry("tideglass", TideglassSim, TideglassRenderer),
  "powder-run": standardEntry("powder-run", PowderRunSim, PowderRunRenderer),
  angler: {
    id: "angler",
    bestKey: bestKeyFor("angler"),
    saveKey: "arcadeAngler:tank",
    create(backend, env) {
      const sim = new AnglerSim({
        width: env.width,
        height: env.height,
        hud: env.hud,
        inputMode: env.inputMode,
        best: env.best,
        projects: env.data.projects,
        demo: env.data.demo,
        liveIds: env.data.liveIds,
        save: env.save as AnglerSave | null | undefined,
      });
      return { sim, renderer: new AnglerRenderer(backend, sim) };
    },
  },
  "little-fire": {
    id: "little-fire",
    bestKey: bestKeyFor("little-fire"),
    saveKey: "arcadeLittleFire:run",
    saveScope: "workspace",
    create(backend, env) {
      const sim = new LittleFireSim({
        width: env.width,
        height: env.height,
        hud: env.hud,
        inputMode: env.inputMode,
        best: env.best,
        projects: env.data.projects,
        save: env.save,
      });
      return { sim, renderer: new LittleFireRenderer(backend, sim) };
    },
  },
  "astro-miner": standardEntry("astro-miner", AstroMinerSim, AstroMinerRenderer),
};

export function isPlayableGameId(id: string): id is PlayableGameId {
  return Object.prototype.hasOwnProperty.call(GAME_REGISTRY, id);
}
