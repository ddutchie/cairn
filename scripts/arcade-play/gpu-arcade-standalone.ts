/**
 * Self-contained WebView runtime for the 5 3D Cairn Arcade games on mobile
 * (`little-fire`, `powder-run`, `tideglass`, `astro-miner`, `wayfinder`).
 *
 * Runs inside WKWebView (Nitro JIT + Metal-backed WebGL2 via PortRenderer +
 * Canvas2D HUD/overlay) with touch input handled directly in the WebView and
 * only low-frequency lifecycle/audio/haptic/score messages crossing to native.
 *
 * Bundled into `mobile/src/webview-assets/gpu-arcade-assets.ts` by
 * `mobile/scripts/gen-gpu-arcade.js`.
 */

import { createCanvasBackend, gpuRenderStats } from "@app/components/arcade/pixel/canvas-backend";
import { AstroMinerRenderer } from "@cairn/shared/arcade/astro-miner/render";
import { AstroMinerSim } from "@cairn/shared/arcade/astro-miner/sim";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";
import type { AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import type { ArcadeData } from "@cairn/shared/arcade/pixel/arcade-data";
import { arcadeFx, setArcadeFx, type ArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { ProfilerHud, hudScaleFor } from "@cairn/shared/arcade/pixel/profiler-hud";
import type { PixelHud } from "@cairn/shared/arcade/pixel/hud";
import { INK } from "@cairn/shared/arcade/pixel/painter";
import { isRunOver } from "@cairn/shared/arcade/pixel/results";
import { PowderRunRenderer } from "@cairn/shared/arcade/powder-run/render";
import { PowderRunSim } from "@cairn/shared/arcade/powder-run/sim";
import type { RegistryRenderer, RegistrySim } from "@cairn/shared/arcade/registry";
import { TideglassRenderer } from "@cairn/shared/arcade/tideglass/render";
import { TideglassSim } from "@cairn/shared/arcade/tideglass/sim";
import { WayfinderRenderer } from "@cairn/shared/arcade/wayfinder/render";
import { WayfinderSim } from "@cairn/shared/arcade/wayfinder/sim";

export type Gpu3DGameId = "little-fire" | "powder-run" | "tideglass" | "astro-miner" | "wayfinder";

export interface ArcadeBootPayload {
  id: Gpu3DGameId;
  width: number;
  height: number;
  viewW: number;
  viewH: number;
  k: number;
  hud: PixelHud;
  best: number;
  calm: boolean;
  fx: ArcadeFx;
  data: ArcadeData;
}

export type NativeToWebMsg =
  | { type: "resize"; width: number; height: number; viewW: number; viewH: number; k: number; hud: PixelHud }
  | { type: "pause"; paused: boolean }
  | { type: "calm"; calm: boolean }
  | { type: "fx"; fx: Partial<ArcadeFx> };

declare global {
  interface Window {
    __arcadeBoot?: ArcadeBootPayload;
    __arcadeCmd?: (msg: NativeToWebMsg) => void;
    ReactNativeWebView?: { postMessage(data: string): void };
  }
}

const STEP_MS = 1000 / 60;

function post(msg: unknown): void {
  window.ReactNativeWebView?.postMessage(JSON.stringify(msg));
}

function createGame(
  id: Gpu3DGameId,
  canvas: HTMLCanvasElement,
  boot: ArcadeBootPayload,
): { sim: RegistrySim; renderer: RegistryRenderer<void> } {
  const backend = createCanvasBackend(canvas, { gpu3D: true });
  const spec = {
    width: boot.width,
    height: boot.height,
    hud: boot.hud,
    inputMode: "touch" as const,
    best: boot.best,
    projects: boot.data.projects,
  };
  switch (id) {
    case "little-fire": {
      const sim = new LittleFireSim(spec);
      return { sim, renderer: new LittleFireRenderer(backend, sim) };
    }
    case "powder-run": {
      const sim = new PowderRunSim(spec);
      return { sim, renderer: new PowderRunRenderer(backend, sim) };
    }
    case "tideglass": {
      const sim = new TideglassSim(spec);
      return { sim, renderer: new TideglassRenderer(backend, sim) };
    }
    case "astro-miner": {
      const sim = new AstroMinerSim(spec);
      return { sim, renderer: new AstroMinerRenderer(backend, sim) };
    }
    case "wayfinder": {
      const sim = new WayfinderSim(spec);
      return { sim, renderer: new WayfinderRenderer(backend, sim) };
    }
  }
}

function ambienceChanged(a: AmbienceLevels | undefined, b: AmbienceLevels | undefined): boolean {
  if (a === b) return false;
  if (!a || !b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof AmbienceLevels>;
  for (const k of keys) {
    if (Math.abs((a[k] ?? 0) - (b[k] ?? 0)) > 0.03) return true;
  }
  return false;
}

function start(boot: ArcadeBootPayload): void {
  document.documentElement.style.cssText = `margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:${INK};`;
  document.body.style.cssText = `margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:${INK};touch-action:none;-webkit-user-select:none;user-select:none;`;

  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;top:0;image-rendering:pixelated;touch-action:none;";
  document.body.appendChild(canvas);

  const fpsBadge = document.createElement("div");
  fpsBadge.style.cssText =
    "position:fixed;left:8px;top:8px;z-index:10;pointer-events:none;padding:3px 7px;border-radius:6px;background:rgba(10,15,30,0.72);color:#eef3fc;font:600 11px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;display:none;";
  document.body.appendChild(fpsBadge);

  // Profiler overlay: own canvas above the game (pointer-transparent), at
  // display resolution with integer-scaled glyphs.
  const hudCanvas = document.createElement("canvas");
  hudCanvas.style.cssText = "position:absolute;top:0;image-rendering:pixelated;pointer-events:none;display:none;";
  document.body.appendChild(hudCanvas);
  const hudFrame = new ProfilerHud();

  let gw = boot.width;
  let gh = boot.height;
  let k = boot.k;
  let left = (boot.viewW - gw * k) / 2;

  const layoutCanvas = (hud = boot.hud) => {
    canvas.width = gw;
    canvas.height = gh;
    canvas.style.left = `${left}px`;
    canvas.style.width = `${gw * k}px`;
    canvas.style.height = `${gh * k}px`;
    hudCanvas.width = Math.max(1, Math.round(gw * k));
    hudCanvas.height = Math.max(1, Math.round(gh * k));
    hudCanvas.style.left = `${left}px`;
    hudCanvas.style.width = `${gw * k}px`;
    hudCanvas.style.height = `${gh * k}px`;
    fpsBadge.style.left = `${Math.max(8, Math.round(left + hud.leftTop * k))}px`;
    fpsBadge.style.top = `${Math.max(8, Math.round(hud.top * k))}px`;
  };
  layoutCanvas(boot.hud);

  setArcadeFx(boot.fx);
  const { sim, renderer } = createGame(boot.id, canvas, boot);
  sim.calm = boot.calm;

  let paused = false;
  let dirtyResize = true;
  let savedBest = boot.best;
  let ended = false;
  let lastAmb: AmbienceLevels | undefined;
  let lastAmbAt = 0;

  // Touch input — mirrors mobile ArcadeGame.tsx (single-finger drag OR dual-finger button+steer).
  const pressButton = sim.pressButton?.bind(sim);
  const releaseHop = sim.releaseHop?.bind(sim);
  let steerId: number | null = null;
  let buttonId: number | null = null;
  let dragId: number | null = null;
  let lastX = 0;
  let lastY = 0;

  const toGame = (t: Touch): [number, number] => [(t.clientX - left) / k, t.clientY / k];

  const cancelInput = () => {
    steerId = null;
    buttonId = null;
    dragId = null;
    sim.cancel();
  };

  if (pressButton && releaseHop) {
    window.addEventListener(
      "touchstart",
      (e) => {
        if (paused) return;
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          const [x, y] = toGame(t);
          if (buttonId === null && pressButton(x, y)) buttonId = t.identifier;
          else if (steerId === null) {
            steerId = t.identifier;
            sim.down(x, y);
          }
        }
      },
      { passive: false },
    );
    window.addEventListener(
      "touchmove",
      (e) => {
        if (paused) return;
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === steerId) {
            const [x, y] = toGame(t);
            sim.move(x, y);
          }
        }
      },
      { passive: false },
    );
    const endMulti = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier === buttonId) {
          buttonId = null;
          releaseHop();
        } else if (t.identifier === steerId) {
          steerId = null;
          sim.up();
        }
      }
    };
    window.addEventListener("touchend", endMulti, { passive: true });
    window.addEventListener("touchcancel", cancelInput, { passive: true });
  } else {
    window.addEventListener(
      "touchstart",
      (e) => {
        if (paused) return;
        e.preventDefault();
        if (dragId !== null) return;
        const t = e.changedTouches[0];
        if (!t) return;
        dragId = t.identifier;
        const [x, y] = toGame(t);
        lastX = x;
        lastY = y;
        sim.down(x, y);
      },
      { passive: false },
    );
    window.addEventListener(
      "touchmove",
      (e) => {
        if (paused || dragId === null) return;
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === dragId) {
            const [x, y] = toGame(t);
            sim.move(x, y, x - lastX, y - lastY);
            lastX = x;
            lastY = y;
            break;
          }
        }
      },
      { passive: false },
    );
    window.addEventListener(
      "touchend",
      (e) => {
        for (let i = 0; i < e.changedTouches.length; i++) {
          if (e.changedTouches[i].identifier === dragId) {
            dragId = null;
            sim.up();
            break;
          }
        }
      },
      { passive: true },
    );
    window.addEventListener("touchcancel", cancelInput, { passive: true });
  }

  window.__arcadeCmd = (msg: NativeToWebMsg) => {
    if (msg.type === "resize") {
      gw = msg.width;
      gh = msg.height;
      k = msg.k;
      left = (msg.viewW - gw * k) / 2;
      layoutCanvas(msg.hud);
      renderer.resize(gw, gh, msg.hud);
      dirtyResize = true;
    } else if (msg.type === "pause") {
      paused = msg.paused;
      if (paused) cancelInput();
    } else if (msg.type === "calm") {
      sim.calm = msg.calm;
    } else if (msg.type === "fx") {
      setArcadeFx(msg.fx);
    }
  };

  let last = performance.now();
  let acc = 0;
  let fpsFrames = 0;
  let fpsSince = last;
  let drawMsSum = 0;

  const tick = (now: number) => {
    acc += Math.min(100, now - last);
    last = now;
    if (paused) acc = 0;

    let steps = 0;
    while (acc >= STEP_MS && steps < 3) {
      sim.step();
      acc -= STEP_MS;
      steps++;
    }
    if (steps === 3) acc = 0;

    if (sim.events.length) {
      post({ type: "events", list: sim.events.slice() });
      sim.events.length = 0;
    }

    const over = isRunOver(sim);
    if (over !== ended) {
      ended = over;
      post({ type: "over", over, cleared: over && sim.cleared ? [...sim.cleared] : [] });
    }

    if (sim.best > savedBest) {
      savedBest = sim.best;
      post({ type: "best", best: savedBest });
    }

    if (!paused || dirtyResize) {
      const t0 = performance.now();
      renderer.draw(paused ? 0 : acc / STEP_MS);
      const dt = performance.now() - t0;
      drawMsSum += dt;
      fpsFrames++;
      dirtyResize = false;
      if (arcadeFx().profHud) {
        hudFrame.frame(dt);
        const octx = hudCanvas.getContext("2d");
        if (octx) {
          octx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
          hudFrame.draw(octx, 6, 6, hudScaleFor(gw * k), gpuRenderStats());
        }
        if (hudCanvas.style.display !== "block") hudCanvas.style.display = "block";
      } else if (hudCanvas.style.display !== "none") {
        hudCanvas.style.display = "none";
      }
    }

    const showFps = arcadeFx().showFps;
    if (!showFps) {
      if (fpsBadge.style.display !== "none") fpsBadge.style.display = "none";
    } else {
      if (fpsBadge.style.display === "none") fpsBadge.style.display = "block";
      const elapsed = now - fpsSince;
      if (elapsed >= 500) {
        const fps = Math.round((fpsFrames * 1000) / elapsed);
        const avgMs = drawMsSum / Math.max(1, fpsFrames);
        const fb = (renderer as { fb?: { record?: unknown[] }; island3D?: { fb?: { record?: unknown[] } } }).fb
          ?? (renderer as { island3D?: { fb?: { record?: unknown[] } } }).island3D?.fb;
        const tris = fb?.record?.length;
        const triStr = typeof tris === "number" ? ` · ${tris} tris` : "";
        fpsBadge.textContent = `${fps} fps · ${avgMs.toFixed(1)} ms${triStr}`;
        fpsFrames = 0;
        drawMsSum = 0;
        fpsSince = now;
      }
    }

    const nextAmb = paused || ended ? undefined : sim.ambience;
    if (now - lastAmbAt > 180 && ambienceChanged(nextAmb, lastAmb)) {
      lastAmb = nextAmb ? { ...nextAmb } : undefined;
      lastAmbAt = now;
      post({ type: "ambience", ambience: lastAmb });
    }

    requestAnimationFrame(tick);
  };

  requestAnimationFrame(tick);
}

if (window.__arcadeBoot) {
  start(window.__arcadeBoot);
} else {
  // Fallback if injectedJavaScriptBeforeContentLoaded runs slightly late.
  const poll = setInterval(() => {
    if (window.__arcadeBoot) {
      clearInterval(poll);
      start(window.__arcadeBoot);
    }
  }, 16);
}
