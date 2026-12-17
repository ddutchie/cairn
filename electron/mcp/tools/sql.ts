/**
 * `get_db_schema` and `query_db`: let a model answer data questions with one
 * SQL SELECT instead of several list/search calls ("how many open tasks per
 * project", "notes touched this week by folder").
 *
 * What the model can see is a curated set of tables and columns, not the raw
 * database: no settings, chat history, API keys, sync logs or embeddings. Each
 * exposed table is served through a common table expression with the same name
 * that the query is wrapped in, so an unqualified `notes` in the model's SQL
 * reads the curated `notes`: deleted rows dropped, internal columns left out,
 * and every note that is hidden from agents (#no-ai, private persona notes)
 * removed together with every reference to it.
 *
 * A query must get past these checks before it runs:
 * 1. One statement, starting with SELECT, WITH or VALUES; no bound parameters.
 * 2. No schema-qualified names (`main.notes` would skip the curated CTE), no
 *    name of a table, view, index or virtual-table module outside the curated
 *    set, no `sqlite_*` / `pragma_*` names, no recursive CTE (it could loop
 *    forever on the app's thread) and none of a few functions that only
 *    allocate (`randomblob`, `zeroblob`).
 * 3. SQLite itself confirms the prepared statement only reads
 *    (`stmt.readonly`) and returns rows (`stmt.reader`).
 * 4. The compiled program (`EXPLAIN`) opens no b-tree for writing and reads
 *    only the curated tables and their indexes, by root page — a backstop for
 *    anything the name check misses (a table named in a string literal, say).
 * 5. It runs with `PRAGMA query_only` on, so the connection refuses any write.
 *
 * Where the caller has set one up (`configureSqlWorker`, done by the app and
 * the MCP server), the query runs in a separate process on its own read-only
 * connection, which is killed if the query runs too long (`sql-runner.ts`):
 * better-sqlite3 can't interrupt a running statement, so this keeps a slow
 * query from blocking the app. Otherwise it runs on the caller's connection.
 */
import type Database from "better-sqlite3";
import { agentHiddenNoteIds } from "../../db/people-queries";
import { tokenizeSql, recursiveCtes, isKeyword, SqlSyntaxError, type SqlToken } from "../../../shared/sql/tokens";
import { errMsg } from "../../host-shared/errors";
import { QUERY_TOO_SLOW, runInSqlWorker, sqlWorkerEnabled } from "./sql-runner";

type Args = Record<string, unknown>;

/** How a column that holds note ids is cleaned of hidden notes. */
type NoteRef = "row" | "ref" | "list";

interface ColumnSpec {
  name: string;
  /** Holds note ids: `row` drops the row when it names a hidden note, `ref` nulls it, `list` (a JSON array) filters it. */
  note?: NoteRef;
}

interface TableSpec {
  name: string;
  about: string;
  columns: Array<string | ColumnSpec>;
}

