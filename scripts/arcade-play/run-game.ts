/**
 * Arcade play harness: runs one shared arcade game (sim + renderer) in a
 * browser canvas, with no Electron or Expo around it. See docs/arcade-play.md.
 *
 * URL: ?g=<game>&w=<width>&h=<height>&k=<zoom>[&duo=1][&touch=1][&prof=1] (no `g`: the live ArcadeMenu)
 * Console: window.sim, window.ren, window.paused, window.measure(n), window.calls(), window.landAt(i) (Wayfinder)
 */
import { createCanvasBackend } from "@app/components/arcade/pixel/canvas-backend";
import { playEvents } from "@app/components/arcade/sound";
import { Profiler } from "@cairn/shared/arcade/pixel/prof";
import { arcadeFx, setArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { findGame } from "./games";
import { attachWindowTools, bindCanvasInput, hudFor, mountToolbar } from "./harness";

const q = new URLSearchParams(location.search);
const name = q.get("g") ?? "";
// `&fps=30` previews the in-game 30 fps stopgap (sim stays 60 Hz).
if (q.get("fps") === "30") setArcadeFx({ lowFps: true });
const opts = {
  w: q.get("w") ?? "233",
  h: q.get("h") ?? "320",
  k: q.get("k") ?? "2",
  touch: q.get("touch") === "1",
  duo: q.get("duo") === "1",
  prof: q.get("prof") === "1",
};
const params = (): URLSearchParams => {
  const p = new URLSearchParams({ g: name, w: opts.w, h: opts.h, k: opts.k });
  if (opts.touch) p.set("touch", "1");
  if (opts.duo) p.set("duo", "1");
  if (opts.prof) p.set("prof", "1");
  return p;
};
let W = +opts.w, H = +opts.h, K = +opts.k;
const hud = hudFor(opts.duo);
const canvas = document.getElementById("c") as HTMLCanvasElement;
canvas.width = W;
canvas.height = H;
canvas.style.width = W * K + "px";
canvas.style.height = H * K + "px";
const game = findGame(name);
const touch = opts.touch;
const sim = new game.Sim({ width: W, height: H, hud, inputMode: touch ? "touch" : "pointer", ...game.data() });
const ren = new game.Ren(createCanvasBackend(canvas, { gpu3D: q.get("cpu") !== "1" }), sim);
// Engine profiler (toolbar toggle, persists `prof=1` in the URL): per-frame
// tri/light census + span table in the status line. Renderers read `fb.prof`,
// so only games with spans show a breakdown — every game gets tri/lit counts.
// Detaching sets `fb.prof` back to null, so the hooks cost nothing when off.
const prof = new Profiler();
const setProf = (on: boolean): void => {
  opts.prof = on;
  prof.enabled = on;
  const fb = (ren as any).fb;
  if (fb) fb.prof = on ? prof : null;
  if (on) prof.sample(); // move the baseline so the first readout isn't diluted
  history.replaceState(null, "", `?${params()}`);
  syncHomeLink();
};

const home = document.getElementById("home") as HTMLAnchorElement;
const optsEl = document.getElementById("opts")!;
const syncHomeLink = () => {
  const back = params();
  back.delete("g");
  home.href = back.toString() ? `./?${back}` : "./";
};
syncHomeLink();
home.hidden = false;

const applyCanvasCss = () => {
  canvas.style.width = W * K + "px";
  canvas.style.height = H * K + "px";
};

// Size/zoom/Duo cut-out apply live (resize keeps the run); touch input is a
// constructor arg, so it reloads with the new params instead.
mountToolbar(
  optsEl,
  opts,
  () => {
    W = +opts.w;
    H = +opts.h;
    K = +opts.k;
    history.replaceState(null, "", `?${params()}`);
    applyCanvasCss();
    ren.resize(W, H, hudFor(opts.duo));
    syncHomeLink();
  },
  () => {
    location.search = `?${params()}`;
  },
  () => setProf(opts.prof),
);
setProf(opts.prof);

attachWindowTools(() => sim, () => ren);
const win = window as any;
win.prof = () => prof.sample();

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

let last = performance.now(), acc = 0, drawT = 0, drawn = 0, frames = 0, frameNo = 0;
const tick = (now: number) => {
  acc += Math.min(100, now - last);
  last = now;
  if (win.paused) acc = 0;
  while (acc >= 1000 / 60) {
    sim.step();
    playEvents(sim.events);
    acc -= 1000 / 60;
  }
  frameNo++;
  const halfRate = arcadeFx().lowFps && (frameNo & 1) === 1;
  const t = performance.now();
  if (!halfRate) {
    ren.draw();
    drawn++;
  }
  drawT += performance.now() - t;
  if (opts.prof) prof.frame();
  if (++frames % 30 === 0) {
    let extra = "";
    if (opts.prof) {
      prof.sample();
      extra = ` · ${prof.text()}`;
    }
    ms.textContent = `${name} ${W}x${H} draw ${(drawT / Math.max(1, drawn)).toFixed(1)}ms state=${sim.state}${extra}`;
    drawT = 0;
    drawn = 0;
  }
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
