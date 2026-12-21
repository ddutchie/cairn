/**
 * IPC contract: chat agent.
 *
 * Part of `shared/ipc/contract.ts`, which composes every domain interface
 * into `IpcContract`. Split out to keep each domain navigable; channel names
 * and payloads are unchanged.
 */
import type { ChatPopoutPayload } from "../../agent/chat-popout";
import type { AgentSessionMessage, CodingSessionCreateInput, CodingSessionRow, ContextRingResult, ControlResult, GoalWire, PermissionsSelect, ScheduleWire, SessionGroupsResult, SessionLoadExtras, SessionRunningState, SessionSearchResponse, SessionTodo, SubagentCatalogView, SubagentScope } from "../../agent/session-wire";
import type { NativeArcadeCapabilities, NativeArcadeCreateInput, NativeArcadeFrameInput } from "../../types/arcade";
import type { ChatMessage, ChatThread, ChatThreadUpsertInput } from "../../types/chat";
import type { CodebaseAnnotateResult, CodebaseAnnotationInput, CodebaseFocus, CodebaseGraph, CodebaseMap, CodebaseOverview, CodebaseRelations, CodebaseSymbol } from "../../types/codebase";
import type { AgentSpawnInput, CodingAgent, CodingAgentInput, DirEntry, FileSearchResult, ModelTerminal } from "../../types/coding-agent";
import type { SystemPromptPreview, ToolInventory } from "../../types/runtime";
import type { PopoutAck } from "./common";

export interface ChatAgentContract {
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

}
