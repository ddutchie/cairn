/**
 * Chat slice — threads and messages.
 */

import type { StateCreator } from "zustand";
import type { CairnStore } from "../index";
import type { ChatThread, ChatThreadUpsertInput, ChatMessage, ChatToolCallRecord, ID, TokenBreakdown } from "@/types";
import { id, now } from "@/lib/utils";
import { storage } from "@/lib/storage";
import { ACTIVE_CHAT_THREAD_KEY } from "@/lib/constants";
import { ipc, ipcAwait, ipcData, ipcResult } from "../ipc";
import { sessionClient } from "@/lib/ipc/session";
import { unwrapSessionPayload } from "@/lib/conversation/session";

/** The thread-index fields `db:chat:upsertThread` stores (it stamps its own timestamps). */
function toUpsertInput(t: ChatThread): ChatThreadUpsertInput {
  return { id: t.id, scope: t.scope, workspaceId: t.workspaceId, projectId: t.projectId, title: t.title, useSubagents: t.useSubagents };
}

// ── Slice interface ───────────────────────────────────────────────────────────

/**
 * The latest `reloadThreadMessages` request per thread. Tokens never repeat, so an old response
 * can't pass for a newer one; clearing a thread drops its entry, so a pending reload can't bring
 * cleared messages back.
 */
let reloadToken = 0;
const latestReload = new Map<string, number>();
/** Bumped each time a thread's title is set live (a projection or a rename), so a slower load can tell its copy is stale. */
const titleRevisions = new Map<string, number>();
const bumpTitleRevision = (threadId: string) => titleRevisions.set(threadId, (titleRevisions.get(threadId) ?? 0) + 1);

export interface ChatSlice {
  chatThreads: ChatThread[];
  chatMessages: ChatMessage[];
  activeChatThreadId: string | null;
  /** Projected titles from engine's session/title fold (null = no title yet). Chat-only. */
  projectedTitles: Record<string, string | null>;
  /** Threads with assistant/system output the user hasn't opened yet (e.g. a
   *  background turn that finished while another thread was active). Cleared
   *  when the thread becomes active. Drives the sidebar pins. */
  unreadThreadIds: string[];

  getOrCreateThread: (workspaceId: ID, projectId?: ID) => ChatThread;
  setActiveChatThreadId: (threadId: string | null) => void;
  loadChatFromDb: (workspaceId: ID) => Promise<void>;
  setProjectedTitle: (threadId: string, title: string | null) => void;
  addMessage: (
    threadId: ID,
    role: ChatMessage["role"],
    content: string,
    contextRefs?: ChatMessage["contextRefs"],
    toolCalls?: ChatToolCallRecord[],
    actions?: ChatMessage["actions"],
    reasoning?: string,
    images?: ChatMessage["images"],
    subagents?: ChatMessage["subagents"],
    reasoningSummary?: string,
    reasoningItems?: Array<Record<string, unknown>>,
    reasoningField?: string,
    reasoningModel?: string,
    stats?: ChatMessage["stats"],
  ) => ChatMessage;
  /** Resolves false (and deletes nothing) when the thread has a live turn. */
  deleteThread: (threadId: ID) => Promise<boolean>;
  renameThread: (threadId: ID, title: string) => void;
  createNewThread: (workspaceId: ID, projectId?: ID) => ChatThread;
  /**
   * List a thread that so far ran off the list (a Today act panel's chat) under
   * its existing id, so its engine session opens in the chat panel as is.
   */
  keepThread: (threadId: ID, workspaceId: ID, projectId?: ID, title?: string) => ChatThread;
  /** Replace one thread's in-memory messages with its session log (a chat kept from outside the chat panel). */
  reloadThreadMessages: (threadId: ID) => Promise<void>;
  compactChatThread: (threadId: ID) => Promise<void>;
  clearThreadMessages: (threadId: ID) => Promise<void>;
  clearAllThreads: (workspaceId: ID, projectId?: ID) => Promise<void>;
  setThreadUsage: (threadId: ID, usage: {
    promptTokens: number;
    completionTokens: number;
    reasoningTokens?: number;
    cacheReadTokens?: number;
    cacheCreationTokens?: number;
    breakdown?: TokenBreakdown;
    costUsd?: number;
  } | undefined) => void;
}

// ── Slice creator ─────────────────────────────────────────────────────────────

