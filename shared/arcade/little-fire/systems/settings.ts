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

const CRISP_LEVELS: readonly CrispLevel[] = [0, 2, 4];
const VIGNETTE_LEVELS: readonly VignetteLevel[] = ["off", "soft", "strong"];
const VOLUME_VALUES: readonly VolumeLevel[] = VOLUME_LEVELS.map(([v]) => v);
const volumeLabel = (v: VolumeLevel): string => (VOLUME_LEVELS.find(([k]) => k === v)?.[1] ?? "FULL").toUpperCase();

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
    value: (fx) => (fx.crisp === 4 ? "4X" : fx.crisp === 2 ? "2X" : "1X"),
    step: (fx, dir) => ({ crisp: cycle(CRISP_LEVELS, fx.crisp, dir) }),
  },
  {
    id: "taa",
    label: "TEMPORAL AA",
    value: (fx) => (fx.taa ? "ON" : "OFF"),
    step: (fx) => ({ taa: !fx.taa }),
  },
  {
    id: "upscale",
    label: "UPSCALE (TAAU)",
    value: (fx) => (!fx.taa || !fx.crisp ? (fx.upscale ? "ON (NEEDS 2X+TAA)" : "OFF") : fx.upscale ? "ON" : "OFF"),
    step: (fx) => ({ upscale: !fx.upscale }),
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
    id: "perfOverlay",
    label: "PERF HUD",
    value: (fx) => (fx.perfOverlay ? "ON" : "OFF"),
    step: (fx) => ({ perfOverlay: !fx.perfOverlay }),
  },
];

/** Rows a host that picks the device's settings itself (Apple TV: `nativeLockedGraphics`) leaves out. */
const HOST_PICKED_ROWS = new Set(["quality", "crisp", "taa", "upscale"]);
const hostPicksGraphics = (globalThis as { nativeLockedGraphics?: boolean }).nativeLockedGraphics === true;

export const GRAPHICS_SETTINGS_ROWS: readonly SettingsRowDef[] = hostPicksGraphics
  ? ALL_GRAPHICS_SETTINGS_ROWS.filter(row => !HOST_PICKED_ROWS.has(row.id))
  : ALL_GRAPHICS_SETTINGS_ROWS;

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
    const n = GRAPHICS_SETTINGS_ROWS.length;
    const rowH = availH >= 220 ? 17 : 14;
    const gap = 3;
    const headerH = 26;
    const footerH = 18;
    const h = Math.min(availH, headerH + n * (rowH + gap) + footerH);
    const x = Math.round(f.content.cx - w / 2);
    const y = s.hud.top + Math.round((s.H - s.hud.top - s.hud.bottom - h) / 2);
    const close: Rect = { x: x + w - 50, y: y + 6, w: 42, h: 15 };
    const rows = GRAPHICS_SETTINGS_ROWS.map((def, index) => ({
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
    const def = GRAPHICS_SETTINGS_ROWS[index];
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
    const n = GRAPHICS_SETTINGS_ROWS.length;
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
