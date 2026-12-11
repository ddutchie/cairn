"use client";

/**
 * Write with AI inside the desktop note editor (⌘J).
 *
 * - With nothing selected: continue writing from the cursor, or write what the
 *   user asks for there ("list next steps", "draft a table of the options").
 * - With a selection: rewrite it as asked, or with one of the preset actions.
 *
 * The model sees the note's title and the text around the cursor, and writes
 * in the user's saved writing style. Its reply streams into the editor as a
 * suggestion (ai-suggestion-extension.ts) that is not part of the note until
 * the user accepts it; they can also ask for a change, try again or discard.
 */

import React, { useCallback, useEffect, useRef, useState } from "react";
import type { EditorView } from "@codemirror/view";
import type { Text } from "@codemirror/state";
import { Check, CornerDownLeft, RefreshCw, Sparkles, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import { aiClient } from "@/lib/ipc/ai";
import { hasElectron } from "@/lib/ipc/client";
import { modKey } from "@/components/layout/sidebar-utils";
import type { AITextAction } from "../../../shared/notes/ai-actions";
import {
  NOTE_WRITE_MAX_SELECTION, cleanStreamingNoteWrite, joinContinuation, noteWriteKind, trimNoteContext, wrapLikeSelection,
  type NoteWriteKind,
} from "../../../shared/notes/ai-write";
import {
  acceptAiSuggestion, discardAiSuggestion, getAiSuggestion, showAiSuggestion, type AiSuggestionOutcome,
} from "./ai-suggestion-extension";

/** Where the AI writes: a range to replace, or a cursor position (from === to). */
export interface InlineAITarget {
  from: number;
  to: number;
  selection: string;
  before: string;
  after: string;
  /** The document these positions refer to; a different one means the note changed since. */
  doc: Text;
}

interface Ask {
  action?: AITextAction;
  instruction?: string;
  previous?: string;
}

type Phase =
  | { kind: "closed" }
  | { kind: "prompt"; target: InlineAITarget }
  | { kind: "running"; target: InlineAITarget; ask: Ask; requestId: string }
  | { kind: "ready"; target: InlineAITarget; ask: Ask; requestId: string; text: string }
  | { kind: "error"; target: InlineAITarget; ask: Ask; message: string };

/** Read the current selection (or cursor) and the text around it. */
export function targetFromView(view: EditorView): InlineAITarget {
  const { from, to } = view.state.selection.main;
  const doc = view.state.doc;
  const selected = doc.sliceString(from, to);
  // Whitespace-only selections are treated as a cursor.
  const range = selected.trim() ? { from, to } : { from: to, to };
  const { before, after } = trimNoteContext(doc.sliceString(0, range.from), doc.sliceString(range.to));
  return { ...range, selection: range.from === range.to ? "" : selected, before, after, doc };
}

/** The target, re-read from the editor when the note changed since it was taken. */
function freshTarget(view: EditorView, target: InlineAITarget): InlineAITarget {
  return view.state.doc === target.doc ? target : targetFromView(view);
}

function newRequestId(): string {
  // Unique across windows: the main process keeps one map of running requests.
  return `note-ai-${crypto.randomUUID()}`;
}

export interface UseInlineAIArgs {
  getView: () => EditorView | null;
  noteId?: string | null;
  noteTitle: string;
  workspaceId?: string | null;
  projectId?: string | null;
  /** AI switched on and the note editable. */
  enabled: boolean;
}

export function useInlineAI({ getView, noteId, noteTitle, workspaceId, projectId, enabled }: UseInlineAIArgs) {
  const [phase, setPhaseState] = useState<Phase>({ kind: "closed" });
  // Event handlers (deltas, the editor's resolve callback) read the live phase.
  const phaseRef = useRef<Phase>(phase);
  const setPhase = useCallback((p: Phase) => { phaseRef.current = p; setPhaseState(p); }, []);
  const contextRef = useRef({ noteId, noteTitle, workspaceId, projectId });
  useEffect(() => { contextRef.current = { noteId, noteTitle, workspaceId, projectId }; }, [noteId, noteTitle, workspaceId, projectId]);

  const abortRunning = useCallback(() => {
    const p = phaseRef.current;
    if (p.kind === "running" && hasElectron()) void aiClient.noteWriteAbort(p.requestId).catch(() => {});
  }, []);

  // Another note opened in this editor (or it closed): the draft was for the old note.
  const [shownNoteId, setShownNoteId] = useState(noteId);
  if (shownNoteId !== noteId) {
    setShownNoteId(noteId);
    setPhaseState({ kind: "closed" });
  }
  useEffect(() => () => {
    abortRunning();
    phaseRef.current = { kind: "closed" };
  }, [noteId, abortRunning]);

  const close = useCallback(() => {
    abortRunning();
    const view = getView();
    const hadSuggestion = view ? getAiSuggestion(view) !== null : false;
    setPhase({ kind: "closed" });
    if (view && hadSuggestion) discardAiSuggestion(view);
    view?.focus();
  }, [abortRunning, getView, setPhase]);

  const run = useCallback(async (requested: InlineAITarget, ask: Ask) => {
    const view = getView();
    if (!view || !hasElectron()) return;
    abortRunning();
    const target = freshTarget(view, requested);
    if (target.selection.length > NOTE_WRITE_MAX_SELECTION) {
      setPhase({ kind: "error", target, ask, message: "That selection is too long to rewrite at once. Select a smaller part." });
      return;
    }
    const requestId = newRequestId();
    const kind = noteWriteKind({ selection: target.selection, instruction: ask.instruction, action: ask.action });
    // Streamed text is cleaned as it arrives so a think block or wrapping fence never shows.
    const shape = (raw: string, final = false) => {
      const text = final ? raw : cleanStreamingNoteWrite(raw, target.selection);
      return kind === "rewrite" ? wrapLikeSelection(target.selection, text) : joinContinuation(target.before, text, target.after);
    };
    setPhase({ kind: "running", target, ask, requestId });
    showAiSuggestion(view, { from: target.from, to: target.to, text: "", status: "streaming" });

    let streamed = "";
    const off = aiClient.onNoteWriteDelta((e) => {
      if (e.requestId !== requestId) return;
      const p = phaseRef.current;
      if (p.kind !== "running" || p.requestId !== requestId) return;
      streamed += e.text;
      const v = getView();
      // The user edited the note or discarded: the suggestion is gone, don't bring it back.
      if (!v || !getAiSuggestion(v)) return;
      showAiSuggestion(v, { from: target.from, to: target.to, text: shape(streamed), status: "streaming" });
    });
    try {
      const { workspaceId: ws, projectId: pr, noteTitle: title, noteId: id } = contextRef.current;
      const { text } = await aiClient.noteWrite({
        requestId,
        workspaceId: ws ?? null,
        projectId: pr ?? null,
        noteId: id ?? null,
        noteTitle: title,
        before: target.before,
        selection: target.selection,
        after: target.after,
        action: ask.action,
        instruction: ask.instruction,
        previous: ask.previous,
      });
      const p = phaseRef.current;
      if (p.kind !== "running" || p.requestId !== requestId) return;
      const v = getView();
      if (!v || !getAiSuggestion(v)) { setPhase({ kind: "closed" }); return; }
      if (!text.trim()) {
        setPhase({ kind: "error", target, ask, message: "The AI didn't write anything. Try again or ask differently." });
        discardAiSuggestion(v);
        return;
      }
      const final = shape(text, true);
      setPhase({ kind: "ready", target, ask, requestId, text: final });
      showAiSuggestion(v, { from: target.from, to: target.to, text: final, status: "ready" });
    } catch (err) {
      const p = phaseRef.current;
      if (p.kind !== "running" || p.requestId !== requestId) return;
      const message = err instanceof Error && err.message ? err.message : "The AI request failed.";
      // Set the error first so the editor's "discarded" callback doesn't close the bar.
      setPhase({ kind: "error", target, ask, message });
      const v = getView();
      if (v) discardAiSuggestion(v);
    } finally {
      off();
    }
  }, [abortRunning, getView, setPhase]);

  /** ⌘J / the toolbar's Write button: open the prompt for the current cursor or selection. */
  const open = useCallback((): boolean => {
    if (!enabled) return false;
    const view = getView();
    if (!view) return false;
    const p = phaseRef.current;
    // A suggestion is already showing: keep it, the bar is where it's handled.
    if (p.kind === "running" || p.kind === "ready") return true;
    setPhase({ kind: "prompt", target: targetFromView(view) });
    return true;
  }, [enabled, getView, setPhase]);

  /** The toolbar's preset actions on the selection: straight to a suggestion, no prompt. */
  const runAction = useCallback((action: AITextAction, instruction?: string) => {
    if (!enabled) return;
    const view = getView();
    if (!view) return;
    const target = targetFromView(view);
    if (!target.selection) return;
    void run(target, { action, instruction });
  }, [enabled, getView, run]);

  /** A preset from the prompt's chips. */
  const runActionOnTarget = useCallback((action: AITextAction) => {
    const p = phaseRef.current;
    if (p.kind === "prompt") void run(p.target, { action });
  }, [run]);

  const submit = useCallback((instruction: string) => {
    const p = phaseRef.current;
    if (p.kind === "prompt") {
      const text = instruction.trim();
      // Empty on a selection = the default rewrite (rephrase); empty at a cursor = continue writing.
      void run(p.target, p.target.selection && !text ? { action: "rephrase" } : { instruction: text });
    } else if (p.kind === "ready") {
      const text = instruction.trim();
      if (!text) { const v = getView(); if (v) acceptAiSuggestion(v); return; }
      void run(p.target, { action: p.ask.action === "custom" ? undefined : p.ask.action, instruction: text, previous: p.text });
    }
  }, [getView, run]);

  const retry = useCallback(() => {
    const p = phaseRef.current;
    if (p.kind === "ready" || p.kind === "error" || p.kind === "running") void run(p.target, p.ask);
  }, [run]);

  const accept = useCallback(() => {
    const v = getView();
    if (v) acceptAiSuggestion(v);
  }, [getView]);

  const stop = useCallback(() => {
    // The main process resolves with what had arrived; the reply becomes a normal suggestion.
    const p = phaseRef.current;
    if (p.kind === "running" && hasElectron()) void aiClient.noteWriteAbort(p.requestId).catch(() => {});
  }, []);

  /** The editor reports a suggestion left: accepted (Tab / Accept), discarded (Esc) or dropped by an edit. */
  const onResolved = useCallback((_outcome: AiSuggestionOutcome) => {
    const p = phaseRef.current;
    if (p.kind !== "running" && p.kind !== "ready") return;
    abortRunning();
    setPhase({ kind: "closed" });
  }, [abortRunning, setPhase]);

  // Stop any request when the editor goes away (note switch, unmount).
  useEffect(() => () => {
    const p = phaseRef.current;
    if (p.kind === "running" && hasElectron()) void aiClient.noteWriteAbort(p.requestId).catch(() => {});
  }, []);

  // AI switched off or the note locked mid-flight: close.
  useEffect(() => {
    if (!enabled && phaseRef.current.kind !== "closed") close();
  }, [enabled, close]);

  return { phase, open, runAction, runActionOnTarget, submit, retry, accept, stop, close, onResolved };
}

// ── The bar under the editor ──────────────────────────────────────────────────

const REWRITE_PRESETS: { label: string; action: AITextAction }[] = [
  { label: "Rephrase", action: "rephrase" },
  { label: "Shorter", action: "summarize" },
  { label: "Expand", action: "expand" },
  { label: "Fix grammar", action: "fix_grammar" },
  { label: "More polished", action: "change_tone" },
];

const WRITE_PRESETS: { label: string; instruction: string }[] = [
  { label: "Continue writing", instruction: "" },
  { label: "Summarize the note", instruction: "Write a short summary of this note so far, as a few bullet points." },
  { label: "Next steps", instruction: "List the concrete next steps this note implies, as a task list (`- [ ] …`)." },
  { label: "Questions to answer", instruction: "List the open questions this note leaves unanswered." },
];

export interface InlineAIBarProps {
  ai: ReturnType<typeof useInlineAI>;
}

export function InlineAIBar({ ai }: InlineAIBarProps) {
  if (ai.phase.kind === "closed") return null;
  // Keyed by phase so the input starts empty (and focused) at each step.
  return <InlineAIBarBody key={ai.phase.kind} ai={ai} />;
}

function InlineAIBarBody({ ai }: InlineAIBarProps) {
  const { phase } = ai;
  const [value, setValue] = useState("");
  const [mod] = useState(() => modKey());
  if (phase.kind === "closed") return null;

  const rewriting = !!phase.target.selection;
  const kind: NoteWriteKind = phase.kind === "prompt"
    ? (rewriting ? "rewrite" : "continue")
    : noteWriteKind({ selection: phase.target.selection, instruction: phase.ask.instruction, action: phase.ask.action });
  const placeholder = phase.kind === "ready"
    ? "Ask for a change, or press Enter to accept…"
    : rewriting
      ? "Tell the AI how to change the selection…"
      : "Ask the AI to write, or press Enter to continue writing…";

  function onKeyDown(e: React.KeyboardEvent) {
    // Enter or Escape that confirms an IME candidate belongs to the IME.
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); ai.close(); return; }
    // Focus is in this box once the draft is ready, so Tab accepts here (the editor's Tab can't).
    if (e.key === "Tab" && !e.shiftKey && phase.kind === "ready" && !value.trim()) { e.preventDefault(); ai.accept(); return; }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (phase.kind === "ready" && (e.metaKey || e.ctrlKey)) { ai.accept(); return; }
      if (phase.kind === "error") { ai.retry(); return; }
      ai.submit(value);
      setValue("");
    }
  }

  const chip = "px-2 py-0.5 rounded-md text-xs text-[var(--text-secondary)] border border-[var(--border)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-2)] transition-colors";

  return (
    <div
      data-testid="inline-ai-bar"
      data-ai-toolbar
      role="dialog"
      aria-label="Write with AI"
      className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(36rem,calc(100%-2rem))] rounded-lg border border-[var(--border)] shadow-elev-3 animate-fade-in"
      style={{ background: "var(--background)" }}
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); ai.close(); } }}
    >
      {/* Status line */}
      {phase.kind === "running" && (
        <div className="flex items-center gap-2 px-3 pt-2 text-xs text-[var(--text-tertiary)]">
          <Spinner size={11} />
          <span className="flex-1">{kind === "rewrite" ? "Rewriting the selection…" : "Writing…"}</span>
          <Button size="xs" variant="ghost" onClick={ai.stop}>
            <Square size={10} /> Stop
          </Button>
          <IconButton label="Discard" onClick={ai.close} className="size-6"><X size={12} /></IconButton>
        </div>
      )}
      {phase.kind === "ready" && (
        <div className="flex items-center gap-1.5 px-3 pt-2 text-xs text-[var(--text-tertiary)]">
          <span className="flex-1">Tab to accept, Esc to discard</span>
          <Button size="xs" variant="accent" onClick={ai.accept} data-testid="inline-ai-accept">
            <Check size={11} /> Accept
          </Button>
          <Button size="xs" variant="ghost" onClick={ai.close}>Discard</Button>
          <IconButton label="Try again" onClick={ai.retry} className="size-6"><RefreshCw size={12} /></IconButton>
        </div>
      )}
      {phase.kind === "error" && (
        <div className="flex items-center gap-1.5 px-3 pt-2 text-xs">
          <span className="flex-1 text-[var(--danger)]" role="alert">{phase.message}</span>
          <Button size="xs" variant="ghost" onClick={ai.retry}>
            <RefreshCw size={11} /> Try again
          </Button>
          <IconButton label="Close" onClick={ai.close} className="size-6"><X size={12} /></IconButton>
        </div>
      )}

      {/* Input */}
      {phase.kind !== "running" && (
        <div className="flex items-center gap-2 px-3 py-2">
          <Sparkles size={13} className="shrink-0 text-[var(--accent)]" />
          <input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            aria-label={placeholder}
            className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-tertiary)] focus:outline-none"
          />
          <span className="flex items-center gap-1 text-2xs text-[var(--text-tertiary)]">
            <CornerDownLeft size={10} />
          </span>
        </div>
      )}

      {/* Presets, only before the first request */}
      {phase.kind === "prompt" && (
        <div className={cn("flex flex-wrap items-center gap-1 px-3 pb-2")}>
          {rewriting
            ? REWRITE_PRESETS.map((p) => (
                <button key={p.action} className={chip} onClick={() => ai.runActionOnTarget(p.action)}>{p.label}</button>
              ))
            : WRITE_PRESETS.map((p) => (
                <button key={p.label} className={chip} onClick={() => ai.submit(p.instruction)}>{p.label}</button>
              ))}
          <span className="flex-1" />
          <span className="text-2xs text-[var(--text-tertiary)]">{mod}J</span>
        </div>
      )}
    </div>
  );
}
