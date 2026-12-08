"use client";

import React, { useMemo, useState } from "react";
import { Archive, ArchiveRestore, Check, ChevronDown, ChevronRight, Copy, Hash, Plus, Search, Trash2 } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useCairnStore } from "@/store";
import { cn } from "@/lib/utils";
import { ProjectIcon } from "@/lib/workspace-icons";
import {
  CONTEXT_MENU_DANGER,
  ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger,
} from "@/components/ui/context-menu";
import type { Project } from "@/types";

/** A filter box appears once the list is longer than this. */
const FILTER_AT = 6;

interface ProjectStats { open: number; done: number; total: number }

/** Open / done / total tasks per project, with "done" meaning the project's done column. */
function useProjectStats(): Map<string, ProjectStats> {
  const { cards, columns } = useCairnStore(useShallow((s) => ({ cards: s.cards, columns: s.columns })));
  return useMemo(() => {
    const doneColumns = new Set(columns.filter((c) => c.type === "done").map((c) => c.id));
    const stats = new Map<string, ProjectStats>();
    for (const c of cards) {
      if (c.archivedAt) continue;
      const s = stats.get(c.projectId) ?? { open: 0, done: 0, total: 0 };
      s.total += 1;
      if (doneColumns.has(c.columnId)) s.done += 1; else s.open += 1;
      stats.set(c.projectId, s);
    }
    return stats;
  }, [cards, columns]);
}

export interface ProjectListProps {
  projects: Project[];
  archivedProjects: Project[];
  activeProjectId: string | null;
  /** Make a project the active one. */
  onOpen: (id: string) => void;
  onRestore: (id: string) => void;
  onArchive: (id: string) => void;
  onDelete: (project: Project) => void;
  onCreate: () => void;
  /** "page" fills the sidebar; "popover" is the narrower list beside the collapsed rail. */
  variant?: "page" | "popover";
  className?: string;
}

/**
 * Every project in the workspace, one row each, with its own right-click
 * menu. The sidebar shows it as a page that slides over the project's views;
 * the collapsed rail shows it in a popover.
 */
