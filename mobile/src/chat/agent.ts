/**
 * Streaming agent loop for mobile chat — provider-agnostic native tool-calling.
 *
 * Per turn we stream the model's response (via the active provider — OpenAI-compatible
 * or Apple, see providers/), surfacing text deltas live and collecting
 * any tool calls it emits. When the turn finishes with tool calls we execute
 * them locally (expo-sqlite), merge the results back into the assistant message
 * (state:"output-available"), and run the next turn. Loop until the model
 * finishes with plain text (no tool calls).
 */

import { DEFAULT_RETRY as RETRY, abortableSleep, isRetryableErrorMessage, retryDelayMs, withJitter } from "@cairn/shared/agent/retry";
import { resolveProvider } from "./providers";
import {
  msgId,
  type UIMessage,
  type UIPart,
  type ToolPart,
  type FilePart,
  type ChatUsage,
} from "./providers/types";
import { toolsForAgent, allToolMap } from "./tools";
import { computeBreakdown, scaleBreakdown } from "./token-breakdown";
import { MAX_PERSONALITY_PROMPT_CHARS } from "@cairn/shared/chat/registry-schema";
import { getChatPersonalityId, getChatMaxSteps, getChatTemperature } from "./ai-config";
import { getCachedPersonalitiesManifest } from "./personalities-registry";

// Max model round-trips per user turn. Each turn is one model call; a turn that
// requests tools runs them all, then loops for the model's follow-up (which sees
// the outputs). Introspective research chains many single-tool reads (get note →
// search → get note range → …), so this must be generous. Read per-run so a
// change in AI settings applies to the next chat. DEFAULT_MAX_STEPS mirrors the
// desktop default (DEFAULT_AGENT_CONFIG.maxSteps in src/lib/constants.ts).

export interface AgentEvent {
  type: "text-delta" | "reasoning-delta" | "reasoning-summary-delta" | "tool-start" | "tool" | "step" | "usage" | "retry" | "final" | "error";
  delta?: string; // for text-delta / reasoning-delta / reasoning-summary-delta
  tool?: string;
  toolCallId?: string; // correlates a "tool-start" with its later "tool"
  args?: unknown;
  result?: unknown;
  text?: string; // full text for final / error; the failure being retried, on "retry"
  attempt?: number; // "retry": which retry this is
  maxAttempts?: number; // "retry": the retry budget
  delayMs?: number; // "retry": backoff before the next attempt
  reasoning?: string; // accumulated reasoning text, on "final"
  reasoningSummary?: string; // condensed reasoning summary, on "final"
  usage?: ChatUsage; // context-window usage — per-turn on "usage", final round on "final"
  step?: number; // "step": rounds whose tools have run; the conversation is consistent and can be resumed from here
  partial?: boolean; // "step": only some of this round's tool calls have run (the rest are left out of the conversation)
}

/** What a turn stopped with an AbortSignal returns. */
export const STOPPED_TEXT = "Stopped.";

