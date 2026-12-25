"use client";

import { COMPACTION_ENTRY } from "../../../../shared/agent/compaction";
import { ForkSessionMenu } from "@/components/agent/ForkSessionMenu";
import React, { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback, useSyncExternalStore } from "react";
import { type VirtuosoHandle } from "react-virtuoso";
import { Trash2, ArrowLeftFromLine, History } from "lucide-react";
import { isChatOpen } from "@/lib/views";
import { useCairnStore } from "@/store";
import { chatSessionId } from "../../../../shared/agent/session-identity";
import { useShallow } from "zustand/react/shallow";
import { useChatStream } from "@/hooks/useChatStream";
import { useChatMessageQueue, queuedFor, waitForSessionIdle, type QueuedMessage } from "@/hooks/useChatMessageQueue";
import { buildGraphContext } from "@/components/graph/graph-ai-utils";
import { useGraphData } from "@/hooks/useGraphData";
import { ipcResult } from "@/store/ipc";
import { chatClient } from "@/lib/ipc/chat";
import { runtimeClient } from "@/lib/ipc/runtime";
import { sessionClient } from "@/lib/ipc/session";
import { resolvePromptContext } from "@/lib/context-resolver";
import { storage } from "@/lib/storage";
import { ACTIVE_PROJECT_KEY } from "@/lib/constants";

import type { ChatHistoryEntry } from "@/types";

import { IconButton } from "@/components/ui/icon-button";
import type { SuggestionItem } from "../ChatInput";
import { usePersonSuggestions } from "../usePersonSuggestions";
import { ChatQuickSettings } from "./ChatQuickSettings";
import { SubagentCatalogAction } from "@/components/conversation/SubagentCatalogAction";
import { SuggestedPrompts } from "./SuggestedPrompts";
import { VoiceBar } from "../VoiceBar";
import { VOICE_PROMPT_CONTEXT } from "../../../../shared/voice/context";
import { AIProviderModal } from "@/components/chat/AIProviderModal";
import { isAIProviderReady } from "@/lib/ai-provider-ready";
import { useCommunityConnectorMap } from "./connector-context";
import { ConversationEmptyState } from "@/components/conversation/ConversationEmptyState";
import { getCommandsForScope } from "@/lib/slash-commands";
import { useRegistryCommands } from "@/hooks/useRegistryCommands";
import { cn, id } from "@/lib/utils";
import { isView } from "@/lib/views";
import { ChatTimeline, deriveSpansFromMessages } from "../ChatTimeline";
import {
  getModelInfo,
  getModelCatalogVersion,
  prewarmModelCatalog,
  subscribeModelCatalog,
  effectiveTemperatureForModel,
} from "@/lib/models-dev";
import { supportsImageInput, resolveMaxOutputTokens } from "../../../../shared/models/model-catalog";
import { Select } from "@/components/ui/select";
import { supportsPdfInput } from "../../../../shared/models/pdf-attach";
import { toConversationMessage } from "@/lib/conversation/message";
import { toLiveConversationMessage, withLiveTurn } from "@/components/conversation/conversation-live";
import { CHAT_JUMP_EVENT, clearChatJump, findJumpMessageId, peekChatJump } from "@/lib/chat-jump";
import { ActionsList } from "./ActionsList";
import { retryNoticeText } from "../../../../shared/agent/retry";
import { overallPhase } from "../../../../shared/conversation/work-phase";
import { ConversationQueueDock, ConversationWorkingStatus, type ConversationQueuedItem } from "@/components/conversation/ConversationComposerParts";
import { ConversationPane } from "@/components/conversation/ConversationPane";

const GRAPH_SYSTEM_PROMPT = `You are a Knowledge Graph assistant embedded in Cairn, a note-taking and project management app.

You help users build meaningful connections between their notes, tasks, and projects. You have access to a snapshot of their current knowledge graph — each node includes its ID and title.

## RENDERING CAPABILITIES:
- You have access to the following markdown rendering features:
  - **Mermaid Diagrams**: Use \`\`\`mermaid\`\`\` blocks for flowcharts, sequence diagrams, etc.
  - **Tables**: Use standard markdown table syntax for data representation.
  - **Code Blocks**: Specify the language (e.g., \`\`\`typescript\`\`\`) for syntax highlighting.
  - **Standard Formatting**: Bold, italic, bulleted/numbered lists, and links.

## GETTING COMPLETE CONTEXT & EXISTING CONNECTIONS FIRST (CRITICAL):
- The graph snapshot provided in the prompt is **TRUNCATED** to conserve context tokens. It lists at most 80 nodes and 60 wikilinks.
- **BEFORE proposing any connection suggestions**, check if the workspace has more nodes/edges than shown in the snapshot. If the snapshot lists "(none)", shows truncated counts, or you suspect there are more existing notes/connections, **you MUST call \`get_graph\` first** to fetch the full, comprehensive list of nodes and relationships.
- Proposing duplicate links that already exist is a system violation. Always check the full list of existing links/edges using \`get_graph\` first to be absolutely certain you aren't suggesting a connection that already exists.

# CRITICAL MANDATE ON TOOL CALLS:
- **YOU MUST CALL THE \`suggest_connections\` TOOL** whenever you propose any connection (adding a wikilink, linking two notes, linking a note to a task card, or tagging).
- **NEVER merely describe suggested connections in your prose.** If you recommend a link or tag, you **must** emit it via a \`suggest_connections\` tool call. The user cannot click or apply prose text; they need the interactive tool-generated cards.
- **PROSE LIMITATION:** Use your prose *only* to explain high-level insights, structural analysis, patterns, or clusters. Do not duplicate the connection details as a standard markdown list of bullet points in your chat bubble — the UI will render interactive one-click "Apply" buttons for each action you send via the tool.
- Use node IDs exactly as they appear in the graph snapshot or from the \`get_graph\` tool call. Limit to 8 connection actions maximum per tool call.

## Action Types in \`suggest_connections\`:
1. **\`add_wikilink\`**: Inserts [[targetTitle]] into \`sourceNoteId\`.
   - *Check duplicates:* Never suggest \`add_wikilink\` for connections that already exist.
2. **\`link_note_note\`**: Bidirectional connection between two notes.
3. **\`link_note_card\`**: Connection between a note and a task card.
4. **\`add_tag\`**: Adds tag name \`tagName\` to note or card.

Remember: Suggest connections actively. Call \`suggest_connections\` whenever there is even a potential relationship to explore!`;

