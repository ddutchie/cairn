"use client";

import { useEffect, useState } from "react";
import { sessionClient } from "@/lib/ipc/session";
import { hasElectron } from "@/lib/ipc/client";

/** The first matching message of a session found by searching message text. */
export interface SessionMessageMatch {
  /** The message's turn number in the session (see `ChatJumpRequest.index`). */
  index: number;
  role: "user" | "assistant";
  text: string;
  ranges: Array<[number, number]>;
}

const MIN_QUERY = 2;
const DEBOUNCE_MS = 300;
const NONE: ReadonlyMap<string, SessionMessageMatch> = new Map();

/**
 * Sessions of the workspace whose messages match `query`, by engine session id
 * (`chat-<threadId>` for chats). Empty while the query is short, nothing is
 * installed to search with, or the search is pending; an older query's answer
 * never replaces a newer one's.
 */
export function useSessionMessageMatches(query: string, workspaceId: string | null, enabled = true): ReadonlyMap<string, SessionMessageMatch> {
  const [found, setFound] = useState<{ key: string; matches: ReadonlyMap<string, SessionMessageMatch> }>({ key: "", matches: NONE });
  const q = query.trim();
  const key = `${workspaceId ?? ""}\0${q}`;
  const active = enabled && !!workspaceId && q.length >= MIN_QUERY && hasElectron("session");

  useEffect(() => {
    if (!active || !workspaceId) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await sessionClient.search({ workspaceId, query: q, limit: 20 });
        if (cancelled) return;
        const matches = new Map<string, SessionMessageMatch>();
        for (const r of res.results) {
          const hit = r.hits[0];
          if (hit) matches.set(r.id, { index: hit.index, role: hit.role, text: hit.text, ranges: hit.ranges });
        }
        setFound({ key, matches });
      } catch {
        if (!cancelled) setFound({ key, matches: NONE });
      }
    }, DEBOUNCE_MS);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [active, workspaceId, q, key]);

  // Only the answer to the query on screen counts; while a new one is pending there are no message matches.
  return active && found.key === key ? found.matches : NONE;
}