/** The tables and columns `query_db` can read. Order is the order `get_db_schema` lists them. */
export const SQL_TABLES: readonly TableSpec[] = [
  { name: "workspaces", about: "Top-level workspaces.", columns: ["id", "name", "description", "icon", "created_at", "updated_at", "archived_at"] },
  {
    name: "projects",
    about: "Projects in a workspace. status: active, on_hold, completed, archived.",
    columns: ["id", "workspace_id", "name", "description", "icon", "status", "priority", "due_date", "tag_ids", "created_at", "updated_at", "archived_at"],
  },
  {
    name: "board_columns",
    about: "Kanban columns of a project. type gives a task's status: backlog, todo, in_progress, review, done.",
    columns: ["id", "project_id", "workspace_id", "name", "type", "order", "card_limit", "created_at", "updated_at"],
  },
  {
    name: "task_cards",
    about: "Tasks. Status is the type of their column (join board_columns on column_id). completed_at is set when moved to a done column.",
    columns: [
      "id", "column_id", "project_id", "workspace_id", "title", "description", "tag_ids", "priority", "due_date",
      { name: "linked_note_ids", note: "list" }, "blocked_by_ids", "order", "assignee", "owner_person_id",
      "created_at", "updated_at", "completed_at", "archived_at",
    ],
  },
  {
    name: "notes",
    about: "Notes (markdown in content). type is note or template.",
    columns: [
      { name: "id", note: "row" }, "project_id", "workspace_id", "title", "content", "folder", "type", "tag_ids",
      { name: "linked_note_ids", note: "list" }, "linked_card_ids", "is_pinned", "meeting_id",
      "created_at", "updated_at", "archived_at",
    ],
  },
  { name: "tags", about: "Tags. tag_ids columns elsewhere hold these ids.", columns: ["id", "workspace_id", "name", "color", "created_at", "updated_at"] },
  {
    name: "people",
    about: "People the user works with. is_me marks the user.",
    columns: [
      "id", "workspace_id", "name", "aliases", "emails", "relationship", "cadence", { name: "persona_note_id", note: "ref" },
      "status", "stage", "title", "team", "location", "timezone", "is_me", "created_at", "updated_at", "archived_at",
    ],
  },
  {
    name: "person_edges",
    about: "Relationships between people (type e.g. reports_to, peer).",
    columns: ["id", "workspace_id", "source_id", "target_id", "type", "label", "ended_at", "status", { name: "source_note_id", note: "ref" }, "created_at"],
  },
  {
    name: "teams",
    about: "Teams and groups of people.",
    columns: ["id", "workspace_id", "name", "kind", "description", "lead_person_id", "parent_team_id", "created_at", "updated_at"],
  },
  { name: "team_memberships", about: "Who is on which team.", columns: ["id", "team_id", "person_id", "role", "started_at", "ended_at"] },
  { name: "meetings", about: "Meetings (from notes or the calendar).", columns: ["id", "workspace_id", "title", "starts_at", "ends_at", "source", "created_at"] },
  { name: "meeting_attendees", about: "Who attended a meeting.", columns: ["id", "meeting_id", "person_id", "status", "created_at"] },
  { name: "note_mentions", about: "People mentioned in a note.", columns: ["id", { name: "note_id", note: "row" }, "person_id", "source", "created_at"] },
];

const SCHEMA_NOTES = [
  "SQLite. Write one SELECT (or WITH … SELECT); results are capped at `limit` rows, so aggregate in SQL (COUNT, SUM, GROUP BY) instead of listing.",
  "Deleted rows are already left out; archived rows have archived_at set.",
  "Timestamps are ISO-8601 UTC text like 2026-03-02T10:00:00.000Z. Compare them with the same format, e.g. created_at >= strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days'), or wrap both sides in datetime(); due_date is YYYY-MM-DD.",
  "The database file normally holds one workspace; if it holds several, every table with workspace_id covers all of them, so filter on it.",
  "*_ids, aliases, emails and relationship are JSON arrays: use json_each(t.tag_ids) to join, json_array_length() to count.",
  "Task status: JOIN board_columns c ON c.id = task_cards.column_id, then c.type ('done' means finished).",
  "To search by meaning, pass near: {text, kind?: 'notes'|'tasks', k?}; the query can then read near_notes (or near_tasks) with columns id, score, section, e.g. JOIN notes n ON n.id = h.id. Without near, those tables don't exist.",
];

const DEFAULT_LIMIT = 50;
/** Alias of each curated CTE's base table. */
const SRC_ALIAS_PREFIX = "cairn_src_";
/**
 * Most rows a query plan may visit, estimated from its nested scans. better-sqlite3
 * can't interrupt a running statement, so a query that would take seconds on the
 * main process (a cross join of whole tables) is refused before it starts.
 */
const MAX_WORK = 50_000_000;
/** Rows assumed for a json_each/json_tree scan. */
const JSON_SCAN_ROWS = 50;
/**
 * Run-time budget, for what the plan can't foresee (json_each over a large value,
 * a CTE built from aggregates). Every curated row read and every json_each/json_tree
 * call goes through BUDGET_FN, which stops the query once it passes either limit.
 * Exported so tests can lower them.
 */