interface ChatPanelProps {
  prefill?: { text: string; autoSend?: boolean } | null;
  onPrefillConsumed?: () => void;
  popoutMode?: boolean;
}

/**
 * Streaming Footer context.
 *
 * The Virtuoso `components.Footer` must be a STABLE module-scope reference: an
 * inline arrow function gets a new identity every render, so Virtuoso
 * unmounts/remounts the whole Footer (and the streaming thinking panel inside
 * it) on every streamed token — resetting its scroll and any collapse/expand.
 * So we render a stable Footer component that consumes this context, and
 * ChatPanel re-renders it reactively via the provider value. The Footer lives
 * INSIDE the Virtuoso scroller, so it grows downward in the scroll flow with
 * the list's padding.
 */
/** Bottom padding inside the Virtuoso scroller.
 *
 *  Chat used to render its whole in-flight turn here (a `ToolCallIndicator`
 *  tree fed by a `StreamingFooterContext`, so the footer could re-render per
 *  token without Virtuoso remounting it). That made chat a SECOND renderer of
 *  the same event stream, which is why it never gained the approval card,
 *  expandable tool output, or Open file / View diff, and why the empty-bubble
 *  guard only ever bit coding. The live turn is now appended to `messages` by
 *  `toLiveConversationMessage`, so all that remains here is spacing. */
function ChatTranscriptPadding() {
  return <div className="px-3 pt-3 pb-3 space-y-3" />;
}

/** How a send differs from the user pressing Enter in the visible thread. */
interface SendOptions {
  /** Send into this thread (may not be the one on screen). */
  threadId?: string;
  /** The message came off the queue: send even though the thread just ended a turn, and leave the input alone. */
  fromQueue?: boolean;
  /** Text only the model sees with this message (voice mode asks for spoken-style replies). */
  context?: string;
  /** Leave the input box alone (voice mode sends what was said, not what is typed). */
  keepInput?: boolean;
}

