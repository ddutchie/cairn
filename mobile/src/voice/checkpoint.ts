/**
 * A saved point in a voice task, so a task cut off when the voice session
 * ends (End on the lock screen, the phone locking for good, iOS stopping the
 * app) picks up when Cairn opens.
 *
 * The mobile agent loop keeps its turn in memory. After every step (a model
 * round whose tools have run and whose results are in the conversation) the
 * chat saves the conversation as it stands, with the tool trail shown so far.
 * Resuming sends that conversation back to the model, which carries on from
 * the last step's results; nothing that already ran runs again.
 *
 * Attached files are left out of the saved copy (they can be megabytes of
 * image data); the model has already read them in the steps before. Pure.
 */
import type { UIMessage, UIPart } from "@/chat/providers/types";
import type { ToolCall } from "@/db/chat-store";

export interface TurnCheckpoint {
  v: 1;
  savedAt: number;
  /** Steps finished when it was saved. */
  steps: number;
  /** The last step in words, for "Paused at step 3" and the banner. */
  stepLine: string | null;
  /** What the user asked, for the banner. */
  ask: string;
  conversation: UIMessage[];
  /** The tool trail shown under the reply so far. */
  tools: ToolCall[];
}

/** A checkpoint older than this is dropped rather than offered. */
export const CHECKPOINT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export const FILE_LEFT_OUT = "[An attached file was here; it is left out of the resumed task.]";

function withoutFiles(parts: UIPart[]): UIPart[] {
  return parts.map((p) => (p.type === "file" ? { type: "text", text: FILE_LEFT_OUT } : p));
}

export function makeCheckpoint(input: Omit<TurnCheckpoint, "v" | "conversation"> & { conversation: readonly UIMessage[] }): TurnCheckpoint {
  return {
    v: 1,
    savedAt: input.savedAt,
    steps: input.steps,
    stepLine: input.stepLine,
    ask: input.ask,
    // A deep copy, so later steps don't change what was saved.
    conversation: JSON.parse(JSON.stringify(input.conversation.map((m) => ({ ...m, parts: withoutFiles(m.parts) })))) as UIMessage[],
    tools: input.tools.map((t) => ({ ...t, running: false })),
  };
}

/** The saved checkpoint, or null when there is none, it's unreadable or it's too old. */
export function parseCheckpoint(raw: string | null | undefined, now: number): TurnCheckpoint | null {
  if (!raw) return null;
  try {
    const cp = JSON.parse(raw) as Partial<TurnCheckpoint>;
    if (cp.v !== 1 || typeof cp.savedAt !== "number" || !Array.isArray(cp.conversation) || !Array.isArray(cp.tools)) return null;
    if (now - cp.savedAt > CHECKPOINT_MAX_AGE_MS || cp.savedAt > now + 60_000) return null;
    const last = cp.conversation[cp.conversation.length - 1];
    // Only a conversation that ends on a step's results can be carried on.
    if (!last || last.role !== "assistant") return null;
    return {
      v: 1,
      savedAt: cp.savedAt,
      steps: typeof cp.steps === "number" ? cp.steps : 0,
      stepLine: typeof cp.stepLine === "string" ? cp.stepLine : null,
      ask: typeof cp.ask === "string" ? cp.ask : "",
      conversation: cp.conversation,
      tools: cp.tools,
    };
  } catch {
    return null;
  }
}
