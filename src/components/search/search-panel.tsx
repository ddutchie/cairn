"use client";

import React, { useEffect, useRef, useState } from "react";
import { Search, SearchX, FileText, Kanban, X, ArrowRight, Sparkles, MessageSquare, Code2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { CairnEvents, revealNote, revealCard } from "@/lib/events";
import { requestNoteFind } from "@/lib/note-find";
import { requestChatJump } from "@/lib/chat-jump";
import { HighlightedText } from "@/components/ui/highlighted-text";
import { Tooltip } from "@/components/ui/tooltip";
import { EmptyState } from "@/components/ui/empty-state";
import { useCairnStore, type SearchResult } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  filterSearchResults,
  resolveFocusedResult,
  clampFocus,
  mergeSemanticResults,
  applyNoteHits,
  type SearchFilterType,
} from "./search-utils";
import { IconButton } from "@/components/ui/icon-button";
import { runtimeClient, embeddingsClient } from "@/lib/ipc/runtime";
import { noteClient } from "@/lib/ipc/notes";
import { sessionClient } from "@/lib/ipc/session";
import { openCodingSession } from "@/store/coding-sessions";
import { formatRelative } from "../../../shared/format/date";
import { hasElectron } from "@/lib/ipc/client";

interface ResultRowProps {
  result: SearchResult;
  focused: boolean;
  onSelect: (result: SearchResult) => void;
  globalIndex: number;
  focusedIndex: number;
  semanticScore?: number;
}

function ResultRow({ result, focused, onSelect, semanticScore }: ResultRowProps) {
  return (
    <button
      onClick={() => onSelect(result)}
      className={cn(
        "group relative flex items-center gap-3 w-full px-3 py-2.5 text-left transition-all",
        "border-l-[2px]",
        focused
          ? "bg-[var(--surface-2)] border-[var(--accent)]"
          : "border-transparent hover:bg-[var(--surface-2)] hover:border-[var(--border)]/50"
      )}
    >
      <span
        className={cn(
          "w-7 h-7 rounded-lg grid place-items-center border flex-shrink-0 transition-colors",
          result.type === "note"
            ? "bg-[color-mix(in_srgb,var(--info)_12%,transparent)] border-[color-mix(in_srgb,var(--info)_18%,transparent)] text-[var(--info)]"
            : result.type === "session"
              ? "bg-[var(--surface-2)] border-[var(--border)] text-[var(--text-secondary)]"
              : "bg-[var(--accent-dim)] border-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-[var(--accent)]",
          focused && "ring-1 ring-[var(--accent)]/20"
        )}
      >
        {result.type === "note" ? <FileText size={12} /> : result.type === "session" ? (result.sessionKind === "coding" ? <Code2 size={12} /> : <MessageSquare size={12} />) : <Kanban size={12} />}
      </span>
      <span className="flex-1 min-w-0 text-left">
        <span className="flex items-center gap-1.5 min-w-0">
          <span className="text-sm font-medium text-[var(--text-primary)] truncate tracking-tight">{result.title}</span>
          {result.type === "session" && result.time ? (
            <span className="shrink-0 text-2xs text-[var(--text-tertiary)]">{formatRelative(new Date(result.time).toISOString())}</span>
          ) : null}
          {semanticScore !== undefined && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-[var(--accent-dim)] border border-[color-mix(in_srgb,var(--accent)_18%,transparent)] text-2xs font-mono font-semibold text-[var(--accent)]" title={`Semantic: ${semanticScore.toFixed(2)}`}>
              <Sparkles size={9} />{Math.round(semanticScore * 100)}%
            </span>
          )}
        </span>
        <span className="flex items-center gap-1.5 mt-0.5 min-w-0">
          {result.projectName && <span className="text-xs px-1.5 py-0.5 rounded-full bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-tertiary)] truncate max-w-[14ch]">{result.projectName}</span>}
          {result.snippet && (
            <span className={cn("text-xs text-[var(--text-tertiary)] flex-1 min-w-0", result.ranges?.length ? "line-clamp-2" : "truncate")}>
              <HighlightedText text={result.snippet} ranges={result.ranges} />
            </span>
          )}
        </span>
      </span>
      <ArrowRight
        size={12}
        className={cn(
          "flex-shrink-0 transition-all",
          focused ? "opacity-100 text-[var(--accent)] translate-x-0" : "opacity-0 -translate-x-1 group-hover:opacity-60 group-hover:translate-x-0 text-[var(--text-tertiary)]"
        )}
      />
    </button>
  );
}

