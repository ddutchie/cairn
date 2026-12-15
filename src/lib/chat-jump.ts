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
  /**
   * The match's position among the thread's messages, as the transcript replay numbers them.
   * Tells apart messages with the same excerpt, and finds one whose stored text differs from the log's.
   */
  index?: number;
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
 * The id of the message a search match points at. The match's position (the transcript replay's numbering,
 * which the thread's user and assistant messages follow) decides it whenever that message has the right role: the excerpt may
 * be absent from it on purpose, e.g. the log has `[[note]]` expanded, and another message holding the same
 * words must not win. Only when the position doesn't fit (missing, out of range, other role) the first
 * message holding the excerpt does, preferring the same role. Null when none fits.
 */
export function findJumpMessageId(
  messages: ReadonlyArray<{ id: string; role: string; content: string }>,
  req: Pick<ChatJumpRequest, "role" | "text" | "index">,
): string | null {
  // The replay holds user and assistant messages only; local notices (system, error) in the thread don't count.
  const at = req.index === undefined ? undefined : messages.filter((m) => m.role === "user" || m.role === "assistant")[req.index];
  if (at && at.role === req.role) return at.id;
  const needle = normalise(req.text.replace(/^…+|…+$/g, ""));
  if (!needle) return null;
  const holds = (m: { content: string }) => normalise(m.content).includes(needle);
  return (messages.find((m) => m.role === req.role && holds(m)) ?? messages.find(holds))?.id ?? null;
}
