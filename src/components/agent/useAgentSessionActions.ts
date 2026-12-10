"use client";

import { useShallow } from "zustand/react/shallow";
import { useCairnStore } from "@/store";
import { id } from "@/lib/utils";
import type { CodingSessionSummary, SessionPresentation } from "@/types";
import { sessionClient } from "@/lib/ipc/session";
import { loadCodingSession, openCodingSession } from "@/store/coding-sessions";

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

  async function handleNewSession(
    presentation: SessionPresentation = "drawer",
    initialPrompt?: string,
  ) {
    if (!project?.codeDirectory || !activeProjectId) return;
    const sessionId = id();
    const now = new Date().toISOString();
    const summary: CodingSessionSummary = {
      id: sessionId,
      projectId: activeProjectId,
      taskTitle: "Ad-hoc session",
      taskId: null,
      cwd: project.codeDirectory,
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
      projectId: activeProjectId, cwd: project.codeDirectory,
       status: "running", exitCode: null, spawnedAt: now,
       sessionType: "coding", messages: [], mode: "execute", initialPrompt,
    });
    upsertCodingSessionSummary(summary);
    await openCodingSession(sessionId, { summary, presentation });
  }


  /** Load a persisted session and (unless `activate` is false) show it. */
  async function handleResumeSession(
    summary: CodingSessionSummary,
    presentation: SessionPresentation = "drawer",
    activate = true,
  ) {
    if (activate) await openCodingSession(summary.id, { summary, presentation });
    else await loadCodingSession(summary);
  }

  return { handleNewSession, handleResumeSession, project };
}
