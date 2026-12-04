import { useMemo } from "react";
import { getActiveSource, getMeta, setMeta } from "@/db";
import { listArcadeLiveIds, loadArcadeProjects } from "@/db/arcade";
import { haptics } from "@/haptics";
import { PixelGameView, type PixelGame, type PixelGameSpec } from "@/components/PixelGameView";
import { WebViewArcadeView, type Gpu3DGameId } from "@/components/WebViewArcadeView";
import { skiaBackend } from "@/games/pixel/skia-backend";
import { interleave } from "@cairn/shared/arcade/pixel/arcade-data";
import { clearedTasks } from "@cairn/shared/arcade/pixel/results";
import { HAPTICS } from "@cairn/shared/arcade/pixel/sound";
import { GAME_REGISTRY, type PlayableGameId } from "@cairn/shared/arcade/registry";
import type { AnglerSave } from "@cairn/shared/arcade/angler/sim";

const GPU_3D_GAMES: ReadonlySet<PlayableGameId> = new Set<Gpu3DGameId>([
  "little-fire",
  "powder-run",
  "tideglass",
  "astro-miner",
  "wayfinder",
]);

// The aquarium is a per-device keepsake, so it lives in meta (never synced).
const ANGLER_TANK_KEY = "angler_tank";

function loadTank(): AnglerSave | null {
  try {
    const raw = getMeta(ANGLER_TANK_KEY);
    return raw ? (JSON.parse(raw) as AnglerSave) : null;
  } catch {
    return null;
  }
}

/** Uncapped live ids for the tank cleanup; on a read error, undefined (unknown), so the sim lets no fish go. */
function liveIds(projectIds: string[]): string[] | undefined {
  try {
    return listArcadeLiveIds(projectIds);
  } catch {
    return undefined;
  }
}

function saveTank(save: AnglerSave): boolean {
  try {
    setMeta(ANGLER_TANK_KEY, JSON.stringify(save));
    return true;
  } catch {
    // Not saved: the sim keeps the change and tries again shortly.
    return false;
  }
}

function onEvent(e: string): void {
  const kind = HAPTICS[e];
  if (kind) haptics[kind]();
}

function createMobileGame(id: PlayableGameId) {
  const entry = GAME_REGISTRY[id];
  return ({ width, height, hud, best }: PixelGameSpec): PixelGame<string> => {
    const { projects, demo } = loadArcadeProjects(undefined, id === "task-force" ? "open-task" : "workspace");
    const labels = interleave({ projects, tags: [] });
    const data = {
      projects,
      tags: [],
      labels,
      demo,
      liveIds: id === "angler" ? (demo ? [] : liveIds(projects.map((p) => p.id))) : undefined,
    };
    const { sim, renderer } = entry.create(skiaBackend, {
      width,
      height,
      hud,
      inputMode: "touch",
      best,
      data,
      save: id === "angler" ? loadTank() : undefined,
    });

    const pressButton = sim.pressButton?.bind(sim);
    const releaseHop = sim.releaseHop?.bind(sim);
    let steer: string | null = null;
    let button: string | null = null;

    return {
      events: sim.events,
      get state() {
        return sim.state;
      },
      get runEnded() {
        return sim.runEnded;
      },
      results: () => clearedTasks(sim.cleared ?? [], data),
      get best() {
        return sim.best;
      },
      get ambience() {
        return sim.ambience;
      },
      get calm() {
        return sim.calm;
      },
      set calm(v) {
        sim.calm = v;
      },
      step: () => {
        sim.step();
        if (sim.persist) sim.persist((save) => saveTank(save as AnglerSave));
      },
      draw: () => renderer.draw(),
      resize: (w, h, h2) => renderer.resize(w, h, h2),
      down: (x, y) => sim.down(x, y),
      move: (x, y, dx, dy) => sim.move(x, y, dx, dy),
      up: () => sim.up(),
      cancel: () => {
        steer = null;
        button = null;
        sim.cancel();
      },
      ...(pressButton && releaseHop
        ? {
            pointers: {
              down: (pid, x, y) => {
                if (button === null && pressButton(x, y)) button = pid;
                else if (steer === null) {
                  steer = pid;
                  sim.down(x, y, false);
                }
              },
              move: (pid, x, y) => {
                if (pid === steer) sim.move(x, y);
              },
              up: (pid) => {
                if (pid === button) {
                  button = null;
                  releaseHop();
                } else if (pid === steer) {
                  steer = null;
                  sim.up(false);
                }
              },
            },
          }
        : {}),
    };
  };
}

/** Shared host wrapper for all playable Cairn Arcade cartridges (`/arcade/<game>`). */
export function ArcadeGameView({ id }: { id: PlayableGameId }) {
  const entry = GAME_REGISTRY[id];
  const gpuData = useMemo(() => {
    if (!GPU_3D_GAMES.has(id)) return null;
    const { projects, demo } = loadArcadeProjects();
    return { projects, tags: [] as string[], labels: interleave({ projects, tags: [] }), demo };
  }, [id]);

  if (gpuData && GPU_3D_GAMES.has(id)) {
    const saveKey = entry.saveKey ? (entry.saveScope === "workspace" ? `${entry.saveKey}:${getActiveSource() ?? "none"}` : entry.saveKey) : null;
    return <WebViewArcadeView id={id as Gpu3DGameId} bestKey={entry.bestKey} saveKey={saveKey} data={gpuData} onEvent={onEvent} />;
  }
  return <PixelGameView create={createMobileGame(id)} bestKey={entry.bestKey} onEvent={onEvent} />;
}
