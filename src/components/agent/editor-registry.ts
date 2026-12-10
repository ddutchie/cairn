/**
 * The Agent editor's live CodeMirror views, by file path, so app-level keys can reach them:
 * ⌘L reads the selection to send it to the agent, Esc in the composer returns focus here.
 */
import type { EditorView } from "@codemirror/view";

const views = new Map<string, EditorView>();

export function registerEditorView(path: string, view: EditorView): () => void {
  views.set(path, view);
  return () => { if (views.get(path) === view) views.delete(path); };
}

export interface EditorSelection {
  path: string;
  text: string;
  /** 1-based, inclusive. */
  fromLine: number;
  toLine: number;
}

/** The non-empty main selection in the editor for `path`, if any. */
export function editorSelection(path: string | null): EditorSelection | null {
  const view = path ? views.get(path) : undefined;
  if (!path || !view) return null;
  const { from, to } = view.state.selection.main;
  if (from === to) return null;
  return {
    path,
    text: view.state.sliceDoc(from, to),
    fromLine: view.state.doc.lineAt(from).number,
    toLine: view.state.doc.lineAt(to).number,
  };
}

/** Focus the editor for `path`; false when it is not open. */
export function focusEditor(path: string | null): boolean {
  const view = path ? views.get(path) : undefined;
  if (!view) return false;
  view.focus();
  return true;
}

/** The selection as context for the agent: where it is from, then the code. */
export function selectionAsContext(sel: EditorSelection, root?: string | null): string {
  const base = root?.replace(/\\/g, "/").replace(/\/+$/, "");
  const shown = base && sel.path.startsWith(`${base}/`) ? sel.path.slice(base.length + 1) : sel.path;
  const lines = sel.fromLine === sel.toLine ? `line ${sel.fromLine}` : `lines ${sel.fromLine}–${sel.toLine}`;
  const lang = shown.split(".").pop() ?? "";
  const fence = sel.text.includes("```") ? "````" : "```";
  return `${shown}, ${lines}:\n${fence}${lang}\n${sel.text}\n${fence}`;
}

/** ⌘L: ask the shown agent pane to focus its composer, adding `context` (the editor selection) to the draft. */
export const AGENT_COMPOSER_FOCUS_EVENT = "cairn:agent-composer-focus";
export function requestAgentComposer(context?: string): void {
  window.dispatchEvent(new CustomEvent<{ context?: string }>(AGENT_COMPOSER_FOCUS_EVENT, { detail: { context } }));
}
