/* eslint-disable @typescript-eslint/no-explicit-any */
import Database from "better-sqlite3";
import * as q from "../../db/queries";
import { dropOwnerOnReassign, getPerson } from "../../../shared/people/queries";
import { newId } from "../../db/utils";
import { searchTasksSql, listOverdueTasksSql, listTasksDueSql } from "./sql-reads";
import {
  Snapshot,
  getCardVersion,
  insertNotification,
  lockNote,
  resolveTagNames,
  unlockNote,
  writeNoteFile
} from "../db";

export function get_task(db: Database.Database, _snap: Snapshot, args: Record<string, any>) {
  // Tombstoned (sync-deleted) cards are gone, as they are from the board.
  const live = db.prepare("SELECT 1 FROM task_cards WHERE id = ? AND deleted_at IS NULL").get(args.cardId);
  const card = live ? q.getCardById(db, args.cardId as string) : null;
  if (!card) return { error: "Task not found" };
  const col = db.prepare("SELECT name, type FROM board_columns WHERE id = ? AND deleted_at IS NULL")
    .get(card.columnId) as { name: string; type: string } | undefined;
  const blockingCardIds = (db.prepare(
    "SELECT c.id FROM task_cards c, json_each(c.blocked_by_ids) b WHERE c.deleted_at IS NULL AND b.value = ?",
  ).all(card.id) as { id: string }[]).map((r) => r.id);
  return {
    id: card.id, title: card.title, description: card.description,
    priority: card.priority, dueDate: card.dueDate,
    columnId: card.columnId, columnName: col?.name ?? "Unknown", columnType: col?.type ?? "custom",
    linkedNoteIds: card.linkedNoteIds, blockedByIds: card.blockedByIds ?? [],
    blockingCardIds,
    assignee: card.assignee ?? null, completedAt: card.completedAt ?? null,
    projectId: card.projectId, createdAt: card.createdAt, updatedAt: card.updatedAt,
    version: getCardVersion(db, card.id) ?? 0,
  };
}

export function search_tasks(db: Database.Database, _snap: Snapshot, args: Record<string, any>) {
  return searchTasksSql(db, args);
}

export function create_task(db: Database.Database, snap: Snapshot, args: Record<string, any>) {
  const { columnId, projectId, description, priority = "medium", dueDate, tagIds, tagNames } = args;
  const title = (args.title as string | null | undefined)?.trim();
  if (!title) return { error: "Task title is required" };
  const col = snap.columns.find((c) => c.id === columnId);
  if (!col) return { error: "Column not found" };
  // The column decides the project: a projectId naming another project would
  // file the card under one project while it sits in another's column.
  if (projectId !== undefined && projectId !== col.projectId) {
    return { error: `Column ${columnId as string} belongs to project ${col.projectId as string}, not ${projectId as string}. Pass a column from the target project (get_cairn_context lists them).` };
  }
  const cardId = newId();
  const order = snap.cards.filter((c) => c.columnId === columnId).length;

  const resolvedFromNameIds = resolveTagNames(db, col.workspaceId, tagNames);
  let resolvedTagIds = Array.isArray(tagIds) ? tagIds as string[] : [];
  if (resolvedFromNameIds.length > 0) {
    resolvedTagIds = Array.from(new Set([...resolvedTagIds, ...resolvedFromNameIds]));
  }
  const card = q.createCard(db, {
    id: cardId,
    columnId: columnId as string,
    projectId: col.projectId as string,
    workspaceId: col.workspaceId as string,
    title: title as string,
    description: description,
    priority: priority as string,
    dueDate: dueDate,
    tagIds: resolvedTagIds,
    order,
  });
  const taskProject = snap.projects.find((pr) => pr.id === projectId);
  insertNotification(db, "create_task", "Task created", `"${title}" added to ${taskProject?.name ?? projectId}`, { type: "task", id: card.id });
  return card;
}

