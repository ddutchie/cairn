/**
 * models.dev model-catalog lookup (desktop).
 *
 * The shared store (`shared/models/model-catalog-store.ts`) owns the catalog
 * state machine; this file injects desktop storage (localStorage) and fetch,
 * and adds the Electron-only pieces: pushing pricing / no-temperature /
 * wire-protocol data to the main process, and the temperature capability gate.
 *
 * Consumers:
 *  - the chat context ring auto-sizes from `contextLimitForModel`
 *  - model pickers show per-model cost, provider logo and image/tool markers
 */

import { createModelCatalogStore } from "../../shared/models/model-catalog-store";
import { usageClient } from "./ipc/ai";
import { hasElectron } from "./ipc/client";

// v3: bumped when the parsed ModelInfo shape gains a field (cacheRead/cacheWrite)
// so existing caches re-fetch immediately instead of waiting out the weekly TTL
// with the old field-poor entries.
const CACHE_KEY = "ai.modelInfo.cache.v3"; // JSON { [modelId]: ModelInfo }
const CACHE_AT_KEY = "ai.modelInfo.cachedAt.v3";
// Per-model wire protocols for endpoints that dictate one (OpenCode), parsed
// from the same api.json fetch. A catalog cache without this key predates it,
// so it's treated as stale and re-fetched once.
const PROTOCOL_CACHE_KEY = "ai.endpointProtocols.v1"; // JSON { ["<slug>/<model>"]: WireProtocol }
// Canonical owner map (models.json): id → provider slug for logo resolution.
// Tiny (282 entries) and keyed by canonical "<provider>/<model>" ids, so it's
// cached separately with its own freshness window.
const CANONICAL_CACHE_KEY = "ai.canonical.cache"; // JSON { [canonicalId]: provider }
const CANONICAL_CACHE_AT_KEY = "ai.canonical.cachedAt";

/** Default when a model isn't found in the catalog. */
export const DEFAULT_CONTEXT_LIMIT = 128000;

const store = createModelCatalogStore({
  storage: {
    get(key) {
      if (typeof localStorage === "undefined") return null;
      try {
        return localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      if (typeof localStorage === "undefined") return;
      try {
        localStorage.setItem(key, value);
      } catch {
        // best-effort (quota / private mode)
      }
    },
  },
  fetch: (url, init) => fetch(url, init),
  cacheKeys: {
    info: CACHE_KEY,
    infoAt: CACHE_AT_KEY,
    protocols: PROTOCOL_CACHE_KEY,
    canonical: CANONICAL_CACHE_KEY,
    canonicalAt: CANONICAL_CACHE_AT_KEY,
  },
  defaultContextLimit: DEFAULT_CONTEXT_LIMIT,
  onCatalogLoaded: () => pushModelPricingToMain(),
});

export const subscribeModelCatalog = store.subscribe;
export const getModelCatalogVersion = store.getVersion;
export { normalizeModelId as normalizeId } from "../../shared/models/model-catalog";
export const getModelInfo = store.getModelInfo;
export const setModelInfoCacheForTest = store.setModelInfoCacheForTest;
export const getPricedModelInfo = store.getPricedModelInfo;
export const modelInfoForModel = store.modelInfoForModel;
export const contextLimitForModel = store.contextLimitForModel;
export const prewarmModelCatalog = store.prewarmModelCatalog;
export const endpointProtocolFor = store.endpointProtocolFor;
export const getLogoProvider = store.getLogoProvider;
export const modelLogoUrl = store.modelLogoUrl;
export const getOrFetchLogoSvg = store.getOrFetchLogoSvg;

/**
 * The temperature to actually SEND for a model, given the user's configured
 * value. Mirrors opencode's capability gate:
 *
 *  - A model models.dev marks `temperature: false` (frontier reasoning models)
 *    manages sampling internally, so we NEVER send a temperature to it, not
 *    even a user override.
 *  - Otherwise the user's explicit value is honoured.
 *  - When the user hasn't set one, `undefined` is returned so the request
 *    builder omits the field and the vendor's default applies.
 *
 * Returns undefined = "omit from the request".
 */
export function effectiveTemperatureForModel(
  modelId: string,
  userTemperature?: number | null,
): number | undefined {
  const info = store.getModelInfo(modelId);
  if (info?.temperature === false) return undefined;
  return typeof userTemperature === "number" && Number.isFinite(userTemperature)
    ? userTemperature
    : undefined;
}

/**
 * The compact `modelId → pricing` per-1M map (USD), sent to the main process so
 * the usage recorder can estimate cost for providers that don't report it.
 * Cache prices are optional (absent when the model doesn't price cache reads /
 * writes separately).
 */
export function getModelPricingMap(): Record<string, {
  input: number | null;
  output: number | null;
  cacheRead?: number | null;
  cacheWrite?: number | null;
}> {
  const src = store.getCatalogMap() ?? {};
  const out: Record<string, { input: number | null; output: number | null; cacheRead?: number | null; cacheWrite?: number | null }> = {};
  for (const [id, info] of Object.entries(src)) {
    if (info.input == null && info.output == null) continue;
    const entry: { input: number | null; output: number | null; cacheRead?: number | null; cacheWrite?: number | null } = {
      input: info.input ?? null,
      output: info.output ?? null,
    };
    if (info.cacheRead != null) entry.cacheRead = info.cacheRead;
    if (info.cacheWrite != null) entry.cacheWrite = info.cacheWrite;
    out[id] = entry;
  }
  return out;
}

/**
 * Model ids that models.dev marks `temperature: false` — the main process
 * request builders must never send a temperature to these. Unknown models stay
 * permissive on the main side.
 */
export function getNoTemperatureModels(): string[] {
  const src = store.getCatalogMap() ?? {};
  const out: string[] = [];
  for (const [id, info] of Object.entries(src)) {
    if (info.temperature === false) out.push(id);
  }
  return out;
}

/** Push pricing, no-temperature models and wire protocols to the main process. */
export function pushModelPricingToMain(): void {
  if (typeof window === "undefined" || !hasElectron("usage")) return;
  try {
    // Silently swallow a rejected pricing push — the main process just keeps
    // its previous (or empty) pricing map; estimation stays best-effort.
    usageClient.setPricing(getModelPricingMap()).catch(() => {});
  } catch {
    // best-effort (e.g. no IPC bridge yet)
  }
  // Also push the no-temperature model set so main-side builders (one-shots,
  // automations) gate temperature on the model capability like the renderer.
  try {
    usageClient.setNoTemperatureModels(getNoTemperatureModels()).catch(() => {});
  } catch {
    // best-effort
  }
  // And the per-model wire protocols, so main mounts the api an OpenCode model
  // actually speaks.
  try {
    const protocols = store.getProtocolCache();
    if (protocols) usageClient.setEndpointProtocols(protocols).catch(() => {});
  } catch {
    // best-effort
  }
}
