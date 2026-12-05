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
  DEBUG3D_GROUPS,
  QUALITY_TIERS,
  RES3D_LEVELS,
  setArcadeFx,
  DEBUG_OVERLAY_ROWS,
  type Debug3dView,
  type QualityTier,
  type Res3d,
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
 * Building blocks for the side panel, so every page's controls look alike:
 * a titled card, a labelled field, and on/off chips. Styles live in index.html.
 */
export const panel = {
  /** A titled card; `extra` sits at the right of the title. */
  group(title: string, kids: (Node | string)[], extra: (Node | string)[] = []): HTMLElement {
    const el = makeEl();
    return el("section", { className: "group" }, el("h2", {}, el("span", {}, title), ...extra), ...kids);
  },
  /** A label on the left, its control on the right. A dropdown gets ‹ › arrows that step through its options without opening it. */
  field(label: string, control: Node): HTMLElement {
    const el = makeEl();
    if (!(control instanceof HTMLSelectElement)) return el("label", { className: "field" }, el("span", {}, label), control);
    // The text sits beside the stepper, not in a <label>, so name the select directly.
    if (!control.hasAttribute("aria-label")) control.setAttribute("aria-label", label);
    const step = (dir: number, name: string): HTMLButtonElement => {
      const b = el("button", { type: "button", className: "step", textContent: dir < 0 ? "‹" : "›" });
      b.setAttribute("aria-label", `${name} ${label.toLowerCase()}`);
      b.onclick = () => {
        const n = control.options.length;
        if (n < 2) return;
        control.selectedIndex = (control.selectedIndex + dir + n) % n;
        control.dispatchEvent(new Event("change"));
      };
      return b;
    };
    return el("div", { className: "field" }, el("span", {}, label), el("div", { className: "stepper" }, step(-1, "Previous"), control, step(1, "Next")));
  },
  /** A titled row of chips (not `field`: a <label> round several buttons would also click the first). */
  chipRow(title: string, chips: Node): HTMLElement {
    const el = makeEl();
    return el("div", { className: "chip-row" }, el("span", {}, title), chips);
  },
  /** A row of chips. */
  chips(...kids: Node[]): HTMLElement {
    const el = makeEl();
    return el("div", { className: "chips" }, ...kids);
  },
  /** An on/off toggle drawn as a chip. */
  chip(label: string, on: boolean, onFlip: (on: boolean) => void): HTMLButtonElement {
    const el = makeEl();
    const b = el("button", { type: "button", className: "chip" }, label);
    b.setAttribute("aria-pressed", String(on));
    b.onclick = () => {
      const next = b.getAttribute("aria-pressed") !== "true";
      b.setAttribute("aria-pressed", String(next));
      onFlip(next);
    };
    return b;
  },
  select<T extends string>(value: T, options: readonly T[], labels: (v: T) => string, onPick: (v: T) => void): HTMLSelectElement {
    const el = makeEl();
    const s = el("select", {}, ...options.map((v) => el("option", { value: v }, labels(v))));
    s.value = value;
    s.onchange = () => onPick(s.value as T);
    return s;
  },
  /** A select with its options in titled `<optgroup>`s. */
  groupedSelect<T extends string>(value: T, groups: readonly { title: string; views: readonly (readonly [T, string])[] }[], onPick: (v: T) => void): HTMLSelectElement {
    const el = makeEl();
    const s = el("select", {}, ...groups.map((g) => el("optgroup", { label: g.title }, ...g.views.map(([v, label]) => el("option", { value: v }, label)))));
    s.value = value;
    s.onchange = () => onPick(s.value as T);
    return s;
  },
};

/**
 * Mount the View card (size, zoom, touch, Duo cut-out) into the side panel,
 * wiring changes to `onLayout` (size, zoom or Duo cut-out: resize in place,
 * keep state) and `onInputMode` (touch toggles need a fresh sim, so callers
 * rebuild/reload). Pass `onProf` on game pages to add a live Profiler toggle
 * (engine census + span table in the status line) and the Visuals card.
 */
