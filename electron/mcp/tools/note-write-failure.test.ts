/**
 * When a note's .md file can't be written, the note tools must leave SQLite
 * exactly as it was (row, sync capture, notifications) and report the error.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import BetterSqlite3 from "better-sqlite3";
import type Database from "better-sqlite3";
import { applySchema } from "../../db/schema";
import { createWorkspace, createProject, createColumn, createCard, getNoteById } from "../../db/queries";
import { getSnapshot } from "../db";
import * as notes from "./notes";
import { link_note_to_task } from "./tasks";

/** Which writes fail; set per test. */
const disk = vi.hoisted(() => ({ fails: (_noteId: string): boolean => false }));

vi.mock("../../host-shared/notes-io", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../host-shared/notes-io")>();
  return {
    ...real,
    writeNoteFile: (...[workspacePath, note]: Parameters<typeof real.writeNoteFile>) => {
      if (disk.fails(note.id)) throw new Error("ENOSPC: no space left on device");
      real.writeNoteFile(workspacePath, note);
    },
  };
});

let tmpDir: string;
let db: Database.Database;

beforeEach(() => {
  disk.fails = () => false;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-write-fail-"));
  db = new BetterSqlite3(":memory:");
  applySchema(db);
  createWorkspace(db, { id: "ws1", name: "WS" });
  createProject(db, { id: "proj1", workspaceId: "ws1", name: "My Project" });
});

afterEach(() => {
  db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const snap = () => getSnapshot(db);

function seed(title: string, content = "original body"): string {
  const r = notes.ensure_note(db, snap(), tmpDir, { projectId: "proj1", title, content });
  return (r as { id: string }).id;
}

/** Every .md under the workspace, by relative path. */
function files(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rel of fs.readdirSync(tmpDir, { recursive: true }) as string[]) {
    if (rel.endsWith(".md")) out[rel] = fs.readFileSync(path.join(tmpDir, rel), "utf-8");
  }
  return out;
}

/** Everything a note write touches. */
function state() {
  const all = (table: string) => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all();
  return {
    notes: all("notes"),
    cards: all("task_cards"),
    pending: all("sync_pending"),
    bases: all("note_change_base"),
    notifications: all("mcp_notifications"),
    locks: all("mcp_active_writes"),
    files: files(),
  };
}

describe("note tools when the file write fails", () => {
  const cases: Array<[string, (noteId: string) => unknown]> = [
    ["ensure_note (update)", () => notes.ensure_note(db, snap(), tmpDir, { projectId: "proj1", title: "Doc", content: "new body" })],
    ["ensure_note (create)", () => notes.ensure_note(db, snap(), tmpDir, { projectId: "proj1", title: "Another", content: "new body" })],
    ["append_to_note", (noteId) => notes.append_to_note(db, snap(), tmpDir, { noteId, content: "more" })],
    ["patch_note", (noteId) => notes.patch_note(db, snap(), tmpDir, { noteId, oldString: "original", newString: "changed" })],
    ["rename_note", (noteId) => notes.rename_note(db, snap(), tmpDir, { noteId, newTitle: "Renamed" })],
    ["bulk_move_notes", (noteId) => notes.bulk_move_notes(db, snap(), tmpDir, { noteIds: [noteId], folder: "Elsewhere" })],
    ["instantiate_template", () => notes.instantiate_template(db, snap(), tmpDir, { projectId: "proj1", templateId: "tpl" })],
    ["link_note_to_task", (noteId) => link_note_to_task(db, snap(), tmpDir, { noteId, cardId: "card1" })],
  ];

  it.each(cases)("%s throws and changes nothing", (_name, run) => {
    const id = seed("Doc");
    seed("Linker", "see [[Doc]]");
    db.prepare(
      `INSERT INTO notes (id, project_id, workspace_id, title, content, tag_ids, linked_note_ids,
         linked_card_ids, is_pinned, type, folder, created_at, updated_at)
       VALUES ('tpl', 'proj1', 'ws1', 'Template: Meeting', 'agenda', '[]', '[]', '[]', 0, 'template', '', ?, ?)`,
    ).run("2025-01-01T00:00:00.000Z", "2025-01-01T00:00:00.000Z");
    createColumn(db, { id: "col1", projectId: "proj1", workspaceId: "ws1", name: "Todo", type: "todo", order: 0 });
    createCard(db, { id: "card1", columnId: "col1", projectId: "proj1", workspaceId: "ws1", title: "Task", order: 0 });
    const before = state();
    disk.fails = () => true;

    expect(() => run(id)).toThrow("ENOSPC");
    expect(state()).toEqual(before);
  });

  it("rename_note leaves a linked note unchanged when only its file fails", () => {
    const id = seed("Doc");
    const bad = seed("Bad linker", "see [[Doc]]");
    const good = seed("Good linker", "also [[Doc]]");
    const badRow = getNoteById(db, bad);
    disk.fails = (noteId) => noteId === bad;

    const result = notes.rename_note(db, snap(), tmpDir, { noteId: id, newTitle: "Renamed" });

    expect(result).toMatchObject({ action: "renamed", failedRelinkIds: [bad] });
    expect(getNoteById(db, id)?.title).toBe("Renamed");
    expect(getNoteById(db, bad)).toEqual(badRow);
    expect(getNoteById(db, good)?.content).toBe("also [[Renamed]]");
    const bodies = Object.values(files()).join("\n");
    expect(bodies).toContain("see [[Doc]]");
    expect(bodies).toContain("also [[Renamed]]");
  });
});
