/**
 * Player-facing visual effect switches for the 3D arcade games (vignette,
 * bloom, film grain, weather). Hosts load the saved choice at start-up and
 * call `setArcadeFx`; renderers read `arcadeFx()` each frame, so a change
 * applies at once without restarting a run. Pure TypeScript, no storage:
 * desktop keeps it in `storage`, mobile in its meta table.
 */

export type VignetteLevel = "off" | "soft" | "strong";
export type QualityTier = "low" | "balanced" | "high";
/** WebGL2 3D supersample factor (0 = native pixels, 2/3/4 = sharper low-poly). */
export type CrispLevel = 0 | 2 | 3 | 4;
export type Res3d = "game" | "double" | "full";
export const RES3D_LEVELS: readonly Res3d[] = ["game", "double", "full"];

/**
 * The most temporal upscaling stretches each side. At 2x the scene drew one
 * sample per game pixel and thin edges lost their anti-aliasing; 1.5x is
 * where it still rebuilds them (FSR 2's "Quality" ratio).
 */
export const MAX_UPSCALE = 1.5;

/**
 * Scene pixels per game pixel: with temporal upscaling (it needs TAA), the
 * output size over `MAX_UPSCALE`, else Crisp (Off is 1). `output` is what TAA
 * rebuilds, in pixels per game pixel; it defaults to Crisp.
 */
export function renderScale(fx: Pick<ArcadeFx, "crisp" | "upscale" | "taa">, output?: number): number {
  const k = fx.crisp || 1;
  if (!(fx.upscale && fx.taa && k >= 2)) return k;
  return (output ?? k) / MAX_UPSCALE;
}

/** Canvas pixels per game pixel for the 3D: never more than Crisp renders. */
export function res3dScale(res: Res3d, crisp: CrispLevel): number {
  if (!crisp || res === "game") return 1;
  return res === "double" ? 2 : crisp;
}

export type ResolutionModeId = "pixel" | "taau" | "native" | "super1.5" | "super2";

export interface ResolutionMode {
  id: ResolutionModeId;
  /** Title-case label for menus (e.g. "Pixel", "TAAU 67%", "Native", "Super 1.5×", "Super 2×"). */
  label: string;
  /** Compact label for tight segmented controls (e.g. "Pixel", "TAAU", "Native", "1.5×", "2×"). */
  shortLabel: string;
  /** Uppercase label for the pixel-font in-game settings modal. */
  hudLabel: string;
  /** Short description for settings hints. */
  hint: string;
  /** Patch applied to `ArcadeFx` when selecting this mode. */
  patch: Partial<ArcadeFx>;
  match: (fx: Pick<ArcadeFx, "crisp" | "res3d" | "upscale" | "taa">) => boolean;
}

const scaleListeners = new Set<() => void>();
let currentScreenScale = 0;

/** Host's current device-pixels-per-game-pixel scale (0 when unknown). */
export function arcadeScreenScale(): number {
  if (currentScreenScale > 0) return currentScreenScale;
  const raw = (globalThis as { __littleFireScreenScale?: number }).__littleFireScreenScale;
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 1 ? raw : 0;
}

/** Publish the host's device-pixels-per-game-pixel scale and notify subscribed UI. */
export function setArcadeScreenScale(scale: number): void {
  const next = Number.isFinite(scale) && scale >= 1 ? Math.round(scale) : 0;
  (globalThis as { __littleFireScreenScale?: number }).__littleFireScreenScale = next;
  if (next === currentScreenScale) return;
  currentScreenScale = next;
  for (const listener of scaleListeners) listener();
}

/** Subscribe to host screen-scale changes (window resize or display DPR change). */
export function subscribeArcadeScreenScale(listener: () => void): () => void {
  scaleListeners.add(listener);
  return () => void scaleListeners.delete(listener);
}

/**
 * Display's native whole-pixel scale (2 on Steam Deck 1280×800, 3 on 1080p, 4 on 1440p+/Retina),
 * clamped to CrispLevel (2..4). Falls back to 2 when the host doesn't report a screen scale.
 */
