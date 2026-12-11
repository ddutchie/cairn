/**
 * Mobile database bootstrap + sync engine — MULTI-SOURCE.
 *
 * Mobile is the only device that holds multiple SOURCES (each source = a
 * desktop workspace discovered in the shared iCloud folder). Each source gets
 * its OWN SQLite DB `cairn-mobile-<workspaceId>.db` with its own SyncEngine, so
 * a source's data physically never mixes with another's (the privacy boundary).
 *
 * `getDb()` / `getEngine()` return the ACTIVE source's DB/engine. Switching
 * source (`setActiveSource`) re-points those accessors; because every screen /
 * query / tool reads through them, the whole app re-scopes for free.
 *
 * A tiny `cairn-mobile-meta.db` holds cross-source state that must NOT live in
 * any single source DB: the stable per-install device id and which source is
 * active. The device id is shared across all source DBs so the phone presents
 * one identity to peers, and each source DB's oplog is published as
 * `oplog-<deviceId>-<workspaceId>.ndjson`.
 */

import * as SQLite from "expo-sqlite";
import { SyncEngine } from "@cairn/shared/sync/engine";
import { createExpoSyncDb } from "./expo-sync-db";
import { MOBILE_SCHEMA_SQL, MOBILE_TRIGGERS_SQL } from "./schema";
import { runMigrations } from "./migrations";

/** Meta DB: cross-source install state (device id + active source). */
const META_DB_NAME = "cairn-mobile-meta.db";
/** Pre-multi-source single DB. Deleted once on upgrade (see dropLegacyDb). */
const LEGACY_DB_NAME = "cairn-mobile.db";
/** DB filename for a given source workspace. */
function sourceDbName(workspaceId: string): string {
  return `cairn-mobile-${workspaceId}.db`;
}

interface SourceHandle {
  db: SQLite.SQLiteDatabase;
  engine: SyncEngine;
  workspaceId: string;
}

let _meta: SQLite.SQLiteDatabase | null = null;
const _sources = new Map<string, SourceHandle>();
let _activeWorkspaceId: string | null = null;

