/**
 * get_db_schema / query_db: read-only SQL over the curated tables, with notes
 * hidden from agents (#no-ai, private persona notes) never visible.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type Database from "better-sqlite3";
import { makeDb } from "../../test-support/db";
import { createWorkspace, createProject, createColumn, createNote, createCard } from "../../db/queries";
import { createTag } from "../../db/tags-queries";
import { createPerson } from "../../db/people-queries";
import { executeTool } from "./index";
import { query_db } from "./sql";

type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const SECRET = "ZK-hidden-diagnosis";
let db: Database.Database;
const run = (name: string, args: Record<string, unknown>) => executeTool(db, "/tmp/unused", name, args) as R;
const q = (sql: string, limit?: number) => run("query_db", { sql, ...(limit ? { limit } : {}) });

beforeEach(() => {
  db = makeDb();
  createWorkspace(db, { id: "ws", name: "WS" });
  createProject(db, { id: "p1", workspaceId: "ws", name: "Alpha" });
  createProject(db, { id: "p2", workspaceId: "ws", name: "Beta" });
  createColumn(db, { id: "c-back", projectId: "p1", workspaceId: "ws", name: "Backlog", type: "backlog", order: 0 });
  createColumn(db, { id: "c-done", projectId: "p1", workspaceId: "ws", name: "Done", type: "done", order: 1 });
  createColumn(db, { id: "c2-back", projectId: "p2", workspaceId: "ws", name: "Backlog", type: "backlog", order: 0 });
  createTag(db, { id: "t-noai", workspaceId: "ws", name: "no-ai", color: "#888" });
  createTag(db, { id: "t-bug", workspaceId: "ws", name: "bug", color: "#f00" });
  createNote(db, { id: "n-secret", projectId: "p1", workspaceId: "ws", title: "Medical", content: SECRET, tagIds: ["t-noai"] });
  createNote(db, { id: "n-persona", projectId: "p1", workspaceId: "ws", title: "About Sam", content: "private persona" });
  createNote(db, { id: "n1", projectId: "p1", workspaceId: "ws", title: "Plan", content: "the plan" });
  db.prepare(`UPDATE notes SET linked_note_ids = '["n-secret","n2"]' WHERE id = 'n1'`).run();
  createNote(db, { id: "n2", projectId: "p2", workspaceId: "ws", title: "Notes", content: "beta notes" });
  createNote(db, { id: "n-gone", projectId: "p2", workspaceId: "ws", title: "Deleted", content: "gone" });
  db.prepare("UPDATE notes SET deleted_at = '2026-01-01T00:00:00Z' WHERE id = 'n-gone'").run();
  createCard(db, { id: "k1", columnId: "c-back", projectId: "p1", workspaceId: "ws", title: "Fix bug", tagIds: ["t-bug"] });
  db.prepare(`UPDATE task_cards SET linked_note_ids = '["n-secret"]' WHERE id = 'k1'`).run();
  createCard(db, { id: "k2", columnId: "c-done", projectId: "p1", workspaceId: "ws", title: "Ship" });
  createCard(db, { id: "k3", columnId: "c2-back", projectId: "p2", workspaceId: "ws", title: "Write docs" });
  createPerson(db, { id: "sam", workspaceId: "ws", name: "Sam", personaNoteId: "n-persona", agentPrivate: true } as never);
  createPerson(db, { id: "kim", workspaceId: "ws", name: "Kim" } as never);
});

afterEach(() => db.close());

describe("query_db", () => {
  it("answers an aggregate in one call", () => {
    const r = q(`SELECT p.name, count(*) AS open FROM task_cards t
                 JOIN board_columns c ON c.id = t.column_id JOIN projects p ON p.id = t.project_id
                 WHERE c.type != 'done' GROUP BY p.name ORDER BY p.name`);
    expect(r).toEqual({ columns: ["name", "open"], rows: [["Alpha", 1], ["Beta", 1]], rowCount: 2 });
  });

  it("joins JSON id arrays with json_each and runs the query's own CTEs", () => {
    const r = q(`WITH tagged AS (SELECT t.title, g.name FROM task_cards t, json_each(t.tag_ids) j JOIN tags g ON g.id = j.value)
                 SELECT * FROM tagged`);
    expect(r.rows).toEqual([["Fix bug", "bug"]]);
  });

  it("never shows a hidden note, its id or its text", () => {
    const outs = [
      q("SELECT * FROM notes"),
      q("SELECT group_concat(content) FROM notes"),
      q("SELECT linked_note_ids FROM notes WHERE id = 'n1'"),
      q("SELECT linked_note_ids FROM task_cards"),
      q("SELECT persona_note_id FROM people"),
      q("SELECT count(*) FROM notes WHERE content LIKE '%hidden%'"),
      q(`SELECT * FROM "notes" WHERE id IN ('n-secret', 'n-persona')`),
      q("WITH x AS (SELECT * FROM notes) SELECT * FROM x"),
    ];
    for (const out of outs) {
      const s = JSON.stringify(out);
      expect(s).not.toContain(SECRET);
      expect(s).not.toContain("n-secret");
      expect(s).not.toContain("n-persona");
      expect(s).not.toContain("private persona");
    }
    expect(q("SELECT linked_note_ids FROM notes WHERE id = 'n1'").rows).toEqual([['["n2"]']]);
    expect(q("SELECT count(*) FROM notes WHERE content LIKE '%hidden%'").rows).toEqual([[0]]);
    expect(q("SELECT linked_note_ids FROM task_cards WHERE id = 'k1'").rows).toEqual([["[]"]]);
    expect(q("SELECT name, persona_note_id FROM people ORDER BY name").rows).toEqual([["Kim", null], ["Sam", null]]);
  });

  it("hides the notes itself, not only through the result scrub", () => {
    expect((query_db(db, { sql: "SELECT id FROM notes ORDER BY id" }) as R).rows).toEqual([["n1"], ["n2"]]);
  });

  it("leaves deleted rows out", () => {
    expect(q("SELECT count(*) FROM notes").rows).toEqual([[2]]);
  });

  it("refuses anything that isn't a single read", () => {
    const refused = [
      "UPDATE notes SET title = 'x'",
      "DELETE FROM notes",
      "INSERT INTO tags (id, name) VALUES ('x', 'y')",
      "DROP TABLE notes",
      "PRAGMA table_info(notes)",
      "ATTACH ':memory:' AS other",
      "SELECT 1; DELETE FROM notes",
      "SELECT * FROM notes WHERE id = ?",
      "BEGIN",
    ];
    for (const sql of refused) expect(q(sql).error, sql).toBeTruthy();
    expect(q("SELECT count(*) FROM notes").rows).toEqual([[2]]);
  });

  it("refuses tables, schemas and modules outside the curated set", () => {
    const refused = [
      "SELECT * FROM app_kv",
      "SELECT * FROM chat_messages",
      `SELECT * FROM "llm_usage"`,
      "SELECT * FROM [mcp_servers]",
      "SELECT * FROM 'custom_services'",
      "SELECT * FROM main.notes",
      `SELECT * FROM "main"."notes"`,
      "SELECT * FROM temp.sqlite_master",
      "SELECT * FROM sqlite_schema",
      "SELECT * FROM notes_fts WHERE notes_fts MATCH 'diagnosis'",
      "SELECT * FROM 'notes_fts'",
      "SELECT * FROM notes_fts_data",
      "SELECT * FROM pragma_table_info('notes')",
      "SELECT * FROM dbstat",
      "SELECT randomblob(1000000000)",
    ];
    for (const sql of refused) {
      const r = q(sql);
      expect(r.error, sql).toBeTruthy();
      expect(JSON.stringify(r)).not.toContain(SECRET);
    }
  });

  it("ignores table names inside comments and strings", () => {
    expect(q("SELECT title FROM notes /* app_kv */ WHERE title != 'chat_messages' -- settings\nORDER BY title").rows).toEqual([["Notes"], ["Plan"]]);
  });

  it("refuses recursive CTEs, which could run forever", () => {
    expect(q("WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) FROM c").error).toMatch(/Recursive/);
    expect(q("WITH c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) FROM c").error).toMatch(/Recursive/);
  });

  it("caps rows and says so", () => {
    const r = q("SELECT value FROM json_each('[1,2,3,4,5]')", 2);
    expect(r.rows).toEqual([[1], [2]]);
    expect(r.truncated).toBe(true);
  });

  it("leaves the connection writable afterwards", () => {
    q("SELECT 1");
    q("UPDATE notes SET title = 'x'");
    expect(db.pragma("query_only", { simple: true })).toBe(0);
    db.prepare("UPDATE notes SET title = 'Plan 2' WHERE id = 'n1'").run();
  });

  it("reports SQL errors without throwing", () => {
    expect(q("SELECT nope FROM notes").error).toMatch(/no such column/);
    expect(q("SELECT 'unterminated").error).toMatch(/Unterminated/);
  });
});

describe("get_db_schema", () => {
  it("lists the curated tables with visible row counts", () => {
    const r = run("get_db_schema", {});
    const names = r.tables.map((t: R) => t.name);
    expect(names).toContain("notes");
    expect(names).toContain("task_cards");
    expect(names).not.toContain("app_kv");
    expect(names).not.toContain("chat_messages");
    const notes = r.tables.find((t: R) => t.name === "notes");
    expect(notes.rows).toBe(2);
    expect(notes.columns).toContain("title TEXT");
    expect(notes.columns).not.toContain("hlc");
    expect(notes.columns).not.toContain("deleted_at");
  });

  it("can describe one table", () => {
    expect(run("get_db_schema", { table: "tags" }).tables).toHaveLength(1);
    expect(run("get_db_schema", { table: "app_kv" }).error).toBeTruthy();
  });
});

describe("calculate", () => {
  it("returns the exact answer or an error", () => {
    expect(run("calculate", { expression: "0.1 + 0.2" }).result).toBe("0.3");
    expect(run("calculate", { expression: "1/0" }).error).toMatch(/Division by zero/);
  });
});
