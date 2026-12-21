/**
 * Pure helpers for the sync engine, split out of `engine.ts` so the class file
 * stays focused on the replication state machine. Nothing here holds state.
 */
import type { SyncDb } from "./db-adapter";
import { decodeHlc, encodeHlc } from "./hlc";

/** Observation frontier: peer/entity → highest HLC observed. */
export type ObservationFrontier = Record<string, string>;

/**
 * Normalize a note body for sync comparison: CRLF → LF plus trailing-whitespace
 * trim, so a file round-trip or a Windows import doesn't look like a divergent
 * edit and spawn a spurious conflict copy. Only used for equality checks.
 */
export function normalizeForSyncBody(value: unknown): string {
  const s = value == null ? "" : String(value);
  return s.replace(/\r\n/g, "\n").replace(/\s+$/, "");
}

export function syncBodiesEqual(a: unknown, b: unknown): boolean {
  return normalizeForSyncBody(a) === normalizeForSyncBody(b);
}

/** Rows changed on this connection so far (includes changes made by triggers). */
export function totalChanges(db: SyncDb): number {
  const row = db.prepare("SELECT total_changes() AS n").get() as { n?: number } | undefined;
  return Number(row?.n ?? 0);
}

/**
 * A conflicted copy is a side copy for the user to resolve, not a second
 * meeting record: drop its meeting link (and a card copy's owner) so the
 * People timeline doesn't list the meeting's notes twice.
 */
export function stripCopyLinks(entity: string, clone: Record<string, unknown>): void {
  if (entity === "notes" && "meeting_id" in clone) clone.meeting_id = null;
  if (entity === "task_cards" && "owner_person_id" in clone) clone.owner_person_id = null;
}

export function tableColumns(db: SyncDb, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
}

export function readRow(db: SyncDb, table: string, id: string): Record<string, unknown> | undefined {
  return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
}

export function parseArray(val: unknown): string[] {
  if (typeof val !== "string" || val.length === 0) return [];
  try {
    const arr = JSON.parse(val);
    return Array.isArray(arr) ? arr.map(String) : [];
  } catch {
    return [];
  }
}

export function unionArrays(a: unknown, b: unknown): string {
  const set = new Set<string>([...parseArray(a), ...parseArray(b)]);
  // Sort for deterministic serialization so both devices converge byte-for-byte,
  // not just set-equal.
  return JSON.stringify([...set].sort());
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function validStoredHlc(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    decodeHlc(value);
    return value;
  } catch {
    return null;
  }
}

export function backfillStamp(updatedAt: unknown, createdAt: unknown, deviceId: string): string {
  const updated = typeof updatedAt === "string" ? Date.parse(updatedAt) : NaN;
  const created = typeof createdAt === "string" ? Date.parse(createdAt) : NaN;
  const physical = Number.isFinite(updated) && updated >= 0
    ? updated
    : Number.isFinite(created) && created >= 0 ? created : 0;
  return encodeHlc({ physical, counter: 0, deviceId });
}

/** Parse an observation frontier (JSON object of string values). */
export function parseFrontier(value: string | null | undefined): ObservationFrontier | undefined {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    const entries = Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string");
    return Object.fromEntries(entries);
  } catch {
    return undefined;
  }
}

export function db_cols_notnull(db: SyncDb, table: string): Array<{ name: string; dflt: unknown }> {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{
    name: string;
    notnull: number;
    dflt_value: unknown;
  }>;
  return cols.filter((c) => c.notnull === 1).map((c) => ({ name: c.name, dflt: c.dflt_value }));
}
