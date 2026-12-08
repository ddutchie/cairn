"use client";

/**
 * Shown above a template's editor: the placeholders instantiation fills
 * (click to insert at the cursor) and a shortcut to create a note from it.
 */

import type { EditorView } from "@codemirror/view";
import { FilePlus2, LayoutTemplate } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { TEMPLATE_VARIABLES, buildTemplateVars } from "../../../shared/notes/templates";

export function TemplateBar({ getView, onNewFromTemplate }: {
  getView: () => EditorView | null;
  onNewFromTemplate?: () => void;
}) {
  const sample = buildTemplateVars({ title: "Note title" });

  const insert = (name: string) => {
    const view = getView();
    if (!view) return;
    const text = `{{${name}}}`;
    const { from, to } = view.state.selection.main;
    view.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
      scrollIntoView: true,
      userEvent: "input",
    });
    view.focus();
  };

  return (
    <div className="flex items-center gap-2 flex-wrap px-6 py-2 border-b border-[var(--border)] bg-[var(--surface)]">
      <span className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
        <LayoutTemplate size={12} />Template
      </span>
      <span className="text-xs text-[var(--text-tertiary)]">Placeholders:</span>
      {TEMPLATE_VARIABLES.map((name) => (
        <Tooltip key={name} content={`Fills in as "${sample[name]}"`}>
          <button
            type="button"
            onClick={() => insert(name)}
            className="px-1.5 py-0.5 rounded font-mono text-2xs border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--accent)] hover:border-[var(--accent)] transition-colors"
          >
            {`{{${name}}}`}
          </button>
        </Tooltip>
      ))}
      {onNewFromTemplate && (
        <Button variant="ghost" size="xs" className="ml-auto text-[var(--accent)]" onClick={onNewFromTemplate}>
          <FilePlus2 size={12} />New note from this
        </Button>
      )}
    </div>
  );
}
