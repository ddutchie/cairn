"use client";

import { useMemo } from "react";
import { useCairnStore } from "@/store";
import { collectNeedsYou, type SessionAsk } from "@/lib/conversation/needs-you";

/** Every coding session's pending approvals and questions (see `lib/conversation/needs-you.ts`). */
export function useNeedsYou(): SessionAsk[] {
  const sessions = useCairnStore((s) => s.terminalSessions);
  return useMemo(() => collectNeedsYou(sessions), [sessions]);
}
