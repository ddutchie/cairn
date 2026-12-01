/**
 * The arcade performance overlay: a tab on the left edge, halfway down, showing
 * the frame rate. Clicking it slides out the panel. One DOM implementation for
 * the desktop screen, the phone WebView and the `arcade:play` harness.
 */

import { arcadeFx, DEBUG3D_VIEWS, type ArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { drawPassRow, drawPerfTab, hudContentH, HUD_W, PASS_H, ProfilerHud, TAB_H, TAB_W, type ProfilerHudStats } from "@cairn/shared/arcade/pixel/profiler-hud";

/** Backing pixels per game pixel; the CSS size shrinks on narrow screens. */
const RES = 2;
const SLIDE = "180ms ease";

export interface PerfOverlay {
  /** Call once per presented frame. `width` is the space the game has, in CSS px. */
  frame(now: number, drawMs: number, stats: ProfilerHudStats, width: number): void;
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

export function mountPerfOverlay(parent: HTMLElement, onPatch: (patch: Partial<ArcadeFx>) => void): PerfOverlay {
  const meter = new ProfilerHud();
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
  column.append(panel, passButton);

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
    const i = DEBUG3D_VIEWS.indexOf(arcadeFx().debug3d);
    onPatch({ debug3d: DEBUG3D_VIEWS[(i + 1) % DEBUG3D_VIEWS.length] });
  });

  // No frames arrive while hidden, so the time away is not one slow frame.
  const onVisibility = () => meter.reset();
  document.addEventListener("visibilitychange", onVisibility);

  const present = (stats: ProfilerHudStats, width: number) => {
    const fx = arcadeFx();
    if (!fx.perfOverlay) {
      root.style.display = "none";
      meter.reset();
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
  };

  return {
    frame(now, drawMs, stats, width) {
      if (arcadeFx().perfOverlay) meter.frame(now, drawMs);
      present(stats, width);
    },
    redraw(stats, width) {
      meter.reset();
      present(stats, width);
    },
    idle: () => meter.reset(),
    destroy: () => {
      document.removeEventListener("visibilitychange", onVisibility);
      root.remove();
    },
  };
}
