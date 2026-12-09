"use client";

import { estimateToolCallTokens } from "../../../shared/agent/token-estimate";
import { formatCompact } from "../../../shared/format/number";

/**
 * How much context a tool call takes, shown in an expanded tool card: the call (name and arguments)
 * and its result, which every later request in the session sends again until it is pruned or compacted.
 * An estimate from the text (about four characters per token).
 */
export function ToolTokenEstimate({ name, args, output, resultTokens, callTokens }: { name: string; args?: unknown; output?: unknown; resultTokens?: number; callTokens?: number }) {
  // `resultTokens` and `callTokens` are counted from what the model saw; `output` may be the transcript's
  // shortened copy and `args` its redacted copy.
  const estimate = estimateToolCallTokens(name, args, resultTokens === undefined ? output : undefined);
  const call = callTokens ?? estimate.call;
  const result = resultTokens ?? estimate.result;
  if (call + result === 0) return null;
  const fmt = (n: number) => formatCompact(n, { upper: true });
  return (
    <p data-testid="tool-token-estimate" className="mt-1 text-2xs text-[var(--text-tertiary)]">
      About <span className="font-mono">{fmt(call + result)}</span> tokens of context: <span className="font-mono">{fmt(call)}</span> for the call, <span className="font-mono">{fmt(result)}</span> for the result
    </p>
  );
}
