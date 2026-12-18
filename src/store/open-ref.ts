/**
 * Where a link to a note, task, person or file opens depends on the surface it was clicked in:
 * - the agent pane: a preview tab in the Agent view's workbench, beside the session;
 * - the centred chat view: its preview pane;
 * - the chat drawer: the item's own view (Notes, Board, People), and the drawer follows.
 */
import { useCairnStore } from "@/store";
import { revealCard, revealNote } from "@/lib/events";
import { isView } from "@/lib/views";
import { useOtherProjectItem } from "./other-project-item";
import type { ConversationSurface } from "@/components/conversation/conversation-surface";
import type { WorkbenchItem } from "@/lib/workbench-tabs";

export type RefTarget =
  | { type: "note"; id: string; heading?: string }
  | { type: "task" | "person"; id: string }
  | { type: "file"; path: string };

function workbenchItem(target: RefTarget): WorkbenchItem {
  return target.type === "file" ? { kind: "file", path: target.path } : { kind: target.type, id: target.id };
}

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
  if (surface === "agent") {
    s.openWorkbenchItem(workbenchItem(target), { preview: true });
    s.setAgentWorkbenchTab("editor");
    if (!isView(s.activeView, "agent")) s.jumpToAgentView();
    return;
  }
  if (isView(s.activeView, "chat")) {
    if (target.type === "file") s.setActiveContextPanel({ type: "file", path: target.path });
    else s.setActivePreviewItem({ type: target.type, id: target.id });
    return;
  }
  switch (target.type) {
    case "note": revealNote(s.setView, target.id, target.heading); break;
    case "task": revealCard(s.setView, target.id); break;
    case "person": s.setView("people"); s.selectPerson(target.id); break;
    case "file": s.openEditorFile(target.path); s.jumpToAgentView(); break;
  }
}

/** What a click on the link will do, for its tooltip ("Preview here", "Open in Notes"). */
export function openRefHint(target: Pick<RefTarget, "type">, surface: ConversationSurface): string {
  if (surface === "agent") return "Preview here";
  if (isView(useCairnStore.getState().activeView, "chat")) return "Preview";
  return target.type === "note" ? "Open in Notes" : target.type === "task" ? "Open in Board" : target.type === "person" ? "Open in People" : "Open in Codebase";
}
