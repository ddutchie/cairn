/**
 * Pure UI geometry and shared HUD/prompt option types for Cairn Arcade.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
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
  pad?: number;
  h?: number;
}

export interface CompassMarker {
  x: number;
  y: number;
  label: string;
  col: string;
  hot?: boolean;
  near?: boolean;
  showLabel?: boolean;
}

export interface CompassCam {
  ex: number;
  ey: number;
  fx: number;
  fy: number;
  rx: number;
  ry: number;
}