/** Fresh unsaved thread row for a workspace/project scope. */
function buildThread(workspaceId: ID, projectId?: ID): ChatThread {
  return {
    id: id(),
    scope: projectId ? "project" : "workspace",
    workspaceId,
    projectId,
    createdAt: now(),
    updatedAt: now(),
  };
}

type CreatorArgs = Parameters<StateCreator<CairnStore, [], [], ChatSlice>>;

/** Append + persist + upsert a thread row. Shared by lookup-or-create and always-create. */
function saveThread(set: CreatorArgs[0], get: CreatorArgs[1], thread: ChatThread): ChatThread {
  set((s) => ({ chatThreads: [...s.chatThreads, thread] }));
  get().persist();
  ipc((e) => e.chat.upsertThread(toUpsertInput(thread)));
  return thread;
}

export const createChatSlice: StateCreator<CairnStore, [], [], ChatSlice> = (
  set,
  get
) => ({
  chatThreads: [],
  chatMessages: [],
  activeChatThreadId: null,
  projectedTitles: {},
  unreadThreadIds: [],

  setProjectedTitle(threadId, title) {
    bumpTitleRevision(threadId);
    set((s) => ({
      projectedTitles: { ...s.projectedTitles, [threadId]: title },
      // Lists read the thread's own title, so a title named after the turn shows at once.
      chatThreads: title ? s.chatThreads.map((t) => (t.id === threadId && t.title !== title ? { ...t, title } : t)) : s.chatThreads,
    }));
  },

  setActiveChatThreadId(threadId) {
    set((s) => ({
      activeChatThreadId: threadId,
      unreadThreadIds: threadId ? s.unreadThreadIds.filter((id) => id !== threadId) : s.unreadThreadIds,
    }));
    // Persist so the last-active thread is restored across restarts. SQLite is
    // the durable source of truth for the threads themselves (see loadChatFromDb);
    // this pointer just remembers which one to re-select.
    if (threadId) storage.set(ACTIVE_CHAT_THREAD_KEY, threadId);
    else storage.delete(ACTIVE_CHAT_THREAD_KEY);
  },

  /**
   * Load chat threads (and their messages) from SQLite into the store, then
   * restore the last-active thread pointer. SQLite — not localStorage — is the
   * durable store: an app update can clear/relocate Chromium localStorage, but
   * every thread + message is written to SQLite on create/send. This re-reads
   * them so conversations survive restarts and updates.
   *
   * Threads/messages already in memory (e.g. an in-flight message not yet
   * flushed, or a just-created empty thread) win over the DB copy so we never
   * clobber optimistic state.
   */
  async loadChatFromDb(workspaceId) {
    const threadsRes = await ipcResult((e) => e.chat.threads(workspaceId));
    if ("error" in threadsRes) return;
    const dbThreads = threadsRes.data;
    // A title set while this load is reading sessions is newer than what the sessions return.
    const revisionsAtStart = new Map(titleRevisions);
    const titleMovedSince = (threadId: string) => (titleRevisions.get(threadId) ?? 0) !== (revisionsAtStart.get(threadId) ?? 0);

    // Pull messages for every thread in parallel — engine's JSONL session log
    // (JsonlSessionPersistence, stable id `chat-<threadId>`) is the sole
    // source of truth. The legacy `chat_messages` SQLite table was
    // dropped in migration v49; there is no SQLite fallback. A thread that
    // has no session log yet (a brand-new thread whose first turn hasn't
    // been persisted) simply renders empty until the first assistant reply
    // is written — expected behaviour, not a fallback.
    const usageByThreadId = new Map<string, unknown>();
    const titleByThreadId = new Map<string, string | null>();
    // Threads whose session log could not be read (as opposed to being empty).
    // A failed replay is NOT evidence that a thread is blank, so these are
    // never pruned or treated as redundant below.
    const failedThreadIds = new Set<string>();
    const messageLists = await Promise.all(
      dbThreads.map(async (t) => {
        try {
          const sessRes = await ipcResult((e) => e.chat.sessionMessages(t.id));
          if ("error" in sessRes) {
            failedThreadIds.add(t.id);
            console.warn("[chat] sessionMessages failed", { threadId: t.id, error: sessRes.error });
            return [];
          }
          const payload = unwrapSessionPayload(sessRes.data);
          const data: ChatMessage[] | null = payload.messages.length > 0 ? payload.messages as ChatMessage[] : null;
          const usage: unknown = payload.usage;
          const maybeTitle = (payload as { title?: string | null }).title;
          if (maybeTitle !== undefined) titleByThreadId.set(t.id, maybeTitle ?? null);

          if (usage) usageByThreadId.set(t.id, usage);
          if (data && data.length > 0) {
            return data;
          }
        } catch (e) {
          failedThreadIds.add(t.id);
          console.warn("[chat] sessionMessages failed", { threadId: t.id, error: String(e) });
        }
        return [];
      })
    );
    const dbMessages = messageLists.flat();

    // A newer workspace switch may have superseded this (async) load while we
    // awaited IPC. If so, bail before touching state so a stale load can't
    // overwrite the current workspace's chat or active-thread pointer.
    if (get().activeWorkspaceId !== workspaceId) return;

    set((s) => {
      // Merge threads: take DB row + restored/cached lastUsage so the ContextRing
      // and token-usage gauge restore immediately on reload/restart.
      const memById = new Map(s.chatThreads.map((t) => [t.id, t]));
      const dbThreadIds = new Set(dbThreads.map((t) => t.id));
      const mergedThreads = [
        ...dbThreads.map((t) => {
          const mem = memById.get(t.id);
          const restoredUsage = usageByThreadId.get(t.id) as ChatThread["lastUsage"];
          const finalUsage = restoredUsage ?? mem?.lastUsage ?? t.lastUsage;
          // The session log's title (a rename, else the model's name for it) wins over the row's.
          const title = titleMovedSince(t.id) ? s.projectedTitles[t.id] || mem?.title || t.title : titleByThreadId.get(t.id) || t.title;
          const withTitle = title !== t.title ? { ...t, title } : t;
          return finalUsage ? { ...withTitle, lastUsage: finalUsage } : withTitle;
        }),
        ...s.chatThreads.filter((t) => !dbThreadIds.has(t.id)),
      ];
      // Merge projected titles (session/title fold) — authoritative auto-titles.
      const nextProjected: Record<string, string | null> = { ...s.projectedTitles };
      for (const [tid, title] of titleByThreadId) {
        if (titleMovedSince(tid)) continue;
        if (title) nextProjected[tid] = title;
        else if (title === null) nextProjected[tid] = null;
      }

      // Merge messages: session (engine) is the source of truth for all loaded
      // threads. Replace in-memory copies for those threads so stale optimistic
      // streaming bubbles (e.g. empty content + tools) do not duplicate
      // alongside replayed turns.
      //
      // Preservation guard for in-flight streams: if the in-memory transcript
      // for a loaded thread has MORE messages than the DB fold (meaning we
      // have a just-sent user message + optimistic assistant that haven't
      // been persisted yet — the classic workspace-switch-mid-stream race),
      // keep the in-memory copy. The session log is eventually consistent
      // via the next chat:done write, at which point a subsequent
      // loadChatFromDb will re-sync cleanly.
      const dbLoadedThreadIds = new Set(dbThreads.map((t) => t.id));
      const inMemoryByThread = new Map<string, typeof s.chatMessages>();
      for (const m of s.chatMessages) {
        const arr = inMemoryByThread.get(m.threadId) ?? [];
        arr.push(m);
        inMemoryByThread.set(m.threadId, arr);
      }
      const dbByThread = new Map<string, typeof dbMessages>();
      for (const m of dbMessages) {
        const arr = dbByThread.get(m.threadId) ?? [];
        arr.push(m);
        dbByThread.set(m.threadId, arr);
      }
      const preserveInMemory = new Set<string>();
      for (const tid of dbLoadedThreadIds) {
        const mem = inMemoryByThread.get(tid) ?? [];
        const db = dbByThread.get(tid) ?? [];
        // Heuristic: in-memory has strictly more messages AND the last one is
        // a user turn (typical mid-stream shape). If both hold, the load
        // predates the pending turn — keep memory.
        if (mem.length > db.length && mem[mem.length - 1]?.role === "user") {
          preserveInMemory.add(tid);
        }
      }
      const cleanDbMessages = dbMessages.filter(
        (m) => !preserveInMemory.has(m.threadId) &&
          !(m.role === "assistant" && !m.content?.trim() && !m.reasoning?.trim() && String(m.id).includes("-trailing"))
      );
      const mergedMessages = [
        ...cleanDbMessages,
        ...s.chatMessages.filter((m) => !dbLoadedThreadIds.has(m.threadId) || preserveInMemory.has(m.threadId)),
      ];

      return { chatThreads: mergedThreads, chatMessages: mergedMessages, projectedTitles: nextProjected };
    });

    get().persist();

    // Drop redundant duplicate rows. Older builds indexed every chat event under
    // the engine session id (`chat-<threadId>`) instead of the thread id, leaving
    // an untitled phantom `chat-<id>` row next to the real `<id>` row (or the
    // reverse, when the conversation continued on the phantom). A blank,
    // untitled row is redundant when its counterpart holds the conversation.
    {
      const threads = get().chatThreads.filter((t) => t.workspaceId === workspaceId);
      const hasMsgs = (tid: string) => get().chatMessages.some((m) => m.threadId === tid);
      const activeId = get().activeChatThreadId;
      // On startup activeChatThreadId is still null while the saved pointer names
      // the thread that is about to be restored — protect both.
      const savedActiveId = storage.get<string>(ACTIVE_CHAT_THREAD_KEY);
      const redundant = threads.filter((t) => {
        if (t.id === activeId || t.id === savedActiveId || t.title || failedThreadIds.has(t.id) || hasMsgs(t.id)) return false;
        const counterparts = [`chat-${t.id}`, t.id.startsWith("chat-") ? t.id.slice(5) : ""];
        return counterparts.some((cid) => cid && threads.some((o) => o.id === cid && hasMsgs(o.id)));
      });
      if (redundant.length > 0) {
        const ids = new Set(redundant.map((t) => t.id));
        set((s) => ({ chatThreads: s.chatThreads.filter((t) => !ids.has(t.id)) }));
        get().persist();
        for (const t of redundant) ipc((e) => e.chat.deleteThread(t.id));
      }
    }

    // Prune blank demo threads (1515 → ~30) — keep active + recent with messages.
    // Skipped entirely if any replay failed: a failed load makes real threads
    // look blank, and deleting them would compound the failure.
    if (failedThreadIds.size === 0) {
      const activeId = get().activeChatThreadId;
      const nowMs = Date.now();
      const blanks = get().chatThreads.filter(
        (t) =>
          t.workspaceId === workspaceId &&
          t.id !== activeId &&
          t.id !== storage.get<string>(ACTIVE_CHAT_THREAD_KEY) &&
          !get().chatMessages.some((m) => m.threadId === t.id) &&
          nowMs - new Date(t.updatedAt).getTime() > 5 * 60 * 1000
      );
      if (blanks.length > 20) {
        // Keep 5 most recent blanks as provisional rows, delete the rest
        const keep = new Set(blanks.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).slice(0, 5).map((t) => t.id));
        const toPrune = blanks.filter((t) => !keep.has(t.id));
        if (toPrune.length > 0) {
          const pruneIds = new Set(toPrune.map((t) => t.id));
          set((s) => ({ chatThreads: s.chatThreads.filter((t) => !pruneIds.has(t.id)) }));
          get().persist();
          for (const t of toPrune) ipc((e) => e.chat.deleteThread(t.id));
        }
      }
    }
    // Restore the last-active thread if it still exists AND belongs to the
    // workspace we just loaded; otherwise leave it for the UI's
    // getOrCreateThread to pick a scoped thread.
    // If the saved thread is empty (no messages) — as after the previous run
    // created Uhhn5V33xGuG with 0 filtered messages while 698 total exist — pick
    // the most-recent thread with messages instead so old chats actually mount.
    const saved = storage.get<string>(ACTIVE_CHAT_THREAD_KEY);
    let toRestore: string | null = null;
    if (saved && get().chatThreads.some((t) => t.id === saved && t.workspaceId === workspaceId)) {
      const hasMessages = get().chatMessages.some((m) => m.threadId === saved);
      if (hasMessages) {
        toRestore = saved;
      } else {
        const candidates = get().chatThreads
          .filter((t) => t.workspaceId === workspaceId && get().chatMessages.some((m) => m.threadId === t.id))
          .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        if (candidates.length > 0) {
          toRestore = candidates[0].id;
        } else {
          toRestore = saved;
        }
      }
    }
    if (toRestore) {
      set({ activeChatThreadId: toRestore });
    }
  },

  getOrCreateThread(workspaceId, projectId) {
    const existing = get().chatThreads.find(
      (t) =>
        t.workspaceId === workspaceId &&
        (projectId ? t.projectId === projectId : !t.projectId)
    );
    if (existing) return existing;

    return saveThread(set, get, buildThread(workspaceId, projectId));
  },

  addMessage(threadId, role, content, contextRefs, toolCalls, actions, reasoning, images, subagents, reasoningSummary, reasoningItems, reasoningField, reasoningModel, stats) {
    const msg: ChatMessage = {
      id: id(),
      threadId,
      role,
      content,
      reasoning: reasoning || undefined,
      reasoningSummary: reasoningSummary || undefined,
      reasoningItems: reasoningItems && reasoningItems.length > 0 ? reasoningItems : undefined,
      reasoningField: reasoningField || undefined,
      reasoningModel: reasoningModel || undefined,
      contextRefs,
      toolCalls: toolCalls && toolCalls.length > 0 ? toolCalls : undefined,
      actions: actions && actions.length > 0 ? actions : undefined,
      images: images && images.length > 0 ? images : undefined,
      subagents: subagents && subagents.length > 0 ? subagents : undefined,
      stats: stats && (stats.ttftMs !== undefined || stats.tokensPerSecond !== undefined || stats.outputTokens !== undefined) ? stats : undefined,
      createdAt: now(),
    };
    set((s) => ({
      chatMessages: [...s.chatMessages, msg],
      chatThreads: s.chatThreads.map((t) =>
        t.id === threadId ? { ...t, updatedAt: now() } : t
      ),
      // Background turns land here while another thread is open — pin the
      // thread as unread so the user can find it. User messages are always
      // composed in the active thread, so only model/system output marks.
      unreadThreadIds:
        (role === "assistant" || role === "system") && threadId !== s.activeChatThreadId && !s.unreadThreadIds.includes(threadId)
          ? [...s.unreadThreadIds, threadId]
          : s.unreadThreadIds,
    }));
    get().persist();
    // Chat transcripts are persisted by engine's JSONL session log (session-as-truth,
    // read back via db:chat:sessionMessages), NOT the chat_messages SQLite table.
    // We keep the message in memory (optimistic render for the live turn +
    // localStorage via persist()), but no longer write it to SQLite — that table
    // is legacy and was the source of the duplicate/ghost bubbles. Only the thread
    // index row is still upserted so the thread list can enumerate sessions.
    const thread = get().chatThreads.find((t) => t.id === threadId);
    if (thread) ipc((e) => e.chat.upsertThread(toUpsertInput(thread)));
    return msg;
  },

  async deleteThread(threadId) {
    // Authoritative check against the main process (the UI's running-ids poll
    // can be up to 2s stale). A running turn must be stopped first.
    // Fail closed: an unknown running state must not authorize deletion.
    try {
      const state = await sessionClient.isRunning(`chat-${threadId}`);
      if (state?.running) return false;
    } catch (err) {
      console.error("[chat] deleteThread: running check failed", err);
      return false;
    }
    // After the check, so a reload started while it ran can't bring the messages back either.
    latestReload.delete(threadId);
    const wasActive = get().activeChatThreadId === threadId;
    const deletedThread = get().chatThreads.find((t) => t.id === threadId);
    // Abort any live loop for this thread before deleting — otherwise
    // PersistenceCoordinator stays "live" and the next prompt on a new
    // thread can race with the still-preparing old session (chat-Z... while live)
    try {
      sessionClient.abort(`chat-${threadId}`).catch(() => {});
    } catch {}
    set((s) => {
      const { [threadId]: _omit, ...rest } = s.projectedTitles;
      return {
        chatThreads: s.chatThreads.filter((t) => t.id !== threadId),
        chatMessages: s.chatMessages.filter((m) => m.threadId !== threadId),
        projectedTitles: rest,
        ...(wasActive ? { activeChatThreadId: null } : {}),
      };
    });
    if (wasActive) {
      storage.delete(ACTIVE_CHAT_THREAD_KEY);
      // If other threads remain for the same scope, activate the most recent one
      if (deletedThread) {
        const remaining = get().chatThreads;
        const candidates = remaining
          .filter(
            (t) =>
              t.workspaceId === deletedThread.workspaceId &&
              (deletedThread.projectId ? t.projectId === deletedThread.projectId : !t.projectId),
          )
          .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
        if (candidates.length > 0) {
          set({ activeChatThreadId: candidates[0].id });
          storage.set(ACTIVE_CHAT_THREAD_KEY, candidates[0].id);
        }
      }
    }
    get().persist();
    ipc((e) => e.chat.deleteThread(threadId));
    return true;
  },

  renameThread(threadId, title) {
    const trimmed = title.trim();
    if (!trimmed) return;
    // Optimistic update — projected title wins immediately, and SQLite is
    // updated via the sessionTitle service (which pins kind:'user').
    bumpTitleRevision(threadId);
    set((s) => ({
      chatThreads: s.chatThreads.map((t) =>
        t.id === threadId ? { ...t, title: trimmed || undefined, updatedAt: now() } : t
      ),
      projectedTitles: { ...s.projectedTitles, [threadId]: trimmed || null },
    }));
    get().persist();
    // Pin via engine's sessionTitle.rename (kind:'user' — stops auto-titling).
    // Chat-only: coding sessions are not auto-titled in phase 1.
    ipcAwait((e) => e.session.renameTitle(threadId, trimmed));
    // Also keep SQLite index row in sync (SQLite is the thread-list fallback).
    const thread = get().chatThreads.find((t) => t.id === threadId);
    if (thread) ipc((e) => e.chat.upsertThread({ ...toUpsertInput(thread), title: trimmed || undefined }));
  },

  createNewThread(workspaceId, projectId) {
    return saveThread(set, get, buildThread(workspaceId, projectId));
  },

  keepThread(threadId, workspaceId, projectId, title) {
    const existing = get().chatThreads.find((t) => t.id === threadId);
    if (existing) return existing;
    return saveThread(set, get, { ...buildThread(workspaceId, projectId), id: threadId, title });
  },

  async reloadThreadMessages(threadId) {
    // Only the latest reload of a thread applies: an earlier one that answers last is stale.
    const token = ++reloadToken;
    latestReload.set(threadId, token);
    const res = await ipcResult((e) => e.chat.sessionMessages(threadId));
    if (latestReload.get(threadId) !== token) return;
    latestReload.delete(threadId);
    if ("error" in res) return;
    const rows = (unwrapSessionPayload(res.data).messages as ChatMessage[])
      .filter((m) => !(m.role === "assistant" && !m.content?.trim() && !m.reasoning?.trim() && String(m.id).includes("-trailing")))
      .map((m) => ({ ...m, threadId }));
    set((s) => ({ chatMessages: [...s.chatMessages.filter((m) => m.threadId !== threadId), ...rows] }));
  },

  async compactChatThread(threadId) {
    const messages = get().chatMessages.filter((m) => m.threadId === threadId);
    const notice = (content: string) => set((s) => ({ chatMessages: [...s.chatMessages, { id: id(), threadId, role: "system", content, createdAt: now() }] }));
    if (messages.length < 4) {
      notice("Nothing to summarise yet.");
      return;
    }
    const aiConfig = get().aiConfig;

    const tempId = id();
    const tempMsg: ChatMessage = {
      id: tempId,
      threadId,
      role: "system",
      content: "Summarising earlier conversation…",
      createdAt: now(),
    };
    set((s) => ({ chatMessages: [...s.chatMessages, tempMsg] }));

    // Session-as-truth compaction: the electron handler runs engine's compactNow,
    // which rewrites the thread's engine session surface (a summary `replace` node).
    // We then re-read the thread from the session log so the compacted history
    // (summary node + retained tail) replaces the in-memory transcript.
    const result = await ipcResult((e) => e.chat.compactThread({
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      threadId,
      config: {
        provider: aiConfig.provider,
        baseUrl: aiConfig.baseUrl,
        model: aiConfig.model,
        apiKey: aiConfig.apiKey,
        apiMode: aiConfig.savedProviders?.find((p) => p.id === aiConfig.activeProviderId)?.apiMode ?? "completions",
      },
    }));

    // Drop the placeholder regardless of outcome.
    set((s) => ({ chatMessages: s.chatMessages.filter((m) => m.id !== tempId) }));

    if ("error" in result) notice(`Couldn't summarise the conversation: ${result.error}`);
    else if (!result.data.compacted) notice("Nothing to summarise yet.");
    else {
      // Reload this thread's messages from the (now compacted) engine session log so
      // the summary node + retained tail render, and the thread persists across
      // reload (session is the source of truth). Replace only THIS thread's
      // messages to avoid disturbing other threads' in-memory state.
      try {
        const sessRes = await ipcResult((e) => e.chat.sessionMessages(threadId));
        if ("error" in sessRes) throw new Error(sessRes.error);
        const fresh = sessRes.data.messages;
        const usage = sessRes.data.usage;

        set((s) => ({
          chatMessages: [...s.chatMessages.filter((m) => m.threadId !== threadId), ...fresh],
          chatThreads: s.chatThreads.map((t) => (t.id === threadId ? { ...t, lastUsage: (usage as ChatThread["lastUsage"]) ?? t.lastUsage, updatedAt: now() } : t)),
        }));
        get().persist();
      } catch (err) {
        console.warn("[chat] compact reload failed", err);
      }
    }

  },

  async clearThreadMessages(threadId) {
    latestReload.delete(threadId);
    set((s) => ({
      chatMessages: s.chatMessages.filter((m) => m.threadId !== threadId),
      chatThreads: s.chatThreads.map((t) =>
        t.id === threadId ? { ...t, lastUsage: undefined, updatedAt: now() } : t
      ),
    }));
    get().persist();
    await ipcAwait((e) => e.chat.clearThreadMessages(threadId));
  },

  async clearAllThreads(workspaceId, projectId) {
    const toDelete = get().chatThreads.filter(
      (t) => t.workspaceId === workspaceId && (projectId ? t.projectId === projectId : true)
    );
    const ids = new Set(toDelete.map((t) => t.id));
    // Authoritative running check — refuse the whole clear if any turn is live.
    // Fail closed: any failed check cancels the whole clear.
    try {
      const states = await Promise.all([...ids].map((id) => sessionClient.isRunning(`chat-${id}`)));
      if (states.some((st) => st?.running)) return;
    } catch (err) {
      console.error("[chat] clearAllThreads: running check failed", err);
      return;
    }
    // A reload still in flight for one of these must not bring its messages back.
    for (const id of ids) latestReload.delete(id);
    const removedMessages = get().chatMessages.filter((m) => ids.has(m.threadId));
    set((s) => {
      const nextTitles: Record<string, string | null> = { ...s.projectedTitles };
      for (const id of ids) delete nextTitles[id];
      return {
        chatThreads: s.chatThreads.filter((t) => !ids.has(t.id)),
        chatMessages: s.chatMessages.filter((m) => !ids.has(m.threadId)),
        projectedTitles: nextTitles,
        activeChatThreadId: ids.has(s.activeChatThreadId ?? "") ? null : s.activeChatThreadId,
      };
    });
    get().persist();
    // Clear last-active pointer if it was one of the deleted threads
    if (ids.has(storage.get<string>(ACTIVE_CHAT_THREAD_KEY) ?? "")) {
      storage.delete(ACTIVE_CHAT_THREAD_KEY);
    }
    // Only the threads cleared here: one kept into this scope since (a Today chat) stays.
    try {
      await ipcData((e) => e.chat.clearAllThreads(workspaceId, projectId ?? undefined, [...ids]));
    } catch (err) {
      // Nothing was deleted: put the threads back, so they're still listed and a second clear reaches them.
      console.error("[chat] clearAllThreads failed", err);
      set((s) => {
        const present = new Set(s.chatThreads.map((t) => t.id));
        return {
          chatThreads: [...s.chatThreads, ...toDelete.filter((t) => !present.has(t.id))],
          chatMessages: [...s.chatMessages, ...removedMessages.filter((m) => !present.has(m.threadId))],
        };
      });
      get().persist();
      return;
    }
    // Create a fresh empty thread so the panel doesn't stay in a null-thread state
    if (workspaceId) {
      const next = get().getOrCreateThread(workspaceId, projectId);
      set({ activeChatThreadId: next.id });
      storage.set(ACTIVE_CHAT_THREAD_KEY, next.id);
    }
  },

  setThreadUsage(threadId, usage) {
    set((s) => ({
      chatThreads: s.chatThreads.map((t) =>
        t.id === threadId ? { ...t, lastUsage: usage } : t
      ),
    }));
    get().persist();
  },
});
