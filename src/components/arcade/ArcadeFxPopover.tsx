"use client";

/**
 * Visual effects switches for the 3D arcade games, beside the mute button:
 * vignette level, bloom, film grain, weather and the two sound volumes. Saved per device and
 * applied to the running game at once (renderers read `arcadeFx()` each frame).
 */

import { useSyncExternalStore } from "react";
import { Sparkles } from "lucide-react";
import { arcadeFx, DESKTOP_ARCADE_FX, parseArcadeFx, setArcadeFx, subscribeArcadeFx, VOLUME_LEVELS, type ArcadeFx, type CrispLevel, type Debug3dView, type QualityTier, type VignetteLevel, type VolumeLevel } from "@cairn/shared/arcade/pixel/fx-settings";
import { storage } from "@/lib/storage";
import { IconButton } from "@/components/ui/icon-button";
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

const CRISP: { value: CrispLevel; label: string }[] = [
  { value: 0, label: "Off" },
  { value: 2, label: "2×" },
  { value: 4, label: "4×" },
];

const VOLUME: { value: VolumeLevel; label: string }[] = VOLUME_LEVELS.map(([value, label]) => ({ value, label }));

const DEBUG3D: { value: Debug3dView; label: string }[] = [
  { value: "off", label: "Final" },
  { value: "scene", label: "Scene" },
  { value: "depth", label: "Depth" },
  { value: "normal", label: "Normal" },
  { value: "ao", label: "GTAO" },
  { value: "gi", label: "SSGI" },
  { value: "ssr", label: "SSR" },
  { value: "bloom", label: "Bloom" },
  { value: "rays", label: "Rays" },
  { value: "shadow", label: "Shadow" },
  { value: "acoustics", label: "Acoustics" },
  { value: "wakes", label: "Wakes" },
];

export function ArcadeFxPopover() {
  // Subscribed: the in-game performance overlay can change the debug pass.
  const fx = useSyncExternalStore(subscribeArcadeFx, arcadeFx, arcadeFx);
  const update = (patch: Partial<ArcadeFx>) => storage.set(FX_KEY, setArcadeFx(patch));
  const row = (label: string, key: "bloom" | "grain" | "weather" | "perfOverlay" | "acoustics", hint: string) => (
    <label className="flex items-center justify-between gap-3">
      <span className="flex flex-col">
        <span className="text-sm text-[var(--text-primary)]">{label}</span>
        <span className="text-2xs text-[var(--text-tertiary)]">{hint}</span>
      </span>
      <Toggle checked={fx[key]} onCheckedChange={(v) => update({ [key]: v })} label={label} />
    </label>
  );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <IconButton label="Visual effects" className="size-auto p-1">
          <Sparkles size={13} />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 p-3">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-[var(--text-primary)]">3D quality</span>
            <SegmentedControl ariaLabel="3D quality" size="sm" options={QUALITY} value={fx.quality} onChange={(v) => update({ quality: v })} />
            <span className="text-2xs text-[var(--text-tertiary)]">Low skips AO/SSR; High adds SSGI, volumetric fog & dense grass</span>
          </div>
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-[var(--text-primary)]">Vignette</span>
            <SegmentedControl ariaLabel="Vignette" size="sm" options={VIGNETTE} value={fx.vignette} onChange={(v) => update({ vignette: v })} />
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
          {row("Acoustic reflections", "acoustics", "Experimental: echoes from visible surfaces in A Little Fire")}
          {row("Weather", "weather", "Rain, snow and drifting ash")}
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-[var(--text-primary)]">Crisp 3D</span>
            <SegmentedControl ariaLabel="Crisp 3D" size="sm" options={CRISP} value={fx.crisp} onChange={(v) => update({ crisp: v })} />
            <span className="text-2xs text-[var(--text-tertiary)]">Supersampled low-poly edges (4× is slower)</span>
          </div>
          {row("Performance overlay", "perfOverlay", "FPS tab on the left edge; click it for the full panel")}
          <div className="flex flex-col gap-1.5">
            <span className="text-sm text-[var(--text-primary)]">G-Buffer & passes</span>
            <div className="grid grid-cols-5 gap-1" role="radiogroup" aria-label="G-Buffer & passes">
              {DEBUG3D.map((opt) => {
                const active = fx.debug3d === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => update({ debug3d: opt.value })}
                    className={`rounded px-1.5 py-1 text-2xs transition-colors ${
                      active
                        ? "bg-[var(--accent)] text-[var(--accent-foreground)] font-medium"
                        : "bg-[var(--surface-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <span className="text-2xs text-[var(--text-tertiary)]">Isolate one GPU stage, or cycle it from the performance panel</span>
          </div>
          <p className="text-2xs text-[var(--text-tertiary)]">For the 3D games: A Little Fire, Powder Run and Tideglass.</p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
