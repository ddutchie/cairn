import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { isOverflow } from "../agent/context";
import { buildToolset } from "../agent/tools/index";
import { cairnTools } from "../agent/tools/cairn";
import { createNote } from "../db/queries";
import { runQuery, SQL_TABLES } from "../mcp/tools/sql";
import { makeDb, seedProject, seedWorkspace } from "../test-support/db";
import { seedLeo } from "../persona-evals/personas";
import { COMPACT_CHAT_MAX_CONTEXT, usesCompactChatTools } from "../../shared/models/model-catalog";
import { buildCompactSystemPrompt, COMPACT_SQL_TABLES, CHAT_QUERY_DB_DESCRIPTION, compactToolSchemas } from "./compact-tools";
import { currentDateFact, openProjectFact } from "./session-facts";
import { cairnToolExclusions, TOOL_SCHEMAS, toolParametersJsonSchema } from "./tool-schemas";

const unused = (): never => { throw new Error("never called"); };
const toolset = (compact: boolean) => buildToolset({
  surface: "chat", compact,
  cairn: { getDb: unused, req: { message: "", threadId: "t" }, workspacePath: "", llmConfig: {} as never, exclude: cairnToolExclusions({ chat: true, interactive: true }) },
  sessions: { root: "", currentSession: "t", workspaceSessionIds: () => new Set() } as never,
});
const wire = (tools: Array<{ name: string; description: string; parameters: unknown }>) => JSON.stringify(tools.map(({ name, description, parameters }) => ({ name, description, parameters })));

describe("compact chat toolset", () => {
  it("is used only for a known, small context window", () => {
    for (const small of [8_192, 32_768, COMPACT_CHAT_MAX_CONTEXT]) expect(usesCompactChatTools(small)).toBe(true);
    for (const other of [COMPACT_CHAT_MAX_CONTEXT + 1, 128_000, 0, undefined, null]) expect(usesCompactChatTools(other)).toBe(false);
  });

  it("offers a short fixed list, with cards proposed when someone is watching", async () => {
    expect((await toolset(true)).map((t) => t.name)).toEqual(["query_db", "search_notes", "get_item", "ensure_note", "edit_note", "update_tasks", "delete", "propose_tasks"]);
  });

  it("stays under 40% of the full chat toolset", async () => {
    expect(wire(await toolset(true)).length).toBeLessThan(wire(await toolset(false)).length * 0.4);
  });

  it("only narrows existing tools, keeping every required argument", () => {
    for (const [name, { schema }] of compactToolSchemas()) {
      const full = toolParametersJsonSchema(TOOL_SCHEMAS[name].schema) as { properties: Record<string, unknown>; required?: string[] };
      const compact = toolParametersJsonSchema(schema) as typeof full;
      for (const [arg, spec] of Object.entries(compact.properties)) expect(spec, `${name}.${arg}`).toEqual(full.properties[arg]);
      expect(compact.required ?? [], name).toEqual(full.required ?? []);
    }
  });

  it("names only tables and columns query_db can read", () => {
    for (const [table, columns] of Object.entries(COMPACT_SQL_TABLES)) {
      const readable = SQL_TABLES.find((t) => t.name === table)!.columns.map((c) => (typeof c === "string" ? c : c.name));
      expect(readable, table).toEqual(expect.arrayContaining([...columns]));
    }
  });

  it("describes a blocked-task filter that runs and is right", () => {
    const description = compactToolSchemas().find(([name]) => name === "query_db")![1].description;
    const filter = /unfinished: (EXISTS \(.*\))\.\n/.exec(description)![1];
    const db = makeDb();
    try {
      seedLeo(db);
      const out = runQuery(db, { sql: `SELECT t.id FROM task_cards t JOIN board_columns c ON c.id = t.column_id WHERE c.type <> 'done' AND t.archived_at IS NULL AND ${filter}` }) as { rows: string[][] };
      expect(out.rows.flat()).toEqual(["l-brightline"]);
    } finally { db.close(); }
  });

  it("has a prompt that mentions no tool it doesn't offer", async () => {
    const offered = new Set((await toolset(true)).map((t) => t.name));
    const prompt = buildCompactSystemPrompt();
    for (const name of Object.keys(TOOL_SCHEMAS)) if (!offered.has(name) && name.includes("_")) expect(prompt, name).not.toContain(name);
  });

  it("tells the model which project is open", () => {
    expect(openProjectFact({ workspaceId: "w", project: { id: "p", name: "Site" } })?.value).toBe("Site (projectId p, workspaceId w)");
    expect(openProjectFact({ workspaceId: "w" })?.value).toBe("none (workspaceId w)");
    expect(openProjectFact({})).toBeUndefined();
    expect(currentDateFact(new Date(2026, 11, 10)).value).toBe("Thursday, December 10, 2026 (2026-12-10)");
  });
});