export function bulk_update_task_status(db: Database.Database, snap: Snapshot, args: Record<string, any>) {
  const { cardIds, targetColumnId } = args as { cardIds: string[]; targetColumnId: string };
  const col = snap.columns.find((c) => c.id === targetColumnId);
  if (!col) return { error: "Column not found" };
  if (!Array.isArray(cardIds) || cardIds.length === 0) return { error: "cardIds must be a non-empty array" };
  const results: Array<{ id: string; ok: boolean; error?: string }> = [];
  for (const id of cardIds) {
    const card = snap.cards.find((c) => c.id === id);
    if (!card) {
      results.push({ id, ok: false, error: "Task not found" });
    } else if (card.projectId !== col.projectId) {
      // A column belongs to exactly one project — moving a card across
      // projects would orphan it against a column not in its board.
      results.push({ id, ok: false, error: "Card is in a different project than the target column" });
    } else {
      q.updateCard(db, id, { columnId: targetColumnId });
      results.push({ id, ok: true });
    }
  }
  // When moving to a done column, clear all successfully-moved IDs from
  // any other task's blocked_by_ids.
  if (col.type === "done") {
    const movedIds = results.filter((r) => r.ok).map((r) => r.id);
    if (movedIds.length > 0) {
      q.clearBlockersFromAll(db, movedIds);
    }
  }
  const moved = results.filter((r) => r.ok).length;
  const failed = results.filter((r) => !r.ok);
  if (moved > 0) insertNotification(db, "bulk_update_task_status", "Tasks moved", `${moved} task${moved === 1 ? "" : "s"} → ${col.name}`);
  return { moved, failed, targetColumnId, targetColumnName: col.name };
}

function applyNoteLinkChange(
  db: Database.Database,
  snap: Snapshot,
  workspacePath: string,
  args: { noteId: string; cardId: string },
  transform: {
    nextCardIds: (cur: string[]) => string[];
    nextNoteIds: (cur: string[]) => string[];
    notificationType: string;
    notificationMsg: (noteTitle: string, cardTitle: string) => string;
    resultKey: "linked" | "unlinked";
  }
) {
  const { noteId, cardId } = args;
  const note = snap.notes.find((n) => n.id === noteId);
  const card = snap.cards.find((c) => c.id === cardId);
  if (!note) return { error: "Note not found" };
  if (!card) return { error: "Card not found" };
  const newCardIds = transform.nextCardIds((note.linkedCardIds as string[]) ?? []);
  const newNoteIds = transform.nextNoteIds((card.linkedNoteIds as string[]) ?? []);
  const proj = snap.projects.find((p) => p.id === note.projectId);
  lockNote(db, noteId);
  let updatedNote: any;
  try {
    updatedNote = db.transaction(() => {
      const u = q.updateNote(db, noteId, { linkedCardIds: newCardIds });
      q.updateCard(db, cardId, { linkedNoteIds: newNoteIds });
      return u;
    })();
    // Must stay INSIDE the lock: writeNoteFile can relocate the .md (and unlink
    // the old path). The Electron file-watcher runs in a separate process, so its
    // only cross-process guard against treating that unlink as a delete is the
    // mcp_active_writes lock. Releasing the lock before this write (as this
    // function used to) let the watcher delete the note's DB row. See notes.ts —
    // every other note tool writes the file inside the lock for this reason.
    writeNoteFile(workspacePath, {
      id: noteId, projectId: note.projectId as string, workspaceId: note.workspaceId as string,
      title: note.title as string, content: updatedNote?.content ?? note.content as string,
      tagIds: note.tagIds as string[], linkedNoteIds: note.linkedNoteIds as string[],
      linkedCardIds: newCardIds, isPinned: note.isPinned as boolean,
      createdAt: note.createdAt as string, updatedAt: updatedNote?.updatedAt ?? new Date().toISOString(),
      archivedAt: note.archivedAt as string | undefined,
      projectName: proj?.name ?? note.projectId as string,
      folder: (note.folder as string) ?? "",
    });
  } finally {
    unlockNote(db, noteId);
  }
  insertNotification(
    db,
    transform.notificationType,
    transform.notificationType === "link_note_to_task" ? "Note linked to task" : "Note unlinked from task",
    transform.notificationMsg(note.title as string, card.title as string),
    { type: "task", id: cardId },
  );
  return { noteId, cardId, [transform.resultKey]: true };
}

