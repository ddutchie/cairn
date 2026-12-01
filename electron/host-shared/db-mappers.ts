/**
 * Cairn — Database row mappers and helpers
 * Shared between Electron main process (queries.ts) and MCP process (db.ts)
 * to avoid duplication and schema discrepancies.
 */

import { stripMarkdown } from "./text-utils";
import { noteExcerpt } from "../../shared/notes/excerpt";
import type { Note } from "../../shared/types/notes";
import type { ChatThread, ChatThreadScope } from "../../shared/types/chat";
import type { BoardColumn, TaskCard } from "../../shared/types/board";
import type { ColumnType, Priority, ProjectStatus } from "../../shared/types/domain";
import { normalizeLinks } from "../../shared/projects/links";
import type { Project, ProjectSettings, Tag, Workspace } from "../../shared/types/workspace";
import type { IdeaFlow, IdeaFlowEdge, IdeaFlowNode, IdeaNodeType } from "../../shared/types/flow";
import { NOTIFICATION_TARGET_TYPES, type McpNotification, type NotificationTargetType } from "../../shared/types/notifications";
import type { CodingAgent } from "../../shared/types/coding-agent";
import type { CustomSlashCommand } from "../../shared/types/workspace";
import type { CustomServiceConfig, McpServerConfig, ServiceOperationConfig, ToolAttachment } from "../../shared/types/tools";

/** A raw SQLite row: column names → values. Mappers cast fields explicitly. */
export type DbRow = Record<string, unknown>;

// ── JSON & Data parsing helpers ──────────────────────────────────────────────

export function j(v: unknown): string {
  return JSON.stringify(v ?? []);
}

export function j2(v: unknown): string[] {
  if (typeof v !== "string" || !v) return [];
  try {
    return JSON.parse(v) as string[];
  } catch {
    return [];
  }
}

export function p(v: unknown): unknown[] {
  if (typeof v !== "string" || !v) return [];
  try {
    return JSON.parse(v) as unknown[];
  } catch {
    return [];
  }
}

export function b(v: unknown): boolean {
  return v === 1;
}

// ── Row -> Domain Type Mappers ───────────────────────────────────────────────

export function toWorkspace(row: DbRow): Workspace {
  return {
    id: row.id as string,
    name: row.name as string,
    description: row.description as string | undefined,
    icon: row.icon as string | undefined,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    archivedAt: row.archived_at as string | undefined,
  };
}

export function toProject(row: DbRow): Project {
  const raw = row.project_settings as string | undefined;
  let projectSettings: Record<string, unknown> = {};
  if (raw) {
    try { projectSettings = JSON.parse(raw); } catch { projectSettings = {}; }
  }
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    name: row.name as string,
    description: row.description as string | undefined,
    icon: row.icon as string | undefined,
    status: row.status as ProjectStatus,
    priority: row.priority as Priority,
    dueDate: row.due_date as string | undefined,
    tagIds: p(row.tag_ids) as string[],
    codeDirectory: row.code_directory as string | null ?? null,
    projectSettings: projectSettings as ProjectSettings,
    links: normalizeLinks(p(row.links)),
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    archivedAt: row.archived_at as string | undefined,
  };
}

