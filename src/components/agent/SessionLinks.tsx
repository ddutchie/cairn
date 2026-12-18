"use client";

/**
 * Links between the chat drawer and the Agent view:
 * - "Continued in Codebase" on a chat that was forked into an agent session.
 * - "Started from chat" (or "Forked from") on the agent session that came from one.
 * - "Back to <view>" on the agent pane after a jump from another view.
 */

import { useShallow } from "zustand/react/shallow";
import { ArrowLeft, ArrowUpRight, Bot, MessageSquare } from "lucide-react";
import { useCairnStore } from "@/store";
import { openCodingSession } from "@/store/coding-sessions";
import { agentForksOfChat, forkOriginOf } from "@/lib/session-fork-links";
import { CONTENT_VIEW_LABELS } from "@/components/layout/sidebar-utils";
import { FOCUS_RING } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const LINK_BAR = "flex items-center gap-1.5 min-w-0 px-3 py-1 border-b border-[var(--border)] bg-[var(--surface)] text-xs text-[var(--text-tertiary)] flex-shrink-0";
const LINK = cn("flex min-w-0 items-center gap-1 rounded-sm text-[var(--accent)] hover:underline", FOCUS_RING);

/** On a chat: the agent session(s) that continued it. Renders nothing when there are none. */
export function ChatForkLink({ threadId }: { threadId: string | null }) {
  const history = useCairnStore((s) => s.codingSessionHistory);
  if (!threadId) return null;
  const forks = agentForksOfChat(threadId, history);
  const newest = forks[0];
  if (!newest) return null;
  return (
    <div className={LINK_BAR} data-testid="chat-fork-link">
      <Bot size={11} className="flex-shrink-0" aria-hidden />
      <span className="flex-shrink-0">Continued in Codebase:</span>
      <button type="button" className={LINK} title={newest.taskTitle} onClick={() => void openCodingSession(newest.id, { summary: newest })}>
        <span className="truncate">{newest.taskTitle || "Agent session"}</span>
        <ArrowUpRight size={11} className="flex-shrink-0" aria-hidden />
      </button>
      {forks.length > 1 && <span className="flex-shrink-0">and {forks.length - 1} more</span>}
    </div>
  );
}

/** On an agent session: the chat or session it was forked from. Renders nothing when it is not a fork. */
export function AgentForkOrigin({ sessionId }: { sessionId: string }) {
  const { history, threads, openSession, chatOpen, toggleChat } = useCairnStore(useShallow((s) => ({
    history: s.codingSessionHistory,
    threads: s.chatThreads,
    openSession: s.openSession,
    chatOpen: s.chatOpen,
    toggleChat: s.toggleChat,
  })));
  const origin = forkOriginOf(history.find((h) => h.id === sessionId), threads, history);
  if (!origin) return null;
  const open = () => {
    if (origin.kind === "coding") {
      void openCodingSession(origin.sessionId);
      return;
    }
    // The chat opens in the drawer; the Agent view stays.
    openSession(origin.threadId, "chat", "drawer");
    if (!chatOpen) toggleChat();
  };
  return (
    <div className={LINK_BAR} data-testid="agent-fork-origin">
      {origin.kind === "chat" ? <MessageSquare size={11} className="flex-shrink-0" aria-hidden /> : <Bot size={11} className="flex-shrink-0" aria-hidden />}
      <span className="flex-shrink-0">{origin.kind === "chat" ? "Started from chat:" : "Forked from:"}</span>
      <button type="button" className={LINK} title={origin.title} onClick={open}>
        <span className="truncate">{origin.title}</span>
      </button>
    </div>
  );
}

/** "Back to Board" after a jump to the Agent view from another view. */
export function AgentBackLink() {
  const { from, setView } = useCairnStore(useShallow((s) => ({ from: s.agentReturnView, setView: s.setView })));
  if (!from) return null;
  const label = CONTENT_VIEW_LABELS[from];
  return (
    <button
      type="button"
      onClick={() => setView(from)}
      aria-label={`Back to ${label}`}
      className={cn("flex flex-shrink-0 items-center gap-1 rounded-md px-1.5 h-7 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] transition-colors", FOCUS_RING)}
    >
      <ArrowLeft size={12} aria-hidden />
      <span className="max-w-[7rem] truncate">{label}</span>
    </button>
  );
}
