/**
 * A saved point in a voice task, so a task cut off when the voice session
 * ends (End on the lock screen, the phone locking for good, iOS stopping the
 * app) picks up when Cairn opens.
 *
 * The mobile agent loop keeps its turn in memory. After every step (a model
 * round whose tools have run and whose results are in the conversation) the
 * chat saves this turn's messages so far, the ones after the user's request,
 * with the tool trail shown so far. Resuming puts them back after that request
 * and sends the conversation to the model, which carries on from the last
 * step's results; nothing that already ran runs again.
 *
 * Only this turn is saved: the rest of the chat comes back from the chat
 * history as usual, with its pictures. A checkpoint is resumed only while the
 * chat still ends on the request it belongs to, so it can never rewind a chat
 * that has moved on. Attached files inside this turn are left out (they can be
 * megabytes of image data); the model has already read them. Pure.
 */
import type { UIMessage, UIPart } from "@/chat/providers/types";
import type { ToolCall } from "@/db/chat-store";

export interface TurnCheckpoint {
  v: 2;
  savedAt: number;
  /** Steps finished when it was saved. */
  steps: number;
  /** The last step in words, for "Paused at step 3" and the banner. */
  stepLine: string | null;
  /** What the user asked: the text of the request this turn answers. */
  ask: string;
  /** This turn's messages after the request, ending on the last finished step. */
  tail: UIMessage[];
  /** The tool trail shown under the reply so far. */
  tools: ToolCall[];
}

/** A checkpoint older than this is dropped rather than offered. */
export const CHECKPOINT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export const FILE_LEFT_OUT = "[An attached file was here; it is left out of the resumed task.]";

function withoutFiles(parts: UIPart[]): UIPart[] {
  return parts.map((p) => (p.type === "file" ? { type: "text", text: FILE_LEFT_OUT } : p));
}

function lastUserIndex(conversation: readonly UIMessage[]): number {
  for (let i = conversation.length - 1; i >= 0; i--) if (conversation[i]!.role === "user") return i;
  return -1;
}

/** The text the user typed or said, without model-only context. */
function requestText(message: UIMessage): string {
  for (const p of message.parts) if (p.type === "text") return (p as { text: string }).text.trim();
  return "";
}

export function makeCheckpoint(
  input: Omit<TurnCheckpoint, "v" | "tail"> & { conversation: readonly UIMessage[] },
): TurnCheckpoint {
  const tail = input.conversation.slice(lastUserIndex(input.conversation) + 1);
  return {
    v: 2,
    savedAt: input.savedAt,
    steps: input.steps,
    stepLine: input.stepLine,
    ask: input.ask,
    // A deep copy, so later steps don't change what was saved.
    tail: JSON.parse(JSON.stringify(tail.map((m) => ({ ...m, parts: withoutFiles(m.parts) })))) as UIMessage[],
    tools: input.tools.map((t) => ({ ...t, running: false })),
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** A saved step: an assistant message whose parts can go back to the model. */
function isStepMessage(m: unknown): boolean {
  return (
    isRecord(m) &&
    typeof m.id === "string" &&
    m.role === "assistant" &&
    Array.isArray(m.parts) &&
    m.parts.every((p) => isRecord(p) && typeof p.type === "string")
  );
}

/** A tool trail entry the chat can draw. */
const isToolEntry = (t: unknown): boolean => isRecord(t) && typeof t.tool === "string" && typeof t.ok === "boolean";

/** The saved checkpoint, or null when there is none, it's unreadable or it's too old. */
export function parseCheckpoint(raw: string | null | undefined, now: number): TurnCheckpoint | null {
  if (!raw) return null;
  try {
    const cp = JSON.parse(raw) as Partial<TurnCheckpoint>;
    if (cp.v !== 2 || typeof cp.savedAt !== "number" || !Array.isArray(cp.tail) || !Array.isArray(cp.tools)) return null;
    if (typeof cp.ask !== "string" || !cp.ask.trim()) return null;
    if (now - cp.savedAt > CHECKPOINT_MAX_AGE_MS || cp.savedAt > now + 60_000) return null;
    // Only a turn that ends on a step's results can be carried on.
    if (cp.tail.length === 0 || !cp.tail.every(isStepMessage) || !cp.tools.every(isToolEntry)) return null;
    return {
      v: 2,
      savedAt: cp.savedAt,
      steps: typeof cp.steps === "number" ? cp.steps : 0,
      stepLine: typeof cp.stepLine === "string" ? cp.stepLine : null,
      ask: cp.ask,
      tail: cp.tail,
      tools: cp.tools,
    };
  } catch {
    return null;
  }
}

/**
 * True while the chat still ends on the request this checkpoint belongs to:
 * nothing was said or answered after it.
 */
export function checkpointFits(cp: TurnCheckpoint, conversation: readonly UIMessage[]): boolean {
  const last = conversation[conversation.length - 1];
  return last?.role === "user" && requestText(last) === cp.ask.trim();
}

/**
 * The conversation to carry on from: the chat as it stands, with this turn's
 * saved steps after the request. Null when the checkpoint no longer fits.
 */
export function resumeConversation(cp: TurnCheckpoint, conversation: readonly UIMessage[]): UIMessage[] | null {
  if (!checkpointFits(cp, conversation)) return null;
  return [...conversation, ...(JSON.parse(JSON.stringify(cp.tail)) as UIMessage[])];
}

/**
 * A tool call this turn started, saved apart from the checkpoint and before the call
 * runs. A call that finished after the last saved step (or whose step couldn't be
 * saved) is in here but not in the checkpoint, so Continue can tell the model it may
 * already have run rather than let it make, say, the same card twice.
 */
export interface StartedCall {
  id: string;
  /** The call in words, as the step line shows it. */
  line: string;
}

export interface CallLedger {
  ask: string;
  calls: StartedCall[];
}

export function parseLedger(raw: string | null | undefined): CallLedger | null {
  if (!raw) return null;
  try {
    const l = JSON.parse(raw) as Partial<CallLedger>;
    if (typeof l.ask !== "string" || !Array.isArray(l.calls)) return null;
    const calls = l.calls.filter(
      (c): c is StartedCall => isRecord(c) && typeof c.id === "string" && typeof c.line === "string",
    );
    return { ask: l.ask, calls };
  } catch {
    return null;
  }
}

/** Calls started after the checkpoint's last saved step: they may have run. */
export function callsAfterCheckpoint(cp: TurnCheckpoint, ledger: CallLedger | null): StartedCall[] {
  if (!ledger || ledger.ask.trim() !== cp.ask.trim()) return [];
  const saved = new Set(cp.tools.map((t) => t.id).filter((id): id is string => typeof id === "string"));
  return ledger.calls.filter((c) => !saved.has(c.id));
}

/**
 * The resumed conversation with a model-only note on the request about calls that may
 * already have run. The note goes on the request itself, so the saved steps still
 * follow it and a later checkpoint keeps them.
 */
export function withRanNote(conversation: UIMessage[], calls: readonly StartedCall[]): UIMessage[] {
  if (calls.length === 0) return conversation;
  const at = lastUserIndex(conversation);
  if (at < 0) return conversation;
  const note = [
    "This task was stopped partway through and is being carried on.",
    "These tool calls had started after the last saved step, so they may already have run:",
    ...calls.map((c) => `- ${c.line}`),
    "Check whether each one went through before doing it again, and don't repeat one that did.",
  ].join("\n");
  const request = conversation[at]!;
  const copy = conversation.slice();
  copy[at] = { ...request, parts: [...request.parts, { type: "text", text: `<session_context>\n${note}\n</session_context>` }] };
  return copy;
}
