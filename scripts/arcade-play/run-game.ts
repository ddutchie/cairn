/**
 * Arcade play harness: runs one shared arcade game (sim + renderer) in a
 * browser canvas, with no Electron or Expo around it. See docs/arcade-play.md.
 *
 * URL: ?g=<game>&w=<width>&h=<height>&k=<zoom>[&duo=1][&touch=1][&prof=1] (no `g`: the live ArcadeMenu)
 * Console: window.sim, window.ren, window.paused, window.measure(n), window.calls(), window.landAt(i) (Wayfinder),
 * window.clearSave() (forget a saved Little Fire run), window.passAudit() (GPU pass cost and contribution)
 */
import { createCanvasBackend, gpuNote, gpuPath, gpuRenderStats, setGpuAudit } from "@app/components/arcade/pixel/canvas-backend";
import { runGpuBench } from "@app/components/arcade/gpu-bench";
import { mountPerfOverlay } from "@app/components/arcade/perf-overlay";
import { createFrameProbe } from "@cairn/shared/arcade/pixel/hitch";
import { StepClock } from "@cairn/shared/arcade/pixel/step-clock";
import { playEvents, playSound } from "@app/components/arcade/sound";
import { AmbiencePlayer } from "@app/components/arcade/ambience";
import { DEBUG3D_VIEWS, DESKTOP_ARCADE_FX, arcadeFx, setArcadeFx, type Debug3dView } from "@cairn/shared/arcade/pixel/fx-settings";
import { Profiler } from "@cairn/shared/arcade/pixel/prof";
import { findGame, setupNight8 } from "./games";
import { mountPassAudit } from "./pass-audit";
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
  // Keep a ?crisp= override across the reloads these URLs cause.
  if (q.has("crisp")) p.set("crisp", String(arcadeFx().crisp));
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
// Desktop defaults (crisp 4×) for clean captures; ?crisp=0|2|4 overrides.
const crispQ = q.has("crisp") ? Number(q.get("crisp")) : DESKTOP_ARCADE_FX.crisp;
setArcadeFx({ crisp: crispQ === 0 || crispQ === 2 || crispQ === 4 ? crispQ : DESKTOP_ARCADE_FX.crisp, taa: q.has("taa") ? q.get("taa") === "1" : DESKTOP_ARCADE_FX.taa });
const dbg = q.get("debug3d");
if (dbg && (DEBUG3D_VIEWS as readonly string[]).includes(dbg)) setArcadeFx({ debug3d: dbg as Debug3dView });
if (q.get("hud") === "1") setArcadeFx({ perfOverlay: true, perfOpen: true });
const touch = opts.touch;
// Games that keep something between visits (a Little Fire run) keep it in this browser.
const saveKey = `arcadePlay:save:${game.id}`;
const readSave = (): unknown => {
  try {
    return JSON.parse(localStorage.getItem(saveKey) ?? "null");
  } catch {
    return null;
  }
};
const writeSave = (save: unknown): boolean => {
  try {
    if (save === null) localStorage.removeItem(saveKey);
    else localStorage.setItem(saveKey, JSON.stringify(save));
    return true;
  } catch {
    return false;
  }
};
const sim = new game.Sim({ width: W, height: H, hud, inputMode: touch ? "touch" : "pointer", ...game.data(), save: readSave() });
// ?fixture=night8 (little-fire): the native Metal prototype's scene, to compare renderers.
// ?phase=day|night sets the time of day after it.
if (game.id === "little-fire" && q.get("fixture") === "night8") setupNight8(sim, W, H);
if (game.id === "little-fire" && (q.get("phase") === "day" || q.get("phase") === "night")) (sim as any).setPhase(q.get("phase"));
const ren = new game.Ren(createCanvasBackend(canvas, { gpu3D: q.get("cpu") !== "1", hdr: q.get("hdr") === "1" }), sim);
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
/** Forget this game's saved run (reload to see the title without CONTINUE). */
/** Set by clearSave(), so the reload that follows doesn't write the run back. */
let saveCleared = false;
win.clearSave = (): void => {
  saveCleared = true;
  localStorage.removeItem(saveKey);
};
addEventListener("pagehide", () => {
  if (saveCleared) return;
  sim.suspend?.();
  sim.persist?.(writeSave);
});
win.fx = () => ({ ...arcadeFx() });
win.prof = () => prof.sample();
win.gpuStats = gpuRenderStats;
win.setGpuAudit = setGpuAudit;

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

const clock = new StepClock();
let last = performance.now(), drawT = 0, drawn = 0, frames = 0;
// Anchor for the performance overlay, so the canvas is never touched by its layout.
const gameView = document.createElement("div");
gameView.style.cssText = "position:relative;display:inline-block;vertical-align:top;";
canvas.before(gameView);
gameView.appendChild(canvas);
/** True while the benchmark draws: the loop neither steps nor draws. */
let benching = false;
const perf = mountPerfOverlay(gameView, (patch) => setArcadeFx(patch), {
  title: () => `${name} ${W}x${H} (harness)`,
  bench: (progress) => {
    benching = true;
    return runGpuBench({ draw: () => ren.draw(0), progress }).finally(() => {
      benching = false;
      clock.reset();
    });
  },
});
const ambience = game.id === "little-fire" ? new AmbiencePlayer() : null;
window.addEventListener("pagehide", () => ambience?.stop());
const probe = createFrameProbe(sim, ren);
const audit = mountPassAudit(optsEl, canvas);
const tick = (now: number) => {
  const tickStart = performance.now();
  const gap = Math.min(100, now - last);
  last = now;
  if (benching) {
    perf.idle();
    requestAnimationFrame(tick);
    return;
  }
  let steps = 0;
  if (win.paused) clock.reset();
  else steps = clock.advance(gap, Infinity);
  for (let i = 0; i < steps; i++) {
    sim.step();
    probe.stepped();
    const audioStyle = ambience ? arcadeFx().audioStyle : "original";
    playEvents(sim.events, undefined, audioStyle);
    if (ambience && sim.soundCues?.length) {
      for (const cue of sim.soundCues) playSound(cue.event, { gain: cue.gain, pan: cue.pan, muffle: cue.muffle, audioStyle });
      sim.soundCues.length = 0;
    }
  }
  ambience?.update(sim.ambience, win.paused || sim.state === "over");
  sim.persist?.(writeSave);
  const t = performance.now();
  const stepMs = t - tickStart;
  ren.draw(win.paused ? 0 : clock.alpha);
  const dt = performance.now() - t;
  drawn++;
  drawT += dt;
  if (opts.prof) prof.frame();
  audit.frame();
  const stats = gpuRenderStats();
  perf.frame(now, dt, stats, canvas.getBoundingClientRect().width, { step: stepMs, steps, draw: dt, tick: performance.now() - tickStart, late: Math.max(0, tickStart - now), kb: stats.uploadKb, ...probe.read(stats.tris) });
  if (++frames % 30 === 0) {
    let extra = "";
    if (opts.prof) {
      prof.sample();
      extra = ` · ${prof.text()}`;
    }
    const path = gpuPath();
    ms.textContent = `${name} ${W}x${H} draw ${(drawT / Math.max(1, drawn)).toFixed(1)}ms ${path === "gpu" ? "gpu" : `cpu (${gpuNote()})`} state=${sim.state}${extra}`;
    drawT = 0;
    drawn = 0;
  }
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
