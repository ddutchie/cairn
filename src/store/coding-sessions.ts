/**
 * Opening coding sessions: the one path every caller goes through.
 *
 * Before this, each caller (session browser, card badge, notification centre,
 * fork, startup restore) selected a coding session its own way, and several
 * selected one without loading it, switching to its project or showing it.
 * `openCodingSession` does all of that in order, and `restoreCodingForProject`
 * brings back the session a project last showed when you switch to it.
 *
 * Store-level (not a hook) so the request token is shared by every caller:
 * only the latest open may finish by selecting its session.
 */

import { useCairnStore } from "@/store";
import { hasElectron } from "@/lib/ipc/client";
import { sessionClient } from "@/lib/ipc/session";
import { normalizeAgentSessionPayload } from "@/lib/conversation/session";
import type { CodingSessionSummary, TerminalSession } from "@/types";

type Store = ReturnType<typeof useCairnStore.getState>;
const store = (): Store => useCairnStore.getState();

/** The latest open request; an older one never selects its session. */
let openToken = 0;
/** The open in flight, so a project restore it triggers does not pick another session. */
let pendingOpen: { projectId: string; sessionId: string } | null = null;
/** The latest restore per project switch. */
let restoreToken = 0;

/** The persisted row's role, which the summary type leaves out. */
function roleOf(summary: CodingSessionSummary): "default" | "automation-dev" | undefined {
  return (summary as CodingSessionSummary & { role?: "default" | "automation-dev" }).role;
}

/** Summaries of one project's coding sessions, newest first, without touching the store's list. */
async function listProjectSessions(projectId: string): Promise<CodingSessionSummary[]> {
  if (!hasElectron()) return [];
  try {
    return await sessionClient.listSessions(projectId) as CodingSessionSummary[];
  } catch (err) {
    console.warn("[coding-sessions] listSessions failed", err);
    return [];
  }
}

/** Find a session's summary: the store's list first, then its project's (or every project's) list. */
async function findSummary(sessionId: string, projectId?: string): Promise<CodingSessionSummary | undefined> {
  const s = store();
  const known = s.codingSessionHistory.find((h) => h.id === sessionId);
  if (known) return known;
  const projectIds = projectId ? [projectId] : s.projects.filter((p) => p.codeDirectory).map((p) => p.id);
  for (const id of projectIds) {
    const found = (await listProjectSessions(id)).find((h) => h.id === sessionId);
    if (found) return found;
  }
  return undefined;
}

/**
 * Put a persisted coding session into `terminalSessions` with its transcript,
 * todos and usage, and restore its model context in the main process. Does not
 * select it. A session already loaded keeps its live state.
 */
export async function loadCodingSession(summary: CodingSessionSummary): Promise<void> {
  if (store().terminalSessions.some((t) => t.sessionId === summary.id)) {
    void sessionClient.restoreContext(summary.id).catch(() => {});
    return;
  }
  let messages: TerminalSession["messages"] = [];
  let lastUsage: TerminalSession["lastUsage"] = undefined;
  try {
    const payload = normalizeAgentSessionPayload(await sessionClient.getSessionMessages(summary.id));
    messages = payload.messages;
    lastUsage = payload.usage as TerminalSession["lastUsage"];
    if (payload.todos && payload.todos.length > 0) {
      store().setSessionTodos(summary.id, payload.todos.map((t) => ({ content: t.title, status: t.status, priority: "medium" as const })));
    }
  } catch { /* an unreadable log opens as an empty session */ }
  void sessionClient.restoreContext(summary.id).catch(() => {});
  store().addTerminalSession({
    sessionId: summary.id, taskId: summary.taskId ?? summary.id,
    taskTitle: summary.taskTitle, agentId: "cairn-agent", agentName: "Cairn Agent",
    projectId: summary.projectId, cwd: summary.cwd, status: summary.status,
    exitCode: null, spawnedAt: summary.spawnedAt, sessionType: "coding",
    messages, mode: summary.mode, planNoteId: summary.planNoteId ?? undefined,
    planContent: summary.planContent ?? undefined,
    lastUsage,
    ...(roleOf(summary) ? { role: roleOf(summary) } : {}),
  });
}

export interface OpenCodingSessionOptions {
  /** The session's project, when the caller knows it. */
  projectId?: string;
  /** The session's summary, when the caller has it (saves a lookup). */
  summary?: CodingSessionSummary;
}

/**
 * Show a coding session: switch to its workspace and project, load it if
 * needed, select it as its project's session and show it in the Agent view
 * (coding sessions live there, not in the chat drawer). Resolves false when
 * the session cannot be found or a later open replaced this one.
 */
