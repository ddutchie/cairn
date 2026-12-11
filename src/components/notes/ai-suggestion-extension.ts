/**
 * In-editor AI suggestion for the desktop note editor (CodeMirror 6).
 *
 * While the AI writes, its text is shown in place but is NOT part of the
 * document: a continuation appears as tinted text at the cursor, a rewrite
 * strikes through the selected text and shows the new text after it. Nothing
 * is saved until the user accepts, which applies the whole suggestion as one
 * undoable edit. Any edit of their own (typing, paste, undo) drops the
 * suggestion, as does Escape; Tab accepts once it has finished.
 */

import { Annotation, EditorSelection, Prec, StateEffect, StateField, type Extension, type Transaction } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, keymap, type DecorationSet } from "@codemirror/view";
import { isolateHistory } from "@codemirror/commands";
import { previewSourceRanges } from "@/lib/livePreview";

export interface AiSuggestion {
  /** Start of the replaced range, or the insertion point. */
  from: number;
  /** End of the replaced range; equals `from` for an insertion. */
  to: number;
  /** Text shown so far (streams in). */
  text: string;
  /** "streaming" while the reply arrives; "ready" once it can be accepted. */
  status: "streaming" | "ready";
}

/** How a suggestion left the editor. */
export type AiSuggestionOutcome = "accepted" | "discarded" | "edited";

export const setAiSuggestion = StateEffect.define<AiSuggestion | null>({
  map: (value, change) => value && {
    ...value,
    from: change.mapPos(value.from, 1),
    to: change.mapPos(value.to, -1),
  },
});

const outcomeAnnotation = Annotation.define<AiSuggestionOutcome>();

export const aiSuggestionField = StateField.define<AiSuggestion | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setAiSuggestion)) return e.value;
    // An edit the AI didn't make invalidates the positions and the context the
    // suggestion was written for: drop it.
    if (value && tr.docChanged) return null;
    return value;
  },
});

class SuggestionWidget extends WidgetType {
  constructor(readonly text: string, readonly streaming: boolean, readonly replacing: boolean) { super(); }
  eq(other: SuggestionWidget) {
    return other.text === this.text && other.streaming === this.streaming && other.replacing === this.replacing;
  }
  /** A multi-line draft adds line breaks; CodeMirror needs the count to measure heights. */
  get lineBreaks() { return this.text.split("\n").length - 1; }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-ai-suggestion" + (this.replacing ? " cm-ai-suggestion-replace" : "");
    el.setAttribute("data-testid", "ai-suggestion");
    el.setAttribute("aria-live", "polite");
    el.textContent = this.text;
    if (this.streaming) {
      const caret = document.createElement("span");
      caret.className = "cm-ai-caret";
      caret.setAttribute("aria-hidden", "true");
      el.appendChild(caret);
    }
    return el;
  }
  ignoreEvent() { return false; }
}

const oldTextMark = Decoration.mark({ class: "cm-ai-replaced" });

function decorationsFor(s: AiSuggestion | null): DecorationSet {
  if (!s) return Decoration.none;
  const replacing = s.to > s.from;
  const widget = Decoration.widget({ widget: new SuggestionWidget(s.text, s.status === "streaming", replacing), side: 1 });
  return replacing
    ? Decoration.set([oldTextMark.range(s.from, s.to), widget.range(s.to)])
    : Decoration.set([widget.range(s.from)]);
}

const suggestionDecorations = EditorView.decorations.compute([aiSuggestionField], (state) =>
  decorationsFor(state.field(aiSuggestionField)),
);

/** Show or update the suggestion. */
export function showAiSuggestion(view: EditorView, s: AiSuggestion): void {
  view.dispatch({ effects: setAiSuggestion.of(s) });
}

/** Current suggestion, if any. */
export function getAiSuggestion(view: EditorView): AiSuggestion | null {
  return view.state.field(aiSuggestionField, false) ?? null;
}

