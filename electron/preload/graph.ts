/** Knowledge graph and local embeddings. */

import { invokeContract } from "./ipc";
import type { GraphEdgeType } from "../../shared/types/domain";
import type { GraphQueryFilters } from "../../shared/types/graph";

export const graphApi = {
  // ── Knowledge Graph ───────────────────────────
  graph: {
    get:       (workspaceId: string, filters?: GraphQueryFilters) => invokeContract("db:graph:get", { workspaceId, filters }),
    neighbors: (workspaceId: string, nodeId: string, depth?: number, edgeTypes?: GraphEdgeType[]) =>
                 invokeContract("db:graph:neighbors", { workspaceId, nodeId, depth, edgeTypes }),
    recompute: (workspaceId: string, entityIds?: string[]) => invokeContract("db:graph:recompute", { workspaceId, entityIds }),
  },

  // ── Embeddings (local semantic search + knowledge graph) ────
  embeddings: {
    needsReindex: () => invokeContract("embeddings:needsReindex"),
    projections: (workspaceId: string) => invokeContract("embeddings:projections", { workspaceId }),
    reindex: (workspaceId: string, noteIds?: string[], model?: string) =>
      invokeContract("db:embeddings:reindex", { workspaceId, noteIds, model }),
    search: (workspaceId: string, queryText: string, opts?: {
      queryNoteId?: string;
      k?: number;
      excludeIds?: string[];
      model?: string;
    }) => invokeContract("db:embeddings:search", { workspaceId, queryText, ...opts }),
    recomputeProjections: (workspaceId: string, model?: string) =>
      invokeContract("db:embeddings:recomputeProjections", { workspaceId, model }),
    getSettings: () => invokeContract("app:getEmbeddingsSettings"),
    saveSettings: (config: { enabled?: boolean; modelId?: string }) => invokeContract("app:saveEmbeddingsSettings", { config }),
  },
} as const;
