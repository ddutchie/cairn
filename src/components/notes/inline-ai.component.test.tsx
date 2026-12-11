/**
 * Write with AI (⌘J) end to end in the editor: the prompt opens, the reply
 * streams in as a suggestion that isn't in the note, Accept puts it in, and a
 * failure shows the reason without touching the note.
 */
import React, { useCallback, useEffect, useRef } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act, waitFor, cleanup } from "@testing-library/react";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

type Delta = { requestId: string; text: string };
const listeners = new Set<(e: Delta) => void>();
const noteWrite = vi.fn();
const noteWriteAbort = vi.fn(async (_id: string) => ({ ok: true as const }));

vi.mock("@/lib/ipc/ai", () => ({
  aiClient: {
    noteWrite: (args: unknown) => noteWrite(args),
    noteWriteAbort: (id: string) => noteWriteAbort(id),
    onNoteWriteDelta: (cb: (e: Delta) => void) => { listeners.add(cb); return () => listeners.delete(cb); },
  },
}));
vi.mock("@/lib/ipc/client", () => ({ hasElectron: () => true }));

import { useInlineAI, InlineAIBar } from "./inline-ai";
import { aiSuggestion } from "./ai-suggestion-extension";
import { TooltipProvider } from "@/components/ui/tooltip";

let view: EditorView | null = null;

function Harness({ doc, cursor, noteId = "n1" }: { doc: string; cursor: number; noteId?: string }) {
  const ai = useInlineAI({ getView: () => view, noteId, noteTitle: "Launch plan", workspaceId: "ws", projectId: "p", enabled: true });
  const aiRef = useRef(ai);
  useEffect(() => { aiRef.current = ai; });
  const mount = useCallback((host: HTMLDivElement | null) => {
    view?.destroy();
    view = null;
    if (!host) return;
    view = new EditorView({
      state: EditorState.create({
        doc,
        selection: { anchor: cursor },
        extensions: [aiSuggestion({ onRequest: () => aiRef.current.open(), onResolved: (o) => aiRef.current.onResolved(o) })],
      }),
      parent: host,
    });
  }, [doc, cursor]);
  return (
    <TooltipProvider>
      <div ref={mount} />
      <button onClick={() => ai.open()}>open</button>
      <InlineAIBar ai={ai} />
    </TooltipProvider>
  );
}

function emit(e: Delta) { for (const l of listeners) l(e); }

beforeEach(() => { noteWrite.mockReset(); noteWriteAbort.mockClear(); listeners.clear(); });
afterEach(() => cleanup());

