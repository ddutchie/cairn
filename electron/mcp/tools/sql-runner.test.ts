/**
 * query_db in a separate process: same answers as in-process, and a query that
 * no in-query check can see is stopped by killing the process, without
 * blocking the caller.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { build } from "esbuild";
import BetterSqlite3 from "better-sqlite3";
import type Database from "better-sqlite3";
import { applySchema } from "../../db/schema";
import { createWorkspace, createProject, createNote } from "../../db/queries";
import { createTag } from "../../db/tags-queries";
import { query_db, type NearHit } from "./sql";
import { configureSqlWorker } from "./sql-runner";

type R = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const root = path.resolve(__dirname, "..", "..", "..");
// Inside node_modules so the bundle's require("better-sqlite3") resolves to the package.
const workerPath = path.join(root, "node_modules", ".cache", "cairn-sql-worker-test", "worker.cjs");
let dir: string;
let db: Database.Database;

/** One json_each over 1,000 values, materialized, joined three ways: a billion rows that call no SQL function. */
const RUNAWAY = `WITH jset AS MATERIALIZED (
  SELECT value FROM json_each('[' || replace(printf('%01000d', 0), '0', '0,') || '0]')
) SELECT count(*) FROM jset a, jset b, jset c`;

const useWorker = (killAfterMs?: number) =>
  configureSqlWorker({ command: process.execPath, args: [workerPath], ...(killAfterMs ? { killAfterMs } : {}) });

beforeAll(async () => {
  await build({
    stdin: { contents: `require(${JSON.stringify(path.join(__dirname, "sql-worker.ts"))}).runSqlWorker();`, resolveDir: __dirname, loader: "ts" },
    bundle: true,
    platform: "node",
    format: "cjs",
    external: ["better-sqlite3"],
    outfile: workerPath,
    logLevel: "error",
  });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-sql-worker-"));
  db = new BetterSqlite3(path.join(dir, "cairn.db"));
  db.pragma("journal_mode = WAL");
  applySchema(db);
  createWorkspace(db, { id: "ws", name: "WS" });
  createProject(db, { id: "p1", workspaceId: "ws", name: "Alpha" });
  createTag(db, { id: "t-noai", workspaceId: "ws", name: "no-ai", color: "#888" });
  createNote(db, { id: "n1", projectId: "p1", workspaceId: "ws", title: "Plan", content: "the plan" });
  createNote(db, { id: "n2", projectId: "p1", workspaceId: "ws", title: "Ideas", content: "ideas" });
  createNote(db, { id: "n-secret", projectId: "p1", workspaceId: "ws", title: "Medical", content: "hidden", tagIds: ["t-noai"] });
}, 30_000);

afterEach(() => configureSqlWorker(null));

afterAll(() => {
  configureSqlWorker(null);
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("query_db in a separate process", () => {
  it("gives the same answer as running in-process, hidden notes left out", async () => {
    const sql = "SELECT id, title FROM notes ORDER BY id";
    const inline = (await query_db(db, { sql })) as R;
    useWorker();
    const viaWorker = (await query_db(db, { sql })) as R;
    expect(viaWorker).toEqual(inline);
    expect(viaWorker.rows).toEqual([["n1", "Plan"], ["n2", "Ideas"]]);
  }, 20_000);

  it("stops a query that no in-query check sees, and the caller keeps running meanwhile", async () => {
    useWorker(1500);
    // Warm the process so the timing below is the query's alone.
    expect(((await query_db(db, { sql: "SELECT 1" })) as R).rows).toEqual([[1]]);
    let ticks = 0;
    const tick = setInterval(() => ticks++, 50);
    const started = Date.now();
    const r = (await query_db(db, { sql: RUNAWAY })) as R;
    clearInterval(tick);
    expect(r.error).toMatch(/took too long/);
    expect(Date.now() - started).toBeLessThan(5000);
    // The caller's event loop ran the whole time (about 30 ticks in 1.5 s).
    expect(ticks).toBeGreaterThan(10);
    // The next query starts a fresh process.
    expect(((await query_db(db, { sql: "SELECT count(*) FROM notes" })) as R).rows).toEqual([[2]]);
  }, 20_000);

  it("queues queries behind one another and answers each", async () => {
    useWorker();
    const answers = await Promise.all([1, 2, 3].map((n) => query_db(db, { sql: `SELECT ${n}` }) as Promise<R>));
    expect(answers.map((a) => a.rows[0][0])).toEqual([1, 2, 3]);
  }, 20_000);

  it("passes semantic hits to the process, hidden notes dropped", async () => {
    useWorker();
    const search = async (): Promise<NearHit[]> => [
      { id: "n-secret", score: 0.9, section: "" },
      { id: "n2", score: 0.8, section: "Top" },
    ];
    const r = (await query_db(db, { sql: "SELECT id, section FROM near_notes ORDER BY score DESC", near: { text: "ideas" } }, search)) as R;
    expect(r.rows).toEqual([["n2", "Top"]]);
  }, 20_000);

  it("fails the query, rather than running it in-process, when the process can't start", async () => {
    configureSqlWorker({ command: path.join(dir, "no-such-worker"), args: [] });
    for (const sql of ["SELECT 1", RUNAWAY]) {
      const r = (await query_db(db, { sql })) as R;
      expect(r.error).toMatch(/query process couldn't run/);
      expect(r.rows).toBeUndefined();
    }
  }, 20_000);

  it("refuses writes in the process too", async () => {
    useWorker();
    const r = (await query_db(db, { sql: "DELETE FROM notes" })) as R;
    expect(r.error).toBeTruthy();
    expect(((await query_db(db, { sql: "SELECT count(*) FROM notes" })) as R).rows).toEqual([[2]]);
  }, 20_000);
});
