"use client";

/**
 * Insert menu for the note editor: the formatting Cairn renders that people
 * are unlikely to know the syntax for.
 */

import { useRef } from "react";
import type { EditorView } from "@codemirror/view";
import { ChevronDown, ChevronRight, Highlighter, Info, ListChecks, Plus, Sigma, Table, Workflow } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown";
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

export function NoteInsertMenu({ getView }: { getView: () => EditorView | null }) {
  const chosen = useRef(false);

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
        className="min-w-[11rem]"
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
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
