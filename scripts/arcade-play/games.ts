/**
 * Every game the arcade tools run, shared by the play harness (play.ts) and the
 * benchmark (bench.ts). Add a new game here and both pick it up.
 *
 * Most sims take the demo `projects` and `down`/`move`/`up`. The three older
 * ones take their own data and controls, mirrored here from their app wrappers
 * (src/components/arcade/ArcadeView.tsx and mobile/src/components/*Game.tsx).
 */
import { DEMO_ARCADE_PROJECTS, DEMO_DATA } from "@cairn/shared/arcade/pixel/arcade-data";
import { CARTRIDGES } from "@cairn/shared/arcade/menu";
import type { InputMode } from "@cairn/shared/arcade/pixel/hud";
import { TaskForceSim } from "@cairn/shared/arcade/task-force/sim";
import { TaskForceRenderer } from "@cairn/shared/arcade/task-force/render";
import { buildTaskForceLevels } from "@cairn/shared/arcade/task-force/models";
import { WayfinderSim } from "@cairn/shared/arcade/wayfinder/sim";
import { WayfinderRenderer } from "@cairn/shared/arcade/wayfinder/render";
import { InboxZeroSim } from "@cairn/shared/arcade/inbox-zero/sim";
import { InboxZeroRenderer } from "@cairn/shared/arcade/inbox-zero/render";
import { StackerSim } from "@cairn/shared/arcade/stacker/sim";
import { StackerRenderer } from "@cairn/shared/arcade/stacker/render";
import { BreakoutSim } from "@cairn/shared/arcade/breakout/sim";
import { BreakoutRenderer } from "@cairn/shared/arcade/breakout/render";
import { BasecampSim } from "@cairn/shared/arcade/basecamp/sim";
import { BasecampRenderer } from "@cairn/shared/arcade/basecamp/render";
import { TideglassSim } from "@cairn/shared/arcade/tideglass/sim";
import { TideglassRenderer } from "@cairn/shared/arcade/tideglass/render";
import { PowderRunSim } from "@cairn/shared/arcade/powder-run/sim";
import { PowderRunRenderer } from "@cairn/shared/arcade/powder-run/render";
import { AnglerSim } from "@cairn/shared/arcade/angler/sim";
import { AnglerRenderer } from "@cairn/shared/arcade/angler/render";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { OfficeSim } from "@cairn/shared/arcade/workspace/sim";
import { OfficeRenderer } from "@cairn/shared/arcade/workspace/render";

export interface HarnessGame {
  id: string;
  title: string;
  blurb: string;
  accent: string;
  Sim: any;
  Ren: any;
  /** The sim spec fields that carry workspace data. */
  data: () => Record<string, unknown>;
  down: (sim: any, x: number, y: number) => void;
  move: (sim: any, x: number, y: number, dx: number, dy: number) => void;
  /** Leave the title screen (the benchmark times play, not the title). */
  start: (sim: any, w: number, h: number) => void;
}

type Controls = Partial<Pick<HarnessGame, "data" | "down" | "move" | "start">>;

/** Title, blurb and colour come from the cartridge menu; the Workspace's cartridge id is "office". */
function game(id: string, Sim: any, Ren: any, controls: Controls = {}): HarnessGame {
  const c = CARTRIDGES.find((x) => x.id === (id === "workspace" ? "office" : id))!;
  return {
    id,
    title: c.title,
    blurb: c.blurb,
    accent: c.accent,
    Sim,
    Ren,
    data: () => ({ projects: DEMO_ARCADE_PROJECTS }),
    down: (sim, x, y) => sim.down(x, y),
    move: (sim, x, y) => sim.move(x, y, 0, 0),
    start: (sim, w, h) => {
      sim.down(w / 2, h / 2);
      sim.up?.();
    },
    ...controls,
  };
}

const isTouch = (sim: { inputMode: InputMode }) => sim.inputMode === "touch";
const tapStart = (sim: any) => sim.tap();

/** In cartridge-menu order. */
export const GAMES: HarnessGame[] = [
  game("workspace", OfficeSim, OfficeRenderer),
  game("task-force", TaskForceSim, TaskForceRenderer, {
    data: () => ({ levels: buildTaskForceLevels(DEMO_ARCADE_PROJECTS) }),
    down: (sim, x, y) => {
      sim.tap();
      if (!isTouch(sim)) sim.steer(x, y);
    },
    move: (sim, x, y, dx, dy) => (isTouch(sim) ? sim.nudge(dx, dy) : sim.steer(x, y)),
    start: tapStart,
  }),
  game("wayfinder", WayfinderSim, WayfinderRenderer),
  game("inbox-zero", InboxZeroSim, InboxZeroRenderer),
  game("stacker", StackerSim, StackerRenderer, {
    data: () => ({ labels: DEMO_DATA.labels }),
    down: tapStart,
    move: () => {},
    start: tapStart,
  }),
  game("breakout", BreakoutSim, BreakoutRenderer, {
    data: () => ({ labels: DEMO_DATA.labels }),
    down: tapStart,
    move: (sim, x, _y, dx) => (isTouch(sim) ? sim.nudgePad(dx) : sim.aim(x)),
    // Start and serve, so the ball is in play.
    start: (sim) => {
      sim.tap();
      sim.tap();
    },
  }),
  game("basecamp", BasecampSim, BasecampRenderer),
  game("tideglass", TideglassSim, TideglassRenderer),
  game("powder-run", PowderRunSim, PowderRunRenderer),
  game("angler", AnglerSim, AnglerRenderer),
  game("little-fire", LittleFireSim, LittleFireRenderer),
];

export function findGame(id: string): HarnessGame {
  const g = GAMES.find((x) => x.id === id);
  if (!g) throw new Error(`unknown game "${id}": ${GAMES.map((x) => x.id).join(", ")}`);
  return g;
}
