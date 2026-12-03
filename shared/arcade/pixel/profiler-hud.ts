/**
 * Pixel-style performance panel for the arcade games, drawn with the same
 * 3×5 glyph font as everything else in-frame:
 *
 *   120FPS (8.3MS)              DRAW:0.5MS
 *   [frame-interval strip: green cells, red X on a dropped frame]
 *   CALLS:243 VERTS:13.3K        GPU:1.2MS     (3D frames only)
 *   [calls bar]                                (3D frames only)
 *   USED:369.6MB  PEAK:458.2MB                 (where the heap is exposed)
 *   [memory-vs-limit bar]
 *
 * FPS and the strip measure the time between presented frames; DRAW is the
 * CPU time spent rendering one. The host feeds `frame()` once per presented
 * frame and calls `reset()` after any intentional gap (hidden, paused).
 * Hardware GPU time uses `EXT_disjoint_timer_query_webgl2` when exposed;
 * elsewhere the cell shows measured GL submit+blit time (`GL:X.XMS`).
 */

import { ADVANCE, FONT, fontSafe, GLYPH_H, GLYPH_W } from "./font";
import { debug3dLabel, type Debug3dView } from "./fx-settings";

export interface ProfilerHudStats {
  /** Exact GL draw calls issued for the frame (shadows + sky + geometry + post). */
  calls: number;
  /** 3D triangles submitted. */
  tris: number;
  /** Hardware GPU frame time in ms (via EXT_disjoint_timer_query_webgl2), or null if unsupported. */
  gpuMs?: number | null;
  /** CPU-side WebGL submit + composite blit time in ms (fallback when timer queries are absent). */
  glMs?: number | null;
}

/** Native panel content size in game pixels (before display scaling). */
export const HUD_W = 174;
export const hudContentH = (hasMem: boolean, is3d: boolean): number => 23 + (is3d ? 13 : 0) + (hasMem ? 10 : 0);

/** Minimal 2D-context surface the HUD draws with (keeps shared DOM-free). */
export interface HudCtx {
  fillStyle: unknown;
  fillRect(x: number, y: number, w: number, h: number): void;
}

/** Full canvas surface (real CanvasRenderingContext2D satisfies this). */
export interface HudCanvas extends HudCtx {
  save(): void;
  restore(): void;
  translate(x: number, y: number): void;
  scale(x: number, y: number): void;
  imageSmoothingEnabled: boolean;
}

const HISTORY = 32;
const BUDGET_MS = 1000 / 60;
/** How often the headline numbers refresh. */
const WINDOW_MS = 500;

const BG = "rgba(8,10,16,0.88)";
const EDGE = "#2a3348";
const TRACK = "#1a2130";
const GREEN = "#7ce38b";
const GREEN_DIM = "#2f7a3d";
const RED = "#f14c4c";
const RED_DK = "#7a2020";
const BLUE = "#4aa3ff";
const AMBER = "#ffb02e";
const GRAY = "#9aa4b2";
const INK = "#e6edf3";

function text(
  ctx: HudCtx,
  s: string,
  x: number,
  y: number,
  color: string,
): void {
  ctx.fillStyle = color;
  const safe = fontSafe(s);
  for (let i = 0; i < safe.length; i++) {
    const bits = FONT[safe[i]] ?? FONT["?"];
    const gx = x + i * ADVANCE;
    for (let r = 0; r < GLYPH_H; r++) {
      for (let c = 0; c < GLYPH_W; c++) {
        if (bits[r * GLYPH_W + c] === "1") ctx.fillRect(gx + c, y + r, 1, 1);
      }
    }
  }
}

