/**
 * runTurn(): the one agent loop. An async generator over AgentEvent — callers
 * persist and render the events; the loop owns model streaming, tool-call
 * validation, the permission pipeline (policy → reviewer → human), execution
 * and history. See docs/plans/agent-engine-design.md §1.
 *
 * Invariants:
 *  - every tool call gets exactly one tool result, however it ends (denied,
 *    invalid, blocked, aborted, crashed), so history is always valid to replay
 *  - `tool/call` is emitted before any side effect it describes
 *  - an approval is registered with the Gate before `approval/asked` is
 *    emitted, so a transport answering instantly cannot race the waiter
 */
import {
  validateToolCall,
  type Api,
  type AssistantMessage,
  type AssistantMessageEventStream,
  type Context,
  type JsonObject,
  type Message,
  type Model,
  type SimpleStreamOptions,
  type ToolCall,
  type ToolResultMessage,
  type UserMessage,
} from "@earendil-works/pi-ai";
import { abortableSleep, createRetryPlan, DEFAULT_RETRY, requestedDelayMs, type RetryPolicy } from "../../shared/agent/retry";
import type { AgentEvent, DecisionSource, UserImage } from "./events";
import { FULL_OUTPUT_TOOL, limitOutput, resultLimit } from "./tool-output";
import { contextTokens, estimateAll, isOverflow, isOverflowError, usedTokens, userContent, withContext, type CompactionResult, type CompactionTrigger } from "./context";
import { Gate, type AskInput } from "./gate";
import type { TurnHooks } from "./hooks";
import { callSignature, decide, type Decision, type PolicyMode } from "./policy";
import { repairInterrupted } from "./repair";
import { createReviewerState, recordVerdict, type Reviewer, type ReviewerState } from "./reviewer";
import { grantRule, offeredGrants, type GrantKind, type RiskInfo, type RuleStore } from "./rules";
import type { AgentTool, ToolOutput } from "./tool-types";
import { extractCairnRef, type CairnRef } from "../../shared/agent/cairn-ref";
import { measureRequest } from "./request-measure";
import { isOffline } from "./reachability";
import type { SessionUsageBreakdown } from "../../shared/agent/session-wire";

export type StreamFn = (model: Model<Api>, context: Context, options?: SimpleStreamOptions) => AssistantMessageEventStream;

export interface Profile {
  id: string;
  /** False for automation/heartbeat: an `ask` becomes a deny instead of waiting. */
  interactive: boolean;
  mode: PolicyMode;
  deniedTools?: readonly string[];
  externalAlwaysAsks?: boolean;
}

/** A user message waiting for a running turn. */
export interface QueuedInput {
  id: string;
  input: string;
  /** Text only the model sees with it. */
  context?: string;
  images?: readonly UserImage[];
}

