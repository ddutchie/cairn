/**
 * Standalone browser runtime for A Little Fire (static web / portfolio deploy).
 *
 * Pure browser APIs (WebGL2 + Canvas2D, Web Audio, Gamepad, localStorage),
 * zero Electron/React dependencies, and procedural standalone worlds.
 */
import { AmbiencePlayer } from "@app/components/arcade/ambience";
import { BUDGET_MS, fitLook, frameCost, LOOKS, lookOf, sameLook, SlowWatch, TOO_SLOW_MS, type Look } from "@app/components/arcade/auto-quality";
import { createGamepadPoller, rumbleGamepad } from "@app/components/arcade/gamepad";
import { benchText, runGpuBench } from "@app/components/arcade/gpu-bench";
import { MusicPlayer, withStingers } from "@app/components/arcade/music";
import { mountPerfOverlay } from "@app/components/arcade/perf-overlay";
import { createCanvasBackend, gpuPassMs, gpuRenderStats, setGpuAudit } from "@app/components/arcade/pixel/canvas-backend";
import { context, playEvents, playImpactEcho, playSound, setSoundPaused } from "@app/components/arcade/sound";
import { setupNight } from "@cairn/shared/arcade/little-fire/autopilot";
import { FeedbackGate } from "@cairn/shared/arcade/little-fire/feedback";
import { Felag } from "@cairn/shared/arcade/little-fire/net/felag";
import { isRoomCode } from "@cairn/shared/arcade/little-fire/net/relay";
import type { PlayedOn } from "@cairn/shared/arcade/little-fire/net/relay-log";
import { Fellowship } from "@cairn/shared/arcade/little-fire/net/session";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";
import { arcadeFx, DESKTOP_ARCADE_FX, nativeCrisp, parseArcadeFx, resolutionModes, setArcadeFx, setArcadeScreenScale, subscribeArcadeFx, type ArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { createFrameProbe } from "@cairn/shared/arcade/pixel/hitch";
import { arcadeHud, MAX_BOTTOM_RESERVE, NO_HUD, type PixelHud } from "@cairn/shared/arcade/pixel/hud";
import { cornerSafeInsets } from "@cairn/shared/arcade/pixel/screen-corners";
import { INK } from "@cairn/shared/arcade/pixel/painter";
import { canPause } from "@cairn/shared/arcade/pixel/pause";
import { fbSizeFor } from "@cairn/shared/arcade/pixel/raster3d";
import { fitScreen, type ScreenFit } from "@cairn/shared/arcade/pixel/screen-fit";
import { isRunOver } from "@cairn/shared/arcade/pixel/results";
import { STEP_MS, StepClock } from "@cairn/shared/arcade/pixel/step-clock";
import { deviceKind, onTicks, WebLink } from "./web-link";

/** Where browsers meet (`prototypes/little-fire-relay/`), set by the export; empty leaves playing with friends out. */
declare const LITTLE_FIRE_RELAY: string;

const SAVE_KEY = "littleFire:save";
const BEST_KEY = "littleFire:best";
const FX_KEY = "littleFire:fx:v3";
/** A browser may wake a hidden page only once a second. */
const MOST_STEPS_HIDDEN = Math.ceil(1500 / STEP_MS);
const OLD_FX_KEY = "littleFire:fx:v2";
/** The word about the Home Screen was closed. */
const TIP_KEY = "littleFire:homeTip:v1";
/** What this device was found to hold, by GPU and picture size; `off` once the player has chosen a look. */
const AUTO_KEY = "littleFire:auto:v1";
interface AutoLook { off?: boolean; fits?: Record<string, number> }

declare global {
  interface Window {
    __littleFireApp?: {
      quit(): void;
      /** The game's page on the web, for links to give a friend, and the app's own way to copy one. */
      site?: string;
      copy?(text: string): void;
      get?(key: string): unknown;
      set?(key: string, value: unknown): boolean;
      report?(text: string): void;
      save?(name: string, dataUrl: string): boolean;
      done?(code?: number): void;
    };
  }
}

function defaultFx(isTouch: boolean): ArcadeFx {
  if (window.__littleFireApp) {
    return { ...DESKTOP_ARCADE_FX, quality: "high", crisp: 2, res3d: "full", taa: true, upscale: false, grain: true, acoustics: true };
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

/** The GPU's name where the browser gives it. */
function gpuName(): string {
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) return "none";
  const named = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(named ? named.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return name;
}

/** A night at its busiest: a storm, the fire and torches lit, and a pack around the camp. */
function raidScene(sim: LittleFireSim): void {
  setupNight(sim, "magic", 9, true);
  // Its ground is not the player's: the renderer must not take one for the other.
  sim.worldVersion = 2_000_000;
  sim.storyCard = null;
  sim.phase = "night";
  for (let i = 0; i < 12; i++) {
    const foe = sim.spawnWaveEnemy(i % 3 ? "imp" : "brute"), a = (i / 12) * Math.PI * 2;
    Object.assign(foe, { x: Math.cos(a) * 60, y: Math.sin(a) * 60 });
  }
  for (let i = 0; i < 40; i++) sim.step();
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

/** The stage's size in CSS pixels, fractional where the layout is. */
function stageBox(stage: HTMLElement): { w: number; h: number } {
  const r = stage.getBoundingClientRect();
  return { w: r.width || window.innerWidth, h: r.height || window.innerHeight };
}

/** Grid and canvas box for the stage at the screen's real pixel density (see `fitScreen`). */
function computeFit(stage: HTMLElement): ScreenFit {
  const { w, h } = stageBox(stage);
  return fitScreen(w, h, window.devicePixelRatio || 1);
}

function readSafeHud(scale: number): PixelHud {
  const style = getComputedStyle(document.documentElement);
  const pt = (name: string) => parseFloat(style.getPropertyValue(name)) || 0;
  const insets = { top: pt("--sat"), bottom: pt("--sab"), left: pt("--sal"), right: pt("--sar") };
  if (!Object.values(insets).some(Boolean)) return NO_HUD;
  return arcadeHud(cornerSafeInsets(insets, { maxBottom: MAX_BOTTOM_RESERVE }), scale);
}

function boot(): void {
  const benchMode = new URLSearchParams(location.search).get("bench");
  const isTouch = detectTouch();
  const initialFx = loadFx(isTouch);
  setArcadeFx(initialFx);
  // The Deck's build comes tuned for the Deck.
  const canFit = !benchMode && !window.__littleFireApp;
  // Without this, any saved look is from before the game chose by itself, and was picked over a poor default: fit it once.
  const auto: AutoLook = readJson<AutoLook>(AUTO_KEY) ?? {};
  /** The look the game chose, while the player leaves it to it. */
  let ownLook: Look | null = canFit && !auto.off ? lookOf(initialFx) : null;
  /** Its place in `LOOKS`. */
  let step = -1;

  const stage = document.getElementById("stage") ?? document.body;
  const canvas = document.getElementById("game") as HTMLCanvasElement;

  const showInputDebug = new URLSearchParams(location.search).get("debugInput") === "1";
  let debugEl: HTMLPreElement | null = null;
  const debugLines: string[] = [];
  if (showInputDebug) {
    debugEl = document.createElement("pre");
    debugEl.style.cssText =
      "position:fixed;top:6px;left:50%;transform:translateX(-50%);z-index:9999;margin:0;padding:4px 8px;" +
      "background:rgba(10,12,18,0.82);color:#a8eaff;font:11px/1.35 monospace;border:1px solid rgba(168,234,255,0.35);" +
      "border-radius:4px;pointer-events:none;white-space:pre;max-width:92vw;overflow:hidden;";
    document.body.appendChild(debugEl);
  }
  const logInput = (msg: string) => {
    if (!debugEl) return;
    const t = Math.round(performance.now());
    const state = `ctrl=${sim?.controllerConnected ? 1 : 0} sheet=${sim?.showSheet ? 1 : 0} map=${sim?.showMap ? 1 : 0}`;
    debugLines.push(`${t}ms ${msg} [${state}]`);
    if (debugLines.length > 8) debugLines.shift();
    debugEl.textContent = debugLines.join("\n");
  };

  let fit = computeFit(stage);
  let { gw, gh } = fit;
  let hud = readSafeHud(fit.cssScale);

  canvas.width = gw;
  canvas.height = gh;
  // Placed by hand, not by the stage's flex centring, so the canvas starts on
  // a whole device pixel and every game pixel covers exactly `fit.k` of them.
  const applyCanvasCss = () => {
    setArcadeScreenScale(fit.exact ? fit.k : 0);
    canvas.style.position = "absolute";
    canvas.style.left = `${fit.left}px`;
    canvas.style.top = `${fit.top}px`;
    canvas.style.width = `${fit.cssW}px`;
    canvas.style.height = `${fit.cssH}px`;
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
      edgeToEdge: isTouch,
      best,
      save,
    });

  let sim = createSim(benchMode ? null : readJson<unknown>(SAVE_KEY));
  let fellowship: Fellowship | null = null;
  /** For the relay's figures: this kind of device, and the picture it began with. */
  let playedOn: PlayedOn | undefined;
  const link = LITTLE_FIRE_RELAY && !benchMode
    ? new WebLink(LITTLE_FIRE_RELAY, isTouch, (news) => fellowship?.hear(news), () => playedOn) : null;
  /** A browser with a mouse hosts before a phone, which may be locked at any moment. */
  const gatherAround = () => {
    if (!link) return;
    fellowship = new Fellowship(sim, (wish) => link.handle(wish), isTouch ? 1 : 2, () => performance.now());
    sim.felag = new Felag(sim, fellowship);
  };
  gatherAround();
  // On this computer only, for tests to look on.
  if (link && location.hostname === "localhost") Object.assign(window, { __fire: { link, get sim() { return sim; }, get fellowship() { return fellowship; } } });
  /** Others are here, or on their way: the game goes on whatever this page does. */
  const together = () => !!fellowship && fellowship.stage !== "off" && !fellowship.helped;
  const invited = new URLSearchParams(location.search).get("join")?.toUpperCase();
  if (invited && fellowship) {
    // Once: a reload later is a visit like any other.
    history.replaceState(null, "", location.pathname);
    sim.felag!.show();
    if (isRoomCode(invited)) (fellowship as Fellowship).join(invited);
    else (fellowship as Fellowship).note = "THAT LINK IS NOT COMPLETE";
  }
  const backend = createCanvasBackend(canvas, {
    gpu3D: new URLSearchParams(location.search).get("cpu") !== "1",
    // Draw at the screen's own pixels, so the page never rescales the frame.
    screenScale: () => (fit.exact ? fit.k : 0),
  });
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
  const feedback = new FeedbackGate();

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
  /** Only on the title and while paused, where it covers nothing of the game. */
  const syncControls = () => {
    if (controls) controls.hidden = Boolean(window.__littleFireApp) || !(paused || sim.state === "title");
  };
  syncControls();

  const pauseOverlay = document.getElementById("pause-overlay")!;
  const btnFull = document.getElementById("btn-full") as HTMLButtonElement | null;
  const btnResume = document.getElementById("btn-resume") as HTMLButtonElement;
  const btnRestart = document.getElementById("btn-restart") as HTMLButtonElement;
  const btnQuit = document.getElementById("btn-quit") as HTMLButtonElement | null;

  let benching = false;
  let fitting = false;
  const wear = (look: number) => {
    step = look;
    ownLook = LOOKS[look];
    setArcadeFx(ownLook);
  };
  /** Behind the splash, once for each screen and GPU: a night raid at the camp, drawn at a few looks and timed. */
  const fitToDevice = async () => {
    const key = `${gpuName()} ${gw}x${gh}x${fit.k}`;
    const known = auto.fits?.[key];
    if (known !== undefined && LOOKS[known]) return wear(known);
    // Out of sight a page is slowed down, and would settle for too little.
    if (document.hidden) return;
    const raid = createSim(null), before = lookOf(arcadeFx());
    raidScene(raid);
    const scene = new LittleFireRenderer(backend, raid);
    fitting = true;
    let look: number | null = null;
    try {
      look = await fitLook(() => scene.draw(0), isTouch ? BUDGET_MS.touch : BUDGET_MS.desktop, setArcadeFx,
        (i, ms) => console.debug(`look ${i}: ${ms?.toFixed(1)} ms a frame`));
    } finally {
      setArcadeFx(before);
      fitting = false;
    }
    ren = new LittleFireRenderer(backend, sim);
    probe = createFrameProbe(sim, ren);
    if (look === null || document.hidden) return;
    wear(look);
    writeJson(AUTO_KEY, { ...auto, fits: { ...auto.fits, [key]: look } });
  };
  const slowWatch = new SlowWatch();
  /** One look down when the picture itself has become too slow. Not remembered: a warm phone cools. */
  const easeOff = () => {
    const ms = frameCost(() => ren.draw(0), 30);
    if (ms !== null && ms > TOO_SLOW_MS && step > 0) wear(step - 1);
  };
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
  // An iPhone's browser keeps its bars; only a page on the Home Screen has the whole screen.
  const homeScreen = document.getElementById("home-screen") as HTMLDialogElement | null;
  const viaHomeScreen = isTouch && !document.fullscreenEnabled && "standalone" in navigator && !navigator.standalone;
  const homeTip = document.getElementById("home-tip");
  let tipWanted = viaHomeScreen && !readJson<boolean>(TIP_KEY);
  /** On the title only: it takes a strip of the screen. */
  const syncTip = () => { if (homeTip) homeTip.hidden = !(tipWanted && sim.state === "title"); };
  document.getElementById("tip-how")?.addEventListener("click", () => homeScreen?.showModal());
  document.getElementById("tip-close")?.addEventListener("click", () => {
    tipWanted = false;
    writeJson(TIP_KEY, true);
    syncTip();
    syncFullUi();
  });
  const syncFullUi = () => {
    if (!btnFull) return;
    if (viaHomeScreen) { btnFull.hidden = tipWanted; return; }
    if (window.__littleFireApp || !document.fullscreenEnabled) {
      btnFull.hidden = true;
      return;
    }
    btnFull.hidden = false;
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
    if (benchMode || saveCleared) return;
    sim.persist?.((save) => writeJson(SAVE_KEY, save));
  };

  const setPaused = (next: boolean) => {
    if (next === paused) return;
    // Nobody can stop the others' world: the quick calls come up instead, with the way out.
    if (next && together()) {
      if (sim.felag!.callable) sim.felag!.callOut();
      return;
    }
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
  // Never overwrite the user's saved settings during automated --bench runs.
  subscribeArcadeFx(() => {
    if (benchMode || fitting || benching) return;
    writeJson(FX_KEY, arcadeFx());
    if (!ownLook || sameLook(ownLook, arcadeFx())) return;
    // Theirs to choose from here on.
    ownLook = null;
    writeJson(AUTO_KEY, { ...auto, off: true });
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
    if (!benchMode) writeJson(SAVE_KEY, null);
    ambience.stop();
    music.stop();
    fellowship?.leave();
    sim = createSim(null);
    gatherAround();
    applyCalm();
    ren = new LittleFireRenderer(backend, sim);
    probe = createFrameProbe(sim, ren);
    ended = false;
    saveCleared = false;
    setPaused(false);
  });

  btnFull?.addEventListener("click", () => {
    if (viaHomeScreen) return homeScreen?.showModal();
    if (!document.fullscreenEnabled) return;
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen();
    btnFull.blur();
  });
  document.addEventListener("fullscreenchange", syncFullUi);

  // Resize handling
  const onResize = () => {
    const next = computeFit(stage);
    const nextHud = readSafeHud(next.cssScale);
    const dimsChanged = next.gw !== gw || next.gh !== gh || nextHud.top !== hud.top || nextHud.bottom !== hud.bottom;
    fit = next;
    gw = next.gw;
    gh = next.gh;
    hud = nextHud;
    applyCanvasCss();
    // The backend picks up a new scale at its next clear; a new grid needs the renderer too.
    if (dimsChanged) ren.resize(gw, gh, hud);
    ren.draw(0);
  };
  // The stage itself, since a phone being turned announces its resize before the page has its new size.
  new ResizeObserver(onResize).observe(stage);
  // Dragging the window to a screen with another pixel density fires no resize.
  const watchDpr = () => {
    const mq = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    mq?.addEventListener("change", () => {
      onResize();
      watchDpr();
    }, { once: true });
  };
  watchDpr();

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
          logInput(`touchstart (${Math.round(x)},${Math.round(y)})`);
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
    let pointerDown = false;
    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      const [gx, gy] = clientToGame(e.clientX, e.clientY);
      // Ignore synthetic/trackpad mouse clicks while using a controller (real touch still works).
      if (e.pointerType === "mouse" && ((window.__littleFireApp && sim.controllerConnected) || performance.now() - lastGamepadAt < 400)) {
        logInput(`IGNORED pointerdown type=${e.pointerType} (${Math.round(gx)},${Math.round(gy)})`);
        return;
      }
      logInput(`pointerdown type=${e.pointerType} (${Math.round(gx)},${Math.round(gy)})`);
      unlockAudio();
      e.preventDefault();
      if (paused) {
        setPaused(false);
        return;
      }
      pointerDown = true;
      if (performance.now() - lastGamepadAt > 400) {
        sim.setControllerConnected(false);
        canvas.style.cursor = "";
      }
      sim.down(gx, gy);
    });
    window.addEventListener("pointermove", (e) => {
      // Drag-to-steer only: hover no longer steers. This also ignores phantom
      // Steam Deck mouse drift while a controller is connected (see pointerdown).
      if (!paused && pointerDown) sim.move(...clientToGame(e.clientX, e.clientY));
    });
    window.addEventListener("pointerup", () => {
      if (!pointerDown) return;
      pointerDown = false;
      sim.up();
    });
    window.addEventListener("pointercancel", () => {
      pointerDown = false;
      cancelPointer();
    });
  }
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());

  let lastGamepadAt = -Infinity;
  const GAMEPAD_DUP_KEYS = new Set([
    "Escape", "Space", "Enter", "Tab", "KeyM", "KeyG", "KeyC", "KeyE",
    "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyA", "KeyS", "KeyD",
  ]);

  // Keyboard
  const onKey = (e: KeyboardEvent) => {
    const el = e.target as HTMLElement | null;
    if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const down = e.type === "keydown";
    // Ignore duplicate keyboard events synthesized by Steam Input alongside Gamepad API.
    if (down && performance.now() - lastGamepadAt < 250 && GAMEPAD_DUP_KEYS.has(e.code)) {
      logInput(`IGNORED keydown ${e.code}`);
      e.preventDefault();
      return;
    }
    if (down) logInput(`keydown ${e.code} (${e.key})`);
    if (down) {
      unlockAudio();
      if (performance.now() - lastGamepadAt > 400) {
        sim.setControllerConnected(false);
        canvas.style.cursor = "";
      }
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
      if (down) {
        logInput(`gamepad ${code}`);
        unlockAudio();
      }
      sim.setKey(code, down);
    },
    stick: (x, y) => sim.setStick(x, y),
    onActive: () => {
      lastGamepadAt = performance.now();
      sim.setControllerConnected(true);
      canvas.style.cursor = "none";
    },
  });

  // Lifecycle & persistence
  document.addEventListener("visibilitychange", () => {
    wasHidden = true;
    clock.reset();
    if (document.hidden) {
      sim.suspend?.();
      persistNow();
      if (!together() && canPause(sim.state)) setPaused(true);
    }
    if (!paused) setSoundPaused(document.hidden && together());
  });
  // A hidden page draws nothing, but its friends still need its world, or its hero.
  if (link) {
    let ticked = performance.now();
    onTicks(() => {
      const now = performance.now(), gap = now - ticked;
      ticked = now;
      if (!document.hidden || !together()) return;
      for (let i = clock.advance(gap, MOST_STEPS_HIDDEN); i > 0; i--) sim.step();
      sim.events.length = sim.soundCues.length = 0;
    });
  }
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
      if (!together()) clock.reset();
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
      if (fx.vibration && sim.controllerConnected) {
        const pulses = feedback.take(sim.events, sim.soundCues, now);
        if (pulses) rumbleGamepad(pulses);
      }
      const reflection = sim.weaponReflection;
      playEvents(withStingers(music, sim.events, paused), fx.acoustics ? reflection : undefined);
      if (sim.soundCues.length) {
        for (const cue of sim.soundCues) playSound(cue.event, { gain: cue.gain, pan: cue.pan, muffle: cue.muffle });
        sim.soundCues.length = 0;
      }
    }
    const stepMs = performance.now() - tickStart;

    persistNow();

    syncControls();
    syncTip();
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

    if (ownLook && step > 0 && !paused && sim.state === "play" && slowWatch.frame(gap)) easeOff();

    requestAnimationFrame(frame);
  };

  document.documentElement.style.background = INK;
  document.body.style.background = INK;

  const dismissSplash = () => {
    const splash = document.getElementById("splash");
    if (!splash) return;
    splash.classList.add("done");
    window.setTimeout(() => splash.remove(), 260);
  };

  if (benchMode) {
    dismissSplash();
    const log = (line: string) => {
      if (window.__littleFireApp?.report) window.__littleFireApp.report(line);
      else console.log(line);
    };
    void (async () => {
      try {
        const probeCanvas = document.createElement("canvas");
        const gl = probeCanvas.getContext("webgl2");
        const dbg = gl?.getExtension("WEBGL_debug_renderer_info");
        const hasTimer = Boolean(gl?.getExtension("EXT_disjoint_timer_query_webgl2"));
        const rendererStr = gl
          ? `${gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER)} | ${gl.getParameter(gl.VERSION)} | timerQuery=${hasTimer}`
          : "no-webgl2";
        gl?.getExtension("WEBGL_lose_context")?.loseContext();
        const quick = benchMode.endsWith("-quick") || benchMode === "quick";
        const sceneName = benchMode.replace(/-quick$/, "");
        log(`[deck-bench] scene=${sceneName} quick=${quick} dims=${gw}x${gh} k=${fit.k}${fit.exact ? "" : " (fractional)"} viewport=${window.innerWidth}x${window.innerHeight} dpr=${window.devicePixelRatio}`);
        log(`[deck-bench] gl=${rendererStr}`);
        log(`[deck-bench] defaultFx=${JSON.stringify(initialFx)}`);

        sim.standaloneSeed = 42;
        sim.startGame("melee");
        if (sceneName === "modes") {
          sim.setPhase("night");
          setGpuAudit(true, 0);
          for (let i = 0; i < 60; i++) sim.step();
          const fb = fbSizeFor(gw, gh, 48_000);
          const scaleArg = fit.exact ? fit.k : 2;
          const outK = fit.exact ? Math.min(4, fit.k) : 4;
          const scaleFor = (m: ReturnType<typeof resolutionModes>[number]) =>
            m.id === "pixel" ? `${fb.w}x${fb.h}`
            : m.id === "taau" ? `${Math.round((gw * outK) / 1.5)}x${Math.round((gh * outK) / 1.5)}->${gw * outK}x${gh * outK}`
            : `${gw * (m.patch.crisp ?? outK)}x${gh * (m.patch.crisp ?? outK)}`;
          const modes: Array<{ name: string; patch: Partial<ArcadeFx> }> = resolutionModes(scaleArg).map((m) => ({
            name: `${m.hudLabel} (${scaleFor(m)})`,
            patch: { quality: "high", taa: true, debug3d: "off", ...m.patch },
          }));
          const pct = (arr: number[], p: number) => {
            const sorted = [...arr].sort((a, b) => a - b);
            return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
          };
          for (const m of modes) {
            setArcadeFx(m.patch);
            for (let i = 0; i < 15; i++) {
              ren.draw(0);
              await new Promise((r) => requestAnimationFrame(r));
            }
            const draws: number[] = [];
            let hwGpuMs: number | null = null;
            for (let f = 0; f < 60; f++) {
              await new Promise((r) => requestAnimationFrame(r));
              sim.step();
              const d0 = performance.now();
              ren.draw(0);
              draws.push(performance.now() - d0);
              hwGpuMs = gpuRenderStats().gpuMs;
            }
            const passes = gpuPassMs();
            const passStr = passes
              ? Object.entries(passes).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v.toFixed(2)}`).join(" ")
              : "";
            log(`[modes] ${m.name.padEnd(30)} | draw p50=${pct(draws, 0.5).toFixed(2)} p95=${pct(draws, 0.95).toFixed(2)}ms | hwGpu=${hwGpuMs?.toFixed(2) ?? "n/a"}ms | ${passStr}`);
          }
          setGpuAudit(false, 0);
          window.__littleFireApp?.done?.(0);
          return;
        }
        if (sceneName === "shot") {
          sim.setPhase("day");
          for (let i = 0; i < 40; i++) sim.step();
          const modes: Array<{ name: string; patch: Partial<ArcadeFx> }> = [
            { name: "3x-taau.png", patch: { quality: "high", crisp: 3, res3d: "full", taa: true, upscale: true } },
            { name: "2x-native.png", patch: { quality: "high", crisp: 2, res3d: "full", taa: true, upscale: false } },
            { name: "3x-native.png", patch: { quality: "high", crisp: 3, res3d: "full", taa: true, upscale: false } },
          ];
          for (const m of modes) {
            setArcadeFx(m.patch);
            // Walk right for 35 frames so TAAU/TAA motion & disocclusion are fully exercised.
            sim.setStick(1, 0);
            for (let f = 0; f < 35; f++) {
              sim.step();
              ren.draw(0);
              await new Promise((r) => requestAnimationFrame(r));
            }
            const ok = window.__littleFireApp?.save?.(m.name, canvas.toDataURL("image/png"));
            log(`[deck-bench] ${ok === false ? "FAILED to save" : "saved"} ${m.name}`);
          }
          sim.setStick(0, 0);
          window.__littleFireApp?.done?.(0);
          return;
        }
        if (sceneName === "cave") {
          sim.setPhase("day");
          sim.discoverCave();
          if (sim.caveEntrance) Object.assign(sim.hero, sim.caveEntrance);
          sim.enterCave();
        } else if (sceneName === "day") {
          sim.setPhase("day");
        } else {
          sim.setPhase("night");
        }
        setGpuAudit(true, 0);
        // Warm up terrain, meshes, shadows and shaders.
        for (let i = 0; i < 60; i++) sim.step();
        for (let i = 0; i < 25; i++) {
          ren.draw(0);
          await new Promise((r) => requestAnimationFrame(r));
        }

        // 1. Live gameplay sample (120 frames, tight loop + rAF) at current default settings.
        const sampleFrames = quick ? 90 : 180;
        const stepsArr: number[] = [];
        const drawsArr: number[] = [];
        const glArr: number[] = [];
        const jsBuildArr: number[] = [];
        let lastTris = 0;
        let lastUploadKb = 0;
        let lastGpuMs: number | null = null;
        for (let f = 0; f < sampleFrames; f++) {
          await new Promise<number>((r) => requestAnimationFrame(r));
          const s0 = performance.now();
          sim.step();
          stepsArr.push(performance.now() - s0);
          const d0 = performance.now();
          ren.draw(0);
          const dMs = performance.now() - d0;
          drawsArr.push(dMs);
          const st = gpuRenderStats();
          const gMs = st.glMs ?? 0;
          glArr.push(gMs);
          jsBuildArr.push(Math.max(0, dMs - gMs));
          lastTris = st.tris;
          lastUploadKb = st.uploadKb;
          lastGpuMs = st.gpuMs;
        }
        const pct = (arr: number[], p: number) => {
          const sorted = [...arr].sort((a, b) => a - b);
          return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
        };
        log(
          `[deck-bench] live (${sampleFrames}f): ` +
          `step p50=${pct(stepsArr, 0.5).toFixed(2)}ms | ` +
          `draw p50=${pct(drawsArr, 0.5).toFixed(2)} p95=${pct(drawsArr, 0.95).toFixed(2)}ms ` +
          `(jsBuild p50=${pct(jsBuildArr, 0.5).toFixed(2)}ms, glSubmit+blit p50=${pct(glArr, 0.5).toFixed(2)}ms) | ` +
          `hwGpuMs=${lastGpuMs?.toFixed(2) ?? "n/a"} tris=${lastTris} uploadKb=${lastUploadKb.toFixed(1)}`
        );
        const passes = gpuPassMs();
        if (passes) {
          const parts = Object.entries(passes)
            .sort((a, b) => b[1] - a[1])
            .map(([k, v]) => `${k}=${v.toFixed(2)}`)
            .join(" ");
          log(`[deck-bench] gpuPasses(ms): ${parts}`);
        }
        setGpuAudit(false, 0);

        if (!quick) {
          // 2. Full GPU pass-audit & Crisp/quality matrix benchmark.
          log("[deck-bench] starting runGpuBench...");
          const run = await runGpuBench({
            draw: () => ren.draw(0),
            progress: (done, total) => {
              if (done === total || done % 10 === 0) log(`[deck-bench] progress ${done}/${total}`);
            },
          });
          log(benchText(run, `little-fire ${gw}x${gh} (steamdeck ${sceneName})`));
        }
        window.__littleFireApp?.done?.(0);
      } catch (err) {
        log(`[deck-bench] ERROR: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
        window.__littleFireApp?.done?.(1);
      }
    })();
    return;
  }

  // Arm the WebGL2 path and draw the first GPU frame before the compositor paints,
  // so Frame 0 never flashes the 48k CPU software rasterizer.
  const start = () => {
    const { quality: picture, crisp: sharp } = arcadeFx();
    playedOn = { device: deviceKind(), picture, sharp, auto: canFit ? !!ownLook : sameLook(arcadeFx(), defaultFx(isTouch)) };
    if (new URLSearchParams(location.search).get("cpu") !== "1") {
      ren.draw(0);
      ren.draw(0);
    }
    dismissSplash();
    last = performance.now();
    clock.reset();
    requestAnimationFrame(frame);
  };
  if (ownLook) void fitToDevice().catch((error: unknown) => console.warn("Couldn't time the picture:", error)).then(start);
  else start();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
