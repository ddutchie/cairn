/**
 * The agent sessions at work, as the office shows them: a robot per running
 * chat or coding session of the open workspace. Listens to the engine's event
 * and projection streams and never answers anything itself.
 */

import { refInArgs, type AgentStep } from "@cairn/shared/arcade/workspace/agents";
import type { OfficeSim } from "@cairn/shared/arcade/workspace/sim";
import { cairnRefFromMeta } from "@cairn/shared/agent/session-event-fold";
import type { SessionEventEnvelope } from "@cairn/shared/agent/session-event";
import type { SessionProjection } from "@cairn/shared/agent/session-projection";
import { isBenignTurnEnd } from "@cairn/shared/agent/turn-end-reason";
import { sessionClient } from "@/lib/ipc/session";
import { collectNeedsYou } from "@/lib/conversation/needs-you";
import { useCairnStore } from "@/store";
import { openChatThread } from "@/store/chat-threads";
import { openCodingSession } from "@/store/coding-sessions";

type Store = ReturnType<typeof useCairnStore.getState>;

const CHAT = "chat-";
/** How often the running sessions are checked, in case an event was missed. */
const CHECK_MS = 4000;

/** The project and title of a session the open workspace shows, or null for anything else (another workspace, a background run). */
export function officeSession(s: Store, sessionId: string): { project: string | null; title: string } | null {
  if (sessionId.startsWith(CHAT)) {
    const thread = s.chatThreads.find((t) => CHAT + t.id === sessionId);
    if (!thread || thread.workspaceId !== s.activeWorkspaceId) return null;
    return { project: thread.projectId ?? null, title: s.projectedTitles[thread.id] ?? thread.title ?? "" };
  }
  const live = s.terminalSessions.find((t) => t.sessionId === sessionId && t.sessionType === "coding");
  const row = live ?? s.codingSessionHistory.find((h) => h.id === sessionId);
  if (!row || s.projects.find((p) => p.id === row.projectId)?.workspaceId !== s.activeWorkspaceId) return null;
  return { project: row.projectId, title: row.taskTitle };
}

export interface OfficeAgents {
  onEvent: (e: SessionEventEnvelope) => void;
  onProjection: (p: SessionProjection) => void;
  /** Match the robots to the sessions running right now. */
  sync: (running: readonly string[]) => void;
}

/** The handlers, apart from their subscriptions so tests can drive them. */
export function createOfficeAgents(sim: OfficeSim, store: () => Store = useCairnStore.getState): OfficeAgents {
  /** Sessions a check found stopped once: a second check in a row ends them (the first may predate their start). */
  let missing = new Set<string>();
  const work = (sessionId: string, step: Omit<AgentStep, "session"> = {}): boolean => {
    const at = officeSession(store(), sessionId);
    if (!at) return false;
    sim.agentWork({ session: sessionId, ...at, ...step });
    return true;
  };

  return {
    onEvent({ sessionId, event }) {
      const data = (event.data ?? {}) as Record<string, unknown>;
      const call = typeof data.callId === "string" ? data.callId : undefined;
      switch (event.type) {
        case "turn/start":
          work(sessionId);
          return;
        case "tool/call":
          work(sessionId, { tool: String(data.name ?? ""), call, ref: refInArgs(data.args, sim.data) });
          return;
        case "tool/result":
          if (call) sim.agentResult(sessionId, call, cairnRefFromMeta(data.meta));
          return;
        case "turn/end":
          sim.agentDone(sessionId, isBenignTurnEnd((data.reason as { kind?: string } | undefined)?.kind));
          return;
      }
    },

    onProjection(p) {
      if (p.kind !== "approval" && p.kind !== "question") return;
      const data = p.data as Record<string, unknown>;
      if (typeof data.callId !== "string") return;
      const on = p.kind === "question" || data.status === "required";
      // The office may have opened after the turn began.
      if (on && !sim.agents.has(p.sessionId) && !work(p.sessionId)) return;
      sim.agentAsk(p.sessionId, data.callId, on);
    },

    sync(running) {
      const s = store();
      const ids = new Set(running);
      const gone = new Set<string>();
      for (const id of [...sim.agents.keys()]) {
        if (!officeSession(s, id)) sim.agentDone(id);
        else if (!ids.has(id)) {
          if (missing.has(id)) sim.agentDone(id);
          else gone.add(id);
        }
      }
      missing = gone;
      const fresh = [...ids].filter((id) => !sim.agents.has(id) && work(id));
      if (!fresh.length) return;
      // Joined mid-turn: coding sessions already waiting on you are in the store.
      for (const ask of collectNeedsYou(s.terminalSessions)) {
        if (ask.call && fresh.includes(ask.sessionId)) sim.agentAsk(ask.sessionId, ask.call.callId, true);
      }
    },
  };
}

/** Keep the office's robots in step with the sessions; returns the unsubscribe. */
export function bindOfficeAgents(sim: OfficeSim): () => void {
  const agents = createOfficeAgents(sim);
  let live = true;
  const check = () => {
    if (document.hidden) return;
    sessionClient.runningIds().then(({ ids }) => {
      if (live) agents.sync(ids);
    }).catch(() => {});
  };
  const offEvent = sessionClient.onEvent(agents.onEvent);
  const offProjection = sessionClient.onProjection(agents.onProjection);
  check();
  const timer = setInterval(check, CHECK_MS);
  return () => {
    live = false;
    clearInterval(timer);
    offEvent();
    offProjection();
  };
}

/** Open the session behind a robot. False when there is none to open (an idle robot). */
export function openOfficeSession(sessionId: string | undefined): boolean {
  if (!sessionId) return false;
  if (!sessionId.startsWith(CHAT)) {
    void openCodingSession(sessionId);
    return true;
  }
  const thread = useCairnStore.getState().chatThreads.find((t) => CHAT + t.id === sessionId);
  if (thread) openChatThread(thread);
  return !!thread;
}
