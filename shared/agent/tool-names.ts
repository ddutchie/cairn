/**
 * Shared tool-name predicates — the single home for "what kind of tool is
 * this called?" by name alone (F3 stage 1, plan §C2).
 *
 * Four copies of the read-tool prefix test, three of the external-tool test
 * and two of the code-exec set drifted across `electron/lib/` and `src/`.
 * Import from here instead of re-writing them.
 *
 * Pure data + pure functions: no Electron, no Node APIs — importable from
 * the renderer, the main process, and unit tests unchanged.
 */

/** Read-only Cairn/data tool prefixes: `get_*`, `list_*`, `search_*`. */
const CAIRN_READ_PREFIXES: readonly string[] = ["get_", "list_", "search_"];

/**
 * True for read-only tool names — never gated by the automation approval
 * policy and labelled "read" by the tool inventory / MCP listing.
 *
 * `codebase_query`, `codebase_map`, `query_db` (read-only SQL) and `calculate`
 * are read-only (READ in `shared/agent/tool-risk.ts`) but match no prefix, so
 * they are named explicitly.
 */
export function isCairnReadTool(name: string): boolean {
  if (name === "codebase_query" || name === "codebase_map" || name === "query_db" || name === "calculate") return true;
  return CAIRN_READ_PREFIXES.some((p) => name.startsWith(p));
}

/** MCP server (`mcp__…`) and custom-service (`svc__…`) prefix. */
const EXTERNAL_TOOL_PREFIXES: readonly string[] = ["mcp__", "svc__"];

/**
 * True for external-tool names (namespaced MCP `mcp__…` / service `svc__…`
 * calls). Equivalent to `isMcpToolName || isServiceToolName`
 * (`shared/chat/mcp-namespace.ts`, `shared/chat/service-exec.ts`) and to the
 * `executeExternalTool` routing in `electron/lib/external-tools.ts`, which
 * dispatches on the same namespace prefixes.
 */
export function isExternalToolName(name: string): boolean {
  return EXTERNAL_TOOL_PREFIXES.some((p) => name.startsWith(p));
}

/**
 * Shell tools with a `command` argument. Only `bash` is registered live
 * (every platform); it is EXEC and binds standing grants to the exact
 * command. The retired `pwsh` alias was removed here with the gating sets
 * in Q6 — unknown names fail closed through the WRITE_LOCAL default.
 */
export const SHELL_TOOLS: ReadonlySet<string> = new Set(["bash"]);

/**
 * Code-executing tools. A standing rule / persistent grant for one of these
 * WITHOUT a concrete target (script name / exact command) would be a
 * wildcard grant of arbitrary execution, so the writers refuse target-less
 * entries. `run_script` must equal RUN_SCRIPT_TOOL_NAME in
 * `electron/lib/automation-script.ts` (kept as a literal so this module
 * stays dependency-free; `tool-names.test.ts` pins the equality).
 */
export const CODE_EXEC_TOOLS: ReadonlySet<string> = new Set(["bash", "run_script"]);

// ── MCP tool kinds (Settings grouping) ───────────────────────────────────

/** What an MCP tool does, for grouping a server's tools in Settings. */
export type McpToolKind = "read" | "write" | "delete" | "other";

/** The hints MCP lets a server put on a tool (`tool.annotations`). */
export interface McpToolHints {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
}

const DELETE_WORDS = new Set(["delete", "remove", "destroy", "drop", "purge", "erase", "trash", "unlink", "revoke", "wipe"]);
const READ_WORDS = new Set([
  "get", "list", "search", "read", "fetch", "find", "query", "view", "show", "describe", "lookup", "retrieve",
  "count", "check", "download", "export", "browse", "inspect", "preview", "summarize", "info", "status", "whoami", "resolve",
]);
const WRITE_WORDS = new Set([
  "create", "update", "add", "set", "edit", "write", "post", "send", "put", "patch", "upload", "move", "rename", "assign",
  "comment", "reply", "merge", "close", "open", "publish", "submit", "invite", "upsert", "insert", "save", "run", "execute",
  "trigger", "start", "stop", "cancel", "approve", "transition", "link", "label", "archive", "react", "schedule", "import", "make",
]);

/** A tool name's words, lowercased: `jira_getIssue` → jira, get, issue. */
function nameWords(name: string): string[] {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

/**
 * Read, write or delete, for an MCP tool. The server's own hints come first: `readOnlyHint` means read.
 * Otherwise the name decides: a delete word anywhere, else the first read or write verb in it
 * (so `jira_get_issue` is read and `create_search_filter` is write). A tool the name can't place is
 * write when the server says it isn't read-only, delete when it says it is destructive, else other.
 */
export function mcpToolKind(name: string, hints?: McpToolHints): McpToolKind {
  if (hints?.readOnlyHint === true) return "read";
  const words = nameWords(name);
  if (words.some((w) => DELETE_WORDS.has(w))) return "delete";
  for (const w of words) {
    if (READ_WORDS.has(w)) return "read";
    if (WRITE_WORDS.has(w)) return "write";
  }
  if (hints?.destructiveHint === true) return "delete";
  if (hints?.readOnlyHint === false) return "write";
  return "other";
}
