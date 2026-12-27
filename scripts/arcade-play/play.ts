/**
 * Arcade play harness: the arcade menu and its six games in a browser canvas,
 * with no Electron or Expo around them. See docs/arcade-play.md.
 *
 * URL: ?g=<game>&w=<width>&h=<height>&k=<zoom>[&duo=1][&touch=1] (no `g`: the menu)
 * Console: window.sim, window.ren, window.paused, window.calls()
 */
import { ArcadeMenu, CARTRIDGES } from "@cairn/shared/arcade/menu";
import { ArcadeRenderer } from "@cairn/shared/arcade/menu-render";
import { DEMO_DATA } from "@cairn/shared/arcade/pixel/arcade-data";
import { NO_HUD, type InputMode, type PixelHud } from "@cairn/shared/arcade/pixel/hud";
import { StepClock } from "@cairn/shared/arcade/pixel/step-clock";
import { GAME_REGISTRY, isPlayableGameId } from "@cairn/shared/arcade/registry";
import { OfficeRenderer } from "@cairn/shared/arcade/workspace/render";
import { OfficeSim } from "@cairn/shared/arcade/workspace/sim";
import { createCanvasBackend } from "@app/components/arcade/pixel/canvas-backend";
import { playEvents } from "@app/components/arcade/sound";

/** What the page needs from a game, the office and the menu alike. */
interface PlaySim {
  readonly events: unknown[];
  readonly state?: string;
  /** The office's sounds (its events aren't names). */
  readonly cues?: unknown[];
  step(): void;
  down(x: number, y: number): void;
  move(x: number, y: number, dx?: number, dy?: number): void;
  up(): void;
  cancel?(): void;
  setKey?(code: string, down: boolean): boolean;
}
interface PlayRenderer {
  draw(alpha?: number): unknown;
  /** False while the last frame still stands. */
  readonly due?: boolean;
  resize(width: number, height: number, hud?: PixelHud): void;
}

const byId = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const q = new URLSearchParams(location.search);
const id = q.get("g") ?? "menu";
const opts = { w: q.get("w") ?? "233", h: q.get("h") ?? "320", k: q.get("k") ?? "2", touch: q.get("touch") === "1", duo: q.get("duo") === "1" };

const query = (game: string): string => {
  const p = new URLSearchParams({ w: opts.w, h: opts.h, k: opts.k });
  if (game !== "menu") p.set("g", game);
  if (opts.touch) p.set("touch", "1");
  if (opts.duo) p.set("duo", "1");
  return `?${p}`;
};
/** A rough iPhone Duo cut-out, to check HUD placement inside `hudFrame()`. */
const hud = (): PixelHud => (opts.duo ? { ...NO_HUD, top: 6, right: 28, topLeft: 10, topRight: 30, bottomLeft: 10, bottomRight: 30 } : NO_HUD);

const canvas = byId<HTMLCanvasElement>("c");
const backend = createCanvasBackend(canvas);

function create(): { sim: PlaySim; renderer: PlayRenderer } {
  const inputMode: InputMode = opts.touch ? "touch" : "pointer";
  const spec = { width: +opts.w, height: +opts.h, hud: hud(), inputMode };
  if (id === "menu") {
    const sim = new ArcadeMenu({ ...spec, onPick: (game) => (location.search = query(game)) });
    return { sim, renderer: new ArcadeRenderer(backend, sim) };
  }
  if (id === "office") {
    const sim = new OfficeSim(spec);
    return { sim, renderer: new OfficeRenderer(backend, sim) };
  }
  if (!isPlayableGameId(id)) throw new Error(`Unknown game "${id}": ${CARTRIDGES.map((c) => c.id).join(", ")}`);
  return GAME_REGISTRY[id].create(backend, { ...spec, best: 0, data: DEMO_DATA });
}

