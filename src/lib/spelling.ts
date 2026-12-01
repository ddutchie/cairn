/**
 * Apply a spelling suggestion to the field that was right-clicked.
 *
 * Done in the renderer rather than with `webContents.replaceMisspelling`, which
 * acts on whatever is selected when it arrives — by then our context menu has
 * taken focus and the selection with it.
 */

import { EditorView } from "@codemirror/view";

export interface SpellTarget {
  host: HTMLElement;
  /** Right-click position in client coordinates. */
  x: number;
  y: number;
}

/** The occurrence of `word` containing `pos`, else the one closest to it. */
export function findWordNear(text: string, word: string, pos: number): { from: number; to: number } | null {
  let best: { from: number; to: number } | null = null;
  let bestDistance = Infinity;
  for (let from = text.indexOf(word); word && from !== -1; from = text.indexOf(word, from + 1)) {
    const to = from + word.length;
    const distance = pos < from ? from - pos : pos > to ? pos - to : 0;
    if (distance < bestDistance) {
      best = { from, to };
      bestDistance = distance;
    }
  }
  return best;
}

export function replaceMisspelledWord({ host, x, y }: SpellTarget, word: string, replacement: string): void {
  const view = EditorView.findFromDOM(host);
  if (view) {
    // The note editor locks itself (during AI writes) with `editable`.
    if (view.state.readOnly || !view.state.facet(EditorView.editable)) return;
    const pos = view.posAtCoords({ x, y }) ?? view.state.selection.main.from;
    const line = view.state.doc.lineAt(pos);
    const range = findWordNear(line.text, word, pos - line.from);
    if (!range) return;
    const from = line.from + range.from;
    view.dispatch({
      changes: { from, to: line.from + range.to, insert: replacement },
      selection: { anchor: from + replacement.length },
      userEvent: "input.spellcheck",
    });
    view.focus();
    return;
  }

  host.focus({ preventScroll: true });
  if (host instanceof HTMLInputElement || host instanceof HTMLTextAreaElement) {
    const range = findWordNear(host.value, word, host.selectionStart ?? 0);
    if (!range) return;
    // email / number inputs have no selection API.
    try {
      host.setSelectionRange(range.from, range.to);
    } catch {
      return;
    }
    // execCommand keeps native undo and fires the input event React expects.
    if (!document.execCommand?.("insertText", false, replacement)) {
      host.setRangeText(replacement, range.from, range.to, "end");
      host.dispatchEvent(new Event("input", { bubbles: true }));
    }
    return;
  }

  // Any other contenteditable: Chromium leaves the caret or word selected.
  const selection = window.getSelection();
  const node = selection?.anchorNode;
  if (!selection || !node || node.nodeType !== Node.TEXT_NODE || !host.contains(node)) return;
  const range = findWordNear(node.textContent ?? "", word, selection.anchorOffset);
  if (!range) return;
  selection.setBaseAndExtent(node, range.from, node, range.to);
  document.execCommand("insertText", false, replacement);
}
