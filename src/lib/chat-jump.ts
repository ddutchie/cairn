/**
 * Hand-off for "open this chat at the message the search matched" (global
 * search result → chat panel). The thread's messages may not be loaded when a
 * result is picked, so the request is parked here and the chat panel consumes
 * it once a message in that thread matches; a window event nudges a panel that
 * is already mounted.
 */
export const CHAT_JUMP_EVENT = "cairn:chat-jump";

/** A parked request goes stale after this long (the thread never produced a match). */
const MAX_AGE_MS = 15_000;

export interface ChatJumpRequest {
  threadId: string;
  role: "user" | "assistant";
  /** The matched excerpt from search; may start or end with an ellipsis. */
  text: string;
}

let pending: (ChatJumpRequest & { at: number }) | null = null;

export function requestChatJump(req: ChatJumpRequest): void {
  pending = { ...req, at: Date.now() };
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHAT_JUMP_EVENT));
}

/** The parked request for `threadId`, still parked; null when none or stale. */
export function peekChatJump(threadId: string | null): ChatJumpRequest | null {
  if (!pending || pending.threadId !== threadId) return null;
  if (Date.now() - pending.at > MAX_AGE_MS) { pending = null; return null; }
  return pending;
}

/** Drop the parked request (it was honoured, or it can no longer apply). */
export function clearChatJump(): void {
  pending = null;
}

const normalise = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The id of the message holding the matched excerpt: the first message of the
 * same role that contains it, else the first of any role. Null when none does.
 */
export function findJumpMessageId(
  messages: ReadonlyArray<{ id: string; role: string; content: string }>,
  req: Pick<ChatJumpRequest, "role" | "text">,
): string | null {
  const needle = normalise(req.text.replace(/^…+|…+$/g, ""));
  if (!needle) return null;
  const holds = (m: { content: string }) => normalise(m.content).includes(needle);
  return (messages.find((m) => m.role === req.role && holds(m)) ?? messages.find(holds))?.id ?? null;
}
