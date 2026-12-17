# SQL and calculator tools

Three read-only tools, available to the chat agent and over MCP:

- `get_db_schema`: the curated tables and columns the agent may query, with row counts and a few notes on how they join.
- `query_db`: runs one `SELECT` (or `WITH ... SELECT`) and returns `{ columns, rows, rowCount }`, 50 rows by default and 500 at most.
- `calculate`: evaluates an arithmetic expression exactly (rational arithmetic, no `eval`).

## How the query tool stays read-only and private

- Only the curated tables in `electron/mcp/tools/sql.ts` are visible. Each one the query names is replaced by a same-named CTE that selects the allowed columns, drops deleted rows, and filters out every note hidden from the agent (#no-ai notes and private persona notes), including ids in list columns such as `linked_note_ids`.
- A tokenizer refuses schema qualifiers, other tables, attached databases, virtual-table modules other than `json_each` and `json_tree`, `pragma_*` and `sqlite_*` names, parameters, multiple statements and recursive CTEs.
- The statement must be a reader and read-only, its `EXPLAIN` plan may only open the curated tables and their indexes for reading, and it runs with `PRAGMA query_only = ON`.
- Long cells are cut at 2000 characters and blobs are shown by size.

A large finite query (for example a big cross join) still runs on the main process until it finishes; better-sqlite3 cannot interrupt it.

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