export function ProjectList({
  projects, archivedProjects, activeProjectId,
  onOpen, onRestore, onArchive, onDelete, onCreate,
  variant = "page", className,
}: ProjectListProps) {
  const stats = useProjectStats();
  const [filter, setFilter] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const q = filter.trim().toLowerCase();
  const match = (p: Project) => !q || p.name.toLowerCase().includes(q);
  const live = projects.filter(match);
  const archived = archivedProjects.filter(match);
  // A filter that only matches archived projects opens that group.
  const archivedOpen = showArchived || (!!q && archived.length > 0);

  return (
    <div className={cn("flex flex-col min-h-0", className)}>
      {/* Stays while it holds text, so a hidden query can't keep hiding projects. */}
      {(projects.length + archivedProjects.length > FILTER_AT || filter !== "") && (
        <label className="mx-1 mb-1.5 flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 focus-within:border-[var(--accent)]">
          <Search size={11} className="shrink-0 text-[var(--text-tertiary)]" />
          <input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && filter) { e.stopPropagation(); setFilter(""); }
              if (e.key === "Enter") {
                const first = live[0] ?? archived[0];
                if (!first) return;
                if (first.archivedAt) onRestore(first.id);
                onOpen(first.id);
              }
            }}
            placeholder="Filter projects"
            aria-label="Filter projects"
            className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] outline-none"
          />
        </label>
      )}

      <ul className="space-y-0.5" aria-label="Projects">
        {live.map((p) => (
          <ProjectRow
            key={p.id}
            project={p}
            stats={stats.get(p.id)}
            active={p.id === activeProjectId}
            compact={variant === "popover"}
            onOpen={() => onOpen(p.id)}
            menu={
              <>
                <ContextMenuItem onSelect={() => onOpen(p.id)}><Hash size={13} /> Open overview</ContextMenuItem>
                <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(p.name)}><Copy size={13} /> Copy name</ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem onSelect={() => onArchive(p.id)}><Archive size={13} /> Archive project</ContextMenuItem>
                <ContextMenuItem onSelect={() => onDelete(p)} className={CONTEXT_MENU_DANGER}><Trash2 size={13} /> Delete project…</ContextMenuItem>
              </>
            }
          />
        ))}
        {q && live.length === 0 && archived.length === 0 && (
          <li className="px-2.5 py-2 text-xs text-[var(--text-tertiary)]">No projects match “{filter.trim()}”</li>
        )}
      </ul>

      <button
        type="button"
        onClick={onCreate}
        className="mt-1 flex items-center gap-2 w-full rounded-md px-2.5 py-1.5 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]"
      >
        <Plus size={13} /> New project
      </button>

      {archived.length > 0 && (
        <div className="mt-2 pt-2 border-t border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={() => setShowArchived((v) => !v)}
            aria-expanded={archivedOpen}
            className="flex items-center gap-1.5 w-full px-2.5 py-1 text-2xs font-medium text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
          >
            {archivedOpen ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
            Archived
            <span className="ml-auto font-mono">{archived.length}</span>
          </button>
          {archivedOpen && (
            <ul className="mt-0.5 space-y-0.5" aria-label="Archived projects">
              {archived.map((p) => (
                <ProjectRow
                  key={p.id}
                  project={p}
                  stats={stats.get(p.id)}
                  archived
                  compact={variant === "popover"}
                  onOpen={() => { onRestore(p.id); onOpen(p.id); }}
                  menu={
                    <>
                      <ContextMenuItem onSelect={() => { onRestore(p.id); onOpen(p.id); }}><ArchiveRestore size={13} /> Restore and open</ContextMenuItem>
                      <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(p.name)}><Copy size={13} /> Copy name</ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem onSelect={() => onDelete(p)} className={CONTEXT_MENU_DANGER}><Trash2 size={13} /> Delete project…</ContextMenuItem>
                    </>
                  }
                />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function ProjectRow({
  project, stats, active = false, archived = false, compact = false, onOpen, menu,
}: {
  project: Project;
  stats: ProjectStats | undefined;
  active?: boolean;
  archived?: boolean;
  compact?: boolean;
  onOpen: () => void;
  menu: React.ReactNode;
}) {
  const total = stats?.total ?? 0;
  const pct = total > 0 ? Math.round(((stats?.done ?? 0) / total) * 100) : 0;
  const detail = archived
    ? "Archived · click to restore"
    : total === 0 ? "No tasks" : `${stats?.open ?? 0} open · ${pct}% done`;
  return (
    <li>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button
            type="button"
            onClick={onOpen}
            aria-current={active ? "true" : undefined}
            className={cn(
              "group flex w-full items-center gap-2.5 rounded-md px-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
              compact ? "py-1.5" : "py-2",
              active ? "bg-[var(--accent-dim)]" : "hover:bg-[var(--surface-2)] data-[state=open]:bg-[var(--surface-2)]",
            )}
          >
            <ProjectIcon
              name={project.icon}
              size={compact ? 13 : 14}
              className={cn("shrink-0", active ? "text-[var(--accent)]" : "text-[var(--text-tertiary)]")}
            />
            <span className="min-w-0 flex-1">
              <span className={cn(
                "block truncate text-xs font-medium leading-tight",
                active ? "text-[var(--accent)]" : archived ? "text-[var(--text-tertiary)]" : "text-[var(--text-primary)]",
              )}>
                {project.name}
              </span>
              {!compact && (
                <span className="mt-1 flex items-center gap-2">
                  {!archived && total > 0 && (
                    <span className="h-1 w-10 shrink-0 rounded-full bg-[var(--surface-3)] overflow-hidden" aria-hidden="true">
                      <span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${pct}%` }} />
                    </span>
                  )}
                  <span className="truncate text-2xs leading-none text-[var(--text-tertiary)]">{detail}</span>
                </span>
              )}
            </span>
            {compact && !archived && (stats?.open ?? 0) > 0 && (
              <span className="shrink-0 text-2xs font-mono text-[var(--text-tertiary)]">{stats?.open}</span>
            )}
            {archived && <ArchiveRestore size={12} className="shrink-0 text-[var(--text-tertiary)] opacity-0 group-hover:opacity-100" />}
            {active && <Check size={12} className="shrink-0 text-[var(--accent)]" />}
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent>{menu}</ContextMenuContent>
      </ContextMenu>
    </li>
  );
}
