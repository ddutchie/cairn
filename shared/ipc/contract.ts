/**
 * Typed IPC contract between the Electron main process and preload.
 *
 * Each invoke channel lists its argument tuple and its result (the `data` of
 * the `{ data } | { error }` envelope that `handle()` wraps it in). Main
 * registers handlers with `registerContractHandle` and preload calls them
 * with `invokeContract`, so a typo'd channel or a changed payload on either
 * side fails the build. Channels migrate here one domain at a time; the rest
 * still use the untyped `registerIpcHandle` / `invoke`.
 *
 * Preload passes at most one argument per call, so `args` is `[]` or `[x]`.
 *
 * The types describe what a well-behaved renderer sends. Renderer content is
 * untrusted, so handlers must still validate arguments at runtime (e.g.
 * `bindChatPopoutSession` for chat:popOut) — the contract is not a guard.
 */

import type { NoteSnippet } from "../notes/search";
import type {
  Meeting, MeetingAttendee, PeopleStatus, Person, PersonCreateInput, PersonEdge, PersonPatch, PersonRelation,
  AddMemberInput, Team, TeamCreateInput, TeamMembership, TeamPatch,
} from "../types/people";
import type {
  AttendeeInput, PeopleListFilter, PeopleNetwork, PersonEdgeInput, PersonEdgePatch, PersonPage, PersonSummary,
} from "../types/people-view";
import type { PersonProfile, PrepBrief } from "../people/oneonone";
import type { MigrationApprovals, MigrationInventory, MigrationResult } from "../types/people-migration";
import type { TodayBrief, TodayHistoryEntry, TodayMarks, TodaySettings, TodayState } from "../today/brief";
import type { TodayRoute } from "../today/route";
import type { ChatPopoutPayload } from "../agent/chat-popout";
import type { CaptureProposal, CaptureTaskDraft } from "../capture/types";
import type { NoteWriteRequest } from "../notes/ai-write";
import type {
  VoiceDownloadProgress,
  VoicePackId,
  VoiceSpeakRequest,
  VoiceSpeakResult,
  VoiceStatus,
  VoiceTranscribeRequest,
} from "../voice/types";
import type { VoiceOverlayAction, VoiceOverlayState } from "../voice/overlay";
import type { WireProtocol } from "../models/model-catalog";
import type { ProbeProtocol, ProtocolAvailability } from "../chat/protocol-probe";
import type {
  AgentSessionMessage, CodingSessionCreateInput, CodingSessionRow, ContextRingResult, ControlResult, GoalWire,
  PermissionsSelect, ScheduleWire, SessionLoadExtras,
  SessionGroupsResult, SessionSearchResponse, SessionRunningState, SessionTodo, SubagentCatalogView, SubagentScope,
} from "../agent/session-wire";
import type { ChatMessage, ChatThread, ChatThreadUpsertInput } from "../types/chat";
import type {
  GitBranchList, GitFileDiff, GitLogEntry, GitPathSelection, GitPrStatus, GitStashAction, GitStatus, SessionWorktreeStatus,
} from "../types/git";
import type {
  Automation, AutomationEnvSpec, AutomationFolderFile, AutomationInput, AutomationPatch, AutomationRequirement,
  AutomationRun, AutomationRunEvent, AutomationRunWithAutomation, RequirementStatus, RunLog,
} from "../types/automations";
import type {
  BoardColumn, CardCreateInput, CardPatch, ColumnCreateInput, ColumnPatch, TaskCard,
} from "../types/board";
import type {
  FlowAiConfig, FlowEdgeCreateInput, FlowNodeCreateInput, FlowNodePatch, IdeaFlowEdge, IdeaFlowNode,
  ResolvedIdeaFlow, UrlMetadata,
} from "../types/flow";
import type {
  Project, ProjectCreateInput, ProjectMergeResult, ProjectPatch, ProjectSettings, Tag, TagCreateInput, TagPatch,
  Workspace, WorkspaceCreateInput, WorkspacePatch,
} from "../types/workspace";
import type { Note, NoteBody, NoteCreateInput, NotePatch } from "../types/notes";
import type { McpNotification } from "../types/notifications";
import type {
  AiEndpoint, AiRequestConfig, LlmLeftovers, MigrationProgress, MigrationStatus, ModelPrice, PrdResult,
  UpdateAvailableInfo, VaultImportPreview, WorkspaceRescanResult, KnownWorkspace,
} from "../types/app";
import type { CreditInfo } from "../chat/provider-credits";
import type {
  CodebaseAnnotateResult, CodebaseAnnotationInput, CodebaseFocus, CodebaseGraph, CodebaseIndexProgress, CodebaseMap, CodebaseOverview,
  CodebaseRelations, CodebaseSymbol,
} from "../types/codebase";
import type {
  AgentSpawnInput, CodingAgent, CodingAgentInput, DirEntry, FileSearchResult, ModelPtyEvent, ModelTerminal,
  PtyDataEvent, PtyExitEvent,
} from "../types/coding-agent";
import type { PdfTheme } from "../notes/pdf-template";
import type {
  AuthCompleteResult, AuthStartResult, CustomServiceConfig, ListMcpToolsResult, McpAuthRequiredEvent, McpServerConfig, McpTestResult,
  SecretToolType, ServiceTestResult, ToolAttachment,
} from "../types/tools";
import type { ChangeSet, EntitySnapshot } from "../types/snapshot";
import type { GraphQueryFilters, KnowledgeGraph, NeighboursResult } from "../types/graph";
import type { GraphEdgeType } from "../types/domain";
import type { CustomSlashCommand, SlashCommandCreateInput, SlashCommandPatch } from "../types/workspace";
import type { UsageOverview, UsageRangeArgs, UsageRecentRow, UsageThreadGroup } from "../types/usage";
import type {
  UserStyleDoneEvent, UserStyleGenerationInput, UserStyleRow, UserStyleSaveInput, UserStyleStep, UserStyleStreamRequest,
  UserStyleToolCallDoneEvent, UserStyleToolCallEvent,
} from "../types/user-style";
import type { ApprovalGrant } from "../types/approval";
import type {
  ConflictCopy, ConflictResolution, DesktopSyncResult, PeerProtocol, RestorableRow, SyncActivityRow,
  SyncPendingBreakdown, SyncStatus, SyncFolderWorkspace, DropboxSyncStatus, DropboxSignInResult, JoinWorkspaceRequest, SyncServiceName, S3SyncStatus, S3SaveRequest, S3SaveResult, SyncProjectScopeInfo, SyncProjectScopeChange,
} from "../types/sync";
import type {
  AutomationsFetchResult, ChatThemesFetchResult, PersonalitiesFetchResult, ProvidersFetchResult, RegistryFetchResult,
} from "../chat/registry-schema";
import type {
  AdjacentNote, EmbeddingDownloadProgress, EmbeddingModelManifestEntry, EmbeddingsStatus, NoteProjectionRow,
  ProjectionResult, ReindexResult, RuntimeEmbeddingModel, RuntimeStatus,
} from "../types/embeddings";
import type { SystemPromptPreview, ToolInventory } from "../types/runtime";
import type { AiConsentState } from "../agent/ai-privacy";
import type { SessionEventEnvelope } from "../agent/session-event";
import type { SessionProjection } from "../agent/session-projection";
import type {
  ToolBuilderDoneEvent, ToolBuilderProbeHostEvent, ToolBuilderPromptRequest, ToolBuilderProposalEvent,
  ToolBuilderStepEvent, ToolBuilderTokenEvent,
} from "../types/tool-builder";
import type {
  NativeArcadeCapabilities, NativeArcadeCreateInput, NativeArcadeErrorEvent, NativeArcadeFrameInput,
  NativeArcadeMessageEvent, NativeArcadePerfEvent,
} from "../types/arcade";

/** Why a pop-out handshake call was refused. */
export type PopoutRefusal = "invalid-payload" | "profile-mismatch" | "not-main-window" | "not-popout";

/** Acknowledgement returned by the pop-out handshake channels. */
export interface PopoutAck {
  ok: boolean;
  reason?: PopoutRefusal;
}

/**
 * Every invoke channel: its argument tuple and result. An entry that changes
 * workspace data sets `writes: true`, which makes the registry broadcast
 * `db:changed` after it completes (see IPC_WRITE_CHANNELS).
 */
export interface IpcContract {
  // ── Chat pop-out window ──────────────────────────────────────────────────
  /** Main window → open (or refocus) the pop-out for this session. */
  "chat:popOut": { args: [payload: ChatPopoutPayload]; result: PopoutAck };
  /** Pop-out page → ready; returns the session it should show. */
  "chat:popoutReady": {
    args: [];
    result: ChatPopoutPayload & { reason?: "not-popout" | "profile-mismatch" };
  };
  /** Main window → ask the pop-out to return. */
  "chat:requestPopIn": { args: []; result: PopoutAck };
  /** Pop-out page → close and hand the session back to the main window. */
  "chat:popIn": { args: [payload: { sessionId: string }]; result: PopoutAck };

  // ── Chat threads ─────────────────────────────────────────────────────────
  "db:chat:threads": { args: [req: { workspaceId: string }]; result: ChatThread[] };
  /** Transcript from the thread's engine session log; empty for a thread with no log yet. */
  "db:chat:sessionMessages": {
    args: [req: { threadId: string }];
    result: SessionLoadExtras & { messages: ChatMessage[]; title?: string | null };
  };
  "db:chat:upsertThread": { writes: true; args: [input: ChatThreadUpsertInput]; result: ChatThread };
  "db:chat:deleteThread": { writes: true; args: [req: { threadId: string }]; result: void };
  /** Wipes the thread's session logs (incl. subagent children) and cached agent. */
  "db:chat:clearThreadMessages": { writes: true; args: [req: { threadId: string }]; result: void };
  /**
   * Deletes the scope's threads. With `threadIds`, only those of them: the renderer passes the threads
   * it cleared, so a thread added to the scope while the clear runs is kept.
   */
  "db:chat:clearAllThreads": {
    writes: true;
    args: [req: { workspaceId: string; projectId?: string | null; threadIds?: string[] }];
    result: { deletedThreads: number; deletedMessages: number };
  };
  /** Compact the thread's session log (summary node + retained tail). */
  "chat:compactThread": {
    args: [req: {
      messages: Array<{ role: string; content: string }>;
      threadId: string;
      config: { provider?: string; baseUrl?: string; model?: string; apiKey?: string; apiMode?: "responses" | "completions" | "anthropic-messages" };
    }];
    result: { compacted: boolean };
  };