export const QUERY_BUDGET = { maxMs: 3000, maxUnits: MAX_WORK };
const BUDGET_FN = "cairn_query_budget";
const MAX_LIMIT = 500;
const MAX_CELL_CHARS = 2000;

/** Functions refused by name: they only allocate memory. */
const BLOCKED_FUNCTIONS = new Set(["randomblob", "zeroblob", "load_extension"]);
/** Table-valued functions a query may use. */
const ALLOWED_MODULES = new Set(["json_each", "json_tree"]);

const quoteId = (s: string) => `"${s.replace(/"/g, '""')}"`;
const quoteStr = (s: string) => `'${s.replace(/'/g, "''")}'`;

function tableColumns(db: Database.Database, table: string): Map<string, string> {
  const rows = db.prepare("SELECT name, type FROM pragma_table_info(?)").all(table) as { name: string; type: string }[];
  return new Map(rows.map((r) => [r.name, r.type || "ANY"]));
}

/** The exposed tables that exist in this database (the standalone MCP server can meet an older one), with their columns. */
function liveTables(db: Database.Database): Array<{ spec: TableSpec; columns: Array<{ spec: ColumnSpec; type: string }>; hasDeletedAt: boolean }> {
  const out = [];
  for (const spec of SQL_TABLES) {
    const live = tableColumns(db, spec.name);
    if (live.size === 0) continue;
    const columns = spec.columns
      .map((c) => (typeof c === "string" ? { name: c } : c))
      .filter((c) => live.has(c.name))
      .map((c) => ({ spec: c, type: live.get(c.name)! }));
    out.push({ spec, columns, hasDeletedAt: live.has("deleted_at") });
  }
  return out;
}

class QueryRefused extends Error {}

/** Thrown from inside SQLite when a running query passes QUERY_BUDGET. */
class QueryTooSlow extends QueryRefused {}

const budget = { deadline: 0, units: 0, calls: 0 };
const budgeted = new WeakSet<Database.Database>();

/**
 * Registers BUDGET_FN on the connection: it returns its argument unchanged and
 * counts one unit per call, or the length of a JSON text it passes on. Outside
 * a query_db run (deadline 0) it only passes the value through.
 */
function ensureBudgetFn(db: Database.Database): void {
  if (budgeted.has(db)) return;
  db.function(BUDGET_FN, { deterministic: false, varargs: false }, (v: unknown) => {
    if (budget.deadline) {
      budget.units += typeof v === "string" ? Math.max(1, v.length) : 1;
      if (budget.units > QUERY_BUDGET.maxUnits || ((++budget.calls & 255) === 0 && Date.now() > budget.deadline)) {
        budget.deadline = 0;
        throw new QueryTooSlow(QUERY_TOO_SLOW);
      }
    }
    return v as string | number | null;
  });
  budgeted.add(db);
}

function withBudget<T>(fn: () => T): T {
  budget.deadline = Date.now() + QUERY_BUDGET.maxMs;
  budget.units = 0;
  budget.calls = 0;
  try {
    return fn();
  } finally {
    budget.deadline = 0;
  }
}

/** Passes the first argument of every json_each/json_tree call through BUDGET_FN, so each loop over it is counted. */
function budgetJsonArgs(src: string, tokens: SqlToken[]): string {
  const edits: Array<{ at: number; text: string }> = [];
  for (let i = 0; i < tokens.length - 1; i++) {
    const t = tokens[i];
    if (t.kind !== "ident" || !ALLOWED_MODULES.has(t.value) || tokens[i + 1].text !== "(") continue;
    let depth = 0;
    let end = -1;
    for (let j = i + 1; j < tokens.length; j++) {
      const x = tokens[j];
      if (x.kind !== "op") continue;
      if (x.text === "(") depth++;
      else if (x.text === ")" && --depth === 0) { end = x.start; break; }
      else if (x.text === "," && depth === 1) { end = x.start; break; }
    }
    if (end < 0 || tokens[i + 2]?.text === ")") continue;
    edits.push({ at: tokens[i + 2].start, text: `${BUDGET_FN}(` }, { at: end, text: ")" });
  }
  let out = src;
  for (const e of edits.sort((a, b) => b.at - a.at)) out = out.slice(0, e.at) + e.text + out.slice(e.at);
  return out;
}