const MB = (b: number): string => `${(b / 1048576).toFixed(1)}MB`;
const KV = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}K` : `${n}`);

/** Colour for an average frame interval: smooth, under 60, or under 30 fps. */
export function frameColor(intervalMs: number | null): string {
  if (intervalMs == null) return GRAY;
  if (intervalMs <= BUDGET_MS * 1.2) return GREEN;
  return intervalMs <= (1000 / 30) * 1.05 ? AMBER : RED;
}

export interface FrameReadout {
  fps: number;
  /** Mean time between presented frames. */
  intervalMs: number;
  /** Mean CPU time spent drawing one frame. */
  drawMs: number;
}

export class ProfilerHud {
  private hist = new Float32Array(HISTORY);
  private head = 0;
  private filled = 0;
  private last: number | null = null;
  private sumInterval = 0;
  private sumDraw = 0;
  private count = 0;
  private peakMem = 0;
  /** Averages over the last window; null until the first one completes. */
  readout: FrameReadout | null = null;

  /** Record one presented frame: its timestamp and the CPU time spent drawing it. */
  frame(now: number, drawMs: number): void {
    const last = this.last;
    this.last = now;
    if (last == null) return;
    const interval = now - last;
    if (interval <= 0) return;
    this.hist[this.head] = interval;
    this.head = (this.head + 1) % HISTORY;
    if (this.filled < HISTORY) this.filled++;
    this.sumInterval += interval;
    this.sumDraw += drawMs;
    this.count++;
    if (this.sumInterval >= WINDOW_MS) {
      const intervalMs = this.sumInterval / this.count;
      this.readout = { fps: Math.round(1000 / intervalMs), intervalMs, drawMs: this.sumDraw / this.count };
      this.sumInterval = this.sumDraw = this.count = 0;
    }
  }

  /** Forget the previous frame, so a pause is not counted as one long frame. */
  reset(): void {
    this.last = null;
    this.sumInterval = this.sumDraw = this.count = 0;
  }

  draw(ctx: HudCanvas, x: number, y: number, s: number, stats: ProfilerHudStats): void {
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    const is3d = stats.calls > 0;
    const H = hudContentH(!!mem, is3d);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(Math.round(x), Math.round(y));
    if (s !== 1) ctx.scale(s, s);
    const W = HUD_W;
    const right = (t: string, ty: number, color: string) => text(ctx, t, W - 3 - (t.length * ADVANCE - 1), ty, color);
    const r = this.readout;
    x = 0;
    y = 0;
    ctx.fillStyle = BG;
    ctx.fillRect(x, y, W, H);
    ctx.fillStyle = EDGE;
    ctx.fillRect(x, y, W, 1);
    ctx.fillRect(x, y + H - 1, W, 1);
    ctx.fillRect(x, y, 1, H);
    ctx.fillRect(x + W - 1, y, 1, H);
    let cy = y + 3;
    text(ctx, r ? `${r.fps}FPS (${r.intervalMs.toFixed(1)}MS)` : "--FPS", x + 3, cy, frameColor(r?.intervalMs ?? null));
    right(r ? `DRAW:${r.drawMs.toFixed(1)}MS` : "DRAW:--", cy, INK);
    cy += 8;
    // Frame-history strip: 4×6 cells, red X when a frame busts the budget.
    for (let i = 0; i < HISTORY; i++) {
      // Oldest first: the ring only starts at `head` once it has wrapped.
      const v = this.hist[this.filled < HISTORY ? i : (this.head + i) % HISTORY];
      const cx = x + 3 + i * 5;
      if (i >= this.filled || v <= 0) {
        ctx.fillStyle = TRACK;
        ctx.fillRect(cx, cy, 4, 6);
      } else if (v > BUDGET_MS * 1.2) {
        ctx.fillStyle = RED;
        ctx.fillRect(cx, cy, 4, 6);
        ctx.fillStyle = RED_DK;
        ctx.fillRect(cx, cy, 1, 1);
        ctx.fillRect(cx + 3, cy, 1, 1);
        ctx.fillRect(cx + 1, cy + 2, 2, 2);
        ctx.fillRect(cx, cy + 5, 1, 1);
        ctx.fillRect(cx + 3, cy + 5, 1, 1);
      } else {
        ctx.fillStyle = v > BUDGET_MS * 1.08 ? GREEN_DIM : GREEN;
        ctx.fillRect(cx, cy, 4, 6);
      }
    }
    cy += 9;
    if (is3d) {
      text(ctx, `CALLS:${stats.calls} VERTS:${KV(stats.tris * 3)}`, x + 3, cy, INK);
      const timed = (label: string, ms: number, ok: string) =>
        right(`${label}:${ms.toFixed(1)}MS`, cy, ms > BUDGET_MS ? RED : ms > BUDGET_MS * 0.7 ? AMBER : ok);
      if (stats.gpuMs != null && Number.isFinite(stats.gpuMs)) timed("GPU", stats.gpuMs, GREEN);
      else if (stats.glMs != null && Number.isFinite(stats.glMs)) timed("GL", stats.glMs, BLUE);
      cy += 7;
      ctx.fillStyle = TRACK;
      ctx.fillRect(x + 3, cy, W - 6, 3);
      ctx.fillStyle = BLUE;
      ctx.fillRect(x + 3, cy, Math.round((W - 6) * Math.min(1, stats.calls / 256)), 3);
      cy += 6;
    }
    if (mem) {
      const used = mem.usedJSHeapSize;
      if (used > this.peakMem) this.peakMem = used;
      text(ctx, `USED:${MB(used)} PEAK:${MB(this.peakMem)}`, x + 3, cy, AMBER);
      cy += 7;
      ctx.fillStyle = TRACK;
      ctx.fillRect(x + 3, cy, W - 6, 3);
      ctx.fillStyle = AMBER;
      const frac = mem.jsHeapSizeLimit > 0 ? Math.min(1, used / mem.jsHeapSizeLimit) : 0;
      ctx.fillRect(x + 3, cy, Math.round((W - 6) * frac), 3);
    }
    ctx.restore();
  }
}

/** Native size of the edge tab: the frame rate and a chevron. */
export const TAB_W = 26;
export const TAB_H = 13;
/** Native height of the render-pass row under the panel (3D only). */
export const PASS_H = 11;

/** Native size of the hitch row under the pass row: a count and three buttons. */
export const HITCH_H = 11;
export const HITCH_BTN_W = 38;
export const HITCH_LABEL_W = HUD_W - HITCH_BTN_W * 3;

export function drawHitchLabel(ctx: HudCtx, count: number): void {
  box(ctx, HITCH_LABEL_W, HITCH_H);
  ctx.fillStyle = EDGE;
  ctx.fillRect(0, 0, 1, HITCH_H);
  text(ctx, `HITCHES: ${count}`, 3, 3, count ? AMBER : INK);
}

export function drawHitchButton(ctx: HudCtx, label: string): void {
  box(ctx, HITCH_BTN_W, HITCH_H);
  ctx.fillStyle = EDGE;
  ctx.fillRect(0, 0, 1, HITCH_H);
  text(ctx, label, Math.round((HITCH_BTN_W - (label.length * ADVANCE - 1)) / 2), 3, BLUE);
}

/** The benchmark row under the hitch row: a label, amber while it runs. */
export function drawBenchRow(ctx: HudCtx, label: string, running: boolean): void {
  box(ctx, HUD_W, PASS_H);
  ctx.fillStyle = EDGE;
  ctx.fillRect(0, 0, 1, PASS_H);
  text(ctx, label, 3, 3, running ? AMBER : BLUE);
}

function box(ctx: HudCtx, w: number, h: number): void {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = EDGE;
  ctx.fillRect(0, 0, w, 1);
  ctx.fillRect(0, h - 1, w, 1);
  ctx.fillRect(w - 1, 0, 1, h);
}

export function drawPerfTab(ctx: HudCtx, readout: FrameReadout | null, open: boolean): void {
  box(ctx, TAB_W, TAB_H);
  const fps = readout ? `${Math.min(9999, readout.fps)}` : "--";
  text(ctx, fps, 3, 4, frameColor(readout?.intervalMs ?? null));
  text(ctx, open ? "<" : ">", TAB_W - 6, 4, INK);
}

export function drawPassRow(ctx: HudCtx, pass: string): void {
  box(ctx, HUD_W, PASS_H);
  ctx.fillStyle = EDGE;
  ctx.fillRect(0, 0, 1, PASS_H);
  text(ctx, `PASS: ${debug3dLabel(pass as Debug3dView).toUpperCase()}`, 3, 3, pass === "off" ? INK : AMBER);
  text(ctx, ">", HUD_W - 6, 3, INK);
}
