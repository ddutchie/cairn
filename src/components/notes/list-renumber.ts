/**
 * Close the gap in a numbered list when an item's number is deleted.
 *
 * CodeMirror's markdown Enter command renumbers the following items when it
 * inserts one, but has no counterpart for removing a marker (Backspace, cut,
 * delete line), which would leave "1, 3".
 */

import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorState, type ChangeSpec, type Transaction } from "@codemirror/state";

/**
 * Key commands report "delete". Deletions the browser makes itself (our
 * right-click Cut, the Edit menu) reach CodeMirror as typing that inserts nothing.
 */
function isDeletion(tr: Transaction): boolean {
  if (tr.isUserEvent("delete")) return true;
  if (!tr.isUserEvent("input.type")) return false;
  let inserted = 0;
  tr.changes.iterChanges((_a, _b, _c, _d, text) => { inserted += text.length; });
  return inserted === 0;
}

export const renumberOnListDelete = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !isDeletion(tr)) return tr;
  const { doc } = tr.startState;

  let end = 0;
  tr.changes.iterChangedRanges((_from, to) => { end = Math.max(end, to); });
  const tree = ensureSyntaxTree(tr.startState, end, 50) ?? syntaxTree(tr.startState);

  /** True when the whole "12." was deleted, not just edited. */
  const isRemoved = (from: number, to: number) => {
    let removed = false;
    tr.changes.iterChangedRanges((a, b) => { if (a <= from && b >= to) removed = true; });
    return removed;
  };

  // Ordered lists that lost at least one marker, keyed by start position.
  const lists = new Map<number, { from: number; to: number; number: number }[]>();
  tr.changes.iterChangedRanges((from, to) => {
    tree.iterate({
      from,
      to,
      enter(node) {
        if (node.name !== "ListMark" || !isRemoved(node.from, node.to)) return;
        const list = node.node.parent?.parent;
        if (list?.name !== "OrderedList" || lists.has(list.from)) return;
        lists.set(list.from, list.getChildren("ListItem").flatMap((item) => {
          const mark = item.getChild("ListMark");
          if (!mark) return [];
          const number = parseInt(doc.sliceString(mark.from, mark.to), 10);
          return [{ from: mark.from, to: mark.to, number }];
        }));
      },
    });
  });

  const changes: ChangeSpec[] = [];
  for (const marks of lists.values()) {
    let gap = 0;
    let previous: number | null = null;
    for (const mark of marks) {
      const removed = isRemoved(mark.from, mark.to);
      // Stop where the list was not counting up (e.g. every item is "1.").
      if (gap > 0 && previous !== null && mark.number !== previous + 1) break;
      previous = mark.number;
      if (removed) {
        gap++;
      } else if (gap > 0) {
        const from = tr.changes.mapPos(mark.from, 1);
        const digits = String(mark.number).length;
        changes.push({ from, to: from + digits, insert: String(mark.number - gap) });
      }
    }
  }

  return changes.length ? [tr, { changes, sequential: true }] : tr;
});
