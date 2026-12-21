/**
 * models.dev model-catalog store, shared by desktop and mobile.
 *
 * Fetches the public models.dev catalog (https://models.dev/api.json) and maps
 * a model id → metadata (context window, per-1M-token cost, image/tool
 * support, owning provider). The catalog is ~3MB, so it is fetched at most
 * once per app run (in memory) and the compact map is persisted, so later runs
 * resolve instantly and offline. Everything is best-effort: on failure callers
 * fall back to a default context limit.
 *
 * This file owns the shared state machine (cache, inflight de-dupe, canonical
 * owner map, logo SVG cache, subscribe API). Each platform injects storage and
 * fetch:
 *   - desktop: localStorage + browser fetch (`src/lib/models-dev.ts`)
 *   - mobile:  SQLite app_settings + expo/fetch (`mobile/src/chat/models-dev.ts`)
 *
 * Parsing / normalization / formatting live in `model-catalog.ts`.
 */
import {
  DEFAULT_CONTEXT_LIMIT,
  logoProviderFor,
  lookupModelInfo,
  normalizeModelInfo,
  opencodeSlugForBaseUrl,
  parseCanonicalCatalog,
  parseEndpointProtocols,
  parseModelCatalog,
  protocolForEndpointModel,
  providerLogoUrl,
  type ModelInfo,
  type WireProtocol,
} from "./model-catalog";

const API_URL = "https://models.dev/api.json";
const CANONICAL_URL = "https://models.dev/models.json";
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // refresh weekly

/** Synchronous key/value persistence. localStorage and expo-sqlite both fit. */
export interface ModelCatalogStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

/** The subset of fetch the catalog needs; both platforms satisfy it. */
export interface ModelCatalogFetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

export type ModelCatalogFetch = (
  url: string,
  init?: { headers?: Record<string, string> },
) => Promise<ModelCatalogFetchResponse>;

export interface ModelCatalogCacheKeys {
  info: string;
  infoAt: string;
  protocols: string;
  canonical: string;
  canonicalAt: string;
}

export interface ModelCatalogStoreOptions {
  storage: ModelCatalogStorage;
  fetch: ModelCatalogFetch;
  cacheKeys: ModelCatalogCacheKeys;
  /** After the info map loads from cache or network (desktop pushes pricing to main). */
  onCatalogLoaded?: () => void;
  /** Injectable clock for tests. */
  now?: () => number;
}

type InfoMap = Record<string, ModelInfo>;

export type ModelCatalogStore = ReturnType<typeof createModelCatalogStore>;

