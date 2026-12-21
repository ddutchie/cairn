/**
 * Usage accounting and tool-input flushing shared by the Chat Completions and
 * Responses streamers. Both emit the same `StreamEvent` stream, so the ring and
 * the Usage view must get the same numbers from either provider.
 */
import { contextLimitForModel } from "../models-dev";
import { estimatePromptTokens } from "../token-breakdown";
import { countTextTokens } from "../tokens";
import type { ChatUsage, StreamEvent } from "./types";

/** Partially accumulated tool call (arguments arrive as string deltas). */
export interface ToolAccum {
  id: string;
  name: string;
  args: string;
}

/** Mutable counters the stream loop fills while parsing events. */
export interface UsageSnapshot {
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  costUsd?: number;
  cacheReadTokens?: number;
  cacheCreationTokens?: number;
  streamedText: string;
  streamedReasoning: string;
}

/**
 * Build the ring usage from the server's prompt_tokens + the model's context
 * window (models.dev, cached), falling back to the client estimate when the
 * endpoint reported no usage. Never undefined.
 */
export async function buildChatUsage(
  config: { model: string; contextLimit?: number },
  messages: Parameters<typeof estimatePromptTokens>[0],
  tools: Parameters<typeof estimatePromptTokens>[1],
  usage: UsageSnapshot,
): Promise<ChatUsage> {
  // Manual override wins; else look up the model in models.dev; else default.
  const contextLimit = config.contextLimit ?? (await contextLimitForModel(config.model));
  const estimate = estimatePromptTokens(messages, tools);
  const prompt = usage.promptTokens != null && usage.promptTokens > 0 ? usage.promptTokens : estimate;
  const completion = usage.completionTokens ?? (usage.streamedText ? countTextTokens(usage.streamedText) : 0);
  const reasoning = usage.reasoningTokens != null && usage.reasoningTokens > 0
    ? usage.reasoningTokens
    : usage.streamedReasoning
      ? countTextTokens(usage.streamedReasoning)
      : 0;
  return {
    promptTokens: prompt,
    contextLimit,
    completionTokens: completion,
    reasoningTokens: reasoning,
    costUsd: usage.costUsd,
    cacheReadTokens: usage.cacheReadTokens,
    cacheCreationTokens: usage.cacheCreationTokens,
    // Estimated when the prompt count (the ring's denominator) came from our
    // on-device count rather than the server.
    estimated: usage.promptTokens == null || usage.promptTokens <= 0,
  };
}

/** Emit one tool-input event per accumulated tool call, in arrival order. */
export function* flushToolInputs(acc: Map<number, ToolAccum>): Generator<StreamEvent> {
  for (const tool of acc.values()) {
    let input: unknown = {};
    try {
      input = tool.args ? JSON.parse(tool.args) : {};
    } catch {
      input = { _raw: tool.args };
    }
    yield { type: "tool-input-available", toolCallId: tool.id, toolName: tool.name, input };
  }
}
