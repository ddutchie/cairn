/**
 * Model viewer harness (?g=models): turntable inspection of the shared voxel +
 * low-poly model catalogue with no desktop or mobile shell around it.
 *
 * URL: ?g=models&w=<width>&h=<height>&k=<zoom>
 * Controls: drag to orbit, wheel to zoom, Left/Right (or A/D) to switch models,
 * Space to pause the spin. Console: window.sim, window.ren.
 * The scene (catalogue, sim, renderer) lives in viewer-scene.ts, shared with
 * the headless contact-sheet script so captures can never drift from the viewer.
 * See docs/arcade-play.md.
 */
import { createCanvasBackend } from "@app/components/arcade/pixel/canvas-backend";
import { attachWindowTools, bindCanvasInput, mountToolbar } from "./harness";
import { buildCatalogue, ViewerRenderer, ViewerSim } from "./viewer-scene";

const q = new URLSearchParams(location.search);
const opts = { w: q.get("w") ?? "320", h: q.get("h") ?? "320", k: q.get("k") ?? "2", touch: false, duo: false, prof: false };
let W = +opts.w, H = +opts.h, K = +opts.k;
const canvas = document.getElementById("c") as HTMLCanvasElement;
canvas.width = W;
canvas.height = H;
canvas.style.width = `${W * K}px`;
canvas.style.height = `${H * K}px`;
const catalogue = buildCatalogue();
const sim = new ViewerSim(W, H, catalogue.length);
const bossParam = q.get("boss");
if (bossParam !== null) {
  const bosses = catalogue.filter((entry) => entry.group === "CAVE BOSS");
  const index = catalogue.indexOf(bosses[Number(bossParam)]);
  if (index >= 0) sim.index = index;
}
const ren = new ViewerRenderer(createCanvasBackend(canvas, { gpu3D: false }), sim, catalogue, W, H);

const applyCanvasCss = (): void => {
  canvas.style.width = `${W * K}px`;
  canvas.style.height = `${H * K}px`;
};

const home = document.getElementById("home") as HTMLAnchorElement;
const optsEl = document.getElementById("opts")!;
const ms = document.getElementById("ms")!;
const syncStatus = (): void => {
  ms.textContent = `models ${W}x${H} · ${catalogue.length} entries`;
};
mountToolbar(
  optsEl,
  opts,
  () => {
    W = +opts.w;
    H = +opts.h;
    K = +opts.k;
    applyCanvasCss();
    sim.W = W;
    sim.H = H;
    ren.resize(W, H);
    syncStatus();
  },
  () => {},
);
home.hidden = false;

attachWindowTools(() => sim, () => ren);
const win = window as unknown as { models: () => string[] };
win.models = () => catalogue.map((e) => `${e.group} · ${e.name}`);

canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  sim.zoomBy(e.deltaY > 0 ? 1.12 : 1 / 1.12);
}, { passive: false });

bindCanvasInput(canvas, {
  getSize: () => ({ W, H }),
  isTouch: () => false,
  down: (x, y) => sim.down(x, y),
  move: (x, y, dx, dy) => sim.move(x, y, dx, dy),
  up: () => sim.up(),
  cancel: () => sim.cancel(),
  setKey: (code, down) => sim.setKey(code, down),
});

syncStatus();
const tick = (): void => {
  if (!(win as unknown as { paused?: boolean }).paused) sim.step();
  ren.draw();
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
