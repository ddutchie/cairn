/**
 * Pure UI geometry, ticker timing, and shared HUD/prompt option types for Cairn Arcade.
 */

import { textWidth } from "./font";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const TICKER_HOLD_START = 40;
export const TICKER_HOLD_END = 45;
export const TICKER_PX_PER_FRAME = 0.5;

/** Frames a message needs to display and scroll cleanly from start to end inside `visiblePx`. */
export function tickerDuration(text: string, visiblePx: number, baseFrames = 160): number {
  const over = textWidth(text) - Math.max(8, visiblePx);
  if (over <= 0) return baseFrames;
  return Math.max(baseFrames, TICKER_HOLD_START + Math.ceil(over / TICKER_PX_PER_FRAME) + TICKER_HOLD_END);
}

/** Horizontal scroll offset (in base text pixels) for a news-ticker message at `elapsed` frames. */
export function tickerOffset(text: string, visiblePx: number, elapsed: number, calm = false, loop = false): number {
  const over = textWidth(text) - Math.max(8, visiblePx);
  if (over <= 0) return 0;
  const slide = over / TICKER_PX_PER_FRAME;
  const total = TICKER_HOLD_START + slide + TICKER_HOLD_END;
  const t = loop ? ((elapsed % total) + total) % total : Math.max(0, Math.min(total, elapsed));
  if (calm) return t < total / 2 ? 0 : over;
  if (t <= TICKER_HOLD_START) return 0;
  if (t >= TICKER_HOLD_START + slide) return over;
  return (t - TICKER_HOLD_START) * TICKER_PX_PER_FRAME;
}

/** Hit-test a rectangle with optional symmetric padding. */
export function inRect(r: Rect, x: number, y: number, pad = 0): boolean {
  return x >= r.x - pad && x < r.x + r.w + pad && y >= r.y - pad && y < r.y + r.h + pad;
}

/** Multiply a `#rrggbb` hex colour's channels by `factor` (clamped `0..255`). */
export function shadeHex(hex: string, factor: number): string {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return hex;
  const n = parseInt(clean, 16);
  const c = (shift: number) => Math.max(0, Math.min(255, Math.round(((n >> shift) & 255) * factor)));
  return `#${((c(16) << 16) | (c(8) << 8) | c(0)).toString(16).padStart(6, "0")}`;
}

export interface PillOpts {
  bg?: string;
  fg?: string;
  border?: string;
  alpha?: number;
  borderAlpha?: number;
  active?: boolean;
  activeBg?: string;
  activeFg?: string;
  textY?: number;
}

export interface ActionPillOpts {
  bg?: string;
  fg?: string;
  subFg?: string;
  border?: string;
  keyBadge?: string | null;
  alpha?: number;
}

export type BevelBtnShape = "chamfer" | "pill" | "dome";

export interface BevelBtnOpts {
  shape?: BevelBtnShape;
  bg?: string;
  accent?: string;
  fg?: string;
  subFg?: string;
  subLabel?: string | null;
  keyBadge?: string | null;
  depth?: number;
  active?: boolean;
  disabled?: boolean;
  pulse?: boolean;
  alpha?: number;
  textY?: number;
}

export interface BevelPanelOpts {
  bg?: string;
  border?: string;
  accentBar?: string;
  cut?: number;
  shadow?: boolean;
  alpha?: number;
}

export interface SpeechOpts {
  bg?: string;
  fg?: string;
  border?: string;
  alpha?: number;
  borderAlpha?: number;
  maxChars?: number;
  maxWidth?: number;
  elapsed?: number;
  calm?: boolean;
  loop?: boolean;
  pad?: number;
  h?: number;
}

export interface BannerTickerOpts {
  elapsed?: number;
  calm?: boolean;
  loop?: boolean;
  lx?: number;
  rx?: number;
  /** How far across the band goes, when not the painter's whole width. */
  across?: number;
}

export interface CompassMarker {
  x: number;
  y: number;
  label: string;
  col: string;
  hot?: boolean;
  near?: boolean;
  /** Draw last with a backed label, even inside the usual proximity cutoff. */
  priority?: boolean;
  showLabel?: boolean;
}

/** How far right of the way the camera faces an offset lies, in radians. */
export const compassAngle = (cam: Pick<CompassCam, "fx" | "fy" | "rx" | "ry">, dx: number, dy: number): number =>
  dx === 0 && dy === 0 ? 0 : Math.atan2(dx * cam.rx + dy * cam.ry, dx * cam.fx + dy * cam.fy);

export interface CompassCam {
  ex: number;
  ey: number;
  fx: number;
  fy: number;
  rx: number;
  ry: number;
}