export function nativeCrisp(screenScale?: number): CrispLevel {
  const raw = screenScale ?? arcadeScreenScale();
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 2) {
    return (raw >= 4 ? 4 : raw >= 3 ? 3 : 2) as CrispLevel;
  }
  return 2;
}

/**
 * Unified player-facing resolution presets (replaces the separate Crisp / 3D pixels / Upscale
 * controls across the in-game modal, desktop popover, and mobile toolbar menu).
 */
export function resolutionModes(screenScale?: number): ResolutionMode[] {
  const nat = nativeCrisp(screenScale);
  const modes: ResolutionMode[] = [
    {
      id: "pixel",
      label: "Pixel",
      shortLabel: "Pixel",
      hudLabel: "PIXEL",
      hint: "Retro game-pixel 3D resolution",
      patch: { crisp: 0, res3d: "game", upscale: false },
      match: (fx) => fx.crisp === 0,
    },
    {
      id: "taau",
      label: "TAAU 67%",
      shortLabel: "TAAU",
      hudLabel: "TAAU 67%",
      hint: "Renders 3D at 67% of output size (1.5× TAAU) and rebuilds detail over frames",
      patch: { crisp: 3, res3d: "full", upscale: true, taa: true },
      match: (fx) => fx.crisp >= 2 && fx.res3d === "full" && fx.upscale && fx.taa,
    },
    {
      id: "native",
      label: "Native",
      shortLabel: "Native",
      hudLabel: "NATIVE",
      hint: "Matches the display's pixel scale without supersampling",
      patch: { crisp: nat, res3d: "full", upscale: false },
      match: (fx) => fx.crisp === nat && fx.res3d === "full" && !(fx.upscale && fx.taa),
    },
  ];
  for (const k of [3, 4] as const) {
    if (k <= nat) continue;
    const ratio = (k / nat).toFixed(k % nat === 0 ? 0 : 1);
    const id: ResolutionModeId = k % nat === 0 ? "super2" : "super1.5";
    modes.push({
      id,
      label: `Super ${ratio}×`,
      shortLabel: `${ratio}×`,
      hudLabel: `SUPER ${ratio}X`,
      hint: `Supersampled ${ratio}× above native scale (sharper, heavier GPU load)`,
      patch: { crisp: k, res3d: "full", upscale: false },
      match: (fx) => fx.crisp === k && fx.res3d === "full" && !(fx.upscale && fx.taa),
    });
  }
  return modes;
}

/** Resolve the active preset for `fx`, or `null` when a saved configuration matches no preset. */
export function activeResolutionMode(
  fx: Pick<ArcadeFx, "crisp" | "res3d" | "upscale" | "taa">,
  screenScale?: number,
): ResolutionMode | null {
  return resolutionModes(screenScale).find((m) => m.match(fx)) ?? null;
}

/** Toggle Temporal AA; if TAAU is actually active (`crisp >= 2`), turning TAA off drops cleanly back to Native. */
export function toggleTaaPatch(
  fx: Pick<ArcadeFx, "crisp" | "taa" | "upscale">,
  screenScale?: number,
): Partial<ArcadeFx> {
  return fx.crisp >= 2 && fx.taa && fx.upscale
    ? { taa: false, upscale: false, crisp: nativeCrisp(screenScale), res3d: "full" }
    : { taa: !fx.taa };
}

export const AUDIO_STYLES = ["original", "recorded", "hybrid"] as const;
export type AudioStyle = typeof AUDIO_STYLES[number];
export const AUDIO_STYLE_LABELS: Record<AudioStyle, string> = { original: "Original", recorded: "Recorded", hybrid: "Hybrid" };

