/* eslint-disable @typescript-eslint/no-explicit-any */
import Database from "better-sqlite3";
import {
  getKnowledgeGraph,
  getNeighbours,
  getSemanticNeighbors,
  type GraphFilters,
  type EdgeType,
  type GraphNode,
  type GraphEdge,
  type KnowledgeGraph,
  type NeighboursResult,
} from "../../db/graph-queries";
import { insertNotification } from "../db";
import { errMsg } from "../../host-shared/errors";
import { citedPassage } from "../../../shared/notes/passages";
import type { AdjacentNote } from "../../../shared/types/embeddings";

/**
 * Compact a `GraphNode` for the MCP return surface.
 *
 * Optimisations:
 *  - Drop `workspaceId` (every node in a workspace-scoped graph has the same value).
 *  - Flatten the `meta` object: project membership, tag ids, etc. get hoisted onto
 *    the node only when present. Empty `meta: {}` becomes nothing.
 *  - Never emit null/undefined fields.
 */
function compactNode(n: GraphNode): Record<string, unknown> {
  const out: Record<string, unknown> = { id: n.id, type: n.type, title: n.title };
  if (n.projectId) out.projectId = n.projectId;
  const m = n.meta;
  if (m) {
    if (m.status !== undefined) out.status = m.status;
    if (m.priority !== undefined) out.priority = m.priority;
    if (m.assignee) out.assignee = m.assignee;
    if (m.tagIds && m.tagIds.length > 0) out.tagIds = m.tagIds;
    if (m.isPinned) out.isPinned = m.isPinned;
    if (m.snippet) out.snippet = m.snippet;
    if (m.color) out.color = m.color;
    if (m.isArchived) out.isArchived = m.isArchived;
  }
  return out;
}

/**
 * Compact a `GraphEdge` for the MCP return surface.
 *
 * Optimisations:
 *  - Drop the synthetic `id` (built as `${type}:${src}:${tgt}:${seq}`) — agents
 *    identify edges by source+target+type.
 *  - Drop predictable labels: "belongs to" (project-member) and "tagged"
 *    (tag-member) are entirely derived from the edge type.
 *  - Omit empty `label` / `weight` / section titles.
 *
 * Stable order: s, t, type, label?, w?, sSec?, tSec?
 */
function compactEdge(e: GraphEdge): Record<string, unknown> {
  const out: Record<string, unknown> = { s: e.source, t: e.target, type: e.type };
  let label = e.label;
  if (e.type === "project-member") label = undefined; // always "belongs to"
  else if (e.type === "tag-member") label = undefined;  // always "tagged"
  if (label) out.label = label;
  if (e.weight !== undefined) out.w = e.weight;
  if (e.sourceSectionTitle) out.sSec = e.sourceSectionTitle;
  if (e.targetSectionTitle) out.tSec = e.targetSectionTitle;
  return out;
}

// Key order compactEdge emits (matches the order above).
const EDGE_FIELDS = ["s", "t", "label", "w", "sSec", "tSec"] as const;

// Key order compactNode emits, used for column-encoding (must match emit order).
// `type` is omitted because compactGraph partitions nodes by type — the block
// key in the output tells the consumer the type, so the per-row `type` cell
// would be redundant.
const NODE_FIELDS = ["id", "title", "projectId", "status", "priority",
                     "assignee", "tagIds", "isPinned", "snippet", "color", "isArchived"] as const;

/**
 * Column-encode an array of records into `{ fields, rows }` form
 * (à la Headroom's SmartCrusher). Saves every per-row key repetition plus
 * structural `{}`/`""` overhead.
 *
 * `fieldOrder` must list every key that could appear on a record, in emit
 * order. Records that omit a key get `null` in that column.
 *
 * Only worth it once `rows.length × fieldOrder.length` is large enough that
 * key-name repetition exceeds the header tax — call sites decide when to
 * invoke this (see `columnEncodeIfBig`).
 *
 * **Important optimisation**: any field that is absent from *every* record is
 * omitted from the header and never appears in any row. Combined with
 * type-partitioned blocks (see `compactGraph`), this means projects never
 * carry a `snippet` column, notes never carry a `color` column, etc.
 */
