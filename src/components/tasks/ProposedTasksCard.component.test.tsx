import { beforeEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useCairnStore } from "@/store";
import { ConversationToolCall } from "@/components/conversation/ConversationToolCall";
import type { ConversationToolCall as ToolCall } from "@/lib/conversation/message";
import type { BoardColumn, TaskCard } from "@/types";

let made: string[];
let nextCall = 0;

beforeEach(() => {
  localStorage.clear();
  made = [];
  let n = 0;
  useCairnStore.setState({
    projects: [{ id: "p1", name: "Launch", workspaceId: "w" }] as never,
    cards: [{ id: "old", projectId: "p1", title: "Fix the footer" }] as never,
    getProjectColumns: () => [{ id: "back", type: "backlog", order: 0, name: "Backlog" } as BoardColumn],
    createCard: (_col: string, _p: string, title: string) => { made.push(title); return { id: `c${++n}` } as TaskCard; },
    linkNoteToCard: () => {},
    updateCard: () => {},
    deleteCard: () => {},
  } as never);
});

function proposal(): ToolCall {
  const result = {
    ok: true, status: "awaiting_review", projectId: "p1", projectName: "Launch",
    tasks: [{ title: "Email the list" }, { title: "Fix the footer" }, { title: "Book the venue" }],
  };
  return { name: "propose_tasks", label: "propose_tasks", ok: true, callId: `pt${++nextCall}`, args: {}, output: JSON.stringify(result) };
}

const renderCall = (toolCall: ToolCall) => render(<ConversationToolCall toolCall={toolCall} />, { wrapper: TooltipProvider });

describe("proposed tasks preview in chat", () => {
  it("creates nothing until Create, then only the kept rows", async () => {
    const call = proposal();
    renderCall(call);
    expect(screen.getByTestId("proposed-tasks-card")).toBeTruthy();
    expect(made).toEqual([]);
    // The card already on the board starts unticked.
    expect((screen.getByLabelText("Keep “Fix the footer”") as HTMLInputElement).checked).toBe(false);
    await userEvent.click(screen.getByLabelText("Keep “Book the venue”"));
    await userEvent.click(screen.getByTestId("task-draft-create"));
    expect(made).toEqual(["Email the list"]);
    expect(screen.getByTestId("proposed-tasks-done").textContent).toContain("Created 1 task in Launch");
  });

  it("stays answered after a reload", async () => {
    const call = proposal();
    const first = renderCall(call);
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    first.unmount();
    renderCall(call);
    expect(screen.getByTestId("proposed-tasks-dismissed")).toBeTruthy();
    expect(screen.queryByTestId("task-draft-create")).toBeNull();
  });

  it("rebuilds the preview from the call's arguments when the result was cut", () => {
    renderCall({ name: "propose_tasks", label: "propose_tasks", ok: true, callId: `pt${++nextCall}`, args: { projectId: "p1", tasks: [{ title: "From args" }] }, output: '{"ok":true,"status":"awaiting_rev' });
    expect((screen.getByLabelText("Task title") as HTMLInputElement).value).toBe("From args");
  });
});