  /** One-shot markdown summary of the given messages (archive-to-note); doesn't touch the session log. */
  "chat:summarizeTranscript": {
    args: [req: {
      messages: Array<{ role: string; content: string }>;
      config: { provider?: string; baseUrl?: string; model?: string; apiKey?: string; apiMode?: "responses" | "completions" | "anthropic-messages" };
      projectId?: string;
      workspaceId?: string;
    }];
    result: { summary: string };
  };

  // ── Coding sessions ──────────────────────────────────────────────────────
  "db:session:list": { args: [req: { projectId: string }]; result: CodingSessionRow[] };
  "db:session:create": { writes: true; args: [input: CodingSessionCreateInput]; result: CodingSessionRow };
  /** `keptWorktree`: the session went, but its worktree folder couldn't be removed and is still on disk. */
  "db:session:delete": { writes: true; args: [req: { id: string }]; result: { keptWorktree: { path: string; branch: string; reason: string } | null } };
  /**
   * Copy one engine session's conversation into a new one. `from`/`to` are engine session ids
   * (`chat-<threadId>` for a chat). A coding session cannot be forked into a chat; the caller
   * creates the thread or session row for `to`.
   */
  "session:fork": { args: [req: { from: string; to: string; cwd?: string }]; result: { records: number } };
  /**
   * Topic groups for a project's conversations. `sessions` are engine ids with the titles the list
   * shows, newest first. Embeds a batch of unindexed exchanges first; `regroup` re-clusters from scratch.
   */
  "session:groups": {
    args: [req: { workspaceId: string; projectId: string | null; sessions: Array<{ id: string; title: string }>; regroup?: boolean }];
    result: SessionGroupsResult;
  };
  /** Find earlier chats and coding sessions of a workspace (optionally one project) by words and, with embeddings on, by meaning. */
  "session:search": { args: [req: { workspaceId: string; query: string; projectId?: string; limit?: number }]; result: SessionSearchResponse };
  /** Name a topic group; an empty name hands it back to automatic naming. */
  "session:groups:rename": { args: [req: { groupId: string; name: string }]; result: void };
  "db:session:todos": { args: [req: { sessionId: string }]; result: SessionTodo[] };
  /** Transcript from the session's engine log; rejects on corrupt/unsupported logs, empty when missing. */
  "db:session:messages": {
    args: [req: { sessionId: string }];
    result: SessionLoadExtras & { messages: AgentSessionMessage[] };
  };
  "session:is-running": { args: [req: { sessionId: string }]; result: SessionRunningState };
  "session:running-ids": { args: []; result: { ids: string[] } };
  "session:context-ring": { args: [req: { sessionId: string }]; result: ContextRingResult };
  /** Chat-only; null before the first eligible title. */
  "session:title": { args: [req: { threadId?: string; sessionId?: string }]; result: { title: string | null } };
  /** Pins a manual title (stops auto-titling). Chat-only. */
  "session:renameTitle": {
    args: [req: { threadId?: string; sessionId?: string; title: string }];
    result: { title: string };
  };
  "session:permissions": { args: [req: { sessionId: string }]; result: ControlResult<PermissionsSelect> };
  "session:permissions:set": { args: [req: { sessionId: string; preset: string }]; result: ControlResult<PermissionsSelect> };
  "subagent:list": {
    args: [req: { parentSessionId: string; scope?: SubagentScope }];
    result: ControlResult<SubagentCatalogView>;
  };
  "subagent:interrupt": { args: [req: { parentSessionId: string; childId: string }]; result: ControlResult<{ accepted: true }> };
  "subagent:message": {
    args: [req: { parentSessionId: string; childId: string; text: string }];
    result: ControlResult<{ messageId: string }>;
  };
  "session:job-kill": { args: [req: { jobId: string; sessionId: string }]; result: ControlResult<unknown> };
  "session:goal": { args: [req: { sessionId: string }]; result: ControlResult<GoalWire | null> };
  "session:schedule-list": { args: [req: { sessionId: string }]; result: ControlResult<ScheduleWire[]> };
  /** Registry commands (built-in + plugin) for the command palettes. */
  "commands:list": { args: [req: { cwd?: string }]; result: Array<{ name: string; description: string; skill?: boolean }> };
  /** Whether agent shell commands are really confined right now (and why not). */
  "sandbox:status": { args: []; result: { mode: "read-only" | "workspace-write" | "off"; active: boolean; supported: boolean; backend: "seatbelt" | "bubblewrap" | "none"; reason?: string } };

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

  // ── People layer ────────────────────────────────────────────────────────
  "db:people:list": { args: [filter: PeopleListFilter]; result: Person[] };
  /** The list with each person's last and next meeting. */
  "db:people:summaries": { args: [filter: PeopleListFilter]; result: PersonSummary[] };
  "db:people:get": { args: [req: { id: string }]; result: Person | null };
  /** Person page read model: relations with names, timeline, persona note. Null when deleted. */
  "db:people:page": { args: [req: { id: string }]; result: PersonPage | null };
  /** Edges and meeting co-attendance for the Insights relationship canvas and org chart. */
  "db:people:network": { args: [req: { workspaceId: string }]; result: PeopleNetwork };
  "db:people:create": { writes: true; args: [input: PersonCreateInput]; result: Person };
  "db:people:update": { writes: true; args: [req: { id: string; patch: PersonPatch }]; result: Person };
  /** Tombstones the person, their edges, attendance and mentions; clears card owners. */
  "db:people:delete": { writes: true; args: [req: { id: string }]; result: void };
  "db:people:relations": {
    args: [req: { personId: string; statuses?: PeopleStatus[]; includeEnded?: boolean }];
    result: PersonRelation[];
  };
  /** Idempotent per (type, source, target); revives a removed edge. */
  "db:people:edge:add": { writes: true; args: [input: PersonEdgeInput]; result: PersonEdge };
  "db:people:edge:update": { writes: true; args: [req: { id: string; patch: PersonEdgePatch }]; result: PersonEdge };
  "db:people:edge:remove": { writes: true; args: [req: { id: string }]; result: void };
  /** Fold `dropId` into `keepId` (shared/people/merge.ts); returns who stays. */
  "db:people:merge": { writes: true; args: [req: { keepId: string; dropId: string }]; result: Person };
  /** Every team, two with one name included (merge them with `db:people:team:merge`). */
  "db:people:teams:list": { args: [req: { workspaceId: string }]; result: Team[] };
  "db:people:team:create": { writes: true; args: [input: TeamCreateInput]; result: Team };
  /** A rename keeps the id, so members stay. */
  "db:people:team:update": { writes: true; args: [req: { id: string; patch: TeamPatch }]; result: Team };
  /** Removes the team and its memberships; teams under it move up. */
  "db:people:team:delete": { writes: true; args: [req: { id: string }]; result: void };
  /** Members, roles and stints of `dropId` move to `keepId`, which takes any detail it lacks. */
  "db:people:team:merge": { writes: true; args: [req: { keepId: string; dropId: string }]; result: Team };
  /** Every membership in the workspace, past ones included. */
  "db:people:memberships:list": { args: [req: { workspaceId: string }]; result: TeamMembership[] };
  /** Join a team, or change the role on a current membership; joining again after leaving starts a new stint. */
  "db:people:team:member:add": { writes: true; args: [input: AddMemberInput]; result: TeamMembership };
  /** Leave a team; the stint stays as history. */
  "db:people:team:member:end": { writes: true; args: [req: { teamId: string; personId: string; endedAt?: string }]; result: void };
  /** Forget a membership added by mistake (no history). */
  "db:people:team:member:delete": { writes: true; args: [req: { teamId: string; personId: string }]; result: void };
  /** Confirmed meetings the person attended, newest first. */
  "db:people:meetings": { args: [req: { personId: string; limit?: number }]; result: Meeting[] };
  "db:people:mentionNoteIds": { args: [req: { personId: string }]; result: string[] };
  "db:people:ownedCardIds": { args: [req: { personId: string }]; result: string[] };
  "db:people:attendees": { args: [req: { meetingId: string; statuses?: PeopleStatus[] }]; result: MeetingAttendee[] };
  "db:people:attendee:add": { writes: true; args: [input: AttendeeInput]; result: MeetingAttendee };
  "db:people:attendee:remove": { writes: true; args: [req: { meetingId: string; personId: string }]; result: void };
  /** Read-only scan of a workspace's person and meeting notes (works with the flag off). */
  "db:people:migration:inventory": { args: [req: { workspaceId: string }]; result: MigrationInventory };
  /**
   * Apply what the user approved from the inventory, or with `dryRun` report what it would do and
   * write nothing. Does nothing while the flag is off. Idempotent.
   */
  "db:people:migration:apply": {
    writes: true;
    args: [req: { workspaceId: string; approvals: MigrationApprovals; dryRun?: boolean }];
    result: MigrationResult;
  };

  // ── 1:1 loop (W6) ───────────────────────────────────────────────────────
  /** A person's Slack profile fields from the device cache. Never calls out. */
  "people:profile:get": { args: [req: { personId: string }]; result: PersonProfile };
  /** Re-read the profile from the Slack connector when the cache is older than 24h. Resolves with what the page should show. */
  "people:profile:refresh": { args: [req: { personId: string }]; result: PersonProfile };
  /** Read a person's persona note and propose title, team, location and time zone, each with the words it came from. Writes nothing; the user applies what they accept. */
  "people:autofill:propose": {
    args: [req: { personId: string }];
    result: { proposals: { field: "title" | "team" | "location" | "timezone"; value: string; quote: string; current?: string }[] } | { skipped: "no-ai" | "private" | "no-persona" | "empty" | "failed" };
  };
  /** The newest prep brief for a person, and whether one is being prepared now. */
  "people:prep:get": { args: [req: { workspaceId: string; personId: string }]; result: { brief: PrepBrief | null; running: boolean } };
  /** Start a prep brief. `skipped` says why nothing started. Not `writes`: that flag is for db:* channels that change synced rows (it broadcasts db:changed); a prep writes a device-local file, like `today:run`. */
  "people:prep:run": {
    args: [req: { workspaceId: string; personId: string; meetingId?: string }];
    result: { runId: string } | { skipped: "busy" | "no-ai" | "unknown-person" };
  };

