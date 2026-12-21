"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";

/**
 * Local title draft for the note header.
 *
 * The input must be responsive immediately while the store update is
 * debounced (500 ms), so the field owns a local copy. `titleRef` always holds
 * the latest value so the debounce callback never captures a stale closure;
 * blur flushes (or reverts an empty title) right away. Switching notes resets
 * the draft from the store.
 */
export function useNoteTitleDraft(
  noteId: string,
  title: string,
  updateNote: (noteId: string, updates: { title: string }) => void,
) {
  const [localTitle, setLocalTitle] = useState(title);
  const titleRef = useRef(title);
  const titleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync local title when switching to a different note.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLocalTitle(title);
    titleRef.current = title;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteId]);

  const handleTitleChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const value = e.target.value;
      setLocalTitle(value);
      titleRef.current = value;
      if (titleTimer.current) clearTimeout(titleTimer.current);
      titleTimer.current = setTimeout(() => {
        const t = titleRef.current.trim();
        if (!t) return; // never save an empty title
        updateNote(noteId, { title: t });
      }, 500);
    },
    [noteId, updateNote]
  );

  const handleTitleBlur = useCallback(() => {
    if (titleTimer.current) clearTimeout(titleTimer.current);
    const t = titleRef.current.trim();
    if (!t) {
      setLocalTitle(title);
      titleRef.current = title;
      return;
    }
    updateNote(noteId, { title: t });
  }, [noteId, title, updateNote]);

  return { localTitle, titleRef, handleTitleChange, handleTitleBlur };
}
