/**
 * IPC contract: data core.
 *
 * Part of `shared/ipc/contract.ts`, which composes every domain interface
 * into `IpcContract`. Split out to keep each domain navigable; channel names
 * and payloads are unchanged.
 */
import type { NoteSnippet } from "../../notes/search";
import type { BoardColumn, CardCreateInput, CardPatch, ColumnCreateInput, ColumnPatch, TaskCard } from "../../types/board";
import type { GraphEdgeType } from "../../types/domain";
import type { FlowAiConfig, FlowEdgeCreateInput, FlowNodeCreateInput, FlowNodePatch, IdeaFlowEdge, IdeaFlowNode, ResolvedIdeaFlow, UrlMetadata } from "../../types/flow";
import type { GraphQueryFilters, KnowledgeGraph, NeighboursResult } from "../../types/graph";
import type { Note, NoteBody, NoteCreateInput, NotePatch } from "../../types/notes";
import type { Project, ProjectCreateInput, ProjectMergeResult, ProjectPatch, ProjectSettings, Tag, TagCreateInput, TagPatch, Workspace, WorkspaceCreateInput, WorkspacePatch } from "../../types/workspace";

export interface DataCoreContract {
  // ── Workspaces & projects ────────────────────────────────────────────────
  "db:workspace:list": { args: []; result: Workspace[] };
  "db:workspace:create": { writes: true; args: [input: WorkspaceCreateInput]; result: Workspace };
  "db:workspace:update": { writes: true; args: [req: { id: string; patch: WorkspacePatch }]; result: Workspace };
  /** All projects when workspaceId is omitted. */
  "db:project:list": { args: [req: { workspaceId?: string }]; result: Project[] };
  "db:project:create": {
    writes: true;
    args: [input: ProjectCreateInput];
    result: { project: Project; columns: BoardColumn[] };
  };
  /** A rename also moves the project's notes folder on disk. */
  "db:project:update": { writes: true; args: [req: { id: string; patch: ProjectPatch }]; result: Project };
  /** Merged into the stored settings; a null/undefined value removes that key. null if the project is gone. */
  "db:project:updateSettings": {
    writes: true;
    args: [req: { id: string; settings: Partial<Record<keyof ProjectSettings, unknown>> }];
    result: Project | null;
  };
  "db:project:delete": { writes: true; args: [req: { id: string }]; result: void };
  /** Move everything from source into target, then delete source. */
  "db:project:merge": { writes: true; args: [req: { sourceId: string; targetId: string }]; result: ProjectMergeResult };

  // ── Board ────────────────────────────────────────────────────────────────
  "db:column:list": { args: [req: { projectId?: string }]; result: BoardColumn[] };
  "db:column:create": { writes: true; args: [input: ColumnCreateInput]; result: BoardColumn };
  "db:column:update": { writes: true; args: [req: { id: string; patch: ColumnPatch }]; result: BoardColumn };
  /** Deletes the column's cards too. */
  "db:column:delete": { writes: true; args: [req: { id: string }]; result: void };
  /** Live (non-tombstoned) cards, by project or column. */
  "db:card:list": { args: [opts: { projectId?: string; columnId?: string } | undefined]; result: TaskCard[] };
  /** Rejects an empty title. */
  "db:card:create": { writes: true; args: [input: CardCreateInput]; result: TaskCard };
  "db:card:update": { writes: true; args: [req: { id: string; patch: CardPatch }]; result: TaskCard };
  "db:card:moveToProject": {
    writes: true;
    args: [req: { id: string; projectId: string; columnId: string; order: number }];
    result: TaskCard;
  };
  "db:card:delete": { writes: true; args: [req: { id: string }]; result: void };
  /** Archive every card in a column. */
  "db:cards:archive-done": { writes: true; args: [req: { columnId: string }]; result: { archived: number } };
  /** Rejects self-blocks, cross-project blockers and cycles. */
  "db:card:addBlocker": { writes: true; args: [req: { cardId: string; blockerCardId: string }]; result: TaskCard };
  "db:card:removeBlocker": { writes: true; args: [req: { cardId: string; blockerCardId: string }]; result: TaskCard };
  /** Open, non-done cards whose blockers are all resolved. */
  "db:card:ready": { args: [req: { projectId?: string }]; result: TaskCard[] };

