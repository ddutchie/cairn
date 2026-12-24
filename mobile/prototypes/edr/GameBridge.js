import { arcadeHud, MAX_BOTTOM_RESERVE } from "../../src/games/pixel/hud";
import { cornerSafeInsets } from "../../src/lib/screen-corners";
import { DEFAULT_ARCADE_FX, res3dScale } from "../../../shared/arcade/pixel/fx-settings";
import { NO_HUD } from "../../../shared/arcade/pixel/hud";
import { HAPTICS } from "../../../shared/arcade/pixel/sound";
import { createGameAudio } from "./GameAudio";
import { setupNight8 } from "../../../scripts/arcade-play/games";

// Installed only in the standalone test app, before the shared mobile game bundle.
(() => {
  const bridge = window.webkit.messageHandlers.edr;
  let enabled = !window.edrGameStartsSDR;
  let fullscreen = !!window.edrFullscreen;
  let active = window.edrSceneActive !== false;
  const audio = createGameAudio(!!window.edrMuted);
  let nativeInsets = [0, 0, 0, 0];
  const safeArea = document.createElement("div");
  safeArea.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)";
  document.body.appendChild(safeArea);
  let sentAt = 0;
  let timer;
  let samples = [];
  let transfers = [];
  let lastFrame = 0;
  let crisp = window.edrCrisp ?? 2;
  let res3d = window.edrResolution ?? "game";
  let transferredSize = null;
  const canEncode = typeof Uint8Array.prototype.toBase64 === "function";

  function layout() {
    const viewW = innerWidth;
    const viewH = innerHeight;
    const k = Math.max(1, Math.min(Math.round(viewH / 320), Math.floor(viewW / 160)));
    let hud = NO_HUD;
    if (fullscreen) {
      const style = getComputedStyle(safeArea);
      const inset = (key, index) => Math.max(parseFloat(style[key]) || 0, nativeInsets[index]);
      hud = arcadeHud(cornerSafeInsets({ top: inset("paddingTop", 0), right: inset("paddingRight", 1),
        bottom: inset("paddingBottom", 2), left: inset("paddingLeft", 3) }, { maxBottom: MAX_BOTTOM_RESERVE }), k);
    }
    return { viewW, viewH, k, width: Math.floor(viewW / k), height: Math.floor(viewH / k), hud };
  }

  window.__arcadeBoot = {
    ...layout(), id: "little-fire", best: window.edrNight8 ? 0 : (window.edrBest ?? 0),
    save: window.edrNight8 ? undefined : window.edrSave, paused: !active, calm: false, standalone: true,
    fx: { ...DEFAULT_ARCADE_FX, crisp, res3d, quality: "high", taa: true, upscale: true,
      vignette: "soft", bloom: true, grain: false, weather: true, sfxVolume: 0, ambienceVolume: 0 },
    data: { projects: [], tags: [], labels: [], demo: true }
  };
  if (window.edrNight8) window.__arcadePrototypeStart = setupNight8;
  if (window.edrTerrainWalk) {
    let cells = 0;
    const TerrainProbeWorker = window.Worker;
    window.Worker = class extends TerrainProbeWorker {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", ({ data }) => {
          if (!data) bridge.postMessage({ error: "WebGL terrain worker failed" });
          else if (data.cells?.length) {
            cells += data.cells.length;
            if (cells === data.cells.length || cells % 240 < data.cells.length) bridge.postMessage({ terrainWorkerCells: cells });
          }
        });
      }
    };
    window.__arcadeBoot.calm = true;
    window.__arcadePrototypeStart = (sim, w, h) => {
      setupNight8(sim, w, h);
      sim.weather = "clear";
      const start = performance.now();
      function walk(now) {
        const d = Math.min(990, 440 + (now - start) * 0.075);
        sim.hero.x = d; sim.hero.y = d; sim.hero.z = sim.surfaceZ(d, d);
        if (d < 990) requestAnimationFrame(walk);
      }
      requestAnimationFrame(walk);
    };
  }
  function resize() {
    window.__arcadeCmd?.({ type: "resize", ...layout() });
  }
  window.addEventListener("resize", resize);
  window.setGameFullscreen = on => {
    fullscreen = on;
    requestAnimationFrame(resize);
  };
  window.setGameInsets = insets => {
    nativeInsets = insets;
    if (fullscreen) requestAnimationFrame(resize);
  };
  window.setGameMuted = on => audio.setMuted(on);
  window.setGameActive = on => {
    active = on;
    audio.setActive(on);
    resetStats();
    window.__arcadeCmd?.({ type: "pause", paused: !on });
  };
  window.ReactNativeWebView = {
    postMessage(raw) {
      const msg = JSON.parse(raw);
      if (msg.type === "ready") {
        resize();
        bridge.postMessage({ type: "gameReady" });
      }
      if (!window.edrNight8 && (msg.type === "save" || msg.type === "best")) bridge.postMessage(msg);
      if (!active) return;
      if (msg.type === "soundCues") {
        for (const cue of msg.list) audio.play(cue.event, cue.gain, cue.pan);
      } else if (msg.type === "ambience") {
        audio.updateAmbience(msg.ambience);
      } else if (msg.type === "events") {
        for (const event of msg.list) audio.play(event);
        const kind = msg.list.map(event => HAPTICS[event]).find(Boolean);
        if (kind) bridge.postMessage({ type: "haptic", kind });
      }
    }
  };
  function resetStats() {
    samples = [];
    transfers = [];
    lastFrame = 0;
    transferredSize = null;
  }
  window.setGameEDR = on => {
    enabled = on;
    resetStats();
  };
  window.setGameResolution = (nextCrisp, nextResolution) => {
    crisp = nextCrisp;
    res3d = nextResolution;
    resetStats();
    window.__arcadeCmd?.({ type: "fx", fx: { crisp, res3d } });
  };

  window.__arcadeNativeHdr = {
    enabled: () => enabled && canEncode,
    ready: () => sentAt === 0,
    receive(pixels, width, height, rect, readMS) {
      transferredSize = [width, height];
      const start = performance.now();
      const payload = pixels.toBase64();
      sentAt = performance.now();
      bridge.postMessage({
        payload, width, height, readMS, encodeMS: sentAt - start,
        rect: [rect.x, rect.y, rect.width, rect.height]
      });
      timer = setTimeout(() => {
        sentAt = 0;
        window.setGameEDR(false);
        bridge.postMessage({ error: "Native presenter timed out. Using SDR." });
      }, 500);
    }
  };

  window.gameFramePresented = (readMS, encodeMS, submitted) => {
    clearTimeout(timer);
    if (submitted) transfers.push([readMS, encodeMS, performance.now() - sentAt]);
    else window.setGameEDR(false);
    sentAt = 0;
  };
  function measure(now) {
    if (lastFrame) samples.push(now - lastFrame);
    lastFrame = now;
    if (samples.length === 120) {
      const percentile = (values, q) => values.sort((a, b) => a - b)[Math.ceil(values.length * q) - 1] ?? 0;
      const avg = samples.reduce((a, b) => a + b, 0) / samples.length;
      const scale = res3dScale(res3d, crisp);
      const { width, height } = layout();
      const [outputW, outputH] = transferredSize ?? [width * scale, height * scale];
      bridge.postMessage({
        gameStats: true, enabled: enabled && canEncode, crisp, outputW, outputH, fps: 1000 / avg, p95: percentile(samples, 0.95), p99: percentile(samples, 0.99),
        presented: transfers.length, sceneFPS: enabled && canEncode ? transfers.length * 1000 / (avg * samples.length) : 1000 / avg,
        read: percentile(transfers.map(row => row[0]), 0.95),
        encode: percentile(transfers.map(row => row[1]), 0.95),
        roundTrip: percentile(transfers.map(row => row[2]), 0.95)
      });
      samples = [];
      transfers = [];
    }
    requestAnimationFrame(measure);
  }
  requestAnimationFrame(measure);
})();
