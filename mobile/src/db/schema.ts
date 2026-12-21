/**
 * Mobile SQLite schema.
 *
 * The mobile app holds only the SYNCABLE subset of the desktop schema — it
 * receives all content via the sync oplog, so it does not need desktop-only
 * tables (embeddings, mcp_*, idea_flow_*, pi_agent_*, etc.).
 *
 * Every table already includes the sync columns (hlc, deleted_at) that the
 * desktop added in migrations v25/v26 — here they are part of the base schema
 * since the mobile DB is created fresh. Column names/types MUST match the
 * desktop exactly so oplog row snapshots apply cleanly.
 *
 * The sync engine tables (sync_oplog, sync_pending, sync_state) and capture
 * triggers mirror desktop migrations v25/v26.
 */

import { SYNCABLE_TABLES } from "@cairn/shared/sync/schema";
import { SYNC_ENGINE_TABLES_SQL, syncCaptureTriggersSql } from "@cairn/shared/sync/engine-schema";
import { PEOPLE_SYNC_TABLES_SQL } from "@cairn/shared/sync/people-schema";
import { NOTES_FTS_SQL } from "@cairn/shared/sql/notes-fts";

export const MOBILE_SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = OFF; -- sync applies rows in oplog order, not FK order

CREATE TABLE IF NOT EXISTS workspaces (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  icon        TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  archived_at TEXT,
  hlc         TEXT,
  deleted_at  TEXT
);

CREATE TABLE IF NOT EXISTS projects (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name         TEXT NOT NULL,
  description  TEXT,
  icon         TEXT,
  status       TEXT NOT NULL DEFAULT 'active',
  priority     TEXT NOT NULL DEFAULT 'medium',
  due_date     TEXT,
  tag_ids      TEXT NOT NULL DEFAULT '[]',
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  archived_at  TEXT,
  project_settings TEXT NOT NULL DEFAULT '{}',
  links            TEXT NOT NULL DEFAULT '[]',
  code_directory   TEXT,
  hlc          TEXT,
  deleted_at   TEXT
);

CREATE TABLE IF NOT EXISTS board_columns (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  name         TEXT NOT NULL,
  type         TEXT NOT NULL DEFAULT 'custom',
  "order"      INTEGER NOT NULL DEFAULT 0,
  card_limit   INTEGER,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  hlc          TEXT,
  deleted_at   TEXT
);

CREATE TABLE IF NOT EXISTS tags (
  id           TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name         TEXT NOT NULL,
  color        TEXT NOT NULL DEFAULT '#6366f1',
  created_at   TEXT,
  updated_at   TEXT,
  hlc          TEXT,
  deleted_at   TEXT
);

CREATE TABLE IF NOT EXISTS notes (
  id               TEXT PRIMARY KEY,
  project_id       TEXT NOT NULL,
  workspace_id     TEXT NOT NULL,
  title            TEXT NOT NULL,
  content          TEXT,
  tag_ids          TEXT NOT NULL DEFAULT '[]',
  linked_note_ids  TEXT NOT NULL DEFAULT '[]',
  linked_card_ids  TEXT NOT NULL DEFAULT '[]',
  is_pinned        INTEGER NOT NULL DEFAULT 0,
  type             TEXT NOT NULL DEFAULT 'note',
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  archived_at      TEXT,
  folder           TEXT NOT NULL DEFAULT '',
  version          INTEGER NOT NULL DEFAULT 0,
  hlc              TEXT,
  deleted_at       TEXT,
  meeting_id       TEXT
);

CREATE TABLE IF NOT EXISTS task_cards (
  id               TEXT PRIMARY KEY,
  column_id        TEXT NOT NULL,
  project_id       TEXT NOT NULL,
  workspace_id     TEXT NOT NULL,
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
  archived_at      TEXT,
  blocked_by_ids   TEXT NOT NULL DEFAULT '[]',
  version          INTEGER NOT NULL DEFAULT 0,
  hlc              TEXT,
  deleted_at       TEXT,
  owner_person_id  TEXT
);

-- People layer tables (synced; DDL shared with desktop so columns match).
${PEOPLE_SYNC_TABLES_SQL}

-- Single-row writing-style table, synced from desktop (id is the fixed
-- constant 'global'). Columns match desktop's user_style exactly. Captured by
-- the auto-generated trigger once listed in SYNCABLE_TABLES.
CREATE TABLE IF NOT EXISTS user_style (
  id           TEXT PRIMARY KEY,
  persona_json TEXT,
  full_guide   TEXT,
  cheatsheet   TEXT,
  source       TEXT NOT NULL DEFAULT 'none',
  updated_at   TEXT NOT NULL,
  hlc          TEXT,
  deleted_at   TEXT
);

-- Attachment manifest, synced from desktop (one row per content hash + embed
-- name; see shared/sync/attachments.ts). The bytes live in the iCloud sync
-- folder under blobs-<workspaceId>/<hash>.<ext>, never in the DB.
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