export function link_note_to_task(db: Database.Database, snap: Snapshot, workspacePath: string, args: Record<string, any>) {
  return applyNoteLinkChange(db, snap, workspacePath, args as { noteId: string; cardId: string }, {
    nextCardIds: (cur) => Array.from(new Set([...cur, args.cardId as string])),
    nextNoteIds: (cur) => Array.from(new Set([...cur, args.noteId as string])),
    notificationType: "link_note_to_task",
    notificationMsg: (noteTitle, cardTitle) => `"${noteTitle}" linked to "${cardTitle}"`,
    resultKey: "linked",
  });
}

export function unlink_note_from_task(db: Database.Database, snap: Snapshot, workspacePath: string, args: Record<string, any>) {
  return applyNoteLinkChange(db, snap, workspacePath, args as { noteId: string; cardId: string }, {
    nextCardIds: (cur) => cur.filter((id) => id !== args.cardId as string),
    nextNoteIds: (cur) => cur.filter((id) => id !== args.noteId as string),
    notificationType: "unlink_note_from_task",
    notificationMsg: (noteTitle, cardTitle) => `"${noteTitle}" unlinked from "${cardTitle}"`,
    resultKey: "unlinked",
  });
}

export function delete_task(db: Database.Database, snap: Snapshot, args: Record<string, any>) {
  const card = snap.cards.find((c) => c.id === args.cardId);
  if (!card) return { error: "Task not found" };
  q.deleteCard(db, args.cardId as string); // also cleans blocked_by_ids in other cards
  insertNotification(db, "delete_task", "Task deleted", `"${card.title}" was deleted`);
  return { deleted: true, id: args.cardId, title: card.title };
}

export function list_overdue_tasks(db: Database.Database, _snap: Snapshot, args: Record<string, any>) {
  return listOverdueTasksSql(db, args);
}

export function list_tasks_due(db: Database.Database, _snap: Snapshot, args: Record<string, any>) {
  return listTasksDueSql(db, args);
}

export function list_ready_tasks(db: Database.Database, _snap: Snapshot, args: Record<string, any>) {
  // q.getReadyCards returns active non-done cards with no pending blockers.
  // We add columnName here (the query helper doesn't include it) so the MCP
  // surface keeps its existing return shape.
  const readyCards = q.getReadyCards(db, args.projectId as string | undefined);
  if (readyCards.length === 0) return [];
  // Resolve column names + types (one small query, not the whole snapshot).
  const colById = new Map((db.prepare("SELECT id, name, type FROM board_columns WHERE deleted_at IS NULL").all() as { id: string; name: string; type: string }[])
    .map((c) => [c.id, c]));
  return readyCards.map((c) => {
    const out: Record<string, unknown> = {
      id: c.id,
      title: c.title,
      priority: c.priority,
      columnId: c.columnId,
      columnName: colById.get(c.columnId)?.name ?? "Unknown",
      columnType: colById.get(c.columnId)?.type ?? "custom",
      projectId: c.projectId,
    };
    // Ready tasks have no pending blockers by definition — omit empty arrays.
    if (c.dueDate) out.dueDate = c.dueDate;
    if (Array.isArray(c.blockedByIds) && c.blockedByIds.length > 0) out.blockedByIds = c.blockedByIds;
    return out;
  });
}

