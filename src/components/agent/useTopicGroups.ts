"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sessionClient } from "@/lib/ipc/session";
import type { SessionSummary } from "@/lib/session-registry";
import type { SessionGroupsResult } from "../../../shared/agent/session-wire";

/** The engine session id behind a list row (`chat-<threadId>` for chats); terminals have none. */
export function engineSessionId(session: SessionSummary): string | undefined {
  return session.kind === "chat" ? `chat-${session.sourceId}` : session.kind === "coding" ? session.sourceId : undefined;
}

/** Index batches per refresh before giving up for now (each embeds up to ~100 exchanges). */
const MAX_ROUNDS = 20;

export type TopicGroupsState =
  | { status: "idle" | "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; result: SessionGroupsResult; indexing: boolean };

/**
 * Topic groups for the listed sessions while `enabled`. Refetches when the set of sessions changes,
 * and keeps calling while exchanges are still waiting to be embedded, so a large project fills in.
 */
export function useTopicGroups(enabled: boolean, workspaceId: string | null, projectId: string | null, sessions: SessionSummary[]) {
  const [state, setState] = useState<TopicGroupsState>({ status: "idle" });
  const listed = sessions.flatMap((s) => { const id = engineSessionId(s); return id ? [{ id, title: s.title }] : []; });
  // Titles change as chats get auto-named; only membership should trigger a refetch.
  const key = listed.map((s) => s.id).join("|");
  const listedRef = useRef(listed);
  useEffect(() => { listedRef.current = listed; });
  const run = useRef(0);

  const load = useCallback(async (regroup: boolean) => {
    if (!workspaceId) return;
    const token = ++run.current;
    setState((prev) => (prev.status === "ready" ? prev : { status: "loading" }));
    try {
      let again = regroup;
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const result = await sessionClient.groups({ workspaceId, projectId, sessions: listedRef.current, regroup: again });
        if (token !== run.current) return;
        again = false;
        const indexing = result.enabled && result.remaining > 0 && round < MAX_ROUNDS - 1;
        setState({ status: "ready", result, indexing });
        if (!indexing) return;
      }
    } catch (err) {
      if (token === run.current) setState({ status: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }, [workspaceId, projectId]);

  useEffect(() => {
    if (!enabled) { run.current++; return; }
    const t = setTimeout(() => void load(false), 300);
    return () => clearTimeout(t);
  }, [enabled, key, load]);

  const regroup = useCallback(() => load(true), [load]);
  const rename = useCallback(async (groupId: string, name: string) => {
    await sessionClient.renameGroup(groupId, name);
    await load(false);
  }, [load]);

  return { state, regroup, rename };
}
