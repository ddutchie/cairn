"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { NoteChangeMark } from "@/store/slices/notes";
import { diffChangedLines } from "../note-editor-utils";

/**
 * "What's new" highlight state for the open note.
 *
 * When this note was changed externally (AI chat / MCP / device sync) since we
 * last looked, the store carries a change mark with the pre-edit content. We
 * diff it against the current body to find the new/changed lines, flash them in
 * the editor, then clear the mark so it only shows once.
 */
export function useNoteChangeHighlight(
  noteId: string,
  content: string,
  changeMark: NoteChangeMark | undefined,
  clearNoteChangeMark: (noteId: string) => void,
) {
  // 1-indexed line numbers; empty when there's nothing new.
  const [changedLines, setChangedLines] = useState<number[]>([]);
  // Tracks the last change mark we've already turned into a highlight, keyed by
  // note. This lets us ignore the store re-render caused by our own
  // `clearNoteChangeMark` call below — otherwise clearing the mark would make
  // `changeMark` become undefined, re-run this effect, and immediately wipe the
  // highlight we just set (the banner would flash and vanish on navigation).
  const processedMarkRef = useRef<{ noteId: string; changedAt: number } | null>(null);

  useEffect(() => {
    if (!changeMark) {
      // No pending mark. Only reset the highlight when we switch to a note that
      // genuinely has nothing new — not when the mark we just consumed for THIS
      // note was cleared by us (that re-render must not erase the highlight).
      if (processedMarkRef.current?.noteId !== noteId) {
        setChangedLines([]);
      }
      return;
    }
    // Skip marks we've already turned into a highlight for this note.
    if (
      processedMarkRef.current?.noteId === noteId &&
      processedMarkRef.current?.changedAt === changeMark.changedAt
    ) {
      return;
    }
    processedMarkRef.current = { noteId, changedAt: changeMark.changedAt };
    const lines = diffChangedLines(changeMark.previousContent, content);
    setChangedLines(lines);
    // Clear the store mark now that we've captured its diff — it's a one-shot
    // "since you last looked" signal. The local `changedLines` keeps driving the
    // banner + highlights until the user dismisses it (✕), edits, or navigates
    // away. No auto-timeout — a stale highlight is better than one that vanishes
    // before the user has read the change.
    clearNoteChangeMark(noteId);
    // Depend on the mark's timestamp so a fresh external edit re-triggers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId, changeMark?.changedAt]);

  const dismiss = useCallback(() => setChangedLines([]), []);

  return { changedLines, setChangedLines, changeCount: changedLines.length, dismiss };
}
