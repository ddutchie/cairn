/**
 * Mobile schema migrations.
 *
 * The base schema (schema.ts) is create-if-not-exists, which can't evolve an
 * existing install. This adds a versioned path: `PRAGMA user_version` tracks the
 * applied version, and any migration whose index is above it runs in order.
 *
 * To evolve the schema: bump nothing by hand — just append an entry to
 * MIGRATIONS. Each entry runs exactly once per device, in order. Keep them
 * idempotent where cheap (IF NOT EXISTS) so a partially-applied upgrade is safe.
 */

import type * as SQLite from "expo-sqlite";
import { PEOPLE_ADDED_COLUMNS, PEOPLE_SYNC_TABLES_SQL, TEAM_MEMBERSHIPS_SYNC_TABLE_SQL, TEAMS_SYNC_TABLE_SQL } from "@cairn/shared/sync/people-schema";
import { adoptPeopleStructure } from "@cairn/shared/people/adopt";
import { createExpoSyncDb } from "./expo-sync-db";
import { MOBILE_TRIGGERS_SQL } from "./schema";

/**
 * Ordered migrations. Index N (0-based) becomes user_version N+1 once applied.
 * v1 is implicitly the base schema (schema.ts) — start real migrations at the
 * next entry. NEVER edit or reorder existing entries; only append.
 */