export function mountToolbar(
  optsEl: HTMLElement,
  opts: HarnessOpts,
  onLayout: () => void,
  onInputMode: () => void,
  onProf?: () => void,
): void {
  const sizes = [...HARNESS_SIZES];
  const current = `${opts.w}x${opts.h}`;
  if (!sizes.some(([v]) => v === current)) sizes.push([current, current.replace("x", "×")]);
  const size = panel.select(current, sizes.map(([v]) => v), (v) => sizes.find(([k]) => k === v)![1], (v) => {
    [opts.w, opts.h] = v.split("x");
    onLayout();
  });
  const zoom = panel.select(opts.k, ["1", "2", "3", "4"], (v) => `${v}×`, (v) => {
    opts.k = v;
    onLayout();
  });
  const chip = (key: "touch" | "duo" | "prof", label: string, onChange: () => void) =>
    panel.chip(label, opts[key], (on) => {
      opts[key] = on;
      onChange();
    });

  optsEl.append(
    panel.group("View", [
      panel.field("Size", size),
      panel.field("Zoom", zoom),
      panel.chips(chip("touch", "Touch input", onInputMode), chip("duo", "Duo cut-out", onLayout), ...(onProf ? [chip("prof", "Profiler", onProf)] : [])),
    ]),
  );
  optsEl.hidden = false;
  if (onProf) mountFxToolbar(optsEl);
}

/**
 * Visuals card for game pages: every ArcadeFx switch plus the GPU
 * pass-isolation view and the pixel profiler HUD. Changes apply live (the
 * renderers read the shared setting each frame); no reload, no URL state.
 */
function mountFxToolbar(optsEl: HTMLElement): void {
  const card = (title: string, build: () => Node[]) => {
    const group = panel.group(title, []);
    const body = document.createElement("div");
    body.className = "stack";
    group.append(body);
    optsEl.append(group);
    return () => body.replaceChildren(...build());
  };
  // Visuals holds what a player sets; Debug holds the game's Debug menu.
  const syncs = [card("Visuals", buildFxControls), card("Debug", buildDebugControls)];
  const sync = () => syncs.forEach(f => f());
  sync();
  // Poll cheaply: the card only rebuilds when the serialized setting changes.
  let last = JSON.stringify(arcadeFx());
  setInterval(() => {
    const next = JSON.stringify(arcadeFx());
    if (next !== last) {
      last = next;
      sync();
    }
  }, 500);
}

function buildFxControls(): Node[] {
  const fx = arcadeFx();
  const cap = (v: string) => v[0].toUpperCase() + v.slice(1);
  return [
    panel.field("Quality", panel.select<QualityTier>(fx.quality, QUALITY_TIERS, cap, (v) => setArcadeFx({ quality: v }))),
    panel.field("Vignette", panel.select<VignetteLevel>(fx.vignette, ["off", "soft", "strong"], cap, (v) => setArcadeFx({ vignette: v }))),
    panel.field("Crisp", panel.select<string>(String(fx.crisp), ["0", "2", "4"], (v) => (v === "0" ? "Off" : `${v}×`), (v) => setArcadeFx({ crisp: Number(v) as 0 | 2 | 4 }))),
    panel.field("3D pixels", panel.select<Res3d>(fx.res3d, RES3D_LEVELS, cap, (v) => setArcadeFx({ res3d: v }))),
    panel.chips(
      panel.chip("Bloom", fx.bloom, () => setArcadeFx({ bloom: !arcadeFx().bloom })),
      panel.chip("Grain", fx.grain, () => setArcadeFx({ grain: !arcadeFx().grain })),
      panel.chip("Weather", fx.weather, () => setArcadeFx({ weather: !arcadeFx().weather })),
      panel.chip("TAA", fx.taa, () => setArcadeFx({ taa: !arcadeFx().taa })),
      panel.chip("Upscale", fx.upscale, () => setArcadeFx({ upscale: !arcadeFx().upscale })),
    ),
  ];
}

/** The game's Debug menu: render passes, overlays, sound and time. */
function buildDebugControls(): Node[] {
  const fx = arcadeFx();
  return [
    panel.field("Pass", panel.groupedSelect<Debug3dView>(fx.debug3d, DEBUG3D_GROUPS, (v) => setArcadeFx({ debug3d: v }))),
    panel.chipRow("Overlays", panel.chips(
      panel.chip("Perf overlay", fx.perfOverlay, () => setArcadeFx({ perfOverlay: !arcadeFx().perfOverlay })),
      ...DEBUG_OVERLAY_ROWS.map(([key, label]) => panel.chip(label, fx[key], () => setArcadeFx({ [key]: !arcadeFx()[key] }))),
    )),
    panel.chipRow("Sound", panel.chips(
      panel.chip("Acoustic reflections", fx.acoustics, () => setArcadeFx({ acoustics: !arcadeFx().acoustics })),
    )),
    panel.chipRow("Time", panel.chips(
      panel.chip("Slow motion", fx.slowMotion, () => setArcadeFx({ slowMotion: !arcadeFx().slowMotion })),
      panel.chip("Skip to night", false, () => setArcadeFx({ skipNight: arcadeFx().skipNight + 1 })),
    )),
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