  // ── Heartbeat automations ────────────────────────────────────────────────
  "db:automation:list": { args: [req: { workspaceId: string }]; result: Automation[] };
  "db:automation:get": { args: [req: { id: string }]; result: Automation | null };
  /** Rejects when the schedule is invalid or has no future run. */
  "db:automation:create": { writes: true; args: [input: AutomationInput]; result: Automation };
  "db:automation:update": { writes: true; args: [req: { id: string; patch: AutomationPatch }]; result: Automation | null };
  /** Removes the folder and keychain secrets before the row; rejects (keeping the row) if cleanup fails. */
  "db:automation:delete": { writes: true; args: [req: { id: string }]; result: { ok: boolean; deleted: boolean } };
  "db:automation:runs": { args: [req: { automationId: string; limit?: number }]; result: AutomationRun[] };
  "db:automation:recentRuns": {
    args: [req: { workspaceId: string; projectId?: string | null; limit?: number }];
    result: AutomationRunWithAutomation[];
  };
  "db:automation:runningCount": { args: []; result: number };
  "db:automation:checkRequirements": {
    args: [req: { workspaceId: string; projectId?: string | null; requires: AutomationRequirement[] }];
    result: RequirementStatus[];
  };
  /** Daily budget (USD, null = none) and today's recorded automation spend. */
  "db:automation:budget:get": { args: []; result: { budgetUsd: number | null; spentTodayUsd: number } };
  "db:automation:budget:set": { writes: true; args: [req: { usd: number | null }]; result: { budgetUsd: number | null } };
  /** `skipped` when the automation is already running. */
  "db:automation:runNow": { writes: true; args: [req: { id: string }]; result: { runId: string } | { skipped: true } };
  // ── Today (built-in automation behind the Today view, one per workspace) ─
  "today:get": { args: [req: { workspaceId: string }]; result: TodayState };
  /** Creates or re-enables the workspace's Today automation with this schedule. */
  "today:enable": {
    args: [req: { workspaceId: string; time: string; weekdaysOnly: boolean; timezone?: string | null }];
    result: TodayState;
  };
  "today:disable": { args: [req: { workspaceId: string }]; result: TodayState };
  /** Which projects and apps Today reads. */
  "today:settings": { args: [req: { workspaceId: string; settings: TodaySettings }]; result: TodayState };
  /** Mark items done or not, and set or drop draft edits, for one day's brief. */
  "today:mark": { args: [req: { workspaceId: string; date: string; done?: Record<string, boolean>; edits?: Record<string, string | null> }]; result: TodayMarks };
  /** Every saved version, newest first: each day's brief and the versions same-day refreshes replaced. */
  "today:history": { args: [req: { workspaceId: string }]; result: TodayHistoryEntry[] };
  /** One saved version by its history key, with that day's marks. Null when it's gone. */
  "today:snapshot": { args: [req: { workspaceId: string; key: string }]; result: { brief: TodayBrief; marks: TodayMarks } | null };
  /** Starts a run now; `skipped` when one is already running or Today is off. */
  /** `rebuild` ignores when the last brief ran and looks back 24 hours (72 on a Monday). */
  "today:run": { args: [req: { workspaceId: string; rebuild?: boolean }]; result: { runId: string } | { skipped: true } };
  /** Where a Today item goes, and which in-scope connector tools could send it there. */
  /** `projectId` scopes the connectors to the project the item's chat runs in; without it, every included project. */
  "today:route": {
    args: [req: { workspaceId: string; source: string; target?: string; kind?: string; projectId?: string }];
    result: TodayRoute;
  };
  /** Save a debug bundle (prompt, brief, recent runs, the last run's log and session events) via a save dialog. Null when cancelled. */
  "today:export": {
    args: [req: { workspaceId: string }];
    result: { filePath: string } | null;
  };
  /** Approve/deny a tool call a running automation is waiting on. */
  "automation:approve": {
    args: [req: { callId: string; approved: boolean; grant?: "session" | "always" }];
    result: void;
  };
  /** Tool calls a running automation is waiting on, oldest first (the run watcher reads this when it opens). */
  "automation:pendingApprovals": { args: [req: { runId: string }]; result: { approvals: Array<{ callId: string; tool: string; label: string }> } };
  /** The automation's folder, created and populated if needed (Develop cwd). */
  "db:automation:folder": { args: [req: { id: string }]; result: { folder: string } };
  "db:automation:files": { args: [req: { id: string }]; result: { files: AutomationFolderFile[] } };
  "db:automation:runLog": { args: [req: { runId: string }]; result: { log: RunLog } };
  /** Apply the folder's manifest.json to the row; `dropped` lists rules that were unsafe to keep. */
  "db:automation:syncFromManifest": {
    writes: true;
    args: [req: { id: string }];
    result: { automation: Automation; dropped: string[] };
  };
  "db:automation:env": { args: [req: { automationId: string }]; result: AutomationEnvSpec[] };
  /** Secret values go to the keychain only; returns the updated env spec. */
  "db:automation:env:set": {
    writes: true;
    args: [req: { automationId: string; name: string; value: string; secret: boolean }];
    result: AutomationEnvSpec[];
  };
  "db:automation:env:delete": { writes: true; args: [req: { automationId: string; name: string }]; result: AutomationEnvSpec[] };
  /** Next fire time for a proposed schedule (null when there's none). */
  "db:automation:preview": {
    args: [req: { scheduleKind?: string; scheduleExpr: string; timezone?: string | null }];
    result: { nextRunAt: string | null };
  };

  // ── Git (cwd must sit inside a project's code directory) ─────────────────
  "git:status": { args: [req: { cwd: string }]; result: GitStatus };
  "git:branches": { args: [req: { cwd: string }]; result: GitBranchList };
  "git:checkout": { args: [req: { cwd: string; branch: string; create?: boolean }]; result: { branch: string } };
  "git:stage": { args: [req: { cwd: string } & GitPathSelection]; result: { ok: boolean } };
  "git:unstage": { args: [req: { cwd: string } & GitPathSelection]; result: { ok: boolean } };
  /** `autoStage` runs `git add .` first; returns the short hash. */
  "git:commit": {
    args: [req: { cwd: string; message: string; body?: string; autoStage?: boolean }];
    result: { hash: string; message: string };
  };
  "git:push": { args: [req: { cwd: string; setUpstream?: boolean }]; result: { branch: string } };
  /** `count` is clamped to 1–100 (default 20). */
  "git:log": { args: [req: { cwd: string; count?: number }]; result: GitLogEntry[] };
  /** Unified diff of the index (`staged`) or the working tree against HEAD. */
  "git:diff": { args: [req: { cwd: string; staged?: boolean }]; result: string };
  "git:diffBranch": { args: [req: { cwd: string; baseBranch: string }]; result: string };
  "git:diffFile": { args: [req: { cwd: string; filePath: string; staged?: boolean }]; result: GitFileDiff };
  /** `list` returns the stash entries; `push` / `pop` return `{ ok }`. */
  "git:stash": { args: [req: { cwd: string; action: GitStashAction }]; result: string[] | { ok: boolean } };
  "git:createPr": {
    args: [req: { cwd: string; title: string; body?: string; base?: string }];
    result: { url: string; branch: string };
  };
  /** null when `gh` is missing or the branch has no PR. */
  "git:prStatus": { args: [req: { cwd: string }]; result: GitPrStatus | null };
  /** Restores a tracked file or deletes an untracked one. */
  "git:discard": { args: [req: { cwd: string; filePath: string }]; result: { ok: boolean } };
  /**
   * Session worktrees. `worktreeCreate` makes a branch and folder for a new
   * session from a project's code directory and records it (main only); the
   * others act on a session's recorded worktree, never on a renderer path.
   */
  "git:worktreeCreate": {
    args: [req: { codeDirectory: string; sessionId: string; title: string }];
    result: { cwd: string; path: string; branch: string; baseBranch: string | null };
  };
  /** null when the session has no worktree. */
  "git:worktreeStatus": { args: [req: { sessionId: string }]; result: SessionWorktreeStatus | null };
  /** Commits pending work, then merges the session's branch into its base in the main checkout. */
  "git:worktreeMerge": { args: [req: { sessionId: string; title: string }]; result: { commits: number } };
  /** Removes the folder; `discard` also deletes the branch, otherwise pending work is committed to it. */
  /**
   * `cwd`: the session's folder in the main checkout, where it carries on (null when it had no worktree).
   * `moved`: every session that worked in the folder (forks share their parent's) and its new folder.
   */
  "git:worktreeRemove": {
    args: [req: { sessionId: string; title: string; discard: boolean }];
    result: { ok: boolean; cwd: string | null; moved?: { sessionId: string; cwd: string }[] };
  };

  // ── External tools: MCP servers ──────────────────────────────────────────
  "tools:listMcpServers": { args: [req: { workspaceId: string }]; result: McpServerConfig[] };
  /** Upsert; a missing `id` creates. Changing the endpoint/auth config clears stored OAuth state. */
  "tools:saveMcpServer": { args: [server: Partial<McpServerConfig>]; result: McpServerConfig };
  "tools:deleteMcpServer": { args: [req: { id: string }]; result: void };
  "tools:testMcp": { args: [req: { id: string }]; result: McpTestResult };
  "tools:listMcpTools": { args: [req: { id: string }]; result: ListMcpToolsResult };
  /** Opens the browser; completion arrives on the `tools:oauthCallback` event. */
  "tools:startMcpAuth": { args: [req: { id: string }]; result: AuthStartResult };
  "tools:mcpAuthStatus": { args: [req: { id: string }]; result: { connected: boolean } };
  "tools:signOutMcp": { args: [req: { id: string }]; result: void };
  "tools:cancelMcpAuth": { args: [req: { id: string }]; result: { cancelled: boolean } };

