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
import { query_db, QUERY_BUDGET } from "./sql";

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
      "SELECT * FROM 'main'.'notes'",
      "SELECT hex(content) FROM 'main' . 'notes'",
      "SELECT * FROM 'main'.notes",
      "SELECT * FROM 'temp'.'sqlite_master'",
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

  it("serves the curated view when a table is named as a string", () => {
    const r = q("SELECT id FROM 'notes' ORDER BY id");
    expect(r.rows).toEqual([["n1"], ["n2"]]);
    expect(q("SELECT title FROM notes WHERE folder = 'main'").error).toBeUndefined();
  });

  it("keeps every row's columns in place when a value is withheld", () => {
    const r = q("SELECT 'n-secret' AS first, 7 AS second, 'n1' AS third");
    expect(r).toEqual({ columns: ["first", "second", "third"], rows: [[null, 7, "n1"]], rowCount: 1 });
    expect(q(`SELECT 1 AS "n-secret", 2 AS b`).columns).toEqual(["hidden", "b"]);
  });

  it("refuses a query that would visit too many rows, before running it", () => {
    const insert = db.prepare("INSERT INTO task_cards (id, column_id, project_id, workspace_id, title, tag_ids, linked_note_ids, blocked_by_ids, \"order\", created_at, updated_at) VALUES (?, 'c-back', 'p1', 'ws', 'bulk', '[]', '[]', '[]', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')");
    db.transaction(() => { for (let i = 0; i < 500; i++) insert.run(`bulk-${i}`); })();
    expect(q("SELECT count(*) FROM task_cards a, task_cards b, task_cards c").error).toMatch(/too slow/);
    expect(q("SELECT count(*) FROM (SELECT * FROM task_cards) a, task_cards b, (SELECT id FROM task_cards) c").error).toMatch(/too slow/);
    expect(q("SELECT (SELECT count(*) FROM task_cards b, task_cards c WHERE b.title || c.title != a.title) FROM task_cards a").error).toMatch(/too slow/);
    // Ordinary joins and lookups still run.
    expect(q("SELECT count(*) FROM task_cards a JOIN task_cards b ON b.id = a.id").rows).toEqual([[503]]);
    expect(q("SELECT count(*) FROM task_cards a, task_cards b").rows).toEqual([[503 * 503]]);
  });

  it("stops a running query that passes its budget", () => {
    // json_each over a large value: the plan can't see its size, so the run-time budget stops it.
    const arr = JSON.stringify(Array.from({ length: 1000 }, (_, i) => i));
    const started = Date.now();
    const r = q(`SELECT count(*) FROM json_each('${arr}') a, json_each('${arr}') b, json_each('${arr}') c`);
    expect(r.error).toMatch(/took too long/);
    expect(Date.now() - started).toBeLessThan(10_000);
    // Each read of a table counts, also when the same table is named twice.
    const was = { ...QUERY_BUDGET };
    QUERY_BUDGET.maxUnits = 50;
    try {
      expect(q("SELECT count(*) FROM task_cards a, task_cards b, notes c").error).toMatch(/took too long/);
      expect(q("SELECT count(*) FROM task_cards").rows).toEqual([[3]]);
      expect(q("SELECT count(*) FROM task_cards t, json_each(t.tag_ids) j").error).toBeUndefined();
    } finally {
      Object.assign(QUERY_BUDGET, was);
    }
    // The budget resets for the next query.
    expect(q("SELECT count(*) FROM task_cards a, task_cards b").rows).toEqual([[9]]);
    expect(q("SELECT value FROM json_each('[1,2]', '$')").rows).toEqual([[1], [2]]);
  });

  it("ignores table names inside comments and strings", () => {
    expect(q("SELECT title FROM notes /* app_kv */ WHERE title != 'chat_messages' -- settings\nORDER BY title").rows).toEqual([["Notes"], ["Plan"]]);
  });

  it("refuses recursive CTEs, which could run forever", () => {
    expect(q("WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) FROM c").error).toMatch(/Recursive/);
    expect(q("WITH c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) FROM c").error).toMatch(/Recursive/);
    expect(q("WITH c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM 'c') SELECT count(*) FROM c").error).toMatch(/Recursive/);
    expect(q("WITH c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM notes, c) SELECT count(*) FROM c").error).toMatch(/Recursive/);
    expect(q("WITH c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM notes JOIN projects ON projects.id = notes.project_id, c) SELECT count(*) FROM c").error).toMatch(/Recursive/);
    expect(q("WITH c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM (c)) SELECT count(*) FROM c").error).toMatch(/Recursive/);
    expect(q("WITH c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM notes JOIN c) SELECT count(*) FROM c").error).toMatch(/Recursive/);
    expect(q("WITH c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM notes WHERE x IN c) SELECT count(*) FROM c").error).toMatch(/Recursive/);
  });

  it("allows a CTE whose name is also a column alias or a string in it", () => {
    expect(q("WITH counts AS (SELECT count(*) AS counts FROM task_cards) SELECT * FROM counts").rows).toEqual([[3]]);
    expect(q("WITH n1 AS (SELECT title FROM notes WHERE id = 'n1') SELECT * FROM n1").rows).toEqual([["Plan"]]);
    // A selected column named like the CTE, or a string after a comma in the select list.
    expect(q("WITH id AS (SELECT id FROM notes WHERE id = 'n1') SELECT * FROM id").rows).toEqual([["n1"]]);
    expect(q("WITH c AS (SELECT 1, 'c') SELECT * FROM c").rows).toEqual([[1, "c"]]);
    expect(q("WITH c AS (SELECT 1 WHERE 'c' IN ('c')) SELECT * FROM c").rows).toEqual([[1]]);
    expect(q("WITH c AS (SELECT 1 WHERE 'c' IN ('x', 'c')) SELECT * FROM c").rows).toEqual([[1]]);
    expect(q("WITH c AS (SELECT count(*), max(title) AS c FROM notes, projects WHERE notes.project_id = projects.id) SELECT * FROM c").rows).toEqual([[2, "Plan"]]);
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

describe("query_db near (semantic)", () => {
  const hits = [
    { id: "n1", score: 0.9, section: "Plan" },
    { id: "n-secret", score: 0.85, section: "Diagnosis" },
    { id: "n2", score: 0.4, section: "" },
  ];
  const search = async () => hits;
  const near = (sql: string, extra: Record<string, unknown> = {}) =>
    query_db(db, { sql, near: { text: "planning", ...extra } }, search) as Promise<R>;

  it("joins the hits to the curated tables, best first", async () => {
    const res = await near("SELECT n.title, round(h.score, 2) AS score FROM near_notes h JOIN notes n ON n.id = h.id ORDER BY h.score DESC");
    expect(res.rows).toEqual([["Plan", 0.9], ["Notes", 0.4]]);
  });

  it("drops hits for deleted notes, whose embeddings can outlive them", async () => {
    const res = await query_db(db, { sql: "SELECT id, section FROM near_notes", near: { text: "x" } }, async () => [{ id: "n-gone", score: 0.9, section: "Deleted" }, { id: "n2", score: 0.5, section: "" }]) as R;
    expect(res.rows).toEqual([["n2", ""]]);
  });

  it("drops hidden notes from the hits before the query sees them", async () => {
    const res = await near("SELECT id FROM near_notes ORDER BY score DESC");
    expect(JSON.stringify(res)).not.toContain("n-secret");
    expect(res.rows).toEqual([["n1"], ["n2"]]);
  });

  it("combines meaning with ordinary filters and counts", async () => {
    const res = await near("SELECT p.name, count(*) AS n FROM near_notes h JOIN notes n ON n.id = h.id JOIN projects p ON p.id = n.project_id GROUP BY p.name ORDER BY p.name");
    expect(res.rows).toEqual([["Alpha", 1], ["Beta", 1]]);
  });

  it("serves near_tasks for task ids", async () => {
    const tasks = async () => [{ id: "k1", score: 0.7, section: "" }];
    const res = (await query_db(db, { sql: "SELECT t.title FROM near_tasks h JOIN task_cards t ON t.id = h.id", near: { text: "bug", kind: "tasks" } }, tasks)) as R;
    expect(res.rows).toEqual([["Fix bug"]]);
  });

  it("returns no rows, not an error, when nothing is close", async () => {
    const res = (await query_db(db, { sql: "SELECT * FROM near_notes", near: { text: "x" } }, async () => [])) as R;
    expect(res.error).toBeUndefined();
    expect(res.rowCount).toBe(0);
  });

  it("passes kind and a capped k to the search", async () => {
    let seen: unknown[] = [];
    await query_db(db, { sql: "SELECT 1 FROM near_tasks", near: { text: " bug ", kind: "tasks", k: 9999 } }, async (_d, kind, text, k) => { seen = [kind, text, k]; return []; });
    expect(seen).toEqual(["tasks", "bug", 100]);
  });

  it("reports a search failure and a missing text", async () => {
    expect(((await query_db(db, { sql: "SELECT 1", near: { text: "x" } }, async () => ({ error: "Embeddings are not enabled." }))) as R).error).toMatch(/not enabled/);
    expect(((await query_db(db, { sql: "SELECT 1", near: { text: "x" } }, async () => { throw new Error("boom"); })) as R).error).toMatch(/boom/);
    expect(((await query_db(db, { sql: "SELECT 1", near: { text: "  " } }, search)) as R).error).toMatch(/near\.text/);
  });

  it("keeps every other rule: still read-only, and near_notes is absent without near", async () => {
    expect(((await near("DELETE FROM notes")) as R).error).toBeTruthy();
    expect(q("SELECT * FROM near_notes").error).toBeTruthy();
  });
});
