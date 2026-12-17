/**
 * Canonical agent-tool risk taxonomy — the SINGLE source of truth consumed by
 * BOTH the main-process approval classifier (cairnApprovalPlugin) and the
 * renderer's approval card. Before this module the two halves kept divergent
 * hand-maintained lists and drifted (e.g. `str_replace_editor` was gated by
 * main but labelled READ / no-grant in the UI; Cairn note/task deletes showed
 * as reads). See docs/approval-gating-audit.md §3 G7.
 *
 * Pure data + pure functions: no Electron, no Node APIs — importable from the
 * renderer, the main process, and unit tests unchanged.
 */

import type { RiskClass } from "./risk";
export type { RiskClass } from "./risk";
export type GrantScope = "none" | "command" | "session";

/**
 * Shell tools with a `command` argument. Only `bash` is registered live
 * (agent/tools/bash.ts, every platform). The retired `pwsh` alias was
 * removed from this set in Q6: unknown names fail closed through the
 * WRITE_LOCAL default below, which still asks.
 */
const SHELL_TOOLS = new Set<string>(["bash"]);

/** The coding shell tool (`bash`, every platform). */
export function isShellTool(name: string): boolean {
  return SHELL_TOOLS.has(name);
}

/**
 * Tools that never need approval — read-only over Cairn data, codebase, or the
 * skill catalog, plus the pure-communication forms. Anything NOT in this set
 * routes through the approval seam when auto-approve is off.
 */
export const APPROVAL_SAFE_TOOLS = new Set<string>([
  "read", "read_image", "glob", "grep", "plan", "exit_plan_mode",
  "get_context", "get_item", "search_notes", "search_tasks",
  "get_user_writing_style", "get_idea_flow", "get_graph", "get_today", "codebase_query", "codebase_map",
  // SQL reads (refuses anything but a read-only SELECT) and exact arithmetic.
  "get_db_schema", "query_db", "calculate",
  "ask_questions", "skill",
  // Shows proposed cards as a preview; the user's confirm creates them, not the tool.
  "propose_tasks",
  // Read-only continuable-child discovery (engine-tool-subagent-control/list-agents).
  "list_agents",
  // Background-job reads (engine-tool-jobs): listing and collecting a job's
  // output mutate nothing (collection is the job's own completion path).
  "job_list", "job_output",
  // Read-only terminal session inspection (engine-tool-terminal): listing sessions
  // and reading a session's own output mutate nothing. open/send/signal/close
  // are EXEC below (shell-capable).
  "terminal_list", "terminal_read",
  // Read-only LSP navigation (engine-tool-lsp): transient open → query → close,
  // no workspace mutation possible through the 4-op union.
  "lsp",
  // Past-session search/read (engine-tool-session-query): read-only, and
  // limited to sessions in the caller's own workspace folder.
  "session_search", "session_event_search", "session_trace",
  "session_event_trace", "session_event_read",
]);

/** Mutating Cairn-data tools (notes/tasks/tags/boards/idea flow). */
const CAIRN_WRITE_TOOLS = new Set<string>([
  "ensure_note", "edit_note", "update_notes",
  "create_task", "update_tasks", "task_progress", "spawn_tasks_from_note",
  "upsert_project", "delete", "edit_idea_flow",
  // codebase_reindex and codebase_annotate write the local index → mutating (local data).
  "codebase_reindex", "codebase_annotate", "suggest_connections", "update_user_writing_style",
  // People layer: one tool for reads and writes; its read actions are READ per call (riskForCall).
  "people",
]);

/** `people` actions that only read: no approval, and their results are privacy-scrubbed like other reads. */
export const PEOPLE_READ_ACTIONS: ReadonlySet<string> = new Set(["query", "get", "timeline", "relationships", "inventory", "teams"]);