  // ── External tools: custom HTTP services ─────────────────────────────────
  "tools:listServices": { args: [req: { workspaceId: string }]; result: CustomServiceConfig[] };
  "tools:saveService": { args: [service: Partial<CustomServiceConfig>]; result: CustomServiceConfig };
  "tools:deleteService": { args: [req: { id: string }]; result: void };
  "tools:testService": {
    args: [req: { id: string; sampleArgs?: Record<string, unknown> }];
    result: ServiceTestResult;
  };
  "tools:startServiceAuth": { args: [req: { id: string }]; result: AuthStartResult };
  "tools:serviceAuthStatus": { args: [req: { id: string }]; result: { connected: boolean } };
  "tools:signOutService": { args: [req: { id: string }]; result: void };
  "tools:cancelServiceAuth": { args: [req: { id: string }]; result: { cancelled: boolean } };

  // ── External tools: per-project attachments ──────────────────────────────
  "tools:listAttachments": { args: [req: { projectId: string }]; result: ToolAttachment[] };
  "tools:setAttachment": { args: [attachment: ToolAttachment]; result: ToolAttachment };
  "tools:clearAttachment": { args: [attachment: Omit<ToolAttachment, "enabled">]; result: void };

  // ── Secrets (OS keychain) — no get: the renderer only learns set/not-set ──
  "secrets:available": { args: []; result: boolean };
  /** Returns the `secret://` ref to store in place of the value. */
  "secrets:set": { args: [req: { toolType: SecretToolType; toolId: string; key: string; value: string }]; result: string };
  "secrets:has": { args: [req: { toolType: SecretToolType; toolId: string; key: string }]; result: boolean };
  "secrets:delete": { args: [req: { toolType: SecretToolType; toolId: string; key: string }]; result: void };

  // ── In-app notification center ───────────────────────────────────────────
  "db:notification:list": { args: [req: { limit?: number }]; result: McpNotification[] };
  "db:notification:count": { args: []; result: number };
  "db:notification:markRead": { writes: true; args: [req: { id: string }]; result: true };
  /** Returns the number of notifications deleted. */
  "db:notification:clear": { writes: true; args: []; result: number };
  /** Marks every notification read and clears the dock/tray badge. */
  "mcp:markNotificationsRead": { args: []; result: void };

  // ── Workspace setup ──────────────────────────────────────────────────────
  /** null when the dialog is cancelled. */
  "app:selectWorkspaceFolder": { args: []; result: string | null };
  "app:getWorkspacePath": { args: []; result: string | null };
  "app:needsWorkspaceSetup": { args: []; result: boolean };
  /** Creates the folder, re-initialises on it, then persists it as the workspace. */
  "app:initWorkspace": { args: [req: { workspacePath: string; excludedFolders?: string[] }]; result: { ok: true } };
  /** Workspace folders opened on this computer, the open one first. */
  "app:listWorkspaces": { args: []; result: KnownWorkspace[] };
  /** Re-initialises on a known workspace folder that already holds a cairn.db, then persists it. */
  "app:switchWorkspace": { args: [req: { workspacePath: string }]; result: { ok: true } };
  /** Drops a folder from the list; its files are untouched. Refuses the open workspace. */
  "app:forgetWorkspace": { args: [req: { workspacePath: string }]; result: { ok: true } };
  "app:rescanWorkspace": {
    args: [req: { workspaceId?: string; excludedFolders?: string[]; reimport?: boolean }];
    result: WorkspaceRescanResult;
  };
  /** Removes the projects an import created without tombstoning them to sync peers. */
  "app:rollbackImport": { args: [req: { projectIds: string[] }]; result: { removedNotes: number; ok: boolean } };
  "app:probeWorkspaceFolder": { args: [req: { folder: string }]; result: VaultImportPreview };
  "app:checkMigrations": { args: []; result: MigrationStatus[] };
  /** Progress arrives on the `app:migrationProgress` event. */
  "app:runMigration": { args: [req: { migrationId: string }]; result: { ok: true } };
  /** Wipes every table, then relaunches. */
  "app:reset": { args: []; result: void };
  "app:relaunch": { args: []; result: void };

  // ── App info, appearance and files ───────────────────────────────────────
  /** True when running unpackaged; gates dev-only UI. */
  "app:isDev": { args: []; result: boolean };
  "app:mcpServerPath": { args: []; result: string };
  /** The highest-versioned bundled changelog, or null when none ship. */
  "app:latestChangelog": { args: []; result: string | null };
  /** Persists the theme for the boot splash (and the Windows title bar). */
  "app:setTheme": { args: [theme: string]; result: void };
  "app:setAccent": { args: [accent: string]; result: void };
  "app:revealNote": { args: [req: { noteId: string; projectId: string }]; result: void };
  "app:revealAssets": { args: []; result: void };
  /** Saves a pasted file to the attachments folder; returns its `![[name]]` embed. */
  "app:uploadAsset": { args: [req: { filename: string; data: ArrayBuffer }]; result: { assetUrl: string } };
  /** null when the save dialog is cancelled. */
  "app:exportNotePdf": {
    args: [req: { title: string; html: string; options?: { theme?: PdfTheme; fontFamily?: string } }];
    result: { filePath?: string } | null;
  };
  /** null when the save dialog is cancelled. */
  "app:exportMarkdown": {
    args: [req: { kind: "note" | "project"; id: string }];
    result: { filePath?: string } | null;
  };
  "app:llmLeftovers": { args: []; result: LlmLeftovers };
  "app:clearLlmLeftovers": { args: []; result: { reclaimedBytes: number } };

  // ── Cached settings (read by main before the renderer loads) ─────────────
  "app:getAiSettings": { args: []; result: Record<string, unknown> | null };
  "app:saveAiSettings": { args: [req: { config: Record<string, unknown> }]; result: { ok: true } };
  "app:getAgentSettings": { args: []; result: Record<string, unknown> | null };
  "app:saveAgentSettings": { args: [req: { config: Record<string, unknown> }]; result: { ok: true } };
  "app:getTheme": { args: []; result: string | null };
  "app:saveTheme": { args: [req: { theme: string }]; result: { ok: true } };
  "app:getFontScale": { args: []; result: number | null };
  "app:saveFontScale": { args: [req: { fontScale: number }]; result: { ok: true } };
  "app:getEmbeddingsSettings": { args: []; result: { enabled?: boolean; modelId?: string } | null };
  "app:saveEmbeddingsSettings": { args: [req: { config: { enabled?: boolean; modelId?: string } }]; result: { ok: true } };
  /** models.dev pricing map, used to estimate cost when a provider reports none. */
  "app:modelPricing": { args: [map: Record<string, ModelPrice> | null]; result: { ok: true } };
  /** Model ids that must never be sent a temperature. */
  "app:noTemperatureModels": { args: [ids: string[] | null]; result: { ok: true } };
  /** models.dev per-model wire protocols for endpoints that dictate one (OpenCode). */
  "app:endpointProtocols": { args: [map: Record<string, WireProtocol> | null]; result: { ok: true } };

  // ── AI helpers (reject when AI isn't configured or the model call fails) ──
  /** Generates a PRD and saves it as a note in the project. */
  "ai:generatePrd": {
    args: [req: { projectId: string; title: string; requirements: string; config: AiRequestConfig }];
    result: PrdResult;
  };
  "ai:generateCommitMessage": {
    /** `cwd` is the repository, so changes to notes tagged no-ai can be left out. */
    args: [req: { diff: string; config: AiRequestConfig; cwd?: string }];
    result: { subject: string; body: string };
  };
  "ai:generatePrDescription": {
    args: [req: { diff: string; config: AiRequestConfig; template?: string; cwd?: string }];
    result: { title: string; description: string };
  };
  "ai:explainArchitecture": {
    args: [req: { summary: string; config: AiRequestConfig }];
    result: { overview: string; modules: string };
  };
  /** Model ids from `{baseUrl}/models` (embedding/audio/image models filtered out). */
  "ai:fetchModels": { args: [endpoint: AiEndpoint]; result: string[] };
  /** Remaining credits, or null when the provider doesn't expose them (never rejects for that). */
  "ai:fetchKeyInfo": { args: [endpoint: AiEndpoint]; result: CreditInfo | null };
  /** Which wire protocols the endpoint offers for `model` (validation-only probes, no generation). */
  "ai:probeProtocols": { args: [req: AiEndpoint & { model: string }]; result: Record<ProbeProtocol, ProtocolAvailability> };
  /** AI privacy (Settings → AI → Privacy): whether Cairn asks before a new cloud host, and the hosts allowed. */
  "ai:privacy:get": { args: []; result: AiConsentState };
  "ai:privacy:setAsk": { args: [on: boolean]; result: AiConsentState };
  /** Allow a provider ahead of time (a base URL or a host), e.g. so automations can use it. */
  "ai:privacy:allowHost": { args: [baseUrlOrHost: string]; result: AiConsentState };
  /** Forget a host: the next request to it asks again. */
  "ai:privacy:revokeHost": { args: [host: string]; result: AiConsentState };
  /**
   * Quick Capture that files itself: propose the project, note, tasks, tags and links for
   * captured text. Unlike the helpers above it never rejects for AI reasons: with no AI, or a
   * failed or slow call, it proposes a plain note in the best-matching project (`source:
   * "fallback"`). Null when the workspace has no projects. Writes nothing.
   */
  "ai:capture:propose": {
    args: [req: { workspaceId: string; text: string; activeProjectId?: string | null }];
    result: CaptureProposal | null;
  };
  /**
   * "Turn a note into tasks": task drafts from a note, or from `text` (the part the user
   * selected), for the preview. Writes nothing; the renderer creates the cards the user keeps.
   * Rejects when AI isn't set up, the note is gone or empty, or the reply isn't a task list.
   */
  "ai:tasks:proposeFromNote": {
    args: [req: { noteId: string; text?: string }];
    result: { noteId: string; projectId: string; drafts: CaptureTaskDraft[] };
  };
  /**
   * Write in a note (⌘J, the editor's AI actions): one model call with no tools and no
   * session, over the note's title and the text around the cursor. Reply text streams on
   * `ai:noteWrite:delta` and the cleaned reply is the result. Rejects when AI isn't set up
   * or the call fails; an abort resolves with whatever had arrived. Writes nothing.
   */
  "ai:noteWrite": { args: [req: NoteWriteRequest]; result: { text: string } };
  /** Stop a running `ai:noteWrite` (the user discarded the draft). */
  "ai:noteWriteAbort": { args: [req: { requestId: string }]; result: { ok: true } };

