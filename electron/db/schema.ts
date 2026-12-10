/**
 * Cairn — SQLite schema
 *
 * All JSON arrays (tagIds, linkedNoteIds, etc.) are stored as JSON text
 * and deserialized on read. This keeps the schema flat and avoids
 * join tables for the MVP.
 *
 * All timestamps are ISO-8601 strings (TEXT). SQLite has no native
 * datetime type — TEXT sorts correctly for ISO-8601.
 *
 * Migrations are tracked via PRAGMA user_version.
 * Add new migrations to the MIGRATIONS array — never edit existing ones.
 */

import type Database from "better-sqlite3";
import { PEOPLE_ADDED_COLUMNS, PEOPLE_SYNC_TABLES, PEOPLE_SYNC_TABLES_SQL, TEAM_MEMBERSHIPS_SYNC_TABLE_SQL, TEAMS_SYNC_TABLE_SQL } from "../../shared/sync/people-schema";
import { adoptPeopleStructure } from "../../shared/people/adopt";

/**
 * The tables replicated by Device Sync, as of migrations v25/v26. Hoisted to a
 * single constant so the v25 (column) and v26 (trigger) migrations can't drift.
 * NOTE: this is intentionally a frozen snapshot for those historical migrations
 * — adding a new syncable table requires its own new migration, not editing v25/v26.
 */
const SYNCABLE_V25_V26 = [
  "workspaces", "projects", "board_columns", "tags",
  "notes", "task_cards", "chat_threads", "chat_messages",
] as const;

export const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS workspaces (
  id          TEXT NOT NULL PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  icon        TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  archived_at TEXT
);

CREATE TABLE IF NOT EXISTS projects (
  id           TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  description  TEXT,
  icon         TEXT,
  status       TEXT NOT NULL DEFAULT 'active',
  priority     TEXT NOT NULL DEFAULT 'medium',
  due_date     TEXT,
  tag_ids      TEXT NOT NULL DEFAULT '[]',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  archived_at  TEXT
);

CREATE TABLE IF NOT EXISTS notes (
  id               TEXT NOT NULL PRIMARY KEY,
  project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workspace_id     TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title            TEXT NOT NULL,
  content          TEXT,          -- Raw markdown
  tag_ids          TEXT NOT NULL DEFAULT '[]',
  linked_note_ids  TEXT NOT NULL DEFAULT '[]',
  linked_card_ids  TEXT NOT NULL DEFAULT '[]',
  is_pinned        INTEGER NOT NULL DEFAULT 0,
  type             TEXT NOT NULL DEFAULT 'note', -- 'note' | 'template' (legacy 'dashboard' rows are converted at boot)
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  archived_at      TEXT
);

CREATE TABLE IF NOT EXISTS board_columns (
  id           TEXT NOT NULL PRIMARY KEY,
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  type         TEXT NOT NULL DEFAULT 'custom',
  "order"      INTEGER NOT NULL DEFAULT 0,
  card_limit   INTEGER,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_cards (
  id               TEXT NOT NULL PRIMARY KEY,
  column_id        TEXT NOT NULL REFERENCES board_columns(id) ON DELETE CASCADE,
  project_id       TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  workspace_id     TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  title            TEXT NOT NULL,
  description      TEXT,
  tag_ids          TEXT NOT NULL DEFAULT '[]',
  priority         TEXT NOT NULL DEFAULT 'medium',
  due_date         TEXT,
  linked_note_ids  TEXT NOT NULL DEFAULT '[]',
  "order"          INTEGER NOT NULL DEFAULT 0,
  assignee         TEXT,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  archived_at      TEXT
);

CREATE TABLE IF NOT EXISTS tags (
  id           TEXT NOT NULL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  color        TEXT NOT NULL DEFAULT '#6366f1'
);

CREATE TABLE IF NOT EXISTS chat_threads (
  id           TEXT NOT NULL PRIMARY KEY,
  scope        TEXT NOT NULL DEFAULT 'workspace',
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  project_id   TEXT,
  title        TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id           TEXT NOT NULL PRIMARY KEY,
  thread_id    TEXT NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
  role         TEXT NOT NULL,
  content      TEXT NOT NULL,
  context_refs TEXT,   -- JSON array
  created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mcp_notifications (
  id         TEXT NOT NULL PRIMARY KEY,
  tool       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  read       INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- Base indexes (created with the schema for new DBs)
CREATE INDEX IF NOT EXISTS idx_notes_project      ON notes(project_id);
CREATE INDEX IF NOT EXISTS idx_notes_workspace    ON notes(workspace_id);
CREATE INDEX IF NOT EXISTS idx_cards_column       ON task_cards(column_id);
CREATE INDEX IF NOT EXISTS idx_cards_project      ON task_cards(project_id);
CREATE INDEX IF NOT EXISTS idx_columns_project    ON board_columns(project_id);
CREATE INDEX IF NOT EXISTS idx_projects_workspace ON projects(workspace_id);

-- Full-text search over note title + body. External-content FTS5: the index
-- lives in the shadow tables, the original text stays in notes (no second
-- copy of the body — the removed content_text column). rowid is the hidden
-- integer rowid of the notes table (id is a TEXT PK, not a rowid alias).
CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
  title,
  content,
  content='notes',
  content_rowid='rowid',
  tokenize='unicode61'
);
CREATE TRIGGER IF NOT EXISTS trg_notes_fts_ai AFTER INSERT ON notes BEGIN
  INSERT INTO notes_fts(rowid, title, content) VALUES (new.rowid, new.title, coalesce(new.content, ''));
END;
CREATE TRIGGER IF NOT EXISTS trg_notes_fts_ad AFTER DELETE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, content) VALUES ('delete', old.rowid, old.title, coalesce(old.content, ''));
END;
CREATE TRIGGER IF NOT EXISTS trg_notes_fts_au AFTER UPDATE ON notes BEGIN
  INSERT INTO notes_fts(notes_fts, rowid, title, content) VALUES ('delete', old.rowid, old.title, coalesce(old.content, ''));
  INSERT INTO notes_fts(rowid, title, content) VALUES (new.rowid, new.title, coalesce(new.content, ''));
END;
-- Full-text search over task title + description (v63). Same external-content
-- pattern as notes_fts; the update trigger only fires when the indexed text
-- changes, so column moves, priority edits and sync stamps don't churn it.
CREATE VIRTUAL TABLE IF NOT EXISTS tasks_fts USING fts5(
  title,
  description,
  content='task_cards',
  content_rowid='rowid',
  tokenize='unicode61'
);
CREATE TRIGGER IF NOT EXISTS trg_tasks_fts_ai AFTER INSERT ON task_cards BEGIN
  INSERT INTO tasks_fts(rowid, title, description) VALUES (new.rowid, new.title, coalesce(new.description, ''));
END;
CREATE TRIGGER IF NOT EXISTS trg_tasks_fts_ad AFTER DELETE ON task_cards BEGIN
  INSERT INTO tasks_fts(tasks_fts, rowid, title, description) VALUES ('delete', old.rowid, old.title, coalesce(old.description, ''));
END;
CREATE TRIGGER IF NOT EXISTS trg_tasks_fts_au AFTER UPDATE OF title, description ON task_cards BEGIN
  INSERT INTO tasks_fts(tasks_fts, rowid, title, description) VALUES ('delete', old.rowid, old.title, coalesce(old.description, ''));
  INSERT INTO tasks_fts(rowid, title, description) VALUES (new.rowid, new.title, coalesce(new.description, ''));
END;
`;

// ── Versioned migrations ──────────────────────────────────────────────────────
//
// Each migration is a function that receives the open DB connection.
// Migrations run in order, exactly once, tracked by PRAGMA user_version.
//
// Rules:
//   - NEVER edit an existing migration.
//   - NEVER reorder migrations.
//   - Only append new migrations to the array.
//   - Each migration runs inside an implicit transaction via SQLite's
//     BEGIN IMMEDIATE / COMMIT wrapping.

/**
 * A migration may set `foreignKeysOff` when it rebuilds tables: dropping a
 * parent table with foreign keys enforced would cascade-delete its children,
 * and PRAGMA foreign_keys can't change inside the migration's transaction.
 */
type Migration = ((db: Database.Database) => void) & { foreignKeysOff?: true };

function withForeignKeysOff(migrate: (db: Database.Database) => void): Migration {
  return Object.assign(migrate, { foreignKeysOff: true as const });
}

interface ColumnInfo { name: string; type: string; notnull: number; pk: number }

/**
 * Primary-key columns of ordinary tables that still accept NULL. SQLite only
 * implies NOT NULL for an INTEGER PRIMARY KEY (a rowid alias) or a WITHOUT
 * ROWID table; any other `id TEXT PRIMARY KEY` lets a NULL key through.
 */
export function nullablePrimaryKeys(db: Database.Database): Array<{ table: string; columns: string[] }> {
  const tables = db.prepare(
    `SELECT name, sql FROM sqlite_master
     WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%'`,
  ).all() as Array<{ name: string; sql: string }>;
  const found: Array<{ table: string; columns: string[] }> = [];
  for (const { name, sql } of tables) {
    if (/\bWITHOUT\s+ROWID\b/i.test(sql)) continue;
    const pks = (db.prepare(`PRAGMA table_info("${name}")`).all() as ColumnInfo[]).filter((c) => c.pk > 0);
    if (pks.length === 1 && pks[0].type.toUpperCase() === "INTEGER") continue;
    const columns = pks.filter((c) => !c.notnull).map((c) => c.name);
    if (columns.length > 0) found.push({ table: name, columns });
  }
  return found;
}

/**
 * Rebuild `table` with NOT NULL on its primary-key `columns` (SQLite can't add
 * the constraint with ALTER TABLE), following SQLite's 12-step procedure. The
 * caller must have foreign keys off. A row with a NULL single-column key gets
 * a generated id so its content survives; with a composite key it's dropped,
 * since there's no sensible value to invent. Rowids
 * are copied so external-content FTS (notes_fts) stays aligned, and the
 * table's indexes and triggers are recreated after the copy, so the copy
 * itself writes nothing to the change feed or the sync oplog.
 */
export function rebuildWithNotNullPrimaryKey(
  db: Database.Database, table: string, columns: string[],
): { repaired: number; dropped: number } {
  if (db.pragma("foreign_keys", { simple: true }) !== 0) {
    throw new Error(`refusing to rebuild ${table} with foreign keys on: dropping it would cascade-delete its children`);
  }
  const { sql } = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) as { sql: string };
  const tmp = `${table}__notnull_pk`;
  let createSql = sql.replace(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"[^"]+"|`[^`]+`|\[[^\]]+\]|'[^']+'|\w+)/i, `CREATE TABLE "${tmp}"`);
  for (const col of columns) {
    const def = new RegExp(`((?:^|[(,])\\s*["\`\\[]?${col}["\`\\]]?\\s+TEXT)\\b(?![^,]*\\bNOT\\s+NULL\\b)`, "i");
    if (!def.test(createSql)) throw new Error(`can't find the ${table}.${col} column definition`);
    createSql = createSql.replace(def, "$1 NOT NULL");
  }
  if (!createSql.startsWith(`CREATE TABLE "${tmp}"`)) throw new Error(`can't rename ${table} in its CREATE statement`);

  const before = db.prepare(`PRAGMA table_info("${table}")`).all() as ColumnInfo[];
  const dependents = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type IN ('index', 'trigger') AND tbl_name = ? AND sql IS NOT NULL",
  ).all(table) as Array<{ sql: string }>;
  const cols = before.map((c) => `"${c.name}"`).join(", ");
  const pkCount = before.filter((c) => c.pk > 0).length;
  const nullKey = columns.map((c) => `"${c}" IS NULL`).join(" OR ");
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number }).n;
  const nullRows = (db.prepare(`SELECT COUNT(*) AS n FROM "${table}" WHERE ${nullKey}`).get() as { n: number }).n;
  // Repair in the copy, not with an UPDATE: the old table's triggers would
  // write the invented id to the change feed and sync oplog.
  const repair = pkCount === 1;
  const selected = before
    .map((c) => (repair && c.name === columns[0] ? `COALESCE("${c.name}", lower(hex(randomblob(16))))` : `"${c.name}"`))
    .join(", ");

  db.exec(createSql);
  const copied = db.prepare(
    `INSERT INTO "${tmp}" (rowid, ${cols}) SELECT rowid, ${selected} FROM "${table}"${repair ? "" : ` WHERE NOT (${nullKey})`}`,
  ).run().changes;
  db.exec(`DROP TABLE "${table}"`);
  // Legacy rename: don't re-parse other tables' triggers and views, which can
  // reference `table` by name while it is briefly missing.
  db.pragma("legacy_alter_table = ON");
  try {
    db.exec(`ALTER TABLE "${tmp}" RENAME TO "${table}"`);
  } finally {
    db.pragma("legacy_alter_table = OFF");
  }
  for (const { sql: dep } of dependents) db.exec(dep);

  const after = db.prepare(`PRAGMA table_info("${table}")`).all() as ColumnInfo[];
  const same = after.length === before.length && after.every((c, i) =>
    c.name === before[i].name && c.type === before[i].type && c.pk === before[i].pk
    && (c.notnull === before[i].notnull || columns.includes(c.name)));
  if (!same || after.some((c) => columns.includes(c.name) && !c.notnull)) {
    throw new Error(`${table} rebuilt with a different shape`);
  }
  return { repaired: repair ? nullRows : 0, dropped: total - copied };
}