export interface ArcadeFx {
  audioStyle: AudioStyle;
  vignette: VignetteLevel;
  bloom: boolean;
  grain: boolean;
  weather: boolean;
  /** WebGL2 3D supersample factor (0 = native pixels, 2/4 = sharper low-poly). */
  crisp: CrispLevel;
  /**
   * How fine the 3D pixels are, with Crisp on: game pixels, twice as fine, or
   * the full Crisp resolution. The Crisp render is averaged down to that size.
   * The 2D art and HUD stay in game pixels on top.
   */
  res3d: Res3d;
  /**
   * Temporal upscaling: with Crisp and TAA on, the scene renders
   * `MAX_UPSCALE` (1.5x) smaller per side and TAA rebuilds the Crisp detail over frames.
   */
  upscale: boolean;
  /** GPU post-processing quality preset (low = direct+shadows+bloom, balanced = +GTAO+SSR, high = +SSGI+volumetric+dense grass). */
  quality: QualityTier;
  /** Performance overlay: an FPS tab on the left edge that opens a panel. */
  perfOverlay: boolean;
  /** Native GPU passes switched off for inspection (perf HUD rows; native hosts only). */
  passesOff: readonly string[];
  /** Native debug inset: one buffer drawn small over the full frame ("off", "gi", "ao", "bloom", "fog", "scene"). */
  inset: string;
  /**
   * Native Mac prototype: which Apple TV to look and run like ("custom" keeps every graphics
   * row; "a12", "a15", "a19" pick quality, resolution and ray tracing as that box does).
   */
  device: string;
  /** Whether the overlay's panel was left open. */
  perfOpen: boolean;
  /** Isolated GPU pipeline pass shown instead of the final composite (debug). */
  debug3d: Debug3dView;
  /** Experimental early reflections from the G-buffer. */
  acoustics: boolean;
  /** Debug: draw collision shapes while playing (keyboard C and pausing on touch show them too). */
  colliders: boolean;
  /** Debug: the hero's tapped route, foe routes and tiles routes avoid. */
  debugPaths: boolean;
  /** Debug: each foe's state over its head and a line to what it aims at. */
  debugAi: boolean;
  /** Debug: where sounds played, how loud, and whether rock muffled them. */
  debugSounds: boolean;
  /** Debug: the point lights that won a slot this frame (shadow casters ringed). */
  debugLights: boolean;
  /** Debug: cave terrain chunk outlines, flashing as they bake. */
  debugChunks: boolean;
  /** Debug: the ray-traced hearing map round the hero (Metal only). */
  hearingMap: boolean;
  /** Debug: the game runs at quarter speed. */
  slowMotion: boolean;
  /** Debug: bumped to jump the clock to night; a game acts on a change, never on the stored value. */
  skipNight: number;
  /** Temporal anti-aliasing: smooth edges from jittered frames, at about one extra pass's cost. */
  taa: boolean;
  /** Effects volume (hits, steps, cues). */
  sfxVolume: VolumeLevel;
  vibration: boolean;
  /** Background volume (fire, wind, water, night and cave beds). */
  ambienceVolume: VolumeLevel;
  /** Music volume (adaptive Nordic soundtrack). */
  musicVolume: VolumeLevel;
}

/** The Debug menus' overlay switches. */
export type DebugOverlayKey = "colliders" | "debugPaths" | "debugAi" | "debugSounds" | "debugLights" | "debugChunks" | "hearingMap";
export const DEBUG_OVERLAY_ROWS: readonly (readonly [DebugOverlayKey, string, string])[] = [
  ["colliders", "Colliders", "Collision shapes"],
  ["debugPaths", "Paths", "Tapped route, foe routes and tiles routes avoid"],
  ["debugAi", "Foe AI", "Each foe's state and target"],
  ["debugSounds", "Sound cues", "Where sounds played; red when rock blocked them"],
  ["debugLights", "Light budget", "Lights in use this frame; S casts shadows"],
  ["debugChunks", "Cave chunks", "Terrain chunks, amber as they bake"],
  ["hearingMap", "Hearing map", "Traced hearing round the hero (Metal)"],
];

/** Bus volume steps: off, low, medium, full. */
export type VolumeLevel = 0 | 0.35 | 0.7 | 1;
export const VOLUME_LEVELS: readonly [VolumeLevel, string][] = [[0, "Off"], [0.35, "Low"], [0.7, "Medium"], [1, "Full"]];
const isVolume = (v: unknown): v is VolumeLevel => VOLUME_LEVELS.some(([level]) => level === v);