/**
 * Calls that ask before they run even where other Cairn data writes are allowed:
 * they remove something (a note or task, a person from the lists, a team) or fold
 * two people into one. Desktop raises these to an approval; mobile shows a
 * Confirm / Cancel card. Restoring an archived person (`remove: true`) is not one.
 */
export function confirmsByDefault(name: string, args: Record<string, unknown> = {}): boolean {
  if (name === "delete") return true;
  if (name !== "people") return false;
  const action = String(args.action);
  if (action === "archive") return args.remove !== true;
  return action === "merge" || action === "team_delete";
}

/** Risk of one call: like riskForTool, except `people` reads are READ. */
export function riskForCall(name: string, args: Record<string, unknown> = {}): RiskClass {
  if (name === "people" && PEOPLE_READ_ACTIONS.has(String(args.action))) return "READ";
  return riskForTool(name);
}

/** Mutating engine coding-stack tools (fs/editor/todo). bash is EXEC, not here.
 * The retired `str_replace_editor` alias was removed from this set in Q6 —
 * it now falls through to the unknown-tool default (WRITE_LOCAL, still asks).
 * See legacy-import.ts: replayed calls stamp risk READ and never consult risk.
 */
const DSH_WRITE_TOOLS = new Set<string>(["write", "edit", "todo_write"]);

/** Does this call need the user's approval before it runs? */
export function needsApproval(name: string): boolean {
  return !APPROVAL_SAFE_TOOLS.has(name);
}

/**
 * Args-aware approval gate. The retired `str_replace_editor` view carve-out
 * was removed in Q6 (nothing registers that tool live; unknown names fail
 * closed via the name-only gate below). Both the main-process gate and the
 * renderer card use this so they never diverge.
 */
export function needsApprovalForCall(name: string, args: Record<string, unknown> = {}): boolean {
  if (name === "people") return !PEOPLE_READ_ACTIONS.has(String(args.action));
  return needsApproval(name);
}

/** A tool that reaches a user-configured external server: an MCP tool (`mcp__`) or an HTTP service operation (`svc__`). */
export function isConnectorTool(name: string): boolean {
  return /^(?:mcp|svc)__/.test(name);
}

export function riskForTool(name: string): RiskClass {
  if (isConnectorTool(name)) return "EXTERNAL";
  // Shared MCP resource tools (engine-mcp-resources): they reach a user-configured
  // external server just like its mcp__ tools, so they carry the same class.
  if (name === "list_mcp_resources" || name === "list_mcp_resource_templates" || name === "read_mcp_resource") return "EXTERNAL";
  if (isShellTool(name)) return "EXEC";
  // `subagent` (engine-tool-subagent, registered under toolName "subagent") spawns
  // an in-process child agent that inherits the coding tool stack — including
  // bash/fs/editor — so it reaches the shell and is EXEC-class, not a local
  // write. The old `spawn_subagent` name matched nothing the runtime registers,
  // so the real tool silently fell through to WRITE_LOCAL and was offered a
  // standing "session" grant (understating a shell-capable delegation).
  if (name === "subagent") return "EXEC";
  // `delegate` (engine-tool-subagent under toolName "delegate", backgroundMode
  // continuable) spawns the same shell-capable in-process child — EXEC, and
  // one-off (no standing grant: each delegation deserves its own decision).
  if (name === "delegate") return "EXEC";
  // `send_message` delivers a model-authored message to a live child (which
  // then acts under its own approvals); `interrupt_agent` stops a child's
  // current turn (idempotent, keeps inbox + descendants). Both are one-off
  // decisions — a standing session grant would be overbroad.
  if (name === "send_message" || name === "interrupt_agent") return "EXEC";
  // `job_kill` stops a background job (terminal delivery is reported, so the
  // model is never left believing it still runs). One-off like interrupt.
  if (name === "job_kill") return "EXEC";
  // Persistent-terminal process control (engine-tool-terminal): open/send/signal
  // reach a login shell with ambient authority (no Seatbelt/Landlock sandbox,
  // unlike one-shot bash-sandbox) — EXEC-class like bash, one-off with no
  // standing grant. read/list are READ above; close kills the session (own or
  // not — the id space is owner-fenced, but process control stays EXEC).
  if (
    name === "terminal_open" || name === "terminal_send" || name === "terminal_signal" ||
    name === "terminal_close"
  ) return "EXEC";
  if (CAIRN_WRITE_TOOLS.has(name) || DSH_WRITE_TOOLS.has(name)) return "WRITE_LOCAL";
  if (APPROVAL_SAFE_TOOLS.has(name)) return "READ";
  // Unknown tool — label conservatively. The classifier independently defaults
  // to asking (needsApproval is set-membership, so an unlisted tool always asks).
  return "WRITE_LOCAL";
}