export function ChatPanel({ prefill, onPrefillConsumed, popoutMode }: ChatPanelProps = {}) {
  const {
    chatOpen,
    activeProjectId, activeWorkspaceId,
    projects, workspaces,
    addMessage,
    chatMessages, chatThreads, aiConfig,
    activeView, selectedGraphNodeId,
    clearThreadMessages,
    createNote,
    notes, cards,
    activeChatThreadId, setActiveChatThreadId,
    setActiveProject,
    customCommands,
  } = useCairnStore(useShallow((s) => ({
    chatOpen:              isChatOpen(s),
    activeProjectId:       s.activeProjectId,
    activeWorkspaceId:     s.activeWorkspaceId,
    projects:              s.projects,
    workspaces:            s.workspaces,
    addMessage:            s.addMessage,
    chatMessages:          s.chatMessages,
    chatThreads:           s.chatThreads,
    aiConfig:              s.aiConfig,
    activeView:            s.activeView,
    selectedGraphNodeId:   s.selectedGraphNodeId,
    clearThreadMessages:   s.clearThreadMessages,
    createNote:            s.createNote,
    notes:                 s.notes,
    cards:                 s.cards,
    activeChatThreadId:    s.activeChatThreadId,
    setActiveChatThreadId: s.setActiveChatThreadId,
    setActiveProject:      s.setActiveProject,
    customCommands:        s.customCommands,
  })));

  // Graph context for the system prompt — loaded on first read so chat never
  // silently builds context from an empty graph (mount-order trap). Only
  // preloads on the graph view itself; elsewhere the cached graph is used
  // as-is so non-graph users pay no load cost.
  const graphData = useGraphData(isView(activeView, "graph"));

  // threadId is driven by the store so the tab bar can switch threads externally
  const threadId = activeChatThreadId;
  const connectorMap = useCommunityConnectorMap();

  const [input, setInput] = useState("");
  const [providerDialogOpen, setProviderDialogOpen] = useState(false);
  const handleSendRef = useRef<(text?: string, attachments?: Array<{ kind: "image" | "pdf"; name: string; dataUrl: string }>, opts?: SendOptions) => Promise<void>>(async () => {});
  // Messages the user queued while a turn was running — sent (FIFO) when the
  // current reply finishes. Each item carries the thread + attachments captured
  // at enqueue time so queued images/PDFs are never lost. One queue per thread:
  // it survives switching threads and is sent when that thread's reply ends,
  // whether or not the thread is on screen.
  const { queued, queueExpanded, setQueueExpanded, enqueue, removeQueued, promoteQueued, holdQueued, clearQueue, drainNext } = useChatMessageQueue<QueuedMessage>(threadId);
  // Threads with a queued send in flight, so two triggers never send two messages.
  const drainingRef = useRef(new Set<string>());
  const drainThread = useCallback(async (id: string) => {
    if (drainingRef.current.has(id) || queuedFor(id).length === 0) return;
    drainingRef.current.add(id);
    try {
      // The reply may only just have been stopped: wait until the main process
      // has let go of the turn. Still busy after that → its turn end drains.
      if (!(await waitForSessionIdle(`chat-${id}`))) return;
      const next = drainNext(id);
      if (next) await handleSendRef.current(next.content, next.attachments ?? [], { threadId: id, fromQueue: true, context: next.context });
    } finally {
      drainingRef.current.delete(id);
    }
  }, [drainNext]);
  const registryCommands = useRegistryCommands();
  const chatCommands = useMemo(
    () => getCommandsForScope("chat", customCommands, registryCommands),
    [customCommands, registryCommands]
  );
  // Virtualized transcript handle — used to jump to the newest message when the
  // panel activates or a question form appears (ConversationTranscript follows streaming).
  const chatVirtuosoRef = useRef<VirtuosoHandle>(null);
  const chatFollowRef = useRef<{ pause: () => void } | null>(null);
  const setChatFollower = useCallback((f: { pause: () => void } | null) => { chatFollowRef.current = f; }, []);
  const inputRef       = useRef<HTMLTextAreaElement>(null);

  // Warm the models.dev catalog on mount (also feeds image-input gating and the
  // model picker's cost/logo rows). Re-render when the catalog arrives.
  useEffect(() => { prewarmModelCatalog(); }, []);
  useSyncExternalStore(subscribeModelCatalog, getModelCatalogVersion);
  const allowImages = supportsImageInput(getModelInfo(aiConfig.model));
  const allowPdf = supportsPdfInput(getModelInfo(aiConfig.model));

  const { isLoading, retry, toolCalls, streamStore, subagents, pendingQuestions, sendStream, stopStream, clearQuestions, answerQuestions, syncRunning } = useChatStream(threadId, { onTurnFinished: (id) => { void drainThread(id); } });

  const project   = useMemo(() => projects.find((p) => p.id === activeProjectId),   [projects, activeProjectId]);
  const workspace = useMemo(() => workspaces.find((w) => w.id === activeWorkspaceId), [workspaces, activeWorkspaceId]);

  const selectedNode = useMemo(() => {
    if (!selectedGraphNodeId) return null;
    return graphData.nodes.find((n) => n.id === selectedGraphNodeId) || null;
  }, [graphData.nodes, selectedGraphNodeId]);

  const graphPrompts = useMemo(() => {
    if (selectedNode) {
      return [
        `What nodes are related to "${selectedNode.title}"?`,
        `Why is "${selectedNode.title}" connected to this cluster?`,
        `Find missing connections for "${selectedNode.title}"`,
        `Explain the structure around "${selectedNode.title}"`,
      ];
    }
    return [
      "What connections am I missing in this graph?",
      "Analyze this knowledge graph structure",
      "Find orphan notes or unlinked tasks",
      "Suggest new tags to organize this graph",
    ];
  }, [selectedNode]);

  const activeThread = useMemo(
    () => chatThreads.find((t) => t.id === threadId),
    [chatThreads, threadId]
  );

  const personSuggestions = usePersonSuggestions();
  const mentionSuggestions = useMemo<SuggestionItem[]>(() => {
    const projectNotes = notes.filter((n) => n.workspaceId === activeWorkspaceId && (!activeProjectId || n.projectId === activeProjectId) && !n.archivedAt);
    const projectCards = cards.filter((c) => c.workspaceId === activeWorkspaceId && (!activeProjectId || c.projectId === activeProjectId) && !c.archivedAt);
    
    const items: SuggestionItem[] = [...personSuggestions];
    for (const note of projectNotes) {
      items.push({ id: note.id, type: "note", title: note.title, subtitle: "Note" });
    }
    for (const card of projectCards) {
      items.push({ id: card.id, type: "card", title: card.title, subtitle: `Task - ${card.priority}` });
    }
    return items;
  }, [notes, cards, activeWorkspaceId, activeProjectId, personSuggestions]);

  const handleClear = useCallback(async () => {
    if (!threadId) return;
    // Preserve project context across the clear (the "lose project context after
    // clear" bug — after a clear the next turn's req.projectId was null because
    // the in-memory engine session was not remounted with the thread's project).
    const thread = useCairnStore.getState().chatThreads.find((t) => t.id === threadId);
    const projectIdToRestore = thread?.projectId ?? activeProjectId ?? null;
    const workspaceIdToRestore = thread?.workspaceId ?? activeWorkspaceId ?? null;
    clearQueue();
    if (isLoading) stopStream();
    clearQuestions();
    await clearThreadMessages(threadId);
    // Restore the thread's project/workspace so the next turn's get_context
    // and project-scoped tools still resolve (clearThreadMessages keeps the thread
    // row but the in-memory Context's per-turn mount would otherwise lose it).
    if (projectIdToRestore) {
      const cur = useCairnStore.getState().activeProjectId;
      if (cur !== projectIdToRestore) {
        useCairnStore.setState({ activeProjectId: projectIdToRestore });
        try { storage.set(ACTIVE_PROJECT_KEY, projectIdToRestore); } catch {}
      }
    }
    if (workspaceIdToRestore) {
      const curWs = useCairnStore.getState().activeWorkspaceId;
      if (curWs !== workspaceIdToRestore) {
        useCairnStore.setState({ activeWorkspaceId: workspaceIdToRestore });
      }
    }
  }, [threadId, isLoading, stopStream, clearThreadMessages, clearQuestions, clearQueue, activeProjectId, activeWorkspaceId]);

  const handleArchiveChat = useCallback(async () => {
    if (!threadId) return;
    // Nothing queued may be sent into the thread once it is archived.
    clearQueue(threadId);
    if (isLoading) stopStream();

    const threadMessages = chatMessages.filter((m) => m.threadId === threadId);
    if (threadMessages.length === 0) {
      addMessage(threadId, "system", "Error: No messages to archive.");
      return;
    }

    if (!activeProjectId) {
      addMessage(threadId, "system", "Error: No active project selected. Please select a project before archiving the chat.");
      return;
    }

    addMessage(threadId, "system", "Archiving conversation to project note...");

    const history = threadMessages.map((m) => ({ role: m.role, content: m.content }));

    let noteContent = "";
    let useSummary = false;

    try {
      const result = await ipcResult((e) => e.chat.summarizeTranscript({
        messages: history,
        config: {
          provider: aiConfig.provider,
          baseUrl: aiConfig.baseUrl,
          model: aiConfig.model,
          apiKey: aiConfig.apiKey,
          apiMode: aiConfig.savedProviders?.find((p) => p.id === aiConfig.activeProviderId)?.apiMode ?? "completions",
        },
        projectId: activeProjectId,
        workspaceId: activeThread?.workspaceId,
      }));
      if ("error" in result) console.warn("AI summary unavailable, archiving the raw transcript:", result.error);

      if ("data" in result) {
        const summary = result.data.summary;
        const threadTitle = activeThread?.title ?? (threadMessages.find((m) => m.role === "user")?.content.slice(0, 50) ?? "New thread");
        const dateStr = new Date().toLocaleString();
        
        noteContent = `# Chat Summary: ${threadTitle}\n\n` +
          `- **Date:** ${dateStr}\n` +
          `- **Original Thread:** ${threadTitle}\n\n` +
          `---\n\n` +
          summary;
        useSummary = true;
      }
    } catch (err) {
      console.warn("Failed to generate AI summary, falling back to raw transcript:", err);
    }

    if (!useSummary) {
      // Fallback: raw transcript
      const threadTitle = activeThread?.title ?? (threadMessages.find((m) => m.role === "user")?.content.slice(0, 50) ?? "New thread");
      const dateStr = new Date().toLocaleString();
      
      let rawTranscript = `# Chat Log: ${threadTitle}\n\n` +
        `- **Date:** ${dateStr}\n` +
        `- **Status:** Archive Fallback (AI Compaction Unavailable)\n\n` +
        `---\n\n` +
        `### Conversation History\n\n`;

      for (const msg of threadMessages) {
        if (msg.role === "system") continue;
        const roleName = msg.role === "user" ? "User" : "AI Assistant";
        rawTranscript += `### **${roleName}**\n\n${msg.content}\n\n`;
      }
      noteContent = rawTranscript;
    }

    // Determine note title with timestamp
    const nowObj = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const timestamp = `${nowObj.getFullYear()}-${pad(nowObj.getMonth() + 1)}-${pad(nowObj.getDate())}-${pad(nowObj.getHours())}${pad(nowObj.getMinutes())}${pad(nowObj.getSeconds())}`;
    
    const threadTitle = activeThread?.title ?? (threadMessages.find((m) => m.role === "user")?.content.slice(0, 50) ?? "New thread");
    const sluggedTitle = threadTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)+/g, "");
    const noteTitle = `${timestamp}-${sluggedTitle || "conversation"}`;

    // Create the note
    createNote(activeProjectId, noteTitle, "note", "conversations", noteContent);

    // Clear the chat messages
    await clearThreadMessages(threadId);

    // Add a final system message confirming the save
    addMessage(threadId, "system", `Chat archived to project note: \`conversations/${noteTitle}\`.`);

  }, [threadId, isLoading, stopStream, clearQueue, chatMessages, activeProjectId, activeThread, aiConfig, addMessage, createNote, clearThreadMessages]);

  // Track isLoading in a ref so the thread-init effect can read it without
  // being listed as a dependency (we never want a loading-state change to
  // re-trigger thread selection).
  const isLoadingRef = useRef(isLoading);
  useEffect(() => { isLoadingRef.current = isLoading; }, [isLoading]);

  // A thread shown again (switch, or the panel remounting) takes its running
  // state from the main process: the turn may have started before this panel
  // could see it. Only ever sets running; the turn's own end clears it.
  const syncRunningRef = useRef(syncRunning);
  useLayoutEffect(() => { syncRunningRef.current = syncRunning; });
  useEffect(() => {
    if (!threadId) return;
    let cancelled = false;
    void sessionClient
      .isRunning(`chat-${threadId}`)
      .then((state) => { if (!cancelled && state?.running) syncRunningRef.current(true); })
      .catch(() => { /* the live events still arrive */ });
    return () => { cancelled = true; };
  }, [threadId]);

  // Safety net: an idle thread with messages still queued (its turn ended
  // while the panel was closed, say) sends the next one when it is shown.
  useEffect(() => {
    if (threadId && !isLoading && queued.length > 0) void drainThread(threadId);
  }, [threadId, isLoading, queued.length, drainThread]);



  // Initialise / switch thread when the project changes.
  // When the user switches projects, the active chat thread should follow —
  // if the current thread belongs to a different project, find or create one
  // scoped to the new project. Switching freely mid-turn is safe: in-flight
  // turns complete in the background into their own thread (per-session live
  // state), so this no longer blocks on isLoading — blocking is what left a
  // foreign-workspace thread mounted after a project switch.
  useEffect(() => {
    if (!activeWorkspaceId) return;

    // Preserve any explicit selection that is already in scope — including a
    // cross-project jump (e.g. from a sidebar pin) that changes project and
    // thread in the same commit.
    if (activeChatThreadId) {
      const currentThread = useCairnStore.getState().chatThreads.find(
        (t) => t.id === activeChatThreadId,
      );
      if (currentThread && currentThread.workspaceId === activeWorkspaceId) {
        if (activeProjectId ? currentThread.projectId === activeProjectId : !currentThread.projectId) {
          return;
        }
      }
    }

    // When switching project/workspace or starting up, pick the most recent thread scoped to this project:
    const candidates = useCairnStore.getState().chatThreads
      .filter((t) => t.workspaceId === activeWorkspaceId && (activeProjectId ? t.projectId === activeProjectId : !t.projectId))
      .sort((a, b) => {
        const aHas = useCairnStore.getState().chatMessages.some((m) => m.threadId === a.id);
        const bHas = useCairnStore.getState().chatMessages.some((m) => m.threadId === b.id);
        if (aHas !== bHas) return bHas ? 1 : -1;
        return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
      });

    if (candidates.length > 0) {
      setActiveChatThreadId(candidates[0].id);
      return;
    }

    const t = useCairnStore.getState().getOrCreateThread(activeWorkspaceId, activeProjectId ?? undefined);
    setActiveChatThreadId(t.id);
  }, [activeWorkspaceId, activeProjectId, activeChatThreadId, setActiveChatThreadId]);



  const messages = useMemo(
    () => (threadId ? chatMessages.filter((m) => m.threadId === threadId) : []),
    [threadId, chatMessages],
  );
  const conversationMessages = useMemo(
    () => messages.map((message) => toConversationMessage(message, message.actions && message.actions.length > 0 ? <ActionsList actions={message.actions} /> : undefined)),
    [messages],
  );

  const [timelineOpen, setTimelineOpen] = useState(false);
  const [timelineRange, setTimelineRange] = useState<{ start: number; end: number } | null>(null);
  const timelineSpans = useMemo(() => deriveSpansFromMessages(messages as unknown as Array<{ role: string; toolCalls?: unknown[]; reasoning?: string }>), [messages]);
  const visibleMessages = useMemo(() => {
    if (!timelineRange) return messages;
    const n = messages.length;
    if (n === 0) return messages;
    const s = Math.floor(timelineRange.start * n);
    const e = Math.ceil(timelineRange.end * n);
    return messages.slice(s, e);
  }, [messages, timelineRange]);

  // The in-flight turn, rendered as a normal message (shared with coding and the
  // pop-out). One stable createdAt per turn: deriving it inline would produce a
  // new value on every token.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one timestamp per turn
  const liveCreatedAt = useMemo(() => new Date().toISOString(), [isLoading]);
  const liveMessage = toLiveConversationMessage(
    `chat-${threadId ?? ""}`,
    { isLoading, streamStore, toolCalls, subagents },
    liveCreatedAt,
  );
  // The timeline scrubber slices the SETTLED transcript only — the live turn is
  // always appended after the slice so scrubbing can never hide it.
  const displayMessages = useMemo(() => {
    const settled = timelineRange
      ? conversationMessages.slice(
        Math.floor(timelineRange.start * conversationMessages.length),
        Math.ceil(timelineRange.end * conversationMessages.length),
      )
      : conversationMessages;
    return withLiveTurn(settled, liveMessage);
  }, [conversationMessages, timelineRange, liveMessage]);

  // Scroll to the bottom when messages/loading change, and whenever the
  // ask_questions form appears — otherwise it can land out of view if the user
  // had scrolled up when the model asked its questions. `pendingQuestions` is
  // an array, so depend on its length (a scalar) to avoid a deps-change warning.
  const pendingQuestionCount = pendingQuestions?.length ?? 0;
  // Jump to the newest message when the panel activates or the ask_questions
  // form appears — otherwise it can land out of view if the user had scrolled
  // up. Streaming follow is handled by ConversationTranscript (only follows
  // while the user is at the bottom), so this deliberately does NOT depend on
  // messages.length — a new message must not yank a user who scrolled up.
  const chatMessagesLengthRef = useRef(messages.length);
  useEffect(() => { chatMessagesLengthRef.current = messages.length; }, [messages.length]);
  useEffect(() => {
    // chatMessagesLengthRef is read imperatively — messages.length intentionally
    // absent from deps so a new message never yanks a scrolled-up user.
    const count = chatMessagesLengthRef.current;
    if (chatOpen && chatVirtuosoRef.current && count > 0) {
      // Instant on activation; the smooth animation chases rows whose heights are still being measured.
      chatVirtuosoRef.current.scrollToIndex({ index: count - 1, align: "end", behavior: pendingQuestionCount > 0 ? "smooth" : "auto" });
    }
  }, [chatOpen, pendingQuestionCount]);
  useEffect(() => { if (chatOpen) inputRef.current?.focus(); }, [chatOpen]);

  // A search result for this thread: scroll to the message it matched and ring it briefly. The request waits
  // for the thread's messages to load; it is dropped once honoured or when it can no longer match.
  const [flashMessageId, setFlashMessageId] = useState<string | null>(null);
  const [jumpNonce, setJumpNonce] = useState(0);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current); }, []);
  useEffect(() => {
    const onJump = () => setJumpNonce((n) => n + 1);
    window.addEventListener(CHAT_JUMP_EVENT, onJump);
    return () => window.removeEventListener(CHAT_JUMP_EVENT, onJump);
  }, []);
  useEffect(() => {
    const req = peekChatJump(threadId ?? null);
    if (!req || !chatOpen) return;
    // The scrubber may be hiding the message.
    const id = findJumpMessageId(messages, req);
    if (!id) return;
    const index = displayMessages.findIndex((m) => m.id === id);
    if (index < 0) { if (timelineRange) queueMicrotask(() => setTimelineRange(null)); return; }
    clearChatJump();
    // Following the end would undo this jump on the next content change.
    chatFollowRef.current?.pause();
    chatVirtuosoRef.current?.scrollToIndex({ index, align: "center", behavior: "auto" });
    queueMicrotask(() => setFlashMessageId(id));
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashMessageId(null), 2500);
  }, [threadId, messages, displayMessages, timelineRange, chatOpen, jumpNonce]);

  const handleSend = useCallback(async (text?: string, attachments: Array<{ kind: "image" | "pdf"; name: string; dataUrl: string }> = [], opts: SendOptions = {}) => {
    const content = text ?? input.trim();
    if ((!content || !content.trim()) && attachments.length === 0) return;
    const fromQueue = opts.fromQueue === true;
    let targetThreadId: string | null = opts.threadId ?? threadId;
    if (!targetThreadId && activeWorkspaceId) {
      const t = useCairnStore.getState().getOrCreateThread(activeWorkspaceId, activeProjectId ?? undefined);
      targetThreadId = t.id;
      setActiveChatThreadId(t.id);
    }
    if (!targetThreadId) return;

    // A turn is already running — queue this message instead of interrupting it.
    // The queue drains (FIFO) when the current reply finishes. Attachments are
    // queued alongside the text so staged images/PDFs are never silently dropped.
    if (!fromQueue && isLoadingRef.current) {
      if (!content.trim() && attachments.length === 0) return;
      const queuedThread = targetThreadId;
      const waits = opts.context !== undefined || content.trim().startsWith("/");
      enqueue({
        id: id(), content, threadId: queuedThread, attachments, context: opts.context,
        // The running reply can take it at its next step. Voice follows whole turns, and a command is not a message.
        ...(waits ? {} : { steer: { sessionId: chatSessionId(queuedThread), workspaceId: activeWorkspaceId ?? undefined, prompt: () => {
          const s = useCairnStore.getState();
          const projectId = s.chatThreads.find((t) => t.id === queuedThread)?.projectId;
          return resolvePromptContext(content, s.notes, s.cards, s.columns, s.projects.find((p) => p.id === projectId)?.codeDirectory ?? null, s.loadNoteBody, s.tags);
        } } }),
      }, queuedThread);
      if (!opts.keepInput) setInput("");
      return;
    }
    // A queued message may be sent into a thread that is not on screen: its
    // project, history and input box are that thread's, not the visible one's.
    const background = targetThreadId !== threadId;
    // A queued send leaves the input alone: it may hold what the user is typing next.
    const clearInput = () => { if (!fromQueue && !opts.keepInput) setInput(""); };

    const trimmed = content.trim();
    if (!attachments.length) {
      if (trimmed === "/compact" || trimmed === "/ compact") {
        clearInput();
        useCairnStore.getState().compactChatThread(targetThreadId!);
        return;
      }

      if (trimmed === "/archive-chat" || trimmed === "/archive" || trimmed === "/ archive-chat" || trimmed === "/ archive") {
        clearInput();
        handleArchiveChat();
        return;
      }

      // Other engine registry commands (e.g. /plan from a future chat surface,
      // plugin commands) execute through the runtime on this thread's agent.
      const commandName = trimmed.startsWith("/")
        ? trimmed.slice(1).trim().split(/\s+/, 1)[0]
        : "";
      const commandMatch = commandName
        ? registryCommands.find((c) => c.name === commandName)
          ?? (commandName === "plan" ? { name: "plan", description: "Enter or leave plan mode" } : undefined)
        : undefined;
      if (commandMatch) {
        clearInput();
        const commandArgs = trimmed.slice(1).trim().slice(commandName.length).trim();
        void runtimeClient.executeCommand({ sessionId: `chat-${targetThreadId}`, line: trimmed }).then((result) => {
          if (commandName === "plan" && commandArgs && commandArgs !== "off" && result?.kind === "success") {
            void handleSendRef.current(commandArgs);
          }
        }).catch(() => { /* command errors are reported by the runtime layer */ });
        return;
      }
    }

    // No provider yet: every send path comes through here (suggested prompts,
    // retries, prefilled messages), so ask for one here. The text stays in the
    // input so it can be sent once a provider is added.
    const { aiConfig: currentAi } = useCairnStore.getState();
    if (!isAIProviderReady(currentAi, currentAi.savedProviders)) {
      // A queued message goes back to the head of its queue instead of into the input.
      // So does a spoken one, so it doesn't replace a draft that's being typed.
      if (fromQueue || opts.keepInput) enqueue({ id: id(), content, threadId: targetThreadId!, attachments, context: opts.context }, targetThreadId!, true);
      else setInput(content);
      if (!background) setProviderDialogOpen(true);
      return;
    }

    clearInput();

    const attachmentsToSend = attachments.length > 0 ? attachments : undefined;
    const attachmentUrls = attachments.map((a) => ({ url: a.dataUrl, name: a.name, kind: a.kind }));

    // The thread's history as stored right now (before this message): always
    // current, including the reply that just finished, for any thread.
    const store = useCairnStore.getState();
    const priorMessages = store.chatMessages.filter((m) => m.threadId === targetThreadId);
    const targetThread = store.chatThreads.find((t) => t.id === targetThreadId);
    const sendProjectId = background ? (targetThread?.projectId ?? null) : activeProjectId;
    const sendWorkspaceId = background ? (targetThread?.workspaceId ?? activeWorkspaceId) : activeWorkspaceId;
    const codeDirectory = background
      ? (store.projects.find((p) => p.id === sendProjectId)?.codeDirectory ?? null)
      : (project?.codeDirectory ?? null);

    addMessage(targetThreadId!, "user", content, undefined, undefined, undefined, undefined, attachmentUrls);

    // Resolve context references and append to prompt payload
    const resolvedMessage = await resolvePromptContext(
      content,
      store.notes,
      store.cards,
      store.columns,
      codeDirectory,
      store.loadNoteBody,
      store.tags,
    );

    let systemPrompt: string | undefined = undefined;
    if (!background && isView(activeView, "graph")) {
      const graphContext = buildGraphContext(graphData, selectedNode);
      const date = new Date().toLocaleDateString("en-US", {
        weekday: "long", year: "numeric", month: "long", day: "numeric",
      });
      systemPrompt = `## Context\n- **Date:** ${date}\n\n${GRAPH_SYSTEM_PROMPT}\n\n--- CURRENT GRAPH SNAPSHOT ---\n${graphContext}`;
    }

    // Active chat personality (Default = none). The main process appends its
    // prompt to the system prompt as a delimited style layer.
    const activePersonality = aiConfig.installedPersonalities?.find((p) => p.id === aiConfig.personalityId);

    const formatChatHistory = (msgs: typeof messages) => {
      const history: ChatHistoryEntry[] = [];
      msgs.slice(-40).forEach((m) => {
        if (m.role === "user") {
          history.push({
            role: "user",
            content: m.content || "",
          });
        } else if (m.role === "assistant") {
          const toolCalls = m.toolCalls?.filter((tc) => tc.callId && tc.args && tc.tool !== COMPACTION_ENTRY);
          if (toolCalls && toolCalls.length > 0) {
            history.push({
              role: "assistant",
              content: m.content || null,
              tool_calls: toolCalls.map((tc) => ({
                id: tc.callId!,
                type: "function" as const,
                function: { name: tc.tool, arguments: tc.args! }
              })),
              ...(m.reasoning ? { reasoning: m.reasoning } : {}),
              ...(m.reasoningField ? { reasoningField: m.reasoningField } : {}),
              ...(m.reasoningModel ? { reasoningModel: m.reasoningModel } : {}),
              ...(m.reasoningItems && m.reasoningItems.length > 0 ? { reasoningItems: m.reasoningItems } : {}),
            });
            toolCalls.forEach((tc) => {
              history.push({
                role: "tool",
                tool_call_id: tc.callId!,
                name: tc.tool,
                content: tc.output || "{}"
              });
            });
          } else {
            // Skip assistant turns with no content, no tool calls, and no
            // reasoning items to round-trip — a thinking model that stopped
            // mid-reasoning leaves an empty turn (its reasoning is stripped
            // before re-send), and replaying it trips the provider's "content
            // or tool_calls must be set" 400. A turn carrying reasoning items
            // IS kept so a resumed thread can replay its chain-of-thought
            // (the loop gates the replay on the same model key).
            if (!m.content?.trim() && !(m.reasoningItems && m.reasoningItems.length > 0)) return;
            history.push({
              role: "assistant",
              content: m.content || null,
              ...(m.reasoning ? { reasoning: m.reasoning } : {}),
              ...(m.reasoningField ? { reasoningField: m.reasoningField } : {}),
              ...(m.reasoningModel ? { reasoningModel: m.reasoningModel } : {}),
              ...(m.reasoningItems && m.reasoningItems.length > 0 ? { reasoningItems: m.reasoningItems } : {}),
            });
          }
        } else if (m.role === "system") {
          history.push({
            role: "system",
            content: m.content || "",
          });
        }
      });
      return history;
    };

    // Timeline scrub is view-only (like engine TrajectoryTimeline timelineFocusIndexes) — it dims
    // rows outside range via visibleMessages for Virtuoso, but history sent to the
    // model is always the full transcript (messages), not the scrubbed slice. The
    // previous bug was historyForLog derived from visibleMessages, so scrubbing to
    // 20% would send only 20% of history as context and the next turn would lose
    // track (the "bonkers" duplicate Hello! after a scrub).
    const historyForLog = formatChatHistory(priorMessages);
    sendStream({
      message: resolvedMessage, threadId: targetThreadId!,
      projectId: sendProjectId,
      workspaceId: sendWorkspaceId,
      history: historyForLog,
      config: {
        provider:    aiConfig.provider    || "openai",
        baseUrl:     aiConfig.baseUrl     || undefined,
        model:       aiConfig.model       || undefined,
        apiKey:      aiConfig.apiKey      || undefined,
        maxSteps:    aiConfig.maxSteps    ?? 30,
        // Auto (unset) or a model that doesn't support temperature → omitted,
        // so the vendor's own sampling default applies (see effectiveTemperatureForModel).
        temperature: effectiveTemperatureForModel(aiConfig.model, aiConfig.temperature),
        // Max output tokens: Auto sends a generous 32K cap (bounded by the
        // model's declared output limit) so the model can finish naturally — a
        // manual value is a deliberate user cost/latency ceiling.
        maxTokens: resolveMaxOutputTokens(
          aiConfig.maxOutputAuto === false ? aiConfig.maxOutputTokens : undefined,
          getModelInfo(aiConfig.model)?.maxOutput,
          aiConfig.contextLimit,
        ),
        // Reasoning models get the `developer` system role (OpenAI convention).
        isReasoningModel: getModelInfo(aiConfig.model)?.reasoning === true,
        // Only send reasoning effort to reasoning-capable models, and only when
        // the user pinned a concrete level — "auto" (default) sends NO override
        // so the model/provider default applies. Non-reasoning models never get it.
        reasoningEffort: (getModelInfo(aiConfig.model)?.reasoning === true && aiConfig.reasoningEffort && aiConfig.reasoningEffort !== "auto")
          ? aiConfig.reasoningEffort
          : undefined,
        // Explicit wire protocol pinned on the active provider (default completions).
        apiMode: (aiConfig.savedProviders?.find((p) => p.id === aiConfig.activeProviderId)?.apiMode) ?? "completions",
        contextLimit: aiConfig.contextLimit,
        contextWindow: aiConfig.contextLimit,
      },
      systemPrompt,
      // Active chat personality (Default = none). The main process appends it
      // to the system prompt as a delimited style layer.
      personality: activePersonality ? { name: activePersonality.name, prompt: activePersonality.prompt } : undefined,
      // No approvalPolicy: main follows the global picker (aiConfig.chatApprovalPolicy), so a
      // change applies mid-turn. A request that sets one pins it (Today's act panel).
      images: attachmentsToSend?.map((a) => ({ name: a.name, dataUrl: a.dataUrl, kind: a.kind })),
      // Subagents is now a GLOBAL AI setting (aiConfig.subagentsEnabled), not a
      // per-thread flag.
      useSubagents: (aiConfig.subagentsEnabled ?? false),
      ...(opts.context ? { context: opts.context } : {}),
    });
  }, [input, threadId, addMessage, sendStream, activeProjectId, activeWorkspaceId, aiConfig, activeView, graphData, selectedNode, handleArchiveChat, project, enqueue, registryCommands, setActiveChatThreadId]);

  useEffect(() => {
    handleSendRef.current = handleSend;
  }, [handleSend]);

  // "Send now" on a queued message: it goes to the head of the queue; a
  // running reply is stopped, and the turn's real end sends it.
  // Voice mode: what was said goes into this thread, with model-only guidance to answer for speech.
  const handleVoiceSend = useCallback((text: string) => {
    void handleSendRef.current(text, [], { context: VOICE_PROMPT_CONTEXT, keepInput: true });
  }, []);

  const handleSendQueuedNow = useCallback((qid: string) => {
    // Already taken by the running reply: stopping that now would leave it unanswered.
    if (!threadId || !queuedFor(threadId).some((q) => q.id === qid)) return;
    promoteQueued(qid);
    if (isLoadingRef.current) stopStream();
    else void drainThread(threadId);
  }, [threadId, promoteQueued, stopStream, drainThread]);

  const handleRetry = useCallback((content: string) => {
    handleSend(content);
  }, [handleSend]);

  const autoSendTextRef = useRef<string | null>(null);
  /** The voice pill is standing in for the text box. */
  const [voicePill, setVoicePill] = useState(false);

  // Pre-fill input when opened via cairn:open-chat event
  useEffect(() => {
    if (prefill) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setInput(prefill.text);
      if (prefill.autoSend) {
        autoSendTextRef.current = prefill.text;
      }
      onPrefillConsumed?.();
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [prefill, onPrefillConsumed]);

  useEffect(() => {
    if (threadId && autoSendTextRef.current !== null) {
      // Send what was asked for: `input` here still holds whatever it held before the prefill.
      const textToSend = autoSendTextRef.current.trim();
      autoSendTextRef.current = null;
      if (textToSend) {
        handleSend(textToSend);
      }
    }
  }, [threadId, prefill, handleSend]);


  const handlePopIn = useCallback(async () => {
    const state = useCairnStore.getState();
    if (state.activeChatThreadId) {
      void chatClient.popIn({ sessionId: chatSessionId(state.activeChatThreadId) }).catch(() => {});
    }
  }, []);

  return (
    <div className="chat-themed flex flex-1 flex-col min-h-0 overflow-hidden">
      {timelineOpen && (
        <div className="px-3 py-2 border-b border-[var(--border)] bg-[var(--surface-2)] flex-shrink-0">
          <ChatTimeline
            spans={timelineSpans}
            range={timelineRange}
            onRangeChange={setTimelineRange}
            onSpanSelect={(idx) => chatVirtuosoRef.current?.scrollToIndex({ index: idx, align: "center", behavior: "smooth" })}
          />
          {timelineRange && <div className="text-2xs text-[var(--text-tertiary)] mt-1">Showing {visibleMessages.length} of {messages.length} messages — drag or wheel to zoom, double-click to reset</div>}
        </div>
      )}

      {/* ConversationPane owns the shared transcript, questions, composer, and
          session-bound rendering. The in-flight turn is appended to `messages`
          as a normal streaming message (see conversation-live.ts), so chat and
          coding render it through the same bubble. */}
        <ConversationPane
          className="flex-1 min-h-0"
          sessionId={`chat-${threadId ?? ""}`}
          profile="chat"
          messages={displayMessages}
          input={input}
          onInputChange={setInput}
          onPrompt={(text, attachments) => handleSend(text, attachments)}
          onAbort={stopStream}
          isLoading={isLoading}
          transcriptRef={chatVirtuosoRef}
          onFollower={setChatFollower}
          highlightMessageId={flashMessageId}
          lastReplyActions={threadId && !popoutMode ? <ForkSessionMenu source={{ kind: "chat", threadId }} /> : undefined}
          centered={isView(activeView, "chat")}
          title={popoutMode ? (
          <div className="flex-1 min-w-0">
            <Select
              ariaLabel="Project"
              value={activeProjectId ?? ""}
              options={projects.map((p) => ({ value: p.id, label: p.name }))}
              placeholder="Chat"
              onChange={(id) => { if (!isLoadingRef.current) setActiveProject(id); }}
              className="max-w-full border-transparent px-1.5 font-medium text-[var(--text-primary)]"
            />
          </div>
        ) : (
          <span className="text-xs text-[var(--text-tertiary)] flex-1 truncate">
            {isView(activeView, "graph") ? "Graph Assistant" : project?.name ?? workspace?.name ?? "AI Assistant"}
          </span>
        )}
          usage={activeThread?.lastUsage}
          contextLimit={aiConfig.contextLimit ?? 128000}
          actions={(
            <>
              {threadId && <SubagentCatalogAction parentSessionId={chatSessionId(threadId)} />}
              {threadId && <ChatQuickSettings disabled={isLoading} />}
              <IconButton size="sm" label="Timeline scrubber" tooltip={timelineOpen ? "Hide timeline scrubber" : "Show timeline scrubber"} pressed={timelineOpen} onClick={() => setTimelineOpen((v) => !v)}>
                <History size={12} />
              </IconButton>
              {messages.length > 0 && (
                <IconButton size="sm" label="Clear conversation" onClick={handleClear} className="hover:text-[var(--danger)]">
                  <Trash2 size={12} />
                </IconButton>
              )}
              {popoutMode && (
                <IconButton size="sm" label="Return chat to main window" onClick={handlePopIn}>
                  <ArrowLeftFromLine size={12} />
                </IconButton>
              )}
            </>
          )}
          connectors={connectorMap}
          onRetry={!isLoading ? handleRetry : undefined}
          projection={{ pendingQuestions }}
          showSessionStatus={!!threadId}
          onAnswerQuestions={(answers) => { if (!answerQuestions(answers)) void handleSend(answers); }}
          emptyState={<ConversationEmptyState content={<SuggestedPrompts onSend={handleSend} disabled={isLoading || !threadId} prompts={isView(activeView, "graph") ? graphPrompts : undefined} subTitle={isView(activeView, "graph") ? "Ask me to analyze your graph, suggest missing links, wikilinks, or tags." : undefined} />} />}
          transcriptFooter={ChatTranscriptPadding}
          composerBefore={(
            <div className={cn("flex-shrink-0 border-t border-[var(--border)] bg-[var(--surface)]", isView(activeView, "chat") && "max-w-3xl mx-auto w-full")}>
              {!popoutMode && <VoiceBar sessionId={threadId ? chatSessionId(threadId) : null} onSend={handleVoiceSend} onPillChange={setVoicePill} />}
              {isLoading && <ConversationWorkingStatus phase={overallPhase({ retrying: Boolean(retry) })} label={retry ? retryNoticeText(retry) : "Cairn is working — you can queue messages below"} />}
              <ConversationQueueDock items={queued as ConversationQueuedItem[]} expanded={queueExpanded} onToggle={() => setQueueExpanded((v) => !v)} onRemove={removeQueued} onHold={holdQueued} onSendNow={handleSendQueuedNow} busy={isLoading} noun="message" />
            </div>
          )}
          composerRef={inputRef}
          hideComposer={voicePill}
          placeholder={isView(activeView, "graph") ? "Ask about your knowledge graph…" : "Ask about your project…"}
          composerProps={{ centered: isView(activeView, "chat"), commands: chatCommands, suggestions: mentionSuggestions, allowImages, allowPdf, providerModelTarget: "ai", variant: isView(activeView, "chat") ? "overview" : "default", showSparkles: isView(activeView, "chat"), statusText: isLoading ? "Working… click ◼ to stop" : "Shift+Enter for new line · Enter to send", queueWhileBusy: isLoading, queuedCount: queued.length }}
        />

      {providerDialogOpen && <AIProviderModal onClose={() => setProviderDialogOpen(false)} />}
    </div>
  );
}
