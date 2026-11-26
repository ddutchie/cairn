/** Cleared game titles find their task cards. */
import { describe, it, expect, vi, beforeEach } from "vitest";
import BetterSqlite3 from "../../../vitest-sqlite-shim.cjs";
import type Database from "better-sqlite3";
import { MOBILE_SCHEMA_SQL } from "./schema";

const h = vi.hoisted(() => ({ db: null as unknown as Database.Database }));
vi.mock("./index", () => ({
  getDb: () => ({ getAllSync: (sql: string, ...p: unknown[]) => h.db.prepare(sql).all(...p) }),
}));

const { listClearedTasks } = await import("./arcade-results");
const STAMP = "2026-11-24T10:00:00.000Z";

beforeEach(() => {
  h.db = new (BetterSqlite3 as unknown as new (f: string) => Database.Database)(":memory:");
  h.db.exec(MOBILE_SCHEMA_SQL);
  h.db.prepare(`INSERT INTO task_cards (id, column_id, project_id, workspace_id, title, created_at, updated_at) VALUES ('c1', 'col', 'p', 'ws', 'Fix sync', ?, ?)`).run(STAMP, STAMP);
});

describe("listClearedTasks", () => {
  it("matches raw and arcade titles, and leaves strangers unlinked", () => {
    expect(listClearedTasks(["FIX SYNC", "Fix sync", "Demo task"])).toEqual([
      { title: "FIX SYNC", id: "c1" },
      { title: "Fix sync", id: "c1" },
      { title: "Demo task" },
    ]);
  });
});
