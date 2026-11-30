/**
 * shared/agent/tool-risk — coverage + set-completeness tests.
 *
 * The review found EIGHT names in tool-risk.ts that match no registered
 * tool (`create_note` was dead — real is `ensure_note`) and SEVEN
 * registered tools that fell through the taxonomy (mis-classified as
 * WRITE and prompting the user for approval on a harmless read like
 * `get_cairn_context`). Both bugs are set-membership drift between
 * `shared/agent/tool-risk.ts` and `electron/lib/tool-schemas.ts`. This
 * test locks the invariant: every tool the runtime registers is
 * classified exactly once, and no name in the classifier is a phantom.
 */

import { describe, it, expect } from "vitest";
import { TOOL_SCHEMAS } from "../../electron/lib/tool-schemas";
import { shouldAskForTool } from "./approval-mode";
import { APPROVAL_SAFE_TOOLS, riskForCall, riskForTool, approvalGrantScope, approvalPreview, isShellTool, needsApproval, needsApprovalForCall, type RiskClass, type GrantScope } from "./tool-risk";

// Sets local to this test file — the same shape tool-risk.ts uses
// internally, re-declared here so the coverage assertion doesn't have to
// import a private symbol.
const CAIRN_WRITE_TOOLS = new Set<string>([
  "ensure_note", "edit_note", "update_notes",
  "create_task", "update_tasks", "task_progress", "spawn_tasks_from_note",
  "upsert_project", "delete", "edit_idea_flow",
  "codebase_reindex", "codebase_annotate", "suggest_connections", "update_user_writing_style",
  "people",
]);
const EXEC_TOOLS = new Set<string>(["bash", "subagent"]);
// engine coding-stack tools are registered by mountCodingStack, not
// TOOL_SCHEMAS — the coverage check below asserts only Cairn-owned tools
// (the TOOL_SCHEMAS keys), while riskForTool ALSO handles engine names.
const DSH_TOOL_NAMES = new Set<string>([
  "read", "read_image", "glob", "grep", "plan", "exit_plan_mode",
  "write", "edit", "todo_write", "skill", "bash",
  "subagent", "delegate", "send_message", "interrupt_agent", "list_agents",
  "job_list", "job_output", "job_kill",
  "terminal_open", "terminal_send", "terminal_signal", "terminal_close",
  "terminal_read", "terminal_list",
  "lsp",
  "web_search", "web_fetch",
  "session_search", "session_event_search", "session_trace",
  "session_event_trace", "session_event_read",
  "list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource",
]);

// Expected risk bucket + approval behaviour for each engine coding-stack tool the
// runtime actually registers (names taken from engine-context.ts / engine
// tool-*). This locks the taxonomy to the real names so a rename (like the
// old `spawn_subagent` phantom) can't silently mis-gate a tool again.
const DSH_TOOL_EXPECTATIONS: Array<[string, RiskClass, boolean, GrantScope]> = [
  ["read", "READ", false, "none"],
  ["read_image", "READ", false, "none"],
  ["glob", "READ", false, "none"],
  ["grep", "READ", false, "none"],
  ["exit_plan_mode", "READ", false, "none"],
  ["skill", "READ", false, "none"],
  ["write", "WRITE_LOCAL", true, "session"],
  ["edit", "WRITE_LOCAL", true, "session"],
  ["todo_write", "WRITE_LOCAL", true, "session"],
  ["bash", "EXEC", true, "command"],
  ["subagent", "EXEC", true, "none"],
  ["delegate", "EXEC", true, "none"],
  ["send_message", "EXEC", true, "none"],
  ["interrupt_agent", "EXEC", true, "none"],
  ["list_agents", "READ", false, "none"],
  ["job_list", "READ", false, "none"],
  ["job_output", "READ", false, "none"],
  ["job_kill", "EXEC", true, "none"],
  ["terminal_open", "EXEC", true, "none"],
  ["terminal_send", "EXEC", true, "none"],
  ["terminal_signal", "EXEC", true, "none"],
  ["terminal_close", "EXEC", true, "none"],
  ["terminal_read", "READ", false, "none"],
  ["terminal_list", "READ", false, "none"],
  ["lsp", "READ", false, "none"],
  // Untrusted external content stays an explicit per-call decision (v1).
  ["web_search", "WRITE_LOCAL", true, "none"],
  ["web_fetch", "WRITE_LOCAL", true, "none"],
  // Past-session search: read-only, workspace-scoped (engine-tool-session-query).
  ["session_search", "READ", false, "none"],
  ["session_event_search", "READ", false, "none"],
  ["session_trace", "READ", false, "none"],
  ["session_event_trace", "READ", false, "none"],
  ["session_event_read", "READ", false, "none"],
  // MCP resources reach the user's external server, like its mcp__ tools.
  ["list_mcp_resources", "EXTERNAL", true, "session"],
  ["list_mcp_resource_templates", "EXTERNAL", true, "session"],
  ["read_mcp_resource", "EXTERNAL", true, "session"],
];

