/**
 * Arcade play harness: runs one shared arcade game (sim + renderer) in a
 * browser canvas, with no Electron or Expo around it. See docs/arcade-play.md.
 *
 * URL: ?g=<game>&w=<width>&h=<height>&k=<zoom>[&duo=1][&touch=1] (no `g`: the live ArcadeMenu)
 * Console: window.sim, window.ren, window.paused, window.measure(n), window.calls(), window.landAt(i) (Wayfinder)
 */
import { createCanvasBackend } from "@app/components/arcade/pixel/canvas-backend";
import { playEvents } from "@app/components/arcade/sound";
import { findGame } from "./games";
import { attachWindowTools, bindCanvasInput, hudFor } from "./harness";

const q = new URLSearchParams(location.search);
const name = q.get("g") ?? "";
const W = +(q.get("w") ?? 233), H = +(q.get("h") ?? 320), K = +(q.get("k") ?? 2);
const hud = hudFor(q.get("duo") === "1");
const canvas = document.getElementById("c") as HTMLCanvasElement;
canvas.width = W;
canvas.height = H;
canvas.style.width = W * K + "px";
canvas.style.height = H * K + "px";
const game = findGame(name);
const touch = q.get("touch") === "1";
const sim = new game.Sim({ width: W, height: H, hud, inputMode: touch ? "touch" : "pointer", ...game.data() });
const ren = new game.Ren(createCanvasBackend(canvas), sim);

const home = document.getElementById("home") as HTMLAnchorElement;
const back = new URLSearchParams(q);
back.delete("g");
home.href = back.toString() ? `./?${back}` : "./";
home.hidden = false;

attachWindowTools(() => sim, () => ren);
const win = window as any;

/** Wayfinder: sail alongside island `i` (default: the first unexplored), settle the camera, and land. */
win.landAt = (i?: number): void => {
  const is = i === undefined ? sim.islands.find((x: { explored: boolean }) => !x.explored) : sim.islands[i];
  sim.state = "sail";
  sim.boat.x = is.x + is.r * 1.6;
  sim.boat.y = is.y + is.r * 0.6;
  sim.boat.v = 0;
  for (let k = 0; k < 90; k++) sim.step();
  sim.state = "sail";
  sim.land(is);
};

const ms = document.getElementById("ms")!;
bindCanvasInput(canvas, {
  getSize: () => ({ W, H }),
  isTouch: () => touch,
  down: (x, y) => game.down(sim, x, y),
  move: (x, y, dx, dy) => game.move(sim, x, y, dx, dy),
  up: () => sim.up?.(),
  cancel: () => (sim.cancel ? sim.cancel() : sim.up?.()),
  setKey: (code, down) => Boolean(sim.setKey?.(code, down)),
});

let last = performance.now(), acc = 0, drawT = 0, frames = 0;
const tick = (now: number) => {
  acc += Math.min(100, now - last);
  last = now;
  if (win.paused) acc = 0;
  while (acc >= 1000 / 60) {
    sim.step();
    playEvents(sim.events);
    acc -= 1000 / 60;
  }
  const t = performance.now();
  ren.draw();
  drawT += performance.now() - t;
  if (++frames % 30 === 0) {
    ms.textContent = `${name} ${W}x${H} draw ${(drawT / 30).toFixed(1)}ms state=${sim.state}`;
    drawT = 0;
  }
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