/**
 * GPU composite debug views: final image plus G-buffer and screen-space passes.
 * The order is the shader's view index (`uDebugView`), so append only; menus
 * show them through `DEBUG3D_GROUPS` instead.
 */
export const DEBUG3D_VIEWS = ["off", "scene", "depth", "normal", "ao", "gi", "ssr", "bloom", "rays", "shadow", "acoustics", "wakes", "albedo", "bent", "motion", "probes", "specocc"] as const;
export type Debug3dView = (typeof DEBUG3D_VIEWS)[number];

/** One pass in the debug-view menus. */
export interface Debug3dGroup {
  title: string;
  views: readonly (readonly [Debug3dView, string])[];
}

/**
 * The debug views as every menu shows them, in pipeline order: the final image,
 * then what the scene pass writes, the lighting built on it, the post effects,
 * and the gameplay overlays. Covers every view in `DEBUG3D_VIEWS` once, except "probes" and
 * "specocc": the native renderer's GI probe grid and specular occlusion, listed only in the Metal
 * menus (`METAL_ONLY_DEBUG3D` below).
 */
export const DEBUG3D_GROUPS: readonly Debug3dGroup[] = [
  { title: "Output", views: [["off", "Final"]] },
  { title: "Surfaces", views: [["albedo", "Albedo"], ["normal", "Normals"], ["bent", "Bent normals"], ["depth", "Depth"], ["motion", "Motion vectors"], ["scene", "Lit scene"]] },
  { title: "Lighting", views: [["shadow", "Shadows"], ["ao", "GTAO"], ["gi", "SSGI"], ["ssr", "SSR"]] },
  { title: "Effects", views: [["bloom", "Bloom"], ["rays", "God rays"]] },
  { title: "Overlays", views: [["wakes", "Wakes"], ["acoustics", "Acoustics"]] },
];

/** Views only the native Metal renderer draws; its menus add them under ray tracing. */
export const METAL_ONLY_DEBUG3D: readonly (readonly [Debug3dView, string])[] = [["probes", "GI probes"], ["specocc", "Spec occlusion"]];

/** Menu label for a debug view. */
export function debug3dLabel(v: Debug3dView): string {
  for (const g of DEBUG3D_GROUPS) for (const [view, label] of g.views) if (view === v) return label;
  for (const [view, label] of METAL_ONLY_DEBUG3D) if (view === v) return label;
  return v;
}

export const QUALITY_TIERS: readonly QualityTier[] = ["low", "balanced", "high"] as const;

export const DEFAULT_ARCADE_FX: ArcadeFx = { vignette: "soft", bloom: true, grain: true, weather: true, crisp: 3, res3d: "full", upscale: true, quality: "high", perfOverlay: false, passesOff: [], inset: "off", device: "custom", perfOpen: false, debug3d: "off", acoustics: false, colliders: false, debugPaths: false, debugAi: false, debugSounds: false, debugLights: false, debugChunks: false, hearingMap: false, slowMotion: false, skipNight: 0, taa: true, vibration: true, audioStyle: "hybrid", sfxVolume: 1, ambienceVolume: 1, musicVolume: 1 };
/**
 * Desktop (app and harness): supersampled 4× edges without upscaling so captures come out clean.
 * Phones default to TAAU 67% (`crisp: 3, res3d: "full", upscale: true, taa: true`, 2× → 3×) to match
 * Apple TV A19's pixel budget with sharp edges and cooler thermals.
 */
export const DESKTOP_ARCADE_FX: ArcadeFx = { ...DEFAULT_ARCADE_FX, crisp: 4, res3d: "full", upscale: false, taa: false };

/**
 * The sharpest Crisp a phone gets. The GPU benchmark on an iPhone Duo
 * (2026-12-03) had 4× at about 4 ms a frame, holding 60 fps with no more
 * late frames than Off. Phones still start at Off.
 */
export const PHONE_MAX_CRISP: CrispLevel = 4;

/** `fx` with Crisp lowered to `max` if it asks for more (a saved 4× on a phone plays at 2×). */
export function capCrisp<T extends Partial<ArcadeFx>>(fx: T, max: CrispLevel): T {
  return fx.crisp !== undefined && fx.crisp > max ? { ...fx, crisp: max } : fx;
}

