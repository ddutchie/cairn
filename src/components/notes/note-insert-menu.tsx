"use client";

/**
 * Insert menu for the note editor: the formatting Cairn renders that people
 * are unlikely to know the syntax for.
 */

import { useMemo, useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { useCairnStore } from "@/store";
import type { EditorView } from "@codemirror/view";
import { ChevronDown, ChevronRight, Highlighter, Info, LayoutTemplate, ListChecks, Plus, Sigma, Table, Workflow } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown";
import { instantiateTemplate, orderTemplatesForProject, templateDisplayName } from "../../../shared/notes/templates";
import type { Note } from "@/types";
import { buildInsert, type InsertKind } from "./note-insert";

const ITEMS: { kind: InsertKind; label: string; icon: React.ReactNode }[] = [
  { kind: "callout", label: "Callout", icon: <Info size={12} /> },
  { kind: "details", label: "Collapsible section", icon: <ChevronRight size={12} /> },
  { kind: "mermaid", label: "Mermaid diagram", icon: <Workflow size={12} /> },
  { kind: "math", label: "Math block", icon: <Sigma size={12} /> },
  { kind: "table", label: "Table", icon: <Table size={12} /> },
  { kind: "tasks", label: "Task list", icon: <ListChecks size={12} /> },
  { kind: "highlight", label: "Highlight", icon: <Highlighter size={12} /> },
];

/**
 * `projectId` + `noteTitle` turn on "From template": the workspace's templates
 * (this project's first), filled in and inserted at the cursor.
 */
export function NoteInsertMenu({ getView, projectId, noteTitle }: {
  getView: () => EditorView | null;
  projectId?: string;
  noteTitle?: string;
}) {
  const chosen = useRef(false);
  const { notes, projects, loadNoteBody } = useCairnStore(useShallow((s) => ({
    notes: s.notes, projects: s.projects, loadNoteBody: s.loadNoteBody,
  })));
  const templates = useMemo(() => {
    const workspaceId = projects.find((p) => p.id === projectId)?.workspaceId;
    if (!projectId || !workspaceId) return [];
    const ids = new Set(projects.filter((p) => p.workspaceId === workspaceId && !p.archivedAt).map((p) => p.id));
    return orderTemplatesForProject(
      notes.filter((n) => n.type === "template" && !n.archivedAt && ids.has(n.projectId)),
      projectId,
    );
  }, [notes, projects, projectId]);

  const insertTemplate = async (template: Note) => {
    chosen.current = true;
    const body = template.content ?? (await loadNoteBody(template.id));
    const view = getView();
    if (body === undefined || !view) return;
    const text = instantiateTemplate(body, { title: noteTitle ?? "" });
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
      scrollIntoView: true,
      userEvent: "input",
    });
    view.focus();
  };

  const insert = (kind: InsertKind) => {
    const view = getView();
    if (!view) return;
    const { from, to } = view.state.selection.main;
    const edit = buildInsert(view.state.doc.toString(), from, to, kind);
    view.dispatch({
      changes: { from: edit.from, to: edit.to, insert: edit.insert },
      selection: { anchor: edit.selectFrom, head: edit.selectTo },
      scrollIntoView: true,
      userEvent: "input",
    });
    chosen.current = true;
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex items-center gap-1.5 px-2 py-1 rounded-md text-xs font-medium border border-[var(--border)] text-[var(--text-tertiary)] hover:text-[var(--text-secondary)] transition-colors">
          <Plus size={11} />
          Insert
          <ChevronDown size={10} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="min-w-[11rem] max-w-[16rem] max-h-[60vh] overflow-y-auto"
        // Return to the editor (with the placeholder selected) after inserting.
        onCloseAutoFocus={(e) => {
          if (!chosen.current) return;
          chosen.current = false;
          e.preventDefault();
          getView()?.focus();
        }}
      >
        {ITEMS.map((item) => (
          <DropdownMenuItem key={item.kind} onSelect={() => insert(item.kind)}>
            {item.icon} {item.label}
          </DropdownMenuItem>
        ))}
        {templates.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>From template</DropdownMenuLabel>
            {templates.map((t) => (
              <DropdownMenuItem key={t.id} onSelect={() => { void insertTemplate(t); }}>
                <LayoutTemplate size={12} /> <span className="truncate">{templateDisplayName(t.title)}</span>
              </DropdownMenuItem>
            ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