  // ── Auto-updater ─────────────────────────────────────────────────────────
  /** Quits and installs the downloaded update. */
  "updater:install": { args: []; result: void };

  // ── Coding agents (CLI binaries run in a PTY) ────────────────────────────
  "agent:getCodingAgents": { args: []; result: CodingAgent[] };
  "agent:saveCodingAgent": { args: [agent: CodingAgentInput]; result: CodingAgent };
  "agent:deleteCodingAgent": { args: [req: { id: string }]; result: void };
  "agent:setDefaultAgent": { args: [req: { id: string }]; result: void };

  // ── Agent file browser (paths must sit inside a project's code directory) ─
  "agent:readDir": { args: [req: { dirPath: string }]; result: DirEntry[] };
  /** Reveal a path (inside the project code directory) in Finder / Explorer. */
  /** Add a word to the user's spellcheck dictionary. */
  "spellcheck:addWord": { args: [req: { word: string }]; result: void };
  "agent:revealPath": { args: [req: { targetPath: string }]; result: void };
  /** Filename substring match, at most 50 results. */
  "agent:searchFiles": { args: [req: { dirPath: string; query: string }]; result: FileSearchResult[] };
  "agent:readFile": { args: [req: { filePath: string }]; result: string };
  /** The file as a `data:` URL. */
  "agent:readFileBase64": { args: [req: { filePath: string }]; result: string };
  "agent:writeFile": { args: [req: { filePath: string; content: string }]; result: void };
  /** False (never rejects) for unsafe or missing paths. */
  "agent:validateDirectory": { args: [req: { dirPath: string }]; result: boolean };
  /** Tracked changes vs HEAD plus untracked files as synthesised new-file hunks. */
  "agent:gitDiff": { args: [req: { cwd: string }]; result: string };
  /** null when the dialog is cancelled or no window is focused. */
  "agent:pickDirectory": { args: []; result: string | null };
  "agent:pickFile": { args: []; result: string | null };

  // ── Codebase index (Architecture tab) ────────────────────────────────────
  "agent:codebaseOverview": { args: [req: { folder: string }]; result: CodebaseOverview };
  "agent:codebaseGraph": { args: [req: { folder: string }]; result: CodebaseGraph };
  "agent:codebaseFileSymbols": { args: [req: { filePath: string }]; result: CodebaseSymbol[] };
  "agent:codebaseRelations": { args: [req: { name: string; folder?: string }]; result: CodebaseRelations };
  /** Re-indexes the folder and returns the fresh overview. */
  "agent:codebaseReindex": { args: [req: { folder: string; requestId?: string }]; result: CodebaseOverview };
  /** False when the file isn't indexable. */
  "agent:codebaseReindexFile": { args: [req: { folder: string; filePath: string }]; result: boolean };
  "agent:codebaseMap": { args: [req: { folder: string }]; result: CodebaseMap };
  "agent:codebaseFocus": { args: [req: { folder: string; partId: string; path?: string | null }]; result: CodebaseFocus };
  "agent:codebaseAnnotate": { args: [req: { folder: string; items: CodebaseAnnotationInput[] }]; result: CodebaseAnnotateResult };

  // ── Terminals (output arrives on `agent:data` / `agent:exit`) ─────────────
  "agent:spawn": { args: [input: AgentSpawnInput]; result: { sessionId: string } };
  /** The user's login shell in `cwd` (bottom terminal pane). */
  "agent:spawnShell": { args: [req: { cwd: string }]; result: { sessionId: string } };
  "agent:input": { args: [req: { sessionId: string; data: string }]; result: void };
  "agent:resize": { args: [req: { sessionId: string; cols: number; rows: number }]; result: void };
  "agent:kill": { args: [req: { sessionId: string }]; result: void };
  /** Live agent-owned terminals with scrollback, for windows that open late. */
  "agent:modelTerminals": { args: []; result: ModelTerminal[] };

  // ── Snapshot + change feed ───────────────────────────────────────────────
  /** Every live entity; `noteBodies: false` omits note content (the renderer loads bodies lazily). */
  "db:snapshot": { args: [opts: { noteBodies?: boolean } | undefined]; result: EntitySnapshot };
  /** Rows changed since `since` (null = just return the head cursor). */
  "db:changes:get": { args: [req: { since: number | null; feedId: string | null }]; result: ChangeSet };
  /** True once any workspace exists. */
  "db:hasData": { args: []; result: boolean };

  // ── Slash commands ───────────────────────────────────────────────────────
  "db:command:list": { args: [req: { workspaceId?: string }]; result: CustomSlashCommand[] };
  "db:command:create": { writes: true; args: [input: SlashCommandCreateInput]; result: CustomSlashCommand };
  "db:command:update": { writes: true; args: [req: { id: string; patch: SlashCommandPatch }]; result: CustomSlashCommand };
  "db:command:delete": { writes: true; args: [req: { id: string }]; result: void };

  // ── Knowledge graph ──────────────────────────────────────────────────────
  "db:graph:get": { args: [req: { workspaceId: string; filters?: GraphQueryFilters }]; result: KnowledgeGraph };
  /** `depth` defaults to 1. */
  "db:graph:neighbors": {
    args: [req: { workspaceId: string; nodeId: string; depth?: number; edgeTypes?: GraphEdgeType[] }];
    result: NeighboursResult;
  };
  /** Recomputes auto relationships (all entities, or just `entityIds`). */
  "db:graph:recompute": { writes: true; args: [req: { workspaceId: string; entityIds?: string[] }]; result: { ok: true } };

  // ── Usage log (Usage view) ───────────────────────────────────────────────
  /** Headline totals, the previous window, a per-day series and source/model breakdowns. */
  "usage:overview": { args: [req: UsageRangeArgs]; result: UsageOverview };
  /** Most recent per-call rows; `limit` defaults to 50. */
  "usage:recent": { args: [req: UsageRangeArgs & { limit?: number }]; result: UsageRecentRow[] };
  /** Per-thread rollups; `limit` defaults to 50. */
  "usage:threads": { args: [req: UsageRangeArgs & { limit?: number }]; result: UsageThreadGroup[] };
  /** Deletes the rows the filter selects. */
  "usage:clear": { args: [req: UsageRangeArgs]; result: { deleted: number; ok: true } };

  // ── Writing style ────────────────────────────────────────────────────────
  "user-style:get": { args: []; result: UserStyleRow | null };
  "user-style:save": { args: [req: { input: UserStyleSaveInput }]; result: UserStyleRow };
  "user-style:clear": { args: []; result: { ok: true } };
  /** One-shot generation (retries once at a lower temperature when unusable). */
  "user-style:generate": {
    args: [req: { step: UserStyleStep; input: UserStyleGenerationInput }];
    result: { markdown: string };
  };

  // ── "Always allow" grants ────────────────────────────────────────────────
  "approval-grants:list": { args: [req: { workspaceId: string }]; result: ApprovalGrant[] };
  "approval-grants:delete": { args: [req: { id: string }]; result: { deleted: boolean } };
  "approval-grants:clear-workspace": { args: [req: { workspaceId: string }]; result: { deleted: number } };

  // ── Desktop sync (synced-folder oplog) ───────────────────────────────────
  "sync:getFolder": { args: []; result: string | null };
  /** null when the dialog is cancelled. */
  "sync:selectFolder": { args: []; result: string | null };
  "sync:clearFolder": { args: []; result: { ok: true } };
  /** Folder dialog that only returns the path (null when cancelled); nothing is connected. */
  "sync:pickFolder": { args: []; result: string | null };
  /** Workspaces other devices publish in `folder`. */
  "sync:listFolderWorkspaces": { args: [req: { folder: string }]; result: SyncFolderWorkspace[] };
  /**
   * Joins a workspace from the sync folder (or Dropbox) into a new, empty local folder, beside
   * this computer's other workspaces, and switches to it. Goes back to the open workspace on failure.
   */
  "sync:joinWorkspace": {
    args: [req: JoinWorkspaceRequest];
    result: { name: string | null };
  };
  /** This computer's Dropbox sign-in, and whether the open workspace syncs through it. */
  "sync:dropboxStatus": { args: []; result: DropboxSyncStatus };
  /** Opens the browser to sign in to Dropbox; resolves when the user finishes or cancels there. */
  "sync:dropboxSignIn": { args: []; result: DropboxSignInResult };
  /** Signs this computer out of Dropbox. Workspaces set to Dropbox wait offline until the next sign-in. */
  "sync:dropboxSignOut": { args: []; result: { ok: true } };
  /** This computer's saved S3-compatible bucket (no secret), and whether the open workspace syncs through it. */
  "sync:s3Status": { args: []; result: S3SyncStatus };
  /** Tests a bucket and its keys (list, write, delete a check file) and keeps them in the keychain only if that works. */
  "sync:s3Save": { args: [req: S3SaveRequest]; result: S3SaveResult };
  /** Forgets this computer's bucket and keys. Workspaces set to S3 wait offline until a bucket is saved again. */
  "sync:s3Forget": { args: []; result: { ok: true } };
  /** Which projects this computer syncs, with every project there is to choose from. */
  "sync:projectScope": { args: []; result: SyncProjectScopeInfo };
  /** Sync only these projects on this computer (null: the whole workspace). Refused while another device lacks one of the rest. */
  "sync:setProjectScope": { args: [req: { projects: string[] | null }]; result: SyncProjectScopeChange };
  /** Syncs the open workspace through a signed-in service (replaces a connected folder). */
  "sync:connectService": { args: [req: { service: SyncServiceName }]; result: { ok: true } };
  /** Workspaces other devices publish through a signed-in service. */
  "sync:listServiceWorkspaces": { args: [req: { service: SyncServiceName }]; result: SyncFolderWorkspace[] };
  /** Disconnect and delete this desktop's oplog/blobs for the workspace from the folder; phones are told via a marker. */
  "sync:removeFromFolder": { args: []; result: { removed: boolean } };
  "sync:now": { args: []; result: DesktopSyncResult };
  /** Initial status; transitions are pushed on the `sync:status` event. */
  "sync:status": { args: []; result: SyncStatus };
  "sync:pendingBreakdown": { args: []; result: SyncPendingBreakdown };
  "sync:listConflicts": { args: []; result: ConflictCopy[] };
  /** `keepMerged` requires `mergedContent`. */
  "sync:resolveConflict": {
    args: [req: { copyId: string; action: ConflictResolution; mergedContent?: string }];
    result: { resolvedOriginalId: string | null };
  };
  /** Recent reconcile decisions; `limit` defaults to 100. */
  "sync:activity": { args: [req: { limit?: number }]; result: SyncActivityRow[] };
  /** Peers on a different sync protocol version. */
  "sync:peerProtocols": { args: []; result: PeerProtocol[] };
  /** Notes a peer deleted that can be restored; `total` may exceed `rows.length`. */
  "sync:listRestorable": { args: [req: { limit?: number }]; result: { rows: RestorableRow[]; total: number } };
  "sync:restoreNote": { args: [req: { id: string }]; result: { restored: boolean; reason?: string; fileError?: string } };
  /** Retries the .md write for a restore whose DB half already landed. */
  "sync:repairNoteFile": { args: [req: { id: string }]; result: { repaired: boolean; reason?: string; fileError?: string } };

