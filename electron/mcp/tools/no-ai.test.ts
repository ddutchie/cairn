/**
 * "Never send to AI": a note tagged #no-ai is invisible to every read tool
 * (chat, the coding agent, automations and the MCP server all go through
 * executeTool), and tools that would write to it refuse.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import BetterSqlite3 from "better-sqlite3";
import type Database from "better-sqlite3";
import { applySchema } from "../../db/schema";
import { createWorkspace, createProject, createColumn, createNote, createCard } from "../../db/queries";
import { createTag } from "../../db/tags-queries";
import { executeTool } from "./index";
import { TOOL_SCHEMAS } from "../../lib/tool-schemas";
import { isCairnReadTool } from "../../../shared/agent/tool-names";
import { agentHiddenNoteIds } from "../../db/people-queries";

type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const SECRET = "QWPX-no-ai-secret";
let db: Database.Database;
let wp: string;
const run = async (name: string, args: Record<string, unknown>) => (await executeTool(db, wp, name, args)) as R;

beforeEach(() => {
  wp = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-no-ai-"));
  db = new BetterSqlite3(":memory:");
  applySchema(db);
  createWorkspace(db, { id: "ws", name: "WS" });
  createProject(db, { id: "p", workspaceId: "ws", name: "Proj" });
  createColumn(db, { id: "c-back", projectId: "p", workspaceId: "ws", name: "Backlog", type: "backlog", order: 0 });
  createCard(db, { id: "k1", columnId: "c-back", projectId: "p", workspaceId: "ws", title: "Ship it" });
  createTag(db, { id: "t-noai", workspaceId: "ws", name: "No-AI", color: "#888" });
  createNote(db, { id: "n-secret", projectId: "p", workspaceId: "ws", title: "Medical letters", content: `Diagnosis ${SECRET}`, tagIds: ["t-noai"], isPinned: true });
  createNote(db, { id: "n3", projectId: "p", workspaceId: "ws", title: "Index", content: "See [[Medical letters]]" });
});

afterEach(() => {
  db.close();
  fs.rmSync(wp, { recursive: true, force: true });
});

describe("notes tagged #no-ai", () => {
  const READ_CALLS: Record<string, Array<Record<string, unknown>>> = {
    get_context: [{}, { projectId: "p" }],
    get_item: [{ id: "n-secret" }, { id: "n3" }],
    search_notes: [{ query: "" }, { query: SECRET }, { query: "Medical" }, { query: "letters", projectId: "p" }],
    search_tasks: [{ query: "" }],
    get_graph: [{}, { nodeId: "n3", depth: 2 }, { nodeId: "n-secret" }],
    get_idea_flow: [{ projectId: "p" }],
    get_user_writing_style: [{}],
    get_today: [{}],
    codebase_query: [{ action: "search", query: "x" }],
    codebase_map: [{ action: "overview", folder: "/not-indexed" }, { action: "findings", folder: "/not-indexed" }],
    people: [{ action: "query" }, { action: "relationships" }],
    get_db_schema: [{}, { table: "notes" }],
    query_db: [
      { sql: "SELECT * FROM notes" }, { sql: "SELECT group_concat(content, ' ') AS c FROM notes" },
      { sql: "SELECT id, title FROM notes" }, { sql: "SELECT * FROM task_cards" }, { sql: "SELECT * FROM people" },
      { sql: "SELECT * FROM note_mentions" }, { sql: "SELECT * FROM person_edges" },
    ],
    calculate: [{ expression: "1+1" }],
  };

  it("are hidden whatever the tag's case", () => {
    expect([...agentHiddenNoteIds(db)]).toEqual(["n-secret"]);
  });

  it("lists a call for every read tool", () => {
    const reads = Object.keys(TOOL_SCHEMAS).filter((n) => isCairnReadTool(n) || n === "people");
    expect(Object.keys(READ_CALLS).sort()).toEqual(reads.sort());
  });

  it("no read tool returns the note, its id or its text", async () => {
    for (const [name, calls] of Object.entries(READ_CALLS)) {
      for (const args of calls) {
        const out = JSON.stringify(await run(name, args));
        expect(out, `${name} ${JSON.stringify(args)}`).not.toContain(SECRET);
        expect(out, `${name} ${JSON.stringify(args)}`).not.toContain('"n-secret"');
      }
    }
  });

  it("a write that names the note is refused and changes nothing", async () => {
    const r = await run("update_notes", { noteIds: ["n-secret"], content: "replaced" });
    expect(JSON.stringify(r)).not.toContain(SECRET);
    const row = db.prepare("SELECT content FROM notes WHERE id = 'n-secret'").get() as { content: string };
    expect(row.content).toContain(SECRET);
  });

  it("untagging the note makes it visible again", async () => {
    db.prepare("UPDATE notes SET tag_ids = '[]' WHERE id = 'n-secret'").run();
    expect(agentHiddenNoteIds(db).size).toBe(0);
    const out = JSON.stringify(await run("search_notes", { query: SECRET }));
    expect(out).toContain("n-secret");
  });
});
