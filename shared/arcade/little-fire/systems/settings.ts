/**
 * In-game Graphics Settings modal (`G` or controller Options/Menu):
 * live-edits `arcadeFx()` (quality tier, crisp resolution, TAA, TAAU upscale,
 * bloom, vignette, film grain, weather FX, and performance overlay) with full
 * controller, keyboard, and pointer support.
 */
import {
  arcadeFx,
  QUALITY_TIERS,
  setArcadeFx,
  VOLUME_LEVELS,
  type ArcadeFx,
  type CrispLevel,
  type Debug3dView,
  type VignetteLevel,
  type VolumeLevel,
} from "../../pixel/fx-settings";
import { hudFrame, type PixelHud } from "../../pixel/hud";
import { inRect, type Rect } from "../../pixel/ui";

export interface SettingsRowDef {
  id: string;
  label: string;
  value: (fx: ArcadeFx) => string;
  step: (fx: ArcadeFx, dir: 1 | -1) => Partial<ArcadeFx>;
}

const VIGNETTE_LEVELS: readonly VignetteLevel[] = ["off", "soft", "strong"];
const VOLUME_VALUES: readonly VolumeLevel[] = VOLUME_LEVELS.map(([v]) => v);
const volumeLabel = (v: VolumeLevel): string => (VOLUME_LEVELS.find(([k]) => k === v)?.[1] ?? "FULL").toUpperCase();

interface ResolutionMode {
  label: string;
  patch: Partial<ArcadeFx>;
  match: (fx: ArcadeFx) => boolean;
}

/**
 * Display's native whole-pixel scale (2 on Steam Deck 1280×800, 3 on 1080p, 4 on 1440p+),
 * clamped to CrispLevel (2..4). Falls back to 2 when the host doesn't report a screen scale.
 */
function nativeCrisp(): CrispLevel {
  const raw = (globalThis as { __littleFireScreenScale?: number }).__littleFireScreenScale;
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 2) {
    return (raw >= 4 ? 4 : raw >= 3 ? 3 : 2) as CrispLevel;
  }
  return 2;
}

function resolutionModes(): ResolutionMode[] {
  const nat = nativeCrisp();
  const modes: ResolutionMode[] = [
    {
      label: "PIXEL",
      patch: { crisp: 0, res3d: "game", upscale: false },
      match: (fx) => fx.crisp === 0,
    },
    {
      label: "TAAU 67%",
      patch: { crisp: 4, res3d: "full", upscale: true, taa: true },
      match: (fx) => fx.crisp >= 2 && fx.upscale && fx.taa,
    },
    {
      label: "NATIVE",
      patch: { crisp: nat, res3d: "full", upscale: false },
      match: (fx) => fx.crisp === nat && !(fx.upscale && fx.taa),
    },
  ];
  for (const k of [3, 4] as const) {
    if (k <= nat) continue;
    const ratio = (k / nat).toFixed(k % nat === 0 ? 0 : 1);
    modes.push({
      label: `SUPER ${ratio}X`,
      patch: { crisp: k, res3d: "full", upscale: false },
      match: (fx) => fx.crisp === k && !(fx.upscale && fx.taa),
    });
  }
  return modes;
}

function resolutionIndex(modes: readonly ResolutionMode[], fx: ArcadeFx): number {
  const exact = modes.findIndex((m) => m.match(fx));
  if (exact >= 0) return exact;
  // Saved crisp < native (e.g. 2x on a 1080p display): show closest non-pixel mode.
  return modes.findIndex((m) => m.label === "NATIVE");
}

function cycle<T>(list: readonly T[], current: T, dir: 1 | -1): T {
  const idx = list.indexOf(current);
  const start = idx >= 0 ? idx : 0;
  return list[(start + dir + list.length) % list.length];
}