export function update_task(db: Database.Database, snap: Snapshot, args: Record<string, any>) {
  const { cardId, title, description, priority, dueDate, columnId, tagIds, tagNames, assignee,
          archived, blockedBy, unblockFrom } = args;

  // Must query DB directly for archived cards not in snap
  const _rawCard = snap.cards.find((c) => c.id === cardId)
    ?? q.getCardById(db, cardId as string);
  const card = _rawCard;
  if (!card) return { error: "Task not found" };
  if (columnId !== undefined) {
    const col = snap.columns.find((c) => c.id === columnId);
    if (!col) return { error: "Column not found" };
    if (col.projectId !== card.projectId) {
      return { error: "That column belongs to a different project than the task. Pass a column from the task's own project; moving a task between projects isn't supported here." };
    }
  }

  // ── archive / restore ──────────────────────────────────────────────────
  if (archived === true) {
    if (card.archivedAt) return { error: "Task is already archived" };
    const updated = q.updateCard(db, cardId as string, {
      archivedAt: new Date().toISOString(),
    });
    // An archived blocker no longer blocks anything — clear its ID from every
    // other task's blocked_by_ids so get_task stops reporting a pending dep.
    q.clearBlockersFromAll(db, [cardId as string]);
    // Drop the task's embeddings so an archived card can't surface in semantic
    // search (mirrors the renderer db:card:update archive path).
    q.deleteTaskEmbeddingSections(db, cardId as string);
    insertNotification(db, "update_task", "Task archived", `"${card.title}" was archived`, { type: "task", id: card.id });
    return updated;
  }
  if (archived === false) {
    // Must query DB directly — archived cards are filtered from snap
    const dbCard = q.getCardById(db, cardId as string);
    if (!dbCard) return { error: "Task not found" };
    // Some clients send archived=false as the default for an ordinary update.
    // Only treat it as a restore request when the card is actually archived.
    if (dbCard.archivedAt) {
      const updated = q.restoreCard(db, cardId as string);
      insertNotification(db, "update_task", "Task restored", `"${dbCard.title}" was restored`, { type: "task", id: dbCard.id });
      return updated;
    }
  }

  // ── block / unblock ────────────────────────────────────────────────────
  if (blockedBy !== undefined) {
    const blocker = snap.cards.find((c) => c.id === blockedBy);
    if (!blocker) return { error: "Blocker task not found" };
    if (card.projectId !== blocker.projectId) return { error: "Cards must be in the same project" };
    if (cardId === blockedBy) return { error: "A card cannot block itself" };
    // Circular dep check
    const projectCards = snap.cards.filter((c) => c.projectId === card.projectId);
    const cardMap = new Map(projectCards.map((c) => [c.id, c]));
    function canReachMcp(from: string, target: string, visited = new Set<string>()): boolean {
      if (from === target) return true;
      if (visited.has(from)) return false;
      visited.add(from);
      const node = cardMap.get(from);
      if (!node) return false;
      return (node.blockedByIds ?? []).some((bid: string) => canReachMcp(bid, target, visited));
    }
    if (canReachMcp(blockedBy as string, cardId as string, new Set())) {
      return { error: "Circular dependency detected" };
    }
    const updated = q.addCardBlocker(db, cardId as string, blockedBy as string);
    insertNotification(db, "update_task", "Task blocked", `"${card.title}" is now blocked by "${blocker.title}"`, { type: "task", id: card.id });
    return {
      ...updated,
      cardId,
      blockerCardId: blockedBy,
      blocked: true,
    };
  }
  if (unblockFrom !== undefined) {
    const updated = q.removeCardBlocker(db, cardId as string, unblockFrom as string);
    return {
      ...updated,
      cardId,
      blockerCardId: unblockFrom,
      unblocked: true,
    };
  }

  // ── clear due date ─────────────────────────────────────────────────────
  if (dueDate === null) {
    db.transaction(() => {
      q.clearCardDueDate(db, cardId as string);
      if (assignee !== undefined) dropOwnerOnReassign(db, cardId as string, assignee as string | null);
      q.updateCard(db, cardId as string, {
        ...(title !== undefined ? { title } : {}),
        ...(description !== undefined ? { description } : {}),
        ...(priority !== undefined ? { priority } : {}),
        ...(columnId !== undefined ? { columnId } : {}),
        ...(assignee !== undefined ? { assignee: assignee as string | null } : {}),
      });
      insertNotification(db, "update_task", "Task updated", `"${title ?? card.title}" was updated`, { type: "task", id: card.id });
    })();
    const result = q.getCardById(db, cardId as string);
    // When moving to a done column, clear this card from other tasks' blocked_by_ids
    if (columnId !== undefined) {
      const targetCol = snap.columns.find((c) => c.id === columnId);
      if (targetCol?.type === "done") {
        q.clearBlockersFromAll(db, [cardId as string]);
      }
    }
    return result ?? { error: "Task not found after update" };
  }

  // ── field update ───────────────────────────────────────────────────────
  // Resolve tag names to IDs
  let finalTagIds = tagIds != null ? (Array.isArray(tagIds) ? (tagIds as string[]) : [tagIds as string]) : null;
  const resolvedFromNameIds = resolveTagNames(db, card.workspaceId, tagNames);
  if (resolvedFromNameIds.length > 0) {
    const baseTags = finalTagIds ?? (card.tagIds as string[] ?? []);
    finalTagIds = Array.from(new Set([...baseTags, ...resolvedFromNameIds]));
  }

  const patch: Parameters<typeof q.updateCard>[2] = {};
  if (columnId !== undefined) patch.columnId = columnId as string;
  if (title !== undefined) patch.title = title as string;
  if (description !== undefined) patch.description = description as string;
  if (priority !== undefined) patch.priority = priority as string;
  if (dueDate !== undefined) patch.dueDate = dueDate as string;
  if (finalTagIds !== null) patch.tagIds = finalTagIds;
  if (assignee !== undefined) patch.assignee = (assignee as string) || null;

  const updated = db.transaction(() => {
    if (assignee !== undefined) dropOwnerOnReassign(db, cardId as string, patch.assignee);
    const card = q.updateCard(db, cardId as string, patch);
    insertNotification(db, "update_task", "Task updated", `"${title ?? card.title}" was updated`, { type: "task", id: card.id });
    return card;
  })();

  // When moving to a done column, clear this card from other tasks' blocked_by_ids
  if (columnId !== undefined) {
    const targetCol = snap.columns.find((c) => c.id === columnId);
    if (targetCol?.type === "done") {
      q.clearBlockersFromAll(db, [cardId as string]);
    }
  }
  return updated ?? { error: "Task not found after update" };
}

