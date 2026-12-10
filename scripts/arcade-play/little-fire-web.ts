/**
 * Standalone browser runtime for A Little Fire (static web / portfolio deploy).
 *
 * Pure browser APIs (WebGL2 + Canvas2D, Web Audio, Gamepad, localStorage),
 * zero Electron/React dependencies, and procedural standalone worlds.
 */
import { AmbiencePlayer } from "@app/components/arcade/ambience";
import { createGamepadPoller } from "@app/components/arcade/gamepad";
import { runGpuBench } from "@app/components/arcade/gpu-bench";
import { MusicPlayer, withStingers } from "@app/components/arcade/music";
import { mountPerfOverlay } from "@app/components/arcade/perf-overlay";
import { createCanvasBackend, gpuRenderStats } from "@app/components/arcade/pixel/canvas-backend";
import { context, playEvents, playImpactEcho, playSound, setSoundPaused } from "@app/components/arcade/sound";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";
import { arcadeFx, DESKTOP_ARCADE_FX, parseArcadeFx, setArcadeFx, subscribeArcadeFx, type ArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { createFrameProbe } from "@cairn/shared/arcade/pixel/hitch";
import { NO_HUD, type PixelHud } from "@cairn/shared/arcade/pixel/hud";
import { clamp } from "@cairn/shared/arcade/pixel/kinds";
import { INK } from "@cairn/shared/arcade/pixel/painter";
import { canPause } from "@cairn/shared/arcade/pixel/pause";
import { isRunOver } from "@cairn/shared/arcade/pixel/results";
import { StepClock } from "@cairn/shared/arcade/pixel/step-clock";

const SAVE_KEY = "littleFire:save";
const BEST_KEY = "littleFire:best";
const FX_KEY = "littleFire:fx:v3";
const OLD_FX_KEY = "littleFire:fx:v2";

declare global {
  interface Window {
    __littleFireApp?: {
      quit(): void;
      get?(key: string): unknown;
      set?(key: string, value: unknown): boolean;
    };
  }
}

function defaultFx(isTouch: boolean): ArcadeFx {
  if (window.__littleFireApp) {
    return { ...DESKTOP_ARCADE_FX, quality: "high", crisp: 3, res3d: "full", taa: true, upscale: false, grain: true, acoustics: true };
  }
  if (isTouch) {
    return { ...DESKTOP_ARCADE_FX, quality: "low", crisp: 0, res3d: "game", taa: true, grain: false };
  }
  return { ...DESKTOP_ARCADE_FX, quality: "balanced", crisp: 2, res3d: "double", taa: false, grain: true };
}

function readJson<T>(key: string): T | null {
  try {
    if (window.__littleFireApp?.get) {
      const v = window.__littleFireApp.get(key);
      return v === undefined ? null : (v as T | null);
    }
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): boolean {
  try {
    if (window.__littleFireApp?.set) {
      return Boolean(window.__littleFireApp.set(key, value));
    }
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** Saved settings. v3 reset the graphics defaults, so only the volumes carry over from v2. */
function loadFx(isTouch: boolean): ArcadeFx {
  const defaults = defaultFx(isTouch);
  const saved = readJson<unknown>(FX_KEY);
  if (saved !== null) return parseArcadeFx(saved, defaults);
  const { sfxVolume, ambienceVolume, musicVolume } = parseArcadeFx(readJson<unknown>(OLD_FX_KEY), defaults);
  return { ...defaults, sfxVolume, ambienceVolume, musicVolume };
}

function readBest(): number {
  const n = readJson<unknown>(BEST_KEY);
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

function detectTouch(): boolean {
  if (window.__littleFireApp) return false;
  const q = new URLSearchParams(location.search);
  if (q.get("touch") === "1") return true;
  if (q.get("touch") === "0") return false;
  return Boolean(window.matchMedia?.("(pointer: coarse)").matches && navigator.maxTouchPoints > 0);
}

function computeDims(vw: number, vh: number): { gw: number; gh: number; scale: number } {
  const w = Math.max(1, vw);
  const h = Math.max(1, vh);
  if (h > w) {
    const gw = 233;
    const gh = Math.round(clamp(Math.round(gw * (h / w)), 320, 460));
    const scale = Math.min(w / gw, h / gh);
    return { gw, gh, scale };
  }
  const gh = 320;
  const gw = Math.round(clamp(Math.round(gh * (w / h)), 180, 960));
  const scale = Math.min(w / gw, h / gh);
  return { gw, gh, scale };
}

function readSafeHud(scale: number): PixelHud {
  const style = getComputedStyle(document.documentElement);
  const px = (name: string) => Math.ceil((parseFloat(style.getPropertyValue(name)) || 0) / Math.max(0.5, scale));
  const top = px("--sat");
  const bottom = px("--sab");
  const left = px("--sal");
  const right = px("--sar");
  if (!top && !bottom && !left && !right) return NO_HUD;
  return { top, bottom, left, right, topLeft: left, topRight: right, bottomLeft: left, bottomRight: right };
}

function boot(): void {
  const isTouch = detectTouch();
  const initialFx = loadFx(isTouch);
  setArcadeFx(initialFx);

  const stage = document.getElementById("stage") ?? document.body;
  const canvas = document.getElementById("game") as HTMLCanvasElement;

  let { gw, gh, scale } = computeDims(stage.clientWidth || window.innerWidth, stage.clientHeight || window.innerHeight);
  let hud = readSafeHud(scale);

  canvas.width = gw;
  canvas.height = gh;
  const applyCanvasCss = () => {
    canvas.style.width = `${Math.round(gw * scale)}px`;
    canvas.style.height = `${Math.round(gh * scale)}px`;
  };
  applyCanvasCss();

  let best = readBest();
  const createSim = (save: unknown) =>
    new LittleFireSim({
      width: gw,
      height: gh,
      hud,
      inputMode: isTouch ? "touch" : "pointer",
      standalone: true,
      best,
      save,
    });

  let sim = createSim(readJson<unknown>(SAVE_KEY));
  const backend = createCanvasBackend(canvas, { gpu3D: new URLSearchParams(location.search).get("cpu") !== "1" });
  let ren = new LittleFireRenderer(backend, sim);

  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const applyCalm = () => {
    sim.calm = Boolean(reduceMotion?.matches);
  };
  applyCalm();
  reduceMotion?.addEventListener("change", applyCalm);

  const ambience = new AmbiencePlayer();
  const music = new MusicPlayer();
  const clock = new StepClock();

  const unlockAudio = () => {
    const ac = context();
    if (ac && ac.state === "suspended" && !paused) void ac.resume();
  };

  let paused = false;
  let ended = false;
  let wasHidden = document.hidden;
  let last = performance.now();
  let saveCleared = false;
  const held = new Set<string>();

  const controls = document.getElementById("controls");
  if (controls && window.__littleFireApp) controls.hidden = true;

  const pauseOverlay = document.getElementById("pause-overlay")!;
  const btnFull = document.getElementById("btn-full") as HTMLButtonElement | null;
  const btnResume = document.getElementById("btn-resume") as HTMLButtonElement;
  const btnRestart = document.getElementById("btn-restart") as HTMLButtonElement;
  const btnQuit = document.getElementById("btn-quit") as HTMLButtonElement | null;

  let benching = false;
  let probe = createFrameProbe(sim, ren);
  const perf = mountPerfOverlay(stage, (patch) => setArcadeFx(patch), {
    title: () => `little-fire ${gw}x${gh} (${window.__littleFireApp ? "deck" : "web"})`,
    bench: (progress) => {
      benching = true;
      cancelPointer();
      return runGpuBench({ draw: () => ren.draw(0), progress }).finally(() => {
        benching = false;
        clock.reset();
        last = performance.now();
      });
    },
  });

  const syncPauseUi = () => {
    pauseOverlay.hidden = !paused;
  };
  const syncFullUi = () => {
    if (!btnFull) return;
    if (window.__littleFireApp || !document.fullscreenEnabled) {
      btnFull.hidden = true;
      return;
    }
    btnFull.textContent = document.fullscreenElement ? "Exit Full" : "Fullscreen";
  };
  if (btnQuit && window.__littleFireApp) {
    btnQuit.hidden = false;
    btnQuit.addEventListener("click", () => {
      sim.suspend?.();
      persistNow();
      window.__littleFireApp?.quit();
    });
  }

  const cancelPointer = () => {
    sim.cancel();
  };

  const persistNow = () => {
    if (saveCleared) return;
    sim.persist?.((save) => writeJson(SAVE_KEY, save));
  };

  const setPaused = (next: boolean) => {
    if (next === paused) return;
    if (next) {
      for (const code of held) sim.setKey(code, false);
      held.clear();
      cancelPointer();
      sim.suspend?.();
      persistNow();
    }
    paused = next;
    setSoundPaused(next);
    clock.reset();
    last = performance.now();
    syncPauseUi();
  };

  // Persist any changes made inside the game's own GFX/audio settings panel (G / View).
  subscribeArcadeFx(() => {
    writeJson(FX_KEY, arcadeFx());
  });
  syncPauseUi();
  syncFullUi();

  btnResume.addEventListener("click", () => {
    unlockAudio();
    setPaused(false);
  });

  btnRestart.addEventListener("click", () => {
    unlockAudio();
    saveCleared = true;
    writeJson(SAVE_KEY, null);
    ambience.stop();
    music.stop();
    sim = createSim(null);
    applyCalm();
    ren = new LittleFireRenderer(backend, sim);
    probe = createFrameProbe(sim, ren);
    ended = false;
    saveCleared = false;
    setPaused(false);
  });

  btnFull?.addEventListener("click", () => {
    if (!document.fullscreenEnabled) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
    btnFull.blur();
  });
  document.addEventListener("fullscreenchange", syncFullUi);

  // Resize handling
  const onResize = () => {
    const next = computeDims(stage.clientWidth || window.innerWidth, stage.clientHeight || window.innerHeight);
    const nextHud = readSafeHud(next.scale);
    const dimsChanged = next.gw !== gw || next.gh !== gh || nextHud.top !== hud.top || nextHud.bottom !== hud.bottom;
    gw = next.gw;
    gh = next.gh;
    scale = next.scale;
    hud = nextHud;
    applyCanvasCss();
    if (dimsChanged) ren.resize(gw, gh, hud);
    ren.draw(0);
  };
  window.addEventListener("resize", onResize);
  window.visualViewport?.addEventListener("resize", onResize);

  // Coordinate mapping
  const clientToGame = (clientX: number, clientY: number): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [((clientX - r.left) / Math.max(1, r.width)) * gw, ((clientY - r.top) / Math.max(1, r.height)) * gh];
  };

  // Input: touch (mobile) + pointer/keyboard/gamepad (desktop)
  if (isTouch) {
    let dragId: number | null = null;
    let lastX = 0;
    let lastY = 0;

    canvas.addEventListener(
      "touchstart",
      (e) => {
        unlockAudio();
        if (paused) return;
        e.preventDefault();
        for (const t of Array.from(e.changedTouches)) {
          const [x, y] = clientToGame(t.clientX, t.clientY);
          if (sim.pressActionButton?.(x, y)) continue;
          if (dragId !== null) continue;
          dragId = t.identifier;
          lastX = x;
          lastY = y;
          sim.down(x, y);
        }
      },
      { passive: false },
    );

    canvas.addEventListener(
      "touchmove",
      (e) => {
        if (paused || dragId === null) return;
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === dragId) {
            const [x, y] = clientToGame(t.clientX, t.clientY);
            sim.move(x, y, x - lastX, y - lastY);
            lastX = x;
            lastY = y;
            break;
          }
        }
      },
      { passive: false },
    );

    const endTouch = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === dragId) {
          dragId = null;
          sim.up();
          break;
        }
      }
    };
    window.addEventListener("touchend", endTouch, { passive: true });
    window.addEventListener(
      "touchcancel",
      (e) => {
        if (Array.from(e.changedTouches).some((t) => t.identifier === dragId)) {
          dragId = null;
          cancelPointer();
        }
      },
      { passive: true },
    );
  } else {
    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      unlockAudio();
      e.preventDefault();
      if (paused) {
        setPaused(false);
        return;
      }
      sim.setControllerConnected(false);
      sim.down(...clientToGame(e.clientX, e.clientY));
    });
    window.addEventListener("pointermove", (e) => {
      if (!paused) sim.move(...clientToGame(e.clientX, e.clientY));
    });
    window.addEventListener("pointerup", () => sim.up());
    window.addEventListener("pointercancel", cancelPointer);
  }
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  // Keyboard
  const onKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const down = e.type === "keydown";
    if (down) {
      unlockAudio();
      sim.setControllerConnected(false);
    }
    if (paused) {
      if (down && !e.repeat && (e.code === "Escape" || e.code === "Space" || e.code === "Enter" || e.code === "KeyP")) {
        e.preventDefault();
        setPaused(false);
      }
      return;
    }
    if (down && e.code === "KeyP" && canPause(sim.state)) {
      e.preventDefault();
      if (!e.repeat) setPaused(true);
      return;
    }
    if (down && e.code === "Escape") {
      e.preventDefault();
      if (e.repeat || sim.setKey("Escape", true)) return;
      if (canPause(sim.state)) setPaused(true);
      return;
    }
    if (el && el.closest("button,a,[role='button']")) return;
    if (e.repeat && (e.code === "Space" || e.code === "Enter")) {
      e.preventDefault();
      return;
    }
    if (sim.setKey(e.code, down)) {
      if (down) held.add(e.code);
      e.preventDefault();
    }
    if (!down) held.delete(e.code);
  };
  window.addEventListener("keydown", onKey);
  window.addEventListener("keyup", onKey);

  // Gamepad
  const gamepad = createGamepadPoller({
    key: (code, down) => {
      if (down) unlockAudio();
      sim.setKey(code, down);
    },
    stick: (x, y) => sim.setStick(x, y),
    onActive: () => sim.setControllerConnected(true),
  });

  // Lifecycle & persistence
  document.addEventListener("visibilitychange", () => {
    wasHidden = true;
    clock.reset();
    if (document.hidden) {
      sim.suspend?.();
      persistNow();
      if (canPause(sim.state)) setPaused(true);
    }
  });
  window.addEventListener("pagehide", () => {
    sim.suspend?.();
    persistNow();
  });
  // Another window can take focus while this one stays visible, and a key released there never
  // reaches this page: let go of everything held, so the hero doesn't keep walking.
  window.addEventListener("blur", () => {
    sim.clearMovementInput();
    cancelPointer();
    gamepad.reset();
  });

  // Main loop
  const frame = (now: number) => {
    if (document.hidden || benching) {
      if (document.hidden) {
        wasHidden = true;
        gamepad.reset();
        ambience.stop();
        music.stop();
      }
      clock.reset();
      perf.idle();
      requestAnimationFrame(frame);
      return;
    }
    if (wasHidden) {
      wasHidden = false;
      last = now;
      clock.reset();
    }

    const tickStart = performance.now();
    gamepad.poll(paused);
    const gap = Math.min(100, now - last);
    last = now;
    const steps = paused ? (clock.reset(), 0) : clock.advance(gap, 4);

    for (let i = 0; i < steps; i++) {
      sim.step();
      probe.stepped();
      const fx = arcadeFx();
      const reflection = sim.weaponReflection;
      playEvents(withStingers(music, sim.events, paused), fx.acoustics ? reflection : undefined);
      if (sim.soundCues.length) {
        for (const cue of sim.soundCues) playSound(cue.event, { gain: cue.gain, pan: cue.pan, muffle: cue.muffle });
        sim.soundCues.length = 0;
      }
    }
    const stepMs = performance.now() - tickStart;

    persistNow();

    const over = isRunOver(sim);
    if (over !== ended) ended = over;

    const t0 = performance.now();
    ren.draw(paused ? 0 : clock.alpha);
    const drawMs = performance.now() - t0;
    if (sim.impactEcho) {
      const echo = sim.impactEcho;
      sim.impactEcho = undefined;
      if (!paused && arcadeFx().acoustics) playImpactEcho(echo);
    }

    const stats = gpuRenderStats();
    perf.frame(now, drawMs, stats, stage.clientWidth || window.innerWidth, {
      step: stepMs,
      steps,
      draw: drawMs,
      tick: performance.now() - tickStart,
      late: Math.max(0, tickStart - now),
      kb: stats.uploadKb,
      ...probe.read(stats.tris),
    });

    ambience.update(sim.ambience, paused || ended);
    music.update(sim.music, paused || ended);

    if (sim.best > best) {
      best = sim.best;
      writeJson(BEST_KEY, best);
    }

    requestAnimationFrame(frame);
  };

  document.documentElement.style.background = INK;
  document.body.style.background = INK;
  requestAnimationFrame(frame);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
