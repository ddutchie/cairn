"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { sessionClient } from "@/lib/ipc/session";

/**
 * FIFO queues for messages/prompts the user sends while a turn is running, one
 * per thread/session. A queue drains (one item per turn-end) when that
 * thread's reply finishes, is kept on Stop, drains after errors too, and
 * survives switching to another thread.
 *
 * While a turn runs, the queue is also offered to it (`steer`): the engine takes
 * what is there before its next step, and reports each message it took with a
 * `user/message` event, which removes it here. This queue stays the owner: what
 * the turn never got to is still in it and is sent as usual when the turn ends.
 *
 * Used by the chat panel (src/components/chat/chat-panel) and the coding-agent
 * pane (src/components/agent/AgentChatPane).
 */

export interface QueuedAttachment {
  kind: "image" | "pdf";
  name: string;
  dataUrl: string;
}

export interface QueuedMessage {
  id: string;
  content: string;
  attachments?: QueuedAttachment[];
  /** Chat panel: the thread the message was queued for — the drain only sends
   *  into that thread so a thread switch can't post it into the wrong one. */
  threadId?: string;
  /** Text only the model sees with this message (voice mode's speaking guidance). */
  context?: string;
  /**
   * Lets the running turn take this message at its next step. Left out for what must wait for the
   * turn to end (slash commands, voice); everything queued behind such a message waits too.
   */
  steer?: { sessionId: string; workspaceId?: string; /** The text for the model, mentions resolved. */ prompt: () => Promise<string> };
}

// One queue per thread/session, held outside React: it survives switching
// threads and the panel remounting, and a thread's queue can be drained while
// another thread is on screen.
const queues = new Map<string, QueuedMessage[]>();
const listeners = new Set<() => void>();
const EMPTY: QueuedMessage[] = [];

/** Resolved prompts of the queued messages that may be taken by a running turn, by message id. */
const prompts = new Map<string, string>();
/** Queues whose session has been sent an inbox, so an emptied queue withdraws it. */
const offeredTo = new Map<string, { sessionId: string; workspaceId?: string }>();
/** Messages a turn took, until the surface showing the session has drawn them. */
const taken = new Map<string, QueuedMessage>();
let watching = false;

/** Whether a queued chat message has to wait for the reply to end instead of joining it. */
export function waitsForReply(m: { content: string; context?: string; onGraph?: boolean }): boolean {
  // Voice follows whole turns, a command is not a message, and a graph question is sent with a
  // system prompt of its own (the graph and the selected node), which a running turn can't change.
  return m.context !== undefined || m.content.trim().startsWith("/") || m.onGraph === true;
}

function removeTaken(id: string): QueuedMessage | undefined {
  for (const [key, items] of queues) {
    const item = items.find((q) => q.id === id);
    if (item) { writeQueue(key, items.filter((q) => q !== item)); return item; }
  }
  return undefined;
}

/** The queued message a running turn took (`user/message`), removed from its queue. Undefined when another window queued it. */
export function claimTakenMessage(id: string): QueuedMessage | undefined {
  const item = taken.get(id) ?? removeTaken(id);
  taken.delete(id);
  return item;
}

/** Tell the engine what a running turn may take now: the queue up to the first message that must wait. */
function offer(key: string): void {
  const items = queues.get(key) ?? EMPTY;
  const target = items.find((q) => q.steer)?.steer ?? offeredTo.get(key);
  if (!target) return;
  offeredTo.set(key, { sessionId: target.sessionId, workspaceId: target.workspaceId });
  const wait = items.findIndex((q) => !q.steer || !prompts.has(q.id));
  const ready = wait < 0 ? items : items.slice(0, wait);
  void sessionClient.setInbox({
    sessionId: target.sessionId, workspaceId: target.workspaceId,
    messages: ready.map((q) => ({ id: q.id, prompt: prompts.get(q.id)!, attachments: q.attachments })),
  }).catch(() => { /* still queued: sent when the turn ends */ });
}

function prepare(key: string, msg: QueuedMessage): void {
  if (!msg.steer) return;
  if (!watching) {
    // Not left to the surface that shows the session: with none open, a taken message would be sent again.
    watching = true;
    sessionClient.onEvent(({ event }) => {
      if (event.type !== "user/message") return;
      const id = (event.data as { id?: unknown } | undefined)?.id;
      const item = typeof id === "string" ? removeTaken(id) : undefined;
      if (item) taken.set(item.id, item);
    });
  }
  void msg.steer.prompt().then((prompt) => {
    if (!queuedFor(key).some((q) => q.id === msg.id)) return;
    prompts.set(msg.id, prompt);
    offer(key);
  }).catch(() => { /* waits for the turn to end */ });
}

function writeQueue(key: string, next: QueuedMessage[]): void {
  for (const q of queues.get(key) ?? EMPTY) if (!next.some((n) => n.id === q.id)) prompts.delete(q.id);
  if (next.length === 0) queues.delete(key); else queues.set(key, next);
  for (const fn of listeners) fn();
  offer(key);
}
function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** What is queued for a thread right now (not reactive; for event handlers). */
export function queuedFor(key: string): QueuedMessage[] {
  return queues.get(key) ?? EMPTY;
}

