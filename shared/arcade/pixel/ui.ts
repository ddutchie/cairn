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
