/**
 * Live check: can a model use get_db_schema / query_db / calculate to answer
 * real questions? Opt-in (CAIRN_LIVE_TESTS=1), skips if the endpoint is down.
 *
 *   TEST_LLM_BASE_URL=http://127.0.0.1:8000/v1 TEST_LLM_API_KEY=... TEST_LLM_MODEL=... \
 *   CAIRN_SQL_LIVE_DB=/path/to/cairn.db \
 *     npm run test:live -- electron/mcp/sql-tools.live.test.ts --project node
 *
 * CAIRN_SQL_LIVE_DB is copied to a temp folder first (the original is never
 * opened); without it a small in-memory workspace is used. Each question has a
 * ground-truth SQL query; the model's final answer must contain its number(s).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import BetterSqlite3 from "better-sqlite3";
import type Database from "better-sqlite3";
import { encode } from "gpt-tokenizer";
import { applySchema } from "../db/schema";
import { createWorkspace, createProject, createColumn, createCard, updateCard, createNote, createTag, getReadyCards } from "../db/queries";
import { agentHiddenNoteIds } from "../../shared/people/queries";
import { buildApiUrl } from "../lib/llm";
import { executeTool } from "./tools/index";
import { TOOL_SCHEMAS, toolParametersJsonSchema } from "../lib/tool-schemas";
import { BASE_URL, MODEL, API_KEY, LIVE_TESTS_ENABLED, endpointUp } from "../lib/bench-endpoint";

type Arm = "current" | "sql" | "sql+near" | "all";
const SQL = ["get_db_schema", "query_db", "calculate"];
const CURRENT = ["get_context", "search_notes", "search_tasks", "get_item", "get_today"];
const ARM_TOOLS: Record<Arm, string[]> = { current: CURRENT, sql: SQL, "sql+near": SQL, all: [...CURRENT, ...SQL] };
const ARMS = (process.env.CAIRN_SQL_LIVE_ARMS?.split(",") as Arm[] | undefined) ?? ["current", "sql", "sql+near", "all"];
/** Arms where query_db has no `near` option (neither in its definition nor when called). */
const NO_NEAR: Arm[] = ["sql"];
const SET = process.env.CAIRN_SQL_LIVE_SET ?? "new";
/** Runs per question and route. Repeats only differ above temperature 0, so set CAIRN_SQL_LIVE_TEMP (e.g. 0.5) with them. */
const REPEAT = Math.max(1, Number(process.env.CAIRN_SQL_LIVE_REPEAT) || 1);
const TEMPERATURE = Number(process.env.CAIRN_SQL_LIVE_TEMP ?? 0);
const MAX_STEPS = 20;
const tok = (v: unknown) => encode(typeof v === "string" ? v : JSON.stringify(v)).length;

let db: Database.Database;
let wp = "";
let tmp = "";
let up = false;

type Msg = { role: string; content?: string | null; tool_calls?: Array<{ id: string; function: { name: string; arguments: string } }>; tool_call_id?: string };

const defsFor = (arm: Arm) => ARM_TOOLS[arm].map((name) => {
  const t = (TOOL_SCHEMAS as Record<string, { description: string; schema: Parameters<typeof toolParametersJsonSchema>[0] }>)[name];
  const parameters = toolParametersJsonSchema(t.schema) as { properties?: Record<string, unknown> };
  if (name === "query_db" && NO_NEAR.includes(arm)) delete parameters.properties?.near;
  return { type: "function", function: { name, description: t.description, parameters } };
});

