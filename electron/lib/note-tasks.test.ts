import { beforeEach, describe, expect, it } from "vitest";
import type Database from "better-sqlite3";
import { makeDb, seedProject, seedWorkspace } from "../test-support/db";
import { createCard, createColumn } from "../db/board-queries";
import { createNote } from "../db/notes-queries";
import { getCards } from "../db/board-queries";
import { createTag } from "../db/tags-queries";
import { proposeNoteTasks } from "./note-tasks";

let db: Database.Database;
const now = () => new Date("2026-12-11T12:00:00");

beforeEach(() => {
  db = makeDb();
  seedWorkspace(db);
  seedProject(db, "ws1", "p1", "Launch");
  createColumn(db, { id: "back", projectId: "p1", workspaceId: "ws1", name: "Backlog", type: "backlog", order: 0 });
  createCard(db, { id: "c1", columnId: "back", projectId: "p1", workspaceId: "ws1", title: "Fix the footer", order: 0 });
  createNote(db, { id: "n1", projectId: "p1", workspaceId: "ws1", title: "Plan", content: "Email the list on Friday. Fix the footer." });
  createNote(db, { id: "empty", projectId: "p1", workspaceId: "ws1", title: "Empty", content: "" });
});

describe("proposeNoteTasks", () => {
  it("refuses a note tagged #no-ai without asking the model", async () => {
    createTag(db, { id: "t-noai", workspaceId: "ws1", name: "no-ai", color: "#000" });
    createNote(db, { id: "secret", projectId: "p1", workspaceId: "ws1", title: "Private", content: "Call the lawyer", tagIds: ["t-noai"] });
    let asked = false;
    await expect(proposeNoteTasks(db, { noteId: "secret" }, { now, ask: async () => { asked = true; return '{"tasks":[]}'; } })).rejects.toThrow(/#no-ai/);
    expect(asked).toBe(false);
  });

  it("asks once with the note and the board's titles, and creates nothing", async () => {
    const prompts: string[] = [];
    const out = await proposeNoteTasks(db, { noteId: "n1" }, {
      now,
      ask: async (p) => { prompts.push(p); return '{"tasks":[{"title":"Email the list","dueDate":"2026-12-12"}]}'; },
    });
    expect(out).toEqual({ noteId: "n1", projectId: "p1", drafts: [{ title: "Email the list", dueDate: "2026-12-12" }] });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Email the list on Friday");
    expect(prompts[0]).toContain('"Fix the footer"');
    expect(getCards(db, { projectId: "p1" })).toHaveLength(1);
  });

  it("uses only the selected text when given", async () => {
    let prompt = "";
    await proposeNoteTasks(db, { noteId: "n1", text: "Book the venue" }, { now, ask: async (p) => { prompt = p; return '{"tasks":[]}'; } });
    expect(prompt).toContain("Book the venue");
    expect(prompt).not.toContain("Email the list on Friday");
  });

  it("says plainly what went wrong", async () => {
    const ask = async () => "not json";
    await expect(proposeNoteTasks(db, { noteId: "gone" }, { ask })).rejects.toThrow("no longer exists");
    await expect(proposeNoteTasks(db, { noteId: "empty" }, { ask })).rejects.toThrow("nothing in this note");
    await expect(proposeNoteTasks(db, { noteId: "n1" }, { ask: async () => null })).rejects.toThrow("Settings → AI");
    await expect(proposeNoteTasks(db, { noteId: "n1" }, { ask })).rejects.toThrow("wasn't a task list");
  });
});
