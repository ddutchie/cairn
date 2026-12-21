/**
 * Heartbeat runner: approvals.
 *
 * Split out of `../heartbeat-runner.ts`, which re-exports every part so
 * existing imports keep working.
 */
import { PEOPLE_READ_ACTIONS } from "../../../shared/agent/tool-risk";
import type { Automation } from "../../db/automation-queries";
import { isExternalTool, isReadTool, recordStandingAllowance, standingRuleCoversTool, standingRuleTarget } from "../automation-approval";
import { RUN_SCRIPT_TOOL_NAME } from "../automation-script";
import Database from "better-sqlite3";

interface PendingAutomationApproval {
  tool: string;
  /** Display name for the approval card and the notification. */
  label: string;
  callId: string;
  args: Record<string, unknown>;
  db: Database.Database;
  runId: string;
  resolve: (decision: { approved: boolean; grant?: "session" | "command" }) => void;
}

export const pendingAutomationApprovals = new Map<string, PendingAutomationApproval>();

export function automationKey(runId: string, callId: string): string { return `${runId}::${callId}`; }
/**
 * Resolve a pending automation tool approval (called by the automation:approve IPC).
 * Accepts either a bare callId (legacy/best-effort) or composite runId::callId.
 * @param callId - the approval's callId (or composite key).
 * @param approved - approve or deny.
 * @param grant - "session" remembers for the rest of this turn; "always" persists
 *   an "always allow" standing rule on the automation so future runs skip it.
 */

export function resolveAutomationApproval(callId: string, approved: boolean, grant?: "session" | "always"): void {
  let pending = pendingAutomationApprovals.get(callId);
  let key = callId;
  if (!pending) {
    // Try any runId prefix match for bare callId fallback.
    for (const [k, v] of pendingAutomationApprovals.entries()) {
      if (k.endsWith(`::${callId}`)) { pending = v; key = k; break; }
    }
    if (!pending) return;
  }
  pendingAutomationApprovals.delete(key);
  if (grant === "always") {
    recordStandingAllowance(pending.db, pending.runId, pending.tool, pending.args);
  }
  pending.resolve({ approved, grant: grant === "session" ? "session" : undefined });
}

/**
 * The tool calls a run is waiting on, oldest first. The run watcher reads this
 * when it opens: an approval raised before then is not replayed as an event.
 */

export function listPendingAutomationApprovals(runId: string): Array<{ callId: string; tool: string; label: string }> {
  return [...pendingAutomationApprovals.values()]
    .filter((p) => p.runId === runId)
    .map((p) => ({ callId: p.callId, tool: p.tool, label: p.label }));
}

/**
 * Decide whether a tool call is auto-allowed by the automation's approval
 * policy, or must be forwarded to the user for approval. The engine seam
 * resolves via resolve({approved}) — no DB approval inbox behind it (the
 * inbox and its makeApprovalGate/parkAndWait mechanics were retired with
 * the legacy loop).
 *   - read tools + standing rules → allow
 *   - 'ask' mode → gate every write (forward)
 *   - 'auto' mode → only forward external MCP/service calls when connector-aware
 *   - 'auto-connectors' mode → as 'auto', but the tools of the connectors the
 *     automation selected (`connectorTools`) run without asking
 *   - run_script is always gated (code execution)
 * Standing-rule per-arg matching (e.g. bash:<cmd>) uses the tool's primary
 * identifier (path/note/card/title) — args are not carried through the seam.
 */

export function shouldAutoAllowAutomationTool(automation: Automation, name: string, args: Record<string, unknown>, connectorTools: ReadonlySet<string>): boolean {
  if (isReadTool(name) || (name === "people" && PEOPLE_READ_ACTIONS.has(String(args.action)))) return true;
  if (name === RUN_SCRIPT_TOOL_NAME) return false;
  const target = standingRuleTarget(name, args);
  if (automation.standingRules.some((r) => standingRuleCoversTool(r.tool, name, args) && (r.target === undefined || r.target === target))) return true;
  if (automation.approvalMode === "ask") return false;
  // 'auto-connectors' lets through only the selected connectors' tools, also
  // when none are selected (then no connector call runs unasked).
  if (automation.approvalMode === "auto-connectors" && isExternalTool(name)) return connectorTools.has(name);
  const connectorAware = (automation.requires ?? []).length > 0;
  if (connectorAware && isExternalTool(name)) return false;
  return true;
}
