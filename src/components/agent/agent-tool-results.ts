/**
 * How a finished tool call is stored in a coding session's transcript: the shortened, redacted output
 * (none for read-only tools), the token estimate of the full result, and the note or task it touched.
 * Used by AgentChatPane for the session's own calls and for its subagents' calls.
 */
import { fullResultTokens, redactAgentToolCall, transcriptOutput } from "@/lib/redact-agent-transcript";

// ── Cairn tool ref extraction ─────────────────────────────────────────────────

const NOTE_TOOLS = new Set([
  "create_note", "ensure_note", "update_note", "patch_note", "append_to_note", "get_note",
  "edit_note", "update_notes",
]);
const TASK_TOOLS = new Set([
  "create_task", "update_task", "update_task_status", "get_task",
  "update_tasks", "task_progress",
]);
// Read-only tools — output is never useful to show; suppress it entirely
export const READ_ONLY_TOOLS = new Set([
  "read", "grep", "find", "ls",
  "get_active_context", "get_project_context_pack",
  "list_notes", "get_note", "search_notes",
  "list_tasks", "get_task", "search_tasks", "list_ready_tasks",
  "get_idea_flow",
  "get_context", "get_item", "get_graph", "get_today", "get_db_schema",
]);

/** `type` ("note" | "task") from a get_item result, or undefined. */
function getItemType(output: unknown): string | undefined {
  try {
    const parsed = typeof output === "string" ? JSON.parse(output) : output;
    return typeof parsed?.type === "string" ? parsed.type : undefined;
  } catch {
    return undefined;
  }
}

export function extractCairnRef(
  toolName: string,
  output: string | undefined,
): { type: "note" | "task"; id: string; title: string } | undefined {
  if (!output) return undefined;
  // get_item reads a note OR a task; its result says which.
  const itemType = toolName === "get_item" ? getItemType(output) : undefined;
  const isNote = NOTE_TOOLS.has(toolName) || itemType === "note";
  const isTask = TASK_TOOLS.has(toolName) || itemType === "task";
  if (!isNote && !isTask) return undefined;
  try {
    const parsed = JSON.parse(output);
    const refId    = parsed?.id;
    const refTitle = parsed?.title ?? parsed?.name ?? "(untitled)";
    if (!refId) return undefined;
    return { type: isNote ? "note" : "task", id: refId, title: refTitle };
  } catch {
    return undefined;
  }
}

type CairnRef = { type: "note" | "task"; id: string; title: string };
type ResultView = { card?: string; title?: string; output?: string; error?: string; exitCode?: number; signal?: string; content?: unknown };

/** The stored fields for a finished call; `output` and `error` are shortened and redacted, `resultTokens` is not. */
function finishedCall(name: string, ok: boolean, output: string | undefined, error: string | undefined) {
  return {
    running: false,
    ok,
    output: READ_ONLY_TOOLS.has(name) ? undefined : transcriptOutput(name, output),
    resultTokens: fullResultTokens(output, error),
    error: redactAgentToolCall({ error }).error,
  };
}

/** The transcript patch for one of the session's own tool results. */
export function toolResultPatch(result: { name: string; ok: boolean; output?: string; error?: string; args?: Record<string, unknown>; resultView?: ResultView }) {
  return {
    label: result.name,
    ...(result.resultView ? { resultView: result.resultView } : {}),
    args: result.args,
    ...finishedCall(result.name, result.ok, result.output, result.error),
    cairnRef: extractCairnRef(result.name, result.output),
  };
}

/** The transcript patch for a subagent's `tool-done` trace. */
export function subagentToolDonePatch(e: { tool: string; ok?: boolean; output?: string; error?: string; cairnRef?: CairnRef }) {
  return {
    label: e.tool,
    ...finishedCall(e.tool, e.ok ?? true, e.output, e.error),
    cairnRef: e.cairnRef ?? extractCairnRef(e.tool, e.output),
  };
}
