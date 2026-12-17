/**
 * Token comparison: the SQL route (get_db_schema + query_db) against the tools
 * the agent uses today, on the same questions. Not part of the normal test run:
 *
 *   npm run compare:sql-tools
 *
 * Options (environment variables):
 *   CAIRN_COMPARE_DB=/path/to/workspace/cairn.db  run against a copy of a real
 *       workspace database instead of the built-in sample (the file is copied to
 *       a temp folder first, with its -wal and -shm files; the original is never
 *       opened).
 *   CAIRN_COMPARE_OUT=report.md  also write the report to this file.
 *   CAIRN_COMPARE_SQL="SELECT ..."  also run one query of your own and show its
 *       result and token cost.
 *
 * Tokens are counted with gpt-tokenizer (the counter the app already uses), on
 * the JSON the chat agent sends back to the model for each call: the call's
 * arguments plus its result. Every call goes through the real MCP executor, so
 * #no-ai notes are hidden exactly as they are for the agent.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import BetterSqlite3 from "better-sqlite3";
import type Database from "better-sqlite3";
import { encode } from "gpt-tokenizer";
import { applySchema } from "../db/schema";
import { createWorkspace, createProject, createColumn, createNote, createCard, createTag } from "../db/queries";
import { executeTool } from "./tools/index";
import { TOOL_SCHEMAS, toolParametersJsonSchema, toolCategory } from "../lib/tool-schemas";

type R = Record<string, unknown>;
type Call = { tool: string; args: R; result: unknown; tokens: number };

const ENABLED = !!process.env.CAIRN_COMPARE;
const NEW_TOOLS = ["get_db_schema", "query_db", "calculate"];

const tokens = (v: unknown) => encode(typeof v === "string" ? v : JSON.stringify(v)).length;

let db: Database.Database;
let wp: string;
let source = "built-in sample";

async function call(tool: string, args: R): Promise<Call> {
  const result = await executeTool(db, wp, tool, args);
  return { tool, args, result, tokens: tokens(args) + tokens(result) };
}

// ── Sample workspace ───────────────────────────────────────────────────────────

const WORDS = (
  "api auth token cache release roadmap design review customer onboarding sync dropbox bucket mobile desktop " +
  "voice editor search graph meeting budget hiring launch metric bug crash login invoice pricing feedback " +
  "migration schema index latency plan draft decision owner deadline risk follow-up summary notes idea"
).split(" ");

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
}

function paragraph(r: () => number, words: number) {
  const out: string[] = [];
  for (let i = 0; i < words; i++) out.push(WORDS[Math.floor(r() * WORDS.length)]);
  return out.join(" ") + ".";
}

function seedSample() {
  const r = rng(42);
  db = new BetterSqlite3(":memory:");
  applySchema(db);
  createWorkspace(db, { id: "ws", name: "Sample" });
  const tags = ["bug", "design", "customer", "infra", "research", "urgent"];
  tags.forEach((t, i) => createTag(db, { id: `t-${t}`, workspaceId: "ws", name: t, color: ["#ef4444", "#3b82f6", "#22c55e", "#a855f7", "#f59e0b", "#ec4899"][i] }));
  const projects = ["Mobile app", "Sync", "Website", "Hiring"];
  const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString();
  let n = 0;
  let k = 0;
  projects.forEach((name, pi) => {
    const p = `p${pi}`;
    createProject(db, { id: p, workspaceId: "ws", name });
    const cols = (["backlog", "todo", "in_progress", "done"] as const).map((type, order) => {
      createColumn(db, { id: `${p}-${type}`, projectId: p, workspaceId: "ws", name: type, type, order });
      return `${p}-${type}`;
    });
    const folders = ["", "Specs", "Meetings", "Research"];
    for (let i = 0; i < 15; i++, n++) {
      const tagIds = [`t-${tags[Math.floor(r() * tags.length)]}`];
      const body = Array.from({ length: 2 + Math.floor(r() * 5) }, () => paragraph(r, 40 + Math.floor(r() * 80))).join("\n\n");
      createNote(db, { id: `n${n}`, projectId: p, workspaceId: "ws", title: `${name} ${WORDS[n % WORDS.length]} notes ${i}`, content: `# ${name}\n\n${body}`, folder: folders[i % folders.length], tagIds });
      db.prepare("UPDATE notes SET updated_at = ?, created_at = ? WHERE id = ?").run(day(-Math.floor(r() * 30)), day(-40), `n${n}`);
    }
    for (let i = 0; i < 30; i++, k++) {
      const col = cols[Math.floor(r() * cols.length)];
      const due = r() < 0.5 ? day(Math.floor(r() * 20) - 10).slice(0, 10) : undefined;
      createCard(db, {
        id: `k${k}`, columnId: col, projectId: p, workspaceId: "ws", title: `${WORDS[k % WORDS.length]} ${WORDS[(k * 7) % WORDS.length]} task ${k}`,
        description: paragraph(r, 20 + Math.floor(r() * 40)), priority: ["low", "medium", "high"][Math.floor(r() * 3)], dueDate: due,
        tagIds: r() < 0.6 ? [`t-${tags[Math.floor(r() * tags.length)]}`] : [], assignee: r() < 0.5 ? ["Ana", "Ben", "Chloe"][Math.floor(r() * 3)] : undefined,
      });
      if (col.endsWith("done")) db.prepare("UPDATE task_cards SET completed_at = ? WHERE id = ?").run(day(-Math.floor(r() * 14)), `k${k}`);
    }
  });
}

function openCopy(file: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-compare-db-"));
  for (const suffix of ["", "-wal", "-shm"]) {
    if (fs.existsSync(file + suffix)) fs.copyFileSync(file + suffix, path.join(dir, "cairn.db" + suffix));
  }
  db = new BetterSqlite3(path.join(dir, "cairn.db"));
  source = `copy of ${file}`;
  return dir;
}

// ── Scenarios ──────────────────────────────────────────────────────────────────

type Route = () => Promise<Call[]>;
type Scenario = { question: string; current: Route; sql: Route; note?: string };

function busiestProject(): string {
  const row = db.prepare(
    "SELECT project_id AS id FROM notes WHERE deleted_at IS NULL AND archived_at IS NULL GROUP BY project_id ORDER BY count(*) DESC LIMIT 1",
  ).get() as { id: string } | undefined;
  return row?.id ?? "";
}

function projectIds(): string[] {
  return (db.prepare("SELECT id FROM projects WHERE archived_at IS NULL AND deleted_at IS NULL").all() as Array<{ id: string }>).map((p) => p.id);
}

function commonWord(): string {
  const row = db.prepare("SELECT title FROM notes WHERE deleted_at IS NULL AND length(title) > 3 ORDER BY updated_at DESC LIMIT 1").get() as { title: string } | undefined;
  return (row?.title ?? "plan").split(/\s+/).find((w) => w.length > 3) ?? "plan";
}

function scenarios(): Scenario[] {
  const pid = busiestProject();
  const ids = projectIds();
  const word = commonWord().replace(/'/g, "''");
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();
  const FROM_OPEN = "FROM task_cards t JOIN board_columns c ON c.id = t.column_id JOIN projects p ON p.id = t.project_id WHERE c.type <> 'done' AND t.archived_at IS NULL";
  return [
    {
      question: "How many open tasks does each project have?",
      current: async () => [await call("get_context", {}), ...(await Promise.all(ids.map((id) => call("get_context", { projectId: id }))))],
      sql: async () => [await call("query_db", { sql: `SELECT p.name, count(*) AS open ${FROM_OPEN} GROUP BY p.name ORDER BY open DESC` })],
    },
    {
      question: "Which tasks are overdue?",
      current: async () => [await call("search_tasks", { query: "", filter: "overdue", limit: 500 })],
      sql: async () => [await call("query_db", { sql: `SELECT t.title, t.due_date, p.name AS project ${FROM_OPEN} AND t.due_date < date('now') ORDER BY t.due_date`, limit: 500 })],
      note: "same rows; the SQL result carries only the columns asked for",
    },
    {
      question: "Which notes changed in the last 7 days?",
      current: async () => [await call("search_notes", { query: "", updatedAfter: weekAgo, limit: 500 })],
      sql: async () => [await call("query_db", { sql: `SELECT title, folder, updated_at FROM notes WHERE archived_at IS NULL AND datetime(updated_at) >= datetime('${weekAgo}') ORDER BY updated_at DESC`, limit: 500 })],
    },
    {
      question: "What got done in the last 7 days?",
      current: async () => [await call("search_tasks", { query: "", columnType: "done", limit: 500 })],
      sql: async () => [await call("query_db", { sql: `SELECT title, completed_at FROM task_cards WHERE archived_at IS NULL AND datetime(completed_at) >= datetime('${weekAgo}') ORDER BY completed_at DESC`, limit: 500 })],
      note: "search_tasks has no completed-date filter, so the model reads every done task and filters itself",
    },
    {
      question: "Which tags are used most?",
      current: async () => {
        const ctx = await call("get_context", {});
        const tags = ((ctx.result as R).tags as Array<{ name: string }> | undefined) ?? [];
        const calls = [ctx];
        for (const t of tags) calls.push(await call("search_notes", { query: "", tag: t.name, limit: 500 }), await call("search_tasks", { query: "", tag: t.name, limit: 500 }));
        return calls;
      },
      sql: async () => [await call("query_db", {
        sql: "SELECT g.name, count(*) AS uses FROM (SELECT tag_ids FROM notes WHERE archived_at IS NULL UNION ALL SELECT tag_ids FROM task_cards WHERE archived_at IS NULL) x, json_each(x.tag_ids) j JOIN tags g ON g.id = j.value GROUP BY g.name ORDER BY uses DESC",
      })],
      note: "today's tools have no count, so this walks every tag",
    },
    {
      question: "How many notes are in each folder of the busiest project?",
      current: async () => [await call("get_context", { projectId: pid }), await call("search_notes", { query: "", projectId: pid, limit: 500 })],
      sql: async () => [await call("query_db", { sql: `SELECT folder, count(*) AS notes FROM notes WHERE project_id = '${pid.replace(/'/g, "''")}' AND type = 'note' AND archived_at IS NULL GROUP BY folder ORDER BY notes DESC` })],
    },
    {
      question: `Find notes about "${word}"`,
      current: async () => [await call("search_notes", { query: word })],
      sql: async () => [await call("query_db", { sql: `SELECT id, title, substr(content, max(1, instr(lower(content), lower('${word}')) - 80), 240) AS passage FROM notes WHERE title LIKE '%${word}%' OR content LIKE '%${word}%' LIMIT 10` })],
      note: "search_notes ranks hits, adds cite links and has semantic mode; SQL only does LIKE",
    },
  ];
}

// ── Report ─────────────────────────────────────────────────────────────────────

function toolSchemaTokens(name: string): number {
  const t = (TOOL_SCHEMAS as Record<string, { description: string; schema: Parameters<typeof toolParametersJsonSchema>[0] }>)[name];
  return tokens(name) + tokens(t.description) + tokens(toolParametersJsonSchema(t.schema));
}

function errorOf(calls: Call[]): string | undefined {
  for (const c of calls) {
    const e = (c.result as R | null)?.error;
    if (typeof e === "string") return `${c.tool}: ${e}`;
  }
  return undefined;
}

describe.skipIf(!ENABLED)("SQL tools token comparison", () => {
  let tmp: string | undefined;

  beforeAll(() => {
    const file = process.env.CAIRN_COMPARE_DB;
    if (file) tmp = openCopy(file);
    else seedSample();
    wp = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-compare-wp-"));
  });

  afterAll(() => {
    db?.close();
    for (const d of [wp, tmp]) if (d) fs.rmSync(d, { recursive: true, force: true });
  });

  it("prints the comparison", async () => {
    const lines: string[] = [];
    const out = (s = "") => lines.push(s);
    const schema = await call("get_db_schema", {});

    out(`# SQL tools token comparison`);
    out();
    out(`Data: ${source}. get_db_schema costs ${schema.tokens} tokens once per chat; it's shown separately below.`);
    out();
    out(`| Question | Today: calls | Today: tokens | SQL: tokens | SQL + schema | Saved (later questions) |`);
    out(`|---|---|---|---|---|---|`);

    const replaced = new Map<string, number>();
    let totalCurrent = 0;
    let totalSql = 0;
    const notes: string[] = [];
    for (const s of scenarios()) {
      const cur = await s.current();
      const sql = await s.sql();
      const c = cur.reduce((a, x) => a + x.tokens, 0);
      const q = sql.reduce((a, x) => a + x.tokens, 0);
      const err = errorOf(sql) ?? errorOf(cur);
      totalCurrent += c;
      totalSql += q;
      const pct = c ? Math.round((1 - q / c) * 100) : 0;
      out(`| ${s.question} | ${cur.length} (${[...new Set(cur.map((x) => x.tool))].join(", ")}) | ${c} | ${q} | ${q + schema.tokens} | ${c - q} (${pct}%) |`);
      if (err) notes.push(`- ${s.question}: error, ${err}`);
      if (s.note) notes.push(`- ${s.question}: ${s.note}`);
      if (q < c && !err) for (const t of new Set(cur.map((x) => x.tool))) replaced.set(t, (replaced.get(t) ?? 0) + 1);
    }
    out(`| **All questions** | | **${totalCurrent}** | **${totalSql}** | **${totalSql + schema.tokens}** | **${totalCurrent - totalSql}** |`);
    out();
    if (notes.length) {
      out(`Notes:`);
      notes.forEach((l) => out(l));
      out();
    }

    // Tool definitions: these are sent with every request, so they cost tokens
    // on every turn whether the model calls them or not.
    const all = Object.keys(TOOL_SCHEMAS);
    const defTotal = all.reduce((a, n) => a + toolSchemaTokens(n), 0);
    const added = NEW_TOOLS.reduce((a, n) => a + toolSchemaTokens(n), 0);
    out(`## Tool definitions (sent with every request)`);
    out();
    out(`All ${all.length} tools: ${defTotal} tokens. The three new tools add ${added} (${NEW_TOOLS.map((n) => `${n} ${toolSchemaTokens(n)}`).join(", ")}).`);
    out();
    out(`## Tools the SQL route stood in for here`);
    out();
    out(`Read tools that query_db answered more cheaply in at least one question above, with what their definition costs per request. This is a list to look at, not a verdict: check the Notes and what else each tool does before removing one.`);
    out();
    out(`| Tool | Questions | Definition tokens | Also does |`);
    out(`|---|---|---|---|`);
    const ALSO: Record<string, string> = {
      get_context: "IDs, conventions, pinned notes, templates: the agent's first call",
      search_notes: "ranked keyword and semantic search, passages with cite links, templates",
      search_tasks: "semantic search, ready/due filters that know about blockers",
      get_item: "full note or card by id, untruncated",
    };
    for (const [tool, count] of [...replaced.entries()].sort((a, b) => b[1] - a[1])) {
      out(`| ${tool} | ${count} | ${toolSchemaTokens(tool)} | ${ALSO[tool] ?? ""} |`);
    }
    out();
    out(`Other read tools (for reference): ${all.filter((n) => toolCategory(n) === "read" && !replaced.has(n) && !NEW_TOOLS.includes(n)).map((n) => `${n} ${toolSchemaTokens(n)}`).join(", ")}.`);

    const own = process.env.CAIRN_COMPARE_SQL;
    if (own) {
      const c = await call("query_db", { sql: own });
      out();
      out(`## Your query`);
      out();
      out("```sql");
      out(own);
      out("```");
      out();
      out(`${c.tokens} tokens. Result:`);
      out();
      out("```json");
      out(JSON.stringify(c.result, null, 2).slice(0, 4000));
      out("```");
    }

    const report = lines.join("\n");
    console.log("\n" + report + "\n");
    if (process.env.CAIRN_COMPARE_OUT) fs.writeFileSync(process.env.CAIRN_COMPARE_OUT, report + "\n");
    expect(totalCurrent).toBeGreaterThan(0);
  });
});
