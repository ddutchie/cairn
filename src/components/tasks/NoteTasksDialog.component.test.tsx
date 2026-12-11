import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useCairnStore } from "@/store";
import type { BoardColumn, TaskCard } from "@/types";

const propose = vi.fn();
vi.mock("@/lib/ipc/ai", () => ({ aiClient: { proposeNoteTasks: (a: unknown) => propose(a) } }));

import { NoteTasksDialog } from "./NoteTasksDialog";

let made: string[];
let links: string[];

beforeEach(() => {
  propose.mockReset();
  made = [];
  links = [];
  let n = 0;
  useCairnStore.setState({
    projects: [{ id: "p1", name: "Launch", workspaceId: "w" }] as never,
    notes: [{ id: "n1", projectId: "p1", title: "Plan" }] as never,
    cards: [] as never,
    getProjectColumns: () => [{ id: "back", type: "backlog", order: 0, name: "Backlog" } as BoardColumn],
    createCard: (_c: string, _p: string, title: string) => { made.push(title); return { id: `c${++n}` } as TaskCard; },
    linkNoteToCard: (noteId: string, cardId: string) => { links.push(`${noteId}:${cardId}`); },
    updateCard: () => {},
    deleteCard: () => {},
  } as never);
});

const open = (text?: string) => render(<NoteTasksDialog noteId="n1" noteTitle="Plan" text={text} onClose={() => {}} />, { wrapper: TooltipProvider });

describe("Turn into tasks dialog", () => {
  it("previews the proposed tasks and creates the kept ones linked to the note", async () => {
    propose.mockResolvedValue({ noteId: "n1", projectId: "p1", drafts: [{ title: "Email the list" }, { title: "Book the venue" }] });
    open("Email the list, book the venue");
    expect(propose).toHaveBeenCalledWith({ noteId: "n1", text: "Email the list, book the venue" });
    await screen.findByTestId("task-draft-preview");
    expect(made).toEqual([]);
    await userEvent.click(screen.getByLabelText("Keep “Book the venue”"));
    await userEvent.click(screen.getByTestId("task-draft-create"));
    expect(made).toEqual(["Email the list"]);
    expect(links).toEqual(["n1:c1"]);
    expect(screen.getByTestId("note-tasks-done").textContent).toBe("Created 1 task in Launch, linked to this note.");
  });

  it("shows the error and tries again", async () => {
    propose.mockRejectedValueOnce(new Error("Set up an AI connection in Settings → AI to turn notes into tasks."));
    propose.mockResolvedValueOnce({ noteId: "n1", projectId: "p1", drafts: [] });
    open();
    expect((await screen.findByRole("alert")).textContent).toMatch(/Settings → AI/);
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/No tasks found/)).toBeTruthy();
  });
});
