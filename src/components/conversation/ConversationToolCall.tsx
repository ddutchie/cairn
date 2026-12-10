"use client";

import { useConversationSurface } from "./conversation-surface";
import { useState } from "react";
import { useOpenedCard } from "@/lib/conversation/opened-cards";
import { CheckCircle, ChevronDown, ChevronRight, Globe2, ShieldAlert, XCircle } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { cn, prettifyToolLabel } from "@/lib/utils";
import { CairnRefChip, ExternalRefChip, extractCairnRef } from "@/components/shared/cairn-ref-chip";
import { ConnectorToolCard, ToolPayload, type ConnectorMeta } from "@/components/shared/ConnectorToolCard";
import { ConnectorLogo } from "@/components/settings/tools/ConnectorLogo";
import { redactTranscriptValue, redactSensitiveText } from "@/lib/redact-agent-transcript";
import { sessionClient } from "@/lib/ipc/session";
import { WritingStylePromptChip, writingStyleNeedsSetup } from "@/components/shared/WritingStylePromptChip";
import { humanizeConnectorTool, humanizeTool } from "@/lib/humanize-tool";
import { cairnNameLookup } from "@/lib/cairn-name-lookup";
import { approvalPreview, approvalScopeLabel, riskForTool } from "@/lib/tool-risk";
import { registerBuiltinToolViews } from "@/lib/tool-views";
import type { ConversationToolCall } from "@/lib/conversation/message";
import { CairnToolCard } from "./CairnToolCard";
import { cairnToolView } from "./cairn-tool-views";
import { isCairnTool } from "@/lib/cairn-tool-names";
import { useCairnStore } from "@/store";
import { ToolTokenEstimate } from "@/components/shared/ToolTokenEstimate";

registerBuiltinToolViews();

const FILE_CONTEXT_TOOLS = new Set(["read", "grep", "find", "codebase_file_symbols", "codebase_reindex_file"]);
const DIFF_CONTEXT_TOOLS = new Set(["edit", "write", "write_file"]);

interface ConversationToolCallProps {
  toolCall: ConversationToolCall;
  sessionId?: string;
  connectors?: Record<string, ConnectorMeta>;
  /**
   * Set when the ask was raised inside a subagent. Its block is collapsed by
   * default, so the dock names the child here to keep asks distinguishable.
   */
  subagentId?: string;
}

function connectorForTool(name: string, connectors?: Record<string, ConnectorMeta>): ConnectorMeta | undefined {
  if (!connectors) return undefined;
  return Object.entries(connectors).find(([key]) => name.startsWith(key))?.[1];
}

function referencedPath(toolCall: ConversationToolCall): string | undefined {
  const args = toolCall.args;
  if (!args) return undefined;
  for (const key of ["filePath", "file_path", "filename", "path", "file"]) {
    if (typeof args[key] !== "string" || !args[key].trim()) continue;
    const path = args[key].trim();
    // Search tools often receive a directory in `path`; only expose a file
    // action when the argument identifies a concrete file-like path.
    if ((key === "path" || key === "file") && !/[\\/][^\\/]+\.[^\\/]+$/.test(path)) continue;
    return path;
  }
  return undefined;
}