  // ── Community catalog (cache-first; `refresh*` forces a network fetch) ───
  "registry:fetch": { args: []; result: RegistryFetchResult };
  "registry:refresh": { args: []; result: RegistryFetchResult };
  "registry:fetchProviders": { args: []; result: ProvidersFetchResult };
  "registry:refreshProviders": { args: []; result: ProvidersFetchResult };
  "registry:fetchAutomations": { args: []; result: AutomationsFetchResult };
  "registry:refreshAutomations": { args: []; result: AutomationsFetchResult };
  "registry:fetchPersonalities": { args: []; result: PersonalitiesFetchResult };
  "registry:refreshPersonalities": { args: []; result: PersonalitiesFetchResult };
  "registry:fetchChatThemes": { args: []; result: ChatThemesFetchResult };
  "registry:refreshChatThemes": { args: []; result: ChatThemesFetchResult };

  // ── Embeddings (semantic search + note map) ──────────────────────────────
  "embeddings:status": { args: []; result: EmbeddingsStatus };
  "embeddings:stop": { args: []; result: void };
  /** `needed` when stored vectors came from a different model than the configured one. */
  "embeddings:needsReindex": { args: []; result: { needed: boolean; reason: "model_changed" | null } };
  "embeddings:projections": {
    args: [req: { workspaceId: string }];
    result: { rows: NoteProjectionRow[]; anyStale: boolean; model: string };
  };
  /** Re-embeds the given notes (or the whole workspace, plus task cards). */
  "db:embeddings:reindex": { writes: true; args: [req: { workspaceId: string; noteIds?: string[]; model?: string }]; result: ReindexResult };
  /** `k` defaults to 5; `queryNoteId` is excluded from the results. */
  "db:embeddings:search": {
    args: [req: { workspaceId: string; queryText: string; queryNoteId?: string; k?: number; excludeIds?: string[]; model?: string }];
    result: AdjacentNote[];
  };
  "db:embeddings:recomputeProjections": { writes: true; args: [req: { workspaceId: string; model?: string }]; result: ProjectionResult };
  "embeddings:models:list": { args: []; result: EmbeddingModelManifestEntry[] };
  /** Downloads + warms the model; progress arrives on `embeddings:download-progress`. */
  "embeddings:models:install": { args: [req: { modelId: string }]; result: { ok: true } };
  "embeddings:models:remove": { args: [req: { modelId: string }]; result: { ok: true } };
  "embeddings:models:setDefault": { args: [req: { modelId: string }]; result: { ok: true } };

  // ── Unified runtime ──────────────────────────────────────────────────────
  "runtime:status": { args: []; result: RuntimeStatus };
  "runtime:stop": { args: []; result: { ok: true } };
  "runtime:embeddings:status": { args: []; result: EmbeddingsStatus };
  "runtime:embeddings:ensureStarted": { args: []; result: { ok: true } };
  "runtime:embeddings:models": { args: []; result: { models: RuntimeEmbeddingModel[] } };
  /** Progress arrives on `runtime:download-progress`. */
  "runtime:embeddings:install": { args: [req: { modelId: string }]; result: { ok: true } };
  "runtime:embeddings:remove": { args: [req: { modelId: string }]; result: { ok: true } };
  "runtime:embeddings:setDefault": { args: [req: { modelId: string }]; result: { ok: true } };

  // ── Agent runtime introspection (Settings → AI) ──────────────────────────
  /** Runs a engine registry command (/plan, /compact, …) on the session's agent. */
  "commands:execute": { args: [req: { sessionId: string; line: string }]; result: { kind?: string; text?: string } };
  /** Show a session's newest captured model request in the file manager; `path` null when none was saved. */
  "runtime:requests:reveal": { args: [req: { sessionId: string }]; result: { path: string | null } };
  /** The assembled engine system prompt; `error` is set (not thrown) when assembly fails. */
  "runtime:systemPrompt:preview": { args: [req: { cwd?: string; projectName?: string }]; result: SystemPromptPreview };
  /** The coding agent's plain-string prompt; `error` is set (not thrown) on failure. */
  "runtime:codingPrompt:preview": {
    args: [req: { cwd?: string; projectName?: string; taskTitle?: string }];
    result: { text: string; error?: string };
  };
  "runtime:tools:inventory": { args: []; result: ToolInventory };
  /** Native Metal arcade (macOS) view lifecycle & messaging. */
  "arcade:capabilities": { args: []; result: NativeArcadeCapabilities };
  "arcade:create": { args: [req: NativeArcadeCreateInput]; result: { handle: number } };
  "arcade:setFrame": { args: [req: NativeArcadeFrameInput]; result: void };
  "arcade:setRunning": { args: [req: { handle: number; running: boolean }]; result: void };
  "arcade:setCap60": { args: [req: { handle: number; cap60: boolean }]; result: void };
  "arcade:command": { args: [req: { handle: number; json: string }]; result: void };
  "arcade:key": { args: [req: { handle: number; code: string; down: boolean }]; result: void };
  "arcade:destroy": { args: [req: { handle: number }]; result: void };

  // ── Voice mode ───────────────────────────────────────────────────────────
  "voice:status": { args: []; result: VoiceStatus };
  /** Starts a download; progress (and the end) arrives on `voice:download-progress`. */
  "voice:install": { args: [req: { pack: VoicePackId }]; result: { ok: true } };
  "voice:remove": { args: [req: { pack: VoicePackId }]; result: { ok: true } };
  /** One sentence of speakable text to 24 kHz mono samples (Kokoro). */
  "voice:speak": { args: [req: VoiceSpeakRequest]; result: VoiceSpeakResult };
  /** 16 kHz mono samples to text (Moonshine). */
  "voice:transcribe": { args: [req: VoiceTranscribeRequest]; result: { text: string } };
  /** Keep the computer awake while voice mode is on. */
  "voice:keepAwake": { args: [req: { on: boolean }]; result: { ok: true } };
  /** Ask the OS for the microphone; false when refused. */
  "voice:requestMic": { args: []; result: { granted: boolean } };
  /** The main window's conversation, for the floating window; null when voice ends. */
  "voice:overlayState": { args: [req: { state: VoiceOverlayState | null }]; result: { ok: true } };
  /** The floating window has loaded: what it should show. */
  "voice:overlayReady": { args: []; result: { state: VoiceOverlayState | null } };
  /** A click (or the pointer) in the floating window. */
  "voice:overlayAction": { args: [req: { action: VoiceOverlayAction }]; result: { ok: true } };
}

/** Main → renderer push events (webContents.send / broadcast) and their payloads. */
/** Misspelled word under a right-click, with the OS spellchecker's suggestions. */
export interface SpellcheckContext {
  word: string;
  suggestions: string[];
  /** Click position in the window's client coordinates. */
  x: number;
  y: number;
}

