import { afterEach, beforeEach, describe, expect, it } from "vitest";
import BetterSqlite3 from "better-sqlite3";
import fs from "fs";
import os from "os";
import path from "path";
import { applySchema } from "./schema";
import { closeOnFailure } from "./close-on-failure";

describe("closeOnFailure", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-close-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("closes the open handle when setup fails, so the files can be removed", () => {
    const file = path.join(dir, "cairn.db");
    const db = new BetterSqlite3(file);
    expect(() =>
      closeOnFailure(db, () => {
        applySchema(db);
        throw new Error("schema setup failed");
      }),
    ).toThrow("schema setup failed");
    expect(db.open).toBe(false);
    for (const f of ["cairn.db", "cairn.db-wal", "cairn.db-shm"]) fs.rmSync(path.join(dir, f), { force: true });
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it("leaves the handle open and returns setup's result when setup succeeds", () => {
    const db = new BetterSqlite3(path.join(dir, "cairn.db"));
    expect(closeOnFailure(db, () => 42)).toBe(42);
    expect(db.open).toBe(true);
    db.close();
  });
});