describe("tool-risk classifier — set membership", () => {
  it("every Cairn-registered tool is classified into exactly ONE bucket", () => {
    const missing: string[] = [];
    const doubles: string[] = [];
    for (const name of Object.keys(TOOL_SCHEMAS)) {
      const inSafe = APPROVAL_SAFE_TOOLS.has(name);
      const inWrite = CAIRN_WRITE_TOOLS.has(name);
      const inExec = EXEC_TOOLS.has(name);
      const count = Number(inSafe) + Number(inWrite) + Number(inExec);
      if (count === 0) missing.push(name);
      if (count > 1) doubles.push(name);
    }
    expect(missing, `Cairn tools not classified in tool-risk.ts: ${missing.join(", ")}`).toEqual([]);
    expect(doubles, `Cairn tools double-classified in tool-risk.ts: ${doubles.join(", ")}`).toEqual([]);
  });

  it("no phantom names — every entry in APPROVAL_SAFE_TOOLS is either a Cairn tool or a known engine tool", () => {
    const phantom: string[] = [];
    for (const name of APPROVAL_SAFE_TOOLS) {
      if (name in TOOL_SCHEMAS) continue;
      if (DSH_TOOL_NAMES.has(name)) continue;
      phantom.push(name);
    }
    expect(phantom, `APPROVAL_SAFE_TOOLS references phantom names: ${phantom.join(", ")}`).toEqual([]);
  });

  it("no phantom names in CAIRN_WRITE_TOOLS", () => {
    const phantom: string[] = [];
    for (const name of CAIRN_WRITE_TOOLS) {
      if (!(name in TOOL_SCHEMAS)) phantom.push(name);
    }
    expect(phantom, `CAIRN_WRITE_TOOLS references phantom names: ${phantom.join(", ")}`).toEqual([]);
  });

  it("read-only Cairn tools do NOT prompt for approval", () => {
    // Sanity list — the exact names that used to fall through.
    for (const name of [
      "get_context", "get_item", "get_graph", "codebase_query", "codebase_map",
    ]) {
      expect(needsApproval(name), `${name} should be gate-free (read-only)`).toBe(false);
      expect(riskForTool(name)).toBe("READ");
    }
  });

  it("people reads are free; its writes ask like other Cairn writes", () => {
    for (const action of ["query", "get", "timeline", "relationships"]) {
      expect(needsApprovalForCall("people", { action })).toBe(false);
      expect(riskForCall("people", { action })).toBe("READ");
      expect(shouldAskForTool("people", "interactive", { action })).toBe(false);
    }
    for (const action of ["upsert", "link", undefined]) {
      expect(needsApprovalForCall("people", { action })).toBe(true);
      expect(riskForCall("people", { action })).toBe("WRITE_LOCAL");
    }
    expect(approvalPreview("people", { action: "link", link: "attendee", name: "Ana Ruiz" })).toBe("link attendee Ana Ruiz");
  });

  it("layout_idea_flow, codebase_reindex and codebase_annotate are WRITE (they mutate local data)", () => {
    for (const name of ["layout_idea_flow", "codebase_reindex", "codebase_annotate"]) {
      expect(riskForTool(name)).toBe("WRITE_LOCAL");
      expect(needsApproval(name)).toBe(true);
      expect(approvalGrantScope(name)).toBe("session");
    }
  });

  it("bash is EXEC with a command grant scope; subagent is EXEC with none", () => {
    expect(isShellTool("bash")).toBe(true);
    expect(isShellTool("terminal_send")).toBe(false);
    expect(riskForTool("bash")).toBe("EXEC");
    expect(approvalGrantScope("bash")).toBe("command");
    expect(riskForTool("subagent")).toBe("EXEC");
    expect(approvalGrantScope("subagent")).toBe("none");
    // `spawn_subagent` was the old phantom name — it must NOT be treated as the
    // real tool. It falls through to the conservative WRITE_LOCAL default.
    expect(riskForTool("spawn_subagent")).toBe("WRITE_LOCAL");
  });

  // Q6: `pwsh` and `str_replace_editor` are retired — nothing registers
  // them live (only `bash` / `write` / `edit` in agent/tool-types). They fall
  // through to the unknown-tool default (WRITE_LOCAL), which still asks —
  // fail-closed, never silently allowed. legacy-import.ts stamps replayed
  // calls risk READ and never consults risk, so old history needs no entry.
  it("retired names (pwsh, str_replace_editor) fail closed via the unknown-tool default", () => {
    for (const name of ["pwsh", "str_replace_editor"]) {
      expect(needsApproval(name), `${name} must still ask`).toBe(true);
      expect(riskForTool(name), `${name} risk`).toBe("WRITE_LOCAL");
    }
    // No standing command grant for a name with no shell registration…
    expect(isShellTool("pwsh")).toBe(false);
    expect(approvalGrantScope("pwsh")).toBe("session");
    // …but old history still renders: the preview keeps the shell branch.
    expect(approvalPreview("pwsh", { command: "git status" })).toBe("git status");
    // A connector call with no arguments has no preview, never a bare "{}".
    expect(approvalPreview("mcp__atl1__getAccessibleAtlassianResources", {})).toBe("");
  });

  it("approval cards preview what the consolidated Cairn writes will do", () => {
    expect(approvalPreview("edit_note", { noteId: "n1", newString: "New text" })).toBe("New text");
    expect(approvalPreview("update_tasks", { cardIds: ["c1"], title: "Ship it" })).toBe("Ship it");
    expect(approvalPreview("task_progress", { cardId: "c1", action: "log", message: "Tests green" })).toBe("Tests green");
    expect(approvalPreview("delete", { type: "note", id: "n9" })).toBe("note n9");
  });

  it("continuable-control tools: delegate/send_message/interrupt_agent are one-off EXEC, list_agents is READ", () => {
    for (const name of ["delegate", "send_message", "interrupt_agent"]) {
      expect(riskForTool(name)).toBe("EXEC");
      expect(needsApproval(name)).toBe(true);
      // One-off decisions — a standing session grant would be overbroad.
      expect(approvalGrantScope(name)).toBe("none");
    }
    expect(riskForTool("list_agents")).toBe("READ");
    expect(needsApproval("list_agents")).toBe(false);
    expect(approvalGrantScope("list_agents")).toBe("none");
  });

  it("every registered engine coding-stack tool maps to its expected risk bucket", () => {
    for (const [name, risk, gated, scope] of DSH_TOOL_EXPECTATIONS) {
      expect(riskForTool(name), `${name} risk`).toBe(risk);
      expect(needsApproval(name), `${name} gated`).toBe(gated);
      expect(approvalGrantScope(name), `${name} grant scope`).toBe(scope);
    }
  });

  it("mcp__ / svc__ prefixes classify as EXTERNAL and never gain a standing grant path", () => {
    expect(riskForTool("mcp__github__create_issue")).toBe("EXTERNAL");
    expect(riskForTool("svc__internal__ping")).toBe("EXTERNAL");
    expect(approvalGrantScope("mcp__x__y")).toBe("session");
    expect(approvalGrantScope("svc__x__y")).toBe("session");
  });

  it("unknown tools fail closed — needsApproval=true, WRITE_LOCAL risk", () => {
    expect(needsApproval("some_new_tool_not_yet_classified")).toBe(true);
    expect(riskForTool("some_new_tool_not_yet_classified")).toBe("WRITE_LOCAL");
  });

  it("retired str_replace_editor has no read-only carve-out (Q6) — every call gates", () => {
    // The old `command:"view"` exemption is gone with the tool: unknown names
    // fall back to the name-only gate, which asks.
    expect(needsApprovalForCall("str_replace_editor", { command: "view", path: "/x" })).toBe(true);
    expect(needsApprovalForCall("str_replace_editor", { command: "create", path: "/x" })).toBe(true);
    expect(needsApprovalForCall("str_replace_editor", { command: "str_replace", path: "/x" })).toBe(true);
    // No args → falls back to the name-only gate (still gated).
    expect(needsApprovalForCall("str_replace_editor")).toBe(true);
    // Other tools are unaffected by the args-aware path.
    expect(needsApprovalForCall("bash", { command: "view" })).toBe(true);
    expect(needsApprovalForCall("read", {})).toBe(false);
  });
});
