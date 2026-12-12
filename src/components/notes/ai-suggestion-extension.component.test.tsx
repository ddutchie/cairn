/**
 * In-editor AI suggestion: shown in place but not in the note until accepted,
 * accepted as one undoable edit, dropped by the user's own edits.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import {
  aiSuggestion, acceptAiSuggestion, discardAiSuggestion, getAiSuggestion, showAiSuggestion, type AiSuggestionOutcome,
} from "./ai-suggestion-extension";

let view: EditorView | null = null;
afterEach(() => { view?.destroy(); view = null; });

function make(doc: string, onResolved?: (o: AiSuggestionOutcome) => void, onRequest?: () => boolean): EditorView {
  view = new EditorView({
    state: EditorState.create({ doc, extensions: [history(), aiSuggestion({ onResolved, onRequest })] }),
    parent: document.body,
  });
  return view;
}

describe("aiSuggestion", () => {
  it("shows streamed text without changing the note", () => {
    const v = make("We ship");
    showAiSuggestion(v, { from: 7, to: 7, text: " on Fri", status: "streaming" });
    expect(v.state.doc.toString()).toBe("We ship");
    const el = v.dom.querySelector("[data-testid=ai-suggestion]");
    expect(el?.textContent).toBe(" on Fri");
    expect(v.dom.querySelector(".cm-ai-caret")).not.toBeNull();
  });

  it("won't accept while streaming", () => {
    const v = make("We ship");
    showAiSuggestion(v, { from: 7, to: 7, text: " on", status: "streaming" });
    expect(acceptAiSuggestion(v)).toBe(false);
    expect(v.state.doc.toString()).toBe("We ship");
  });

  it("accepts an insertion as one undoable edit", () => {
    const onResolved = vi.fn();
    const v = make("We ship", onResolved);
    showAiSuggestion(v, { from: 7, to: 7, text: " on Friday.", status: "ready" });
    expect(acceptAiSuggestion(v)).toBe(true);
    expect(v.state.doc.toString()).toBe("We ship on Friday.");
    expect(v.state.selection.main.head).toBe(18);
    expect(getAiSuggestion(v)).toBeNull();
    expect(onResolved).toHaveBeenCalledWith("accepted");
    undo(v);
    expect(v.state.doc.toString()).toBe("We ship");
  });

  it("keeps typing right after accepting as its own undo step", () => {
    const v = make("We ship");
    showAiSuggestion(v, { from: 7, to: 7, text: " on Friday.", status: "ready" });
    acceptAiSuggestion(v);
    v.dispatch({ changes: { from: 18, insert: " Yay" }, userEvent: "input.type" });
    undo(v);
    expect(v.state.doc.toString()).toBe("We ship on Friday.");
  });

  it("strikes through and replaces a selection", () => {
    const v = make("teh plan is good");
    showAiSuggestion(v, { from: 0, to: 8, text: "The plan", status: "ready" });
    expect(v.dom.querySelector(".cm-ai-replaced")?.textContent).toBe("teh plan");
    acceptAiSuggestion(v);
    expect(v.state.doc.toString()).toBe("The plan is good");
  });

  it("discards without changing the note", () => {
    const onResolved = vi.fn();
    const v = make("abc", onResolved);
    showAiSuggestion(v, { from: 3, to: 3, text: "def", status: "ready" });
    expect(discardAiSuggestion(v)).toBe(true);
    expect(v.state.doc.toString()).toBe("abc");
    expect(onResolved).toHaveBeenCalledWith("discarded");
    expect(discardAiSuggestion(v)).toBe(false);
  });

  it("drops the suggestion when the user edits", () => {
    const onResolved = vi.fn();
    const v = make("abc", onResolved);
    showAiSuggestion(v, { from: 3, to: 3, text: "def", status: "streaming" });
    v.dispatch({ changes: { from: 0, insert: "x" } });
    expect(getAiSuggestion(v)).toBeNull();
    expect(v.dom.querySelector("[data-testid=ai-suggestion]")).toBeNull();
    expect(onResolved).toHaveBeenCalledWith("edited");
  });

  it("updating the text doesn't report a resolution", () => {
    const onResolved = vi.fn();
    const v = make("abc", onResolved);
    showAiSuggestion(v, { from: 3, to: 3, text: "d", status: "streaming" });
    showAiSuggestion(v, { from: 3, to: 3, text: "de", status: "ready" });
    expect(onResolved).not.toHaveBeenCalled();
    expect(v.dom.querySelector("[data-testid=ai-suggestion]")?.textContent).toBe("de");
  });
});