/** `SELECT … FROM main.<table>` serving the curated view of one table. */
function cteFor(t: ReturnType<typeof liveTables>[number], hidden: string[]): string {
  const list = hidden.length ? `(${hidden.map(quoteStr).join(", ")})` : "";
  const where: string[] = [];
  // The base table's alias names the table, so the query plan says which table each scan reads (see estimateWork).
  const alias = quoteId(SRC_ALIAS_PREFIX + t.spec.name);
  if (t.hasDeletedAt) where.push(`${alias}.deleted_at IS NULL`);
  // Counts each row read; it names a column so SQLite runs it per row rather than once.
  where.push(`coalesce(${BUDGET_FN}(${alias}.${quoteId(t.columns[0].spec.name)}), 1) IS NOT NULL`);
  const cols = t.columns.map(({ spec }) => {
    const col = `${alias}.${quoteId(spec.name)}`;
    if (!list || !spec.note) return col;
    if (spec.note === "row") {
      where.push(`(${col} IS NULL OR ${col} NOT IN ${list})`);
      return col;
    }
    if (spec.note === "ref") return `CASE WHEN ${col} IN ${list} THEN NULL ELSE ${col} END AS ${quoteId(spec.name)}`;
    return `(SELECT json_group_array(j.value) FROM json_each(CASE WHEN json_valid(${col}) THEN ${col} ELSE '[]' END) j WHERE j.value NOT IN ${list}) AS ${quoteId(spec.name)}`;
  });
  // NOT MATERIALIZED: a table named twice is read twice, so each read passes the budget check.
  return `${quoteId(t.spec.name)} AS NOT MATERIALIZED (SELECT ${cols.join(", ")} FROM main.${quoteId(t.spec.name)} ${alias}${where.length ? ` WHERE ${where.join(" AND ")}` : ""})`;
}

/** Names of every schema object, virtual-table module and attached database: none may be named unless curated. */
function forbiddenNames(db: Database.Database, exposed: Set<string>): Set<string> {
  const names = new Set<string>(["main", "temp"]);
  for (const r of db.prepare("SELECT name FROM sqlite_schema").all() as { name: string }[]) names.add(r.name.toLowerCase());
  for (const r of db.prepare("SELECT name FROM pragma_database_list").all() as { name: string }[]) names.add(r.name.toLowerCase());
  for (const r of db.prepare("SELECT name FROM pragma_module_list").all() as { name: string }[]) names.add(r.name.toLowerCase());
  for (const n of exposed) names.delete(n);
  for (const n of ALLOWED_MODULES) names.delete(n);
  for (const n of BLOCKED_FUNCTIONS) names.add(n);
  return names;
}

/** Root pages of the curated tables and their indexes: the only b-trees a query may open. */
function allowedRootPages(db: Database.Database, exposed: Set<string>): Set<number> {
  const rows = db.prepare("SELECT tbl_name, rootpage FROM sqlite_schema WHERE type IN ('table', 'index') AND rootpage > 0").all() as { tbl_name: string; rootpage: number }[];
  return new Set(rows.filter((r) => exposed.has(r.tbl_name.toLowerCase())).map((r) => r.rootpage));
}