function columnEncode(
  records: Record<string, unknown>[],
  fieldOrder: readonly string[],
): { fields: string[]; rows: unknown[][] } {
  // Determine which fields actually appear on at least one record.
  const presentFields = fieldOrder.filter((f) =>
    records.some((r) => r[f] !== undefined && r[f] !== null),
  );
  const rows = records.map((r) =>
    presentFields.map((f) => (r[f] === undefined ? null : r[f])),
  );
  return { fields: [...presentFields], rows };
}

/**
 * Threshold below which column encoding costs more bytes than it saves.
 *
 * With type-partitioned blocks, every row in a group has roughly the same
 * field set, so the cross-over is low — typically 3-4 rows. We pick 4 to
 * stay safely above the break-even point even for very narrow (1-2 field)
 * blocks like `tag-member` edges.
 */
const COLUMN_THRESHOLD = 4;

/**
 * Apply column encoding only for large arrays. For small arrays the per-row
 * JSON-overhead of `{key:val}` is already small and verbose form is more
 * legible to a model parsing positionally.
 */
function columnEncodeIfBig(
  records: Record<string, unknown>[],
  fieldOrder: readonly string[],
): { fields: string[]; rows: unknown[][] } | Record<string, unknown>[] {
  if (records.length >= COLUMN_THRESHOLD) return columnEncode(records, fieldOrder);
  return records;
}

/**
 * Build a compact MCP-return-shaped knowledge graph from the DB-layer graph.
 *
 * **Type-partitioned column encoding** (the big win):
 * Nodes are grouped by `type` and each group is column-encoded independently
 * with only the fields its members actually use. This drops both the `type`
 * column (it's the group key, so `"projects"`/`"notes"`/`"cards"`/`"tags"`
 * implies every row's type) and every field that node-type never produces
 * (projects never have `snippet`, tags never have `priority`, …).
 *
 * The same trick applies to edges, partitioned by edge `type` — `s`/`t`/`type`
 * becomes `s`/`t` only when the block is a `project-member`/`tag-member` group
 * (which never have label/weight/section titles), etc.
 *
 * Output shape:
 *   { nodes: { projects?: {...}, notes?: {...}, cards?: {...}, tags?: {...} },
 *     edges: { "project-member"?: {...}, "tag-member"?: {...}, "note-card"?: {...}, … } }
 *
 * A consumer reads `<shape>.nodes[type].rows` and decodes per `<shape>.nodes[type].fields`.
 * An absent block means "no nodes of that type".
 */
function compactGraph(graph: KnowledgeGraph): Record<string, unknown> {
  // Group nodes by type, dropping the (now redundant) `type` field from each row.
  const nodesByType = new Map<string, Record<string, unknown>[]>();
  for (const n of graph.nodes) {
    const compact = compactNode(n);
    const { type } = compact as { type: string };
    delete compact.type;
    let bucket = nodesByType.get(type);
    if (!bucket) { bucket = []; nodesByType.set(type, bucket); }
    bucket.push(compact);
  }
  const nodesObj: Record<string, unknown> = {};
  for (const [type, records] of nodesByType) {
    nodesObj[type] = columnEncodeIfBig(records, NODE_FIELDS);
  }

  // Group edges by type, dropping the `type` field from each row (it's the block key).
  const edgesByType = new Map<string, Record<string, unknown>[]>();
  for (const e of graph.edges) {
    const compact = compactEdge(e);
    const { type } = compact as { type: string };
    delete compact.type;
    let bucket = edgesByType.get(type);
    if (!bucket) { bucket = []; edgesByType.set(type, bucket); }
    bucket.push(compact);
  }
  const edgesObj: Record<string, unknown> = {};
  for (const [type, records] of edgesByType) {
    edgesObj[type] = columnEncodeIfBig(records, EDGE_FIELDS);
  }

  return { nodes: nodesObj, edges: edgesObj };
}