function tableExists(db: Database.Database, name: string): boolean {
  return db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;
}

function sessionMetadataTable(db: Database.Database): "pi_agent_sessions" | "agent_session_metadata" {
  return tableExists(db, "agent_session_metadata") ? "agent_session_metadata" : "pi_agent_sessions";
}

const MIGRATIONS: Migration[] = [
  // v1: Add notes.type column (was ALTER TABLE in the old ad-hoc approach)
  (db) => {
    const cols = db.prepare("PRAGMA table_info(notes)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "type")) {
      db.exec("ALTER TABLE notes ADD COLUMN type TEXT NOT NULL DEFAULT 'note'");
    }
  },

  // v2: Performance indexes for sort/filter hot paths
  (db) => {
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_notes_updated_at      ON notes(updated_at);
      CREATE INDEX IF NOT EXISTS idx_notes_archived_at     ON notes(archived_at);
      CREATE INDEX IF NOT EXISTS idx_cards_updated_at      ON task_cards(updated_at);
      CREATE INDEX IF NOT EXISTS idx_cards_archived_at     ON task_cards(archived_at);
      CREATE INDEX IF NOT EXISTS idx_mcp_notifs_read       ON mcp_notifications(read);
      CREATE INDEX IF NOT EXISTS idx_chat_messages_thread  ON chat_messages(thread_id);
    `);
  },

  // v3: Idea Flow — node-based canvas per project
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS idea_flows (
        id          TEXT PRIMARY KEY,
        project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS idea_flow_nodes (
        id         TEXT PRIMARY KEY,
        flow_id    TEXT NOT NULL REFERENCES idea_flows(id) ON DELETE CASCADE,
        type       TEXT NOT NULL,
        x          REAL NOT NULL DEFAULT 0,
        y          REAL NOT NULL DEFAULT 0,
        width      REAL,
        height     REAL,
        data       TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS idea_flow_edges (
        id             TEXT PRIMARY KEY,
        flow_id        TEXT NOT NULL REFERENCES idea_flows(id) ON DELETE CASCADE,
        source_node_id TEXT NOT NULL REFERENCES idea_flow_nodes(id) ON DELETE CASCADE,
        target_node_id TEXT NOT NULL REFERENCES idea_flow_nodes(id) ON DELETE CASCADE,
        label          TEXT,
        created_at     TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_idea_flows_project   ON idea_flows(project_id);
      CREATE INDEX IF NOT EXISTS idx_flow_nodes_flow      ON idea_flow_nodes(flow_id);
      CREATE INDEX IF NOT EXISTS idx_flow_edges_flow      ON idea_flow_edges(flow_id);
      CREATE INDEX IF NOT EXISTS idx_flow_edges_source    ON idea_flow_edges(source_node_id);
      CREATE INDEX IF NOT EXISTS idx_flow_edges_target    ON idea_flow_edges(target_node_id);
    `);
  },

  // v4: Unique constraint on idea_flow_edges to prevent duplicate connections
  (db) => {
    db.exec(`
      DELETE FROM idea_flow_edges
      WHERE id NOT IN (
        SELECT MIN(id) FROM idea_flow_edges
        GROUP BY flow_id, source_node_id, target_node_id
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_flow_edges_unique
        ON idea_flow_edges(flow_id, source_node_id, target_node_id);
    `);
  },

  // v5: Add parent_id to idea_flow_nodes for group sub-flow support
  (db) => {
    const cols = db.prepare("PRAGMA table_info(idea_flow_nodes)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "parent_id")) {
      db.exec("ALTER TABLE idea_flow_nodes ADD COLUMN parent_id TEXT REFERENCES idea_flow_nodes(id) ON DELETE SET NULL");
    }
  },

  // v6: Knowledge graph — relationship cache table
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS relationship_cache (
        source_id   TEXT NOT NULL,
        target_id   TEXT NOT NULL,
        type        TEXT NOT NULL,
        weight      REAL NOT NULL DEFAULT 1.0,
        computed_at INTEGER NOT NULL,
        PRIMARY KEY (source_id, target_id, type)
      );
      CREATE INDEX IF NOT EXISTS idx_rel_cache_source ON relationship_cache(source_id);
      CREATE INDEX IF NOT EXISTS idx_rel_cache_target ON relationship_cache(target_id);
    `);
  },

  // v7: Card dependency system — blocked_by_ids stores JSON array of blocking card IDs
  (db) => {
    const cols = db.prepare("PRAGMA table_info(task_cards)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "blocked_by_ids")) {
      db.exec("ALTER TABLE task_cards ADD COLUMN blocked_by_ids TEXT NOT NULL DEFAULT '[]'");
    }
  },

  // v8: Note subfolders — folder stores a slash-separated path within the project notes dir
  (db) => {
    const cols = db.prepare("PRAGMA table_info(notes)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "folder")) {
      db.exec("ALTER TABLE notes ADD COLUMN folder TEXT NOT NULL DEFAULT ''");
    }
  },

  // v9: Coding agents — global registry of AI coding agent CLI configurations
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS coding_agents (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL,
        binary_path TEXT NOT NULL,
        args        TEXT NOT NULL DEFAULT '',
        is_default  INTEGER NOT NULL DEFAULT 0,
        created_at  TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_coding_agents_default ON coding_agents(is_default);
    `);
  },

  // v10: Project code directory — filesystem path scoping agent sessions per project
  (db) => {
    const cols = db.prepare("PRAGMA table_info(projects)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "code_directory")) {
      db.exec("ALTER TABLE projects ADD COLUMN code_directory TEXT");
    }
  },

  // v11: MCP active writes — tracks note IDs being written by the MCP server process
  // so the Electron renderer can show a read-only indicator on the active note.
  // The MCP process creates this table on startup via an inline CREATE TABLE IF NOT EXISTS
  // (it cannot call applySchema due to the Node ABI boundary).
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS mcp_active_writes (
        note_id    TEXT NOT NULL PRIMARY KEY,
        started_at TEXT NOT NULL
      );
    `);
  },

  // v12: Version counter on notes, incremented on every write.
  (db) => {
    const cols = db.prepare("PRAGMA table_info(notes)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "version")) {
      db.exec("ALTER TABLE notes ADD COLUMN version INTEGER NOT NULL DEFAULT 0");
    }
  },

  // v13: Version counter on task_cards (same pattern as v12 notes).
  (db) => {
    const cols = db.prepare("PRAGMA table_info(task_cards)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "version")) {
      db.exec("ALTER TABLE task_cards ADD COLUMN version INTEGER NOT NULL DEFAULT 0");
    }
  },

  // v14: Persist tool calls on chat messages so they survive the streaming
  // phase and remain visible in the message history after the response is done.
  (db) => {
    const cols = db.prepare("PRAGMA table_info(chat_messages)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "tool_calls")) {
      db.exec("ALTER TABLE chat_messages ADD COLUMN tool_calls TEXT");
    }
  },

  // v15: Coding Agent persistent tab & session history — stores per-project agent
  // sessions, their display messages, and the raw LLM context window so sessions
  // can be resumed across app restarts.
  // HISTORICAL: pi_agent_* names are frozen migration DDL — renamed to
  // agent_session_metadata / session_todos in v52. Do not rename here.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS pi_agent_sessions (
        id           TEXT PRIMARY KEY,
        project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        task_title   TEXT NOT NULL DEFAULT 'Ad-hoc session',
        task_id      TEXT,
        cwd          TEXT NOT NULL,
        mode         TEXT NOT NULL DEFAULT 'execute',
        plan_note_id TEXT,
        status       TEXT NOT NULL DEFAULT 'running',
        spawned_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pi_agent_messages (
        id           TEXT PRIMARY KEY,
        session_id   TEXT NOT NULL REFERENCES pi_agent_sessions(id) ON DELETE CASCADE,
        role         TEXT NOT NULL,
        content      TEXT NOT NULL DEFAULT '',
        tool_calls   TEXT,
        subagents    TEXT,
        timestamp    TEXT NOT NULL,
        "order"      INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_pi_sessions_project ON pi_agent_sessions(project_id);
      CREATE INDEX IF NOT EXISTS idx_pi_messages_session ON pi_agent_messages(session_id);
    `);
  },

  // v16: Local semantic codebase indexing tables
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS codebase_files (
        id          TEXT PRIMARY KEY,
        root_path   TEXT NOT NULL,
        file_path   TEXT NOT NULL UNIQUE,
        hash        TEXT NOT NULL,
        indexed_at  TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS codebase_symbols (
        id          TEXT PRIMARY KEY,
        file_id     TEXT NOT NULL REFERENCES codebase_files(id) ON DELETE CASCADE,
        name        TEXT NOT NULL,
        kind        TEXT NOT NULL,
        line        INTEGER NOT NULL,
        signature   TEXT NOT NULL,
        docstring   TEXT
      );

      CREATE TABLE IF NOT EXISTS codebase_relations (
        source_id   TEXT NOT NULL REFERENCES codebase_symbols(id) ON DELETE CASCADE,
        target_name TEXT NOT NULL,
        type        TEXT NOT NULL,
        PRIMARY KEY (source_id, target_name, type)
      );

      CREATE INDEX IF NOT EXISTS idx_codebase_files_root_path ON codebase_files(root_path);
      CREATE INDEX IF NOT EXISTS idx_codebase_symbols_file_id ON codebase_symbols(file_id);
      CREATE INDEX IF NOT EXISTS idx_codebase_symbols_name ON codebase_symbols(name);
      CREATE INDEX IF NOT EXISTS idx_codebase_relations_source_id ON codebase_relations(source_id);
      CREATE INDEX IF NOT EXISTS idx_codebase_relations_target_name ON codebase_relations(target_name);
    `);
  },

  // v17: Embedding storage for semantic graph + adjacent-notes (JSON-TEXT vector
  // bridge; the column shape is deliberately sqlite-vec-compatible so the eventual
  // swap to a vec0 virtual table only needs a column rename, not a rewrite).
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS note_embeddings (
        note_id        TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
        workspace_id   TEXT NOT NULL,
        model          TEXT NOT NULL,
        task           TEXT NOT NULL,
        content_hash   TEXT NOT NULL,
        vector         TEXT NOT NULL,
        embedded_at    TEXT NOT NULL,
        dim_x          REAL,
        dim_y          REAL,
        proj_stale     INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX IF NOT EXISTS idx_emb_workspace ON note_embeddings(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_emb_proj_stale ON note_embeddings(proj_stale);
      CREATE INDEX IF NOT EXISTS idx_emb_task ON note_embeddings(task);
    `);
  },

  // v18: Section-based embeddings — one note can have multiple embedding rows,
  // one per markdown section (## / # header boundary). Adds section_idx + section_title,
  // changes PK from (note_id) to (note_id, section_idx). Old data is migrated as
  // section_idx=0, section_title=''. This enables much finer-grained semantic matching
  // because notes with multiple topics no longer have their embedding diluted by averaging.
  // Also adds source_section_title / target_section_title to relationship_cache so the
  // semantic edges can carry which sections matched.
  (db) => {
    db.exec(`
      ALTER TABLE note_embeddings RENAME TO note_embeddings_v17;
      CREATE TABLE note_embeddings (
        note_id        TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
        section_idx    INTEGER NOT NULL DEFAULT 0,
        workspace_id   TEXT NOT NULL,
        model          TEXT NOT NULL,
        task           TEXT NOT NULL,
        section_title  TEXT NOT NULL DEFAULT '',
        content_hash   TEXT NOT NULL,
        vector         TEXT NOT NULL,
        embedded_at    TEXT NOT NULL,
        dim_x          REAL,
        dim_y          REAL,
        proj_stale     INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (note_id, section_idx)
      );
      INSERT INTO note_embeddings (note_id, section_idx, workspace_id, model, task, section_title, content_hash, vector, embedded_at, dim_x, dim_y, proj_stale)
      SELECT note_id, 0, workspace_id, model, task, '', content_hash, vector, embedded_at, dim_x, dim_y, proj_stale
      FROM note_embeddings_v17;
      DROP TABLE note_embeddings_v17;
      CREATE INDEX IF NOT EXISTS idx_emb_workspace ON note_embeddings(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_emb_proj_stale ON note_embeddings(proj_stale);
      CREATE INDEX IF NOT EXISTS idx_emb_task ON note_embeddings(task);

      ALTER TABLE relationship_cache ADD COLUMN source_section_title TEXT;
      ALTER TABLE relationship_cache ADD COLUMN target_section_title TEXT;
    `);
  },

  // v19: Failsafe — if v18 ran before the ALTER TABLE statements were added
  // (the v18 migration was edited after initial deployment), the
  // source_section_title / target_section_title columns won't exist on
  // relationship_cache. This migration adds them idempotently.
  (db) => {
    const cols = db.prepare("PRAGMA table_info(relationship_cache)").all() as Array<{ name: string }>;
    const has = (name: string) => cols.some((c) => c.name === name);
    if (!has("source_section_title")) {
      db.exec("ALTER TABLE relationship_cache ADD COLUMN source_section_title TEXT");
    }
    if (!has("target_section_title")) {
      db.exec("ALTER TABLE relationship_cache ADD COLUMN target_section_title TEXT");
    }
  },

  // v20: Persist reasoning / thinking text on chat messages so the
  // collapsible "Thinking" panel survives app restarts. Mirrors v14's
  // approach for tool_calls. Also covers pi_agent_messages so terminal
  // agent sessions retain their thinking across restarts too.
  // HISTORICAL: pi_agent_messages name frozen here for idempotent ALTER TABLE.
  (db) => {
    const chatCols = db.prepare("PRAGMA table_info(chat_messages)").all() as { name: string }[];
    if (!chatCols.some((c) => c.name === "reasoning")) {
      db.exec("ALTER TABLE chat_messages ADD COLUMN reasoning TEXT");
    }
    const piCols = db.prepare("PRAGMA table_info(pi_agent_messages)").all() as { name: string }[];
    if (!piCols.some((c) => c.name === "reasoning")) {
      db.exec("ALTER TABLE pi_agent_messages ADD COLUMN reasoning TEXT");
    }
  },

  // v21: Per-project agent settings — PR template, git defaults, etc.
  (db) => {
    const cols = db.prepare("PRAGMA table_info(projects)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "project_settings")) {
      db.exec("ALTER TABLE projects ADD COLUMN project_settings TEXT NOT NULL DEFAULT '{}'");
    }
  },

  // v22: External tools — remote MCP servers + custom HTTP services the AI can
  // use, plus per-project attachment flags. Workspace-scoped definitions;
  // tool_attachments rows enable/attach a tool per project (projectId
  // '__global__' = always-on). Secret header values are stored as
  // "secret://<toolId>/<header>" refs; real values live in the OS keychain.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS mcp_servers (
        id           TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name         TEXT NOT NULL,
        description  TEXT,
        transport    TEXT NOT NULL DEFAULT 'http',
        base_url     TEXT NOT NULL,
        headers      TEXT NOT NULL DEFAULT '{}',
        enabled      INTEGER NOT NULL DEFAULT 1,
        source       TEXT NOT NULL DEFAULT 'manual',
        community_id TEXT,
        version      TEXT,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS custom_services (
        id              TEXT PRIMARY KEY,
        workspace_id    TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name            TEXT NOT NULL,
        description     TEXT,
        api_url         TEXT NOT NULL,
        method          TEXT NOT NULL DEFAULT 'GET',
        headers         TEXT NOT NULL DEFAULT '{}',
        tool_definition TEXT NOT NULL,
        base_url        TEXT,
        operations      TEXT,
        response_keys   TEXT NOT NULL DEFAULT '[]',
        api_key_url     TEXT,
        enabled         INTEGER NOT NULL DEFAULT 1,
        source          TEXT NOT NULL DEFAULT 'manual',
        community_id    TEXT,
        version         TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tool_attachments (
        project_id TEXT NOT NULL,
        tool_type  TEXT NOT NULL,
        tool_id    TEXT NOT NULL,
        enabled    INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (project_id, tool_type, tool_id)
      );

      CREATE INDEX IF NOT EXISTS idx_mcp_servers_workspace     ON mcp_servers(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_custom_services_workspace ON custom_services(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_tool_attachments_project  ON tool_attachments(project_id);
      CREATE INDEX IF NOT EXISTS idx_tool_attachments_tool     ON tool_attachments(tool_id);
    `);
  },

  // v23: OAuth for remote MCP servers. auth_mode 'none' keeps the existing
  // static-header behaviour; 'oauth' drives the SDK OAuth flow. oauth_scope is
  // an optional requested scope string. OAuth client registration + tokens are
  // NOT stored here — they live encrypted in the OS keychain (secure store).
  (db) => {
    const cols = db.prepare("PRAGMA table_info(mcp_servers)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "auth_mode")) {
      db.exec("ALTER TABLE mcp_servers ADD COLUMN auth_mode TEXT NOT NULL DEFAULT 'none'");
    }
    if (!cols.some((c) => c.name === "oauth_scope")) {
      db.exec("ALTER TABLE mcp_servers ADD COLUMN oauth_scope TEXT");
    }
  },

  // v24: per-tool enable/disable for MCP servers. disabled_tools is a JSON array
  // of raw (un-namespaced) tool names the user has switched off for this server,
  // applied workspace-wide. Empty array = all tools enabled (the default).
  (db) => {
    const cols = db.prepare("PRAGMA table_info(mcp_servers)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "disabled_tools")) {
      db.exec("ALTER TABLE mcp_servers ADD COLUMN disabled_tools TEXT NOT NULL DEFAULT '[]'");
    }
  },

  // v25: Mobile sync foundation (docs/plans/mobile-app-viability.md Phase 1).
  //
  // Adds, to every syncable table:
  //   - hlc        TEXT : Hybrid Logical Clock stamp of the row's last write
  //                       (the last-writer-wins key; skew-safe, monotonic).
  //   - deleted_at TEXT : tombstone. NULL = live. Sync NEVER hard-deletes, so
  //                       deletions propagate instead of resurrecting.
  // Plus timestamps on `tags` (which had none, making tag changes invisible to
  // any diff), and the engine's bookkeeping tables:
  //   - sync_oplog    : append-only, HLC-ordered local change log.
  //   - sync_pending  : raw change staging populated by capture triggers (v26);
  //                     drained into sync_oplog with HLC stamps by the engine.
  //   - sync_state    : device_id + this device's HLC + per-peer watermarks.
  //
  // Proven in the Phase 0 spike (shared/sync/*). This migration is additive
  // and backward-compatible; the desktop keeps working unchanged.
  (db) => {
    const SYNCABLE = SYNCABLE_V25_V26;
    const colNames = (t: string) =>
      (db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name);

    // tags has no timestamps at all — add them.
    const tagCols = colNames("tags");
    if (!tagCols.includes("created_at")) db.exec("ALTER TABLE tags ADD COLUMN created_at TEXT");
    if (!tagCols.includes("updated_at")) db.exec("ALTER TABLE tags ADD COLUMN updated_at TEXT");

    for (const t of SYNCABLE) {
      const cols = colNames(t);
      if (!cols.includes("hlc")) db.exec(`ALTER TABLE ${t} ADD COLUMN hlc TEXT`);
      if (!cols.includes("deleted_at")) db.exec(`ALTER TABLE ${t} ADD COLUMN deleted_at TEXT`);
    }

    db.exec(`
      CREATE TABLE IF NOT EXISTS sync_oplog (
        seq        INTEGER PRIMARY KEY AUTOINCREMENT,
        hlc        TEXT NOT NULL,
        origin     TEXT NOT NULL,
        entity     TEXT NOT NULL,
        entity_id  TEXT NOT NULL,
        op         TEXT NOT NULL,          -- 'put' | 'delete'
        payload    TEXT,                   -- JSON row snapshot for 'put'
        applied_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_oplog_hlc    ON sync_oplog(hlc);
      CREATE INDEX IF NOT EXISTS idx_oplog_entity ON sync_oplog(entity, entity_id);

      CREATE TABLE IF NOT EXISTS sync_pending (
        seq       INTEGER PRIMARY KEY AUTOINCREMENT,
        entity    TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        op        TEXT NOT NULL            -- 'put' | 'delete'
      );

      CREATE TABLE IF NOT EXISTS sync_state (
        key   TEXT PRIMARY KEY,            -- 'device_id' | 'hlc' | 'watermark:<peer>'
        value TEXT NOT NULL
      );
    `);
  },

  // v26: Capture triggers. Every INSERT/UPDATE/DELETE on a syncable table stages
  // a row in sync_pending, regardless of which code path wrote it (renderer IPC,
  // MCP tools, or the file-watcher). The engine drains sync_pending into the
  // HLC-stamped sync_oplog. Trigger writes made by the engine itself are marked
  // via the `sync_state` key 'suppress' to avoid re-capturing applied remote ops.
  (db) => {
    // Guard: skip capturing changes the engine makes while applying remote ops.
    // A trigger checks whether the 'suppress' flag is set (value '1').
    const suppressGuard = `(SELECT COALESCE((SELECT value FROM sync_state WHERE key='suppress'),'0')) = '0'`;
    const SYNCABLE = SYNCABLE_V25_V26;
    for (const t of SYNCABLE) {
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS trg_sync_${t}_ins AFTER INSERT ON ${t}
        WHEN ${suppressGuard}
        BEGIN
          INSERT INTO sync_pending (entity, entity_id, op) VALUES ('${t}', NEW.id, 'put');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_sync_${t}_upd AFTER UPDATE ON ${t}
        WHEN ${suppressGuard}
        BEGIN
          INSERT INTO sync_pending (entity, entity_id, op)
          VALUES ('${t}', NEW.id, CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'put' END);
        END;

        CREATE TRIGGER IF NOT EXISTS trg_sync_${t}_del AFTER DELETE ON ${t}
        WHEN ${suppressGuard}
        BEGIN
          INSERT INTO sync_pending (entity, entity_id, op) VALUES ('${t}', OLD.id, 'delete');
        END;
      `);
    }
  },

  // v27: task_embeddings — semantic search over task cards. A PARALLEL table
  // (not a `kind` column on note_embeddings) because note_embeddings has a
  // FK+cascade to notes(id) and a composite PK; reusing it for cards would
  // require an FK-relaxing table rebuild and risk the notes path. This keeps the
  // notes pipeline untouched. Same column shape as note_embeddings minus the
  // graph-projection fields (dim_x/dim_y/proj_stale) — task search doesn't
  // project into the knowledge graph.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS task_embeddings (
        card_id        TEXT NOT NULL REFERENCES task_cards(id) ON DELETE CASCADE,
        section_idx    INTEGER NOT NULL DEFAULT 0,
        workspace_id   TEXT NOT NULL,
        model          TEXT NOT NULL,
        task           TEXT NOT NULL,
        section_title  TEXT NOT NULL DEFAULT '',
        content_hash   TEXT NOT NULL,
        vector         TEXT NOT NULL,
        embedded_at    TEXT NOT NULL,
        PRIMARY KEY (card_id, section_idx)
      );
      CREATE INDEX IF NOT EXISTS idx_task_emb_workspace ON task_embeddings(workspace_id);
      CREATE INDEX IF NOT EXISTS idx_task_emb_task ON task_embeddings(task);
    `);
  },

  // v28: stop syncing chat. chat_threads/chat_messages were wrongly included in
  // the synced-table set (v25/v26), so every AI conversation replicated across
  // devices and dominated the oplog — hundreds of chat `put` ops re-applied on
  // every sync (the "applied=1802 / pending never settles" reports). Chat is an
  // online-only, device-local surface (docs/plans/mobile-app-viability.md §5.1,
  // §7.3); mobile already keeps a separate local-only `chat_local` table.
  //
  // This migration:
  //   1. Drops the chat capture triggers created by v26 so new chat writes no
  //      longer stage into sync_pending.
  //   2. Purges chat rows already sitting in sync_pending and sync_oplog so they
  //      stop being drained/published/re-applied. (The chat tables themselves are
  //      untouched — your chat history stays intact locally.)
  (db) => {
    for (const t of ["chat_threads", "chat_messages"]) {
      db.exec(`
        DROP TRIGGER IF EXISTS trg_sync_${t}_ins;
        DROP TRIGGER IF EXISTS trg_sync_${t}_upd;
        DROP TRIGGER IF EXISTS trg_sync_${t}_del;
      `);
      db.prepare("DELETE FROM sync_pending WHERE entity = ?").run(t);
      db.prepare("DELETE FROM sync_oplog WHERE entity = ?").run(t);
    }
  },

  // v29: Subagent chat mode. `chat_threads.use_subagents` persists the per-thread
  // toggle that routes a conversation through the dispatch → research/write
  // subagent loop; `chat_messages.subagents` (JSON) persists the expandable
  // subagent traces so they survive restarts (mirrors v14 tool_calls / v20 reasoning).
  (db) => {
    const threadCols = db.prepare("PRAGMA table_info(chat_threads)").all() as { name: string }[];
    if (!threadCols.some((c) => c.name === "use_subagents")) {
      db.exec("ALTER TABLE chat_threads ADD COLUMN use_subagents INTEGER NOT NULL DEFAULT 0");
    }
    const msgCols = db.prepare("PRAGMA table_info(chat_messages)").all() as { name: string }[];
    if (!msgCols.some((c) => c.name === "subagents")) {
      db.exec("ALTER TABLE chat_messages ADD COLUMN subagents TEXT");
    }
  },

  // v30: OAuth for custom HTTP services. Mirrors v23 (MCP OAuth) for the service
  // table: auth_mode 'none' keeps the existing static/keychain-header behaviour;
  // 'oauth' drives the transport-independent OAuth flow (browser sign-in, tokens
  // auto-refreshed and injected as Authorization: Bearer). oauth_config is an
  // optional JSON blob {serverUrl?, scope?, clientId?, authorizationUrl?, tokenUrl?}
  // for vendors needing a preconfigured client. Tokens/registration are NOT stored
  // here — they live encrypted in the OS keychain (secure store, namespace "service").
  (db) => {
    const cols = db.prepare("PRAGMA table_info(custom_services)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "auth_mode")) {
      db.exec("ALTER TABLE custom_services ADD COLUMN auth_mode TEXT NOT NULL DEFAULT 'none'");
    }
    if (!cols.some((c) => c.name === "oauth_config")) {
      db.exec("ALTER TABLE custom_services ADD COLUMN oauth_config TEXT");
    }
  },

  // v31: User-defined & community slash commands. Workspace-global custom
  // commands that surface in the chat / agent input palettes. Built-in commands
  // stay as code constants; only custom + community-installed commands persist
  // here. `scope` picks which pane(s) show the command; `source` records
  // provenance ('custom' | 'community'); `community_id` links an installed
  // command back to its cairn-community manifest entry. Device-local (not synced)
  // — commands are a workspace-authoring convenience, not user data.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS slash_commands (
        id           TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name         TEXT NOT NULL,
        description  TEXT NOT NULL DEFAULT '',
        insert_text  TEXT NOT NULL DEFAULT '',
        scope        TEXT NOT NULL DEFAULT 'both',   -- 'chat' | 'agent' | 'both'
        source       TEXT NOT NULL DEFAULT 'custom', -- 'custom' | 'community'
        community_id TEXT,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_slash_commands_workspace ON slash_commands(workspace_id);
    `);
  },

  // v32: Heartbeat automations — scheduled / recurring background agent tasks.
  // `automations` holds the schedule + replayed instructions + per-automation
  // standing rules; `automation_runs` records each fire (the independent,
  // resumable thread a run executes in). Device-local (not synced) — automations
  // are a workspace-authoring convenience, mirroring slash_commands / session
  // sessions. Schedule kinds: 'cron' (5-field), 'every' ("N unit"), 'once' (ISO
  // datetime). next_run_at is an ISO string indexed for cheap due() lookups.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS automations (
        id              TEXT PRIMARY KEY,
        workspace_id    TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        project_id      TEXT REFERENCES projects(id) ON DELETE CASCADE,
        name            TEXT NOT NULL,
        description     TEXT NOT NULL DEFAULT '',
        instructions    TEXT NOT NULL,                 -- prompt replayed every run
        schedule_kind   TEXT NOT NULL DEFAULT 'every', -- 'cron' | 'every' | 'once'
        schedule_expr   TEXT NOT NULL,                 -- cron expr | "N unit" | ISO datetime
        timezone        TEXT,                          -- optional IANA timezone
        next_run_at     TEXT NOT NULL,                 -- ISO-8601
        enabled         INTEGER NOT NULL DEFAULT 1,
        max_runs        INTEGER,                       -- optional cap; NULL = unlimited
        run_count       INTEGER NOT NULL DEFAULT 0,
        approval_mode   TEXT NOT NULL DEFAULT 'auto',  -- 'auto' (writes run freely, connector calls ask) | 'auto-connectors' (selected connectors run freely too) | 'ask' (every write asks)
        standing_rules  TEXT NOT NULL DEFAULT '[]',    -- JSON [{tool, target}]
        source          TEXT NOT NULL DEFAULT 'custom',-- 'custom' | 'community'
        community_id    TEXT,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_automations_next_run  ON automations(next_run_at);
      CREATE INDEX IF NOT EXISTS idx_automations_workspace ON automations(workspace_id);

      CREATE TABLE IF NOT EXISTS automation_runs (
        id             TEXT PRIMARY KEY,
        automation_id  TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
        status         TEXT NOT NULL DEFAULT 'pending', -- 'pending'|'running'|'done'|'denied'|'error'|'skipped'
        result_note_id TEXT,                            -- note delivered by a successful run (nullable)
        started_at     TEXT NOT NULL,
        finished_at    TEXT,
        error          TEXT,
        scratch        TEXT,                            -- JSON cross-run memory
        created_at     TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_automation_runs_automation ON automation_runs(automation_id);
      CREATE INDEX IF NOT EXISTS idx_automation_runs_status     ON automation_runs(status);
    `);
  },

  // v33: Durable approval inbox (OpenWorker inbox.py + hermes/openclaw approval
  // gate). A persisted, cross-session human-attention queue. Background runs park
  // a consequential action here and WAIT; the user approves/denies from the
  // renderer (survives renderer reload + tray-time). Semantics: resolve-once,
  // idempotent per (run_id, tool, args-hash), fail-closed timeout handled by the
  // runner. `state` pending → resolved/expired; `resolution` records the choice
  // (approved_once / approved_session / approved_always / denied).
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS approval_items (
        id         TEXT PRIMARY KEY,
        run_id     TEXT,                          -- automation_run id (nullable for interactive sessions)
        session_id TEXT,                          -- session session id (nullable)
        tool       TEXT NOT NULL,
        args       TEXT NOT NULL DEFAULT '{}',    -- JSON tool arguments (redacted where sensitive)
        args_hash  TEXT NOT NULL DEFAULT '',      -- idempotency key: sha1(tool + args)
        kind       TEXT NOT NULL DEFAULT 'approval', -- 'approval' | 'question' | 'notification' | 'plan'
        title      TEXT NOT NULL DEFAULT '',
        body       TEXT NOT NULL DEFAULT '',
        state      TEXT NOT NULL DEFAULT 'pending',  -- 'pending' | 'resolved' | 'expired'
        resolution TEXT,                          -- 'approved_once' | 'approved_session' | 'approved_always' | 'denied'
        created_at TEXT NOT NULL,
        resolved_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_approval_items_state ON approval_items(state);
      CREATE INDEX IF NOT EXISTS idx_approval_items_run   ON approval_items(run_id);
    `);
  },

  // v34: Sync Phase 1 delete-wins metadata. `sync_row_base` remains the
  // common-ancestor store for note conflict detection and now also owns durable
  // delete/current-put causal metadata independently of domain tombstone rows.
  // `observed` carries exact target-delete observations authored with each op.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS sync_row_base (
        entity       TEXT NOT NULL,
        entity_id    TEXT NOT NULL,
        base_body    TEXT,
        delete_hlc   TEXT,
        delete_origin TEXT,
        put_hlc      TEXT,
        put_observed TEXT,
        PRIMARY KEY (entity, entity_id)
      );
    `);
    const baseCols = (db.prepare("PRAGMA table_info(sync_row_base)").all() as { name: string }[]).map((c) => c.name);
    for (const [name, ddl] of [
      ["base_body", "base_body TEXT"],
      ["delete_hlc", "delete_hlc TEXT"],
      ["delete_origin", "delete_origin TEXT"],
      ["put_hlc", "put_hlc TEXT"],
      ["put_observed", "put_observed TEXT"],
    ] as const) {
      if (!baseCols.includes(name)) db.exec(`ALTER TABLE sync_row_base ADD COLUMN ${ddl}`);
    }
    const oplogCols = (db.prepare("PRAGMA table_info(sync_oplog)").all() as { name: string }[]).map((c) => c.name);
    if (!oplogCols.includes("observed")) db.exec("ALTER TABLE sync_oplog ADD COLUMN observed TEXT");
  },

  // v35: Connector-aware automations — `automations.requires` column
  // (JSON [{kind:'mcp'|'service', name}], NULL = data-only recipe). Added
  // AFTER v32 shipped so databases already at v32+ (which ran the automations
  // CREATE TABLE without this column) get it appended here, idempotently.
  (db) => {
    const cols = (db.prepare("PRAGMA table_info(automations)").all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes("requires")) db.exec("ALTER TABLE automations ADD COLUMN requires TEXT");
  },

  // v36: Pre-registered OAuth client for remote MCP servers (e.g. Slack's MCP
  // server, which forbids dynamic client registration). oauth_client_id is a
  // PUBLIC client id (never a secret); oauth_redirect_uri is a fixed loopback
  // URL the provider requires pre-registered (e.g.
  // http://127.0.0.1:<port>/callback). Auth stays public-PKCE — no secret is
  // stored. Both nullable — existing public-PKCE/DCR servers work unchanged.
  (db) => {
    const cols = (db.prepare("PRAGMA table_info(mcp_servers)").all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes("oauth_client_id")) db.exec("ALTER TABLE mcp_servers ADD COLUMN oauth_client_id TEXT");
    if (!cols.includes("oauth_redirect_uri")) db.exec("ALTER TABLE mcp_servers ADD COLUMN oauth_redirect_uri TEXT");
  },

  // v37: Pre-registered-app marker for remote MCP servers. oauth_client_id_required
  // is true when the provider forbids dynamic client registration (e.g. Slack),
  // so the UI prompts for the client id / redirect URI before sign-in instead of
  // failing on DCR. Set by community connectors (`requiresClientId`); the form
  // exposes it as a "requires a pre-registered app" toggle.
  (db) => {
    const cols = (db.prepare("PRAGMA table_info(mcp_servers)").all() as { name: string }[]).map((c) => c.name);
    if (!cols.includes("oauth_client_id_required")) {
      db.exec("ALTER TABLE mcp_servers ADD COLUMN oauth_client_id_required INTEGER NOT NULL DEFAULT 0");
    }
  },

  // v38: LLM usage log — append-only per-request token/cost record backing the
  // Usage view. Written at every LLM capture point (chat tool loop, pi agent,
  // subagents, automations, one-shot AI features) via electron/lib/usage-recorder.ts.
  // `created_at` is epoch ms (INTEGER) so the per-day bucketing can use the
  // user's local timezone in SQL. `workspace_id`/`project_id` are nullable —
  // one-shot features (commit message, explain, tool builder) may not belong to
  // a workspace; NULL rows are treated as global when scoping the view.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS llm_usage (
        id                TEXT PRIMARY KEY,
        workspace_id      TEXT,
        project_id        TEXT,
        source            TEXT NOT NULL,
        session_id        TEXT,
        provider          TEXT,
        model             TEXT NOT NULL,
        base_url          TEXT,
        prompt_tokens     INTEGER NOT NULL DEFAULT 0,
        completion_tokens INTEGER NOT NULL DEFAULT 0,
        reasoning_tokens  INTEGER NOT NULL DEFAULT 0,
        cost_usd          REAL,
        cost_estimated    INTEGER NOT NULL DEFAULT 0,
        finish_reason     TEXT,
        created_at        INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_llm_usage_created   ON llm_usage(created_at);
      CREATE INDEX IF NOT EXISTS idx_llm_usage_source    ON llm_usage(source);
      CREATE INDEX IF NOT EXISTS idx_llm_usage_model     ON llm_usage(model);
      CREATE INDEX IF NOT EXISTS idx_llm_usage_workspace ON llm_usage(workspace_id, created_at);
    `);
  },

  // v39: Prompt-cache token counts on llm_usage (cache_read_tokens /
  // cache_creation_tokens) — the columns backing cache-hit tracking in the Usage
  // view. Added transactionally here so every DB (fresh or upgraded) gets them
  // before the schema version advances; the ensureColumns guards below remain as
  // a compatibility fallback for DBs whose user_version was already advanced.
  (db) => {
    const cols = db.prepare("PRAGMA table_info(llm_usage)").all() as { name: string }[];
    if (cols.length > 0 && !cols.some((c) => c.name === "cache_read_tokens")) {
      db.exec("ALTER TABLE llm_usage ADD COLUMN cache_read_tokens INTEGER NOT NULL DEFAULT 0");
    }
    if (cols.length > 0 && !cols.some((c) => c.name === "cache_creation_tokens")) {
      db.exec("ALTER TABLE llm_usage ADD COLUMN cache_creation_tokens INTEGER NOT NULL DEFAULT 0");
    }
  },

  // v40: Per-session todo list for the coding agent (todowrite tool). Mirrors
  // pi_agent_messages: scoped to a pi_agent_sessions row with ON DELETE CASCADE,
  // replace-wholesale (the model sends the full list each call — delete all +
  // insert by position in a single transaction).
  // HISTORICAL: pi_session_todos / pi_agent_sessions names frozen; renamed in v52.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS pi_session_todos (
        session_id TEXT NOT NULL REFERENCES pi_agent_sessions(id) ON DELETE CASCADE,
        content    TEXT NOT NULL,
        status     TEXT NOT NULL,
        priority   TEXT NOT NULL,
        position   INTEGER NOT NULL,
        PRIMARY KEY (session_id, position)
      );
      CREATE INDEX IF NOT EXISTS idx_pi_todos_session ON pi_session_todos(session_id);
    `);
  },

  // v41: Single-row user writing-style table — the user's persona, full style
  // guide, and condensed cheat sheet. App-global (not project/workspace-scoped):
  // read by the get_user_writing_style tool (chat + agent) and editable via
  // Settings → Writing Style. `id` is a fixed constant ("global"); the row is
  // upserted, never inserted twice.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS user_style (
        id           TEXT PRIMARY KEY,
        persona_json TEXT,
        full_guide   TEXT,
        cheatsheet   TEXT,
        source       TEXT NOT NULL DEFAULT 'none',
        updated_at   TEXT NOT NULL
      );
    `);
  },

  // v42: Sync the writing style to paired devices (mobile chat drafts in the
  // user's voice). user_style becomes a syncable table: it gains the engine's
  // hlc/deleted_at columns plus the standard capture triggers so save/clear
  // stage rows in sync_pending like every other replicated table. The runtime
  // table list is in shared/sync/schema.ts (SYNCABLE_TABLES); this migration is
  // only the per-connection DDL.
  //
  // CRITICAL: on an EXISTING install the engine has already backfilled (the
  // sync_state "backfilled" flag short-circuits backfill() to a no-op), so the
  // pre-existing row would never be stamped into the oplog — the triggers only
  // fire on NEW writes. Stage any existing live row into sync_pending here so
  // the next drain publishes it without the user having to re-save their style.
  (db) => {
    const cols = db.prepare("PRAGMA table_info(user_style)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "hlc")) db.exec("ALTER TABLE user_style ADD COLUMN hlc TEXT");
    if (!cols.some((c) => c.name === "deleted_at")) db.exec("ALTER TABLE user_style ADD COLUMN deleted_at TEXT");
    const suppressGuard = `(SELECT COALESCE((SELECT value FROM sync_state WHERE key='suppress'),'0')) = '0'`;
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS trg_sync_user_style_ins AFTER INSERT ON user_style
      WHEN ${suppressGuard}
      BEGIN
        INSERT INTO sync_pending (entity, entity_id, op) VALUES ('user_style', NEW.id, 'put');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_sync_user_style_upd AFTER UPDATE ON user_style
      WHEN ${suppressGuard}
      BEGIN
        INSERT INTO sync_pending (entity, entity_id, op)
        VALUES ('user_style', NEW.id, CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'put' END);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_sync_user_style_del AFTER DELETE ON user_style
      WHEN ${suppressGuard}
      BEGIN
        INSERT INTO sync_pending (entity, entity_id, op) VALUES ('user_style', OLD.id, 'delete');
      END;

      -- Seed any pre-existing style into the pending queue (idempotent).
      INSERT INTO sync_pending (entity, entity_id, op)
      SELECT 'user_style', id, 'put' FROM user_style
      WHERE deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM sync_pending WHERE entity = 'user_style' AND entity_id = user_style.id);
    `);
  },

  // v43: Data repair — drop stale `blocked_by_ids` references. The IPC split
  // (011ab827) dropped the done-column blocker cleanup from `db:card:update`,
  // and archive (UI + MCP) never cleaned up at all, so a card that moved to a
  // done column or was archived could linger in other cards' blocked_by_ids.
  // getReadyCards/listReadyCards compensate at read time (a blocker is resolved
  // when archived, deleted, or in a done column), but the stale refs persisted
  // in get_task / list_ready_tasks output and got replicated via sync.
  //
  // Sweep every blocked_by_ids array, dropping any id whose card is archived,
  // tombstoned (deleted_at set — sync soft-deletes keep the row), or in a done
  // column. Hard-deleted cards are already removed by deleteCard's cleanup, but
  // drop orphans defensively too. Idempotent — re-running is a no-op.
  (db) => {
    const rows = db.prepare(
      "SELECT id, blocked_by_ids FROM task_cards WHERE blocked_by_ids != '[]'"
    ).all() as { id: string; blocked_by_ids: string }[];
    if (rows.length === 0) return;

    const resolved = new Set<string>();
    const getState = db.prepare(`
      SELECT tc.archived_at, tc.deleted_at, bc.type AS col_type
      FROM task_cards tc JOIN board_columns bc ON tc.column_id = bc.id
      WHERE tc.id = ?
    `);
    const isResolved = (bid: string): boolean => {
      if (resolved.has(bid)) return true;
      const row = getState.get(bid) as { archived_at: string | null; deleted_at: string | null; col_type: string } | undefined;
      const done = !row || row.archived_at !== null || row.deleted_at !== null || row.col_type === "done";
      if (done) resolved.add(bid);
      return done;
    };

    const now = new Date().toISOString();
    const update = db.prepare(
      "UPDATE task_cards SET blocked_by_ids = ?, updated_at = ?, version = version + 1 WHERE id = ?"
    );
    for (const row of rows) {
      const ids = JSON.parse(row.blocked_by_ids) as string[];
      const cleaned = ids.filter((bid) => !isResolved(bid));
      if (cleaned.length !== ids.length) {
        update.run(JSON.stringify(cleaned), now, row.id);
      }
    }
  },

  // v44: FTS5 note search replaces the derived `content_text` column.
  //
  // The base schema now creates `notes_fts` (external-content FTS5 over title +
  // body) plus its insert/update/delete triggers, and no longer defines
  // `content_text` on notes — so a fresh install is already correct. For an
  // EXISTING install the base schema is a no-op on the notes table (the column
  // is still there), and the triggers only fire on NEW writes, so this migration
  // must (a) back-fill the FTS index from the rows already present, and (b) drop
  // the now-redundant `content_text` mirror. Plain text is derived on read via
  // stripMarkdown; search goes through notes_fts. This also removes `content_text`
  // from the sync oplog payload (a `SELECT *` snapshot no longer contains it),
  // halving the note-body size replicated to peers.
  (db) => {
    // Idempotent DDL (the base schema already ran; this guards an upgraded DB).
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(
        title,
        content,
        content='notes',
        content_rowid='rowid',
        tokenize='unicode61'
      );
      CREATE TRIGGER IF NOT EXISTS trg_notes_fts_ai AFTER INSERT ON notes BEGIN
        INSERT INTO notes_fts(rowid, title, content) VALUES (new.rowid, new.title, coalesce(new.content, ''));
      END;
      CREATE TRIGGER IF NOT EXISTS trg_notes_fts_ad AFTER DELETE ON notes BEGIN
        INSERT INTO notes_fts(notes_fts, rowid, title, content) VALUES ('delete', old.rowid, old.title, coalesce(old.content, ''));
      END;
      CREATE TRIGGER IF NOT EXISTS trg_notes_fts_au AFTER UPDATE ON notes BEGIN
        INSERT INTO notes_fts(notes_fts, rowid, title, content) VALUES ('delete', old.rowid, old.title, coalesce(old.content, ''));
        INSERT INTO notes_fts(rowid, title, content) VALUES (new.rowid, new.title, coalesce(new.content, ''));
      END;
    `);
    // Back-fill the index. On a fresh install there are no rows yet, so this is
    // a no-op; on an existing install it indexes everything the triggers missed.
    db.prepare(
      "INSERT INTO notes_fts(rowid, title, content) SELECT rowid, title, coalesce(content, '') FROM notes",
    ).run();
    const cols = db.prepare("PRAGMA table_info(notes)").all() as { name: string }[];
    if (cols.some((c) => c.name === "content_text")) {
      db.exec("ALTER TABLE notes DROP COLUMN content_text");
    }
    // Strip the now-removed content_text out of any already-published note 'put'
    // snapshots so the redundant mirror stops being replicated to peers (and the
    // freed bytes are reclaimed by db-hygiene's one-time VACUUM). Receivers are
    // column-agnostic (they ignore fields their schema lacks), so this is
    // convergence-safe; json_remove is a no-op when the key is absent.
    db.prepare(
      "UPDATE sync_oplog SET payload = json_remove(payload, '$.content_text') WHERE entity = 'notes' AND op = 'put' AND payload IS NOT NULL AND json_valid(payload)",
    ).run();
  },

  // v45: Persist chat reasoning round-trip metadata so resumed threads keep
  // chain-of-thought across restarts. `reasoning_items` holds the raw Responses
  // reasoning items (JSON) for the Responses round-trip; `reasoning_field` and
  // `reasoning_model` carry the native field + model key for the completions
  // path. Additive — existing rows keep a NULL and simply don't round-trip.
  (db) => {
    const cols = db.prepare("PRAGMA table_info(chat_messages)").all() as { name: string }[];
    const add = (name: string, ddl: string) => {
      if (!cols.some((c) => c.name === name)) db.exec(`ALTER TABLE chat_messages ADD COLUMN ${ddl}`);
    };
    add("reasoning_items", "reasoning_items TEXT");
    add("reasoning_field", "reasoning_field TEXT");
    add("reasoning_model", "reasoning_model TEXT");
  },

  // v46: automation_runs.run_dir — absolute path to the run's per-run working
  // folder (<project>/.automations/<automationId>/runs/<runId>/), created by
  // the heartbeat runner so phase-2 run_script has a scratch cwd. NULL for runs
  // from before the folder plumbing.
  (db) => {
    const cols = db.prepare("PRAGMA table_info(automation_runs)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "run_dir")) {
      db.exec("ALTER TABLE automation_runs ADD COLUMN run_dir TEXT");
    }
  },

  // v47: automations.env — JSON array of automation env vars
  // [{ name, value?, secret }]. Non-secret values are stored inline; secret
  // entries keep `value` null and the real value lives in the OS keychain
  // (secure-store, kind "automation"), resolved only in the main process at
  // run time. Additive; existing rows get [] via the queries layer.
  (db) => {
    const cols = db.prepare("PRAGMA table_info(automations)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "env")) {
      db.exec("ALTER TABLE automations ADD COLUMN env TEXT");
    }
  },

  // v48: agent_session_metadata.role — session persona. "default" is the coding
  // HISTORICAL: pi_agent_sessions was the pre-v52 name (still referenced via sessionMetadataTable fallback).
  // agent; "automation-dev" restricts the toolset to FILE tools only
  // (read/write/edit/bash/grep/find/ls) so a Develop session can author an
  // automation's scripts without ever touching notes/tasks/board.
  (db) => {
    const table = sessionMetadataTable(db);
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === "role")) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN role TEXT NOT NULL DEFAULT 'default'`);
    }
  },

  // v49: Drop the pre-Cordis SQLite transcript tables.
  // The Cordis runtime owns chat and coding history in dsh JSONL sessions. Old
  // SQLite transcript rows are intentionally discarded; this release does not
  // provide compatibility or archive recovery for pre-Cordis sessions.
  (db) => {
    for (const table of ["chat_messages", "pi_agent_messages", "pi_agent_llm_history", "approval_items"]) {
      db.exec(`DROP TABLE IF EXISTS ${table}`);
    }
  },

  // v50: agent_session_metadata.plan_content — the last plan the agent committed
  // HISTORICAL: pi_agent_sessions was the pre-v52 name.
  // via dsh-plan-mode's `exit_plan_mode` tool for this session. Cached here
  // so the execute-mode system prompt can carry the approved plan forward
  // without folding the entire session log every turn. Approvals may also
  // come from the legacy PRD-note flow (plan_note_id + notes.content) —
  // execute-mode's prompt builder prefers plan_content when both are set.
  // Nullable: sessions predating this column, and sessions that never
  // called exit_plan_mode, keep plan_content = NULL.
  (db) => {
    const table = sessionMetadataTable(db);
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === "plan_content")) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN plan_content TEXT`);
    }
  },

  // v51: Reset pre-Cordis session indexes. The dsh session log and Cairn's old
  // session metadata are not compatible enough to resume across this cutover.
  // Users start new Chat/Coding sessions after the migration.
  (db) => {
    db.exec("DELETE FROM chat_threads;");
    db.exec(`DELETE FROM ${sessionMetadataTable(db)};`);
  },

  // v52: Rename the now-empty pre-Cordis metadata tables. Historical migration
  // bodies remain unchanged; all current queries use the neutral names below.
  (db) => {
    if (tableExists(db, "pi_session_todos") && !tableExists(db, "session_todos")) db.exec("ALTER TABLE pi_session_todos RENAME TO session_todos");
    if (tableExists(db, "pi_agent_sessions") && !tableExists(db, "agent_session_metadata")) db.exec("ALTER TABLE pi_agent_sessions RENAME TO agent_session_metadata");
    db.exec("DROP INDEX IF EXISTS idx_pi_todos_session; DROP INDEX IF EXISTS idx_pi_sessions_project;");
    if (tableExists(db, "session_todos")) db.exec("CREATE INDEX IF NOT EXISTS idx_session_todos_session ON session_todos(session_id)");
    if (tableExists(db, "agent_session_metadata")) db.exec("CREATE INDEX IF NOT EXISTS idx_session_metadata_project ON agent_session_metadata(project_id)");
  },

  // v53: Neutral Cordis session profiles. This is deliberately separate from
  // the coding-session index: chat, coding, and automation-dev all need the
  // same durable identity for deterministic reopen/popout.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS session_profiles (
        session_id  TEXT PRIMARY KEY,
        profile     TEXT NOT NULL CHECK (profile IN ('chat', 'coding', 'automation-dev')),
        workspace_id TEXT,
        project_id  TEXT,
        cwd         TEXT,
        updated_at  TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_session_profiles_updated ON session_profiles(updated_at);
    `);
  },

  // v54: Workspace-persistent approval grants ("Always allow").
  // Each row is a single tool (and, for bash, an exact canonical command) the
  // user marked "Always allow" for a workspace. Mirrors automation standing
  // rules (target-aware, deduped by tool+target, exec refuses wildcard) but
  // scoped to a workspace rather than to one automation. The next session in
  // the same workspace auto-allows it — no re-ask. Intentionally NOT synced
  // (not in SYNCABLE_TABLES): a trust decision made on one device must not
  // silently apply on another.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS approval_grants (
        id           TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        tool         TEXT NOT NULL,
        target       TEXT,
        created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        UNIQUE(workspace_id, tool, target)
      );
      CREATE INDEX IF NOT EXISTS idx_approval_grants_workspace ON approval_grants(workspace_id);
    `);
  },

  // v55: Dev-only dsh-path routing flag for MCP servers (parity-spike
  // dogfooding). Toggled from ToolsSettings (dev builds only); the turn
  // bootstrap routes flagged servers through dsh-mcp-client behind the
  // identical tool/approval surface, with automatic fallback on mismatch.
  (db) => {
    const cols = db.prepare("PRAGMA table_info(mcp_servers)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "dsh_path")) {
      db.exec("ALTER TABLE mcp_servers ADD COLUMN dsh_path INTEGER NOT NULL DEFAULT 0");
    }
  },

  // v56: change_feed — a trigger-maintained log of which UI-visible rows
  // changed, from ANY writer (Electron main, standalone cairn-mcp, sync engine,
  // file watcher). The renderer reads it from a cursor to apply just the
  // changeset instead of re-reading the full snapshot on every db:changed, and
  // the WAL poller uses its head to ignore writes to tables the UI never shows
  // (see electron/db/change-feed-queries.ts). Table lists are frozen here on
  // purpose — a later table joins the feed via its own migration.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS change_feed (
        seq       INTEGER PRIMARY KEY AUTOINCREMENT,
        entity    TEXT NOT NULL,
        entity_id TEXT NOT NULL DEFAULT ''
      );
    `);
    // Snapshot tables: one row per changed id (the renderer refetches by id).
    for (const t of ["workspaces", "projects", "board_columns", "tags", "notes", "task_cards"]) {
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS trg_feed_${t}_ins AFTER INSERT ON ${t}
        BEGIN INSERT INTO change_feed (entity, entity_id) VALUES ('${t}', NEW.id); END;
        CREATE TRIGGER IF NOT EXISTS trg_feed_${t}_upd AFTER UPDATE ON ${t}
        BEGIN INSERT INTO change_feed (entity, entity_id) VALUES ('${t}', NEW.id); END;
        CREATE TRIGGER IF NOT EXISTS trg_feed_${t}_del AFTER DELETE ON ${t}
        BEGIN INSERT INTO change_feed (entity, entity_id) VALUES ('${t}', OLD.id); END;
      `);
    }
    // Signal tables: listeners only need "touched", and these churn in bursts
    // (flow node drags, relationship recomputes upserting thousands of rows).
    // Replace the newest feed row when it is already this table's marker, so a
    // burst stays one row while the head (AUTOINCREMENT) still advances.
    for (const t of ["idea_flows", "idea_flow_nodes", "idea_flow_edges", "relationship_cache"]) {
      const body = `
          DELETE FROM change_feed WHERE seq = (SELECT MAX(seq) FROM change_feed) AND entity = '${t}';
          INSERT INTO change_feed (entity) VALUES ('${t}');`;
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS trg_feed_${t}_ins AFTER INSERT ON ${t} BEGIN ${body} END;
        CREATE TRIGGER IF NOT EXISTS trg_feed_${t}_upd AFTER UPDATE ON ${t} BEGIN ${body} END;
        CREATE TRIGGER IF NOT EXISTS trg_feed_${t}_del AFTER DELETE ON ${t} BEGIN ${body} END;
      `);
    }
  },

  // v57: note_change_base — the "what's new" baseline. When any writer (MCP,
  // AI chat, sync, file watcher…) changes a note's body, keep the body as it
  // was BEFORE the first unseen change (only the earliest is kept).
  // The renderer diffs it against the current body when the note is opened,
  // then clears it. The user's own edits discard what they create (see the
  // write observer in main.ts). Persisted, so it also covers edits made while
  // the app was closed and survives restarts — and the renderer no longer
  // needs every body in memory to notice changes.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS note_change_base (
        note_id          TEXT NOT NULL UNIQUE,
        previous_content TEXT NOT NULL,
        changed_at       TEXT NOT NULL
      );
      -- Guarded by NOT EXISTS rather than INSERT OR IGNORE: an outer
      -- statement's conflict clause (e.g. the sync engine's writes) overrides
      -- the one inside a trigger body, so OR IGNORE alone can still throw.
      CREATE TRIGGER IF NOT EXISTS trg_note_change_base AFTER UPDATE OF content ON notes
      WHEN OLD.content IS NOT NEW.content AND OLD.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM note_change_base WHERE note_id = OLD.id)
      BEGIN
        INSERT INTO note_change_base (note_id, previous_content, changed_at)
        VALUES (OLD.id, COALESCE(OLD.content, ''), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
      END;
    `);
  },

  // v58: task_cards.completed_at — when a card entered a `done`-type column
  // (cleared when it leaves). Maintained by triggers so every writer — renderer
  // IPC, cairn-mcp, the sync engine applying a peer's move, the file watcher —
  // stamps it identically. A peer that already carries completed_at keeps its
  // value (COALESCE); mobile, which doesn't know the column, gets it stamped on
  // apply. Existing done cards are backfilled from updated_at (best estimate).
  (db) => {
    const cols = db.prepare("PRAGMA table_info(task_cards)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "completed_at")) {
      db.exec("ALTER TABLE task_cards ADD COLUMN completed_at TEXT");
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_cards_completed_at ON task_cards(completed_at);
      UPDATE task_cards SET completed_at = updated_at
      WHERE completed_at IS NULL
        AND column_id IN (SELECT id FROM board_columns WHERE type = 'done');

      CREATE TRIGGER IF NOT EXISTS trg_cards_completed_ins AFTER INSERT ON task_cards
      WHEN NEW.completed_at IS NULL
        AND (SELECT type FROM board_columns WHERE id = NEW.column_id) = 'done'
      BEGIN
        UPDATE task_cards SET completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
      END;

      CREATE TRIGGER IF NOT EXISTS trg_cards_completed_upd AFTER UPDATE OF column_id ON task_cards
      WHEN OLD.column_id IS NOT NEW.column_id
      BEGIN
        UPDATE task_cards SET completed_at = CASE
          WHEN (SELECT type FROM board_columns WHERE id = NEW.column_id) = 'done'
            THEN COALESCE(NEW.completed_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
          ELSE NULL
        END
        WHERE id = NEW.id;
      END;
    `);
  },

  // v59: app_kv — small per-workspace settings that belong with the workspace
  // DB (both the app and the standalone cairn-mcp read it), e.g. the daily
  // automation budget. Not synced: a spend limit is a per-device decision.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS app_kv (
        key        TEXT PRIMARY KEY,
        value      TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
  },

  // v60: NOT NULL on every text primary key. SQLite lets NULL into a
  // non-INTEGER primary key, so a create that forgot its id (Idea Flow's
  // promote-to-task, fixed in #194) could save a row nobody can address.
  // Each table is rebuilt in its own savepoint; one that can't be rebuilt is
  // left as it was rather than blocking startup.
  withForeignKeysOff((db) => {
    for (const { table, columns } of nullablePrimaryKeys(db)) {
      try {
        const { repaired, dropped } = db.transaction(() => rebuildWithNotNullPrimaryKey(db, table, columns))();
        if (repaired > 0) console.warn(`[schema] v60: gave ${repaired} ${table} row(s) with a NULL primary key a new id`);
        if (dropped > 0) console.warn(`[schema] v60: dropped ${dropped} ${table} row(s) with a NULL composite key`);
      } catch (err) {
        console.warn(`[schema] v60: left ${table} unchanged:`, err);
      }
    }
  }),
  // v61: put cards back on their own project's board. update_task and
  // create_task (MCP) accepted a column from another project, which filed a
  // card under one project while it sat in another's column, so neither board
  // showed it. Move each such live card into its own project's column of the
  // same type (else the first column), at the end. A card whose column row is
  // missing entirely is left alone: that can be a sync still in progress, and
  // moving it would overwrite its real column. A plain UPDATE, so the
  // change feed and Device Sync carry the fix to other windows and devices.
  (db) => {
    const stray = db.prepare(`
      SELECT c.id, c.project_id, col.type AS column_type
      FROM task_cards c
      JOIN board_columns col ON col.id = c.column_id
      WHERE c.deleted_at IS NULL AND (col.deleted_at IS NOT NULL OR col.project_id <> c.project_id)
    `).all() as Array<{ id: string; project_id: string; column_type: string | null }>;
    const columnsOf = db.prepare(
      `SELECT id, type FROM board_columns WHERE project_id = ? AND deleted_at IS NULL ORDER BY "order", created_at`,
    );
    const lastOrder = db.prepare(`SELECT MAX("order") AS n FROM task_cards WHERE column_id = ? AND deleted_at IS NULL`);
    const move = db.prepare(
      `UPDATE task_cards SET column_id = ?, "order" = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
    );
    let moved = 0;
    for (const card of stray) {
      const columns = columnsOf.all(card.project_id) as Array<{ id: string; type: string }>;
      const target = columns.find((c) => c.type === card.column_type) ?? columns[0];
      if (!target) continue; // the card's project has no board; nothing to put it in
      const { n } = lastOrder.get(target.id) as { n: number | null };
      move.run(target.id, (n ?? -1) + 1, new Date().toISOString(), card.id);
      moved++;
    }
    if (moved > 0) console.warn(`[schema] v61: moved ${moved} card(s) back onto their own project's board`);
    if (moved < stray.length) console.warn(`[schema] v61: ${stray.length - moved} card(s) have no column in their own project`);
  },

  // v62: attachment manifest (Device Sync, protocol 4). One row per (content
  // hash, embed name) so a peer that receives `![[photo.png]]` in a note can map
  // the name to the content-addressed blob in the sync folder
  // (shared/sync/attachments.ts). The bytes themselves never enter the oplog.
  // Syncable like every other table: hlc/deleted_at plus the standard capture
  // triggers. No FK to workspaces so replay order can never reject a row.
  // Rows are registered by electron/sync/attachments.ts during each sync tick,
  // which also covers pre-existing images (first scan walks every note).
  (db) => {
    const suppressGuard = `(SELECT COALESCE((SELECT value FROM sync_state WHERE key='suppress'),'0')) = '0'`;
    db.exec(`
      CREATE TABLE IF NOT EXISTS attachments (
        id           TEXT NOT NULL PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        hash         TEXT NOT NULL,
        name         TEXT NOT NULL,
        ext          TEXT NOT NULL,
        size         INTEGER NOT NULL DEFAULT 0,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL,
        hlc          TEXT,
        deleted_at   TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_attachments_name ON attachments(workspace_id, name);

      CREATE TRIGGER IF NOT EXISTS trg_sync_attachments_ins AFTER INSERT ON attachments
      WHEN ${suppressGuard}
      BEGIN
        INSERT INTO sync_pending (entity, entity_id, op) VALUES ('attachments', NEW.id, 'put');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_sync_attachments_upd AFTER UPDATE ON attachments
      WHEN ${suppressGuard}
      BEGIN
        INSERT INTO sync_pending (entity, entity_id, op)
        VALUES ('attachments', NEW.id, CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'put' END);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_sync_attachments_del AFTER DELETE ON attachments
      WHEN ${suppressGuard}
      BEGIN
        INSERT INTO sync_pending (entity, entity_id, op) VALUES ('attachments', OLD.id, 'delete');
      END;
    `);
  },

  // v63: FTS5 task search (tasks_fts). The base schema creates it for fresh
  // installs; an existing install gets the table + triggers here, and 'rebuild'
  // (re)indexes every row from task_cards — idempotent, so it is safe whether
  // or not the base schema already created the table this startup.
  (db) => {
    db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS tasks_fts USING fts5(
        title,
        description,
        content='task_cards',
        content_rowid='rowid',
        tokenize='unicode61'
      );
      CREATE TRIGGER IF NOT EXISTS trg_tasks_fts_ai AFTER INSERT ON task_cards BEGIN
        INSERT INTO tasks_fts(rowid, title, description) VALUES (new.rowid, new.title, coalesce(new.description, ''));
      END;
      CREATE TRIGGER IF NOT EXISTS trg_tasks_fts_ad AFTER DELETE ON task_cards BEGIN
        INSERT INTO tasks_fts(tasks_fts, rowid, title, description) VALUES ('delete', old.rowid, old.title, coalesce(old.description, ''));
      END;
      CREATE TRIGGER IF NOT EXISTS trg_tasks_fts_au AFTER UPDATE OF title, description ON task_cards BEGIN
        INSERT INTO tasks_fts(tasks_fts, rowid, title, description) VALUES ('delete', old.rowid, old.title, coalesce(old.description, ''));
        INSERT INTO tasks_fts(rowid, title, description) VALUES (new.rowid, new.title, coalesce(new.description, ''));
      END;
    `);
    db.prepare("INSERT INTO tasks_fts(tasks_fts) VALUES ('rebuild')").run();
  },

  // v64: local stdio MCP servers. Adds command/args/env/cwd to mcp_servers;
  // base_url stays NOT NULL (stdio rows store ''). Existing remote rows keep
  // working unchanged. ensureColumns() below repeats the guards for DBs whose
  // user_version already advanced past this index.
  (db) => {
    const cols = db.prepare("PRAGMA table_info(mcp_servers)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "command")) {
      db.exec("ALTER TABLE mcp_servers ADD COLUMN command TEXT");
    }
    if (!cols.some((c) => c.name === "args")) {
      db.exec("ALTER TABLE mcp_servers ADD COLUMN args TEXT NOT NULL DEFAULT '[]'");
    }
    if (!cols.some((c) => c.name === "env")) {
      db.exec("ALTER TABLE mcp_servers ADD COLUMN env TEXT NOT NULL DEFAULT '{}'");
    }
    if (!cols.some((c) => c.name === "cwd")) {
      db.exec("ALTER TABLE mcp_servers ADD COLUMN cwd TEXT");
    }
  },

  // v65: semantic index of past chat / coding sessions. One row per exchange
  // (a user message and the replies up to the next one). Only vectors are kept:
  // the text stays in the session log, which is where hits are read back from.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS session_embeddings (
        session_id    TEXT NOT NULL,
        chunk_idx     INTEGER NOT NULL,
        workspace_id  TEXT NOT NULL,
        model         TEXT NOT NULL,
        content_hash  TEXT NOT NULL,
        vector        TEXT NOT NULL,
        embedded_at   TEXT NOT NULL,
        PRIMARY KEY (session_id, chunk_idx)
      );
      CREATE INDEX IF NOT EXISTS idx_session_emb_ws ON session_embeddings(workspace_id, model);
    `);
  },

  // v66: People layer schema (docs/plans/people-layer.md, W1; sync protocol 5).
  // Five synced tables (DDL shared with mobile in shared/sync/people-schema.ts)
  // with the standard capture triggers, two synced columns on notes and
  // task_cards, and two device-local tables: the read-time profile cache
  // (Slack title/timezone/status, never copied into synced data) and the index
  // of checklist lines rebuilt from note bodies. Nothing writes these until the
  // `people` flag is on; shipping the tables first means every device knows
  // them before the first row is synced.
  (db) => {
    db.exec(PEOPLE_SYNC_TABLES_SQL);
    for (const { table, column, ddl } of PEOPLE_ADDED_COLUMNS) {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
      if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    }
    const suppressGuard = `(SELECT COALESCE((SELECT value FROM sync_state WHERE key='suppress'),'0')) = '0'`;
    for (const t of PEOPLE_SYNC_TABLES) {
      db.exec(`
        CREATE TRIGGER IF NOT EXISTS trg_sync_${t}_ins AFTER INSERT ON ${t}
        WHEN ${suppressGuard}
        BEGIN
          INSERT INTO sync_pending (entity, entity_id, op) VALUES ('${t}', NEW.id, 'put');
        END;

        CREATE TRIGGER IF NOT EXISTS trg_sync_${t}_upd AFTER UPDATE ON ${t}
        WHEN ${suppressGuard}
        BEGIN
          INSERT INTO sync_pending (entity, entity_id, op)
          VALUES ('${t}', NEW.id, CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'put' END);
        END;

        CREATE TRIGGER IF NOT EXISTS trg_sync_${t}_del AFTER DELETE ON ${t}
        WHEN ${suppressGuard}
        BEGIN
          INSERT INTO sync_pending (entity, entity_id, op) VALUES ('${t}', OLD.id, 'delete');
        END;
      `);
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_notes_meeting ON notes(meeting_id);
      CREATE INDEX IF NOT EXISTS idx_cards_owner ON task_cards(owner_person_id);

      CREATE TABLE IF NOT EXISTS person_profile_cache (
        person_id  TEXT NOT NULL PRIMARY KEY,
        source     TEXT NOT NULL,
        payload    TEXT NOT NULL,
        fetched_at TEXT NOT NULL,
        error      TEXT
      );

      CREATE TABLE IF NOT EXISTS note_action_items (
        note_id         TEXT NOT NULL,
        line_key        TEXT NOT NULL,
        owner_text      TEXT,
        owner_person_id TEXT,
        text            TEXT NOT NULL,
        done            INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (note_id, line_key)
      );
      CREATE INDEX IF NOT EXISTS idx_action_items_owner ON note_action_items(owner_person_id);
    `);
  },

  // v67: meeting_attendees.sources (sync protocol 6). Per-source claims on a
  // person at a meeting, so one source dropping them can't remove attendance
  // another still asserts. Fresh databases get the column from the v66 DDL;
  // this adds it to v66 databases and seeds it from `source`. No attendee rows
  // exist outside development databases (nothing writes them until launch).
  (db) => {
    const cols = db.prepare("PRAGMA table_info(meeting_attendees)").all() as { name: string }[];
    if (!cols.some((c) => c.name === "sources")) {
      db.exec("ALTER TABLE meeting_attendees ADD COLUMN sources TEXT NOT NULL DEFAULT '{}'");
    }
    db.exec("UPDATE meeting_attendees SET sources = json_object(source, json_object('on', json('true'), 'at', updated_at)) WHERE sources = '{}' OR sources = '[]'");
  },

  // v68: teams (sync protocol 7), what you know about a team beyond its name.
  // Fresh databases get it from the v66 DDL (PEOPLE_SYNC_TABLES_SQL includes
  // it); this adds the table and its capture triggers to v66+ databases. No
  // rows to stage: nothing wrote teams before this migration.
  (db) => {
    db.exec(TEAMS_SYNC_TABLE_SQL);
    const suppressGuard = `(SELECT COALESCE((SELECT value FROM sync_state WHERE key='suppress'),'0')) = '0'`;
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS trg_sync_teams_ins AFTER INSERT ON teams
      WHEN ${suppressGuard}
      BEGIN
        INSERT INTO sync_pending (entity, entity_id, op) VALUES ('teams', NEW.id, 'put');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_sync_teams_upd AFTER UPDATE ON teams
      WHEN ${suppressGuard}
      BEGIN
        INSERT INTO sync_pending (entity, entity_id, op)
        VALUES ('teams', NEW.id, CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'put' END);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_sync_teams_del AFTER DELETE ON teams
      WHEN ${suppressGuard}
      BEGIN
        INSERT INTO sync_pending (entity, entity_id, op) VALUES ('teams', OLD.id, 'delete');
      END;
    `);
  },

  // v69: team memberships and team kinds (sync protocol 7). Fresh databases
  // get both from the v66 DDL; this adds them to v68 databases, with capture
  // triggers. Then, once, every person's free-text `people.team` becomes a
  // membership of a team row, and relationship chips that describe structure
  // ("manager", "direct report") become edges to you
  // (shared/people/adopt.ts). The new rows go through the triggers, so they
  // sync; their ids come from the data, so two devices adopting the same
  // people write the same rows.
  (db) => {
    const teamCols = db.prepare("PRAGMA table_info(teams)").all() as { name: string }[];
    if (!teamCols.some((c) => c.name === "kind")) db.exec("ALTER TABLE teams ADD COLUMN kind TEXT NOT NULL DEFAULT 'team'");
    db.exec(TEAM_MEMBERSHIPS_SYNC_TABLE_SQL);
    const suppressGuard = `(SELECT COALESCE((SELECT value FROM sync_state WHERE key='suppress'),'0')) = '0'`;
    db.exec(`
      CREATE TRIGGER IF NOT EXISTS trg_sync_team_memberships_ins AFTER INSERT ON team_memberships
      WHEN ${suppressGuard}
      BEGIN
        INSERT INTO sync_pending (entity, entity_id, op) VALUES ('team_memberships', NEW.id, 'put');
      END;

      CREATE TRIGGER IF NOT EXISTS trg_sync_team_memberships_upd AFTER UPDATE ON team_memberships
      WHEN ${suppressGuard}
      BEGIN
        INSERT INTO sync_pending (entity, entity_id, op)
        VALUES ('team_memberships', NEW.id, CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'put' END);
      END;

      CREATE TRIGGER IF NOT EXISTS trg_sync_team_memberships_del AFTER DELETE ON team_memberships
      WHEN ${suppressGuard}
      BEGIN
        INSERT INTO sync_pending (entity, entity_id, op) VALUES ('team_memberships', OLD.id, 'delete');
      END;
    `);
    adoptPeopleStructure(db);
  },

  // v70: codebase map (docs/plans/codebase-map.md). Each indexed file's raw
  // import specifiers (resolved to files when the map is built), its line count
  // and a shape hash (its symbols' kinds, names and signatures), plus the
  // descriptions agents and people write for parts and files. Local only: none
  // of these tables sync.
  (db) => {
    const fileCols = db.prepare("PRAGMA table_info(codebase_files)").all() as { name: string }[];
    if (!fileCols.some((c) => c.name === "line_count")) db.exec("ALTER TABLE codebase_files ADD COLUMN line_count INTEGER NOT NULL DEFAULT 0");
    if (!fileCols.some((c) => c.name === "shape_hash")) db.exec("ALTER TABLE codebase_files ADD COLUMN shape_hash TEXT");
    db.exec(`
      CREATE TABLE IF NOT EXISTS codebase_imports (
        file_id    TEXT NOT NULL REFERENCES codebase_files(id) ON DELETE CASCADE,
        specifier  TEXT NOT NULL,
        PRIMARY KEY (file_id, specifier)
      );

      CREATE TABLE IF NOT EXISTS codebase_annotations (
        root_path   TEXT NOT NULL,
        target_kind TEXT NOT NULL CHECK (target_kind IN ('part', 'file')),
        target      TEXT NOT NULL,
        name        TEXT,
        summary     TEXT NOT NULL,
        shape_hash  TEXT,
        source      TEXT NOT NULL DEFAULT 'agent' CHECK (source IN ('agent', 'user')),
        updated_at  TEXT NOT NULL,
        PRIMARY KEY (root_path, target_kind, target)
      );
    `);
  },

  // v71: topic groups for a project's conversations (electron/lib/session-groups.ts).
  // A group is a cluster of session vectors; a member row with no group_id is a
  // session that fit no group ("Other"). `pending` marks sessions that arrived
  // after the last full clustering and fit nowhere: enough of them triggers a
  // regroup. Local only: none of these tables sync.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS session_groups (
        id           TEXT NOT NULL PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        project_id   TEXT NOT NULL,
        model        TEXT NOT NULL,
        name         TEXT NOT NULL,
        name_source  TEXT NOT NULL DEFAULT 'auto' CHECK (name_source IN ('auto', 'user')),
        centroid     TEXT NOT NULL,
        updated_at   TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_session_groups_scope ON session_groups(workspace_id, project_id, model);

      CREATE TABLE IF NOT EXISTS session_group_members (
        session_id   TEXT NOT NULL,
        workspace_id TEXT NOT NULL,
        project_id   TEXT NOT NULL,
        model        TEXT NOT NULL,
        group_id     TEXT REFERENCES session_groups(id) ON DELETE SET NULL,
        pending      INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (session_id, model)
      );
      CREATE INDEX IF NOT EXISTS idx_session_group_members_scope ON session_group_members(workspace_id, project_id, model);
    `);
  },

  // v72: agent_session_metadata.forked_from — the session a fork was copied from
  // (`chat-<threadId>` or a coding session id), so a chat can link to the agent
  // session that continued it and the agent session back. NULL when not a fork.
  (db) => {
    const table = sessionMetadataTable(db);
    if (!tableExists(db, table)) return;
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === "forked_from")) db.exec(`ALTER TABLE ${table} ADD COLUMN forked_from TEXT`);
  },

  // v73: session_worktrees — an agent session that runs in its own git worktree
  // (a branch checked out in a folder of its own). Written by the main process
  // only: these folders count as code directories for file and git access.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS session_worktrees (
        session_id   TEXT NOT NULL PRIMARY KEY,
        path         TEXT NOT NULL,
        branch       TEXT NOT NULL,
        base_branch  TEXT,
        base_commit  TEXT NOT NULL,
        repo_dir     TEXT NOT NULL,
        created_at   TEXT NOT NULL
      );
    `);
  },
];

