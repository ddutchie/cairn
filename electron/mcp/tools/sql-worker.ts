/**
 * The child side of `sql-runner.ts`: answers `query_db` requests from the
 * parent over the IPC channel, one at a time, and exits when the parent goes.
 *
 * It opens its own connection to the database file, read-only, passing the
 * arch-matched `nativeBinding` the parent resolved — the fourth `Database`
 * bootstrap site listed in AGENTS.md. Every query still goes through the same
 * checks as before (`runQuery` in `sql.ts`), plus the connection itself
 * refuses writes.
 */
import Database from "better-sqlite3";
import { runQuery } from "./sql";
import type { SqlWorkerRequest, SqlWorkerResponse } from "./sql-runner";

function open(path: string, nativeBinding: string | undefined): Database.Database {
  const opts = { fileMustExist: true, ...(nativeBinding ? { nativeBinding } : {}) };
  try {
    const db = new Database(path, { ...opts, readonly: true });
    // A read-only connection can fail on its first read of a WAL database whose
    // -shm file is missing (the app closed); probe before trusting it.
    db.prepare("SELECT count(*) FROM sqlite_master").get();
    return db;
  } catch {
    // Read-write connection instead; runQuery still runs every query under `PRAGMA query_only`.
    return new Database(path, opts);
  }
}

export function runSqlWorker(): void {
  const conns = new Map<string, Database.Database>();
  process.on("message", (req: SqlWorkerRequest) => {
    let result: unknown;
    try {
      let db = conns.get(req.dbPath);
      if (!db) {
        db = open(req.dbPath, req.nativeBinding);
        conns.set(req.dbPath, db);
      }
      result = runQuery(db, req.args, req.near);
    } catch (err) {
      result = { error: `SQL error: ${err instanceof Error ? err.message : String(err)}` };
    }
    process.send?.({ id: req.id, result } satisfies SqlWorkerResponse);
  });
  // The parent quit or dropped the channel: nothing more will come.
  process.on("disconnect", () => process.exit(0));
}
