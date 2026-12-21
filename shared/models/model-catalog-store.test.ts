/**
 * The shared catalog store: fetch-once + persist, cache reuse, subscribe API,
 * fallback, priced lookup and the OpenCode protocol map.
 */
import { describe, expect, it, vi } from "vitest";
import {
  createModelCatalogStore,
  type ModelCatalogCacheKeys,
  type ModelCatalogFetchResponse,
  type ModelCatalogStorage,
} from "./model-catalog-store";

const API = "https://models.dev/api.json";
const CANONICAL = "https://models.dev/models.json";

const catalog = {
  openai: {
    models: {
      "gpt-5": {
        limit: { context: 1_000_000, output: 128_000 },
        cost: { input: 1.25, output: 10 },
        modalities: { input: ["text"] },
        tool_call: true,
        temperature: false,
      },
    },
  },
  "opencode-go": {
    npm: "@ai-sdk/openai-compatible",
    models: { "qwen3.6-plus": { provider: { npm: "@ai-sdk/anthropic" } } },
  },
};

const canonical = {
  "openai/gpt-5": { name: "GPT-5" },
  "opencode-go/qwen3.6-plus": { name: "Qwen 3.6 Plus" },
};

const cacheKeys: ModelCatalogCacheKeys = {
  info: "info",
  infoAt: "infoAt",
  protocols: "protocols",
  canonical: "canonical",
  canonicalAt: "canonicalAt",
};

function response(body: unknown): ModelCatalogFetchResponse {
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
}

function memoryStorage(): ModelCatalogStorage & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    get: (key) => map.get(key) ?? null,
    set: (key, value) => {
      map.set(key, value);
    },
  };
}

function catalogFetch(): (url: string) => Promise<ModelCatalogFetchResponse> {
  return async (url: string) => response(url === API ? catalog : canonical);
}

describe("createModelCatalogStore", () => {
  it("fetches once, persists, and a later store reads the cache without network", async () => {
    const storage = memoryStorage();
    const fetch = vi.fn(catalogFetch());
    const first = createModelCatalogStore({ storage, fetch, cacheKeys });
    expect(await first.contextLimitForModel("gpt-5")).toBe(1_000_000);
    expect(storage.map.has(cacheKeys.info)).toBe(true);

    const secondFetch = vi.fn(catalogFetch());
    const second = createModelCatalogStore({ storage, fetch: secondFetch, cacheKeys });
    expect(await second.contextLimitForModel("gpt-5")).toBe(1_000_000);
    expect(secondFetch).not.toHaveBeenCalled();
  });

  it("bumps the version and notifies subscribers when the catalog arrives", async () => {
    const store = createModelCatalogStore({
      storage: memoryStorage(),
      fetch: catalogFetch(),
      cacheKeys,
    });
    let notifications = 0;
    const unsubscribe = store.subscribe(() => notifications++);
    const before = store.getVersion();
    await store.ensureLoaded();
    expect(store.getVersion()).toBeGreaterThan(before);
    expect(notifications).toBeGreaterThan(0);
    unsubscribe();
  });

  it("falls back to the configured context limit when the catalog is unavailable", async () => {
    const store = createModelCatalogStore({
      storage: memoryStorage(),
      fetch: async () => {
        throw new Error("offline");
      },
      cacheKeys,
    });
    expect(await store.contextLimitForModel("unknown-model", 4096)).toBe(4096);
    expect(await store.contextLimitForModel("unknown-model")).toBe(128_000);
    expect(store.getModelInfo("unknown-model")).toBeNull();
  });

  it("reuses a fresh cache but refetches after the TTL", async () => {
    const storage = memoryStorage();
    let clock = 1_000;
    const now = () => clock;
    const first = createModelCatalogStore({
      storage, fetch: catalogFetch(), cacheKeys, now,
    });
    await first.ensureLoaded();

    clock += 8 * 24 * 60 * 60 * 1000; // past the weekly TTL
    const fetch = vi.fn(catalogFetch());
    const second = createModelCatalogStore({
      storage, fetch, cacheKeys, now,
    });
    await second.ensureLoaded();
    expect(fetch).toHaveBeenCalled();
  });

  it("resolves priced info through gateway ids and exposes the protocol map", async () => {
    const store = createModelCatalogStore({
      storage: memoryStorage(),
      fetch: catalogFetch(),
      cacheKeys,
    });
    await store.ensureLoaded();
    expect(store.getPricedModelInfo("gateway/gpt-5")?.context).toBe(1_000_000);
    expect(store.endpointProtocolFor("https://opencode.ai/zen/go/v1", "qwen3.6-plus"))
      .toBe("anthropic-messages");
  });

  it("only loads the catalog for endpoints that dictate a protocol", async () => {
    const fetch = vi.fn(catalogFetch());
    const store = createModelCatalogStore({ storage: memoryStorage(), fetch, cacheKeys });
    expect(await store.resolveEndpointProtocol("https://api.openai.com/v1", "gpt-5")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    expect(await store.resolveEndpointProtocol("https://opencode.ai/zen/go/v1", "qwen3.6-plus"))
      .toBe("anthropic-messages");
    expect(fetch).toHaveBeenCalled();
  });
});
