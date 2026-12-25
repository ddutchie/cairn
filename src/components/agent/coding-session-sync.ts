/**
 * App-level writer for coding-session output.
 *
 * A coding session's transcript lives in the store (`terminalSessions[].messages`).
 * It used to be written by the session's `AgentChatPane`, so it only grew while
 * that pane was mounted: switch to a project without a codebase, pop the
 * session out, or close the automation Develop modal mid-turn, and the rest of
 * the turn's text, tool calls, approvals and todos never reached the store.
 *
 * This subscriber listens to the engine's event and projection streams once,
 * for the life of the window, and applies every store write for sessions the
 * store knows as coding sessions (`sessionType === "coding"`, which includes
 * automation-dev sessions). The pane is now a view of the store; it keeps only
 * what is its own (the draft, the goal chip, the plan preview, question forms).
 *
 * Chat threads are not handled here: their events never match a coding session.
 */

import type { TokenBreakdown } from "@/types";
import { id } from "@/lib/utils";
import { hasElectron } from "@/lib/ipc/client";
import { sessionClient } from "@/lib/ipc/session";
import { normalizeAgentSessionPayload } from "@/lib/conversation/session";
import { useCairnStore } from "@/store";
import { createSessionEventFold, type RendererSessionEvent } from "../../../shared/agent/session-event-fold";
import type { SessionEventEnvelope } from "../../../shared/agent/session-event";
import type { SessionProjection, SessionProjectionData } from "../../../shared/agent/session-projection";
import { claimTakenMessage } from "@/hooks/useChatMessageQueue";
import { BLOCKED_MESSAGE_NOTICE, isBenignTurnEnd } from "../../../shared/agent/turn-end-reason";
import { subagentToolDonePatch, toolResultPatch } from "./agent-tool-results";

type Store = ReturnType<typeof useCairnStore.getState>;

function isCodingSession(store: Store, sessionId: string | undefined): sessionId is string {
  if (!sessionId) return false;
  return store.terminalSessions.some((t) => t.sessionId === sessionId && t.sessionType === "coding");
}

export interface CodingSessionSync {
  onEvent: (envelope: SessionEventEnvelope) => void;
  onProjection: (projection: SessionProjection) => void;
}

/**
 * The event and projection handlers, separate from the IPC subscription so tests
 * can drive them. `store` returns the live store state on each call.
 */
