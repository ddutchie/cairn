/**
 * A chat link to a note in another project opens it in place, with a banner naming the
 * project and an "Open in <project>" action that is the only thing that switches project.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useCairnStore } from "@/store";
import { useOtherProjectItem } from "@/store/other-project-item";
import { OtherProjectItemDialog } from "./OtherProjectItemDialog";

vi.mock("@/lib/ipc/notes", () => ({ noteClient: { bodies: vi.fn(async () => []) } }));
const revealNote = vi.fn();
vi.mock("@/lib/events", async (orig) => ({ ...(await orig<typeof import("@/lib/events")>()), revealNote: (...a: unknown[]) => revealNote(...a) }));

const setActiveProject = vi.fn();

beforeEach(() => {
  revealNote.mockClear();
  setActiveProject.mockClear();
  useCairnStore.setState({
    activeProjectId: "p1", setActiveProject: setActiveProject as never,
    projects: [{ id: "p1", name: "Home" }, { id: "p2", name: "Garden" }] as never,
    notes: [{ id: "n1", projectId: "p2", title: "Seed list", content: "Plant **beans** in May." }] as never,
    cards: [],
  });
  useOtherProjectItem.setState({ item: { type: "note", id: "n1" } });
});

describe("OtherProjectItemDialog", () => {
  it("shows the note with a banner naming its project, and leaves the project alone", () => {
    render(<TooltipProvider><OtherProjectItemDialog /></TooltipProvider>);
    expect(screen.getByRole("status")).toHaveTextContent("This note is in Garden");
    expect(screen.getByText("beans")).toBeInTheDocument();
    expect(setActiveProject).not.toHaveBeenCalled();
  });

  it("switches project only when the user chooses Open in <project>", async () => {
    render(<TooltipProvider><OtherProjectItemDialog /></TooltipProvider>);
    await userEvent.click(screen.getByRole("button", { name: "Open in Garden" }));
    expect(setActiveProject).toHaveBeenCalledWith("p2");
    expect(revealNote).toHaveBeenCalledWith(expect.anything(), "n1", undefined);
    expect(useOtherProjectItem.getState().item).toBeNull();
  });
});
