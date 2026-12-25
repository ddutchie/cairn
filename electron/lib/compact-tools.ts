/**
 * The chat toolset and prompt for models with a small context window (see
 * `usesCompactChatTools`). The full chat toolset takes about 7k tokens before
 * the user has said anything, which leaves an 8k model nothing and a 32k model
 * little.
 *
 * Reads go through `query_db`, whose description carries the tables, so there is
 * no `get_db_schema` round trip and no guessing at column names. `search_notes`
 * stays because its hits carry the passage and the citation link. Writes keep
 * their own tools: SQL writes would skip the `.md` files, sync and approvals.
 *
 * Every tool here is a TOOL_SCHEMAS tool under its own name with fewer arguments
 * offered, so execution, approvals and labels are the same as in the full set.
 */
import type * as z from "zod";
import { TOOL_SCHEMAS, type ToolName, type ToolSchemaEntry } from "./tool-schemas";

/** The columns the compact `query_db` names, all of them readable through SQL_TABLES (`electron/mcp/tools/sql.ts`). */
export const COMPACT_SQL_TABLES: Readonly<Record<string, readonly string[]>> = {
  projects: ["id", "name", "description", "status", "priority", "due_date", "archived_at"],
  board_columns: ["id", "project_id", "name", "type"],
  task_cards: ["id", "title", "description", "priority", "due_date", "completed_at", "column_id", "project_id", "assignee", "tag_ids", "blocked_by_ids", "linked_note_ids", "created_at", "updated_at", "archived_at"],
  notes: ["id", "title", "content", "folder", "project_id", "tag_ids", "created_at", "updated_at", "archived_at"],
  tags: ["id", "name"],
  people: ["id", "name", "title", "team", "is_me"],
};

/** The main tables and the rules for querying them, for a `query_db` description. */
const QUERY_DB_TABLE_GUIDE = `Tables:
${Object.entries(COMPACT_SQL_TABLES).map(([table, columns]) => `${table}(${columns.join(", ")})`).join("\n")}
- A task's status is its column's type (backlog, todo, in_progress, review, done): JOIN board_columns c ON c.id = t.column_id.
- Unless finished or archived work was asked for, add c.type <> 'done' AND t.archived_at IS NULL. Notes and projects have archived_at too.
- due_date is YYYY-MM-DD: compare it with dates you write out. Other times are ISO text.
- *_ids are JSON arrays of ids: read them with json_each(t.tag_ids).
- A task is blocked while a task in blocked_by_ids is unfinished: EXISTS (SELECT 1 FROM json_each(t.blocked_by_ids) b JOIN task_cards x ON x.id = b.value JOIN board_columns xc ON xc.id = x.column_id WHERE xc.type <> 'done' AND x.archived_at IS NULL).
- Select the id with each row. Count and group in SQL. Read one note's content at a time.`;

/** `query_db` in the full chat toolset: the same tables, so common questions need no `get_db_schema` call first. */
export const CHAT_QUERY_DB_DESCRIPTION = `${TOOL_SCHEMAS.query_db.description.replace(" (see get_db_schema)", "")} The main tables are below, enough for most queries; call get_db_schema only for others (teams, meetings).
${QUERY_DB_TABLE_GUIDE}`;

const QUERY_DB_DESCRIPTION = `Run one read-only SQLite SELECT over the workspace and get rows back. Use it for tasks, projects, counts, dates and lists. ${QUERY_DB_TABLE_GUIDE}`;

interface CompactTool {
  name: ToolName;
  description?: string;
  /** The arguments offered; all of them when absent. */
  args?: readonly string[];
}

const COMPACT_TOOLS: readonly CompactTool[] = [
  { name: "query_db", description: QUERY_DB_DESCRIPTION, args: ["sql", "limit"] },
  { name: "search_notes", args: ["query", "projectId", "mode", "folder", "tag", "limit"] },
  { name: "get_item" },
  { name: "ensure_note", description: "Create a note, or update the one with the same title in the project. content replaces the note's text; omit it to keep the text.", args: ["projectId", "title", "content", "folder", "tagNames", "overwrite"] },
  { name: "edit_note" },
  { name: "create_task", args: ["projectId", "title", "description", "priority", "dueDate", "columnType", "tagNames"] },
  { name: "update_tasks", args: ["cardIds", "title", "description", "priority", "dueDate", "columnType", "assignee", "archived", "tagNames", "blockedBy", "unblockFrom"] },
  { name: "delete" },
  { name: "propose_tasks" },
];

/** The compact tools in the order they are sent, shaped like the entries of TOOL_SCHEMAS. */
export function compactToolSchemas(): Array<[ToolName, ToolSchemaEntry]> {
  return COMPACT_TOOLS.map(({ name, description, args }) => {
    const full = TOOL_SCHEMAS[name] as unknown as ToolSchemaEntry;
    const shape = full.schema.shape as Record<string, z.ZodType>;
    const schema = args ? full.schema.pick(Object.fromEntries(args.map((a) => [a, true])) as never) : full.schema;
    for (const a of args ?? []) if (!shape[a]) throw new Error(`compact ${name}: unknown argument "${a}"`);
    return [name, { description: description ?? full.description, schema: schema as ToolSchemaEntry["schema"] }];
  });
}

/** The chat system prompt that goes with the compact toolset: only rules its tools can follow. */
export function buildCompactSystemPrompt(): string {
  return `You are the Cairn AI assistant, a helper inside a note-taking and project management app.

Use the tools to read and change the user's workspace. Notes in the conversation give the current date and the open project; the newest one is right.
- IDs: the "Open project" note has the open project's id. Look up every other id with query_db. Never invent an id or ask the user for one.
- Read before you answer. If a query fails or finds nothing, fix it and try again before saying that something doesn't exist.
- Changes: make them directly with the write tools, then say briefly what you did.
- Answers from notes: find them with search_notes and put the hit's \`cite\` link after each sentence that uses it. For a note read another way, link it as [title](cairn://note/<id> "source"). Say so when the notes don't cover the question.
- Replies are markdown. Keep them short.`;
}
