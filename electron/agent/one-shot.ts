/**
 * One-shot completions: a single model call with no tools or session (commit
 * messages, PR descriptions, flow summaries, PRDs). Goes through the same route
 * and stream as the loop, so protocol pinning and usage accounting match.
 */
import type { AssistantMessage } from "@earendil-works/pi-ai";
import { createRouteStream } from "./provider";
import type { LLMConfig } from "../lib/llm";
import { ensureAiConsent, recordUsage } from "./host-store";
import { routeFromConfig } from "./route";
import { randomUUID } from "node:crypto";
import { isOpencodeEndpoint } from "../../shared/agent/app-identity";

export interface OneShotOptions {
  systemPrompt: string;
  userPrompt: string;
  config: LLMConfig;
  /** Usage source for the usage recorder (e.g. "commit-message", "prd"). */
  source: string;
  projectId?: string;
  workspaceId?: string;
  sessionId?: string;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  /** Called with each piece of reply text as it streams in. */
  onText?: (delta: string) => void;
}

/**
 * Rejects when the model call fails or returns nothing. A caller abort resolves
 * with whatever text had arrived.
 */
export async function runOneShot(opts: OneShotOptions): Promise<string> {
  const { systemPrompt, userPrompt, config, source, projectId, workspaceId, sessionId, maxTokens, temperature, signal, onText } = opts;
  const route = routeFromConfig(config);
  // First request to a new cloud host asks the person (shared/agent/ai-privacy.ts).
  // A caller abort (Stop, a timeout) ends the wait for that answer; the dialog itself stays.
  await untilAborted(ensureAiConsent(route.baseUrl), signal);
  if (signal?.aborted) return "";
  // OpenCode rejects a request with no x-opencode-session (400 MissingSessionID).
  // A one-shot has no session, so it gets one id of its own for this call.
  const opencodeSession = isOpencodeEndpoint(route.baseUrl) ? sessionId ?? randomUUID() : undefined;
  const { model, streamFn } = createRouteStream(
    opencodeSession ? { ...route, headers: { ...route.headers, "x-opencode-session": opencodeSession } } : route,
  );

  const stream = streamFn(model, { systemPrompt, messages: [{ role: "user", content: userPrompt, timestamp: Date.now() }] }, {
    signal,
    ...(opencodeSession ? { sessionId: opencodeSession } : {}),
    ...(maxTokens ? { maxTokens } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
  });
  for await (const ev of stream) {
    if (onText && ev.type === "text_delta" && ev.delta) onText(ev.delta);
  }
  const result: AssistantMessage = await stream.result();

  try {
    recordUsage({
      source: source as never,
      sessionId: sessionId ?? "one-shot",
      projectId, workspaceId,
      provider: config.provider ?? "openai",
      model: config.model,
      baseUrl: config.baseUrl,
      promptTokens: result.usage.input + result.usage.cacheRead + result.usage.cacheWrite,
      completionTokens: result.usage.output,
      reasoningTokens: (result.usage as { reasoning?: number }).reasoning ?? 0,
      cacheReadTokens: result.usage.cacheRead,
      cacheCreationTokens: result.usage.cacheWrite,
    } as never);
  } catch { /* best-effort */ }

  const text = result.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  if (result.stopReason === "error") throw new Error(result.errorMessage || "Model request failed.");
  if (result.stopReason === "aborted") return text;
  if (!text.trim()) throw new Error("The model returned an empty response.");
  return text;
}

/** Settle with `p`, or with nothing as soon as `signal` aborts. */
function untilAborted<T>(p: Promise<T>, signal?: AbortSignal): Promise<T | void> {
  if (!signal) return p;
  if (signal.aborted) return Promise.resolve();
  return new Promise<T | void>((resolve, reject) => {
    const onAbort = () => resolve();
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => { signal.removeEventListener("abort", onAbort); resolve(v); },
      (e) => { signal.removeEventListener("abort", onAbort); reject(e); },
    );
  });
}
