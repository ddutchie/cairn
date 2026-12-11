import type { ChatThread, CodingSessionSummary } from "@/types";
import { chatSessionId, chatThreadId } from "../../shared/agent/session-identity";

/** Where a forked agent session came from, resolved to something the UI can open. */
export type ForkOrigin =
  | { kind: "chat"; threadId: string; title: string }
  | { kind: "coding"; sessionId: string; title: string };

/** Agent sessions that continued a chat, newest first. */
export function agentForksOfChat(threadId: string, history: readonly CodingSessionSummary[]): CodingSessionSummary[] {
  const from = chatSessionId(threadId);
  return history
    .filter((s) => s.forkedFrom === from)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * The session an agent session was forked from. Null when it is not a fork, or the source is gone
 * (a deleted chat or session leaves nothing to open).
 */
export function forkOriginOf(
  session: Pick<CodingSessionSummary, "forkedFrom"> | undefined,
  threads: readonly ChatThread[],
  history: readonly CodingSessionSummary[],
): ForkOrigin | null {
  const from = session?.forkedFrom;
  if (!from) return null;
  if (from.startsWith("chat-")) {
    const threadId = chatThreadId(from);
    const thread = threads.find((t) => t.id === threadId);
    return thread ? { kind: "chat", threadId, title: thread.title || "Chat" } : null;
  }
  const source = history.find((s) => s.id === from);
  return source ? { kind: "coding", sessionId: source.id, title: source.taskTitle || "Agent session" } : null;
}