function metaDb(): SQLite.SQLiteDatabase {
  if (_meta) return _meta;
  const db = SQLite.openDatabaseSync(META_DB_NAME);
  db.execSync(
    `CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
  );
  _meta = db;
  return db;
}

function metaGet(key: string): string | null {
  const row = metaDb().getFirstSync<{ value: string }>(
    "SELECT value FROM meta WHERE key = ?",
    key,
  );
  return row?.value ?? null;
}

function metaSet(key: string, value: string): void {
  metaDb().runSync(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value,
  );
}

/**
 * Device-global key/value access to the meta DB, for config that must survive
 * source (workspace) switches AND the legacy-DB wipe on upgrade — e.g. the AI
 * provider endpoint/model. Do NOT use for workspace data (that belongs in the
 * source DB so it syncs / stays scoped). Meta is never synced.
 */
export function getMeta(key: string): string | null {
  return metaGet(key);
}
export function setMeta(key: string, value: string): void {
  metaSet(key, value);
}

/** Stable per-install device id (shared across all source DBs). */
export function getDeviceId(): string {
  const existing = metaGet("device_id");
  if (existing) return existing;
  const id = `mobile_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
  metaSet("device_id", id);
  return id;
}

/** The workspaceId of the active source, or null if none selected yet. */
export function getActiveSource(): string | null {
  if (_activeWorkspaceId) return _activeWorkspaceId;
  const stored = metaGet("active_source");
  if (stored) _activeWorkspaceId = stored;
  return _activeWorkspaceId;
}

/** The active workspace's display name from its DB, or null if unknown. */
export function getActiveSourceName(): string | null {
  const ws = getActiveSource();
  if (!ws) return null;
  try {
    const row = openSource(ws).db.getFirstSync<{ name: string }>(
      "SELECT name FROM workspaces WHERE id = ?",
      ws,
    );
    return row?.name ?? null;
  } catch {
    return null;
  }
}

/** Open (or return cached) the DB + engine for a source workspace. */
function openSource(workspaceId: string): SourceHandle {
  const cached = _sources.get(workspaceId);
  if (cached) return cached;

  const db = SQLite.openDatabaseSync(sourceDbName(workspaceId));
  db.execSync(MOBILE_SCHEMA_SQL);
  db.execSync(MOBILE_TRIGGERS_SQL);
  runMigrations(db);

  // Persist the shared device id into this source DB's sync_state so the engine
  // (which reads it for HLC origin) uses ONE identity across all source DBs.
  const deviceId = getDeviceId();
  db.runSync(
    "INSERT INTO sync_state (key, value) VALUES ('device_id', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    deviceId,
  );

  const engine = new SyncEngine(createExpoSyncDb(db), deviceId);
  const handle: SourceHandle = { db, engine, workspaceId };
  _sources.set(workspaceId, handle);
  return handle;
}

/**
 * Select the active source. Opens its DB/engine (lazily, cached) and persists
 * the choice. Subsequent getDb()/getEngine() calls resolve to this source, so
 * the whole app re-scopes. Returns the source handle.
 */
export function setActiveSource(workspaceId: string): { db: SQLite.SQLiteDatabase; engine: SyncEngine } {
  const handle = openSource(workspaceId);
  _forgotten.delete(workspaceId);
  _activeWorkspaceId = workspaceId;
  metaSet("active_source", workspaceId);
  return { db: handle.db, engine: handle.engine };
}

/** The local database of any known source (opens it if needed) — for read-only checks on a non-active workspace. */
export function getSourceDb(workspaceId: string): SQLite.SQLiteDatabase {
  return openSource(workspaceId).db;
}

/** True once a source has been selected (and its DB is usable). */
export function hasActiveSource(): boolean {
  return getActiveSource() != null;
}

function activeHandle(): SourceHandle {
  const ws = getActiveSource();
  if (!ws) {
    throw new Error("No active sync source selected. Call setActiveSource(workspaceId) first.");
  }
  return openSource(ws);
}

export function getDb(): SQLite.SQLiteDatabase {
  return activeHandle().db;
}

export function getEngine(): SyncEngine {
  return activeHandle().engine;
}

/**
 * Recovery hatch for a source DB that won't open (corrupt file, a migration
 * that keeps failing). Deletes the active source's local DB and forgets the
 * selection, so the next launch shows onboarding and the workspace re-downloads
 * from the iCloud oplog. Local changes that hadn't synced yet are lost — the
 * caller must say so before calling this.
 *
 * Edits this phone already published live only in its own iCloud oplog file,
 * which the next sync would overwrite with the new, empty oplog. The
 * `oplog_recover.<ws>` flag makes that sync read the file back in first.
 *
 * Throws (leaving the selection in place) when the file can't be deleted.
 */
export function resetActiveSource(): void {
  const ws = metaGet("active_source");
  if (ws) {
    deleteSourceDb(ws);
    metaSet(`oplog_recover.${ws}`, "1");
  }
  metaDb().runSync("DELETE FROM meta WHERE key = 'active_source'");
  _activeWorkspaceId = null;
}

/** Close (if open) and delete a source's local database file. Throws if the file can't be deleted. */
function deleteSourceDb(ws: string): void {
  const name = sourceDbName(ws);
  // Open-then-close guarantees the file exists, so any delete error below is
  // a real failure rather than "never created".
  try {
    (_sources.get(ws)?.db ?? SQLite.openDatabaseSync(name)).closeSync();
  } catch {
    /* already closed, or won't open: delete it anyway */
  }
  _sources.delete(ws);
  SQLite.deleteDatabaseSync(name);
}

/** Sources removed from this phone this session; stops an in-flight sync re-publishing their oplog. */
const _forgotten = new Set<string>();

/** True when `ws` was removed from this phone and not re-opened since. */
export function isSourceForgotten(ws: string): boolean {
  return _forgotten.has(ws);
}

/**
 * Remove a workspace from this phone: delete its local database and, if it was
 * the active source, clear the selection. Unlike `resetActiveSource` this is a
 * deliberate removal, so no `oplog_recover` flag is set (the caller also deletes
 * this phone's published oplog). Reconnecting later downloads it afresh.
 * Throws (leaving everything in place) when the file can't be deleted.
 */
export function forgetSource(ws: string): void {
  _forgotten.add(ws); // set first: any sync that wakes mid-removal must not write
  try {
    deleteSourceDb(ws);
  } catch (e) {
    _forgotten.delete(ws);
    throw e;
  }
  metaDb().runSync("DELETE FROM meta WHERE key = ?", `oplog_recover.${ws}`);
  if (metaGet("active_source") === ws) {
    metaDb().runSync("DELETE FROM meta WHERE key = 'active_source'");
  }
  if (_activeWorkspaceId === ws) _activeWorkspaceId = null;
}

/** Remove one meta key. */
export function deleteMeta(key: string): void {
  metaDb().runSync("DELETE FROM meta WHERE key = ?", key);
}

/** Remove every meta key starting with `prefix` (LIKE wildcards in it are escaped). */
export function deleteMetaPrefix(prefix: string): void {
  const escaped = prefix.replace(/[\\%_]/g, (c) => `\\${c}`);
  metaDb().runSync("DELETE FROM meta WHERE key LIKE ? ESCAPE '\\'", `${escaped}%`);
}

/**
 * One-time cleanup: the pre-multi-source single DB (`cairn-mobile.db`) is
 * obsolete under one-DB-per-source. Its contents are fully re-derivable from the
 * desktop oplog once a source is picked, so we just delete it (no adoption). The
 * `legacy_dropped` meta flag makes this run exactly once.
 */
function dropLegacyDb(): void {
  if (metaGet("legacy_dropped") === "1") return;
  try {
    SQLite.deleteDatabaseSync(LEGACY_DB_NAME);
  } catch {
    // Not present (fresh install) or already gone — fine.
  }
  metaSet("legacy_dropped", "1");
}

/**
 * Bootstrap at app launch. Ensures the meta DB exists, drops the obsolete
 * legacy single DB once, and — if a source was previously selected — re-opens it
 * so getDb()/getEngine() work immediately. Does NOT throw when no source is
 * selected yet (fresh install / just-upgraded) — the app shows the source
 * picker in that case. Returns whether an active source is ready.
 */
export function initDatabase(): { hasSource: boolean } {
  metaDb(); // ensure meta table
  dropLegacyDb(); // one-time removal of pre-multi-source DB
  const ws = getActiveSource();
  if (ws) {
    openSource(ws); // warm the cache so first query is instant
    return { hasSource: true };
  }
  return { hasSource: false };
}

