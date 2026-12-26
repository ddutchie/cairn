/**
 * Fits a pixel-art game grid to a screen at a whole number of device pixels
 * per game pixel, so every game pixel is the same size on screen.
 *
 * The old fit kept the grid 320 rows tall and stretched it by whatever ratio
 * the window gave: 2.5× on a Steam Deck (1280×800), so game pixels came out
 * 2 and 3 screen pixels wide in turn. This picks the grid from the screen's
 * real (device) pixels instead: the row count closest to the design height
 * that divides the screen evenly, a little over the target preferred to a
 * little under. Pure; no DOM.
 *
 *   Steam Deck 1280×800 @1      → 640×400 at 2×
 *   1080p, or 1536×864 @1.25    → 640×360 at 3×
 *   1440p                       → 640×360 at 4×
 *   4K                          → 548×308 at 7×
 *   5K (2560×1440 @2)           → 568×320 at 9×
 *   MacBook Pro 14 (1512×982 @2) → 504×327 at 6×
 */

export interface ScreenFit {
  /** Game grid, in game pixels. */
  gw: number;
  gh: number;
  /**
   * Device pixels per game pixel. A whole number when `exact`; otherwise the
   * old fractional fit, for a box too small for any whole number.
   */
  k: number;
  exact: boolean;
  /** CSS pixels per game pixel (`k / dpr`), for safe-area insets and input. */
  cssScale: number;
  /** The canvas box inside its container, in CSS pixels, on whole device pixels. */
  cssW: number;
  cssH: number;
  left: number;
  top: number;
}

interface Axis {
  /** Game pixels the design is drawn for along the fitted axis. */
  target: number;
  /** Fewest game pixels allowed along the fitted axis. */
  min: number;
  /** Most game pixels along the fitted axis; past it the grid is boxed in. */
  max: number;
  /** Fewest and most game pixels along the other axis. */
  crossMin: number;
  crossMax: number;
}

/** Landscape fits the height (the 3D view keeps its vertical field of view, so rows only add detail). */
export const LANDSCAPE_FIT: Axis = { target: 320, min: 288, max: 480, crossMin: 180, crossMax: 960 };
/** Portrait fits the width, as the phone layout was designed at 233 columns. The tallest phones are 21:9. */
export const PORTRAIT_FIT: Axis = { target: 233, min: 200, max: 300, crossMin: 320, crossMax: 640 };

/** Under the target costs twice as much as over: fewer rows than the design squeezes the HUD. */
function cost(g: number, target: number): number {
  return g >= target ? g - target : 2 * (target - g);
}

/** The whole-number scale whose grid lands nearest the target, or 0 if none fits. */
export function pickScale(main: number, cross: number, axis: Axis): number {
  let best = 0;
  let bestCost = Infinity;
  for (let k = 1; ; k++) {
    const g = Math.floor(main / k);
    if (g < axis.min) break;
    if (Math.floor(cross / k) < axis.crossMin) break;
    const c = cost(g, axis.target);
    if (c < bestCost) {
      best = k;
      bestCost = c;
    }
  }
  return best;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Fit a grid to a box `cssW`×`cssH` CSS pixels at `dpr` device pixels per CSS
 * pixel (`window.devicePixelRatio`).
 */
export function fitScreen(cssW: number, cssH: number, dpr: number): ScreenFit {
  const ratio = dpr > 0 && Number.isFinite(dpr) ? dpr : 1;
  const W = Math.max(1, Math.round(cssW * ratio));
  const H = Math.max(1, Math.round(cssH * ratio));
  const portrait = H > W;
  const axis = portrait ? PORTRAIT_FIT : LANDSCAPE_FIT;
  const main = portrait ? W : H;
  const cross = portrait ? H : W;
  const k = pickScale(main, cross, axis);
  if (k > 0) {
    const gMain = Math.min(Math.floor(main / k), axis.max);
    const gCross = Math.min(Math.floor(cross / k), axis.crossMax);
    const gw = portrait ? gMain : gCross;
    const gh = portrait ? gCross : gMain;
    return place(gw, gh, k, true, W, H, ratio);
  }
  return fractionalFit(W, H, ratio);
}

/** The old fit: a fixed design size stretched by whatever ratio the box allows. */
function fractionalFit(W: number, H: number, dpr: number): ScreenFit {
  let gw: number;
  let gh: number;
  if (H > W) {
    gw = PORTRAIT_FIT.target;
    gh = Math.round(clamp(Math.round(gw * (H / W)), PORTRAIT_FIT.crossMin, PORTRAIT_FIT.crossMax));
  } else {
    gh = LANDSCAPE_FIT.target;
    gw = Math.round(clamp(Math.round(gh * (W / H)), LANDSCAPE_FIT.crossMin, LANDSCAPE_FIT.crossMax));
  }
  const k = Math.min(W / gw, H / gh);
  return place(gw, gh, k, false, W, H, dpr);
}

/** Centre the canvas on whole device pixels, so its edges never land mid-pixel. */
function place(gw: number, gh: number, k: number, exact: boolean, W: number, H: number, dpr: number): ScreenFit {
  const dw = exact ? gw * k : Math.round(gw * k);
  const dh = exact ? gh * k : Math.round(gh * k);
  return {
    gw,
    gh,
    k,
    exact,
    cssScale: k / dpr,
    cssW: dw / dpr,
    cssH: dh / dpr,
    left: Math.floor((W - dw) / 2) / dpr,
    top: Math.floor((H - dh) / 2) / dpr,
  };
}