async function chat(messages: Msg[], toolDefs: unknown[]) {
  const res = await fetch(buildApiUrl(BASE_URL, "chat/completions"), {
    method: "POST",
    headers: { "content-type": "application/json", ...(API_KEY ? { authorization: `Bearer ${API_KEY}` } : {}) },
    body: JSON.stringify({ model: MODEL, messages, tools: toolDefs, temperature: TEMPERATURE, max_tokens: 1500 }),
    signal: AbortSignal.timeout(Number(process.env.PROMPT_TEST_TIMEOUT_MS) || 180_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  const json = (await res.json()) as { choices: Array<{ message: Msg }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  return { message: json.choices[0].message, usage: json.usage };
}

type Run = { answer: string; calls: Array<{ name: string; args: string; ok: boolean }>; steps: number; promptTokens: number; completionTokens: number; resultTokens: number };

async function ask(question: string, arm: Arm): Promise<Run> {
  const toolDefs = defsFor(arm);
  const messages: Msg[] = [
    { role: "system", content: "You answer questions about the user's Cairn workspace using the tools you are given. Reply with a short final answer that states the numbers." },
    { role: "user", content: question },
  ];
  const run: Run = { answer: "", calls: [], steps: 0, promptTokens: 0, completionTokens: 0, resultTokens: 0 };
  for (; run.steps < MAX_STEPS; run.steps++) {
    const { message, usage } = await chat(messages, toolDefs);
    run.promptTokens += usage?.prompt_tokens ?? 0;
    run.completionTokens += usage?.completion_tokens ?? 0;
    messages.push({ role: "assistant", content: message.content ?? null, tool_calls: message.tool_calls });
    if (!message.tool_calls?.length) { run.answer = message.content ?? ""; break; }
    for (const c of message.tool_calls) {
      let out: unknown;
      let ok = true;
      try {
        const args = JSON.parse(c.function.arguments || "{}") as Record<string, unknown>;
        if (c.function.name === "query_db" && NO_NEAR.includes(arm)) delete args.near;
        out = await executeTool(db, wp, c.function.name, args);
      } catch (e) {
        ok = false;
        out = { error: e instanceof Error ? e.message : String(e) };
      }
      if (out && typeof out === "object" && "error" in (out as object)) ok = false;
      const text = JSON.stringify(out);
      run.resultTokens += tok(text);
      run.calls.push({ name: c.function.name, args: c.function.arguments, ok });
      messages.push({ role: "tool", tool_call_id: c.id, content: text });
    }
  }
  return run;
}

const one = (sql: string) => Object.values((db.prepare(sql).get() ?? {}) as Record<string, string | number>)[0] ?? "none";
/** First row of a query, or "none" for each field when it has no rows. */
const top = (sql: string) => (db.prepare(sql).get() as { name: string; n: number } | undefined) ?? { name: "none", n: 0 };

/** Notes the agent can see: live, not archived, not hidden from AI (no-ai, private personas). */
const visible = (alias = "") => {
  const ids = [...agentHiddenNoteIds(db)].map((id) => `'${id.replace(/'/g, "''")}'`);
  const a = alias ? `${alias}.` : "";
  return `${a}deleted_at IS NULL AND ${a}archived_at IS NULL${ids.length ? ` AND ${a}id NOT IN (${ids.join(",")})` : ""}`;
};
const NOTES = () => `FROM notes WHERE ${visible()}`;
const OPEN = "FROM task_cards t JOIN board_columns c ON c.id = t.column_id WHERE c.type <> 'done' AND t.archived_at IS NULL";

const QUESTIONS: Array<{ q: string; expect: () => Array<string | number> }> = [
  { q: "How many notes are there in total?", expect: () => [one(`SELECT count(*) ${NOTES()}`)] },
  { q: "How many tasks are not done yet?", expect: () => [one(`SELECT count(*) ${OPEN}`)] },
  { q: "How many open tasks have high priority?", expect: () => [one(`SELECT count(*) ${OPEN} AND t.priority = 'high'`)] },
  { q: "Which project has the most notes, and how many does it have?", expect: () => {
    const r = top(`SELECT p.name AS name, count(*) AS n FROM notes n JOIN projects p ON p.id = n.project_id WHERE ${visible("n")} GROUP BY p.id ORDER BY n DESC LIMIT 1`);
    return [r.name, r.n];
  } },
  { q: "Counting only notes and tasks that are not archived or deleted, which tag is used most across both together, and how many times is it used?", expect: () => {
    const r = top(`SELECT g.name AS name, count(*) AS n FROM (SELECT tag_ids FROM notes WHERE ${visible()} UNION ALL SELECT tag_ids FROM task_cards WHERE archived_at IS NULL) x, json_each(x.tag_ids) j JOIN tags g ON g.id = j.value GROUP BY g.id ORDER BY n DESC LIMIT 1`);
    return [r.name, r.n];
  } },
  { q: "How many tasks, archived ones included, were completed in the last 30 days?", expect: () => [one("SELECT count(*) FROM task_cards WHERE datetime(completed_at) >= datetime('now', '-30 days')")] },
  { q: "What is the total number of notes divided by the number of projects that have at least one note, to one decimal place?", expect: () => {
    const n = one(`SELECT count(*) ${NOTES()}`) as number;
    const p = one(`SELECT count(DISTINCT project_id) ${NOTES()}`) as number;
    return [p ? (n / p).toFixed(1) : "none"];
  } },
];

/** What the SQL tools are weakest at: meaning, blocker rules, and knowing the workspace. */
const QUESTIONS_NEW: typeof QUESTIONS = [
  { q: "Which notes are about the answer text getting polluted with the model's reasoning?", expect: () => ["Thinking blocks leaking"] },
  { q: "Is there a note about letting the agent read confidential files such as environment variable files?", expect: () => ["secret files"] },
  { q: "Which note looked at what else the app could be called?", expect: () => ["Product naming research"] },
  { q: "How many open tasks list another task as a blocker?", expect: () => [one(`SELECT count(*) ${OPEN} AND t.blocked_by_ids IS NOT NULL AND t.blocked_by_ids <> '[]'`)] },
  { q: "What are the names of all active projects in the workspace?", expect: () => (db.prepare("SELECT name FROM projects WHERE archived_at IS NULL AND deleted_at IS NULL").all() as Array<{ name: string }>).map((r) => r.name) },
];
/** Where the existing tools carry rules or context SQL has to rebuild. */
const QUESTIONS_RULES: typeof QUESTIONS = [
  { q: "How many open tasks are ready to start, meaning none of their blockers is still unfinished?", expect: () => [getReadyCards(db).length] },
  { q: "What is the id of the project named Cairn?", expect: () => [one("SELECT id FROM projects WHERE name = 'Cairn' AND deleted_at IS NULL")] },
  { q: "What is the id of the done column on the Cairn project's board?", expect: () => [one("SELECT c.id FROM board_columns c JOIN projects p ON p.id = c.project_id WHERE p.name = 'Cairn' AND c.type = 'done' AND c.deleted_at IS NULL ORDER BY c.\"order\" LIMIT 1")] },
];
const QUESTION_SET = SET === "rules" ? QUESTIONS_RULES : SET === "agg" ? QUESTIONS : SET === "all" ? [...QUESTIONS, ...QUESTIONS_NEW, ...QUESTIONS_RULES] : QUESTIONS_NEW;

/** The in-memory database the live check uses when no CAIRN_SQL_LIVE_DB is given. */
function sampleDb(): Database.Database {
  const d = new BetterSqlite3(":memory:");
  applySchema(d);
  seedSample(d);
  return d;
}

/** A small workspace with something for every question set, including a no-ai note the agent must not count. */
function seedSample(d: Database.Database) {
  createWorkspace(d, { id: "ws", name: "Sample" });
  createProject(d, { id: "p1", workspaceId: "ws", name: "Cairn" });
  createProject(d, { id: "p2", workspaceId: "ws", name: "Website" });
  for (const p of ["p1", "p2"]) {
    createColumn(d, { id: `${p}-todo`, projectId: p, workspaceId: "ws", name: "To do", type: "todo", order: 0 });
    createColumn(d, { id: `${p}-done`, projectId: p, workspaceId: "ws", name: "Done", type: "done", order: 1 });
  }
  for (const [id, name, color] of [["t-bug", "bug", "#ef4444"], ["t-design", "design", "#3b82f6"], ["t-noai", "no-ai", "#64748b"]]) createTag(d, { id, workspaceId: "ws", name, color });
  const notes: Array<{ id: string; projectId: string; title: string; content: string; tagIds: string[] }> = [
    { id: "n1", projectId: "p1", title: "Thinking blocks leaking", content: "The model's reasoning shows up in the answer text.", tagIds: ["t-bug"] },
    { id: "n2", projectId: "p1", title: "Agent access to secret files", content: "Should the agent read .env and other confidential files?", tagIds: ["t-design"] },
    { id: "n3", projectId: "p1", title: "Product naming research", content: "Other names we could use for the app.", tagIds: ["t-design"] },
    { id: "n4", projectId: "p1", title: "Release checklist", content: "Steps before each release.", tagIds: ["t-bug"] },
    { id: "n5", projectId: "p2", title: "Landing page copy", content: "Headline ideas.", tagIds: ["t-design"] },
    { id: "n6", projectId: "p1", title: "Salary notes", content: "Private.", tagIds: ["t-noai", "t-bug"] },
  ];
  for (const n of notes) createNote(d, { ...n, workspaceId: "ws" });
  for (let i = 0; i < 7; i++) {
    const p = i < 5 ? "p1" : "p2";
    createCard(d, { id: `k${i}`, columnId: `${p}-todo`, projectId: p, workspaceId: "ws", title: `Task ${i}`, priority: i % 3 === 0 ? "high" : "medium", tagIds: i % 2 ? ["t-bug"] : [] });
  }
  updateCard(d, "k1", { blockedByIds: ["k0"] });
  updateCard(d, "k2", { blockedByIds: ["k7"] });
  createCard(d, { id: "k7", columnId: "p1-done", projectId: "p1", workspaceId: "ws", title: "Shipped task" });
  d.prepare("UPDATE task_cards SET completed_at = datetime('now', '-2 days') WHERE id = 'k7'").run();
}

/** True when `text` holds `want` as a whole value: 7 matches "7." or "7," but not "70" or "7.5". */
function holdsValue(text: string, want: string): boolean {
  const esc = want.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\w.])${esc}(?!\\w|[.,]\\d)`).test(text);
}

describe("SQL tools live check: scoring and sample data", () => {
  it("matches whole values only", () => {
    expect(holdsValue("there are 7 tasks.", "7")).toBe(true);
    expect(holdsValue("there are 7.", "7")).toBe(true);
    expect(holdsValue("about 7.5 tasks", "7")).toBe(false);
    expect(holdsValue("70 tasks", "7")).toBe(false);
    expect(holdsValue("a ratio of 2.5.", "2.5")).toBe(true);
  });

  it("gives every question set an answer on the built-in sample, without the no-ai note", () => {
    db = sampleDb();
    try {
      const all = [...QUESTIONS, ...QUESTIONS_NEW, ...QUESTIONS_RULES].map((x) => x.expect().map(String));
      for (const w of all) expect(w).not.toContain("none");
      expect(QUESTIONS[0].expect()).toEqual([5]);
      expect(QUESTIONS[4].expect()).toEqual(["bug", 5]);
    } finally {
      db.close();
    }
  });
});

describe.skipIf(!LIVE_TESTS_ENABLED)("SQL tools (live model)", () => {
  beforeAll(async () => {
    up = await endpointUp();
    const file = process.env.CAIRN_SQL_LIVE_DB;
    if (file) {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-sql-live-"));
      for (const s of ["", "-wal", "-shm"]) if (fs.existsSync(file + s)) fs.copyFileSync(file + s, path.join(tmp, "cairn.db" + s));
      db = new BetterSqlite3(path.join(tmp, "cairn.db"));
    } else {
      db = sampleDb();
    }
    wp = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-sql-live-wp-"));
  });

  afterAll(() => {
    db?.close();
    for (const d of [wp, tmp]) if (d) fs.rmSync(d, { recursive: true, force: true });
  });

  it("compares the existing tools with the SQL tools", async (ctx) => {
    if (!up) return ctx.skip();
    type Row = { arm: Arm; q: string; hit: boolean; run: Run; wanted: string[] };
    const rows: Row[] = [];
    for (const { q, expect: want } of QUESTION_SET) {
      const wanted = want().map(String);
      for (const arm of ARMS) for (let rep = 0; rep < REPEAT; rep++) {
        const run = await ask(q, arm);
        const text = run.answer.toLowerCase().replace(/(\d),(?=\d)/g, "$1");
        const hit = wanted.every((w) => holdsValue(text, w));
        rows.push({ arm, q, hit, run, wanted });
      }
    }
    const out: string[] = [`# SQL tools live A/B`, ``, `Model ${MODEL} @ ${BASE_URL}, temperature ${TEMPERATURE}, ${REPEAT} run(s) per question and route; data: ${process.env.CAIRN_SQL_LIVE_DB ? "copy of a real workspace" : "built-in sample"}.`, ``];
    out.push(`| Question | Wanted | ${ARMS.map((a) => `${a}: correct, no answer / avg calls / avg turns / avg tokens`).join(" | ")} |`, `|---|---|${ARMS.map(() => "---").join("|")}|`);
    for (const { q } of QUESTION_SET) {
      const cells = ARMS.map((arm) => {
        const r = rows.filter((x) => x.q === q && x.arm === arm);
        const avg = (f: (x: Row) => number) => Math.round(r.reduce((n, x) => n + f(x), 0) / r.length);
        return `${r.filter((x) => x.hit).length}/${r.length}, ${r.filter((x) => !x.run.answer).length} none / ${avg((x) => x.run.calls.length)} / ${avg((x) => x.run.steps + 1)} / ${avg((x) => x.run.promptTokens + x.run.completionTokens)}`;
      });
      out.push(`| ${q.slice(0, 60)} | ${rows.find((x) => x.q === q)!.wanted.join(", ").slice(0, 40)} | ${cells.join(" | ")} |`);
    }
    out.push(``, `## Totals over the whole conversation (every turn: prompt + completion tokens)`, ``, `| Route | Correct | Tool calls | Failed calls | Turns | Prompt tokens | Completion tokens | Total tokens |`, `|---|---|---|---|---|---|---|---|`);
    for (const arm of ARMS) {
      const r = rows.filter((x) => x.arm === arm);
      const sum = (f: (x: Row) => number) => r.reduce((n, x) => n + f(x), 0);
      out.push(`| ${arm} | ${r.filter((x) => x.hit).length}/${r.length} | ${sum((x) => x.run.calls.length)} | ${sum((x) => x.run.calls.filter((c) => !c.ok).length)} | ${sum((x) => x.run.steps + 1)} | ${sum((x) => x.run.promptTokens)} | ${sum((x) => x.run.completionTokens)} | ${sum((x) => x.run.promptTokens + x.run.completionTokens)} |`);
    }
    out.push(``, `## Answers`, ``);
    for (const x of rows) out.push(`- [${x.arm}] ${x.hit ? "PASS" : "FAIL"} ${x.q.slice(0, 50)} -> ${x.run.answer.replace(/\s+/g, " ").slice(0, 200) || "(no answer within the turn limit)"}`);
    const report = out.join("\n") + "\n";
    if (process.env.CAIRN_SQL_LIVE_OUT) fs.writeFileSync(process.env.CAIRN_SQL_LIVE_OUT, report);
    console.log(report);
    expect(rows.length).toBe(QUESTION_SET.length * ARMS.length * REPEAT);
  }, 14_400_000);
});
