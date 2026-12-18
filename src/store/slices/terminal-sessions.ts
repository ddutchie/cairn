/**
 * Terminal Sessions slice.
 *
 * Tracks ephemeral agent terminal sessions within the Agent view.
 * Sessions are never persisted to SQLite — they live for the app lifetime.
 * TerminalManager (renderer singleton) holds the actual xterm.js instances,
 * keyed by sessionId.
 *
 * TODO (H5): split this 800+ LOC god slice — extract transcript (messages,
 * todos, token buffers) and PTY lifecycle (spawn/exit, editor tabs) into
 * separate slices. Keep the public TerminalSessionsSlice shape stable while
 * moving internals.
 */

import { StateCreator } from "zustand";
import type { CairnStore } from "../index";
import { forgetSessionPrompts } from "./session-prompt-guard";
import { id } from "../../lib/utils";
import { sessionClient } from "@/lib/ipc/session";
import { hasElectron } from "@/lib/ipc/client";
import { storage } from "@/lib/storage";
import { closeTab, folderOfPath, keepTab, openTab, switchFolder, tabVisibleIn, type WorkbenchItem, type WorkbenchTab } from "@/lib/workbench-tabs";

/** localStorage key for the coding session last shown in each project. */
export const ACTIVE_CODING_BY_PROJECT_KEY = "active-coding-by-project";

// ── Per-session token buffer (perf) ──────────────────────────────────────────
//
// Coalesces rapid SSE token deltas so appendAgentToken doesn't fire a Zustand
// set() (and therefore Virtuoso list re-diff) on every network chunk. Main
// already batches to ~20 events/sec via createDeltaBatcher; this second
// stage collapses same-tick deltas into one set() at the end of the current
// microtask, so a long transcript pays at most one full-list re-diff per
// tick even during a burst. The `run` callback is closed over `set` in
// appendAgentToken itself; the buffer just owns the tick timing.
const agentTokenBuffer = (() => {
  const pending = new Map<string, { delta: string; run: (batched: string) => void }>();
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    const entries = Array.from(pending.entries());
    pending.clear();
    for (const [, { delta, run }] of entries) run(delta);
  };
  return {
    push(sessionId: string, delta: string, run: (batched: string) => void) {
      const prev = pending.get(sessionId);
      if (prev) prev.delta += delta;
      else pending.set(sessionId, { delta, run });
      if (!scheduled) {
        scheduled = true;
        // queueMicrotask is available in all Electron/renderer targets;
        // rAF would tie us to a browser tick, but streaming can arrive
        // faster than 60Hz on local models — microtask still collapses
        // multi-chunk bursts within the same JS turn.
        queueMicrotask(flush);
      }
    },
  };
})();

import type {
  TokenBreakdown,
  AgentMessage,
  AgentSubagentMessage,
  TerminalSession,
  CodingSessionSummary,
  SessionTodo,
  SessionKind,
  SessionLoadState,
  SessionPresentation,
} from "../../types";
import type { JobSummary } from "../../../shared/agent/session-projection";

// Re-export for backwards compatibility (consumers may import from either location).
export type { AgentMessage, AgentSubagentMessage, TerminalSession, CodingSessionSummary };

// ── Slice ────────────────────────────────────────────────────────────────────

export type AgentWorkbenchTab = "editor" | "touched" | "diff" | "git" | "architecture";

export interface CodingLiveState {
  running: boolean;
  retry: { attempt: number; maxRetries: number; delayMs: number } | null;
  compacting: boolean;
}

const IDLE_CODING_LIVE: CodingLiveState = { running: false, retry: null, compacting: false };

export interface TerminalSessionsSlice {
  terminalSessions: TerminalSession[];
  /** The Agent view's selected tab: `null` is the project's coding session,
   *  otherwise an external agent's terminal (pty) session id. Chat selection is
   *  `activeChatThreadId`, never this. */
  activeAgentTab: string | null;
  /** The workbench's tab strip (files, notes, tasks, people), in order. */
  workbenchTabs: WorkbenchTab[];
  /** The selected workbench tab's key (`workbenchKey`), or null. */
  activeWorkbenchKey: string | null;
  /**
   * The folders the workbench can work in: the project's checkout and its sessions' worktrees.
   * File tabs belong to the folder that holds them (`lib/workbench-tabs.ts`).
   */
  workbenchFolders: string[];
  /** The shown session's folder: the workbench follows it unless a folder is pinned. */
  workbenchFollowFolder: string | null;
  /** A folder chosen in the workbench's folder switch; it stays while sessions change. */
  workbenchPinnedFolder: string | null;
  /** The tab last selected in each folder, restored when the workbench comes back to it. */
  workbenchActiveByFolder: Record<string, string | null>;
  /** Files open in the workbench with unsaved changes (the folder switch marks their folders). */
  dirtyWorkbenchFiles: string[];
  setDirtyWorkbenchFiles: (paths: string[]) => void;
  /** The Agent view reports its folders and the shown session's folder. */
  setWorkbenchFolders: (folders: string[], follow: string | null) => void;
  /** Pin the workbench to a folder, or `null` to follow the shown session again. */
  setWorkbenchPinnedFolder: (folder: string | null) => void;

