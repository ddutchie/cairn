"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, RefreshCw, Search, Shapes } from "lucide-react";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/utils";
import { showAgentSide } from "@/store/coding-sessions";
import { isView } from "@/lib/views";
import { buildSessionRegistry, type SessionSummary } from "@/lib/session-registry";
import type { SessionKind } from "@/types";
import { useSessionNavigation } from "./useSessionNavigation";
import { useListboxNavigation, sanitizeAriaId } from "@/hooks/useListboxNavigation";
import { useSessionRunningIds } from "@/hooks/useSessionRunningIds";
import { kindLabel, SessionRow, SessionTypeIcon } from "./SessionRow";
import { SessionSearchInput, SessionSearchList, type SessionListGroup } from "./SessionSearchList";
import { useSessionMessageMatches } from "./useSessionMessageMatches";
import { requestChatJump } from "@/lib/chat-jump";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { FOCUS_RING } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { StatusDot } from "@/components/ui/status-dot";
import { useNeedsYou } from "@/hooks/useNeedsYou";
import { TopicGroupList } from "./TopicGroupList";
import { useTopicGroups } from "./useTopicGroups";

const GROUPING_KEY = "cairn.conversations.groupByTopic";
function readGrouping(): boolean {
  try { return localStorage.getItem(GROUPING_KEY) === "1"; } catch { return false; }
}

/** The per-window history filter used outside Codebase. */
type ListKind = "chat" | "agent";
const LIST_KIND_KEY = "cairn.conversations.kind";
function readListKind(): ListKind {
  try { return sessionStorage.getItem(LIST_KIND_KEY) === "agent" ? "agent" : "chat"; } catch { return "chat"; }
}
/** Agent rows shown before "Show all". */
const AGENT_RECENT_CAP = 10;

interface SessionBrowserProps {
  projectId?: string;
  variant?: "dropdown" | "preview" | "project";
  limit?: number;
  /** When true, render only the list (no trigger pill) — used inside a parent collapsible section. */
  inline?: boolean;
  /** Only list these kinds (the chat drawer lists chats, the Agent view coding sessions). Default: all. */
  kinds?: SessionKind[];
}

function matchesQuery(session: SessionSummary, query: string): boolean {
  if (!query) return true;
  const value = `${session.title} ${kindLabel(session.kind)}`.toLowerCase();
  return value.includes(query.toLowerCase());
}