const ALL_GRAPHICS_SETTINGS_ROWS: readonly SettingsRowDef[] = [
  {
    id: "quality",
    label: "QUALITY",
    value: (fx) => fx.quality.toUpperCase(),
    step: (fx, dir) => ({ quality: cycle(QUALITY_TIERS, fx.quality, dir) }),
  },
  {
    id: "crisp",
    label: "RESOLUTION",
    value: (fx) => {
      const modes = resolutionModes();
      return modes[Math.max(0, resolutionIndex(modes, fx))].label;
    },
    step: (fx, dir) => {
      const modes = resolutionModes();
      const idx = Math.max(0, resolutionIndex(modes, fx));
      return modes[(idx + dir + modes.length) % modes.length].patch;
    },
  },
  {
    id: "taa",
    label: "TEMPORAL AA",
    value: (fx) => (fx.taa ? "ON" : "OFF"),
    step: (fx) => (fx.taa && fx.upscale ? { taa: false, upscale: false, crisp: nativeCrisp(), res3d: "full" } : { taa: !fx.taa }),
  },
  {
    id: "bloom",
    label: "BLOOM",
    value: (fx) => (fx.bloom ? "ON" : "OFF"),
    step: (fx) => ({ bloom: !fx.bloom }),
  },
  {
    id: "vignette",
    label: "VIGNETTE",
    value: (fx) => fx.vignette.toUpperCase(),
    step: (fx, dir) => ({ vignette: cycle(VIGNETTE_LEVELS, fx.vignette, dir) }),
  },
  {
    id: "grain",
    label: "FILM GRAIN",
    value: (fx) => (fx.grain ? "ON" : "OFF"),
    step: (fx) => ({ grain: !fx.grain }),
  },
  {
    id: "weather",
    label: "WEATHER FX",
    value: (fx) => (fx.weather ? "ON" : "OFF"),
    step: (fx) => ({ weather: !fx.weather }),
  },
  {
    id: "musicVolume",
    label: "MUSIC",
    value: (fx) => volumeLabel(fx.musicVolume),
    step: (fx, dir) => ({ musicVolume: cycle(VOLUME_VALUES, fx.musicVolume, dir) }),
  },
  {
    id: "ambienceVolume",
    label: "AMBIENCE",
    value: (fx) => volumeLabel(fx.ambienceVolume),
    step: (fx, dir) => ({ ambienceVolume: cycle(VOLUME_VALUES, fx.ambienceVolume, dir) }),
  },
  {
    id: "sfxVolume",
    label: "SFX",
    value: (fx) => volumeLabel(fx.sfxVolume),
    step: (fx, dir) => ({ sfxVolume: cycle(VOLUME_VALUES, fx.sfxVolume, dir) }),
  },
  {
    id: "vibration",
    label: "VIBRATION",
    value: fx => fx.vibration ? "ON" : "OFF",
    step: fx => ({ vibration: !fx.vibration }),
  },
  {
    id: "perfOverlay",
    label: "PERF HUD",
    value: (fx) => (fx.perfOverlay ? "ON" : "OFF"),
    step: (fx) => ({ perfOverlay: !fx.perfOverlay }),
  },
];

/** Rows a host that picks the device's settings itself (Apple TV: `nativeLockedGraphics`) leaves out. */
const HOST_PICKED_ROWS = new Set(["quality", "crisp", "taa", "upscale"]);
const hostPicksGraphics = (globalThis as { nativeLockedGraphics?: boolean }).nativeLockedGraphics === true;

/**
 * The native Mac prototype (`nativeDevicePicker`) can run as one Apple TV: CUSTOM keeps every
 * row; A12, A15 and A19 hand quality and resolution to the host, as the box itself does.
 */
const devicePicker = (globalThis as { nativeDevicePicker?: boolean }).nativeDevicePicker === true;
const DEVICES: readonly (readonly [device: string, label: string])[] = [
  ["custom", "CUSTOM"], ["a12", "A12"], ["a15", "A15"], ["a19", "A19"],
];
const DEVICE_ROW: SettingsRowDef = {
  id: "device",
  label: "DEVICE",
  value: (fx) => DEVICES.find(([d]) => d === fx.device)?.[1] ?? "CUSTOM",
  step: (fx, dir) => {
    const i = Math.max(0, DEVICES.findIndex(([d]) => d === fx.device));
    return { device: DEVICES[(i + dir + DEVICES.length) % DEVICES.length][0] };
  },
};
const UNLOCKED_ROWS: readonly SettingsRowDef[] = devicePicker ? [DEVICE_ROW, ...ALL_GRAPHICS_SETTINGS_ROWS] : ALL_GRAPHICS_SETTINGS_ROWS;
const LOCKED_ROWS: readonly SettingsRowDef[] = UNLOCKED_ROWS.filter(row => !HOST_PICKED_ROWS.has(row.id));
const baseRows = (): readonly SettingsRowDef[] =>
  hostPicksGraphics || (devicePicker && arcadeFx().device !== "custom") ? LOCKED_ROWS : UNLOCKED_ROWS;

/**
 * GPU passes the native renderer can switch off live, to inspect each one (keys match
 * `passOn` in NativeGameView.swift). Bloom and TAA have rows of their own; GI and shadows
 * are modes (`MODE_ROWS`) because their passes replace one another.
 */
