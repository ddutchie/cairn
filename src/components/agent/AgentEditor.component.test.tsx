import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useCairnStore } from "@/store";
import { AgentEditor } from "./AgentEditor";

/** The workbench tab strip: files, notes, tasks and people, with preview tabs. */

vi.mock("./FileEditorInner", () => ({ FileEditorInner: ({ filePath }: { filePath: string }) => <div data-testid="file-editor">{filePath}</div> }));
vi.mock("@/components/notes/note-editor", () => ({ NoteEditor: ({ note }: { note: { title: string } }) => <textarea data-testid="note-editor" defaultValue={note.title} /> }));
vi.mock("@/components/kanban/card-detail-panel", () => ({ CardDetailPanel: () => <div data-testid="card-panel" /> }));
vi.mock("@/components/people/PersonPanel", () => ({ PersonPanel: () => <div data-testid="person-panel" /> }));

const s = () => useCairnStore.getState();
const tabs = () => screen.getAllByTestId("workbench-tab");

beforeEach(() => {
  act(() => {
    useCairnStore.setState({
      workbenchTabs: [], activeWorkbenchKey: null,
      notes: [{ id: "n1", title: "Routing plan" } as never],
      cards: [{ id: "t1", title: "Fix the badge" } as never],
      people: [],
      activeView: "agent", lastContentView: "agent",
    });
  });
});

function renderEditor() {
  return render(<TooltipProvider><AgentEditor /></TooltipProvider>);
}

describe("AgentEditor workbench tabs", () => {
  it("shows a note and a task the agent linked to, titled, beside files", () => {
    act(() => {
      s().openWorkbenchItem({ kind: "file", path: "/repo/a.ts" });
      s().openWorkbenchItem({ kind: "note", id: "n1" }, { preview: true });
    });
    renderEditor();
    expect(tabs().map((t) => t.textContent)).toEqual(["a.ts", "Routing plan(preview)"]);
    expect(screen.getByTestId("note-editor")).toBeInTheDocument();
    act(() => { s().openWorkbenchItem({ kind: "task", id: "t1" }, { preview: true }); });
    expect(tabs().map((t) => t.textContent)).toEqual(["a.ts", "Fix the badge(preview)"]);
    expect(screen.getByTestId("card-panel")).toBeInTheDocument();
  });

  it("keeps a preview tab on double-click, on Keep open, or when you type in it", () => {
    act(() => { s().openWorkbenchItem({ kind: "note", id: "n1" }, { preview: true }); });
    renderEditor();
    fireEvent.doubleClick(tabs()[0]);
    expect(s().workbenchTabs[0].preview).toBe(false);

    act(() => { s().openWorkbenchItem({ kind: "task", id: "t1" }, { preview: true }); });
    fireEvent.click(screen.getByRole("button", { name: "Keep open" }));
    expect(s().workbenchTabs.map((t) => t.preview)).toEqual([false, false]);

    act(() => {
      s().closeWorkbenchTab("note:n1");
      s().closeWorkbenchTab("task:t1");
      s().openWorkbenchItem({ kind: "note", id: "n1" }, { preview: true });
    });
    fireEvent.keyDown(screen.getByTestId("note-editor"), { key: "a" });
    expect(s().workbenchTabs[0].preview).toBe(false);
  });

  it("opens a note in Notes on request", () => {
    act(() => { s().openWorkbenchItem({ kind: "note", id: "n1" }); });
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: /Open in Notes/ }));
    expect(s().activeView).toBe("notes");
  });

  it("closes a tab", () => {
    act(() => { s().openWorkbenchItem({ kind: "file", path: "/repo/a.ts" }); });
    renderEditor();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(s().workbenchTabs).toEqual([]);
    expect(screen.getByText("Nothing open")).toBeInTheDocument();
  });
});