export async function openCodingSession(sessionId: string, opts: OpenCodingSessionOptions = {}): Promise<boolean> {
  const request = ++openToken;
  // Where the user came from, for the agent pane's "Back to …" link (read before a project switch resets it).
  const returnView = store().lastContentView;
  const loaded = store().terminalSessions.find((t) => t.sessionId === sessionId && t.sessionType === "coding");
  let summary = opts.summary;
  let projectId = opts.projectId ?? summary?.projectId ?? loaded?.projectId;
  store().setSessionLoad({ status: "loading", sessionId });

  if (!loaded && !summary) summary = await findSummary(sessionId, projectId);
  if (request !== openToken) return false;
  projectId ??= summary?.projectId;
  if (!loaded && !summary) {
    store().setSessionLoad({ status: "error", sessionId, message: "This coding session could not be found." });
    return false;
  }

  // Switch workspace, then project. Both reset the view, so they come first;
  // the restore that a project switch starts must keep this session.
  if (projectId) {
    const project = store().projects.find((p) => p.id === projectId);
    pendingOpen = { projectId, sessionId };
    if (project && project.workspaceId !== store().activeWorkspaceId) store().setActiveWorkspace(project.workspaceId);
    if (store().activeProjectId !== projectId) store().setActiveProject(projectId);
  }
  showCodingSession(sessionId, projectId, returnView);

  try {
    if (!loaded && summary) await loadCodingSession(summary);
  } catch (error) {
    if (request === openToken) {
      store().setSessionLoad({ status: "error", sessionId, message: error instanceof Error ? error.message : String(error) });
    }
    return false;
  } finally {
    if (pendingOpen?.sessionId === sessionId) pendingOpen = null;
  }
  if (request !== openToken) return false;

  // Re-assert after loading: an older request may have selected meanwhile.
  showCodingSession(sessionId, projectId);
  store().setSessionLoad({ status: "ready", sessionId });
  return true;
}

/** Select a coding session as its project's session and show it in the Agent view. */
function showCodingSession(sessionId: string, projectId: string | undefined, returnView?: ReturnType<typeof store>["lastContentView"]): void {
  const s = store();
  s.setActiveCodingSession(sessionId, projectId);
  // The Agent view shows its coding tab (not an external agent's terminal).
  s.setActiveAgentTab(null);
  if (s.activeView !== "agent") s.jumpToAgentView(returnView);
  // The Agent view's sidebar shows one side at a time: bring the agent side forward.
  showAgentSide();
}

/** Show the Agent view's sidebar on its agent side: unhide it, and close a chat drawn over it. */
export function showAgentSide(): void {
  const s = store();
  if (s.agentSidebarHidden) s.setAgentSidebarHidden(false);
  if (s.chatOpen && s.sessionPresentation !== "center") s.toggleChat();
}

/**
 * Select the coding session a project last showed (or its newest), loading it
 * if needed. Run when the active project changes and at startup. Does nothing
 * while `openCodingSession` is switching to that project for a given session.
 */
export async function restoreCodingForProject(projectId: string | null): Promise<void> {
  if (!projectId || !hasElectron()) return;
  if (pendingOpen?.projectId === projectId) return;
  const s = store();
  const current = s.terminalSessions.find((t) => t.sessionId === s.activeCodingSessionId && t.sessionType === "coding");
  if (current?.projectId === projectId) return;
  if (!s.projects.find((p) => p.id === projectId)?.codeDirectory) return;

  const request = ++restoreToken;
  const remembered = s.activeCodingByProject[projectId];
  const rememberedLoaded = remembered
    ? s.terminalSessions.find((t) => t.sessionId === remembered && t.sessionType === "coding")
    : undefined;
  if (rememberedLoaded) {
    selectRestored(remembered, projectId);
    return;
  }
  // Automation Develop sessions open in their own modal, never as a project's session.
  const history = (await listProjectSessions(projectId)).filter((h) => roleOf(h) !== "automation-dev");
  if (request !== restoreToken || pendingOpen?.projectId === projectId || store().activeProjectId !== projectId) return;
  const summary = history.find((h) => h.id === remembered) ?? history[0];
  if (!summary) {
    // The project has no sessions: don't keep showing another project's one.
    // (The Agent view's coding tab then shows the empty state.)
    if (current && current.projectId !== projectId) store().setActiveCodingSession(null);
    return;
  }
  await loadCodingSession(summary);
  if (request !== restoreToken || pendingOpen?.projectId === projectId || store().activeProjectId !== projectId) return;
  selectRestored(summary.id, projectId);
}

/** Make a restored session its project's selection (the Agent view's coding tab shows it). */
function selectRestored(sessionId: string, projectId: string): void {
  store().setActiveCodingSession(sessionId, projectId);
}