export function createModelCatalogStore(options: ModelCatalogStoreOptions) {
  const { storage, cacheKeys } = options;
  const fetchFn = options.fetch;
  const now = options.now ?? Date.now;

  let memoryCache: InfoMap | null = null;
  let protocolCache: Record<string, WireProtocol> | null = null;
  let inflight: Promise<InfoMap> | null = null;
  // Canonical <provider>/<model> → owner-provider map, loaded alongside the
  // info map. Best-effort; null until it's loaded once (falls back to the
  // brand heuristic in logoProviderFor).
  let canonicalCache: Record<string, string> | null = null;
  let canonicalInflight: Promise<Record<string, string> | null> | null = null;

  // In-memory cache of fetched models.dev provider logo SVG strings (per slug),
  // shared by the desktop and mobile connector chips.
  const logoSvgCache = new Map<string, string>();
  const logoSvgInflight = new Map<string, Promise<string | null>>();

  // Subscribe API: a version counter bumped whenever the in-memory catalog
  // changes, so useSyncExternalStore consumers re-render after a background load.
  let version = 0;
  const listeners = new Set<() => void>();

  function emit(): void {
    for (const listener of listeners) listener();
  }

  /** Subscribe to catalog changes; returns an unsubscribe fn. */
  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  /** Snapshot for useSyncExternalStore — stable until the catalog (re)loads. */
  function getVersion(): number {
    return version;
  }

  function readSetting(key: string): string | null {
    try {
      return storage.get(key);
    } catch {
      return null;
    }
  }

  function writeSetting(key: string, value: string): void {
    try {
      storage.set(key, value);
    } catch {
      // best-effort (quota / private mode / closed db)
    }
  }

  /**
   * Load the cached info map (if fresh), else null. Entries are normalized so
   * a cache written by an older build (pre-`modes` shape) can't crash consumers.
   */
  function loadCache(): InfoMap | null {
    const at = Number(readSetting(cacheKeys.infoAt) ?? 0);
    if (!at || now() - at > CACHE_TTL_MS) return null;
    const raw = readSetting(cacheKeys.info);
    const rawProtocols = readSetting(cacheKeys.protocols);
    if (!raw || !rawProtocols) return null;
    try {
      protocolCache = JSON.parse(rawProtocols) as Record<string, WireProtocol>;
      const parsed = JSON.parse(raw) as Record<string, ModelInfo>;
      const map: InfoMap = {};
      for (const [id, info] of Object.entries(parsed)) {
        const norm = normalizeModelInfo(info);
        if (norm) map[id] = norm;
      }
      return map;
    } catch {
      return null;
    }
  }

  /** Load the cached canonical owner map (if fresh), else null. */
  function loadCanonicalCache(): Record<string, string> | null {
    const at = Number(readSetting(cacheKeys.canonicalAt) ?? 0);
    if (!at || now() - at > CACHE_TTL_MS) return null;
    const raw = readSetting(cacheKeys.canonical);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Record<string, string>;
    } catch {
      return null;
    }
  }

  /**
   * Ensure the canonical owner map is loaded (memory → storage → network).
   * Never throws; returns null on total failure. De-duped, and bumps the
   * version so pickers re-render once the authoritative owners arrive.
   */
  async function ensureCanonical(): Promise<Record<string, string> | null> {
    if (canonicalCache) return canonicalCache;
    const cached = loadCanonicalCache();
    if (cached) {
      canonicalCache = cached;
      version += 1;
      emit();
      return cached;
    }
    if (canonicalInflight) return canonicalInflight;
    canonicalInflight = (async () => {
      try {
        const res = await fetchFn(CANONICAL_URL, { headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error(`models.dev canonical ${res.status}`);
        const map = parseCanonicalCatalog(await res.json());
        canonicalCache = map;
        version += 1;
        writeSetting(cacheKeys.canonical, JSON.stringify(map));
        writeSetting(cacheKeys.canonicalAt, String(now()));
        emit();
        return map;
      } catch {
        return null;
      } finally {
        canonicalInflight = null;
      }
    })();
    return canonicalInflight;
  }

  /**
   * Ensure the id→info map is loaded (memory → storage → network).
   * Best-effort; returns an empty map on total failure. Safe to call
   * repeatedly; de-duped. Emits on every successful load.
   */
  async function ensureMap(): Promise<InfoMap> {
    // Warm the canonical owner map alongside the info map (de-duped; returns
    // immediately when already loaded or in-flight).
    void ensureCanonical();
    if (memoryCache) return memoryCache;
    const cached = loadCache();
    if (cached) {
      memoryCache = cached;
      version += 1;
      emit();
      options.onCatalogLoaded?.();
      return cached;
    }
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const res = await fetchFn(API_URL, { headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error(`models.dev ${res.status}`);
        const catalog: unknown = await res.json();
        const map = parseModelCatalog(catalog);
        memoryCache = map;
        protocolCache = parseEndpointProtocols(catalog);
        version += 1;
        writeSetting(cacheKeys.info, JSON.stringify(map));
        writeSetting(cacheKeys.protocols, JSON.stringify(protocolCache));
        writeSetting(cacheKeys.infoAt, String(now()));
        emit();
        options.onCatalogLoaded?.();
        return map;
      } catch {
        // Don't cache the empty result — leaving memoryCache unset lets the
        // next call retry (inflight still de-dupes concurrent callers).
        return {};
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  /**
   * Synchronous lookup from the in-memory cache. Null until the catalog has
   * loaded at least once (call prewarmModelCatalog()/modelInfoForModel() and
   * subscribe to know when data arrives).
   */
  function getModelInfo(modelId: string): ModelInfo | null {
    if (!modelId || !memoryCache) return null;
    return lookupModelInfo(memoryCache, modelId);
  }

  /** Test seam: seed the in-memory catalog so derived helpers can be tested. */
  function setModelInfoCacheForTest(map: Record<string, ModelInfo> | null): void {
    memoryCache = map;
  }

  /**
   * Resolve PRICED model info: exact/normalized lookup first, then the fuzzy
   * whole-token match (a gateway/proxy id that embeds a catalog id). Entries
   * with no pricing are skipped so the fuzzy pass lands on a priced variant.
   */
  function getPricedModelInfo(modelId: string): ModelInfo | null {
    const hasPricing = (info: ModelInfo) => (info.input ?? 0) > 0 || (info.output ?? 0) > 0;
    const resolvePriced = (id: string): ModelInfo | null => {
      const direct = getModelInfo(id);
      if (direct && hasPricing(direct)) return direct;
      const map = memoryCache;
      if (!map) return null;
      const base = id.toLowerCase();
      const boundary = (s: string, start: number) => start === 0 || /[-/:._]/.test(s[start - 1] ?? "");
      for (const [catId, info] of Object.entries(map)) {
        if (!hasPricing(info)) continue;
        const nid = catId.toLowerCase();
        if (nid && base.endsWith(nid) && boundary(base, base.length - nid.length)) return info;
        if (nid.endsWith(base) && boundary(nid, nid.length - base.length)) return info;
      }
      return null;
    };
    const priced = resolvePriced(modelId);
    if (priced) return priced;
    // Retry with trailing qualifier segments stripped — handles region / date /
    // reasoning suffixes that no catalog id carries verbatim.
    let candidate = modelId;
    for (let i = 0; i < 3; i++) {
      const next = candidate.replace(/[-:.][a-z0-9]+$/i, "");
      if (next === candidate || !next) break;
      candidate = next;
      const hit = resolvePriced(candidate);
      if (hit) return hit;
    }
    return null;
  }

  /** The raw in-memory catalog map (null until loaded once). */
  function getCatalogMap(): Record<string, ModelInfo> | null {
    return memoryCache;
  }

  /** The per-model wire-protocol map (null until loaded once). */
  function getProtocolCache(): Record<string, WireProtocol> | null {
    return protocolCache;
  }

  /** Async lookup that loads/refreshes the catalog first. Never throws. */
  async function modelInfoForModel(modelId: string): Promise<ModelInfo | null> {
    if (!modelId) return null;
    const map = await ensureMap();
    return lookupModelInfo(map, modelId);
  }

  /**
   * Context window for a model id, or `fallback` when unknown. Exact match
   * first, then normalized/fuzzy so proxy or gateway ids still resolve.
   */
  async function contextLimitForModel(
    modelId: string,
    fallback = DEFAULT_CONTEXT_LIMIT,
  ): Promise<number> {
    if (!modelId) return fallback;
    return (await modelInfoForModel(modelId))?.context ?? fallback;
  }

  /** Warm the catalog cache in the background (best-effort, fire-and-forget). */
  function prewarmModelCatalog(): void {
    void ensureMap();
  }

  /**
   * The protocol `model` must use at `baseUrl` when the endpoint dictates one,
   * else null. Also null until the catalog has loaded.
   */
  function endpointProtocolFor(baseUrl: string, model: string): WireProtocol | null {
    return protocolForEndpointModel(protocolCache, baseUrl, model);
  }

  /**
   * The protocol `model` must use at `baseUrl`, loading the catalog first when
   * the endpoint dictates one. Only OpenCode does, so other endpoints never
   * trigger a fetch (offline with no cache, that would repeat on every chat).
   */
  async function resolveEndpointProtocol(baseUrl: string, model: string): Promise<WireProtocol | null> {
    if (!opencodeSlugForBaseUrl(baseUrl)) return null;
    if (!protocolCache) await ensureMap();
    return protocolForEndpointModel(protocolCache, baseUrl, model);
  }

  /**
   * Provider slug whose logo identifies `modelId`: canonical owner, then the
   * brand heuristic, then the flattened catalog's provider. Best-effort.
   */
  function getLogoProvider(modelId: string): string | null {
    if (!modelId) return null;
    return logoProviderFor(modelId, getModelInfo(modelId)?.provider ?? null, canonicalCache);
  }

  /** models.dev logo URL for `modelId`, or null when nothing resolves. */
  function modelLogoUrl(modelId: string): string | null {
    const provider = getLogoProvider(modelId);
    return provider ? providerLogoUrl(provider) : null;
  }

  function fetchLogoSvg(slug: string): void {
    if (logoSvgCache.has(slug) || logoSvgInflight.has(slug)) return;
    const p = (async () => {
      try {
        // Same injected fetch as the catalog: tests and mobile keep one path.
        const res = await fetchFn(providerLogoUrl(slug), { headers: { Accept: "image/svg+xml" } });
        if (!res.ok) return null;
        const text = await res.text();
        if (!/^\s*<svg[\s>]/i.test(text) || !/<\/svg>\s*$/i.test(text)) return null;
        logoSvgCache.set(slug, text);
        version += 1;
        emit();
        return text;
      } catch {
        return null;
      } finally {
        logoSvgInflight.delete(slug);
      }
    })();
    logoSvgInflight.set(slug, p);
  }

  /**
   * Resolve a provider slug to inline SVG markup (cached, lazy-fetched). While
   * the SVG isn't cached it kicks off a fetch and returns null; callers render
   * a generic glyph and re-render when the version bumps.
   */
  function getOrFetchLogoSvg(slug: string): string | null {
    const cached = logoSvgCache.get(slug);
    if (cached) return cached;
    fetchLogoSvg(slug);
    return null;
  }

  return {
    subscribe,
    getVersion,
    ensureLoaded: ensureMap,
    getModelInfo,
    setModelInfoCacheForTest,
    getPricedModelInfo,
    getCatalogMap,
    getProtocolCache,
    modelInfoForModel,
    contextLimitForModel,
    prewarmModelCatalog,
    endpointProtocolFor,
    resolveEndpointProtocol,
    getLogoProvider,
    modelLogoUrl,
    getOrFetchLogoSvg,
  };
}