export function get_knowledge_graph(db: Database.Database, args: Record<string, any>) {
  const { workspaceId, projectIds, includeAuto = true, nodeTypes, edgeTypes } = args;
  if (!workspaceId) return { error: "workspaceId is required" };

  // Delegate to the canonical implementation in graph-queries.ts.
  // MCP filter shape maps 1:1 onto GraphFilters:
  //   { projectIds?, includeAuto, nodeTypes?, edgeTypes? }
  const filters: GraphFilters = {
    includeAuto: includeAuto as boolean,
    ...(Array.isArray(projectIds) && projectIds.length > 0 ? { projectIds: projectIds as string[] } : {}),
    ...(Array.isArray(nodeTypes) ? { nodeTypes: nodeTypes as GraphFilters["nodeTypes"] } : {}),
    ...(Array.isArray(edgeTypes) ? { edgeTypes: edgeTypes as EdgeType[] } : {}),
  };

  const graph = getKnowledgeGraph(db, workspaceId as string, filters);
  insertNotification(db, "get_knowledge_graph", "Knowledge graph retrieved", `${graph.nodes.length} nodes, ${graph.edges.length} edges`);
  return compactGraph(graph);
}

export function get_neighbors(db: Database.Database, args: Record<string, any>) {
  const { workspaceId, nodeId, depth = 1, edgeTypes } = args;
  if (!workspaceId || !nodeId) return { error: "workspaceId and nodeId are required" };

  const result: NeighboursResult = getNeighbours(
    db,
    workspaceId as string,
    nodeId as string,
    depth as number,
    Array.isArray(edgeTypes) ? edgeTypes as EdgeType[] : undefined,
  );

  // Slim the center node to just the fields the agent needs for orientation.
  // Each neighbour is reduced to { id, type, title, distance, edgeType, edgeLabel? }.
  const center = result.center ? compactNode(result.center as GraphNode) : null;
  const neighbours = result.neighbours.map((nb) => {
    const node = compactNode(nb.node);
    const edge = compactEdge(nb.edge);
    return {
      id: node.id,
      type: node.type,
      title: node.title,
      ...(node.projectId ? { projectId: node.projectId } : {}),
      ...(node.snippet ? { snippet: node.snippet } : {}),
      distance: nb.distance,
      edgeType: edge.type,
      ...(edge.label !== undefined ? { edgeLabel: edge.label } : {}),
      ...(edge.w !== undefined ? { w: edge.w } : {}),
    };
  });
  return { center, neighbours };
}

export function get_semantic_neighbors(db: Database.Database, args: Record<string, any>) {
  const { noteId, workspaceId } = args;
  if (!noteId) return { error: "noteId is required" };
  if (!workspaceId) return { error: "workspaceId is required" };
  const neighbors = getSemanticNeighbors(db, noteId as string, workspaceId as string);
  insertNotification(db, "get_semantic_neighbors", "Semantic neighbors retrieved", `${neighbors.length} related notes for ${noteId}`);
  // Omit section-title fields when null (most edges don't carry them).
  return {
    noteId,
    neighbors: neighbors.map((nb) => {
      const out: Record<string, unknown> = { noteId: nb.noteId, title: nb.title, weight: nb.weight };
      if (nb.sourceSectionTitle) out.sourceSectionTitle = nb.sourceSectionTitle;
      if (nb.targetSectionTitle) out.targetSectionTitle = nb.targetSectionTitle;
      return out;
    }),
  };
}

/**
 * Shared driver for the semantic-search MCP tools. Handles the identical
 * validation, embeddings-runtime setup, model/k resolution, embed callback,
 * notification, and error handling for both notes and tasks — the only
 * difference is the ranking function and the notification labels.
 */