function checkTokens(db: Database.Database, tokens: SqlToken[], exposed: Set<string>): void {
  if (tokens.length === 0) throw new QueryRefused("Empty query.");
  const first = tokens[0];
  if (!["select", "with", "values"].some((w) => isKeyword(first, w))) {
    throw new QueryRefused("Only read queries run here: start with SELECT or WITH. Nothing can be written through this tool.");
  }
  if (tokens.some((t) => t.kind === "op" && t.value === ";")) throw new QueryRefused("One statement at a time (no `;`).");
  if (tokens.some((t) => t.kind === "param")) throw new QueryRefused("Write values into the query; parameters (?, :name) aren't supported.");
  const forbidden = forbiddenNames(db, exposed);
  for (const t of tokens) {
    if (t.kind !== "ident") continue;
    const v = t.value;
    if (v === "main" || v === "temp") throw new QueryRefused("Use plain table names (notes, not main.notes).");
    if (v.startsWith("sqlite_") || v.startsWith("pragma_") || forbidden.has(v)) {
      throw new QueryRefused(`"${t.text}" isn't available. Readable tables: ${[...exposed].join(", ")}. Call get_db_schema for their columns.`);
    }
  }
  // SQLite reads a string next to "." as a name ('main'.'notes'), which would skip the curated views.
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== "string") continue;
    const dotNext = tokens[i + 1]?.kind === "op" && tokens[i + 1].value === ".";
    const dotPrev = tokens[i - 1]?.kind === "op" && tokens[i - 1].value === ".";
    if (dotNext || dotPrev) throw new QueryRefused("Write names without single quotes (notes.title, not 'notes'.'title'); schema prefixes like main. aren't allowed.");
  }
  // A string literal can stand in for a table name (FROM 'x'); refuse the ones that name a virtual table,
  // which the root-page check can't see. Real tables named this way are caught by the root-page check.
  const modules = new Set((db.prepare("SELECT lower(name) AS name FROM sqlite_schema WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%'").all() as { name: string }[]).map((r) => r.name));
  for (const t of tokens) {
    if (t.kind === "string" && (modules.has(t.value) || t.value.startsWith("pragma_") || t.value.startsWith("sqlite_"))) {
      throw new QueryRefused(`"${t.value}" isn't available.`);
    }
  }
  const loops = recursiveCtes(tokens);
  if (loops.length) throw new QueryRefused(`Recursive CTEs aren't supported (${loops.join(", ")}).`);
}

/** Wrap the query in the curated CTEs for every exposed table it names. */
function wrapQuery(src: string, tokens: SqlToken[], ctes: Map<string, string>): string {
  const named = new Set(tokens.filter((t) => t.kind === "ident" || t.kind === "string").map((t) => t.value));
  const used = [...ctes.entries()].filter(([name]) => named.has(name)).map(([, sql]) => sql);
  if (used.length === 0) return src;
  if (isKeyword(tokens[0], "with")) {
    // Our CTEs go first so the query's own CTEs can read them.
    let rest = tokens[1].start;
    if (isKeyword(tokens[1], "recursive")) rest = tokens[2]?.start ?? src.length;
    return `WITH ${used.join(",\n")},\n${src.slice(rest)}`;
  }
  return `WITH ${used.join(",\n")}\n${src}`;
}

/** Refuse a compiled program that writes or opens a b-tree outside the curated set. */
function checkProgram(db: Database.Database, sql: string, allowedPages: Set<number>): void {
  const ops = db.prepare(`EXPLAIN ${sql}`).all() as { opcode: string; p2: number; p3: number }[];
  for (const op of ops) {
    if (op.opcode === "OpenWrite" || op.opcode === "VUpdate" || op.opcode === "Destroy" || op.opcode === "Clear") {
      throw new QueryRefused("Only read queries run here.");
    }
    if ((op.opcode === "OpenRead" || op.opcode === "ReopenIdx") && (op.p3 !== 0 || !allowedPages.has(op.p2))) {
      throw new QueryRefused("That query reads a table this tool doesn't expose. Call get_db_schema for the readable tables.");
    }
  }
}

interface PlanRow { id: number; parent: number; detail: string }

/**
 * Rough count of the rows a query visits, from its query plan: scans under the
 * same parent run as nested loops (their sizes multiply), a correlated subquery
 * runs once per row of the loops around it, and index lookups count as one row.
 * An estimate, used only to refuse queries that would run for seconds.
 */