CREATE TABLE IF NOT EXISTS chat_threads (
  id           TEXT PRIMARY KEY,
  scope        TEXT NOT NULL DEFAULT 'workspace',
  workspace_id TEXT NOT NULL,
  project_id   TEXT,
  title        TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  hlc          TEXT,
  deleted_at   TEXT
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id           TEXT PRIMARY KEY,
  thread_id    TEXT NOT NULL,
  role         TEXT NOT NULL,
  content      TEXT NOT NULL,
  context_refs TEXT,
  created_at   TEXT NOT NULL,
  tool_calls   TEXT,
  reasoning    TEXT,
  hlc          TEXT,
  deleted_at   TEXT
);

CREATE INDEX IF NOT EXISTS idx_notes_project   ON notes(project_id);
CREATE INDEX IF NOT EXISTS idx_notes_workspace ON notes(workspace_id);
CREATE INDEX IF NOT EXISTS idx_cards_column    ON task_cards(column_id);
CREATE INDEX IF NOT EXISTS idx_cards_project   ON task_cards(project_id);
CREATE INDEX IF NOT EXISTS idx_columns_project ON board_columns(project_id);

-- Full-text search over note title + body (shared with desktop).
${NOTES_FTS_SQL}

-- Local-only chat log. Deliberately SEPARATE from the synced chat_threads/
-- chat_messages tables and has NO capture trigger, so mobile chat history stays
-- entirely on-device and never publishes to (or receives from) the sync folder.
-- role: 'user' | 'assistant'. images/tools are JSON blobs for UI restore.
CREATE TABLE IF NOT EXISTS chat_local (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  role       TEXT NOT NULL,
  content    TEXT NOT NULL DEFAULT '',
  images     TEXT,
  tools      TEXT,
  created_at TEXT NOT NULL
);

-- Local-only chat token/cost history for the Usage screen. NO capture trigger,
-- so it never syncs. One row per chat turn that reported usage. estimated
-- marks cost derived client-side (models.dev) when the provider reported none.
CREATE TABLE IF NOT EXISTS chat_usage (
  seq               INTEGER PRIMARY KEY AUTOINCREMENT,
  prompt_tokens     INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  reasoning_tokens  INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd          REAL,
  estimated         INTEGER NOT NULL DEFAULT 0,
  provider          TEXT NOT NULL DEFAULT '',
  model             TEXT NOT NULL DEFAULT '',
  created_at        TEXT NOT NULL
);

-- Local-only, on-device app settings (key/value). NO capture trigger, so it
-- never publishes to or pulls from the sync folder. Holds non-secret AI config
-- (OpenAI-compatible base URL, model). Secrets like the API key live in
-- expo-secure-store (keychain), NOT here.
CREATE TABLE IF NOT EXISTS app_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Local-only on-device semantic-search index. NO capture trigger, so it never
-- publishes to or pulls from the sync folder. Vectors are produced by Apple's
-- NLContextualEmbedding (see modules/apple-embeddings) and live in Apple's own
-- embedding space — they are NOT interchangeable with desktop bge-small
-- embeddings, so each device builds and queries its own index. One row per
-- markdown section (mirrors desktop's note_embeddings section shape).
--   model        : "<modelIdentifier>@<revision>:<dim>" — invalidation key.
--   content_hash : sha256-ish digest of the embedded section text (skip re-embed
--                  when unchanged).
--   vector       : JSON-serialised number[] (L2-normalised), sqlite-vec-swappable
--                  later if we ever want an ANN index.
-- ON DELETE CASCADE isn't declared because foreign_keys is OFF (see top); the
-- reindex/prune path deletes rows for removed notes explicitly.
CREATE TABLE IF NOT EXISTS note_embeddings (
  note_id       TEXT NOT NULL,
  section_idx   INTEGER NOT NULL DEFAULT 0,
  workspace_id  TEXT NOT NULL DEFAULT '',
  model         TEXT NOT NULL DEFAULT '',
  section_title TEXT NOT NULL DEFAULT '',
  content_hash  TEXT NOT NULL DEFAULT '',
  vector        TEXT NOT NULL DEFAULT '[]',
  embedded_at   TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (note_id, section_idx)
);
CREATE INDEX IF NOT EXISTS idx_note_emb_note ON note_embeddings(note_id);

-- Task-card embeddings — parallel to note_embeddings, keyed by card_id. Local
-- only (no capture trigger). Mirrors desktop's task_embeddings.
CREATE TABLE IF NOT EXISTS task_embeddings (
  card_id       TEXT NOT NULL,
  section_idx   INTEGER NOT NULL DEFAULT 0,
  workspace_id  TEXT NOT NULL DEFAULT '',
  model         TEXT NOT NULL DEFAULT '',
  section_title TEXT NOT NULL DEFAULT '',
  content_hash  TEXT NOT NULL DEFAULT '',
  vector        TEXT NOT NULL DEFAULT '[]',
  embedded_at   TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (card_id, section_idx)
);
CREATE INDEX IF NOT EXISTS idx_task_emb_card ON task_embeddings(card_id);
CREATE INDEX IF NOT EXISTS idx_task_emb_ws ON task_embeddings(workspace_id);

-- Sync engine storage (shared with desktop).
${SYNC_ENGINE_TABLES_SQL}
`;

/**
 * Capture triggers for every replicated table. Shared with desktop so the two
 * schemas can't drift; the table list is the single source of "what syncs".
 */
export const MOBILE_TRIGGERS_SQL = syncCaptureTriggersSql(SYNCABLE_TABLES);
