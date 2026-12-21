/**
 * Embedding model-id resolution, shared by the runtime client and the IPC
 * handlers.
 *
 * Imports `manifest.ts`, which resolves `app.getPath("userData")` at module
 * load, so this is Electron-main-only: the standalone MCP runtime must not
 * import it (see `mcp/tools/graph.ts`).
 */
import { EMBED_MODEL_ID } from "./types";
import * as manifest from "./manifest";

/** The user's stored default embedding model, else the built-in one. */
export function getDefaultModelId(): string {
  return manifest.readDefaultModelId() ?? EMBED_MODEL_ID;
}

/**
 * Resolve the embedding model to use from the user's configured preferences.
 *
 * Why this exists: the persisted cache (`ai-settings-cache.json`) and
 * `default-model.json` can both reference a model id that is no longer in
 * `SUPPORTED_EMBEDDING_MODELS` — typically after a model swap (e.g. Nomic →
 * bge-small in v2.1.4). `pruneOrphanedModels()` resets `default-model.json`
 * but NOT the renderer-facing cache. Without this validator, IPC handlers
 * forward the stale id to the embeddings server, which then tries to load
 * the just-pruned onnx files and crashes.
 *
 * Returns the first candidate that is supported, else `EMBED_MODEL_ID`.
 * Callers should persist a correction when the resolved id differs from the
 * cached value. Resolution order: explicit arg → cached modelId → stored
 * default → `EMBED_MODEL_ID`.
 */
export function resolveEmbeddingModelId(
  ...candidates: Array<string | null | undefined>
): string {
  for (const c of candidates) {
    if (c && manifest.SUPPORTED_EMBEDDING_MODELS[c]) return c;
  }
  return EMBED_MODEL_ID;
}