const MIGRATIONS: ((db: SQLite.SQLiteDatabase) => void)[] = [
  // v2: local-only on-device semantic-search index (see schema.ts). No capture
  // trigger — never syncs. Fresh installs already have this from the base
  // schema; this back-fills existing installs.
  (db) =>
    db.execSync(`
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
    `),
  // v3: task-card embedding index (semantic task search). Fresh installs have it
  // from the base schema; this back-fills existing installs.
  (db) =>
    db.execSync(`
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
    `),
  // v4: stop syncing chat. chat_threads/chat_messages were wrongly part of the
  // synced set, so the desktop replicated every AI conversation into the oplog
  // and this device received + re-applied hundreds of chat puts on every sync
  // (mirrors desktop migration v28). Chat is online-only + device-local; mobile
  // already keeps its own local `chat_local` table. Drop the chat capture
  // triggers created from the old SYNCABLE_TABLES list and purge chat rows from
  // the sync buffers. The chat_threads/chat_messages tables (received from the
  // desktop) are left as-is; they're just no longer synced.
  (db) => {
    for (const t of ["chat_threads", "chat_messages"]) {
      db.execSync(`
        DROP TRIGGER IF EXISTS trg_sync_${t}_ins;
        DROP TRIGGER IF EXISTS trg_sync_${t}_upd;
        DROP TRIGGER IF EXISTS trg_sync_${t}_del;
        DELETE FROM sync_pending WHERE entity = '${t}';
        DELETE FROM sync_oplog WHERE entity = '${t}';
      `);
    }
  },
  // v5: Sync Phase 1 delete-wins metadata. Existing installs gain the durable
  // row metadata table and exact target-delete observations on oplog entries.
  (db) => {
    db.execSync(`
      CREATE TABLE IF NOT EXISTS sync_row_base (
        entity        TEXT NOT NULL,
        entity_id     TEXT NOT NULL,
        base_body     TEXT,
        delete_hlc    TEXT,
        delete_origin TEXT,
        put_hlc       TEXT,
        put_observed  TEXT,
        PRIMARY KEY (entity, entity_id)
      );
    `);
    const baseCols = db.getAllSync<{ name: string }>("PRAGMA table_info(sync_row_base)").map((c) => c.name);
    for (const [name, ddl] of [
      ["base_body", "base_body TEXT"],
      ["delete_hlc", "delete_hlc TEXT"],
      ["delete_origin", "delete_origin TEXT"],
      ["put_hlc", "put_hlc TEXT"],
      ["put_observed", "put_observed TEXT"],
    ] as const) {
      if (!baseCols.includes(name)) db.execSync(`ALTER TABLE sync_row_base ADD COLUMN ${ddl}`);
    }
    const oplogCols = db.getAllSync<{ name: string }>("PRAGMA table_info(sync_oplog)").map((c) => c.name);
    if (!oplogCols.includes("observed")) db.execSync("ALTER TABLE sync_oplog ADD COLUMN observed TEXT");
  },
  // v6: writing-style row, synced from desktop (get_user_writing_style tool in
  // mobile chat). Fresh installs have it from the base schema; this back-fills
  // existing installs. Capture triggers come free from SYNCABLE_TABLES.
  (db) =>
    db.execSync(`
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
    `),
  // v7: local-only chat token/cost history for the Usage screen (no capture
  // trigger — never syncs). Fresh installs have it from the base schema.
  (db) =>
    db.execSync(`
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
    `),
  // v8: FTS5 note search replaces the derived `content_text` column (matches
  // desktop migration v44). The base schema now creates notes_fts + triggers and
  // omits content_text, so fresh installs are correct. Existing installs get the
  // index back-filled from the rows already present (triggers only fire on new
  // writes) and the now-redundant content_text mirror dropped. This also removes
  // content_text from the synced oplog payload.
  (db) => {
    db.execSync(`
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
    db.execSync(
      "INSERT INTO notes_fts(rowid, title, content) SELECT rowid, title, coalesce(content, '') FROM notes",
    );
    const cols = db.getAllSync<{ name: string }>("PRAGMA table_info(notes)").map((c) => c.name);
    if (cols.includes("content_text")) {
      db.execSync("ALTER TABLE notes DROP COLUMN content_text");
    }
    // Strip the now-removed content_text out of any already-published note 'put'
    // snapshots so the redundant mirror stops being replicated to peers. Receivers
    // are column-agnostic (they ignore fields their schema lacks), so this is
    // convergence-safe; json_remove is a no-op when the key is absent.
    db.execSync(
      "UPDATE sync_oplog SET payload = json_remove(payload, '$.content_text') WHERE entity = 'notes' AND op = 'put' AND payload IS NOT NULL AND json_valid(payload)",
    );
  },
  // v9: attachment manifest (image sync, protocol 4). Fresh installs have it from
  // the base schema; this back-fills existing installs. Capture triggers come
  // free from SYNCABLE_TABLES (MOBILE_TRIGGERS_SQL runs on every launch).
  (db) =>
    db.execSync(`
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
    `),
  // v10: People layer tables (sync protocol 5) and the two columns they add to
  // notes and task_cards. Fresh installs have them from the base schema; this
  // back-fills existing installs. Capture triggers come free from
  // SYNCABLE_TABLES (MOBILE_TRIGGERS_SQL runs on every launch), which is why
  // the tables must exist on every device before SYNCABLE_TABLES lists them.
  (db) => {
    db.execSync(PEOPLE_SYNC_TABLES_SQL);
    for (const { table, column, ddl } of PEOPLE_ADDED_COLUMNS) {
      const cols = db.getAllSync<{ name: string }>(`PRAGMA table_info(${table})`).map((c) => c.name);
      if (!cols.includes(column)) db.execSync(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
    }
  },
  // v11: meeting_attendees.sources (sync protocol 6): every source that lists a
  // person at a meeting. Fresh installs have it from the base schema; v10
  // installs get it here. Mobile doesn't write attendee rows yet, so there is
  // nothing to seed beyond the default.
  (db) => {
    const cols = db.getAllSync<{ name: string }>("PRAGMA table_info(meeting_attendees)").map((c) => c.name);
    if (!cols.includes("sources")) {
      db.execSync("ALTER TABLE meeting_attendees ADD COLUMN sources TEXT NOT NULL DEFAULT '{}'");
    }
    db.execSync("UPDATE meeting_attendees SET sources = json_object(source, json_object('on', json('true'), 'at', updated_at)) WHERE sources = '{}' OR sources = '[]'");
  },
  // v12: people.title/team/location/timezone (profile fields, optional, no
  // sync protocol bump). Fresh installs have them from the base schema.
  (db) => {
    const cols = db.getAllSync<{ name: string }>("PRAGMA table_info(people)").map((c) => c.name);
    for (const column of ["title", "team", "location", "timezone"]) {
      if (!cols.includes(column)) db.execSync(`ALTER TABLE people ADD COLUMN ${column} TEXT`);
    }
  },
  // v13: teams (sync protocol 7). Fresh installs have it from the base schema;
  // capture triggers come free from SYNCABLE_TABLES.
  (db) => {
    db.execSync(TEAMS_SYNC_TABLE_SQL);
  },
  // v14: team memberships and team kinds (sync protocol 7). Then, once, every
  // person's free-text team becomes a membership and structural relationship
  // chips become edges to you, exactly as the desktop's v69 does (same ids,
  // so both devices write the same rows).
  (db) => {
    const cols = db.getAllSync<{ name: string }>("PRAGMA table_info(teams)").map((c) => c.name);
    if (!cols.includes("kind")) db.execSync("ALTER TABLE teams ADD COLUMN kind TEXT NOT NULL DEFAULT 'team'");
    db.execSync(TEAM_MEMBERSHIPS_SYNC_TABLE_SQL);
    // The capture triggers for the new table come from SYNCABLE_TABLES, which ran before this table existed.
    db.execSync(MOBILE_TRIGGERS_SQL);
    adoptPeopleStructure(createExpoSyncDb(db));
  },
  // v15: project links (Confluence space, Slack channels, repo…), a JSON array on the
  // project row. Fresh installs have it from the base schema.
  (db) => {
    const cols = db.getAllSync<{ name: string }>("PRAGMA table_info(projects)").map((c) => c.name);
    if (!cols.includes("links")) db.execSync("ALTER TABLE projects ADD COLUMN links TEXT NOT NULL DEFAULT '[]'");
  },
  // people.say_as: how voice mode says a person's name, set on desktop and synced.
  // Fresh installs have it from the base schema.
  (db) => {
    const cols = db.getAllSync<{ name: string }>("PRAGMA table_info(people)").map((c) => c.name);
    if (!cols.includes("say_as")) db.execSync("ALTER TABLE people ADD COLUMN say_as TEXT");
  },
];

/** The schema version this build expects (base schema = 1, plus each migration). */
export const MOBILE_SCHEMA_VERSION = 1 + MIGRATIONS.length;

/**
 * Run pending migrations. Assumes the base schema has already been applied
 * (execSync of MOBILE_SCHEMA_SQL). Fresh installs jump straight to the latest
 * version (base schema already includes every current column), so only existing
 * installs from an older build run the intermediate ALTERs.
 */
export function runMigrations(db: SQLite.SQLiteDatabase): void {
  const row = db.getFirstSync<{ user_version: number }>("PRAGMA user_version");
  let version = row?.user_version ?? 0;

  // A brand-new DB (version 0) has just had the full base schema applied, so
  // it's already at the latest shape — stamp it and skip the back-migrations.
  if (version === 0) {
    db.execSync(`PRAGMA user_version = ${MOBILE_SCHEMA_VERSION}`);
    return;
  }

  // Existing install: apply any migrations newer than its recorded version.
  // Migration index i upgrades version (i+1) -> (i+2). Each step and its version
  // stamp commit together, so an interrupted upgrade (app killed mid-ALTER)
  // rolls back cleanly and re-runs whole on the next launch instead of failing
  // on a half-applied "duplicate column".
  for (let i = version - 1; i < MIGRATIONS.length; i++) {
    if (i < 0) continue;
    const next = i + 2;
    db.withTransactionSync(() => {
      MIGRATIONS[i](db);
      db.execSync(`PRAGMA user_version = ${next}`);
    });
    version = next;
  }
}
