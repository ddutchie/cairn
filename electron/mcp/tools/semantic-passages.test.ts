/**
 * Semantic note search hits carry the passage the index ranked best and a
 * citation keyed by note id, so chat can quote and link a source by id.
 */
import { describe, it, expect, beforeEach } from "vitest";
import BetterSqlite3 from "better-sqlite3";
import type Database from "better-sqlite3";
import { applySchema } from "../../db/schema";
import { createWorkspace, createProject, createNote, updateNote } from "../../db/queries";
import { withPassages } from "./graph";

let db: Database.Database;

beforeEach(() => {
  db = new BetterSqlite3(":memory:");
  applySchema(db);
  createWorkspace(db, { id: "ws", name: "WS" });
  createProject(db, { id: "p", workspaceId: "ws", name: "P" });
  createNote(db, {
    id: "n1", projectId: "p", workspaceId: "ws", title: "Launch plan",
    content: "Overview.\n\n## Pricing\nWe charge twelve dollars a month.\n\n## Risks\nThe app store review may slip.",
  });
});

describe("withPassages", () => {
  it("quotes the section the index ranked best and cites it by note id", () => {
    const [hit] = withPassages(db, "how much does it cost", [{ noteId: "n1", title: "Launch plan", score: 0.8, sectionTitle: "Pricing" }]);
    expect(hit).toEqual({
      noteId: "n1",
      title: "Launch plan",
      score: 0.8,
      sectionTitle: "Pricing",
      passage: "We charge twelve dollars a month.",
      heading: "Pricing",
      cite: "[Launch plan › Pricing](cairn://note/n1#Pricing \"source\")",
    });
  });

  it("keeps the citation on the note id after a rename", () => {
    updateNote(db, "n1", { title: "Spring launch" });
    const [hit] = withPassages(db, "risks", [{ noteId: "n1", title: "Spring launch", score: 0.5, sectionTitle: "Risks" }]);
    expect(hit.cite).toBe("[Spring launch › Risks](cairn://note/n1#Risks \"source\")");
  });

  it("leaves a hit alone when its note is gone", () => {
    const hits = [{ noteId: "missing", title: "Gone", score: 0.3, sectionTitle: "" }];
    expect(withPassages(db, "anything", hits)).toEqual(hits);
  });
});
