"use client";

/**
 * Today view: marks.
 *
 * Split out of `../today-view.tsx`, which re-exports every part so existing
 * imports keep working.
 */
import type { TodayMarks } from "../../../../shared/today/brief";
import { todayClient } from "@/lib/ipc/automations";
import { createContext, useCallback, useMemo, useState } from "react";

/** Project id → name, for the project chip on each item. */
export const ProjectNames = createContext<Map<string, string>>(new Map());

type MarkPatch = { done?: Record<string, boolean>; edits?: Record<string, string | null> };

function applyPatch(m: TodayMarks, patch: MarkPatch): TodayMarks {
  const done = new Set(m.done);
  for (const [id, on] of Object.entries(patch.done ?? {})) { if (on) done.add(id); else done.delete(id); }
  const edits = { ...m.edits };
  for (const [id, text] of Object.entries(patch.edits ?? {})) { if (text === null) delete edits[id]; else edits[id] = text; }
  return { done: [...done], edits };
}

/**
 * Done items and edited drafts for one day, kept in the brief folder by main
 * (so the next day's run knows what's still open). Updated optimistically;
 * `readOnly` (an old version from the history) never writes.
 */

export function useMarks(workspaceId: string, date: string | undefined, initial: TodayMarks, readOnly = false) {
  const [marks, setMarks] = useState(initial);
  const [from, setFrom] = useState(initial);
  // A fresh state from main (a refresh, a brief update) replaces the local copy.
  if (from !== initial) { setFrom(initial); setMarks(initial); }
  const send = useCallback((patch: MarkPatch) => {
    if (!date || readOnly) return;
    setMarks((m) => applyPatch(m, patch));
    todayClient.mark(workspaceId, date, patch).then(setMarks).catch(() => { /* kept locally until the next refresh */ });
  }, [workspaceId, date, readOnly]);

  const ids = useMemo(() => new Set(marks.done), [marks.done]);
  const toggle = useCallback((id: string) => send({ done: { [id]: !ids.has(id) } }), [send, ids]);
  const set = useCallback((id: string, on: boolean) => { if (ids.has(id) !== on) send({ done: { [id]: on } }); }, [send, ids]);
  const setEdit = useCallback((id: string, text: string | null) => send({ edits: { [id]: text } }), [send]);
  return { ids, toggle, set, edits: marks.edits, setEdit };
}
