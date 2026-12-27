import { loadArcadeProjects } from "@/db/arcade";
import { haptics } from "@/haptics";
import { PixelGameView, type PixelGame, type PixelGameSpec } from "@/components/PixelGameView";
import { skiaBackend } from "@/games/pixel/skia-backend";
import { interleave } from "@cairn/shared/arcade/pixel/arcade-data";
import { clearedTasks } from "@cairn/shared/arcade/pixel/results";
import { HAPTICS } from "@cairn/shared/arcade/pixel/sound";
import { GAME_REGISTRY, type PlayableGameId } from "@cairn/shared/arcade/registry";

function onEvent(e: string): void {
  const kind = HAPTICS[e];
  if (kind) haptics[kind]();
}

function createMobileGame(id: PlayableGameId) {
  const entry = GAME_REGISTRY[id];
  return ({ width, height, hud, best }: PixelGameSpec): PixelGame<string> => {
    const { projects, demo } = loadArcadeProjects(undefined, id === "task-force" ? "open-task" : "workspace");
    const data = { projects, tags: [], labels: interleave({ projects, tags: [] }), demo };
    const { sim, renderer } = entry.create(skiaBackend, { width, height, hud, inputMode: "touch", best, data });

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
      get calm() {
        return sim.calm;
      },
      set calm(v) {
        sim.calm = v;
      },
      step: () => sim.step(),
      draw: () => renderer.draw(),
      resize: (w, h, h2) => renderer.resize(w, h, h2),
      down: (x, y) => sim.down(x, y),
      move: (x, y, dx, dy) => sim.move(x, y, dx, dy),
      up: () => sim.up(),
      cancel: () => sim.cancel(),
    };
  };
}

/** Shared host wrapper for all playable Cairn Arcade cartridges (`/arcade/<game>`). */
export function ArcadeGameView({ id }: { id: PlayableGameId }) {
  return <PixelGameView create={createMobileGame(id)} bestKey={GAME_REGISTRY[id].bestKey} onEvent={onEvent} />;
}
