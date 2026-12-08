"use client";

/*
THESIS: Overview as instrument — a tactile control surface that answers "what needs attention right now?" in under 5s; it refuses the collapsible-soup where every section is a same-weight drawer hiding urgency.
OWN-WORLD: Cairn dark tokens (#0d0d0d / #141414 / #8faf6f) + Geist/Mono + Newsreader italic; gunmetal instrument grammar (2px hairlines, knurled knob, pill filters, keycap keys) — sage calm, not neon.
STORY: Returning owner instantly sees bottle-neck (Review holds 6), 2 overdue + 1 today as tappable queue, and 4 insight KPIs vs last week; one tap opens the exact card or board column.
FIRST VIEWPORT: Left editorial masthead (project icon + "Cairn — review holds 6" + pills) paired with 74px knob instrument (68% + meter ticks + 2 actions); sticky focus bar directly below.
FORM: Grounded #4 control-room console fused with creator-hardware bench — seed 4c0ec1ca; split-flap per-row state + busytown labeled continuity kept as discipline.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
*/

import { useState, useRef, useEffect, useMemo } from "react";
import { FileText, Kanban, Calendar, MessageSquare, Code2, Folder, FolderCode, AlertTriangle, Clock3, Diamond } from "lucide-react";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { ProjectIcon } from "@/lib/workspace-icons";
import { cn, formatDate, STATUS_COLORS, getDueDateStatus, parseIsoLocal, formatRelative, plural } from "@/lib/utils";
import { findBottleneck } from "@/lib/board-bottleneck";
import { PRIORITY_CSS_COLORS } from "@/lib/constants";
import { CairnEvents, revealCard } from "@/lib/events";
import { Badge } from "@/components/ui/badge";
import { OverflowPill } from "@/components/ui/overflow-pill";
import { sortTagsByUsage, capTags } from "@/lib/tag-utils";
import { Button, FOCUS_RING } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useProjectMetrics } from "./useProjectMetrics";
import { ChatInputArea } from "@/components/chat/ChatInputArea";
import { modKey } from "@/components/layout/sidebar-utils";
import type { SuggestionItem } from "@/components/chat/ChatInput";
import { usePersonSuggestions } from "@/components/chat/usePersonSuggestions";
import { ProjectSettingsButton } from "./project-settings";
import { ProjectLifecycleActions } from "./project-lifecycle";
import { ReviewButton } from "./review-button";
import { SessionBrowser } from "@/components/agent/SessionBrowser";
import { useAgentSessionActions } from "@/components/agent/useAgentSessionActions";
import { CollapsibleSection } from "./primitives";
import { ProjectLinksSection } from "./project-links";
import { InstrumentCard, PanelHeading, SURFACE } from "@/components/ui/panel";
import { RecentActivityFeed, RecentAutomationRunsFeed, ShippedFeed, AtRiskFeed } from "./sections";
import type { TaskCard } from "@/types";
import { ProjectHealthRadar, useRadarAxes } from "./radar";
import { TaskFlowPanel, PriorityPanel, NotesSummaryPanel } from "./overview-panels";
import type { FocusFilter } from "./focus";
import { HeaderToolIcons } from "./header-tool-icons";
import { Tooltip } from "@/components/ui/tooltip";
import { findProjectNameClash } from "@cairn/shared/projects/naming";


