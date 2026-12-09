/**
 * Standalone browser runtime for A Little Fire (static web / portfolio deploy).
 *
 * Pure browser APIs (WebGL2 + Canvas2D, Web Audio, Gamepad, localStorage),
 * zero Electron/React dependencies, and procedural standalone worlds.
 */
import { AmbiencePlayer } from "@app/components/arcade/ambience";
import { createGamepadPoller } from "@app/components/arcade/gamepad";
import { MusicPlayer, withStingers } from "@app/components/arcade/music";
import { createCanvasBackend } from "@app/components/arcade/pixel/canvas-backend";
import { context, isMuted, playEvents, playImpactEcho, playSound, setMuted, setSoundPaused } from "@app/components/arcade/sound";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";
import { arcadeFx, DESKTOP_ARCADE_FX, setArcadeFx, subscribeArcadeFx, type ArcadeFx, type CrispLevel, type QualityTier, type Res3d } from "@cairn/shared/arcade/pixel/fx-settings";
import { NO_HUD, type PixelHud } from "@cairn/shared/arcade/pixel/hud";
import { clamp } from "@cairn/shared/arcade/pixel/kinds";
import { INK } from "@cairn/shared/arcade/pixel/painter";
import { canPause } from "@cairn/shared/arcade/pixel/pause";
import { isRunOver } from "@cairn/shared/arcade/pixel/results";
import { StepClock } from "@cairn/shared/arcade/pixel/step-clock";

const SAVE_KEY = "littleFire:save";
const BEST_KEY = "littleFire:best";
const QUALITY_KEY = "littleFire:quality";
const RES_KEY = "littleFire:res";

declare global {
  interface Window {
    __littleFireApp?: { quit(): void };
  }
}

type ResPreset = "1x" | "2x" | "4x";
const QUALITY_ORDER: readonly QualityTier[] = ["low", "balanced", "high"];
const QUALITY_LABEL: Record<QualityTier, string> = { low: "Low", balanced: "Balanced", high: "High" };
const RES_ORDER: readonly ResPreset[] = ["1x", "2x", "4x"];

/** The fields the Res button owns. */
function resFx(res: ResPreset, isTouch: boolean): Partial<ArcadeFx> {
  const resMap: Record<ResPreset, { res3d: Res3d; crisp: CrispLevel; taa: boolean }> = {
    "1x": { res3d: "game", crisp: isTouch ? 0 : 2, taa: isTouch },
    "2x": { res3d: "double", crisp: 2, taa: false },
    "4x": { res3d: "full", crisp: 4, taa: false },
  };
  return resMap[res];
}

/** The fields the FX button owns. */
function qualityFx(quality: QualityTier): Partial<ArcadeFx> {
  return { quality, grain: quality !== "low" };
}

/** The Res preset a 3D resolution belongs to, so the toolbar can follow a change made in the game's own settings. */
const RES_OF: Record<Res3d, ResPreset> = { game: "1x", double: "2x", full: "4x" };

