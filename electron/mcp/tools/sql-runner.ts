/**
 * Runs `query_db` statements in a separate process that is killed when a query
 * runs too long.
 *
 * better-sqlite3 runs a statement synchronously and has no way to interrupt it,
 * so a query that slips past the plan estimate and the run-time budget (a scan
 * of a materialized subquery calls no SQL function, for one) would block the
 * process that runs it: the app's main process for chat, the MCP server for
 * external agents. Here the statement runs in a child process instead, the
 * caller waits on a message, and a timer kills the child if no answer comes.
 * The next query starts a fresh child.
 *
 * The child is started by the entry point that knows how to run itself
 * (`configureSqlWorker`): the Electron main process runs a small bundle under
 * `ELECTRON_RUN_AS_NODE`, the MCP server runs its own executable with
 * `SQL_WORKER_FLAG`. With nothing configured (tests, in-memory databases)
 * queries run in-process as before. Once configured, a child that can't start
 * makes the query fail rather than run in-process, where it could block.
 */
import { spawn, type ChildProcess } from "child_process";

/** Passed on the child's command line so an entry point runs as the SQL worker. */
export const SQL_WORKER_FLAG = "--cairn-sql-worker";

export const QUERY_TOO_SLOW = "That query took too long and was stopped. Join on ids, filter with WHERE, or aggregate on fewer rows.";

export interface SqlWorkerCommand {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  /** The arch-matched better-sqlite3 addon the child must load (see AGENTS.md, native modules). */
  nativeBinding?: string;
  /** Kill a query that has not answered after this long. Defaults to the caller's value. */
  killAfterMs?: number;
}

/** One query for the child: the database file, the model's arguments, and the `near_*` CTE built by the caller. */
export interface SqlWorkerRequest {
  id: number;
  dbPath: string;
  nativeBinding?: string;
  args: Record<string, unknown>;
  near?: { name: string; sql: string };
}

export interface SqlWorkerResponse {
  id: number;
  result: unknown;
}

/** Close an idle child after this long so it doesn't linger. */
const IDLE_MS = 60_000;

let config: SqlWorkerCommand | null = null;
let child: ChildProcess | null = null;
let idleTimer: NodeJS.Timeout | null = null;
let seq = 0;
let tail: Promise<unknown> = Promise.resolve();
let pending: { id: number; child: ChildProcess; done: (result: unknown) => void } | null = null;

/** Called once by an entry point (Electron main, MCP server). `null` turns the worker off. */
export function configureSqlWorker(cmd: SqlWorkerCommand | null): void {
  stopSqlWorker();
  config = cmd;
}

/** True when queries on this database go to the child process. */
export function sqlWorkerEnabled(db: { memory: boolean; name: string }): boolean {
  return !!config && !db.memory && !!db.name;
}

export function stopSqlWorker(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  const c = child;
  child = null;
  if (c && c.exitCode === null && c.signalCode === null) c.kill("SIGKILL");
}

function start(): ChildProcess {
  const cmd = config!;
  const c = spawn(cmd.command, cmd.args, {
    env: cmd.env ?? process.env,
    stdio: ["ignore", "ignore", "inherit", "ipc"],
    windowsHide: true,
  });
  c.on("message", (msg: SqlWorkerResponse) => {
    if (pending?.child === c && msg && msg.id === pending.id) pending.done(msg.result);
  });
  c.on("error", (err) => {
    // Could not start (or signal) the child. The query fails; it never falls back to
    // running in-process, where a query the checks can't foresee would block the caller.
    if (child === c) child = null;
    process.stderr.write(`[cairn:sql] The query process failed: ${err.message}\n`);
    if (pending?.child === c) pending.done({ error: `The query process couldn't run (${err.message}). Try again, or use the other search tools.` });
  });
  c.on("exit", () => {
    if (child === c) child = null;
    // Only the query this child was running; a child killed earlier can exit after the next one starts.
    if (pending?.child === c) pending.done({ error: "The query process stopped before answering. Try a simpler query." });
  });
  // Neither the child nor its channel keeps the caller alive; a pending query's timer does.
  c.unref();
  (c.channel as { unref?: () => void } | undefined)?.unref?.();
  return c;
}

function exec(req: Omit<SqlWorkerRequest, "id">, killAfterMs: number): Promise<unknown> {
  return new Promise((resolve) => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = null;
    if (!child) child = start();
    const c = child;
    const id = ++seq;
    const timer = setTimeout(() => {
      if (child === c) child = null;
      c.kill("SIGKILL");
      if (pending?.id === id) pending.done({ error: QUERY_TOO_SLOW });
    }, killAfterMs);
    pending = {
      id,
      child: c,
      done: (result) => {
        if (!pending || pending.id !== id) return;
        pending = null;
        clearTimeout(timer);
        if (child) {
          idleTimer = setTimeout(() => { if (!pending) stopSqlWorker(); }, IDLE_MS);
          idleTimer.unref();
        }
        resolve(result);
      },
    };
    try {
      c.send({ ...req, id } satisfies SqlWorkerRequest);
    } catch (err) {
      pending.done({ error: `The query process failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  });
}

/**
 * Run one query in the child. Queries run one at a time; a query waiting
 * behind a slow one waits at most that one's kill time.
 */
export function runInSqlWorker(dbPath: string, args: Record<string, unknown>, near: SqlWorkerRequest["near"], killAfterMs: number): Promise<unknown> {
  const ms = config?.killAfterMs ?? killAfterMs;
  const run = tail.then(() => exec({ dbPath, nativeBinding: config?.nativeBinding, args, ...(near ? { near } : {}) }, ms));
  tail = run.catch(() => undefined);
  return run;
}