const { sim, renderer } = create();
const tools = Object.assign(window as unknown as Record<string, unknown>, {
  sim,
  ren: renderer,
  paused: false,
  /** Surface calls made by one frame: the cost on a phone follows this count. */
  calls: (): Record<string, number> => {
    const surface = (renderer as unknown as { surface: Record<string, unknown> }).surface;
    const counts: Record<string, number> = {};
    const wrapped = Object.getOwnPropertyNames(Object.getPrototypeOf(surface)).filter((k) => k.startsWith("draw"));
    for (const k of wrapped) {
      const draw = surface[k] as (...a: unknown[]) => unknown;
      surface[k] = (...a: unknown[]) => {
        counts[k] = (counts[k] ?? 0) + 1;
        return draw.apply(surface, a);
      };
    }
    renderer.draw();
    // Uncover the class's own methods again.
    for (const k of wrapped) delete surface[k];
    return counts;
  },
});

// Size, zoom and the cut-out apply live; touch is a constructor argument, so it reloads.
const layout = () => {
  history.replaceState(null, "", query(id));
  canvas.style.width = `${+opts.w * +opts.k}px`;
  canvas.style.height = `${+opts.h * +opts.k}px`;
  renderer.resize(+opts.w, +opts.h, hud());
  byId<HTMLAnchorElement>("home").href = query("menu");
};
const size = byId<HTMLSelectElement>("size"), zoom = byId<HTMLSelectElement>("zoom");
const current = `${opts.w}x${opts.h}`;
if (![...size.options].some((o) => o.value === current)) size.add(new Option(current, current));
size.value = current;
zoom.value = opts.k;
size.onchange = () => {
  [opts.w, opts.h] = size.value.split("x");
  layout();
};
zoom.onchange = () => {
  opts.k = zoom.value;
  layout();
};
const duo = byId<HTMLInputElement>("duo"), touch = byId<HTMLInputElement>("touch");
duo.checked = opts.duo;
duo.onchange = () => {
  opts.duo = duo.checked;
  layout();
};
touch.checked = opts.touch;
touch.onchange = () => {
  opts.touch = touch.checked;
  location.search = query(id);
};
byId("home").hidden = id === "menu";
layout();

// As in the apps: touch moves are drags with deltas; a desktop pointer also moves while hovering.
let prev: [number, number] | null = null;
const pos = (e: PointerEvent): [number, number] => {
  const r = canvas.getBoundingClientRect();
  return [((e.clientX - r.left) / r.width) * +opts.w, ((e.clientY - r.top) / r.height) * +opts.h];
};
canvas.addEventListener("pointerdown", (e) => {
  canvas.setPointerCapture(e.pointerId);
  prev = pos(e);
  sim.down(...prev);
});
canvas.addEventListener("pointermove", (e) => {
  if (opts.touch && !e.buttons) return;
  const [x, y] = pos(e);
  sim.move(x, y, prev ? x - prev[0] : 0, prev ? y - prev[1] : 0);
  prev = [x, y];
});
canvas.addEventListener("pointerup", () => sim.up());
canvas.addEventListener("pointercancel", () => (sim.cancel ? sim.cancel() : sim.up()));
addEventListener("keydown", (e) => {
  if (e.target instanceof HTMLSelectElement) return;
  // A held arrow must not scroll the page either.
  if (e.repeat ? e.code.startsWith("Arrow") : sim.setKey?.(e.code, true)) e.preventDefault();
});
addEventListener("keyup", (e) => void sim.setKey?.(e.code, false));

const status = byId("status");
const clock = new StepClock();
let last = performance.now(), drawMs = 0, drawn = 0, frames = 0;
const tick = (now: number) => {
  const gap = Math.min(100, now - last);
  last = now;
  if (tools.paused) clock.reset();
  const steps = tools.paused ? 0 : clock.advance(gap, Infinity);
  for (let i = 0; i < steps; i++) {
    sim.step();
    playEvents(sim.events);
    playEvents(sim.cues);
  }
  const t = performance.now();
  if (tools.paused || renderer.due !== false) {
    renderer.draw(tools.paused ? 0 : clock.alpha);
    drawn++;
  }
  drawMs += performance.now() - t;
  if (++frames % 30 === 0) {
    status.textContent = `${id} ${opts.w}×${opts.h} · draw ${(drawMs / Math.max(1, drawn)).toFixed(1)} ms, ${drawn}/30 frames · ${sim.state ?? ""}`;
    drawMs = 0;
    drawn = 0;
  }
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
