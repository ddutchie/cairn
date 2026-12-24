"use client";

import { useEffect, useState } from "react";
import { NOTE_FIND_EVENT, consumeNoteFind } from "@/lib/note-find";

export interface NoteFindSession {
  query: string;
  requestId: number;
}

/**
 * In-note find bar state (⌘F, or opened with a query from a global search
 * result). Switching notes drops the previous session and honours a request
 * that was parked before this editor mounted.
 */
export function useNoteFindSession(noteId: string) {
  const [find, setFind] = useState<NoteFindSession | null>(null);

  useEffect(() => {
    // New note → drop the previous note's find session (its bar would mount
    // before this note's editor view exists), then honour a request aimed at us.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFind(null);
    const open = () => {
      const req = consumeNoteFind(noteId);
      if (req) setFind((f) => ({ query: req.query, requestId: (f?.requestId ?? 0) + 1 }));
    };
    open(); // request parked before this editor mounted
    window.addEventListener(NOTE_FIND_EVENT, open);
    return () => window.removeEventListener(NOTE_FIND_EVENT, open);
  }, [noteId]);

  return [find, setFind] as const;
}
