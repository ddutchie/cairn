/**
 * Merge project dialog: lists only other projects in the same workspace, keeps
 * Merge disabled until a target is chosen, and calls the store merge with
 * (source, target).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useCairnStore } from "@/store";
import type { Project } from "@/types";
import { MergeProjectDialog } from "./project-lifecycle";

const base = { status: "active", priority: "medium", createdAt: "2026-01-01", updatedAt: "2026-01-01" };
const alpha = { ...base, id: "a", workspaceId: "w1", name: "Alpha" } as unknown as Project;
const beta = { ...base, id: "b", workspaceId: "w1", name: "Beta" } as unknown as Project;
const other = { ...base, id: "c", workspaceId: "w2", name: "Elsewhere" } as unknown as Project;

let mergeProject: ReturnType<typeof vi.fn>;

beforeEach(() => {
  mergeProject = vi.fn().mockResolvedValue({ notes: 2, cards: 3 });
  useCairnStore.setState({ projects: [alpha, beta, other], notes: [], cards: [], mergeProject: mergeProject as never });
});

describe("MergeProjectDialog", () => {
  it("offers only same-workspace projects and merges into the chosen one", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onMerged = vi.fn();
    render(<MergeProjectDialog project={alpha} open onClose={onClose} onMerged={onMerged} />);

    const merge = screen.getByRole("button", { name: /^Merge$/ });
    expect(merge).toBeDisabled();

    await user.click(screen.getByRole("button", { name: /^Project to merge into/ }));
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual(["Beta"]);
    await user.click(options[0]);

    expect(merge).toBeEnabled();
    await user.click(merge);
    expect(mergeProject).toHaveBeenCalledWith("a", "b");
    expect(onClose).toHaveBeenCalled();
    expect(onMerged).toHaveBeenCalled();
  });

  it("shows an error and stays open when the merge fails", async () => {
    mergeProject.mockResolvedValue(null);
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<MergeProjectDialog project={alpha} open onClose={onClose} />);
    await user.click(screen.getByRole("button", { name: /^Project to merge into/ }));
    await user.click(screen.getAllByRole("option")[0]);
    await user.click(screen.getByRole("button", { name: /^Merge$/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("didn't go through");
    expect(onClose).not.toHaveBeenCalled();
  });
});
