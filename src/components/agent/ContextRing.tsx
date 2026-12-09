"use client";

import React, { useEffect, useSyncExternalStore, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { X } from "lucide-react";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { formatBalance, formatUsd } from "../../../shared/chat/provider-credits";
import { formatCompact } from "../../../shared/format/number";
import { aiClient } from "@/lib/ipc/ai";
import { runtimeClient } from "@/lib/ipc/runtime";
import { hasElectron } from "@/lib/ipc/client";
import { Tooltip } from "@/components/ui/tooltip";
import type { TokenBreakdown } from "@/types";
import { cacheHitColor } from "@/lib/cache-metrics";
// The ring glyph is ContextRingGlyph; the popover, cache, cost and account-balance sections below are specific to this view.
import { ContextRingGlyph, type ContextRingCategory } from "./ContextRingGlyph";
import { IconButton } from "@/components/ui/icon-button";

/** Provider remaining-balance (account-level), the desktop CreditInfo shape. */
interface ProviderBalance {
  remaining: number | null;
  usage: number | null;
  limit: number | null;
  isFreeTier: boolean | null;
  currency: "USD" | "CNY";
}

/** Re-probe the balance at most once per minute regardless of how many ring instances mount. */
const BALANCE_TTL_MS = 60_000;

interface BalanceEntry {
  key: string;
  data: ProviderBalance | null;
  fetchedAt: number;
}

// Shared module-level balance cache, read through useSyncExternalStore so every
// ring instance (chat header, agent pane) sees the same data without duplicate
// probes. `balanceCache` is always replaced wholesale (never mutated) so the
// getSnapshot reference stays stable between store changes.
let balanceCache: BalanceEntry | null = null;
const balanceListeners = new Set<() => void>();

function balanceSnapshot(): BalanceEntry | null {
  return balanceCache;
}

function balanceSubscribe(onStoreChange: () => void): () => void {
  balanceListeners.add(onStoreChange);
  return () => {
    balanceListeners.delete(onStoreChange);
  };
}

function updateBalance(entry: BalanceEntry): void {
  balanceCache = entry;
  for (const l of balanceListeners) l();
}

// In-flight probe shared across concurrently-mounted ring instances: when a
// cold/expired cache is probed by one ring, the others reuse its promise
// instead of firing duplicate IPC requests. Cleared once the probe settles.
let inflightBalance: { key: string; promise: Promise<ProviderBalance | null> } | null = null;

async function fetchBalance(baseUrl: string, apiKey: string): Promise<ProviderBalance | null> {
  if (typeof window === "undefined" || !hasElectron("ai")) return null;
  try {
    const info = await aiClient.fetchKeyInfo({ baseUrl, apiKey });
    if (!info) return null;
    return {
      remaining: info.remaining,
      usage: info.usage,
      limit: info.limit,
      isFreeTier: info.isFreeTier,
      currency: info.currency,
    };
  } catch {
    return null;
  }
}

/**
 * Lazily fetch the active provider's remaining balance via the same IPC the
 * settings panel uses. TTL-cached (shared) so the chat header, agent pane and
 * message rings use one probe per minute. Returns null while loading, when the
 * provider exposes no credits, or offline — the ring hides the row then.
 */
function useProviderBalance(enabled: boolean): ProviderBalance | null {
  const { baseUrl, apiKey } = useCairnStore(
    useShallow((s) => ({ baseUrl: s.aiConfig?.baseUrl ?? "", apiKey: s.aiConfig?.apiKey ?? "" })),
  );
  const entry = useSyncExternalStore(balanceSubscribe, balanceSnapshot, balanceSnapshot);
  const key = `${baseUrl}::${apiKey}`;

  useEffect(() => {
    if (!enabled) return;
    const cached = balanceCache;
    if (cached && cached.key === key && Date.now() - cached.fetchedAt < BALANCE_TTL_MS) return;
    // No key (local/offline) → nothing to query; credit endpoints are all authed.
    if (!apiKey) {
      updateBalance({ key, data: null, fetchedAt: Date.now() });
      return;
    }
    // Another ring is already probing this provider — reuse its request.
    if (inflightBalance && inflightBalance.key === key) return;
    const promise = fetchBalance(baseUrl, apiKey);
    inflightBalance = { key, promise };
    void promise.then((data) => {
      updateBalance({ key, data, fetchedAt: Date.now() });
      if (inflightBalance && inflightBalance.key === key) inflightBalance = null;
    });
  }, [enabled, key, baseUrl, apiKey]);

  return entry && entry.key === key ? entry.data : null;
}

interface ContextRingProps {
  promptTokens: number;
  contextLimit: number;
  breakdown?: TokenBreakdown;
  /** Total completion tokens for this turn (answer + reasoning, if any). */
  completionTokens?: number;
  /** Subset of completionTokens spent on reasoning/thinking. 0/undefined if the model didn't split. */
  reasoningTokens?: number;
  /** Prompt tokens served from the provider's cache this turn (0 when the provider doesn't cache/report). */
  cacheReadTokens?: number;
  /** Prompt tokens written to the provider's cache this turn (0 when not split out). */
  cacheCreationTokens?: number;
  /** Provider-reported USD cost of the turn (e.g. Neuralwatt usage.cost), when present. */
  costUsd?: number;
  /** Show the account-level provider balance row (default true; off for subagent rings). */
  showBalance?: boolean;
  /** The session the usage belongs to: enables "Show last request" (the request capture). */
  sessionId?: string;
  /** Ring diameter in px. Default 16. */
  size?: number;
  /** Stroke width in px. Default 2. */
  stroke?: number;
}

export function ContextRing({
  promptTokens,
  contextLimit,
  breakdown,
  completionTokens,
  reasoningTokens,
  cacheReadTokens,
  cacheCreationTokens,
  costUsd,
  showBalance = true,
  sessionId,
  size = 16,
  stroke = 2,
}: ContextRingProps) {
  const [isOpen, setIsOpen] = useState(false);
  const balance = useProviderBalance(showBalance);

  const cacheRead = cacheReadTokens ?? 0;
  const cacheCreation = cacheCreationTokens ?? 0;
  const hasCache = cacheRead > 0 || cacheCreation > 0;

  const pct  = Math.min(promptTokens / contextLimit, 1);

  const colour =
    pct > 0.85 ? "var(--danger)" :
    pct > 0.65 ? "var(--warning, #f59e0b)" :
    "var(--accent)";

  const pctLabel = `${Math.round(pct * 100)}%`;

  // One note per session: the same ring is reused when the pane switches sessions, and a reply for
  // one session (setting or clearing its note) must not touch another's.
  const [requestNotes, setRequestNotes] = useState<Readonly<Record<string, string>>>({});
  const requestNote = sessionId ? requestNotes[sessionId] ?? null : null;
  const setNote = (sid: string, text: string | null) => setRequestNotes((notes) => {
    const next = { ...notes };
    if (text === null) delete next[sid]; else next[sid] = text;
    return next;
  });

  // The engine measures each request and scales the parts to the provider's count. A request
  // without a breakdown (an older log, a provider that reported nothing) shows its total only:
  // guessing the parts would put everything unexplained under one of them.
  const measured = !!breakdown;
  const system = breakdown?.systemPrompt ?? 0;
  const tools = breakdown?.tools ?? 0;
  const rules = breakdown?.rules ?? 0;
  const skills = breakdown?.skills ?? 0;
  const mcp = breakdown?.mcp ?? 0;
  const subagent = breakdown?.subagentDefinitions ?? 0;
  const toolOutputs = breakdown?.toolOutputs ?? 0;
  const conversation = breakdown?.conversation ?? 0;

  const revealRequest = async () => {
    if (!sessionId) return;
    const forSession = sessionId;
    try {
      const { path } = await runtimeClient.revealLastRequest({ sessionId: forSession });
      setNote(forSession, path ? null : "No saved requests yet. Turn on Save model requests in Settings → Agent, then send a message.");
    } catch (err) {
      setNote(forSession, err instanceof Error ? err.message : String(err));
    }
  };


  const thinkingTokens = reasoningTokens ?? 0;
  const answerTokens = Math.max(0, (completionTokens ?? 0) - thinkingTokens);

  const categories = !measured ? [{ label: "Prompt", count: promptTokens, color: "var(--accent)" }] : [
    { label: "System prompt", count: system, color: "var(--muted-fg)" },
    { label: "Tool definitions", count: tools, color: "var(--accent)" },
    { label: "Rules", count: rules, color: "var(--text-tertiary)" },
    { label: "Skills", count: skills, color: "var(--warning)" },
    { label: "MCP", count: mcp, color: "var(--border)" },
    { label: "Subagent definitions", count: subagent, color: "var(--info)" },
    { label: "Conversation", count: conversation, color: "var(--success)" },
    { label: "Tool outputs", count: toolOutputs, color: "var(--danger)" },
  ];

  function formatTokenCount(num: number): string {
    return formatCompact(num, { upper: true });
  }

  // Ordered breakdown slices for the ring (its 8 categories).
  const ringCategories: ContextRingCategory[] = categories.map((c) => ({ key: c.label, value: c.count, color: c.color }));

  const ringSvg = (
    <div className="cursor-pointer select-none flex-shrink-0 hover:opacity-80 transition-opacity flex items-center justify-center">
      <ContextRingGlyph
        usage={{ promptTokens, contextLimit, contextWindow: contextLimit }}
        size={size}
        strokeWidth={stroke}
        categories={ringCategories}
        fillColor={colour}
      />
    </div>
  );

  const trigger = (
    <Popover.Trigger asChild>
      {ringSvg}
    </Popover.Trigger>
  );

  return (
    <Popover.Root open={isOpen} onOpenChange={setIsOpen}>
      {isOpen ? (
        trigger
      ) : (
        <Tooltip
          content={
            hasCache
              ? `Context: ${promptTokens.toLocaleString()} / ${contextLimit.toLocaleString()} tokens (${pctLabel}) · ${formatTokenCount(cacheRead)} cached`
              : `Context: ${promptTokens.toLocaleString()} / ${contextLimit.toLocaleString()} tokens (${pctLabel})`
          }
          side="bottom"
        >
          {trigger}
        </Tooltip>
      )}
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="end"
          sideOffset={8}
          className="z-50 w-72 rounded-xl bg-[var(--surface-3)] border border-[var(--border)] p-4 shadow-elev-2 text-xs text-[var(--text-secondary)] select-none focus:outline-none animate-fade-in"
        >
          {/* Header */}
          <div className="flex items-center justify-between mb-2">
            <span className="font-semibold text-[var(--text-primary)] text-sm">Context Usage</span>
            <Popover.Close asChild>
              <IconButton label="Close" className="size-auto text-[var(--text-tertiary)] hover:text-[var(--text-primary)] p-1 hover:bg-[var(--surface-2)] cursor-pointer">
                <X size={12} />
              </IconButton>
            </Popover.Close>
          </div>

          {/* Info row */}
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[var(--text-primary)]">{pctLabel} Full</span>
            <span className="text-[var(--text-tertiary)]">
              ~{formatTokenCount(promptTokens)} / {formatTokenCount(contextLimit)} Tokens
            </span>
          </div>

          {/* Segmented bar */}
          <div className="w-full h-1.5 bg-[var(--border)] rounded-full overflow-hidden flex my-3">
            {categories.map((c) => {
              const widthPct = (c.count / contextLimit) * 100;
              if (widthPct <= 0) return null;
              return (
                <div
                  key={c.label}
                  style={{ width: `${widthPct}%`, backgroundColor: c.color }}
                  className="h-full transition-all duration-300"
                  title={`${c.label}: ${c.count.toLocaleString()} tokens`}
                />
              );
            })}
          </div>

          {/* Legend */}
          <div className="space-y-1.5 mt-2">
            {categories.map((c) => {
              if (c.count === 0 && (c.label === "Rules" || c.label === "MCP" || c.label === "Subagent definitions" || c.label === "Skills")) return null;
              const label = c.label === "Rules" ? "Project instructions" : c.label === "MCP" ? "Connector tools" : c.label;
              return (
                <div key={c.label} className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5">
                    <div className="w-2.5 h-2.5 rounded-sm opacity-90" style={{ backgroundColor: c.color }} />
                    <span className="text-[var(--text-secondary)]">{label}</span>
                  </div>
                  <span className="font-mono text-[var(--text-primary)] font-medium">
                    {formatTokenCount(c.count)}
                  </span>
                </div>
              );
            })}
          </div>

          {!measured && promptTokens > 0 && (
            <p className="mt-2 text-2xs text-[var(--text-tertiary)]">No breakdown for this request: it was sent before Cairn measured requests.</p>
          )}
          {measured && (
            <p className="mt-2 text-2xs text-[var(--text-tertiary)]">Estimated from the request, scaled to the provider&apos;s count.</p>
          )}
          {sessionId && hasElectron("runtime") && (
            <div className="mt-2">
              <button type="button" onClick={() => void revealRequest()} className="text-xs text-[var(--accent)] hover:underline cursor-pointer">
                Show last request
              </button>
              {requestNote && <p className="mt-1 text-2xs text-[var(--text-tertiary)]">{requestNote}</p>}
            </div>
          )}

          {/* Output breakdown — only shown after the first turn completes */}
          {typeof completionTokens === "number" && completionTokens > 0 && (
            <div className="mt-3 pt-3 border-t border-[var(--border)] space-y-1.5">
              <div className="text-xs font-semibold text-[var(--text-primary)] mb-1">Output</div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-secondary)]">Answer</span>
                <span className="font-mono text-[var(--text-primary)] font-medium">{formatTokenCount(answerTokens)}</span>
              </div>
              {thinkingTokens > 0 && (
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                    <div className="w-2.5 h-2.5 rounded-sm opacity-90" style={{ backgroundColor: "var(--accent)" }} />
                    Thinking
                  </span>
                  <span className="font-mono text-[var(--text-primary)] font-medium">{formatTokenCount(thinkingTokens)}</span>
                </div>
              )}
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-tertiary)]">Total</span>
                <span className="font-mono text-[var(--text-tertiary)]">{formatTokenCount(completionTokens)}</span>
              </div>
            </div>
          )}

          {/* Prompt cache — tokens served from / written to the provider's cache
              (Anthropic cache_read_input_tokens / OpenAI cached_tokens). Shown
              whenever the provider reported any cached tokens this turn. */}
          {hasCache && (
            <div className="mt-3 pt-3 border-t border-[var(--border)] space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
                  <div className="w-2.5 h-2.5 rounded-sm opacity-90" style={{ backgroundColor: "var(--warning)" }} />
                  Prompt cache
                </span>
                <span className="font-mono text-[var(--text-primary)] font-medium">
                  {formatTokenCount(cacheRead)} read
                  {cacheCreation > 0 && <span className="text-[var(--text-tertiary)]"> · {formatTokenCount(cacheCreation)} written</span>}
                </span>
              </div>
              {cacheRead > 0 && promptTokens > 0 && (
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[var(--text-tertiary)]">% of input cached</span>
                  <span className="font-mono font-medium" style={{ color: cacheHitColor(Math.min(cacheRead / promptTokens, 1)) }}>
                    {Math.round(Math.min(cacheRead / promptTokens, 1) * 100)}%
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Cost — shown whenever the provider reported a USD cost for the turn
              (including $0 from a quota diff, which means "cost was checked but
              is below the provider's reported precision"). */}
          {typeof costUsd === "number" && costUsd >= 0 && (
            <div className="mt-3 pt-3 border-t border-[var(--border)] flex items-center justify-between text-xs">
              <span className="text-[var(--text-secondary)]">Cost</span>
              <span className="font-mono text-[var(--text-primary)] font-semibold">
                {costUsd === 0 ? "<$0.01" : formatUsd(costUsd)}
              </span>
            </div>
          )}

          {/* Balance — account-level provider remaining credits. Hidden when the
              provider exposes none, when offline, or on subagent rings. */}
          {showBalance && balance && (balance.remaining != null || balance.usage != null || balance.isFreeTier === true) && (
            <div className="mt-3 pt-3 border-t border-[var(--border)] flex items-center justify-between text-xs">
              <span className="text-[var(--text-secondary)]">Balance</span>
              <span className="font-mono text-[var(--text-primary)] font-semibold">
                {formatBalance(balance)}
              </span>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