function ApprovalCard({ toolCall, sessionId, connectors, subagentId }: ConversationToolCallProps) {
  const [pending, setPending] = useState<null | "allow" | "deny" | "always" | "command">(null);
  const risk = riskForTool(toolCall.name);
  const connector = connectorForTool(toolCall.name, connectors);
  const humanized = connector
    ? humanizeConnectorTool(toolCall.name, toolCall.args, connector.label || connector.name)
    : humanizeTool(toolCall.name, toolCall.args, cairnNameLookup);
  // Nothing has happened yet: a delete asks "Delete note", not "Deleted note".
  const summary = !connector && toolCall.name === "delete"
    ? { ...humanized, pre: humanized.pre.replace(/^Deleted\b/, "Delete").replace(/^Removed\b/, "Remove") }
    : humanized;
  // Cairn's own tools show what they are about to change (the same view the settled
  // card uses, built from the arguments alone); connector calls and Cairn tools
  // without a view show their arguments as a key/value tree, not a JSON preview.
  const cairn = !connector && isCairnTool(toolCall.name);
  const cairnPreview = cairn ? cairnToolView({ ...toolCall, ok: true, output: undefined }, { pending: true }) : null;
  const preview = connector || cairn ? "" : approvalPreview(toolCall.name, toolCall.args);
  const connectorArgs = (connector || cairn) && toolCall.args && Object.keys(toolCall.args).length > 0
    ? JSON.stringify(redactTranscriptValue(toolCall.args), null, 2)
    : undefined;
  const scope = approvalScopeLabel(toolCall.name);
  const command = typeof toolCall.args?.command === "string" ? toolCall.args.command : undefined;
  if (!sessionId || !toolCall.callId) return <ToolCallBody toolCall={toolCall} />;
  const respond = (approved: boolean, grant?: "command" | "session" | "workspace") => {
    if (pending) return;
    setPending(grant === "workspace" ? "always" : grant === "command" ? "command" : approved ? "allow" : "deny");
    void sessionClient.respondTool(sessionId, toolCall.callId!, approved, grant as never, grant === "command" ? command : undefined, toolCall.approvalNonce).catch(() => {});
  };
  // Workspace-persistent "Always allow" — the per-workspace grant answered for
  // Stage 3a. For bash it is command-scoped (exact `command`), for every other
  // tool it is tool-scoped. Not shown for READ (should never gate, but guard
  // anyway) and not for bare external failures that have no stable trust
  // target — those remain Allow once / Deny only.
  // A sandbox escalation (engine sandbox_permissions) widens what this one call
  // may touch; it is Allow once / Deny only and states the model's reason.
  const escalation = toolCall.approvalReason?.match(/^escalate sandbox to ([\w-]+): ([\s\S]*)$/);
  const showAlwaysAllow = risk !== "READ" && !escalation;
  return (
    <div data-testid="approval-card" className="w-full max-w-xl rounded-lg border border-[color-mix(in_srgb,var(--warning)_45%,var(--border))] bg-[color-mix(in_srgb,var(--warning)_6%,var(--surface))] px-3 py-2.5">
      <div className="flex items-start gap-2">
        {connector
          ? <ConnectorLogo iconSvg={connector.iconSvg} kind={connector.kind} color={connector.brandColor} size={24} />
          : risk === "EXTERNAL" ? <Globe2 size={14} className="mt-0.5 text-[var(--warning)] shrink-0" /> : <ShieldAlert size={14} className="mt-0.5 text-[var(--warning)] shrink-0" />}
        <div className="min-w-0 flex-1">
          {connector && (
            <p data-testid="approval-connector" className="text-2xs text-[var(--text-tertiary)]">
              <span className="font-semibold text-[var(--text-secondary)]">{connector.label || connector.name}</span> via {connector.kind === "mcp" ? "MCP" : "HTTP service"}
            </p>
          )}
          {subagentId && (
            <p data-testid="approval-subagent" className="text-2xs text-[var(--text-tertiary)]" title={subagentId}>
              Asked by sub-agent <span className="font-mono text-[var(--text-secondary)]">{subagentId.slice(0, 8)}</span>
            </p>
          )}
          <p data-testid="approval-title" className="text-sm font-medium text-[var(--text-primary)] break-words">
            {toolCall.viewTitle ?? <>{summary.pre}{summary.obj ? <> <strong className="font-semibold">{summary.obj}</strong></> : null}</>}
          </p>
          {escalation ? (
            <>
              <p data-testid="approval-escalation" className="mt-0.5 text-2xs font-medium text-[var(--warning)]">
                Runs outside the sandbox{escalation[1] === "danger-full-access" ? " with full access to your files" : ` (${escalation[1]})`}.
              </p>
              {escalation[2] && <p className="mt-0.5 text-2xs text-[var(--text-secondary)] break-words">{escalation[2]}</p>}
            </>
          ) : (
            <p className="mt-0.5 text-2xs text-[var(--text-tertiary)]">This {scope}.</p>
          )}
        </div>
        <span className="text-2xs font-semibold tracking-wide text-[var(--warning)]">{risk}</span>
      </div>
      {cairnPreview && <div data-testid="approval-cairn-view" className="max-h-56 overflow-auto">{cairnPreview}</div>}
      {/* A Cairn tool's preview is a summary; the full (redacted) arguments stay one click away so nothing is approved unseen. */}
      {cairnPreview && connectorArgs && (
        <details data-testid="approval-cairn-args" className="mt-1">
          <summary className="cursor-pointer select-none text-2xs text-[var(--text-tertiary)] hover:text-[var(--text-secondary)]">All arguments</summary>
          <div className="max-h-48 overflow-auto"><ToolPayload label="Arguments" value={connectorArgs} /></div>
        </details>
      )}
      {(connector || (cairn && !cairnPreview)) && (connectorArgs
        ? <div className="max-h-48 overflow-auto"><ToolPayload label="Arguments" value={connectorArgs} /></div>
        : <p data-testid="approval-no-args" className="mt-1.5 text-2xs text-[var(--text-tertiary)]">No arguments.</p>)}
      {preview && <pre data-testid="approval-preview" className="mt-2 max-h-24 overflow-hidden rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-2xs leading-4 text-[var(--text-secondary)] whitespace-pre-wrap break-words">{preview}</pre>}
      <div className="mt-2 flex items-center justify-end gap-1.5 min-h-[28px]">
        {pending ? (
          <span className="flex items-center gap-1.5 text-2xs text-[var(--text-tertiary)]">
            <Spinner size={10} />
            {pending === "deny" ? "Denied" : pending === "always" ? "Allowed — remembered for this workspace" : pending === "command" ? "Allowed — remembered for this command" : "Allowed — running…"}
          </span>
        ) : (
          <>
            <button data-testid="approval-deny" onClick={() => respond(false)} className="px-2 py-1 text-2xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] rounded">Deny</button>
            {command && !escalation && <button data-testid="approval-allow-command" onClick={() => respond(true, "command")} className="px-2 py-1 text-2xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded">Always allow command</button>}
            {showAlwaysAllow && <button data-testid="approval-allow-always" onClick={() => respond(true, "workspace")} className="px-2 py-1 text-2xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded">Always allow</button>}
            <button data-testid="approval-allow-once" onClick={() => respond(true)} className="px-2.5 py-1 text-2xs font-semibold text-[var(--accent-fg)] bg-[var(--accent)] hover:opacity-90 rounded">Allow once</button>
          </>
        )}
      </div>
    </div>
  );
}

