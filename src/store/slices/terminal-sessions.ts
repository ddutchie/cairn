/**
 * Terminal Sessions slice.
 *
 * Tracks ephemeral agent terminal sessions within the Agent view.
 * Sessions are never persisted to SQLite — they live for the app lifetime.
 * TerminalManager (renderer singleton) holds the actual xterm.js instances,
 * keyed by sessionId.
 *
 * The transcript actions (messages, streaming tokens, tool-call chips, inline
 * subagent blocks, token usage) live in `./terminal-sessions/transcript.ts` and
 * are spread into this slice. What remains here is the session lifecycle, the
 * Agent-view tab state, the workbench tabs/folders and the coding-session history.
 */

import type { RetryNotice } from "../../../shared/agent/retry";
import { StateCreator } from "zustand";
import type { CairnStore } from "../index";
import { forgetSessionPrompts } from "./session-prompt-guard";
import { sessionClient } from "@/lib/ipc/session";
import { hasElectron } from "@/lib/ipc/client";
import { storage } from "@/lib/storage";
import { closeTab, folderOfPath, keepTab, openTab, switchFolder, tabVisibleIn, type WorkbenchItem, type WorkbenchTab } from "@/lib/workbench-tabs";
import { createTranscriptActions, type TranscriptActions } from "./terminal-sessions/transcript";

/** localStorage key for the coding session last shown in each project. */
export const ACTIVE_CODING_BY_PROJECT_KEY = "active-coding-by-project";


import type {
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
  /** The model request is waiting to be sent again. */
  retry: RetryNotice | null;
  compacting: boolean;
}

const IDLE_CODING_LIVE: CodingLiveState = { running: false, retry: null, compacting: false };

export interface TerminalSessionsSlice extends TranscriptActions {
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
  /** Move to the next (1) or previous (-1) tab of the Agent view's session strip: the coding session, then external agents. */
  cycleAgentTab: (direction: 1 | -1) => void;
}

const SHELL_COLLAPSED_KEY = "agent-shell-collapsed";
const FOCUS_MODE_KEY = "cairn.agent.focusMode";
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
  activeCodingSessionId: null,
  activeCodingByProject: storage.get<Record<string, string>>(ACTIVE_CODING_BY_PROJECT_KEY) ?? {},
  codingSessionHistory: [],
  sessionTodos: {},
  sessionJobs: {},
  codingLive: {},
  agentWorkbenchTab: "editor",
  agentDiffFocus: null,
  sessionLoad: { status: "idle" },

  ...createTranscriptActions(set),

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




  setActiveCodingSession(sessionId, projectId) {
    const s = get();
    // A preview from another Agent session's transcript doesn't belong beside this one.
    const preview = s.activeContextPanel;
    if (preview && (preview.type === "file" || preview.type === "diff") && preview.origin && preview.origin.sessionId !== sessionId) {
      set({ activeContextPanel: null });
    }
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
    get().jumpToAgentView();
    if (target.type === "file") {
      // A link in the agent pane opens a preview tab: the next one replaces it.
      get().openWorkbenchItem({ kind: "file", path: target.path }, { preview: true });
      set({ agentWorkbenchTab: "editor" });
    } else {
      // An absolute path in another of the workbench's folders takes the workbench there first.
      const s = get();
      const own = folderOfPath(target.path, s.workbenchFolders);
      if (own && own !== currentWorkbenchFolder(s)) get().setWorkbenchPinnedFolder(own);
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

  cycleAgentTab(direction) {
    const tabs: (string | null)[] = [null, ...get().terminalSessions.filter((t) => t.sessionType === "pty").map((t) => t.sessionId)];
    if (tabs.length < 2) return;
    const index = Math.max(0, tabs.indexOf(get().activeAgentTab));
    get().setActiveAgentTab(tabs[(index + direction + tabs.length) % tabs.length]);
  },
});
