/**
 * SQL statements whose text must match on desktop and mobile.
 *
 * Both platforms keep their own driver (better-sqlite3 is sync, expo-sqlite is
 * async) and their own row mapping, but the column lists and predicates here
 * are part of the data contract: mobile replays desktop rows by column name,
 * so an INSERT that gains a column on one side and not the other breaks sync.
 *
 * Only statements that were byte-identical on both sides live here. Statements
 * that merely look similar (different columns, different filters) stay local.
 */

/**
 * Upsert one `sync_state` row. Keys include `device_id`, per-peer watermarks,
 * the `suppress` flag and the sync folder/service settings.
 */
export const SQL_SYNC_STATE_UPSERT =
  "INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value";

/** Resolve a project's workspace before writing a child row (note, card, flow). */
export const SQL_PROJECT_WORKSPACE_ID = "SELECT workspace_id FROM projects WHERE id = ?";

/** Create a project. `tag_ids` / `project_settings` start empty. */
export const SQL_PROJECT_INSERT = `INSERT INTO projects (id, workspace_id, name, description, icon, status, priority, tag_ids, project_settings, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, '[]', '{}', ?, ?)`;

/** Create a board column. */
export const SQL_BOARD_COLUMN_INSERT = `INSERT INTO board_columns (id, project_id, workspace_id, name, type, "order", created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

/** Persist the single-row user writing style (id is the fixed global constant). */
export const SQL_USER_STYLE_UPSERT = `INSERT INTO user_style (id, persona_json, full_guide, cheatsheet, source, updated_at)
VALUES (?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  persona_json = excluded.persona_json,
  full_guide   = excluded.full_guide,
  cheatsheet   = excluded.cheatsheet,
  source       = excluded.source,
  updated_at   = excluded.updated_at,
  deleted_at   = NULL`;

/** Common-ancestor body of a note, used for conflict detection during sync. */
export const SQL_SYNC_ROW_BASE_NOTE_BODY =
  "SELECT base_body FROM sync_row_base WHERE entity = 'notes' AND entity_id = ?";
