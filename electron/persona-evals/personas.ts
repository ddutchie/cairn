/**
 * Seeds the persona data (shared/persona-evals/personas-data.ts) into what a tester would start a
 * session with: a fresh in-memory DB per persona, or, for Priya, her vault
 * folder on disk. The deterministic checks (persona.test.ts) and the live
 * checks (persona.live.test.ts) grade the same world. See ./README.md.
 */
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import * as q from "../db/queries";
import {
  COLUMN_TYPES, LEO, LEO_CARDS, MAYA, MAYA_CARDS, MAYA_OTHER, PERSONA_TODAY, PRIYA_VAULT, SAM, SAM_CARDS, SAM_MEETING_NOTES,
  dayOffset, type ColumnType, type SeedCard, type SeedNote, type VaultFile,
} from "../../shared/persona-evals/personas-data";

export * from "../../shared/persona-evals/personas-data";

/** One workspace + project with the five standard columns, then the given cards and notes. */
export function seedProject(
  db: Database.Database,
  ids: { ws: string; project: string; wsName: string; projectName: string },
  cards: readonly SeedCard[] = [],
  notes: readonly SeedNote[] = [],
): { columns: Record<ColumnType, string> } {
  if (!q.getAllWorkspaces(db).some((w) => w.id === ids.ws)) q.createWorkspace(db, { id: ids.ws, name: ids.wsName });
  q.createProject(db, { id: ids.project, workspaceId: ids.ws, name: ids.projectName });
  const columns = {} as Record<ColumnType, string>;
  COLUMN_TYPES.forEach((type, order) => {
    const id = `${ids.project}-${type}`;
    q.createColumn(db, { id, projectId: ids.project, workspaceId: ids.ws, name: type.replace("_", " "), type, order });
    columns[type] = id;
  });
  // Positions restart in each column, as on a real board.
  const nextOrder = new Map<ColumnType, number>();
  for (const c of cards) {
    const order = nextOrder.get(c.column) ?? 0;
    nextOrder.set(c.column, order + 1);
    q.createCard(db, {
      id: c.id, columnId: columns[c.column], projectId: ids.project, workspaceId: ids.ws, title: c.title,
      description: c.description, priority: c.priority, dueDate: c.due === undefined ? undefined : dayOffset(c.due), order,
    });
  }
  for (const c of cards) {
    if (c.blockedBy?.length) q.updateCard(db, c.id, { blockedByIds: c.blockedBy });
    if (c.archived) q.updateCard(db, c.id, { archivedAt: new Date(PERSONA_TODAY).toISOString() });
  }
  for (const n of notes) {
    q.createNote(db, { id: n.id, projectId: ids.project, workspaceId: ids.ws, title: n.title, content: n.content, folder: n.folder });
  }
  return { columns };
}

export function seedMaya(db: Database.Database) {
  seedProject(db, MAYA, MAYA_CARDS);
  seedProject(db, MAYA_OTHER, [{ id: "mh-tax", title: "File quarterly taxes", column: "todo", priority: "high", due: 30 }]);
}

export function seedSam(db: Database.Database) {
  seedProject(db, SAM, SAM_CARDS, SAM_MEETING_NOTES);
}

export function seedLeo(db: Database.Database) {
  seedProject(db, LEO, LEO_CARDS);
}

export function writeVault(root: string, files: readonly VaultFile[] = PRIYA_VAULT): void {
  for (const f of files) {
    const abs = path.join(root, f.rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.text, "utf-8");
  }
  // Obsidian's own settings folder: Cairn must leave it alone.
  fs.mkdirSync(path.join(root, ".obsidian"), { recursive: true });
  fs.writeFileSync(path.join(root, ".obsidian", "app.json"), '{"livePreview":true}\n', "utf-8");
}
