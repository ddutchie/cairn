/**
 * Arcade play harness: runs one shared arcade game (sim + renderer) in a
 * browser canvas, with no Electron or Expo around it. See docs/arcade-play.md.
 *
 * URL: ?g=<game>&w=<width>&h=<height>&k=<zoom>[&duo=1][&touch=1][&prof=1] (no `g`: the live ArcadeMenu)
 * Console: window.sim, window.ren, window.paused, window.measure(n), window.calls(), window.landAt(i) (Wayfinder)
 */
import { createCanvasBackend, gpuNote, gpuPath, gpuRenderStats } from "@app/components/arcade/pixel/canvas-backend";
import { ProfilerHud, HUD_W, hudContentH, hudScaleFor } from "@cairn/shared/arcade/pixel/profiler-hud";
import { playEvents } from "@app/components/arcade/sound";
import { DEBUG3D_VIEWS, arcadeFx, setArcadeFx, type Debug3dView } from "@cairn/shared/arcade/pixel/fx-settings";
import { Profiler } from "@cairn/shared/arcade/pixel/prof";
import { findGame } from "./games";
import { attachWindowTools, bindCanvasInput, hudFor, mountToolbar } from "./harness";

const q = new URLSearchParams(location.search);
const name = q.get("g") ?? "";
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
// Permanent URL hook for the GPU pass-isolation debug views (see
// ArcadeFxPopover "3D debug pass"): ?g=little-fire&debug3d=depth
const dbg = q.get("debug3d");
if (dbg && (DEBUG3D_VIEWS as readonly string[]).includes(dbg)) setArcadeFx({ debug3d: dbg as Debug3dView });
if (q.get("hud") === "1") setArcadeFx({ profHud: true });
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
win.fx = () => ({ ...arcadeFx() });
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

let last = performance.now(), acc = 0, drawT = 0, drawn = 0, frames = 0;
let fpsFrames = 0, fpsSince = last, fpsText = "";
const profHud = new ProfilerHud();
// Game view wrapper: positioned anchor for the floating profiler overlay, so
// the game canvas itself is never touched by overlay layout.
const gameView = document.createElement("div");
gameView.style.cssText = "position:relative;display:inline-block;vertical-align:top;";
canvas.before(gameView);
gameView.appendChild(canvas);
// Floating profiler overlay: FPS pill + panel in one draggable strip.
// Grab anywhere but the pill to move it; double-click resets to top-left.
const overlay = document.createElement("div");
overlay.style.cssText = "position:absolute;left:8px;top:8px;display:none;align-items:flex-start;gap:8px;touch-action:none;cursor:grab;";
overlay.title = "Drag to move · double-click to reset";
gameView.appendChild(overlay);
// Harness FPS pill (mirrors PixelScreen): the showFps switch needs a visible
// target here too, since the profiler HUD is opt-in via a separate toggle.
const pill = document.createElement("button");
pill.type = "button";
pill.title = "Cycle 3D debug pass";
pill.style.cssText = "display:none;font:10px monospace;padding:2px 8px;border-radius:6px;border:1px solid #2a3348;background:rgba(8,10,16,0.85);color:#e6edf3;cursor:pointer;";
pill.onclick = () => {
  const i = DEBUG3D_VIEWS.indexOf(arcadeFx().debug3d);
  setArcadeFx({ debug3d: DEBUG3D_VIEWS[(i + 1) % DEBUG3D_VIEWS.length] });
};
overlay.append(pill);
// Profiler panel canvas: sized to content, painted per frame while profHud is on.
const hudCanvas = document.createElement("canvas");
hudCanvas.style.cssText = "display:block;image-rendering:pixelated;pointer-events:none;";
overlay.append(hudCanvas);
{
  // Drag the overlay without stealing pill clicks (presses starting on the
  // pill skip capture entirely, so click still fires).
  let drag: { px: number; py: number; lx: number; ty: number } | null = null;
  overlay.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    overlay.setPointerCapture(e.pointerId);
    const r = overlay.getBoundingClientRect();
    const parent = (overlay.parentElement as HTMLElement).getBoundingClientRect();
    drag = { px: e.clientX, py: e.clientY, lx: r.left - parent.left, ty: r.top - parent.top };
    e.preventDefault();
  });
  overlay.addEventListener("pointermove", (e) => {
    if (!drag || !overlay.hasPointerCapture(e.pointerId)) return;
    overlay.style.left = `${Math.max(0, drag.lx + e.clientX - drag.px)}px`;
    overlay.style.top = `${Math.max(0, drag.ty + e.clientY - drag.py)}px`;
  });
  overlay.addEventListener("pointerup", () => {
    drag = null;
  });
  overlay.addEventListener("dblclick", () => {
    overlay.style.left = "8px";
    overlay.style.top = "8px";
  });
}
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
  ren.draw(win.paused ? 0 : acc / (1000 / 60));
  const dt = performance.now() - t;
  drawn++;
  drawT += dt;
  if (opts.prof) prof.frame();
  // Floating overlay paints every presented frame (unlike the 2Hz status
  // line below) so the frame graph stays live.
  const wantOverlay = arcadeFx().profHud || arcadeFx().showFps;
  overlay.style.display = wantOverlay ? "flex" : "none";
  if (arcadeFx().profHud) {
    profHud.frame(dt);
    hudCanvas.style.display = "block";
    const hasMem = typeof (performance as unknown as { memory?: unknown }).memory !== "undefined";
    const s = hudScaleFor(canvas.getBoundingClientRect().width);
    const w = HUD_W * s, h = hudContentH(hasMem) * s;
    if (hudCanvas.width !== w || hudCanvas.height !== h) {
      hudCanvas.width = w;
      hudCanvas.height = h;
    }
    const octx = hudCanvas.getContext("2d")!;
    octx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
    profHud.draw(octx, 0, 0, s, gpuRenderStats());
  } else {
    hudCanvas.style.display = "none";
  }
  if (++frames % 30 === 0) {
    let extra = "";
    if (opts.prof) {
      prof.sample();
      extra = ` · ${prof.text()}`;
    }
    const fpsElapsed = now - fpsSince;
    if (fpsElapsed >= 500) {
      const fps = Math.round((fpsFrames * 1000) / Math.max(1, fpsElapsed));
      const avgMs = drawT / Math.max(1, drawn);
      const dbg = arcadeFx().debug3d;
      fpsText = dbg === "off" ? `${fps} fps · ${avgMs.toFixed(1)} ms` : `${fps} fps · ${avgMs.toFixed(1)} ms · ${dbg}`;
      fpsFrames = 0;
      fpsSince = now;
    }
    const path = gpuPath();
    ms.textContent = `${name} ${W}x${H} draw ${(drawT / Math.max(1, drawn)).toFixed(1)}ms ${path === "gpu" ? "gpu" : `cpu (${gpuNote()})`} state=${sim.state}${extra}`;
    const showPill = arcadeFx().showFps;
    pill.style.display = showPill ? "block" : "none";
    if (showPill) pill.textContent = fpsText;
    drawT = 0;
    drawn = 0;
  }
  fpsFrames++;
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
