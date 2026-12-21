/**
 * models.dev model-catalog lookup (mobile).
 *
 * The shared store (`@cairn/shared/models/model-catalog-store`) owns the
 * catalog state machine; this file injects mobile storage (the local
 * `app_settings` SQLite table) and expo/fetch, plus the mobile-only lazy
 * protocol resolver.
 *
 * Consumers:
 *  - the chat context ring auto-sizes from `contextLimitForModel`
 *  - the AI settings model list shows per-model cost, provider logo, and
 *    image/tool markers
 */

import { fetch as expoFetch } from "expo/fetch";
import { createModelCatalogStore } from "@cairn/shared/models/model-catalog-store";
import { opencodeSlugForBaseUrl, type WireProtocol } from "@cairn/shared/models/model-catalog";
import { getDb } from "../db";

// v2: bumped when the parsed ModelInfo shape gains a field (maxOutput) so
// existing caches re-fetch immediately instead of waiting out the weekly TTL.
const CACHE_KEY = "ai.modelInfo.cache.v2"; // JSON { [modelId]: ModelInfo }
const CACHE_AT_KEY = "ai.modelInfo.cachedAt.v2";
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
export const DEFAULT_CONTEXT_LIMIT = 65536;

const store = createModelCatalogStore({
  storage: {
    get(key) {
      try {
        const row = getDb().getFirstSync<{ value: string }>(
          "SELECT value FROM app_settings WHERE key = ?",
          key,
        );
        return row?.value ?? null;
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        getDb().runSync(
          "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          key,
          value,
        );
      } catch {
        // best-effort
      }
    },
  },
  fetch: (url, init) => expoFetch(url, init),
  cacheKeys: {
    info: CACHE_KEY,
    infoAt: CACHE_AT_KEY,
    protocols: PROTOCOL_CACHE_KEY,
    canonical: CANONICAL_CACHE_KEY,
    canonicalAt: CANONICAL_CACHE_AT_KEY,
  },
  defaultContextLimit: DEFAULT_CONTEXT_LIMIT,
});

export const subscribeModelCatalog = store.subscribe;
export const getModelCatalogVersion = store.getVersion;
export { normalizeModelId as normalizeId } from "@cairn/shared/models/model-catalog";
export const getModelInfo = store.getModelInfo;
export const getPricedModelInfo = store.getPricedModelInfo;
export const getModelCatalogMap = store.getCatalogMap;
export const modelInfoForModel = store.modelInfoForModel;
export const contextLimitForModel = store.contextLimitForModel;
export const prewarmModelCatalog = store.prewarmModelCatalog;
export const getLogoProvider = store.getLogoProvider;
export const getOrFetchLogoSvg = store.getOrFetchLogoSvg;

/**
 * The protocol `model` must use at `baseUrl` when the endpoint dictates one
 * (OpenCode answers any other with "Model does not support this protocol"), or
 * null when it doesn't — or when models.dev couldn't be loaded, in which case
 * the caller keeps its usual protocol choice.
 */
export async function endpointProtocolForModel(
  baseUrl: string,
  model: string,
): Promise<WireProtocol | null> {
  // Only OpenCode dictates a protocol — don't fetch the catalog for anyone else
  // (offline with no cache, that fetch would otherwise repeat on every chat).
  if (!opencodeSlugForBaseUrl(baseUrl)) return null;
  if (!store.getProtocolCache()) await store.ensureLoaded();
  return store.endpointProtocolFor(baseUrl, model);
}
