/**
 * The arcade performance overlay: a tab on the left edge, halfway down, showing
 * the frame rate. Clicking it slides out the panel, which also counts hitches
 * and copies them as text. One DOM implementation for the desktop screen, the
 * phone WebView and the `arcade:play` harness.
 */

import { arcadeFx, DEBUG3D_GROUPS, type ArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { HitchRecorder, type FrameWork } from "@cairn/shared/arcade/pixel/hitch";
import type { BenchRun } from "./gpu-bench";
import { benchText } from "./gpu-bench";

/** The host's note on the display frame rate (`window.cairnFrameRate`), if it left one. */
const frameRateNote = (): string[] => {
  const note = (globalThis as { cairnFrameRate?: unknown }).cairnFrameRate;
  return typeof note === "string" ? [note] : [];
};
import { drawBenchRow, drawHitchButton, drawHitchLabel, drawPassRow, drawPerfTab, HITCH_BTN_W, HITCH_H, HITCH_LABEL_W, hudContentH, HUD_W, PASS_H, ProfilerHud, TAB_H, TAB_W, type ProfilerHudStats } from "@cairn/shared/arcade/pixel/profiler-hud";

/** Backing pixels per game pixel; the CSS size shrinks on narrow screens. */
const RES = 2;
const SLIDE = "180ms ease";

export interface PerfOverlay {
  /**
   * Call once per presented frame. `width` is the space the game has, in CSS px;
   * `work` is what the host did this frame, for the hitch recorder.
   */
  frame(now: number, drawMs: number, stats: ProfilerHudStats, width: number, work: FrameWork): void;
  /** Bring the overlay up to date without counting a frame (paused redraws). */
  redraw(stats: ProfilerHudStats, width: number): void;
  /** Call while no frames are being presented (hidden, paused). */
  idle(): void;
  destroy(): void;
}

function pixelCanvas(w: number, h: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = w * RES;
  canvas.height = h * RES;
  canvas.style.cssText = "display:block;image-rendering:pixelated;";
  return canvas;
}

function paint(canvas: HTMLCanvasElement, draw: (ctx: CanvasRenderingContext2D) => void): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(RES, 0, 0, RES, 0, 0);
  draw(ctx);
}

function plainButton(label: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.style.cssText = "display:flex;align-items:center;margin:0;padding:0;border:0;background:none;cursor:pointer;";
  return button;
}

export interface PerfOverlayOptions {
  /** Which game is running, for the first line of a copied hitch report. */
  title: () => string;
  /** Identifies the running code in a copied report. */
  build?: string;
  /** Put text on the clipboard; hosts without `navigator.clipboard` pass their own. */
  copy?: (text: string) => void | Promise<void>;
  /**
   * Run the GPU benchmark (`runGpuBench`) with the game held still. Hosts that
   * pass this get a Benchmark row; the results open in a sheet that copies.
   */
  bench?: (progress: (done: number, total: number) => void) => Promise<BenchRun>;
}