  addTerminalSession: (session: TerminalSession) => void;
  removeTerminalSession: (sessionId: string) => void;
  /** Select an Agent-view tab: `null` for the coding session, or a pty session id. */
  setActiveAgentTab: (tab: string | null) => void;
  /** Select one browser session and its presentation as a single intent. */
  openSession: (sessionId: string, kind: SessionKind, presentation?: SessionPresentation) => void;
  sessionLoad: SessionLoadState;
  setSessionLoad: (state: SessionLoadState) => void;
  markSessionExited: (sessionId: string, exitCode: number) => void;
  /** Add a message to a coding session's message list */
  addAgentMessage: (sessionId: string, msg: AgentMessage) => void;
  /** Append a token delta to the last streaming assistant message */
  appendAgentToken: (sessionId: string, delta: string) => void;
  /** Append a reasoning/thinking delta to the last streaming assistant message */
  appendAgentThought: (sessionId: string, delta: string) => void;
  /** Finalise the streaming assistant message (isStreaming → false) */
  finaliseAgentMessage: (sessionId: string) => void;
  /** Ensure a streaming assistant message exists — creates one if the last message is not streaming */
  ensureAgentStreamingMessage: (sessionId: string) => void;
  /** Append a tool call record to the last assistant message */
  addAgentToolCall: (sessionId: string, toolCall: { callId: string; name: string; label: string; viewTitle?: string; resultView?: { card?: string; title?: string; output?: string; exitCode?: number; signal?: string; content?: unknown }; args?: Record<string, unknown>; running: boolean; ok: boolean; output?: string; cairnRef?: { type: "note" | "task"; id: string; title: string } }) => void;
  /** Update an existing tool call chip in-place (start → done) */
  updateAgentToolCall: (sessionId: string, callId: string, patch: { label?: string; resultView?: { card?: string; title?: string; output?: string; error?: string; exitCode?: number; signal?: string; content?: unknown }; args?: Record<string, unknown>; running: boolean; ok: boolean; output?: string; error?: string; resultTokens?: number; cairnRef?: { type: "note" | "task"; id: string; title: string } }) => void;
  /** Set confirmation requirement state for a tool chip */
  setAgentToolConfirmRequired: (sessionId: string, callId: string, confirmRequired: boolean, approvalNonce?: string, approvalReason?: string) => void;
  /** Clear message history for a coding session */
  clearAgentMessages: (sessionId: string) => void;
  /** Update token usage for a session after a step completes */
  updateAgentUsage: (sessionId: string, promptTokens: number, completionTokens: number, reasoningTokens: number, breakdown?: TokenBreakdown, cacheReadTokens?: number, cacheCreationTokens?: number) => void;
  /** Append a token to a subagent's last streaming message */
  appendAgentSubagentToken: (sessionId: string, childSessionId: string, delta: string) => void;
  /** Append a reasoning/thought delta to a subagent's last streaming message */
  appendAgentSubagentThought: (sessionId: string, childSessionId: string, delta: string) => void;
  /** Add a tool call to a subagent's last streaming message */
  addAgentSubagentToolCall: (sessionId: string, childSessionId: string, toolCall: { callId: string; name: string; label: string; args?: Record<string, unknown>; running: boolean; ok: boolean; output?: string; cairnRef?: { type: "note" | "task"; id: string; title: string } }) => void;
  /** Update an existing tool call chip on a subagent message in-place */
  updateAgentSubagentToolCall: (sessionId: string, childSessionId: string, callId: string, patch: { label?: string; args?: Record<string, unknown>; running: boolean; ok: boolean; output?: string; error?: string; resultTokens?: number; cairnRef?: { type: "note" | "task"; id: string; title: string } }) => void;
  /** Update token usage on an inline subagent block */
  updateAgentSubagentUsage: (sessionId: string, childSessionId: string, promptTokens: number, completionTokens: number, reasoningTokens: number, breakdown?: TokenBreakdown, cacheReadTokens?: number, cacheCreationTokens?: number) => void;
  /** Attach an inline subagent block to the current assistant message (idempotent; re-marks a finished child as running) */
  ensureAgentSubagent: (sessionId: string, childSessionId: string) => void;
  /** Mark an inline subagent block as finished */
  endAgentSubagent: (sessionId: string, childSessionId: string, result?: string) => void;
  /** Set the mode for a coding session and optionally record the plan note ID */
  setAgentMode: (sessionId: string, mode: "plan" | "execute", planNoteId?: string) => void;
  /** Record the explicit auto-approval choice for the session lifetime. */
  setAgentAutoApprove: (sessionId: string, autoApprove: boolean) => void;
  /** ID of the session currently shown in the persistent Cairn Agent pinned tab */
  activeCodingSessionId: string | null;
  /** Project-scoped history of persisted coding sessions (from SQLite) */
  codingSessionHistory: CodingSessionSummary[];
  /** Per-session todo lists (todowrite tool) keyed by session id. */
  sessionTodos: Record<string, SessionTodo[]>;
  /** Per-session background-job snapshots (engine jobs bridge) keyed by session id. */
  sessionJobs: Record<string, JobSummary[]>;
  /** The coding session last shown in each project (persisted), so switching
   *  projects brings back that project's session. */
  activeCodingByProject: Record<string, string>;
  /** Set the persistent coding session (switches what the pinned tab shows).
   *  Also records it as its project's session in `activeCodingByProject`. */
  setActiveCodingSession: (sessionId: string | null, projectId?: string) => void;
  /** Replace a session's todo list (from coding-session todos events / load). */
  setSessionTodos: (sessionId: string, todos: SessionTodo[]) => void;
  /** Replace a session's background-job list (from jobs-bridge projections). */
  setSessionJobs: (sessionId: string, jobs: JobSummary[]) => void;
  /** Live turn state of each coding session (busy, retry back-off, compaction), kept by
   *  the app-level subscriber (`components/agent/coding-session-sync.ts`) so it survives
   *  the session's pane being unmounted. */
  codingLive: Record<string, CodingLiveState>;
  /** Merge a patch into a coding session's live state. */
  setCodingLive: (sessionId: string, patch: Partial<CodingLiveState>) => void;
  /** Fetch session history from SQLite for the given project */
  fetchCodingSessionHistory: (projectId: string) => Promise<void>;
  /** Fetch and merge session history for the projects visible in the sidebar. */
  fetchCodingSessionHistoryForProjects: (projectIds: string[]) => Promise<void>;
  /** Remove a session from history (also calls the IPC delete) */
  /** Resolves false (and deletes nothing) when the session has a live turn. */
  deleteCodingSessionFromHistory: (sessionId: string) => Promise<boolean>;
  /** Add or update a session in the local history list (optimistic) */
  upsertCodingSessionSummary: (summary: CodingSessionSummary) => void;
  /** Which tab the Agent view's workbench shows. */
  agentWorkbenchTab: AgentWorkbenchTab;
  setAgentWorkbenchTab: (tab: AgentWorkbenchTab) => void;
  /** The file the Diff tab should scroll to (`at` changes on every request, so the same file can be asked for twice). */
  agentDiffFocus: { path: string; at: number } | null;
  /** Show a file (editor tab) or its diff (Diff tab) in the Agent view's workbench. */
  showInAgentWorkbench: (target: { type: "file" | "diff"; path: string }) => void;
  /** Open a file, note, task or person as a workbench tab and select it; `preview` opens a preview tab. */
  openWorkbenchItem: (item: WorkbenchItem, opts?: { preview?: boolean }) => void;
  /** Make a preview tab a normal one. */
  keepWorkbenchTab: (key: string) => void;
  /** Close a workbench tab; its neighbour becomes active. */
  closeWorkbenchTab: (key: string) => void;
  setActiveWorkbenchKey: (key: string) => void;
  /** Open a file as a kept tab (shorthand for `openWorkbenchItem`). */
  openEditorFile: (path: string) => void;
  /** The Agent view's bottom shell is folded away (⌘J). Remembered. */
  agentShellCollapsed: boolean;
  toggleAgentShell: () => void;
  /** Focus mode: no tree or shell, the conversation in a readable column, the workbench on its right. Per window. */
  agentFocusMode: boolean;
  toggleAgentFocusMode: () => void;
  /** The Agent view's right sidebar (agent sessions or chat, one at a time) is hidden, leaving the workbench. Remembered. */
  agentSidebarHidden: boolean;
  setAgentSidebarHidden: (hidden: boolean) => void;
  /** Move to the next (1) or previous (-1) tab of the Agent view's session strip: the coding session, then external agents. */
  cycleAgentTab: (direction: 1 | -1) => void;
}

