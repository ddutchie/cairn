import { loadArcadeProjects } from "@/db/arcade";
import { haptics } from "@/haptics";
import { PixelGameView, type PixelGame, type PixelGameSpec } from "@/components/PixelGameView";
import { skiaBackend } from "@/games/pixel/skia-backend";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { LittleFireSim, type LittleFireEvent } from "@cairn/shared/arcade/little-fire/sim";

function createLittleFire({ width, height, hud, best }: PixelGameSpec): PixelGame<LittleFireEvent> {
  const { projects } = loadArcadeProjects();
  const sim = new LittleFireSim({ width, height, hud, inputMode: "touch", best, projects });
  const renderer = new LittleFireRenderer(skiaBackend, sim);
  return {
    events: sim.events,
    get state() {
      return sim.state;
    },
    get cleared() {
      return sim.cleared;
    },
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
    resize: (w, h, hud) => renderer.resize(w, h, hud),
    down: (x, y) => sim.down(x, y),
    move: (x, y) => sim.move(x, y),
    up: () => sim.up(),
    cancel: () => sim.cancel(),
  };
}

function onEvent(e: LittleFireEvent): void {
  switch (e) {
    case "start":
    case "fell":
    case "feed":
    case "upgrade":
    case "kill":
    case "wave":
      return haptics.impactMedium();
    case "hurt":
    case "over":
    case "clear":
    case "win":
      return haptics.impactHeavy();
    case "chop":
    case "attack":
    case "hit":
    case "pickup":
      return haptics.impact();
    default:
      return haptics.selection();
  }
}

/** A Little Fire 3D survival & wave defense game (`/little-fire`). */
export function LittleFireView() {
  return <PixelGameView create={createLittleFire} bestKey="littlefire_best" onEvent={onEvent} />;
}