export interface IpcEvents {
  "automation:run": AutomationRunEvent;
  /** A Today run changed the brief (each brief tool call), so the view reloads. */
  /** `saveError` is set when the brief couldn't be written to disk (cleared by the next save that works). */
  /** `brief` comes with gathering saves, so a view shows them without rebuilding its whole state. */
  "today:updated": { workspaceId: string; status: "gathering" | "ready"; saveError?: string; brief?: TodayBrief };
  /** A prep run saved a brief for a person (placeholder, result or failure), so their page reloads it. */
  "people:prep:updated": { workspaceId: string; personId: string; status: "gathering" | "ready" };
  /** Unread notification count changed (bell + badge). */
  "mcp:unread-count": number;
  /** An MCP server / service OAuth sign-in finished (loopback or deep link). */
  "tools:oauthCallback": AuthCompleteResult;
  /** A background MCP connect was rejected for missing OAuth credentials. */
  "tools:authRequired": McpAuthRequiredEvent;
  /** Global quick-capture shortcut / tray item fired. */
  "app:quick-capture": undefined;
  /** Right-click landed on a misspelled word (OS spellchecker result). */
  "spellcheck:context": SpellcheckContext;
  "app:migrationProgress": MigrationProgress;
  "updater:update-available": UpdateAvailableInfo;
  "updater:update-downloaded": undefined;
  /** Output from a PTY this renderer spawned (agent run or shell). */
  "agent:data": PtyDataEvent;
  "agent:exit": PtyExitEvent;
  /** Progress sent to the invoking renderer for a request with a nonempty requestId. */
  "agent:codebase-index-progress": { requestId: string; progress: CodebaseIndexProgress };
  /** Agent-owned terminals, broadcast to every window (observe only). */
  "agent:model-terminal": ModelPtyEvent;
  /** A session left the pop-out: popped back in (the one on screen there), or
   *  `replaced` by a later pop-out while the window stayed open. */
  "chat:poppedIn": { sessionId: string; replaced?: boolean };
  /** The pop-out window closed on its own (e.g. ⌘W); `sessionId` is the last one handed to it. */
  "chat:poppedOutClosed": { sessionId: string | null };
  "chat:sessionUpdated": ChatPopoutPayload;
  "chat:requestPopIn": undefined;
  /** Streaming writing-style generation (`user-style:generateStream`). */
  "user-style:token": { delta: string };
  "user-style:tool-call": UserStyleToolCallEvent;
  "user-style:tool-call-done": UserStyleToolCallDoneEvent;
  "user-style:done": UserStyleDoneEvent;
  /** Desktop sync status transitions. */
  "sync:status": SyncStatus;
  "embeddings:download-progress": EmbeddingDownloadProgress;
  "runtime:download-progress": EmbeddingDownloadProgress;
  /**
   * Workspace data changed (a write channel completed, or an MCP / sync write
   * landed). The registry broadcasts it with a `null` payload; listeners ignore it.
   */
  "db:changed": null;
  /** The in-app AI started / finished writing a note (editor goes read-only meanwhile). */
  "note:aiWriteStarted": { noteId: string };
  "note:aiWriteEnded": { noteId: string };
  /** Canonical raw engine session/event stream shared by Chat and Coding. */
  "session:event": SessionEventEnvelope;
  /** Reply text of a running `ai:noteWrite`, piece by piece. */
  "ai:noteWrite:delta": { requestId: string; text: string };
  "session:projection": SessionProjection;
  /** AI Tool Builder stream (`tool-builder:prompt`). */
  "tool-builder:token": ToolBuilderTokenEvent;
  "tool-builder:step": ToolBuilderStepEvent;
  "tool-builder:probe-host": ToolBuilderProbeHostEvent;
  "tool-builder:proposal": ToolBuilderProposalEvent;
  "tool-builder:done": ToolBuilderDoneEvent;
  /** Native Metal arcade (macOS) host messages, perf telemetry, and errors. */
  "arcade:message": NativeArcadeMessageEvent;
  "arcade:perf": NativeArcadePerfEvent;
  "arcade:error": NativeArcadeErrorEvent;
  /** Voice pack download progress (`voice:install`). */
  "voice:download-progress": VoiceDownloadProgress;
  /** To the floating voice window. */
  "voice:overlay-state": VoiceOverlayState;
  /** From the floating voice window, to the main window. */
  "voice:overlay-action": "interrupt" | "end";
}

/**
 * Renderer → main fire-and-forget messages (ipcRenderer.send / registerIpcOn)
 * and their payloads. `unknown` marks a request whose shape is still defined
 * main-side only.
 */
export interface IpcSends {
  "app:openExternal": string;
  "user-style:generateStream": UserStyleStreamRequest;
  "user-style:abort": undefined;
  "session:prompt": unknown;
  "session:abort": { sessionId: string };
  /** A surface in this window started or stopped showing a session (for approval notices). */
  "session:on-screen": { sessionId: string; onScreen: boolean };
  "session:clear": { sessionId: string };
  "session:destroy": { sessionId: string };
  "session:compact-now": unknown;
  "session:approve-plan": unknown;
  "session:respond-questions": { sessionId: string; callId: string; answers: string; nonce?: string };
  "session:restore-context": { sessionId: string };
  "session:set-mode": { sessionId: string; mode: "plan" | "execute" };
  "session:respond-tool": {
    sessionId: string;
    callId: string;
    approved: boolean;
    grant?: "session" | "command" | "workspace";
    command?: string;
    nonce?: string;
  };
  "tool-builder:prompt": ToolBuilderPromptRequest;
  "tool-builder:abort": { sessionId: string };
  "tool-builder:end": { sessionId: string };
}

export type IpcSendChannel = keyof IpcSends;
/** Arguments after the channel for sending message `S`: none when it has no payload. */
export type IpcSendArgs<S extends IpcSendChannel> = IpcSends[S] extends undefined ? [] : [payload: IpcSends[S]];

/** Runtime list of send channels (tests check each one is registered with registerIpcOn). */
const SEND_CHANNELS: { [S in IpcSendChannel]: true } = {
  "app:openExternal": true,
  "user-style:generateStream": true,
  "user-style:abort": true,
  "session:prompt": true,
  "session:abort": true,
  "session:on-screen": true,
  "session:clear": true,
  "session:destroy": true,
  "session:compact-now": true,
  "session:approve-plan": true,
  "session:respond-questions": true,
  "session:restore-context": true,
  "session:set-mode": true,
  "session:respond-tool": true,
  "tool-builder:prompt": true,
  "tool-builder:abort": true,
  "tool-builder:end": true,
};
export const IPC_SEND_CHANNELS = Object.keys(SEND_CHANNELS) as IpcSendChannel[];

export type IpcChannel = keyof IpcContract;
export type IpcArgs<C extends IpcChannel> = IpcContract[C]["args"];
export type IpcReturn<C extends IpcChannel> = IpcContract[C]["result"];
export type IpcEventChannel = keyof IpcEvents;
/** Arguments after the channel for sending event `E`: none when it has no payload. */
export type IpcEventArgs<E extends IpcEventChannel> = IpcEvents[E] extends undefined ? [] : [payload: IpcEvents[E]];

/** Channels whose contract entry sets `writes: true`. */
type WriteChannel = { [C in IpcChannel]: IpcContract[C] extends { writes: true } ? C : never }[IpcChannel];

/**
 * Runtime list of contract channels (tests check each one is registered), each
 * marked "write" (broadcasts `db:changed`) or "read" (anything else, including
 * actions such as git:commit that don't change workspace data). The mapped type makes adding a channel to
 * IpcContract without listing it here a build error, rejects any channel taking
 * more than one argument, and requires "write" exactly when the entry sets
 * `writes: true`.
 */