export function toCodingAgent(row: DbRow): CodingAgent {
  return {
    id: row.id as string,
    name: row.name as string,
    binaryPath: row.binary_path as string,
    args: row.args as string,
    isDefault: row.is_default === 1,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

/** Parse a JSON object column, falling back to {} on null/invalid. */
function pObj(v: unknown): Record<string, string> {
  if (typeof v !== "string" || !v) return {};
  try {
    const parsed = JSON.parse(v);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Parse the custom-service `oauth_config` JSON blob. Returns undefined when
 * absent/invalid so the field is simply omitted from the config object (matching
 * the optional `oauth?` type), rather than surfacing an empty object.
 */
function parseOAuthConfig(v: unknown):
  | { serverUrl?: string; scope?: string; clientId?: string; redirectUri?: string; authorizationUrl?: string; tokenUrl?: string }
  | undefined {
  if (typeof v !== "string" || !v) return undefined;
  try {
    const parsed = JSON.parse(v);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function toMcpServer(row: DbRow): McpServerConfig {
  const transport = (row.transport ?? "http") as "sse" | "http" | "stdio";
  const base = {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    name: row.name as string,
    description: (row.description ?? undefined) as string | undefined,
    enabled: row.enabled === 1,
    source: (row.source ?? "manual") as "manual" | "community" | "ai-builder",
    communityId: (row.community_id ?? undefined) as string | undefined,
    version: (row.version ?? undefined) as string | undefined,
    disabledTools: j2(row.disabled_tools),
    callTimeoutSec: typeof row.call_timeout_sec === "number" ? row.call_timeout_sec : undefined,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
  if (transport === "stdio") {
    return {
      ...base,
      transport: "stdio",
      command: (row.command ?? "") as string,
      args: j2(row.args),
      env: pObj(row.env),
      cwd: (row.cwd ?? undefined) as string | undefined,
    };
  }
  return {
    ...base,
    transport,
    baseUrl: (row.base_url ?? "") as string,
    headers: pObj(row.headers),
    authMode: (row.auth_mode ?? "none") as "none" | "oauth",
    oauthScope: (row.oauth_scope ?? undefined) as string | undefined,
    oauthClientId: (row.oauth_client_id ?? undefined) as string | undefined,
    oauthRedirectUri: (row.oauth_redirect_uri ?? undefined) as string | undefined,
    oauthClientIdRequired: row.oauth_client_id_required === 1,
  };
}

/** Stored rows always carry the legacy single-op columns (NOT NULL, "" when unused). */
export type StoredCustomService = CustomServiceConfig & Required<Pick<CustomServiceConfig, "apiUrl" | "method" | "toolDefinition">>;

export function toCustomService(row: DbRow): StoredCustomService {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    name: row.name as string,
    description: (row.description ?? undefined) as string | undefined,
    apiUrl: row.api_url as string,
    method: (row.method ?? "GET") as "GET" | "POST" | "PUT" | "DELETE",
    headers: pObj(row.headers),
    toolDefinition: row.tool_definition as string,
    baseUrl: (row.base_url ?? undefined) as string | undefined,
    operations: row.operations ? (j2(row.operations) as unknown as ServiceOperationConfig[]) : undefined,
    responseKeys: j2(row.response_keys),
    callTimeoutSec: typeof row.call_timeout_sec === "number" ? row.call_timeout_sec : undefined,
    apiKeyUrl: (row.api_key_url ?? undefined) as string | undefined,
    authMode: (row.auth_mode ?? "none") as "none" | "oauth",
    oauth: parseOAuthConfig(row.oauth_config),
    enabled: row.enabled === 1,
    source: (row.source ?? "manual") as "manual" | "community" | "ai-builder",
    communityId: (row.community_id ?? undefined) as string | undefined,
    version: (row.version ?? undefined) as string | undefined,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export function toToolAttachment(row: DbRow): ToolAttachment {
  return {
    projectId: row.project_id as string,
    toolType: row.tool_type as "mcp" | "service",
    toolId: row.tool_id as string,
    enabled: row.enabled === 1,
  };
}

/** A note row as read from SQLite: the body is always present ("" when empty). */
export function toNote(row: DbRow): Note & { content: string } {
  return {
    id: row.id as string,
    projectId: row.project_id as string,
    workspaceId: row.workspace_id as string,
    title: row.title as string,
    content: (row.content ?? "") as string,
    // Short plain-text excerpt for previews (see shared/notes/excerpt.ts) —
    // NOT a full mirror; full-text search derives it from `content`.
    contentText: noteExcerpt(row.content as string | null, stripMarkdown),
    tagIds: p(row.tag_ids) as string[],
    linkedNoteIds: p(row.linked_note_ids) as string[],
    linkedCardIds: p(row.linked_card_ids) as string[],
    isPinned: b(row.is_pinned),
    // Legacy type='dashboard' rows (removed in 3.1.3; converted at boot by
    // legacy-dashboards.ts) read as plain notes.
    type: row.type === "template" ? "template" : "note",
    folder: (row.folder ?? "") as string,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    archivedAt: row.archived_at as string | undefined,
    deletedAt: (row.deleted_at ?? undefined) as string | undefined,
    version: (row.version ?? 0) as number,
  };
}

export function toColumn(row: DbRow): BoardColumn {
  return {
    id: row.id as string,
    projectId: row.project_id as string,
    workspaceId: row.workspace_id as string,
    name: row.name as string,
    type: row.type as ColumnType,
    order: row.order as number,
    cardLimit: row.card_limit as number | undefined,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export function toCard(row: DbRow): TaskCard {
  return {
    id: row.id as string,
    columnId: row.column_id as string,
    projectId: row.project_id as string,
    workspaceId: row.workspace_id as string,
    title: row.title as string,
    description: row.description as string | undefined,
    tagIds: p(row.tag_ids) as string[],
    priority: row.priority as Priority,
    dueDate: row.due_date as string | undefined,
    linkedNoteIds: p(row.linked_note_ids) as string[],
    blockedByIds: p(row.blocked_by_ids) as string[],
    order: row.order as number,
    assignee: row.assignee as string | undefined,
    ownerPersonId: (row.owner_person_id ?? undefined) as string | undefined,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    archivedAt: row.archived_at as string | undefined,
    completedAt: (row.completed_at ?? undefined) as string | undefined,
    version: (row.version ?? 0) as number,
  };
}

export function toTag(row: DbRow): Tag {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    name: row.name as string,
    color: row.color as string,
  };
}

export function toSlashCommand(row: DbRow): CustomSlashCommand {
  return {
    id: row.id as string,
    workspaceId: row.workspace_id as string,
    name: row.name as string,
    description: (row.description ?? "") as string,
    insertText: (row.insert_text ?? "") as string,
    scope: (row.scope ?? "both") as "chat" | "agent" | "both",
    source: (row.source ?? "custom") as "custom" | "community",
    communityId: (row.community_id ?? undefined) as string | undefined,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export function toChatThread(row: DbRow): ChatThread {
  return {
    id: row.id as string,
    scope: row.scope as ChatThreadScope,
    workspaceId: row.workspace_id as string,
    projectId: row.project_id as string | undefined,
    title: row.title as string | undefined,
    useSubagents: row.use_subagents ? true : false,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export function toChatMessage(row: DbRow) {
  return {
    id: row.id as string,
    threadId: row.thread_id as string,
    role: row.role as string,
    content: row.content as string,
    reasoning: (row.reasoning as string | null) ?? undefined,
    reasoningSummary: (row.reasoning_summary as string | null) ?? undefined,
    reasoningItems: row.reasoning_items ? JSON.parse(row.reasoning_items as string) : undefined,
    reasoningField: (row.reasoning_field as string | null) ?? undefined,
    reasoningModel: (row.reasoning_model as string | null) ?? undefined,
    contextRefs: row.context_refs ? JSON.parse(row.context_refs as string) : undefined,
    toolCalls: row.tool_calls ? JSON.parse(row.tool_calls as string) : undefined,
    subagents: row.subagents ? JSON.parse(row.subagents as string) : undefined,
    createdAt: row.created_at as string,
  };
}

export { NOTIFICATION_TARGET_TYPES };
export type { McpNotification, NotificationTargetType };

export function toMcpNotification(row: DbRow): McpNotification {
  return {
    id: row.id as string,
    tool: row.tool as string,
    title: row.title as string,
    body: row.body as string,
    read: b(row.read),
    createdAt: row.created_at as string,
    targetType: (NOTIFICATION_TARGET_TYPES as readonly string[]).includes(row.target_type as string) ? (row.target_type as NotificationTargetType) : null,
    targetId: row.target_id ? (row.target_id as string) : null,
  };
}

export function toIdeaFlow(row: DbRow): IdeaFlow {
  return {
    id: row.id as string,
    projectId: row.project_id as string,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export function toIdeaFlowNode(row: DbRow): IdeaFlowNode {
  return {
    id: row.id as string,
    flowId: row.flow_id as string,
    type: row.type as IdeaNodeType,
    x: row.x as number,
    y: row.y as number,
    // Nullable columns: SQLite NULL becomes an absent field, as the type says.
    width: (row.width as number | null) ?? undefined,
    height: (row.height as number | null) ?? undefined,
    parentId: (row.parent_id as string | null) ?? undefined,
    data: (() => {
      try {
        return JSON.parse(row.data as string);
      } catch {
        return {};
      }
    })(),
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export function toIdeaFlowEdge(row: DbRow): IdeaFlowEdge {
  return {
    id: row.id as string,
    flowId: row.flow_id as string,
    sourceNodeId: row.source_node_id as string,
    targetNodeId: row.target_node_id as string,
    label: (row.label as string | null) ?? undefined,
    createdAt: row.created_at as string,
  };
}