function ToolCallBody({ toolCall }: { toolCall: ConversationToolCall }) {
  const [expanded, setExpanded] = useOpenedCard(toolCall.callId);
  const setActiveContextPanel = useCairnStore((state) => state.setActiveContextPanel);
  const setSessionPresentation = useCairnStore((state) => state.setSessionPresentation);
  const showInAgentWorkbench = useCairnStore((state) => state.showInAgentWorkbench);
  const surface = useConversationSurface();
  const rv = toolCall.resultView;
  // Tool-authored title (engine `presentCall`, e.g. bash's command or
  // "Read output from background job X") beats the hand-mapped humanizer;
  // tools without one (Cairn's own, old logs) fall back to humanizeTool.
  // A completed-call replacement title (`presentResult`) wins over both.
  const summary = typeof rv?.title === "string" && rv.title
    ? { pre: rv.title }
    : toolCall.viewTitle
      ? { pre: toolCall.viewTitle }
      : humanizeTool(toolCall.name, toolCall.args, cairnNameLookup);
  // Tool-authored result body (engine `presentResult`): terminal cards carry the
  // captured output + exit status, generic cards carry reformatted content
  // blocks. Anything else (or nothing) falls back to the raw output text.
  const resultBody = (() => {
    if (!rv || typeof rv !== "object") return toolCall.output;
    if (rv.card === "terminal" && typeof rv.output === "string") return rv.output;
    if (rv.card === "generic" && Array.isArray(rv.content)) {
      const text = (rv.content as Array<{ type?: unknown; text?: unknown }>)
        .filter((b) => b?.type === "text" && typeof b.text === "string")
        .map((b) => b.text as string)
        .join("\n");
      if (text) return text;
    }
    return toolCall.output;
  })();
  const exitPill = rv?.card === "terminal"
    ? (typeof rv.exitCode === "number" ? `exit ${rv.exitCode}` : typeof rv.signal === "string" ? rv.signal : undefined)
    : undefined;
  // A failed call has no output: its result text arrives in `error`.
  const body = resultBody || (!toolCall.ok && toolCall.error ? redactSensitiveText(toolCall.error) : undefined);
  const hasOutput = Boolean(body);
  // A read-only tool's output isn't kept in the coding transcript, but its token estimate is: the card
  // still opens to show it.
  const canExpand = hasOutput || (toolCall.resultTokens ?? 0) > 0;
  const path = referencedPath(toolCall);
  const contextType = FILE_CONTEXT_TOOLS.has(toolCall.name) ? "file" : DIFF_CONTEXT_TOOLS.has(toolCall.name) ? "diff" : undefined;
  return (
    <div>
      <button type="button" onClick={() => canExpand && setExpanded(!expanded)} aria-expanded={canExpand ? expanded : undefined} className={cn("flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--surface-2)] border border-[var(--border)] w-fit text-left", canExpand && "hover:border-[var(--accent)] cursor-pointer", !canExpand && "cursor-default")}>
        {toolCall.ok ? <CheckCircle size={9} className="shrink-0 text-[var(--accent)]" /> : <XCircle size={9} className="shrink-0 text-[var(--danger)]" />}
        <span className="text-xs text-[var(--text-secondary)]">{summary.pre}{summary.obj ? <> <strong className="font-medium text-[var(--text-primary)]">{summary.obj}</strong></> : null}{!toolCall.ok && " failed"}</span>
        {exitPill && <span className="text-2xs font-mono text-[var(--text-tertiary)] border border-[var(--border)] rounded px-1">{exitPill}</span>}
        {canExpand && (expanded ? <ChevronDown size={9} className="text-[var(--text-tertiary)]" /> : <ChevronRight size={9} className="text-[var(--text-tertiary)]" />)}
      </button>
      {expanded && hasOutput && <pre className="mt-1 max-h-48 overflow-auto rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-2xs font-mono text-[var(--text-secondary)] whitespace-pre-wrap break-all">{body}</pre>}
      {expanded && <ToolTokenEstimate name={toolCall.name} args={toolCall.args} output={toolCall.output ?? toolCall.error} resultTokens={toolCall.resultTokens} callTokens={toolCall.callTokens} />}
      {path && contextType && (
        <button
          type="button"
          onClick={() => {
            // In the Agent view the file opens beside the session (editor or Diff tab);
            // in chat it opens in the preview pane of the centred view.
            if (surface === "agent") {
              showInAgentWorkbench({ type: contextType, path });
              return;
            }
            setActiveContextPanel(contextType === "file" ? { type: "file", path } : { type: "diff", path });
            setSessionPresentation("center");
          }}
          className="mt-1 text-2xs text-[var(--accent)] hover:text-[var(--text-primary)] transition-colors"
        >
          {contextType === "file" ? "Open file" : "View diff"}
        </button>
      )}
    </div>
  );
}