/** Test hook: drop every queue. */
export function _resetChatMessageQueues(): void {
  queues.clear(); prompts.clear(); offeredTo.clear(); taken.clear();
  for (const fn of listeners) fn();
}

/**
 * Resolves true once the main process reports the session is not running, or
 * false if it is still running after `timeoutMs`. A queued message must not be
 * sent before then: the main process rejects a prompt for a session whose turn
 * is still winding down (for example right after Stop).
 */
export async function waitForSessionIdle(sessionId: string, timeoutMs = 5_000): Promise<boolean> {
  const isRunning = typeof window === "undefined" ? undefined : sessionClient.isRunning;
  if (!isRunning) return true;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let running = false;
    try { running = (await isRunning(sessionId))?.running ?? false; } catch { return true; }
    if (!running) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

/**
 * The queue of one thread/session (`key`). Without a key the queue is private
 * to this hook instance. `enqueue`, `clearQueue` and `drainNext` take an
 * optional key to act on another thread's queue.
 */
export function useChatMessageQueue<T extends QueuedMessage = QueuedMessage>(key?: string | null) {
  const ownKey = useId();
  const activeKey = key ?? `\0local:${ownKey}`;
  const activeKeyRef = useRef(activeKey);
  useLayoutEffect(() => { activeKeyRef.current = activeKey; }, [activeKey]);
  // A private queue dies with its owner.
  useEffect(() => () => { queues.delete(`\0local:${ownKey}`); }, [ownKey]);

  const queued = useSyncExternalStore(
    subscribe,
    () => queues.get(activeKey) ?? EMPTY,
    () => EMPTY,
  ) as T[];
  // Collapsed pinned queue: shows just the count by default; expands on click
  // to list (truncated) messages with remove buttons.
  const [queueExpanded, setQueueExpanded] = useState(false);

  /** `front` puts the message at the head (it is sent next). */
  const enqueue = useCallback((msg: T, forKey?: string, front = false) => {
    const k = forKey ?? activeKeyRef.current;
    const current = queues.get(k) ?? EMPTY;
    writeQueue(k, front ? [msg, ...current] : [...current, msg]);
    prepare(k, msg);
  }, []);

  const removeQueued = useCallback((qid: string) => {
    const k = activeKeyRef.current;
    writeQueue(k, (queues.get(k) ?? EMPTY).filter((q) => q.id !== qid));
  }, []);

  /** Move a queued message to the head so it is the next one sent. */
  const promoteQueued = useCallback((qid: string) => {
    const k = activeKeyRef.current;
    const current = queues.get(k) ?? EMPTY;
    const item = current.find((q) => q.id === qid);
    if (item) writeQueue(k, [item, ...current.filter((q) => q.id !== qid)]);
  }, []);

  /** Keep a message back until the running turn has ended. */
  const holdQueued = useCallback((qid: string) => {
    const k = activeKeyRef.current;
    writeQueue(k, (queues.get(k) ?? EMPTY).map((q) => (q.id === qid ? { ...q, steer: undefined } : q)));
  }, []);

  const clearQueue = useCallback((forKey?: string) => {
    writeQueue(forKey ?? activeKeyRef.current, []);
  }, []);

  /** Pops the head of the queue (FIFO) and returns it, or null when empty. */
  const drainNext = useCallback((forKey?: string): T | null => {
    const k = forKey ?? activeKeyRef.current;
    const current = queues.get(k) ?? EMPTY;
    const next = (current[0] ?? null) as T | null;
    if (next) writeQueue(k, current.slice(1));
    return next;
  }, []);

  return { queued, queueExpanded, setQueueExpanded, enqueue, removeQueued, promoteQueued, holdQueued, clearQueue, drainNext };
}

/**
 * Drains the queue when a turn finishes: when `isLoading` goes true → false,
 * pops the next queued item via `drainNext` and hands it to `onDrain`.
 *
 * The sink (`onDrain`) is kept in a ref refreshed via `useLayoutEffect`, so the
 * drain ALWAYS invokes the LATEST sink — one closing over the freshest message
 * history and thread. A passive-effect refresh (plain `useEffect` declared
 * after this hook) would leave the drain holding a STALE closure from the
 * pre-reply render: the drained message would be sent with a history that ends
 * at the previous user turn, so the next request re-delivers "the last message
 * and the queued message" as two back-to-back user turns (see the regression
 * test in useChatMessageQueue.component.test.tsx).
 */
export function useQueueDrain<T>(
  isLoading: boolean,
  drainNext: () => T | null,
  onDrain: (next: T) => void,
  /** The thread/session `isLoading` describes. A change of scope is not a turn ending. */
  scope?: string | null,
): void {
  const onDrainRef = useRef(onDrain);
  useLayoutEffect(() => { onDrainRef.current = onDrain; }, [onDrain]);

  const prevLoadingRef = useRef(isLoading);
  const prevScopeRef = useRef(scope);
  useEffect(() => {
    const wasLoading = prevLoadingRef.current;
    const sameScope = prevScopeRef.current === scope;
    prevLoadingRef.current = isLoading;
    prevScopeRef.current = scope;
    if (sameScope && wasLoading && !isLoading) {
      const next = drainNext();
      if (next !== null) onDrainRef.current(next);
    }
  }, [isLoading, drainNext, scope]);
}