export function applySchema(db: Database.Database): void {
  // PRAGMA foreign_keys must be set per connection — do it first, before exec.
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA_SQL);
  runMigrations(db);
  ensureColumns(db);
}

/**
 * Idempotent, version-independent column guards. Migrations only run for
 * `user_version` values below MIGRATIONS.length, so a DB whose user_version was
 * already advanced past a migration index (e.g. by an interim/renumbered build)
 * can miss a column even though its version looks current. This defensively
 * ensures late-added columns exist on every connection, regardless of version.
 * Each check is a no-op once the column is present.
 */
function ensureColumns(db: Database.Database): void {
  const ensure = (table: string, column: string, ddl: string) => {
    try {
      const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
      if (cols.length > 0 && !cols.some((c) => c.name === column)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
      }
    } catch {
      /* table may not exist on some connections — safe to skip */
    }
  };
  ensure("chat_threads", "use_subagents", "use_subagents INTEGER NOT NULL DEFAULT 0");
  ensure("chat_messages", "subagents", "subagents TEXT");
  ensure("chat_messages", "reasoning_summary", "reasoning_summary TEXT");
  ensure("chat_messages", "reasoning_items", "reasoning_items TEXT");
  ensure("chat_messages", "reasoning_field", "reasoning_field TEXT");
  ensure("chat_messages", "reasoning_model", "reasoning_model TEXT");
  ensure("automations", "approval_mode", "approval_mode TEXT NOT NULL DEFAULT 'auto'");
  ensure("automations", "active_hours_start", "active_hours_start TEXT");
  ensure("automations", "active_hours_end", "active_hours_end TEXT");
  ensure("automations", "requires", "requires TEXT");
  ensure("automations", "env", "env TEXT");
  ensure("automation_runs", "run_dir", "run_dir TEXT");
  ensure("agent_session_metadata", "role", "role TEXT NOT NULL DEFAULT 'default'");
  ensure("agent_session_metadata", "plan_content", "plan_content TEXT");
  ensure("agent_session_metadata", "forked_from", "forked_from TEXT");
  ensure("mcp_notifications", "target_type", "target_type TEXT");
  ensure("mcp_notifications", "target_id", "target_id TEXT");
  ensure("custom_services", "auth_mode", "auth_mode TEXT NOT NULL DEFAULT 'none'");
  ensure("custom_services", "oauth_config", "oauth_config TEXT");
  // Multi-operation services: baseUrl + operations[] (JSON). Nullable — legacy
  // single-op rows leave them empty and use api_url/method/tool_definition.
  ensure("custom_services", "base_url", "base_url TEXT");
  ensure("custom_services", "operations", "operations TEXT");
  // Pre-registered OAuth client for MCP servers (v36) — late-added columns
  // survive even if a DB's user_version was advanced past the migration by an
  // interim build.
  ensure("mcp_servers", "oauth_client_id", "oauth_client_id TEXT");
  ensure("mcp_servers", "oauth_redirect_uri", "oauth_redirect_uri TEXT");
  ensure("mcp_servers", "oauth_client_id_required", "oauth_client_id_required INTEGER NOT NULL DEFAULT 0");
  // Per-connector tool-call timeout in seconds; NULL = the default.
  ensure("mcp_servers", "call_timeout_sec", "call_timeout_sec INTEGER");
  ensure("custom_services", "call_timeout_sec", "call_timeout_sec INTEGER");
  ensure("mcp_servers", "command", "command TEXT");
  ensure("mcp_servers", "args", "args TEXT NOT NULL DEFAULT '[]'");
  ensure("mcp_servers", "env", "env TEXT NOT NULL DEFAULT '{}'");
  ensure("mcp_servers", "cwd", "cwd TEXT");
  // v38 llm_usage — cost_estimated added after the initial table shipped in an
  // interim build; existing dev DBs get the column here, fresh ones from v38.
  ensure("llm_usage", "cost_estimated", "cost_estimated INTEGER NOT NULL DEFAULT 0");
  // Prompt-cache token counts (cache_read/cache_creation) added for cache-hit
  // tracking — additive, so a guard rather than a new migration is enough.
  ensure("llm_usage", "cache_read_tokens", "cache_read_tokens INTEGER NOT NULL DEFAULT 0");
  ensure("llm_usage", "cache_creation_tokens", "cache_creation_tokens INTEGER NOT NULL DEFAULT 0");
  // v66 people layer — columns on existing synced tables.
  for (const { table, column, ddl } of PEOPLE_ADDED_COLUMNS) ensure(table, column, ddl);
  // Project links (Confluence space, Slack channels…): a JSON array, synced as part of the row.
  ensure("projects", "links", "links TEXT NOT NULL DEFAULT '[]'");
}

