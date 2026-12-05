/** Saves the arcade's visual effect switches (vignette, bloom, grain, weather) in the meta table. */
import { capCrisp, parseArcadeFx, PHONE_MAX_CRISP, setArcadeFx, type ArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { nativeArcadeCapabilities } from "@modules/native-arcade";
import { getMeta, setMeta } from "@/db";

const FX_KEY = "arcade_fx";
const RENDERER_KEY = "arcade_renderer";
const CAP60_KEY = "arcade_cap60";

export type ArcadeRenderer = "metal" | "webgl";

/** Load the saved effects into the shared setting the renderers read (Crisp capped for a phone). */
export const loadArcadeFx = (): ArcadeFx => setArcadeFx(capCrisp(parseArcadeFx(getMeta(FX_KEY)), PHONE_MAX_CRISP));

export const saveArcadeFx = (patch: Partial<ArcadeFx>): ArcadeFx => {
  const next = setArcadeFx(capCrisp(patch, PHONE_MAX_CRISP));
  setMeta(FX_KEY, JSON.stringify(next));
  return next;
};

let currentRenderer: ArcadeRenderer | null = null;
const rendererListeners = new Set<() => void>();

export function arcadeRenderer(): ArcadeRenderer {
  if (currentRenderer === null) {
    const saved = getMeta(RENDERER_KEY);
    if (saved === "metal" || saved === "webgl") currentRenderer = saved;
    else currentRenderer = nativeArcadeCapabilities().metal ? "metal" : "webgl";
  }
  return currentRenderer;
}

export function subscribeArcadeRenderer(listener: () => void): () => void {
  rendererListeners.add(listener);
  return () => void rendererListeners.delete(listener);
}

export function saveArcadeRenderer(next: ArcadeRenderer): ArcadeRenderer {
  currentRenderer = next;
  setMeta(RENDERER_KEY, next);
  for (const listener of rendererListeners) listener();
  return next;
}

let currentCap60: boolean | null = null;
const cap60Listeners = new Set<() => void>();

export function arcadeCap60(): boolean {
  if (currentCap60 === null) {
    currentCap60 = getMeta(CAP60_KEY) === "1";
  }
  return currentCap60;
}

export function subscribeArcadeCap60(listener: () => void): () => void {
  cap60Listeners.add(listener);
  return () => void cap60Listeners.delete(listener);
}

export function saveArcadeCap60(next: boolean): boolean {
  currentCap60 = next;
  setMeta(CAP60_KEY, next ? "1" : "0");
  for (const listener of cap60Listeners) listener();
  return next;
}