/** Apply a finished suggestion as one undoable edit. Returns false when there is nothing to accept. */
export function acceptAiSuggestion(view: EditorView): boolean {
  const s = getAiSuggestion(view);
  if (!s || s.status !== "ready") return false;
  const end = s.from + s.text.length;
  view.dispatch({
    changes: { from: s.from, to: s.to, insert: s.text },
    selection: EditorSelection.cursor(end),
    effects: [setAiSuggestion.of(null), EditorView.scrollIntoView(end, { y: "nearest" })],
    userEvent: "input.ai",
    // Typing straight after accepting is its own undo step.
    annotations: [outcomeAnnotation.of("accepted"), isolateHistory.of("full")],
  });
  view.focus();
  return true;
}

/** Remove the suggestion without changing the note. Returns false when there was none. */
export function discardAiSuggestion(view: EditorView): boolean {
  if (!getAiSuggestion(view)) return false;
  view.dispatch({ effects: setAiSuggestion.of(null), annotations: outcomeAnnotation.of("discarded") });
  return true;
}

function outcomeOf(trs: readonly Transaction[]): AiSuggestionOutcome {
  for (const tr of trs) {
    const o = tr.annotation(outcomeAnnotation);
    if (o) return o;
  }
  return "edited";
}

const theme = EditorView.baseTheme({
  ".cm-ai-suggestion": {
    whiteSpace: "pre-wrap",
    color: "var(--text-primary)",
    background: "color-mix(in srgb, var(--accent) 12%, transparent)",
    boxShadow: "inset 0 -1px 0 0 color-mix(in srgb, var(--accent) 45%, transparent)",
    borderRadius: "2px",
  },
  ".cm-ai-suggestion-replace": { marginLeft: "0.25em" },
  ".cm-ai-replaced": {
    textDecoration: "line-through",
    textDecorationColor: "color-mix(in srgb, var(--text-tertiary) 80%, transparent)",
    color: "var(--text-tertiary)",
  },
  ".cm-ai-caret": {
    display: "inline-block",
    width: "0.45em",
    height: "1em",
    marginLeft: "1px",
    verticalAlign: "text-bottom",
    background: "var(--accent)",
    borderRadius: "1px",
    animation: "cairn-ai-caret 1s steps(1) infinite",
  },
  "@keyframes cairn-ai-caret": { "50%": { opacity: "0" } },
});

export interface AiSuggestionOptions {
  /** ⌘J: open the in-editor AI prompt. Return true when handled. */
  onRequest?: () => boolean;
  /** The suggestion left the editor: accepted, discarded (Esc / Discard) or dropped by an edit. */
  onResolved?: (outcome: AiSuggestionOutcome) => void;
}

/**
 * The suggestion field, its rendering, and the keys: ⌘J opens the prompt, Tab
 * accepts a finished suggestion, Escape discards one. The keys only act while
 * there is a suggestion (⌘J always), so Tab still indents otherwise.
 */
export function aiSuggestion(options: AiSuggestionOptions = {}): Extension {
  return [
    aiSuggestionField,
    suggestionDecorations,
    previewSourceRanges.of((state) => {
      const s = state.field(aiSuggestionField, false);
      return s ? [{ from: s.from, to: s.to }] : [];
    }),
    theme,
    Prec.highest(keymap.of([
      { key: "Mod-j", run: () => options.onRequest?.() ?? false, preventDefault: true },
      // While a draft streams, Tab does nothing (indenting would throw the draft away).
      { key: "Tab", run: (v) => acceptAiSuggestion(v) || getAiSuggestion(v)?.status === "streaming" },
      { key: "Escape", run: discardAiSuggestion },
    ])),
    EditorView.updateListener.of((u) => {
      const before = u.startState.field(aiSuggestionField, false);
      const after = u.state.field(aiSuggestionField, false);
      if (before && !after) options.onResolved?.(outcomeOf(u.transactions));
    }),
  ];
}