const SHELL_COLLAPSED_KEY = "agent-shell-collapsed";
const FOCUS_MODE_KEY = "cairn.agent.focusMode";
const SIDEBAR_HIDDEN_KEY = "agent-sidebar-hidden";
function readFocusMode(): boolean {
  try { return typeof sessionStorage !== "undefined" && sessionStorage.getItem(FOCUS_MODE_KEY) === "1"; } catch { return false; }
}

// ── Slice creator ─────────────────────────────────────────────────────────────

/** `map` without any project entry that points at `sessionId` (persisted when it changes). */
function forgetCodingSelection(map: Record<string, string>, sessionId: string): Record<string, string> {
  if (!Object.values(map).includes(sessionId)) return map;
  const next = Object.fromEntries(Object.entries(map).filter(([, id]) => id !== sessionId));
  storage.set(ACTIVE_CODING_BY_PROJECT_KEY, next);
  return next;
}

/**
 * After a failed delete: put back the project entries that pointed at `sessionId` and that nothing
 * has replaced since (persisted when it changes).
 */
function restoreCodingSelection(current: Record<string, string>, before: Record<string, string>, sessionId: string): Record<string, string> {
  const back = Object.entries(before).filter(([project, id]) => id === sessionId && !(project in current));
  if (back.length === 0) return current;
  const next = { ...current, ...Object.fromEntries(back) };
  storage.set(ACTIVE_CODING_BY_PROJECT_KEY, next);
  return next;
}

/** Coding sessions with a delete in flight (see deleteCodingSessionFromHistory). */
const deletingCodingSessions = new Set<string>();

/**
 * Append a streaming delta to the live message of the matching subagent,
 * creating the streaming message when the last one already settled.
 * `field` selects the token stream ("content") or the thinking stream ("reasoning").
 * Returns the input array unchanged when no subagent matches (keeps row identity stable).
 */
function appendSubagentDelta(
  subagents: AgentSubagentMessage[] | undefined,
  childSessionId: string,
  field: "content" | "reasoning",
  delta: string,
): AgentSubagentMessage[] | undefined {
  const subIdx = (subagents ?? []).findIndex((sa) => sa.childSessionId === childSessionId);
  if (subIdx === -1 || !subagents) return subagents;
  const sub = subagents[subIdx];
  const subMsgs = sub.messages;
  const lastSub = subMsgs[subMsgs.length - 1];
  let newSubMsgs: AgentMessage[];
  if (lastSub?.isStreaming) {
    newSubMsgs = field === "content"
      ? [...subMsgs.slice(0, -1), { ...lastSub, content: lastSub.content + delta }]
      : [...subMsgs.slice(0, -1), { ...lastSub, reasoning: (lastSub.reasoning ?? "") + delta }];
  } else {
    newSubMsgs = [...subMsgs, {
      id: `sub-stream-${id()}`,
      role: "assistant" as const,
      content: field === "content" ? delta : "",
      ...(field === "reasoning" ? { reasoning: delta } : {}),
      isStreaming: true,
      timestamp: new Date().toISOString(),
    }];
  }
  const next = [...subagents];
  next[subIdx] = { ...sub, messages: newSubMsgs };
  return next;
}

type WorkbenchFolderState = Pick<TerminalSessionsSlice,
  "workbenchTabs" | "activeWorkbenchKey" | "workbenchFolders" | "workbenchFollowFolder" | "workbenchPinnedFolder" | "workbenchActiveByFolder">;

/** The folder the workbench works in: the pinned one, else the shown session's. */
export function currentWorkbenchFolder(s: Pick<TerminalSessionsSlice, "workbenchFollowFolder" | "workbenchPinnedFolder">): string | null {
  return s.workbenchPinnedFolder ?? s.workbenchFollowFolder;
}

/** Which workbench tabs show in the current folder. */
function visibleIn(s: Pick<WorkbenchFolderState, "workbenchFolders" | "workbenchFollowFolder" | "workbenchPinnedFolder">) {
  const folder = currentWorkbenchFolder(s);
  return (tab: WorkbenchTab) => tabVisibleIn(tab, folder, s.workbenchFolders);
}

