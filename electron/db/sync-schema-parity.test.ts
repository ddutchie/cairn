/**
 * The sync storage schema is a contract between desktop and mobile
 * (`shared/sync/engine-schema.ts`, `shared/sql/notes-fts.ts`). Mobile creates it
 * directly; desktop reaches it through migrations. This pins the migrated
 * desktop database to the shared definition so the two can't drift silently.
 */
import { describe, it, expect } from "vitest";
import BetterSqlite3 from "better-sqlite3";
import { makeDb } from "../test-support/db";
import { SYNCABLE_TABLES } from "../../shared/sync/schema";
import { SYNC_ENGINE_TABLES, SYNC_ENGINE_TABLES_SQL } from "../../shared/sync/engine-schema";
import { NOTES_FTS_SQL } from "../../shared/sql/notes-fts";

type ColumnRow = { name: string; type: string; notnull: number; pk: number };

/** Columns by name: order differs between a migrated DB and a fresh one. */
function columns(db: BetterSqlite3.Database, table: string): Record<string, Omit<ColumnRow, "name">> {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as ColumnRow[];
  return Object.fromEntries(
    rows.map(({ name, type, notnull, pk }) => [name, { type: type.toUpperCase(), notnull, pk }]),
  );
}

function triggerNames(db: BetterSqlite3.Database): Set<string> {
  const rows = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as { name: string }[];
  return new Set(rows.map((r) => r.name));
}

describe("sync storage schema parity", () => {
  it("the migrated desktop DB matches the shared sync storage definition", () => {
    const desktop = makeDb();
    const expected = new BetterSqlite3(":memory:");
    try {
      expected.exec(SYNC_ENGINE_TABLES_SQL);
      for (const table of SYNC_ENGINE_TABLES) {
        expect(columns(desktop, table), table).toEqual(columns(expected, table));
      }
    } finally {
      desktop.close();
      expected.close();
    }
  });

  it("every replicated table has its capture triggers on desktop", () => {
    const db = makeDb();
    try {
      const triggers = triggerNames(db);
      const missing = SYNCABLE_TABLES.flatMap((t) =>
        ["ins", "upd", "del"].map((kind) => `trg_sync_${t}_${kind}`).filter((name) => !triggers.has(name)),
      );
      expect(missing).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("the notes FTS index and triggers match the shared definition", () => {
    const desktop = makeDb();
    const expected = new BetterSqlite3(":memory:");
    try {
      // The triggers reference notes, so a stub is enough to prove the SQL runs.
      expected.exec("CREATE TABLE notes (title TEXT, content TEXT)");
      expected.exec(NOTES_FTS_SQL);
      expected.exec("INSERT INTO notes (title, content) VALUES ('hello', 'world body')");
      expect(expected.prepare("SELECT title FROM notes_fts WHERE notes_fts MATCH 'world'").get())
        .toEqual({ title: "hello" });

      // Same index shape and same trigger bodies. The tokenizer and
      // `content=` option only live in the CREATE VIRTUAL TABLE text, so the
      // normalized DDL is compared too (PRAGMA table_info can't see them).
      expect(columns(desktop, "notes_fts")).toEqual(columns(expected, "notes_fts"));
      const ftsDdl = (db: BetterSqlite3.Database) =>
        (db.prepare("SELECT sql FROM sqlite_master WHERE name = 'notes_fts'").get() as { sql: string }).sql
          .replace(/\s+/g, " ")
          .trim();
      expect(ftsDdl(desktop)).toBe(ftsDdl(expected));
      const ftsTriggers = (db: BetterSqlite3.Database) =>
        Object.fromEntries(
          (db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_notes_fts_%'").all() as { name: string; sql: string }[])
            .map((r) => [r.name, r.sql.replace(/\s+/g, " ").trim()]),
        );
      expect(ftsTriggers(desktop)).toEqual(ftsTriggers(expected));
    } finally {
      desktop.close();
      expected.close();
    }
  });
});