describe("tool schemas for strict servers", () => {
  /** Apple's `fm serve` answers 400 for the whole request when one tool uses any of these. */
  const unsupported = (node: unknown, path = ""): string[] => {
    if (!node || typeof node !== "object") return [];
    if (Array.isArray(node)) return node.flatMap((n, i) => unsupported(n, `${path}[${i}]`));
    const o = node as Record<string, unknown>;
    return [
      ...(["anyOf", "oneOf", "allOf", "$ref"].filter((k) => k in o).map((k) => `${path}.${k}`)),
      ...(Array.isArray(o.type) ? [`${path}.type[]`] : []),
      ...("enum" in o && !o.type ? [`${path}.enum`] : []),
      ...(o.additionalProperties && typeof o.additionalProperties === "object" ? [`${path}.additionalProperties`] : []),
      ...Object.entries(o).flatMap(([k, v]) => unsupported(v, `${path}.${k}`)),
    ];
  };
  it("chat tools use only plain keywords", async () => {
    for (const t of [...await toolset(false), ...await toolset(true)]) expect(unsupported(JSON.parse(JSON.stringify(t.parameters))), t.name).toEqual([]);
  });
});

describe("context overflow", () => {
  const failed = (errorMessage: string) => ({ role: "assistant", content: [], stopReason: "error", errorMessage, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }) as unknown as AssistantMessage;
  it("recognises Apple's wording, and still not an ordinary server error", () => {
    expect(isOverflow(failed("500: The session's transcript exceeded the model's context size."), 8_192)).toBe(true);
    expect(isOverflow(failed("500: internal error"), 8_192)).toBe(false);
  });
});

describe("query_db in the full chat set", () => {
  it("lists the main tables and points to get_db_schema only for the rest", () => {
    expect(CHAT_QUERY_DB_DESCRIPTION).toContain("task_cards(id, title");
    expect(CHAT_QUERY_DB_DESCRIPTION).not.toContain("(see get_db_schema)");
    expect(CHAT_QUERY_DB_DESCRIPTION).toContain("call get_db_schema only for others");
  });
});

describe("replacing a note's text", () => {
  it("refuses while the note is too long to have been read whole, and offers a way that works", async () => {
    const db = makeDb();
    seedWorkspace(db); seedProject(db);
    const projectId = "proj1";
    createNote(db, { id: "long", projectId, workspaceId: "ws1", title: "Long", content: "a".repeat(20_000) });
    createNote(db, { id: "short", projectId, workspaceId: "ws1", title: "Short", content: "a".repeat(5_000) });
    const workspacePath = mkdtempSync(path.join(os.tmpdir(), "compact-notes-"));
    const tool = cairnTools({ getDb: () => db, req: { message: "", threadId: "t" }, workspacePath, llmConfig: {} as never }, { compact: true }).find((t) => t.name === "ensure_note")!;
    const write = (title: string, extra = {}) => tool.execute({ projectId, title, content: "z".repeat(9_000), ...extra } as never, { sessionId: "s", callId: "c", workspaceRoot: "/", maxResultChars: 15_000 });

    const refused = await write("Long");
    expect(refused.isError).toBe(true);
    expect(refused.content).toContain("overwrite:true");
    // What the message asks for is something a small model's tools list.
    expect((tool.parameters as { properties: object }).properties).toHaveProperty("overwrite");
    expect((await write("Long", { overwrite: true })).isError).toBeFalsy();
    expect((await write("Short")).isError).toBeFalsy();
    expect((await write("New")).isError).toBeFalsy();
  });
});
