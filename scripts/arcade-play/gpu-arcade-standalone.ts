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
import { reflectedWeapon } from "@cairn/shared/arcade/pixel/acoustics";
import type { AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import type { ArcadeData } from "@cairn/shared/arcade/pixel/arcade-data";
import { arcadeFx, setArcadeFx, type ArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { ProfilerHud, HUD_W, hudContentH, hudScaleFor } from "@cairn/shared/arcade/pixel/profiler-hud";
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
  paused?: boolean;
  fx: ArcadeFx;
  data: ArcadeData;
}

export type NativeToWebMsg =
  | { type: "resize"; width: number; height: number; viewW: number; viewH: number; k: number; hud: PixelHud }
  | { type: "pause"; paused: boolean }
  | { type: "wake"; probe: number }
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
    const x = a[k], y = b[k];
    if (typeof x === "string" || typeof y === "string") {
      if (x !== y) return true;
    } else if (Math.abs((x ?? 0) - (y ?? 0)) > 0.03) return true;
  }
  return false;
}

function start(boot: ArcadeBootPayload): void {
  document.documentElement.style.cssText = `margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:${INK};`;
  document.body.style.cssText = `margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:${INK};touch-action:none;-webkit-user-select:none;user-select:none;`;

  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;top:0;image-rendering:pixelated;touch-action:none;";
  document.body.appendChild(canvas);

  // Floating profiler overlay: FPS badge + panel in one touch-draggable
  // strip (drag anywhere to move it; resize snaps it back to top-left).
  const overlay = document.createElement("div");
  overlay.style.cssText =
    "position:absolute;display:none;flex-direction:column;align-items:flex-start;gap:6px;touch-action:none;";
  overlay.title = "Drag to move";
  document.body.appendChild(overlay);

  const fpsBadge = document.createElement("div");
  fpsBadge.style.cssText =
    "display:none;pointer-events:none;flex:none;padding:3px 7px;border-radius:6px;background:rgba(10,15,30,0.72);color:#eef3fc;font:600 11px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace;";
  overlay.appendChild(fpsBadge);

  // Profiler panel canvas: sized to content, painted per frame while profHud is on.
  const hudCanvas = document.createElement("canvas");
  hudCanvas.style.cssText = "display:block;image-rendering:pixelated;pointer-events:none;";
  overlay.appendChild(hudCanvas);
  const hudFrame = new ProfilerHud();
  {
    // Touch-drag the overlay; the badge is pointer-transparent so every
    // touch on the strip starts a drag (nothing inside is tappable).
    let drag: { id: number; px: number; py: number; lx: number; ty: number } | null = null;
    overlay.addEventListener("touchstart", (e) => {
      if (drag || e.changedTouches.length === 0) return;
      const t = e.changedTouches[0];
      const r = overlay.getBoundingClientRect();
      drag = { id: t.identifier, px: t.clientX, py: t.clientY, lx: r.left, ty: r.top };
      e.preventDefault();
    }, { passive: false });
    overlay.addEventListener("touchmove", (e) => {
      if (!drag) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        const t = e.changedTouches[i];
        if (t.identifier !== drag.id) continue;
        overlay.style.left = `${Math.max(0, drag.lx + t.clientX - drag.px)}px`;
        overlay.style.top = `${Math.max(0, drag.ty + t.clientY - drag.py)}px`;
        e.preventDefault();
        break;
      }
    }, { passive: false });
    const endTouch = (e: TouchEvent) => {
      if (!drag) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === drag.id) {
          drag = null;
          break;
        }
      }
    };
    overlay.addEventListener("touchend", endTouch, { passive: true });
    overlay.addEventListener("touchcancel", endTouch, { passive: true });
  }

  let gw = boot.width;
  let gh = boot.height;
  let k = boot.k;
  let viewW = boot.viewW;
  let left = (viewW - gw * k) / 2;

  const layoutCanvas = () => {
    if (canvas.width !== gw) canvas.width = gw;
    if (canvas.height !== gh) canvas.height = gh;
    canvas.style.left = `${left}px`;
    canvas.style.width = `${gw * k}px`;
    canvas.style.height = `${gh * k}px`;
    // Dock the overlay top-left of the game; reset any drag offset on layout.
    overlay.style.left = `${left}px`;
    overlay.style.top = "8px";
    const hasMem = typeof (performance as unknown as { memory?: unknown }).memory !== "undefined";
    const s = hudScaleFor(viewW);
    const w = HUD_W * s, h = hudContentH(hasMem) * s;
    if (hudCanvas.width !== w || hudCanvas.height !== h) {
      hudCanvas.width = w;
      hudCanvas.height = h;
    }
  };
  layoutCanvas();

  setArcadeFx(boot.fx);
  const { sim, renderer } = createGame(boot.id, canvas, boot);
  sim.calm = boot.calm;

  let paused = boot.paused ?? false;
  let probe: number | undefined;
  let contextLost = false;
  canvas.addEventListener("contextlost", () => { contextLost = true; });
  canvas.addEventListener("contextrestored", () => {
    contextLost = false;
    const ctx = canvas.getContext("2d");
    if (ctx) ctx.imageSmoothingEnabled = false;
    dirtyResize = true;
  });
  let dirtyResize = true;
  let savedBest = boot.best;
  let ended = false;
  let lastAmb: AmbienceLevels | undefined;
  let lastAmbAt = 0;

  // Touch input: steering drag, optional held button, and Little Fire's instant action.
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

  document.addEventListener("visibilitychange", () => {
    acc = 0;
    last = performance.now();
    if (document.hidden) cancelInput();
    else dirtyResize = true;
  });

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
            sim.down(x, y, false);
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
          sim.up(false);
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
        for (const t of Array.from(e.changedTouches)) {
          const [x, y] = toGame(t);
          if (sim instanceof LittleFireSim && sim.pressActionButton(x, y)) continue;
          if (dragId !== null) continue;
          dragId = t.identifier;
          lastX = x;
          lastY = y;
          sim.down(x, y);
          if (!(sim instanceof LittleFireSim)) break;
        }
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
    window.addEventListener("touchcancel", (e) => {
      if (Array.from(e.changedTouches).some(t => t.identifier === dragId)) cancelInput();
    }, { passive: true });
  }

  window.__arcadeCmd = (msg: NativeToWebMsg) => {
    if (msg.type === "resize") {
      gw = msg.width;
      gh = msg.height;
      k = msg.k;
      viewW = msg.viewW;
      left = (viewW - gw * k) / 2;
      layoutCanvas();
      renderer.resize(gw, gh, msg.hud);
      dirtyResize = true;
    } else if (msg.type === "pause") {
      paused = msg.paused;
      acc = 0;
      last = performance.now();
      if (paused) {
        cancelInput();
        lastAmb = undefined;
      }
    } else if (msg.type === "wake") {
      probe = msg.probe;
      dirtyResize = true;
    } else if (msg.type === "calm") {
      sim.calm = msg.calm;
    } else if (msg.type === "fx") {
      setArcadeFx(msg.fx);
      dirtyResize = true;
    }
  };

  let last = performance.now();
  let acc = 0;
  let fpsFrames = 0;
  let fpsSince = last;
  let drawMsSum = 0;

  const tick = (now: number) => {
    acc += Math.max(0, Math.min(100, now - last));
    last = now;
    if (paused || contextLost || document.hidden) acc = 0;

    let steps = 0;
    while (acc >= STEP_MS && steps < 3) {
      sim.step();
      acc -= STEP_MS;
      steps++;
    }
    if (steps === 3) acc = 0;

    if (sim.events.length) {
      const isShot = sim instanceof LittleFireSim && sim.events.some(reflectedWeapon);
      const reflection = isShot ? sim.weaponReflection : undefined;
      if (isShot && arcadeFx().debug3d === "acoustics") {
        post({ type: "acoustics", space: sim.cave ? "cave" : "overworld", tick: sim.t, reflection: reflection ?? null });
      }
      post({ type: "events", list: sim.events.slice(), reflection: arcadeFx().acoustics ? reflection : undefined });
      sim.events.length = 0;
    }

    if (sim instanceof LittleFireSim && sim.soundCues.length) {
      if (!paused && !document.hidden) post({ type: "soundCues", list: sim.soundCues });
      sim.soundCues.length = 0;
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

    if (!contextLost && !document.hidden && (!paused || dirtyResize)) {
      const t0 = performance.now();
      renderer.draw(paused ? 0 : acc / STEP_MS);
      if (sim instanceof LittleFireSim && sim.impactEcho) {
        const echo = sim.impactEcho;
        sim.impactEcho = undefined;
        const fx = arcadeFx();
        if (!paused) post({ type: "impactEcho", echo, audible: fx.acoustics, debug: fx.debug3d === "acoustics" });
      }
      const dt = performance.now() - t0;
      drawMsSum += dt;
      fpsFrames++;
      dirtyResize = false;
      if (probe !== undefined) {
        post({ type: "frame", probe });
        probe = undefined;
      }
      const wantOverlay = arcadeFx().profHud || arcadeFx().showFps;
      overlay.style.display = wantOverlay ? "flex" : "none";
      if (arcadeFx().profHud) {
        hudCanvas.style.display = "block";
        hudFrame.frame(dt);
        const octx = hudCanvas.getContext("2d");
        if (octx) {
          octx.clearRect(0, 0, hudCanvas.width, hudCanvas.height);
          hudFrame.draw(octx, 0, 0, hudScaleFor(viewW), gpuRenderStats());
        }
      } else {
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

    if (now - lastAmbAt > 180) {
      lastAmbAt = now;
      const nextAmb = paused || ended || document.hidden || contextLost ? undefined : sim.ambience;
      if (ambienceChanged(nextAmb, lastAmb)) {
        lastAmb = nextAmb ? { ...nextAmb } : undefined;
        post({ type: "ambience", ambience: lastAmb });
      }
    }

    requestAnimationFrame(tick);
  };

  post({ type: "ready" });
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
