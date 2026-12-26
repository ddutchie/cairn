/**
 * Main → renderer push events and renderer → main sends, with their payloads.
 *
 * Split out of `contract.ts`, which re-exports them so existing imports keep
 * working.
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

export interface SessionInboxRequest {
  sessionId: string;
  workspaceId?: string;
  messages: Array<{ id: string; prompt: string; attachments?: Array<{ kind?: "image" | "pdf"; name?: string; dataUrl: string }> }>;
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
  /** The messages queued for a session, replacing what was sent before; the running turn takes them at its next step. */
  "session:inbox": SessionInboxRequest;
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
  "session:inbox": true,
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

export type IpcEventChannel = keyof IpcEvents;
/** Arguments after the channel for sending event `E`: none when it has no payload. */
export type IpcEventArgs<E extends IpcEventChannel> = IpcEvents[E] extends undefined ? [] : [payload: IpcEvents[E]];