export function approvalPreview(name: string, args: Record<string, unknown> = {}): string {
  // Display only: `pwsh` is retired from gating (Q6) but old history still
  // renders through here, so it keeps the shell preview alongside bash.
  const value = (isShellTool(name) || name === "pwsh")
    ? args.command
    : name === "terminal_send"
      ? args.text
      : name === "lsp"
        ? args.file_path
        : name === "web_search"
          ? (Array.isArray(args.queries) ? args.queries.filter((q): q is string => typeof q === "string").join(", ") : "")
          : name === "web_fetch"
            ? args.url
            : name === "write"
              ? args.content
              // Cairn note/task writes: preview the text being written, not an id.
              : name === "patch_note" || name === "edit_note"
                ? args.newString
                : name === "append_to_note" || name === "ensure_note"
                  ? args.content
                  : name === "create_task" || name === "update_task" || name === "update_tasks"
                    ? args.description ?? args.title ?? ""
                  : name === "add_task_progress" || name === "task_progress"
                    ? args.message ?? ""
                  : name === "people"
                    // "link attendee Ana Ruiz", "upsert Ana Ruiz".
                    ? [args.action, args.link ?? args.edgeType, args.name ?? args.personId].filter((v) => typeof v === "string" && v).join(" ")
                  : name === "delete"
                    // Say what is being deleted: "note n_123".
                    ? `${String(args.type ?? "item")} ${String(args.id ?? "")}`.trim()
              : name.startsWith("mcp__") || name.startsWith("svc__")
                // No arguments → no preview (never a bare "{}").
                ? (Object.keys(args).length > 0 ? JSON.stringify(args, null, 2) : "")
                : args.path ?? args.title ?? args.query ?? "";
  const text = typeof value === "string" ? value : (JSON.stringify(value, null, 2) ?? "");
  const lines = text.split("\n").slice(0, 5);
  const clamped = lines.join("\n").slice(0, 420);
  return clamped + (clamped.length < text.length ? "…" : "");
}

/**
 * Which "always allow" grant the approval card offers for a tool:
 *
 * - `command` — bash only: bind the standing grant to this exact command.
 * - `session` — writes and external calls: allow this tool for the session.
 * - `none`    — reads and other exec: one-off allow/deny only, no standing grant.
 */
export function approvalGrantScope(name: string): GrantScope {
  const risk = riskForTool(name);
  if (risk === "EXEC" && isShellTool(name)) return "command";
  // Untrusted external content stays an explicit per-call decision (v1) —
  // no standing session grant, even though the risk class is WRITE_LOCAL.
  if (name === "web_search" || name === "web_fetch") return "none";
  if (risk !== "READ" && risk !== "EXEC") return "session";
  return "none";
}

/** Where an action reaches, for the approval card's one-line scope note. */
export function approvalScopeLabel(name: string): string {
  const risk = riskForTool(name);
  // "this device" rather than "this Mac" — Cairn ships on Windows and Linux too.
  if (risk === "EXTERNAL") return "leaves this device via a connected service";
  if (risk === "EXEC") return "runs on this device";
  return "stays on this device";
}