type FilterType = SearchFilterType;

const SEARCH_RESULT_CAP = 50;
const SEMANTIC_KEY = "search.semanticMode";

function loadSemanticPref(): boolean {
  try { return localStorage.getItem(SEMANTIC_KEY) === "1"; } catch { return false; }
}
function saveSemanticPref(v: boolean) {
  try { localStorage.setItem(SEMANTIC_KEY, v ? "1" : "0"); } catch { /* ignore */ }
}

interface SemanticHit {
  noteId: string;
  title: string;
  score: number;
  sectionTitle: string;
}

/** Identifies one search, so results for another query or project filter never count as settled. */
function searchKey(query: string, projectId: string | null): string {
  return `${projectId ?? ""}\0${query}`;
}

export function SearchPanel() {
  const { searchOpen, toggleSearch, searchAll, setView, setActiveProject, setActiveWorkspace, projects, activeWorkspaceId, notes, openSession, chatOpen, toggleChat } = useCairnStore(useShallow((s) => ({
    searchOpen:        s.searchOpen,
    toggleSearch:      s.toggleSearch,
    searchAll:         s.searchAll,
    setView:           s.setView,
    setActiveProject:  s.setActiveProject,
    setActiveWorkspace: s.setActiveWorkspace,
    projects:          s.projects,
    activeWorkspaceId: s.activeWorkspaceId,
    notes:             s.notes,
    openSession:       s.openSession,
    chatOpen:          s.chatOpen,
    toggleChat:        s.toggleChat,
  })));
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [semanticScores, setSemanticScores] = useState<Map<string, number>>(new Map());
  const [focused, setFocused] = useState(0);
  // The query whose keyword results are all on screen. Differs from `query` while a search is pending.
  const [settledKey, setSettledKey] = useState("");
  // Conversations come from their own, slower search: they arrive on their own and never hold up notes and tasks.
  const [sessionResults, setSessionResults] = useState<SearchResult[]>([]);
  const [sessionKey, setSessionKey] = useState("");
  const enterQueued = useRef(false);
  const [filterType, setFilterType] = useState<FilterType>("all");
  const [filterProject, setFilterProject] = useState<string | null>(null);
  const [semanticMode, setSemanticMode] = useState<boolean>(loadSemanticPref);
  const [embeddingsReady, setEmbeddingsReady] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  /** What had focus when search opened, so Escape can put it back. */
  const openerRef = useRef<HTMLElement | null>(null);
  const notesRef = useRef(notes);
  const projectsRef = useRef(projects);
  const filterProjectRef = useRef<string | null>(null);
  useEffect(() => { filterProjectRef.current = filterProject; }, [filterProject]);
  useEffect(() => { notesRef.current = notes; }, [notes]);
  useEffect(() => { projectsRef.current = projects; }, [projects]);

  const workspaceProjects = projects.filter((p) => p.workspaceId === activeWorkspaceId && !p.archivedAt);

  useEffect(() => {
    if (searchOpen) {
      queueMicrotask(() => {
        inputRef.current?.focus();
        setQuery("");
        setResults([]);
        setSessionResults([]);
        setSessionKey("");
        setSemanticScores(new Map());
        setFocused(0);
        setFilterType("all");
        setFilterProject(null);
      });
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    if (!hasElectron("runtime")) return;
    let cancelled = false;
    runtimeClient.embeddings.status()
      .then((st) => {
        if (cancelled) return;
        setEmbeddingsReady(Boolean(st.running && st.defaultModelId));
      })
      .catch(() => setEmbeddingsReady(false));
    return () => { cancelled = true; };
  }, [searchOpen]);

  function toggleSemantic() {
    setSemanticMode((prev) => {
      const next = !prev;
      saveSemanticPref(next);
      return next;
    });
  }

  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const semanticTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (semanticTimer.current) clearTimeout(semanticTimer.current);
    enterQueued.current = false;
    if (query.trim().length < 1) {
      queueMicrotask(() => {
        setResults([]);
        setSemanticScores(new Map());
        setSettledKey("");
      });
      return;
    }
    const trimmed = query.trim();
    // Cleared by this effect's cleanup when the query changes: every async
    // result below checks it, so a slow response for an older query can never
    // overwrite the results for the current one.
    let cancelled = false;
    // Keyword (local + main-process body matches) and semantic results arrive
    // independently; publish() always shows their merge, so neither clobbers
    // the other.
    let keyword: SearchResult[] = [];
    let semantic: SearchResult[] = [];
    const publish = () => setResults(mergeSemanticResults(keyword, semantic));

    searchTimer.current = setTimeout(async () => {
      // Titles, loaded note bodies and cards match locally — show them now.
      keyword = searchAll(trimmed);
      publish();
      setFocused(0);
      // Note bodies aren't all in the renderer (loaded lazily): the main
      // process matches bodies; merge those in when they arrive.
      const searchSnippets = hasElectron("note") ? noteClient.searchSnippets : undefined;
      const settled = searchKey(trimmed, filterProject);
      if (!searchSnippets) { setSettledKey(settled); return; }
      try {
        const hits = await searchSnippets(trimmed, filterProjectRef.current ?? undefined);
        if (cancelled) return;
        // Rank before capping, or best-ranked hits late in store order get cut.
        keyword = applyNoteHits(searchAll(trimmed, new Set(hits.map((h) => h.id)), Infinity), hits).slice(0, SEARCH_RESULT_CAP);
        publish();
        setSettledKey(settled);
      } catch {
        // Title-only note matches stay on screen.
        if (!cancelled) setSettledKey(settled);
      }
    }, 150);

    if (semanticMode && embeddingsReady && activeWorkspaceId) {
      semanticTimer.current = setTimeout(async () => {
        if (!hasElectron("embeddings")) return;
        try {
          const hits: SemanticHit[] = await embeddingsClient.search(activeWorkspaceId, trimmed, { k: 20 });
          if (cancelled) return;
          const storeNotes = notesRef.current;
          const scoreMap = new Map<string, number>();
          const enriched: SearchResult[] = [];
          for (const h of hits) {
            const note = storeNotes.find((n) => n.id === h.noteId && !n.archivedAt);
            if (!note) continue;
            scoreMap.set(h.noteId, h.score);
            const project = projectsRef.current.find((p) => p.id === note.projectId);
            enriched.push({
              type: "note",
              id: note.id,
              title: note.title,
              snippet: h.sectionTitle ? `§ ${h.sectionTitle}` : "",
              projectId: note.projectId,
              projectName: project?.name ?? "",
            });
          }
          setSemanticScores(scoreMap);
          semantic = enriched;
          publish();
        } catch {
        }
      }, 250);
    } else {
      queueMicrotask(() => setSemanticScores(new Map()));
    }
    return () => {
      cancelled = true;
      if (searchTimer.current) clearTimeout(searchTimer.current);
      if (semanticTimer.current) clearTimeout(semanticTimer.current);
    };
  }, [query, searchAll, semanticMode, embeddingsReady, activeWorkspaceId, filterProject]);

  useEffect(() => {
    if (!searchOpen) return;
    const trimmed = query.trim();
    const key = searchKey(trimmed, filterProject);
    if (trimmed.length < 2 || !activeWorkspaceId || !hasElectron("session")) {
      queueMicrotask(() => { setSessionResults([]); setSessionKey(trimmed ? key : ""); });
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await sessionClient.search({ workspaceId: activeWorkspaceId, query: trimmed, projectId: filterProject ?? undefined, limit: 12 });
        if (cancelled) return;
        setSessionResults(res.results.map((m): SearchResult => ({
          type: "session",
          id: m.id,
          sessionKind: m.kind,
          title: m.title,
          snippet: m.hits[0]?.text ?? "",
          ranges: m.hits[0]?.ranges,
          projectId: m.projectId ?? "",
          projectName: projectsRef.current.find((p) => p.id === m.projectId)?.name ?? "",
          time: m.time,
          similarity: m.similarity,
          jumpTo: m.hits[0] ? { role: m.hits[0].role, text: m.hits[0].text, index: m.hits[0].message } : undefined,
        })));
      } catch {
        if (!cancelled) setSessionResults([]);
      }
      if (!cancelled) setSessionKey(key);
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [query, searchOpen, activeWorkspaceId, filterProject]);

  function handleSelect(result: SearchResult) {
    if (result.type === "session") {
      // Chats open in the chat panel (threads belong to the workspace, not a project); coding sessions in the Agent view.
      if (result.sessionKind === "coding") void openCodingSession(result.id, { projectId: result.projectId || undefined });
      else {
        const threadId = result.id.replace(/^chat-/, "");
        // Park the jump first: the chat panel picks it up once the thread's messages are loaded.
        if (result.jumpTo) requestChatJump({ threadId, ...result.jumpTo });
        // Scope and thread together: the chat panel keeps a selected thread only while it is in the active project.
        const thread = useCairnStore.getState().chatThreads.find((t) => t.id === threadId);
        if (thread && thread.workspaceId !== activeWorkspaceId) setActiveWorkspace(thread.workspaceId);
        setActiveProject(thread ? thread.projectId ?? null : result.projectId || null);
        openSession(threadId, "chat");
        if (!chatOpen) toggleChat();
      }
      toggleSearch();
      return;
    }
    setActiveProject(result.projectId);
    if (result.type === "note") {
      revealNote(setView, result.id);
      // Land on the match: open the note with the find bar prefilled.
      if (result.findTerm) requestNoteFind(result.id, result.findTerm);
    } else {
      revealCard(setView, result.id);
    }
    toggleSearch();
  }

  // Conversations of an earlier query stay hidden until this query's search answers: Enter must not open them.
  const currentSessionResults = sessionKey === searchKey(query.trim(), filterProject) ? sessionResults : [];
  const filtered = filterSearchResults([...results, ...currentSessionResults], filterType, filterProject);
  const noteResults = filtered.filter((r) => r.type === "note");
  const taskResults = filtered.filter((r) => r.type === "card");
  const chatResults = filtered.filter((r) => r.type === "session");

  function handleKeyDown(e: React.KeyboardEvent) {
    const total = noteResults.length + taskResults.length + chatResults.length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setFocused((f) => clampFocus(f + 1, total));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setFocused((f) => clampFocus(f - 1, total));
    } else if (e.key === "Enter") {
      // Enter confirming IME text isn't a submit.
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      // Results aren't in yet: answer Enter once they are, or it would ask the AI about something it could open.
      if (query.trim() && settledKey !== searchKey(query.trim(), filterProject)) enterQueued.current = true;
      else openFocusedOrAsk();
    }
  }

  function openFocusedOrAsk() {
    const result = resolveFocusedResult(focused, noteResults, taskResults, chatResults);
    if (result) handleSelect(result);
    else if (query.trim()) {
      // Conversations may still be on their way: wait for them before falling back to asking.
      if (hasElectron("session") && query.trim().length >= 2 && sessionKey !== searchKey(query.trim(), filterProject)) enterQueued.current = true;
      // Nothing to open: the one thing Enter can still do is ask.
      else askAI();
    }
  }

  useEffect(() => {
    if (!enterQueued.current || settledKey !== searchKey(query.trim(), filterProject)) return;
    enterQueued.current = false;
    if (searchOpen) openFocusedOrAsk();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when a pending search settles
  }, [settledKey, sessionKey]);

  /** Hand the query to the chat, which answers from the workspace. */
  function askAI() {
    window.dispatchEvent(CairnEvents.openChat(query.trim(), true));
    toggleSearch();
  }

  return (
    <Dialog open={searchOpen} onOpenChange={(open) => { if (!open) toggleSearch(); }}>
      <DialogContent
        placement="top"
        showClose={false}
        aria-describedby={undefined}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          const active = document.activeElement;
          openerRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
          inputRef.current?.focus();
        }}
        onCloseAutoFocus={(e) => {
          // No trigger to return to, so restore the opener, unless a result or Ask AI already moved focus on.
          e.preventDefault();
          const opener = openerRef.current;
          openerRef.current = null;
          const active = document.activeElement;
          if (opener?.isConnected && (!active || active === document.body)) opener.focus();
        }}
        className="w-[calc(100vw-32px)] max-w-[640px] rounded-2xl overflow-hidden"
      >
        <DialogTitle className="sr-only">Search notes, tasks and chats</DialogTitle>
        <div className="flex items-center gap-3 px-4 h-[52px] border-b border-[var(--border)] bg-[linear-gradient(180deg,color-mix(in_srgb,var(--surface-2)_60%,transparent),transparent)]">
          <span className="w-8 h-8 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] grid place-items-center text-[var(--text-tertiary)] flex-shrink-0">
            <Search size={14} />
          </span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={semanticMode && embeddingsReady ? "Search notes, tasks and chats — semantic…" : "Search notes, tasks and chats…"}
            aria-label="Search notes, tasks and chats"
            className="flex-1 bg-transparent text-base font-medium tracking-tight text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] placeholder:font-normal focus:outline-none"
          />
          {query && (
            <IconButton label="Clear" onClick={() => setQuery("")} className="w-7 h-7 rounded-full bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:border-[var(--muted)]">
              <X size={12} />
            </IconButton>
          )}
          <Tooltip content={embeddingsReady ? (semanticMode ? "Semantic search on — vectors" : "Enable semantic search") : "Enable embeddings in Settings to use semantic search"}>
            <span className={cn(!embeddingsReady && "cursor-not-allowed")}>
              <button
                type="button"
                onClick={toggleSemantic}
                disabled={!embeddingsReady}
                className={cn(
                  "flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-xs font-medium transition-colors",
                  semanticMode && embeddingsReady
                    ? "border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-dim)] shadow-elev-1"
                    : "border-[var(--border)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:border-[var(--muted)]",
                  !embeddingsReady && "opacity-40 cursor-not-allowed"
                )}
              >
                <Sparkles size={11} /> <span className="hidden sm:inline">Semantic</span>
              </button>
            </span>
          </Tooltip>
        </div>

        <div className="flex flex-col gap-2 px-4 py-2.5 border-b border-[var(--border)] bg-[var(--surface-2)]/30">
          <div className="flex items-center gap-2 flex-wrap" role="group" aria-label="Filter by type">
            <span className="text-xs font-medium text-[var(--text-tertiary)] w-[52px] shrink-0 select-none">Type</span>
            {(["all", "notes", "tasks", "chats"] as FilterType[]).map((t) => (
              <button key={t} aria-pressed={filterType === t} onClick={() => { setFilterType(t); setFocused(0); }}
                className={cn("px-3 py-1 rounded-full text-xs font-medium border transition-all",
                  filterType === t
                    ? "border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-dim)]"
                    : "bg-[var(--surface)] text-[var(--text-tertiary)] border-[var(--border)] hover:text-[var(--text-secondary)] hover:border-[var(--muted)]"
                )}>
                {t === "all" ? "All" : t === "notes" ? "Notes" : t === "tasks" ? "Tasks" : "Chats"}
              </button>
            ))}
            <span className="ml-auto hidden sm:inline-flex text-xs tabular-nums text-[var(--text-tertiary)]">
              {filtered.length} {filtered.length === 1 ? "result" : "results"}
            </span>
          </div>
          {workspaceProjects.length > 1 && (
            <div className="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Filter by project">
              <span className="text-xs font-medium text-[var(--text-tertiary)] w-[52px] shrink-0 select-none">Project</span>
              {filterProject && (
                <button aria-pressed={!!filterProject} onClick={() => setFilterProject(null)} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-dim)]">
                  <X size={10} />
                  {workspaceProjects.find((p) => p.id === filterProject)?.name ?? "Project"}
                </button>
              )}
              {!filterProject && workspaceProjects.map((p) => (
                <button key={p.id} aria-pressed={filterProject === p.id} onClick={() => { setFilterProject(p.id); setFocused(0); }} className="px-2.5 py-1 rounded-full text-xs font-medium border border-[var(--border)] bg-[var(--surface)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:border-[var(--muted)] transition-colors truncate max-w-[120px]">
                  {p.name}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="max-h-[420px] overflow-y-auto">
          {query && filtered.length === 0 && (
            <EmptyState
              icon={SearchX}
              title={`No results for “${query}”`}
              description="Try a different term or switch project filter"
              className="py-10"
            />
          )}

          {query.trim() && (
            <div className="px-2 py-2 border-b border-[var(--border)]">
              <button
                type="button"
                onClick={askAI}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-left text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-2)] transition-colors"
              >
                <Sparkles size={13} className="shrink-0 text-[var(--accent)]" />
                <span className="truncate">Ask AI: {query.trim()}</span>
              </button>
            </div>
          )}

          {filtered.length > 0 && (
            <div className="py-2">
              {noteResults.length > 0 && (
                <>
                  <div className="px-4 py-2 flex items-center gap-2 text-2xs font-medium text-[var(--text-tertiary)]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--info)]" /> Notes <span className="font-mono font-normal text-[var(--text-tertiary)]">· {noteResults.length}</span>
                  </div>
                  <div className="px-2 space-y-0.5 pb-2">
                    {noteResults.map((result, i) => (
                      <ResultRow key={result.id} result={result} focused={i === focused} onSelect={handleSelect} globalIndex={i} focusedIndex={focused} semanticScore={semanticScores.get(result.id)} />
                    ))}
                  </div>
                </>
              )}
              {taskResults.length > 0 && (
                <>
                  <div className="px-4 py-2 flex items-center gap-2 text-2xs font-medium text-[var(--text-tertiary)] border-t border-[var(--border)] mt-2 pt-3">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" /> Tasks <span className="font-mono font-normal">· {taskResults.length}</span>
                  </div>
                  <div className="px-2 space-y-0.5">
                    {taskResults.map((result, i) => (
                      <ResultRow key={result.id} result={result} focused={noteResults.length + i === focused} onSelect={handleSelect} globalIndex={noteResults.length + i} focusedIndex={focused} />
                    ))}
                  </div>
                </>
              )}
              {chatResults.length > 0 && (
                <>
                  <div className="px-4 py-2 flex items-center gap-2 text-2xs font-medium text-[var(--text-tertiary)] border-t border-[var(--border)] mt-2 pt-3">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--text-tertiary)]" /> Chats <span className="font-mono font-normal">· {chatResults.length}</span>
                  </div>
                  <div className="px-2 space-y-0.5">
                    {chatResults.map((result, i) => {
                      const at = noteResults.length + taskResults.length + i;
                      return <ResultRow key={result.id} result={result} focused={at === focused} onSelect={handleSelect} globalIndex={at} focusedIndex={focused} semanticScore={result.similarity} />;
                    })}
                  </div>
                </>
              )}
            </div>
          )}

          {!query && (
            <div className="px-6 py-8 text-center">
              <div className="w-10 h-10 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] grid place-items-center mx-auto text-[var(--text-tertiary)]">
                <Search size={16} />
              </div>
              <p className="text-sm font-medium text-[var(--text-secondary)] mt-3">Search across projects</p>
              <p className="text-xs text-[var(--text-tertiary)] mt-1 max-w-[32ch] mx-auto leading-relaxed">{embeddingsReady
                ? "Start typing to search notes, tasks and chats, by words or by meaning. Narrow it by type or project above."
                : "Start typing to search notes, tasks and chats. Narrow it by type or project above."}</p>
            </div>
          )}
        </div>

        {/* One place for keyboard hints; the result count lives in the filter row. */}
        <div className="flex items-center justify-end gap-3 px-4 h-8 border-t border-[var(--border)] bg-[var(--surface-2)]/50 text-2xs text-[var(--text-tertiary)]">
          <span className="inline-flex items-center gap-1"><kbd className="font-mono border border-[var(--border)] bg-[var(--surface)] px-1 rounded">↑↓</kbd> navigate</span>
          <span className="inline-flex items-center gap-1"><kbd className="font-mono border border-[var(--border)] bg-[var(--surface)] px-1 rounded">↵</kbd> open</span>
          <span className="inline-flex items-center gap-1"><kbd className="font-mono border border-[var(--border)] bg-[var(--surface)] px-1 rounded">Esc</kbd> close</span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