/** Test hook: apply the base schema and migrations up to `version` only, to build an older DB. */
export function applySchemaThrough(db: Database.Database, version: number): void {
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA_SQL);
  runMigrations(db, version);
}

function runMigrations(db: Database.Database, through = MIGRATIONS.length): void {
  const currentVersion = (db.pragma("user_version", { simple: true }) as number) ?? 0;

  for (let i = currentVersion; i < through; i++) {
    const migrate = MIGRATIONS[i];
    const nextVersion = i + 1;
    const runMigration = db.transaction(() => {
      // With foreign keys off nothing stops a migration from orphaning rows, so
      // report any violations it adds (older ones, e.g. orphaned notes, predate it).
      const violations = () => (db.pragma("foreign_key_check") as unknown[]).length;
      const before = migrate.foreignKeysOff ? violations() : 0;
      migrate(db);
      if (migrate.foreignKeysOff) {
        const added = violations() - before;
        if (added > 0) console.warn(`[schema] v${nextVersion}: added ${added} foreign key violation(s)`);
      }
      db.pragma(`user_version = ${nextVersion}`);
    });
    if (migrate.foreignKeysOff) {
      db.pragma("foreign_keys = OFF");
      // The pragma is a silent no-op inside an open transaction.
      if (db.pragma("foreign_keys", { simple: true }) !== 0) {
        throw new Error(`migration v${nextVersion} needs foreign keys off; run applySchema outside a transaction`);
      }
    }
    try {
      runMigration();
    } finally {
      if (migrate.foreignKeysOff) db.pragma("foreign_keys = ON");
    }
  }
}