type ChannelRecord = {
  [C in IpcChannel]: IpcArgs<C> extends [] | [unknown] ? (C extends WriteChannel ? "write" : "read") : never;
};
const CHANNELS: ChannelRecord = {
  "chat:popOut": "read",
  "chat:popoutReady": "read",
  "chat:requestPopIn": "read",
  "chat:popIn": "read",
  "db:chat:threads": "read",
  "db:chat:sessionMessages": "read",
  "db:chat:upsertThread": "write",
  "db:chat:deleteThread": "write",
  "db:chat:clearThreadMessages": "write",
  "db:chat:clearAllThreads": "write",
  "chat:compactThread": "read",
  "chat:summarizeTranscript": "read",
  "db:session:list": "read",
  "db:session:create": "write",
  "db:session:delete": "write",
  "session:fork": "read",
  "session:groups": "read",
  "session:groups:rename": "read",
  "session:search": "read",
  "db:session:todos": "read",
  "db:session:messages": "read",
  "session:is-running": "read",
  "session:running-ids": "read",
  "session:context-ring": "read",
  "session:title": "read",
  "session:renameTitle": "read",
  "session:permissions": "read",
  "session:permissions:set": "read",
  "subagent:list": "read",
  "subagent:interrupt": "read",
  "subagent:message": "read",
  "session:job-kill": "read",
  "session:goal": "read",
  "session:schedule-list": "read",
  "commands:list": "read",
  "sandbox:status": "read",
  "db:workspace:list": "read",
  "db:workspace:create": "write",
  "db:workspace:update": "write",
  "db:project:list": "read",
  "db:project:create": "write",
  "db:project:update": "write",
  "db:project:updateSettings": "write",
  "db:project:delete": "write",
  "db:project:merge": "write",
  "db:column:list": "read",
  "db:column:create": "write",
  "db:column:update": "write",
  "db:column:delete": "write",
  "db:card:list": "read",
  "db:card:create": "write",
  "db:card:update": "write",
  "db:card:moveToProject": "write",
  "db:card:delete": "write",
  "db:cards:archive-done": "write",
  "db:card:addBlocker": "write",
  "db:card:removeBlocker": "write",
  "db:card:ready": "read",
  "db:tag:list": "read",
  "db:tag:create": "write",
  "db:tag:update": "write",
  "db:tag:delete": "write",
  "db:note:list": "read",
  "db:note:create": "write",
  "db:note:update": "write",
  "db:note:delete": "write",
  "db:note:moveToFolder": "write",
  "db:note:moveToProject": "write",
  "db:note:bodies:get": "read",
  "db:note:search": "read",
  "db:note:searchSnippets": "read",
  "db:note:backlinks:list": "read",
  "db:note:changeMark:clear": "write",
  "db:flow:get": "read",
  "db:flow:node:create": "write",
  "db:flow:node:update": "write",
  "db:flow:node:delete": "write",
  "db:flow:node:summarize": "write",
  "db:flow:edge:create": "write",
  "db:flow:edge:delete": "write",
  "db:flow:url:fetch": "read",
  "db:people:list": "read",
  "db:people:summaries": "read",
  "db:people:get": "read",
  "db:people:page": "read",
  "db:people:network": "read",
  "db:people:create": "write",
  "db:people:update": "write",
  "db:people:delete": "write",
  "db:people:relations": "read",
  "db:people:edge:add": "write",
  "db:people:edge:update": "write",
  "db:people:edge:remove": "write",
  "db:people:merge": "write",
  "db:people:teams:list": "read",
  "db:people:team:create": "write",
  "db:people:team:update": "write",
  "db:people:team:delete": "write",
  "db:people:team:merge": "write",
  "db:people:memberships:list": "read",
  "db:people:team:member:add": "write",
  "db:people:team:member:end": "write",
  "db:people:team:member:delete": "write",
  "db:people:meetings": "read",
  "db:people:mentionNoteIds": "read",
  "db:people:ownedCardIds": "read",
  "db:people:attendees": "read",
  "db:people:attendee:add": "write",
  "db:people:attendee:remove": "write",
  "people:profile:get": "read",
  "people:profile:refresh": "read",
  "people:autofill:propose": "read",
  "people:prep:get": "read",
  "people:prep:run": "read",
  "db:people:migration:inventory": "read",
  "db:people:migration:apply": "write",
  "db:automation:list": "read",
  "db:automation:get": "read",
  "db:automation:create": "write",
  "db:automation:update": "write",
  "db:automation:delete": "write",
  "db:automation:runs": "read",
  "db:automation:recentRuns": "read",
  "db:automation:runningCount": "read",
  "db:automation:checkRequirements": "read",
  "db:automation:budget:get": "read",
  "db:automation:budget:set": "write",
  "db:automation:runNow": "write",
  "today:get": "read",
  "today:enable": "read",
  "today:disable": "read",
  "today:settings": "read",
  "today:mark": "read",
  "today:history": "read",
  "today:snapshot": "read",
  "today:run": "read",
  "today:export": "read",
  "today:route": "read",
  "automation:approve": "read",
  "automation:pendingApprovals": "read",
  "db:automation:folder": "read",
  "db:automation:files": "read",
  "db:automation:runLog": "read",
  "db:automation:syncFromManifest": "write",
  "db:automation:env": "read",
  "db:automation:env:set": "write",
  "db:automation:env:delete": "write",
  "db:automation:preview": "read",
  "git:status": "read",
  "git:branches": "read",
  "git:checkout": "read",
  "git:stage": "read",
  "git:unstage": "read",
  "git:commit": "read",
  "git:push": "read",
  "git:log": "read",
  "git:diff": "read",
  "git:diffBranch": "read",
  "git:diffFile": "read",
  "git:stash": "read",
  "git:createPr": "read",
  "git:prStatus": "read",
  "git:discard": "read",
  "git:worktreeCreate": "read",
  "git:worktreeStatus": "read",
  "git:worktreeMerge": "read",
  "git:worktreeRemove": "read",
  "tools:listMcpServers": "read",
  "tools:saveMcpServer": "read",
  "tools:deleteMcpServer": "read",
  "tools:testMcp": "read",
  "tools:listMcpTools": "read",
  "tools:startMcpAuth": "read",
  "tools:mcpAuthStatus": "read",
  "tools:signOutMcp": "read",
  "tools:cancelMcpAuth": "read",
  "tools:listServices": "read",
  "tools:saveService": "read",
  "tools:deleteService": "read",
  "tools:testService": "read",
  "tools:startServiceAuth": "read",
  "tools:serviceAuthStatus": "read",
  "tools:signOutService": "read",
  "tools:cancelServiceAuth": "read",
  "tools:listAttachments": "read",
  "tools:setAttachment": "read",
  "tools:clearAttachment": "read",
  "secrets:available": "read",
  "secrets:set": "read",
  "secrets:has": "read",
  "secrets:delete": "read",
  "db:notification:list": "read",
  "db:notification:count": "read",
  "db:notification:markRead": "write",
  "db:notification:clear": "write",
  "mcp:markNotificationsRead": "read",
  "app:selectWorkspaceFolder": "read",
  "app:getWorkspacePath": "read",
  "app:needsWorkspaceSetup": "read",
  "app:initWorkspace": "read",
  "app:listWorkspaces": "read",
  "app:switchWorkspace": "read",
  "app:forgetWorkspace": "read",
  "app:rescanWorkspace": "read",
  "app:rollbackImport": "read",
  "app:probeWorkspaceFolder": "read",
  "app:checkMigrations": "read",
  "app:runMigration": "read",
  "app:reset": "read",
  "app:relaunch": "read",
  "app:isDev": "read",
  "app:mcpServerPath": "read",
  "app:latestChangelog": "read",
  "app:setTheme": "read",
  "app:setAccent": "read",
  "app:revealNote": "read",
  "app:revealAssets": "read",
  "app:uploadAsset": "read",
  "app:exportNotePdf": "read",
  "app:exportMarkdown": "read",
  "app:llmLeftovers": "read",
  "app:clearLlmLeftovers": "read",
  "app:getAiSettings": "read",
  "app:saveAiSettings": "read",
  "app:getAgentSettings": "read",
  "app:saveAgentSettings": "read",
  "app:getTheme": "read",
  "app:saveTheme": "read",
  "app:getFontScale": "read",
  "app:saveFontScale": "read",
  "app:getEmbeddingsSettings": "read",
  "app:saveEmbeddingsSettings": "read",
  "app:modelPricing": "read",
  "app:noTemperatureModels": "read",
  "app:endpointProtocols": "read",
  "ai:generatePrd": "read",
  "ai:generateCommitMessage": "read",
  "ai:generatePrDescription": "read",
  "ai:explainArchitecture": "read",
  "ai:fetchModels": "read",
  "ai:fetchKeyInfo": "read",
  "ai:probeProtocols": "read",
  "ai:capture:propose": "read",
  "ai:tasks:proposeFromNote": "read",
  "ai:privacy:get": "read",
  "ai:privacy:setAsk": "read",
  "ai:privacy:allowHost": "read",
  "ai:privacy:revokeHost": "read",
  "ai:noteWrite": "read",
  "ai:noteWriteAbort": "read",
  "updater:install": "read",
  "agent:getCodingAgents": "read",
  "agent:saveCodingAgent": "read",
  "agent:deleteCodingAgent": "read",
  "agent:setDefaultAgent": "read",
  "agent:readDir": "read",
  "agent:revealPath": "read",
  "spellcheck:addWord": "read",
  "agent:searchFiles": "read",
  "agent:readFile": "read",
  "agent:readFileBase64": "read",
  "agent:writeFile": "read",
  "agent:validateDirectory": "read",
  "agent:gitDiff": "read",
  "agent:pickDirectory": "read",
  "agent:pickFile": "read",
  "agent:codebaseOverview": "read",
  "agent:codebaseGraph": "read",
  "agent:codebaseFileSymbols": "read",
  "agent:codebaseRelations": "read",
  "agent:codebaseReindex": "read",
  "agent:codebaseReindexFile": "read",
  "agent:codebaseMap": "read",
  "agent:codebaseFocus": "read",
  "agent:codebaseAnnotate": "read",
  "agent:spawn": "read",
  "agent:spawnShell": "read",
  "agent:input": "read",
  "agent:resize": "read",
  "agent:kill": "read",
  "agent:modelTerminals": "read",
  "db:snapshot": "read",
  "db:changes:get": "read",
  "db:hasData": "read",
  "db:command:list": "read",
  "db:command:create": "write",
  "db:command:update": "write",
  "db:command:delete": "write",
  "db:graph:get": "read",
  "db:graph:neighbors": "read",
  "db:graph:recompute": "write",
  "usage:overview": "read",
  "usage:recent": "read",
  "usage:threads": "read",
  "usage:clear": "read",
  "user-style:get": "read",
  "user-style:save": "read",
  "user-style:clear": "read",
  "user-style:generate": "read",
  "approval-grants:list": "read",
  "approval-grants:delete": "read",
  "approval-grants:clear-workspace": "read",
  "sync:getFolder": "read",
  "sync:selectFolder": "read",
  "sync:clearFolder": "read",
  "sync:pickFolder": "read",
  "sync:listFolderWorkspaces": "read",
  "sync:joinWorkspace": "read",
  "sync:dropboxStatus": "read",
  "sync:dropboxSignIn": "read",
  "sync:dropboxSignOut": "read",
  "sync:s3Status": "read",
  "sync:s3Save": "read",
  "sync:s3Forget": "read",
  "sync:projectScope": "read",
  "sync:setProjectScope": "read",
  "sync:connectService": "read",
  "sync:listServiceWorkspaces": "read",
  "sync:removeFromFolder": "read",
  "sync:now": "read",
  "sync:status": "read",
  "sync:pendingBreakdown": "read",
  "sync:listConflicts": "read",
  "sync:resolveConflict": "read",
  "sync:activity": "read",
  "sync:peerProtocols": "read",
  "sync:listRestorable": "read",
  "sync:restoreNote": "read",
  "sync:repairNoteFile": "read",
  "registry:fetch": "read",
  "registry:refresh": "read",
  "registry:fetchProviders": "read",
  "registry:refreshProviders": "read",
  "registry:fetchAutomations": "read",
  "registry:refreshAutomations": "read",
  "registry:fetchPersonalities": "read",
  "registry:refreshPersonalities": "read",
  "registry:fetchChatThemes": "read",
  "registry:refreshChatThemes": "read",
  "embeddings:status": "read",
  "embeddings:stop": "read",
  "embeddings:needsReindex": "read",
  "embeddings:projections": "read",
  "db:embeddings:reindex": "write",
  "db:embeddings:search": "read",
  "db:embeddings:recomputeProjections": "write",
  "embeddings:models:list": "read",
  "embeddings:models:install": "read",
  "embeddings:models:remove": "read",
  "embeddings:models:setDefault": "read",
  "runtime:status": "read",
  "runtime:stop": "read",
  "runtime:embeddings:status": "read",
  "runtime:embeddings:ensureStarted": "read",
  "runtime:embeddings:models": "read",
  "runtime:embeddings:install": "read",
  "runtime:embeddings:remove": "read",
  "runtime:embeddings:setDefault": "read",
  "commands:execute": "read",
  "runtime:systemPrompt:preview": "read",
  "runtime:requests:reveal": "read",
  "runtime:codingPrompt:preview": "read",
  "runtime:tools:inventory": "read",
  "arcade:capabilities": "read",
  "arcade:create": "read",
  "arcade:setFrame": "read",
  "arcade:setRunning": "read",
  "arcade:setCap60": "read",
  "arcade:command": "read",
  "arcade:key": "read",
  "arcade:destroy": "read",
  "voice:status": "read",
  "voice:install": "read",
  "voice:remove": "read",
  "voice:speak": "read",
  "voice:transcribe": "read",
  "voice:keepAwake": "read",
  "voice:requestMic": "read",
  "voice:overlayState": "read",
  "voice:overlayReady": "read",
  "voice:overlayAction": "read",
};

export const IPC_CONTRACT_CHANNELS = Object.keys(CHANNELS) as IpcChannel[];

/**
 * Channels that change workspace data. The registry broadcasts `db:changed`
 * after each one completes, so every window refreshes.
 */
export const IPC_WRITE_CHANNELS: ReadonlySet<IpcChannel> = new Set(
  IPC_CONTRACT_CHANNELS.filter((c) => CHANNELS[c] === "write"),
);
