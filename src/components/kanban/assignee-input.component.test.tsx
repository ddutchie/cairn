import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useCairnStore } from "@/store";
import type { TaskCard } from "@/types";
import type { PersonSummary } from "../../../shared/types/people-view";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CardAssigneeField } from "./assignee-input";

const person = (id: string, name: string, workspaceId = "ws") =>
  ({ id, name, workspaceId, aliases: [], isMe: false }) as unknown as PersonSummary;

const card = (patch: Partial<TaskCard> = {}): TaskCard => ({
  id: "c1", columnId: "col", projectId: "p", workspaceId: "ws", title: "Card",
  tagIds: [], priority: "medium", linkedNoteIds: [], blockedByIds: [], order: 0,
  createdAt: "x", updatedAt: "x", version: 0, ...patch,
});

const show = (ui: React.ReactElement) => render(ui, { wrapper: TooltipProvider });
const field = () => screen.getByRole("combobox", { name: "Assignee" });
const type = (value: string) => fireEvent.change(field(), { target: { value } });

describe("CardAssigneeField", () => {
  beforeEach(() => {
    useCairnStore.setState({ people: [person("p1", "Ana Ruiz"), person("p2", "Claude Dupont"), person("p3", "Elsewhere", "other")], peopleLoaded: true, loadPeople: async () => {} });
  });

  it("suggests the workspace's people, and picking one sets both fields", () => {
    const onUpdate = vi.fn();
    show(<CardAssigneeField card={card()} onUpdateCard={onUpdate} />);
    fireEvent.focus(field());
    expect(screen.getAllByRole("option")).toHaveLength(2);
    type("ana");
    fireEvent.mouseDown(screen.getByRole("option", { name: /Ana Ruiz/ }));
    expect(onUpdate).toHaveBeenCalledWith("c1", { assignee: "Ana Ruiz", ownerPersonId: "p1" });
    fireEvent.blur(field());
    expect(onUpdate).toHaveBeenCalledTimes(1);
  });

  it("keeps free text on Enter even when it partly matches a person", () => {
    const onUpdate = vi.fn();
    show(<CardAssigneeField card={card({ assignee: "Ana Ruiz", ownerPersonId: "p1" })} onUpdateCard={onUpdate} />);
    fireEvent.focus(field());
    type("Claude");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onUpdate).toHaveBeenCalledWith("c1", { assignee: "Claude", ownerPersonId: undefined });
  });

  it("picks with the keyboard", () => {
    const onUpdate = vi.fn();
    show(<CardAssigneeField card={card()} onUpdateCard={onUpdate} />);
    fireEvent.focus(field());
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onUpdate).toHaveBeenCalledWith("c1", { assignee: "Ana Ruiz", ownerPersonId: "p1" });
  });

  it("clearing removes the link; leaving it untouched does not", () => {
    const onUpdate = vi.fn();
    show(<CardAssigneeField card={card({ assignee: "Claude Code", ownerPersonId: "p1" })} onUpdateCard={onUpdate} />);
    expect(screen.getByText("Owner: Ana Ruiz")).toBeTruthy();
    fireEvent.focus(field());
    fireEvent.blur(field());
    expect(onUpdate).not.toHaveBeenCalled();
    type("");
    fireEvent.blur(field());
    expect(onUpdate).toHaveBeenCalledWith("c1", { assignee: undefined, ownerPersonId: undefined });
  });

  it("links a name typed in full when the field is left", () => {
    const onUpdate = vi.fn();
    show(<CardAssigneeField card={card({ assignee: "Claude Code", ownerPersonId: "p1" })} onUpdateCard={onUpdate} />);
    type("ana ruiz");
    fireEvent.blur(field());
    expect(onUpdate).toHaveBeenCalledWith("c1", { assignee: "Ana Ruiz", ownerPersonId: "p1" });
  });

  it("removes an owner who isn't shown in the field", () => {
    const onUpdate = vi.fn();
    show(<CardAssigneeField card={card({ ownerPersonId: "p1" })} onUpdateCard={onUpdate} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove owner" }));
    expect(onUpdate).toHaveBeenCalledWith("c1", { ownerPersonId: undefined });
  });

  it("does not guess between two people with the typed name", () => {
    useCairnStore.setState({ people: [person("p1", "Ana"), person("p2", "Ana")] });
    const onUpdate = vi.fn();
    render(<CardAssigneeField card={card()} onUpdateCard={onUpdate} />, { wrapper: TooltipProvider });
    type("Ana");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onUpdate).toHaveBeenCalledWith("c1", { assignee: "Ana", ownerPersonId: undefined });
  });
});