/** Render a tool from its durable/live state, independent of session kind. */
export function ConversationToolCall({ toolCall, sessionId, connectors, subagentId }: ConversationToolCallProps) {
  // Keyed by the per-ask nonce: engine can ask twice for one callId (the tool
  // gate, then a sandbox escalation), and the second ask must get fresh
  // buttons rather than inherit the first card's "Allowed — running…" state.
  if (toolCall.confirmRequired) return <ApprovalCard key={toolCall.approvalNonce ?? "ask"} toolCall={toolCall} sessionId={sessionId} connectors={connectors} subagentId={subagentId} />;
  if (toolCall.running) return <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[var(--surface-2)] border border-[var(--border)] w-fit"><Spinner size={9} tone="accent" /><span className="text-xs text-[var(--text-secondary)]">{prettifyToolLabel(toolCall.label)}</span></div>;
  if (toolCall.name === "get_user_writing_style" && writingStyleNeedsSetup(toolCall.output)) return <WritingStylePromptChip output={toolCall.output} />;
  const ref = toolCall.cairnRef ?? extractCairnRef(toolCall.name, toolCall.output);
  if (isCairnTool(toolCall.name)) return <CairnToolCard toolCall={toolCall} cairnRef={ref} />;
  if (ref) return <CairnRefChip toolName={toolCall.name} cairnRef={ref} ok={toolCall.ok} />;
  const connector = connectorForTool(toolCall.name, connectors);
  if (connector) return <ConnectorToolCard toolCall={{ callId: toolCall.callId, tool: toolCall.name, args: toolCall.args, output: toolCall.output, error: toolCall.error, resultTokens: toolCall.resultTokens, callTokens: toolCall.callTokens, ok: toolCall.ok, externalRef: toolCall.externalRef }} connector={connector} />;
  if (toolCall.externalRef) return <ExternalRefChip toolName={toolCall.name} externalRef={toolCall.externalRef} />;
  return <ToolCallBody toolCall={toolCall} />;
}