describe("Write with AI", () => {
  it("continues writing at the cursor and puts the text in only on Accept", async () => {
    let resolve!: (v: { text: string }) => void;
    noteWrite.mockImplementation(() => new Promise((r) => { resolve = r; }));
    render(<Harness doc="We ship" cursor={7} />);
    fireEvent.click(screen.getByText("open"));
    const input = screen.getByPlaceholderText(/continue writing/);
    fireEvent.keyDown(input, { key: "Enter" });

    expect(noteWrite).toHaveBeenCalledTimes(1);
    const req = noteWrite.mock.calls[0][0];
    expect(req).toMatchObject({ noteTitle: "Launch plan", before: "We ship", selection: "", after: "", workspaceId: "ws", projectId: "p" });

    act(() => emit({ requestId: req.requestId, text: "on Fri" }));
    expect(view!.dom.querySelector("[data-testid=ai-suggestion]")?.textContent).toBe(" on Fri");
    expect(view!.state.doc.toString()).toBe("We ship");

    await act(async () => { resolve({ text: "on Friday." }); });
    fireEvent.click(await screen.findByTestId("inline-ai-accept"));
    expect(view!.state.doc.toString()).toBe("We ship on Friday.");
    await waitFor(() => expect(screen.queryByTestId("inline-ai-bar")).toBeNull());
  });

  it("rewrites a selection with a preset chip", async () => {
    noteWrite.mockResolvedValue({ text: "The plan" });
    render(<Harness doc="teh plan" cursor={0} />);
    act(() => { view!.dispatch({ selection: { anchor: 0, head: 8 } }); });
    fireEvent.click(screen.getByText("open"));
    fireEvent.click(screen.getByText("Fix grammar"));
    expect(noteWrite.mock.calls[0][0]).toMatchObject({ selection: "teh plan", action: "fix_grammar" });
    fireEvent.click(await screen.findByTestId("inline-ai-accept"));
    expect(view!.state.doc.toString()).toBe("The plan");
  });

  it("accepts with Tab from the prompt box and keeps the selection's line break", async () => {
    noteWrite.mockResolvedValue({ text: "The plan" });
    render(<Harness doc={"teh plan\n## Risks"} cursor={0} />);
    act(() => { view!.dispatch({ selection: { anchor: 0, head: 9 } }); });
    fireEvent.click(screen.getByText("open"));
    fireEvent.click(screen.getByText("Fix grammar"));
    await screen.findByTestId("inline-ai-accept");
    fireEvent.keyDown(screen.getByPlaceholderText(/Ask for a change/), { key: "Tab" });
    expect(view!.state.doc.toString()).toBe("The plan\n## Risks");
  });

  it("drops the draft and stops the request when another note opens", async () => {
    noteWrite.mockImplementation(() => new Promise(() => {}));
    const { rerender } = render(<Harness doc="Hello" cursor={5} noteId="a" />);
    fireEvent.click(screen.getByText("open"));
    fireEvent.keyDown(screen.getByPlaceholderText(/continue writing/), { key: "Enter" });
    expect(await screen.findByText("Writing…")).toBeTruthy();
    const id = noteWrite.mock.calls[0][0].requestId;
    rerender(<Harness doc="Hello" cursor={5} noteId="b" />);
    await waitFor(() => expect(screen.queryByTestId("inline-ai-bar")).toBeNull());
    expect(noteWriteAbort).toHaveBeenCalledWith(id);
  });

  it("ignores Enter that confirms an IME candidate", () => {
    render(<Harness doc="Hello" cursor={5} />);
    fireEvent.click(screen.getByText("open"));
    fireEvent.keyDown(screen.getByPlaceholderText(/continue writing/), { key: "Enter", keyCode: 229 });
    expect(noteWrite).not.toHaveBeenCalled();
  });

  it("shows why it failed and leaves the note alone", async () => {
    noteWrite.mockRejectedValue(new Error("Set up AI in Settings → AI & Chat to write with AI."));
    render(<Harness doc="Hello" cursor={5} />);
    fireEvent.click(screen.getByText("open"));
    fireEvent.keyDown(screen.getByPlaceholderText(/continue writing/), { key: "Enter" });
    expect(await screen.findByRole("alert")).toHaveTextContent("Set up AI");
    expect(view!.state.doc.toString()).toBe("Hello");
    expect(view!.dom.querySelector("[data-testid=ai-suggestion]")).toBeNull();
  });

  it("typing in the note while it writes stops the request", async () => {
    noteWrite.mockImplementation(() => new Promise(() => {}));
    render(<Harness doc="Hello" cursor={5} />);
    fireEvent.click(screen.getByText("open"));
    fireEvent.keyDown(screen.getByPlaceholderText(/continue writing/), { key: "Enter" });
    const { requestId } = noteWrite.mock.calls[0][0];
    act(() => { view!.dispatch({ changes: { from: 5, insert: "!" } }); });
    expect(noteWriteAbort).toHaveBeenCalledWith(requestId);
    await waitFor(() => expect(screen.queryByTestId("inline-ai-bar")).toBeNull());
    expect(view!.state.doc.toString()).toBe("Hello!");
  });

  it("asks for a change to the draft with the draft attached", async () => {
    noteWrite.mockResolvedValueOnce({ text: "A long draft." }).mockResolvedValueOnce({ text: "Short." });
    render(<Harness doc="Intro." cursor={6} />);
    fireEvent.click(screen.getByText("open"));
    fireEvent.keyDown(screen.getByPlaceholderText(/continue writing/), { key: "Enter" });
    const refine = await screen.findByPlaceholderText(/Ask for a change/);
    fireEvent.change(refine, { target: { value: "shorter" } });
    fireEvent.keyDown(refine, { key: "Enter" });
    expect(noteWrite.mock.calls[1][0]).toMatchObject({ instruction: "shorter", previous: " A long draft." });
    fireEvent.click(await screen.findByTestId("inline-ai-accept"));
    expect(view!.state.doc.toString()).toBe("Intro. Short.");
  });
});