export function SessionBrowser({ projectId, variant = "dropdown", limit = 5, inline = false, kinds }: SessionBrowserProps) {
  const kindsKey = kinds?.join(",") ?? "";
  const keepKind = (session: SessionSummary) => !kindsKey || kindsKey.split(",").includes(session.kind);
  const {
    chatThreads,
    chatMessages,
    activeChatThreadId,
    activeAgentTab,
    agentSidebarHidden,
    activeProjectId,
    activeWorkspaceId,
    projects,
    codingSessionHistory,
    terminalSessions,
    activeCodingSessionId,
    chatOpen,
    sessionPresentation,
    activeView,
    setView,
    toggleChat,
    deleteThread,
    deleteCodingSessionFromHistory,
  } = useCairnStore(useShallow((s) => ({
    chatThreads: s.chatThreads,
    chatMessages: s.chatMessages,
    activeChatThreadId: s.activeChatThreadId,
    activeAgentTab: s.activeAgentTab,
    agentSidebarHidden: s.agentSidebarHidden,
    activeProjectId: s.activeProjectId,
    activeWorkspaceId: s.activeWorkspaceId,
    projects: s.projects,
    codingSessionHistory: s.codingSessionHistory,
    terminalSessions: s.terminalSessions,
    activeCodingSessionId: s.activeCodingSessionId,
    chatOpen: s.chatOpen,
    sessionPresentation: s.sessionPresentation,
    activeView: s.activeView,
    setView: s.setView,
    toggleChat: s.toggleChat,
    deleteThread: s.deleteThread,
    deleteCodingSessionFromHistory: s.deleteCodingSessionFromHistory,
  })));
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const { openSession } = useSessionNavigation();
  const listboxId = useId();

  // Coalesced polling — one interval for all mounted browsers (sidebar has N
  // expanded projects). Backs off when the document is hidden.
  const [historyFilter, setListKindState] = useState<ListKind>(readListKind);
  const inCodebase = isView(activeView, "agent");
  const chatSurfaceVisible = chatOpen || (sessionPresentation === "center" && isView(activeView, "chat"));
  const listKind = inCodebase ? (chatSurfaceVisible ? "chat" : "agent") : historyFilter;
  const setListKind = (kind: ListKind) => {
    if (inCodebase) {
      if (kind === "agent") showAgentSide();
      else if (!chatSurfaceVisible) toggleChat();
      return;
    }
    try { sessionStorage.setItem(LIST_KIND_KEY, kind); } catch { /* per-window convenience only */ }
    setListKindState(kind);
  };
  const [showAllAgent, setShowAllAgent] = useState(false);
  // Coding sessions waiting on an approval or an answer.
  const asks = useNeedsYou();
  const needsYouIds = useMemo(() => new Set(asks.map((a) => a.sessionId)), [asks]);
  const liveActive = variant === "preview" || open || (inline && listKind === "agent");
  const runningIds = useSessionRunningIds(liveActive);

  const sessions = useMemo<SessionSummary[]>(() => {
    const scopedProjectId = projectId ?? activeProjectId;
    return buildSessionRegistry({
      chatThreads,
      chatMessages,
      codingSessions: codingSessionHistory,
      terminalSessions,
      projectId: scopedProjectId,
    }).filter(keepKind);
    // keepKind reads only kindsKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId, chatMessages, chatThreads, codingSessionHistory, projectId, terminalSessions, kindsKey]);

  const visibleSessions = sessions.filter((session) => matchesQuery(session, query.trim()));

  // The sidebar list also searches inside conversations: sessions whose messages match but whose title doesn't.
  const messageMatches = useSessionMessageMatches(query, activeWorkspaceId, inline);
  const engineIdOf = (session: SessionSummary): string | null =>
    session.kind === "chat" ? `chat-${session.sourceId}` : session.kind === "coding" ? session.sourceId : null;
  const messageOnlySessions = query.trim() && messageMatches.size > 0
    ? sessions.filter((session) => {
      const id = engineIdOf(session);
      return id !== null && messageMatches.has(id) && !visibleSessions.includes(session);
    })
    : [];
  const messageSnippets = new Map(messageOnlySessions.map((session) => [session.id, messageMatches.get(engineIdOf(session)!)!]));

  // Sidebar list only: group the project's conversations by topic. A search shows flat results.
  const [byTopic, setByTopic] = useState(readGrouping);
  // Sidebar list: the toggle shows when the project can have agent sessions (a code folder, or old ones).
  const sidebarProject = projects.find((p) => p.id === (projectId ?? activeProjectId));
  const showKindToggle = inline && (!!sidebarProject?.codeDirectory || sessions.some((x) => x.kind !== "chat"));
  const shownKind: ListKind = showKindToggle ? listKind : "chat";
  const chatSessions = useMemo(() => sessions.filter((x) => x.kind === "chat"), [sessions]);
  const topicActive = inline && byTopic && query.trim() === "" && shownKind === "chat";
  const topics = useTopicGroups(topicActive, activeWorkspaceId, projectId ?? activeProjectId, chatSessions);
  const toggleTopic = () => setByTopic((v) => {
    try { localStorage.setItem(GROUPING_KEY, v ? "0" : "1"); } catch { /* per-viewer convenience only */ }
    return !v;
  });

  // The dropdown also lists the workspace's other projects, grouped under their
  // names, so a thread from another project is one click away instead of
  // silently missing. Built only while the dropdown is open.
  const scopedProjectId = projectId ?? activeProjectId;
  const otherGroups = useMemo(() => {
    if (variant !== "dropdown" || !open) return [];
    // Bucket threads, messages and coding sessions by project in one pass, so
    // each project's registry only scans its own rows (the registry looks up a
    // thread's title and message count by scanning the messages it's given).
    const threadsByProject = new Map<string, typeof chatThreads>();
    for (const t of chatThreads) if (t.projectId) (threadsByProject.get(t.projectId) ?? threadsByProject.set(t.projectId, []).get(t.projectId)!).push(t);
    const messagesByThread = new Map<string, typeof chatMessages>();
    for (const m of chatMessages) (messagesByThread.get(m.threadId) ?? messagesByThread.set(m.threadId, []).get(m.threadId)!).push(m);
    const codingByProject = new Map<string, typeof codingSessionHistory>();
    for (const c of codingSessionHistory) (codingByProject.get(c.projectId) ?? codingByProject.set(c.projectId, []).get(c.projectId)!).push(c);
    return projects
      .filter((p) => p.workspaceId === activeWorkspaceId && p.id !== scopedProjectId)
      .map((p) => {
        const threads = threadsByProject.get(p.id) ?? [];
        return {
          id: p.id,
          name: p.name,
          sessions: buildSessionRegistry({
            chatThreads: threads,
            chatMessages: threads.flatMap((t) => messagesByThread.get(t.id) ?? []),
            codingSessions: codingByProject.get(p.id) ?? [],
            terminalSessions,
            projectId: p.id,
          }).filter(keepKind),
        };
      })
      .filter((g) => g.sessions.length > 0);
    // keepKind reads only kindsKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variant, open, projects, activeWorkspaceId, scopedProjectId, chatThreads, chatMessages, codingSessionHistory, terminalSessions, kindsKey]);
  const currentProjectName = projects.find((p) => p.id === scopedProjectId)?.name;
  const groups = [
    { id: scopedProjectId ?? "_", name: currentProjectName, sessions: visibleSessions },
    ...otherGroups.map((g) => ({ ...g, sessions: g.sessions.filter((session) => matchesQuery(session, query.trim())) })),
  ].filter((g, i) => i === 0 || g.sessions.length > 0);
  const listedSessions = groups.flatMap((g) => g.sessions);
  // A session is "selected" only when its surface is genuinely the one on
  // screen. `activeChatThreadId` is auto-selected per project on load, so
  // matching on it alone would light up the most-recent chat of every project
  // even when the chat panel is closed or a different session is open. Gate the
  // chat match on the chat surface actually being the active, open one — the
  // drawer when it's open, or the centred chat view (which ignores `chatOpen`).
  const agentSurfaceActive = inCodebase && !agentSidebarHidden && !chatSurfaceVisible;
  const codingSurfaceActive = agentSurfaceActive
    && !terminalSessions.some((t) => t.sessionId === activeAgentTab);
  const active = sessions.find((session) =>
    session.kind === "chat"
      ? chatSurfaceVisible && session.sourceId === activeChatThreadId
      : session.kind === "coding"
        ? codingSurfaceActive && session.sourceId === activeCodingSessionId
        : agentSurfaceActive && session.sourceId === activeAgentTab,
  );

  // A session is genuinely running only if its loop is in the live set. The
  // runtime id for chat sessions is `chat-<threadId>`; coding/terminal use the
  // raw source id.
  const isRunning = (session: SessionSummary): boolean =>
    runningIds.has(session.kind === "chat" ? `chat-${session.sourceId}` : session.sourceId);

  useEffect(() => {
    if (!open || variant !== "project") return;
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
        triggerRef.current?.focus({ preventScroll: true });
      }
    };
    // Document Escape always closes and returns focus — the input's own
    // stopPropagation handler is the only clear-first branch, so focus on
    // [role=option] or elsewhere reliably closes the popover.
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        setQuery("");
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", handleKey);
    };
  }, [open, variant]);

  // Arrow-key navigation inside the listbox (roving tabindex).
  const handleListboxKeyDown = useListboxNavigation(listboxRef);

  async function selectSession(session: SessionSummary) {
    // The project variant is an inline sidebar section, not a transient menu.
    // Keep it expanded so changing sessions does not make navigation jump.
    if (variant !== "project") {
      setOpen(false);
      setQuery("");
    }
    const presentation = variant === "preview" ? "center" : "drawer";
    // Picked from a message match: land on that message once the chat has loaded.
    const match = session.kind === "chat" ? messageMatches.get(`chat-${session.sourceId}`) : undefined;
    if (match) requestChatJump({ threadId: session.sourceId, role: match.role, text: match.text, index: match.index });
    const opened = await openSession({
      sourceId: session.sourceId,
      kind: session.kind,
      projectId: session.projectId,
    }, presentation);
    // Coding sessions open in the Agent view (openCodingSession goes there);
    // only a chat opens the drawer or the centred chat.
    if (!opened || session.kind !== "chat") return;
    if (variant === "preview") {
      setView("chat");
    } else if (!chatOpen) {
      toggleChat();
    }
  }

  const triggerId = `${sanitizeAriaId(listboxId)}-trigger`;
  const sanitizedListboxId = sanitizeAriaId(listboxId);
  const projectNav = variant === "project";

  if (variant === "preview") {
    const previewSessions = visibleSessions.slice(0, limit);
    return (
      <SessionSearchList
        sessions={previewSessions}
        activeId={active?.id}
        isRunning={isRunning}
        onSelect={(session) => void selectSession(session)}
        listboxId={sanitizedListboxId}
        ariaLabel="Recent sessions"
        emptyText="No sessions yet"
        emptyClassName="text-xs text-[var(--text-tertiary)]"
        listClassName="flex flex-col gap-0.5"
        listRef={listboxRef}
        onKeyDown={handleListboxKeyDown}
      />
    );
  }

  function removeSession(event: React.SyntheticEvent, session: SessionSummary) {
    event.stopPropagation();
    const deletedIndex = listedSessions.findIndex((s) => s.id === session.id);
    const doDelete = session.kind === "chat"
      ? deleteThread(session.sourceId)
      : session.kind === "coding"
        ? deleteCodingSessionFromHistory(session.sourceId)
        : Promise.resolve();
    void Promise.resolve(doDelete as unknown as Promise<unknown>).then(() => {
      // Looked up by id rather than through refs: this runs from row buttons,
      // the Delete key and the context menu alike.
      requestAnimationFrame(() => {
        const triggerEl = document.getElementById(triggerId);
        const container = document.getElementById(sanitizedListboxId);
        const options = container ? Array.from(container.querySelectorAll<HTMLElement>('[role="option"]')) : [];
        if (options.length === 0) {
          // Nothing left to land on: back to the search field, else the trigger.
          const search = container?.parentElement?.querySelector<HTMLInputElement>("input");
          if (search) search.focus();
          else triggerEl?.focus();
          return;
        }
        const nextIndex = Math.min(Math.max(deletedIndex, 0), options.length - 1);
        options[nextIndex].focus();
      });
    }).catch(() => undefined);
  }

  // Inline mode — used when the parent already provides a collapsible header
  // (e.g. DockSidebar Conversations). Render only the search + list, no trigger pill,
  // so we don't get a double "Conversations" label.
  if (inline) {
    const q = query.trim();
    const agentSessions = sessions.filter((x) => x.kind !== "chat");
    const needsYouAgent = agentSessions.filter((x) => x.kind === "coding" && needsYouIds.has(x.sourceId));
    const runningAgent = agentSessions.filter((x) => isRunning(x) && !needsYouAgent.includes(x));
    const recentAgent = agentSessions.filter((x) => !isRunning(x) && !needsYouAgent.includes(x));
    const hiddenRecent = showAllAgent ? 0 : Math.max(0, recentAgent.length - AGENT_RECENT_CAP);
    // A search covers both kinds, grouped (people remember the topic, not the kind of session).
    // Without a search the toggle picks the kind; agent sessions group as Running, then Recent.
    const inMessages: SessionListGroup = { id: "messages", label: "In messages", sessions: messageOnlySessions };
    const listGroups: SessionListGroup[] | undefined = q && showKindToggle
      ? [
        { id: "chats", label: "Chats", sessions: visibleSessions.filter((x) => x.kind === "chat") },
        { id: "agent", label: "Agents", sessions: visibleSessions.filter((x) => x.kind !== "chat") },
        inMessages,
      ]
      : q && messageOnlySessions.length > 0
        ? [{ id: "titles", label: "Titles", sessions: visibleSessions }, inMessages]
        : !q && shownKind === "agent"
        ? [
          { id: "needs-you", label: "Needs you", sessions: needsYouAgent },
          { id: "running", label: "Running", sessions: runningAgent },
          { id: "recent", label: "Recent", sessions: hiddenRecent ? recentAgent.slice(0, AGENT_RECENT_CAP) : recentAgent },
        ]
        : undefined;
    const flatSessions = q ? visibleSessions : chatSessions;
    return (
      <div className="flex flex-col gap-1">
        {showKindToggle && (
          <SegmentedControl<ListKind>
            ariaLabel="Show conversations"
            size="sm"
            value={shownKind}
            onChange={setListKind}
            options={[
              { value: "chat", label: "Chats" },
              {
                value: "agent",
                label: "Agents",
                ariaLabel: needsYouAgent.length > 0 ? `Agents, ${needsYouAgent.length} need${needsYouAgent.length === 1 ? "s" : ""} you` : undefined,
                badge: needsYouAgent.length > 0 ? <StatusDot color="var(--warning)" /> : undefined,
              },
            ]}
          />
        )}
        <div className="flex items-center gap-0.5">
          <div className="min-w-0 flex-1">
            <SessionSearchInput
              query={query}
              onQueryChange={setQuery}
              placeholder="Search conversations"
              clearLabel="Clear search"
              clearButtonClassName="size-auto p-0.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)]"
              listRef={listboxRef}
              onEscape={() => { if (query.trim() !== "") setQuery(""); }}
            />
          </div>
          {topicActive && topics.state.status === "ready" && topics.state.result.enabled && !topics.state.result.tooFew && (
            <IconButton label="Regroup topics" size="sm" onClick={() => void topics.regroup()}>
              <RefreshCw size={12} />
            </IconButton>
          )}
          {shownKind === "chat" && (
            <IconButton label="Group by topic" size="sm" pressed={byTopic} onClick={toggleTopic}>
              <Shapes size={12} />
            </IconButton>
          )}
        </div>
        {topicActive ? (
          <TopicGroupList
            state={topics.state}
            sessions={chatSessions}
            activeId={active?.id}
            isRunning={isRunning}
            onSelect={(session) => void selectSession(session)}
            onRemove={(event, session) => removeSession(event, session)}
            onRename={topics.rename}
            listboxId={sanitizedListboxId}
            listRef={listboxRef}
            onKeyDown={handleListboxKeyDown}
          />
        ) : <SessionSearchList
          sessions={flatSessions}
          groups={listGroups}
          activeId={active?.id}
          isRunning={isRunning}
          onSelect={(session) => void selectSession(session)}
          onRemove={(event, session) => removeSession(event, session)}
          compact
          listboxId={sanitizedListboxId}
          ariaLabel={shownKind === "agent" && !q ? "Agent sessions" : "Conversations"}
          emptyText={q ? "No matching conversations" : shownKind === "agent" ? "No agent sessions yet" : "No conversations yet"}
          listRef={listboxRef}
          onKeyDown={handleListboxKeyDown}
          snippets={messageSnippets}
        />}
        {!q && shownKind === "agent" && (hiddenRecent > 0 || showAllAgent) && recentAgent.length > AGENT_RECENT_CAP && (
          <button
            type="button"
            onClick={() => setShowAllAgent((v) => !v)}
            className={cn("self-start rounded-sm px-2 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)]", FOCUS_RING)}
          >
            {showAllAgent ? "Show fewer" : `Show all (${hiddenRecent} more)`}
          </button>
        )}
      </div>
    );
  }

  if (!projectNav) {
    // Roving focus enters on the selected row, or the first row when none is.
    const entryId = active?.id ?? listedSessions[0]?.id;
    return (
      <Popover open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQuery(""); }}>
        <PopoverTrigger asChild>
          <button
            ref={triggerRef}
            id={triggerId}
            type="button"
            aria-expanded={open}
            aria-label={active ? `Session: ${active.title}. Switch session` : "Choose a session"}
            title={active?.title}
            className={cn(
              "flex w-full min-w-0 items-center gap-1.5 rounded-md border border-[var(--border)] px-2.5 py-1.5 text-xs text-left transition-colors hover:bg-[var(--surface-2)]",
              FOCUS_RING,
              open && "bg-[var(--surface-2)]",
            )}
          >
            <span className="flex-shrink-0 text-[var(--text-tertiary)]">
              <SessionTypeIcon kind={active?.kind ?? "chat"} size={12} />
            </span>
            <span className={cn("min-w-0 flex-1 truncate", active ? "text-[var(--text-primary)]" : "text-[var(--text-tertiary)]")}>
              {active?.title ?? "Sessions"}
            </span>
            {runningIds.size > 0 && <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-[var(--accent)]" aria-hidden />}
            <ChevronDown size={12} className={cn("flex-shrink-0 text-[var(--text-tertiary)] transition-transform", open && "rotate-180")} />
          </button>
        </PopoverTrigger>
        <span aria-live="polite" aria-atomic="true" className="sr-only">{runningIds.size > 0 ? `${runningIds.size} running` : ""}</span>
        <PopoverContent
          aria-label="Switch session"
          align="start"
          matchTriggerWidth
          className="flex max-h-96 min-w-[20rem] flex-col overflow-hidden"
          onOpenAutoFocus={(e) => { e.preventDefault(); searchInputRef.current?.focus(); }}
          onEscapeKeyDown={(e) => {
            // First Escape clears the search; the next one closes.
            if (!query) return;
            e.preventDefault();
            setQuery("");
          }}
        >
          <div className="flex items-center gap-1.5 border-b border-[var(--border)] px-2.5 py-2">
            <Search size={12} className="flex-shrink-0 text-[var(--text-tertiary)]" />
            <input
              ref={searchInputRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  if ((e.nativeEvent as unknown as { isComposing?: boolean }).isComposing) return;
                  e.preventDefault();
                  const options = listboxRef.current?.querySelectorAll<HTMLElement>('[role="option"]');
                  if (!options || options.length === 0) return;
                  if (e.key === "ArrowDown") options[0]?.focus();
                  else options[options.length - 1]?.focus();
                }
              }}
              aria-label="Search sessions"
              placeholder="Search sessions"
              className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-tertiary)]"
            />
          </div>
          <div
            ref={listboxRef}
            id={sanitizedListboxId}
            role="listbox"
            aria-label="Sessions"
            aria-orientation="vertical"
            tabIndex={-1}
            onKeyDown={handleListboxKeyDown}
            className="min-h-0 flex-1 overflow-y-auto p-1"
          >
            {listedSessions.length === 0 ? (
              <p className="px-2 py-4 text-center text-xs text-[var(--text-tertiary)]">{query ? "No matching sessions" : "No sessions yet"}</p>
            ) : groups.map((g) => g.sessions.length === 0 ? null : (
              <div key={g.id} role="group" aria-label={g.name ?? "This project"} className="space-y-0.5 [&+&]:mt-1">
                {/* Name the groups only when there's more than one */}
                {groups.length > 1 && g.name && (
                  <div className="px-2 pb-1 pt-1.5 text-xs font-medium text-[var(--text-tertiary)] truncate">{g.name}</div>
                )}
                {g.sessions.map((session) => {
                  const selected = active?.id === session.id;
                  return (
                    <SessionRow
                      key={session.id}
                      session={session}
                      selected={selected}
                      running={isRunning(session)}
                      tabIndex={session.id === entryId ? 0 : -1}
                      onSelect={() => void selectSession(session)}
                      onRemove={(event) => removeSession(event, session)}
                      compact
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </PopoverContent>
      </Popover>
    );
  }

  // Project variant: an inline expanding tree ("Conversations") rather than a
  // floating menu.
  return (
    <div
      ref={rootRef}
      className="relative flex-shrink-0 h-auto"
      onBlur={(e) => {
        if (!open) return;
        const related = e.relatedTarget as Node | null;
        if (!related || !e.currentTarget.contains(related)) {
          setOpen(false);
          setQuery("");
        }
      }}
    >
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? sanitizedListboxId : undefined}
        onClick={() => setOpen((value) => !value)}
        className={cn(
          "flex items-center gap-2 w-full rounded-md px-2 py-1 text-xs text-[var(--text-tertiary)] text-left transition-colors",
          open ? "bg-[var(--surface-2)] text-[var(--text-primary)]" : "hover:bg-[var(--surface-2)]",
        )}
      >
        <span className="flex items-center gap-1.5 min-w-0 flex-1 text-[var(--text-tertiary)]">
          <span className="flex-shrink-0">
            <SessionTypeIcon kind="chat" size={12} />
          </span>
          <span className="min-w-0 flex-1 truncate text-left leading-tight">Conversations</span>
        </span>
        <span className="ml-auto text-xs text-[var(--text-tertiary)] shrink-0">{sessions.length}</span>
        {open
          ? <ChevronDown size={12} className="text-[var(--text-tertiary)] shrink-0" />
          : <ChevronRight size={12} className="text-[var(--text-tertiary)] shrink-0" />}
      </button>
      <span aria-live="polite" aria-atomic="true" className="sr-only">{runningIds.size > 0 ? `${runningIds.size} running` : ""}</span>

      {open && (
        <div className="mt-0.5 ml-2 border-l border-[var(--border)] pl-1.5">
          <div className="px-1 pb-1">
            <SessionSearchInput
              query={query}
              onQueryChange={setQuery}
              placeholder="Search sessions"
              clearLabel="Clear session search"
              clearButtonClassName="size-auto p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]"
              inputRef={searchInputRef}
              autoFocus
              listRef={listboxRef}
              onEscape={() => {
                if (query.trim() !== "") {
                  setQuery("");
                } else {
                  setOpen(false);
                  triggerRef.current?.focus();
                }
              }}
            />
          </div>
          <SessionSearchList
            sessions={visibleSessions}
            activeId={active?.id}
            isRunning={isRunning}
            onSelect={(session) => void selectSession(session)}
            onRemove={(event, session) => removeSession(event, session)}
            compact
            listboxId={sanitizedListboxId}
            ariaLabel="Sessions"
            emptyText="No matching sessions"
            emptyClassName="px-2 py-3 text-center text-xs text-[var(--text-tertiary)]"
            listRef={listboxRef}
            onKeyDown={handleListboxKeyDown}
          />
        </div>
      )}
    </div>
  );
}
