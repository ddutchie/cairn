/**
 * Pixel-style GPU profiler HUD for the 3D arcade games, drawn with the same
 * 3×5 glyph font as everything else in-frame so it upscales chunky with the
 * game (no crisp DOM text). Layout mirrors a classic engine profiler:
 *
 *   60FPS (16.7MS)              GPU: --MS
 *   [frame-history strip: green cells, red X when over budget]
 *   DRAW CALLS:243      VERTS:13.3K
 *   [calls bar]
 *   USED:369.6MB  PEAK:458.2MB
 *   [memory-vs-limit bar]
 *
 * The host feeds one sample per presented frame (`frame()`); the backend
 * draws with per-frame render stats (`draw()`). Hardware GPU time uses
 * `EXT_disjoint_timer_query_webgl2` when exposed; on WKWebView/Safari where
 * timer queries are absent, the cell falls back to measured GL submit+blit
 * time (`GL: X.XMS`).
 */

import { ADVANCE, FONT, fontSafe, GLYPH_H, GLYPH_W } from "./font";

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

/** Native HUD content size in game pixels (before integer display scaling). */
export const HUD_W = 174;
export const hudContentH = (hasMem: boolean): number => (hasMem ? 46 : 36);
/** Integer glyph scale for a display width: 2× once the game is ≥360px wide. */
export const hudScaleFor = (cssW: number): number => (cssW >= 360 ? 2 : 1);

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

export class ProfilerHud {
  private hist = new Float32Array(HISTORY);
  private head = 0;
  private filled = 0;
  private emaMs = 16.7;
  private peakMem = 0;

  /** Record one presented frame (call after present/blt, with CPU draw ms). */
  frame(dtMs: number): void {
    this.hist[this.head] = dtMs;
    this.head = (this.head + 1) % HISTORY;
    if (this.filled < HISTORY) this.filled++;
    this.emaMs += (Math.min(dtMs, 100) - this.emaMs) * 0.08;
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
    if (mem && mem.usedJSHeapSize > this.peakMem) this.peakMem = mem.usedJSHeapSize;
  }

  draw(ctx: HudCanvas, x: number, y: number, s: number, stats: ProfilerHudStats): void {
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    const H = hudContentH(!!mem);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(Math.round(x), Math.round(y));
    if (s !== 1) ctx.scale(s, s);
    const W = HUD_W;
    const fps = Math.round(1000 / Math.max(0.01, this.emaMs));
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
    text(ctx, `${fps}FPS (${this.emaMs.toFixed(1)}MS)`, x + 3, cy, GREEN);
    let gpuText = "GPU: --MS";
    let gpuCol = GRAY;
    if (stats.gpuMs != null && Number.isFinite(stats.gpuMs)) {
      gpuText = `GPU:${stats.gpuMs.toFixed(1)}MS`;
      gpuCol = stats.gpuMs > BUDGET_MS ? RED : stats.gpuMs > BUDGET_MS * 0.7 ? AMBER : GREEN;
    } else if (stats.glMs != null && Number.isFinite(stats.glMs)) {
      gpuText = `GL:${stats.glMs.toFixed(1)}MS`;
      gpuCol = stats.glMs > BUDGET_MS ? RED : stats.glMs > BUDGET_MS * 0.7 ? AMBER : BLUE;
    }
    text(ctx, gpuText, x + W - 3 - (gpuText.length * ADVANCE - 1), cy, gpuCol);
    cy += 8;
    // Frame-history strip: 4×6 cells, red X when a frame busts the budget.
    for (let i = 0; i < HISTORY; i++) {
      const v = this.hist[(this.head + i) % HISTORY];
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
        ctx.fillStyle = v > BUDGET_MS ? GREEN_DIM : GREEN;
        ctx.fillRect(cx, cy, 4, 6);
      }
    }
    cy += 9;
    text(ctx, `DRAW CALLS:${stats.calls}`, x + 3, cy, INK);
    const vt = `VERTS:${KV(stats.tris * 3)}`;
    text(ctx, vt, x + W - 3 - (vt.length * ADVANCE - 1), cy, INK);
    cy += 7;
    ctx.fillStyle = TRACK;
    ctx.fillRect(x + 3, cy, W - 6, 3);
    ctx.fillStyle = BLUE;
    ctx.fillRect(x + 3, cy, Math.round((W - 6) * Math.min(1, stats.calls / 256)), 3);
    cy += 6;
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