/** Build the system message (as a UIMessage part). */
function systemMessage(): UIMessage {
  const now = new Date();
  // Human-readable date (with weekday) for relative reasoning, plus the ISO
  // date so the model emits correct YYYY-MM-DD values for tool args (dueDate).
  const humanDate = now.toLocaleDateString(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const isoDate = now.toISOString().slice(0, 10);
  return {
    id: msgId(),
    role: "system",
    parts: [
      {
        type: "text",
        // Lean: the tool descriptions (sent in the tools array) carry per-tool
        // guidance, so this holds only cross-cutting rules. A live experiment
        // (desktop note "AI Agent Identity & System Prompts") confirmed a ~95-tok
        // prompt matches the previous ~224-tok one for tool selection.
        text: [
          "You are Cairn's mobile assistant for the user's notes and tasks; writes sync to their desktop.",
          `The current date is ${humanDate} (${isoDate}). Resolve relative dates like "tomorrow"/"next week" against it, and pass dates to tools as YYYY-MM-DD.`,
          "Call get_context first to get project ids, columns, and tags (there is no separate 'list projects' tool), then reuse them — never invent an id. Choose the tool whose description matches the request.",
          "When the answer could be in the user's notes (what they decided, planned, wrote or were told), search first with search_notes and answer from the passages returned. After each sentence that uses a note, add that hit's `cite` link exactly as given. Cite only notes you read, and say plainly when the notes don't cover the question.",
          "For information beyond the user's notes/tasks — current events, external facts, docs — use any connected web/search tools available to you, and cite sources as markdown links.",
          "When you mention a specific note or task, link it as [[id]] using its exact id (it renders as the title and can't be confused with a same-titled item); if you don't have the id, [[Title]] also works. After a write, briefly confirm. Answer in concise markdown.",
          "Writing in the user's voice: when the user asks you to draft or rewrite content that sounds like them (emails, replies, notes), call get_user_writing_style first and match it. If it reports configured:false, write in a natural, clear voice instead. When the user explicitly asks you to remember a style preference, call update_user_writing_style (append) — do not invent preferences.",
          ...personalityLayer(),
        ].join(" "),
      },
    ],
  };
}

/**
 * The selected chat personality as an appended style LAYER, or [] when none is
 * picked / the registry isn't cached. Mirrors the desktop withPersonality: the
 * rules are added under their own header as session style guidance, truncated to
 * the shared MAX_PERSONALITY_PROMPT_CHARS ceiling so a bad registry entry can't
 * bloat the system prompt.
 */
function personalityLayer(): string[] {
  const id = getChatPersonalityId();
  if (!id) return [];
  const entry = getCachedPersonalitiesManifest()?.personalities.find((p) => p.id === id);
  if (!entry) return [];
  const prompt =
    entry.definition.prompt.length > MAX_PERSONALITY_PROMPT_CHARS
      ? entry.definition.prompt.slice(0, MAX_PERSONALITY_PROMPT_CHARS)
      : entry.definition.prompt;
  const blurb = entry.definition.description ? ` (${entry.definition.description})` : "";
  return [`Personality: ${entry.definition.name}${blurb}\n${prompt}`];
}

/** An image/file attachment for a user message (data URI). */
export interface Attachment {
  mediaType: string;
  url: string;
  name?: string;
}

/**
 * Build a user message. Attachments (images) become native "file" parts so the
 * model receives them as multimodal input via /agent/chat. Text always leads so
 * a caption reads before its image.
 */
export function userMessage(text: string, attachments?: Attachment[], context?: string): UIMessage {
  const parts: UIPart[] = [];
  if (text) parts.push({ type: "text", text });
  // Model-only: sent with the turn, never shown in the bubble or saved with the chat history.
  if (context) parts.push({ type: "text", text: `<session_context>\n${context}\n</session_context>` });
  for (const a of attachments ?? []) {
    parts.push({ type: "file", mediaType: a.mediaType, url: a.url, name: a.name } as FilePart);
  }
  // A message with only an image still needs a part; guarantee non-empty.
  if (parts.length === 0) parts.push({ type: "text", text: "" });
  return { id: msgId(), role: "user", parts };
}

/**
 * Build an assistant message from stored text — used to rehydrate the agent
 * conversation from persisted history so context survives an app relaunch.
 * (Tool parts aren't restored; the prior text is enough for continuity.)
 */
export function assistantMessage(text: string): UIMessage {
  return { id: msgId(), role: "assistant", parts: [{ type: "text", text }] };
}

/**
 * Run the agent to completion. `conversation` is the running UIMessage history
 * (system + prior user/assistant turns). Mutated in place with new turns.
 * Streams events via onEvent; returns the final assistant text.
 * `stepsDone`: steps of this turn already finished in an earlier run (a task
 * carried on from a checkpoint). They count toward the step limit, and step
 * events go on numbering from there.
 */
export async function runAgent(
  conversation: UIMessage[],
  onEvent?: (e: AgentEvent) => void,
  signal?: AbortSignal,
  stepsDone = 0,
): Promise<string> {
  const tools = toolsForAgent();
  // Resolve the executable map ONCE for this run so the tools we advertise and
  // the tools we can execute stay in lock-step even if a toggle/install changes
  // mid-run. Includes built-ins + enabled installed services.
  const toolMap = allToolMap();
  let finalText = "";
  // Accumulated reasoning ("thinking") text across the run's turns (PCC only).
  let reasoning = "";
  // Condensed reasoning summary (Responses `reasoning.summary`), when the
  // provider emits one. Shown collapsed in place of the raw trace.
  let reasoningSummary = "";
  // Context-window usage from the latest turn's finish event (Apple provider).
  let usage: ChatUsage | undefined;

  // Attach an on-device prompt-token breakdown to the provider's usage so the
  // context ring can show the per-category split (system / tools / MCP /
  // conversation / tool outputs) like desktop. Computed from the exact messages
  // the model saw this run, then rescaled to the provider's authoritative
  // promptTokens so the segments sum to the number the ring displays.
  const withBreakdown = (u: ChatUsage | undefined): ChatUsage | undefined => {
    if (!u) return u;
    if (u.breakdown) return u; // provider already supplied one
    try {
      const estimate = computeBreakdown(conversation, tools);
      const breakdown =
        u.promptTokens > 0 ? scaleBreakdown(estimate, u.promptTokens) : estimate;
      return { ...u, breakdown };
    } catch {
      return u; // never let breakdown counting break a turn
    }
  };

  // Ensure the conversation is led by an up-to-date system prompt. Refresh it
  // each run so the injected current date doesn't go stale in a long session.
  if (conversation[0]?.role === "system") {
    conversation[0] = systemMessage();
  } else {
    conversation.unshift(systemMessage());
  }

  let provider;
  try {
    provider = await resolveProvider();
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    onEvent?.({ type: "error", text: msg });
    return msg;
  }

  // Model behavior knobs from AI settings (applied this run so a change made
  // mid-session takes effect on the next send). Temperature is forwarded to the
  // provider (omitted when Auto); maxSteps bounds the tool loop here.
  const maxSteps = getChatMaxSteps();
  const streamOptions = { temperature: getChatTemperature(), maxSteps };

  /** Run the calls in `assistant` that have no result yet. `round` is the number of rounds finished before this one. */
  async function runCalls(assistant: UIMessage, round: number): Promise<void> {
    const waiting = assistant.parts.filter(isUnrunCall);
    for (const toolPart of waiting) {
      const name = toolPart.toolName ?? toolPart.type.slice("tool-".length);

      // Announce the call BEFORE running it, so the UI can show a "running" chip
      // for slow tools (MCP/web search can take seconds) instead of nothing until
      // the result lands.
      onEvent?.({ type: "tool-start", tool: name, toolCallId: toolPart.toolCallId, args: toolPart.input });

      const tool = toolMap.get(name);
      let result: unknown;
      if (signal?.aborted) {
        // Stopped while an earlier call in this round ran (a spoken "stop" during its card): don't start the rest.
        result = { error: "Not run: the user stopped the task." };
      } else if (!tool) {
        result = { error: `Unknown tool: ${name}` };
      } else {
        try {
          result = await tool.run((toolPart.input as Record<string, unknown>) ?? {});
        } catch (err) {
          result = { error: err instanceof Error ? err.message : String(err) };
        }
      }
      onEvent?.({ type: "tool", tool: name, toolCallId: toolPart.toolCallId, args: toolPart.input, result });

      toolPart.state = "output-available";
      toolPart.output = { type: "text", value: JSON.stringify(result) };

      // More calls to run in this round: offer a resume point holding what has run and what hasn't, so a
      // task cut off on a later call (say, waiting on its card) carries on with exactly the calls left.
      // The round isn't over, so it doesn't count yet.
      if (toolPart !== waiting[waiting.length - 1]) {
        conversation.push({ ...assistant, parts: assistant.parts.map((p) => ({ ...p })) });
        onEvent?.({ type: "step", step: round, partial: true });
        conversation.pop();
      }
    }
  }

  let done = Math.max(0, Math.floor(stepsDone));
  // Resumed partway through a round: finish its calls first. They need no new model call.
  const cutOff = conversation[conversation.length - 1];
  if (cutOff?.role === "assistant" && cutOff.parts.some(isUnrunCall)) {
    conversation.pop();
    const assistant: UIMessage = { ...cutOff, parts: cutOff.parts.map((p) => ({ ...p })) };
    await runCalls(assistant, done);
    conversation.push(assistant);
    done += 1;
    onEvent?.({ type: "step", step: done });
    // Stopped while those calls ran: say so, even if this was the last round allowed.
    if (signal?.aborted) {
      onEvent?.({ type: "error", text: STOPPED_TEXT });
      return STOPPED_TEXT;
    }
  }

  for (let turn = done; turn < maxSteps; turn++) {
    // Stopped between rounds (a tool was running when the stop came): end here, with every result recorded.
    if (signal?.aborted) {
      onEvent?.({ type: "error", text: STOPPED_TEXT });
      return STOPPED_TEXT;
    }
    // Build the assistant message we're producing this turn.
    const assistant: UIMessage = { id: msgId(), role: "assistant", parts: [] };
    let text = "";
    // Per-turn reasoning captured for round-trip (not display): the text + field
    // for completions, and the raw items for Responses.
    let turnReasoning = "";
    let turnReasoningField: string | undefined;
    let turnReasoningItems: Record<string, unknown>[] = [];
    const toolCalls: { id: string; name: string; input: unknown }[] = [];
    let finishReason: string | undefined;
    // Reset per-turn usage so a finish WITHOUT a usage event can't leak the
    // previous round's numbers into this turn's "usage" event.
    usage = undefined;

    // Transient provider failures are retried with backoff while nothing has streamed yet.
    let attempt = 0;
    for (;;) {
      let emitted = false;
      try {
        for await (const ev of provider.stream(conversation, tools, signal, streamOptions)) {
          // A retry is only safe while the user has seen nothing from this attempt.
          if (ev.type !== "finish") emitted = true;
          if (ev.type === "text-delta" && typeof (ev as { delta?: string }).delta === "string") {
            const delta = (ev as { delta: string }).delta;
            text += delta;
            onEvent?.({ type: "text-delta", delta });
          } else if (ev.type === "reasoning-delta" && typeof (ev as { delta?: string }).delta === "string") {
            const delta = (ev as { delta: string }).delta;
            reasoning += delta;
            turnReasoning += delta;
            const field = (ev as { field?: string }).field;
            if (field) turnReasoningField ??= field;
            onEvent?.({ type: "reasoning-delta", delta });
          } else if (ev.type === "reasoning-summary-delta" && typeof (ev as { delta?: string }).delta === "string") {
            const delta = (ev as { delta: string }).delta;
            reasoningSummary += delta;
            onEvent?.({ type: "reasoning-summary-delta", delta });
          } else if (ev.type === "reasoning-items") {
            turnReasoningItems = (ev as { items: Record<string, unknown>[] }).items;
          } else if (ev.type === "tool-input-available") {
            const e = ev as { toolCallId: string; toolName: string; input: unknown };
            toolCalls.push({ id: e.toolCallId, name: e.toolName, input: e.input });
          } else if (ev.type === "tool-executed") {
            // Provider already ran this tool (e.g. Apple's native tool-calling).
            // Record it in history for continuity and surface it for display, but
            // do NOT queue it for re-execution.
            const e = ev as { toolCallId: string; toolName: string; input: unknown; output: unknown };
            assistant.parts.push({
              type: `tool-${e.toolName}`,
              toolCallId: e.toolCallId,
              toolName: e.toolName,
              state: "output-available",
              input: e.input,
              output: { type: "text", value: JSON.stringify(e.output ?? {}) },
            } as UIPart);
         onEvent?.({ type: "tool", tool: e.toolName, args: e.input, result: e.output });
          } else if (ev.type === "finish") {
            finishReason = (ev as { finishReason?: string }).finishReason;
            const u = (ev as { usage?: ChatUsage }).usage;
            if (u) usage = u;
          }
        }
        break;
      } catch (e) {
        if (signal?.aborted) {
          onEvent?.({ type: "error", text: STOPPED_TEXT });
          return STOPPED_TEXT;
        }
        const isAppleErr = e instanceof Error && e.name === "AppleLLMError";
        const detail = e instanceof Error ? e.message : String(e);
        if (!isAppleErr && !emitted && !signal?.aborted && attempt < RETRY.maxRetries && isRetryableErrorMessage(detail)) {
          attempt++;
          const delayMs = withJitter(retryDelayMs(RETRY, attempt));
          onEvent?.({ type: "retry", attempt, maxAttempts: RETRY.maxRetries, delayMs, text: detail });
          await abortableSleep(delayMs, signal);
          if (!signal?.aborted) continue;
          onEvent?.({ type: "error", text: STOPPED_TEXT });
          return STOPPED_TEXT;
        }
        // AppleLLMError already carries a user-friendly message (quota, PCC network,
        // unavailable, etc.) — pass it through verbatim rather than prefixing
        // "Error:". Otherwise map generic network failures to a connection hint.
        const msg = isAppleErr
          ? (e as Error).message
          : e instanceof Error && /network|fetch|abort|failed|\(5\d\d\)/i.test(e.message)
            ? "Chat needs a connection. Reconnect and try again."
            : `Error: ${e instanceof Error ? e.message : String(e)}`;
        onEvent?.({ type: "error", text: msg });
        return msg;
      }
    }

    // Record the assistant text part.
    if (text) assistant.parts.push({ type: "text", text });
    finalText = text || finalText;

    // Attach this turn's reasoning for round-trip on the next turn.
    if (turnReasoning) {
      assistant.reasoning = turnReasoning;
      if (turnReasoningField) assistant.reasoningField = turnReasoningField;
    }
    if (turnReasoningItems.length > 0) assistant.reasoningItems = turnReasoningItems;

    // Surface THIS turn's usage so the caller can accumulate the real spend
    // across tool-calling rounds (each round re-sends the whole conversation,
    // so only the last round's tokens would otherwise be counted). The final
    // event still carries the last round's usage for the context ring.
    if (usage) onEvent?.({ type: "usage", usage });

    // No tool calls → we're done.
    if (toolCalls.length === 0) {
      // Ensure the assistant turn is in history even if empty-ish.
      if (assistant.parts.length === 0) assistant.parts.push({ type: "text", text: finalText });
      conversation.push(assistant);
      onEvent?.({ type: "final", text: finalText, reasoning: reasoning || undefined, reasoningSummary: reasoningSummary || undefined, usage: withBreakdown(usage) });
      return finalText;
    }

    // Add every call as input-available, then run them, filling in each output
    // (state:"output-available") — the shape /agent/chat expects.
    for (const call of toolCalls) {
      const toolPart: ToolPart = {
        type: `tool-${call.name}`,
        toolCallId: call.id,
        toolName: call.name,
        state: "input-available",
        input: call.input,
      };
      assistant.parts.push(toolPart as UIPart);
    }
    await runCalls(assistant, turn);

    conversation.push(assistant);
    onEvent?.({ type: "step", step: turn + 1 });
    if (signal?.aborted) {
      onEvent?.({ type: "error", text: STOPPED_TEXT });
      return STOPPED_TEXT;
    }
    // Loop for the model's follow-up turn (it now sees the tool outputs).
    if (finishReason === "stop") {
      onEvent?.({ type: "final", text: finalText, reasoning: reasoning || undefined, reasoningSummary: reasoningSummary || undefined, usage: withBreakdown(usage) });
      return finalText;
    }
  }

  // Reaching here means every turn requested tools and we ran out of turns. The
  // limit MUST be reported even if an earlier turn produced partial text — a
  // bare `finalText || …` would silently swallow the notice and pass the
  // half-finished answer off as complete.
  const limitNote = `I reached the maximum of ${maxSteps} steps. Any changes made have been saved — try a more focused request.`;
  const msg = finalText ? `${finalText}\n\n${limitNote}` : limitNote;
  onEvent?.({ type: "final", text: msg, reasoning: reasoning || undefined, reasoningSummary: reasoningSummary || undefined, usage: withBreakdown(usage) });
  return msg;
}

/** A tool call that is in the conversation but hasn't run. */
function isUnrunCall(part: UIPart): part is ToolPart {
  return part.type.startsWith("tool-") && (part as ToolPart).state === "input-available";
}

/**
 * Single-shot text completion for the note editor's AI actions (rephrase,
 * summarise, expand, …). No tools, no history — just send the built prompt and
 * return the model's plain-text reply (streaming deltas via onDelta). Online
 * only, like chat.
 */
export async function runTextAction(
  prompt: string,
  onDelta?: (delta: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  const conversation: UIMessage[] = [userMessage(prompt)];
  let text = "";
  const provider = await resolveProvider();
  const streamOptions = { temperature: getChatTemperature() };
  for await (const ev of provider.stream(conversation, {}, signal, streamOptions)) {
    if (ev.type === "text-delta" && typeof (ev as { delta?: string }).delta === "string") {
      const delta = (ev as { delta: string }).delta;
      text += delta;
      onDelta?.(delta);
    }
  }
  return text.trim();
}