function fxFor(quality: QualityTier, res: ResPreset, isTouch: boolean): Partial<ArcadeFx> {
  return { bloom: true, ...qualityFx(quality), ...resFx(res, isTouch) };
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): boolean {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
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
  const savedQuality = readJson<QualityTier>(QUALITY_KEY);
  let quality: QualityTier =
    savedQuality && QUALITY_ORDER.includes(savedQuality) ? savedQuality : isTouch ? "low" : "balanced";
  const savedRes = readJson<ResPreset>(RES_KEY);
  let res: ResPreset =
    savedRes && RES_ORDER.includes(savedRes) ? savedRes : isTouch ? "1x" : "2x";

  setArcadeFx({ ...DESKTOP_ARCADE_FX, ...fxFor(quality, res, isTouch) });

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

  const pauseOverlay = document.getElementById("pause-overlay")!;
  const btnMute = document.getElementById("btn-mute") as HTMLButtonElement;
  const btnRes = document.getElementById("btn-res") as HTMLButtonElement;
  const btnQuality = document.getElementById("btn-quality") as HTMLButtonElement;
  const btnPause = document.getElementById("btn-pause") as HTMLButtonElement;
  const btnFull = document.getElementById("btn-full") as HTMLButtonElement;
  const btnResume = document.getElementById("btn-resume") as HTMLButtonElement;
  const btnRestart = document.getElementById("btn-restart") as HTMLButtonElement;
  const btnQuit = document.getElementById("btn-quit") as HTMLButtonElement | null;

  const syncMuteUi = () => {
    const muted = isMuted();
    btnMute.textContent = muted ? "Sound: Off" : "Sound: On";
    btnMute.setAttribute("aria-pressed", String(!muted));
  };
  const syncResUi = () => {
    btnRes.textContent = `Res: ${res}`;
  };
  const syncQualityUi = () => {
    btnQuality.textContent = `FX: ${QUALITY_LABEL[quality]}`;
  };
  const syncPauseUi = () => {
    pauseOverlay.hidden = !paused;
    btnPause.textContent = paused ? "Resume" : "Pause";
    btnPause.setAttribute("aria-pressed", String(paused));
  };
  const syncFullUi = () => {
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

  syncMuteUi();
  syncResUi();
  syncQualityUi();
  // The game's own settings panel (G) changes the same graphics settings: follow it, so the toolbar
  // shows what is in effect and its next click starts from there.
  subscribeArcadeFx(() => {
    const fx = arcadeFx();
    if (fx.quality !== quality && QUALITY_ORDER.includes(fx.quality)) {
      quality = fx.quality;
      writeJson(QUALITY_KEY, quality);
      syncQualityUi();
    }
    const nextRes = RES_OF[fx.res3d];
    if (nextRes && nextRes !== res) {
      res = nextRes;
      writeJson(RES_KEY, res);
      syncResUi();
    }
  });
  syncPauseUi();
  syncFullUi();

  btnMute.addEventListener("click", () => {
    unlockAudio();
    setMuted(!isMuted());
    syncMuteUi();
    btnMute.blur();
  });

  btnRes.addEventListener("click", () => {
    const nextIdx = (RES_ORDER.indexOf(res) + 1) % RES_ORDER.length;
    res = RES_ORDER[nextIdx];
    writeJson(RES_KEY, res);
    // Only the resolution: a quality picked in the game's own settings stays.
    setArcadeFx(resFx(res, isTouch));
    ren.resize(gw, gh, hud);
    syncResUi();
    btnRes.blur();
  });

  btnQuality.addEventListener("click", () => {
    const nextIdx = (QUALITY_ORDER.indexOf(quality) + 1) % QUALITY_ORDER.length;
    quality = QUALITY_ORDER[nextIdx];
    writeJson(QUALITY_KEY, quality);
    // Only the quality: the resolution stays as it is.
    setArcadeFx(qualityFx(quality));
    ren.resize(gw, gh, hud);
    syncQualityUi();
    btnQuality.blur();
  });

  btnPause.addEventListener("click", () => {
    setPaused(!paused);
    btnPause.blur();
  });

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
    ended = false;
    saveCleared = false;
    setPaused(false);
  });

  btnFull.addEventListener("click", () => {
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
    if (document.hidden) {
      wasHidden = true;
      clock.reset();
      gamepad.reset();
      ambience.stop();
      music.stop();
      requestAnimationFrame(frame);
      return;
    }
    if (wasHidden) {
      wasHidden = false;
      last = now;
      clock.reset();
    }

    gamepad.poll(paused);
    const gap = Math.min(100, now - last);
    last = now;
    const steps = paused ? (clock.reset(), 0) : clock.advance(gap, 4);

    for (let i = 0; i < steps; i++) {
      sim.step();
      const fx = arcadeFx();
      const reflection = sim.weaponReflection;
      playEvents(withStingers(music, sim.events, paused), fx.acoustics ? reflection : undefined);
      if (sim.soundCues.length) {
        for (const cue of sim.soundCues) playSound(cue.event, { gain: cue.gain, pan: cue.pan, muffle: cue.muffle });
        sim.soundCues.length = 0;
      }
    }

    persistNow();

    const over = isRunOver(sim);
    if (over !== ended) ended = over;

    ren.draw(paused ? 0 : clock.alpha);
    if (sim.impactEcho) {
      const echo = sim.impactEcho;
      sim.impactEcho = undefined;
      if (!paused && arcadeFx().acoustics) playImpactEcho(echo);
    }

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
