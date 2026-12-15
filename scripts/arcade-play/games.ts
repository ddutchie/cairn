/**
 * Every game the arcade tools run, shared by the play harness (play.ts) and the
 * benchmark (bench.ts). Add a new game here and both pick it up.
 *
 * Most sims take the demo `projects` and `down`/`move`/`up`. The three older
 * ones take their own data and controls, mirrored here from their app wrappers
 * (src/components/arcade/ArcadeView.tsx and mobile/src/components/*Game.tsx).
 */
import { DEMO_ARCADE_PROJECTS, DEMO_DATA } from "@cairn/shared/arcade/pixel/arcade-data";
import { ArcadeMenu, CARTRIDGES } from "@cairn/shared/arcade/menu";
import { ArcadeRenderer } from "@cairn/shared/arcade/menu-render";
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
import { AstroMinerSim } from "@cairn/shared/arcade/astro-miner/sim";
import { AstroMinerRenderer } from "@cairn/shared/arcade/astro-miner/render";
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
    move: (sim, x, y, dx, dy) => sim.move(x, y, dx, dy),
    start: (sim, w, h) => {
      sim.down(w / 2, h / 2);
      sim.up?.();
    },
    ...controls,
  };
}

/**
 * Worst-case night-8 little-fire state, shared by the stress bench and the
 * GPU port harness (`?g=gpu-port`): night 8, mid-wave, fully upgraded,
 * torches out, fire lit. Deterministic for a given W/H.
 */
export function setupNight8(sim: any, W: number, H: number): void {
  sim.down(W / 2, H / 2);
  sim.up?.();
  sim.startGame("magic");
  sim.day = 8;
  sim.upgrades = { power: 3, boots: 2, hearth: 2, wisp: 3 };
  sim.boons = { meteor: 1, waystone: 1, heartwood: 1, lantern: 1 };
  sim.fire.lit = true;
  sim.fire.fuel = sim.fire.maxFuel = 175;
  sim.setPhase("night");
  // setPhase jumps the clock without firing the night-entry block, so seed the wave.
  sim.waveBudget = 5 + 8 * 3 + 4 * 2;
  sim.spawnTimer = 25;
  sim.bossSpawnedTonight = true; // steady wave pressure, not the boss spike
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    sim.torches.push({ x: Math.cos(a) * 90, y: Math.sin(a) * 90, z: 0, ttl: 99999, cd: 0 });
  }
  for (let i = 0; i < 400; i++) sim.step();
  if (sim.phase !== "night") {
    sim.setPhase("night");
    for (let i = 0; i < 200; i++) sim.step();
  }
  // Top up to a real late-night crowd (the trickle + hero kills understate it).
  for (let i = 0; sim.enemies.length < 12 && i < 20; i++) sim.spawnWaveEnemy();
}

/** Advance once at boot. Both backends then draw at alpha zero while temporal history settles. */
export function setupFireCapture(sim: LittleFireSim, w: number, h: number,
  scene: "title" | "day" | "dusk" | "night" | "river" | "hearth" | "coals", ticks: number, weather?: LittleFireSim["weather"]): void {
  if (scene === "hearth" || scene === "coals") {
    sim.startGame("magic");
    sim.setPhase("night");
    sim.fire.lit = true;
    sim.fire.fuel = scene === "coals" ? 12 : 85;
    sim.fire.stoked = 0;
    if (weather) sim.weather = weather;
  } else if (scene !== "title") {
    setupNight8(sim, w, h);
    if (scene === "river") {
      sim.setPhase("day");
      const bridge = sim.bridges.reduce((a, b) => Math.hypot(a.x, a.y) < Math.hypot(b.x, b.y) ? a : b);
      sim.hero.x = bridge.x;
      sim.hero.y = bridge.y;
      sim.hero.z = sim.surfaceZ(bridge.x, bridge.y);
    } else if (scene !== "night") sim.setPhase(scene);
    if (weather) sim.weather = weather;
  }
  for (let i = 0; i < ticks; i++) sim.step();
}

/** In cartridge-menu order. */
export const GAMES: HarnessGame[] = [
  game("workspace", OfficeSim, OfficeRenderer),
  game("task-force", TaskForceSim, TaskForceRenderer, {
    data: () => ({ levels: buildTaskForceLevels(DEMO_ARCADE_PROJECTS) }),
  }),
  game("wayfinder", WayfinderSim, WayfinderRenderer),
  game("inbox-zero", InboxZeroSim, InboxZeroRenderer),
  game("stacker", StackerSim, StackerRenderer, {
    data: () => ({ labels: DEMO_DATA.labels }),
  }),
  game("breakout", BreakoutSim, BreakoutRenderer, {
    data: () => ({ labels: DEMO_DATA.labels }),
    // Start and serve, so the ball is in play.
    start: (sim, w, h) => {
      sim.down(w / 2, h / 2);
      sim.down(w / 2, h / 2);
    },
  }),
  game("basecamp", BasecampSim, BasecampRenderer),
  game("tideglass", TideglassSim, TideglassRenderer),
  game("powder-run", PowderRunSim, PowderRunRenderer),
  game("angler", AnglerSim, AnglerRenderer),
  game("little-fire", LittleFireSim, LittleFireRenderer),
  game("astro-miner", AstroMinerSim, AstroMinerRenderer),
];

export const MENU_GAME: HarnessGame = {
  id: "menu",
  title: "ARCADE MENU",
  blurb: "CARTRIDGE PICKER",
  accent: "#ffe066",
  Sim: ArcadeMenu,
  Ren: ArcadeRenderer,
  data: () => ({}),
  down: (sim, x, y) => sim.down(x, y),
  move: (sim, x, y) => sim.move(x, y),
  start: () => {},
};

export function findGame(id: string): HarnessGame {
  if (id === "menu") return MENU_GAME;
  const key = id === "office" ? "workspace" : id;
  const g = GAMES.find((x) => x.id === key);
  if (!g) throw new Error(`unknown game "${id}": ${[MENU_GAME, ...GAMES].map((x) => x.id).join(", ")}`);
  return g;
}