function estimateWork(db: Database.Database, sql: string, tables: string[], tokens: SqlToken[]): number {
  const plan = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as PlanRow[];
  const rows = new Map<string, number>();
  for (const name of tables) rows.set(name, (db.prepare(`SELECT count(*) AS n FROM main.${quoteId(name)}`).get() as { n: number }).n);
  // The query's own aliases (FROM notes n) and the CTE source aliases map to tables.
  const names = new Map<string, number>();
  for (const [name, n] of rows) {
    names.set(name, n);
    names.set(SRC_ALIAS_PREFIX + name, n);
  }
  for (let i = 0; i + 1 < tokens.length; i++) {
    const n = names.get(tokens[i].value);
    if (n === undefined || (tokens[i].kind !== "ident" && tokens[i].kind !== "string")) continue;
    let j = i + 1;
    if (isKeyword(tokens[j], "as")) j++;
    const a = tokens[j];
    if (a?.kind === "ident" && !names.has(a.value) && !/^(where|join|on|group|order|limit|left|inner|cross|natural|using|union|except|intersect|having|window)$/.test(a.value)) names.set(a.value, n);
  }
  const largest = Math.max(1, ...rows.values());
  const scanRows = (detail: string): number | undefined => {
    const m = /^SCAN (\S+)/.exec(detail);
    if (!m) return undefined;
    if (/VIRTUAL TABLE/.test(detail)) return JSON_SCAN_ROWS;
    const name = m[1].replace(/^main\./, "").toLowerCase();
    return Math.max(1, names.get(name) ?? largest);
  };
  const children = new Map<number, PlanRow[]>();
  for (const r of plan) children.set(r.parent, [...(children.get(r.parent) ?? []), r]);
  const visit = (parent: number, outer: number): number => {
    const kids = children.get(parent) ?? [];
    let loops = outer;
    let total = 0;
    for (const k of kids) {
      const n = scanRows(k.detail);
      if (n !== undefined) {
        loops *= n;
        total += loops;
      }
    }
    for (const k of kids) {
      if (scanRows(k.detail) !== undefined) continue;
      total += visit(k.id, /CORRELATED/.test(k.detail) ? loops : outer);
    }
    return total;
  };
  return visit(0, 1);
}

function cell(v: unknown): unknown {
  if (typeof v === "bigint") return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString();
  if (v instanceof Uint8Array) return `<blob ${v.byteLength} bytes>`;
  if (typeof v === "string" && v.length > MAX_CELL_CHARS) return `${v.slice(0, MAX_CELL_CHARS)}… [${v.length - MAX_CELL_CHARS} more characters]`;
  return v;
}

/** Run `fn` with the connection refusing writes, restoring the previous setting after. */
function withQueryOnly<T>(db: Database.Database, fn: () => T): T {
  const was = db.pragma("query_only", { simple: true }) as number;
  if (!was) db.pragma("query_only = ON");
  try {
    return fn();
  } finally {
    if (!was) db.pragma("query_only = OFF");
  }
}

export function get_db_schema(db: Database.Database, args: Args): unknown {
  const want = typeof args.table === "string" && args.table.trim() ? args.table.trim().toLowerCase() : undefined;
  const tables = liveTables(db).filter((t) => !want || t.spec.name === want);
  if (want && tables.length === 0) return { error: `No readable table "${want}". Tables: ${liveTables(db).map((t) => t.spec.name).join(", ")}` };
  const hidden = [...agentHiddenNoteIds(db)];
  ensureBudgetFn(db);
  return {
    dialect: "sqlite",
    notes: SCHEMA_NOTES,
    tables: tables.map((t) => {
      const rows = (db.prepare(`WITH ${cteFor(t, hidden)} SELECT count(*) AS n FROM ${quoteId(t.spec.name)}`).get() as { n: number }).n;
      return {
        name: t.spec.name,
        about: t.spec.about,
        rows,
        columns: t.columns.map(({ spec, type }) => `${spec.name} ${type}`).join(", "),
      };
    }),
  };
}

