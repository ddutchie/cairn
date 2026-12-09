"use client";

import { useState, useEffect } from "react";
import { ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { Badge } from "@/components/ui/badge";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/utils";
import type { McpServerConfig } from "@/types";
import { formatBytesSI, formatCompact } from "../../../../shared/format/number";
import { MCP_INSTRUCTION_MAX_BYTES } from "../../../../shared/agent/prompt-markers";
import { mcpToolKind, type McpToolKind } from "../../../../shared/agent/tool-names";
import type { McpToolInfo } from "../../../../shared/types/tools";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip } from "@/components/ui/tooltip";

const KIND_ORDER: readonly McpToolKind[] = ["read", "write", "delete", "other"];
const KIND_LABEL: Record<McpToolKind, string> = { read: "Read", write: "Write", delete: "Delete", other: "Other" };
const KIND_HINT: Record<McpToolKind, string> = {
  read: "Look things up without changing anything",
  write: "Create, change or send things",
  delete: "Remove things",
  other: "Neither the server's hints nor the tool's name say what it does",
};

/** A server's tools in read / write / delete / other groups, each sorted by name. Empty groups are left out. */
export function groupTools(tools: readonly McpToolInfo[]): Array<{ kind: McpToolKind; tools: McpToolInfo[] }> {
  return KIND_ORDER
    .map((kind) => ({ kind, tools: tools.filter((t) => (t.kind ?? mcpToolKind(t.name)) === kind).sort((a, b) => a.name.localeCompare(b.name)) }))
    .filter((g) => g.tools.length > 0);
}

/**
 * Expandable per-tool enable/disable checklist for an MCP server. Lists the
 * server's individual tools (fetched live) in read / write / delete groups, with
 * a switch each and one per group; toggling off adds
 * the tool to the server's workspace-wide `disabledTools` list so it's hidden
 * from the AI everywhere the server is used.
 */