export function ProjectOverview() {
  const {
    activeProjectId,
    activeWorkspaceId,
    activeSessionId,
    activeChatThreadId,
    projects,
    openSession,
    setView,
    setSessionPresentation,
    chatOpen,
    recentProjectRuns,
    fetchRecentProjectRuns,
    overviewCollapsedSections,
    toggleOverviewSection,
    updateProject,
  } = useCairnStore(
    useShallow((s) => ({
      activeProjectId: s.activeProjectId,
      activeWorkspaceId: s.activeWorkspaceId,
      activeSessionId: s.activeSessionId,
      activeChatThreadId: s.activeChatThreadId,
      projects: s.projects,
      openSession: s.openSession,
      setView: s.setView,
      setSessionPresentation: s.setSessionPresentation,
      chatOpen: s.chatOpen,
      recentProjectRuns: s.recentProjectRuns,
      fetchRecentProjectRuns: s.fetchRecentProjectRuns,
      overviewCollapsedSections: s.overviewCollapsedSections,
      toggleOverviewSection: s.toggleOverviewSection,
      updateProject: s.updateProject,
    })),
  );
  const project = projects.find((p) => p.id === activeProjectId);
  const metrics = useProjectMetrics(activeProjectId);
  const { handleNewSession: handleNewAgentSession } = useAgentSessionActions();
  const [sessionKind, setSessionKind] = useState<"chat" | "coding">("chat");
  const [focus, setFocus] = useState<FocusFilter>("all");

  useEffect(() => {
    if (!activeWorkspaceId || !activeProjectId) return;
    void fetchRecentProjectRuns(activeWorkspaceId, activeProjectId);
  }, [activeWorkspaceId, activeProjectId, fetchRecentProjectRuns]);

  const [chatInput, setChatInput] = useState("");
  const chatInputRef = useRef<HTMLTextAreaElement>(null);
  const bottomBarRef = useRef<HTMLDivElement>(null);
  const hasProject = !!project;
  const [bottomBarHeight, setBottomBarHeight] = useState(0);
  useEffect(() => {
    const el = bottomBarRef.current;
    if (!el) {
      setBottomBarHeight(0);
      return;
    }
    const ro = new ResizeObserver(() => setBottomBarHeight(el.offsetHeight));
    ro.observe(el);
    setBottomBarHeight(el.offsetHeight);
    return () => ro.disconnect();
    // hasProject: the bar only mounts once a project is active, so a first
    // render with none (fresh start, last project deleted) must re-measure.
  }, [chatOpen, hasProject]);

  const personSuggestions = usePersonSuggestions();
  const mentionSuggestions = useMemo<SuggestionItem[]>(() => {
    if (!metrics) return [];
    const items: SuggestionItem[] = [...personSuggestions];
    for (const note of metrics.notes) {
      items.push({ id: note.id, type: "note", title: note.title, subtitle: "Note" });
    }
    for (const card of metrics.allCards) {
      items.push({ id: card.id, type: "card", title: card.title, subtitle: `Task · ${card.priority}` });
    }
    return items;
  }, [metrics, personSuggestions]);

  function handleSendChat(submitted?: string) {
    // The composer owns the live draft; `chatInput` only mirrors external sets.
    const text = (submitted ?? chatInput).trim();
    if (!text) return;
    setChatInput("");
    if (sessionKind === "coding" && project?.codeDirectory) {
      void handleNewAgentSession("center", text);
      return;
    }
    setView("chat");
    window.dispatchEvent(CairnEvents.openChat(text, true));
  }

  // Derived with safe defaults for hook order - hooks must be called before early return
  const notes = useMemo(() => metrics?.notes ?? [], [metrics]);
  const columns = useMemo(() => metrics?.columns ?? [], [metrics]);
  const allCards = useMemo(() => metrics?.allCards ?? [], [metrics]);
  const doneCards = useMemo(() => metrics?.doneCards ?? [], [metrics]);
  const openCards = useMemo(() => metrics?.openCards ?? [], [metrics]);
  const completionRate = metrics?.completionRate ?? 0;
  const today = useMemo(() => metrics?.today ?? new Date(), [metrics]);
  const dueCards = useMemo(() => metrics?.dueCards ?? [], [metrics]);
  const overdueCount = metrics?.overdueCount ?? 0;
  const priorityCounts = useMemo(() => metrics?.priorityCounts ?? { urgent: 0, high: 0, medium: 0, low: 0 }, [metrics]);
  const pinnedNotes = useMemo(() => metrics?.pinnedNotes ?? [], [metrics]);
  const recentNotes = useMemo(() => metrics?.recentNotes ?? [], [metrics]);
  const projectTags = useMemo(() => metrics?.projectTags ?? [], [metrics]);
  const activityByDay = useMemo(() => metrics?.activityByDay ?? [], [metrics]);

  const headerTags = capTags(sortTagsByUsage(projectTags, notes, allCards), 4);

  // ---- derived headline insights ----
  const todayCount = dueCards.filter((c) => getDueDateStatus(c.dueDate) === "today").length;
  const needsAttention = overdueCount + todayCount;

  const bottleneck = useMemo(() => findBottleneck(columns, allCards), [columns, allCards]);

  // attention queue: overdue (by due asc) → today → upcoming (soonest future)
  const overdueCards = useMemo(() => dueCards.filter((c) => getDueDateStatus(c.dueDate) === "overdue"), [dueCards]);
  const todayCards = useMemo(() => dueCards.filter((c) => getDueDateStatus(c.dueDate) === "today"), [dueCards]);
  const upcomingCards = useMemo(() => dueCards.filter((c) => {
    const s = getDueDateStatus(c.dueDate);
    return s !== "overdue" && s !== "today";
  }), [dueCards]);
  const attentionQueue = useMemo<Array<{ card: TaskCard; label: string; tone: "overdue" | "today" | "upcoming" }>>(() => {
    const q: Array<{ card: TaskCard; label: string; tone: "overdue" | "today" | "upcoming" }> = [];
    if (overdueCards[0]) {
      const d = parseIsoLocal(overdueCards[0].dueDate!);
      d.setHours(0, 0, 0, 0);
      const days = Math.round((d.getTime() - today.getTime()) / 86_400_000);
      q.push({
        card: overdueCards[0],
        label: `Overdue · ${Math.abs(days)}d`,
        tone: "overdue",
      });
    }
    if (todayCards[0] && q.length < 3) {
      q.push({ card: todayCards[0], label: "Due today", tone: "today" });
    }
    if (upcomingCards[0] && q.length < 3) {
      const d = parseIsoLocal(upcomingCards[0].dueDate!);
      d.setHours(0, 0, 0, 0);
      const days = Math.round((d.getTime() - today.getTime()) / 86_400_000);
      q.push({
        card: upcomingCards[0],
        label: `Up next · in ${days}d`,
        tone: "upcoming",
      });
    }
    // fill to 3 with next overdue/today if still short
    if (q.length < 3 && overdueCards[1]) {
      const d = parseIsoLocal(overdueCards[1].dueDate!);
      d.setHours(0, 0, 0, 0);
      const days = Math.round((d.getTime() - today.getTime()) / 86_400_000);
      q.push({ card: overdueCards[1], label: `Overdue · ${Math.abs(days)}d`, tone: "overdue" });
    }
    return q;
  }, [overdueCards, todayCards, upcomingCards, today]);

  const instrumentPct = completionRate;
  const instrumentDone = doneCards.length;
  const instrumentTotal = allCards.length;

  // filter-aware counts for bar label
  const focusCounts = useMemo<Record<FocusFilter, number>>(() => ({
    all: openCards.length,
    today: todayCount,
    overdue: overdueCount,
    pinned: pinnedNotes.length,
  }), [openCards.length, todayCount, overdueCount, pinnedNotes.length]);

  const filteredQueue = useMemo(() => {
    if (!metrics) return [];
    if (focus === "all") return attentionQueue;
    if (focus === "overdue") return attentionQueue.filter((q) => q.tone === "overdue");
    if (focus === "today") return attentionQueue.filter((q) => q.tone === "today");
    return []; // pinned shows pinned notes instead, queue empty
  }, [attentionQueue, focus, metrics]);

  const filteredCards = useMemo(() => {
    if (!metrics) return [];
    if (focus === "overdue") return overdueCards;
    if (focus === "today") return todayCards;
    return openCards;
  }, [focus, openCards, overdueCards, todayCards, metrics]);

  const filteredPriorityCounts = useMemo(() => {
    if (!metrics) return { urgent: 0, high: 0, medium: 0, low: 0 };
    const cards = filteredCards;
    return {
      urgent: cards.filter((c) => c.priority === "urgent").length,
      high: cards.filter((c) => c.priority === "high").length,
      medium: cards.filter((c) => c.priority === "medium").length,
      low: cards.filter((c) => c.priority === "low").length,
    };
  }, [filteredCards, metrics]);

  const inProgressCol = columns.find((c) => c.type === "in_progress");
  const inProgressCount = inProgressCol ? allCards.filter((c) => c.columnId === inProgressCol.id).length : 0;
  const wipLimit = inProgressCol?.cardLimit;
  const wipStatus = wipLimit ? (inProgressCount > wipLimit ? "over" : inProgressCount === wipLimit ? "at limit" : "healthy") : null;

  const progressLabel = needsAttention > 0 ? "Progress · needs attention" : "Progress · on track";

  const radarAxes = useRadarAxes({
    completionRate,
    openCards,
    overdueCount,
    todayCount,
    notes,
    pinnedNotes,
    recentNotes,
    bottleneck,
    priorityCounts,
    columns,
    allCards,
    activityByDay,
  });


  const overviewContentId = "overview-content";
  const focusLabel: Record<FocusFilter, string> = {
    all: "All",
    today: "Due today",
    overdue: "Overdue",
    pinned: "Pinned",
  };
  const isCollapsed = (key: string) => Boolean(overviewCollapsedSections[`${project?.id ?? ""}:${key}`]);
  const toggleSection = (key: string) => {
    if (!project) return;
    toggleOverviewSection(project.id, key);
  };

  // Focus bar lift — dropshadow when sticky
  const focusBarRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [isFocusPinned, setIsFocusPinned] = useState(false);
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const bar = focusBarRef.current;
    if (!sentinel || !bar) return;
    const scrollRoot = bar.closest(".overflow-y-auto") as HTMLElement | null;
    const io = new IntersectionObserver(
      ([entry]) => setIsFocusPinned(!entry.isIntersecting),
      { root: scrollRoot, threshold: 0, rootMargin: "-8px 0px 0px 0px" }
    );
    io.observe(sentinel);
    return () => io.disconnect();
  }, []);

  const doneColId = useMemo(() => columns.find((c) => c.type === "done")?.id, [columns]);
  // columns sorted already via hook; ensure done last for display
  const flowColumns = [...columns].sort((a, b) => {
    const order = ["backlog", "todo", "in_progress", "review", "done"];
    return order.indexOf(a.type) - order.indexOf(b.type);
  });

  if (!project || !metrics) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="text-center text-[var(--text-tertiary)]">
          <Kanban size={32} className="mx-auto mb-3 opacity-40" />
          <p className="text-sm">Select a project to get started</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 relative w-full min-w-0 overflow-x-hidden">
      <div className="@container flex-1 overflow-y-auto overflow-x-hidden w-full min-w-0">
        <div
          className="max-w-[1240px] mx-auto w-full px-4 pt-4 md:px-7 md:pt-7 pb-8"
          style={{ paddingBottom: bottomBarHeight ? bottomBarHeight + 32 : undefined }}
        >
          {/* ── masthead — card wraps below on narrow, both full-width when stacked ── */}
          <div className="flex flex-col @4xl:flex-row flex-wrap gap-5 items-start mb-4">
            <div className="flex gap-4 items-start min-w-0 flex-1 min-w-[280px] w-full @4xl:w-auto">
              <div
                className="w-[52px] h-[52px] rounded-xl flex items-center justify-center flex-shrink-0 border border-[var(--border)] text-[var(--text-secondary)] shadow-elev-2"
                style={{ background: "linear-gradient(180deg, var(--surface-2), var(--surface-3))" }}
                aria-hidden="true"
              >
                <ProjectIcon name={project.icon} size={22} />
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="font-display text-3xl md:text-4xl font-normal leading-[1.08] tracking-tight text-balance break-words">
                  <ProjectNameEditable
                    name={project.name}
                    clashWith={(name) => findProjectNameClash(name, project.id, projects.filter((p) => p.workspaceId === project.workspaceId))?.name}
                    onRename={(name) => updateProject(project.id, { name })}
                  />{" "}
                  <span className="italic text-[var(--accent)]" style={{ letterSpacing: "-0.02em" }}>
                    {bottleneck ? `— ${bottleneck.name.toLowerCase()} holds ${bottleneck.count}` : `— ${instrumentPct}% complete`}
                  </span>
                </h1>
                {(() => {
                  if (project.description?.trim()) {
                    return (
                      <p className="text-base text-[var(--text-secondary)] mt-2.5 max-w-[62ch] leading-relaxed text-pretty break-words">
                        {project.description}
                      </p>
                    );
                  }
                  const recent = activityByDay[0]?.items[0];
                  const ctxLine = (() => {
                    if (needsAttention > 0) return `${needsAttention} of ${openCards.length} open tasks need attention${bottleneck ? `, and ${bottleneck.name} is holding ${bottleneck.count}` : ""}.`;
                    if (bottleneck) return `${bottleneck.name} is the bottleneck: ${bottleneck.count} of ${openCards.length} open tasks.`;
                    if (notes.length) return `${plural(notes.length, "note")}, ${recent ? `last edited ${formatRelative(recent.updatedAt)}` : "no recent activity"}.`;
                    return "Add notes and tasks to see your project context here";
                  })();
                  return <p className="text-base text-[var(--text-secondary)] mt-2.5 max-w-[62ch] leading-relaxed text-pretty break-words">{ctxLine}</p>;
                })()}
                <div className="flex items-center gap-2 flex-wrap mt-3">
                  <span
                    className={cn(
                      "text-xs font-medium px-2 py-0.5 rounded-full border border-[var(--border)]",
                      STATUS_COLORS[project.status],
                    )}
                  >
                    {project.status.replace("_", " ")}
                  </span>
                  {project.dueDate && (
                    <span className="inline-flex items-center gap-1 text-xs text-[var(--text-tertiary)]">
                      <Calendar size={10} />
                      {formatDate(project.dueDate)}
                    </span>
                  )}
                  {headerTags.shown.map(
                    (tag) => tag && <Badge key={tag.id} color={tag.color} size="xs">{tag.name}</Badge>,
                  )}
                  {headerTags.hidden.length > 0 && (
                    <OverflowPill count={headerTags.hidden.length} names={headerTags.hidden.map((t) => t.name)} />
                  )}
                </div>
                {/* at-a-glance: code folder + tool toggles — fills header emptiness, tools no longer need bottom panel */}
                <div className="flex items-center gap-2 mt-2.5 flex-wrap">
                  {project.codeDirectory ? (
                    <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)]">
                      <FolderCode size={12} className="text-[var(--accent)]" />
                      <span className="truncate max-w-[16ch]">{project.codeDirectory.split("/").pop() || "Code"}</span>
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--success)] ml-0.5" aria-hidden="true" />
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-full border border-dashed border-[var(--border)] bg-transparent text-[var(--text-tertiary)]">
                      <Folder size={12} /> No code folder
                    </span>
                  )}
                  <HeaderToolIcons projectId={project.id} workspaceId={project.workspaceId} />
                </div>
              </div>
              <div className="hidden @sm:block @4xl:hidden">
                <div className="flex items-center gap-1"><ReviewButton project={project} /><ProjectSettingsButton project={project} /></div>
              </div>
              <div className="hidden @4xl:flex">
                <div className="flex items-center gap-1"><ReviewButton project={project} /><ProjectSettingsButton project={project} /></div>
              </div>
            </div>

            {/* progress — an instrument: the ring holds the percentage, the numeral holds the count */}
            <InstrumentCard className="relative overflow-hidden w-full @4xl:w-[360px] flex-shrink-0">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{ background: "radial-gradient(520px 180px at 85% -10%, color-mix(in srgb,var(--accent) 14%, transparent), transparent 60%)" }}
              />
              <div className="relative flex justify-between items-start gap-4">
                <div className="min-w-0">
                  <div className="text-xs font-medium" style={{ color: needsAttention > 0 ? "var(--warning)" : "var(--text-tertiary)" }}>
                    {progressLabel}
                  </div>
                  <div className="font-display text-5xl leading-none tracking-tight tabular-nums mt-2">
                    {instrumentDone}
                    <span className="text-lg text-[var(--text-tertiary)]"> of {instrumentTotal}</span>
                  </div>
                  <div className="text-sm text-[var(--text-secondary)] mt-2">done, {openCards.length} still open</div>
                </div>
                <div className="relative w-[78px] h-[78px] flex-shrink-0 grid place-items-center" role="img" aria-label={`${instrumentPct}% complete`}>
                  <svg width={78} height={78} viewBox="0 0 74 74" className="-rotate-90">
                    <circle cx={37} cy={37} r={28} stroke="var(--surface-3)" strokeWidth={5} fill="none" />
                    <circle
                      cx={37}
                      cy={37}
                      r={28}
                      stroke="var(--accent)"
                      strokeWidth={5}
                      fill="none"
                      strokeLinecap="round"
                      strokeDasharray={175.93}
                      strokeDashoffset={175.93 - (instrumentPct / 100) * 175.93}
                      style={{ filter: "drop-shadow(0 0 6px color-mix(in srgb,var(--accent) 35%, transparent))", transition: "stroke-dashoffset .6s cubic-bezier(.4,0,.2,1)" }}
                    />
                  </svg>
                  <span className="absolute inset-0 grid place-items-center font-display text-lg tabular-nums text-[var(--text-primary)]">{instrumentPct}%</span>
                </div>
              </div>
              <div className="relative mt-3 h-[6px] rounded-full bg-[var(--surface-3)] overflow-hidden" role="progressbar" aria-valuenow={instrumentPct} aria-valuemin={0} aria-valuemax={100} aria-label="Project progress">
                <div
                  className="h-full rounded-full bg-[var(--accent)]"
                  style={{ width: `${instrumentPct}%`, boxShadow: "0 0 10px color-mix(in srgb,var(--accent) 35%, transparent)", transition: "width .7s cubic-bezier(.4,0,.2,1)" }}
                />
              </div>
              <div className="relative mt-2 flex justify-between text-xs text-[var(--text-tertiary)]">
                <span>Started {formatDate(project.createdAt)}</span>
                <span>{project.dueDate ? `Target ${formatDate(project.dueDate)}` : "No target date"}</span>
              </div>
              <div className="relative grid grid-cols-2 gap-2 mt-4">
                <Button size="md" onClick={() => setView("board")}>View board</Button>
                <Button size="md" variant="accent" onClick={() => setView("insights")}>Open insights</Button>
              </div>
            </InstrumentCard>
          </div>

          {/* sentinel for pin detection */}
          <div ref={sentinelRef} aria-hidden="true" className="h-px" />
          {/* ── focus bar (sticky) — actually filters content below ── */}
          <div
            ref={focusBarRef}
            className={cn(
              "sticky top-2 z-[5] flex items-center gap-2 px-3 py-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] mb-6 flex-wrap transition-shadow",
              isFocusPinned && "shadow-elev-2"
            )}
            style={{ backdropFilter: "blur(8px)" }}
            role="group"
            aria-label="Focus filters"
            aria-controls={overviewContentId}
          >
            <span className="text-xs font-medium text-[var(--text-tertiary)] mr-0.5">
              Focus
            </span>
            {(["all", "today", "overdue", "pinned"] as FocusFilter[]).map((k) => {
              const label =
                k === "all"
                  ? `All ${focusCounts.all}`
                  : k === "today"
                    ? `Due today ${focusCounts.today}`
                    : k === "overdue"
                      ? `Overdue ${focusCounts.overdue}`
                      : `Pinned ${focusCounts.pinned}`;
              const active = focus === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFocus(k)}
                  className={cn(
                    "px-3 py-1.5 rounded-full text-sm font-medium border transition-all whitespace-nowrap",
                    active
                      ? "bg-[var(--accent-dim)] text-[var(--accent)] border-[var(--accent)] font-semibold"
                      : "bg-[var(--surface-2)] text-[var(--text-secondary)] border-[var(--border)] hover:border-[var(--muted)] hover:text-[var(--text-primary)]",
                  )}
                  aria-pressed={active}
                  aria-controls={overviewContentId}
                >
                  {label}
                </button>
              );
            })}
            <span className="ml-auto text-xs text-[var(--text-tertiary)] tabular-nums hidden sm:inline" aria-live="polite">
              {focus === "all" ? "Showing all" : `Filtered to ${focusLabel[focus]}`}, {filteredQueue.length || focusCounts[focus]} items
            </span>
          </div>
          <span className="sr-only" aria-live="polite" aria-atomic="true">
            {focus === "all" ? `Showing all ${openCards.length} open tasks` : `Filtered to ${focusLabel[focus]} — ${filteredQueue.length || focusCounts[focus]} items`}
          </span>

          <div id={overviewContentId}>
          {/* ── at a glance — four facts in one raised strip; none repeats the hero or the ring ── */}
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-elev-1 overflow-hidden divide-y @2xl:divide-y-0 @2xl:divide-x divide-[var(--border-subtle)] flex flex-col @2xl:flex-row mb-6">
            {[
              {
                key: "attention", color: "var(--danger)", label: "Flagged", value: String(needsAttention), unit: `of ${openCards.length}`,
                detail: needsAttention > 0 ? `${overdueCount} overdue, ${todayCount} due today` : "All caught up", detailColor: needsAttention > 0 ? "var(--danger)" : "var(--success)",
              },
              {
                key: "shipped", color: "var(--success)", label: "Shipped", value: String(metrics ? metrics.shippedCards.length : doneCards.length), unit: metrics ? "this week" : "done",
                detail: instrumentTotal > 0 ? `${doneCards.length} done in total` : "No tasks yet",
              },
              {
                key: "knowledge", color: "var(--info)", label: "Knowledge", value: String(notes.length), unit: "notes",
                detail: `${pinnedNotes.length} pinned${notes.length > 0 && recentNotes[0] ? `, edited ${formatRelative(recentNotes[0].updatedAt)}` : ""}`,
              },
              {
                key: "bottleneck", color: "var(--warning)", label: "Bottleneck", value: bottleneck ? String(bottleneck.count) : "–", unit: bottleneck ? `in ${bottleneck.name}` : "",
                detail: bottleneck ? `${openCards.length} open in total` : "No column stands out",
              },
            ].map((k) => (
              <div key={k.key} className="flex-1 p-3.5 min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                  <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: k.color }} aria-hidden="true" />
                  {k.label}
                </div>
                <div className="font-display text-3xl leading-none tabular-nums mt-2 flex items-baseline gap-1.5">
                  {k.value}
                  {k.unit && <span className="font-sans text-xs text-[var(--text-tertiary)]">{k.unit}</span>}
                </div>
                <div className="text-xs mt-2 truncate" style={{ color: k.detailColor ?? "var(--text-tertiary)" }}>{k.detail}</div>
              </div>
            ))}
          </div>

          {/* ── attention queue — filtered by Focus, honest empty states ── */}
          <section className="mb-6">
            <PanelHeading
              title="Needs attention"
              note={needsAttention > 0 ? `${needsAttention} of ${openCards.length} open tasks` : undefined}
            />
          <div className="grid grid-cols-1 @xl:grid-cols-2 @5xl:grid-cols-3 gap-2.5" role="list" aria-label="Needs attention">
            {(focus === "pinned" ? [] : filteredQueue).length === 0 ? (
              <div className="@xl:col-span-2 @5xl:col-span-3 rounded-lg border border-dashed border-[var(--border)] p-4 flex items-center gap-3">
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-[var(--text-primary)]">
                    {focus === "overdue" ? "No overdue tasks" : focus === "today" ? "Nothing due today" : focus === "pinned" ? `${pinnedNotes.length} pinned notes, listed below` : "All caught up"}
                  </span>
                  <span className="block text-xs text-[var(--text-tertiary)]">
                    {focus === "all" && openCards.length > 0 ? `${openCards.length} open${bottleneck ? `, ${bottleneck.count} in ${bottleneck.name}` : ""}` : focus === "pinned" ? "Pinned notes keep their place under Notes" : "Nothing needs you right now."}
                  </span>
                </span>
                <Button size="sm" className="ml-auto" onClick={() => (focus === "pinned" ? setView("notes") : setView("board"))}>
                  {focus === "pinned" ? "Open notes" : "View board"}
                </Button>
              </div>
            ) : (
              (focus === "pinned" ? [] : filteredQueue).map(({ card, label, tone }) => {
                const col = columns.find((c) => c.id === card.columnId);
                const prioColor = PRIORITY_CSS_COLORS[card.priority] ?? "var(--text-tertiary)";
                return (
                  <button
                    key={card.id}
                    type="button"
                    role="listitem"
                    onClick={() => revealCard(setView, card.id)}
                    className={cn(
                      "w-full flex items-center gap-3 text-left rounded-xl border px-3.5 py-3 shadow-elev-1 transition-colors hover:bg-[var(--surface-3)]",
                      tone === "overdue" ? "border-[color-mix(in_srgb,var(--danger)_30%,var(--border))]" : tone === "today" ? "border-[color-mix(in_srgb,var(--warning)_30%,var(--border))]" : "border-[var(--border)]",
                      FOCUS_RING,
                    )}
                    style={{
                      background:
                        tone === "overdue"
                          ? "linear-gradient(180deg, color-mix(in srgb,var(--danger) 7%, var(--surface)), var(--surface))"
                          : tone === "today"
                            ? "linear-gradient(180deg, color-mix(in srgb,var(--warning) 7%, var(--surface)), var(--surface))"
                            : "var(--surface)",
                    }}
                  >
                    <span
                      className="w-[34px] h-[34px] rounded-[10px] grid place-items-center flex-shrink-0"
                      style={{
                        background: tone === "overdue" ? "color-mix(in srgb,var(--danger) 14%, transparent)" : tone === "today" ? "color-mix(in srgb,var(--warning) 14%, transparent)" : "var(--accent-dim)",
                        color: tone === "overdue" ? "var(--danger)" : tone === "today" ? "var(--warning)" : "var(--accent)",
                      }}
                      aria-hidden="true"
                    >
                      {tone === "overdue" ? <AlertTriangle size={14} /> : tone === "today" ? <Clock3 size={14} /> : <Diamond size={12} />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn("block text-2xs font-medium", tone === "overdue" ? "text-[var(--danger)]" : tone === "today" ? "text-[var(--warning)]" : "text-[var(--text-secondary)]")}>
                        {label}
                      </span>
                      <span className="block text-sm font-medium text-[var(--text-primary)] truncate">{card.title}</span>
                      <span className="flex items-center gap-1.5 text-xs text-[var(--text-tertiary)] truncate">
                        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: prioColor }} aria-hidden="true" />
                        {col?.name ?? "No column"}, {card.priority} priority
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
          </section>

          {/* ── bento: task flow + priority ───────────────────── */}
          <div className="grid grid-cols-1 @4xl:grid-cols-[1.55fr_0.95fr] gap-5 mb-6 [&>*]:min-w-0">
            <TaskFlowPanel
              flowColumns={flowColumns}
              focus={focus}
              filteredCards={filteredCards}
              allCards={allCards}
              openCards={openCards}
              doneColId={doneColId}
              bottleneck={bottleneck}
            />

            <PriorityPanel
              counts={focus === "overdue" || focus === "today" ? filteredPriorityCounts : priorityCounts}
              inProgressCount={inProgressCount}
              wipLimit={wipLimit}
              wipStatus={wipStatus}
            />
          </div>

          {/* ── project health radar — 6-axis instrument, same data as KPIs but shape reads balance at a glance ── */}
          <div className="mb-6">
            <ProjectHealthRadar axes={radarAxes} size={280} />
          </div>

          {/* ── notes summary — single CTA, replaces two All notes links ── */}
          <div className="mb-6">
            <NotesSummaryPanel notesCount={notes.length} pinnedNotes={pinnedNotes} recentNotes={recentNotes} />
          </div>
          {/* ── links: where the project's docs, channels and code live ── */}
          <div className="mb-6">
            <ProjectLinksSection project={project} />
          </div>
          {/* ── delivery: shipped this week + at risk ── */}
          {metrics && (
            <div className="grid grid-cols-1 @4xl:grid-cols-2 gap-5 mb-6 [&>*]:min-w-0">
              <CollapsibleSection
                title="Shipped this week"
                collapsed={isCollapsed("shipped")}
                onToggle={() => toggleSection("shipped")}
                collapsedView={<span className="text-xs text-[var(--text-secondary)]">{metrics.shippedCards.length} done in 7 days</span>}
              >
                <div>
                  {metrics.shippedCards.length === 0 ? (
                    <EmptyState title="Nothing finished in the last 7 days" className="py-4" />
                  ) : (
                    <div className="max-h-[240px] overflow-y-auto pr-1 -mr-1">
                      <ShippedFeed
                        cards={metrics.shippedCards}
                        columnName={(id) => metrics.columns.find((c) => c.id === id)?.name}
                        setView={setView}
                      />
                    </div>
                  )}
                </div>
              </CollapsibleSection>
              <CollapsibleSection
                title="At risk"
                collapsed={isCollapsed("atRisk")}
                onToggle={() => toggleSection("atRisk")}
                collapsedView={<span className="text-xs text-[var(--text-secondary)]">{metrics.atRisk.length} need attention</span>}
              >
                <div>
                  {metrics.atRisk.length === 0 ? (
                    <EmptyState title="Nothing overdue, blocked or stale" className="py-4" />
                  ) : (
                    <div className="max-h-[240px] overflow-y-auto pr-1 -mr-1">
                      <AtRiskFeed items={metrics.atRisk} setView={setView} />
                    </div>
                  )}
                </div>
              </CollapsibleSection>
            </div>
          )}

          {/* ── activity log — full width, trace LLM/MCP changes ── */}
          <div className="mb-6">
            <section className={SURFACE} style={{ borderLeft: "2px solid color-mix(in srgb, var(--accent) 60%, transparent)" }}>
              <PanelHeading
                title="Activity"
                note="Recently updated notes and tasks, including changes made by Cairn and connected apps"
                action={<span className="text-2xs tabular-nums text-[var(--text-tertiary)]">{activityByDay.reduce((n, g) => n + g.items.length, 0)} items</span>}
              />
              {activityByDay.length === 0 ? (
                <EmptyState title="No activity yet — LLM and MCP changes will appear here" className="py-6" />
              ) : (
                <div className="max-h-[320px] overflow-y-auto pr-1 -mr-1">
                  <RecentActivityFeed activityByDay={activityByDay} />
                </div>
              )}
            </section>
          </div>

          {/* ── runs + sessions — full width stacked ── */}
          <div className="grid grid-cols-1 gap-5 mb-6">
            <CollapsibleSection
              title="Recent runs"
              collapsed={isCollapsed("runs")}
              onToggle={() => toggleSection("runs")}
              action={{ label: "All automations", onClick: () => setView("automations") }}
              collapsedView={<span className="text-xs text-[var(--text-secondary)]">{recentProjectRuns.length} runs · last 5</span>}
            >
              <div>
                {recentProjectRuns.length === 0 ? (
                  <EmptyState title="No runs yet" className="py-4" />
                ) : (
                  <RecentAutomationRunsFeed runs={recentProjectRuns.slice(0, 5)} setView={setView} />
                )}
              </div>
            </CollapsibleSection>

            <CollapsibleSection
              title="Recent sessions"
              collapsed={isCollapsed("sessions")}
              onToggle={() => toggleSection("sessions")}
              action={{ label: "Open sessions", onClick: () => { if (activeChatThreadId) openSession(activeChatThreadId, "chat", "center"); else setSessionPresentation("center"); setView("chat"); } }}
              collapsedView={<span className="text-xs text-[var(--text-secondary)]">Resume where you left</span>}
            >
              <div>
                <SessionBrowser variant="preview" limit={4} activeSessionId={activeSessionId} />
                <div className="grid grid-cols-2 gap-2 mt-3">
                  <Button variant="default" size="sm" className="w-full" onClick={() => setView("chat")}>
                    New chat
                  </Button>
                  <Button variant="accent" size="sm" className="w-full" onClick={() => {
                    if (project.codeDirectory) void handleNewAgentSession("center", "");
                    else setView("chat");
                  }}>
                    New coding agent
                  </Button>
                </div>
              </div>
            </CollapsibleSection>
          </div>
        </div>

          {/* ── Empty state ───────────────────────────────────── */}
          {notes.length === 0 && allCards.length === 0 && (
            <div className="py-16 text-center">
              <Kanban size={40} strokeWidth={1.5} className="mx-auto mb-3 text-[var(--text-tertiary)] opacity-30" />
              <h3 className="text-lg font-semibold text-[var(--text-primary)] mb-2">Start building</h3>
              <p className="text-sm text-[var(--text-tertiary)] max-w-sm mx-auto mb-6">Add notes to capture ideas and tasks to track progress.</p>
              <div className="flex justify-center gap-3">
                <Button variant="accent" size="sm" onClick={() => setView("notes")}>
                  <FileText size={13} /> New note
                </Button>
                <Button variant="default" size="sm" onClick={() => setView("board")}>
                  <Kanban size={13} /> Open board
                </Button>
              </div>
            </div>
          )}

          {/* ── Archive / delete — last thing on the page, out of the daily path ── */}
          <section aria-label="Archive or delete project" className="mt-10 pt-5 border-t border-[var(--border-subtle)] max-w-xl">
            <ProjectLifecycleActions project={project} />
          </section>
        </div>
      </div>

      {/* pinned bottom composer — polished float, segmented control doesn't vanish */}
      {!chatOpen &&
        (() => {
          const placeholder =
            sessionKind === "coding"
              ? project.codeDirectory
                ? `Build in ${project.name} — e.g. clear ${bottleneck ? `${bottleneck.count} in ${bottleneck.name}` : `${openCards.length} open`}`
                : "Coding agent needs a code directory — open chat instead"
              : focus === "overdue" && overdueCount > 0
                ? `Fix ${overdueCount} overdue — ask Cairn to triage`
                : focus === "today" && todayCount > 0
                  ? `Plan ${todayCount} due today — ask Cairn`
                  : needsAttention > 0
                    ? `Fix ${needsAttention} needing attention — ask Cairn`
                    : bottleneck
                      ? `Summarize ${bottleneck.count} in ${bottleneck.name} — ask Cairn`
                      : `Ask Cairn about ${project.name} — notes, tasks, or vault`;
          return (
            <div ref={bottomBarRef} className="absolute bottom-0 left-0 right-0 p-2 md:p-3 pointer-events-none z-10">
              <div className="max-w-[1240px] mx-auto pointer-events-auto rounded-xl border border-[var(--border)] overflow-hidden supports-[backdrop-filter]:bg-[color-mix(in_srgb,var(--surface)_78%,transparent)] bg-[var(--surface)] backdrop-blur-xl" style={{ boxShadow: "0 12px 32px color-mix(in srgb, black 38%, transparent), 0 1px 4px color-mix(in srgb, black 20%, transparent)" }}>
                <div className="flex items-center gap-2 px-2.5 pt-2.5">
                  <div className="flex items-center gap-0.5 p-0.5 rounded-full bg-[var(--surface-2)] border border-[var(--border)]">
                    <button
                      type="button"
                      onClick={() => setSessionKind("chat")}
                      aria-pressed={sessionKind === "chat"}
                      className={cn(
                        "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors",
                        sessionKind === "chat"
                          ? "bg-[var(--accent-dim)] text-[var(--accent)] border-[var(--accent)]"
                          : "bg-transparent text-[var(--text-secondary)] border-transparent hover:text-[var(--text-primary)] hover:bg-[var(--surface-3)]",
                      )}
                    >
                      <MessageSquare size={11} /> Chat
                    </button>
                    <Tooltip content={project.codeDirectory ? "Coding agent — has code directory" : "No code directory — chat only"}>
                      <button
                        type="button"
                        onClick={() => setSessionKind("coding")}
                        aria-pressed={sessionKind === "coding"}
                        disabled={!project.codeDirectory}
                        className={cn(
                          "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border transition-colors",
                          !project.codeDirectory
                            ? "bg-transparent text-[var(--text-tertiary)] border-transparent opacity-60 cursor-not-allowed"
                            : sessionKind === "coding"
                              ? "bg-[var(--accent-dim)] text-[var(--accent)] border-[var(--accent)]"
                              : "bg-transparent text-[var(--text-secondary)] border-transparent hover:text-[var(--text-primary)] hover:bg-[var(--surface-3)]",
                        )}
                      >
                        <Code2 size={11} /> Coding agent
                      </button>
                    </Tooltip>
                  </div>
                  <span className="hidden sm:inline-flex items-center gap-1 text-2xs text-[var(--text-tertiary)] ml-1">
                    <span className="w-1 h-1 rounded-full bg-[var(--success)]" /> {project.name} · {instrumentDone}/{instrumentTotal}
                  </span>
                  <span className="ml-auto hidden md:inline text-2xs text-[var(--text-tertiary)]">{modKey()}/ · Shift+Enter</span>
                </div>
                <div className="p-1.5 md:p-2">
                  <ChatInputArea
                    ref={chatInputRef}
                    value={chatInput}
                    onChange={setChatInput}
                    onSubmit={(text) => handleSendChat(text)}
                    placeholder={placeholder}
                    variant="overview"
                    showSparkles
                    suggestions={mentionSuggestions}
                    providerModelTarget={sessionKind === "coding" && project.codeDirectory ? "agent" : "ai"}
                    statusText="Enter to send · mentions with @"
                  />
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
}

/**
 * The project title; click (or the sidebar's "Rename project…") to edit in place.
 * Enter or blur saves, Escape cancels. A name that would share another project's
 * notes folder is refused and the field stays open.
 */
function ProjectNameEditable({ name, onRename, clashWith }: {
  name: string;
  onRename: (name: string) => void;
  clashWith: (name: string) => string | undefined;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const inputRef = useRef<HTMLInputElement>(null);
  // Set once the edit is finished (saved or cancelled), so the blur that can
  // follow the input's removal doesn't save a second time or undo a cancel.
  const doneRef = useRef(false);

  const start = () => { setDraft(name); doneRef.current = false; setEditing(true); };

  useEffect(() => {
    window.addEventListener("cairn:rename-project", start);
    return () => window.removeEventListener("cairn:rename-project", start);
  });

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const next = draft.trim();
  const clash = next && next !== name ? clashWith(next) : undefined;

  const finish = (save: boolean) => {
    if (doneRef.current) return;
    if (save && clash) return; // keep editing; the hint says why
    doneRef.current = true;
    if (save && next && next !== name) onRename(next);
    setEditing(false);
  };

  if (editing) {
    return (
      <Tooltip content={clash ? `"${clash}" already uses this name` : ""} disabled={!clash}>
        <input
          ref={inputRef}
          aria-label="Project name"
          aria-invalid={clash ? true : undefined}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => finish(!clash)}
          onKeyDown={(e) => {
            if (e.key === "Enter") finish(true);
            else if (e.key === "Escape") finish(false);
          }}
          size={Math.max(draft.length, 4)}
          className={cn(
            "bg-transparent border-b outline-none font-display max-w-full",
            clash ? "border-[var(--danger)]" : "border-[var(--accent)]",
            FOCUS_RING,
          )}
        />
      </Tooltip>
    );
  }
  return (
    <Tooltip content="Rename project">
      <button
        type="button"
        onClick={start}
        className={cn("text-left rounded-sm hover:underline decoration-[var(--border)] underline-offset-4", FOCUS_RING)}
      >
        {name}
      </button>
    </Tooltip>
  );
}
