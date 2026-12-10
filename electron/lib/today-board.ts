/**
 * A tick in Today on a board card's item completes the card on the board.
 *
 * The run turns a card that's due or overdue into a to-do with the id `card-<cardId>`. Ticking it in
 * Today used to change only Today's marks, so the card stayed due on the board and the next day's run
 * added it back. Now the tick moves the card into its project's done column (the same move as dragging
 * it there), and unticking moves it back to the column it came from.
 */

import type Database from "better-sqlite3";
import { clearBlockersFromAll, getCardById, getCards, getColumns, updateCard } from "../db/board-queries";

/** The board card a Today item stands for, or null when the item isn't a card. */
export function todayItemCardId(itemId: string): string | null {
  const m = itemId.match(/^card-(.+)$/);
  return m ? m[1] : null;
}

/**
 * Leave out of an earlier day's ticks the cards whose state the board now keeps. A card in a project
 * with a done column was moved there by the tick, so the board says whether it's still finished: if
 * the user reopens it, the run may list it again. Only cards the board can't mark done stay held.
 */
export function withoutBoardCards(
  db: Database.Database, workspaceId: string, settled: ReadonlyMap<string, string>,
): Map<string, string> {
  const kept = new Map<string, string>();
  for (const [itemId, day] of settled) {
    const cardId = todayItemCardId(itemId);
    const card = cardId ? getCardById(db, cardId) : null;
    const boardKeeps = !!card && card.workspaceId === workspaceId
      && getColumns(db, card.projectId).some((c) => c.type === "done");
    if (!boardKeeps) kept.set(itemId, day);
  }
  return kept;
}

/**
 * Apply done ticks to the board. `moved` is what earlier ticks recorded (item id → the column a card
 * left). Returns the change to record: the column a card just left, or null once it's back or the
 * record no longer applies. A card in another workspace, archived, already done, or on a board with
 * no done column is left alone; the tick still counts in Today.
 */
export function syncTodayTicksToBoard(
  db: Database.Database, workspaceId: string,
  done: Record<string, boolean>, moved: Readonly<Record<string, string>>,
): Record<string, string | null> {
  const record: Record<string, string | null> = {};
  for (const [itemId, on] of Object.entries(done)) {
    const cardId = todayItemCardId(itemId);
    if (!cardId) continue;
    const card = getCardById(db, cardId);
    if (!card || card.workspaceId !== workspaceId || card.archivedAt) continue;
    const columns = getColumns(db, card.projectId);
    const isDone = (columnId: string) => columns.find((c) => c.id === columnId)?.type === "done";
    if (on) {
      if (isDone(card.columnId)) continue;
      const target = columns.find((c) => c.type === "done");
      if (!target) continue;
      updateCard(db, card.id, { columnId: target.id, order: lastOrder(db, target.id) + 1 });
      // As when a card is dragged to done: it no longer blocks other cards.
      clearBlockersFromAll(db, [card.id]);
      record[itemId] = card.columnId;
    } else {
      const from = moved[itemId];
      if (!from) continue;
      record[itemId] = null;
      // Undo only Today's own move: a card the user has since moved stays where they put it.
      if (isDone(card.columnId) && columns.some((c) => c.id === from)) {
        // Back at the end of the column it left, not at the order it had among the done cards.
        updateCard(db, card.id, { columnId: from, order: lastOrder(db, from) + 1 });
      }
    }
  }
  return record;
}

/** The highest card order in a column, or -1 when it's empty. */
function lastOrder(db: Database.Database, columnId: string): number {
  return getCards(db, { columnId }).reduce((n, c) => Math.max(n, c.order), -1);
}
