"use client";

import React, { useMemo, useState, useCallback, useRef, useEffect } from "react";
import { FileText, Kanban, Workflow, Terminal, Hash, BarChart2, GitBranch, CalendarDays, Zap, Settings, Search, MessageSquare, Layers, FolderOpen, Activity, ChevronLeft, ChevronDown, ChevronRight, Copy, Archive, Trash2, Users, Gamepad2, Pencil, Merge } from "lucide-react";
import { CairnEvents, navigateAndReveal } from "@/lib/events";
import {
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { cn, getDueDateStatus, plural } from "@/lib/utils";
import { findBottleneck } from "@/lib/board-bottleneck";
import { isView } from "@/lib/views";
import { reportIpcError } from "@/lib/ipc/client";
import { EmptyState } from "@/components/ui/empty-state";
import { ProjectIcon, WorkspaceIcon } from "@/lib/workspace-icons";
import { countOpenCardsByProject, modKey, buildViewShortcutMap } from "../sidebar-utils";
import { SessionBrowser } from "@/components/agent/SessionBrowser";
import { RunningChatPins, usePinnedChatThreads } from "./RunningChatPins";
import { ProjectCreateForm } from "../sidebar/ProjectCreateForm";
import { useProjectMetrics } from "../project-overview/useProjectMetrics";
import { useRadarAxes } from "../project-overview/radar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SectionLabel } from "@/components/ui/labels";
import { ProjectList } from "../sidebar/ProjectList";
import { DeleteProjectDialog, MergeProjectDialog } from "../project-overview/project-lifecycle";
import type { Project } from "@/types";
import { IconButton } from "@/components/ui/icon-button";
import { useSecretTaps } from "@/components/arcade/useSecretTaps";
import { useTodayBadge } from "@/components/today/today-view";
import { MiniStack } from "@/components/today/today-stack";

export function DockSidebar() {
  const {
    sidebarCollapsed,
    toggleSidebar,
    activeWorkspaceId,
    activeProjectId,
    activeSessionId,
    activeView,
    workspaces,
    projects: allProjects,
    setActiveProject,
    setView,
    openCalendar,
    archiveProject,
    restoreProject,
    toggleSearch,
    toggleChat,
    cards,
    hiddenViews,
    chatOpen,
    searchOpen,
    createProject,
    workspaceToolsCollapsed,
    toggleWorkspaceToolsCollapsed,
    conversationsCollapsed,
    toggleConversationsCollapsed,
    arcadeUnlocked,
    setArcadeUnlocked,
  } = useCairnStore(
    useShallow((s) => ({
      sidebarCollapsed: s.sidebarCollapsed,
      toggleSidebar: s.toggleSidebar,
      activeWorkspaceId: s.activeWorkspaceId,
      activeProjectId: s.activeProjectId,
      activeSessionId: s.activeSessionId,
      activeView: s.activeView,
      workspaces: s.workspaces,
      projects: s.projects,
      setActiveProject: s.setActiveProject,
      setView: s.setView,
      openCalendar: s.openCalendar,
      archiveProject: s.archiveProject,
      restoreProject: s.restoreProject,
      toggleSearch: s.toggleSearch,
      toggleChat: s.toggleChat,
      cards: s.cards,
      hiddenViews: s.hiddenViews,
      chatOpen: s.chatOpen,
      searchOpen: s.searchOpen,
      createProject: s.createProject,
      workspaceToolsCollapsed: s.workspaceToolsCollapsed,
      toggleWorkspaceToolsCollapsed: s.toggleWorkspaceToolsCollapsed,
      conversationsCollapsed: s.conversationsCollapsed,
      toggleConversationsCollapsed: s.toggleConversationsCollapsed,
      arcadeUnlocked: s.arcadeUnlocked,
      setArcadeUnlocked: s.setArcadeUnlocked,
    }))
  );
  // Easter egg: five quick clicks on the workspace icon unlock the Arcade.
  const secretTap = useSecretTaps(
    useCallback(() => {
      setArcadeUnlocked(true);
      setView("arcade");
    }, [setArcadeUnlocked, setView]),
  );

  const workspace = useMemo(() => workspaces.find((w) => w.id === activeWorkspaceId), [workspaces, activeWorkspaceId]);
  // Today's state for its sidebar entry: off, gathering, or a brief not opened yet.
  const today = useTodayBadge(activeWorkspaceId ?? null);
  const todayHint = !today.enabled
    ? "Today: turn on a daily brief from your projects and apps"
    : today.running ? "Today: gathering your brief" : today.unseen ? "Today: a new brief is ready" : "Today: your daily brief";
  const todayIcon = (px: number) => (
    <MiniStack size={px} muted={!today.enabled} busy={today.running} dot={today.unseen && !isView(activeView, "today")} />
  );
  const workspaceProjects = useMemo(() => (activeWorkspaceId ? allProjects.filter((p) => p.workspaceId === activeWorkspaceId) : []), [activeWorkspaceId, allProjects]);
  // Archived projects leave the sidebar; the project menu lists them to restore.
  const projects = useMemo(() => workspaceProjects.filter((p) => !p.archivedAt), [workspaceProjects]);
  const archivedProjects = useMemo(() => workspaceProjects.filter((p) => p.archivedAt), [workspaceProjects]);
  const [deletingProject, setDeletingProject] = useState<Project | null>(null);
  const [mergingProject, setMergingProject] = useState<Project | null>(null);
  const openCounts = useMemo(() => countOpenCardsByProject(cards), [cards]);
  const activeMetrics = useProjectMetrics(activeProjectId);
  const mod = useMemo(() => modKey(), []);
  // Same ordering as the page.tsx key handler — Overview ⌘1, Notes ⌘2, then ⌘3+.
  const shortcutMap = useMemo(
    () => buildViewShortcutMap(hiddenViews as { has(view: string): boolean }),
    [hiddenViews],
  );
  const showPeople = !hiddenViews.has("people");

  const [creatingProject, setCreatingProject] = useState(false);
  // The open project (archived ones don't count), and which sidebar page shows.
  const project = projects.find((p) => p.id === activeProjectId);
  const [listOpen, setListOpen] = useState(false);
  const [railPickerOpen, setRailPickerOpen] = useState(false);
  // Set when the rail popover closes to open a dialog, so focus stays with the dialog.
  const keepFocusOnClose = useRef(false);
  const showList = listOpen || !project || creatingProject;
  // The page that slides away goes inert and drops focus, so a page the user
  // opens takes it: the list its current row, the project page its back button.
  const listPaneRef = useRef<HTMLDivElement>(null);
  const backButtonRef = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef<"list" | "project" | null>(null);
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    const el = target === "list"
      ? listPaneRef.current?.querySelector<HTMLElement>('[aria-current="true"]') ?? listPaneRef.current?.querySelector<HTMLElement>("ul button")
      : backButtonRef.current;
    el?.focus({ preventScroll: true });
  }, [showList]);
  const showProjectsPage = () => { pendingFocus.current = "list"; setListOpen(true); };
  const showProjectPage = () => { pendingFocus.current = "project"; setListOpen(false); };
  const openProject = (id: string) => {
    setActiveProject(id);
    setView("overview");
    if (sidebarCollapsed) setListOpen(false); else showProjectPage();
  };
  const [newProjectName, setNewProjectName] = useState("");
  const startCreateProject = () => { setCreatingProject(true); setNewProjectName(""); };
  const chatPins = usePinnedChatThreads();

  const commitCreateProject = async () => {
    if (!activeWorkspaceId || !newProjectName.trim()) { setCreatingProject(false); return; }
    setCreatingProject(false);
    setNewProjectName("");
    try {
      const proj = await createProject(activeWorkspaceId, newProjectName.trim());
      setActiveProject(proj.id);
      showProjectPage();
    } catch (err) {
      reportIpcError(err, "Couldn't create the project");
    }
  };

  const cancelCreateProject = () => { setCreatingProject(false); setNewProjectName(""); };

  // collapsed = dock icons only (48px / w-12). expanded = 244px with labels.
  const collapsed = sidebarCollapsed;

  return (
    <>
      {!collapsed && (
        <div className="fixed inset-0 bg-[color-mix(in_srgb,var(--background)_40%,transparent)] z-30 md:hidden" onClick={toggleSidebar} />
      )}
      <aside
        data-sidebar
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex flex-col border-r border-[var(--border)] bg-[var(--surface)] flex-shrink-0 overflow-hidden md:static md:translate-x-0 transition-[width,transform,opacity] duration-300 ease-in-out",
          collapsed ? "w-12 py-3 gap-1" : "w-[244px]"
        )}
        style={{ top: "var(--chrome-top)" }}
      >
        {/* collapsed dock */}
        <div aria-hidden={!collapsed} inert={!collapsed ? true : undefined} className={cn("flex flex-col items-center gap-1 w-full flex-1 min-h-0 transition-opacity duration-300", collapsed ? "opacity-100" : "opacity-0 pointer-events-none absolute inset-x-0 top-3")}>
          <IconButton label="Expand sidebar" tooltipSide="right" onClick={toggleSidebar} className="size-auto p-2 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]">
            <Layers size={16} />
          </IconButton>
          {(projects.length > 0 || archivedProjects.length > 0) && (
            <Popover open={railPickerOpen} onOpenChange={setRailPickerOpen}>
              <PopoverTrigger asChild>
                <IconButton
                  label={project?.name ?? "Switch project"} tooltipSide="right"
                  className="size-auto p-2 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]"
                >
                  {project ? <SidebarMiniRadar projectId={project.id} size={20} bare /> : <Layers size={15} />}
                </IconButton>
              </PopoverTrigger>
              <PopoverContent
                side="right"
                className="w-60 max-h-[70vh] overflow-y-auto p-1.5"
                onCloseAutoFocus={(e) => { if (keepFocusOnClose.current) { e.preventDefault(); keepFocusOnClose.current = false; } }}
              >
                <ProjectList
                  variant="popover"
                  projects={projects}
                  archivedProjects={archivedProjects}
                  activeProjectId={activeProjectId}
                  onOpen={(id) => { setRailPickerOpen(false); openProject(id); }}
                  onRestore={restoreProject}
                  onArchive={archiveProject}
                  onDelete={(p) => { keepFocusOnClose.current = true; setRailPickerOpen(false); setDeletingProject(p); }}
                  onCreate={() => { setRailPickerOpen(false); toggleSidebar(); startCreateProject(); }}
                />
              </PopoverContent>
            </Popover>
          )}
          <div className="w-5 h-px bg-[var(--border)] my-1" />
          <IconButton label="Search" tooltip={`Search (${mod}K)`} tooltipSide="right" onClick={toggleSearch} className={cn("size-auto p-2", searchOpen ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Search size={15} /></IconButton>
          {!hiddenViews.has("chat") && (
            <IconButton label="Chat" tooltip={`Chat (${mod}/)`} tooltipSide="right" onClick={toggleChat} className={cn("size-auto p-2", chatOpen ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><MessageSquare size={15} /></IconButton>
          )}
          <div className="w-5 h-px bg-[var(--border)] my-1" />
          <IconButton label="Overview" tooltip={`Overview (${shortcutMap.get("overview") ?? ""})`} tooltipSide="right" onClick={() => setView("overview")} className={cn("size-auto p-2", isView(activeView, "overview") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Hash size={15} /></IconButton>
          <IconButton label="Notes" tooltip={`Notes (${shortcutMap.get("notes") ?? ""})`} tooltipSide="right" onClick={() => setView("notes")} className={cn("size-auto p-2", isView(activeView, "notes") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><FileText size={15} /></IconButton>
          {!hiddenViews.has("board") && <IconButton label="Board" tooltip={`Board (${shortcutMap.get("board") ?? ""})`} tooltipSide="right" onClick={() => setView("board")} className={cn("size-auto p-2", isView(activeView, "board") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Kanban size={15} /></IconButton>}
          {!hiddenViews.has("calendar") && <IconButton label="Calendar" tooltip={`Calendar (${shortcutMap.get("calendar") ?? ""})`} tooltipSide="right" onClick={openCalendar} className={cn("size-auto p-2", (isView(activeView, "calendar") || isView(activeView, "calendar-all")) ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><CalendarDays size={15} /></IconButton>}
          {!hiddenViews.has("flow") && <IconButton label="Flow" tooltip={`Flow (${shortcutMap.get("flow") ?? ""})`} tooltipSide="right" onClick={() => setView("flow")} className={cn("size-auto p-2", isView(activeView, "flow") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Workflow size={15} /></IconButton>}
          {!hiddenViews.has("agent") && <IconButton label="Agent" data-tutorial="agent-view" tooltip={`Agent (${shortcutMap.get("agent") ?? ""})`} tooltipSide="right" onClick={() => setView("agent")} className={cn("size-auto p-2", isView(activeView, "agent") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Terminal size={15} /></IconButton>}
          <div className="flex-1" aria-hidden="true" />
          <div className="mt-auto w-full flex flex-col items-center gap-1 pt-2 border-t border-[var(--border)]">
            <IconButton label="Today" tooltip={todayHint} tooltipSide="right" onClick={() => setView("today")} className={cn("size-auto p-2", isView(activeView, "today") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}>{todayIcon(15)}</IconButton>
            <IconButton label="Automations" data-tutorial="automations-view" tooltipSide="right" onClick={() => setView("automations")} className={cn("size-auto p-2", isView(activeView, "automations") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Zap size={15} /></IconButton>
            {hiddenViews.has("calendar") && <IconButton label="Calendar" tooltipSide="right" onClick={() => setView("calendar-all")} className={cn("size-auto p-2", isView(activeView, "calendar-all") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><CalendarDays size={15} /></IconButton>}
            {showPeople && <IconButton label="People" tooltip={`People (${shortcutMap.get("people") ?? ""})`} tooltipSide="right" onClick={() => setView("people")} className={cn("size-auto p-2", isView(activeView, "people") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Users size={15} /></IconButton>}
            {!hiddenViews.has("graph") && <IconButton label="Knowledge Graph" tooltipSide="right" onClick={() => setView("graph")} className={cn("size-auto p-2", isView(activeView, "graph") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><GitBranch size={15} /></IconButton>}
            {!hiddenViews.has("insights") && <IconButton label="Insights" data-tutorial="insights-view" tooltipSide="right" onClick={() => setView("insights")} className={cn("size-auto p-2", isView(activeView, "insights") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><BarChart2 size={15} /></IconButton>}
            {!hiddenViews.has("usage") && <IconButton label="Usage" tooltipSide="right" onClick={() => setView("usage")} className={cn("size-auto p-2", isView(activeView, "usage") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Activity size={15} /></IconButton>}
            {arcadeUnlocked && <IconButton label="Arcade" tooltipSide="right" onClick={() => setView("arcade")} className={cn("size-auto p-2", isView(activeView, "arcade") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Gamepad2 size={15} /></IconButton>}
            <div className="w-5 h-px bg-[var(--border)] my-1" />
            <IconButton label="Settings" data-tutorial="settings-view" tooltipSide="right" onClick={() => setView("settings")} className={cn("size-auto p-2", isView(activeView, "settings") ? "text-[var(--text-primary)] bg-[var(--surface-2)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Settings size={15} /></IconButton>
          </div>
        </div>

        {/* expanded */}
        <div aria-hidden={collapsed} inert={collapsed ? true : undefined} className={cn("flex flex-col flex-1 min-h-0 w-full transition-opacity duration-300", collapsed ? "opacity-0 pointer-events-none absolute inset-x-0 top-0 h-0 overflow-hidden" : "opacity-100")}>
          {/* workspace header */}
          <div data-tutorial="workspace-switcher" className="flex items-center gap-2 px-3 h-11 border-b border-[var(--border-subtle)] flex-shrink-0">
            {/* Not a visible control: a hidden easter egg (see secretTap above). */}
            <span
              role="button"
              tabIndex={0}
              aria-label={workspace?.name ?? "Workspace"}
              onClick={secretTap}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  secretTap();
                }
              }}
              className="flex shrink-0 outline-none"
            >
              <WorkspaceIcon name={workspace?.icon} size={16} className="text-[var(--text-tertiary)]" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold truncate">{workspace?.name ?? "Workspace"}</div>
              <div className="text-2xs text-[var(--text-tertiary)]">{plural(projects.length, "project")} · local</div>
            </div>
            <IconButton label="Collapse sidebar" tooltipSide="right" onClick={toggleSidebar} className="size-auto p-1 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]">
              <ChevronLeft size={13} />
            </IconButton>
          </div>

          {mergingProject && (
            <MergeProjectDialog project={mergingProject} open onClose={() => setMergingProject(null)} />
          )}
          {deletingProject && (
            <DeleteProjectDialog project={deletingProject} open onClose={() => setDeletingProject(null)} />
          )}

          {/* Two pages, like mobile: the projects list, and the open project's views.
              Choosing a project slides to its page; the back chevron slides back. */}
          <div className="relative flex-1 min-h-0 overflow-hidden">
            <div
              aria-hidden={showList}
              inert={showList ? true : undefined}
              className={cn("absolute inset-0 flex flex-col transition-transform duration-300 ease-out motion-reduce:transition-none", showList ? "translate-x-full" : "translate-x-0")}
            >
              {project && (

                      <ContextMenu>
                      <ContextMenuTrigger asChild>
                      <div className="mx-2 mt-2.5 space-y-2">
                        {/* Switcher: its own control, so it reads as a button rather than a title. */}
                        {/* Back to the projects page: the list slides in from the left. */}
                        <button
                          ref={backButtonRef}
                          type="button"
                          data-tutorial={showList ? undefined : "projects-list"}
                          onClick={showProjectsPage}
                          aria-label={`Project: ${project.name}. Show all projects`}
                          className="group flex w-full items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-left hover:bg-[var(--surface-3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        >
                          <ChevronLeft size={13} className="shrink-0 text-[var(--text-tertiary)] group-hover:text-[var(--text-primary)] transition-transform group-hover:-translate-x-0.5" />
                          <ProjectIcon name={project.icon} size={14} className="text-[var(--accent)] shrink-0" />
                          <span className="text-sm font-semibold leading-none truncate flex-1">{project.name}</span>
                        </button>
                        {/* Metrics: read-only, so it no longer looks like part of the dropdown. */}
                        <div className="p-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] shadow-elev-1">
                        <div className="text-xs leading-none text-[var(--text-tertiary)] truncate">{project.description ?? "No description"}</div>
                        {(() => {
                          const total = activeMetrics?.allCards.length ?? 0;
                          const done = activeMetrics?.doneCards.length ?? 0;
                          const pct = activeMetrics?.completionRate ?? 0;
                          const open = activeMetrics?.openCards.length ?? openCounts.get(project.id) ?? 0;
                          const bottleneck = activeMetrics ? findBottleneck(activeMetrics.columns, activeMetrics.allCards) : null;
                          if (total === 0) {
                            return (
                              <div className="flex items-center gap-3 mt-2">
                                <div className="flex-1 min-w-0 text-2xs text-[var(--text-tertiary)]">No tasks yet</div>
                                <div className="shrink-0">
                                  <SidebarMiniRadar projectId={project.id} size={44} bare />
                                </div>
                              </div>
                            );
                          }
                          return (
                            <div className="flex items-center gap-3 mt-2">
                              <div className="flex-1 min-w-0">
                                <div className="h-1.5 rounded-full bg-[var(--surface-3)] overflow-hidden">
                                  <div className="h-full rounded-full bg-[var(--accent)] transition-all duration-500" style={{ width: `${pct}%` }} />
                                </div>
                                <div className="flex items-center gap-1 mt-1.5 text-2xs leading-none truncate">
                                  <span className="font-mono font-semibold text-[var(--text-primary)] tabular-nums">{done} / {total}</span>
                                  <span className="text-[var(--text-tertiary)] truncate">· {pct}% · {open} open</span>
                                </div>
                                {bottleneck && (
                                  <div className="mt-1 text-2xs leading-none italic truncate" style={{ fontFamily: "var(--font-display)", color: "var(--accent)" }}>
                                    {bottleneck.name.toLowerCase()} holds {bottleneck.count}
                                  </div>
                                )}
                              </div>
                              <div className="shrink-0">
                                <SidebarMiniRadar projectId={project.id} size={44} bare />
                              </div>
                            </div>
                          );
                        })()}
                        </div>
                      </div>
                      </ContextMenuTrigger>
                      <ContextMenuContent>
                        <ContextMenuItem onSelect={() => setView("overview")}>
                          <Hash size={13} /> Open overview
                        </ContextMenuItem>
                        <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(project.name)}>
                          <Copy size={13} /> Copy name
                        </ContextMenuItem>
                        <ContextMenuItem onSelect={() => navigateAndReveal(setView, "overview", CairnEvents.renameProject())}>
                          <Pencil size={13} /> Rename project…
                        </ContextMenuItem>
                        <ContextMenuSeparator />
                        <ContextMenuItem onSelect={() => archiveProject(project.id)}>
                          <Archive size={13} /> Archive project
                        </ContextMenuItem>
                        <ContextMenuItem onSelect={() => setMergingProject(project)}>
                          <Merge size={13} /> Merge into…
                        </ContextMenuItem>
                        <ContextMenuItem onSelect={() => setDeletingProject(project)} className="text-[var(--danger)]">
                          <Trash2 size={13} /> Delete project…
                        </ContextMenuItem>
                      </ContextMenuContent>
                      </ContextMenu>
              )}

              <nav data-tutorial="view-tabs" className="flex-1 overflow-y-auto py-3 px-2 space-y-4 min-h-0">
                <div>
                  <div className="text-2xs font-semibold tracking-[0.08em] uppercase text-[var(--text-tertiary)] px-2 mb-1.5">Views</div>
                  <div className="space-y-0.5">
                    <button onClick={() => setView("overview")} className={cn("flex items-center gap-2 w-full px-2.5 py-1.5 rounded-md text-xs font-medium", isView(activeView, "overview") ? "bg-[var(--accent-dim)] text-[var(--accent)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Hash size={13} /> Overview<span className="ml-auto text-2xs font-mono text-[var(--text-tertiary)]">{shortcutMap.get("overview")}</span></button>
                    <button onClick={() => setView("notes")} className={cn("flex items-center gap-2 w-full px-2.5 py-1.5 rounded-md text-xs font-medium", isView(activeView, "notes") ? "bg-[var(--accent-dim)] text-[var(--accent)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><FileText size={13} /> Notes<span className="ml-auto text-2xs font-mono text-[var(--text-tertiary)]">{shortcutMap.get("notes")}</span></button>
                    {!hiddenViews.has("board") && <button onClick={() => setView("board")} className={cn("flex items-center gap-2 w-full px-2.5 py-1.5 rounded-md text-xs font-medium", isView(activeView, "board") ? "bg-[var(--accent-dim)] text-[var(--accent)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Kanban size={13} /> Board<span className="ml-auto text-2xs font-mono text-[var(--text-tertiary)]">{shortcutMap.get("board")}</span></button>}
                    {!hiddenViews.has("calendar") && <button onClick={openCalendar} className={cn("flex items-center gap-2 w-full px-2.5 py-1.5 rounded-md text-xs font-medium", (isView(activeView, "calendar") || isView(activeView, "calendar-all")) ? "bg-[var(--accent-dim)] text-[var(--accent)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><CalendarDays size={13} /> Calendar<span className="ml-auto text-2xs font-mono text-[var(--text-tertiary)]">{shortcutMap.get("calendar")}</span></button>}
                    {!hiddenViews.has("flow") && <button onClick={() => setView("flow")} className={cn("flex items-center gap-2 w-full px-2.5 py-1.5 rounded-md text-xs font-medium", isView(activeView, "flow") ? "bg-[var(--accent-dim)] text-[var(--accent)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Workflow size={13} /> Flow<span className="ml-auto text-2xs font-mono text-[var(--text-tertiary)]">{shortcutMap.get("flow")}</span></button>}
                    {!hiddenViews.has("agent") && <button data-tutorial="agent-view" onClick={() => setView("agent")} className={cn("flex items-center gap-2 w-full px-2.5 py-1.5 rounded-md text-xs font-medium", isView(activeView, "agent") ? "bg-[var(--accent-dim)] text-[var(--accent)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Terminal size={13} /> Agent<span className="ml-auto text-2xs font-mono text-[var(--text-tertiary)]">{shortcutMap.get("agent")}</span></button>}
                  </div>
                </div>

                {/* Conversations — collapsible, like Views (no double label) */}
                {activeProjectId && (
                  <div>
                    <button
                      onClick={toggleConversationsCollapsed}
                      aria-expanded={!conversationsCollapsed}
                      aria-controls="dock-conversations"
                      className="flex items-center gap-1.5 w-full px-2 py-1 text-2xs font-semibold tracking-[0.08em] uppercase text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] transition-colors"
                    >
                      {conversationsCollapsed ? <ChevronRight size={10} className="shrink-0" /> : <ChevronDown size={10} className="shrink-0" />}
                      <span>Conversations</span>
                    </button>
                    <div
                      id="dock-conversations"
                      className={cn(
                        "grid transition-[grid-template-rows,opacity] duration-200 ease-in-out",
                        conversationsCollapsed ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100"
                      )}
                    >
                      <div className="overflow-hidden">
                        <div className="pt-1 px-1">
                          <SessionBrowser projectId={activeProjectId} variant="project" activeSessionId={activeSessionId} inline />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

              </nav>
            </div>

            <div
              ref={listPaneRef}
              data-tutorial={showList ? "projects-list" : undefined}
              aria-hidden={!showList}
              inert={!showList ? true : undefined}
              className={cn("absolute inset-0 flex flex-col transition-transform duration-300 ease-out motion-reduce:transition-none", showList ? "translate-x-0" : "-translate-x-full")}
            >
              <div className="flex items-center gap-2 px-3 pt-3 pb-1.5">
                <SectionLabel className="flex-1">Projects</SectionLabel>
                {project && (
                  <button
                    type="button"
                    onClick={showProjectPage}
                    className="flex min-w-0 items-center gap-1 rounded px-1.5 py-0.5 text-2xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]"
                  >
                    <span className="truncate max-w-[120px]">{project.name}</span>
                    <ChevronRight size={11} className="shrink-0" />
                  </button>
                )}
              </div>
              {creatingProject && (
                <div className="mx-2 mb-2 px-1">
                  <ProjectCreateForm value={newProjectName} onChange={setNewProjectName} onCommit={commitCreateProject} onCancel={cancelCreateProject} />
                </div>
              )}
              {projects.length === 0 && !creatingProject && (
                <div className="mx-2 mb-2 p-3 rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)]">
                  <EmptyState
                    icon={FolderOpen}
                    title={archivedProjects.length > 0 ? "No active projects" : "No projects yet"}
                    description={archivedProjects.length > 0 ? "Restore one below, or start a new one." : "Start one to hold your notes and tasks."}
                  />
                </div>
              )}
              <div className="flex-1 min-h-0 overflow-y-auto px-1.5 pb-3">
                <ProjectList
                  projects={projects}
                  archivedProjects={archivedProjects}
                  activeProjectId={activeProjectId}
                  onOpen={openProject}
                  onRestore={restoreProject}
                  onArchive={archiveProject}
                  onDelete={setDeletingProject}
                  onCreate={startCreateProject}
                />
              </div>
            </div>
          </div>

          {/* Workspace tools — collapsible pin (Automations → Usage), Settings stays pinned */}
          <div className="border-t border-[var(--border)] flex-shrink-0 bg-[var(--surface)]">
            {/* Collapsible header */}
            <button
              onClick={toggleWorkspaceToolsCollapsed}
              aria-expanded={!workspaceToolsCollapsed}
              aria-controls="dock-workspace-tools"
              className="flex items-center gap-1.5 w-full px-2.5 py-2 text-2xs font-semibold tracking-[0.08em] uppercase text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] transition-colors"
            >
              {workspaceToolsCollapsed ? <ChevronRight size={10} className="shrink-0" /> : <ChevronDown size={10} className="shrink-0" />}
              <span>Workspace</span>
              {workspaceToolsCollapsed && chatPins.length > 0 && (
                <span className="ml-auto w-1.5 h-1.5 rounded-full bg-[var(--accent)] shrink-0" aria-hidden="true" />
              )}
            </button>

            {/* Collapsible body: Automations → Usage */}
            <div
              id="dock-workspace-tools"
              inert={workspaceToolsCollapsed ? true : undefined}
              className={cn(
                "grid transition-[grid-template-rows,opacity] duration-200 ease-in-out",
                workspaceToolsCollapsed ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr] opacity-100"
              )}
            >
              <div className="overflow-hidden">
                <div className="px-2 pb-2 space-y-0.5">
                  <RunningChatPins />
                  {/* Today and Automations — prominent, above workspace views */}
                  <button onClick={() => setView("today")} className={cn("flex items-center gap-2 w-full rounded-md px-2 py-1.5 text-xs transition-colors", isView(activeView, "today") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}>
                    {todayIcon(13)}<span>Today</span>
                    {today.enabled && (today.running || today.unseen) && (
                      <span className="ml-auto text-2xs text-[var(--text-tertiary)]">{today.running ? "Gathering" : "Ready"}</span>
                    )}
                  </button>
                  <button data-tutorial="automations-view" onClick={() => setView("automations")} className={cn("flex items-center gap-2 w-full rounded-md px-2 py-1.5 text-xs transition-colors", isView(activeView, "automations") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}>
                    <Zap size={13} /><span>Automations</span>
                  </button>
                  <div className="my-1.5 border-t border-[var(--border-subtle)]" />
                  {hiddenViews.has("calendar") && (
                  <button onClick={() => setView("calendar-all")} className={cn("flex items-center gap-2 w-full rounded-md px-2 py-1.5 text-xs transition-colors", isView(activeView, "calendar-all") ? "text-[var(--accent)] bg-[var(--accent-dim)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}>
                    <CalendarDays size={13} /><span>Calendar</span><span className="ml-auto text-2xs text-[var(--text-tertiary)]">all</span>
                  </button>
                  )}
                  {showPeople && <button onClick={() => setView("people")} className={cn("flex items-center gap-2 w-full rounded-md px-2 py-1.5 text-xs transition-colors", isView(activeView, "people") ? "bg-[var(--surface-2)] text-[var(--text-primary)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Users size={13} /><span>People</span></button>}
                  {!hiddenViews.has("graph") && <button onClick={() => setView("graph")} className={cn("flex items-center gap-2 w-full rounded-md px-2 py-1.5 text-xs transition-colors", isView(activeView, "graph") ? "bg-[var(--surface-2)] text-[var(--text-primary)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><GitBranch size={13} /><span>Knowledge Graph</span></button>}
                  {!hiddenViews.has("insights") && <button data-tutorial="insights-view" onClick={() => setView("insights")} className={cn("flex items-center gap-2 w-full rounded-md px-2 py-1.5 text-xs transition-colors", isView(activeView, "insights") ? "bg-[var(--surface-2)] text-[var(--text-primary)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><BarChart2 size={13} /><span>Insights</span></button>}
                  {!hiddenViews.has("usage") && <button onClick={() => setView("usage")} className={cn("flex items-center gap-2 w-full rounded-md px-2 py-1.5 text-xs transition-colors", isView(activeView, "usage") ? "bg-[var(--surface-2)] text-[var(--text-primary)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Activity size={13} /><span>Usage</span></button>}
                  {arcadeUnlocked && <button onClick={() => setView("arcade")} className={cn("flex items-center gap-2 w-full rounded-md px-2 py-1.5 text-xs transition-colors", isView(activeView, "arcade") ? "bg-[var(--surface-2)] text-[var(--text-primary)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}><Gamepad2 size={13} /><span>Arcade</span></button>}
                </div>
              </div>
            </div>

            {/* Settings — always visible, outside collapsible */}
            <div className="px-2 pb-2">
              <div className="my-1.5 border-t border-[var(--border-subtle)]" />
              <button data-tutorial="settings-view" onClick={() => setView("settings")} className={cn("flex items-center gap-2 w-full px-2.5 py-1.5 rounded-md text-xs", isView(activeView, "settings") ? "bg-[var(--surface-2)] text-[var(--text-primary)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)]")}><Settings size={13} /> Settings</button>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}

function SidebarMiniRadar({ projectId, size: sizeProp, bare }: { projectId: string; size?: number; bare?: boolean }) {
  const metrics = useProjectMetrics(projectId);
  const todayCount = metrics ? metrics.dueCards.filter((c) => getDueDateStatus(c.dueDate) === "today").length : 0;
  const bottleneck = metrics ? findBottleneck(metrics.columns, metrics.allCards) : null;
  const axes = useRadarAxes({
    completionRate: metrics?.completionRate ?? 0,
    openCards: metrics?.openCards ?? { length: 0 } as never,
    overdueCount: metrics?.overdueCount ?? 0,
    todayCount,
    notes: metrics?.notes ?? { length: 0 } as never,
    pinnedNotes: metrics?.pinnedNotes ?? { length: 0 } as never,
    recentNotes: metrics?.recentNotes ?? { length: 0 } as never,
    bottleneck,
    priorityCounts: metrics?.priorityCounts ?? { urgent: 0, high: 0, medium: 0, low: 0 },
    columns: metrics?.columns ?? [],
    allCards: metrics?.allCards ?? { length: 0 } as never,
    activityByDay: metrics?.activityByDay ?? [],
  });

  if (!metrics) return null;

  const size = sizeProp ?? 110;
  const cx = size / 2;
  const cy = size / 2;
  const radius = bare ? size * 0.38 : 34;
  const n = axes.length;
  const angleFor = (i: number) => (Math.PI * 2 * i) / n - Math.PI / 2;
  const pointFor = (v: number, i: number) => {
    const a = angleFor(i);
    const r = radius * Math.max(0, Math.min(1, v));
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as const;
  };
  const pts = axes.map((ax, i) => pointFor(ax.value, i).join(",")).join(" ");
  const gridPts = axes.map((_, i) => {
    const a = angleFor(i);
    return `${cx + Math.cos(a) * radius},${cy + Math.sin(a) * radius}`;
  }).join(" ");

  const avg = Math.round(axes.reduce((s, a) => s + a.value, 0) / axes.length * 100);

  if (bare) {
    return (
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="block overflow-visible shrink-0" aria-label={`Health ${avg}%`}>
        <polygon points={gridPts} fill="none" stroke="var(--border)" strokeWidth={1} opacity={0.45} />
        <polygon points={pts} fill="color-mix(in srgb,var(--accent) 18%, transparent)" stroke="var(--accent)" strokeWidth={1.25} strokeLinejoin="round" />
        {axes.map((ax, i) => {
          const [x, y] = pointFor(ax.value, i);
          return <circle key={ax.key} cx={x} cy={y} r={1.8} fill="var(--accent)" stroke="var(--surface-2)" strokeWidth={0.8} />;
        })}
      </svg>
    );
  }

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-2">
      <div className="flex items-center gap-1.5 mb-1">
        <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)]" />
        <span className="text-2xs font-semibold tracking-[0.08em] uppercase text-[var(--text-tertiary)]">Health</span>
        <span className="ml-auto text-2xs font-mono text-[var(--text-secondary)]">{avg}%</span>
      </div>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="block mx-auto overflow-visible">
        <polygon points={gridPts} fill="none" stroke="var(--border)" strokeWidth={1} opacity={0.5} />
        {[0.33, 0.66].map((f) => {
          const r = radius * f;
          const g = axes.map((_, i) => {
            const a = angleFor(i);
            return `${cx + Math.cos(a) * r},${cy + Math.sin(a) * r}`;
          }).join(" ");
          return <polygon key={f} points={g} fill="none" stroke="var(--border)" strokeWidth={1} opacity={0.3} />;
        })}
        {axes.map((_, i) => {
          const a = angleFor(i);
          const x2 = cx + Math.cos(a) * radius;
          const y2 = cy + Math.sin(a) * radius;
          return <line key={i} x1={cx} y1={cy} x2={x2} y2={y2} stroke="var(--border)" strokeWidth={1} opacity={0.4} />;
        })}
        <polygon points={pts} fill="color-mix(in srgb,var(--accent) 16%, transparent)" stroke="var(--accent)" strokeWidth={1.5} strokeLinejoin="round" />
        {axes.map((ax, i) => {
          const [x, y] = pointFor(ax.value, i);
          return <circle key={ax.key} cx={x} cy={y} r={2.5} fill="var(--accent)" stroke="var(--surface-2)" strokeWidth={1} />;
        })}
      </svg>
    </div>
  );
}
