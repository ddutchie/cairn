"use client";

import type { RefObject } from "react";
import type { EditorView } from "@codemirror/view";
import { Pin, PinOff, Calendar, Eye, Pencil, Code, ListChecks, ChevronLeft, Sparkles, Maximize2, Minimize2, BotOff } from "lucide-react";
import { cn, formatRelative } from "@/lib/utils";
import { Tooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { NoteInsertMenu } from "../note-insert-menu";
import { NoteExportMenu } from "../note-export-menu";
import { hasElectron } from "@/lib/ipc/client";
import type { Note } from "@/types";
import type { FontFamilyId } from "@/store/slices/ui-appearance";

export type EditorMode = "edit" | "read";

interface NoteEditorHeaderProps {
  note: Note;
  onBack?: () => void;
  mode: EditorMode;
  onEditMode: () => void;
  onReadMode: () => void;
  livePreviewOn: boolean;
  onToggleLivePreview: () => void;
  getView: () => EditorView | null;
  noteTitle: string;
  aiEnabled: boolean;
  /** The AI is writing this note: editing actions are locked. */
  isAiWriting: boolean;
  onTurnIntoTasks: () => void;
  proseRef: RefObject<HTMLDivElement | null>;
  fontFamilyId: FontFamilyId;
  onTogglePin: () => void;
  noteIsNoAi: boolean;
  onToggleNoAi: () => void;
  showSemanticPanel: boolean;
  onToggleSemanticPanel: () => void;
  notesFullscreen: boolean;
  onToggleFullscreen: () => void;
}

/** Note editor header: back (mobile), mode toggles, meta actions and the updated time. */
export function NoteEditorHeader({
  note,
  onBack,
  mode,
  onEditMode,
  onReadMode,
  livePreviewOn,
  onToggleLivePreview,
  getView,
  noteTitle,
  aiEnabled,
  isAiWriting,
  onTurnIntoTasks,
  proseRef,
  fontFamilyId,
  onTogglePin,
  noteIsNoAi,
  onToggleNoAi,
  showSemanticPanel,
  onToggleSemanticPanel,
  notesFullscreen,
  onToggleFullscreen,
}: NoteEditorHeaderProps) {
  return (
    <div className="flex flex-wrap md:flex-nowrap items-center justify-between gap-2.5 px-3 py-2.5 md:px-4 md:h-pane-header md:py-0 border-b border-[var(--border)] flex-shrink-0 w-full">
      <div className="flex items-center justify-between w-full md:w-auto gap-2">
        {onBack && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onBack}
            className="md:hidden gap-1.5 pl-1.5 pr-2.5 h-8 text-[var(--text-secondary)]"
          >
            <ChevronLeft size={14} />
            <span>Notes</span>
          </Button>
        )}

        {/* Mode toggle — Edit / Read. Live Preview is a separate toggle
            (right) since Raw was just "Edit with Live preview off". */}
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-0.5 bg-[var(--surface-2)] rounded-md p-0.5">
            <button
              onClick={onEditMode}
              className={cn(
                "flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors",
                mode === "edit"
                  ? "bg-[var(--surface)] text-[var(--text-primary)] shadow-elev-1"
                  : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
              )}
            >
              <Pencil size={11} />
              Edit
            </button>
            <button
              onClick={onReadMode}
              className={cn(
                "flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors",
                mode === "read"
                  ? "bg-[var(--surface)] text-[var(--text-primary)] shadow-elev-1"
                  : "text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
              )}
            >
              <Eye size={11} />
              Read
            </button>
          </div>
          {mode === "edit" && !isAiWriting && <NoteInsertMenu getView={getView} projectId={note.type === "template" ? undefined : note.projectId} noteTitle={noteTitle} />}
          {/* Live Preview toggle — only meaningful while editing. On = inline
              widgets + marker hiding; off = raw Markdown. */}
          {mode === "edit" && (
            <Tooltip content={livePreviewOn ? "Live preview on — click to edit raw Markdown" : "Live preview off — click to render inline"}>
              <button
                onClick={onToggleLivePreview}
                aria-pressed={livePreviewOn}
                className={cn(
                  "flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium border transition-colors",
                  livePreviewOn
                    ? "border-[var(--accent)] text-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_10%,transparent)]"
                    : "border-[var(--border)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]"
                )}
              >
                <Code size={11} />
                Live preview
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Meta */}
      <div className="flex items-center gap-2 flex-wrap md:flex-nowrap">
        {aiEnabled && hasElectron() && (
          <Tooltip content="Review tasks from this note before they're created">
            <button
              // Save the latest edits first: the proposal reads the note as stored.
              onClick={onTurnIntoTasks}
              data-testid="note-turn-into-tasks"
              className="flex items-center gap-1.5 px-2 py-1 rounded-md text-xs transition-colors whitespace-nowrap text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]"
            >
              <ListChecks size={12} />
              Turn into tasks
            </button>
          </Tooltip>
        )}

        {mode === "read" && <NoteExportMenu noteId={note.id} title={note.title} proseRef={proseRef} fontFamilyId={fontFamilyId} />}
        <div className="flex items-center gap-1">
        <IconButton
          label={note.isPinned ? "Unpin note" : "Pin note"} tooltipSide="top"
          onClick={onTogglePin}
          className={cn("size-auto p-1.5", note.isPinned
              ? "text-[var(--accent)] bg-[var(--accent-dim)]"
              : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}
        >
          {note.isPinned ? <PinOff size={13} /> : <Pin size={13} />}
        </IconButton>
        <IconButton
          label={noteIsNoAi
            ? "Never sent to AI from now on. Chats that already read it keep that text. Click to allow AI again"
            : "Never send this note to AI from now on. Chats that already read it keep that text"} tooltipSide="top"
          pressed={noteIsNoAi}
          onClick={onToggleNoAi}
          className={cn("size-auto p-1.5", noteIsNoAi
              ? "text-[var(--accent)] bg-[var(--accent-dim)]"
              : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}
        >
          <BotOff size={13} />
        </IconButton>
        <IconButton
          label={showSemanticPanel ? "Hide semantic hubs" : "Show semantic hubs (similar notes)"} tooltipSide="top"
          onClick={onToggleSemanticPanel}
          className={cn("size-auto p-1.5", showSemanticPanel
              ? "text-[var(--accent)] bg-[var(--accent-dim)]"
              : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}
        >
          <Sparkles size={13} />
        </IconButton>
        <IconButton
          label={notesFullscreen ? "Exit distraction-free mode" : "Distraction-free mode"} shortcut="⌘." tooltipSide="top"
          onClick={onToggleFullscreen}
          className={cn("size-auto p-1.5", notesFullscreen
              ? "text-[var(--accent)] bg-[var(--accent-dim)]"
              : "text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)]")}
        >
          {notesFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
        </IconButton>
        </div>
        <span className="text-sm text-[var(--text-tertiary)] flex items-center gap-1 whitespace-nowrap">
          <Calendar size={10} />
          {formatRelative(note.updatedAt)}
        </span>
      </div>
    </div>
  );
}