/** The workbench tabs shown in the current folder (the strip, the editors to mount). */
export function selectVisibleWorkbenchTabs(s: Pick<WorkbenchFolderState, "workbenchTabs" | "workbenchFolders" | "workbenchFollowFolder" | "workbenchPinnedFolder">): WorkbenchTab[] {
  return s.workbenchTabs.filter(visibleIn(s));
}

/** After the workbench's folder may have changed from `from`: the tab to select, and what to remember. */
function folderMove(s: WorkbenchFolderState, from: string | null): Partial<WorkbenchFolderState> {
  const to = currentWorkbenchFolder(s);
  if (to === from) return {};
  const next = switchFolder({ tabs: s.workbenchTabs, activeKey: s.activeWorkbenchKey }, from, to, s.workbenchFolders, s.workbenchActiveByFolder);
  return { activeWorkbenchKey: next.activeKey, workbenchActiveByFolder: next.remembered };
}

export const createTerminalSessionsSlice: StateCreator<CairnStore, [], [], TerminalSessionsSlice> = (
  set,
  get
) => ({
  terminalSessions: [],
  activeAgentTab: null,
  workbenchTabs: [],
  activeWorkbenchKey: null,
  workbenchFolders: [],
  workbenchFollowFolder: null,
  workbenchPinnedFolder: null,
  workbenchActiveByFolder: {},
  dirtyWorkbenchFiles: [],
  agentShellCollapsed: storage.get<boolean>(SHELL_COLLAPSED_KEY) ?? false,
  agentFocusMode: readFocusMode(),
  agentSidebarHidden: storage.get<boolean>(SIDEBAR_HIDDEN_KEY) ?? false,
  activeCodingSessionId: null,
  activeCodingByProject: storage.get<Record<string, string>>(ACTIVE_CODING_BY_PROJECT_KEY) ?? {},
  codingSessionHistory: [],
  sessionTodos: {},
  sessionJobs: {},
  codingLive: {},
  agentWorkbenchTab: "editor",
  agentDiffFocus: null,
  sessionLoad: { status: "idle" },

  addTerminalSession(session) {
    // Startup restore and an explicit resume can finish for the same session:
    // keep the mounted one and any turn state it has collected. Adding does not
    // select; callers choose what to show (openCodingSession, the spawn dialog).
    set((s) => (s.terminalSessions.some((entry) => entry.sessionId === session.sessionId)
      ? s
      : { terminalSessions: [...s.terminalSessions, session] }));
  },

  removeTerminalSession(sessionId) {
    forgetSessionPrompts(sessionId);
    set((s) => {
      const remaining = s.terminalSessions.filter((t) => t.sessionId !== sessionId);
      const nextActive = s.activeAgentTab === sessionId ? null : s.activeAgentTab;
      const { [sessionId]: _dropped, ...codingLive } = s.codingLive;
      return {
        terminalSessions: remaining, activeAgentTab: nextActive, codingLive,
        activeCodingSessionId: s.activeCodingSessionId === sessionId ? null : s.activeCodingSessionId,
        activeCodingByProject: forgetCodingSelection(s.activeCodingByProject, sessionId),
      };
    });
  },

  setActiveAgentTab(tab) {
    set({ activeAgentTab: tab });
  },

  openSession(sessionId, kind, presentation = "drawer") {
    if (kind === "chat") {
      get().setActiveChatThreadId(sessionId);
      get().setSessionPresentation(presentation);
    } else {
      // Coding sessions and external agents are Agent-view tabs.
      get().setActiveAgentTab(kind === "terminal" ? sessionId : null);
    }
  },

  setSessionLoad(state) {
    set({ sessionLoad: state });
  },

  markSessionExited(sessionId, exitCode) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) =>
        t.sessionId === sessionId ? { ...t, status: "exited", exitCode } : t
      ),
    }));
  },

  addAgentMessage(sessionId, msg) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) =>
        t.sessionId === sessionId
          ? { ...t, messages: [...(t.messages ?? []), msg] }
          : t
      ),
    }));
  },

  appendAgentToken(sessionId, delta) {
    // Coalesce rapid token deltas so we don't fire a Zustand set() (and
    // therefore a Virtuoso list re-diff) once per SSE chunk. The main-
    // process already batches deltas at ~20 events/sec (createDeltaBatcher
    // in electron/ipc/session-runtime-handlers.ts), but on a long transcript even 20
    // renders/sec of the whole message array is expensive. Buffer per
    // session across microtasks and flush at the end of the current tick
    // — user-perceived latency stays under one frame, but multiple deltas
    // in the same tick collapse to a single set().
    agentTokenBuffer.push(sessionId, delta, (batched) => {
      set((s) => ({
        terminalSessions: s.terminalSessions.map((t) => {
          if (t.sessionId !== sessionId) return t;
          const msgs = t.messages ?? [];
          const last = msgs[msgs.length - 1];
          if (last?.isStreaming) {
            return {
              ...t,
              messages: [
                ...msgs.slice(0, -1),
                { ...last, content: last.content + batched },
              ],
            };
          }
          // No streaming message yet — create one. Use id() (nanoid) not
          // stream-${Date.now()} to avoid same-ms collisions between the
          // token appender and appendAgentThought / ensureAgentStreamingMessage.
          return {
            ...t,
            messages: [
              ...msgs,
              {
                id: `stream-${id()}`,
                role: "assistant" as const,
                content: batched,
                isStreaming: true,
                timestamp: new Date().toISOString(),
              },
            ],
          };
        }),
      }));
    });
  },

  appendAgentThought(sessionId, delta) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        const msgs = t.messages ?? [];
        const last = msgs[msgs.length - 1];
        if (last?.isStreaming) {
          return {
            ...t,
            messages: [
              ...msgs.slice(0, -1),
              { ...last, reasoning: (last.reasoning ?? "") + delta },
            ],
          };
        }
        return {
          ...t,
          messages: [
            ...msgs,
            {
              id: `stream-${id()}`,
              role: "assistant" as const,
              content: "",
              reasoning: delta,
              isStreaming: true,
              timestamp: new Date().toISOString(),
            },
          ],
        };
      }),
    }));
  },

  finaliseAgentMessage(sessionId) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        const msgs = t.messages ?? [];
        const last = msgs[msgs.length - 1];
        if (!last?.isStreaming) return t;
        // Drop empty tool-free messages entirely rather than leaving blank bubbles.
        // This happens when a loop step does only tool calls with no surrounding text.
        // Preserve messages that have reasoning text (reasoning-only turns).
        if (!last.content && !last.reasoning && !(last.toolCalls?.length) && !(last.subagents?.length)) {
          return { ...t, messages: msgs.slice(0, -1) };
        }
        // Force any still-running tool chips to done so they never stay as spinners
        // after the step boundary (onStep / onDone fires before onTool end in some cases).
        const finalisedToolCalls = last.toolCalls?.map((tc) =>
          tc.running ? { ...tc, running: false } : tc
        );
        return {
          ...t,
          messages: [
            ...msgs.slice(0, -1),
            { ...last, isStreaming: false, toolCalls: finalisedToolCalls },
          ],
        };
      }),
    }));
  },

  ensureAgentStreamingMessage(sessionId) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        const msgs = t.messages ?? [];
        const last = msgs[msgs.length - 1];
        if (last?.isStreaming) return t; // already have one
        return {
          ...t,
          messages: [
            ...msgs,
            {
              id: `stream-${id()}`,
              role: "assistant" as const,
              content: "",
              isStreaming: true,
              timestamp: new Date().toISOString(),
            },
          ],
        };
      }),
    }));
  },

  addAgentToolCall(sessionId, toolCall: { callId: string; name: string; label: string; viewTitle?: string; resultView?: { card?: string; title?: string; output?: string; exitCode?: number; signal?: string; content?: unknown }; args?: Record<string, unknown>; running: boolean; ok: boolean; output?: string; cairnRef?: { type: "note" | "task"; id: string; title: string } }) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        const msgs = t.messages ?? [];
        const last = msgs[msgs.length - 1];
        if (last?.isStreaming) {
          // If a chip with this callId already exists (created by onToolPending),
          // update it in-place rather than appending a duplicate.
          const existing = (last.toolCalls ?? []).findIndex((tc) => tc.callId === toolCall.callId);
          if (existing !== -1) {
            const updated = [...last.toolCalls!];
            updated[existing] = { ...updated[existing], ...toolCall };
            return { ...t, messages: [...msgs.slice(0, -1), { ...last, toolCalls: updated }] };
          }
          // Happy path: new chip
          return {
            ...t,
            messages: [
              ...msgs.slice(0, -1),
              { ...last, toolCalls: [...(last.toolCalls ?? []), toolCall] },
            ],
          };
        }
        // Race condition fallback: create streaming message and attach chip atomically.
        const newMsg = {
          id: `stream-${id()}`,
          role: "assistant" as const,
          content: "",
          isStreaming: true,
          timestamp: new Date().toISOString(),
          toolCalls: [toolCall],
        };
        return { ...t, messages: [...msgs, newMsg] };
      }),
    }));
  },

  updateAgentToolCall(sessionId, callId, patch) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            if (!msg.toolCalls) return msg;
            const idx = msg.toolCalls.findIndex((tc) => tc.callId === callId);
            if (idx === -1) return msg;
            const updated = [...msg.toolCalls];
            updated[idx] = { ...updated[idx], ...patch, confirmRequired: false };
            return { ...msg, toolCalls: updated };
          }),
        };
      }),
    }));
  },

  setAgentToolConfirmRequired(sessionId, callId, confirmRequired, approvalNonce, approvalReason) {
    // Approval-card patch: attach both the confirm flag and (when supplied)
    // the main-side per-ask nonce so session:respond-tool can verify the
    // click's provenance. On clear (confirmRequired=false), drop the nonce
    // too — it's a one-shot secret.
    // Reason: an explicit arg wins; otherwise keep the stored one only when the
    // same nonce is being restored (a different ask must not inherit it).
    const buildPatch = (prev: { approvalNonce?: string; approvalReason?: string }) =>
      confirmRequired
        ? {
            confirmRequired: true,
            ...(approvalNonce ? { approvalNonce } : {}),
            approvalReason: approvalReason ?? (approvalNonce && prev.approvalNonce === approvalNonce ? prev.approvalReason : undefined),
          }
        : { confirmRequired: false, approvalNonce: undefined, approvalReason: undefined };
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            // Top-level chips…
            if (msg.toolCalls) {
              const idx = msg.toolCalls.findIndex((tc) => tc.callId === callId);
              if (idx !== -1) {
                const updated = [...msg.toolCalls];
                updated[idx] = { ...updated[idx], ...buildPatch(updated[idx]) };
                return { ...msg, toolCalls: updated };
              }
            }
            // …and chips nested inside subagent blocks (audit G12): a confirm
            // whose callId lives in a child transcript must still surface and
            // retire its card.
            if (!msg.subagents?.length) return msg;
            let changed = false;
            const newSubagents = msg.subagents.map((sa) => ({
              ...sa,
              messages: sa.messages.map((m) => {
                if (!m.toolCalls) return m;
                const idx = m.toolCalls.findIndex((tc) => tc.callId === callId);
                if (idx === -1) return m;
                changed = true;
                const updated = [...m.toolCalls];
                updated[idx] = { ...updated[idx], ...buildPatch(updated[idx]) };
                return { ...m, toolCalls: updated };
              }),
            }));
            return changed ? { ...msg, subagents: newSubagents } : msg;
          }),
        };
      }),
    }));
  },

  clearAgentMessages(sessionId) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) =>
        t.sessionId === sessionId ? { ...t, messages: [], lastUsage: undefined } : t
      ),
    }));
  },

  setSessionTodos(sessionId, todos) {
    set((s) => ({
      sessionTodos: { ...s.sessionTodos, [sessionId]: todos },
    }));
  },

  setCodingLive(sessionId, patch) {
    set((s) => {
      const prev = s.codingLive[sessionId] ?? IDLE_CODING_LIVE;
      const next = { ...prev, ...patch };
      if (next.running === prev.running && next.retry === prev.retry && next.compacting === prev.compacting && s.codingLive[sessionId]) return s;
      return { codingLive: { ...s.codingLive, [sessionId]: next } };
    });
  },

  setSessionJobs(sessionId, jobs) {
    set((s) => ({
      sessionJobs: { ...s.sessionJobs, [sessionId]: jobs },
    }));
  },

  updateAgentUsage(sessionId, promptTokens, completionTokens, reasoningTokens, breakdown, cacheReadTokens, cacheCreationTokens) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) =>
        t.sessionId === sessionId
          ? { ...t, lastUsage: { promptTokens, completionTokens, reasoningTokens, breakdown, cacheReadTokens, cacheCreationTokens } }
          : t
      ),
    }));
  },

  // ── Subagent helpers ──────────────────────────────────────────────────────

  appendAgentSubagentToken(sessionId, childSessionId, delta) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            const newSubagents = appendSubagentDelta(msg.subagents, childSessionId, "content", delta);
            return newSubagents === msg.subagents ? msg : { ...msg, subagents: newSubagents };
          }),
        };
      }),
    }));
  },

  appendAgentSubagentThought(sessionId, childSessionId, delta) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            const newSubagents = appendSubagentDelta(msg.subagents, childSessionId, "reasoning", delta);
            return newSubagents === msg.subagents ? msg : { ...msg, subagents: newSubagents };
          }),
        };
      }),
    }));
  },

  addAgentSubagentToolCall(sessionId, childSessionId, toolCall) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            const subIdx = (msg.subagents ?? []).findIndex((sa) => sa.childSessionId === childSessionId);
            if (subIdx === -1) return msg;
            const sub = msg.subagents![subIdx];
            const subMsgs = sub.messages;
            const last = subMsgs[subMsgs.length - 1];
            const newSubagents = [...msg.subagents!];
            if (last?.isStreaming) {
              // Same dedupe as the parent's addAgentToolCall: onToolPending (streaming),
              // onToolStart (execution) and bash onUpdate label updates all fire with
              // the SAME callId. Update the existing chip in place — appending
              // duplicates leaves extra chips permanently "running", because
              // updateAgentSubagentToolCall only resolves the first match.
              const existing = (last.toolCalls ?? []).findIndex((tc) => tc.callId === toolCall.callId);
              if (existing !== -1) {
                const updated = [...(last.toolCalls ?? [])];
                updated[existing] = { ...updated[existing], ...toolCall };
                newSubagents[subIdx] = {
                  ...sub,
                  messages: [...subMsgs.slice(0, -1), { ...last, toolCalls: updated }],
                };
              } else {
                newSubagents[subIdx] = {
                  ...sub,
                  messages: [
                    ...subMsgs.slice(0, -1),
                    { ...last, toolCalls: [...(last.toolCalls ?? []), toolCall] },
                  ],
                };
              }
            } else {
              // Same race as parent: create streaming message and attach chip atomically
              const newMsg = {
                id: `stream-${id()}`,
                role: "assistant" as const,
                content: "",
                isStreaming: true,
                timestamp: new Date().toISOString(),
                toolCalls: [toolCall],
              };
              newSubagents[subIdx] = { ...sub, messages: [...subMsgs, newMsg] };
            }
            return { ...msg, subagents: newSubagents };
          }),
        };
      }),
    }));
  },

  updateAgentSubagentToolCall(sessionId, childSessionId, callId, patch) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            const subIdx = (msg.subagents ?? []).findIndex((sa) => sa.childSessionId === childSessionId);
            if (subIdx === -1) return msg;
            const sub = msg.subagents![subIdx];
            const newSubagents = [...msg.subagents!];
            newSubagents[subIdx] = {
              ...sub,
              messages: sub.messages.map((m) => {
                if (!m.toolCalls) return m;
                const idx = m.toolCalls.findIndex((tc) => tc.callId === callId);
                if (idx === -1) return m;
                const updated = [...m.toolCalls];
                // Hard-reset confirmRequired like the top-level updateAgentToolCall:
                // a tool-end patch retires any open approval card on this chip.
                updated[idx] = { ...updated[idx], ...patch, confirmRequired: false };
                return { ...m, toolCalls: updated };
              }),
            };
            return { ...msg, subagents: newSubagents };
          }),
        };
      }),
    }));
  },

  updateAgentSubagentUsage(sessionId, childSessionId, promptTokens, completionTokens, reasoningTokens, breakdown, cacheReadTokens, cacheCreationTokens) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            const subIdx = (msg.subagents ?? []).findIndex((sa) => sa.childSessionId === childSessionId);
            if (subIdx === -1) return msg;
            const newSubagents = [...msg.subagents!];
            newSubagents[subIdx] = { ...newSubagents[subIdx], lastUsage: { promptTokens, completionTokens, reasoningTokens, breakdown, cacheReadTokens, cacheCreationTokens } };
            return { ...msg, subagents: newSubagents };
          }),
        };
      }),
    }));
  },

  ensureAgentSubagent(sessionId, childSessionId) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        const msgs = t.messages ?? [];
        const ownerIdx = msgs.findIndex((msg) => (msg.subagents ?? []).some((sa) => sa.childSessionId === childSessionId));
        if (ownerIdx !== -1) {
          const owner = msgs[ownerIdx];
          if (owner.subagents!.every((sa) => sa.childSessionId !== childSessionId || sa.running)) return t;
          const next = [...msgs];
          next[ownerIdx] = { ...owner, subagents: owner.subagents!.map((sa) => sa.childSessionId === childSessionId ? { ...sa, running: true, result: undefined } : sa) };
          return { ...t, messages: next };
        }
        // Every other subagent helper resolves the child by findIndex and is a
        // no-op until this entry exists — attach it to the parent's streaming
        // assistant message (creating one if the parent hasn't streamed yet).
        const block = { childSessionId, messages: [], running: true };
        const last = msgs[msgs.length - 1];
        if (last?.isStreaming) {
          return { ...t, messages: [...msgs.slice(0, -1), { ...last, subagents: [...(last.subagents ?? []), block] }] };
        }
        return {
          ...t,
          messages: [...msgs, {
            id: `stream-${id()}`,
            role: "assistant" as const,
            content: "",
            isStreaming: true,
            timestamp: new Date().toISOString(),
            subagents: [block],
          }],
        };
      }),
    }));
  },

  endAgentSubagent(sessionId, childSessionId, result) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) => {
        if (t.sessionId !== sessionId) return t;
        return {
          ...t,
          messages: (t.messages ?? []).map((msg) => {
            if (!(msg.subagents ?? []).some((sa) => sa.childSessionId === childSessionId)) return msg;
            return {
              ...msg,
              subagents: msg.subagents!.map((sa) => {
                if (sa.childSessionId !== childSessionId) return sa;
                const last = sa.messages[sa.messages.length - 1];
                const messages = last?.isStreaming ? [...sa.messages.slice(0, -1), { ...last, isStreaming: false, toolCalls: last.toolCalls?.map((tc) => tc.running ? { ...tc, running: false } : tc) }] : sa.messages;
                return { ...sa, messages, running: false, result: result || sa.result };
              }),
            };
          }),
        };
      }),
    }));
  },

  setAgentMode(sessionId, mode, planNoteId) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) =>
        t.sessionId === sessionId
          ? { ...t, mode, ...(planNoteId !== undefined ? { planNoteId } : {}) }
          : t
      ),
    }));
  },

  setAgentAutoApprove(sessionId, autoApprove) {
    set((s) => ({
      terminalSessions: s.terminalSessions.map((t) =>
        t.sessionId === sessionId ? { ...t, autoApprove } : t
      ),
    }));
  },

  setActiveCodingSession(sessionId, projectId) {
    const s = get();
    const owner = sessionId
      ? projectId
        ?? s.terminalSessions.find((t) => t.sessionId === sessionId)?.projectId
        ?? s.codingSessionHistory.find((h) => h.id === sessionId)?.projectId
      : undefined;
    if (owner && sessionId && s.activeCodingByProject[owner] !== sessionId) {
      const activeCodingByProject = { ...s.activeCodingByProject, [owner]: sessionId };
      storage.set(ACTIVE_CODING_BY_PROJECT_KEY, activeCodingByProject);
      set({ activeCodingSessionId: sessionId, activeCodingByProject });
      return;
    }
    set({ activeCodingSessionId: sessionId });
  },

  async fetchCodingSessionHistory(projectId) {
    if (typeof window === "undefined" || !hasElectron()) return;
    try {
      const history = await sessionClient.listSessions(projectId) as CodingSessionSummary[];
      set({ codingSessionHistory: history });
    } catch (err) {
      console.error("[coding-sessions] fetchCodingSessionHistory error", err);
      const message = err instanceof Error ? err.message : String(err);
      window.dispatchEvent(new CustomEvent("cairn:ipc-error", { detail: { message: `Failed to load coding sessions: ${message}` } }));
    }
  },

  async fetchCodingSessionHistoryForProjects(projectIds) {
    if (typeof window === "undefined" || !hasElectron()) return;
    try {
      const histories = await Promise.all(
        projectIds.map(async (projectId) => sessionClient.listSessions(projectId) as Promise<CodingSessionSummary[]>),
      );
      const merged = histories.flat().sort((a, b) =>
        new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
      );
      set({ codingSessionHistory: merged });
    } catch (err) {
      console.error("[coding-sessions] project history fetch error", err);
      const message = err instanceof Error ? err.message : String(err);
      window.dispatchEvent(new CustomEvent("cairn:ipc-error", { detail: { message: `Failed to load coding sessions: ${message}` } }));
    }
  },

  async deleteCodingSessionFromHistory(sessionId) {
    if (typeof window === "undefined" || !hasElectron()) return false;
    // One delete per session at a time: an overlapping one could put back an entry the other removed.
    if (deletingCodingSessions.has(sessionId)) return false;
    deletingCodingSessions.add(sessionId);
    try {
      // Authoritative running check (UI running-ids poll can be 2s stale).
      try {
        const state = await sessionClient.isRunning(sessionId);
        if (state?.running) {
          window.dispatchEvent(new CustomEvent("cairn:ipc-error", { detail: { message: "Stop the running session before deleting it." } }));
          return false;
        }
      } catch (err) {
        // Fail closed: an unknown running state must not authorize deletion.
        console.error("[coding-sessions] running check failed", err);
        window.dispatchEvent(new CustomEvent("cairn:ipc-error", { detail: { message: "Couldn't confirm the session has stopped — not deleting." } }));
        return false;
      }
      // Optimistic removal, put back if the delete fails so it can be tried again.
      const before = get();
      const removed = before.codingSessionHistory.find((h) => h.id === sessionId);
      const wasActive = before.activeCodingSessionId === sessionId;
      const selectionBefore = before.activeCodingByProject;
      set((s) => ({
        codingSessionHistory: s.codingSessionHistory.filter((h) => h.id !== sessionId),
        activeCodingSessionId: s.activeCodingSessionId === sessionId ? null : s.activeCodingSessionId,
        activeCodingByProject: forgetCodingSelection(s.activeCodingByProject, sessionId),
      }));
      try {
        const kept = (await sessionClient.deleteSession(sessionId))?.keptWorktree;
        if (kept) {
          window.dispatchEvent(new CustomEvent("cairn:ipc-error", { detail: { message: `Session deleted, but its worktree couldn't be removed. Its work is still in ${kept.path} (branch ${kept.branch}).` } }));
        }
      } catch (err) {
        console.error("[coding-sessions] deleteCodingSessionFromHistory error", err);
        set((s) => ({
          codingSessionHistory: removed && !s.codingSessionHistory.some((h) => h.id === sessionId)
            ? [...s.codingSessionHistory, removed].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())
            : s.codingSessionHistory,
          activeCodingSessionId: wasActive && s.activeCodingSessionId === null ? sessionId : s.activeCodingSessionId,
          // Each project's session as it was, unless another selection was made meanwhile.
          activeCodingByProject: restoreCodingSelection(s.activeCodingByProject, selectionBefore, sessionId),
        }));
        window.dispatchEvent(new CustomEvent("cairn:ipc-error", { detail: { message: "Couldn't delete the session. It's still in the list, so you can try again." } }));
        return false;
      }
      return true;
    } finally {
      deletingCodingSessions.delete(sessionId);
    }
  },

  upsertCodingSessionSummary(summary) {
    set((s) => {
      const exists = s.codingSessionHistory.some((h) => h.id === summary.id);
      if (exists) {
        return {
          codingSessionHistory: s.codingSessionHistory.map((h) => h.id === summary.id ? summary : h),
        };
      }
      return {
        codingSessionHistory: [summary, ...s.codingSessionHistory],
      };
    });
  },

  setAgentWorkbenchTab(tab) {
    set({ agentWorkbenchTab: tab });
  },

  showInAgentWorkbench(target) {
    if (target.type === "file") {
      // A link in the agent pane opens a preview tab: the next one replaces it.
      get().openWorkbenchItem({ kind: "file", path: target.path }, { preview: true });
      set({ agentWorkbenchTab: "editor" });
    } else {
      set({ agentWorkbenchTab: "diff", agentDiffFocus: { path: target.path, at: Date.now() } });
    }
  },

  setDirtyWorkbenchFiles(paths) {
    set({ dirtyWorkbenchFiles: paths });
  },

  setWorkbenchFolders(folders, follow) {
    const s = get();
    const same = s.workbenchFollowFolder === follow && s.workbenchFolders.length === folders.length
      && s.workbenchFolders.every((f, i) => f === folders[i]);
    if (same) return;
    const from = currentWorkbenchFolder(s);
    // A pinned folder that went away (its worktree was removed) lets go.
    const pinned = s.workbenchPinnedFolder && folders.includes(s.workbenchPinnedFolder) && s.workbenchPinnedFolder !== follow
      ? s.workbenchPinnedFolder : null;
    set({ workbenchFolders: folders, workbenchFollowFolder: follow, workbenchPinnedFolder: pinned });
    set(folderMove(get(), from));
  },

  setWorkbenchPinnedFolder(folder) {
    const s = get();
    const from = currentWorkbenchFolder(s);
    const pinned = folder && folder !== s.workbenchFollowFolder && s.workbenchFolders.includes(folder) ? folder : null;
    if (pinned === s.workbenchPinnedFolder) return;
    set({ workbenchPinnedFolder: pinned });
    set(folderMove(get(), from));
  },

  openWorkbenchItem(item, opts) {
    // A file in another of the workbench's folders takes the workbench there first.
    if (item.kind === "file") {
      const s = get();
      const own = folderOfPath(item.path, s.workbenchFolders);
      if (own && own !== currentWorkbenchFolder(s)) get().setWorkbenchPinnedFolder(own);
    }
    set((s) => {
      const visible = visibleIn(s);
      const next = openTab({ tabs: s.workbenchTabs, activeKey: s.activeWorkbenchKey }, item, { ...opts, visible });
      return { workbenchTabs: next.tabs, activeWorkbenchKey: next.activeKey };
    });
  },

  keepWorkbenchTab(key) {
    set((s) => ({ workbenchTabs: keepTab({ tabs: s.workbenchTabs, activeKey: s.activeWorkbenchKey }, key).tabs }));
  },

  closeWorkbenchTab(key) {
    set((s) => {
      const next = closeTab({ tabs: s.workbenchTabs, activeKey: s.activeWorkbenchKey }, key, visibleIn(s));
      return { workbenchTabs: next.tabs, activeWorkbenchKey: next.activeKey };
    });
  },

  setActiveWorkbenchKey(key) {
    const s = get();
    const tab = s.workbenchTabs.find((t) => t.key === key);
    if (tab && visibleIn(s)(tab)) set({ activeWorkbenchKey: key });
  },

  openEditorFile(path) {
    get().openWorkbenchItem({ kind: "file", path });
  },

  toggleAgentShell() {
    const next = !get().agentShellCollapsed;
    storage.set(SHELL_COLLAPSED_KEY, next);
    set({ agentShellCollapsed: next });
  },

  toggleAgentFocusMode() {
    const next = !get().agentFocusMode;
    try { sessionStorage.setItem(FOCUS_MODE_KEY, next ? "1" : "0"); } catch { /* per-window convenience only */ }
    set({ agentFocusMode: next });
  },

  setAgentSidebarHidden(hidden) {
    if (get().agentSidebarHidden === hidden) return;
    storage.set(SIDEBAR_HIDDEN_KEY, hidden);
    // Hiding leaves the workbench: no chat over it, and no focus mode (that layout is the conversation).
    if (hidden) {
      if (get().agentFocusMode) get().toggleAgentFocusMode();
      if (get().chatOpen && get().sessionPresentation !== "center") get().toggleChat();
    }
    set({ agentSidebarHidden: hidden });
  },

  cycleAgentTab(direction) {
    const tabs: (string | null)[] = [null, ...get().terminalSessions.filter((t) => t.sessionType === "pty").map((t) => t.sessionId)];
    if (tabs.length < 2) return;
    const index = Math.max(0, tabs.indexOf(get().activeAgentTab));
    get().setActiveAgentTab(tabs[(index + direction + tabs.length) % tabs.length]);
  },
});
