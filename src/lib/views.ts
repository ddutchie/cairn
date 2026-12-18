/**
 * View helpers — tiny predicates over `AppUIState["activeView"]` (cleanup
 * Phase 7). Compares against the union type so a typo'd view id fails
 * type-check instead of silently never matching.
 */

import type { AppUIState, SessionPresentation } from "@/types";

export type AppView = AppUIState["activeView"];

/** True when the active view is one of the given candidates. */
export function isView(view: AppView | null | undefined, ...candidates: AppView[]): boolean {
  if (view == null) return false;
  return (candidates as readonly string[]).includes(view);
}

type RailState = Pick<AppUIState, "railOpen" | "railSide"> & { sessionPresentation: SessionPresentation };

export function isChatOpen(s: RailState): boolean {
  return s.sessionPresentation === "center" || (s.railOpen && s.railSide === "chat");
}

export function isAgentOpen(s: RailState): boolean {
  return s.railOpen && s.railSide === "agent" && s.sessionPresentation !== "center";
}

export function isRailExpanded(s: RailState & { windowNarrow: boolean; agentFocusMode: boolean }): boolean {
  return s.sessionPresentation === "center" || (s.railOpen && s.windowNarrow) || (isAgentOpen(s) && s.agentFocusMode);
}
