/**
 * Sync engine storage schema, shared by desktop and mobile.
 *
 * `schema.ts` owns the list of replicated tables; this owns the storage those
 * tables stage into. Both sides must agree on the column names and types:
 * mobile replays desktop oplog payloads into its own database, so a missing or
 * renamed column breaks sync. Desktop reaches this shape through migrations
 * (`electron/db/schema.ts` v25/v26/v34); mobile creates it directly.
 *
 * Ordering note: `sync_oplog.observed` is the last column on desktop (added by
 * v34 with ALTER TABLE) but sits before `applied_at` here. Column order is not
 * part of the contract; compare columns by name, never by position.
 *
 * Changing anything here is a sync protocol change: bump
 * `SYNC_PROTOCOL_VERSION` in `shared/sync/engine.ts` and add migrations on
 * both platforms.
 */

/** Tables that make up the sync engine's local storage. */
export const SYNC_ENGINE_TABLES = ["sync_oplog", "sync_pending", "sync_state", "sync_row_base"] as const;

export const SYNC_ENGINE_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS sync_oplog (
  seq        INTEGER PRIMARY KEY AUTOINCREMENT,
  hlc        TEXT NOT NULL,
  origin     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT NOT NULL,
  op         TEXT NOT NULL,
  payload    TEXT,
  observed   TEXT,
  applied_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_oplog_hlc    ON sync_oplog(hlc);
CREATE INDEX IF NOT EXISTS idx_oplog_entity ON sync_oplog(entity, entity_id);

CREATE TABLE IF NOT EXISTS sync_pending (
  seq       INTEGER PRIMARY KEY AUTOINCREMENT,
  entity    TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  op        TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sync_state (
  key   TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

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
`;

/**
 * Guard for capture triggers: while the engine applies a remote op it sets
 * `sync_state('suppress')`, so its own writes are not staged back.
 */
export const SYNC_SUPPRESS_GUARD =
  `(SELECT COALESCE((SELECT value FROM sync_state WHERE key='suppress'),'0')) = '0'`;

/**
 * Capture triggers for the replicated tables: local inserts/updates/deletes
 * stage a row in `sync_pending`, which the engine drains into `sync_oplog`
 * with HLC stamps. Tables must exist and have an `id` column.
 */
export function syncCaptureTriggersSql(tables: readonly string[]): string {
  return tables
    .map(
      (t) => `
    CREATE TRIGGER IF NOT EXISTS trg_sync_${t}_ins AFTER INSERT ON ${t}
    WHEN ${SYNC_SUPPRESS_GUARD}
    BEGIN INSERT INTO sync_pending (entity, entity_id, op) VALUES ('${t}', NEW.id, 'put'); END;

    CREATE TRIGGER IF NOT EXISTS trg_sync_${t}_upd AFTER UPDATE ON ${t}
    WHEN ${SYNC_SUPPRESS_GUARD}
    BEGIN INSERT INTO sync_pending (entity, entity_id, op)
      VALUES ('${t}', NEW.id, CASE WHEN NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'put' END); END;

    CREATE TRIGGER IF NOT EXISTS trg_sync_${t}_del AFTER DELETE ON ${t}
    WHEN ${SYNC_SUPPRESS_GUARD}
    BEGIN INSERT INTO sync_pending (entity, entity_id, op) VALUES ('${t}', OLD.id, 'delete'); END;
  `,
    )
    .join("\n");
}
