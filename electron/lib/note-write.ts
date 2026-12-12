/**
 * Write in a note: the main-process side of ⌘J and the editor's AI actions.
 * One model call with no tools and no session over the note's title and the
 * text around the cursor (shared/notes/ai-write.ts builds the prompt). The
 * reply streams back piece by piece and is cleaned before the editor shows it
 * as a suggestion the user accepts or discards. Nothing is written here.
 *
 * This is the one place note text leaves the desktop app for in-editor AI, so
 * any check on what may be sent to a model belongs here.
 */

import {
  NOTE_WRITE_MAX_INSTRUCTION, NOTE_WRITE_MAX_SELECTION, NOTE_WRITE_SYSTEM_PROMPT,
  buildNoteWritePrompt, cleanNoteWriteReply, styleSection, type NoteWriteRequest,
} from "../../shared/notes/ai-write";
import type { AITextAction } from "../../shared/notes/ai-actions";
import type { LLMConfig } from "./llm";

const ACTIONS: ReadonlySet<AITextAction> = new Set(["rephrase", "summarize", "expand", "fix_grammar", "change_tone", "custom"]);
/** Room for a long rewrite; reasoning models think inside it too. */
export const NOTE_WRITE_MAX_TOKENS = 8192;
const NOTE_WRITE_TIMEOUT_MS = 120_000;

export interface NoteWriteDeps {
  /** The saved AI connection, or null when AI isn't set up or is switched off. */
  config(): LLMConfig | null;
  /** The user's saved writing-style cheat sheet, if any. */
  styleCheatsheet(): string | null;
  /** True when the note is tagged #no-ai (never sent to AI). */
  isNoAiNote?(noteId: string): boolean;
  run(opts: {
    systemPrompt: string;
    userPrompt: string;
    config: LLMConfig;
    signal: AbortSignal;
    onText: (delta: string) => void;
    workspaceId?: string;
    projectId?: string;
  }): Promise<string>;
}

const running = new Map<string, AbortController>();

function str(v: unknown, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : "";
}

/** Renderer input is untrusted: keep only well-formed fields, bounded. */
export function sanitizeNoteWriteRequest(raw: unknown): NoteWriteRequest {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const requestId = str(r.requestId, 100);
  if (!requestId) throw new Error("Missing request id.");
  const selection = typeof r.selection === "string" ? r.selection : "";
  if (selection.length > NOTE_WRITE_MAX_SELECTION) {
    throw new Error("That selection is too long to rewrite at once. Select a smaller part.");
  }
  const action = typeof r.action === "string" && ACTIONS.has(r.action as AITextAction) ? r.action as AITextAction : undefined;
  return {
    requestId,
    workspaceId: str(r.workspaceId, 200) || null,
    projectId: str(r.projectId, 200) || null,
    noteId: typeof r.noteId === "string" ? r.noteId : null,
    noteTitle: str(r.noteTitle, 500),
    // The prompt builder trims these to the window it sends; bound the IPC payload too.
    before: typeof r.before === "string" ? r.before.slice(-50_000) : "",
    selection,
    after: str(r.after, 50_000),
    action,
    instruction: str(r.instruction, NOTE_WRITE_MAX_INSTRUCTION),
    previous: str(r.previous, NOTE_WRITE_MAX_SELECTION),
  };
}

/**
 * Run one note-write request. `onDelta` gets raw reply text as it arrives; the
 * result is the cleaned reply. abortNoteWrite (the user's Stop) resolves with
 * whatever text had arrived; the timeout rejects, so a cut-off reply isn't offered as a draft.
 */
export async function runNoteWrite(
  raw: unknown,
  deps: NoteWriteDeps,
  onDelta: (delta: string) => void,
): Promise<{ text: string }> {
  const req = sanitizeNoteWriteRequest(raw);
  if (req.noteId && deps.isNoAiNote?.(req.noteId)) {
    throw new Error("This note is tagged #no-ai, so Cairn doesn't send it to AI.");
  }
  const config = deps.config();
  if (!config) throw new Error("Set up AI in Settings → AI & Chat to write with AI.");
  if (!req.selection.trim() && !req.before.trim() && !req.after.trim() && !req.instruction?.trim()) {
    throw new Error("Write a few words first, or tell the AI what to write.");
  }

  running.get(req.requestId)?.abort();
  const controller = new AbortController();
  running.set(req.requestId, controller);
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, NOTE_WRITE_TIMEOUT_MS);
  try {
    const reply = await deps.run({
      systemPrompt: NOTE_WRITE_SYSTEM_PROMPT + styleSection(deps.styleCheatsheet()),
      userPrompt: buildNoteWritePrompt(req),
      config,
      signal: controller.signal,
      onText: (d) => { if (!controller.signal.aborted) onDelta(d); },
      workspaceId: req.workspaceId ?? undefined,
      projectId: req.projectId ?? undefined,
    });
    // A reply cut off by the timeout isn't a draft to accept; a Stop by the user is.
    if (timedOut) throw new Error("The AI took too long and stopped partway. Try again, or ask for less.");
    return { text: cleanNoteWriteReply(reply, req.selection) };
  } finally {
    clearTimeout(timer);
    if (running.get(req.requestId) === controller) running.delete(req.requestId);
  }
}

/** Stop a running request. Unknown ids are ignored. */
export function abortNoteWrite(requestId: unknown): void {
  if (typeof requestId !== "string") return;
  running.get(requestId)?.abort();
  running.delete(requestId);
}