export function createCodingSessionSync(store: () => Store = useCairnStore.getState): CodingSessionSync {
  const folds = new Map<string, (event: RendererSessionEvent) => void>();
  /** Subagents that already have an inline block (the window may join mid-run and miss "start"). */
  const attachedSubagents = new Map<string, Set<string>>();
  const retryTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const foldFor = (sessionId: string) => {
    let fold = folds.get(sessionId);
    if (fold) return fold;
    fold = createSessionEventFold({
      onTurnStart: () => {
        const s = store();
        s.finaliseAgentMessage(sessionId);
        s.setCodingLive(sessionId, { running: true });
      },
      onText: (delta) => store().appendAgentToken(sessionId, delta),
      onReasoning: (delta) => store().appendAgentThought(sessionId, delta),
      onUsage: (usage) => store().updateAgentUsage(sessionId, usage.promptTokens, usage.completionTokens, usage.reasoningTokens, usage.breakdown as TokenBreakdown | undefined, usage.cacheReadTokens, usage.cacheCreationTokens),
      onToolCall: (call) => store().addAgentToolCall(sessionId, {
        callId: call.callId ?? `${call.name}:${Date.now()}`,
        name: call.name,
        label: call.name,
        ...(typeof call.view?.title === "string" && call.view.title ? { viewTitle: call.view.title } : {}),
        args: call.args,
        running: true,
        ok: true,
      }),
      onToolResult: (result) => {
        if (!result.callId) return;
        store().updateAgentToolCall(sessionId, result.callId, toolResultPatch(result));
      },
      onUserMessage: (message) => {
        const s = store();
        const queued = claimTakenMessage(message.id);
        // The reply so far ends here; what comes next starts a new one below the message.
        s.finaliseAgentMessage(sessionId);
        s.addAgentMessage(sessionId, {
          id: id(), role: "user", content: queued?.content ?? message.text, timestamp: new Date().toISOString(),
          images: queued?.attachments?.length ? queued.attachments.map((a) => ({ url: a.dataUrl, name: a.name, kind: a.kind })) : undefined,
        });
        if (message.blocked) s.addAgentMessage(sessionId, { id: id(), role: "error", content: BLOCKED_MESSAGE_NOTICE, timestamp: new Date().toISOString() });
      },
      onTurnEnd: (reason, detail) => {
        const s = store();
        s.finaliseAgentMessage(sessionId);
        clearRetryTimer(sessionId);
        s.setCodingLive(sessionId, { running: false, retry: null, compacting: false });
        // `detail` carries the structured failure message; `reason` alone only
        // ever said "(error)" and hid the actual cause.
        if (reason && !isBenignTurnEnd(reason)) {
          s.addAgentMessage(sessionId, { id: id(), role: "error", content: detail ?? `Agent turn ended abnormally (${reason})`, timestamp: new Date().toISOString() });
        }
        folds.delete(sessionId);
      },
    });
    folds.set(sessionId, fold);
    return fold;
  };

  const clearRetryTimer = (sessionId: string) => {
    const timer = retryTimers.get(sessionId);
    if (timer) clearTimeout(timer);
    retryTimers.delete(sessionId);
  };

  const ensureSubagent = (sessionId: string, childId: string) => {
    let attached = attachedSubagents.get(sessionId);
    if (!attached) { attached = new Set(); attachedSubagents.set(sessionId, attached); }
    if (attached.has(childId)) return;
    attached.add(childId);
    store().ensureAgentSubagent(sessionId, childId);
  };

  return {
    onEvent(envelope) {
      const s = store();
      if (!isCodingSession(s, envelope.sessionId)) return;
      foldFor(envelope.sessionId)(envelope.event);
    },

    onProjection(projection) {
      const s = store();
      const sessionId = projection.sessionId;
      if (!isCodingSession(s, sessionId)) return;
      const e = projection.data as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

      if (projection.kind === "subagent-trace") {
        if (e.parentSession !== sessionId) return;
        if (e.trace === "status" && e.status === "start") {
          // A restarted child re-marks its block as running.
          attachedSubagents.get(sessionId)?.delete(e.childId);
          ensureSubagent(sessionId, e.childId);
          s.addAgentSubagentToolCall(sessionId, e.childId, { callId: `${e.childId}:start`, name: "subagent", label: e.role ?? "subagent", running: false, ok: true });
          return;
        }
        if (e.trace !== "status") ensureSubagent(sessionId, e.childId);
        if (e.trace === "token") s.appendAgentSubagentToken(sessionId, e.childId, e.delta);
        else if (e.trace === "thought") s.appendAgentSubagentThought(sessionId, e.childId, e.delta);
        else if (e.trace === "tool-call") s.addAgentSubagentToolCall(sessionId, e.childId, { callId: e.callId ?? `${e.tool}:${Date.now()}`, name: e.tool, label: e.label, args: e.args, running: true, ok: true });
        else if (e.trace === "tool-done") s.updateAgentSubagentToolCall(sessionId, e.childId, e.callId ?? `${e.tool}:unknown`, subagentToolDonePatch({ tool: e.tool, ok: e.ok, output: e.output, error: e.error, cairnRef: e.cairnRef }));
        else if (e.trace === "usage") s.updateAgentSubagentUsage(sessionId, e.childId, e.promptTokens, e.completionTokens, e.reasoningTokens ?? 0, e.breakdown as TokenBreakdown | undefined, e.cacheReadTokens, e.cacheCreationTokens);
        else if (e.trace === "status" && e.status === "done") {
          attachedSubagents.get(sessionId)?.delete(e.childId);
          s.endAgentSubagent(sessionId, e.childId, e.error ? `Subagent ended: ${e.error}` : undefined);
        }
        return;
      }

      switch (projection.kind) {
        case "plan-note": s.setAgentMode(sessionId, "plan", e.noteId); break;
        case "mode-change": s.setAgentMode(sessionId, e.mode, e.planNoteId); break;
        case "approval": s.setAgentToolConfirmRequired(sessionId, e.callId, e.status === "required", e.nonce, e.reason); break;
        case "todos": s.setSessionTodos(sessionId, e.todos as never); break;
        case "jobs": {
          // The bridge sends the owner's whole visible set (owned + unowned);
          // the dock shows this session's jobs plus unowned ones.
          const jobs = (e.jobs ?? []) as { ownerSession?: string }[];
          s.setSessionJobs(sessionId, jobs.filter((j) => j.ownerSession == null || j.ownerSession === sessionId) as never);
          break;
        }
        case "retry": {
          const retry = projection.data as SessionProjectionData["retry"];
          s.setCodingLive(sessionId, { retry });
          clearRetryTimer(sessionId);
          retryTimers.set(sessionId, setTimeout(() => {
            retryTimers.delete(sessionId);
            if (store().codingLive[sessionId]?.retry === retry) store().setCodingLive(sessionId, { retry: null });
          }, e.delayMs + 500));
          break;
        }
        case "compact":
          s.setCodingLive(sessionId, { compacting: e.status === "start" });
          break;
        case "compact-result":
          // `/compact` only: a summary written during a turn arrives among the reply's tool calls.
          if (e.message) { s.addAgentMessage(sessionId, { id: id(), role: "system", content: e.message, timestamp: new Date().toISOString() }); break; }
          void (async () => {
            try {
              const messages = normalizeAgentSessionPayload(await sessionClient.getSessionMessages(sessionId)).messages;
              if (messages.length) useCairnStore.setState((st) => ({ terminalSessions: st.terminalSessions.map((t) => t.sessionId === sessionId ? { ...t, messages } : t) }));
            } catch (err) { console.warn("[coding-session-sync] compact reload failed", err); }
          })();
          break;
      }
    },
  };
}

let subscribed = false;

/**
 * Subscribe the coding-session writer once for this window. Safe to call from
 * every place that needs it (app start, each coding pane): later calls do nothing.
 */
export function ensureCodingSessionSync(): void {
  if (subscribed || typeof window === "undefined" || !hasElectron()) return;
  subscribed = true;
  const sync = createCodingSessionSync();
  sessionClient.onEvent(sync.onEvent);
  sessionClient.onProjection(sync.onProjection);
}
