/**
 * Player-facing visual effect switches for the 3D arcade games (vignette,
 * bloom, film grain, weather, frame rate, GPU post). Hosts load the saved
 * choice at start-up and call `setArcadeFx`; renderers read `arcadeFx()` each
 * frame, so a change applies at once without restarting a run. Pure
 * TypeScript, no storage: desktop keeps it in `storage`, mobile in its meta
 * table.
 */

export type VignetteLevel = "off" | "soft" | "strong";

export interface ArcadeFx {
  vignette: VignetteLevel;
  bloom: boolean;
  grain: boolean;
  weather: boolean;
  /** 30 fps render cap (sim still steps at 60 Hz): stopgap for hot scenes. */
  lowFps: boolean;
  /** Run bloom/vignette/grain on the GPU (Skia) instead of the CPU rasterizer. */
  gpuPost: boolean;
}

export const DEFAULT_ARCADE_FX: ArcadeFx = { vignette: "soft", bloom: true, grain: true, weather: true, lowFps: false, gpuPost: true };

let current: ArcadeFx = { ...DEFAULT_ARCADE_FX };

export function arcadeFx(): ArcadeFx {
  return current;
}

export function setArcadeFx(fx: Partial<ArcadeFx>): ArcadeFx {
  current = { ...current, ...fx };
  return current;
}

/** Parse a saved value (JSON from either host), falling back field by field to the defaults. */
export function parseArcadeFx(raw: unknown): ArcadeFx {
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
    vignette: vig === "off" || vig === "soft" || vig === "strong" ? vig : DEFAULT_ARCADE_FX.vignette,
    bloom: typeof o.bloom === "boolean" ? o.bloom : DEFAULT_ARCADE_FX.bloom,
    grain: typeof o.grain === "boolean" ? o.grain : DEFAULT_ARCADE_FX.grain,
    weather: typeof o.weather === "boolean" ? o.weather : DEFAULT_ARCADE_FX.weather,
    lowFps: typeof o.lowFps === "boolean" ? o.lowFps : DEFAULT_ARCADE_FX.lowFps,
    gpuPost: typeof o.gpuPost === "boolean" ? o.gpuPost : DEFAULT_ARCADE_FX.gpuPost,
  };
}

/** A game's tuned vignette strength scaled by the player's level (soft is under half). */
export function vignetteFor(base: number): number {
  const v = current.vignette;
  return v === "off" ? 0 : v === "soft" ? base * 0.45 : base;
}
