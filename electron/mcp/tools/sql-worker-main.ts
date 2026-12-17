/**
 * Entry for the Electron build's SQL worker (dist-electron/mcp/tools/sql-worker-main.js),
 * started by the main process under ELECTRON_RUN_AS_NODE. See sql-runner.ts.
 */
import { runSqlWorker } from "./sql-worker";

runSqlWorker();