export function mountPerfOverlay(parent: HTMLElement, onPatch: (patch: Partial<ArcadeFx>) => void, options: PerfOverlayOptions): PerfOverlay {
  const meter = new ProfilerHud();
  const hitches = new HitchRecorder();
  const copyText = options.copy ?? ((text: string) => navigator.clipboard.writeText(text));
  const root = document.createElement("div");
  root.style.cssText = "position:absolute;left:0;top:50%;transform:translateY(-50%);display:none;align-items:center;z-index:1;touch-action:none;";

  const clip = document.createElement("div");
  clip.style.cssText = "display:flex;justify-content:flex-end;overflow:hidden;width:0;visibility:hidden;";
  const column = document.createElement("div");
  column.style.cssText = "flex:none;";
  clip.appendChild(column);

  const panel = pixelCanvas(HUD_W, hudContentH(true, true));
  panel.setAttribute("aria-hidden", "true");
  const passButton = plainButton("Cycle 3D debug pass");
  const passCanvas = pixelCanvas(HUD_W, PASS_H);
  passButton.appendChild(passCanvas);
  const hitchRow = document.createElement("div");
  hitchRow.style.cssText = "display:flex;align-items:center;";
  const hitchLabel = pixelCanvas(HITCH_LABEL_W, HITCH_H);
  const hitchButton = (name: string) => {
    const button = plainButton(name);
    // A finger needs more than the drawn row to hit.
    button.style.minHeight = "44px";
    const canvas = pixelCanvas(HITCH_BTN_W, HITCH_H);
    button.appendChild(canvas);
    return { button, canvas };
  };
  const timer = hitchButton("Time waits between frames");
  const copy = hitchButton("Copy hitch report");
  const clear = hitchButton("Clear hitches");
  hitchRow.append(hitchLabel, timer.button, copy.button, clear.button);
  const benchButton = plainButton("Run GPU benchmark");
  benchButton.style.minHeight = "44px";
  const benchCanvas = pixelCanvas(HUD_W, PASS_H);
  benchButton.appendChild(benchCanvas);
  column.append(panel, passButton, hitchRow, benchButton);

  const tab = plainButton("Show performance panel");
  // A finger needs more than the drawn tab to hit.
  tab.style.minHeight = "44px";
  const tabCanvas = pixelCanvas(TAB_W, TAB_H);
  tab.appendChild(tabCanvas);
  root.append(clip, tab);
  parent.appendChild(root);

  // Presses belong to the overlay, not the game under it. preventDefault also
  // keeps focus off the buttons, so the game keeps hearing Space and arrows.
  // Releases still bubble: the game must hear one that ends over the overlay.
  for (const type of ["pointerdown", "mousedown", "pointermove", "touchstart", "touchmove"]) {
    root.addEventListener(type, (e) => {
      e.stopPropagation();
      if (type === "pointerdown" || type === "mousedown") e.preventDefault();
    });
  }

  let scale = RES;
  const size = (canvas: HTMLCanvasElement) => {
    canvas.style.width = `${(canvas.width / RES) * scale}px`;
    canvas.style.height = `${(canvas.height / RES) * scale}px`;
  };

  let shownOpen: boolean | null = null;
  const layout = () => {
    const open = arcadeFx().perfOpen;
    clip.style.width = open ? `${HUD_W * scale}px` : "0";
    clip.style.visibility = open ? "visible" : "hidden";
    if (open !== shownOpen) {
      // No slide on first show, or with Reduce Motion.
      const still = shownOpen === null || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      clip.style.transition = still ? "none" : `width ${SLIDE}, visibility ${SLIDE}`;
      tab.setAttribute("aria-label", open ? "Hide performance panel" : "Show performance panel");
      tab.setAttribute("aria-expanded", String(open));
      shownOpen = open;
    }
    paint(tabCanvas, (ctx) => drawPerfTab(ctx, meter.readout, open));
  };

  tab.addEventListener("click", () => {
    onPatch({ perfOpen: !arcadeFx().perfOpen });
    layout();
  });
  passButton.addEventListener("click", () => {
    const order = DEBUG3D_GROUPS.flatMap((g) => g.views.map(([v]) => v));
    const i = order.indexOf(arcadeFx().debug3d);
    onPatch({ debug3d: order[(i + 1) % order.length] });
  });

  // A 4 ms timer, off unless asked for: how long it waits during a gap tells a
  // busy page from an idle one. It costs some wake-ups, so it is a switch.
  let ticking: ReturnType<typeof setTimeout> | undefined;
  let tickedAt = 0;
  let longest = 0;
  const beat = () => {
    const now = performance.now();
    longest = Math.max(longest, now - tickedAt);
    tickedAt = now;
    ticking = setTimeout(beat, 4);
  };
  const stopTimer = () => {
    clearTimeout(ticking);
    ticking = undefined;
  };
  /** The longest wait since the last call, not counting this frame's own work. */
  const timerWait = (tick: number): number | null => {
    if (ticking === undefined) return null;
    const wait = Math.max(longest, performance.now() - tickedAt - tick);
    longest = 0;
    return wait;
  };
  let copyLabel = "COPY";
  let copyTimer: ReturnType<typeof setTimeout> | undefined;
  const paintHitches = () => {
    for (const canvas of [hitchLabel, timer.canvas, copy.canvas, clear.canvas]) size(canvas);
    timer.button.setAttribute("aria-pressed", String(ticking !== undefined));
    paint(timer.canvas, (ctx) => drawHitchButton(ctx, ticking === undefined ? "TMR OFF" : "TMR ON"));
    paint(hitchLabel, (ctx) => drawHitchLabel(ctx, hitches.count));
    paint(copy.canvas, (ctx) => drawHitchButton(ctx, copyLabel));
    paint(clear.canvas, (ctx) => drawHitchButton(ctx, "CLEAR"));
  };
  const showCopy = (label: string) => {
    copyLabel = label;
    paintHitches();
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => {
      copyLabel = "COPY";
      paintHitches();
    }, 1500);
  };
  const report = () => {
    const fx = arcadeFx();
    const r = meter.readout;
    return hitches.report([
      `Arcade hitches: ${options.title()}`,
      `screen ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}x, ${r ? `${r.fps}fps now` : "fps unknown"}`,
      `quality ${fx.quality}, crisp ${fx.crisp}, bloom ${fx.bloom}, weather ${fx.weather}`,
      `build ${options.build ?? "unknown"}, timer ${ticking === undefined ? "off" : "on"}`,
      navigator.userAgent,
    ]);
  };

  // Benchmark: a row that runs it, then a sheet over the game with the results.
  let benchLabel = "BENCHMARK >";
  let benchRunning = false;
  const paintBench = () => {
    size(benchCanvas);
    paint(benchCanvas, (ctx) => drawBenchRow(ctx, benchLabel, benchRunning));
  };
  const showSheet = (text: string) => {
    const sheet = document.createElement("div");
    sheet.style.cssText = "position:fixed;inset:0;z-index:2;display:flex;flex-direction:column;gap:8px;padding:12px;padding-top:max(12px,env(safe-area-inset-top));padding-bottom:max(12px,env(safe-area-inset-bottom));background:rgba(8,10,16,0.94);color:#e6edf3;font:11px/1.35 ui-monospace,Menlo,monospace;touch-action:pan-y;";
    const pre = document.createElement("pre");
    pre.style.cssText = "flex:1;margin:0;overflow:auto;white-space:pre;-webkit-user-select:text;user-select:text;";
    pre.textContent = text;
    const row = document.createElement("div");
    row.style.cssText = "display:flex;gap:8px;";
    const action = (label: string, onClick: (b: HTMLButtonElement) => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.style.cssText = "flex:1;min-height:44px;border:1px solid #2a3348;border-radius:6px;background:#121826;color:#4aa3ff;font:inherit;font-size:13px;";
      b.addEventListener("click", () => onClick(b));
      return b;
    };
    row.append(
      action("Copy", (b) => {
        Promise.resolve()
          .then(() => copyText(text))
          .then(() => (b.textContent = "Copied"), () => (b.textContent = "Copy failed"));
      }),
      action("Close", () => sheet.remove()),
    );
    sheet.append(pre, row);
    // The sheet's touches are its own, not the game's.
    for (const type of ["pointerdown", "touchstart", "touchmove"]) sheet.addEventListener(type, (e) => e.stopPropagation());
    parent.appendChild(sheet);
  };
  benchButton.addEventListener("click", () => {
    const run = options.bench;
    if (!run || benchRunning) return;
    benchRunning = true;
    benchLabel = "BENCHMARK: STARTING";
    paintBench();
    const fx = arcadeFx();
    run((done, total) => {
      benchLabel = `BENCHMARK: ${done}/${total}`;
      paintBench();
    })
      .then(
        (results) => showSheet(benchText(results, [
          `Arcade benchmark: ${options.title()}`,
          `screen ${window.innerWidth}x${window.innerHeight} @${window.devicePixelRatio}x, settings: crisp ${fx.crisp}, taa ${fx.taa}, quality ${fx.quality}`,
          `build ${options.build ?? "unknown"}`,
          navigator.userAgent,
          // Set by the phone app: whether WebKit's near-60 fps cap was lifted.
          ...frameRateNote(),
        ])),
        (e: unknown) => showSheet(`Benchmark failed: ${e instanceof Error ? e.message : String(e)}`),
      )
      .finally(() => {
        benchRunning = false;
        benchLabel = "BENCHMARK >";
        paintBench();
        restart();
      });
  });
  copy.button.addEventListener("click", () => {
    // `then` so a missing clipboard (which throws) shows as a failure too.
    Promise.resolve()
      .then(() => copyText(report()))
      .then(() => showCopy("COPIED"), () => showCopy("FAILED"));
  });
  timer.button.addEventListener("click", () => {
    if (ticking === undefined) {
      tickedAt = performance.now();
      longest = 0;
      beat();
    } else stopTimer();
    // Reports compare like with like.
    hitches.clear();
    paintHitches();
  });
  clear.button.addEventListener("click", () => {
    hitches.clear();
    paintHitches();
  });

  // No frames arrive while hidden, so the time away is not one slow frame.
  const restart = () => {
    meter.reset();
    hitches.reset();
  };
  const onVisibility = restart;
  document.addEventListener("visibilitychange", onVisibility);

  const present = (stats: ProfilerHudStats, width: number) => {
    const fx = arcadeFx();
    if (!fx.perfOverlay) {
      root.style.display = "none";
      stopTimer();
      restart();
      return;
    }
    root.style.display = "flex";
    scale = Math.min(RES, Math.max(1, (width - TAB_W * RES) / HUD_W));
    size(tabCanvas);
    layout();
    if (!fx.perfOpen) return;
    const is3d = stats.calls > 0;
    const h = hudContentH("memory" in performance, is3d) * RES;
    if (panel.height !== h) panel.height = h;
    size(panel);
    paint(panel, (ctx) => meter.draw(ctx, 0, 0, 1, stats));
    passButton.style.display = is3d ? "flex" : "none";
    if (is3d) {
      size(passCanvas);
      paint(passCanvas, (ctx) => drawPassRow(ctx, fx.debug3d));
    }
    paintHitches();
    benchButton.style.display = is3d && options.bench ? "flex" : "none";
    if (is3d && options.bench) paintBench();
  };

  return {
    frame(now, drawMs, stats, width, work) {
      if (arcadeFx().perfOverlay) {
        meter.frame(now, drawMs);
        hitches.frame(now, work, { panelOpen: arcadeFx().perfOpen, timerMs: timerWait(work.tick) });
      }
      present(stats, width);
    },
    redraw(stats, width) {
      restart();
      present(stats, width);
    },
    idle: restart,
    destroy: () => {
      document.removeEventListener("visibilitychange", onVisibility);
      clearTimeout(copyTimer);
      stopTimer();
      root.remove();
    },
  };
}
