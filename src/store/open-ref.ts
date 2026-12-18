/** Centered conversations preview references in place. Docked files open in Codebase. */
import { useCairnStore } from "@/store";
import { revealCard, revealNote } from "@/lib/events";
import { isRailExpanded, isView } from "@/lib/views";
import { useOtherProjectItem } from "./other-project-item";
import type { ConversationSurface } from "@/components/conversation/conversation-surface";

export type RefTarget =
  | { type: "note"; id: string; heading?: string }
  | { type: "task" | "person"; id: string }
  | { type: "file"; path: string }
  | { type: "diff"; path: string };

export function openRef(target: RefTarget, surface: ConversationSurface): void {
  const s = useCairnStore.getState();
  if (target.type === "note" || target.type === "task") {
    // Another project's item opens in place: switching project would close the chat thread.
    const entity = target.type === "note" ? s.notes.find((n) => n.id === target.id) : s.cards.find((c) => c.id === target.id);
    if (entity && s.activeProjectId && entity.projectId !== s.activeProjectId) {
      useOtherProjectItem.getState().open({ type: target.type, id: target.id, heading: target.type === "note" ? target.heading : undefined });
      return;
    }
  }
  if (isRailExpanded(s) || s.activeView === "chat") {
    if (target.type === "file" || target.type === "diff") s.setActiveContextPanel(target);
    else s.setActivePreviewItem({ type: target.type, id: target.id });
    return;
  }
  if (target.type === "file" || target.type === "diff") {
    s.showInAgentWorkbench(target);
    return;
  }
  if (surface === "agent" && isView(s.activeView, "agent")) {
    s.openWorkbenchItem({ kind: target.type, id: target.id }, { preview: true });
    s.setAgentWorkbenchTab("editor");
    return;
  }
  switch (target.type) {
    case "note": revealNote(s.setView, target.id, target.heading); break;
    case "task": revealCard(s.setView, target.id); break;
    case "person": s.setView("people"); s.selectPerson(target.id); break;
  }
}

/** What a click on the link will do, for its tooltip ("Preview here", "Open in Notes"). */
export function openRefHint(target: Pick<RefTarget, "type">, surface: ConversationSurface): string {
  const s = useCairnStore.getState();
  if (isRailExpanded(s) || s.activeView === "chat") return "Preview";
  if (surface === "agent" && s.activeView === "agent") return "Preview here";
  return target.type === "note" ? "Open in Notes" : target.type === "task" ? "Open in Board" : target.type === "person" ? "Open in People" : "Open in Codebase";
}
