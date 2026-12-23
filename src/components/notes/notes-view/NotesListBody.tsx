"use client";

import { ChevronDown, ChevronRight, FileText, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { NoteListItems } from "./NoteListItems";
import { ArchivedNoteListItem } from "./ArchivedNoteListItem";
import { FolderTreeNode } from "./FolderTreeNode";
import type { FolderNode } from "./buildFolderTree";
import type { Note } from "@/types";

/** Row callbacks shared by every note list in the sidebar. */
export interface NoteRowHandlers {
  onNoteClick: (noteId: string) => void;
  onNotePin: (note: Note) => void;
  onNoteDelete: (note: Note) => void;
  onNoteArchive: (note: Note) => void;
  onNoteMove: (note: Note) => void;
  onNoteMoveToFolder: (note: Note) => void;
  onNoteReveal: (note: Note) => void;
  onNoteDragStart: (noteId: string) => void;
  onNoteDragEnd: () => void;
}

interface NotesListBodyProps {
  notes: Note[];
  archivedNotes: Note[];
  filtered: Note[];
  filteredTemplates: Note[];
  isFiltering: boolean;
  folderTree: FolderNode[];
  rootNotes: Note[];
  collapsedFolders: Record<string, boolean>;
  changedNoteIds: ReadonlySet<string>;
  activeNoteId: string | null;
  templates: Note[];
  showTemplates: boolean;
  onShowTemplatesChange: (show: boolean) => void;
  showArchivedNotes: boolean;
  onShowArchivedNotesChange: (show: boolean) => void;
  onCreateNote: () => void;
  onCreateTemplate: () => void;
  onRestoreNote: (noteId: string) => void;
  onRequestDelete: (noteId: string) => void;
  onToggleFolder: (folderPath: string) => void;
  onCreateInFolder: (folder: string) => void;
  onMoveFolderToProject: (folder: string) => void;
  noteHandlers: NoteRowHandlers;
  dropTarget: string | null;
  onFolderDragStart: (folderPath: string) => void;
  onFolderDragEndSource: () => void;
  onFolderDragOver: (folderPath: string) => void;
  onFolderDragLeave: () => void;
  onFolderDrop: (folderPath: string) => void;
}

/** Scrolling sidebar list: folder tree or flat filter results, then templates and archived notes. */
export function NotesListBody({
  notes,
  archivedNotes,
  filtered,
  filteredTemplates,
  isFiltering,
  folderTree,
  rootNotes,
  collapsedFolders,
  changedNoteIds,
  activeNoteId,
  templates,
  showTemplates,
  onShowTemplatesChange,
  showArchivedNotes,
  onShowArchivedNotesChange,
  onCreateNote,
  onCreateTemplate,
  onRestoreNote,
  onRequestDelete,
  onToggleFolder,
  onCreateInFolder,
  onMoveFolderToProject,
  noteHandlers,
  dropTarget,
  onFolderDragStart,
  onFolderDragEndSource,
  onFolderDragOver,
  onFolderDragLeave,
  onFolderDrop,
}: NotesListBodyProps) {
  return (
    <div className="flex-1 overflow-y-auto py-1">
      {notes.length === 0 && archivedNotes.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="No notes yet"
          action={
            <Button variant="ghost" size="xs" onClick={onCreateNote} className="text-[var(--accent)]">
              Create one
            </Button>
          }
          className="py-8"
        />
      ) : isFiltering ? (
        // Flat filtered list
        filtered.length === 0 ? (
          filteredTemplates.length > 0 ? null : <EmptyState title="No matching notes" className="py-8" />
        ) : (
          <NoteListItems notes={filtered} activeNoteId={activeNoteId} changedNoteIds={changedNoteIds} {...noteHandlers} />
        )
      ) : (
        // Folder tree
        <>
          {/* Folder nodes */}
          {folderTree.map((node) => (
            <FolderTreeNode
              key={node.path}
              node={node}
              activeNoteId={activeNoteId}
              collapsed={collapsedFolders}
              changedNoteIds={changedNoteIds}
              onToggle={onToggleFolder}
              onCreateInFolder={onCreateInFolder}
              onMoveFolderToProject={onMoveFolderToProject}
              dropTarget={dropTarget}
              onFolderDragStart={onFolderDragStart}
              onFolderDragEndSource={onFolderDragEndSource}
              onFolderDragOver={onFolderDragOver}
              onFolderDragLeave={onFolderDragLeave}
              onFolderDrop={onFolderDrop}
              {...noteHandlers}
            />
          ))}
          {/* Root notes (no folder) */}
          <NoteListItems notes={rootNotes} activeNoteId={activeNoteId} changedNoteIds={changedNoteIds} {...noteHandlers} />
        </>
      )}

      {/* Templates — this project's, edited like any note */}
      {(!isFiltering || filteredTemplates.length > 0) && (
        <div className="mt-1 border-t border-[var(--border-subtle)]">
          <div className="flex items-center">
            <button onClick={() => onShowTemplatesChange(!showTemplates)}
              className="flex flex-1 items-center gap-1.5 px-3 py-2 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] transition-colors">
              {showTemplates ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
              Templates{templates.length > 0 && <span className="font-mono text-2xs">{templates.length}</span>}
            </button>
            <IconButton label="New template" onClick={onCreateTemplate} className="mr-1.5 text-[var(--text-tertiary)]">
              <Plus size={12} />
            </IconButton>
          </div>
          {(showTemplates || isFiltering) && (templates.length === 0 ? (
            <p className="px-3 pb-2 text-xs text-[var(--text-tertiary)]">
              Save any note as a template from the template menu, or start one with +. Templates are shared with your other projects.
            </p>
          ) : (
            <NoteListItems
              notes={isFiltering ? filteredTemplates : templates}
              activeNoteId={activeNoteId}
              changedNoteIds={changedNoteIds}
              {...noteHandlers}
            />
          ))}
        </div>
      )}

      {/* Archived notes */}
      {archivedNotes.length > 0 && (
        <div className="mt-1 border-t border-[var(--border-subtle)]">
          <button onClick={() => onShowArchivedNotesChange(!showArchivedNotes)}
            className="flex items-center gap-1.5 w-full px-3 py-2 text-xs text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] transition-colors">
            {showArchivedNotes ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
            {archivedNotes.length} archived
          </button>
          {showArchivedNotes && archivedNotes.map((note) => (
            <ArchivedNoteListItem key={note.id} note={note}
              onRestore={() => onRestoreNote(note.id)}
              onDelete={() => onRequestDelete(note.id)} />
          ))}
        </div>
      )}
    </div>
  );
}