let current: ArcadeFx = { ...DEFAULT_ARCADE_FX };

export function arcadeFx(): ArcadeFx {
  return current;
}

const listeners = new Set<() => void>();

/** Hear about changes, for settings UI that can be changed from inside a game. */
export function subscribeArcadeFx(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function setArcadeFx(fx: Partial<ArcadeFx>): ArcadeFx {
  current = { ...current, ...fx };
  for (const listener of listeners) listener();
  return current;
}

/** Parse a saved value (JSON from either host), falling back field by field to the host's defaults. */
export function parseArcadeFx(raw: unknown, defaults: ArcadeFx = DEFAULT_ARCADE_FX): ArcadeFx {
  let v: unknown = raw;
  if (typeof raw === "string") {
    try {
      v = JSON.parse(raw);
    } catch {
      v = null;
    }
  }
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const vig = o.vignette;
  return {
    vignette: vig === "off" || vig === "soft" || vig === "strong" ? vig : defaults.vignette,
    bloom: typeof o.bloom === "boolean" ? o.bloom : defaults.bloom,
    grain: typeof o.grain === "boolean" ? o.grain : defaults.grain,
    weather: typeof o.weather === "boolean" ? o.weather : defaults.weather,
    // A saved Off (0, or the old `false`) stays off even where the default is on.
    crisp: o.crisp === 0 || o.crisp === 2 || o.crisp === 3 || o.crisp === 4 ? o.crisp : o.crisp === true ? 2 : o.crisp === false ? 0 : defaults.crisp,
    // `fullRes` was the on/off switch this replaced.
    res3d: o.res3d === "game" || o.res3d === "double" || o.res3d === "full" ? o.res3d : o.fullRes === true ? "full" : o.fullRes === false ? "game" : defaults.res3d,
    upscale: typeof o.upscale === "boolean" ? o.upscale : defaults.upscale,
    quality: o.quality === "low" || o.quality === "balanced" || o.quality === "high" ? o.quality : defaults.quality,
    // `showFps` and `profHud` were the two switches this replaced.
    perfOverlay: typeof o.perfOverlay === "boolean" ? o.perfOverlay : o.showFps === true || o.profHud === true,
    inset: typeof o.inset === "string" ? o.inset : "off",
    device: o.device === "a12" || o.device === "a15" || o.device === "a19" ? o.device : "custom",
    passesOff: Array.isArray(o.passesOff) ? o.passesOff.filter((k): k is string => typeof k === "string") : [],
    perfOpen: typeof o.perfOpen === "boolean" ? o.perfOpen : o.profHud === true,
    acoustics: o.acoustics === true,
    colliders: o.colliders === true,
    debugPaths: o.debugPaths === true,
    debugAi: o.debugAi === true,
    debugSounds: o.debugSounds === true,
    debugLights: o.debugLights === true,
    debugChunks: o.debugChunks === true,
    hearingMap: o.hearingMap === true,
    slowMotion: o.slowMotion === true,
    skipNight: typeof o.skipNight === "number" ? o.skipNight : 0,
    taa: typeof o.taa === "boolean" ? o.taa : defaults.taa,
    vibration: typeof o.vibration === "boolean" ? o.vibration : defaults.vibration,
    audioStyle: AUDIO_STYLES.find(style => style === o.audioStyle) ?? defaults.audioStyle,
    sfxVolume: isVolume(o.sfxVolume) ? o.sfxVolume : defaults.sfxVolume,
    ambienceVolume: isVolume(o.ambienceVolume) ? o.ambienceVolume : defaults.ambienceVolume,
    musicVolume: isVolume(o.musicVolume) ? o.musicVolume : defaults.musicVolume,
    debug3d: (DEBUG3D_VIEWS as readonly string[]).includes(o.debug3d as string) ? (o.debug3d as Debug3dView) : defaults.debug3d,
  };
}

/** A game's tuned vignette strength scaled by the player's level (soft is under half). */
export function vignetteFor(base: number): number {
  const v = current.vignette;
  return v === "off" ? 0 : v === "soft" ? base * 0.45 : base;
}