async function runSemanticSearch(
  db: Database.Database,
  args: Record<string, any>,
  opts: {
    toolName: string;
    notifyTitle: string;
    /** False for a search run inside another read (query_db's near), which must write nothing. */
    notify?: boolean;
    search: (
      workspaceId: string,
      query: string,
      k: number,
      model: string,
      embed: (texts: string[], task: import("../../embeddings/types").EmbedTask) => Promise<number[][]>,
    ) => Promise<unknown[]>;
  },
) {
  const { workspaceId, query, k } = args;
  if (!workspaceId) return { error: "workspaceId is required" };
  if (!query || typeof query !== "string" || !query.trim()) {
    return { error: "query is required" };
  }
  // The standalone MCP server has no Electron dependency, so it can't import
  // `embeddings/model-id.ts` (whose manifest module calls
  // `app.getPath("userData")` at top-level). Instead we call the unified
  // runtime's HTTP API directly via
  // `embedViaRuntime`. If Cairn isn't running and the runtime can't be
  // spawned, we fall back to a graceful error message.
  const { embedViaRuntime } = await import("../../runtime/port-discovery");
  const { getEmbeddingsSettingsCached } = await import("../../lib/config-cache");
  const { EMBED_MODEL_ID } = await import("../../embeddings/types");

  const settings = getEmbeddingsSettingsCached();
  if (!settings.enabled) {
    return { error: "Embeddings are not enabled. Enable them in Settings → Embeddings first." };
  }
  const model = settings.modelId ?? EMBED_MODEL_ID;
  const kVal = typeof k === "number" && k > 0 ? Math.min(Math.floor(k), 100) : 5;

  const embedFn = async (texts: string[], task: import("../../embeddings/types").EmbedTask): Promise<number[][]> => {
    const vectors = await embedViaRuntime(texts, task, model);
    if (vectors === null) {
      throw new Error("Embeddings runtime is not available. Start the Cairn app to enable semantic search.");
    }
    return vectors;
  };

  try {
    const results = await opts.search(workspaceId as string, query as string, kVal, model, embedFn);
    if (opts.notify !== false) insertNotification(db, opts.toolName, opts.notifyTitle, `query="${String(query).slice(0, 60)}" → ${results.length} hits`);
    return { query, model, results };
  } catch (e) {
    const msg = errMsg(e);
    return { error: msg };
  }
}

export async function search_notes_semantic(db: Database.Database, args: Record<string, any>, { notify = true }: { notify?: boolean } = {}) {
  const { searchAdjacent } = await import("../../embeddings/service");
  return runSemanticSearch(db, args, {
    toolName: "search_notes_semantic",
    notifyTitle: "Semantic search",
    notify,
    search: async (workspaceId, query, k, model, embed) =>
      withPassages(db, query, await searchAdjacent(db, workspaceId, query, k, [], model, embed)),
  });
}

/**
 * Add each hit's matching passage (the section the index ranked best) and a
 * citation keyed by note id, so a reply can quote and link the source without
 * reading every note in full.
 */
export function withPassages(db: Database.Database, query: string, hits: AdjacentNote[]): Array<AdjacentNote & { passage?: string; heading?: string; cite?: string }> {
  if (hits.length === 0) return hits;
  const ids = hits.map((h) => h.noteId);
  const rows = db.prepare(`SELECT id, title, coalesce(content, '') AS content FROM notes WHERE id IN (${ids.map(() => "?").join(",")})`)
    .all(...ids) as { id: string; title: string; content: string }[];
  const byId = new Map(rows.map((r) => [r.id, r]));
  return hits.map((h) => {
    const note = byId.get(h.noteId);
    const cited = note ? citedPassage(note.id, note.title, note.content, { query, sectionTitle: h.sectionTitle }) : null;
    return cited ? { ...h, ...cited } : h;
  });
}

/** Semantic search over TASK CARDS (parallel to search_notes_semantic). */
export async function search_tasks_semantic(db: Database.Database, args: Record<string, any>, { notify = true }: { notify?: boolean } = {}) {
  const { searchAdjacentTasks } = await import("../../embeddings/service");
  return runSemanticSearch(db, args, {
    toolName: "search_tasks_semantic",
    notifyTitle: "Semantic task search",
    notify,
    search: (workspaceId, query, k, model, embed) => searchAdjacentTasks(db, workspaceId, query, k, model, embed),
  });
}