export interface TurnOptions {
  sessionId: string;
  model: Model<Api>;
  streamFn: StreamFn;
  systemPrompt?: string;
  /** Provider messages so far. The loop appends to it as the turn progresses. */
  history: Message[];
  input: string;
  /** The engine or the agent wrote `input`, not the user (a goal round, a reminder, a subagent's task). */
  inputAgentAuthored?: boolean;
  /**
   * Text only the model sees, appended to this prompt (a mode reminder, an approved plan).
   * Things that change during a session belong here and not in `systemPrompt`: a changed
   * system prompt re-writes the provider's cache for the whole conversation.
   */
  context?: string;
  /** Images attached to this prompt. */
  images?: readonly UserImage[];
  tools: readonly AgentTool[];
  profile: Profile;
  rules: RuleStore;
  gate: Gate;
  /** Session the human sees asks under. A subagent asks through its parent. */
  askSessionId?: string;
  workspaceRoot: string;
  signal?: AbortSignal;
  maxSteps?: number;
  askTtlMs?: number;
  reviewer?: Reviewer;
  /** Pass the same object every turn of a session to keep the escalation counters. */
  reviewerState?: ReviewerState;
  /** Pass the same set every turn so a doom-loop "allow" is remembered. */
  doomAcked?: Set<string>;
  streamOptions?: Omit<SimpleStreamOptions, "signal">;
  /**
   * Sees each request exactly as it goes to the provider (the request capture). Called before
   * the stream starts; it must not change the request, and a throw is ignored.
   */
  onRequest?: (request: { context: Context; model: Model<Api>; options: Omit<SimpleStreamOptions, "signal">; attempt: number }) => void;
  /**
   * Messages the user sent while the turn runs. Asked before each step after the first, and before the
   * first of a turn the user didn't start (a goal round). What it returns must be handed over: it is not offered again.
   */
  takeMessages?: () => readonly QueuedInput[];
  /** Pure rewrite of the history sent to the model (e.g. tool-output pruning). The stored history is untouched. */
  transformContext?: (messages: Message[]) => Message[];
  /**
   * Context management. `compact` summarizes older history; it runs before a step when the last
   * request's size reached `threshold`, and once the provider rejects a request as too large.
   */
  compaction?: {
    threshold?: number;
    maxPerTurn?: number;
    /** Told the size of each request that went through, so a summary can be started before it is needed. Never waited for. */
    prepare?(history: readonly Message[], tokens: number): void;
    /** Whether there is anything to fold; without it `compact` is always tried. */
    canCompact?(history: readonly Message[]): boolean;
    compact(history: readonly Message[], trigger: CompactionTrigger): Promise<CompactionResult | undefined>;
  };
  /** Keeps the whole text of a result that is too long for the model; returns the id it can be read by. */
  saveOutput?: (text: string) => Promise<string>;
  /** Command hooks around the prompt, tool calls and the end of the turn. */
  hooks?: TurnHooks;
  /** Transient-error retry. Defaults to DEFAULT_RETRY; `{ enabled: false, … }` turns it off. */
  retry?: RetryPolicy;
  /** Backoff sleep; injectable for tests. Must resolve early when `signal` aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const MAX_STOP_CONTINUATIONS = 3;

export { DEFAULT_RETRY };

type RetryPlan = ReturnType<typeof createRetryPlan>;

/** Wait before sending a failed request again. False when it isn't worth it, or the turn was stopped meanwhile. */
async function* waitToRetry(o: TurnOptions, plan: RetryPlan, error: string | undefined, headers?: Record<string, string>): AsyncGenerator<AgentEvent, boolean> {
  const step = plan.next({ message: error, requestedMs: requestedDelayMs(headers, error), offline: isOffline(error, o.model.baseUrl) });
  if (!step) return false;
  yield { type: "retry", ...step, error: error ?? "" };
  await (o.sleep ?? abortableSleep)(step.delayMs, o.signal);
  return !o.signal?.aborted;
}

/**
 * One assistant response, retrying transient failures. Only retries while
 * nothing has been emitted for the attempt, so a user never sees output from an
 * attempt that is then silently replaced.
 */
async function* streamAssistant(o: TurnOptions, tools: readonly AgentTool[], sent: { request?: SessionUsageBreakdown }): AsyncGenerator<AgentEvent, AssistantMessage> {
  const plan = createRetryPlan(o.retry ?? DEFAULT_RETRY);
  for (let attempt = 0; ; attempt++) {
    let emitted = false;
    const context: Context = {
      systemPrompt: o.systemPrompt,
      messages: o.transformContext ? o.transformContext(o.history) : o.history,
      tools: tools.map(({ name, description, parameters }) => ({ name, description, parameters })),
    };
    sent.request = measureRequest(context);
    if (o.onRequest) { try { o.onRequest({ context, model: o.model, options: { sessionId: o.sessionId, ...o.streamOptions }, attempt }); } catch { /* a capture never stops a turn */ } }
    let headers: Record<string, string> | undefined;
    const stream = o.streamFn(o.model, context, {
      sessionId: o.sessionId, ...o.streamOptions, signal: o.signal,
      onResponse: (response, model) => { headers = response.headers; return o.streamOptions?.onResponse?.(response, model); },
    });
    for await (const ev of stream) {
      if (ev.type === "text_delta") { emitted = true; yield { type: "assistant/delta", text: ev.delta }; }
      else if (ev.type === "thinking_delta") { emitted = true; yield { type: "assistant/thinking", text: ev.delta }; }
      else if (ev.type !== "start" && ev.type !== "done" && ev.type !== "error") emitted = true;
    }
    const final = await stream.result();

    if (final.stopReason !== "error" || emitted || isOverflow(final, o.model.contextWindow)) return final;
    if (!(yield* waitToRetry(o, plan, final.errorMessage, headers))) return o.signal?.aborted ? { ...final, stopReason: "aborted" } : final;
  }
}

interface Prepared {
  call: ToolCall;
  tool?: AgentTool;
  args?: JsonObject;
  /** Set when the call will not run; the text becomes its error result. */
  refusal?: string;
  /** Approved while in plan mode, so the tool runs read-only. */
  readOnly?: boolean;
}

interface Resolution {
  approved: boolean;
  refusal?: string;
}

const textOf = (out: ToolOutput): string =>
  typeof out.content === "string" ? out.content : out.content.map((b) => (b.type === "text" ? b.text : "[image]")).join("\n");

function resultMessage(call: ToolCall, text: string, isError: boolean, original?: ToolOutput): ToolResultMessage {
  const content = original && typeof original.content !== "string" ? original.content : [{ type: "text" as const, text }];
  return { role: "toolResult", toolCallId: call.id, toolName: call.name, content, isError, timestamp: Date.now() };
}

export async function* runTurn(o: TurnOptions): AsyncGenerator<AgentEvent> {
  const maxSteps = o.maxSteps ?? 50;
  const reviewerState = o.reviewerState ?? createReviewerState();
  const doomAcked = o.doomAcked ?? new Set<string>();
  const recent: string[] = [];

  /** Add a prompt to the conversation; false when a hook blocked it. */
  const addPrompt = async function* (p: Omit<QueuedInput, "id">, marks: { agentAuthored?: true; queuedId?: string }): AsyncGenerator<AgentEvent, boolean> {
    const images = p.images?.length ? [...p.images] : undefined;
    const hook = await o.hooks?.userPrompt?.(p.input).catch(() => ({} as { block?: string; context?: string }));
    if (hook?.block) {
      // Not added to history: a later turn would otherwise send it to the model after all.
      yield { type: "user/message", content: p.input, ...(images ? { images } : {}), blocked: true, ...marks };
      yield { type: "error", message: `Prompt blocked by a hook: ${hook.block}` };
      return false;
    }
    const context = [hook?.context ? `<hook_context>\n${hook.context}\n</hook_context>` : "", p.context ?? ""].filter(Boolean).join("\n\n") || undefined;
    o.history.push({ role: "user", content: userContent(withContext(p.input, context), images), timestamp: Date.now() } satisfies UserMessage);
    // The context is logged with the prompt, so a replayed history matches the live one.
    yield { type: "user/message", content: p.input, ...(images ? { images } : {}), ...(context ? { context } : {}), ...marks };
    return true;
  };

  o.history.splice(0, o.history.length, ...repairInterrupted(o.history));
  yield { type: "turn/start", sessionId: o.sessionId, profile: o.profile.id };
  if (!(yield* addPrompt(o, o.inputAgentAuthored ? { agentAuthored: true } : {}))) {
    yield { type: "turn/end", reason: "error" };
    return;
  }
  let stopContinuations = 0;

  let compactions = 0;
  let lastContextTokens = contextTokens(o.history);
  const maxCompactions = o.compaction?.maxPerTurn ?? 2;
  /** Try to compact; a failure is reported but never fatal. */
  const tryCompact = async function* (trigger: CompactionTrigger): AsyncGenerator<AgentEvent, boolean> {
    if (!o.compaction || compactions >= maxCompactions) return false;
    if (o.compaction.canCompact && !o.compaction.canCompact(o.history)) return false;
    compactions++;
    yield { type: "compaction/start", tokensBefore: estimateAll(o.history) };
    const plan = createRetryPlan(o.retry ?? DEFAULT_RETRY);
    for (;;) {
      try {
        const result = await o.compaction.compact(o.history, trigger);
        if (!result) { yield { type: "compaction/failed" }; return false; }
        o.history.splice(0, o.history.length, ...result.history);
        yield result.event;
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        // Too long to summarize stays too long, however often it is sent.
        if (!o.signal?.aborted && !isOverflowError(message) && (yield* waitToRetry(o, plan, message))) continue;
        yield { type: "compaction/failed" };
        if (!o.signal?.aborted) yield { type: "error", message: `Compaction failed: ${message}` };
        return false;
      }
    }
  };

  for (let step = 0; step < maxSteps; step++) {
    if (o.signal?.aborted) { yield { type: "turn/end", reason: "aborted" }; return; }
    if (step > 0 || o.inputAgentAuthored) {
      for (const { id, ...message } of o.takeMessages?.() ?? []) {
        // What the user says now can be a reason to repeat a call, so repeats are counted afresh.
        if (yield* addPrompt(message, { queuedId: id })) recent.length = 0;
      }
    }
    const threshold = o.compaction?.threshold;
    // The last request's size, plus what arrived since (tool results): one big batch of
    // results must compact before the request that would carry it, not after it fails.
    if (threshold && lastContextTokens + estimateAll(sinceLastReply(o.history)) >= threshold) {
      if (yield* tryCompact("threshold")) lastContextTokens = 0;
    }

    const tools = o.tools;
    let final: AssistantMessage;
    const sent: { request?: SessionUsageBreakdown } = {};
    try {
      final = yield* streamAssistant(o, tools, sent);
    } catch (err) {
      if (o.signal?.aborted) { yield { type: "turn/end", reason: "aborted" }; return; }
      yield { type: "error", message: err instanceof Error ? err.message : String(err) };
      yield { type: "turn/end", reason: "error" };
      return;
    }

    if (final.stopReason === "aborted") { yield { type: "turn/end", reason: "aborted" }; return; }
    if (final.stopReason === "error" && isOverflow(final, o.model.contextWindow)) {
      yield { type: "context/overflow" };
      if (yield* tryCompact("overflow")) { step--; continue; }
      yield { type: "turn/end", reason: "overflow" };
      return;
    }
    if (final.stopReason === "error") {
      yield { type: "error", message: final.errorMessage ?? "The model request failed" };
      yield { type: "turn/end", reason: "error" };
      return;
    }

    o.history.push(final);
    lastContextTokens = usedTokens(final);
    o.compaction?.prepare?.(o.history, lastContextTokens);
    yield { type: "assistant/message", message: final, ...(sent.request ? { request: sent.request } : {}) };

    const calls = final.content.filter((b): b is ToolCall => b.type === "toolCall");
    if (calls.length === 0) {
      // Reasoning alone leaves the user with a thought process and no answer. Ending as a
      // failure shows them why, and stops goals and subagents treating it as finished work.
      // Checked before the Stop hook: an empty reply is a failure, not a finish to review.
      if (!final.content.some((b) => b.type === "text" && b.text.trim())) {
        yield { type: "error", message: noReplyNotice(final.stopReason) };
        yield { type: "turn/end", reason: "error" };
        return;
      }
      // A Stop hook can ask for more work; the cap keeps a hook that always objects from looping forever.
      const stop = stopContinuations < MAX_STOP_CONTINUATIONS ? await o.hooks?.stop?.().catch(() => ({} as { continueWith?: string })) : undefined;
      if (stop?.continueWith) {
        stopContinuations++;
        const content = `continue: ${stop.continueWith}`;
        o.history.push({ role: "user", content, timestamp: Date.now() } satisfies UserMessage);
        // Logged, so a history rebuilt from the log has this message too: without it a compaction's
        // tail count lands one message early after a restart.
        yield { type: "user/message", content, synthetic: true };
        continue;
      }
      // The reply has text but ran into the output limit: say so instead of ending as if it were whole.
      if (final.stopReason === "length") yield { type: "error", message: CUT_OFF_NOTICE };
      yield { type: "turn/end", reason: "stop" };
      return;
    }

    const results = yield* runToolCalls(o, calls, tools, { recent, doomAcked, reviewerState });
    o.history.push(...results);

    if (o.signal?.aborted) { yield { type: "turn/end", reason: "aborted" }; return; }
  }
  yield { type: "turn/end", reason: "max-steps" };
}

/** Messages after the newest assistant message (the tool results and prompts not yet sent). */
function sinceLastReply(history: readonly Message[]): readonly Message[] {
  for (let i = history.length - 1; i >= 0; i--) if (history[i].role === "assistant") return history.slice(i + 1);
  return [];
}

const CUT_OFF_NOTICE = "The reply was cut off at the model's output limit. Ask it to continue, or raise the max output tokens in Settings → AI.";

function noReplyNotice(stopReason: AssistantMessage["stopReason"]): string {
  return stopReason === "length"
    ? "The model reached its output limit before it replied. Raise the max output tokens in Settings → AI, or try again."
    : "The model finished without a reply. Try again, or switch to another model.";
}

interface TurnState {
  recent: string[];
  doomAcked: Set<string>;
  reviewerState: ReviewerState;
}

async function* runToolCalls(
  o: TurnOptions,
  calls: ToolCall[],
  tools: readonly AgentTool[],
  state: TurnState,
): AsyncGenerator<AgentEvent, ToolResultMessage[]> {
  const toolMap = new Map(tools.map((t) => [t.name, t] as const));
  // Phase 1: gate every call in order (asks are sequential for now).
  const prepared: Prepared[] = [];
  for (const call of calls) prepared.push(yield* prepare(o, call, tools, toolMap, state));

  // Phase 2: run what was approved. Consecutive `parallel` tools overlap.
  const outputs = new Map<string, ToolOutput>();
  const refs = new Map<string, CairnRef>();
  const runnable = prepared.filter((p) => !p.refusal && p.tool);
  for (let i = 0; i < runnable.length;) {
    const batch = [runnable[i]];
    if (runnable[i].tool!.concurrency === "parallel") {
      while (i + batch.length < runnable.length && runnable[i + batch.length].tool!.concurrency === "parallel") batch.push(runnable[i + batch.length]);
    }
    i += batch.length;
    await Promise.all(batch.map(async (p) => {
      if (o.signal?.aborted) { outputs.set(p.call.id, { content: "Cancelled before it ran.", isError: true }); return; }
      try {
        const max = resultLimit(o.model.contextWindow, p.tool!.maxResultChars);
        const out = await p.tool!.execute(p.args, { sessionId: o.sessionId, callId: p.call.id, signal: o.signal, workspaceRoot: o.workspaceRoot, readOnly: p.readOnly, maxResultChars: max });
        // Saved only where the model has the tool to read it back.
        const limited = await limitOutput(out, max, toolMap.has(FULL_OUTPUT_TOOL) ? o.saveOutput : undefined);
        outputs.set(p.call.id, limited);
        const ref = limited !== out && !out.isError ? extractCairnRef(p.call.name, textOf(out)) : undefined;
        if (ref) refs.set(p.call.id, ref);
      } catch (err) {
        outputs.set(p.call.id, { content: `Tool error: ${err instanceof Error ? err.message : String(err)}`, isError: true });
      }
    }));
  }

  // Phase 3: emit results in call order.
  const messages: ToolResultMessage[] = [];
  for (const p of prepared) {
    const out: ToolOutput = p.refusal ? { content: p.refusal, isError: true } : outputs.get(p.call.id) ?? { content: "No result.", isError: true };
    let text = textOf(out);
    let isError = out.isError === true;
    let original: ToolOutput | undefined = out;
    if (o.hooks?.postTool && !p.refusal && p.args) {
      const post = await o.hooks.postTool({ name: p.call.name, args: p.args, callId: p.call.id }, { text, isError }).catch(() => ({} as { block?: string; context?: string }));
      if (post.block) { text = `Blocked by PostToolUse hook: ${post.block}`; isError = true; original = undefined; }
      else if (post.context) { text = `${text}\n\n<hook_context>\n${post.context}\n</hook_context>`; original = undefined; }
    }
    const ref = isError ? undefined : refs.get(p.call.id);
    yield { type: "tool/result", callId: p.call.id, name: p.call.name, text, isError, ...(ref ? { ref } : {}) };
    messages.push(resultMessage(p.call, text, isError, original));
  }
  return messages;
}

async function* prepare(o: TurnOptions, call: ToolCall, tools: readonly AgentTool[], toolMap: Map<string, AgentTool>, state: TurnState): AsyncGenerator<AgentEvent, Prepared> {
  const tool = toolMap.get(call.name);
  if (!tool) {
    yield { type: "tool/call", callId: call.id, name: call.name, args: call.arguments, risk: "EXEC" };
    return { call, refusal: `Unknown tool: ${call.name}` };
  }

  let args: JsonObject;
  try {
    args = validateToolCall(tools as AgentTool[], call) as JsonObject;
  } catch (err) {
    yield { type: "tool/call", callId: call.id, name: call.name, args: call.arguments, risk: "EXEC" };
    return { call, tool, refusal: `Invalid arguments: ${err instanceof Error ? err.message : String(err)}` };
  }

  let risk: RiskInfo;
  try { risk = tool.risk(args); } catch { risk = { class: "EXEC" }; }
  yield { type: "tool/call", callId: call.id, name: call.name, args, risk: risk.class };

  const signature = callSignature(call.name, args);
  const decision = decide({ name: call.name, risk }, signature, {
    mode: o.profile.mode,
    deniedTools: o.profile.deniedTools ?? [],
    externalAlwaysAsks: o.profile.externalAlwaysAsks,
    rules: o.rules.list(),
    workspaceRoot: o.workspaceRoot,
    recent: state.recent,
    doomAcked: state.doomAcked,
  });
  state.recent.push(signature);

  // A hook can only tighten what policy decided: deny always wins, ask upgrades an allow.
  let effective = decision;
  const gate = await o.hooks?.preTool?.({ name: call.name, args, callId: call.id }).catch(() => ({} as { decision?: "deny" | "ask"; reason?: string }));
  if (gate?.decision === "deny" && decision.kind !== "deny") effective = { kind: "deny", by: "hook", reason: gate.reason ?? "blocked by PreToolUse hook" };
  // It also replaces a routine `mode` ask and a pending review: a headless run answers `mode` asks itself, and a reviewer could allow.
  else if (gate?.decision === "ask" && (decision.kind === "allow" || decision.kind === "review" || (decision.kind === "ask" && decision.by === "mode"))) effective = { kind: "ask", by: "hook", reason: gate.reason ?? "A PreToolUse hook asked for approval" };

  const resolution = yield* resolveDecision(o, { call, tool, args }, risk, signature, effective, state);
  return resolution.approved ? { call, tool, args, readOnly: o.profile.mode === "plan" } : { call, tool, args, refusal: resolution.refusal };
}

async function* resolveDecision(
  o: TurnOptions,
  p: { call: ToolCall; tool: AgentTool; args: JsonObject },
  risk: RiskInfo,
  signature: string,
  decision: Decision,
  state: TurnState,
): AsyncGenerator<AgentEvent, Resolution> {
  const { call, tool, args } = p;
  const decided = (approved: boolean, by: DecisionSource, extra: { reason?: string; ruleId?: string; grant?: GrantKind } = {}): AgentEvent =>
    ({ type: "approval/decided", callId: call.id, approved, by, ...extra });

  if (decision.kind === "allow") {
    yield decided(true, decision.by, { ruleId: decision.ruleId, reason: decision.reason });
    return { approved: true };
  }
  if (decision.kind === "deny") {
    yield decided(false, decision.by, { reason: decision.reason, ruleId: decision.ruleId });
    return { approved: false, refusal: `Denied: ${decision.reason}` };
  }

  let askReason: string;
  let askBy: DecisionSource;
  if (decision.kind === "review") {
    if (!o.reviewer || state.reviewerState.paused) {
      askReason = state.reviewerState.paused ? "Auto mode is paused after repeated blocks" : decision.reason;
      askBy = "mode";
    } else {
      const verdict = await o.reviewer({ sessionId: o.sessionId, callId: call.id, tool: call.name, args, risk, signal: o.signal }).catch(() => undefined);
      if (!verdict) {
        askReason = "The safety reviewer was unavailable";
        askBy = "reviewer";
      } else {
        const pauseReason = recordVerdict(state.reviewerState, verdict.verdict);
        if (pauseReason) yield { type: "auto/paused", reason: pauseReason };
        if (verdict.verdict === "allow") {
          yield decided(true, "reviewer", { reason: verdict.reason });
          return { approved: true };
        }
        if (verdict.verdict === "block") {
          yield decided(false, "reviewer", { reason: verdict.reason });
          return { approved: false, refusal: `Blocked by safety review: ${verdict.reason}. Find a safer approach or ask the user.` };
        }
        askReason = verdict.reason;
        askBy = "reviewer";
      }
    }
  } else {
    askReason = decision.reason;
    askBy = decision.by;
  }

  if (!o.profile.interactive) {
    const reason = `No approver is available: ${askReason}`;
    yield decided(false, "headless", { reason });
    return { approved: false, refusal: `Denied: ${reason}` };
  }

  const input: AskInput = {
    sessionId: o.askSessionId ?? o.sessionId,
    callId: call.id,
    tool: call.name,
    risk: risk.class,
    title: call.name,
    preview: tool.preview?.(args) ?? JSON.stringify(args),
    reason: askReason,
    source: askBy,
    ...(risk.escalation ? { escalation: true } : {}),
    grants: offeredGrants(risk, o.workspaceRoot),
  };
  const { ask, outcome } = o.gate.open(input, { signal: o.signal, ttlMs: o.askTtlMs });
  yield { type: "approval/asked", ask };
  const res = await outcome;

  if (res.by !== "human") {
    const reason = res.by === "timeout" ? "The approval request timed out" : "The approval request was cancelled";
    yield decided(false, res.by === "timeout" ? "timeout" : "abort", { reason });
    return { approved: false, refusal: `Denied: ${reason}` };
  }
  if (!res.approved) {
    yield decided(false, "human", { reason: "Denied by the user" });
    return { approved: false, refusal: "The user denied this tool call." };
  }
  if (askBy === "doom") state.doomAcked.add(signature);
  if (res.grant) {
    const rule = grantRule({ name: call.name, risk }, res.grant, o.workspaceRoot);
    o.rules.add(rule);
    yield { type: "rule/added", rule, callId: call.id };
  }
  yield decided(true, "human", { grant: res.grant });
  return { approved: true };
}
