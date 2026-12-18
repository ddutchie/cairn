"use client";

import { useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { useCairnStore } from "@/store";
import type { SessionKind, SessionPresentation } from "@/types";
import { openCodingSession, showAgentSide } from "@/store/coding-sessions";

export interface SessionNavigationTarget {
  sourceId: string;
  kind: SessionKind;
  projectId: string;
}

/**
 * Owns the UI-side open flow for persisted conversations. Coding sessions go
 * through `openCodingSession` (project switch, load, select, latest request
 * wins); chat threads are selected directly.
 */
export function useSessionNavigation() {
  const {
    activeProjectId,
    codingSessionHistory,
    openSession: selectSession,
    setActiveProject,
    setSessionLoad,
  } = useCairnStore(useShallow((s) => ({
    activeProjectId: s.activeProjectId,
    codingSessionHistory: s.codingSessionHistory,
    openSession: s.openSession,
    setActiveProject: s.setActiveProject,
    setSessionLoad: s.setSessionLoad,
  })));
  const requestRef = useRef(0);

  async function openSession(
    target: SessionNavigationTarget,
    presentation: SessionPresentation,
  ): Promise<boolean> {
    const request = ++requestRef.current;
    if (target.kind === "coding") {
      const summary = codingSessionHistory.find((candidate) => candidate.id === target.sourceId);
      const opened = await openCodingSession(target.sourceId, { projectId: target.projectId || undefined, summary });
      return opened && request === requestRef.current;
    }
    const returnView = useCairnStore.getState().lastContentView;
    if (target.projectId && target.projectId !== activeProjectId) {
      setActiveProject(target.projectId);
    }
    if (target.kind === "terminal") {
      // External agents' terminals are tabs in the Agent view.
      useCairnStore.getState().setActiveAgentTab(target.sourceId);
      useCairnStore.getState().jumpToAgentView(returnView);
      showAgentSide();
    } else {
      selectSession(target.sourceId, target.kind, presentation);
    }
    setSessionLoad({ status: "ready", sessionId: target.sourceId });
    return true;
  }

  return { openSession };
}
