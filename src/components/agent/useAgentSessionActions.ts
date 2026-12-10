"use client";

import { useShallow } from "zustand/react/shallow";
import { useCairnStore } from "@/store";
import { id } from "@/lib/utils";
import type { CodingSessionSummary } from "@/types";
import { sessionClient } from "@/lib/ipc/session";
import { loadCodingSession, openCodingSession } from "@/store/coding-sessions";
import { prepareSessionFolder, worktreeTitle, type SessionFolder } from "@/lib/session-worktree";

/**
 * Shared hook for creating new Cairn Agent sessions and resuming existing ones.
 * Used by AgentEmptyState and the session pane's New menu.
 */
export function useAgentSessionActions() {
  const {
    addTerminalSession,
    activeProjectId,
    projects,
    upsertCodingSessionSummary,
  } = useCairnStore(useShallow((s) => ({
    addTerminalSession: s.addTerminalSession,
    activeProjectId: s.activeProjectId,
    projects: s.projects,
    upsertCodingSessionSummary: s.upsertCodingSessionSummary,
  })));

  const project = projects.find((p) => p.id === activeProjectId) ?? null;

  /** Start a coding session in the active project and show it in the Agent view. */
  async function handleNewSession(initialPrompt?: string) {
    if (!project?.codeDirectory || !activeProjectId) return;
    const sessionId = id();
    let folder: SessionFolder;
    try {
      folder = await prepareSessionFolder(project, sessionId, worktreeTitle("Ad-hoc session", initialPrompt));
    } catch (e) {
      window.dispatchEvent(new CustomEvent("cairn:ipc-error", { detail: { message: `Couldn't start the session: ${e instanceof Error ? e.message : String(e)}` } }));
      return;
    }
    const now = new Date().toISOString();
    const summary: CodingSessionSummary = {
      id: sessionId,
      projectId: activeProjectId,
      taskTitle: "Ad-hoc session",
      taskId: null,
      cwd: folder.cwd,
      worktree: folder.worktree,
      mode: "execute" as const,
      planNoteId: null,
      planContent: null,
      status: "running" as const,
      spawnedAt: now,
      updatedAt: now,
    };
    try { await sessionClient.createSession(summary); } catch (e) {
      console.debug("[useAgentSessionActions] createSession failed:", e);
    }
    addTerminalSession({
      sessionId, taskId: sessionId, taskTitle: "Ad-hoc session",
      agentId: "cairn-agent", agentName: "Cairn Agent",
      projectId: activeProjectId, cwd: folder.cwd,
       status: "running", exitCode: null, spawnedAt: now,
       sessionType: "coding", messages: [], mode: "execute", initialPrompt,
    });
    upsertCodingSessionSummary(summary);
    await openCodingSession(sessionId, { summary });
  }


  /** Load a persisted session and (unless `activate` is false) show it. */
  async function handleResumeSession(summary: CodingSessionSummary, activate = true) {
    if (activate) await openCodingSession(summary.id, { summary });
    else await loadCodingSession(summary);
  }

  return { handleNewSession, handleResumeSession, project };
}