export const NATIVE_PASSES: readonly (readonly [key: string, label: string])[] = [
  ["ao", "AO"],
  ["fog", "FOG"],
  ["ssr", "REFLECTIONS"],
  ["grass", "GRASS"],
  ["probes", "LIGHT PROBES"],
  ["dof", "DEPTH OF FIELD"],
];
/** Views the native renderer can show on their own (`passViewFromPayload` in NativeGameView.swift). */
const NATIVE_VIEWS: readonly (readonly [view: Debug3dView, label: string])[] = [
  ["off", "FINAL"],
  ["scene", "LIGHT"],
  ["shadow", "SHADOW"],
  ["ao", "AO"],
  ["gi", "GI"],
  ["ssr", "REFLECTIONS"],
  ["rays", "FOG"],
  ["albedo", "ALBEDO"],
  ["normal", "NORMAL"],
  ["probes", "LIGHT PROBES"],
  ["specocc", "SPEC OCCLUSION"],
];
const VIEW_ROW: SettingsRowDef = {
  id: "passView",
  label: "VIEW",
  value: (fx) => NATIVE_VIEWS.find(([v]) => v === fx.debug3d)?.[1] ?? "FINAL",
  step: (fx, dir) => {
    const i = Math.max(0, NATIVE_VIEWS.findIndex(([v]) => v === fx.debug3d));
    return { debug3d: NATIVE_VIEWS[(i + dir + NATIVE_VIEWS.length) % NATIVE_VIEWS.length][0] };
  },
};
/**
 * A row that picks one of several modes, each a set of native pass keys switched off. Every
 * key the row owns that its mode doesn't list is switched back on.
 */
function modeRow(id: string, label: string, modes: readonly (readonly [name: string, off: readonly string[]])[]): SettingsRowDef {
  const keys = new Set(modes.flatMap(([, off]) => off));
  const current = (fx: ArcadeFx): number =>
    Math.max(0, modes.findIndex(([, off]) => [...keys].every(k => fx.passesOff.includes(k) === off.includes(k))));
  return {
    id,
    label,
    value: (fx) => modes[current(fx)][0],
    step: (fx, dir) => {
      const [, off] = modes[(current(fx) + dir + modes.length) % modes.length];
      return { passesOff: [...fx.passesOff.filter(k => !keys.has(k)), ...off] };
    },
  };
}
/** A buffer drawn small in a corner over the full frame, so every pass keeps running (unlike VIEW). */
const INSETS: readonly (readonly [key: string, label: string])[] = [
  ["off", "OFF"], ["gi", "GI"], ["ao", "AO"], ["bloom", "BLOOM"], ["fog", "FOG"], ["scene", "SSGI SOURCE"],
];
const INSET_ROW: SettingsRowDef = {
  id: "inset",
  label: "INSET",
  value: (fx) => INSETS.find(([k]) => k === fx.inset)?.[1] ?? "OFF",
  step: (fx, dir) => {
    const i = Math.max(0, INSETS.findIndex(([k]) => k === fx.inset));
    return { inset: INSETS[(i + dir + INSETS.length) % INSETS.length][0] };
  },
};
/** GI: ray traced, else screen space (it runs only while RT GI is off), else none. */
const GI_ROW = modeRow("gi", "GI", [["RT", []], ["SS", ["rtgi"]], ["OFF", ["rtgi", "ssgi"]]]);
/** Shadows: ray traced on a checkerboard (half the rays), every ray, or shadow maps. */
const SHADOW_ROW = modeRow("shadows", "SHADOWS", [["RT HALF", []], ["RT FULL", ["checker"]], ["MAPS", ["rtshadows"]]]);
/**
 * SSGI directions a frame: fewer cost less; the per-frame rotation and history fill in the rest.
 * AUTO is one without ray tracing (A12) and three where SSGI only stands in for RT GI.
 */
const SSGI_SLICES_ROW = modeRow("ssgiSlices", "SSGI SLICES", [["AUTO", []], ["3", ["ssgi-3"]], ["2", ["ssgi-2"]], ["1", ["ssgi-1"]]]);
/** One row per pass, so each switches with a single press. */
const PASS_ROWS: readonly SettingsRowDef[] = [
  INSET_ROW,
  VIEW_ROW,
  GI_ROW,
  SSGI_SLICES_ROW,
  SHADOW_ROW,
  ...NATIVE_PASSES.map(([key, label]): SettingsRowDef => ({
    id: `pass-${key}`,
    label,
    value: (fx) => (fx.passesOff.includes(key) ? "OFF" : "ON"),
    step: (fx) => ({ passesOff: fx.passesOff.includes(key) ? fx.passesOff.filter(k => k !== key) : [...fx.passesOff, key] }),
  })),
];
const nativeHost = (): boolean => (globalThis as { nativeGame?: unknown }).nativeGame !== undefined;