// ── Agent hand-off: claim + progress log ─────────────────────────────────────

const PROGRESS_HEADING = "## Progress";

/**
 * Append a `- <stamp> · <who>: <message>` line under the card description's
 * `## Progress` section, creating the section at the end when missing. The
 * description stays plain markdown, so humans read the log in card detail.
 */
export function appendProgressEntry(description: string | null | undefined, who: string, message: string, now = new Date()): string {
  const stamp = now.toISOString().slice(0, 16).replace("T", " ");
  const line = `- ${stamp} · ${who.trim() || "agent"}: ${message.trim().replace(/\s*\n\s*/g, " ")}`;
  const body = (description ?? "").replace(/\s+$/, "");
  const lines = body ? body.split("\n") : [];
  const h = lines.findIndex((l) => l.trim() === PROGRESS_HEADING);
  if (h === -1) return [...(body ? [body, ""] : []), PROGRESS_HEADING, "", line].join("\n");
  // Insert after the last line of the progress section (before the next heading).
  let end = h + 1;
  while (end < lines.length && !/^#{1,6}\s/.test(lines[end])) end++;
  while (end > h + 1 && lines[end - 1].trim() === "") end--;
  lines.splice(end, 0, line);
  return lines.join("\n");
}

function firstColumnOfType(snap: Snapshot, projectId: string, type: string) {
  return snap.columns
    .filter((c) => c.projectId === projectId && c.type === type)
    .sort((a, b) => (a.order as number) - (b.order as number))[0];
}

export function claim_task(db: Database.Database, snap: Snapshot, args: Record<string, any>) {
  const agent = String(args.agent ?? "").trim();
  if (!agent) return { error: "agent is required (a short label such as \"Claude Code\")" };
  // Read-check-write in one transaction against the live row (not the snapshot)
  // so two agents claiming at once can't both win, and no progress line is lost.
  return db.transaction(() => claimTaskTx(db, snap, args, agent))();
}

function claimTaskTx(db: Database.Database, snap: Snapshot, args: Record<string, any>, agent: string) {
  const { cardId, force = false, moveToInProgress = true } = args;
  const card = q.getCardById(db, cardId as string);
  if (!card || card.archivedAt) return { error: "Task not found (or archived)" };
  // A linked owner's name says who the task is for, not that someone is working on it:
  // claiming over it is allowed, and the owner link stays.
  const assigned = (card.assignee as string | undefined)?.trim();
  const ownerName = card.ownerPersonId ? getPerson(db, card.ownerPersonId)?.name : undefined;
  const current = assigned === ownerName ? undefined : assigned;
  if (current && current !== agent && !force) {
    return { error: `Task is already claimed by "${current}". Pass force=true to take it over.` };
  }
  const patch: Parameters<typeof q.updateCard>[2] = {
    assignee: agent,
    description: appendProgressEntry(card.description, agent, current && current !== agent ? `took over from ${current}` : "claimed"),
  };
  const col = snap.columns.find((c) => c.id === card.columnId);
  let movedTo: string | null = null;
  if (moveToInProgress && col && ["backlog", "todo"].includes(col.type as string)) {
    const target = firstColumnOfType(snap, card.projectId as string, "in_progress");
    if (target) { patch.columnId = target.id as string; movedTo = target.name as string; }
  }
  const updated = q.updateCard(db, cardId as string, patch);
  insertNotification(db, "claim_task", "Task claimed", `${agent} claimed "${card.title}"${movedTo ? ` → ${movedTo}` : ""}`, { type: "task", id: card.id });
  return { ...updated, claimedBy: agent, movedTo };
}

export function add_task_progress(db: Database.Database, snap: Snapshot, args: Record<string, any>) {
  const message = String(args.message ?? "").trim();
  if (!message) return { error: "message is required" };
  return db.transaction(() => addTaskProgressTx(db, snap, args, message))();
}

function addTaskProgressTx(db: Database.Database, snap: Snapshot, args: Record<string, any>, message: string) {
  const { cardId, moveTo } = args;
  const card = q.getCardById(db, cardId as string);
  if (!card || card.archivedAt) return { error: "Task not found (or archived)" };
  // The owner's name isn't who wrote the line.
  const ownerName = card.ownerPersonId ? getPerson(db, card.ownerPersonId)?.name : undefined;
  const who = String(args.agent ?? (card.assignee === ownerName ? undefined : card.assignee) ?? "agent");
  const patch: Parameters<typeof q.updateCard>[2] = { description: appendProgressEntry(card.description, who, message) };
  let target: (typeof snap.columns)[number] | undefined;
  if (moveTo !== undefined) {
    target = firstColumnOfType(snap, card.projectId as string, moveTo as string);
    if (!target) return { error: `This project has no "${moveTo}" column` };
    patch.columnId = target.id as string;
  }
  const updated = q.updateCard(db, cardId as string, patch);
  // Finishing a task unblocks its dependents (same rule as bulk_update_task_status).
  if (target?.type === "done") q.clearBlockersFromAll(db, [cardId as string]);
  insertNotification(
    db, "add_task_progress",
    target ? `Task → ${target.name}` : "Task progress",
    `${who} on "${card.title}": ${message.length > 120 ? `${message.slice(0, 117)}…` : message}`,
    { type: "task", id: card.id },
  );
  return { ...updated, movedTo: target?.name ?? null };
}
