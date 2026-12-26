import { cornerClearance, type CornerSafeInsets } from "./screen-corners";

/**
 * Where a pixel game's HUD must stay clear of, in game pixels: safe-area
 * insets and rounded display corners on mobile, or `NO_HUD` on desktop.
 */
export interface PixelHud {
  top: number;
  bottom: number;
  left: number;
  right: number;
  topLeft: number;
  topRight: number;
  bottomLeft: number;
  bottomRight: number;
}

export const NO_HUD: PixelHud = {
  top: 0,
  bottom: 0,
  left: 0,
  right: 0,
  topLeft: 0,
  topRight: 0,
  bottomLeft: 0,
  bottomRight: 0,
};

export type InputMode = "touch" | "pointer";

/** A HUD row's usable span: text starts at `lx`, ends by `rx`. */
export interface HudRow {
  /** Top of a row pinned to the top edge; for `bottom`, the lowest y a row may reach. */
  y: number;
  lx: number;
  rx: number;
  cx: number;
}

/** Where a game places its HUD; see `hudFrame`. */
export interface HudFrame {
  /** A row hugging the top edge: below the safe top, sides clear of the rounded top corners. */
  top: HudRow;
  /** A row hugging the bottom edge: above the safe bottom, sides clear of the rounded bottom corners. */
  bottom: HudRow;
  /** Anything between the two: clear of the side insets (notch, the Duo's side rail). */
  content: HudRow;
}

/** Breathing room between a HUD edge and its text, in game pixels. */
export const HUD_PAD = 4;

/**
 * The one place a pixel game turns its safe-area insets into HUD positions, so
 * every game clears the rounded corners the same way (rows that hug the top or
 * bottom edge need `topLeft`/`topRight`/`bottomLeft`/`bottomRight`, not just
 * `left`/`right`: with the iPhone Duo unfolded the top inset is tiny and the
 * curve is all that keeps text off the glass). With `NO_HUD` it is a plain
 * 4px margin.
 */
export function hudFrame(hud: PixelHud, W: number, H: number): HudFrame {
  const row = (y: number, l: number, r: number): HudRow => {
    const lx = l + HUD_PAD, rx = W - r - HUD_PAD;
    return { y, lx, rx, cx: Math.round((lx + rx) / 2) };
  };
  return {
    top: row(hud.top + HUD_PAD, hud.topLeft, hud.topRight),
    bottom: row(H - hud.bottom - HUD_PAD, hud.bottomLeft, hud.bottomRight),
    content: row(hud.top + HUD_PAD, hud.left, hud.right),
  };
}

/** Most of the bottom inset is the home indicator, which a full-screen game can draw under. */
export const MAX_BOTTOM_RESERVE = 12;

/** Convert display corner safe insets in dp to game-pixel HUD clearance at scale `k`. */
export function hudFromInsets(s: CornerSafeInsets, k: number): PixelHud {
  const px = (n: number) => Math.ceil(n / Math.max(1, k));
  return {
    top: px(s.top),
    bottom: px(s.bottom),
    left: px(s.left),
    right: px(s.right),
    topLeft: px(s.topLeft),
    topRight: px(s.topRight),
    bottomLeft: px(s.bottomLeft),
    bottomRight: px(s.bottomRight),
  };
}

/** As `hudFromInsets`, for the 3D games: their bottom-right buttons fit under the Duo's side rail, so they only clear the rounded corner. */
export function arcadeHud(s: CornerSafeInsets, k: number): PixelHud {
  return hudFromInsets({ ...s, bottomRight: Math.ceil(cornerClearance(s.bottom)) }, k);
}
