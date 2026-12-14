"use client";

/**
 * Visual effects switches for the 3D arcade games, beside the mute button:
 * vignette level, bloom, film grain, weather and the two sound volumes. Saved per device and
 * applied to the running game at once (renderers read `arcadeFx()` each frame).
 */

import { Fragment, useSyncExternalStore } from "react";
import { Sparkles } from "lucide-react";
import { AUDIO_STYLES, AUDIO_STYLE_LABELS, activeResolutionMode, arcadeFx, arcadeScreenScale, DEBUG3D_GROUPS, DEBUG_OVERLAY_ROWS, DESKTOP_ARCADE_FX, METAL_ONLY_DEBUG3D, parseArcadeFx, resolutionModes, setArcadeFx, subscribeArcadeFx, subscribeArcadeScreenScale, toggleTaaPatch, VOLUME_LEVELS, type ArcadeFx, type Debug3dGroup, type DebugOverlayKey, type QualityTier, type ResolutionModeId, type VignetteLevel, type VolumeLevel } from "@cairn/shared/arcade/pixel/fx-settings";
import { storage } from "@/lib/storage";
import { IconButton } from "@/components/ui/icon-button";
import { MicroLabel, SectionLabel } from "@/components/ui/labels";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Toggle } from "@/components/ui/toggle";

const FX_KEY = "arcadeFx";

/** Load the saved effects into the shared setting (call once before a game starts). */
export function loadArcadeFx(): ArcadeFx {
  return setArcadeFx(parseArcadeFx(storage.get<unknown>(FX_KEY), DESKTOP_ARCADE_FX));
}

const VIGNETTE: { value: VignetteLevel; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "soft", label: "Soft" },
  { value: "strong", label: "Strong" },
];

const QUALITY: { value: QualityTier; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "balanced", label: "Balanced" },
  { value: "high", label: "High" },
];

const VOLUME: { value: VolumeLevel; label: string }[] = VOLUME_LEVELS.map(([value, label]) => ({ value, label }));

const RENDERER_OPTIONS: { value: "metal" | "webgl"; label: string }[] = [
  { value: "metal", label: "Metal" },
  { value: "webgl", label: "WebGL" },
];

/** The shared views the Metal renderer draws (NativeGameView `passViewFromPayload`). */
const METAL_PASS_VIEWS = new Set(["off", "albedo", "normal", "scene", "ao", "gi", "ssr", "shadow", "rays"]);

