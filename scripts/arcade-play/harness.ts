/** Shared viewport, input and console helpers for the arcade play harness. */
import { NO_HUD, type PixelHud } from "@cairn/shared/arcade/pixel/hud";

/** Rough iPhone Duo cut-out so HUD placement inside `hudFrame()` can be checked. */
export function hudFor(duo: boolean): PixelHud {
  return duo ? { ...NO_HUD, top: 6, right: 28, topLeft: 10, topRight: 30, bottomLeft: 10, bottomRight: 30 } : NO_HUD;
}

/** Expose `sim`, `ren`, `paused`, `measure(n)` and `calls()` on `window` for console inspection. */
export function attachWindowTools(getSim: () => any, getRen: () => any): void {
  const win = window as any;
  Object.defineProperties(win, {
    sim: { configurable: true, enumerable: true, get: getSim },
    ren: { configurable: true, enumerable: true, get: getRen },
  });
  win.paused = false;

  /** Average draw time over `n` frames, advancing only the clock (pause first for a still scene). */
  win.measure = (n = 60): number => {
    const sim = getSim();
    const ren = getRen();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) {
      sim.t++;
      ren.draw();
    }
    return (performance.now() - t0) / n;
  };

  /** Surface calls made by one frame: the Skia cost on mobile follows this count. */
  win.calls = (): Record<string, number> => {
    const ren = getRen();
    const sf = ren.surface, counts: Record<string, number> = {}, orig: Record<string, any> = {};
    for (const k of Object.getOwnPropertyNames(Object.getPrototypeOf(sf))) {
      if (!k.startsWith("draw") || typeof sf[k] !== "function") continue;
      orig[k] = sf[k];
      sf[k] = function (...a: unknown[]) {
        counts[k] = (counts[k] ?? 0) + 1;
        return orig[k].apply(this, a);
      };
    }
    ren.draw();
    for (const k in orig) sf[k] = orig[k];
    return counts;
  };
}

export interface CanvasInputOpts {
  getSize: () => { W: number; H: number };
  isTouch: () => boolean;
  down: (x: number, y: number) => void;
  move: (x: number, y: number, dx: number, dy: number) => void;
  up: () => void;
  cancel: () => void;
  setKey: (code: string, down: boolean) => boolean;
}

/** Route canvas pointer/touch and keyboard events to the active sim/menu. */
export function bindCanvasInput(canvas: HTMLCanvasElement, opts: CanvasInputOpts): void {
  const pos = (e: PointerEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    const { W, H } = opts.getSize();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };

  // As in the apps: touch moves are drags with deltas; a desktop pointer also moves while hovering.
  let prev: number[] | null = null;
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture(e.pointerId);
    const [x, y] = (prev = pos(e));
    opts.down(x, y);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (opts.isTouch() && !e.buttons) return;
    const [x, y] = pos(e);
    opts.move(x, y, prev ? x - prev[0] : 0, prev ? y - prev[1] : 0);
    prev = [x, y];
  });
  canvas.addEventListener("pointerup", () => opts.up());
  // An orientation change can cancel the drag instead of ending it: let go without committing a tap where the game can.
  canvas.addEventListener("pointercancel", () => opts.cancel());

  // Keys the game took; their auto-repeats are swallowed too (so a held arrow never scrolls the page).
  const heldKeys = new Set<string>();
  addEventListener("keydown", (e) => {
    if (e.repeat) {
      if (heldKeys.has(e.code)) e.preventDefault();
      return;
    }
    if (opts.setKey(e.code, true)) {
      heldKeys.add(e.code);
      e.preventDefault();
    }
  });
  addEventListener("keyup", (e) => {
    heldKeys.delete(e.code);
    opts.setKey(e.code, false);
  });
}