/** Which page of the settings the rows show: the GPU passes page is a subtab of GFX. */
export type SettingsPage = "graphics" | "passes";
let page: SettingsPage = "graphics";
export const settingsPage = (): SettingsPage => (showPassesTab() ? page : "graphics");
/** The subtab bar, drawn as two tabs (`drawSettingsRow`); any press flips the page. */
export const PAGE_ROW: SettingsRowDef = {
  id: "page",
  label: "PAGE",
  value: () => (settingsPage() === "passes" ? "GPU PASSES" : "GRAPHICS"),
  step: () => {
    page = page === "passes" ? "graphics" : "passes";
    return {};
  },
};

/** Native hosts with the perf HUD on get the GPU passes subtab: a view picker and a toggle per pass. */
export function showPassesTab(): boolean {
  return arcadeFx().perfOverlay && nativeHost();
}

/** The settings rows on the current page (the subtab bar first when there are two pages). */
export function graphicsSettingsRows(): readonly SettingsRowDef[] {
  if (!showPassesTab()) return baseRows();
  return [PAGE_ROW, ...(page === "passes" ? PASS_ROWS : baseRows())];
}

export interface SettingsCtx {
  readonly W: number;
  readonly H: number;
  readonly hud: PixelHud;
  readonly events: string[];
  showSettings: boolean;
  showSheet: boolean;
  showMap: boolean;
  settingsFocus: number;
  clearMovementInput(): void;
  cancel(): void;
}

export interface SettingsLayout {
  panel: Rect;
  close: Rect;
  rows: (Rect & { def: SettingsRowDef; index: number })[];
  footerY: number;
}

export class SettingsSystem {
  constructor(private readonly ctx: SettingsCtx) {}

  layout(): SettingsLayout {
    const s = this.ctx;
    const f = hudFrame(s.hud, s.W, s.H);
    const availW = f.content.rx - f.content.lx - 12;
    const availH = s.H - s.hud.top - s.hud.bottom - 16;
    const w = Math.max(168, Math.min(244, availW));
    const n = graphicsSettingsRows().length;
    const headerH = 26;
    const footerH = 18;
    const stride = Math.floor((availH - headerH - footerH) / n);
    const gap = stride >= 17 ? 3 : 1;
    const rowH = Math.max(7, Math.min(17, stride - gap));
    const h = Math.min(availH, headerH + n * (rowH + gap) + footerH);
    const x = Math.round(f.content.cx - w / 2);
    const y = s.hud.top + Math.round((s.H - s.hud.top - s.hud.bottom - h) / 2);
    const close: Rect = { x: x + w - 50, y: y + 6, w: 42, h: 15 };
    const rows = graphicsSettingsRows().map((def, index) => ({
      def,
      index,
      x: x + 8,
      y: y + headerH + index * (rowH + gap),
      w: w - 16,
      h: rowH,
    }));
    const footerY = y + h - 13;
    return { panel: { x, y, w, h }, close, rows, footerY };
  }

  toggle(): void {
    const s = this.ctx;
    s.showSettings = !s.showSettings;
    if (s.showSettings) {
      s.showSheet = false;
      s.showMap = false;
      s.clearMovementInput();
      s.cancel();
    }
    s.events.push("panel");
  }

  stepRow(index: number, dir: 1 | -1): void {
    const def = graphicsSettingsRows()[index];
    if (!def) return;
    setArcadeFx(def.step(arcadeFx(), dir));
    this.ctx.events.push("select");
  }

  onDown(x: number, y: number): void {
    const layout = this.layout();
    if (inRect(layout.close, x, y) || !inRect(layout.panel, x, y)) {
      this.toggle();
      return;
    }
    const row = layout.rows.find((r) => inRect(r, x, y));
    if (row) {
      this.ctx.settingsFocus = row.index;
      this.stepRow(row.index, 1);
    }
  }

  onKey(code: string, isDown: boolean): boolean {
    if (!isDown) return true;
    const s = this.ctx;
    if (code === "Escape" || code === "KeyG" || code === "KeyM" || code === "KeyC") {
      this.toggle();
      return true;
    }
    const n = graphicsSettingsRows().length;
    if (code === "ArrowUp" || code === "KeyW") {
      s.settingsFocus = (s.settingsFocus - 1 + n) % n;
      s.events.push("select");
      return true;
    }
    if (code === "ArrowDown" || code === "KeyS") {
      s.settingsFocus = (s.settingsFocus + 1) % n;
      s.events.push("select");
      return true;
    }
    if (code === "ArrowLeft" || code === "KeyA") {
      this.stepRow(s.settingsFocus, -1);
      return true;
    }
    if (code === "ArrowRight" || code === "KeyD" || code === "Space" || code === "Enter") {
      this.stepRow(s.settingsFocus, 1);
      return true;
    }
    return true;
  }
}
