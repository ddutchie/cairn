/**
 * Pop a session out into its own window, and bring it back. Shared by the chat
 * drawer (chat threads) and the Agent view's session host (coding sessions).
 */
import { useCairnStore } from "@/store";
import { chatClient } from "@/lib/ipc/chat";
import { hasElectron } from "@/lib/ipc/client";
import { chatSessionId, chatThreadId } from "../../../shared/agent/session-identity";
import { openCodingSession } from "@/store/coding-sessions";

/** Pop out the active chat thread (`"chat"`) or the given coding session. */
export async function popOutSession(target: "chat" | { codingSessionId: string }): Promise<void> {
  if (!hasElectron()) return;
  const state = useCairnStore.getState();
  const coding = target === "chat"
    ? undefined
    : state.terminalSessions.find((s) => s.sessionId === target.codingSessionId && s.sessionType === "coding");
  const sessionId = target === "chat"
    ? (state.activeChatThreadId ? chatSessionId(state.activeChatThreadId) : null)
    : coding?.sessionId;
  if (!sessionId) return;
  const project = state.projects.find((item) => item.id === (coding?.projectId ?? state.activeProjectId));
  let result: { ok: boolean; reason?: string } | undefined;
  try {
    result = await chatClient.popOut({
      sessionId,
      activeProjectId: coding?.projectId ?? state.activeProjectId,
      profile: target === "chat" ? "chat" : coding?.role === "automation-dev" ? "automation-dev" : "coding",
      workspaceId: project?.workspaceId ?? state.activeWorkspaceId,
      cwd: coding?.cwd ?? null,
    }) as { ok: boolean; reason?: string } | undefined;
  } catch {
    return;
  }
  if (result?.ok) {
    useCairnStore.getState().setChatPoppedOut(true, sessionId);
  } else if (result && !result.ok) {
    const reason = result.reason ?? "unknown";
    const message =
      reason === "profile-mismatch"
        ? "Pop-out failed — profile mismatch"
        : reason === "invalid-payload"
          ? "Pop-out failed — invalid session"
          : `Pop-out failed — ${reason}`;
    window.dispatchEvent(new CustomEvent("cairn:ipc-error", { detail: { message } }));
  }
}

/** Ask the pop-out window to come back. */
export function requestPopIn(): void {
  void chatClient.requestPopIn().catch(() => {});
}

/**
 * After a pop-out comes back, read the chat thread it showed from the session
 * log: turns sent from the pop-out (or in a thread this window never had open)
 * were only saved in the pop-out's own store. Coding sessions need nothing
 * here: coding-session-sync keeps them in this window's store.
 */
export function reloadPoppedChat(sessionId: string | undefined | null): void {
  const state = useCairnStore.getState();
  const threadId = sessionId
    ? (sessionId.startsWith("chat-") ? chatThreadId(sessionId) : null)
    : state.activeChatThreadId;
  if (threadId) void state.reloadThreadMessages(threadId);
}

/**
 * A session came back from the pop-out. `replaced`: a later pop-out took the
 * window, so the one now popped out stays marked. Otherwise the window popped
 * in, reporting the session it was showing; when the user had switched to
 * another session there, the main window shows that one.
 */
export function handlePoppedIn(payload: { sessionId: string; replaced?: boolean } | undefined): void {
  const state = useCairnStore.getState();
  const handedOff = state.poppedOutSessionId;
  if (payload?.replaced) {
    reloadPoppedChat(payload.sessionId);
    return;
  }
  state.setChatPoppedOut(false);
  reloadPoppedChat(handedOff);
  const shown = payload?.sessionId;
  if (!shown || shown === handedOff) return;
  if (shown.startsWith("chat-")) {
    reloadPoppedChat(shown);
    state.setActiveChatThreadId(chatThreadId(shown));
  } else {
    void openCodingSession(shown);
  }
}

/** The pop-out window closed on its own (⌘W). After a pop-in nothing is marked, so there is nothing to do. */
export function handlePoppedOutClosed(payload: { sessionId: string | null } | undefined): void {
  const state = useCairnStore.getState();
  const popped = state.poppedOutSessionId;
  if (!popped) return;
  state.setChatPoppedOut(false);
  reloadPoppedChat(popped);
  if (payload?.sessionId && payload.sessionId !== popped) reloadPoppedChat(payload.sessionId);
}