/** One semantic hit: the id of a note or task, its similarity score and the section that matched. */
export interface NearHit { id: string; score: number; section: string }
/** Finds the notes or tasks closest in meaning to a text. Injected so tests need no embedding runtime. */
export type NearSearch = (db: Database.Database, kind: "notes" | "tasks", text: string, k: number) => Promise<NearHit[] | { error: string }>;

export interface NearCte { name: string; sql: string }

const NEAR_DEFAULT_K = 20;
const NEAR_MAX_K = 100;

/**
 * The app's own semantic search (the one behind search_notes mode "semantic"), reduced to ids and scores.
 * It covers every workspace in the file, like the SQL it feeds (a file nearly always holds one), and
 * writes nothing: query_db is a read, so the search's usual notification is left out.
 */
const defaultNearSearch: NearSearch = async (db, kind, text, k) => {
  const cols = tableColumns(db, "workspaces");
  const live = ["archived_at", "deleted_at"].filter((c) => cols.has(c)).map((c) => `${c} IS NULL`);
  const workspaces = (db.prepare(`SELECT id FROM workspaces${live.length ? ` WHERE ${live.join(" AND ")}` : ""} ORDER BY created_at`).all() as { id: string }[]).map((w) => w.id);
  if (workspaces.length === 0) return { error: "No workspace found" };
  const graph = await import("./graph");
  const hits: NearHit[] = [];
  for (const workspaceId of workspaces) {
    const res = (kind === "notes"
      ? await graph.search_notes_semantic(db, { workspaceId, query: text, k }, { notify: false })
      : await graph.search_tasks_semantic(db, { workspaceId, query: text, k }, { notify: false })) as { error?: string; results?: Array<Record<string, unknown>> };
    if (res.error) return { error: res.error };
    for (const r of res.results ?? []) {
      hits.push({ id: String(kind === "notes" ? r.noteId : r.cardId), score: Number(r.score), section: String(r.sectionTitle ?? "") });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, k);
};

/** Ids among `ids` whose note or task still exists: embeddings can outlive a deleted row. */
function liveIds(db: Database.Database, kind: "notes" | "tasks", ids: string[]): Set<string> {
  if (ids.length === 0) return new Set();
  const table = kind === "notes" ? "notes" : "task_cards";
  const hasDeleted = tableColumns(db, table).has("deleted_at");
  const rows = db.prepare(`SELECT id FROM main.${table} WHERE id IN (${ids.map(() => "?").join(",")})${hasDeleted ? " AND deleted_at IS NULL" : ""}`).all(...ids) as { id: string }[];
  return new Set(rows.map((r) => r.id));
}

/**
 * `near_notes` / `near_tasks`: the hits as a table the query can join and filter,
 * built from ids the search returned (hidden notes dropped) rather than from SQL
 * the model wrote, so it opens no b-tree and the program check stays unchanged.
 */
function nearCte(kind: "notes" | "tasks", hits: NearHit[], hidden: Set<string>, live: Set<string>): NearCte {
  const keep = hits.filter((h) => live.has(h.id) && !(kind === "notes" && hidden.has(h.id)));
  const rows = keep.map((h) => `(${quoteStr(h.id)}, ${Number.isFinite(h.score) ? h.score : 0}, ${quoteStr(h.section)})`);
  const name = `near_${kind}`;
  const body = rows.length
    ? `SELECT column1 AS id, column2 AS score, column3 AS section FROM (VALUES ${rows.join(", ")})`
    : "SELECT NULL AS id, NULL AS score, NULL AS section WHERE 0";
  return { name, sql: `${quoteId(name)} AS (${body})` };
}

export function query_db(db: Database.Database, args: Args, search: NearSearch = defaultNearSearch): unknown {
  const near = args.near as { text?: unknown; k?: unknown; kind?: unknown } | undefined;
  if (near === undefined || near === null) return runSql(db, args);
  const text = typeof near.text === "string" ? near.text.trim() : "";
  if (!text) return { error: "near.text is required: the words to search by meaning." };
  const kind = near.kind === "tasks" ? "tasks" : "notes";
  const k = Math.min(Math.max(Math.trunc(Number(near.k ?? NEAR_DEFAULT_K)) || NEAR_DEFAULT_K, 1), NEAR_MAX_K);
  return (async () => {
    let hits: Awaited<ReturnType<NearSearch>>;
    try {
      hits = await search(db, kind, text, k);
    } catch (err) {
      return { error: `Semantic search failed: ${errMsg(err)}` };
    }
    if (!Array.isArray(hits)) return { error: hits.error };
    return runSql(db, args, nearCte(kind, hits, agentHiddenNoteIds(db), liveIds(db, kind, hits.map((h) => h.id))));
  })();
}

/** How long the separate process gets before it is killed: the run-time budget plus room to report it. */
export const QUERY_KILL_MS = QUERY_BUDGET.maxMs + 2000;

/** Run in the separate query process when one is set up for this database, else on this connection. */
function runSql(db: Database.Database, args: Args, near?: NearCte): unknown {
  if (sqlWorkerEnabled(db)) return runInSqlWorker(db.name, args, near, QUERY_KILL_MS);
  return runQuery(db, args, near);
}

/** Check and run one query on `db`. Exported for the query process (`sql-worker.ts`). */
export function runQuery(db: Database.Database, args: Args, near?: NearCte): unknown {
  const src = String(args.sql ?? "").trim().replace(/;\s*$/, "");
  const limit = Math.min(Math.max(Math.trunc(Number(args.limit ?? DEFAULT_LIMIT)) || DEFAULT_LIMIT, 1), MAX_LIMIT);
  const live = liveTables(db);
  const exposed = new Set(live.map((t) => t.spec.name));
  try {
    const tokens = tokenizeSql(src);
    checkTokens(db, tokens, exposed);
    ensureBudgetFn(db);
    const hidden = [...agentHiddenNoteIds(db)];
    const ctes = new Map(live.map((t) => [t.spec.name, cteFor(t, hidden)] as const));
    if (near) ctes.set(near.name, near.sql);
    const counted = budgetJsonArgs(src, tokens);
    const sql = wrapQuery(counted, tokenizeSql(counted), ctes);
    const stmt = db.prepare(sql);
    if (!stmt.reader || !stmt.readonly) throw new QueryRefused("Only read queries run here.");
    checkProgram(db, sql, allowedRootPages(db, exposed));
    const work = estimateWork(db, sql, [...exposed], tokens);
    if (work > MAX_WORK) {
      throw new QueryRefused(`That query would visit about ${Math.round(work).toLocaleString("en-US")} rows, which is too slow to run here. Join on ids or filter with WHERE instead of combining whole tables.`);
    }
    const hiddenIds = new Set(hidden);
    // Withheld values become null in place (never dropped), so every row keeps its columns' positions.
    const visible = (v: unknown) => (typeof v === "string" && hiddenIds.has(v) ? null : cell(v));
    return withQueryOnly(db, () => withBudget(() => {
      stmt.raw(true);
      const columns = stmt.columns().map((c) => (hiddenIds.has(c.name) ? "hidden" : c.name));
      const rows: unknown[][] = [];
      let truncated = false;
      for (const row of stmt.iterate() as IterableIterator<unknown[]>) {
        if (rows.length >= limit) {
          truncated = true;
          break; // leaving the loop closes the iterator and resets the statement
        }
        rows.push(row.map(visible));
      }
      return {
        columns,
        rows,
        rowCount: rows.length,
        ...(truncated ? { truncated: true, hint: `Stopped at ${limit} rows. Aggregate in SQL or narrow the WHERE clause rather than raising the limit.` } : {}),
      };
    }));
  } catch (err) {
    if (err instanceof QueryRefused || err instanceof SqlSyntaxError) return { error: err.message };
    return { error: `SQL error: ${errMsg(err)}` };
  }
}
