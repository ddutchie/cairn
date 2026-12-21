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

import type { ChatPopoutPayload } from "../agent/chat-popout";
import type { SessionEventEnvelope } from "../agent/session-event";
import type { SessionProjection } from "../agent/session-projection";
import type { TodayBrief } from "../today/brief";
import type { MigrationProgress, UpdateAvailableInfo } from "../types/app";
import type { NativeArcadeErrorEvent, NativeArcadeMessageEvent, NativeArcadePerfEvent } from "../types/arcade";
import type { AutomationRunEvent } from "../types/automations";
import type { CodebaseIndexProgress } from "../types/codebase";
import type { ModelPtyEvent, PtyDataEvent, PtyExitEvent } from "../types/coding-agent";
import type { EmbeddingDownloadProgress } from "../types/embeddings";
import type { SyncStatus } from "../types/sync";
import type { ToolBuilderDoneEvent, ToolBuilderProbeHostEvent, ToolBuilderPromptRequest, ToolBuilderProposalEvent, ToolBuilderStepEvent, ToolBuilderTokenEvent } from "../types/tool-builder";
import type { AuthCompleteResult, McpAuthRequiredEvent } from "../types/tools";
import type { UserStyleDoneEvent, UserStyleStreamRequest, UserStyleToolCallDoneEvent, UserStyleToolCallEvent } from "../types/user-style";
import type { VoiceOverlayState } from "../voice/overlay";
import type { VoiceDownloadProgress } from "../voice/types";
import type { ChatAgentContract } from "./contract/chat-agent";
import type { DataCoreContract } from "./contract/data-core";
import type { PeopleTodayContract } from "./contract/people-today";
import type { ToolsGitContract } from "./contract/tools-git";
import type { AppAiContract } from "./contract/app-ai";
import type { RuntimeSyncContract } from "./contract/runtime-sync";
import type { MiscContract } from "./contract/misc";
export type { PopoutAck, PopoutRefusal } from "./contract/common";

/**
 * Every invoke channel: its argument tuple and result. An entry that changes
 * workspace data sets `writes: true`, which makes the registry broadcast
 * `db:changed` after it completes (see IPC_WRITE_CHANNELS).
 */
export interface IpcContract extends
  ChatAgentContract,
  DataCoreContract,
  PeopleTodayContract,
  ToolsGitContract,
  AppAiContract,
  RuntimeSyncContract,
  MiscContract
{}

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