export function McpToolList({ server }: { server: McpServerConfig }) {
  const [open, setOpen] = useState(false);
  const { state, fetchMcpTools, setMcpToolEnabled, setMcpToolsEnabled } = useCairnStore(
    useShallow((s) => ({
      state: s.mcpTools[server.id],
      fetchMcpTools: s.fetchMcpTools,
      setMcpToolEnabled: s.setMcpToolEnabled,
      setMcpToolsEnabled: s.setMcpToolsEnabled,
    }))
  );

  const disabled = new Set(server.disabledTools ?? []);
  const tools = state?.tools ?? [];
  const loading = state?.loading ?? false;

  // Fetch once when first expanded (or if a prior fetch left no data).
  useEffect(() => {
    if (open && !state) void fetchMcpTools(server.id);
  }, [open, state, fetchMcpTools, server.id]);

  const enabledCount = tools.length - tools.filter((t) => disabled.has(t.name)).length;
  const enabledTools = tools.filter((t) => !disabled.has(t.name));
  const estimateTokens = (list: typeof tools) => list.reduce((n, t) => n + (t.tokens ?? 0), 0);
  const totalTokens = estimateTokens(tools);
  const enabledTokens = estimateTokens(enabledTools);
  const fmtTokens = (n: number) => formatCompact(n);
  const tokenLabel = tools.length > 0 ? `~${fmtTokens(enabledTokens)} tokens` + (enabledCount !== tools.length ? ` of ~${fmtTokens(totalTokens)}` : "") : null;
  const isHeavy = enabledTokens > 10000;
  const groups = groupTools(tools);

  return (
    <div className="rounded-md border border-[var(--border)] bg-[var(--surface-2)]">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left"
      >
        {open ? <ChevronDown size={12} className="text-[var(--text-tertiary)] shrink-0" /> : <ChevronRight size={12} className="text-[var(--text-tertiary)] shrink-0" />}
        <span className="text-sm text-[var(--text-secondary)]">Tools</span>
        <span className="text-xs text-[var(--text-tertiary)]">
          {tools.length > 0 ? `${enabledCount} of ${tools.length} enabled` : "manage which tools the AI can use"}
        </span>
        {tokenLabel && (
          <Badge
            size="xs"
            color={isHeavy ? "var(--warning)" : undefined}
            className="font-mono"
            title={`Estimated prompt tokens for the tool definitions (full definition incl. input schema). Disable tools to reduce context.`}
          >
            {tokenLabel}
          </Badge>
        )}
        <span className="ml-auto flex items-center gap-1">
          {loading && <Spinner size={11} tone="muted" />}
          <span
            role="button"
            tabIndex={0}
            aria-label="Refresh tool list"
            onClick={(e) => { e.stopPropagation(); void fetchMcpTools(server.id); }}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); void fetchMcpTools(server.id); } }}
            className="p-0.5 rounded text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-3)] transition-colors cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-[var(--accent)]"
          >
            <RefreshCw size={11} />
          </span>
        </span>
      </button>

      {open && (
        <div className="px-2.5 pb-2 pt-0.5">
          {state?.instructions && <ServerInstructions text={state.instructions} tokens={state.instructionsTokens} />}
          {state?.error ? (
            <p className="text-xs text-[var(--danger)] py-1.5">{state.error}</p>
          ) : tools.length === 0 ? (
            <p className="text-xs text-[var(--text-tertiary)] py-1.5">
              {loading ? "Loading tools…" : "No tools reported by this server."}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {groups.map((g) => {
                const on = g.tools.filter((t) => !disabled.has(t.name));
                const allOn = on.length === g.tools.length;
                return (
                  <section key={g.kind} data-testid={`mcp-tool-group-${g.kind}`} aria-label={`${KIND_LABEL[g.kind]} tools`}>
                    <div className="flex items-center gap-1.5 border-b border-[var(--border)] pb-1 mb-0.5">
                      <Tooltip content={KIND_HINT[g.kind]} side="top">
                        <span className="text-xs font-medium text-[var(--text-primary)]">{KIND_LABEL[g.kind]}</span>
                      </Tooltip>
                      <span className="text-2xs text-[var(--text-tertiary)]">
                        {allOn ? `${g.tools.length} ${g.tools.length === 1 ? "tool" : "tools"}` : `${on.length} of ${g.tools.length} on`}
                      </span>
                      <span className="text-2xs font-mono text-[var(--text-tertiary)]">~{fmtTokens(estimateTokens(on))}</span>
                      <Toggle
                        className="ml-auto"
                        checked={allOn}
                        label={allOn ? `Turn off all ${KIND_LABEL[g.kind].toLowerCase()} tools` : `Turn on all ${KIND_LABEL[g.kind].toLowerCase()} tools`}
                        onCheckedChange={() => void setMcpToolsEnabled(server.id, g.tools.map((t) => t.name), !allOn)}
                      />
                    </div>
                    <ul className="flex flex-col gap-0.5">
                      {g.tools.map((t) => {
                        const isEnabled = !disabled.has(t.name);
                        const oneTokens = t.tokens ?? 0;
                        return (
                          <li key={t.name} className="flex items-start gap-2 py-1">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="text-sm text-[var(--text-secondary)] font-mono truncate">{t.name}</span>
                                <span className="text-2xs font-mono px-1 py-0 rounded border border-[var(--border)] bg-[var(--surface)] text-[var(--text-tertiary)] shrink-0" title="Estimated tokens for this tool's definition">~{fmtTokens(oneTokens)}</span>
                              </div>
                              {t.description && (
                                <div className="text-xs text-[var(--text-tertiary)] line-clamp-2">{t.description}</div>
                              )}
                            </div>
                            <button
                              onClick={() => void setMcpToolEnabled(server.id, t.name, !isEnabled)}
                              role="switch"
                              aria-checked={isEnabled}
                              aria-label={`${isEnabled ? "Disable" : "Enable"} ${t.name}`}
                              className={cn(
                                "relative inline-flex h-4 w-7 items-center rounded-full transition-colors flex-shrink-0 mt-0.5",
                                isEnabled ? "bg-[var(--accent)]" : "bg-[var(--surface-3)] border border-[var(--border)]"
                              )}
                            >
                              <span className={cn("inline-block h-3 w-3 rounded-full bg-[var(--surface)] shadow-elev-1 transition-transform", isEnabled ? "translate-x-3.5" : "translate-x-0.5")} />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * The server's instructions, as the agent gets them: Cairn adds them to the system prompt of every
 * session the server is attached to. Collapsed by default; they can run to pages.
 */
function ServerInstructions({ text, tokens }: { text: string; tokens?: number }) {
  const cut = new TextEncoder().encode(text).length > MCP_INSTRUCTION_MAX_BYTES;
  return (
    <details data-testid="mcp-server-instructions" className="mb-2 rounded-md border border-[var(--border)] bg-[var(--surface)] group">
      <summary className="flex cursor-pointer select-none items-center gap-1.5 px-2 py-1 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
        <span className="font-medium">Server instructions</span>
        {typeof tokens === "number" && <span className="text-2xs font-mono text-[var(--text-tertiary)]">~{formatCompact(tokens)}</span>}
        <span className="text-2xs text-[var(--text-tertiary)]">added to the agent&apos;s system prompt</span>
      </summary>
      <div className="border-t border-[var(--border)] px-2 py-1.5">
        {cut && (
          <p className="mb-1 text-2xs text-[var(--text-tertiary)]">
            Longer than {formatBytesSI(MCP_INSTRUCTION_MAX_BYTES)}: the agent gets the first {formatBytesSI(MCP_INSTRUCTION_MAX_BYTES)} only.
          </p>
        )}
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-2xs font-mono text-[var(--text-secondary)]">{text}</pre>
      </div>
    </details>
  );
}
