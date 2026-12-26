# SQL and calculator tools

Three read-only tools, available to the chat agent and over MCP:

- `get_db_schema`: the curated tables and columns the agent may query, with row counts and a few notes on how they join.
- `query_db`: runs one `SELECT` (or `WITH ... SELECT`) and returns `{ columns, rows, rowCount }`, 50 rows by default and 500 at most.
- `calculate`: evaluates an arithmetic expression exactly (rational arithmetic, no `eval`).

## How the query tool stays read-only and private

- Only the curated tables in `electron/mcp/tools/sql.ts` are visible. Each one the query names is replaced by a same-named CTE that selects the allowed columns, drops deleted rows, and filters out every note hidden from the agent (#no-ai notes and private persona notes), including ids in list columns such as `linked_note_ids`.
- A tokenizer refuses schema qualifiers (written plainly or as strings, like `'main'.'notes'`), other tables, attached databases, virtual-table modules other than `json_each` and `json_tree`, `pragma_*` and `sqlite_*` names, parameters, multiple statements and recursive CTEs.
- The statement must be a reader and read-only, its `EXPLAIN` plan may only open the curated tables and their indexes for reading, and it runs with `PRAGMA query_only = ON`.
- Before it runs, the query plan is used to estimate how many rows it would visit (nested scans and correlated subqueries multiply). Above about 50 million rows the query is refused with a hint to join on ids or filter with `WHERE`, because better-sqlite3 cannot interrupt a query once it starts.
- While it runs, every read of a curated row and every `json_each`/`json_tree` call passes through a counter (the curated tables are `NOT MATERIALIZED`, so a table named twice is counted twice). A query that passes about 3 seconds or 50 million units is stopped with an error. This catches what the plan can't foresee, such as `json_each` over a large value.
- The query runs in a separate process with its own read-only connection, so a slow query never blocks the app or the MCP server. If it hasn't answered after about 5 seconds the process is killed, the tool returns a "took too long" error, and the next query starts a fresh process. This is the last guard, for queries the plan and the counter can't see, such as a scan of a `MATERIALIZED` CTE. The Electron main process runs `dist-electron/mcp/tools/sql-worker-main.js` with `ELECTRON_RUN_AS_NODE`; the MCP server runs itself with `--cairn-sql-worker`. If the process can't start, the query fails rather than running in-process. Tests and in-memory databases, which configure no process, run queries in-process.
- Any cell or column name equal to a hidden note's id comes back as `null` (or `hidden`), so the other columns of each row stay in place.
- Long cells are cut at 2000 characters and blobs are shown by size.

Timestamps are stored as ISO strings (`2026-12-10T14:03:00.000Z`). Compare them with the same format, `strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-7 days')`, or wrap both sides in `datetime()`; `datetime('now')` alone uses a space instead of `T` and compares wrongly as text.

## Searching by meaning (`near`)

`query_db` also takes `near: { text, kind?: "notes" | "tasks", k? }` (k defaults to 20, at most 100). The tool runs the app's semantic search first, then gives the query a table of the hits: `near_notes` (or `near_tasks`) with columns `id`, `score` and `section`. The model can then combine meaning with ordinary SQL:

```sql
SELECT n.title, h.score FROM near_notes h JOIN notes n ON n.id = h.id
WHERE n.folder = 'Specs' ORDER BY h.score DESC
```

The search covers every live workspace in the database file, like the SQL tables do (the file usually holds one workspace; filter on `workspace_id` if it holds several). It does not post a "search" notification. The hits are built from ids the search returned, with hidden and deleted rows removed, so the read-only checks above are unchanged. It needs the embeddings runtime like `search_notes` with `mode: "semantic"`; without it `query_db` returns that error. Without `near` the `near_*` tables don't exist.

## Compact chat toolset

When the chat model's context window is 40,960 tokens or less (`usesCompactChatTools` in `shared/models/model-catalog.ts`), chat offers the tools in `electron/lib/compact-tools.ts` instead of the full set. Reads go through `query_db`, whose description there carries the main tables, so the model needs no `get_db_schema` call. `near` is left out; `search_notes` covers search by meaning and returns citation links. Writes use the ordinary tools with fewer arguments. The open project's id is sent as a note in the conversation, when it changes, because `get_context` is not offered.

Chats with their own system prompt (the PRD chat), automations, coding sessions and MCP always get the full set. Connector tools and, when they are turned on, subagents are still added.

To check a model on it: `CAIRN_PERSONA_TOOLS=compact CAIRN_PERSONA_CONTEXT=32768 npm run test:live -- electron/persona-evals/persona.live.test.ts --project node`.

## Full chat toolset

Chat with a larger window keeps every tool and takes two things from the compact set: `query_db` lists the main tables (`CHAT_QUERY_DB_DESCRIPTION`), and the open project's ids are sent in the conversation (`openProjectFact`). `get_db_schema` and `get_context` are still offered for the rest. In five rounds of the persona checks on Qwen4 35B (2026-12-24) this took 24.6 requests a round instead of 29.2, and 232k input tokens instead of 270k, with 5 failed checks out of 40 against 6. The table list alone saved nothing. Automations, coding sessions and MCP are unchanged.

## Live check against a model

`electron/mcp/sql-tools.live.test.ts` (opt-in) gives a model the current read tools, the SQL tools, the SQL tools with `near`, or everything, asks the same questions on each, and totals calls, turns and tokens over the whole conversation against ground-truth SQL:

```bash
TEST_LLM_BASE_URL=http://127.0.0.1:8000/v1 TEST_LLM_API_KEY=... TEST_LLM_MODEL=... \
CAIRN_SQL_LIVE_DB=/path/to/cairn.db CAIRN_SQL_LIVE_SET=all CAIRN_SQL_LIVE_OUT=report.md \
npm run test:live -- electron/mcp/sql-tools.live.test.ts --project node
```

Without `CAIRN_SQL_LIVE_DB` it uses a small built-in workspace that has data for every question set, including a #no-ai note the expected answers leave out. `CAIRN_SQL_LIVE_SET` is `agg` (counts and groupings), `new` (meaning, blockers, orientation; the default), `rules` (ready tasks and ids) or `all`; `CAIRN_SQL_LIVE_ARMS` picks routes (`current,sql,sql+near,all`).

## Comparing token cost

```bash
npm run compare:sql-tools
```

Runs `electron/mcp/sql-tools-compare.test.ts`. It answers the same questions (open tasks per project, overdue tasks, recent notes, recently done tasks, tag usage, notes per folder, a word search) once with today's tools and once with `query_db`, counts the tokens of each call's arguments and result with gpt-tokenizer, and prints a table. It also prints what the tool definitions cost per request and lists the read tools `query_db` stood in for.

Options:

- `CAIRN_COMPARE_DB=/path/to/workspace/cairn.db` runs against a copy of a real workspace database (copied to a temp folder with its `-wal` and `-shm` files; the original is not opened).
- `CAIRN_COMPARE_OUT=report.md` also writes the report to a file.
- `CAIRN_COMPARE_SQL="SELECT ..."` also runs one query of your own and shows its result and token cost.

The test is skipped in the normal `vitest run`.
