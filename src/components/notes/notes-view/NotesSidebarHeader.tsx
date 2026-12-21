"use client";

import { Fragment } from "react";
import { Plus, Wand2, LayoutTemplate, FolderPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown";
import { templateDisplayName } from "../../../../shared/notes/templates";
import type { Note } from "@/types";

interface NotesSidebarHeaderProps {
  aiEnabled: boolean;
  onOpenPrd: () => void;
  onNewFolder: () => void;
  onNewNote: () => void;
  workspaceTemplates: Note[];
  activeProjectId: string | null;
  projectNameById: Map<string, string>;
  activeNote: Note | null;
  onNewFromTemplate: (template: Note) => void;
  onSaveAsTemplate: (note: Note) => void;
  onCreateTemplate: () => void;
}

/** Sidebar title row: PRD, new folder, new note and the template menu. */
export function NotesSidebarHeader({
  aiEnabled,
  onOpenPrd,
  onNewFolder,
  onNewNote,
  workspaceTemplates,
  activeProjectId,
  projectNameById,
  activeNote,
  onNewFromTemplate,
  onSaveAsTemplate,
  onCreateTemplate,
}: NotesSidebarHeaderProps) {
  return (
    <div className="flex items-center justify-between px-3 h-pane-header border-b border-[var(--border)] flex-shrink-0">
      <span className="text-xs font-medium text-[var(--text-secondary)]">Notes</span>
      <div className="flex items-center gap-0.5">
        {aiEnabled && (
          <Tooltip content="Generate PRD with AI">
            <Button variant="ghost" size="icon" aria-label="Generate PRD with AI" onClick={onOpenPrd}>
              <Wand2 size={13} />
            </Button>
          </Tooltip>
        )}
        <Tooltip content="New folder">
          <Button variant="ghost" size="icon" onClick={onNewFolder}><FolderPlus size={13} /></Button>
        </Tooltip>
        <Tooltip content="New note">
          <Button variant="ghost" size="icon" onClick={onNewNote}><Plus size={14} /></Button>
        </Tooltip>
        <DropdownMenu>
          <Tooltip content="New from template">
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon"><LayoutTemplate size={13} /></Button>
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent align="end" className="w-60 max-h-[60vh] overflow-y-auto">
            {workspaceTemplates.length === 0 ? (
              <div className="px-2 py-1.5 text-xs text-[var(--text-tertiary)]">No templates yet</div>
            ) : (
              workspaceTemplates.map((t, i) => {
                const own = t.projectId === activeProjectId;
                const prev = workspaceTemplates[i - 1];
                const groupStart = !own && (!prev || prev.projectId !== t.projectId);
                return (
                  <Fragment key={t.id}>
                    {groupStart && (
                      <>
                        {i > 0 && <DropdownMenuSeparator />}
                        <DropdownMenuLabel>
                          From {projectNameById.get(t.projectId) ?? "another project"}
                        </DropdownMenuLabel>
                      </>
                    )}
                    <DropdownMenuItem onClick={() => onNewFromTemplate(t)} className="flex items-center gap-2 text-xs">
                      <LayoutTemplate size={11} />
                      <span className="truncate">{templateDisplayName(t.title)}</span>
                    </DropdownMenuItem>
                  </Fragment>
                );
              })
            )}
            <DropdownMenuSeparator />
            {activeNote && activeNote.type === "note" && (
              <DropdownMenuItem onClick={() => onSaveAsTemplate(activeNote)} className="flex items-center gap-2 text-xs">
                <Plus size={11} />Save current note as template
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={onCreateTemplate} className="flex items-center gap-2 text-xs">
              <Plus size={11} />New blank template
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
