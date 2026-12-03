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

import { createCanvasBackend, gpuRenderStats, type NativeHdrFrameSink } from "@app/components/arcade/pixel/canvas-backend";
import { AstroMinerRenderer } from "@cairn/shared/arcade/astro-miner/render";
import { AstroMinerSim } from "@cairn/shared/arcade/astro-miner/sim";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";
import { reflectedWeapon } from "@cairn/shared/arcade/pixel/acoustics";
import type { AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import type { ArcadeData } from "@cairn/shared/arcade/pixel/arcade-data";
import { arcadeFx, capCrisp, PHONE_MAX_CRISP, setArcadeFx, type ArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { runGpuBench } from "@app/components/arcade/gpu-bench";
import { mountPerfOverlay } from "@app/components/arcade/perf-overlay";
import { createFrameProbe } from "@cairn/shared/arcade/pixel/hitch";
import { StepClock } from "@cairn/shared/arcade/pixel/step-clock";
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
  /** What the game last persisted (a Little Fire run), unchecked; the game decides whether to trust it. */
  save?: unknown;
}

export type NativeToWebMsg =
  | { type: "resize"; width: number; height: number; viewW: number; viewH: number; k: number; hud: PixelHud }
  | { type: "pause"; paused: boolean }
  | { type: "wake"; probe: number }
  | { type: "calm"; calm: boolean }
  | { type: "fx"; fx: Partial<ArcadeFx> }
  | { type: "copyResult"; id: number; ok: boolean };

declare global {
  interface Window {
    __arcadeBoot?: ArcadeBootPayload;
    __arcadeNativeHdr?: NativeHdrFrameSink;
    __arcadePrototypeStart?: (sim: LittleFireSim, width: number, height: number) => void;
    __arcadeBuild?: string;
    __arcadeCmd?: (msg: NativeToWebMsg) => void;
    ReactNativeWebView?: { postMessage(data: string): void };
  }
}

function post(msg: unknown): void {
  window.ReactNativeWebView?.postMessage(JSON.stringify(msg));
}

function createGame(
  id: Gpu3DGameId,
  canvas: HTMLCanvasElement,
  boot: ArcadeBootPayload,
): { sim: RegistrySim; renderer: RegistryRenderer<void> } {
  const backend = createCanvasBackend(canvas, { gpu3D: true, hdr: !window.__arcadeNativeHdr, nativeHdr: window.__arcadeNativeHdr });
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
      const sim = new LittleFireSim({ ...spec, save: boot.save });
      window.__arcadePrototypeStart?.(sim, boot.width, boot.height);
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
  const background = window.__arcadeNativeHdr ? "transparent" : INK;
  document.documentElement.style.cssText = `margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:${background};`;
  document.body.style.cssText = `margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:${background};touch-action:none;-webkit-user-select:none;user-select:none;`;

  const canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;top:0;image-rendering:pixelated;touch-action:none;";
  document.body.appendChild(canvas);

  let copyId = 0;
  const copies = new Map<number, (ok: boolean) => void>();
  const perf = mountPerfOverlay(document.body, (patch) => {
    patch = capCrisp(patch, PHONE_MAX_CRISP);
    setArcadeFx(patch);
    // The app owns the saved settings; it persists this and echoes it back.
    post({ type: "fxPatch", patch });
  }, {
    title: () => `${boot.id} ${gw}x${gh} (phone)`,
    build: window.__arcadeBuild,
    // The document has no clipboard of its own; the app copies for it.
    copy: (text) =>
      new Promise<void>((resolve, reject) => {
        const id = ++copyId;
        const timeout = setTimeout(() => {
          copies.delete(id);
          reject(new Error("copy timed out"));
        }, 3000);
        copies.set(id, (ok) => {
          clearTimeout(timeout);
          if (ok) resolve();
          else reject(new Error("copy failed"));
        });
        post({ type: "copy", id, text });
      }),
    // Up to 4x Crisp here, past the phone cap: the point is to see what it costs.
    bench: (progress) => {
      benching = true;
      cancelInput();
      return runGpuBench({ draw: () => renderer.draw(0), progress }).finally(() => {
        benching = false;
        clock.reset();
        last = performance.now();
        dirtyResize = true;
      });
    },
  });
  /** True while the benchmark draws: the game holds still and the loop draws nothing. */
  let benching = false;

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
  };
  layoutCanvas();

  setArcadeFx(capCrisp(boot.fx, PHONE_MAX_CRISP));
  const { sim, renderer } = createGame(boot.id, canvas, boot);
  /** Hands anything the game wants kept to the app, which stores it (null clears it). */
  const persist = () => sim.persist?.((save) => {
    post({ type: "save", save });
    return true;
  });
  sim.calm = boot.calm;
  const probeFrame = createFrameProbe(sim, renderer);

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

  const kinds = { touchstart: "down", touchmove: "move", touchend: "up", touchcancel: "up" } as const;
  const onTouch = (type: keyof typeof kinds, handle: (e: TouchEvent) => void, passive: boolean) => {
    window.addEventListener(type, (e) => probeFrame.input(kinds[type], e.touches.length > 0, () => handle(e)), { passive });
  };

  const toGame = (t: Touch): [number, number] => [(t.clientX - left) / k, t.clientY / k];

  const cancelInput = () => {
    steerId = null;
    buttonId = null;
    dragId = null;
    sim.cancel();
  };

  document.addEventListener("visibilitychange", () => {
    clock.reset();
    last = performance.now();
    if (document.hidden) cancelInput();
    else dirtyResize = true;
  });

  if (pressButton && releaseHop) {
    onTouch(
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
      false,
    );
    onTouch(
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
      false,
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
    onTouch("touchend", endMulti, true);
    onTouch("touchcancel", cancelInput, true);
  } else {
    onTouch(
      "touchstart",
      (e) => {
        if (paused) return;
        e.preventDefault();
        for (const t of Array.from(e.changedTouches)) {
          const [x, y] = toGame(t);
          if (sim.pressActionButton?.(x, y)) continue;
          if (dragId !== null) continue;
          dragId = t.identifier;
          lastX = x;
          lastY = y;
          sim.down(x, y);
          if (!sim.multiTouch) break;
        }
      },
      false,
    );
    onTouch(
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
      false,
    );
    onTouch(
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
      true,
    );
    onTouch("touchcancel", (e) => {
      if (Array.from(e.changedTouches).some(t => t.identifier === dragId)) cancelInput();
    }, true);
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
      clock.reset();
      last = performance.now();
      if (paused) {
        cancelInput();
        lastAmb = undefined;
        // The app may be about to go away: save the run where it stands and send it now.
        sim.suspend?.();
        persist();
      }
    } else if (msg.type === "wake") {
      probe = msg.probe;
      dirtyResize = true;
    } else if (msg.type === "calm") {
      sim.calm = msg.calm;
    } else if (msg.type === "fx") {
      setArcadeFx(capCrisp(msg.fx, PHONE_MAX_CRISP));
      dirtyResize = true;
    } else if (msg.type === "copyResult") {
      const done = copies.get(msg.id);
      copies.delete(msg.id);
      done?.(msg.ok);
    }
  };

  let last = performance.now();
  const clock = new StepClock();

  const tick = (now: number) => {
    const tickStart = performance.now();
    const gap = Math.max(0, Math.min(100, now - last));
    last = now;
    let steps = 0;
    if (paused || benching || contextLost || document.hidden) clock.reset();
    else steps = clock.advance(gap, 3);
    for (let i = 0; i < steps; i++) {
      sim.step();
      probeFrame.stepped();
    }
    const stepMs = performance.now() - tickStart;

    if (sim.events.length) {
      const isShot = sim.events.some(reflectedWeapon);
      const reflection = isShot ? sim.weaponReflection : undefined;
      if (isShot && sim.acousticDebug && arcadeFx().debug3d === "acoustics") {
        post({ type: "acoustics", ...sim.acousticDebug, reflection: reflection ?? null });
      }
      post({ type: "events", list: sim.events.slice(), reflection: arcadeFx().acoustics ? reflection : undefined });
      sim.events.length = 0;
    }

    if (sim.soundCues?.length) {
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
    persist();

    if (!benching && !contextLost && !document.hidden && (!paused || dirtyResize)) {
      const t0 = performance.now();
      renderer.draw(paused ? 0 : clock.alpha);
      if (sim.impactEcho) {
        const echo = sim.impactEcho;
        sim.impactEcho = undefined;
        const fx = arcadeFx();
        if (!paused) post({ type: "impactEcho", echo, audible: fx.acoustics, debug: fx.debug3d === "acoustics" });
      }
      const dt = performance.now() - t0;
      dirtyResize = false;
      if (probe !== undefined) {
        post({ type: "frame", probe });
        probe = undefined;
      }
      // A paused game redraws only on demand, which is not a frame rate.
      if (paused) perf.redraw(gpuRenderStats(), viewW);
      else {
        const stats = gpuRenderStats();
        perf.frame(now, dt, stats, viewW, { step: stepMs, steps, draw: dt, tick: performance.now() - tickStart, late: Math.max(0, tickStart - now), kb: stats.uploadKb, ...probeFrame.read(stats.tris) });
      }
    } else {
      perf.idle();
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