export function ArcadeFxPopover({
  showAudioStyle = false,
  metalAvailable = false,
  renderer = "webgl",
  onRendererChange,
  cap60 = false,
  onCap60Change,
  onOpenChange,
}: {
  showAudioStyle?: boolean;
  metalAvailable?: boolean;
  renderer?: "metal" | "webgl";
  onRendererChange?: (r: "metal" | "webgl") => void;
  cap60?: boolean;
  onCap60Change?: (v: boolean) => void;
  onOpenChange?: (open: boolean) => void;
} = {}) {
  // Subscribed: the in-game performance overlay can change the debug pass, and
  // window/DPR resizes can change the native resolution scale while open.
  const fx = useSyncExternalStore(subscribeArcadeFx, arcadeFx, arcadeFx);
  const screenScale = useSyncExternalStore(subscribeArcadeScreenScale, arcadeScreenScale, arcadeScreenScale);
  const update = (patch: Partial<ArcadeFx>) => storage.set(FX_KEY, setArcadeFx(patch));
  const metalActive = metalAvailable && renderer === "metal";
  const debugGroups: readonly Debug3dGroup[] = metalActive
    ? [
        ...DEBUG3D_GROUPS.map((g) => ({
          title: g.title,
          views: g.views.filter(([v]) => METAL_PASS_VIEWS.has(v)),
        })).filter((g) => g.views.length > 0),
        { title: "Ray tracing", views: METAL_ONLY_DEBUG3D },
      ]
    : DEBUG3D_GROUPS;
  const resModes = resolutionModes(screenScale);
  const activeRes = activeResolutionMode(fx, screenScale);
  const resOptions: { value: ResolutionModeId; label: string; ariaLabel: string }[] = resModes.map((m) => ({
    value: m.id,
    label: m.shortLabel,
    ariaLabel: m.label,
  }));
  const row = (label: string, key: "bloom" | "grain" | "weather" | "perfOverlay" | "acoustics" | "slowMotion" | DebugOverlayKey, hint: string) => (
    <label className="flex items-center justify-between gap-3">
      <span className="flex flex-col">
        <span className="text-sm text-[var(--text-primary)]">{label}</span>
        <span className="text-2xs text-[var(--text-tertiary)]">{hint}</span>
      </span>
      <Toggle checked={fx[key]} onCheckedChange={(v) => update({ [key]: v })} label={label} />
    </label>
  );
  return (
    <Popover onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <IconButton label="Visual effects" className="size-auto p-1">
          <Sparkles size={13} />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 max-h-[var(--radix-popover-content-available-height)] overflow-y-auto p-3">
        <div className="flex flex-col gap-3">
          {metalAvailable && onRendererChange && (
            <div className="flex flex-col gap-1.5">
              <span className="text-sm text-[var(--text-primary)]">3D renderer</span>
              <SegmentedControl
                ariaLabel="3D renderer"
                size="sm"
                options={RENDERER_OPTIONS}
                value={renderer}
                onChange={onRendererChange}
              />
              <span className="text-2xs text-[var(--text-tertiary)]">
                Metal uses native GPU ray tracing; WebGL runs in Chromium
              </span>
            </div>
          )}
          {metalActive && onCap60Change && (
            <label className="flex items-center justify-between gap-3">
              <span className="flex flex-col">
                <span className="text-sm text-[var(--text-primary)]">Cap at 60 FPS</span>
                <span className="text-2xs text-[var(--text-tertiary)]">Cooler and quieter on ProMotion displays</span>
              </span>
              <Toggle checked={cap60} onCheckedChange={onCap60Change} label="Cap at 60 FPS" />
            </label>
          )}
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-[var(--text-primary)]">3D quality</span>
            <SegmentedControl ariaLabel="3D quality" size="sm" options={QUALITY} value={fx.quality} onChange={(v) => update({ quality: v })} />
            <span className="text-2xs text-[var(--text-tertiary)]">
              {metalActive
                ? "Low skips RT; Balanced adds RT GI/reflections; High adds RT shadows"
                : "Low skips AO/SSR; High adds SSGI, volumetric fog & dense grass"}
            </span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-[var(--text-primary)]">Vignette</span>
            <SegmentedControl ariaLabel="Vignette" size="sm" options={VIGNETTE} value={fx.vignette} onChange={(v) => update({ vignette: v })} />
          </div>
          {showAudioStyle && (
            <div className="flex flex-col gap-1.5">
              <span className="text-sm text-[var(--text-primary)]">Audio style</span>
              <SegmentedControl ariaLabel="Audio style" size="sm" options={AUDIO_STYLES.map(value => ({ value, label: AUDIO_STYLE_LABELS[value] }))}
                value={fx.audioStyle} onChange={audioStyle => update({ audioStyle })} />
              <span className="text-2xs text-[var(--text-tertiary)]">Hybrid blends recordings with the original effects.</span>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-[var(--text-primary)]">Music volume</span>
            <SegmentedControl ariaLabel="Music volume" size="sm" options={VOLUME} value={fx.musicVolume} onChange={(v) => update({ musicVolume: v })} />
            <span className="text-2xs text-[var(--text-tertiary)]">Adaptive Nordic soundtrack and stingers</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-[var(--text-primary)]">Effects volume</span>
            <SegmentedControl ariaLabel="Effects volume" size="sm" options={VOLUME} value={fx.sfxVolume} onChange={(v) => update({ sfxVolume: v })} />
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-[var(--text-primary)]">Background volume</span>
            <SegmentedControl ariaLabel="Background volume" size="sm" options={VOLUME} value={fx.ambienceVolume} onChange={(v) => update({ ambienceVolume: v })} />
            <span className="text-2xs text-[var(--text-tertiary)]">Fire, wind, water, night and cave sounds</span>
          </div>
          {row("Bloom", "bloom", "Glow around fires, lamps and crystals")}
          {row("Film grain", "grain", "Faint moving speckle")}
          {row("Weather", "weather", "Rain, snow and drifting ash")}
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-[var(--text-primary)]">Resolution</span>
            <SegmentedControl
              ariaLabel="Resolution"
              size="sm"
              options={resOptions}
              value={activeRes?.id ?? ("custom" as ResolutionModeId)}
              onChange={(id) => {
                const chosen = resModes.find((m) => m.id === id);
                if (chosen) update(chosen.patch);
              }}
            />
            <span className="text-2xs text-[var(--text-tertiary)]">
              {activeRes?.hint ?? "Custom legacy resolution — select a preset"}
            </span>
          </div>
          <label className="flex items-center justify-between gap-3">
            <span className="flex flex-col">
              <span className="text-sm text-[var(--text-primary)]">Temporal AA</span>
              <span className="text-2xs text-[var(--text-tertiary)]">Smooths edges over several frames</span>
            </span>
            <Toggle checked={fx.taa} onCheckedChange={() => update(toggleTaaPatch(fx, screenScale))} label="Temporal AA" />
          </label>
          {/* Developer overlays over the running game; sim views (paths, AI) join them here. */}
          <div className="flex flex-col gap-2 border-t border-[var(--border)] pt-2.5">
            <SectionLabel>Debug</SectionLabel>
            {row("Performance overlay", "perfOverlay", "FPS tab on the left edge; click it for the full panel")}
            {DEBUG_OVERLAY_ROWS.map(([key, label, hint]) => <Fragment key={key}>{row(label, key, hint)}</Fragment>)}
            {row("Acoustic reflections", "acoustics", "Experimental: echoes from visible surfaces in A Little Fire")}
            {row("Slow motion", "slowMotion", "The game runs at quarter speed")}
            <button
              type="button"
              onClick={() => update({ skipNight: fx.skipNight + 1 })}
              className="self-start rounded bg-[var(--surface-secondary)] px-2 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Skip to night
            </button>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-[var(--text-primary)]">G-Buffer & passes</span>
            <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="G-Buffer & passes">
              {debugGroups.map((g) => (
                <div key={g.title} className="flex flex-col gap-1">
                  <MicroLabel>{g.title}</MicroLabel>
                  <div className="grid grid-cols-4 gap-1">
                    {g.views.map(([value, label]) => {
                      const active = fx.debug3d === value;
                      return (
                        <button
                          key={value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => update({ debug3d: value })}
                          className={`rounded px-1.5 py-1 text-2xs transition-colors ${
                            active
                              ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium"
                              : "bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <span className="text-2xs text-[var(--text-tertiary)]">Isolate one GPU stage, or cycle it from the performance panel</span>
          </div>
          <p className="text-2xs text-[var(--text-tertiary)]">For the 3D games: A Little Fire, Powder Run and Tideglass.</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
