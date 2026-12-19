"use client";

import React, { useEffect, useState, useMemo } from "react";
import {
  Search,
  Plus,
  Bell,
  Menu,
  FileText,
  Kanban,
  MessageSquare,
} from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/utils";
import { AgentActivityDot, agentSidebarShortcut, useAgentActivity } from "@/components/agent/AgentSidebarSwitch";
import { SyncStatusIndicator } from "../sync-status-indicator";
import { NeedsYouIndicator } from "@/components/agent/NeedsYouIndicator";
import { QuickSettings } from "../QuickSettings";
import { Tooltip } from "@/components/ui/tooltip";
import { platformName } from "@/lib/ipc/platform";
import { Button } from "@/components/ui/button";
import { WorkspaceIcon, ProjectIcon } from "@/lib/workspace-icons";
import { modKey } from "../sidebar-utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown";
import { revealCard } from "@/lib/events";
import { IconButton } from "@/components/ui/icon-button";

export function UnifiedRail() {
  const [platform, setPlatform] = useState<"darwin" | "win32" | "linux" | null>(null);
  const {
    workspaces,
    projects,
    activeWorkspaceId,
    activeProjectId,
    hiddenViews,
    toggleSidebar,
    toggleSearch,
    toggleRail,
    setView,
    railOpen,
    notificationUnreadCount,
    notificationOpen,
    setNotificationOpen,
    runningAutomationCount,
  } = useCairnStore(
    useShallow((s) => ({
      workspaces: s.workspaces,
      projects: s.projects,
      activeWorkspaceId: s.activeWorkspaceId,
      activeProjectId: s.activeProjectId,
      hiddenViews: s.hiddenViews,
      toggleSidebar: s.toggleSidebar,
      toggleSearch: s.toggleSearch,
      toggleRail: s.toggleRail,
      setView: s.setView,
      railOpen: s.railOpen || s.sessionPresentation === "center",
      notificationUnreadCount: s.notificationUnreadCount,
      notificationOpen: s.notificationOpen,
      setNotificationOpen: s.setNotificationOpen,
      runningAutomationCount: s.runningAutomationCount,
    }))
  );

  useEffect(() => {
    queueMicrotask(() => {
      setPlatform(platformName() ?? "linux");
    });
  }, []);

  const workspace = useMemo(() => workspaces.find((w) => w.id === activeWorkspaceId), [workspaces, activeWorkspaceId]);
  const project = useMemo(() => projects.find((p) => p.id === activeProjectId), [projects, activeProjectId]);
  const activity = useAgentActivity();

  const isMac = platform === "darwin";
  const isWin = platform === "win32";

  // Don't render until platform known to avoid flicker — like TitleBar does, but UnifiedRail must render something to avoid layout shift.
  // Render a 44px placeholder if null.
  if (!platform) {
    return <div className="h-pane-header border-b border-[var(--border)] bg-[var(--surface)] flex-shrink-0" />;
  }

  return (
    <header
      className="relative flex items-center h-pane-header px-3 border-b border-[var(--border)] bg-[var(--surface)] flex-shrink-0 gap-2"
      style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
    >
      {/* macOS traffic lights inset — 80px like TitleBar */}
      {isMac && <div style={{ width: 80, flexShrink: 0 }} aria-hidden="true" />}

      {/* Left: mobile sidebar toggle + wordmark + breadcrumb + meta pills */}
      <div className="flex items-center gap-2 min-w-0 flex-shrink" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
        <Button variant="ghost" size="sm" onClick={toggleSidebar} className="md:hidden p-1 text-[var(--text-secondary)] shrink-0" aria-label="Toggle sidebar">
          <Menu size={14} />
        </Button>

        <span className="hidden sm:flex items-center gap-1.5 text-xs font-semibold tracking-tight text-[var(--text-primary)] shrink-0">
          <span className="hidden lg:inline">Cairn</span>
        </span>

        <nav className="hidden md:flex items-center gap-1 text-xs text-[var(--text-tertiary)] min-w-0 shrink">
          <span className="w-px h-3 bg-[var(--border)] mx-1 hidden lg:block" />
          <WorkspaceIcon name={workspace?.icon} size={12} className="shrink-0 hidden lg:block" />
          <span className="truncate max-w-[10ch] hidden lg:inline">{workspace?.name}</span>
          {project && (
            <>
              <span className="hidden lg:inline text-[var(--text-tertiary)]">/</span>
              <ProjectIcon name={project.icon} size={12} className="shrink-0 text-[var(--text-secondary)]" />
              <span className="text-[var(--text-secondary)] font-medium truncate max-w-[12ch]">{project.name}</span>
            </>
          )}
        </nav>

      </div>

      {/* Center: omnibox — true window-centered (absolute) so 80px Mac inset doesn't pull it off) */}
      <div className="hidden sm:flex absolute left-1/2 -translate-x-1/2 items-center">
        <button
          onClick={toggleSearch}
          data-tutorial="search-bar"
          style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
          className="w-[280px] lg:w-[320px] flex items-center gap-2 h-7 px-3 rounded-full border border-[var(--border)] bg-[var(--surface-2)] text-xs text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] hover:border-[var(--muted)] hover:bg-[var(--surface-3)] transition-colors min-w-0"
          aria-label="Search"
        >
          <Search size={12} className="shrink-0" />
          <span className="truncate hidden lg:inline">Search notes, tasks, or ask…</span>
          <span className="truncate lg:hidden">Search…</span>
          <span className="ml-auto hidden lg:inline-flex font-mono text-2xs px-1.5 py-0.5 rounded border border-[var(--border)] bg-[var(--surface)]">{`${modKey(isMac)}K`}</span>
        </button>
      </div>

      {/* Spacer to keep right zone from overlapping absolute search on narrow widths */}
      <div className="flex-1 hidden sm:block" aria-hidden="true" />
      <div className="flex-1 sm:hidden" aria-hidden="true" />

      {/* Right zone: chat, quicksettings, running, sync, bell, new */}
      <div className="flex items-center gap-1 shrink-0" style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}>
        <IconButton label="Search" data-tutorial="search-bar" onClick={toggleSearch} className="size-auto sm:hidden p-1.5 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]">
          <Search size={14} />
        </IconButton>

        {(!hiddenViews.has("chat") || !hiddenViews.has("agent")) && (
          <Tooltip side="bottom" content={`${railOpen ? "Hide" : "Show"} conversations (${agentSidebarShortcut()})`}>
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleRail}
              className={cn(railOpen && "text-[var(--accent)] bg-[var(--accent-dim)]")}
              aria-label="Conversations"
              aria-pressed={railOpen}
              data-tutorial="chat-toggle"
            >
              <MessageSquare size={13} />
              <span className="text-xs hidden lg:inline">Conversations</span>
              {!railOpen && <AgentActivityDot {...activity} />}
            </Button>
          </Tooltip>
        )}

        {/* A coding session waiting on an approval or an answer, on every view. */}
        <NeedsYouIndicator />

        <QuickSettings />

        {runningAutomationCount > 0 && (
          <IconButton
            label="Automations running" tooltip={`${runningAutomationCount} automation${runningAutomationCount === 1 ? "" : "s"} running`}
            onClick={() => setView("automations")}
            className="w-7 h-7 text-[var(--accent)] hover:bg-[var(--surface-2)]"
          >
            <Spinner size={14} />
          </IconButton>
        )}

        <IconButton
          label={notificationUnreadCount > 0 ? `Notifications — ${notificationUnreadCount} unread` : "Notifications"}
          onClick={() => setNotificationOpen(!notificationOpen)}
          data-notification-toggle
          className={cn("relative w-7 h-7", notificationUnreadCount > 0 ? "text-[var(--accent)] hover:bg-[var(--surface-2)]" : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}
          aria-expanded={notificationOpen}
        >
          <Bell size={14} className={cn(notificationUnreadCount > 0 && "animate-bell-wobble fill-[var(--accent)]")} />
        </IconButton>

        <SyncStatusIndicator />

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--accent)] text-[var(--accent-fg)] text-xs font-semibold hover:bg-[var(--accent-hover)] transition-colors shrink-0"
              aria-label="New"
            >
              <Plus size={12} /> <span className="hidden lg:inline">New</span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem
              onClick={() => {
                const s = useCairnStore.getState();
                if (!s.activeProjectId) return;
                // Create directly via store so it works even when NotesView isn't mounted yet
                const note = s.createNote(s.activeProjectId, "Untitled Note", "note");
                s.setView("notes");
                // Wait for NotesView to mount before revealing + scrolling in hierarchy
                requestAnimationFrame(() => {
                  requestAnimationFrame(() => {
                    window.dispatchEvent(new CustomEvent("cairn:select-note", { detail: { noteId: note.id } }));
                  });
                });
              }}
              className="flex items-center gap-2 text-xs"
            >
              <FileText size={12} className="text-[var(--info)]" /> New note
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                const s = useCairnStore.getState();
                const pid = s.activeProjectId;
                if (!pid) return;
                const cols = s.columns.filter((c) => c.projectId === pid).sort((a, b) => a.order - b.order);
                const target = cols.find((c) => c.type === "todo") ?? cols.find((c) => c.type === "backlog") ?? cols[0];
                if (!target) return;
                const card = s.createCard(target.id, pid, "New task");
                // Reveal opens detail + ensures board is mounted and scrolled to column
                revealCard(s.setView, card.id);
              }}
              className="flex items-center gap-2 text-xs"
            >
              <Kanban size={12} className="text-[var(--accent)]" /> New task
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {isWin && <div style={{ width: 138, flexShrink: 0 }} aria-hidden="true" />}
    </header>
  );
}