  // ── Tags ─────────────────────────────────────────────────────────────────
  "db:tag:list": { args: [req: { workspaceId?: string }]; result: Tag[] };
  "db:tag:create": { writes: true; args: [input: TagCreateInput]; result: Tag };
  "db:tag:update": { writes: true; args: [req: { id: string; patch: TagPatch }]; result: Tag };
  "db:tag:delete": { writes: true; args: [req: { id: string }]; result: void };

  // ── Notes ────────────────────────────────────────────────────────────────
  /** Live notes (no tombstones), newest first; all projects when projectId is omitted. */
  "db:note:list": { args: [req: { projectId?: string }]; result: Note[] };
  "db:note:create": { writes: true; args: [note: NoteCreateInput]; result: Note };
  /** Title changes also rename the .md file and rewrite inbound [[wikilinks]]. */
  "db:note:update": { writes: true; args: [req: { id: string; patch: NotePatch }]; result: Note };
  /** Soft delete (tombstone) + .md removal. */
  "db:note:delete": { writes: true; args: [req: { id: string }]; result: void };
  "db:note:moveToFolder": { writes: true; args: [req: { id: string; folder: string }]; result: Note };
  /** workspaceId is derived from the target project; accepted for older callers. */
  "db:note:moveToProject": { writes: true; args: [req: { id: string; projectId: string; workspaceId?: string }]; result: Note };
  "db:note:bodies:get": { args: [req: { ids: string[] }]; result: NoteBody[] };
  /** Full-text search; returns matching note ids. */
  "db:note:search": { args: [req: { query: string; projectId?: string }]; result: string[] };
  /** Ranked search with a highlighted excerpt around the first body match. */
  "db:note:searchSnippets": { args: [req: { query: string; projectId?: string; limit?: number }]; result: Array<{ id: string; title: string; score: number; snippet: NoteSnippet | null }> };
  /** Ids of notes whose [[wikilinks]] point at this note. */
  "db:note:backlinks:list": { args: [req: { noteId: string }]; result: string[] };
  /** The user has seen this note's "what's new" changes. */
  "db:note:changeMark:clear": { writes: true; args: [req: { id: string }]; result: void };

  // ── Idea Flow ────────────────────────────────────────────────────────────
  /**
   * Resolved graph (absolute positions, linked note/card data, spatial hints); creates the flow if missing.
   * Not a write: the lazy create only fills in a project's empty flow, and a broadcast would re-hydrate
   * every window each time a flow opens.
   */
  "db:flow:get": { args: [req: { projectId: string }]; result: ResolvedIdeaFlow };
  "db:flow:node:create": { writes: true; args: [node: FlowNodeCreateInput]; result: IdeaFlowNode };
  "db:flow:node:update": { writes: true; args: [req: { id: string; patch: FlowNodePatch }]; result: IdeaFlowNode };
  /** Edges touching the node cascade. */
  "db:flow:node:delete": { writes: true; args: [req: { id: string }]; result: void };
  /** Summarise everything connected to an ai_summary node and store it on the node. */
  "db:flow:node:summarize": {
    writes: true;
    args: [req: { nodeId: string; config: FlowAiConfig }];
    result: { nodeId: string; content: string };
  };
  "db:flow:edge:create": { writes: true; args: [edge: FlowEdgeCreateInput]; result: IdeaFlowEdge };
  "db:flow:edge:delete": { writes: true; args: [req: { id: string }]; result: void };
  /** OpenGraph title/description for a url node (fetched in main, no CORS). */
  "db:flow:url:fetch": { args: [req: { url: string }]; result: UrlMetadata };

  // ── Knowledge graph ──────────────────────────────────────────────────────
  "db:graph:get": { args: [req: { workspaceId: string; filters?: GraphQueryFilters }]; result: KnowledgeGraph };
  /** `depth` defaults to 1. */
  "db:graph:neighbors": {
    args: [req: { workspaceId: string; nodeId: string; depth?: number; edgeTypes?: GraphEdgeType[] }];
    result: NeighboursResult;
  };
  /** Recomputes auto relationships (all entities, or just `entityIds`). */
  "db:graph:recompute": { writes: true; args: [req: { workspaceId: string; entityIds?: string[] }]; result: { ok: true } };

}
