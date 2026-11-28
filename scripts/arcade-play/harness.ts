/** Typed `document.createElement` helper shared by the harness toolbars. */
type ElFn = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Partial<HTMLElementTagNameMap[K]>,
  ...kids: (Node | string)[]
) => HTMLElementTagNameMap[K];

function makeEl(): ElFn {
  return (tag, props = {}, ...kids) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids);
    return node;
  };
}
import { NO_HUD, type PixelHud } from "@cairn/shared/arcade/pixel/hud";
import {
  arcadeFx,
  DEBUG3D_VIEWS,
  QUALITY_TIERS,
  setArcadeFx,
  type Debug3dView,
  type QualityTier,
  type VignetteLevel,
} from "@cairn/shared/arcade/pixel/fx-settings";

/** Rough iPhone Duo cut-out so HUD placement inside `hudFrame()` can be checked. */
export function hudFor(duo: boolean): PixelHud {
  return duo ? { ...NO_HUD, top: 6, right: 28, topLeft: 10, topRight: 30, bottomLeft: 10, bottomRight: 30 } : NO_HUD;
}

/** Viewport presets shared by the menu and game pages. */
export const HARNESS_SIZES: [string, string][] = [
  ["233x320", "Duo folded (233×320)"],
  ["320x320", "Duo unfolded (320×320)"],
  ["440x320", "Desktop wide (440×320)"],
];

export interface HarnessOpts {
  w: string;
  h: string;
  k: string;
  touch: boolean;
  duo: boolean;
  prof: boolean;
}

/**
 * Mount the Size/Zoom/Touch/Duo toolbar into `optsEl`, wiring changes to
 * `onLayout` (size, zoom or Duo cut-out: resize in place, keep state) and
 * `onInputMode` (touch toggles need a fresh sim, so callers rebuild/reload).
 * Pass `onProf` on game pages to add a live Profiler toggle (engine census +
 * span table in the status line); the menu page omits it.
 */
export function mountToolbar(
  optsEl: HTMLElement,
  opts: HarnessOpts,
  onLayout: () => void,
  onInputMode: () => void,
  onProf?: () => void,
): void {
  const el: ElFn = makeEl();
  const size = el("select", {}, ...HARNESS_SIZES.map(([value, label]) => el("option", { value }, label)));
  const current = `${opts.w}x${opts.h}`;
  if (!HARNESS_SIZES.some(([v]) => v === current)) size.append(el("option", { value: current }, current.replace("x", "×")));
  size.value = current;
  size.onchange = () => {
    [opts.w, opts.h] = size.value.split("x");
    onLayout();
  };

  const zoom = el("select", {}, ...["1", "2", "3", "4"].map((value) => el("option", { value }, `${value}×`)));
  zoom.value = opts.k;
  zoom.onchange = () => {
    opts.k = zoom.value;
    onLayout();
  };

  const check = (key: "touch" | "duo" | "prof", label: string, onChange: () => void) => {
    const box = el("input", { type: "checkbox", checked: opts[key] });
    box.onchange = () => {
      opts[key] = box.checked;
      onChange();
    };
    return el("label", {}, box, label);
  };

  optsEl.append(
    el("label", {}, "Size", size),
    el("label", {}, "Zoom", zoom),
    check("touch", "Touch input", onInputMode),
    check("duo", "Duo cut-out", onLayout),
    ...(onProf ? [check("prof", "Profiler", onProf)] : []),
  );
  optsEl.hidden = false;
  if (onProf) mountFxToolbar(optsEl);
}

/**
 * Visual-settings row for game pages: every ArcadeFx switch plus the GPU
 * pass-isolation view and the pixel profiler HUD. Changes apply live (the
 * renderers read the shared setting each frame); no reload, no URL state.
 */
function mountFxToolbar(optsEl: HTMLElement): void {
  const el: ElFn = makeEl();
  const fxRow = el("span", { id: "fxrow" });
  // Own full-width wrapping row below the viewport controls, so the game
  // canvas never shifts horizontally no matter how many toggles are added.
  fxRow.style.display = "flex";
  fxRow.style.flexWrap = "wrap";
  fxRow.style.flexBasis = "100%";
  fxRow.style.alignItems = "center";
  fxRow.style.gap = "4px 12px";
  fxRow.style.marginTop = "2px";
  fxRow.style.paddingTop = "6px";
  fxRow.style.borderTop = "1px solid #2a3348";
  const sync = () => {
    fxRow.replaceChildren(...buildFxControls(el));
  };
  sync();
  optsEl.append(fxRow);
  // Poll cheaply: the row only rebuilds when the serialized setting changes.
  let last = JSON.stringify(arcadeFx());
  setInterval(() => {
    const next = JSON.stringify(arcadeFx());
    if (next !== last) {
      last = next;
      sync();
    }
  }, 500);
}

function buildFxControls(el: ElFn): (Node | string)[] {
  const fx = arcadeFx();
  const box = (label: string, on: boolean, onFlip: () => void) => {
    const input = el("input", { type: "checkbox", checked: on });
    input.onchange = () => onFlip();
    return el("label", {}, input, label);
  };
  const sel = <T extends string>(value: T, options: readonly T[], labels: (v: T) => string, onPick: (v: T) => void) => {
    const s = el("select", {}, ...options.map((v) => el("option", { value: v }, labels(v))));
    s.value = value;
    s.onchange = () => onPick(s.value as T);
    return s;
  };
  const PASS_LABEL: Record<Debug3dView, string> = {
    off: "Final",
    scene: "Scene",
    depth: "Depth",
    normal: "Normal",
    ao: "GTAO",
    gi: "SSGI",
    ssr: "SSR",
    bloom: "Bloom",
    rays: "Rays",
    shadow: "Shadow",
  };
  const pretty = (v: Debug3dView) => PASS_LABEL[v] ?? v;
  return [
    el("strong", {}, "Visuals"),
    el("label", {}, "Quality:", sel<QualityTier>(fx.quality, QUALITY_TIERS, (v) => v[0].toUpperCase() + v.slice(1), (v) => setArcadeFx({ quality: v }))),
    el("label", {}, "Vig:", sel<VignetteLevel>(fx.vignette, ["off", "soft", "strong"], (v) => v, (v) => setArcadeFx({ vignette: v }))),
    box("Bloom", fx.bloom, () => setArcadeFx({ bloom: !arcadeFx().bloom })),
    box("Grain", fx.grain, () => setArcadeFx({ grain: !arcadeFx().grain })),
    box("Weather", fx.weather, () => setArcadeFx({ weather: !arcadeFx().weather })),
    el("label", {}, "Crisp:", sel<string>(String(fx.crisp), ["0", "2", "4"], (v) => (v === "0" ? "Off" : `${v}×`), (v) => setArcadeFx({ crisp: Number(v) as 0 | 2 | 4 }))),
    box("FPS", fx.showFps, () => setArcadeFx({ showFps: !arcadeFx().showFps })),
    box("HUD", fx.profHud, () => setArcadeFx({ profHud: !arcadeFx().profHud })),
    el("label", {}, "Pass", sel<Debug3dView>(fx.debug3d, DEBUG3D_VIEWS, pretty, (v) => setArcadeFx({ debug3d: v }))),
  ];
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
